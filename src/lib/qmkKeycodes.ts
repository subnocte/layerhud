// Decode a raw 16-bit QMK keycode (as read from the device keymap buffer) into
// the canonical keycode *string* (e.g. "KC_Q", "MO(1)", "LT(2,KC_SPC)",
// "LSFT(KC_1)"). That string is then handed to formatKeycode() for display, so
// this module is the only place that needs to know the numeric encoding.

// HID/QMK "basic" keycodes (0x00–0xFF). Letters, digits and F-keys are filled
// in programmatically below; this table holds everything else.
const BASIC: Record<number, string> = {
  0x00: 'KC_NO',
  0x01: 'KC_TRNS',
  0x28: 'KC_ENT',
  0x29: 'KC_ESC',
  0x2a: 'KC_BSPC',
  0x2b: 'KC_TAB',
  0x2c: 'KC_SPC',
  0x2d: 'KC_MINS',
  0x2e: 'KC_EQL',
  0x2f: 'KC_LBRC',
  0x30: 'KC_RBRC',
  0x31: 'KC_BSLS',
  0x32: 'KC_NUHS',
  0x33: 'KC_SCLN',
  0x34: 'KC_QUOT',
  0x35: 'KC_GRV',
  0x36: 'KC_COMM',
  0x37: 'KC_DOT',
  0x38: 'KC_SLSH',
  0x39: 'KC_CAPS',
  0x46: 'KC_PSCR',
  0x47: 'KC_SCRL',
  0x48: 'KC_PAUS',
  0x49: 'KC_INS',
  0x4a: 'KC_HOME',
  0x4b: 'KC_PGUP',
  0x4c: 'KC_DEL',
  0x4d: 'KC_END',
  0x4e: 'KC_PGDN',
  0x4f: 'KC_RIGHT',
  0x50: 'KC_LEFT',
  0x51: 'KC_DOWN',
  0x52: 'KC_UP',
  0x53: 'KC_NUM',
  0x54: 'KC_PSLS',
  0x55: 'KC_PAST',
  0x56: 'KC_PMNS',
  0x57: 'KC_PPLS',
  0x58: 'KC_PENT',
  0x59: 'KC_P1',
  0x5a: 'KC_P2',
  0x5b: 'KC_P3',
  0x5c: 'KC_P4',
  0x5d: 'KC_P5',
  0x5e: 'KC_P6',
  0x5f: 'KC_P7',
  0x60: 'KC_P8',
  0x61: 'KC_P9',
  0x62: 'KC_P0',
  0x63: 'KC_PDOT',
  0x65: 'KC_APP',
  0x67: 'KC_PEQL',
  0x75: 'KC_HELP',
  0x76: 'KC_MENU',
  // System / media (QMK extends the HID table into 0xA5+).
  0xa5: 'KC_PWR',
  0xa6: 'KC_SLEP',
  0xa7: 'KC_WAKE',
  0xa8: 'KC_MUTE',
  0xa9: 'KC_VOLU',
  0xaa: 'KC_VOLD',
  0xab: 'KC_MNXT',
  0xac: 'KC_MPRV',
  0xad: 'KC_MSTP',
  0xae: 'KC_MPLY',
  0xaf: 'KC_MSEL',
  0xb1: 'KC_MAIL',
  0xb2: 'KC_CALC',
  0xb3: 'KC_MYCM',
  0xbd: 'KC_BRIU',
  0xbe: 'KC_BRID',
  // Mouse keys.
  0xcd: 'KC_MS_U',
  0xce: 'KC_MS_D',
  0xcf: 'KC_MS_L',
  0xd0: 'KC_MS_R',
  0xd1: 'KC_BTN1',
  0xd2: 'KC_BTN2',
  0xd3: 'KC_BTN3',
  0xd4: 'KC_BTN4',
  0xd5: 'KC_BTN5',
  0xd9: 'KC_WH_U',
  0xda: 'KC_WH_D',
  0xdb: 'KC_WH_L',
  0xdc: 'KC_WH_R',
  // Modifiers.
  0xe0: 'KC_LCTL',
  0xe1: 'KC_LSFT',
  0xe2: 'KC_LALT',
  0xe3: 'KC_LGUI',
  0xe4: 'KC_RCTL',
  0xe5: 'KC_RSFT',
  0xe6: 'KC_RALT',
  0xe7: 'KC_RGUI',
}

// A–Z, 1–0, F1–F24 follow contiguous HID ranges.
for (let i = 0; i < 26; i++) BASIC[0x04 + i] = `KC_${String.fromCharCode(65 + i)}`
for (let i = 0; i < 9; i++) BASIC[0x1e + i] = `KC_${i + 1}`
BASIC[0x27] = 'KC_0'
for (let i = 0; i < 12; i++) BASIC[0x3a + i] = `KC_F${i + 1}`
for (let i = 0; i < 12; i++) BASIC[0x68 + i] = `KC_F${i + 13}`

