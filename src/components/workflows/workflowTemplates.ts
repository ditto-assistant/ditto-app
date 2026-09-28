import type { AutomationWriteSpec } from "@/api/automations"
import type { RecipeWriteSpec } from "@/api/recipes"
import {
  RECIPE_TEMPLATES,
  UNATTENDED_GOAL,
} from "@/components/recipes/recipeTemplates"

// One-step ("simple") workflow templates. These live here, next to their only
// consumer, rather than in AutomationForm: they are gallery content, not form
// internals. `apply` is a portable subset of the automation form state — its
// keys are all FormState keys, applied verbatim.
export interface SimpleWorkflowTemplate {
  label: string
  apply: {
    name: string
    description?: string
    cronExpr?: string
    executionMode?: "agentic" | "script"
    goal?: string
    script?: string
    // Always explicit: an empty allowedTools means EVERY connected tool, which
    // sends every schema on every turn. A script that calls a gated tool
    // (read_links) pre-authorizes it here, or the backend refuses to save it.
    allowedTools: string[]
    autoApproveTools?: string[]
  }
}
export const SIMPLE_WORKFLOW_TEMPLATES: SimpleWorkflowTemplate[] = [
  {
    label: "Daily memory digest",
    apply: {
      name: "Daily memory digest",
      description: "Summarize yesterday's memories every morning",
      cronExpr: "0 8 * * *",
      goal: `Call search_memories with broad queries — for example ["work", "plans", "people", "ideas", "decisions"] — and since: "yesterday", which covers all of yesterday plus this morning so far. Put the time window only in since, never in the queries. Always pass queries; never call it with only a time window. Write a concise digest of the key themes and takeaways (if nothing turned up, say so in one line), then save it with save_artifact under digests/ named with today's date.${UNATTENDED_GOAL}`,
      allowedTools: ["search_memories", "save_artifact"],
    },
  },
  {
    // Not "Weekly review": the Personal multi-step template already has that
    // name, and two identical labels in one gallery read as a duplicate.
    label: "Weekly recap",
    apply: {
      name: "Weekly recap",
      description: "A summary of the past week every Monday",
      cronExpr: "0 9 * * 1",
      goal: `Call search_memories with broad queries — for example ["work", "projects", "people", "open threads", "decisions"] — with since: "last week" and until: "last week", which is exactly last Monday through Sunday. Put the time window only in since/until, never in the queries. Always pass queries. Produce a reflective weekly review: what I worked on, recurring themes, and open threads. Save it with save_memory.${UNATTENDED_GOAL}`,
      allowedTools: ["search_memories", "save_memory"],
    },
  },
  {
    // Script showcase: threshold + early return — the run is free and only
    // produces output when the data clears the bar the code defines.
    label: "Topic watch",
    apply: {
      name: "Topic watch",
      description: "Save a briefing only when enough fresh coverage appears",
      cronExpr: "0 9 * * *",
      executionMode: "script",
      allowedTools: ["search_web", "read_links", "save_artifact"],
      autoApproveTools: ["read_links"],
      script: `// Change TOPIC to what you want to watch.
const TOPIC = "AI agents"
// Search, dedupe in code, and only save when coverage clears a threshold.
// search_web returns { queries: [{ query, results: [{ url, title, … }] }] }.
const found = tools.search_web({ queries: [TOPIC + " news today"] })
const seen = {}
const fresh = []
for (const q of (found && found.queries) || [])
  for (const r of q.results || [])
    if (r && r.url && !seen[r.url]) fresh.push((seen[r.url] = r))
if (fresh.length < 3) return "Only " + fresh.length + " items — below threshold, nothing saved."

// read_links returns { results: [{ url, content }] }.
const read = tools.read_links({ urls: fresh.slice(0, 5).map((r) => r.url) })
let body = "# Topic watch: " + TOPIC + " (" + fresh.length + " items)\\n"
for (const p of (read && read.results) || []) {
  const title = (seen[p.url] && seen[p.url].title) || p.url
  body += "\\n## [" + title + "](" + p.url + ")\\n\\n" + String(p.content || "").slice(0, 600) + "\\n"
}
tools.save_artifact({
  path: "watch/topic-" + new Date().toISOString().slice(0, 10) + ".md",
  content: body,
})
return "Saved " + fresh.length + " items"`,
    },
  },
  {
    // Script showcase: pure computation — counts per query bucket, a markdown
    // table built in a loop, zero model cost.
    label: "Memory activity report",
    apply: {
      name: "Memory activity report",
      description: "A weekly scoreboard of what your memory is filling up with",
      cronExpr: "0 8 * * 1",
      executionMode: "script",
      allowedTools: ["search_memories", "save_artifact"],
      script: `// Count matches per area and render a scoreboard — all in code.
// Runs Monday morning, so it reports last week: since and until both
// "last week" is exactly last Monday through Sunday. The window lives in
// since/until, not the query text — words like "this week" only steer
// relevance, they never bound the search.
const WINDOW = { since: "last week", until: "last week" }
const areas = {
  work: ["work notes", "meetings"],
  ideas: ["ideas I noted"],
  personal: ["personal notes"],
}
const counts = {}
let total = 0
for (const name of Object.keys(areas)) {
  // search_memories returns { memories: [...] }, not a bare array.
  const found = tools.search_memories({ queries: areas[name], since: WINDOW.since, until: WINDOW.until, limit: 50 })
  counts[name] = found && Array.isArray(found.memories) ? found.memories.length : 0
  total += counts[name]
}
if (total === 0) return "No memory activity last week."

const ranked = Object.keys(counts).sort((a, b) => counts[b] - counts[a])
let body = "# Memory activity last week (" + total + " matches)\\n\\n| Area | Matches |\\n| --- | --- |\\n"
for (const name of ranked) body += "| " + name + " | " + counts[name] + " |\\n"
body += "\\nBusiest area: **" + ranked[0] + "**\\n"
tools.save_artifact({
  path: "reports/memory-activity-" + new Date().toISOString().slice(0, 10) + ".md",
  content: body,
})
return "Busiest area: " + ranked[0] + " (" + counts[ranked[0]] + " of " + total + ")"`,
    },
  },
]

