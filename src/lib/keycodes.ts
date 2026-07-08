// Convert QMK/Vial keycode strings into short labels for on-screen display.

export type KeyKind = 'normal' | 'layer' | 'mod' | 'transparent' | 'none'

export interface KeyLegend {
  label: string
  /** Small badge in the top-right corner (layer number, modifier glyphs, etc.) */
  sub?: string
  kind: KeyKind
  /** Target layer, if this is a layer-switch key */
  targetLayer?: number
}

const MODS = new Set([
  'KC_LSFT', 'KC_RSFT', 'KC_LCTL', 'KC_RCTL',
  'KC_LALT', 'KC_RALT', 'KC_LGUI', 'KC_RGUI',
])

// Modifier-wrapper heads (e.g. LSFT(KC_1), C(KC_X)) -> glyph shown on the badge.
const MOD_GLYPH: Record<string, string> = {
  LCTL: '⌃', RCTL: '⌃', C: '⌃',
  LSFT: '⇧', RSFT: '⇧', S: '⇧',
  LALT: '⌥', RALT: '⌥', A: '⌥',
  LGUI: '⌘', RGUI: '⌘', G: '⌘',
  HYPR: 'Hyp', MEH: 'Meh',
}

const SIMPLE: Record<string, string> = {
  KC_ENT: '⏎', KC_ENTER: '⏎', KC_SPC: '␣', KC_SPACE: '␣',
  KC_BSPC: '⌫', KC_TAB: '⇥', KC_ESC: 'Esc', KC_DEL: 'Del',
  KC_LSFT: '⇧', KC_RSFT: '⇧', KC_LCTL: '⌃', KC_RCTL: '⌃',
  KC_LALT: '⌥', KC_RALT: '⌥', KC_LGUI: '⌘', KC_RGUI: '⌘',
  KC_CAPS: '⇪',
  KC_LEFT: '←', KC_RIGHT: '→', KC_UP: '↑', KC_DOWN: '↓',
  KC_HOME: 'Hom', KC_END: 'End', KC_PGUP: 'PgU', KC_PGDN: 'PgD',
  KC_COMM: ',', KC_DOT: '.', KC_SLSH: '/', KC_SCLN: ';', KC_QUOT: "'",
  KC_MINS: '-', KC_EQL: '=', KC_LBRC: '[', KC_RBRC: ']', KC_BSLS: '\\',
  KC_GRV: '`',
  KC_EXLM: '!', KC_AT: '@', KC_HASH: '#', KC_DLR: '$', KC_PERC: '%',
  KC_CIRC: '^', KC_AMPR: '&', KC_ASTR: '*', KC_LPRN: '(', KC_RPRN: ')',
  KC_UNDS: '_', KC_PLUS: '+', KC_PIPE: '|', KC_TILD: '~',
  KC_LCBR: '{', KC_RCBR: '}', KC_DQUO: '"', KC_COLN: ':',
  KC_VOLU: '🔊', KC_VOLD: '🔉', KC_MUTE: '🔇',
  KC_MPLY: '⏯', KC_MNXT: '⏭', KC_MPRV: '⏮', KC_MSTP: '⏹',
  KC_BRIU: '☀+', KC_BRID: '☀−',
  // Mouse keys.
  KC_MS_U: 'M↑', KC_MS_D: 'M↓', KC_MS_L: 'M←', KC_MS_R: 'M→',
  KC_WH_U: 'W↑', KC_WH_D: 'W↓', KC_WH_L: 'W←', KC_WH_R: 'W→',
  KC_BTN1: 'M1', KC_BTN2: 'M2', KC_BTN3: 'M3', KC_BTN4: 'M4', KC_BTN5: 'M5',
  // RGB underglow.
  RGB_TOG: 'RGB', RGB_MOD: 'RGB▸', RGB_RMOD: 'RGB◂',
  RGB_HUI: 'Hue+', RGB_HUD: 'Hue−', RGB_SAI: 'Sat+', RGB_SAD: 'Sat−',
  RGB_VAI: 'Val+', RGB_VAD: 'Val−', RGB_SPI: 'Spd+', RGB_SPD: 'Spd−',
}

const MT_MOD: Record<string, string> = {
  MOD_LCTL: '⌃', MOD_RCTL: '⌃', MOD_LSFT: '⇧', MOD_RSFT: '⇧',
  MOD_LALT: '⌥', MOD_RALT: '⌥', MOD_LGUI: '⌘', MOD_RGUI: '⌘',
}

/** Peel nested modifier wrappers (LSFT(LCTL(KC_X))) down to the inner keycode. */
function stripMods(kc: string): { mods: string; inner: string } | null {
  const m = kc.match(/^([A-Z][A-Z0-9]*)\((.+)\)$/)
  if (!m || !(m[1] in MOD_GLYPH)) return null
  const rest = stripMods(m[2])
  return rest
    ? { mods: MOD_GLYPH[m[1]] + rest.mods, inner: rest.inner }
    : { mods: MOD_GLYPH[m[1]], inner: m[2] }
}

