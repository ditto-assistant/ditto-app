/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite"
import solidPulse from "@omniaura/solid-pulse/vite"
import { rm } from "node:fs/promises"
import { resolve } from "path"
import solidGrab from "solid-grab/vite"
import { solidTranslate } from "solid-translate/vite"
import {
  lazyAssetRoute,
  navigationRoute,
  offlineShell,
  staticImageRoute,
} from "./scripts/build/app-navigation.ts"
import { sharedAppChunk } from "./scripts/build/app-chunks.ts"
import { bucketSelectorListsPlugin } from "./scripts/build/bucket-selector-lists.ts"
import { chromeExtensionStripRemoteCodePlugin } from "./scripts/build/chrome-extension-strip-remote-code.ts"
import { oneByteScriptsPlugin } from "./scripts/build/one-byte-scripts.ts"
import { preloadFullAppPlugin } from "./scripts/build/preload-full-app.ts"
import { splitLargeAssetPlugin } from "./scripts/build/split-large-asset.ts"
import { VitePWA } from "vite-plugin-pwa"
import solidPlugin from "@solidjs/vite-plugin"
import { loadEnv, type Plugin } from "vite"
import { configDefaults, defineConfig } from "vitest/config"
import { simulatorAliases } from "@heyditto/sim-runtime/seams"

import i18nConfig from "./solid-translate.config.json" with { type: "json" }
import packageJson from "./package.json" with { type: "json" }
import {
  releaseNotesChunkFileName,
  releaseNotesPrecache,
} from "./scripts/build/release-notes-cache.ts"
import {
  appShellFiles,
  type BundleItem,
  chunksContaining,
  POLKADOT_MODULE,
  SHELL_IMAGES,
} from "./scripts/build/app-shell-chunks.ts"

const isSimulator = process.env.VITE_SIMULATOR === "true"

/**
 * Records the app shell's files from the bundle graph. The service worker
 * precaches these and nothing else (see app-shell-chunks.ts). It also fails
 * the build if the shell carries Pay with TAO's chain client (@polkadot,
 * ~1.7 MB, used by one Settings card), so a static import cannot quietly push
 * it to every user.
 */
