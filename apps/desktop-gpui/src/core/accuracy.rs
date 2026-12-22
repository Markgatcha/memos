//! Labeled prompt checks. The inspector never invents labels for a real store.

use std::io::Read;
use std::path::Path;

use serde::{Deserialize, Serialize};

use super::db::ReadOnlyStore;
use super::recall_lab::RecallQueryOptions;

const SAMPLE: &str = r#"[
    {"query":"pnpm install","expected":["atlas-pnpm"],"forbidden":["atlas-npm"]},
    {"query":"frozen lockfile","expected":["ci"]},
    {"query":"cache trail maps","expected":["cache"]},
    {"query":"proof grayscale","expected":["proof"]},
    {"query":"heliotrope airship","abstain":true}
]"#;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Label {
    query: String,
    #[serde(default)]
    expected: Vec<String>,
    #[serde(default)]
    forbidden: Vec<String>,
    #[serde(default)]
    abstain: bool,
}

#[derive(Default, Debug, Serialize)]
pub struct Scorecard {
    pub passed: usize,
    pub hits: usize,
    pub answerable: usize,
    pub false_answers: usize,
    pub forbidden_hits: usize,
    pub cases: Vec<CaseResult>,
}

#[derive(Debug, Serialize)]
pub struct CaseResult {
    pub query: String,
    pub passed: bool,
    pub missing: Vec<String>,
    pub unwanted: Vec<String>,
    pub false_answer: bool,
    pub included: Vec<String>,
}

impl CaseResult {
    pub fn summary(&self) -> String {
        if self.passed && self.included.is_empty() {
            return "Correctly abstained".into();
        }
        if self.passed {
            return "All expected IDs included".into();
        }
        let mut parts = Vec::new();
        if !self.missing.is_empty() {
            parts.push(format!("Missing: {}", self.missing.join(", ")));
        }
        if !self.unwanted.is_empty() {
            parts.push(format!("Unwanted: {}", self.unwanted.join(", ")));
        }
        if self.false_answer {
            parts.push("Expected an empty prompt".into());
        }
        parts.join(" / ")
    }
}

impl ReadOnlyStore {
    pub fn accuracy(
        &self,
        path: Option<&Path>,
        sample: bool,
        settings: &RecallQueryOptions,
    ) -> Result<Scorecard, String> {
        let raw = if sample && path.is_none() {
            SAMPLE.to_owned()
        } else {
            let fallback = self.path().with_extension("accuracy.json");
            let file = std::fs::File::open(path.unwrap_or(&fallback)).map_err(
                |_| "Cannot open labels. Place <store-name>.accuracy.json beside the database.",
            )?;
            if !file
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= 1_048_576)
            {
                return Err("Use a JSON file no larger than 1 MiB.".into());
            }
            let mut text = String::new();
            file.take(1_048_577)
                .read_to_string(&mut text)
                .map_err(|_| "Cannot read UTF-8 labels.")?;
            text
        };
        let labels: Vec<Label> = serde_json::from_str(&raw).map_err(|e| {
            format!(
                "Check accuracy JSON near line {}, column {}.",
                e.line(),
                e.column()
            )
        })?;
        if !(1..=100).contains(&labels.len()) {
            return Err("Provide 1 to 100 labeled queries.".into());
        }
        let mut report = Scorecard::default();
        for (i, label) in labels.into_iter().enumerate() {
            if label.query.trim().is_empty()
                || label.query.len() > 1024
                || label.abstain != label.expected.is_empty()
                || label
                    .expected
                    .iter()
                    .chain(&label.forbidden)
                    .any(|id| id.trim().is_empty())
                || label.expected.iter().any(|id| label.forbidden.contains(id))
            {
                return Err(format!(
                    "Case {}: provide a query and either expected IDs or abstain: true; do not forbid expected IDs.",
                    i + 1
                ));
            }
            let sim = self
                .simulate_recall(&RecallQueryOptions {
                    query: label.query.clone(),
                    ..settings.clone()
                })
                .map_err(|e| e.to_string())?;
            let included: Vec<_> = sim
                .hits
                .iter()
                .filter(|h| h.included_in_budget)
                .map(|h| h.id.clone())
                .collect();
            let missing: Vec<_> = label
                .expected
                .into_iter()
                .filter(|id| !included.contains(id))
                .collect();
            let unwanted: Vec<_> = label
                .forbidden
                .into_iter()
                .filter(|id| included.contains(id))
                .collect();
            let false_answer = label.abstain && !included.is_empty();
            let passed = missing.is_empty() && unwanted.is_empty() && !false_answer;
            report.passed += usize::from(passed);
            report.answerable += usize::from(!label.abstain);
            report.hits += usize::from(!label.abstain && missing.is_empty());
            report.false_answers += usize::from(false_answer);
            report.forbidden_hits += usize::from(!unwanted.is_empty());
            report.cases.push(CaseResult {
                query: label.query,
                passed,
                missing,
                unwanted,
                false_answer,
                included,
            });
        }
        Ok(report)
    }
}
