#!/usr/bin/env bun
/**
 * Proves the unv2-props rename changed the built CSS in names only: compares
 * the CSS of a build made before scripts/codemods/unv2-props.ts with one made
 * after, through the rename map it wrote with `--map`.
 *
 *   bun scripts/codemods/unv2-props-diff.ts <before/build> <after/build> <map.json> \
 *     [--reviewed scripts/codemods/unv2-props-reviewed.txt]
 *
 * Checks, in order of strength:
 *   1. the custom-property sets: after == map(before), no `--v2-*` left, and
 *      no rename onto a name the before build already had (a merge);
 *   2. the stylesheets themselves: each CSS file of the before build, with
 *      every mapped name substituted, is byte-identical to the after build's
 *      file of the same name (content hashes stripped from file names);
 *   3. where it is not, the two files hold the same leaf rules (whitespace
 *      just inside parentheses ignored, and counted), and no two
 *      rules that swapped places declare an overlapping property. Tailwind
 *      sorts arbitrary utilities by their text, so `[var(--app-x)]` lands
 *      elsewhere than `[var(--v2-x)]` did; order alone is harmless unless it
 *      changes which of two competing declarations wins, and that needs an
 *      element carrying both classes: a swapped pair whose classes never
 *      share a source file passes, one that does fails for a manual look
 *      unless `--reviewed <file>` lists it. docs/ is not scanned: its
 *      inventories hold many components' markup in one file.
 *      Run it from the repository root of the after tree.
 * Exits non-zero when either check fails.
 */
import { execFileSync } from "node:child_process"
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"

const [beforeDir, afterDir, mapFile] = process.argv.slice(2)
const reviewedIndex = process.argv.indexOf("--reviewed")
const reviewedFile =
  reviewedIndex > 0 ? process.argv[reviewedIndex + 1] : undefined
if (
  !beforeDir ||
  !afterDir ||
  !mapFile ||
  (reviewedIndex > 0 && (!reviewedFile || reviewedFile.startsWith("--")))
) {
  console.error(
    "usage: unv2-props-diff.ts <before/build> <after/build> <map.json> [--reviewed <file>]"
  )
  process.exit(2)
}
const renames: Record<string, string> = JSON.parse(
  readFileSync(mapFile, "utf8")
)

/** CSS files keyed by path with Vite's `-<hash>` suffix removed. */
function cssOf(dir: string): Map<string, string> {
  const out = new Map<string, string>()
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith(".css")) {
        const key = relative(dir, p).replace(/-[\w-]{8}\.css$/, ".css")
        if (out.has(key)) {
          console.error(`two CSS files share the name ${key}`)
          process.exit(1)
        }
        out.set(key, readFileSync(p, "utf8"))
      }
    }
  }
  walk(dir)
  return out
}

const property = /(?<![\w-])--[A-Za-z][\w-]*/g
const names = (files: Map<string, string>) => {
  const out = new Set<string>()
  for (const css of files.values())
    for (const m of css.matchAll(property)) out.add(m[0])
  return out
}
const applyMap = (css: string) =>
  css.replace(/(?<![\w-])--v2-[\w-]*\w/g, (tok) => renames[tok] ?? tok)

const before = cssOf(beforeDir)
const after = cssOf(afterDir)
const beforeNames = names(before)
const afterNames = names(after)
const rename = (n: string) => renames[n] ?? n
const expected = new Set([...beforeNames].map(rename))

const orphaned = [...expected].filter((n) => !afterNames.has(n)).sort()
const unexpected = [...afterNames].filter((n) => !expected.has(n)).sort()
const leftoverV2 = [...afterNames].filter((n) => n.startsWith("--v2-")).sort()
const merged = [...beforeNames]
  .filter((n) => rename(n) !== n && beforeNames.has(rename(n)))
  .map((n) => `${n} -> ${rename(n)}`)
const renamedInBuild = [...beforeNames].filter((n) => rename(n) !== n).length

