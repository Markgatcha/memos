//! Recall X-Ray & Bitemporal Time-Travel Simulator.
//!
//! Answers the core debugging questions for local-first agent memory:
//! 1. "If my agent asks *this* question right now, which memories enter its
//!    context window, why did each one rank where it did, and which ones got
//!    cut off by the token budget?"
//! 2. "What did my agent believe at time T (As-Of), and what was added,
//!    superseded, or re-ranked between T and now?"
//! 3. "How does U-shape attention ordering place high-signal memories at the
//!    start and end of the prompt to avoid lost-in-the-middle degradation?"
//!
//! Entirely local, strictly read-only, zero network calls, zero GPUI imports.

use std::collections::{HashMap, HashSet};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

use rusqlite::types::Value as SqlValue;
use serde::{Deserialize, Serialize};

use crate::core::db::{DbError, ReadOnlyStore, build_fts_terms, search_tokens};
use crate::core::model::{format_timestamp_ms, make_single_line_preview, normalize_timestamp_ms};
use crate::core::recall_audit::meets_coverage;

fn short_id(id: &str) -> String {
    id.chars().take(8).collect()
}

/// Maximum candidate rows scored per simulation so large stores stay sub-10 ms.
pub const RECALL_LAB_CANDIDATE_CAP: usize = 120;
/// Limit diagnostic rows, but never hide a slot that will enter the prompt.
pub const RECALL_LAB_DISPLAY_LIMIT: usize = 40;

/// Half-life (in days) for Ebbinghaus recency decay in the retrieval model.
const RECENCY_HALF_LIFE_DAYS: f64 = 30.0;
const MS_PER_HOUR: i64 = 3_600_000;
const MS_PER_DAY: i64 = 86_400_000;

/// Preset bitemporal point-in-time scrub points.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TimeTravelPreset {
    #[default]
    Now,
    Hours24,
    Days7,
    Days30,
    Days90,
}

impl TimeTravelPreset {
    pub const ALL: [Self; 5] = [
        Self::Now,
        Self::Hours24,
        Self::Days7,
        Self::Days30,
        Self::Days90,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Now => "Now",
            Self::Hours24 => "24h ago",
            Self::Days7 => "7d ago",
            Self::Days30 => "30d ago",
            Self::Days90 => "90d ago",
        }
    }

    pub fn as_of_ms(self, now_ms: i64) -> Option<i64> {
        match self {
            Self::Now => None,
            Self::Hours24 => Some(now_ms.saturating_sub(24 * MS_PER_HOUR)),
            Self::Days7 => Some(now_ms.saturating_sub(7 * MS_PER_DAY)),
            Self::Days30 => Some(now_ms.saturating_sub(30 * MS_PER_DAY)),
            Self::Days90 => Some(now_ms.saturating_sub(90 * MS_PER_DAY)),
        }
    }

    /// Parse CLI `--as-of` values like `now`, `24h`, `7d`, `30d`, `90d`, or an epoch ms integer.
    pub fn parse_as_of_arg(raw: &str, now_ms: i64) -> Result<Option<i64>, String> {
        let trimmed = raw.trim().to_ascii_lowercase();
        if trimmed.is_empty() || trimmed == "now" {
            return Ok(None);
        }
        if let Some(hours) = trimmed.strip_suffix('h')
            && let Ok(h) = hours.parse::<i64>()
            && h >= 0
        {
            return Ok(Some(now_ms.saturating_sub(h.saturating_mul(MS_PER_HOUR))));
        }
        if let Some(days) = trimmed.strip_suffix('d')
            && let Ok(d) = days.parse::<i64>()
            && d >= 0
        {
            return Ok(Some(now_ms.saturating_sub(d.saturating_mul(MS_PER_DAY))));
        }
        if let Ok(ts) = trimmed.parse::<i64>() {
            return Ok(Some(normalize_timestamp_ms(ts)));
        }
        Err(format!(
            "invalid --as-of value '{raw}': use now, 24h, 7d, 30d, 90d, or epoch ms"
        ))
    }
}

/// Token budget presets for the simulated context window.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum RecallBudget {
    Tokens1k,
    #[default]
    Tokens2k,
    Tokens4k,
    Tokens8k,
    Tokens16k,
}

impl RecallBudget {
    pub const ALL: [Self; 5] = [
        Self::Tokens1k,
        Self::Tokens2k,
        Self::Tokens4k,
        Self::Tokens8k,
        Self::Tokens16k,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Self::Tokens1k => "1k",
            Self::Tokens2k => "2k",
            Self::Tokens4k => "4k",
            Self::Tokens8k => "8k",
            Self::Tokens16k => "16k",
        }
    }

    pub fn max_tokens(self) -> usize {
        match self {
            Self::Tokens1k => 1_000,
            Self::Tokens2k => 2_000,
            Self::Tokens4k => 4_000,
            Self::Tokens8k => 8_000,
            Self::Tokens16k => 16_000,
        }
    }
}

/// Four-signal attribution breakdown for a single recalled memory.
///
/// Each raw signal is normalized to `0.0..=1.0`, and each weighted contribution
/// sums cleanly to `total` (`0.0..=1.0`).
#[derive(Clone, Copy, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SignalBreakdown {
    pub lexical_raw: f32,
    pub importance_raw: f32,
    pub trust_raw: f32,
    pub recency_raw: f32,
    pub lexical_contrib: f32,
    pub importance_contrib: f32,
    pub trust_contrib: f32,
    pub recency_contrib: f32,
    pub total: f32,
}

/// How this memory's presence/rank differs between `as_of` and `now`.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum TimeDiffBadge {
    #[default]
    Unchanged,
    /// Present at `as_of`, no longer valid or recalled at `now` (superseded/expired/dropped).
    LostByNow,
    /// Present at `as_of` and `now`, shifted in rank (`positive` = rose by now, `negative` = fell).
    RankShifted(i32),
}

/// Summary of a memory that entered the recall set *after* `as_of` (gained by now).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct GainedMemorySummary {
    pub id: String,
    pub short_id: String,
    pub preview: String,
    pub namespace: String,
    pub created_at: i64,
}

/// One scored memory in the simulated retrieval result.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RecallHit {
    pub id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub corrected_from: Option<String>,
    pub short_id: String,
    pub preview: String,
    pub content: String,
    pub node_type: String,
    pub namespace: String,
    pub provenance: String,
    pub importance: f32,
    pub trust_score: f32,
    pub access_count: i64,
    pub created_at: i64,
    pub updated_at: i64,
    pub valid_from_ms: Option<i64>,
    pub valid_to_ms: Option<i64>,
    pub has_contradiction: bool,
    pub quarantined: bool,
    pub tokens: usize,
    /// 1-based relevance rank before U-shape reordering.
    pub relevance_rank: usize,
    /// 1-based slot in the final prompt (`None` if excluded by token budget).
    pub prompt_slot: Option<usize>,
    pub included_in_budget: bool,
    /// True when this memory only entered the budget because higher-ranked
    /// memories were muted in a counterfactual What-If simulation.
    pub promoted_by_what_if: bool,
    /// Short ID of a higher-ranked included memory that this hit nearly duplicates.
    pub redundant_of: Option<String>,
    /// Token-set Jaccard overlap percentage (0..=100) with `redundant_of`.
    pub redundant_overlap_pct: Option<u8>,
    pub signals: SignalBreakdown,
    pub diff: TimeDiffBadge,
}

