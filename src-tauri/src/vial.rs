//! VIA / Vial raw-HID protocol.
//!
//! A Vial keyboard exposes a vendor HID interface (usage page `0xFF60`,
//! usage `0x61`) that answers two protocols on the same endpoint:
//!
//! * **VIA** — `dynamic_keymap_*` commands return the keycode for every
//!   (layer, row, col) slot. This is the per-layer keymap.
//! * **Vial** — commands prefixed with `0xFE` return a gzip-compressed JSON
//!   blob baked into the firmware. That blob carries the matrix size and the
//!   KLE physical layout, so the host never has to be told what the board is.
//!
//! Everything here is read-only: no writes that change keyboard state.

use hidapi::{HidApi, HidDevice};
use std::io::Read;

/// Vendor HID interface used by VIA/Vial. The keyboard also exposes a normal
/// keyboard interface — that one must NOT be opened for these commands.
const USAGE_PAGE: u16 = 0xFF60;
const USAGE: u16 = 0x61;

/// Raw HID report size on QMK (`RAW_EPSIZE`). Every message is exactly this
/// many data bytes; reports are unnumbered, so writes prepend a `0x00` id.
const REPORT_SIZE: usize = 32;

// VIA command ids.
const VIA_GET_PROTOCOL_VERSION: u8 = 0x01;
const VIA_GET_KEYBOARD_VALUE: u8 = 0x02;
const VIA_DYNAMIC_KEYMAP_GET_LAYER_COUNT: u8 = 0x11;
const VIA_DYNAMIC_KEYMAP_GET_BUFFER: u8 = 0x12;

// Sub-ids of VIA_GET_KEYBOARD_VALUE.
const VIA_ID_LAYOUT_OPTIONS: u8 = 0x02;
const VIA_ID_SWITCH_MATRIX_STATE: u8 = 0x03;

// via.c answers unknown commands by overwriting byte 0 with this marker.
const VIA_ID_UNHANDLED: u8 = 0xFF;

// Vial sub-commands (all sent under the 0xFE prefix).
const VIAL_PREFIX: u8 = 0xFE;
const VIAL_GET_KEYBOARD_ID: u8 = 0x00;
const VIAL_GET_SIZE: u8 = 0x01;
const VIAL_GET_DEFINITION: u8 = 0x02;
const VIAL_GET_UNLOCK_STATUS: u8 = 0x05;
const VIAL_UNLOCK_START: u8 = 0x06;
const VIAL_UNLOCK_POLL: u8 = 0x07;

/// A candidate keyboard found on the VIA/Vial HID interface.
#[derive(Debug, Clone, serde::Serialize)]
pub struct KeyboardInfo {
    pub vid: u16,
    pub pid: u16,
    pub product: String,
    pub manufacturer: String,
    pub path: String,
}

/// Everything the UI needs to draw a keyboard, read in one pass off the device.
///
/// Two flavors exist in the wild:
/// * **Vial** firmware embeds its definition — `definition` is `Some`, matrix
///   dims come from it, and the keymap is read immediately.
/// * **Plain VIA** firmware (Remap-style boards) has no on-board definition —
///   `definition` is `None` and `rows`/`cols`/`keymap` stay empty until the
///   host supplies the matrix dimensions (from a user-provided definition).
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Readout {
    pub name: String,
    pub vid: u16,
    pub pid: u16,
    pub rows: usize,
    pub cols: usize,
    pub layer_count: u8,
    pub layout_options: u32,
    /// Decompressed keyboard definition JSON, when the firmware carries one.
    pub definition: Option<String>,
    /// Keycodes, layer-major: index `layer*rows*cols + row*cols + col`.
    pub keymap: Vec<u16>,
}

/// Fetch and decompress the embedded Vial definition, if this firmware has
/// one. Plain VIA boards answer the 0xFE commands with garbage or an
/// `unhandled` marker, so both a nonsense size and a failed decompress mean
/// "not Vial" rather than an error.
fn try_vial_definition(dev: &HidDevice) -> Option<String> {
    let size = vial_size(dev).ok()?;
    if size == 0 || size > 65_536 {
        return None;
    }
    let blob = vial_definition(dev, size).ok()?;
    decompress(&blob).ok()
}

