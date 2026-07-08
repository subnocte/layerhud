// Bridge to the Rust keyboard monitor. The monitor owns the HID connection
// and pushes state; the front-end reads one snapshot on mount and then stays
// event-driven. Everything no-ops outside Tauri so the plain-browser dev
// server still runs (with the bundled sample).

import { invoke } from '@tauri-apps/api/core'
import { listen, type UnlistenFn } from '@tauri-apps/api/event'

export interface Readout {
  name: string
  vid: number
  pid: number
  rows: number
  cols: number
  layerCount: number
  layoutOptions: number
  /** Embedded Vial definition JSON; null on plain-VIA (Remap-style) boards. */
  definition: string | null
  /** Keycodes, layer-major: `layer*rows*cols + row*cols + col`. Empty until
   *  matrix dimensions are known (always known for Vial). */
  keymap: number[]
}

export interface KbState {
  phase: 'searching' | 'connected' | 'disconnected'
  readout: Readout | null
  /** Live matrix data is flowing (implies unlocked & supported). */
  matrixSupported: boolean | null
  /** true => Vial security blocks matrix reads until the user unlocks. */
  locked: boolean | null
  /** Keys to hold for the unlock combo, as [row, col] matrix coordinates. */
  unlockKeys: [number, number][]
}

export interface UnlockProgress {
  inProgress: boolean
  unlocked: boolean
}

export const isTauri = typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window

/** Current monitor state (the webview may mount after events already fired). */
export function snapshot(): Promise<KbState> {
  return invoke<KbState>('snapshot')
}

/** Re-read the keymap from the device (after editing it in the Vial app). */
export function refreshKeymap(): Promise<void> {
  return invoke('refresh')
}

/** Give the monitor matrix dims for a plain-VIA board (from a definition). */
export function setMatrixDims(rows: number, cols: number): Promise<void> {
  return invoke('set_matrix_dims', { rows, cols })
}

export function onKbState(cb: (s: KbState) => void): Promise<UnlistenFn> {
  return listen<KbState>('kb://state', (e) => cb(e.payload))
}

export function onMatrix(cb: (rows: number[]) => void): Promise<UnlistenFn> {
  return listen<number[]>('kb://matrix', (e) => cb(e.payload))
}

/** Begin the Vial unlock handshake; progress arrives via onUnlock. */
export function requestUnlock(): Promise<void> {
  return invoke('request_unlock')
}

export function onUnlock(cb: (p: UnlockProgress) => void): Promise<UnlistenFn> {
  return listen<UnlockProgress>('kb://unlock', (e) => cb(e.payload))
}

/** Dev-only diagnostics: forwarded to the Rust console (no-op in release). */
export function dbg(msg: string) {
  if (import.meta.env.DEV && isTauri) invoke('dbg', { msg }).catch(() => {})
}
