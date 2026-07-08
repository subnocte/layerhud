// KLE geometry + keycode decoding against the real Corne v4 definition.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { parseKle, visibleKeys, layoutBounds, decodeLayoutOptions } from '../src/lib/kle.ts'
import { decodeKeycode } from '../src/lib/qmkKeycodes.ts'
import { formatKeycode } from '../src/lib/keycodes.ts'

const def = JSON.parse(
  readFileSync(new URL('./fixtures/corne-v4.definition.json', import.meta.url), 'utf8'),
)

test('parses the Corne v4 definition', () => {
  const layout = parseKle(def)
  assert.equal(layout.name, 'Corne v4')
  assert.equal(layout.rows, 8)
  assert.equal(layout.cols, 7)
  assert.equal(layout.optionGroups.length, 4) // EX keys: key/encoder/none each
})

test('layout options = 0 yields exactly the 46 physical keys', () => {
  const layout = parseKle(def)
  const vis = visibleKeys(layout, 0)
  assert.equal(vis.length, 46)
  // Every visible key maps to a matrix slot; encoder variants are filtered out.
  assert.ok(vis.every((k) => k.matrix !== null && !k.isEncoder))
})

test('bounds cover the rotated thumb cluster', () => {
  const layout = parseKle(def)
  const b = layoutBounds(visibleKeys(layout, 0))
  assert.ok(Math.abs(b.w - 16) < 0.1, `w=${b.w}`)
  assert.ok(b.h > 5.5 && b.h < 6.5, `h=${b.h}`)
})

test('option decoding walks groups MSB-first', () => {
  const groups = [
    ['A', 'x', 'y', 'z'], // 3 choices -> 2 bits
    ['B', 'x', 'y'], // 2 choices -> 1 bit
  ]
  assert.deepEqual(decodeLayoutOptions(0, groups), [0, 0])
  assert.deepEqual(decodeLayoutOptions(0b101, groups), [2, 1])
})

test('keycode decode -> legend pipeline', () => {
  const legend = (raw: number) => formatKeycode(decodeKeycode(raw))
  assert.equal(legend(0x0014).label, 'Q')
  assert.equal(legend(0x002b).label, '⇥') // KC_TAB
  assert.deepEqual(legend(0x021e), { label: '1', sub: '⇧', kind: 'mod' }) // LSFT(KC_1)
  assert.equal(legend(0x7c77).label, 'Lower')
  assert.equal(legend(0x7c77).kind, 'layer')
  assert.equal(legend(0x7c78).label, 'Upper')
  assert.equal(legend(0x7c00).label, 'Boot')
  const lt = legend(0x4000 | (2 << 8) | 0x2c) // LT(2, KC_SPC)
  assert.equal(lt.label, '␣')
  assert.equal(lt.targetLayer, 2)
})
