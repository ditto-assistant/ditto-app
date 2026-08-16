/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite"
import { rmSync } from "node:fs"
import { resolve } from "path"
import solidGrab from "solid-grab/vite"
import { solidTranslate } from "solid-translate/vite"
import { VitePWA } from "vite-plugin-pwa"
import solidPlugin from "vite-plugin-solid"
import { defineConfig } from "vitest/config"

import i18nConfig from "./solid-translate.config.json"

const isSimulator = process.env.VITE_SIMULATOR === "true"

export default defineConfig(({ mode }) => {
  const isCapacitorBuild = mode === "capacitor"

  return {
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test-setup.ts"],
      include: ["src/**/*.test.{ts,tsx}"],
      // Ensure solid-js uses browser build
      deps: {
        optimizer: {
          web: {
            include: ["solid-js", "@solidjs/router"],
          },
        },
      },
    },
    plugins: [
      tailwindcss(),
      ...(isCapacitorBuild
        ? [
            {
              name: "ditto-capacitor-runtime-pruning",
              transformIndexHtml(html: string) {
                return html.replace(
                  /\s*<!-- web-runtime:start -->[\s\S]*?<!-- web-runtime:end -->/g,
                  ""
                )
              },
              writeBundle(outputOptions: { dir?: string }) {
                if (!outputOptions.dir) return
                rmSync(resolve(outputOptions.dir, "assets/simulator"), {
                  recursive: true,
                  force: true,
                })
              },
            },
          ]
        : []),
      ...(isSimulator ? [] : [solidGrab()]),
      solidPlugin(),
      // Serve-only mode: virtual translation modules come from the committed
      // JSON in src/locales/. Extraction + AI translation run exclusively via
      // the CLI (bun run i18n:translate) so app builds are hermetic.
      solidTranslate({
        sourceLocale: i18nConfig.sourceLocale,
        targetLocales: i18nConfig.targetLocales,
        localesDir: i18nConfig.localesDir,
        translate: false,
      }),
      // Disable PWA in simulator mode
      ...(isSimulator
        ? []
        : [
            VitePWA({
              // Capacitor apps update through native releases. Keep this plugin
              // present so virtual:pwa-register resolves to its disabled no-op,
              // but do not emit or register a service worker for native builds.
              disable: isCapacitorBuild,
              // autoUpdate (not "prompt"): a new deploy's service worker takes over
              // automatically and reloads, instead of waiting on an "update
              // available" prompt. A prompt is unreachable if the currently-cached
              // build is broken enough to never render (e.g. a routing loop), which
              // deadlocks users on the bad bundle — autoUpdate breaks that class of
              // failure. Pairs with workbox skipWaiting/clientsClaim below.
              registerType: "autoUpdate",
              injectRegister: false,
              manifest: {
                name: "Ditto",
                short_name: "Ditto",
                description: "Hey Ditto!",
                theme_color: "#161618",
                background_color: "#161618",
                icons: [
                  {
                    src: "assets/v2-onboarding/ditto-glyph.svg",
                    sizes: "any",
                    type: "image/svg+xml",
                    purpose: "any",
                  },
                ],
              },
              devOptions: {
                enabled: true,
                type: "module",
              },
              workbox: {
                globPatterns: ["**/*.{js,css,html,ico,png,svg,jpg,jpeg,json}"],
                // Locale dictionaries are lazy by design (one chunk per locale,
                // fetched on demand). Precaching them would undo that: every user
                // would download all 9 dictionaries (~1.9 MB) on SW install and
                // again on every deploy that touches a string. They're picked up
                // by the runtimeCaching rule below on first actual use instead.
                globIgnores: [
                  `assets/{${[
                    i18nConfig.sourceLocale,
                    ...i18nConfig.targetLocales,
                  ].join(",")}}-*.js`,
                ],
                cleanupOutdatedCaches: true,
                // skipWaiting + clientsClaim: a freshly-installed worker activates
                // and takes control of open clients immediately, instead of sitting
                // in "waiting" until every tab closes. Required for autoUpdate above
                // to actually swap a broken cached build without user action.
                skipWaiting: true,
                clientsClaim: true,
                maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5MB
                navigateFallback: "/index.html",
                navigateFallbackDenylist: [/^\/api/], // Don't cache API responses
                runtimeCaching: [
                  {
                    // Cache a locale dictionary only once the user actually
                    // selects that language. Content-hashed filenames make
                    // CacheFirst safe; maxEntries keeps a few switches around
                    // without accumulating every locale from every release.
                    urlPattern: new RegExp(
                      `/assets/(${[
                        i18nConfig.sourceLocale,
                        ...i18nConfig.targetLocales,
                      ].join("|")})-[^/]+\\.js$`
                    ),
                    handler: "CacheFirst",
                    options: {
                      cacheName: "locale-dictionaries",
                      expiration: { maxEntries: 4 },
                    },
                  },
                  {
                    urlPattern: /^https:\/\/fonts\.googleapis\.com/,
                    handler: "StaleWhileRevalidate",
                    options: {
                      cacheName: "google-fonts-css",
                      expiration: {
                        maxEntries: 10,
                        maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
                      },
                    },
                  },
                  {
                    urlPattern: /^https:\/\/fonts\.gstatic\.com/,
                    handler: "CacheFirst",
                    options: {
                      cacheName: "google-fonts-webfonts",
                      expiration: {
                        maxEntries: 30,
                        maxAgeSeconds: 60 * 60 * 24 * 365, // 1 year
                      },
                    },
                  },
                  // Same-origin build assets are already handled by Workbox
                  // precaching. Runtime StaleWhileRevalidate caches can serve an
                  // older module graph after Cloudflare Pages swaps deployments,
                  // which leaves Vite dynamic imports requesting stale chunks.
                  {
                    urlPattern: ({ request }) =>
                      request.destination === "image",
                    handler: "CacheFirst",
                    options: {
                      cacheName: "images",
                      expiration: {
                        maxEntries: 60,
                        maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
                      },
                    },
                  },
                ],
              },
            }),
          ]),
    ],
    assetsInclude: ["**/*.png", "**/*.jpg", "**/*.svg"],
    resolve: {
      alias: [
        { find: "@assets", replacement: resolve(__dirname, "src/assets") },
        // In simulator mode, swap Firebase/auth/API helpers before the broad @ alias.
        ...(isSimulator
          ? [
              {
                find: "@/lib/firebase",
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFirebase.ts"
                ),
              },
              {
                find: resolve(__dirname, "src/lib/firebase.ts"),
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFirebase.ts"
                ),
              },
              {
                find: "@/lib/fetch",
                replacement: resolve(__dirname, "src/simulator/mockFetch.ts"),
              },
              {
                find: resolve(__dirname, "src/lib/fetch"),
                replacement: resolve(__dirname, "src/simulator/mockFetch.ts"),
              },
              {
                find: resolve(__dirname, "src/lib/fetch.ts"),
                replacement: resolve(__dirname, "src/simulator/mockFetch.ts"),
              },
              {
                find: "@/lib/fetchDittoAPI",
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFetchDittoAPI.ts"
                ),
              },
              {
                find: /^\.\/fetchDittoAPI$/,
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFetchDittoAPI.ts"
                ),
              },
              {
                find: resolve(__dirname, "src/lib/fetchDittoAPI"),
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFetchDittoAPI.ts"
                ),
              },
              {
                find: resolve(__dirname, "src/lib/fetchDittoAPI.ts"),
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFetchDittoAPI.ts"
                ),
              },
              {
                find: "@/hooks/useAuth",
                replacement: resolve(
                  __dirname,
                  "src/simulator/SimulatorAuthProvider.tsx"
                ),
              },
              {
                find: resolve(__dirname, "src/hooks/useAuth.tsx"),
                replacement: resolve(
                  __dirname,
                  "src/simulator/SimulatorAuthProvider.tsx"
                ),
              },
              {
                find: "./useAuth",
                replacement: resolve(
                  __dirname,
                  "src/simulator/SimulatorAuthProvider.tsx"
                ),
              },
              {
                find: "./firebase",
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFirebase.ts"
                ),
              },
              {
                find: "./lib/firebase",
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFirebase.ts"
                ),
              },
              {
                find: "firebase/auth",
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFirebaseAuth.ts"
                ),
              },
              {
                find: "firebase/app",
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockFirebaseApp.ts"
                ),
              },
              {
                find: "virtual:pwa-register",
                replacement: resolve(
                  __dirname,
                  "src/simulator/mockPwaRegister.ts"
                ),
              },
            ]
          : []),
        { find: "@", replacement: resolve(__dirname, "src") },
      ],
      extensions: [".js", ".jsx", ".ts", ".tsx"],
      dedupe: ["solid-js", "@tanstack/solid-query"],
    },
    publicDir: "public",
    server: {
      port: 3000,
    },
    build: {
      outDir: "build",
      sourcemap: false,
      cssMinify: "esbuild",
      rolldownOptions: {
        input: {
          main: resolve(__dirname, "index.html"),
        },
        output: {
          chunkFileNames: "assets/[name]-[hash].js",
          entryFileNames: "assets/[name]-[hash].js",
        },
      },
      chunkSizeWarningLimit: 1100,
    },
    optimizeDeps: {
      // Include all primary Solid dependencies for consistent optimization
      include: ["debug", "@tanstack/solid-query"],
    },
  }
})
