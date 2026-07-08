// Single source of truth for everything keyboard: connection phase, the
// renderable model, live pressed keys, and the layer to display.
//
// Layer display policy: the overlay *follows* the board (live layer inferred
// from held switches) unless the user pins a layer by clicking a tab. Pinning
// is for studying a layer; following is the normal mode while typing.
//
// Definition policy: Vial boards describe themselves. Plain-VIA boards
// (Remap-style) need their definition JSON supplied once by the user; it is
// cached per VID:PID so subsequent plug-ins are zero-config.

import { computed, ref, shallowRef } from 'vue'
import {
  isTauri,
  onKbState,
  onMatrix,
  onUnlock,
  refreshKeymap,
  requestUnlock,
  setMatrixDims,
  snapshot,
  dbg,
  type KbState,
  type Readout,
} from '../lib/device'
import { modelFromDevice, modelFromVil, type KbModel } from '../lib/keyboardModel'
import { LayerTracker } from '../lib/layerState'
import { parseVil } from '../lib/vil'

export type Phase = 'connected' | 'searching' | 'disconnected' | 'sample'

const defCacheKey = (r: Readout) =>
  `via-def:${r.vid.toString(16).padStart(4, '0')}:${r.pid.toString(16).padStart(4, '0')}`

export function useKeyboard() {
  const phase = ref<Phase>('searching')
  const model = shallowRef<KbModel | null>(null)
  const matrixSupported = ref(false)
  const pressed = shallowRef<ReadonlySet<string>>(new Set())
  const liveLayer = ref(0)
  const pinnedLayer = ref<number | null>(null)
  /** Bumped on every board activity — drives the auto-fade wake. */
  const activity = ref(0)
  /** Connected to a plain-VIA board whose definition we don't have yet. */
  const needsDefinition = ref(false)
  /** Product name to show in the needs-definition prompt. */
  const pendingName = ref('')
  /** Vial security blocks live following until the user unlocks. */
  const locked = ref(false)
  /** Unlock-combo keys as "row,col" (highlighted on the board during unlock). */
  const unlockKeys = shallowRef<ReadonlySet<string>>(new Set())
  /** An unlock handshake is running (user should be holding the combo). */
  const unlocking = ref(false)

  let tracker: LayerTracker | null = null
  let lastReadout: Readout | null = null
  // Auto-start the unlock handshake once per connection, so plugging in only
  // asks the user to hold the combo keys — no click needed. (Guarded: the
  // monitor re-publishes state after a failed handshake, which must not
  // immediately start another one.)
  let autoUnlockTried = false

  const displayLayer = computed(() => pinnedLayer.value ?? liveLayer.value)
  const following = computed(() => pinnedLayer.value === null)
  /** Live following only makes sense with a device that reports its matrix. */
  const canFollow = computed(() => phase.value === 'connected' && matrixSupported.value)

  function buildModel(r: Readout, definitionJson: string) {
    model.value = modelFromDevice(r, definitionJson)
    tracker = new LayerTracker(r)
    liveLayer.value = 0
    pressed.value = new Set()
    if (pinnedLayer.value !== null && pinnedLayer.value >= r.layerCount) pinnedLayer.value = null
    dbg(`model ready: ${r.name} layers=${r.layerCount} keys=${model.value.keys.length}`)
  }

  function applyState(s: KbState) {
    if (s.phase === 'connected' && s.readout) {
      const r = s.readout
      lastReadout = r
      matrixSupported.value = s.matrixSupported === true
      locked.value = s.locked === true
      unlockKeys.value = new Set((s.unlockKeys ?? []).map(([row, col]) => `${row},${col}`))
      if (!locked.value) unlocking.value = false
      phase.value = 'connected'
      if (locked.value && !autoUnlockTried) {
        autoUnlockTried = true
        startUnlock()
      }

      const definition = r.definition ?? localStorage.getItem(defCacheKey(r))
      if (!definition) {
        // Plain-VIA board, no cached definition: ask the user for it.
        needsDefinition.value = true
        pendingName.value = r.name
        dbg(`VIA board without definition: ${r.name} (${defCacheKey(r)})`)
        return
      }
      needsDefinition.value = false

      if (r.keymap.length === 0) {
        // Cached definition but the monitor read no keymap yet (VIA board,
        // dims unknown on connect): send dims; a fresh state event follows.
        const dims = JSON.parse(definition)?.matrix
        if (dims?.rows && dims?.cols) void setMatrixDims(dims.rows, dims.cols)
        return
      }
      buildModel(r, definition)
      return
    }

    // Keep showing the last model through brief unplugs; just flag the phase.
    phase.value = s.phase === 'disconnected' ? 'disconnected' : 'searching'
    needsDefinition.value = false
    locked.value = false
    unlocking.value = false
    autoUnlockTried = false
    tracker = null
    pressed.value = new Set()
    liveLayer.value = 0
    if (!model.value) void loadSample()
  }

  function onMatrixRows(rows: number[]) {
    if (!tracker) return
    const frame = tracker.update(rows)
    pressed.value = frame.pressed
    if (frame.activeLayer !== liveLayer.value) {
      liveLayer.value = frame.activeLayer
      dbg(`layer -> ${frame.activeLayer}`)
    }
    activity.value++
  }

  /** Bundled Corne sample so the app is meaningful with no device attached. */
  async function loadSample() {
    try {
      const r = await fetch('sample.vil')
      if (!r.ok) return
      model.value = modelFromVil(parseVil(await r.json()), 'Corne (sample)')
      if (!isTauri) phase.value = 'sample'
    } catch {
      /* stay empty; the UI shows the searching state */
    }
  }

  /**
   * Handle a dropped file. Two accepted shapes:
   * * a Vial `.vil` export — static display, no device needed;
   * * a VIA definition JSON — answers a connected board's missing definition
   *   (cached per VID:PID for next time).
   * Returns a human-readable error, or null on success.
   */
  function loadDroppedText(text: string, name: string): string | null {
    let json: unknown
    try {
      json = JSON.parse(text)
    } catch {
      return 'Not a JSON file'
    }
    const obj = json as Record<string, unknown>

    if (Array.isArray(obj.layout)) {
      // .vil keymap export
      model.value = modelFromVil(parseVil(json), name.replace(/\.vil$/i, ''))
      tracker = null
      matrixSupported.value = false
      if (phase.value !== 'connected') phase.value = 'sample'
      pinnedLayer.value = null
      liveLayer.value = 0
      return null
    }

    if (obj.matrix && obj.layouts) {
      // VIA/Vial definition JSON
      if (!lastReadout || phase.value !== 'connected') {
        return 'Definition received, but no keyboard is connected'
      }
      localStorage.setItem(defCacheKey(lastReadout), text)
      needsDefinition.value = false
      const dims = (obj.matrix as { rows?: number; cols?: number }) ?? {}
      if (!dims.rows || !dims.cols) return 'Definition has no matrix size'
      if (lastReadout.keymap.length > 0) buildModel(lastReadout, text)
      else void setMatrixDims(dims.rows, dims.cols)
      return null
    }

    return 'Unrecognized file (expected a .vil or a VIA definition JSON)'
  }

  function pin(layer: number) {
    if (!model.value || layer < 0 || layer >= model.value.layerCount) return
    pinnedLayer.value = layer
  }
  function follow() {
    pinnedLayer.value = null
  }

  /** Kick off the Vial unlock handshake; the UI highlights the combo keys. */
  function startUnlock() {
    if (!locked.value) return
    unlocking.value = true
    void requestUnlock()
    dbg('unlock requested')
  }

  async function init() {
    if (!isTauri) {
      await loadSample()
      return
    }
    await onKbState(applyState)
    await onMatrix(onMatrixRows)
    await onUnlock((p) => {
      dbg(`unlock progress: inProgress=${p.inProgress} unlocked=${p.unlocked}`)
      if (p.unlocked) {
        locked.value = false
        unlocking.value = false
      } else if (!p.inProgress && unlocking.value) {
        // Final event of a timed-out handshake.
        unlocking.value = false
      }
    })
    // Snapshot AFTER subscribing so no transition can slip between the two.
    applyState(await snapshot())
  }

  return {
    phase,
    model,
    pressed,
    displayLayer,
    liveLayer,
    pinnedLayer,
    following,
    canFollow,
    activity,
    needsDefinition,
    pendingName,
    locked,
    unlockKeys,
    unlocking,
    startUnlock,
    init,
    pin,
    follow,
    loadDroppedText,
    refreshKeymap,
  }
}
