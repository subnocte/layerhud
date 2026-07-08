<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref, watch } from 'vue'
import { getCurrentWindow } from '@tauri-apps/api/window'
import KeyboardView from './components/KeyboardView.vue'
import { useKeyboard } from './composables/useKeyboard'
import { isTauri } from './lib/device'

const kb = useKeyboard()
const menuOpen = ref(false)
const winW = ref(window.innerWidth)
const winH = ref(window.innerHeight)

// ---------------------------------------------------------------------------
// Presentation state
// ---------------------------------------------------------------------------

// One slider (0..1) drives keys and background on different curves: the
// background fades fast (to fully transparent), keys fade gently and stay
// readable, the bar stays the most legible.
const level = ref(Number(localStorage.getItem('overlay-level') ?? 0.7))
const autoFade = ref(localStorage.getItem('overlay-autofade') !== 'off')
const dimmed = ref(false)
const IDLE_MS = 4000
let idleTimer: ReturnType<typeof setTimeout> | undefined

// While you're on a higher layer (or studying a pinned one) the overlay is in
// active use — never dim it. Dimming is for idle time on the base layer.
const idle = computed(
  () => autoFade.value && dimmed.value && !menuOpen.value && kb.following.value && kb.displayLayer.value === 0,
)
const bgAlpha = computed(() => +(level.value * 0.5 * (idle.value ? 0.6 : 1)).toFixed(3))
// Keys ride the slider only gently: they are the content, so they stay near
// full strength even when the background is almost gone.
const keyOpacity = computed(() =>
  +Math.max(0.62, (0.72 + level.value * 0.28) * (idle.value ? 0.8 : 1)).toFixed(3),
)
const chromeOpacity = computed(() =>
  +Math.max(0.5, (0.7 + level.value * 0.3) * (idle.value ? 0.72 : 1)).toFixed(3),
)

/** Bring the overlay back to full strength and restart the idle timer. */
function wake() {
  dimmed.value = false
  if (idleTimer) clearTimeout(idleTimer)
  if (autoFade.value) idleTimer = setTimeout(() => (dimmed.value = true), IDLE_MS)
}
watch(autoFade, (v) => {
  localStorage.setItem('overlay-autofade', v ? 'on' : 'off')
  wake()
})
watch(level, (v) => localStorage.setItem('overlay-level', String(v)))
// Board activity (keypresses, layer changes) counts as presence.
watch(kb.activity, wake)
watch(kb.displayLayer, wake)

// Theme = a color scheme (skin) × a mode (dark/light), both persisted.
const SKINS = ['catppuccin', 'tokyonight', 'nord'] as const
type Skin = (typeof SKINS)[number]
const SKIN_LABEL: Record<Skin, string> = {
  catppuccin: 'Catppuccin',
  tokyonight: 'Tokyo Night',
  nord: 'Nord',
}
const storedSkin = localStorage.getItem('overlay-skin') as Skin | null
const skin = ref<Skin>(storedSkin && SKINS.includes(storedSkin) ? storedSkin : 'catppuccin')
const mode = ref<'dark' | 'light'>(localStorage.getItem('overlay-mode') === 'light' ? 'light' : 'dark')
function applySkin() {
  const root = document.documentElement
  root.setAttribute('data-mode', mode.value)
  root.setAttribute('data-skin', `${skin.value}-${mode.value}`)
}
function setSkin(s: Skin) {
  skin.value = s
  localStorage.setItem('overlay-skin', s)
  applySkin()
  wake()
}
function setMode(m: 'dark' | 'light') {
  mode.value = m
  localStorage.setItem('overlay-mode', m)
  applySkin()
  wake()
}

// ---------------------------------------------------------------------------
// Window chrome
// ---------------------------------------------------------------------------

// Place window controls per-OS convention: left on macOS, right on Windows.
const isMac = /mac/i.test(navigator.userAgent)
function minimizeWindow() {
  menuOpen.value = false
  if (isTauri) getCurrentWindow().minimize()
}
function closeWindow() {
  if (isTauri) getCurrentWindow().close()
}
// Frameless window: start an OS drag from the bar, except over controls.
function startDrag(e: MouseEvent) {
  if (!isTauri || e.button !== 0) return
  if ((e.target as HTMLElement).closest('button, input')) return
  getCurrentWindow().startDragging()
}

// ---------------------------------------------------------------------------
// Layout scaling
// ---------------------------------------------------------------------------

