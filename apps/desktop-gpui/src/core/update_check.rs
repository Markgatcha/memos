//! Opt-in release update checker (strictly off by default).
//!
//! MemOS Desktop makes zero network calls unless the user explicitly enables
//! automatic update checks in Settings or clicks "Check for updates". When
//! invoked, this module sends a single unauthenticated GET request to the
//! public GitHub Releases API with no store data, no user identifiers, and no
//! telemetry headers.

use serde::Deserialize;

pub const GITHUB_RELEASES_API: &str =
    "https://api.github.com/repos/Markgatcha/memos/releases/latest";
pub const GITHUB_RELEASES_PAGE: &str = "https://github.com/Markgatcha/memos/releases";

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct UpdateInfo {
    pub latest_version: String,
    pub release_url: String,
    pub is_newer: bool,
}

#[derive(Deserialize)]
struct GitHubRelease {
    tag_name: String,
    html_url: Option<String>,
}

/// Strip common release tag prefixes (`desktop-v`, `v`) and parse `(major, minor, patch)`.
fn parse_semver_triple(raw: &str) -> Option<(u64, u64, u64)> {
    let trimmed = raw.trim();
    let stripped = trimmed
        .strip_prefix("desktop-v")
        .or_else(|| trimmed.strip_prefix("desktop-"))
        .or_else(|| trimmed.strip_prefix('v'))
        .unwrap_or(trimmed);
    let core = stripped.split(['-', '+']).next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u64>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u64>().ok()?;
    Some((major, minor, patch))
}

/// Returns `true` when `latest` is strictly newer than `current` by semantic version.
pub fn is_newer_version(current: &str, latest: &str) -> bool {
    match (parse_semver_triple(current), parse_semver_triple(latest)) {
        (Some(cur), Some(lat)) => lat > cur,
        _ => false,
    }
}

/// Parse a GitHub Releases API JSON payload into an [`UpdateInfo`].
pub fn parse_github_release_json(current: &str, body: &str) -> Result<UpdateInfo, String> {
    let release: GitHubRelease =
        serde_json::from_str(body).map_err(|e| format!("Invalid release response: {e}"))?;
    let latest_version = release.tag_name.trim().to_string();
    if latest_version.is_empty() {
        return Err("Release response missing tag_name".to_string());
    }
    let release_url = release
        .html_url
        .filter(|u| u.starts_with("https://github.com/"))
        .unwrap_or_else(|| GITHUB_RELEASES_PAGE.to_string());
    let is_newer = is_newer_version(current, &latest_version);
    Ok(UpdateInfo {
        latest_version,
        release_url,
        is_newer,
    })
}

/// Query GitHub Releases for the latest version. Only call on explicit user opt-in.
#[cfg(feature = "gui")]
pub fn check_for_updates_blocking(current: &str) -> Result<UpdateInfo, String> {
    let agent = ureq::Agent::new_with_config(
        ureq::config::Config::builder()
            .timeout_global(Some(std::time::Duration::from_secs(8)))
            .build(),
    );
    let mut response = agent
        .get(GITHUB_RELEASES_API)
        .header("Accept", "application/vnd.github+json")
        .header("User-Agent", &format!("memos-desktop/{current}"))
        .call()
        .map_err(|e| format!("Could not reach GitHub Releases: {e}"))?;
    let body = response
        .body_mut()
        .read_to_string()
        .map_err(|e| format!("Failed reading release metadata: {e}"))?;
    parse_github_release_json(current, &body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn semver_comparison_handles_prefixes_and_prereleases() {
        assert!(is_newer_version("0.1.0", "v0.2.0"));
        assert!(is_newer_version("0.1.0", "desktop-v1.0.0"));
        assert!(is_newer_version("1.2.3", "1.2.4"));
        assert!(!is_newer_version("1.2.3", "v1.2.3"));
        assert!(!is_newer_version("1.2.3", "v1.2.2"));
        assert!(!is_newer_version("0.1.0", "not-a-version"));
    }

    #[test]
    fn parse_github_release_json_extracts_version_and_safe_url() {
        let json = r#"{
            "tag_name": "desktop-v1.0.0",
            "html_url": "https://github.com/Markgatcha/memos/releases/tag/desktop-v1.0.0"
        }"#;
        let info = parse_github_release_json("0.1.0", json).expect("parse");
        assert!(info.is_newer);
        assert_eq!(info.latest_version, "desktop-v1.0.0");
        assert_eq!(
            info.release_url,
            "https://github.com/Markgatcha/memos/releases/tag/desktop-v1.0.0"
        );

        // Non-GitHub URL falls back to the canonical releases page.
        let untrusted = r#"{"tag_name": "v0.1.0", "html_url": "https://evil.example/x"}"#;
        let info2 = parse_github_release_json("0.1.0", untrusted).expect("parse");
        assert!(!info2.is_newer);
        assert_eq!(info2.release_url, GITHUB_RELEASES_PAGE);
    }
}
