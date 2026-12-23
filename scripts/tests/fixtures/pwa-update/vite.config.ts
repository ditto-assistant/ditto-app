import { defineConfig } from "vite"
import { VitePWA } from "vite-plugin-pwa"
import { resolve } from "node:path"
export default defineConfig({
  root: import.meta.dirname,
  resolve: { alias: { "@": resolve(import.meta.dirname, "../../../../src") } },
  build: { outDir: "../../../../.tmp/pwa-update-dist", emptyOutDir: true },
  plugins: [
    VitePWA({
      registerType: "prompt",
      injectRegister: false,
      workbox: {
        skipWaiting: false,
        clientsClaim: false,
        cleanupOutdatedCaches: true,
        navigateFallback: "/index.html",
      },
    }),
  ],
})
