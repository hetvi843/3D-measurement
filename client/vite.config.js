import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5173,
    strictPort: false,
    allowedHosts: ['takeoff.asccreative.com'],
    proxy: {
      // Every backend API now lives under /api/* (auth, tenant modules, AI endpoints),
      // so this single rule covers them all. Everything else falls through to Vite's SPA
      // handler (history fallback) — so deep links like /buildings load the app, not JSON.
      '/api': {
        target: 'http://localhost:3001',
        changeOrigin: true
      }
    }
  },
  // Production serving: `vite preview` serves the optimized `dist/` build (real bundles,
  // SPA history fallback) instead of the dev server's on-demand module graph. In prod,
  // nginx routes /api/* straight to the API (:3001) and only proxies / to this server
  // (:5173), so preview does NOT need an /api proxy — it just serves the SPA.
  preview: {
    host: true,
    port: 5173,
    strictPort: true,
    allowedHosts: ['takeoff.asccreative.com']
  },
  optimizeDeps: {
    exclude: ['pdfjs-dist']
  },
  worker: {
    format: 'es'
  }
})
