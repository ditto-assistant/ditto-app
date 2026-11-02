#!/usr/bin/env bun
/**
 * Proves the unv2 codemod orphaned no selector: compares the CSS of a build
 * made before the codemod with one made after, through the rename map the
 * codemod wrote with `--map`.
 *
 *   bun scripts/codemods/unv2-class-diff.ts <before/build> <after/build> <map.json>
 *
 * Checks, in order of strength:
 *   1. the class and @keyframes sets: after == map(before), with nothing
 *      orphaned (renamed in the source but missing from the CSS) and nothing
 *      new (for example a bare name that turned out to be a Tailwind utility);
 *   2. the stylesheet itself: every rule of map(before) appears in after the
 *      same number of times, so no declaration or cascade position was lost.
 * Exits non-zero when either check fails.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"

const [beforeDir, afterDir, mapFile] = process.argv.slice(2)
if (!beforeDir || !afterDir || !mapFile) {
  console.error(
    "usage: unv2-class-diff.ts <before/build> <after/build> <map.json>"
  )
  process.exit(2)
}
const renames: Record<string, string> = JSON.parse(
  readFileSync(mapFile, "utf8")
)

function cssOf(dir: string): string {
  const files: string[] = []
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name)
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith(".css")) files.push(p)
    }
  }
  walk(dir)
  return files
    .sort()
    .map((f) => readFileSync(f, "utf8"))
    .join("\n")
}

/** Strings, url() bodies and comments are blanked so only selectors and names count. */
const stripStrings = (css: string) =>
  css
    .replace(/url\([^)]*\)/g, "url()")
    .replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '""')
    .replace(/\/\*[\s\S]*?\*\//g, " ")

function names(css: string): Set<string> {
  const s = stripStrings(css)
  const out = new Set<string>()
  // A class can follow another (`.a.b`), so only a digit or `-` before the
  // dot rules it out (`1.5rem`); a word character does not.
  for (const m of s.matchAll(/(?<![\d-])\.(-?[A-Za-z_][\w-]*)/g)) out.add(m[1])
  for (const m of s.matchAll(/@keyframes\s+([\w-]+)/g)) out.add("@" + m[1])
  return out
}

const rename = (n: string) => {
  const at = n.startsWith("@")
  const bare = at ? n.slice(1) : n
  return (at ? "@" : "") + (renames[bare] ?? bare)
}

function applyMap(css: string): string {
  return css.replace(/(?<![\w-])v2-[\w-]*\w/g, (tok) => renames[tok] ?? tok)
}

/** Top-level rules, at-rule bodies included, as a multiset. */
function rules(css: string): Map<string, number> {
  const out = new Map<string, number>()
  let depth = 0
  let start = 0
  for (let i = 0; i < css.length; i++) {
    const c = css[i]
    // Braces inside strings and comments are not structure: skip past them.
    // Escaped characters (Tailwind's `.content-\\[\\'\\'\\]`) are never quotes.
    if (c === "\\") {
      i++
      continue
    }
    if (c === '"' || c === "'") {
      while (++i < css.length && css[i] !== c) if (css[i] === "\\") i++
      continue
    }
    if (c === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2)
      i = end < 0 ? css.length : end + 1
      continue
    }
    if (c === "{") depth++
    else if (c === "}" && --depth === 0) {
      const rule = css.slice(start, i + 1).trim()
      out.set(rule, (out.get(rule) ?? 0) + 1)
      start = i + 1
    } else if (c === ";" && depth === 0) {
      const rule = css.slice(start, i + 1).trim()
      out.set(rule, (out.get(rule) ?? 0) + 1)
      start = i + 1
    }
  }
  if (
    depth !== 0 ||
    css
      .slice(start)
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .trim()
  ) {
    console.error(`unbalanced CSS: depth ${depth} at end`)
    process.exit(1)
  }
  return out
}

const before = cssOf(beforeDir)
const after = cssOf(afterDir)
const beforeNames = names(before)
const afterNames = names(after)
const expected = new Set([...beforeNames].map(rename))

const orphaned = [...expected].filter((n) => !afterNames.has(n)).sort()
const unexpected = [...afterNames].filter((n) => !expected.has(n)).sort()
const leftoverV2 = [...afterNames].filter((n) => /^@?v2-/.test(n)).sort()
// A rename onto a name `main` already has merges two rules into one name. The
// mapped-before vs after comparison cannot see that: both sides merge alike.
const merged = [...beforeNames]
  .filter((n) => rename(n) !== n && beforeNames.has(rename(n)))
  .map((n) => `${n} -> ${rename(n)}`)
  .sort()
const renamedInBuild = [...beforeNames].filter((n) => rename(n) !== n).length

const beforeRules = rules(applyMap(before))
const afterRules = rules(after)
const missingRules: string[] = []
const extraRules: string[] = []
for (const [r, n] of beforeRules)
  if ((afterRules.get(r) ?? 0) < n) missingRules.push(r)
for (const [r, n] of afterRules)
  if ((beforeRules.get(r) ?? 0) < n) extraRules.push(r)

console.log(`CSS bytes: before ${before.length}, after ${after.length}`)
console.log(
  `classes+keyframes: before ${beforeNames.size}, after ${afterNames.size}, renamed ${renamedInBuild}`
)
console.log(`orphaned (expected after rename, absent): ${orphaned.length}`)
console.log(`unexpected (new in after): ${unexpected.length}`)
console.log(`v2- names left in built CSS: ${leftoverV2.length}`)
console.log(`renamed onto a name main already has: ${merged.length}`)
console.log(
  `top-level rules: before ${beforeRules.size} distinct, after ${afterRules.size} distinct`
)
console.log(
  `rules missing after rename: ${missingRules.length}, rules added: ${extraRules.length}`
)
const show = (label: string, xs: string[]) => {
  if (xs.length)
    console.log(
      `\n${label}:\n  ` +
        xs
          .slice(0, 40)
          .map((x) => x.slice(0, 200))
          .join("\n  ")
    )
}
show("orphaned", orphaned)
show("unexpected", unexpected)
show("v2- left", leftoverV2)
show("merged", merged)
show("missing rules", missingRules)
show("added rules", extraRules)
process.exit(
  orphaned.length ||
    unexpected.length ||
    leftoverV2.length ||
    merged.length ||
    missingRules.length ||
    extraRules.length
    ? 1
    : 0
)
