// Parse a Vial .vil file (its exported JSON).
// We only need the layout array ([layer][row][col] keycode strings).

export interface VilFile {
  version?: number
  uid?: number
  /** [layer][row][col] keycode strings; col is the matrix coordinate */
  layout: string[][][]
}

export interface ParsedKeymap {
  layerCount: number
  layout: string[][][]
}

export function parseVil(json: unknown): ParsedKeymap {
  const f = json as VilFile
  if (!f || !Array.isArray(f.layout) || f.layout.length === 0) {
    throw new Error('Invalid .vil: layout array not found')
  }
  return { layerCount: f.layout.length, layout: f.layout }
}

/** Safely read a matrix cell; out-of-range is treated as KC_NO. */
export function keyAt(
  km: ParsedKeymap,
  layer: number,
  row: number,
  col: number,
): string {
  return km.layout?.[layer]?.[row]?.[col] ?? 'KC_NO'
}
