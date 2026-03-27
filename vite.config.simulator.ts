/**
 * Vite config for building ditto-app as an embeddable library (ESM)
 * for the landing page Solid island.
 *
 * Usage: VITE_SIMULATOR=true vite build --config vite.config.simulator.ts --mode simulator
 */
import tailwindcss from "@tailwindcss/vite"
import { resolve } from "path"
import solidPlugin from "vite-plugin-solid"
import { defineConfig } from "vite"

export default defineConfig({
  plugins: [tailwindcss(), solidPlugin()],
  resolve: {
    alias: [
      { find: "@assets", replacement: resolve(__dirname, "src/assets") },
      // Simulator mock aliases — MUST come before the @ catch-all
      {
        find: "@/lib/firebase",
        replacement: resolve(__dirname, "src/simulator/mockFirebase.ts"),
      },
      {
        find: "@/lib/fetchDittoAPI",
        replacement: resolve(__dirname, "src/simulator/mockFetchDittoAPI.ts"),
      },
      {
        find: "@/hooks/useAuth",
        replacement: resolve(
          __dirname,
          "src/simulator/SimulatorAuthProvider.tsx"
        ),
      },
      // General @ alias
      { find: "@", replacement: resolve(__dirname, "src") },
      // Relative import aliases for the same modules
      {
        find: /^\.\/firebase$/,
        replacement: resolve(__dirname, "src/simulator/mockFirebase.ts"),
      },
      {
        find: /^\.\/fetchDittoAPI$/,
        replacement: resolve(__dirname, "src/simulator/mockFetchDittoAPI.ts"),
      },
      {
        find: /^\.\/useAuth$/,
        replacement: resolve(
          __dirname,
          "src/simulator/SimulatorAuthProvider.tsx"
        ),
      },
      {
        find: "virtual:pwa-register",
        replacement: resolve(__dirname, "src/simulator/mockPwaRegister.ts"),
      },
      {
        find: "firebase/auth",
        replacement: resolve(__dirname, "src/simulator/mockFirebaseAuth.ts"),
      },
      {
        find: "firebase/app",
        replacement: resolve(__dirname, "src/simulator/mockFirebaseApp.ts"),
      },
    ],
    extensions: [".js", ".jsx", ".ts", ".tsx"],
  },
  build: {
    lib: {
      entry: resolve(__dirname, "src/simulator/SimulatorEntry.tsx"),
      name: "DittoSimulator",
      fileName: "ditto-simulator",
      formats: ["es"],
    },
    outDir: process.env.SIMULATOR_OUT_DIR
      ? resolve(process.env.SIMULATOR_OUT_DIR)
      : resolve(
          __dirname,
          "../landing-astro/src/components/DittoSimulator/dist"
        ),
    emptyOutDir: true,
    cssCodeSplit: false,
    rollupOptions: {
      external: ["solid-js", "solid-js/web", "solid-js/store"],
      output: {
        globals: {
          "solid-js": "SolidJS",
          "solid-js/web": "SolidJSWeb",
          "solid-js/store": "SolidJSStore",
        },
        // Force everything into a single chunk to avoid cross-chunk TDZ
        // issues with aliased mock modules
        inlineDynamicImports: true,
      },
    },
  },
  optimizeDeps: {
    exclude: ["@solidjs/router", "@kobalte/core"],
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