const BAR = 40
const PAD = 14
// Pick the key unit (px) so whatever board is loaded fits the window.
const unit = computed(() => {
  const b = kb.model.value?.bounds ?? { width: 15, height: 5 }
  const uw = (winW.value - PAD * 2) / b.width
  const uh = (winH.value - BAR - PAD * 2) / b.height
  return Math.max(18, Math.min(110, Math.floor(Math.min(uw, uh))))
})

// ---------------------------------------------------------------------------
// Interaction
// ---------------------------------------------------------------------------

/** Tab click: pin that layer; clicking the pinned tab resumes following. */
function onTab(n: number) {
  if (kb.pinnedLayer.value === n && kb.canFollow.value) kb.follow()
  else kb.pin(n)
  wake()
}

const statusLabel = computed(() => {
  switch (kb.phase.value) {
    case 'connected':
      return kb.canFollow.value ? 'live' : 'connected'
    case 'searching':
      return 'searching…'
    case 'disconnected':
      return 'reconnecting…'
    default:
      return 'sample'
  }
})

function onKey(e: KeyboardEvent) {
  if (e.key === 'Escape') {
    if (menuOpen.value) menuOpen.value = false
    else if (kb.canFollow.value) kb.follow()
  } else if (e.key >= '0' && e.key <= '9') {
    kb.pin(Number(e.key))
  }
  wake()
}
function onResize() {
  winW.value = window.innerWidth
  winH.value = window.innerHeight
}
// Transient toast for drop feedback.
const notice = ref('')
let noticeTimer: ReturnType<typeof setTimeout> | undefined
function toast(msg: string) {
  notice.value = msg
  if (noticeTimer) clearTimeout(noticeTimer)
  noticeTimer = setTimeout(() => (notice.value = ''), 4000)
}

function onDrop(e: DragEvent) {
  e.preventDefault()
  const f = e.dataTransfer?.files?.[0]
  if (!f) return
  f.text()
    .then((t) => {
      const err = kb.loadDroppedText(t, f.name)
      toast(err ?? `Loaded ${f.name}`)
      wake()
    })
    .catch(() => toast('Could not read the file'))
}

onMounted(async () => {
  applySkin()
  window.addEventListener('keydown', onKey)
  window.addEventListener('resize', onResize)
  wake()
  await kb.init()
})
onUnmounted(() => {
  window.removeEventListener('keydown', onKey)
  window.removeEventListener('resize', onResize)
  if (idleTimer) clearTimeout(idleTimer)
})
</script>

