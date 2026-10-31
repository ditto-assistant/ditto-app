#!/usr/bin/env bun
/**
 * unv2-props — rename the `--v2-*` custom properties to `--app-*`
 * (DITTO-1756, the follow-up unv2.ts left out).
 *
 * The bare names collide with shadcn and brand-kit tokens that carry other
 * values (`--v2-accent` vs `--accent`), so the prefix is replaced rather than
 * dropped. `--app-` is used nowhere in the app's CSS, scripts or the brand kit.
 *
 *   bun scripts/codemods/unv2-props.ts --dry-run          # print the plan and checks
 *   bun scripts/codemods/unv2-props.ts --map props.json   # rewrite, keep the map
 *
 * Then prove the built CSS changed only in names with
 * scripts/codemods/unv2-props-diff.ts against a build made before the rename.
 *
 * Every `--v2-` occurrence in tracked text files is rewritten: declarations,
 * var() reads, Tailwind arbitrary properties, style props, setProperty calls,
 * style tests and harness probes, and prose such as "the --v2-* tokens".
 * docs/design/notification-catalog is included: its inventories copy source
 * class strings, and Tailwind scans them, so a stale `--v2-` there would keep
 * generating utilities. Left alone: the rest of docs/ and the unv2 codemods
 * themselves, which describe the old names.
 *
 * Aborts before writing when any target name already occurs, or when an
 * occurrence is not followed by a name, `*` or a closing quote (a name built
 * at runtime that a text rename could miss).
 */
import { execFileSync } from "node:child_process"
import { readFileSync, writeFileSync } from "node:fs"
import { resolve } from "node:path"

const ROOT = resolve(import.meta.dir, "../..")
const DRY_RUN = process.argv.includes("--dry-run")
const mapIndex = process.argv.indexOf("--map")
const MAP_FILE = mapIndex > 0 ? process.argv[mapIndex + 1] : undefined
if (mapIndex > 0 && (!MAP_FILE || MAP_FILE.startsWith("--"))) {
  console.error("usage: unv2-props.ts [--dry-run] [--map <props.json>]")
  process.exit(2)
}

const FROM = "--v2-"
const TO = "--app-"
const SKIP = [
  /^docs\/(?!design\/notification-catalog\/)/,
  /^scripts\/codemods\/unv2[\w-]*\.ts$/,
]
const TEXT = /\.(css|tsx?|mjs|js|json|html|md|swift|java|kt)$/

const files = execFileSync("git", ["ls-files"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((f) => f && TEXT.test(f) && !SKIP.some((re) => re.test(f)))

const occurrence = /(?<![\w-])--v2-/g
const named = /(?<![\w-])--v2-([\w-]*\w)/g
const target = /(?<![\w-])--app-[\w-]*\w/g

const names = new Set<string>()
const existing = new Map<string, string>()
const unsafe: string[] = []
const touched = new Map<string, string>()
let occurrences = 0
for (const f of files) {
  const text = readFileSync(resolve(ROOT, f), "utf8")
  for (const m of text.matchAll(target)) existing.set(m[0], f)
  if (!text.includes(FROM)) continue
  for (const m of text.matchAll(named)) names.add(m[0])
  for (const m of text.matchAll(occurrence)) {
    occurrences++
    const next = text[m.index + FROM.length] ?? ""
    if (!/[\w*"'`]/.test(next)) {
      const line = text.slice(0, m.index).split("\n").length
      unsafe.push(`${f}:${line}`)
    }
  }
  touched.set(f, text.replace(occurrence, TO))
}

const renames = Object.fromEntries(
  [...names].sort().map((n) => [n, TO + n.slice(FROM.length)])
)
const collisions = Object.values(renames)
  .filter((n) => existing.has(n))
  .map((n) => `${n} (already in ${existing.get(n)})`)

console.log(`files scanned: ${files.length}`)
console.log(`files to rewrite: ${touched.size}`)
console.log(`--v2- occurrences: ${occurrences}`)
console.log(`distinct --v2-* names: ${names.size}`)
console.log(`--app-* names already present: ${existing.size}`)
console.log(`collisions: ${collisions.length}`)
console.log(`occurrences not followed by a name: ${unsafe.length}`)
for (const c of collisions) console.log(`  collision ${c}`)
for (const u of unsafe) console.log(`  unsafe ${u}`)
if (collisions.length || unsafe.length) process.exit(1)

if (MAP_FILE) writeFileSync(MAP_FILE, JSON.stringify(renames, null, 2) + "\n")
if (DRY_RUN) process.exit(0)
for (const [f, text] of touched) writeFileSync(resolve(ROOT, f), text)
console.log(`rewrote ${touched.size} files`)