/// Output format for copying the simulated prompt.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq)]
pub enum RecallExportFormat {
    #[default]
    Plain,
    Markdown,
}

/// Complete output of a Recall X-Ray & Time-Travel simulation.
#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct RecallSimulation {
    pub query: String,
    pub namespace: Option<String>,
    pub as_of_ms: Option<i64>,
    pub reference_now_ms: i64,
    pub budget_tokens: usize,
    pub used_tokens: usize,
    pub u_shape_ordered: bool,
    pub candidate_count: usize,
    pub included_count: usize,
    pub dropped_count: usize,
    pub elapsed_us: u64,
    /// Normalized Shannon entropy of candidate scores in `0.0..=1.0`.
    /// Lower = sharper, higher-confidence recall; higher = flatter/noisier.
    pub cognitive_entropy: f32,
    pub hits: Vec<RecallHit>,
    #[serde(skip)]
    pub(super) cut_ids: HashSet<String>,
    #[serde(skip)]
    pub(super) withheld: HashSet<String>,
    #[serde(default)]
    pub min_coverage: u8,
    #[serde(default)]
    pub withheld_count: usize,
    #[serde(default)]
    pub abstained: bool,
    pub diff_gained_since: usize,
    pub diff_lost_since: usize,
    pub diff_shifted: usize,
    pub gained_since: Vec<GainedMemorySummary>,
    /// Memories muted in a non-destructive counterfactual What-If run.
    pub muted_hits: Vec<GainedMemorySummary>,
    /// Count of included memories promoted into the budget by What-If muting.
    pub what_if_promoted_count: usize,
    /// Count of included memories flagged as near-duplicates of a higher-ranked hit.
    pub redundant_count: usize,
    /// Estimated prompt tokens consumed by near-duplicate included memories.
    pub redundant_wasted_tokens: usize,
}

/// Session-only prompt order. Keep short previews, never a second copy of the bodies.
pub struct PromptBaseline {
    entries: Vec<(String, String)>,
    tokens: usize,
}

/// One-based positions, in the same order as the exported prompt.
#[derive(Debug, PartialEq, Eq)]
pub enum SlotChange {
    Added(usize),
    Removed(usize),
    Moved { from: usize, to: usize },
}

/// A memory that entered, left or changed position in the simulated prompt.
pub struct PromptChange {
    pub slot: SlotChange,
    pub preview: String,
}

/// Differences in prompt membership, ordering and estimated token use.
#[derive(Default)]
pub struct PromptDelta {
    pub added: usize,
    pub removed: usize,
    pub moved: usize,
    pub token_delta: i64,
    pub changes: Vec<PromptChange>,
}

impl PromptBaseline {
    /// Compare by full memory ID, in current slot order followed by departed slots.
    pub fn compare(&self, current: &RecallSimulation) -> PromptDelta {
        let mut old: HashMap<_, _> = self
            .entries
            .iter()
            .enumerate()
            .map(|(index, (id, _))| (id.as_str(), index + 1))
            .collect();
        let mut delta = PromptDelta {
            token_delta: current.used_tokens as i64 - self.tokens as i64,
            ..Default::default()
        };
        for (index, hit) in current.prompt_hits().into_iter().enumerate() {
            let to = index + 1;
            let slot = match old.remove(hit.id.as_str()) {
                Some(from) if from == to => continue,
                Some(from) => {
                    delta.moved += 1;
                    SlotChange::Moved { from, to }
                }
                None => {
                    delta.added += 1;
                    SlotChange::Added(to)
                }
            };
            delta.changes.push(PromptChange {
                slot,
                preview: hit.preview.clone(),
            });
        }
        for (id, preview) in &self.entries {
            if let Some(&slot) = old.get(id.as_str()) {
                delta.removed += 1;
                delta.changes.push(PromptChange {
                    slot: SlotChange::Removed(slot),
                    preview: preview.clone(),
                });
            }
        }
        delta
    }
}

impl RecallSimulation {
    /// Context window fill ratio in `0.0..=1.0`.
    pub fn budget_fill_ratio(&self) -> f32 {
        if self.budget_tokens == 0 {
            return 0.0;
        }
        (self.used_tokens as f32 / self.budget_tokens as f32).clamp(0.0, 1.0)
    }

    /// Focus score = `1.0 - cognitive_entropy`, expressed as 0..=100%.
    pub fn focus_pct(&self) -> u8 {
        ((1.0 - self.cognitive_entropy.clamp(0.0, 1.0)) * 100.0).round() as u8
    }

    /// IDs of included memories flagged as near-duplicates (useful for one-click muting).
    pub fn redundant_hit_ids(&self) -> Vec<String> {
        self.hits
            .iter()
            .filter(|h| h.included_in_budget && h.redundant_of.is_some())
            .map(|h| h.id.clone())
            .collect()
    }

    fn prompt_hits(&self) -> Vec<&RecallHit> {
        let mut included: Vec<&RecallHit> =
            self.hits.iter().filter(|h| h.included_in_budget).collect();
        included.sort_by_key(|h| h.prompt_slot.unwrap_or(usize::MAX));
        included
    }

    /// Capture exactly the memories that would be copied, in prompt order.
    pub fn prompt_baseline(&self) -> PromptBaseline {
        PromptBaseline {
            entries: self
                .prompt_hits()
                .into_iter()
                .map(|hit| (hit.id.clone(), hit.preview.clone()))
                .collect(),
            tokens: self.used_tokens,
        }
    }

    /// Format the budget-included memories into a ready-to-paste prompt block.
    pub fn format_prompt(&self, format: RecallExportFormat) -> String {
        let included = self.prompt_hits();
        if included.is_empty() {
            return String::new();
        }

        let mut out = String::new();
        match format {
            RecallExportFormat::Plain => {
                for (ix, hit) in included.iter().enumerate() {
                    if ix > 0 {
                        out.push_str("\n\n");
                    }
                    out.push_str(&format!(
                        "[memos:{} | {} | {} | score={:.0}%]\n{}",
                        hit.short_id,
                        hit.namespace,
                        hit.node_type,
                        hit.signals.total * 100.0,
                        hit.content.trim()
                    ));
                }
            }
            RecallExportFormat::Markdown => {
                let title = if self.query.trim().is_empty() {
                    "MemOS Simulated Context".to_string()
                } else {
                    format!("MemOS Recall Context: \"{}\"", self.query.trim())
                };
                out.push_str(&format!("# {title}\n"));
                if let Some(ts) = self.as_of_ms {
                    out.push_str(&format!("_As of {}_\n", format_timestamp_ms(ts)));
                }
                for hit in &included {
                    out.push_str(&format!(
                        "\n## [{slot}] {id} ({ns} · {kind} · {score:.0}%)\n\n{body}\n",
                        slot = hit.prompt_slot.unwrap_or(hit.relevance_rank),
                        id = hit.short_id,
                        ns = hit.namespace,
                        kind = hit.node_type,
                        score = hit.signals.total * 100.0,
                        body = hit.content.trim(),
                    ));
                }
            }
        }
        out
    }
}