<template>
  <div
    class="overlay"
    :style="{ '--panel-alpha': bgAlpha }"
    @dragover.prevent
    @drop="onDrop"
    @pointermove="wake"
  >
    <header class="bar" :class="{ 'is-mac': isMac }" :style="{ opacity: chromeOpacity }" @mousedown="startDrag">
      <div class="winbtns">
        <button class="ic-btn close" title="Close" @click="closeWindow">×</button>
        <button class="ic-btn" title="Minimize" @click="minimizeWindow">–</button>
      </div>

      <span class="ident" :title="statusLabel">
        <span class="dot" :class="[kb.phase.value, { live: kb.canFollow.value }]"></span>
        <span class="title">{{ kb.model.value?.name ?? 'LayerHUD' }}</span>
      </span>

      <nav v-if="kb.model.value" class="tabs">
        <button
          v-for="n in kb.model.value.layerCount"
          :key="n - 1"
          :class="{ on: kb.displayLayer.value === n - 1, pinned: kb.pinnedLayer.value === n - 1 }"
          :title="kb.pinnedLayer.value === n - 1 && kb.canFollow.value ? 'Click again to follow' : `Layer ${n - 1}`"
          @click="onTab(n - 1)"
        >
          L{{ n - 1 }}
        </button>
      </nav>

      <button
        v-if="kb.canFollow.value && !kb.following.value"
        class="chip follow"
        title="Resume following the board (Esc)"
        @click="kb.follow(); wake()"
      >
        ⇢ follow
      </button>

      <button class="ic-btn settings" :class="{ on: menuOpen }" title="Settings" @click="menuOpen = !menuOpen">⋯</button>
    </header>

    <div v-if="menuOpen" class="backdrop" @click="menuOpen = false"></div>
    <div v-if="menuOpen" class="menu">
      <div class="row">
        <span class="rlabel">Theme</span>
        <div class="chips">
          <button v-for="s in SKINS" :key="s" :class="{ on: skin === s }" @click="setSkin(s)">
            {{ SKIN_LABEL[s] }}
          </button>
        </div>
      </div>
      <div class="row">
        <span class="rlabel">Mode</span>
        <div class="chips">
          <button :class="{ on: mode === 'dark' }" @click="setMode('dark')">Dark</button>
          <button :class="{ on: mode === 'light' }" @click="setMode('light')">Light</button>
        </div>
      </div>
      <div class="row">
        <span class="rlabel">Opacity</span>
        <input class="bg" type="range" min="0" max="1" step="0.05" v-model.number="level" @input="wake" />
      </div>
      <div class="row">
        <span class="rlabel">Auto-fade</span>
        <div class="chips">
          <button :class="{ on: autoFade }" @click="autoFade = !autoFade">{{ autoFade ? 'On' : 'Off' }}</button>
        </div>
      </div>
      <div v-if="kb.phase.value === 'connected'" class="row">
        <span class="rlabel">Keymap</span>
        <div class="chips">
          <button title="Re-read the keymap from the keyboard" @click="kb.refreshKeymap()">Reload</button>
        </div>
      </div>
      <div class="row meta">
        <span class="rlabel">Status</span>
        <span class="fval">{{ statusLabel }}</span>
      </div>
    </div>

    <main class="stage" :style="{ opacity: keyOpacity }">
      <KeyboardView
        v-if="kb.model.value"
        :model="kb.model.value"
        :layer="kb.displayLayer.value"
        :unit="unit"
        :pressed="kb.pressed.value"
        :marked="kb.unlocking.value ? kb.unlockKeys.value : undefined"
        @pick-layer="onTab"
      />
      <p v-else class="empty">Searching for a keyboard… (or drop a .vil file)</p>

      <div v-if="kb.needsDefinition.value" class="banner">
        <strong>{{ kb.pendingName.value || 'VIA keyboard' }}</strong> detected —
        drop its VIA definition JSON here to show the layout (remembered next time)
      </div>

      <div v-else-if="kb.unlocking.value" class="banner">
        <strong>Hold the highlighted keys</strong> to enable live layer follow…
      </div>
      <div v-else-if="kb.locked.value" class="banner">
        Live layer follow is locked by Vial security —
        <button class="banner-btn" @click="kb.startUnlock(); wake()">Unlock</button>
      </div>
      <p v-if="notice" class="toast">{{ notice }}</p>
    </main>
  </div>
</template>

<style scoped>
.overlay {
  position: relative;
  height: 100%;
  display: flex;
  flex-direction: column;
  background: rgba(var(--panel-rgb), var(--panel-alpha));
  border: 1px solid var(--frame-border);
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 14px 36px -18px rgba(0, 0, 0, 0.65);
}
.bar {
  flex: 0 0 40px;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  border-bottom: 1px solid var(--bar-border);
  text-shadow: var(--text-halo);
  cursor: default;
  transition: opacity 0.4s ease;
}

