import { build } from "vite"
import tailwindcss from "@tailwindcss/vite"
import solidPlugin from "@solidjs/vite-plugin"
import { resolve } from "node:path"
await build({
  configFile: false,
  publicDir: false,
  resolve: { alias: { "@": resolve("src") } },
  plugins: [
    solidPlugin(),
    tailwindcss(),
    {
      name: "source-language-only",
      resolveId(id) {
        if (id === "virtual:solid-translate/lazy") return "\0" + id
      },
      load(id) {
        if (id === "\0virtual:solid-translate/lazy")
          return 'export default {sourceLocale:"en",locales:["en"],loaders:{}}'
      },
    },
  ],
  build: {
    outDir: "dist/space-graph",
    lib: {
      entry: "src/components/space-graph/standalone.tsx",
      formats: ["iife"],
      name: "SpaceGraphBundle",
      fileName: () => "space-graph.js",
    },
  },
})
