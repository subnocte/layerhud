pub mod monitor;
pub mod vial;

/// Current keyboard state. The webview calls this once on mount; afterwards it
/// stays in sync via the `kb://state` / `kb://matrix` events.
#[tauri::command]
fn snapshot(state: tauri::State<monitor::Shared>) -> monitor::KbState {
  state.0.lock().unwrap().clone()
}

/// Ask the monitor to re-read the keymap from the device (picks up edits made
/// in the Vial app without replugging).
#[tauri::command]
fn refresh(flag: tauri::State<monitor::RefreshFlag>) {
  flag.0.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Supply matrix dimensions for a plain-VIA board (taken from the definition
/// the user provided). The monitor then reads the keymap and re-emits state.
#[tauri::command]
fn set_matrix_dims(
  rows: usize,
  cols: usize,
  dims: tauri::State<monitor::DimsHint>,
  flag: tauri::State<monitor::RefreshFlag>,
) {
  *dims.0.lock().unwrap() = Some((rows, cols));
  flag.0.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Start the Vial unlock handshake (the user must hold the combo keys while
/// the monitor polls). Progress arrives on `kb://unlock`.
#[tauri::command]
fn request_unlock(flag: tauri::State<monitor::UnlockFlag>) {
  flag.0.store(true, std::sync::atomic::Ordering::Relaxed);
}

/// Dev-only diagnostics bridge: the webview console is invisible on the dev
/// console, so forward messages to stderr. Compiled to a no-op in release.
#[tauri::command]
fn dbg(msg: String) {
  #[cfg(debug_assertions)]
  eprintln!("[front] {msg}");
  #[cfg(not(debug_assertions))]
  let _ = msg;
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
  tauri::Builder::default()
    .plugin(tauri_plugin_window_state::Builder::default().build())
    .setup(|app| {
      if cfg!(debug_assertions) {
        app.handle().plugin(
          tauri_plugin_log::Builder::default()
            .level(log::LevelFilter::Info)
            .build(),
        )?;
      }
      monitor::spawn(app.handle().clone());
      Ok(())
    })
    .invoke_handler(tauri::generate_handler![
      snapshot,
      refresh,
      set_matrix_dims,
      request_unlock,
      dbg
    ])
    .run(tauri::generate_context!())
    .expect("error while running tauri application");
}
