import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';
import { cspPlugin } from './csp';
import { legacySafariPlugin } from './legacy-safari';

const apiTarget = process.env.API_PROXY_TARGET || 'http://localhost:8000';

export default defineConfig({
  // The PDF worker is a module: pdf.js starts it with type: 'module'.
  worker: { format: 'es' },
  plugins: [
    cspPlugin(),
    legacySafariPlugin(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png', 'manifest.webmanifest'],
      manifest: false,
      workbox: {
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        globIgnores: [
          '**/pdf.worker*',
          '**/PdfReaderView*.js',
          '**/FoliateReaderView*.js',
          '**/ReaderPage*.js',
        ],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/(pdf\.worker|PdfReaderView|FoliateReaderView|ReaderPage).*\.(m?js)$/,
            handler: 'CacheFirst',
            options: {
              cacheName: 'reader-chunks',
              expiration: { maxEntries: 12, maxAgeSeconds: 60 * 60 * 24 * 30 },
            },
          },
        ],
        navigateFallbackDenylist: [/^\/api\//, /^\/covers\//, /^\/\.well-known\//, /^\/opds(\/|$)/],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      '/api': apiTarget,
      '/covers': apiTarget,
      '/.well-known': apiTarget,
      '/opds': apiTarget,
    },
  },
});
