//! The OS shortcut only opens the existing capture surface. It never reads the clipboard.

use futures::{StreamExt, channel::mpsc};
use global_hotkey::{
    GlobalHotKeyEvent, GlobalHotKeyManager, HotKeyState,
    hotkey::{Code, HotKey, Modifiers},
};
use gpui::{Context, Task, Window};

use super::MemOSApp;

fn shortcut() -> HotKey {
    let primary = if cfg!(target_os = "macos") {
        Modifiers::META
    } else {
        Modifiers::CONTROL
    };
    HotKey::new(
        Some(primary | Modifiers::ALT | Modifiers::SHIFT),
        Code::KeyM,
    )
}

#[derive(Default)]
pub(super) struct Registration {
    manager: Option<GlobalHotKeyManager>,
    listener: Option<Task<()>>,
}

impl Registration {
    fn disconnect(&mut self) {
        if let Some(manager) = self.manager.take() {
            let _ = manager.unregister(shortcut());
        }
    }
}

impl Drop for Registration {
    fn drop(&mut self) {
        self.disconnect();
    }
}

impl MemOSApp {
    pub(super) fn set_global_capture(
        &mut self,
        enable: bool,
        window: &mut Window,
        cx: &mut Context<Self>,
    ) {
        if !self.settings.integrations_enabled() {
            self.set_notice("Global capture is unavailable in this session", cx);
            return;
        }
        let previous = self.settings.global_capture;
        self.global_capture.disconnect();
        self.settings.global_capture = false;
        if enable {
            let key = shortcut();
            // There is one main workspace per process. Keep its event channel
            // across re-registration; the OS handler can only be installed once.
            if self.global_capture.listener.is_none() {
                let (tx, mut rx) = mpsc::unbounded();
                GlobalHotKeyEvent::set_event_handler(Some(move |event: GlobalHotKeyEvent| {
                    if event.id == key.id() && event.state == HotKeyState::Pressed {
                        let _ = tx.unbounded_send(());
                    }
                }));
                self.global_capture.listener = Some(cx.spawn_in(window, async move |this, cx| {
                    while rx.next().await.is_some() {
                        if this
                            .update_in(cx, |app, window, cx| {
                                if !app.settings.global_capture {
                                    return;
                                }
                                cx.activate(true);
                                window.activate_window();
                                if app.capture.open || !app.has_overlay_open(cx) {
                                    app.open_quick_capture(window, cx);
                                } else {
                                    app.set_notice("Finish the open dialog before capturing", cx);
                                }
                            })
                            .is_err()
                        {
                            break;
                        }
                    }
                }));
            }
            match GlobalHotKeyManager::new().and_then(|manager| {
                manager.register(key)?;
                Ok(manager)
            }) {
                Ok(manager) => {
                    self.global_capture.manager = Some(manager);
                    self.settings.global_capture = true;
                }
                Err(_) => self.set_notice(
                    "Shortcut unavailable or already in use. Use Capture in the palette.",
                    cx,
                ),
            }
        }
        if previous != self.settings.global_capture {
            self.settings.save_async();
        }
        cx.notify();
    }
}
