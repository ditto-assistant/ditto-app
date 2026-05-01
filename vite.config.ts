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
    ...(isSimulator ? [] : []),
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
})
