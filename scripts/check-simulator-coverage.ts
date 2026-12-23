#!/usr/bin/env bun
/**
 * Simulator coverage lint: every request the app can make must be answered by
 * the simulator (or be allowlisted with a written reason), and nothing may
 * talk to the network outside the sanctioned fetch layer.
 *
 *   bun run check:simulator-coverage            # CI gate
 *   bun run check:simulator-coverage --json out.json
 *
 * 1. Static: scripts/simulator-coverage/extract.ts walks src/ with the
 *    TypeScript compiler API and lists every (method, path) reaching
 *    fetchDittoAPI / fetchWithDittoHeaders / fetchEventSource, through
 *    wrappers such as useDittoQuery, plus every naked fetch/WebSocket/….
 * 2. Runtime: the probe replays each request through the simulator's own
 *    dispatchers (vitest, VITE_SIMULATOR=true aliases) with `fetch` replaced
 *    by a recorder. A request that reaches `fetch` is unbacked.
 * 3. Verdict: anything unbacked, naked or unresolvable must appear in
 *    src/simulator/coverage-allowlist.json with a reason. Stale allowlist
 *    entries fail too, so the list only ever shrinks to what is true.
 */
import { spawnSync } from "node:child_process"
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Glob } from "bun"
import {
  extractAppRequests,
  loadCompilerOptions,
} from "./simulator-coverage/extract"
import type { ProbeResult } from "./simulator-coverage/probe"
import {
  buildReport,
  type CoverageAllowlist,
  formatReport,
} from "./simulator-coverage/report"

const root = join(import.meta.dir, "..")
const args = process.argv.slice(2)
const jsonOut = args.includes("--json") ? args[args.indexOf("--json") + 1] : ""

const EXCLUDED =
  /(\.test\.|\.spec\.|\.d\.ts$|\/__tests__\/|test-setup|\.stories\.)/

const files: string[] = []
for await (const file of new Glob("src/**/*.{ts,tsx}").scan(root)) {
  if (EXCLUDED.test(file)) continue
  files.push(join(root, file))
}

const extract = extractAppRequests({
  rootDir: root,
  files,
  compilerOptions: loadCompilerOptions(root),
})

// Per-process scratch so concurrent runs (parallel agents, watch loops) never
// read one another's probe output.
const tmp = join(root, ".tmp", "simulator-coverage", String(process.pid))
mkdirSync(tmp, { recursive: true })
const input = join(tmp, "endpoints.json")
const output = join(tmp, "probe.json")
writeFileSync(input, JSON.stringify(extract.endpoints, null, 2))
writeFileSync(output, "[]")

// The TypeScript program behind extract is no longer needed: free it before
// the probe starts its own Vite + jsdom process, so the two do not peak
// together (the runner's container counts its in-memory filesystem too).
Bun.gc(true)

// bun itself rather than bunx: runners can lack a bunx binary on PATH.
const probe = spawnSync(
  process.execPath,
  [
    "x",
    "vitest",
    "run",
    "--config",
    "scripts/simulator-coverage/vitest.probe.config.mjs",
    "--reporter",
    "dot",
  ],
  {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
    env: {
      ...process.env,
      VITE_SIMULATOR: "true",
      SIMULATOR_COVERAGE_INPUT: input,
      SIMULATOR_COVERAGE_OUTPUT: output,
    },
  }
)
if (probe.status !== 0) {
  process.stderr.write(probe.stdout ?? "")
  process.stderr.write(probe.stderr ?? "")
  console.error(`simulator-coverage: probe run failed (exit ${probe.status})`)
  process.exit(2)
}
const results = JSON.parse(readFileSync(output, "utf8")) as ProbeResult[]
if (results.length !== extract.endpoints.length) {
  console.error(
    `simulator-coverage: probed ${results.length} of ${extract.endpoints.length} endpoints`
  )
  process.exit(2)
}

const allowlist = JSON.parse(
  readFileSync(join(root, "src/simulator/coverage-allowlist.json"), "utf8")
) as CoverageAllowlist

const report = buildReport(extract, results, allowlist)
if (jsonOut) {
  writeFileSync(
    jsonOut,
    JSON.stringify({ report, extract, probe: results }, null, 2)
  )
}
console.log(formatReport(report))
rmSync(tmp, { recursive: true, force: true })
process.exit(report.ok ? 0 : 1)
