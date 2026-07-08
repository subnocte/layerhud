# LayerHUD

*A heads-up display for your keyboard layers.*

A transparent, always-on-top desktop overlay that shows your Vial/VIA
keyboard's layout — and **follows the active layer live** while you type. Hold your `Lower` key and
the overlay flips to layer 1; press a key and it lights up on screen. No
firmware changes required.

Built for the moment you think *"…where did I put `[` again?"*

> LayerHUD started as a personal tool for my own Corne v4 and is shared
> as-is, in the hope it's useful. Expect rough edges outside the setups
> listed under [Known limitations](#known-limitations).

## How it works

- **Plug in a [Vial](https://get.vial.today/) keyboard** — the physical layout,
  the full keymap, and the layer count are read straight from the device over
  raw HID (Vial embeds its definition in the firmware). Zero configuration.
- **Live layer following** — the app polls the switch matrix (a standard VIA
  feature) and replays QMK's layer arithmetic on the host: `MO`, `LT`, `TT`,
  `OSL`, `TG`, `TO`, `DF`, and the tri-layer `Lower`/`Upper` pair are all
  understood. The displayed layer changes the instant the board's does.
- **Pressed keys light up** — useful to confirm which physical switch carries
  which legend.
- **Plain VIA boards** (as used with [Remap](https://remap-keys.app/)) don't
  embed a definition; drop the keyboard's VIA definition JSON onto the window
  once and it's cached per device for next time. Keymap reading and live
  following work the same afterwards.
- **No keyboard at all?** Drop a `.vil` export (Vial: *File → Export keymap*)
  to browse a keymap statically.

## Usage

- The overlay stays on top (and on every macOS Space). Drag the title bar to
  move it, resize it like any window — keys scale to fit.
- Tabs switch layers manually; clicking a tab **pins** that layer for studying.
  Click it again (or press `Esc`, or hit *⇢ follow*) to resume following the
  board. Number keys `0`–`9` pin layers too.
- The `⋯` menu holds themes (Catppuccin / Tokyo Night / Nord, dark & light),
  opacity, auto-fade, and a keymap reload for picking up Vial edits without
  replugging.
- The overlay dims after a few idle seconds on the base layer and wakes on any
  key press or layer change.

## Install

Grab the latest build from [Releases](../../releases) (macOS `.dmg`, Windows
`.msi`).

> **macOS:** builds are not code-signed yet, so Gatekeeper will block the
> first launch. Right-click the app → **Open** → **Open**, or run
> `xattr -dr com.apple.quarantine /Applications/LayerHUD.app`.
>
> **Windows:** SmartScreen may show "Windows protected your PC" — choose
> *More info* → *Run anyway*.

LayerHUD makes **no network connections** and never stores your keystrokes;
the switch matrix is read only to light up keys and infer the active layer —
and reading it at all requires Vial's physical unlock, by design.

## Known limitations

- **Windows builds are untested** — the code is fully cross-platform and CI
  builds both OSes, but only macOS has been verified on hardware so far.
- **Plain-VIA (Remap) boards are untested on hardware** — the flow is
  implemented, but has only been exercised against a Vial board.
- Tri-layer following assumes QMK's default target layers (1 / 2 / 3). If
  your firmware calls `set_tri_layer_layers()` with something else, the
  adjust layer will display wrong.
- Keyboards with non-zero layout options, encoders, or very large matrices
  may render imperfectly — reports welcome.
- Keyboard-specific custom keycodes show as generic `KB(n)` tags (their
  names are not exposed over HID).

## Development

```bash
npm install
npm run tauri dev    # desktop app (requires Rust)
npm run dev          # UI only, in a browser, with the bundled sample
npm test             # layer-inference + layout-parser tests
```

`src-tauri/examples/probe.rs` is a CLI diagnostic that exercises the whole HID
protocol against a connected board:

```bash
cd src-tauri && PROBE_MATRIX_SECS=10 cargo run --example probe
```

### Architecture

```
src-tauri/src/vial.rs      VIA/Vial raw-HID protocol (read-only)
src-tauri/src/monitor.rs   connection lifecycle + 40 Hz matrix polling → events
src/lib/kle.ts             KLE geometry parser (from the Vial definition)
src/lib/qmkKeycodes.ts     u16 keycode → canonical QMK name
src/lib/keycodes.ts        QMK name → on-screen legend
src/lib/layerState.ts      host-side replay of QMK layer state
src/composables/useKeyboard.ts   front-end state (phase / model / live layer)
```

## Built with

Tauri 2 (Rust) + Vue 3 + Vite + TypeScript.

## License

[MIT](./LICENSE)