/**
 * The single home for every workflow starter template — one-step "quick jobs"
 * (a goal or a Code Mode script on a schedule) and multi-step graph workflows —
 * so the create flow presents them all in one gallery. A `simple` template seeds
 * the one-step editor; a `graph` template opens the step canvas pre-built.
 */
export type WorkflowTemplate = {
  id: string
  label: string
  description: string
  category: string
  steps: number
} & (
  | { kind: "simple"; spec: AutomationWriteSpec }
  | { kind: "graph"; spec: RecipeWriteSpec }
)

// A one-step template's fields → a minimal automation write spec the form seeds
// from (schedule defaults to a cron when the template carries one).
function simpleSpec(
  apply: (typeof SIMPLE_WORKFLOW_TEMPLATES)[number]["apply"]
): AutomationWriteSpec {
  return {
    name: apply.name,
    description: apply.description ?? "",
    triggerType: apply.cronExpr ? "cron" : "once",
    cronExpr: apply.cronExpr ?? "",
    executionMode: apply.executionMode ?? "agentic",
    goal: apply.goal ?? "",
    script: apply.script ?? "",
    allowedTools: apply.allowedTools,
    autoApproveTools: apply.autoApproveTools ?? [],
  }
}

export const WORKFLOW_TEMPLATES: WorkflowTemplate[] = [
  ...SIMPLE_WORKFLOW_TEMPLATES.map(
    (t): WorkflowTemplate => ({
      id: `simple-${t.label}`,
      label: t.label,
      description: t.apply.description ?? "",
      category: "Quick jobs",
      steps: 1,
      kind: "simple",
      spec: simpleSpec(t.apply),
    })
  ),
  ...RECIPE_TEMPLATES.map(
    (t): WorkflowTemplate => ({
      id: `graph-${t.label}`,
      label: t.label,
      description: t.description,
      category: t.category,
      steps: t.spec.steps.length,
      kind: "graph",
      spec: t.spec,
    })
  ),
]

// Categories in display order: quick jobs first (the simple default), then the
// richer multi-step sets.
export const WORKFLOW_TEMPLATE_CATEGORIES = (): string[] => {
  const seen = new Set<string>()
  const order: string[] = []
  for (const t of WORKFLOW_TEMPLATES)
    if (!seen.has(t.category)) {
      seen.add(t.category)
      order.push(t.category)
    }
  return order
}