/** Resolve a basic keycode byte to a "KC_*" name, or a hex fallback. */
function basic(code: number): string {
  return BASIC[code] ?? `KC_0x${code.toString(16).toUpperCase()}`
}

// Named quantum keycodes outside the algorithmic ranges (RGB underglow,
// tri-layer, and assorted QK_QUANTUM specials).
const NAMED: Record<number, string> = {
  0x7c00: 'QK_BOOT',
  0x7c77: 'QK_TRI_LAYER_LOWER',
  0x7c78: 'QK_TRI_LAYER_UPPER',
  0x7820: 'RGB_TOG',
  0x7821: 'RGB_MOD',
  0x7822: 'RGB_RMOD',
  0x7823: 'RGB_HUI',
  0x7824: 'RGB_HUD',
  0x7825: 'RGB_SAI',
  0x7826: 'RGB_SAD',
  0x7827: 'RGB_VAI',
  0x7828: 'RGB_VAD',
  0x7829: 'RGB_SPI',
  0x782a: 'RGB_SPD',
}

// Modifier bit positions shared by modified keycodes and mod-tap.
// Bit 0x10 selects the right-hand mods.
function modNames(bits: number, prefix: 'KC' | 'MOD'): string[] {
  const right = (bits & 0x10) !== 0
  const out: string[] = []
  const side = right ? 'R' : 'L'
  if (bits & 0x01) out.push(`${prefix}_${side}CTL`)
  if (bits & 0x02) out.push(`${prefix}_${side}SFT`)
  if (bits & 0x04) out.push(`${prefix}_${side}ALT`)
  if (bits & 0x08) out.push(`${prefix}_${side}GUI`)
  return out
}

/**
 * Convert a 16-bit keycode to its canonical string form.
 *
 * Ranges follow QMK's `quantum_keycodes.h`. Anything we don't recognise is
 * returned as a `0x….` hex token so the UI can still show *something*.
 */
export function decodeKeycode(raw: number): string {
  if (raw === 0x0000) return 'KC_NO'
  if (raw === 0x0001) return 'KC_TRNS'

  // Basic keycodes.
  if (raw <= 0x00ff) return basic(raw)

  // Named quantum keycodes (RGB, …).
  if (raw in NAMED) return NAMED[raw]

  // Modified keycodes: mods applied to a basic key. 0x0100–0x1FFF.
  if (raw >= 0x0100 && raw <= 0x1fff) {
    const mods = modNames((raw >> 8) & 0x1f, 'KC')
    let s = basic(raw & 0xff)
    // Use the short wrapper names formatKeycode understands (LSFT(...), etc.).
    for (let i = mods.length - 1; i >= 0; i--) {
      s = `${mods[i].replace('KC_', '')}(${s})`
    }
    return s
  }

  // Mod-tap: hold = modifier(s), tap = key. 0x2000–0x3FFF.
  if (raw >= 0x2000 && raw <= 0x3fff) {
    const mods = modNames((raw >> 8) & 0x1f, 'MOD')
    return `MT(${mods.join(' | ') || 'MOD_LCTL'}, ${basic(raw & 0xff)})`
  }

  // Layer-tap: hold = layer, tap = key. 0x4000–0x4FFF.
  if (raw >= 0x4000 && raw <= 0x4fff) {
    return `LT(${(raw >> 8) & 0x0f}, ${basic(raw & 0xff)})`
  }

  // Layer-switch family. Each occupies a 0x20-wide block from 0x5200.
  if (raw >= 0x5200 && raw <= 0x521f) return `TO(${raw - 0x5200})`
  if (raw >= 0x5220 && raw <= 0x523f) return `MO(${raw - 0x5220})`
  if (raw >= 0x5240 && raw <= 0x525f) return `DF(${raw - 0x5240})`
  if (raw >= 0x5260 && raw <= 0x527f) return `TG(${raw - 0x5260})`
  if (raw >= 0x5280 && raw <= 0x529f) return `OSL(${raw - 0x5280})`
  if (raw >= 0x52c0 && raw <= 0x52df) return `TT(${raw - 0x52c0})`

  // Keyboard-defined custom keycodes (QK_KB / Vial user range). The device
  // doesn't expose their names, so render a short tag.
  if (raw >= 0x7c00 && raw <= 0x7fff) return `KB(${raw - 0x7c00})`

  return `0x${raw.toString(16).toUpperCase()}`
}