/** Leaf style rules in order, each keyed by its at-rule context. */
function leafRules(css: string): string[] {
  const out: string[] = []
  const walk = (text: string, context: string) => {
    let depth = 0
    let start = 0
    let open = -1
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      // Escaped characters (Tailwind's `.content-\\[\\'\\'\\]`) are never
      // quotes or braces; braces in strings and comments are not structure.
      if (c === "\\") {
        i++
        continue
      }
      if (c === '"' || c === "'") {
        while (++i < text.length && text[i] !== c) if (text[i] === "\\") i++
        continue
      }
      if (c === "/" && text[i + 1] === "*") {
        const end = text.indexOf("*/", i + 2)
        i = end < 0 ? text.length : end + 1
        continue
      }
      if (c === "{" && depth++ === 0) open = i
      else if (c === "}" && --depth === 0) {
        const prelude = text.slice(start, open).trim()
        const body = text.slice(open + 1, i)
        if (
          /^@(media|supports|layer|container|scope|starting-style)\b/.test(
            prelude
          )
        )
          walk(body, `${context}${prelude} > `)
        else out.push(`${context}${prelude}{${body}}`)
        start = i + 1
      } else if (c === ";" && depth === 0) {
        out.push(context + text.slice(start, i + 1).trim())
        start = i + 1
      }
    }
    if (depth !== 0) {
      console.error(`unbalanced CSS: depth ${depth} at end`)
      process.exit(1)
    }
  }
  walk(css, "")
  return out
}

/** Property names a leaf rule declares (top-level declarations only). */
function properties(rule: string): string[] {
  const body = rule.slice(rule.indexOf("{") + 1, -1)
  return [...body.matchAll(/(?:^|;)\s*([-\w]+)\s*:/g)].map((m) => m[1])
}
/** Same property, or a shorthand and one of its longhands (border, border-color). */
const overlaps = (a: string[], b: string[]) =>
  a.some((x) =>
    b.some((y) => x === y || x.startsWith(y + "-") || y.startsWith(x + "-"))
  )

/**
 * Compares one file whose bytes differ after mapping. The same rules in a new
 * order are harmless unless two rules that swapped places declare an
 * overlapping property: only then can the cascade pick a different winner.
 */
function compareRules(key: string, mapped: string, other: string) {
  // Whitespace just inside parentheses is insignificant, and the formatter
  // rewraps a longer line as `color-mix(\n  in oklch, ...\n)`.
  const tidy = (r: string) => r.replace(/\(\s+/g, "(").replace(/\s+\)/g, ")")
  const rawB = leafRules(mapped)
  const rawA = leafRules(other)
  const b = rawB.map(tidy)
  const a = rawA.map(tidy)
  const rawCount = new Set(rawB)
  whitespaceOnly += rawA.filter((r) => !rawCount.has(r)).length
  const count = (xs: string[]) => {
    const m = new Map<string, number>()
    for (const x of xs) m.set(x, (m.get(x) ?? 0) + 1)
    return m
  }
  const bc = count(b)
  const ac = count(a)
  const missing = [...bc].filter(([r, n]) => (ac.get(r) ?? 0) < n)
  const added = [...ac].filter(([r, n]) => (bc.get(r) ?? 0) < n)
  if (missing.length || added.length) {
    changedFiles.push(
      `${key}: ${missing.length} rules missing, ${added.length} added` +
        [...missing, ...added]
          .slice(0, 10)
          .map(([r]) => `\n    ${r.slice(0, 200)}`)
          .join("")
    )
    return
  }
  // Number each occurrence so duplicates keep their identity across builds.
  const seen = new Map<string, number>()
  const id = (r: string) => {
    const n = seen.get(r) ?? 0
    seen.set(r, n + 1)
    return `${n}\u0000${r}`
  }
  const beforeIds = b.map(id)
  seen.clear()
  const afterPos = new Map(a.map((r, i) => [id(r), i]))
  const order = beforeIds.map((r) => afterPos.get(r)!)
  const moved: number[] = []
  for (let i = 0; i < order.length; i++) if (i !== order[i]) moved.push(i)
  const movedSet = new Set(moved)
  const props = b.map(properties)
  const conflicts: string[] = []
  for (const i of moved) {
    const pi = props[i]
    for (let j = 0; j < order.length; j++) {
      if (j === i || j < i === order[j] < order[i]) continue
      if (j < i && movedSet.has(j)) continue // each pair once
      if (overlaps(pi, props[j])) {
        pairs.push([b[i], b[j]])
        conflicts.push(b[i])
      }
    }
  }
  reordered.push(
    `${key}: ${b.length} rules, ${moved.length} moved, ${conflicts.length} swapped pairs with overlapping properties`
  )
}

