/**
 * Vite config for building ditto-app as an embeddable library (ESM)
 * for the landing page Solid island.
 *
 * Usage: VITE_SIMULATOR=true vite build --config vite.config.simulator.ts --mode simulator
 */
import tailwindcss from "@tailwindcss/vite"
import { resolve } from "path"
import { solidTranslate } from "solid-translate/vite"
import solidPlugin from "@solidjs/vite-plugin"
import { defineConfig } from "vite"

import { splitLargeAssetPlugin } from "./scripts/build/split-large-asset.ts"
import i18nConfig from "./solid-translate.config.json" with { type: "json" }

export default defineConfig({
  plugins: [
    splitLargeAssetPlugin(),
    tailwindcss(),
    solidPlugin(),
    // Serve-only mode — see vite.config.ts for the full note.
    solidTranslate({
      sourceLocale: i18nConfig.sourceLocale,
      targetLocales: i18nConfig.targetLocales,
      localesDir: i18nConfig.localesDir,
      translate: false,
    }),
  ],
  resolve: {
    alias: [
      {
        find: "@assets",
        replacement: resolve(import.meta.dirname, "src/assets"),
      },
      // Simulator mock aliases — MUST come before the @ catch-all
      {
        find: "@/lib/firebase",
        replacement: resolve(
          import.meta.dirname,
          "src/simulator/mockFirebase.ts"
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
        find: "@/hooks/useAuth",
        replacement: resolve(
          import.meta.dirname,
          "src/simulator/SimulatorAuthProvider.tsx"
        ),
      },
      // English-only island: replace the lazy locale manifest so
      // `inlineDynamicImports: true` below can't fold all 9 locale
      // dictionaries (~2 MB of JSON) into the landing-page bundle.
      {
        find: "virtual:solid-translate/lazy",
        replacement: resolve(
          import.meta.dirname,
          "src/simulator/mockTranslations.ts"
        ),
      },
      // General @ alias
      { find: "@", replacement: resolve(import.meta.dirname, "src") },
      // Relative import aliases for the same modules
      {
        find: /^\.\/firebase$/,
        replacement: resolve(
          import.meta.dirname,
          "src/simulator/mockFirebase.ts"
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
        find: /^\.\/useAuth$/,
        replacement: resolve(
          import.meta.dirname,
          "src/simulator/SimulatorAuthProvider.tsx"
        ),
      },
      {
        find: "virtual:pwa-register",
        replacement: resolve(
          import.meta.dirname,
          "src/simulator/mockPwaRegister.ts"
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
    ],
    extensions: [".js", ".jsx", ".ts", ".tsx"],
  },
  build: {
    lib: {
      entry: resolve(import.meta.dirname, "src/simulator/SimulatorEntry.tsx"),
      name: "DittoSimulator",
      fileName: "ditto-simulator",
      formats: ["es"],
    },
    cssMinify: "esbuild",
    outDir: process.env.SIMULATOR_OUT_DIR
      ? resolve(process.env.SIMULATOR_OUT_DIR)
      : resolve(
          import.meta.dirname,
          "../landing-astro/src/components/DittoSimulator/dist"
        ),
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      // solid-js is NOT externalized — bundled into the library
      // so the iframe page needs zero dependencies
      output: {
        inlineDynamicImports: true,
      },
    },
  },
  optimizeDeps: {
    exclude: ["@solidjs/router", "@kobalte/core"],
    include: ["debug"],
  },
})
