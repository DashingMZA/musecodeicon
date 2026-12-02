//! Where the window was last time: its size, its position, the display it sat on, and whether it
//! was maximized or fullscreen.
//!
//! The size is saved in logical (CSS) pixels and the position relative to its own monitor, with the
//! monitor's name. Saving physical pixels instead is what makes a window come back wider than the
//! screen: a 2560-wide window captured at 150% scale reopens as 2560 logical pixels on a 100%
//! display, which is 1.5x too big. Saving the monitor by name is what puts it back on the display
//! the user left it on, rather than wherever the OS decides the window belongs.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, WebviewWindow, Window};

const FILE: &str = "window-state.json";
/// The window's configured minimum (880x560): the layout breaks below it, so a clamp never goes under.
const MIN_WIDTH: f64 = 880.0;
const MIN_HEIGHT: f64 = 560.0;
/// Room for the taskbar and the window frame, so a restored window is never edge to edge.
const MARGIN_X: f64 = 24.0;
const MARGIN_Y: f64 = 48.0;
/// A drag fires a resize event per frame; the file is rewritten at most this often.
const WRITE_EVERY: Duration = Duration::from_millis(700);

/// One window's last known placement. Written whole, so a half-written file can be dropped safely.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct SavedWindow {
    /// Logical size of the window in its normal (not maximized, not fullscreen) state.
    pub width: f64,
    pub height: f64,
    /// Physical screen position of the window's top-left corner.
    pub x: f64,
    pub y: f64,
    /// The monitor it was on, by name, plus that monitor's origin at the time. The origin is the
    /// fallback when a platform reports no monitor names.
    pub monitor: Option<String>,
    pub monitor_origin: Option<[f64; 2]>,
    pub maximized: bool,
    pub fullscreen: bool,
}

impl Default for SavedWindow {
    fn default() -> Self {
        // The size tauri.conf.json asks for, so a first launch is unchanged.
        Self {
            width: 1280.0,
            height: 820.0,
            x: 0.0,
            y: 0.0,
            monitor: None,
            monitor_origin: None,
            maximized: false,
            fullscreen: false,
        }
    }
}

fn state_path(app: &AppHandle) -> Option<PathBuf> {
    app.path().app_config_dir().ok().map(|dir| dir.join(FILE))
}

/// The saved placement, or None when this is the first launch or the file is unreadable.
pub fn load(app: &AppHandle) -> Option<SavedWindow> {
    let path = state_path(app)?;
    let text = fs::read_to_string(&path).ok()?;
    serde_json::from_str::<SavedWindow>(&text).ok()
}

fn write(app: &AppHandle, saved: &SavedWindow) {
    let Some(path) = state_path(app) else {
        return;
    };
    if let Some(parent) = path.parent() {
        let _ = fs::create_dir_all(parent);
    }
    if let Ok(text) = serde_json::to_string_pretty(saved) {
        let _ = fs::write(path, text);
    }
}

fn last_write() -> &'static Mutex<Option<Instant>> {
    static LAST: OnceLock<Mutex<Option<Instant>>> = OnceLock::new();
    LAST.get_or_init(|| Mutex::new(None))
}

/// Records the window as it is now. `force` skips the throttle, for close and destroy.
pub fn save(window: &Window, force: bool) {
    if !force {
        let Ok(mut last) = last_write().lock() else {
            return;
        };
        if last.is_some_and(|at| at.elapsed() < WRITE_EVERY) {
            return;
        }
        *last = Some(Instant::now());
    }
    let app = window.app_handle();
    // A destroyed window answers neither question; writing then would record "not maximized" over the
    // state the close handler just saved, so an unreadable window writes nothing at all.
    let (Ok(maximized), Ok(fullscreen)) = (window.is_maximized(), window.is_fullscreen()) else {
        return;
    };
    let mut saved = load(app).unwrap_or_default();
    saved.maximized = maximized;
    saved.fullscreen = fullscreen;
    // While maximized or fullscreen the window reports the size of the screen, and saving that
    // would lose the size the user actually chose. Those two flags carry the rest of the state.
    if !maximized && !fullscreen {
        if let Ok(scale) = window.scale_factor() {
            if let Ok(size) = window.inner_size() {
                let logical = size.to_logical::<f64>(scale);
                saved.width = logical.width;
                saved.height = logical.height;
            }
        }
        if let Ok(position) = window.outer_position() {
            saved.x = position.x as f64;
            saved.y = position.y as f64;
        }
        if let Ok(Some(monitor)) = window.current_monitor() {
            saved.monitor = monitor.name().cloned();
            let origin = monitor.position();
            saved.monitor_origin = Some([origin.x as f64, origin.y as f64]);
        }
    }
    write(app, &saved);
}

