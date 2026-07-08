<script setup lang="ts">
import { computed } from 'vue'
import type { KbModel, PlacedKey } from '../lib/keyboardModel'
import KeyCap from './KeyCap.vue'

const props = defineProps<{
  model: KbModel
  layer: number
  unit: number
  /** Switches physically held right now, as "row,col" keys. */
  pressed?: ReadonlySet<string>
  /** Keys to call attention to (e.g. the unlock combo), as "row,col" keys. */
  marked?: ReadonlySet<string>
}>()
const emit = defineEmits<{ (e: 'pick-layer', n: number): void }>()

const placed = computed(() =>
  props.model.keys.map((k) => {
    const coord = k.matrix ? `${k.matrix[0]},${k.matrix[1]}` : ''
    return {
      k,
      legend: props.model.legendAt(props.layer, k),
      down: !!coord && !!props.pressed?.has(coord),
      mark: !!coord && !!props.marked?.has(coord),
    }
  }),
)

// Position each key absolutely; rotate about its KLE origin when angled.
function slotStyle(k: PlacedKey): Record<string, string> {
  const u = props.unit
  const s: Record<string, string> = {
    left: k.x * u + 'px',
    top: k.y * u + 'px',
    width: k.w * u + 'px',
    height: k.h * u + 'px',
  }
  if (k.r) {
    s.transform = `rotate(${k.r}deg)`
    s.transformOrigin = `${(k.rx - k.x) * u}px ${(k.ry - k.y) * u}px`
  }
  return s
}
</script>

<template>
  <div
    class="board"
    :style="{ width: model.bounds.width * unit + 'px', height: model.bounds.height * unit + 'px' }"
  >
    <div
      v-for="(p, i) in placed"
      :key="i"
      class="slot"
      :style="slotStyle(p.k)"
      :class="{ clickable: p.legend.targetLayer !== undefined }"
      @click="p.legend.targetLayer !== undefined && emit('pick-layer', p.legend.targetLayer)"
    >
      <KeyCap
        :legend="p.legend"
        :w="Math.round(p.k.w * unit * 0.9)"
        :h="Math.round(p.k.h * unit * 0.9)"
        :lit="p.legend.kind === 'layer'"
        :pressed="p.down"
        :marked="p.mark"
      />
    </div>
  </div>
</template>

<style scoped>
.board {
  position: relative;
  margin: 0 auto;
}
.slot {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
}
.slot.clickable {
  cursor: pointer;
}
</style>
