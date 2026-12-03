//! Frame timing and loop model (spec section 8).

use serde::Serialize;

/// Replacement used for zero / invalid GIF delays.
pub const DEFAULT_DELAY_MS: u32 = 100;
/// Frames shorter than this are kept, but a warning is raised.
pub const SHORT_DELAY_THRESHOLD_MS: u32 = 20;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum LoopMode {
    Infinite,
    Finite,
}

/// Loop model. `total_plays` counts the first play, so it is never zero.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoopInfo {
    pub mode: LoopMode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub total_plays: Option<u32>,
}

impl LoopInfo {
    pub fn infinite() -> Self {
        LoopInfo {
            mode: LoopMode::Infinite,
            total_plays: None,
        }
    }

    pub fn finite(total_plays: u32) -> Self {
        LoopInfo {
            mode: LoopMode::Finite,
            total_plays: Some(total_plays.max(1)),
        }
    }

    /// Converts the NETSCAPE2.0 "loop count" field.
    ///
    /// * extension absent  -> the GIF plays once            -> finite(1)
    /// * count == 0        -> repeat forever                -> infinite
    /// * count == n (n>0)  -> n repeats after the first play -> finite(n + 1)
    pub fn from_netscape(count: Option<u16>) -> Self {
        match count {
            None => LoopInfo::finite(1),
            Some(0) => LoopInfo::infinite(),
            Some(n) => LoopInfo::finite(u32::from(n) + 1),
        }
    }
}

/// GIF delays are in 1/100 s. Returns `(milliseconds, fallback_was_used)`.
pub fn delay_cs_to_ms(delay_cs: u16, fallback_ms: u32) -> (u32, bool) {
    if delay_cs == 0 {
        (fallback_ms, true)
    } else {
        (u32::from(delay_cs) * 10, false)
    }
}

/// Reference value only: `frameCount / totalDuration`.
pub fn average_fps(frame_count: u32, total_ms: u64) -> f64 {
    if total_ms == 0 {
        0.0
    } else {
        f64::from(frame_count) * 1000.0 / total_ms as f64
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn zero_delay_uses_fallback() {
        assert_eq!(delay_cs_to_ms(0, 100), (100, true));
        assert_eq!(delay_cs_to_ms(1, 100), (10, false));
        assert_eq!(delay_cs_to_ms(25, 100), (250, false));
    }

    #[test]
    fn netscape_loop_has_no_off_by_one() {
        assert_eq!(LoopInfo::from_netscape(None), LoopInfo::finite(1));
        assert_eq!(LoopInfo::from_netscape(Some(0)), LoopInfo::infinite());
        assert_eq!(LoopInfo::from_netscape(Some(1)), LoopInfo::finite(2));
        assert_eq!(LoopInfo::from_netscape(Some(2)), LoopInfo::finite(3));
        assert_eq!(LoopInfo::from_netscape(Some(65535)), LoopInfo::finite(65536));
    }

    #[test]
    fn average_fps_is_a_reference_value() {
        assert!((average_fps(10, 1000) - 10.0).abs() < 1e-9);
        assert_eq!(average_fps(5, 0), 0.0);
    }
}
