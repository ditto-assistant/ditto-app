/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite"
import solidPulse from "@omniaura/solid-pulse/vite"
import { rm } from "node:fs/promises"
import { resolve } from "path"
import solidGrab from "solid-grab/vite"
import { solidTranslate } from "solid-translate/vite"
import {
  legacyAssetRoute,
  navigationRoute,
  offlineShell,
} from "./scripts/build/app-navigation"
import { VitePWA } from "vite-plugin-pwa"
import solidPlugin from "@solidjs/vite-plugin"
import { loadEnv, type Plugin } from "vite"
import { configDefaults, defineConfig } from "vitest/config"
import { simulatorAliases } from "@heyditto/sim-runtime/seams"

import i18nConfig from "./solid-translate.config.json"
import { version as packageVersion } from "./package.json"
import {
  releaseNotesChunkFileName,
  releaseNotesPrecache,
} from "./scripts/build/release-notes-cache"
import {
  type BundleChunk,
  chunksContaining,
  isPayWithTaoEntry,
  lazyOnlyChunks,
  POLKADOT_MODULE,
} from "./scripts/build/lazy-only-chunks"

const isSimulator = process.env.VITE_SIMULATOR === "true"

/**
 * Pay with TAO's chain client (@polkadot/api + util-crypto, ~1.7 MB, split
 * into several hashed chunks) loads only from its Settings card. This
 * plugin records every chunk only that lazy graph reaches, so the service
 * worker leaves them out of its precache; a chunk name glob cannot find the
 * shared ones. It also fails the build if a precached chunk still carries
 * Polkadot code, so a new import path cannot quietly undo the exclusion.
 */
const payWithTaoChunks = new Set<string>()
const payWithTaoLazyChunks = (): Plugin => ({
  name: "ditto:pay-with-tao-lazy-chunks",
  apply: "build",
  generateBundle(_options, bundle) {
    payWithTaoChunks.clear()
    const items = bundle as unknown as Record<
      string,
      BundleChunk | { type: "asset"; fileName: string }
    >
    for (const name of lazyOnlyChunks(items, isPayWithTaoEntry)) {
      payWithTaoChunks.add(name)
    }
    const leaked = chunksContaining(items, POLKADOT_MODULE, payWithTaoChunks)
    if (leaked.length > 0) {
      this.error(
        `${leaked.join(", ")} would be precached but hold @polkadot modules; keep @polkadot behind import()`
      )
    }
  },
})
// A simulator build normally drops the service worker. The PWA update harness
// (scripts/tests/simulator-pwa-update.ts) keeps the real Workbox worker so the
// update prompt can be exercised across two builds with no backend.
const simulatorKeepsPwa =
  isSimulator && process.env.VITE_SIMULATOR_PWA === "true"

