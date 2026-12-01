import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// base './' so the built files load from file:// inside Electron and from the Capacitor WebView.
export default defineConfig({
  base: './',
  plugins: [react()],
  server: { port: 5173, strictPort: true },
  build: { outDir: 'dist', chunkSizeWarningLimit: 1500 },
});
