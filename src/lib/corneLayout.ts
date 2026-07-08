// Physical layout for the Corne v4 (LAYOUT_split_3x6_3_ex2, 46 keys).
// Coordinates and the matrix mapping are taken verbatim from foostan's official
// QMK keyboard.json (crkbd rev4_1). x/y are in key units and already encode the
// column stagger and the gap between halves; h is the height multiplier (the
// inner thumb keys are 1.5u tall). row/col are .vil matrix coordinates, so
// legends can be read straight from a Vial .vil export.
//
// Matrix is 8 rows x 7 cols: rows 0-3 are the left half, rows 4-7 the right;
// col 6 holds the two extra center keys per half that the v4 added in place of
// the v3 OLED.
//
// Source: foostan/crkbd rev4_1 keyboard.json -> layouts.LAYOUT_split_3x6_3_ex2

export interface KeyPos {
  x: number
  y: number
  row: number
  col: number
  /** height multiplier in key units (default 1) */
  h?: number
}

// [x, y, matrixRow, matrixCol, h?]
const LAYOUT: ReadonlyArray<[number, number, number, number, number?]> = [
  // --- top row ---
  [0, 0.3, 0, 0], [1, 0.3, 0, 1], [2, 0.1, 0, 2], [3, 0, 0, 3], [4, 0.1, 0, 4], [5, 0.2, 0, 5], [6, 0.7, 0, 6],
  [8, 0.7, 4, 6], [9, 0.2, 4, 5], [10, 0.1, 4, 4], [11, 0, 4, 3], [12, 0.1, 4, 2], [13, 0.3, 4, 1], [14, 0.3, 4, 0],
  // --- home row ---
  [0, 1.3, 1, 0], [1, 1.3, 1, 1], [2, 1.1, 1, 2], [3, 1, 1, 3], [4, 1.1, 1, 4], [5, 1.2, 1, 5], [6, 1.7, 1, 6],
  [8, 1.7, 5, 6], [9, 1.2, 5, 5], [10, 1.1, 5, 4], [11, 1, 5, 3], [12, 1.1, 5, 2], [13, 1.3, 5, 1], [14, 1.3, 5, 0],
  // --- bottom row ---
  [0, 2.3, 2, 0], [1, 2.3, 2, 1], [2, 2.1, 2, 2], [3, 2, 2, 3], [4, 2.1, 2, 4], [5, 2.2, 2, 5],
  [9, 2.2, 6, 5], [10, 2.1, 6, 4], [11, 2, 6, 3], [12, 2.1, 6, 2], [13, 2.3, 6, 1], [14, 2.3, 6, 0],
  // --- thumbs (inner key is 1.5u tall) ---
  [4, 3.7, 3, 3], [5, 3.7, 3, 4], [6, 3.2, 3, 5, 1.5],
  [8, 3.2, 7, 5, 1.5], [9, 3.7, 7, 4], [10, 3.7, 7, 3],
]

export function corneLayout(): KeyPos[] {
  return LAYOUT.map(([x, y, row, col, h]) => ({ x, y, row, col, h }))
}

export function layoutBounds(keys: KeyPos[]) {
  let width = 0
  let height = 0
  for (const k of keys) {
    width = Math.max(width, k.x + 1)
    height = Math.max(height, k.y + (k.h ?? 1))
  }
  return { width, height }
}