/// Options for running a Recall X-Ray simulation.
#[derive(Clone, Debug)]
pub struct RecallQueryOptions {
    pub query: String,
    /// Minimum percentage of distinct query terms with direct evidence.
    pub min_coverage: u8,
    pub namespace: Option<String>,
    pub as_of_ms: Option<i64>,
    pub budget_tokens: usize,
    pub u_shape_ordered: bool,
    pub include_quarantined: bool,
    /// Memory IDs to exclude in a non-destructive counterfactual What-If replay.
    pub excluded_ids: Vec<String>,
}

impl Default for RecallQueryOptions {
    fn default() -> Self {
        Self {
            query: String::new(),
            min_coverage: 0,
            namespace: None,
            as_of_ms: None,
            budget_tokens: RecallBudget::Tokens2k.max_tokens(),
            u_shape_ordered: true,
            include_quarantined: false,
            excluded_ids: Vec::new(),
        }
    }
}

/// Raw row loaded from SQLite before scoring.
struct RawRecallRow {
    id: String,
    corrected_from: Option<String>,
    content: String,
    node_type: String,
    namespace: String,
    provenance: String,
    importance: f32,
    trust_score: f32,
    access_count: i64,
    created_at: i64,
    updated_at: i64,
    last_accessed_at: i64,
    valid_from_ms: Option<i64>,
    valid_to_ms: Option<i64>,
    has_contradiction: bool,
    quarantined: bool,
    fts_rank: Option<f64>,
}

/// Conservative token estimate (matching `context_pack.rs`: `ceil(chars / 4)` + header overhead).
pub fn estimate_memory_tokens(content: &str) -> usize {
    let body_tokens = content.chars().count().div_ceil(4);
    body_tokens.saturating_add(16)
}

/// Compute 4-signal retrieval breakdown for a candidate memory.
pub fn score_candidate(
    lexical_raw: f32,
    has_query: bool,
    importance: f32,
    trust_score: f32,
    age_ms: i64,
    access_count: i64,
    has_contradiction: bool,
) -> SignalBreakdown {
    let lex = lexical_raw.clamp(0.0, 1.0);
    let imp = importance.clamp(0.0, 1.0);
    let tru = trust_score.clamp(0.0, 1.0);

    // Ebbinghaus exponential decay reinforced logarithmically by read count.
    let age_days = (age_ms.max(0) as f64) / (MS_PER_DAY as f64);
    let decay = (-age_days * std::f64::consts::LN_2 / RECENCY_HALF_LIFE_DAYS).exp();
    let reinforcement = 1.0 + 0.15 * ((1.0 + access_count.max(0) as f64).ln());
    let rec = (decay * reinforcement).clamp(0.0, 1.0) as f32;

    let (w_lex, w_imp, w_tru, w_rec) = if has_query {
        (0.42_f32, 0.24_f32, 0.16_f32, 0.18_f32)
    } else {
        (0.0_f32, 0.40_f32, 0.25_f32, 0.35_f32)
    };

    let mut lexical_contrib = w_lex * lex;
    let mut importance_contrib = w_imp * imp;
    let mut trust_contrib = w_tru * tru;
    let mut recency_contrib = w_rec * rec;

    // Contradicted memories take a modest 10% confidence damping so unresolved
    // conflicts are visibly penalized without hiding them from debugging.
    if has_contradiction {
        lexical_contrib *= 0.90;
        importance_contrib *= 0.90;
        trust_contrib *= 0.90;
        recency_contrib *= 0.90;
    }

    let total =
        (lexical_contrib + importance_contrib + trust_contrib + recency_contrib).clamp(0.0, 1.0);

    SignalBreakdown {
        lexical_raw: lex,
        importance_raw: imp,
        trust_raw: tru,
        recency_raw: rec,
        lexical_contrib,
        importance_contrib,
        trust_contrib,
        recency_contrib,
        total,
    }
}

/// Apply U-shape attention ordering to a relevance-ranked slice of indices.
///
/// Highest-signal items go to the *start* and *end* of the prompt (indices
/// `0, 2, 4, ...` forward from the start; `1, 3, 5, ...` backward from the
/// end) so weaker items sit in the middle, countering lost-in-the-middle
/// attention decay in long contexts.
pub fn u_shape_permutation(len: usize) -> Vec<usize> {
    if len <= 2 {
        return (0..len).collect();
    }
    let mut front = Vec::with_capacity(len.div_ceil(2));
    let mut back = Vec::with_capacity(len / 2);
    for idx in 0..len {
        if idx % 2 == 0 {
            front.push(idx);
        } else {
            back.push(idx);
        }
    }
    back.reverse();
    front.extend(back);
    front
}

/// Normalized Shannon entropy of candidate relevance scores (`0.0..=1.0`).
///
/// Returns `0.0` for 0 or 1 candidates. Higher values mean scores are spread
/// evenly across many candidates (diffuse recall); lower values mean a sharp
/// top-of-list winner.
pub fn compute_cognitive_entropy(scores: &[f32]) -> f32 {
    if scores.len() <= 1 {
        return 0.0;
    }
    let sum: f64 = scores.iter().map(|&s| (s.max(0.0001)) as f64).sum();
    if sum <= 0.0 {
        return 0.0;
    }
    let mut h = 0.0_f64;
    for &s in scores {
        let p = (s.max(0.0001) as f64) / sum;
        if p > 0.0 {
            h -= p * p.ln();
        }
    }
    let max_h = (scores.len() as f64).ln();
    if max_h <= 0.0 {
        0.0
    } else {
        (h / max_h).clamp(0.0, 1.0) as f32
    }
}

/// Compute lexical overlap score in `0.0..=1.0` combining FTS5 rank (if present)
/// with exact term coverage in the memory text.
fn lexical_signal(content: &str, terms: &[String], fts_rank: Option<f64>) -> f32 {
    if terms.is_empty() {
        return 0.0;
    }
    let lower = content.to_lowercase();
    let words: Vec<_> = lower.split(|c: char| !c.is_alphanumeric()).collect();
    let matched = terms
        .iter()
        .filter(|t| words.iter().any(|word| word.starts_with(t.as_str())))
        .count();
    let coverage = matched as f32 / terms.len() as f32;

    if let Some(bm25) = fts_rank {
        // SQLite FTS5 bm25() returns negative numbers where more negative = better match.
        let strength = ((-bm25).max(0.0) / (1.0 + (-bm25).max(0.0))) as f32;
        (0.55 * coverage + 0.45 * strength).clamp(0.0, 1.0)
    } else {
        coverage.clamp(0.0, 1.0)
    }
}

fn now_epoch_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Check if a memory row is valid at point-in-time `point_ms` under bitemporal rules.
fn is_valid_at(row: &RawRecallRow, point_ms: i64) -> bool {
    if row.created_at > point_ms {
        return false;
    }
    if let Some(vf) = row.valid_from_ms
        && vf > point_ms
    {
        return false;
    }
    if let Some(vt) = row.valid_to_ms
        && vt <= point_ms
    {
        return false;
    }
    true
}