const missingFiles = [...before.keys()].filter((k) => !after.has(k)).sort()
const extraFiles = [...after.keys()].filter((k) => !before.has(k)).sort()
const changedFiles: string[] = []
const reordered: string[] = []
const pairs: [string, string][] = []
let bytesBefore = 0
let bytesAfter = 0
let identical = 0
let whitespaceOnly = 0
for (const [key, css] of before) {
  bytesBefore += css.length
  const other = after.get(key)
  if (other === undefined) continue
  bytesAfter += other.length
  const mapped = applyMap(css)
  if (mapped === other) identical++
  else compareRules(key, mapped, other)
}

/**
 * A swapped pair can only change the cascade on an element that carries both
 * rules' classes. Tailwind generated these from class strings in the source,
 * so a pair whose two classes never appear in the same source file cannot
 * meet through static markup. Pairs that do share a file fail the check and
 * need a look at the element.
 */
const classOf = (rule: string) => {
  const selector = rule.split(" > ").at(-1)!
  // CSS escapes: a hex code point with an optional space (`\32 xl` for a
  // leading digit), or any single escaped character (`\[`, `\:`).
  const m = selector.match(/^\.((?:\\[0-9a-fA-F]{1,6}\s?|\\.|[\w-])+)/)
  return m
    ? m[1].replace(/\\([0-9a-fA-F]{1,6})\s?|\\(.)/g, (_, hex, ch) =>
        hex ? String.fromCodePoint(parseInt(hex, 16)) : ch
      )
    : undefined
}
const sources = execFileSync("git", ["ls-files", "src", "index.html"], {
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => /\.(tsx?|jsx?|html|json)$/.test(f))
  .map((f) => readFileSync(f, "utf8"))
// Pairs that share a file but were checked by hand to sit on different
// elements: `<a> <-> <b>  # reason`, one per line.
const reviewed = new Set(
  reviewedFile
    ? readFileSync(reviewedFile, "utf8")
        .split("\n")
        .map((l) => l.replace(/#.*/, "").trim())
        .filter(Boolean)
    : []
)
const pairKeys = new Set<string>()
const reviewedShared: string[] = []
const sharedFile: string[] = []
const unclassed: string[] = []
for (const [x, y] of pairs) {
  const cx = classOf(x)
  const cy = classOf(y)
  if (!cx || !cy) {
    unclassed.push(`${x.slice(0, 100)} <-> ${y.slice(0, 100)}`)
    continue
  }
  const k = [cx, cy].sort().join(" <-> ")
  if (pairKeys.has(k)) continue
  pairKeys.add(k)
  if (cx === cy || sources.some((t) => t.includes(cx) && t.includes(cy)))
    (reviewed.has(k) ? reviewedShared : sharedFile).push(k)
}
changedFiles.push(
  ...sharedFile.map((k) => `swapped classes share a file: ${k}`)
)
changedFiles.push(...unclassed.map((k) => `swapped rule without a class: ${k}`))

console.log(
  `CSS files: before ${before.size}, after ${after.size}; bytes before ${bytesBefore}, after ${bytesAfter}`
)
console.log(
  `custom properties: before ${beforeNames.size}, after ${afterNames.size}, renamed ${renamedInBuild}`
)
console.log(`orphaned (expected after rename, absent): ${orphaned.length}`)
console.log(`unexpected (new in after): ${unexpected.length}`)
console.log(`--v2- names left in built CSS: ${leftoverV2.length}`)
console.log(`renamed onto a name the before build had: ${merged.length}`)
console.log(
  `files missing: ${missingFiles.length}, added: ${extraFiles.length}, byte-identical after mapping: ${identical}, same rules reordered: ${reordered.length}, differing beyond names: ${changedFiles.length}`
)
for (const r of reordered) console.log(`  reordered ${r}`)
console.log(
  `swapped same-property class pairs: ${pairKeys.size}, sharing a source file: ${sharedFile.length + reviewedShared.length} (${reviewedShared.length} reviewed), without a class selector: ${unclassed.length}`
)
console.log(
  `rules equal only once whitespace inside parentheses is ignored: ${whitespaceOnly}`
)
const show = (label: string, xs: string[]) => {
  if (xs.length) console.log(`\n${label}:\n  ` + xs.slice(0, 40).join("\n  "))
}
show("orphaned", orphaned)
show("unexpected", unexpected)
show("--v2- left", leftoverV2)
show("merged", merged)
show("missing files", missingFiles)
show("added files", extraFiles)
show("differing files", changedFiles)
process.exit(
  orphaned.length ||
    unexpected.length ||
    leftoverV2.length ||
    merged.length ||
    missingFiles.length ||
    extraFiles.length ||
    changedFiles.length
    ? 1
    : 0
)
