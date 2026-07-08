//! Keyboard monitor: one background thread that owns the HID connection.
//!
//! Lifecycle: scan → connect → read definition/keymap → poll the switch
//! matrix → (on any persistent failure) back to scan. The front-end never
//! touches HID directly; it consumes events and one snapshot command:
//!
//! * `kb://state`  — full state (also queryable via the `snapshot` command);
//!   sent on connect, disconnect, when scanning starts, and after re-reads.
//! * `kb://matrix` — row bytes of the switch matrix, sent only on change.
//! * `kb://unlock` — progress of a Vial unlock handshake.
//!
//! Vial boards are fully self-describing. Plain VIA boards (Remap-style) lack
//! an embedded definition, so the first `kb://state` carries no keymap; once
//! the front-end supplies matrix dimensions (via `set_matrix_dims`, from a
//! user-provided definition) the keymap is read and state is re-emitted.
//!
//! **Vial security:** locked boards answer matrix reads with all-zero rows
//! (anti-keylogging). Live following therefore needs a one-time unlock — the
//! user physically holds the firmware's combo keys while we poll
//! (`request_unlock` command starts the handshake). Unlock persists until the
//! keyboard reboots.
//!
//! Polling runs at ~40 Hz. Without matrix data the monitor degrades to a 1 s
//! keep-alive so hotplug detection still works and the UI falls back to
//! manual layer tabs.

use crate::vial;
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

const POLL: Duration = Duration::from_millis(25);
const RESCAN: Duration = Duration::from_millis(1000);
/// Consecutive poll failures treated as an unplug.
const MAX_FAILURES: u32 = 5;
/// How long the user gets to hold the unlock combo before we give up.
const UNLOCK_WINDOW: Duration = Duration::from_secs(30);

#[derive(Debug, Clone, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct KbState {
    /// "searching" | "connected" | "disconnected"
    pub phase: String,
    pub readout: Option<vial::Readout>,
    /// Live matrix data is flowing (implies unlocked & supported).
    pub matrix_supported: Option<bool>,
    /// Some(true) => Vial security blocks matrix reads until unlocked.
    pub locked: Option<bool>,
    /// Keys to hold for the unlock combo, as (row, col) matrix coordinates.
    pub unlock_keys: Vec<(u8, u8)>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockProgress {
    pub in_progress: bool,
    pub unlocked: bool,
}

/// Latest state, kept for the `snapshot` command (the webview may finish
/// loading after events were already emitted).
pub struct Shared(pub Mutex<KbState>);

/// Set to re-read the keymap (after Vial edits, or once dims arrive).
pub struct RefreshFlag(pub AtomicBool);

/// Matrix dimensions supplied by the front-end for VIA-only boards.
pub struct DimsHint(pub Mutex<Option<(usize, usize)>>);

/// Set when the front-end asks to run the Vial unlock handshake.
pub struct UnlockFlag(pub AtomicBool);

fn publish(app: &AppHandle, state: KbState) {
    *app.state::<Shared>().0.lock().unwrap() = state.clone();
    let _ = app.emit("kb://state", state);
}

pub fn spawn(app: AppHandle) {
    app.manage(Shared(Mutex::new(KbState::default())));
    app.manage(RefreshFlag(AtomicBool::new(false)));
    app.manage(DimsHint(Mutex::new(None)));
    app.manage(UnlockFlag(AtomicBool::new(false)));
    std::thread::spawn(move || run(&app));
}

fn run(app: &AppHandle) {
    loop {
        publish(app, KbState { phase: "searching".into(), ..Default::default() });

        // Scan until a VIA/Vial keyboard shows up.
        let board = loop {
            match vial::find_keyboards() {
                Ok(mut boards) if !boards.is_empty() => break boards.remove(0),
                _ => std::thread::sleep(RESCAN),
            }
        };

        if let Err(e) = Session::open(app, &board).and_then(|mut s| s.serve()) {
            log::info!("keyboard session ended: {e}");
        }

        publish(app, KbState { phase: "disconnected".into(), ..Default::default() });
        std::thread::sleep(RESCAN);
    }
}

/// One connected keyboard, from open to unplug.
struct Session<'a> {
    app: &'a AppHandle,
    dev: hidapi::HidDevice,
    readout: vial::Readout,
    matrix_live: bool,
    locked: Option<bool>,
    unlock_keys: Vec<(u8, u8)>,
}