impl ReadOnlyStore {
    /// Run a local Recall X-Ray & Bitemporal Time-Travel simulation against this store.
    pub fn simulate_recall(&self, opts: &RecallQueryOptions) -> Result<RecallSimulation, DbError> {
        let t0 = Instant::now();
        let now_ms = now_epoch_ms();
        let eval_ms = opts.as_of_ms.unwrap_or(now_ms);
        let terms = search_tokens(&opts.query);
        let fts_terms = build_fts_terms(&opts.query);
        let has_query = !terms.is_empty();

        let mut raw_rows = self.fetch_recall_candidates(opts, &terms, &fts_terms, eval_ms)?;
        let mut withheld = HashSet::new();
        raw_rows.retain(|row| {
            let keep = opts.min_coverage == 0
                || row.corrected_from.is_some()
                || meets_coverage(&row.content, &terms, opts.min_coverage);
            if !keep {
                withheld.insert(row.id.clone());
            }
            keep
        });

        let excluded_set: HashSet<&str> = opts.excluded_ids.iter().map(String::as_str).collect();
        let baseline_included: HashSet<String> = if excluded_set.is_empty() {
            HashSet::new()
        } else {
            score_and_pack(
                &raw_rows,
                &terms,
                has_query,
                eval_ms,
                opts.budget_tokens,
                false,
                opts.include_quarantined,
                None,
            )
            .into_iter()
            .filter(|h| h.included_in_budget)
            .map(|h| h.id)
            .collect()
        };

        let muted_hits: Vec<GainedMemorySummary> = if excluded_set.is_empty() {
            Vec::new()
        } else {
            raw_rows
                .iter()
                .filter(|r| excluded_set.contains(r.id.as_str()))
                .map(|r| GainedMemorySummary {
                    id: r.id.clone(),
                    short_id: short_id(&r.id),
                    preview: make_single_line_preview(&r.content, 120),
                    namespace: r.namespace.clone(),
                    created_at: r.created_at,
                })
                .collect()
        };

        let mut as_of_hits = score_and_pack(
            &raw_rows,
            &terms,
            has_query,
            eval_ms,
            opts.budget_tokens,
            opts.u_shape_ordered,
            opts.include_quarantined,
            if excluded_set.is_empty() {
                None
            } else {
                Some(&excluded_set)
            },
        );

        let mut what_if_promoted_count = 0usize;
        if !excluded_set.is_empty() {
            for hit in &mut as_of_hits {
                if hit.included_in_budget && !baseline_included.contains(&hit.id) {
                    hit.promoted_by_what_if = true;
                    what_if_promoted_count += 1;
                }
            }
        }

        let (redundant_count, redundant_wasted_tokens) =
            detect_in_context_redundancy(&mut as_of_hits);

        let mut diff_gained_since = 0usize;
        let mut diff_lost_since = 0usize;
        let mut diff_shifted = 0usize;
        let mut gained_since = Vec::new();

        if opts.as_of_ms.is_some() {
            let mut now_rows = self.fetch_recall_candidates(opts, &terms, &fts_terms, now_ms)?;
            now_rows.retain(|row| {
                opts.min_coverage == 0
                    || row.corrected_from.is_some()
                    || meets_coverage(&row.content, &terms, opts.min_coverage)
            });
            let now_hits = score_and_pack(
                &now_rows,
                &terms,
                has_query,
                now_ms,
                opts.budget_tokens,
                false,
                opts.include_quarantined,
                if excluded_set.is_empty() {
                    None
                } else {
                    Some(&excluded_set)
                },
            );
            let now_ranks: HashMap<&str, usize> = now_hits
                .iter()
                .map(|h| (h.id.as_str(), h.relevance_rank))
                .collect();
            let as_of_ids: HashSet<String> = as_of_hits.iter().map(|h| h.id.clone()).collect();

            for hit in &mut as_of_hits {
                match now_ranks.get(hit.id.as_str()) {
                    None => {
                        hit.diff = TimeDiffBadge::LostByNow;
                        diff_lost_since += 1;
                    }
                    Some(&now_rank) => {
                        let delta = hit.relevance_rank as i32 - now_rank as i32;
                        if delta != 0 {
                            hit.diff = TimeDiffBadge::RankShifted(delta);
                            diff_shifted += 1;
                        }
                    }
                }
            }

            for now_hit in &now_hits {
                if !as_of_ids.contains(now_hit.id.as_str()) {
                    diff_gained_since += 1;
                    if gained_since.len() < 8 {
                        gained_since.push(GainedMemorySummary {
                            id: now_hit.id.clone(),
                            short_id: now_hit.short_id.clone(),
                            preview: now_hit.preview.clone(),
                            namespace: now_hit.namespace.clone(),
                            created_at: now_hit.created_at,
                        });
                    }
                }
            }
        }

        let scores: Vec<f32> = as_of_hits.iter().map(|h| h.signals.total).collect();
        let cognitive_entropy = compute_cognitive_entropy(&scores);
        let candidate_count = as_of_hits.len();
        let included_count = as_of_hits.iter().filter(|h| h.included_in_budget).count();
        let dropped_count = candidate_count.saturating_sub(included_count);
        let used_tokens: usize = as_of_hits
            .iter()
            .filter(|h| h.included_in_budget)
            .map(|h| h.tokens)
            .sum();

        let cut_ids = as_of_hits
            .iter()
            .filter(|hit| !hit.included_in_budget)
            .map(|hit| hit.id.clone())
            .collect();
        as_of_hits
            .retain(|hit| hit.included_in_budget || hit.relevance_rank <= RECALL_LAB_DISPLAY_LIMIT);

        Ok(RecallSimulation {
            query: opts.query.clone(),
            namespace: opts.namespace.clone(),
            as_of_ms: opts.as_of_ms,
            reference_now_ms: now_ms,
            budget_tokens: opts.budget_tokens,
            used_tokens,
            u_shape_ordered: opts.u_shape_ordered,
            candidate_count,
            included_count,
            dropped_count,
            elapsed_us: t0.elapsed().as_micros() as u64,
            cognitive_entropy,
            hits: as_of_hits,
            cut_ids,
            min_coverage: opts.min_coverage,
            withheld_count: withheld.len(),
            withheld,
            abstained: included_count == 0,
            diff_gained_since,
            diff_lost_since,
            diff_shifted,
            gained_since,
            muted_hits,
            what_if_promoted_count,
            redundant_count,
            redundant_wasted_tokens,
        })
    }

    fn fetch_recall_candidates(
        &self,
        opts: &RecallQueryOptions,
        terms: &[String],
        fts_terms: &[String],
        point_ms: i64,
    ) -> Result<Vec<RawRecallRow>, DbError> {
        let mut rows = self.query_recall_rows(opts, terms, fts_terms, point_ms, None)?;
        let mut targets = self.correction_targets(opts, terms, fts_terms, point_ms)?;
        if !targets.is_empty() {
            for row in &mut rows {
                row.corrected_from = targets.remove(&row.id);
            }
            if !targets.is_empty() {
                let ids = serde_json::json!(targets.keys().collect::<Vec<_>>()).to_string();
                let mut current =
                    self.query_recall_rows(opts, terms, fts_terms, point_ms, Some(ids))?;
                for row in &mut current {
                    row.corrected_from = targets.remove(&row.id);
                }
                rows.extend(current);
            }
        }
        Ok(rows)
    }

