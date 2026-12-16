import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import { viteSingleFile } from 'vite-plugin-singlefile'

const isolation = { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'credentialless' }

// `npm run build:single` produces one self-contained HTML file (used for shareable previews).
export default defineConfig(({ mode }) => ({
  plugins: [react(), ...(mode === 'single' ? [viteSingleFile()] : [])],
  // Cross-origin isolation gives performance.now() ~5 µs resolution instead of ~100 µs.
  server: { headers: isolation },
  preview: { headers: isolation },
  build: mode === 'single' ? { outDir: 'dist-single' } : {},
}))
