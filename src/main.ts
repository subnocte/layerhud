import { createApp } from 'vue'
import './style.css'
import App from './App.vue'
import { dbg } from './lib/device'

const app = createApp(App)

// Dev builds forward runtime errors to the Rust console (the webview console
// is invisible from a terminal); release builds only log locally.
app.config.errorHandler = (err, _inst, info) => {
  const msg = `vue error [${info}]: ${err instanceof Error ? err.stack || err.message : String(err)}`
  console.error(msg)
  dbg(msg)
}
window.addEventListener('error', (e) => dbg(`window error: ${e.message}`))
window.addEventListener('unhandledrejection', (e) => dbg(`unhandled rejection: ${String(e.reason)}`))

app.mount('#app')