/// Puts a freshly built window back where it was, on the display it was on, and never larger than
/// that display allows.
pub fn apply(window: &WebviewWindow, saved: &SavedWindow) {
    let monitors = window.available_monitors().unwrap_or_default();
    let named = saved
        .monitor
        .as_ref()
        .and_then(|name| monitors.iter().find(|monitor| monitor.name() == Some(name)));
    // A platform that names no monitors still gets the display it was on, by its old origin.
    let nearby = || {
        saved.monitor_origin.and_then(|origin| {
            monitors.iter().find(|monitor| {
                let position = monitor.position();
                (position.x as f64 - origin[0]).abs() < 8.0 && (position.y as f64 - origin[1]).abs() < 8.0
            })
        })
    };
    let primary = window.primary_monitor().ok().flatten();
    let target = named.or_else(nearby);
    let Some(monitor) = target.or(primary.as_ref()) else {
        // No monitor information at all (rare): keep the size, let the OS place the window.
        let _ = window.set_size(LogicalSize::new(saved.width.max(MIN_WIDTH), saved.height.max(MIN_HEIGHT)));
        restore_flags(window, saved);
        return;
    };
    let scale = monitor.scale_factor();
    let screen = monitor.size().to_logical::<f64>(scale);
    let origin = monitor.position();
    let placement = place(saved, (origin.x as f64, origin.y as f64), (screen.width, screen.height), scale);
    let _ = window.set_size(LogicalSize::new(placement.width, placement.height));
    let _ = window.set_position(PhysicalPosition::new(placement.x.round() as i32, placement.y.round() as i32));
    restore_flags(window, saved);
}

/// Applied last: maximizing or going fullscreen resets the geometry above.
fn restore_flags(window: &WebviewWindow, saved: &SavedWindow) {
    if saved.fullscreen {
        let _ = window.set_fullscreen(true);
    } else if saved.maximized {
        let _ = window.maximize();
    }
}

struct Placement {
    width: f64,
    height: f64,
    x: f64,
    y: f64,
}

