#!/usr/bin/env bun
/**
 * Custom lint: solid-query Suspense-guard safety.
 *
 * Why this exists (read `ditto-app/CLAUDE.md` → "Solid Query"): reading a
 * query's `.data` (or a derived accessor over it) in a render-tracking scope
 * while the query is `pending` SUSPENDS the nearest `<Suspense>`. Because we use
 * `PersistQueryClientProvider`, a query rehydrated from cache or just re-keyed is
 * `status:"pending"` with `fetchStatus:"idle"` — so `isLoading` is FALSE while
 * `.data` is still `undefined`. Guarding with `isLoading` alone therefore leaks
 * that idle-pending case straight to the boundary. When the nearest boundary is
 * the app-wide `AppSkeleton` (FullApp.tsx), the WHOLE shell remounts —
 * `#main-content` is torn down, losing scroll AND input focus. This was the
 * #1845 remount cascade, and it is subtle + intermittent (only a cold read
 * suspends), so it keeps getting reintroduced. This linter makes it a CI error.
 *
 * What it flags (AST, low false-positive):
 *   RULE isLoading-only-guard — a `.data` read guarded by `X.isLoading` where the
 *   SAME `X` is not also guarded by `X.isPending` in that condition. The fix is
 *   ALWAYS to add `isPending` (`X.isPending` or `X.isLoading || X.isPending`).
 *
 * Forms detected:
 *   X.isLoading ? fallback : X.data...            // classic
 *   !X.isLoading ? X.data... : fallback           // inverted ternary
 *   !X.isLoading && X.data...                      // guarded &&
 *   X.isLoading || X.isPending ? ...              // OK (has isPending) — not flagged
 *
 * Escape hatch: put `// suspense-lint-ok` on (or on the line above) the read when
 * you have proven the query is never pending (e.g. `initialData`/`placeholderData`
 * makes it defined from first render). Prefer fixing over suppressing.
 *
 * Usage: bun scripts/lint-suspense-guards.ts   (exit 1 on any finding)
 */
import { Glob } from "bun"
import ts from "typescript"

type Finding = {
  file: string
  line: number
  col: number
  query: string
  snippet: string
}

const ROOT = new URL("..", import.meta.url).pathname
const IGNORE_DIRECTIVE = "suspense-lint-ok"

// Collect every `X.isLoading` / `X.isPending` / `X.data` property-access base id
// referenced anywhere inside a node, so we can reason about a guard condition.
function membersReferenced(node: ts.Node): {
  isLoading: Set<string>
  isPending: Set<string>
  data: Set<string>
} {
  const isLoading = new Set<string>()
  const isPending = new Set<string>()
  const data = new Set<string>()
  const visit = (n: ts.Node) => {
    if (ts.isPropertyAccessExpression(n) && ts.isIdentifier(n.expression)) {
      const base = n.expression.text
      if (n.name.text === "isLoading") isLoading.add(base)
      else if (n.name.text === "isPending") isPending.add(base)
      else if (n.name.text === "data") data.add(base)
    }
    ts.forEachChild(n, visit)
  }
  visit(node)
  return { isLoading, isPending, data }
}

function lineHasIgnore(
  source: string,
  lines: string[],
  lineIdx: number
): boolean {
  const cur = lines[lineIdx] ?? ""
  const prev = lines[lineIdx - 1] ?? ""
  return cur.includes(IGNORE_DIRECTIVE) || prev.includes(IGNORE_DIRECTIVE)
}

function scanFile(file: string, source: string): Finding[] {
  const findings: Finding[] = []
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  )
  const lines = source.split("\n")

  const report = (node: ts.Node, query: string) => {
    const { line, character } = sf.getLineAndCharacterOfPosition(
      node.getStart(sf)
    )
    if (lineHasIgnore(source, lines, line)) return
    findings.push({
      file,
      line: line + 1,
      col: character + 1,
      query,
      snippet: (lines[line] ?? "").trim().slice(0, 120),
    })
  }

  // For a guard `condition`, the branch reached when the query is NOT loading.
  // Flag if: condition references X.isLoading, does NOT reference X.isPending,
  // and the not-loading branch reads X.data.
  const checkGuard = (
    condition: ts.Expression,
    loadingBranch: ts.Node | null,
    notLoadingBranch: ts.Node,
    anchor: ts.Node
  ) => {
    const cond = membersReferenced(condition)
    for (const q of cond.isLoading) {
      if (cond.isPending.has(q)) continue // properly guarded
      const branchData = membersReferenced(notLoadingBranch).data
      if (branchData.has(q)) report(anchor, q)
    }
    void loadingBranch
  }

  const visit = (node: ts.Node) => {
    // X.isLoading ? A : B   →  when-false branch is the not-loading read.
    if (ts.isConditionalExpression(node)) {
      const cond = membersReferenced(node.condition)
      // Standard: `X.isLoading ? fallback : X.data`
      checkGuard(node.condition, node.whenTrue, node.whenFalse, node)
      // Inverted: `!X.isLoading ? X.data : fallback` — the isLoading base still
      // appears in the condition; the not-loading read is now whenTrue.
      if (
        ts.isPrefixUnaryExpression(node.condition) &&
        node.condition.operator === ts.SyntaxKind.ExclamationToken
      ) {
        for (const q of cond.isLoading) {
          if (cond.isPending.has(q)) continue
          if (membersReferenced(node.whenTrue).data.has(q)) report(node, q)
        }
      }
    }
    // `!X.isLoading && X.data...`  (guarded &&)
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      const cond = membersReferenced(node.left)
      for (const q of cond.isLoading) {
        if (cond.isPending.has(q)) continue
        if (membersReferenced(node.right).data.has(q)) report(node, q)
      }
    }
    ts.forEachChild(node, visit)
  }
  visit(sf)
  return findings
}

