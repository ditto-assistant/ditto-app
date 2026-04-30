/// <reference types="vitest/config" />
import tailwindcss from "@tailwindcss/vite"
import { resolve } from "path"
import solidGrab from "solid-grab/vite"
import { VitePWA } from "vite-plugin-pwa"
import solidPlugin from "vite-plugin-solid"
import { defineConfig } from "vitest/config"

const isSimulator = process.env.VITE_SIMULATOR === "true"

export default defineConfig({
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
    solidGrab(),
    solidPlugin(),
    // Disable PWA in simulator mode
    ...(isSimulator
      ? []
      : [
          VitePWA({
            registerType: "prompt",
            injectRegister: false,
            manifest: {
              name: "Ditto",
              short_name: "Ditto",
              description: "Hey Ditto!",
              theme_color: "#121212",
              background_color: "#ffffff",
              icons: [
                {
                  src: "icons/round/favicon-16x16.png",
                  sizes: "16x16",
                  type: "image/png",
                  purpose: "any",
                },
                {
                  src: "icons/round/favicon-32x32.png",
                  sizes: "32x32",
                  type: "image/png",
                  purpose: "any",
                },
                {
                  src: "icons/round/favicon-64x64.png",
                  sizes: "64x64",
                  type: "image/png",
                  purpose: "any",
                },
                {
                  src: "icons/round/android-chrome-192x192.png",
                  sizes: "192x192",
                  type: "image/png",
                  purpose: "any",
                },
                {
                  src: "icons/round/ditto-icon-512x512.png",
                  sizes: "512x512",
                  type: "image/png",
                  purpose: "any",
                },
                {
                  src: "icons/square/ditto-icon-512x512.png",
                  sizes: "512x512",
                  type: "image/png",
                  purpose: "maskable",
                },
                {
                  src: "icons/square/ditto-icon-square.png",
                  sizes: "1024x1024",
                  type: "image/png",
                  purpose: "maskable",
                },
              ],
            },
            devOptions: {
              enabled: true,
              type: "module",
            },
            workbox: {
              globPatterns: ["**/*.{js,css,html,ico,png,svg,jpg,jpeg,json}"],
              cleanupOutdatedCaches: true,
              clientsClaim: true,
              maximumFileSizeToCacheInBytes: 5 * 1024 * 1024, // 5MB
              navigateFallback: "/index.html",
              navigateFallbackDenylist: [/^\/api/], // Don't cache API responses
              runtimeCaching: [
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
                {
                  urlPattern: ({ request }) =>
                    request.destination === "script" ||
                    request.url.includes("assets/"),
                  handler: "StaleWhileRevalidate",
                  options: {
                    cacheName: "js-assets",
                    expiration: {
                      maxEntries: 50,
                      maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
                    },
                  },
                },
                {
                  urlPattern: ({ request }) => request.destination === "style",
                  handler: "StaleWhileRevalidate",
                  options: {
                    cacheName: "styles",
                    expiration: {
                      maxEntries: 30,
                      maxAgeSeconds: 30 * 24 * 60 * 60, // 30 days
                    },
                  },
                },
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
    // Exclude packages with JSX that need Solid's transform
    exclude: ["@solidjs/router", "@kobalte/core"],
    // Include CommonJS packages that need ESM conversion
    include: [
      "debug",
      "extend",
      "bail",
      "is-plain-obj",
      "trough",
      "vfile",
      "unified",
      "micromark",
      "style-to-object",
      "inline-style-parser",
    ],
  },
})
