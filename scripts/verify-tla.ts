/**
 * Runs `tla` (tla-ts / TLC2) against every committed `src/**\/*.tla.ts` spec
 * (or the explicit spec paths passed on the CLI).
 *
 * Fails if any spec violates an invariant, throws a runtime error, or explores
 * zero distinct states.
 */

import { spawnSync } from "node:child_process"
import { readdirSync } from "node:fs"
import { join, relative, resolve } from "node:path"

const ROOT = resolve(import.meta.dirname, "..")
const TLA_BIN = join(ROOT, "node_modules", ".bin", "tla")

function collectSpecs(dir: string, out: string[]): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue
    const full = join(dir, entry.name)
    if (entry.isDirectory()) {
      collectSpecs(full, out)
    } else if (entry.isFile() && entry.name.endsWith(".tla.ts")) {
      out.push(full)
    }
  }
}

function parseSummary(output: string): {
  ok: boolean
  generated: number
  distinct: number
  depth: number
} {
  const ok = output.includes(
    "Model checking completed. No error has been found."
  )
  const statesMatch = output.match(
    /(\d+)\s+states generated,\s+(\d+)\s+distinct states found/
  )
  const depthMatch = output.match(
    /The depth of the complete state graph search is (\d+)\./
  )
  return {
    ok,
    generated: statesMatch ? Number(statesMatch[1]) : 0,
    distinct: statesMatch ? Number(statesMatch[2]) : 0,
    depth: depthMatch ? Number(depthMatch[1]) : 0,
  }
}

const cliArgs = process.argv.slice(2)
const specs: string[] = []
if (cliArgs.length > 0) {
  for (const arg of cliArgs) specs.push(resolve(ROOT, arg))
} else {
  collectSpecs(join(ROOT, "src"), specs)
  specs.sort()
}

if (specs.length === 0) {
  console.error("No *.tla.ts specs found under src/.")
  process.exit(1)
}

let failures = 0
for (const spec of specs) {
  const rel = relative(ROOT, spec)
  const result = spawnSync(TLA_BIN, [spec], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 10 * 1024 * 1024,
  })
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`
  const summary = parseSummary(output)
  const passed = result.status === 0 && summary.ok && summary.distinct > 0
  if (passed) {
    console.log(
      `PASS  ${rel}  (${summary.generated} generated, ${summary.distinct} distinct, depth ${summary.depth})`
    )
  } else {
    failures += 1
    console.error(
      `FAIL  ${rel}  (exit=${result.status}, distinct=${summary.distinct})`
    )
    console.error(output.trim())
  }
}

console.log(
  `\nTLA-ts verification complete: ${specs.length - failures}/${specs.length} specs passed.`
)
if (failures > 0) process.exit(1)