/// Pull definition + keymap + layer/option state off an open device.
///
/// `dims` supplies (rows, cols) for VIA-only boards; ignored when the
/// firmware's own definition provides them.
pub fn read_keyboard(
    dev: &HidDevice,
    info: &KeyboardInfo,
    dims: Option<(usize, usize)>,
) -> Result<Readout, String> {
    let layers = layer_count(dev)?;
    // Layout options aren't critical to rendering; default to 0 if unreadable.
    let opts = layout_options(dev).unwrap_or(0);

    let definition = try_vial_definition(dev);

    let (name, rows, cols) = match &definition {
        Some(json) => {
            let def: serde_json::Value = serde_json::from_str(json)
                .map_err(|e| format!("definition is not valid JSON: {e}"))?;
            let rows = def["matrix"]["rows"]
                .as_u64()
                .ok_or("definition missing matrix.rows")? as usize;
            let cols = def["matrix"]["cols"]
                .as_u64()
                .ok_or("definition missing matrix.cols")? as usize;
            let name = def["name"].as_str().unwrap_or("Keyboard").to_string();
            (name, rows, cols)
        }
        None => {
            let name = if info.product.is_empty() { "Keyboard".to_string() } else { info.product.clone() };
            let (r, c) = dims.unwrap_or((0, 0));
            (name, r, c)
        }
    };

    // Without dims (VIA board, no definition yet) the keymap can't be sized.
    let keymap = if rows > 0 && cols > 0 {
        let total_bytes = layers as usize * rows * cols * 2;
        keymap_buffer(dev, total_bytes)?
            .chunks(2)
            .map(|c| u16::from_be_bytes([c[0], c.get(1).copied().unwrap_or(0)]))
            .collect()
    } else {
        Vec::new()
    };

    Ok(Readout {
        name,
        vid: info.vid,
        pid: info.pid,
        rows,
        cols,
        layer_count: layers,
        layout_options: opts,
        definition,
        keymap,
    })
}

/// Enumerate connected devices that expose the VIA/Vial vendor interface.
pub fn find_keyboards() -> Result<Vec<KeyboardInfo>, String> {
    let api = HidApi::new().map_err(|e| format!("hidapi init failed: {e}"))?;
    let mut found = Vec::new();
    for dev in api.device_list() {
        if dev.usage_page() == USAGE_PAGE && dev.usage() == USAGE {
            found.push(KeyboardInfo {
                vid: dev.vendor_id(),
                pid: dev.product_id(),
                product: dev.product_string().unwrap_or("").to_string(),
                manufacturer: dev.manufacturer_string().unwrap_or("").to_string(),
                path: dev.path().to_string_lossy().into_owned(),
            });
        }
    }
    Ok(found)
}

/// Open the device at `path` (as reported by [`find_keyboards`]).
pub fn open(path: &str) -> Result<HidDevice, String> {
    let api = HidApi::new().map_err(|e| format!("hidapi init failed: {e}"))?;
    let cpath = std::ffi::CString::new(path).map_err(|e| e.to_string())?;
    api.open_path(&cpath)
        .map_err(|e| format!("open {path} failed: {e}"))
}

/// Send one command and read back one 32-byte report.
///
/// `cmd` is the payload starting at byte 0 of the report; it is zero-padded to
/// `REPORT_SIZE`. A leading `0x00` report id is prepended for the write only.
fn xfer(dev: &HidDevice, cmd: &[u8]) -> Result<[u8; REPORT_SIZE], String> {
    if cmd.len() > REPORT_SIZE {
        return Err("command longer than report size".into());
    }
    let mut out = vec![0u8; REPORT_SIZE + 1]; // [report_id=0x00, 32 data bytes]
    out[1..1 + cmd.len()].copy_from_slice(cmd);
    dev.write(&out).map_err(|e| format!("hid write failed: {e}"))?;

    let mut buf = [0u8; REPORT_SIZE];
    // The board can be slow to answer the first packet after enumeration; give
    // it a couple of attempts before declaring the exchange dead.
    for _ in 0..3 {
        match dev.read_timeout(&mut buf, 2000) {
            Ok(n) if n > 0 => return Ok(buf),
            Ok(_) => continue,
            Err(e) => return Err(format!("hid read failed: {e}")),
        }
    }
    Err("no response (read timed out)".into())
}

