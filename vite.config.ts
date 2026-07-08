import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'

// When integrating Tauri, add clearScreen:false / server.strictPort:true here.
export default defineConfig({
  plugins: [vue()],
  server: { port: 5173, strictPort: false },
})
