// Host-side reconstruction of QMK's active-layer state from the raw switch
// matrix. The device tells us *which switches are held* (via the VIA
// switch-matrix poll) and we already know *what every position does on every
// layer* (the keymap), so the layer arithmetic QMK performs on-board can be
// replayed here — no firmware modification needed.
//
// Covered: MO, LT, TT (held = momentary), OSL (latched one-shot), TG, TO, DF,
// and the tri-layer pair (Lower/Upper -> layers 1/2, both -> 3, QMK defaults).

const KC_TRNS = 0x0001

// Keycode ranges, mirroring qmkKeycodes.ts (kept numeric here for speed —
// this runs on every matrix change).
const isMO = (kc: number) => kc >= 0x5220 && kc <= 0x523f
const isTG = (kc: number) => kc >= 0x5260 && kc <= 0x527f
const isTO = (kc: number) => kc >= 0x5200 && kc <= 0x521f
const isDF = (kc: number) => kc >= 0x5240 && kc <= 0x525f
const isOSL = (kc: number) => kc >= 0x5280 && kc <= 0x529f
const isTT = (kc: number) => kc >= 0x52c0 && kc <= 0x52df
const isLT = (kc: number) => kc >= 0x4000 && kc <= 0x4fff
const layerArg = (kc: number) => (isLT(kc) ? (kc >> 8) & 0x0f : kc & 0x1f)

const TRI_LOWER = 0x7c77 // QK_TRI_LAYER_LOWER
const TRI_UPPER = 0x7c78 // QK_TRI_LAYER_UPPER
// QMK defaults; the actual values live in firmware config and are not
// readable over HID, but virtually every tri-layer keymap uses 1/2/3.
const TRI_LAYERS = { lower: 1, upper: 2, adjust: 3 } as const

export interface KeymapSource {
  rows: number
  cols: number
  layerCount: number
  /** Keycodes, layer-major: `layer*rows*cols + row*cols + col`. */
  keymap: number[]
}

export interface LayerFrame {
  /** Held switches as "row,col" strings (cheap Set keys). */
  pressed: Set<string>
  /** QMK layer_state bitmask (bit n = layer n active). */
  layerBits: number
  /** Highest active layer — what the overlay should display. */
  activeLayer: number
}

/**
 * Stateful tracker. Feed it every matrix snapshot in order; it keeps the
 * persistent bits (toggles, default layer, one-shots) across frames and
 * recomputes the momentary bits per frame.
 */
export class LayerTracker {
  private src: KeymapSource
  private prevHeld = new Set<number>() // row*cols+col of held switches
  private toggleBits = 0 // TG accumulations
  private moveBits = 0 // TO() replaces these wholesale
  private oneshotBits = 0 // OSL latch, cleared by the next other key
  private defaultLayer = 0

  constructor(src: KeymapSource) {
    this.src = src
  }

  /** Keycode at (layer, row, col). */
  private at(layer: number, row: number, col: number): number {
    return this.src.keymap[layer * this.src.rows * this.src.cols + row * this.src.cols + col] ?? 0
  }

  /** Resolve a position through transparency under the given layer bits. */
  private resolve(row: number, col: number, bits: number): number {
    for (let l = this.src.layerCount - 1; l >= 0; l--) {
      if (!(bits & (1 << l))) continue
      const kc = this.at(l, row, col)
      if (kc !== KC_TRNS) return kc
    }
    const kc = this.at(this.defaultLayer, row, col)
    return kc === KC_TRNS ? 0 : kc
  }

  /** Ingest one matrix snapshot (one byte per row, bit c = switch (r,c) held). */
  update(matrix: Uint8Array | number[]): LayerFrame {
    const { rows, cols } = this.src
    const held = new Set<number>()
    const pressed = new Set<string>()
    for (let r = 0; r < rows && r < matrix.length; r++) {
      const byte = matrix[r]
      if (!byte) continue
      for (let c = 0; c < cols && c < 8; c++) {
        if (byte & (1 << c)) {
          held.add(r * cols + c)
          pressed.add(`${r},${c}`)
        }
      }
    }

    // --- press edges: persistent effects fire once, on the press ---------
    // Resolve edge keycodes against the *previous* frame's bits, which is how
    // QMK sees them (the key was pressed while the old state was in effect).
    const prevBits = this.compose(this.momentary(this.prevHeld))
    for (const idx of held) {
      if (this.prevHeld.has(idx)) continue
      const kc = this.resolve(Math.floor(idx / cols), idx % cols, prevBits)
      if (isTG(kc)) this.toggleBits ^= 1 << layerArg(kc)
      else if (isTO(kc)) this.moveBits = 1 << layerArg(kc)
      else if (isDF(kc)) this.defaultLayer = layerArg(kc)
      else if (isOSL(kc)) this.oneshotBits |= 1 << layerArg(kc)
      // Any other key press consumes a pending one-shot.
      else if (this.oneshotBits && !isMO(kc) && !isTT(kc)) this.oneshotBits = 0
    }
    this.prevHeld = held

    const bits = this.compose(this.momentary(held))
    // Display the top-most active layer; with nothing held that's the default.
    let active = this.defaultLayer
    for (let l = this.src.layerCount - 1; l >= 0; l--) {
      if (bits & (1 << l)) {
        active = l
        break
      }
    }
    return { pressed, layerBits: bits, activeLayer: active }
  }

  /** Momentary bits from held keys — fixpoint over MO/LT/TT and tri-layer. */
  private momentary(held: Set<number>): number {
    const { cols } = this.src
    let momentary = 0
    // Layer activation only ever adds bits, so this converges in at most
    // layerCount rounds.
    for (let round = 0; round < this.src.layerCount + 1; round++) {
      let next = 0
      let lower = false
      let upper = false
      const bits = this.compose(momentary)
      for (const idx of held) {
        const kc = this.resolve(Math.floor(idx / cols), idx % cols, bits)
        if (isMO(kc) || isTT(kc) || isLT(kc)) next |= 1 << layerArg(kc)
        else if (kc === TRI_LOWER) lower = true
        else if (kc === TRI_UPPER) upper = true
      }
      if (lower) next |= 1 << TRI_LAYERS.lower
      if (upper) next |= 1 << TRI_LAYERS.upper
      if (lower && upper) next |= 1 << TRI_LAYERS.adjust
      if (next === momentary) break
      momentary = next
    }
    return momentary
  }

  /** Full layer bitmask = default ∪ persistent ∪ one-shot ∪ momentary. */
  private compose(momentary: number): number {
    return (1 << this.defaultLayer) | this.moveBits | this.toggleBits | this.oneshotBits | momentary
  }
}