/// VIA protocol version (BE in bytes 1..3 of the reply).
pub fn protocol_version(dev: &HidDevice) -> Result<u16, String> {
    let r = xfer(dev, &[VIA_GET_PROTOCOL_VERSION])?;
    Ok(u16::from_be_bytes([r[1], r[2]]))
}

/// Number of keymap layers the firmware was built with.
pub fn layer_count(dev: &HidDevice) -> Result<u8, String> {
    let r = xfer(dev, &[VIA_DYNAMIC_KEYMAP_GET_LAYER_COUNT])?;
    Ok(r[1])
}

/// Active layout-option bitfield (which choice is selected for each option
/// group, e.g. the Corne v4 EX keys = key / encoder / none). Returned BE in
/// bytes 2..6. The definition's KLE encodes which keys belong to which choice.
pub fn layout_options(dev: &HidDevice) -> Result<u32, String> {
    let r = xfer(dev, &[VIA_GET_KEYBOARD_VALUE, VIA_ID_LAYOUT_OPTIONS])?;
    Ok(u32::from_be_bytes([r[2], r[3], r[4], r[5]]))
}

/// Snapshot of which switches are physically pressed right now.
///
/// One byte per matrix row (valid for cols <= 8, which covers this protocol's
/// happy path); bit `c` of row byte `r` is 1 while switch (r, c) is held. The
/// data sits at bytes 2.. of the reply, after the echoed [cmd, value_id].
///
/// Since another host app (e.g. the Vial GUI) may talk to the same interface
/// concurrently, replies can interleave; we verify the echo and drain stale
/// reports until the matching one arrives.
pub fn switch_matrix_state(dev: &HidDevice, rows: usize) -> Result<Vec<u8>, String> {
    if rows > REPORT_SIZE - 2 {
        return Err("matrix too large for one report".into());
    }
    let cmd = [VIA_GET_KEYBOARD_VALUE, VIA_ID_SWITCH_MATRIX_STATE];
    for _ in 0..4 {
        let r = xfer(dev, &cmd)?;
        if r[0] == VIA_ID_UNHANDLED {
            return Err("firmware does not support switch_matrix_state".into());
        }
        if r[0] == VIA_GET_KEYBOARD_VALUE && r[1] == VIA_ID_SWITCH_MATRIX_STATE {
            return Ok(r[2..2 + rows].to_vec());
        }
        // Echo mismatch: someone else's reply. Drop it and retry.
    }
    Err("switch_matrix_state: reply never matched (interface busy?)".into())
}

/// Read `total` bytes of the dynamic keymap buffer.
///
/// The buffer is layer-major: keycode for (layer, row, col) is the big-endian
/// u16 at byte `(layer * rows * cols + row * cols + col) * 2`. Up to 28 bytes
/// come back per request (4-byte header + 28 payload = one 32-byte report).
pub fn keymap_buffer(dev: &HidDevice, total: usize) -> Result<Vec<u8>, String> {
    const CHUNK: usize = 28;
    let mut data = Vec::with_capacity(total);
    let mut offset = 0usize;
    while offset < total {
        let size = CHUNK.min(total - offset);
        let cmd = [
            VIA_DYNAMIC_KEYMAP_GET_BUFFER,
            (offset >> 8) as u8,
            (offset & 0xFF) as u8,
            size as u8,
        ];
        let r = xfer(dev, &cmd)?;
        // Payload follows the echoed 4-byte header.
        data.extend_from_slice(&r[4..4 + size]);
        offset += size;
    }
    Ok(data)
}

/// Vial protocol version (u32 LE) and the 8-byte keyboard uid.
pub fn vial_keyboard_id(dev: &HidDevice) -> Result<(u32, [u8; 8]), String> {
    let r = xfer(dev, &[VIAL_PREFIX, VIAL_GET_KEYBOARD_ID])?;
    let ver = u32::from_le_bytes([r[0], r[1], r[2], r[3]]);
    let mut uid = [0u8; 8];
    uid.copy_from_slice(&r[4..12]);
    Ok((ver, uid))
}

/// Vial security state. Locked keyboards refuse switch-matrix reads (they
/// would allow keylogging), so live layer-following needs an unlock first.
#[derive(Debug, Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnlockStatus {
    pub unlocked: bool,
    pub unlock_in_progress: bool,
    /// Keys the user must hold to unlock, as (row, col) matrix coordinates.
    pub keys: Vec<(u8, u8)>,
}

