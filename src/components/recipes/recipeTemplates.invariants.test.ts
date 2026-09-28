import { describe, expect, it } from "vitest"
import type { RecipeWriteSpec } from "@/api/recipes"
import { WORKFLOW_TEMPLATES } from "@/components/workflows/workflowTemplates"
import {
  buildGithubTemplates,
  buildPlatformTemplates,
  UNATTENDED_GOAL,
} from "./recipeTemplates"

// These mirror the backend's save-time rules (pkg/tooltier + the recipe script
// lint), so a template that the server would refuse, or that would stall on an
// approval nobody is watching, fails here instead of in a demo.

const GATED_BUILTINS = new Set([
  "delete_memory",
  "publish_memory",
  "unpublish_memory",
  "set_knowledge_graph_sharing",
  "execute_agent_job",
  "execute_agent_workflow",
  "approve_agent_workflow",
  "create_image",
  "edit_image",
  "read_links",
])
const UNGATED_BUILTINS = new Set([
  "search_memories",
  "search_subjects",
  "search_web",
  "save_memory",
  "save_artifact",
  "notify_me",
  "get_openrouter_credits",
])
const READ_VERBS = new Set([
  "list",
  "get",
  "search",
  "read",
  "fetch",
  "find",
  "query",
  "describe",
  "count",
  "view",
  "lookup",
])

function requiresApproval(name: string): boolean {
  if (UNGATED_BUILTINS.has(name)) return false
  if (GATED_BUILTINS.has(name) || name.startsWith("set_")) return true
  const local = name.includes("__")
    ? name.slice(name.lastIndexOf("__") + 2)
    : name
  return !READ_VERBS.has(local.split("_")[0].toLowerCase())
}

