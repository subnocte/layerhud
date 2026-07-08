//! HID probe — verifies the Vial protocol against a real keyboard.
//!
//! Run from the `src-tauri` directory with the keyboard plugged in:
//!     cargo run --bin probe
//!
//! It prints the vendor HID interfaces it finds, then walks the VIA + Vial
//! handshake on the first one and dumps the decompressed definition head.
//! This exercises the exact code paths the app will use, so a clean run here
//! means the parser/UI wiring can be built with confidence.

use app_lib::vial;

fn main() {
    let boards = match vial::find_keyboards() {
        Ok(b) => b,
        Err(e) => {
            eprintln!("device enumeration failed: {e}");
            std::process::exit(1);
        }
    };

    if boards.is_empty() {
        eprintln!("No VIA/Vial HID interface found (usage page 0xFF60).");
        eprintln!("Is the keyboard plugged in? Is it running Vial firmware?");
        std::process::exit(1);
    }

    println!("Found {} VIA/Vial interface(s):", boards.len());
    for (i, b) in boards.iter().enumerate() {
        println!(
            "  [{i}] {:04x}:{:04x}  {} {}  ({})",
            b.vid, b.pid, b.manufacturer, b.product, b.path
        );
    }

    let target = &boards[0];
    println!("\nProbing [0] {} ...", target.product);

    let dev = match vial::open(&target.path) {
        Ok(d) => d,
        Err(e) => {
            eprintln!("open failed: {e}");
            std::process::exit(1);
        }
    };

    match vial::protocol_version(&dev) {
        Ok(v) => println!("  VIA protocol version : {v}"),
        Err(e) => println!("  VIA protocol version : ERR {e}"),
    }

    let layers = match vial::layer_count(&dev) {
        Ok(n) => {
            println!("  layer count          : {n}");
            Some(n)
        }
        Err(e) => {
            println!("  layer count          : ERR {e}");
            None
        }
    };

    match vial::vial_keyboard_id(&dev) {
        Ok((ver, uid)) => println!("  Vial proto / uid     : v{ver}  uid={uid:02x?}"),
        Err(e) => println!("  Vial proto / uid     : ERR {e}"),
    }

    match vial::layout_options(&dev) {
        Ok(opts) => println!("  layout options       : 0x{opts:08x} ({opts})"),
        Err(e) => println!("  layout options       : ERR {e}"),
    }

    let size = match vial::vial_size(&dev) {
        Ok(s) => {
            println!("  definition size      : {s} bytes (compressed)");
            Some(s)
        }
        Err(e) => {
            println!("  definition size      : ERR {e}");
            None
        }
    };

    if let Some(size) = size {
        match vial::vial_definition(&dev, size) {
            Ok(blob) => match vial::decompress(&blob) {
                Ok(json) => {
                    println!("  decompressed         : {} bytes JSON", json.len());
                    let has_matrix = json.contains("\"matrix\"");
                    let has_layouts = json.contains("\"layouts\"");
                    println!("  has matrix / layouts : {has_matrix} / {has_layouts}");
                    // Dump the full definition so the KLE parser can be built
                    // and tested against the real board's data.
                    if let Ok(dir) = std::env::var("PROBE_DUMP_DIR") {
                        let path = format!("{dir}/corne-definition.json");
                        match std::fs::write(&path, &json) {
                            Ok(_) => println!("  full JSON written to : {path}"),
                            Err(e) => println!("  JSON dump failed     : {e}"),
                        }
                    }
                    let head: String = json.chars().take(600).collect();
                    println!("\n--- definition head ---\n{head}\n--- end ---");
                }
                Err(e) => println!("  decompress           : ERR {e}"),
            },
            Err(e) => println!("  definition fetch     : ERR {e}"),
        }
    }

    match vial::unlock_status(&dev) {
        Ok(s) => println!(
            "  vial security        : unlocked={} in_progress={} combo_keys={:?}",
            s.unlocked, s.unlock_in_progress, s.keys
        ),
        Err(e) => println!("  vial security        : ERR {e}"),
    }

    // Matrix-state support decides whether live layer-following works without
    // any firmware change. Poll briefly and report both support and activity.
    match vial::switch_matrix_state(&dev, 8) {
        Ok(first) => {
            println!("\n  matrix state         : SUPPORTED  first={first:02x?}");
            let secs: u64 = std::env::var("PROBE_MATRIX_SECS")
                .ok()
                .and_then(|s| s.parse().ok())
                .unwrap_or(0);
            if secs > 0 {
                println!("  polling {secs}s — press some keys on the board...");
                let start = std::time::Instant::now();
                let mut last = first;
                let mut events = 0u32;
                while start.elapsed().as_secs() < secs {
                    if let Ok(cur) = vial::switch_matrix_state(&dev, 8) {
                        if cur != last {
                            events += 1;
                            println!("    change #{events}: {cur:02x?}");
                            last = cur;
                        }
                    }
                    std::thread::sleep(std::time::Duration::from_millis(25));
                }
                println!("  poll done            : {events} change(s) observed");
            }
        }
        Err(e) => println!("\n  matrix state         : ERR {e}"),
    }

    // Pull a small slice of the keymap so we confirm VIA reads too.
    if let Some(layers) = layers {
        // We don't know rows/cols until the definition is parsed; read the
        // first layer of a generous 8x7 matrix (Corne v4) just to prove reads.
        let probe_bytes = (layers as usize) * 8 * 7 * 2;
        match vial::keymap_buffer(&dev, probe_bytes.min(896)) {
            Ok(bytes) => {
                let codes: Vec<String> = bytes
                    .chunks(2)
                    .map(|c| format!("{:04X}", u16::from_be_bytes([c[0], c[1]])))
                    .collect();
                println!("\n  keymap read OK       : {} bytes", bytes.len());
                println!("  first keycodes       : {}", codes[..8].join(" "));
                if let Ok(dir) = std::env::var("PROBE_DUMP_DIR") {
                    let path = format!("{dir}/corne-keymap.txt");
                    let _ = std::fs::write(&path, codes.join(" "));
                    println!("  full keymap written  : {path}");
                }
            }
            Err(e) => println!("\n  keymap read          : ERR {e}"),
        }
    }
}
