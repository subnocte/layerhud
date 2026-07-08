// Parse the KLE (Keyboard-Layout-Editor) "keymap" that Vial bakes into the
// firmware definition. KLE describes physical geometry: a flat list of rows
// where {x,y,w,h,r,rx,ry} property objects nudge a cursor and strings are keys.
//
// Vial overloads the key label to also carry, by newline-separated position:
//   index 0 — matrix coordinate "row,col"
//   index 3 — layout-option assignment "group,choice" (optional)
//   index 8 — the literal "e", marking an encoder variant (optional)

export interface KleKey {
  /** Matrix [row, col] used to look up the keycode, or null for decoration. */
  matrix: [number, number] | null
  x: number
  y: number
  w: number
  h: number
  /** Rotation angle (deg) and origin, in key units. 0 / 0 / 0 when upright. */
  r: number
  rx: number
  ry: number
  /** Layout-option gate [group, choice]; the key shows only when selected. */
  option: [number, number] | null
  isEncoder: boolean
}

export interface KleLayout {
  name: string
  rows: number
  cols: number
  keys: KleKey[]
  /** Option groups: each is [groupName, choice0, choice1, …]. */
  optionGroups: string[][]
}

interface VialDefinition {
  name?: string
  matrix?: { rows: number; cols: number }
  layouts?: { labels?: string[][]; keymap?: unknown[] }
}

function parseMatrix(label: string | undefined): [number, number] | null {
  const m = (label ?? '').match(/^(\d+),(\d+)$/)
  return m ? [Number(m[1]), Number(m[2])] : null
}

function parseOption(label: string | undefined): [number, number] | null {
  const m = (label ?? '').match(/^(\d+),(\d+)$/)
  return m ? [Number(m[1]), Number(m[2])] : null
}

/** Walk the KLE keymap, producing absolutely-positioned keys. */
export function parseKle(definition: VialDefinition): KleLayout {
  const keymap = definition.layouts?.keymap ?? []
  const keys: KleKey[] = []

  // Cursor state. rx/ry hold the active rotation origin; setting them snaps the
  // cursor back to that origin (KLE semantics), so rotated clusters position
  // relative to it.
  const cur = { x: 0, y: 0, w: 1, h: 1, r: 0, rx: 0, ry: 0 }

  for (const row of keymap) {
    if (!Array.isArray(row)) continue // leading metadata object, if any
    for (const item of row) {
      if (item !== null && typeof item === 'object') {
        // Property object — apply in declared order so rx/ry reset precedes x/y.
        for (const [k, v] of Object.entries(item as Record<string, number>)) {
          switch (k) {
            case 'r':
              cur.r = v
              break
            case 'rx':
              cur.rx = v
              cur.x = v
              cur.y = cur.ry
              break
            case 'ry':
              cur.ry = v
              cur.x = cur.rx
              cur.y = v
              break
            case 'x':
              cur.x += v
              break
            case 'y':
              cur.y += v
              break
            case 'w':
              cur.w = v
              break
            case 'h':
              cur.h = v
              break
          }
        }
      } else if (typeof item === 'string') {
        const labels = item.split('\n')
        keys.push({
          matrix: parseMatrix(labels[0]),
          x: cur.x,
          y: cur.y,
          w: cur.w,
          h: cur.h,
          r: cur.r,
          rx: cur.rx,
          ry: cur.ry,
          option: parseOption(labels[3]),
          isEncoder: labels[8] === 'e',
        })
        cur.x += cur.w
        cur.w = 1
        cur.h = 1
      }
    }
    cur.y += 1
    cur.x = cur.rx // new row starts at the rotation origin (0 when upright)
  }

  return {
    name: definition.name ?? 'Keyboard',
    rows: definition.matrix?.rows ?? 0,
    cols: definition.matrix?.cols ?? 0,
    keys,
    optionGroups: definition.layouts?.labels ?? [],
  }
}

/**
 * Decode the device's packed layout-option value into a per-group choice.
 * VIA packs the first group into the most-significant bits, each group using
 * just enough bits for its choice count.
 */
export function decodeLayoutOptions(value: number, groups: string[][]): number[] {
  const choice = new Array(groups.length).fill(0)
  let v = value
  for (let i = groups.length - 1; i >= 0; i--) {
    const count = Math.max(2, groups[i].length - 1)
    const bits = Math.max(1, Math.ceil(Math.log2(count)))
    choice[i] = v & ((1 << bits) - 1)
    v >>= bits
  }
  return choice
}

/**
 * Keep only the keys that are real (have a matrix slot) and active under the
 * current layout-option selection.
 */
export function visibleKeys(layout: KleLayout, layoutOptions: number): KleKey[] {
  const choice = decodeLayoutOptions(layoutOptions, layout.optionGroups)
  return layout.keys.filter((k) => {
    if (!k.matrix) return false
    if (!k.option) return true
    return choice[k.option[0]] === k.option[1]
  })
}

/** Bounding box over a set of keys, accounting for rotation. */
export function layoutBounds(keys: KleKey[]): { w: number; h: number } {
  let maxX = 0
  let maxY = 0
  for (const k of keys) {
    // Corners of the (possibly rotated) cap, in key units.
    const corners = [
      [k.x, k.y],
      [k.x + k.w, k.y],
      [k.x, k.y + k.h],
      [k.x + k.w, k.y + k.h],
    ]
    const rad = (k.r * Math.PI) / 180
    const cos = Math.cos(rad)
    const sin = Math.sin(rad)
    for (const [cx, cy] of corners) {
      // Rotate the corner about (rx, ry).
      const dx = cx - k.rx
      const dy = cy - k.ry
      const rxp = k.rx + dx * cos - dy * sin
      const ryp = k.ry + dx * sin + dy * cos
      if (rxp > maxX) maxX = rxp
      if (ryp > maxY) maxY = ryp
    }
  }
  return { w: maxX, h: maxY }
}
