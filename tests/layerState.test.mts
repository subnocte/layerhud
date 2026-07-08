// Layer inference against a real Corne v4 dump (captured from hardware via
// the probe) plus synthetic keymaps for the stateful keycodes.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { LayerTracker, type KeymapSource } from '../src/lib/layerState.ts'

const DIR = new URL('./fixtures/', import.meta.url)
const codes = readFileSync(new URL('corne-v4.keymap.txt', DIR), 'utf8')
  .trim()
  .split(/\s+/)
  .map((h) => parseInt(h, 16))

// Corne v4: 8x7 matrix, 6 layers. Tri-layer Lower at (3,4), Upper at (7,4).
const corne: KeymapSource = { rows: 8, cols: 7, layerCount: 6, keymap: codes }

function matrix(...held: Array<[number, number]>): number[] {
  const m = new Array(8).fill(0)
  for (const [r, c] of held) m[r] |= 1 << c
  return m
}

test('idle matrix stays on the base layer', () => {
  const t = new LayerTracker(corne)
  const f = t.update(matrix())
  assert.equal(f.activeLayer, 0)
  assert.equal(f.pressed.size, 0)
})

test('plain keys do not change the layer', () => {
  const t = new LayerTracker(corne)
  const f = t.update(matrix([1, 1])) // KC_A
  assert.equal(f.activeLayer, 0)
  assert.deepEqual([...f.pressed], ['1,1'])
})

test('tri-layer Lower held -> layer 1', () => {
  const t = new LayerTracker(corne)
  assert.equal(t.update(matrix([3, 4])).activeLayer, 1)
})

test('tri-layer Upper held -> layer 2', () => {
  const t = new LayerTracker(corne)
  assert.equal(t.update(matrix([7, 4])).activeLayer, 2)
})

test('Lower + Upper held -> adjust layer 3', () => {
  const t = new LayerTracker(corne)
  assert.equal(t.update(matrix([3, 4], [7, 4])).activeLayer, 3)
})

test('typing while holding Lower stays on layer 1', () => {
  const t = new LayerTracker(corne)
  t.update(matrix([3, 4]))
  const f = t.update(matrix([3, 4], [0, 1])) // Lower + "1" key
  assert.equal(f.activeLayer, 1)
  assert.equal(f.pressed.size, 2)
})

test('release returns to base', () => {
  const t = new LayerTracker(corne)
  t.update(matrix([3, 4]))
  assert.equal(t.update(matrix()).activeLayer, 0)
})

// --- synthetic 1x3 keymap for the stateful keycodes -----------------------
// (0,0)=MO(1)  (0,1)=TG(2)  (0,2)=LT(3, KC_A);  layers 1..3 all transparent.
const MO1 = 0x5220 + 1
const TG2 = 0x5260 + 2
const LT3_A = 0x4000 | (3 << 8) | 0x04
const synth: KeymapSource = {
  rows: 1,
  cols: 3,
  layerCount: 4,
  keymap: [MO1, TG2, LT3_A, ...new Array(9).fill(0x0001)],
}

test('MO is momentary', () => {
  const t = new LayerTracker(synth)
  assert.equal(t.update(matrix([0, 0])).activeLayer, 1)
  assert.equal(t.update(matrix()).activeLayer, 0)
})

test('LT activates its layer while held', () => {
  const t = new LayerTracker(synth)
  assert.equal(t.update(matrix([0, 2])).activeLayer, 3)
  assert.equal(t.update(matrix()).activeLayer, 0)
})

test('TG toggles on the press edge and persists across release', () => {
  const t = new LayerTracker(synth)
  assert.equal(t.update(matrix([0, 1])).activeLayer, 2) // press: toggled on
  assert.equal(t.update(matrix()).activeLayer, 2) // release: still on
  t.update(matrix([0, 1])) // press again: toggled off
  assert.equal(t.update(matrix()).activeLayer, 0)
})

test('holding TG does not re-toggle every frame', () => {
  const t = new LayerTracker(synth)
  t.update(matrix([0, 1]))
  assert.equal(t.update(matrix([0, 1])).activeLayer, 2) // still held: no edge
  assert.equal(t.update(matrix([0, 1])).activeLayer, 2)
})