/** The tools a script calls: tools.x(…) and tools.call("x", …). */
function scriptToolCalls(script: string): string[] {
  const names = new Set<string>()
  for (const m of script.matchAll(/\btools\.call\(\s*"([^"]+)"/g))
    names.add(m[1])
  for (const m of script.matchAll(/\btools\.(\w+)\s*\(/g))
    if (m[1] !== "call") names.add(m[1])
  return [...names]
}

// Built-ins whose result is an envelope object ({ memories }, { queries },
// { results }), never a bare array — see the backend's automationexec tools.go.
const ENVELOPE_TOOLS =
  /\b(?:const|let)\s+(\w+)\s*=\s*tools\.(?:search_memories|fetch_memories|search_subjects|search_web|read_links)\(/g

/** Variables holding an envelope result that the script treats as an array. */
function envelopeAsArray(script: string): string[] {
  const bad: string[] = []
  for (const m of script.matchAll(ENVELOPE_TOOLS)) {
    const v = m[1]
    const asArray = new RegExp(
      `Array\\.isArray\\(${v}\\)|\\b${v}\\.(?:length|map|filter|forEach|slice)\\b|\\bof\\s+${v}\\b`
    )
    if (asArray.test(script)) bad.push(v)
  }
  return bad
}

// Workflow runs get no temporal query rewriting (only chat does), so a time
// phrase inside a search_memories query is embedded as words and never bounds
// the search. The window belongs in since/until.
const TIME_PHRASE =
  /\b(today|tonight|yesterday|tomorrow|(this|last|past|previous|next) (week|month|quarter|year|day)|recent(ly)?)\b|today's|yesterday's/i

/** The string literals inside each search_memories({ queries: [...] }). */
function memoryQueryLiterals(script: string): string[] {
  const out: string[] = []
  for (const m of script.matchAll(
    /tools\.search_memories\(\{\s*queries:\s*\[([^\]]*)\]/g
  ))
    for (const s of m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)) out.push(s[1])
  return out
}

// The shapes the backend's memtime resolver accepts (pkg/services/retrieval/
// memtime): named periods, rolling durations, and ISO dates.
const MEMTIME =
  /^(today|yesterday|(this|last|past|previous) (week|month|quarter|year|day)|\d+ ?(d|w|h|mo|y|days?|weeks?|hours?|months?|years?)( ago)?|\d{4}(-\d{2}(-\d{2})?)?)$/

/** Every literal since/until value a script passes. */
function windowLiterals(script: string): string[] {
  return [...script.matchAll(/\b(?:since|until):\s*"([^"]*)"/g)].map(
    (m) => m[1]
  )
}

const PLACEHOLDER =
  /<(your|owner|repo|competitor|feature|company|market|key |a topic|keyword|another|start-date)|&lt;/i

const GITHUB_CATALOG = [
  "search_pull_requests",
  "search_issues",
  "list_notifications",
  "create_issue",
].map((name) => ({ name: `github__${name}`, group: "mcp" }))
const ADMIN_CATALOG = [
  { name: "get_openrouter_credits", group: "built-in" },
  { name: "notify_me", group: "built-in" },
]

type AnyStep = {
  name?: string
  kind?: string
  goal?: string
  script?: string
  allowedTools?: string[]
  autoApproveTools?: string[]
  control?: unknown
}

const specs: {
  label: string
  spec: RecipeWriteSpec | null
  steps: AnyStep[]
}[] = [
  ...WORKFLOW_TEMPLATES.map((t) =>
    t.kind === "graph"
      ? { label: t.label, spec: t.spec, steps: t.spec.steps as AnyStep[] }
      : {
          label: t.label,
          spec: null,
          steps: [
            {
              name: t.spec.name,
              kind: t.spec.executionMode,
              goal: t.spec.goal,
              script: t.spec.script,
              allowedTools: t.spec.allowedTools,
              autoApproveTools: t.spec.autoApproveTools,
            },
          ],
        }
  ),
  ...[
    ...buildGithubTemplates(GITHUB_CATALOG),
    ...buildPlatformTemplates(ADMIN_CATALOG),
  ].map((t) => ({
    label: t.label,
    spec: t.spec,
    steps: t.spec.steps as AnyStep[],
  })),
]

describe("workflow template invariants", () => {
  it("covers the conditional template sets too", () => {
    expect(buildGithubTemplates(GITHUB_CATALOG).length).toBeGreaterThan(0)
    expect(buildPlatformTemplates(ADMIN_CATALOG)).toHaveLength(1)
  })

  it("gives every template a unique label", () => {
    const labels = WORKFLOW_TEMPLATES.map((t) => t.label)
    expect(new Set(labels).size).toBe(labels.length)
  })

  for (const { label, spec, steps } of specs) {
    describe(label, () => {
      it("names a minimal tool list on every agentic step", () => {
        for (const st of steps.filter((s) => s.kind === "agentic"))
          expect(st.allowedTools ?? [], st.name).not.toHaveLength(0)
      })

      it("pre-authorizes every gated tool a script calls", () => {
        for (const st of steps.filter((s) => s.kind === "script")) {
          const calls = scriptToolCalls(st.script ?? "")
          for (const name of calls.filter(requiresApproval))
            expect(st.autoApproveTools ?? [], `${st.name}: ${name}`).toContain(
              name
            )
          if ((st.allowedTools ?? []).length > 0)
            for (const name of calls)
              expect(st.allowedTools, `${st.name}: ${name}`).toContain(name)
        }
      })

      it("keeps pre-authorized tools inside the allowed set", () => {
        for (const st of steps) {
          if ((st.allowedTools ?? []).length === 0) continue
          for (const name of st.autoApproveTools ?? [])
            expect(st.allowedTools, `${st.name}: ${name}`).toContain(name)
        }
      })

      it("reads built-in tool results by their envelope shape", () => {
        for (const st of steps)
          expect(envelopeAsArray(st.script ?? ""), st.name).toEqual([])
      })

      it("bounds memory searches with since/until, not query words", () => {
        for (const st of steps) {
          const script = st.script ?? ""
          for (const q of memoryQueryLiterals(script))
            expect(q, st.name).not.toMatch(TIME_PHRASE)
          for (const w of windowLiterals(script))
            expect(w, st.name).toMatch(MEMTIME)
        }
      })

      it("tells every AI step it runs unattended", () => {
        for (const st of steps) {
          if (st.kind === "agentic")
            expect(st.goal ?? "", st.name).toContain(UNATTENDED_GOAL)
          const sub = (st.control as { subGoal?: string } | null)?.subGoal
          if (sub) expect(sub, st.name).toContain(UNATTENDED_GOAL)
        }
      })

      it("ships no literal placeholders", () => {
        for (const st of steps) {
          expect(st.goal ?? "", st.name).not.toMatch(PLACEHOLDER)
          expect(st.script ?? "", st.name).not.toMatch(PLACEHOLDER)
          expect(JSON.stringify(st.control ?? null), st.name).not.toMatch(
            PLACEHOLDER
          )
        }
      })

      it("declares every input it reads", () => {
        const declared = new Set((spec?.inputSchema ?? []).map((p) => p.name))
        for (const st of steps) {
          const text = `${st.goal ?? ""}\n${st.script ?? ""}`
          for (const m of text.matchAll(/\binputs\.(\w+)/g))
            expect(declared, `${st.name}: inputs.${m[1]}`).toContain(m[1])
        }
      })
    })
  }
})
