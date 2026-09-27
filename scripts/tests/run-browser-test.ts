#!/usr/bin/env -S node --experimental-strip-types
import { spawn } from "node:child_process"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

// Playwright uses Node's child-process pipes. Bun's Linux compatibility layer
// can fail to connect those pipes when repeatedly launching browser processes.
// Bundle local TS imports, leaving dependencies to Node's regular resolver.
const [entry, ...args] = process.argv.slice(2)
if (!entry) throw new Error("Usage: run-browser-test.ts <entry.ts> [args...]")

// Keep generated files outside Vite/Tailwind's watched source tree, while
// retaining normal upward resolution of the repository's node_modules.
const cacheRoot = fileURLToPath(
  new URL("../../node_modules/.cache/ditto-browser/", import.meta.url)
)
await mkdir(cacheRoot, { recursive: true })
const outputDirectory = await mkdtemp(join(cacheRoot, "run-"))
const outputFile = join(outputDirectory, "test.mjs")
try {
  await build({
    entryPoints: [resolve(entry)],
    outfile: outputFile,
    bundle: true,
    platform: "node",
    target: "node22",
    format: "esm",
    packages: "external",
    sourcemap: "inline",
  })
  const child = spawn(process.execPath, [outputFile, ...args], {
    stdio: "inherit",
  })
  const interrupt = () => child.kill("SIGINT")
  const terminate = () => child.kill("SIGTERM")
  process.on("SIGINT", interrupt)
  process.on("SIGTERM", terminate)
  try {
    process.exitCode = await new Promise<number>((resolveExit, reject) => {
      child.once("error", reject)
      child.once("exit", (code) => resolveExit(code ?? 1))
    })
  } finally {
    process.off("SIGINT", interrupt)
    process.off("SIGTERM", terminate)
  }
} finally {
  await rm(outputDirectory, { recursive: true, force: true })
}
