import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import fs from 'fs';
import path from 'path';
import { defineConfig } from 'vite';
import { generateSeoRoutePages } from './scripts/seoRoutes';

export default defineConfig(() => {
  const base = process.env.VITE_BASE_PATH || '/';
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png'],
        manifest: {
          id: base,
          name: 'Window Seat',
          short_name: 'Window Seat',
          description:
            'Pick the best side so you never miss a sight in flight. 3D terrain previews, Left vs. Right window seat briefings, offline maps, and in-flight landmark alerts.',
          theme_color: '#000000',
          background_color: '#000000',
          display: 'standalone',
          start_url: base,
          scope: base,
          icons: [
            {
              src: `${base}pwa-192x192.png`,
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${base}pwa-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: `${base}pwa-maskable-512x512.png`,
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          // Precache app code, airports dataset, and offline base map on first visit (never bulk-download OSM tiles)
          maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
          globPatterns: [
            'index.html',
            'manifest.webmanifest',
            'icon.svg',
            'pwa-192x192.png',
            'assets/*.{js,css,mjs}',
            'data/airports-runways.json',
            'maps/countries-110m.json',
          ],
          globIgnores: ['**/assets/aistudio/**', '**/assets/images/**', '**/wasm/**'],
          cleanupOutdatedCaches: true,
          skipWaiting: true,
          clientsClaim: true,
          runtimeCaching: [
            {
              urlPattern: /\/assets\/.*\.(js|css|mjs|woff2?)$/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'app-assets-cache',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
              },
            },
            {
              urlPattern: /\/wasm\/.*\.wasm$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'barcode-wasm-cache',
                expiration: {
                  maxEntries: 4,
                  maxAgeSeconds: 60 * 60 * 24 * 90,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /\/(src\/assets|assets)\/.*\.(jpg|jpeg|png|svg|webp)$/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'poi-images-cache',
                expiration: {
                  maxEntries: 40,
                  maxAgeSeconds: 60 * 60 * 24 * 30,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'gstatic-fonts-cache',
                expiration: {
                  maxEntries: 10,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
          type: 'module',
        },
      }),
      {
        name: 'disable-hmr-client-ws',
        apply: 'serve' as const,
        enforce: 'post' as const,
        transform(code: string, id: string) {
          if (id.includes('vite/dist/client/client.mjs') || id.includes('@vite/client')) {
            const startMarker = 'const transport = normalizeModuleRunnerTransport(';
            const endMarker = 'let willUnload = false;';
            const startIdx = code.indexOf(startMarker);
            const endIdx = code.indexOf(endMarker, startIdx);
            if (startIdx !== -1 && endIdx !== -1) {
              return (
                code.slice(0, startIdx) +
                'const transport = { async connect() {}, async disconnect() {}, async send() {}, async invoke() { return undefined; } };\n' +
                code.slice(endIdx)
              );
            }
          }
        },
      },
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build' as const,
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          // Never ship local untracked AI Studio reference screenshots in dist/
          const distAiStudio = path.resolve(distDir, 'assets/aistudio');
          if (fs.existsSync(distAiStudio)) {
            fs.rmSync(distAiStudio, { recursive: true, force: true });
          }
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, { recursive: true, force: true });
          }
          // Copy MapLibre GL JS v6 external Web Worker into dist/assets/ so vector tiles,
          // 3D extruded buildings, GeoJSON terminator, and Dark Mode vector maps never 404!
          const maplibreDistDir = path.resolve(import.meta.dirname, 'node_modules/maplibre-gl/dist');
          const distBundledAssets = path.resolve(distDir, 'assets');
          if (fs.existsSync(maplibreDistDir) && fs.existsSync(distBundledAssets)) {
            for (const workerFile of ['maplibre-gl-worker.mjs', 'maplibre-gl-shared.mjs']) {
              const srcFile = path.join(maplibreDistDir, workerFile);
              if (fs.existsSync(srcFile)) {
                fs.copyFileSync(srcFile, path.join(distBundledAssets, workerFile));
              }
            }
          }
          // Always sync the exact zxing_reader.wasm matching the installed barcode-detector/zxing-wasm
          // so Emscripten JS glue and WASM binary never drift in production builds.
          const zxingWasmSrc = path.resolve(
            import.meta.dirname,
            'node_modules/zxing-wasm/dist/reader/zxing_reader.wasm'
          );
          if (fs.existsSync(zxingWasmSrc)) {
            const distWasmDir = path.resolve(distDir, 'wasm');
            fs.mkdirSync(distWasmDir, { recursive: true });
            fs.copyFileSync(zxingWasmSrc, path.join(distWasmDir, 'zxing_reader.wasm'));
          }
          if (fs.existsSync(distDir)) {
            generateSeoRoutePages(distDir, base);
          }
        },
      },
    ],
    optimizeDeps: {
      include: [
        'react',
        'react-dom',
        'lucide-react',
        'motion/react',
        'maplibre-gl',
        'd3-geo',
        'topojson-client',
        'idb-keyval',
      ],
    },
    build: {
      rollupOptions: {
        output: {
          manualChunks(id: string) {
            if (id.includes('node_modules/maplibre-gl')) return 'maplibre';
            if (id.includes('node_modules/d3-geo') || id.includes('node_modules/topojson-client')) {
              return 'topo-geo';
            }
            if (id.includes('node_modules/firebase')) {
              return 'firebase-auth';
            }
            return undefined;
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    server: {
      hmr: false as const,
      ws: false as const,
      watch: null,
    },
  };
});
