// A source-agnostic view of a keyboard for rendering. Both a live device
// (Vial definition + keymap over HID) and a dropped .vil file collapse to the
// same shape, so the view never has to know where the data came from.

import { parseKle, visibleKeys, layoutBounds as kleBounds } from './kle'
import { decodeKeycode } from './qmkKeycodes'
import { formatKeycode, type KeyLegend } from './keycodes'
import { corneLayout, layoutBounds as corneBounds } from './corneLayout'
import { keyAt, type ParsedKeymap } from './vil'
import type { Readout } from './device'

export interface PlacedKey {
  x: number
  y: number
  w: number
  h: number
  /** Rotation in degrees about (rx, ry); 0/0/0 when upright. */
  r: number
  rx: number
  ry: number
  matrix: [number, number] | null
}

export interface KbModel {
  name: string
  layerCount: number
  keys: PlacedKey[]
  bounds: { width: number; height: number }
  /** Legend to show for a key on a given layer. */
  legendAt(layer: number, key: PlacedKey): KeyLegend
}

const EMPTY: KeyLegend = { label: '', kind: 'none' }

/**
 * Build a model from a live device readout plus a definition JSON — the
 * firmware's own (Vial) or one supplied by the user (plain VIA / Remap).
 */
export function modelFromDevice(r: Readout, definitionJson: string): KbModel {
  const layout = parseKle(JSON.parse(definitionJson))
  const vis = visibleKeys(layout, r.layoutOptions)
  const b = kleBounds(vis)
  const stride = r.rows * r.cols
  return {
    name: r.name,
    layerCount: r.layerCount,
    keys: vis.map((k) => ({ ...k })),
    bounds: { width: b.w, height: b.h },
    legendAt(layer, key) {
      if (!key.matrix) return EMPTY
      const [row, col] = key.matrix
      const raw = r.keymap[layer * stride + row * r.cols + col] ?? 0
      return formatKeycode(decodeKeycode(raw))
    },
  }
}

/**
 * Build a model from a parsed .vil file. .vil carries no geometry, so we pair
 * it with the baked Corne layout — the bundled sample is Corne-shaped.
 */
export function modelFromVil(km: ParsedKeymap, name = 'Keyboard'): KbModel {
  const cl = corneLayout()
  const b = corneBounds(cl)
  return {
    name,
    layerCount: km.layerCount,
    keys: cl.map((k) => ({
      x: k.x,
      y: k.y,
      w: 1,
      h: k.h ?? 1,
      r: 0,
      rx: 0,
      ry: 0,
      matrix: [k.row, k.col],
    })),
    bounds: { width: b.width, height: b.height },
    legendAt(layer, key) {
      if (!key.matrix) return EMPTY
      const [row, col] = key.matrix
      return formatKeycode(keyAt(km, layer, row, col))
    },
  }
}