/// The geometry a saved window gets on a monitor at `origin` (physical) with a logical `screen`
/// size and `scale`. Kept separate from the window API so the arithmetic can be tested without a
/// display.
///
/// Everything is computed in logical pixels and converted back once: mixing the physical origin
/// with logical extents puts the window in the wrong place on any display that is not at 100%.
fn place(saved: &SavedWindow, origin: (f64, f64), screen: (f64, f64), scale: f64) -> Placement {
    let origin = (origin.0 / scale, origin.1 / scale);
    // Never wider or taller than the screen it is landing on, and never under the minimum.
    let width = saved.width.max(MIN_WIDTH).min((screen.0 - MARGIN_X).max(MIN_WIDTH));
    let height = saved.height.max(MIN_HEIGHT).min((screen.1 - MARGIN_Y).max(MIN_HEIGHT));
    // Keep the window the same distance from its monitor as before, so a display that moved or
    // changed resolution still opens it where the user expects, not off the edge.
    let (mut x, mut y) = match saved.monitor_origin {
        Some(from) => (
            origin.0 + (saved.x - from[0]) / scale,
            origin.1 + (saved.y - from[1]) / scale,
        ),
        None => (
            origin.0 + (screen.0 - width) / 2.0,
            origin.1 + (screen.1 - height) / 2.0,
        ),
    };
    // Never let the title bar end up above the screen, and keep a strip of the window reachable.
    let left = origin.0 - (width - 160.0);
    let right = (origin.0 + screen.0 - 160.0).max(left);
    x = x.clamp(left, right);
    y = y.clamp(origin.1, (origin.1 + screen.1 - 120.0).max(origin.1));
    Placement {
        width,
        height,
        x: x * scale,
        y: y * scale,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn saved(width: f64, height: f64, x: f64, y: f64, from: Option<[f64; 2]>) -> SavedWindow {
        SavedWindow {
            width,
            height,
            x,
            y,
            monitor: None,
            monitor_origin: from,
            maximized: false,
            fullscreen: false,
        }
    }

    #[test]
    fn a_window_saved_on_a_bigger_screen_is_cut_down_to_fit() {
        // 2560x1440 remembered by a 1920x1080 display: the reported bug, opening wider than the screen.
        let placement = place(&saved(2560.0, 1440.0, 0.0, 0.0, None), (0.0, 0.0), (1920.0, 1080.0), 1.0);
        assert_eq!(placement.width, 1920.0 - MARGIN_X);
        assert_eq!(placement.height, 1080.0 - MARGIN_Y);
        assert!(placement.x >= 0.0 && placement.x + placement.width <= 1920.0);
        assert!(placement.y >= 0.0 && placement.y + placement.height <= 1080.0);
    }

    #[test]
    fn the_offset_from_the_old_monitor_is_kept_on_the_new_one() {
        // Same monitor, moved 1920 to the right: the window follows it, keeping its 100x80 inset.
        let placement = place(&saved(1280.0, 820.0, 100.0, 80.0, Some([0.0, 0.0])), (1920.0, 0.0), (1920.0, 1080.0), 1.0);
        assert_eq!(placement.x, 2020.0);
        assert_eq!(placement.y, 80.0);
        assert_eq!(placement.width, 1280.0);
    }

    #[test]
    fn a_title_bar_above_the_screen_is_pulled_back_down() {
        let placement = place(&saved(1280.0, 820.0, 40.0, -900.0, Some([0.0, 0.0])), (0.0, 0.0), (1920.0, 1080.0), 1.0);
        assert_eq!(placement.y, 0.0);
    }

    #[test]
    fn a_saved_window_off_to_the_side_is_brought_back_into_reach() {
        // Its old display is gone; the saved absolute position is now far off screen.
        let placement = place(&saved(1280.0, 820.0, 4000.0, 300.0, Some([3840.0, 0.0])), (0.0, 0.0), (1920.0, 1080.0), 1.0);
        assert!(placement.x <= 1920.0 - 160.0);
        assert!(placement.x + placement.width > 0.0);
        assert_eq!(placement.y, 300.0);
    }

    #[test]
    fn a_tiny_saved_size_gets_the_minimum_not_a_collapsed_window() {
        let placement = place(&saved(400.0, 300.0, 0.0, 0.0, None), (0.0, 0.0), (1920.0, 1080.0), 1.0);
        assert_eq!(placement.width, MIN_WIDTH);
        assert_eq!(placement.height, MIN_HEIGHT);
    }

    #[test]
    fn a_scaled_display_puts_the_window_back_where_it_was() {
        // 150% display, nothing moved: the saved physical offset has to come back unchanged.
        let placement = place(&saved(1000.0, 700.0, 150.0, 120.0, Some([0.0, 0.0])), (0.0, 0.0), (1280.0, 720.0), 1.5);
        assert_eq!(placement.x, 150.0);
        assert_eq!(placement.y, 120.0);
        assert_eq!(placement.width, 1000.0);
    }

    #[test]
    fn a_second_display_at_another_scale_keeps_the_inset() {
        // Origin 2880 physical is 1920 logical at 1.5x; a 100px inset must stay 100 physical pixels.
        let placement = place(&saved(1000.0, 700.0, 100.0, 60.0, Some([0.0, 0.0])), (2880.0, 0.0), (1280.0, 720.0), 1.5);
        assert_eq!(placement.x, 2980.0);
        assert_eq!(placement.y, 60.0);
    }

    #[test]
    fn the_screen_clamp_is_measured_in_logical_pixels_at_any_scale() {
        let placement = place(&saved(2000.0, 1200.0, 0.0, 0.0, None), (0.0, 0.0), (1280.0, 720.0), 1.5);
        assert_eq!(placement.width, 1280.0 - MARGIN_X);
        assert_eq!(placement.height, 720.0 - MARGIN_Y);
        // Centred: 12 logical pixels, reported as 18 physical ones.
        assert_eq!(placement.x, 18.0);
    }
}
