<script setup lang="ts">
import { computed } from 'vue'
import type { KeyLegend } from '../lib/keycodes'

const props = defineProps<{
  legend: KeyLegend
  w: number
  h: number
  /** Accent emphasis for layer-switch keys. */
  lit?: boolean
  /** The switch is physically held right now. */
  pressed?: boolean
  /** Attention pulse (e.g. "hold this key to unlock"). */
  marked?: boolean
}>()

// Base size for 1–2 glyph legends; longer labels (Lower, Boot, PgUp…) shrink
// to fit the cap width instead of spilling over it (~0.62em per character).
const fontPx = computed(() => {
  const base = Math.min(props.w, props.h) * 0.34
  const len = props.legend.label.length
  const fit = len > 2 ? (props.w * 0.84) / (len * 0.62) : base
  return Math.max(8, Math.round(Math.min(base, fit)))
})
const subPx = computed(() => Math.round(Math.min(props.w, props.h) * 0.2))
// Corner radius scales with key size, so small keys stay crisp (not pills).
const radiusPx = computed(() => Math.round(Math.min(props.w, props.h) * 0.13))
</script>

<template>
  <div
    class="cap"
    :class="[legend.kind, { lit, pressed, marked }]"
    :style="{ width: w + 'px', height: h + 'px', fontSize: fontPx + 'px', borderRadius: radiusPx + 'px' }"
  >
    <span v-if="legend.sub" class="sub" :style="{ fontSize: subPx + 'px' }">{{ legend.sub }}</span>
    <span class="main">{{ legend.label }}</span>
  </div>
</template>

<style scoped>
.cap {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  box-sizing: border-box;
  font-weight: 600;
  color: var(--legend);
  background: linear-gradient(180deg, var(--cap-top), var(--cap-bot));
  border: 1px solid var(--cap-border);
  box-shadow: 0 4px 9px -3px var(--cap-shadow), 0 1px 2px rgba(0, 0, 0, 0.4),
    inset 0 1px 0 var(--cap-inset-hi), inset 0 -3px 6px var(--cap-inset-lo);
  transition: box-shadow 0.18s ease, background 0.18s ease, color 0.18s ease;
}
.cap .main {
  font-family: var(--sans);
  white-space: nowrap;
  max-width: 94%;
  overflow: hidden;
}
.cap .sub {
  position: absolute;
  top: 3px;
  right: 5px;
  font-family: var(--mono);
  font-weight: 700;
  line-height: 1;
  color: var(--muted);
}

/* Layer keys carry the accent */
.cap.layer {
  color: var(--accent);
  border-color: color-mix(in srgb, var(--accent) 35%, transparent);
}
.cap.layer .sub {
  color: var(--accent);
}

/* Modifier keys: legend slightly muted (the glyph badge does the signalling) */
.cap.mod {
  color: color-mix(in srgb, var(--legend) 78%, var(--muted));
}

/* Transparent (fall-through) keys recede */
.cap.transparent {
  background: color-mix(in srgb, var(--cap-top) 45%, transparent);
  color: var(--muted);
  box-shadow: none;
}
.cap.none {
  background: transparent;
  border-color: transparent;
  box-shadow: none;
}

/* Signature: the layer keys are backlit in the accent */
.cap.lit {
  color: var(--legend);
  background: linear-gradient(
    180deg,
    color-mix(in srgb, var(--accent) 30%, var(--cap-top)),
    color-mix(in srgb, var(--accent) 15%, var(--cap-bot))
  );
  border-color: color-mix(in srgb, var(--accent) 70%, transparent);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 55%, transparent),
    0 0 18px 2px color-mix(in srgb, var(--accent) 45%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.1);
}
.cap.lit .sub {
  color: color-mix(in srgb, var(--accent) 80%, var(--legend));
}

/* Physically held right now: the strongest state on the board. Press snaps in
   instantly (no transition); release eases out via the base transition. */
.cap.pressed {
  transition: none;
  color: var(--on-accent);
  background: linear-gradient(180deg, var(--accent), color-mix(in srgb, var(--accent) 72%, #000));
  border-color: var(--accent);
  transform: translateY(1px);
  box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 70%, transparent),
    0 0 22px 3px color-mix(in srgb, var(--accent) 55%, transparent),
    inset 0 1px 0 rgba(255, 255, 255, 0.22);
}
.cap.pressed .sub {
  color: color-mix(in srgb, var(--on-accent) 80%, var(--accent));
}

/* Attention pulse: guides the user to the unlock-combo keys. */
.cap.marked {
  animation: mark-pulse 1.1s ease-in-out infinite;
  border-color: color-mix(in srgb, var(--accent) 80%, transparent);
}
@keyframes mark-pulse {
  0%,
  100% {
    box-shadow: 0 0 0 1px color-mix(in srgb, var(--accent) 60%, transparent),
      0 0 10px 1px color-mix(in srgb, var(--accent) 30%, transparent);
  }
  50% {
    box-shadow: 0 0 0 2px var(--accent),
      0 0 24px 4px color-mix(in srgb, var(--accent) 60%, transparent);
  }
}
@media (prefers-reduced-motion: reduce) {
  .cap.marked {
    animation: none;
    box-shadow: 0 0 0 2px var(--accent);
  }
}

@media (prefers-reduced-motion: reduce) {
  .cap {
    transition: none;
  }
}
</style>