/** Glyphs for an MT() modifier expression, e.g. "MOD_LCTL | MOD_LSFT". */
function modsFromExpr(expr: string): string {
  return (expr.match(/MOD_[LR](?:CTL|SFT|ALT|GUI)/g) || [])
    .map((t) => MT_MOD[t] ?? '')
    .join('')
}

export function formatKeycode(raw: string): KeyLegend {
  const kc = (raw ?? '').trim()
  if (!kc || kc === 'KC_NO') return { label: '', kind: 'none' }
  if (kc === 'KC_TRNS' || kc === 'KC_TRANSPARENT' || kc === '_______') {
    return { label: '▽', kind: 'transparent' }
  }

  // Tri-layer keys (Lower / Upper; holding both reaches the adjust layer).
  // They switch layers, so flag them as such — but the target layer lives in
  // firmware config, not the keycode, so no click-to-jump target is set.
  if (kc === 'QK_TRI_LAYER_LOWER' || kc === 'TL_LOWR') return { label: 'Lower', sub: 'TRI', kind: 'layer' }
  if (kc === 'QK_TRI_LAYER_UPPER' || kc === 'TL_UPPR') return { label: 'Upper', sub: 'TRI', kind: 'layer' }
  if (kc === 'QK_BOOT' || kc === 'QK_BOOTLOADER' || kc === 'QK_RBT') {
    return { label: 'Boot', kind: 'mod' }
  }

  let m: RegExpMatchArray | null
  // momentary / toggle / other layer-switch keys
  if ((m = kc.match(/^MO\((\d+)\)$/)))  return { label: `L${m[1]}`, sub: 'MO',  kind: 'layer', targetLayer: +m[1] }
  if ((m = kc.match(/^TG\((\d+)\)$/)))  return { label: `L${m[1]}`, sub: 'TG',  kind: 'layer', targetLayer: +m[1] }
  if ((m = kc.match(/^TO\((\d+)\)$/)))  return { label: `L${m[1]}`, sub: 'TO',  kind: 'layer', targetLayer: +m[1] }
  if ((m = kc.match(/^TT\((\d+)\)$/)))  return { label: `L${m[1]}`, sub: 'TT',  kind: 'layer', targetLayer: +m[1] }
  if ((m = kc.match(/^OSL\((\d+)\)$/))) return { label: `L${m[1]}`, sub: 'OSL', kind: 'layer', targetLayer: +m[1] }
  if ((m = kc.match(/^DF\((\d+)\)$/)))  return { label: `L${m[1]}`, sub: 'DF',  kind: 'layer', targetLayer: +m[1] }

  // layer-tap: LT(n, kc) / LTn(kc)
  if ((m = kc.match(/^LT\((\d+),\s*([A-Z0-9_]+)\)$/)) || (m = kc.match(/^LT(\d+)\(([A-Z0-9_]+)\)$/))) {
    const inner = formatKeycode(m[2])
    return { label: inner.label || m[2], sub: `L${m[1]}`, kind: 'layer', targetLayer: +m[1] }
  }
  // mod-tap: XXX_T(kc) / MT(MOD_x, kc) — hold = modifier, tap = key
  if ((m = kc.match(/^([A-Z]+)_T\(([A-Z0-9_]+)\)$/))) {
    const inner = formatKeycode(m[2])
    return { label: inner.label || m[2], sub: MOD_GLYPH[m[1]] ?? 'mod', kind: 'mod' }
  }
  if ((m = kc.match(/^MT\(([^,]+),\s*([A-Z0-9_]+)\)$/))) {
    const inner = formatKeycode(m[2])
    return { label: inner.label || m[2], sub: modsFromExpr(m[1]) || 'mod', kind: 'mod' }
  }

  if (kc in SIMPLE) return { label: SIMPLE[kc], kind: MODS.has(kc) ? 'mod' : 'normal' }

  let s: RegExpMatchArray | null
  if ((s = kc.match(/^KC_([A-Z])$/)))     return { label: s[1], kind: 'normal' }
  if ((s = kc.match(/^KC_(\d)$/)))        return { label: s[1], kind: 'normal' }
  if ((s = kc.match(/^KC_(F\d{1,2})$/)))  return { label: s[1], kind: 'normal' }

  // modifier-held single key: LSFT(KC_1) -> "1" with a ⇧ badge (layout-independent)
  const mod = stripMods(kc)
  if (mod) {
    const inner = formatKeycode(mod.inner)
    return { label: inner.label || mod.inner.replace(/^KC_/, ''), sub: mod.mods, kind: 'mod' }
  }

  // Fallback: strip the prefix and show it raw
  return { label: kc.replace(/^KC_/, ''), kind: 'normal' }
}