    fn query_recall_rows(
        &self,
        opts: &RecallQueryOptions,
        terms: &[String],
        fts_terms: &[String],
        point_ms: i64,
        target_ids: Option<String>,
    ) -> Result<Vec<RawRecallRow>, DbError> {
        let schema = self.schema();
        if !schema.has_table("nodes") || (!opts.query.trim().is_empty() && terms.is_empty()) {
            return Ok(Vec::new());
        }

        let col = |name: &str, fallback: &str| {
            if schema.has_col("nodes", name) {
                format!("n.{name}")
            } else {
                format!("{fallback} AS {name}")
            }
        };

        let type_col = col("type", "'fact'");
        let ns_col = col("namespace", "'default'");
        let prov_col = col("provenance", "''");
        let imp_col = col("importance", "0.5");
        let trust_col = col("trust_score", "1.0");
        let acc_col = col("access_count", "0");
        let created_col = col("created_at", "0");
        let updated_col = col("updated_at", "0");
        let last_acc_col = col("last_accessed", "0");
        let vf_col = col("valid_from", "NULL");
        let vt_col = col("valid_to", "NULL");
        let quar_col = col("quarantined", "0");

        let contra_expr = if schema.has_col("contradictions", "node_a")
            && schema.has_col("contradictions", "node_b")
        {
            let active = if schema.has_col("contradictions", "status") {
                "COALESCE(status, 'unresolved') = 'unresolved'"
            } else if schema.has_col("contradictions", "resolved") {
                "COALESCE(resolved, 0) = 0"
            } else {
                "1"
            };
            // Only the first endpoint leads an index. Build membership once
            // instead of scanning the second endpoint for every candidate.
            format!(
                "n.id IN (SELECT node_a FROM contradictions WHERE {active} \
                 UNION ALL SELECT node_b FROM contradictions WHERE {active})"
            )
        } else {
            "0".to_string()
        };

        let use_fts =
            target_ids.is_none() && !fts_terms.is_empty() && schema.has_table("nodes_fts");
        let mut params: Vec<SqlValue> = Vec::new();
        let mut where_parts: Vec<String> = Vec::new();

        schema.add_recall_window(
            "n",
            point_ms,
            opts.include_quarantined,
            &mut where_parts,
            &mut params,
        );

        if let Some(ns) = opts.namespace.as_deref().filter(|s| !s.trim().is_empty()) {
            where_parts.push(if schema.has_col("nodes", "namespace") {
                "n.namespace = ?".to_string()
            } else {
                "'default' = ?".to_string()
            });
            params.push(SqlValue::Text(ns.trim().to_string()));
        }

        let sql = if use_fts {
            let fts_match = fts_terms.join(" OR ");
            params.insert(0, SqlValue::Text(fts_match));
            let extra_where = if where_parts.is_empty() {
                String::new()
            } else {
                format!(" AND {}", where_parts.join(" AND "))
            };
            format!(
                "SELECT n.id, n.content, {type_col}, {ns_col}, {prov_col}, \
                 {imp_col}, {trust_col}, {acc_col}, {created_col}, {updated_col}, \
                 {last_acc_col}, {vf_col}, {vt_col}, {contra_expr}, {quar_col}, \
                 bm25(nodes_fts) \
                 FROM nodes_fts f \
                 JOIN nodes n ON n.rowid = f.rowid \
                 WHERE nodes_fts MATCH ?{extra_where} \
                 ORDER BY bm25(nodes_fts) ASC, n.id ASC \
                 LIMIT {}",
                RECALL_LAB_CANDIDATE_CAP
            )
        } else {
            if let Some(ids) = target_ids {
                where_parts.push("n.id IN (SELECT value FROM json_each(?))".into());
                params.push(SqlValue::Text(ids));
            } else if !terms.is_empty() {
                let mut like_clauses = Vec::new();
                for t in terms {
                    like_clauses.push("LOWER(n.content) LIKE ?".to_string());
                    params.push(SqlValue::Text(format!("%{}%", t.to_ascii_lowercase())));
                }
                where_parts.push(format!("({})", like_clauses.join(" OR ")));
            }
            let where_sql = if where_parts.is_empty() {
                String::new()
            } else {
                format!(" WHERE {}", where_parts.join(" AND "))
            };
            format!(
                "SELECT n.id, n.content, {type_col}, {ns_col}, {prov_col}, \
                 {imp_col}, {trust_col}, {acc_col}, {created_col}, {updated_col}, \
                 {last_acc_col}, {vf_col}, {vt_col}, {contra_expr}, {quar_col}, \
                 NULL \
                 FROM nodes n{where_sql} \
                 ORDER BY COALESCE(updated_at, created_at) DESC, n.id ASC \
                 LIMIT {}",
                RECALL_LAB_CANDIDATE_CAP
            )
        };

        let mut stmt = self
            .conn()
            .prepare(&sql)
            .map_err(|e| DbError::from_sqlite(&e, false))?;
        let rows = stmt
            .query_map(rusqlite::params_from_iter(params.iter()), |row| {
                let created_raw: i64 = row.get::<_, Option<i64>>(8)?.unwrap_or(0);
                let updated_raw: i64 = row.get::<_, Option<i64>>(9)?.unwrap_or(created_raw);
                let last_acc_raw: i64 = row.get::<_, Option<i64>>(10)?.unwrap_or(0);
                let vf_raw: Option<i64> = row.get(11)?;
                let vt_raw: Option<i64> = row.get(12)?;
                Ok(RawRecallRow {
                    id: row.get::<_, String>(0)?,
                    corrected_from: None,
                    content: row.get::<_, Option<String>>(1)?.unwrap_or_default(),
                    node_type: row
                        .get::<_, Option<String>>(2)?
                        .unwrap_or_else(|| "fact".to_string()),
                    namespace: row
                        .get::<_, Option<String>>(3)?
                        .unwrap_or_else(|| "default".to_string()),
                    provenance: row.get::<_, Option<String>>(4)?.unwrap_or_default(),
                    importance: row.get::<_, Option<f64>>(5)?.unwrap_or(0.5) as f32,
                    trust_score: row.get::<_, Option<f64>>(6)?.unwrap_or(1.0) as f32,
                    access_count: row.get::<_, Option<i64>>(7)?.unwrap_or(0),
                    created_at: normalize_timestamp_ms(created_raw),
                    updated_at: normalize_timestamp_ms(updated_raw),
                    last_accessed_at: if last_acc_raw > 0 {
                        normalize_timestamp_ms(last_acc_raw)
                    } else {
                        0
                    },
                    valid_from_ms: vf_raw.filter(|&v| v > 0).map(normalize_timestamp_ms),
                    valid_to_ms: vt_raw.filter(|&v| v > 0).map(normalize_timestamp_ms),
                    has_contradiction: row.get::<_, i64>(13).unwrap_or(0) != 0,
                    quarantined: row.get::<_, i64>(14).unwrap_or(0) != 0,
                    fts_rank: row.get::<_, Option<f64>>(15).ok().flatten(),
                })
            })
            .map_err(|e| DbError::from_sqlite(&e, false))?;

        let mut out = Vec::new();
        for row in rows.flatten() {
            out.push(row);
        }
        Ok(out)
    }
}

