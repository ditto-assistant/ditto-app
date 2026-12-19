import { build } from "vite"
import solid from "@solidjs/vite-plugin"
await build({
  configFile: false,
  publicDir: false,
  plugins: [solid({ ssr: true })],
  ssr: { noExternal: true, target: "webworker" },
  define: { "process.env.NODE_ENV": JSON.stringify("production") },
  build: {
    ssr: "apps/share/server.tsx",
    target: "es2020",
    outDir: "dist/share",
    minify: true,
    rollupOptions: {
      output: {
        format: "iife",
        name: "DittoShare",
        entryFileNames: "server.js",
      },
    },
  },
})
// Goja supports async functions but not for-await in the Solid serializer.
const { transform } = await import("esbuild")
const file = "dist/share/server.js"
const { code } = await transform(await Bun.file(file).text(), {
  target: "es2017",
  minify: true,
})
await Bun.write(file, code)
const { default: tailwind } = await import("@tailwindcss/vite")
await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { "@": import.meta.dirname + "/../../src" } },
  plugins: [solid(), tailwind()],
  build: {
    emptyOutDir: false,
    outDir: "dist/share",
    lib: {
      entry: "apps/share/client.tsx",
      formats: ["iife"],
      name: "Share",
      fileName: () => "client.js",
      cssFileName: "site",
    },
  },
})
