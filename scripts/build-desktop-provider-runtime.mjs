import { build } from "esbuild"
import { mkdirSync } from "node:fs"
import { resolve } from "node:path"

const source = resolve("desktop/runtime/vendor/provider-t3")
const output = resolve("desktop/runtime/native/provider-runtime")
mkdirSync(output, { recursive: true })
const common = {
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node22",
  banner: {
    js: 'import { createRequire as createDesktopRequire } from "node:module"; const require = createDesktopRequire(import.meta.url);',
  },
  alias: {
    "@t3tools/contracts": resolve(source, "packages/contracts/src/index.ts"),
    "@t3tools/shared": resolve(source, "packages/shared/src"),
    "effect-acp": resolve(source, "packages/effect-acp/src"),
    "effect-codex-app-server": resolve(
      source,
      "packages/effect-codex-app-server/src"
    ),
    // PR31's adapter ABI stays inside its worker, separate from current T3
    // transport modules in the Electron main process. No mixed Effect Contexts.
    effect: "effect-desktop-rc",
    "@effect/platform-node": "@effect-desktop/platform-node",
    "@effect/platform-node-shared": "@effect-desktop/platform-node-shared",
  },
}
await build({
  ...common,
  entryPoints: [resolve(source, "apps/server/src/desktop-provider-worker.ts")],
  outfile: resolve(output, "desktop-provider-worker.mjs"),
})
if (process.argv.includes("--fixtures")) {
  await build({
    ...common,
    entryPoints: [resolve(source, "apps/server/scripts/acp-mock-agent.ts")],
    outfile: resolve("desktop/runtime/tests/fixtures/acp-mock-agent.mjs"),
  })
}