#[allow(clippy::too_many_arguments)]
fn score_and_pack(
    raw_rows: &[RawRecallRow],
    terms: &[String],
    has_query: bool,
    point_ms: i64,
    budget_tokens: usize,
    u_shape_ordered: bool,
    include_quarantined: bool,
    excluded_ids: Option<&HashSet<&str>>,
) -> Vec<RecallHit> {
    let mut hits: Vec<RecallHit> = raw_rows
        .iter()
        .filter(|row| {
            if let Some(excluded) = excluded_ids
                && excluded.contains(row.id.as_str())
            {
                return false;
            }
            if row.quarantined && !include_quarantined {
                return false;
            }
            is_valid_at(row, point_ms)
        })
        .map(|row| {
            let lex = if row.corrected_from.is_some() {
                1.0
            } else {
                lexical_signal(&row.content, terms, row.fts_rank)
            };
            let ref_ts = row.last_accessed_at.max(row.updated_at).max(row.created_at);
            let age_ms = point_ms.saturating_sub(ref_ts).max(0);
            let signals = score_candidate(
                lex,
                has_query,
                row.importance,
                row.trust_score,
                age_ms,
                row.access_count,
                row.has_contradiction,
            );
            let tokens = estimate_memory_tokens(&row.content);
            RecallHit {
                corrected_from: row.corrected_from.clone(),
                short_id: short_id(&row.id),
                preview: make_single_line_preview(&row.content, 160),
                id: row.id.clone(),
                content: row.content.clone(),
                node_type: row.node_type.clone(),
                namespace: row.namespace.clone(),
                provenance: row.provenance.clone(),
                importance: row.importance,
                trust_score: row.trust_score,
                access_count: row.access_count,
                created_at: row.created_at,
                updated_at: row.updated_at,
                valid_from_ms: row.valid_from_ms,
                valid_to_ms: row.valid_to_ms,
                has_contradiction: row.has_contradiction,
                quarantined: row.quarantined,
                tokens,
                relevance_rank: 0,
                prompt_slot: None,
                included_in_budget: false,
                promoted_by_what_if: false,
                redundant_of: None,
                redundant_overlap_pct: None,
                signals,
                diff: TimeDiffBadge::Unchanged,
            }
        })
        .collect();

    hits.sort_by(|a, b| {
        b.signals
            .total
            .total_cmp(&a.signals.total)
            .then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.id.cmp(&b.id))
    });

    // Assign 1-based relevance ranks and greedily pack whole memories under budget.
    let mut used = 0usize;
    let mut included_indices = Vec::new();
    for (ix, hit) in hits.iter_mut().enumerate() {
        hit.relevance_rank = ix + 1;
        if used.saturating_add(hit.tokens) <= budget_tokens {
            used = used.saturating_add(hit.tokens);
            hit.included_in_budget = true;
            included_indices.push(ix);
        }
    }

    // Assign prompt slots (linear or U-shape attention order).
    if u_shape_ordered && !included_indices.is_empty() {
        let perm = u_shape_permutation(included_indices.len());
        for (slot_ix, &pos) in perm.iter().enumerate() {
            let hit_ix = included_indices[pos];
            hits[hit_ix].prompt_slot = Some(slot_ix + 1);
        }
    } else {
        for (slot_ix, &hit_ix) in included_indices.iter().enumerate() {
            hits[hit_ix].prompt_slot = Some(slot_ix + 1);
        }
    }

    hits
}

/// Token-set Jaccard similarity in `0.0..=1.0` over normalized content words.
///
/// Used to detect near-duplicate memories competing for tokens in the same
/// simulated context window without requiring embeddings or network calls.
pub fn content_jaccard_similarity(a: &str, b: &str) -> f32 {
    let set_a = content_word_set(a);
    let set_b = content_word_set(b);
    if set_a.is_empty() || set_b.is_empty() {
        return 0.0;
    }
    let inter = set_a.intersection(&set_b).count();
    let union = set_a.len() + set_b.len() - inter;
    if union == 0 {
        0.0
    } else {
        (inter as f32) / (union as f32)
    }
}

fn content_word_set(text: &str) -> HashSet<String> {
    const STOPWORDS: &[&str] = &[
        "the", "and", "for", "with", "that", "this", "from", "are", "was", "were", "have", "has",
        "had", "not", "but", "you", "your", "our", "all", "can", "will", "just", "into", "about",
        "use", "uses", "using",
    ];
    text.to_ascii_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| w.len() >= 3 && !STOPWORDS.contains(w))
        .map(str::to_string)
        .collect()
}

const REDUNDANCY_JACCARD_THRESHOLD: f32 = 0.55;

/// Flag lower-ranked included hits whose content heavily overlaps an earlier
/// higher-ranked included hit, returning `(redundant_count, wasted_tokens)`.
fn detect_in_context_redundancy(hits: &mut [RecallHit]) -> (usize, usize) {
    let included_indices: Vec<usize> = hits
        .iter()
        .enumerate()
        .filter(|(_, h)| h.included_in_budget)
        .map(|(i, _)| i)
        .collect();
    if included_indices.len() <= 1 {
        return (0, 0);
    }

    let word_sets: Vec<HashSet<String>> = included_indices
        .iter()
        .map(|&i| content_word_set(&hits[i].content))
        .collect();

    let mut redundant_count = 0usize;
    let mut wasted_tokens = 0usize;

    for pos in 1..included_indices.len() {
        let cur_idx = included_indices[pos];
        let cur_set = &word_sets[pos];
        if cur_set.len() < 3 {
            continue;
        }
        let mut best_overlap: Option<(String, f32)> = None;
        for prev_pos in 0..pos {
            let prev_set = &word_sets[prev_pos];
            if prev_set.len() < 3 {
                continue;
            }
            let inter = cur_set.intersection(prev_set).count();
            let union = cur_set.len() + prev_set.len() - inter;
            if union == 0 {
                continue;
            }
            let jaccard = (inter as f32) / (union as f32);
            if jaccard >= REDUNDANCY_JACCARD_THRESHOLD {
                let replace = best_overlap
                    .as_ref()
                    .is_none_or(|(_, prev_best)| jaccard > *prev_best);
                if replace {
                    best_overlap =
                        Some((hits[included_indices[prev_pos]].short_id.clone(), jaccard));
                }
            }
        }
        if let Some((parent_short, jaccard)) = best_overlap {
            hits[cur_idx].redundant_of = Some(parent_short);
            hits[cur_idx].redundant_overlap_pct = Some((jaccard * 100.0).round() as u8);
            redundant_count += 1;
            wasted_tokens = wasted_tokens.saturating_add(hits[cur_idx].tokens);
        }
    }

    (redundant_count, wasted_tokens)
}

