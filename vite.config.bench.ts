/**
 * DITTO-3034 experiment: builds markdown-bench.html, which mounts the real
 * MarkdownRenderer with both engines for parity and performance runs
 * (scripts/bench/markdown-bench.ts). Built with the simulator's module
 * aliases (mock Firebase, fetch and auth: nothing reaches a backend) but
 * minified, with Solid's production build, and without the PWA and dev-only
 * plugins. The renderer's viewer hooks are stubbed; rendering is untouched.
 *
 *   VITE_SIMULATOR=true SIMULATOR_SOLID_BUILD=production \
 *   VITE_MARKDOWN_ENGINE_TOGGLE=true vite build --config vite.config.bench.ts
 */
import { fileURLToPath } from "node:url"
import { resolve } from "node:path"
import { defineConfig, type Alias, type Plugin } from "vite"
import appConfig from "./vite.config"

const benchRoot = fileURLToPath(new URL(".", import.meta.url))
const stubs = resolve(benchRoot, "src/bench/stubs.tsx")

const stubbed = [
  "@/hooks/useArtifactViewer",
  "@/hooks/useMemoryViewer",
  "@/hooks/useSubjectViewer",
  "@/hooks/useMemoryShare",
  "@/hooks/useArtifactMention",
  "@/components/ArtifactMentionPreview",
]

export default defineConfig(async (env) => {
  if (process.env.VITE_SIMULATOR !== "true")
    throw new Error("Build the bench with VITE_SIMULATOR=true (mock backend)")
  const config = await (typeof appConfig === "function"
    ? appConfig(env)
    : appConfig)
  const plugins = (config.plugins ?? []).flat(3) as Plugin[]
  const aliases = (config.resolve?.alias ?? []) as Alias[]
  return {
    ...config,
    cacheDir: "node_modules/.vite-bench",
    plugins: plugins.filter(
      (plugin) =>
        plugin &&
        plugin.name !== "solid-pulse" &&
        plugin.name !== "solid-grab" &&
        !plugin.name.startsWith("vite-plugin-pwa")
    ),
    resolve: {
      ...config.resolve,
      alias: [
        ...stubbed.map((find) => ({ find, replacement: stubs })),
        ...aliases,
      ],
    },
    preview: { host: "127.0.0.1", port: 4319, strictPort: true },
    build: {
      ...config.build,
      // Simulator builds skip minification; measure what production ships.
      minify: true,
      outDir: "build-bench",
      rolldownOptions: {
        input: { bench: resolve(benchRoot, "markdown-bench.html") },
      },
    },
  }
})
