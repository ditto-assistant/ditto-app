import type { NodeControl } from "@/api/recipes"

// A decision's branches read its answer as "<outputKey>.<field>". When the
// person renames a field or the output key, everything that names the answer by
// that path has to follow, or the workflow can't be saved until each one is
// typed again. Free text (a goal, a script) is left as the person wrote it.

interface AnswerReader {
  condition: { key: string }
  inputMapping: string
  control: NodeControl | null
}

interface AnswerGraph {
  steps: AnswerReader[]
  edges: { from: string; guard: { key: string } }[]
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Changes `graph` in place: every path `from` (or `from.…`) becomes `to`.
 * `ownBranchesOf` limits it to the branches leaving that step, for when
 * another step saves its result under the same name and may be the one meant.
 */
export function renameAnswer(
  graph: AnswerGraph,
  from: string,
  to: string,
  ownBranchesOf?: string
): void {
  if (!from || !to || from === to) return
  const renamed = (path: string): string => {
    const p = path.trim()
    return p === from || p.startsWith(`${from}.`)
      ? to + p.slice(from.length)
      : path
  }
  for (const e of graph.edges)
    if (!ownBranchesOf || e.from === ownBranchesOf)
      e.guard.key = renamed(e.guard.key)
  if (ownBranchesOf) return
  // The mapping is edited as JSON text, so only its string values change and
  // half-typed JSON stays as it is. A string before a colon is a local name.
  const mapped = new RegExp(`"${escapeRe(from)}(\\.[^"]*)?"(?!\\s*:)`, "g")
  for (const s of graph.steps) {
    s.condition.key = renamed(s.condition.key)
    s.inputMapping = s.inputMapping.replace(
      mapped,
      (_, rest: string | undefined) => `"${to}${rest ?? ""}"`
    )
    if (!s.control) continue
    if (s.control.sourceKey) s.control.sourceKey = renamed(s.control.sourceKey)
    const map = s.control.inputMap
    if (map) for (const name of Object.keys(map)) map[name] = renamed(map[name])
  }
}