// Baseline: a snapshot of the isLoading-only guards that PRE-EXIST this rule.
// Keyed by `file :: trimmed-code-line` (stable across line-number shifts) so the
// linter fails ONLY on NEW occurrences — which is the whole point: stop LESS
// CAPABLE AGENTS from reintroducing the #1845 remount, without forcing a
// same-PR refactor of every legacy call site. Shrink the baseline over time.
const BASELINE_PATH = ROOT + "scripts/suspense-guards-baseline.json"
const keyOf = (f: Finding) => `${f.file} :: ${f.snippet}`

const glob = new Glob("src/**/*.{ts,tsx}")
const findings: Finding[] = []
let scanned = 0
for await (const rel of glob.scan(ROOT)) {
  if (/\.(test|spec|stories)\.[tj]sx?$/.test(rel)) continue
  if (rel.includes("/simulator/")) continue // simulator mocks, not shipped shell
  const abs = ROOT + rel
  const source = await Bun.file(abs).text()
  // Fast reject: only parse files that mention both a loading flag and a data read.
  if (!source.includes(".isLoading") || !source.includes(".data")) continue
  scanned++
  findings.push(...scanFile(rel, source))
}

const updateBaseline = process.argv.includes("--update-baseline")
if (updateBaseline) {
  const baseline = [...new Set(findings.map(keyOf))].sort()
  await Bun.write(BASELINE_PATH, JSON.stringify(baseline, null, 2) + "\n")
  console.log(
    `✓ suspense-guards: wrote baseline of ${baseline.length} accepted occurrence(s) → scripts/suspense-guards-baseline.json`
  )
  process.exit(0)
}

let baseline = new Set<string>()
try {
  baseline = new Set(
    JSON.parse(await Bun.file(BASELINE_PATH).text()) as string[]
  )
} catch {
  // No baseline yet — treat all as new (first run) unless --update-baseline.
}

const fresh = findings.filter((f) => !baseline.has(keyOf(f)))
const stillPresent = new Set(findings.map(keyOf))
const goneFromBaseline = [...baseline].filter((k) => !stillPresent.has(k))

if (goneFromBaseline.length > 0) {
  console.log(
    `ℹ suspense-guards: ${goneFromBaseline.length} baselined occurrence(s) no longer present — ` +
      `run \`bun run lint:suspense --update-baseline\` to shrink the baseline.`
  )
}

if (fresh.length === 0) {
  console.log(
    `✓ suspense-guards: no NEW isLoading-only query guards ` +
      `(${scanned} files scanned, ${baseline.size} baselined).`
  )
  process.exit(0)
}

console.error(
  `\n✗ suspense-guards: ${fresh.length} NEW isLoading-only query guard(s).\n` +
    `  Guarding a query .data read with isLoading alone leaks the idle-pending case\n` +
    `  (PersistQueryClientProvider: status:"pending" + fetchStatus:"idle" → isLoading FALSE,\n` +
    `  .data still undefined). The read then SUSPENDS the nearest <Suspense>; if that is the\n` +
    `  app-wide AppSkeleton (FullApp.tsx), #main-content remounts and scroll + input focus are\n` +
    `  lost app-wide (the #1845 cascade). Fix: guard with isPending (or isLoading || isPending).\n` +
    `  See ditto-app/CLAUDE.md → "Solid Query".\n` +
    `  (If PROVABLY safe — placeholderData/initialData makes .data defined from first render —\n` +
    `   add \`// ${IGNORE_DIRECTIVE}\` on the read. Prefer fixing over suppressing.)\n`
)
for (const f of fresh) {
  console.error(
    `  ${f.file}:${f.line}:${f.col}  '${f.query}' guarded by isLoading (needs isPending)`
  )
  console.error(`      ${f.snippet}`)
}
console.error("")
process.exit(1)
