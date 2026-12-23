//! The slice of the GPUI app's `ThemePalette` the crash window uses, as plain sRGB hex.
//!
//! In `desktop-gpui` these live in `ui/views/mod.rs` as `gpui::Hsla` values, so even the colours
//! are behind the `gui` feature. The `hsla(..)` entries there were converted to hex by hand here.

use memos_desktop::core::settings::ThemeMode;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Palette {
    pub bg_app: u32,
    pub bg_panel: u32,
    pub bg_elevated: u32,
    pub bg_hover: u32,
    pub border: u32,
    pub text_primary: u32,
    pub text_secondary: u32,
    pub text_muted: u32,
    pub accent_soft: u32,
    pub accent_text: u32,
    pub danger: u32,
    pub success: u32,
}

pub const DARK: Palette = Palette {
    bg_app: 0x12100E,
    bg_panel: 0x1A1714,
    bg_elevated: 0x221E1A,
    bg_hover: 0x1F1B17,
    border: 0x2E2823,
    text_primary: 0xE8E1D5,
    text_secondary: 0xC9C0B2,
    text_muted: 0xA79D8F,
    accent_soft: 0x2A211B,
    accent_text: 0xE8E1D5,
    danger: 0xE56161,  // hsla(0, .72, .64)
    success: 0x7BBF9A,
};

pub const LIGHT: Palette = Palette {
    bg_app: 0xF7F5F1,
    bg_panel: 0xFFFFFF,
    bg_elevated: 0xF1EEE8,
    bg_hover: 0xEFEBE3,
    border: 0xD8D1C6,
    text_primary: 0x1B1D21,
    text_secondary: 0x45433E,
    text_muted: 0x6D6A64,
    accent_soft: 0xF1EEE8,
    accent_text: 0x1B1D21,
    danger: 0xC52626,  // hsla(0, .68, .46)
    success: 0x2F7F54, // hsla(148/360, .46, .34)
};

/// Same mapping as `ThemePalette::for_mode`: `System` resolves to dark there too.
pub fn for_mode(mode: ThemeMode) -> Palette {
    match mode {
        ThemeMode::Dark | ThemeMode::System => DARK,
        ThemeMode::Light => LIGHT,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn system_follows_the_gpui_default_of_dark() {
        assert_eq!(for_mode(ThemeMode::System), DARK);
        assert_eq!(for_mode(ThemeMode::Light), LIGHT);
    }
}