const appShell = new Set<string>()
const appShellPlugin = (): Plugin => ({
  name: "ditto:app-shell",
  apply: "build",
  generateBundle: {
    // After Vite has recorded each chunk's stylesheets.
    order: "post",
    handler(_options, bundle) {
      appShell.clear()
      const items = bundle as unknown as Record<string, BundleItem>
      for (const name of appShellFiles(items)) appShell.add(name)
      const leaked = chunksContaining(items, POLKADOT_MODULE, appShell)
      if (leaked.length > 0) {
        this.error(
          `${leaked.join(", ")} would be precached but hold @polkadot modules; keep @polkadot behind import()`
        )
      }
    },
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

// DITTO_NATIVE_SHELL=1 gives a simulator build the phone apps' bundle layout, so
// launch can be measured on a device with offline data.
const isNativeShell = (mode: string) =>
  mode === "capacitor" || process.env.DITTO_NATIVE_SHELL === "1"

// The bundle layout for the browser: not the phone apps' and not the desktop's.
const isWebShell = (mode: string) =>
  !isNativeShell(mode) &&
  mode !== "chrome-extension" &&
  process.env.DITTO_DESKTOP_RENDERER !== "1"

// App.tsx imports FullApp only once the entry script has run. If the entry or
// boot chunk imported the app shell statically, all of FullApp would run before
// the first paint. If the onboarding shell or what it shares did, its small
// pages would download the whole app. Fail the build instead.
const checkAppShell = (name: string): Plugin => ({
  name: "ditto:check-app-shell",
  apply: "build",
  generateBundle(_options, bundle) {
    const chunks = Object.values(bundle).filter((file) => file.type === "chunk")
    const shell = chunks.find((chunk) => chunk.name === name)
    if (!shell) this.error(`The ${name} chunk was not emitted`)
    const separate = ["boot", "app-shared"]
    if (name === "app-shell") separate.push("OnboardingApp")
    const early = chunks.find(
      (chunk) =>
        (chunk.isEntry || separate.includes(chunk.name)) &&
        chunk.imports.includes(shell.fileName)
    )
    if (early)
      this.error(
        `${early.fileName} statically imports ${name}; move what it needs into the boot group, or see scripts/build/app-chunks.ts`
      )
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
      "scripts/build/**/*.test.ts",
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
          source: version || packageJson.version,
        })
      },
    },
    mode === "chrome-extension" && chromeExtensionStripRemoteCodePlugin(),
    !isSimulator && dropSimulatorAssets(),
    isNativeShell(mode) && checkAppShell("native-shell"),
    isWebShell(mode) && checkAppShell("app-shell"),
    isWebShell(mode) && preloadFullAppPlugin(),
    mode === "production" && !isSimulator && apiPreconnectPlugin(),
    oneByteScriptsPlugin(),
    splitLargeAssetPlugin(),
    tailwindcss(),
    // Dev-server-only devtools (both plugins are `apply: "serve"`): solid-pulse
    // mounts the agent bridge at /__pulse; solid-grab injects data-solid-source
    // attributes. The panel/adapters are mounted by src/devtools/initDevtools.ts.
    ...(loadEnv(mode, process.cwd(), "VITE_PULSE_ENABLED")
      .VITE_PULSE_ENABLED === "false"
      ? []
      : [solidPulse({ panel: false })]),
    // HTML strings in tests are fixtures, not JSX to annotate for devtools.
    ...(mode === "test" ? [] : [solidGrab()]),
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
          // These modes build no worker, so they have no worker client either.
          ...(mode === "capacitor" || mode === "chrome-extension"
            ? []
            : [appShellPlugin()]),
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
            // The OS fetches install icons itself, outside the worker.
            includeManifestIcons: false,
            devOptions: {
              enabled: true,
              type: "module",
            },
            workbox: {
              // Candidates only: manifestTransforms keeps the app shell and
              // drops the rest, which is cached on first use instead
              // (runtimeCaching below). A release changes hundreds of chunks,
              // so precaching them all cost every open tab ~3 MB per deploy.
              globPatterns: [
                "index.html",
                "assets/**/*.{js,css}",
                ...SHELL_IMAGES,
              ],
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
                    : packageJson.version
                  return {
                    manifest: releaseNotesPrecache(entries, currentVersion)
                      .filter(
                        ({ url }) =>
                          url === "index.html" ||
                          url.startsWith("assets/release-notes/") ||
                          SHELL_IMAGES.includes(url) ||
                          appShell.has(url)
                      )
                      .map((entry) =>
                        entry.url === "index.html"
                          ? { ...entry, url: offlineShell }
                          : entry
                      ),
                    warnings: [],
                  }
                },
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
                lazyAssetRoute,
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
                staticImageRoute,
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
      {
        find: "@assets",
        replacement: resolve(import.meta.dirname, "src/assets"),
      },
      // In simulator mode, swap Firebase/auth/API helpers before the broad @
      // alias. Outside the simulator, the simulator's window hooks are a
      // no-op, so their mock API, fixtures and route tables are not bundled
      // into the production app (~300 KiB of FullApp before DITTO-2490).
      ...simulatorAliases(isSimulator, {
        seams: [
          {
            find: "@/lib/firebase",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFirebase.ts"
            ),
          },
          {
            find: resolve(import.meta.dirname, "src/lib/firebase.ts"),
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFirebase.ts"
            ),
          },
          {
            find: "@/lib/fetch",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFetch.ts"
            ),
          },
          {
            find: resolve(import.meta.dirname, "src/lib/fetch"),
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFetch.ts"
            ),
          },
          {
            find: resolve(import.meta.dirname, "src/lib/fetch.ts"),
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFetch.ts"
            ),
          },
          {
            find: "@/lib/fetchDittoAPI",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFetchDittoAPI.ts"
            ),
          },
          {
            find: /^\.\/fetchDittoAPI$/,
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFetchDittoAPI.ts"
            ),
          },
          {
            find: resolve(import.meta.dirname, "src/lib/fetchDittoAPI"),
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFetchDittoAPI.ts"
            ),
          },
          {
            find: resolve(import.meta.dirname, "src/lib/fetchDittoAPI.ts"),
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFetchDittoAPI.ts"
            ),
          },
          {
            find: "@/hooks/useAuth",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/SimulatorAuthProvider.tsx"
            ),
          },
          {
            find: resolve(import.meta.dirname, "src/hooks/useAuth.tsx"),
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/SimulatorAuthProvider.tsx"
            ),
          },
          {
            find: "./useAuth",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/SimulatorAuthProvider.tsx"
            ),
          },
          {
            find: "./firebase",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFirebase.ts"
            ),
          },
          {
            find: "./lib/firebase",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFirebase.ts"
            ),
          },
          {
            find: "firebase/auth",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFirebaseAuth.ts"
            ),
          },
          {
            find: "firebase/app",
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/mockFirebaseApp.ts"
            ),
          },
          ...(simulatorKeepsPwa
            ? []
            : [
                {
                  find: "virtual:pwa-register",
                  replacement: resolve(
                    import.meta.dirname,
                    "src/simulator/mockPwaRegister.ts"
                  ),
                },
              ]),
        ],
        noop: [
          {
            find: /^@\/simulator\/installSimulator$/,
            replacement: resolve(
              import.meta.dirname,
              "src/simulator/installSimulator.noop.ts"
            ),
          },
        ],
      }),
      // In Chrome extension builds, use Firebase's official MV3 web-extension
      // Auth build and no-op Capacitor stubs so zero remote script loaders
      // (gapi, reCAPTCHA) are bundled into the Chrome Web Store package.
      ...(mode === "chrome-extension" && !isSimulator
        ? [
            {
              find: /^firebase\/auth$/,
              replacement: resolve(
                import.meta.dirname,
                "src/lib/chromeExtensionFirebaseAuth.ts"
              ),
            },
            {
              find: /^@capacitor-firebase\/authentication$/,
              replacement: resolve(
                import.meta.dirname,
                "src/lib/chromeExtensionCapacitorAuth.ts"
              ),
            },
            {
              find: /^@capacitor-firebase\/messaging$/,
              replacement: resolve(
                import.meta.dirname,
                "src/lib/chromeExtensionCapacitorMessaging.ts"
              ),
            },
          ]
        : []),
      { find: "@", replacement: resolve(import.meta.dirname, "src") },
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
  css: { postcss: { plugins: [bucketSelectorListsPlugin()] } },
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
          import.meta.dirname,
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
                    // The rest is what index.jsx itself shares with FullApp,
                    // or the entry would import all of FullApp to reach it.
                    test: /[/\\]src[/\\](?:App\.tsx|lib[/\\](?:firebase|shell|webPush)\.ts|styles[/\\]global\.css)$/,
                    includeDependenciesRecursively: true,
                    priority: 2,
                  },
                  // FullApp's own static dependencies would be ~340 small
                  // files, slow to download, and slower to parse one by one on
                  // every start. The phone apps read each one through the
                  // native bridge's request handler and have no onboarding
                  // shell to spare, so they take one file. The web keeps what
                  // the /mcp and /connect pages also use apart (app-chunks.ts).
                  ...(isNativeShell(mode)
                    ? []
                    : [
                        {
                          name: sharedAppChunk(
                            resolve(import.meta.dirname, "src")
                          ),
                          priority: 1.5,
                        },
                      ]),
                  {
                    name: isNativeShell(mode) ? "native-shell" : "app-shell",
                    test: /[/\\]src[/\\]FullApp\.tsx$/,
                    priority: 1,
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