#[cfg(test)]
mod tests {
    use super::*;
    use rusqlite::Connection;

    #[test]
    fn recall_filters_before_the_cap_and_exports_every_included_slot() {
        let path = std::env::temp_dir().join(format!("eligible-{}.db", uuid::Uuid::new_v4()));
        let db = Connection::open(&path).unwrap();
        db.execute_batch(
            "CREATE TABLE nodes(id TEXT PRIMARY KEY,content TEXT,updated_at INTEGER,
                                quarantined INTEGER,expires_at INTEGER,valid_to INTEGER);
             WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i < 150)
             INSERT INTO nodes SELECT 'held-'||i,'canary held',1000+i,1,NULL,NULL FROM seq;
             INSERT INTO nodes VALUES ('expired','canary expired',502,0,2,NULL),
                 ('superseded','canary historical',501,0,NULL,2000);
             WITH RECURSIVE seq(i) AS (VALUES(1) UNION ALL SELECT i+1 FROM seq WHERE i < 50)
             INSERT INTO nodes SELECT 'ok-'||i,'canary live '||i,i,0,NULL,NULL FROM seq;",
        )
        .unwrap();
        drop(db);
        let sim = ReadOnlyStore::open(&path)
            .unwrap()
            .simulate_recall(&RecallQueryOptions {
                query: "canary".into(),
                budget_tokens: 8000,
                ..Default::default()
            })
            .unwrap();
        std::fs::remove_file(path).unwrap();
        assert_eq!(sim.included_count, 50);
        assert_eq!(
            sim.format_prompt(RecallExportFormat::Plain)
                .matches("canary live")
                .count(),
            50
        );
    }

    #[test]
    fn sample_recall_finds_both_sides_of_the_install_decision() {
        let sample = crate::core::store_init::SampleStore::new().unwrap();
        let store = ReadOnlyStore::open(sample.path()).unwrap();
        let all = store
            .simulate_recall(&RecallQueryOptions::default())
            .unwrap();
        assert_eq!(all.hits.iter().filter(|h| h.has_contradiction).count(), 2);

        let sim = store
            .simulate_recall(&RecallQueryOptions {
                query: "install dependencies".into(),
                namespace: Some("Atlas".into()),
                ..Default::default()
            })
            .unwrap();
        assert_eq!(sim.included_count, 2);
        for id in ["atlas-npm", "atlas-pnpm"] {
            assert!(sim.hits.iter().any(|h| h.id == id && h.has_contradiction));
        }
    }

    #[test]
    fn prompt_comparison_tracks_slots_and_whole_memories_not_candidate_rank() {
        let sample = crate::core::store_init::SampleStore::new().unwrap();
        let store = ReadOnlyStore::open(sample.path()).unwrap();
        let run = |order, budget| {
            store
                .simulate_recall(&RecallQueryOptions {
                    u_shape_ordered: order,
                    budget_tokens: budget,
                    ..Default::default()
                })
                .unwrap()
        };
        let original = run(false, 2048);
        let baseline = original.prompt_baseline();
        let reordered = baseline.compare(&run(true, 2048));
        assert_eq!(
            (reordered.added, reordered.removed, reordered.token_delta),
            (0, 0, 0)
        );
        assert!(reordered.moved > 0);
        assert!(baseline.compare(&original).changes.is_empty());

        let empty = run(false, 1);
        assert_eq!(empty.included_count, 0);
        let removed = baseline.compare(&empty);
        assert_eq!(removed.removed, 16);
        assert_eq!(removed.token_delta, -(original.used_tokens as i64));
        assert_eq!(removed.changes[0].slot, SlotChange::Removed(1));
    }

    #[test]
    fn recall_handles_legacy_stores_and_ignores_closed_conflicts() {
        for (column, open, closed) in [
            ("status TEXT", "'unresolved'", "'resolved'"),
            ("resolved INTEGER", "0", "1"),
        ] {
            let path = std::env::temp_dir().join(format!("recall-{}.db", uuid::Uuid::new_v4()));
            Connection::open(&path)
                .unwrap()
                .execute_batch(&format!(
                    "CREATE TABLE nodes (id TEXT PRIMARY KEY, content TEXT);
                     INSERT INTO nodes VALUES ('a','first'), ('b','second'), ('c','third');
                     CREATE TABLE contradictions (node_a TEXT, node_b TEXT, {column});
                     INSERT INTO contradictions VALUES ('a','b',{open}), ('b','c',{closed});"
                ))
                .unwrap();
            let sim = ReadOnlyStore::open(&path)
                .unwrap()
                .simulate_recall(&RecallQueryOptions {
                    namespace: Some("default".into()),
                    ..Default::default()
                })
                .unwrap();
            std::fs::remove_file(path).unwrap();
            assert_eq!(sim.hits.len(), 3);
            for hit in sim.hits {
                assert_eq!(hit.has_contradiction, hit.id != "c");
            }
        }
    }

    #[test]
    fn u_shape_places_highest_signals_at_edges() {
        assert_eq!(u_shape_permutation(0), Vec::<usize>::new());
        assert_eq!(u_shape_permutation(1), vec![0]);
        assert_eq!(u_shape_permutation(2), vec![0, 1]);
        // Ranks [0, 1, 2, 3, 4] -> start [0, 2, 4], end reversed [3, 1] => [0, 2, 4, 3, 1]
        // Rank 0 (best) is first, Rank 1 (2nd best) is last!
        assert_eq!(u_shape_permutation(5), vec![0, 2, 4, 3, 1]);
    }

    #[test]
    fn cognitive_entropy_distinguishes_sharp_vs_flat_recall() {
        let sharp = compute_cognitive_entropy(&[0.95, 0.05, 0.05, 0.05]);
        let flat = compute_cognitive_entropy(&[0.50, 0.50, 0.50, 0.50]);
        assert!(sharp < flat, "sharp={sharp} should be < flat={flat}");
        assert!((flat - 1.0).abs() < 0.01);
        assert_eq!(compute_cognitive_entropy(&[0.8]), 0.0);
    }

    #[test]
    fn parse_as_of_arg_handles_presets_and_epochs() {
        let now = 1_700_000_000_000_i64;
        assert_eq!(TimeTravelPreset::parse_as_of_arg("now", now).unwrap(), None);
        assert_eq!(
            TimeTravelPreset::parse_as_of_arg("24h", now).unwrap(),
            Some(now - 24 * MS_PER_HOUR)
        );
        assert_eq!(
            TimeTravelPreset::parse_as_of_arg("7d", now).unwrap(),
            Some(now - 7 * MS_PER_DAY)
        );
        assert!(TimeTravelPreset::parse_as_of_arg("bogus", now).is_err());
    }

    #[test]
    fn bitemporal_simulation_tracks_superseded_and_gained_memories() {
        let dir =
            std::env::temp_dir().join(format!("memos_recall_lab_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let db_path = dir.join("recall_lab.db");
        let _ = std::fs::remove_file(&db_path);
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE nodes (
                id TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                type TEXT DEFAULT 'fact',
                namespace TEXT DEFAULT 'default',
                provenance TEXT DEFAULT 'user',
                importance REAL DEFAULT 0.5,
                trust_score REAL DEFAULT 1.0,
                access_count INTEGER DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                last_accessed INTEGER DEFAULT 0,
                valid_from INTEGER,
                valid_to INTEGER,
                quarantined INTEGER DEFAULT 0
            );",
        )
        .unwrap();

        let now = now_epoch_ms();
        let day_ago = now - MS_PER_DAY;
        let week_ago = now - 7 * MS_PER_DAY;
        let two_weeks_ago = now - 14 * MS_PER_DAY;

        // Old auth fact valid two weeks ago, superseded 1 day ago.
        conn.execute(
            "INSERT INTO nodes (id, content, type, namespace, importance, trust_score, created_at, updated_at, valid_from, valid_to)
             VALUES (?1, ?2, 'decision', 'auth', 0.9, 1.0, ?3, ?3, ?3, ?4)",
            rusqlite::params![
                "mem-old-auth",
                "Auth uses JWT cookies with 24h TTL",
                two_weeks_ago,
                day_ago
            ],
        )
        .unwrap();

        // New auth fact created 1 day ago (replaces old).
        conn.execute(
            "INSERT INTO nodes (id, content, type, namespace, importance, trust_score, created_at, updated_at, valid_from, valid_to)
             VALUES (?1, ?2, 'decision', 'auth', 0.95, 1.0, ?3, ?3, ?3, NULL)",
            rusqlite::params![
                "mem-new-auth",
                "Auth migrated to OAuth2 PKCE with short-lived access tokens",
                day_ago
            ],
        )
        .unwrap();

        drop(conn);

        let store = ReadOnlyStore::open(&db_path).unwrap();

        // As of 7 days ago: only mem-old-auth existed and was valid; by now it was lost,
        // and mem-new-auth was gained since then.
        let sim = store
            .simulate_recall(&RecallQueryOptions {
                query: "Auth".to_string(),
                as_of_ms: Some(week_ago),
                budget_tokens: 2_000,
                u_shape_ordered: true,
                ..Default::default()
            })
            .unwrap();

        assert_eq!(sim.hits.len(), 1);
        assert_eq!(sim.hits[0].id, "mem-old-auth");
        assert_eq!(sim.hits[0].diff, TimeDiffBadge::LostByNow);
        assert_eq!(sim.diff_lost_since, 1);
        assert_eq!(sim.diff_gained_since, 1);
        assert_eq!(sim.gained_since[0].id, "mem-new-auth");

        // As of now: only mem-new-auth is valid!
        let sim_now = store
            .simulate_recall(&RecallQueryOptions {
                query: "Auth".to_string(),
                as_of_ms: None,
                budget_tokens: 2_000,
                u_shape_ordered: true,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(sim_now.hits.len(), 1);
        assert_eq!(sim_now.hits[0].id, "mem-new-auth");
        assert!(sim_now.hits[0].included_in_budget);
        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn what_if_exclusion_promotes_cut_memory_and_flags_near_duplicates() {
        let dir =
            std::env::temp_dir().join(format!("memos_recall_whatif_test_{}", std::process::id()));
        let _ = std::fs::create_dir_all(&dir);
        let db_path = dir.join("whatif.db");
        let _ = std::fs::remove_file(&db_path);
        let conn = Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE nodes (
                id TEXT PRIMARY KEY,
                content TEXT NOT NULL,
                type TEXT DEFAULT 'fact',
                namespace TEXT DEFAULT 'default',
                provenance TEXT DEFAULT 'user',
                importance REAL DEFAULT 0.5,
                trust_score REAL DEFAULT 1.0,
                access_count INTEGER DEFAULT 0,
                created_at INTEGER NOT NULL,
                updated_at INTEGER NOT NULL,
                last_accessed INTEGER DEFAULT 0,
                valid_from INTEGER,
                valid_to INTEGER,
                quarantined INTEGER DEFAULT 0
            );",
        )
        .unwrap();

        let now = now_epoch_ms();
        // Two near-duplicate high-importance memories + one distinct lower-importance memory.
        // Budget fits only 2 of the 3 memories; muting the duplicate should promote mem-3.
        let text_a = "Deploy pipeline runs cargo clippy warnings check before building windows msi installer";
        let text_b =
            "Deploy pipeline runs cargo clippy warnings check before building windows msi package";
        let text_c =
            "Database migrations require backup snapshot before altering sqlite schema tables";

        conn.execute(
            "INSERT INTO nodes (id, content, type, namespace, importance, trust_score, created_at, updated_at)
             VALUES (?1, ?2, 'fact', 'ops', 0.95, 1.0, ?3, ?3)",
            rusqlite::params!["mem-1", text_a, now],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO nodes (id, content, type, namespace, importance, trust_score, created_at, updated_at)
             VALUES (?1, ?2, 'fact', 'ops', 0.90, 1.0, ?3, ?3)",
            rusqlite::params!["mem-2", text_b, now - 1000],
        )
        .unwrap();
        conn.execute(
            "INSERT INTO nodes (id, content, type, namespace, importance, trust_score, created_at, updated_at)
             VALUES (?1, ?2, 'fact', 'ops', 0.50, 1.0, ?3, ?3)",
            rusqlite::params!["mem-3", text_c, now - 2000],
        )
        .unwrap();
        drop(conn);

        let store = ReadOnlyStore::open(&db_path).unwrap();
        let tight_budget = estimate_memory_tokens(text_a) + estimate_memory_tokens(text_b) + 4;

        let baseline = store
            .simulate_recall(&RecallQueryOptions {
                budget_tokens: tight_budget,
                u_shape_ordered: false,
                ..Default::default()
            })
            .unwrap();
        assert_eq!(baseline.included_count, 2);
        assert_eq!(baseline.dropped_count, 1);
        assert_eq!(baseline.redundant_count, 1);
        assert!(baseline.redundant_wasted_tokens > 0);
        assert_eq!(baseline.redundant_hit_ids(), vec!["mem-2".to_string()]);

        // Counterfactual What-If: mute the near-duplicate mem-2 -> mem-3 promotes into budget!
        let what_if = store
            .simulate_recall(&RecallQueryOptions {
                budget_tokens: tight_budget,
                u_shape_ordered: false,
                excluded_ids: vec!["mem-2".to_string()],
                ..Default::default()
            })
            .unwrap();
        assert_eq!(what_if.muted_hits.len(), 1);
        assert_eq!(what_if.what_if_promoted_count, 1);
        assert_eq!(what_if.redundant_count, 0);
        let mem3 = what_if.hits.iter().find(|h| h.id == "mem-3").unwrap();
        assert!(mem3.included_in_budget);
        assert!(mem3.promoted_by_what_if);

        let diff = baseline.prompt_baseline().compare(&what_if);
        assert_eq!((diff.added, diff.removed, diff.moved), (1, 1, 0));
        assert_eq!(diff.changes[0].preview, text_c);
        assert_eq!(diff.changes[1].preview, text_b);

        drop(store);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
