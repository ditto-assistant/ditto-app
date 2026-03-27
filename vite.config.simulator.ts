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
    alias: {
      "@": resolve(__dirname, "src"),
      "@assets": resolve(__dirname, "src/assets"),
      "@/lib/firebase": resolve(__dirname, "src/simulator/mockFirebase.ts"),
      [resolve(__dirname, "src/lib/firebase.ts")]: resolve(
        __dirname,
        "src/simulator/mockFirebase.ts"
      ),
      "@/hooks/useAuth": resolve(
        __dirname,
        "src/simulator/SimulatorAuthProvider.tsx"
      ),
      [resolve(__dirname, "src/hooks/useAuth.tsx")]: resolve(
        __dirname,
        "src/simulator/SimulatorAuthProvider.tsx"
      ),
      "virtual:pwa-register": resolve(
        __dirname,
        "src/simulator/mockPwaRegister.ts"
      ),
      "firebase/auth": resolve(__dirname, "src/simulator/mockFirebaseAuth.ts"),
      "firebase/app": resolve(__dirname, "src/simulator/mockFirebaseApp.ts"),
    },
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
    rollupOptions: {
      external: ["solid-js", "solid-js/web", "solid-js/store"],
      output: {
        globals: {
          "solid-js": "SolidJS",
          "solid-js/web": "SolidJSWeb",
          "solid-js/store": "SolidJSStore",
        },
      },
    },
    cssCodeSplit: false, // Bundle all CSS into the JS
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