/// Read the lock state and the unlock-combo keys.
pub fn unlock_status(dev: &HidDevice) -> Result<UnlockStatus, String> {
    let r = xfer(dev, &[VIAL_PREFIX, VIAL_GET_UNLOCK_STATUS])?;
    let mut keys = Vec::new();
    // Key list starts at byte 2: (row, col) pairs, 0xFF-terminated / padded.
    let mut i = 2;
    while i + 1 < REPORT_SIZE {
        let (row, col) = (r[i], r[i + 1]);
        if row == 0xFF {
            break;
        }
        keys.push((row, col));
        i += 2;
    }
    Ok(UnlockStatus { unlocked: r[0] == 1, unlock_in_progress: r[1] == 1, keys })
}

/// Begin the unlock handshake (the user must then hold the combo keys while
/// the host polls until the firmware reports unlocked).
pub fn unlock_start(dev: &HidDevice) -> Result<(), String> {
    xfer(dev, &[VIAL_PREFIX, VIAL_UNLOCK_START]).map(|_| ())
}

/// One unlock poll tick; returns the refreshed status.
pub fn unlock_poll(dev: &HidDevice) -> Result<UnlockStatus, String> {
    xfer(dev, &[VIAL_PREFIX, VIAL_UNLOCK_POLL])?;
    unlock_status(dev)
}

/// Compressed size, in bytes, of the embedded keyboard definition.
pub fn vial_size(dev: &HidDevice) -> Result<u32, String> {
    let r = xfer(dev, &[VIAL_PREFIX, VIAL_GET_SIZE])?;
    Ok(u32::from_le_bytes([r[0], r[1], r[2], r[3]]))
}

/// Fetch the full compressed definition blob (32-byte pages).
pub fn vial_definition(dev: &HidDevice, size: u32) -> Result<Vec<u8>, String> {
    let size = size as usize;
    let pages = size.div_ceil(REPORT_SIZE);
    let mut blob = Vec::with_capacity(size);
    for page in 0..pages {
        let cmd = [
            VIAL_PREFIX,
            VIAL_GET_DEFINITION,
            (page & 0xFF) as u8,
            ((page >> 8) & 0xFF) as u8,
        ];
        let r = xfer(dev, &cmd)?;
        let take = REPORT_SIZE.min(size - page * REPORT_SIZE);
        blob.extend_from_slice(&r[..take]);
    }
    Ok(blob)
}

/// Decompress the definition blob to JSON text.
///
/// Vial compresses with LZMA (the alone/`.lzma` framing), but firmwares have
/// shipped gzip/zlib/deflate and xz variants too, so try each before failing.
pub fn decompress(blob: &[u8]) -> Result<String, String> {
    fn read_to_string<D: Read>(mut d: D) -> Option<String> {
        let mut s = String::new();
        d.read_to_string(&mut s).ok().map(|_| s)
    }
    fn lzma_to_string(blob: &[u8], xz: bool) -> Option<String> {
        let mut input = std::io::Cursor::new(blob);
        let mut out = Vec::new();
        let res = if xz {
            lzma_rs::xz_decompress(&mut input, &mut out)
        } else {
            lzma_rs::lzma_decompress(&mut input, &mut out)
        };
        res.ok().and_then(|_| String::from_utf8(out).ok())
    }

    // Vial's default — LZMA alone framing (magic byte 0x5D).
    if let Some(s) = lzma_to_string(blob, false) {
        return Ok(s);
    }
    if let Some(s) = lzma_to_string(blob, true) {
        return Ok(s);
    }
    if let Some(s) = read_to_string(flate2::read::GzDecoder::new(blob)) {
        return Ok(s);
    }
    if let Some(s) = read_to_string(flate2::read::ZlibDecoder::new(blob)) {
        return Ok(s);
    }
    if let Some(s) = read_to_string(flate2::read::DeflateDecoder::new(blob)) {
        return Ok(s);
    }
    let head: Vec<String> = blob.iter().take(8).map(|b| format!("{b:02x}")).collect();
    Err(format!(
        "could not decompress definition (tried lzma/xz/gzip/zlib/deflate); leading bytes: {}",
        head.join(" ")
    ))
}