.ident {
  order: 1;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-width: 0;
  flex: 0 1 auto;
}
.dot {
  flex: 0 0 auto;
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #9ca3af;
}
.dot.connected {
  background: #4ade80;
}
.dot.connected.live {
  box-shadow: 0 0 6px 1px rgba(74, 222, 128, 0.55);
}
.dot.searching,
.dot.disconnected {
  background: #fbbf24;
  animation: pulse 1.4s ease-in-out infinite;
}
@keyframes pulse {
  50% {
    opacity: 0.35;
  }
}
.title {
  font-family: var(--mono);
  font-size: 12px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--legend);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.tabs {
  order: 2;
  display: flex;
  gap: 5px;
  flex: 0 0 auto;
}
.tabs button {
  font-family: var(--mono);
  font-size: 12px;
  color: var(--muted);
  background: transparent;
  border: 1px solid var(--tab-border);
  border-radius: 8px;
  padding: 3px 10px;
  cursor: pointer;
  transition: color 0.16s, border-color 0.16s, background 0.16s, box-shadow 0.16s;
}
.tabs button:hover {
  color: var(--legend);
  border-color: var(--tab-hover-border);
}
.tabs button.on {
  color: var(--on-accent);
  background: linear-gradient(180deg, var(--accent), color-mix(in srgb, var(--accent) 78%, #000));
  border-color: var(--accent);
  box-shadow: 0 0 14px color-mix(in srgb, var(--accent) 45%, transparent);
  font-weight: 700;
}
/* A pinned tab gets a small notch so "held by hand" reads at a glance. */
.tabs button.pinned::after {
  content: '·';
  margin-left: 3px;
  font-weight: 900;
}

.chip.follow {
  order: 3;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--accent);
  background: color-mix(in srgb, var(--accent) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  border-radius: 999px;
  padding: 3px 10px;
  cursor: pointer;
}
.chip.follow:hover {
  background: color-mix(in srgb, var(--accent) 22%, transparent);
}

.settings {
  order: 4;
  margin-left: auto;
  flex: 0 0 auto;
}
/* Window buttons — our own themed controls (not OS imitations).
   Windows convention by default: right side, minimize → close. */
.winbtns {
  order: 5;
  display: flex;
  flex-direction: row-reverse;
  gap: 6px;
  flex: 0 0 auto;
  align-items: center;
}
/* macOS convention: left side, close → minimize. */
.bar.is-mac .winbtns {
  order: 0;
  flex-direction: row;
}
.ic-btn {
  font-family: var(--mono);
  font-size: 15px;
  line-height: 1;
  color: var(--muted);
  background: transparent;
  border: 1px solid var(--tab-border);
  border-radius: 7px;
  padding: 2px 10px;
  cursor: pointer;
}
.ic-btn.on,
.ic-btn:hover {
  color: var(--legend);
  border-color: var(--tab-hover-border);
}
.ic-btn.close:hover {
  color: #ff7367;
  border-color: rgba(255, 115, 103, 0.45);
}

.backdrop {
  position: absolute;
  inset: 0;
  z-index: 15;
}
.menu {
  position: absolute;
  top: 46px;
  right: 8px;
  z-index: 20;
  min-width: 260px;
  max-width: calc(100vw - 16px);
  padding: 12px 13px;
  border-radius: 12px;
  background: rgba(var(--panel-rgb), 0.98);
  border: 1px solid var(--frame-border);
  box-shadow: 0 18px 44px -16px rgba(0, 0, 0, 0.6);
  display: grid;
  gap: 11px;
  font-family: var(--mono);
}
.menu .row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
.menu .rlabel {
  font-size: 11px;
  color: var(--muted);
  flex: 0 0 auto;
}
.menu .chips {
  display: flex;
  gap: 5px;
  flex-wrap: wrap;
  justify-content: flex-end;
}
.menu .chips button {
  font-family: var(--mono);
  font-size: 11px;
  color: var(--muted);
  background: transparent;
  border: 1px solid var(--tab-border);
  border-radius: 6px;
  padding: 3px 9px;
  cursor: pointer;
  white-space: nowrap;
}
.menu .chips button:hover {
  color: var(--legend);
  border-color: var(--tab-hover-border);
}
.menu .chips button.on {
  color: var(--on-accent);
  background: linear-gradient(180deg, var(--accent), color-mix(in srgb, var(--accent) 78%, #000));
  border-color: var(--accent);
  font-weight: 700;
}
.menu .bg {
  width: 130px;
  accent-color: var(--accent);
}
.menu .fval {
  font-size: 11px;
  color: var(--legend);
}

.stage {
  position: relative;
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 10px;
  transition: opacity 0.4s ease;
}
.empty {
  color: var(--muted);
  font-size: 13px;
  font-family: var(--mono);
}
.banner {
  position: absolute;
  top: 8px;
  left: 50%;
  transform: translateX(-50%);
  max-width: calc(100% - 24px);
  padding: 7px 14px;
  border-radius: 10px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--legend);
  background: color-mix(in srgb, var(--accent) 14%, rgba(var(--panel-rgb), 0.96));
  border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent);
  box-shadow: 0 8px 24px -10px rgba(0, 0, 0, 0.5);
}
.banner-btn {
  font-family: var(--mono);
  font-size: 11px;
  font-weight: 700;
  color: var(--on-accent);
  background: linear-gradient(180deg, var(--accent), color-mix(in srgb, var(--accent) 78%, #000));
  border: 1px solid var(--accent);
  border-radius: 7px;
  padding: 2px 10px;
  margin-left: 6px;
  cursor: pointer;
}
.toast {
  position: absolute;
  bottom: 8px;
  left: 50%;
  transform: translateX(-50%);
  margin: 0;
  padding: 5px 12px;
  border-radius: 8px;
  font-family: var(--mono);
  font-size: 11px;
  color: var(--legend);
  background: rgba(var(--panel-rgb), 0.96);
  border: 1px solid var(--frame-border);
}

@media (prefers-reduced-motion: reduce) {
  .bar,
  .stage {
    transition: none;
  }
  .dot.searching,
  .dot.disconnected {
    animation: none;
  }
}

/* The bar stays minimal at any width: the title drops first, then tabs shrink. */
@media (max-width: 400px) {
  .title {
    display: none;
  }
  .tabs button {
    padding: 3px 7px;
  }
}
</style>
