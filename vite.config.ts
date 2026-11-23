import { defineConfig } from 'vite'

export default defineConfig({
  server: {
    host: true, port: 5173,
    // Day 2: the glasses WebView only ever talks to this origin; Vite
    // proxies /api to the TeleGlance backend on 127.0.0.1:8797.
    proxy: { '/api': 'http://127.0.0.1:8797' },
  },
  build: { target: 'esnext' },
})
