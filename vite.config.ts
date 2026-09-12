/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite"
import { resolve } from "path"
import solidGrab from "solid-grab/vite"
import { solidTranslate } from "solid-translate/vite"
import { VitePWA } from "vite-plugin-pwa"
import solidPlugin from "vite-plugin-solid"
import type { Plugin } from "vite"
import { defineConfig } from "vitest/config"

import i18nConfig from "./solid-translate.config.json"

const isSimulator = process.env.VITE_SIMULATOR === "true"

/** Status-bar / splash color of the dark palette (THEMES.dark in src/lib/appearance.ts). */
const DARK_MANIFEST_COLOR = "#161618"
export const DARK_MANIFEST_FILENAME = "manifest-dark.webmanifest"

const pwaManifest = {
  // Stable identity shared by the light and dark manifests below, so Chrome
  // treats a swap between them as an update of the installed app, not a new one.
  id: "/",
  start_url: "/",
  scope: "/",
  display: "standalone" as const,
  name: "Ditto",
  short_name: "Ditto",
  description: "Hey Ditto!",
  // Matches the pre-hydration `theme-color` in index.html and the
  // field the icons are drawn on, so the install splash is one
  // continuous surface instead of a light mark on a dark screen.
  theme_color: "#f7f7f8",
  background_color: "#f7f7f8",
  icons: [
    {
      src: "icons/round/favicon-16x16.png?v=wavegrid-1",
      sizes: "16x16",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/favicon-32x32.png?v=wavegrid-1",
      sizes: "32x32",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/favicon-64x64.png?v=wavegrid-1",
      sizes: "64x64",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/android-chrome-192x192.png?v=wavegrid-1",
      sizes: "192x192",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/ditto-icon-512x512.png?v=wavegrid-1",
      sizes: "512x512",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/square/ditto-icon-maskable-512x512.png?v=wavegrid-1",
      sizes: "512x512",
      type: "image/png",
      purpose: "maskable",
    },
    // Android reads the largest maskable it can find when it bakes
    // the launcher icon at install time; without a 1024 it upscales
    // the 512.
    {
      src: "icons/square/ditto-icon-maskable-1024x1024.png?v=wavegrid-1",
      sizes: "1024x1024",
      type: "image/png",
      purpose: "maskable",
    },
  ],
}

/**
 * Emit a dark twin of the PWA manifest. Android bakes `theme_color` /
 * `background_color` into the installed WebAPK and paints the status-bar
 * strip with them regardless of the page's <meta name="theme-color">, so a
 * dark-theme install needs a manifest whose colors are dark. index.html and
 * applyAppearance point <link rel="manifest"> at this file when the resolved
 * base scheme is dark; Chrome then re-mints the WebAPK on its next update check.
 */
function darkManifestPlugin(): Plugin {
  const darken = (manifest: Record<string, unknown>): string =>
    JSON.stringify(
      {
        ...manifest,
        theme_color: DARK_MANIFEST_COLOR,
        background_color: DARK_MANIFEST_COLOR,
      },
      null,
      2
    )
  return {
    name: "ditto-dark-manifest",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        if (req.url?.split("?")[0] !== `/${DARK_MANIFEST_FILENAME}`)
          return next()
        res.setHeader("Content-Type", "application/manifest+json")
        res.end(darken(pwaManifest))
      })
    },
    generateBundle(_options, bundle) {
      const light = bundle["manifest.webmanifest"]
      const source =
        light && light.type === "asset" && typeof light.source === "string"
          ? (JSON.parse(light.source) as Record<string, unknown>)
          : pwaManifest
      this.emitFile({
        type: "asset",
        fileName: DARK_MANIFEST_FILENAME,
        source: darken(source),
      })
    },
  }
}

export default defineConfig(({ mode }) => ({
  // The simulator replaces Firebase/API modules with local aliases. Give its
  // dependency optimizer a separate cache so running it beside the normal app
  // cannot delete or rewrite the other server's optimized modules.
  cacheDir: isSimulator
    ? "node_modules/.vite-simulator"
    : mode === "test"
      ? "node_modules/.vite-test"
      : "node_modules/.vite",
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
            // autoUpdate (not "prompt"): a new deploy's service worker takes over
            // automatically and reloads, instead of waiting on an "update
            // available" prompt. A prompt is unreachable if the currently-cached
            // build is broken enough to never render (e.g. a routing loop), which
            // deadlocks users on the bad bundle — autoUpdate breaks that class of
            // failure. Pairs with workbox skipWaiting/clientsClaim below.
            registerType: "autoUpdate",
            injectRegister: false,
            manifest: pwaManifest,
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
                // iOS launch images: ~3 MB across every device size and colour
                // scheme, of which a given device fetches exactly one, and the
                // OS fetches it outside the service worker anyway. Precaching
                // them would push the whole set to every user on every deploy.
                "icons/splash/*.png",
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
                  urlPattern: ({ request }) => request.destination === "image",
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
          darkManifestPlugin(),
        ]),
  ],
  assetsInclude: ["**/*.png", "**/*.jpg", "**/*.svg"],
  resolve: {
    alias: [
      { find: "@assets", replacement: resolve(__dirname, "src/assets") },
      // In simulator mode, swap Firebase/auth/API helpers before the broad @ alias.
      ...(isSimulator
        ? [
            // TEMPORARY DIAGNOSTIC — never merge. EXACT find, so the shim's own
            // deep import of build/dev.js is not rewritten (no circularity).
            {
              find: /^@tanstack\/solid-query$/,
              replacement: resolve(__dirname, "src/diag/solidQueryShim.ts"),
            },
            {
              find: "@/lib/firebase",
              replacement: resolve(__dirname, "src/simulator/mockFirebase.ts"),
            },
            {
              find: resolve(__dirname, "src/lib/firebase.ts"),
              replacement: resolve(__dirname, "src/simulator/mockFirebase.ts"),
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
              replacement: resolve(__dirname, "src/simulator/mockFirebase.ts"),
            },
            {
              find: "./lib/firebase",
              replacement: resolve(__dirname, "src/simulator/mockFirebase.ts"),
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
    // TEMPORARY DIAGNOSTIC — never merge. Pre-bundling resolves the
    // package from .vite-simulator/deps and bypasses resolve.alias, so the
    // shim would silently never load. Excluding it keeps the alias in play.
    // TEMPORARY DIAGNOSTIC — never merge. In simulator mode the package must be
    // neither pre-bundled nor included, or the optimizer resolves it from
    // .vite-simulator/deps and resolve.alias never applies — the shim would
    // silently never load and its silence would be meaningless.
    ...(isSimulator ? { exclude: ["@tanstack/solid-query"] } : {}),
    // Include all primary Solid dependencies for consistent optimization
    include: isSimulator ? ["debug"] : ["debug", "@tanstack/solid-query"],
  },
}))
