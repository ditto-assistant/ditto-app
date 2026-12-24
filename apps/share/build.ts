import { build } from "vite"
import solid from "@solidjs/vite-plugin"
await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { "@": import.meta.dirname + "/../../src" } },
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
        format: "cjs",
        codeSplitting: { groups: [{ name: "runtime", test: /node_modules/ }] },
        chunkFileNames: "[name].js",
        entryFileNames: "server.js",
      },
    },
  },
})
// Goja supports async functions but not for-await in the Solid serializer.
const { transform } = await import("esbuild")
// Goja has no module loader. Link only the two build outputs, in order,
// with no host bindings or filesystem access.
for (const name of ["runtime", "server"]) {
  const file = `dist/share/${name}.js`
  const source = await Bun.file(file).text()
  const runtime = name === "runtime"
  const link = runtime
    ? ""
    : `
    function require(id) {
      if (id !== "./runtime.js") throw new Error("Unknown share dependency " + id)
      return DittoShareRuntime
    }
  `
  const globalName = runtime ? "DittoShareRuntime" : "DittoShare"
  const { code } = await transform(
    `var ${globalName} = (function(exports) { "use strict"; ${link}
${source}
return exports; })({});`,
    { target: "es2017", minify: true }
  )
  await Bun.write(file, code)
}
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