/** Status-bar / splash color of the dark palette (THEMES.dark in src/lib/appearance.ts). */
const DARK_MANIFEST_COLOR = "#08090c"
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
  theme_color: "#f1f2f4",
  background_color: "#f1f2f4",
  icons: [
    {
      src: "icons/round/favicon-16x16.png?v=brand-kit-tide-v2026.09.10",
      sizes: "16x16",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/favicon-32x32.png?v=brand-kit-tide-v2026.09.10",
      sizes: "32x32",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/favicon-64x64.png?v=brand-kit-tide-v2026.09.10",
      sizes: "64x64",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/android-chrome-192x192.png?v=brand-kit-tide-v2026.09.10",
      sizes: "192x192",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/round/ditto-icon-512x512.png?v=brand-kit-tide-v2026.09.10",
      sizes: "512x512",
      type: "image/png",
      purpose: "any",
    },
    {
      src: "icons/square/ditto-icon-maskable-512x512.png?v=brand-kit-tide-v2026.09.10",
      sizes: "512x512",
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

/**
 * Open the connection to the production API while the app's own scripts are
 * still downloading, so the first request does not wait for DNS and TLS. The
 * app's requests send no cookies, and a preconnect is only reused by those
 * when it is marked crossorigin. Other builds can talk to another backend.
 */
const apiPreconnectPlugin = (): Plugin => ({
  name: "ditto:api-preconnect",
  apply: "build",
  transformIndexHtml: () => [
    {
      tag: "link",
      attrs: {
        rel: "preconnect",
        href: "https://api.heyditto.ai",
        crossorigin: true,
      },
      injectTo: "head-prepend",
    },
  ],
})

// Vite copies public/ whole. Only the simulator's mock data uses these files,
// so remove them before the service worker lists what to precache (closeBundle)
// and before the mobile and desktop builds package the output.
const dropSimulatorAssets = (): Plugin => ({
  name: "ditto:drop-simulator-assets",
  apply: "build",
  async writeBundle({ dir }) {
    if (dir) {
      await rm(resolve(dir, "assets/simulator"), {
        recursive: true,
        force: true,
      })
    }
  },
})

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
    // scripts/release holds the release-notes publish gate; its tests run
    // with the app suite so they cannot silently stop executing.
    include: [
      "src/**/*.test.{ts,tsx}",
      "apps/auth/src/**/*.test.{ts,tsx}",
      "apps/share/**/*.test.{ts,tsx}",
      "packages/*/src/**/*.test.ts",
      "packages/video-engine/test/cli.test.ts",
      "scripts/release/**/*.test.ts",
    ],
    exclude: [
      ...configDefaults.exclude,
      // packages/video-engine/src tests use bun:test. The bridge above runs all
      // of them in Bun (`bun test src`), so none of them run under vitest.
      "packages/video-engine/src/**/*.test.ts",
    ],
    // Ensure solid-js uses browser build
    deps: {
      optimizer: {
        web: {
          include: ["solid-js", "@solidjs/web", "@solidjs/router"],
        },
      },
    },
  },
  plugins: [
    mode === "chrome-extension" && {
      name: "heyditto-chrome-version",
      generateBundle() {
        // Pass the renderer's build version to the packager even when the
        // package.json release-notes update is still pending.
        const version = loadEnv(
          mode,
          process.cwd(),
          "VITE_APP_VERSION"
        ).VITE_APP_VERSION
        this.emitFile({
          type: "asset",
          fileName: "chrome-app-version.txt",
          source: version || packageVersion,
        })
      },
    },
    payWithTaoLazyChunks(),
    !isSimulator && dropSimulatorAssets(),
    mode === "production" && !isSimulator && apiPreconnectPlugin(),
    tailwindcss(),
    // Dev-server-only devtools (both plugins are `apply: "serve"`): solid-pulse
    // mounts the agent bridge at /__pulse; solid-grab injects data-solid-source
    // attributes. The panel/adapters are mounted by src/devtools/initDevtools.ts.
    ...(loadEnv(mode, process.cwd(), "VITE_PULSE_ENABLED")
      .VITE_PULSE_ENABLED === "false"
      ? []
      : [solidPulse({ panel: false })]),
    solidGrab(),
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
    ...(isSimulator && !simulatorKeepsPwa
      ? []
      : [
          VitePWA({
            disable: mode === "capacitor" || mode === "chrome-extension",
            // "prompt", NOT autoUpdate. In autoUpdate mode vite-plugin-pwa's
            // register client reloads the page itself the moment a new worker
            // activates (`activated` with `event.isUpdate`), and never calls
            // `onNeedRefresh` — so the app's own "A new version is available /
            // Update Now / Later" prompt was unreachable in production and
            // every routine deploy hard-reloaded whoever was mid-sentence.
            // Losing unsent text to a deploy is not an acceptable cost.
            //
            // The reason autoUpdate was chosen still stands: a prompt cannot
            // be reached if the cached build is broken enough never to render,
            // which would deadlock users on a bad bundle. That escape hatch is
            // kept, but it is now conditional on the app ACTUALLY failing —
            // see the boot watchdog and the chunk-error recovery in
            // src/lib/updateService.ts — instead of applying to every update.
            registerType: "prompt",
            injectRegister: false,
            manifest: pwaManifest,
            devOptions: {
              enabled: true,
              type: "module",
            },
            workbox: {
              globPatterns: ["**/*.{js,css,html,ico,png,svg,jpg,jpeg,json}"],
              manifestTransforms: [
                async (entries) => {
                  // Match appVersion.ts: production injects the release tag;
                  // previews fall back to package.json. Older notes are cached
                  // only after they are opened, rather than on every install.
                  const injectedVersion = loadEnv(
                    mode,
                    process.cwd(),
                    "VITE_APP_VERSION"
                  ).VITE_APP_VERSION
                  const currentVersion = /^\d+\.\d+\.\d+$/.test(
                    injectedVersion ?? ""
                  )
                    ? injectedVersion
                    : packageVersion
                  return {
                    manifest: releaseNotesPrecache(entries, currentVersion)
                      .filter((entry) => !payWithTaoChunks.has(entry.url))
                      .map((entry) =>
                        entry.url === "index.html"
                          ? { ...entry, url: offlineShell }
                          : entry
                      ),
                    warnings: [],
                  }
                },
              ],
              // Locale dictionaries are lazy by design (one chunk per locale,
              // fetched on demand). Precaching them would undo that: every user
              // would download all 9 dictionaries (~1.9 MB) on SW install and
              // again on every deploy that touches a string. They're picked up
              // by the runtimeCaching rule below on first actual use instead.
              globIgnores: [
                // Android needs to fetch this document directly from its package.
                "api/ditto-native-start.html",
                `assets/{${[
                  i18nConfig.sourceLocale,
                  ...i18nConfig.targetLocales,
                ].join(",")}}-*.js`,
                // iOS launch images: ~3 MB across every device size and colour
                // scheme, of which a given device fetches exactly one, and the
                // OS fetches it outside the service worker anyway. Precaching
                // them would push the whole set to every user on every deploy.
                "icons/splash/*.png",
                // KaTeX (~76 KB gzipped JS + CSS) loads only when a reply
                // contains math (src/lib/markdownMath.ts); precaching it would
                // download it for every user on install. Runtime-cached below.
                "assets/katex-*.{js,css}",
                "assets/math-*.css",
                // Pay with TAO's chunks are dropped in manifestTransforms
                // (payWithTaoLazyChunks): their shared chunks have no fixed
                // names for a glob to match.
              ],
              // Keep the legacy precache available to the tabs we migrate.
              // Workbox still prunes this namespace on every activation.
              cacheId: "ditto-online",
              cleanupOutdatedCaches: false,
              // Web push for the installed app: `push` shows FCM messages as
              // system notifications and `notificationclick` routes the tap
              // back into the app (src/lib/webPush.ts).
              // update-sw.js lets a requested update abort this worker's
              // open fetches instead of waiting for them (see that file).
              importScripts: ["push-sw.js", "update-sw.js"],
              // Routine releases wait for consent or a safe idle window.
              // update-sw.js handles the one-time cache-first migration.
              skipWaiting: false,
              clientsClaim: false,
              maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
              navigateFallback: undefined,
              runtimeCaching: [
                navigationRoute,
                {
                  urlPattern: ({ url, sameOrigin }) =>
                    sameOrigin &&
                    /^\/assets\/release-notes\/\d+\.\d+\.\d+-[^/]+\.js$/.test(
                      url.pathname
                    ),
                  handler: "CacheFirst",
                  options: {
                    cacheName: "release-notes",
                    expiration: { maxEntries: 20 },
                  },
                },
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
                  // KaTeX's chunk, stylesheets and the woff2 fonts it actually
                  // uses, cached on first math render so it keeps working
                  // offline. Content-hashed names make CacheFirst safe.
                  urlPattern:
                    /\/assets\/(katex-[^/]+\.(js|css)|math-[^/]+\.css|KaTeX_[^/]+\.woff2)$/,
                  handler: "CacheFirst",
                  options: {
                    cacheName: "katex",
                    expiration: { maxEntries: 40 },
                  },
                },
                legacyAssetRoute,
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
                // Other same-origin build assets are handled by Workbox
                // precaching. Runtime StaleWhileRevalidate caches can serve an
                // older module graph after Cloudflare Pages swaps deployments,
                // which leaves Vite dynamic imports requesting stale chunks.
                {
                  // Cross-origin too: this serves useUserAvatar's offline
                  // avatars. A slow image here no longer holds an update up;
                  // Update now aborts this worker's open fetches
                  // (public/update-sw.js).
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
          ...(mode === "capacitor"
            ? [
                {
                  name: "ditto:omit-native-manifest",
                  transformIndexHtml: (html: string) =>
                    html.replace(
                      '<link rel="manifest" href="/manifest.webmanifest" />',
                      ""
                    ),
                },
              ]
            : [darkManifestPlugin()]),
        ]),
  ],
  assetsInclude: ["**/*.png", "**/*.jpg", "**/*.svg"],
  resolve: {
    alias: [
      { find: "@assets", replacement: resolve(__dirname, "src/assets") },
      // In simulator mode, swap Firebase/auth/API helpers before the broad @
      // alias. Outside the simulator, the simulator's window hooks are a
      // no-op, so their mock API, fixtures and route tables are not bundled
      // into the production app (~300 KiB of FullApp before DITTO-2490).
      ...simulatorAliases(isSimulator, {
        seams: [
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
            replacement: resolve(__dirname, "src/simulator/mockFirebaseApp.ts"),
          },
          ...(simulatorKeepsPwa
            ? []
            : [
                {
                  find: "virtual:pwa-register",
                  replacement: resolve(
                    __dirname,
                    "src/simulator/mockPwaRegister.ts"
                  ),
                },
              ]),
        ],
        noop: [
          {
            find: /^@\/simulator\/installSimulator$/,
            replacement: resolve(
              __dirname,
              "src/simulator/installSimulator.noop.ts"
            ),
          },
        ],
      }),
      { find: "@", replacement: resolve(__dirname, "src") },
    ],
    extensions: [".js", ".jsx", ".ts", ".tsx"],
    dedupe: [
      "solid-js",
      "@solidjs/web",
      "@solidjs/signals",
      "@tanstack/solid-query",
    ],
    // Simulator builds are QA builds: ship Solid's development build so its
    // dev hooks (component/computation instrumentation) work in the built
    // simulator, exactly as they do under `vite dev`. Performance probes set
    // SIMULATOR_SOLID_BUILD=production to time Solid's production build.
    // Setting `conditions` replaces Vite's client defaults, so keep "module"
    // and "browser" from them: packages that publish only browser/node
    // entries (@polkadot/x-*, used by Pay with TAO) fail to resolve without.
    ...(isSimulator && process.env.SIMULATOR_SOLID_BUILD !== "production"
      ? { conditions: ["module", "browser", "development"] }
      : {}),
  },
  publicDir: "public",
  server: {
    port: 3000,
  },
  build: {
    outDir: "build",
    sourcemap: false,
    // Simulator builds are QA builds: keep identifiers so component names in
    // devtools/instrumentation read as names, not `Ue`/`ve`.
    ...(isSimulator ? { minify: false } : {}),
    cssMinify: "esbuild",
    rolldownOptions: {
      input: {
        main: resolve(
          __dirname,
          mode === "chrome-extension"
            ? "extensions/ditto-companion/renderer.html"
            : "index.html"
        ),
      },
      output: {
        // The signed desktop reads hundreds of tiny modules through the main
        // process protocol handler. Group only the static dependencies of the
        // two shells. Keep index.jsx (boot marker and top-level await) outside
        // these groups so dependencies cannot wait on their own entry point.
        codeSplitting:
          process.env.DITTO_DESKTOP_RENDERER === "1"
            ? {
                groups: [
                  {
                    name: "desktop-core",
                    test: /[/\\]src[/\\](?:App\.tsx|lib[/\\]firebase\.ts)$/,
                    priority: 2,
                    includeDependenciesRecursively: true,
                  },
                  {
                    name: "desktop-shell",
                    test: /[/\\]src[/\\]FullApp\.tsx$/,
                    priority: 1,
                    includeDependenciesRecursively: true,
                  },
                ],
              }
            : {
                groups: [
                  {
                    // Every page loads all of App's static dependencies.
                    // Left alone they are about 100 files, most under 2 KB,
                    // which compress badly and cost a request each. Nothing
                    // that only some pages need may join this group.
                    name: "boot",
                    // global.css is here so it still precedes App's styles.
                    test: /[/\\]src[/\\](?:App\.tsx|lib[/\\]firebase\.ts|styles[/\\]global\.css)$/,
                    includeDependenciesRecursively: true,
                  },
                ],
              },
        chunkFileNames: (chunk) =>
          releaseNotesChunkFileName(chunk.facadeModuleId),
        entryFileNames: "assets/[name]-[hash].js",
      },
    },
    chunkSizeWarningLimit: 1100,
  },
  optimizeDeps: {
    // Include all primary Solid dependencies for consistent optimization
    include: ["debug", "@tanstack/solid-query"],
  },
}))
