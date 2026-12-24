#!/usr/bin/env bun
/**
 * The `prod-clean` simulator gate ([simulator.gates] in .ditto/config.toml):
 * the production build contains no simulator code. vite.config.ts aliases the
 * simulator's seams only when VITE_SIMULATOR=true; this proves it.
 *
 *   bun scripts/simulator-gates/prod-clean.ts              # build production, then scan
 *   bun scripts/simulator-gates/prod-clean.ts --dir build  # scan an existing build
 *
 * It builds into .tmp/prod-clean/<pid> (never over build/, which the other
 * gates serve) and fails when any emitted file contains a simulator marker:
 * the control API global, the fixtures' fictional company domain, or a
 * simulator module path.
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, readdirSync, readFileSync, rmSync, statSync } from "node:fs"
import { join, relative } from "node:path"

const root = join(import.meta.dir, "..", "..")

/** Strings only simulator code and fixtures contain. */
export const MARKERS: { name: string; pattern: RegExp }[] = [
  // The sim-runtime control API (window.__dittoSim), not __dittoSimulator*,
  // which production devtools name in strings.
  { name: "__dittoSim control API", pattern: /__dittoSim(?![A-Za-z])/ },
  { name: "fixture domain northstar.example", pattern: /northstar\.example/ },
  { name: "src/simulator module path", pattern: /src\/simulator\// },
  { name: ".ditto/simulator path", pattern: /\.ditto\/simulator/ },
]

const SCANNED = /\.(js|mjs|css|html|json|map)$/

function* files(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) yield* files(p)
    else if (SCANNED.test(name) && !name.endsWith(".map")) yield p
  }
}

export function scanBuild(dir: string): { file: string; marker: string }[] {
  const hits: { file: string; marker: string }[] = []
  for (const file of files(dir)) {
    const text = readFileSync(file, "utf8")
    for (const m of MARKERS)
      if (m.pattern.test(text))
        hits.push({ file: relative(dir, file), marker: m.name })
  }
  return hits
}

function main(): number {
  const args = process.argv.slice(2)
  const at = args.indexOf("--dir")
  const given = at >= 0 ? (args[at + 1] ?? "") : ""
  if (at >= 0 && (!given || given.startsWith("-"))) {
    console.error("prod-clean: --dir needs a directory")
    return 2
  }
  let dir = given ? join(root, given) : ""
  if (!dir) {
    dir = join(root, ".tmp", "prod-clean", String(process.pid))
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    const env = { ...process.env }
    for (const k of Object.keys(env))
      if (k.startsWith("VITE_SIMULATOR")) delete env[k]
    const built = spawnSync(
      // bun itself: runners can lack a bunx binary on PATH.
      process.execPath,
      ["x", "vite", "build", "--outDir", dir, "--emptyOutDir"],
      { cwd: root, env, stdio: "inherit" }
    )
    if (built.status !== 0) {
      console.error(
        `prod-clean: the production build failed (exit ${built.status})`
      )
      return 1
    }
  }
  const hits = scanBuild(dir)
  if (!given) rmSync(dir, { recursive: true, force: true })
  if (hits.length === 0) {
    console.log("prod-clean: the production build has no simulator markers")
    return 0
  }
  for (const h of hits) console.error(`${h.file}: ${h.marker}`)
  console.error(
    `prod-clean: ${hits.length} simulator marker(s) in the production build`
  )
  return 1
}

if (import.meta.main) process.exit(main())