impl<'a> Session<'a> {
    fn open(app: &'a AppHandle, board: &vial::KeyboardInfo) -> Result<Self, String> {
        let dev = vial::open(&board.path)?;
        let dims = *app.state::<DimsHint>().0.lock().unwrap();
        let readout = vial::read_keyboard(&dev, board, dims)?;

        // Vial boards report their security state; plain VIA has no such gate.
        let (locked, unlock_keys) = if readout.definition.is_some() {
            match vial::unlock_status(&dev) {
                Ok(s) => (Some(!s.unlocked), s.keys),
                Err(_) => (None, Vec::new()),
            }
        } else {
            (None, Vec::new())
        };

        let mut session =
            Session { app, dev, readout, matrix_live: false, locked, unlock_keys };
        session.probe_matrix();
        session.publish();
        Ok(session)
    }

    /// Matrix data is usable when the command answers and we're not locked.
    fn probe_matrix(&mut self) {
        self.matrix_live = self.readout.rows > 0
            && self.locked != Some(true)
            && vial::switch_matrix_state(&self.dev, self.readout.rows).is_ok();
    }

    fn publish(&self) {
        publish(
            self.app,
            KbState {
                phase: "connected".into(),
                readout: Some(self.readout.clone()),
                matrix_supported: Some(self.matrix_live),
                locked: self.locked,
                unlock_keys: self.unlock_keys.clone(),
            },
        );
    }

    fn serve(&mut self) -> Result<(), String> {
        let refresh = self.app.state::<RefreshFlag>();
        let unlock = self.app.state::<UnlockFlag>();
        let mut last: Vec<u8> = vec![0; self.readout.rows];
        let mut failures = 0u32;

        loop {
            // Re-read on request: Vial keymap edits, or dims arriving for a
            // VIA board that connected without them.
            let dims = *self.app.state::<DimsHint>().0.lock().unwrap();
            let dims_arrived = self.readout.rows == 0 && dims.is_some();
            if refresh.0.swap(false, Ordering::Relaxed) || dims_arrived {
                let info = vial::KeyboardInfo {
                    vid: self.readout.vid,
                    pid: self.readout.pid,
                    product: self.readout.name.clone(),
                    manufacturer: String::new(),
                    path: String::new(), // unused by read_keyboard
                };
                self.readout = vial::read_keyboard(&self.dev, &info, dims)?;
                self.probe_matrix();
                last = vec![0; self.readout.rows];
                self.publish();
            }

            if unlock.0.swap(false, Ordering::Relaxed) && self.locked == Some(true) {
                self.run_unlock()?;
                self.probe_matrix();
                self.publish();
            }

            if self.matrix_live {
                match vial::switch_matrix_state(&self.dev, self.readout.rows) {
                    Ok(cur) => {
                        failures = 0;
                        if cur != last {
                            let _ = self.app.emit("kb://matrix", cur.clone());
                            last = cur;
                        }
                    }
                    Err(e) => {
                        failures += 1;
                        if failures >= MAX_FAILURES {
                            return Err(format!("matrix polling failed repeatedly: {e}"));
                        }
                    }
                }
                std::thread::sleep(POLL);
            } else {
                // No matrix data: keep the connection honest for hotplug.
                vial::protocol_version(&self.dev)
                    .map_err(|e| format!("keep-alive failed: {e}"))?;
                std::thread::sleep(RESCAN);
            }
        }
    }

    /// Vial unlock handshake: the user holds the combo keys while we poll.
    /// Progress is emitted only on transitions (polls run every 250 ms).
    fn run_unlock(&mut self) -> Result<(), String> {
        vial::unlock_start(&self.dev)?;
        let started = Instant::now();
        let mut last: Option<(bool, bool)> = None;
        while started.elapsed() < UNLOCK_WINDOW {
            let s = vial::unlock_poll(&self.dev)?;
            let cur = (s.unlock_in_progress, s.unlocked);
            if last != Some(cur) {
                let _ = self.app.emit(
                    "kb://unlock",
                    UnlockProgress { in_progress: s.unlock_in_progress, unlocked: s.unlocked },
                );
                last = Some(cur);
            }
            if s.unlocked {
                self.locked = Some(false);
                return Ok(());
            }
            std::thread::sleep(Duration::from_millis(250));
        }
        let _ = self
            .app
            .emit("kb://unlock", UnlockProgress { in_progress: false, unlocked: false });
        Ok(())
    }
}
