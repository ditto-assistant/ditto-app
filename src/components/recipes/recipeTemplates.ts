import type { RecipeWriteSpec } from "@/api/recipes"

// Domain-organized starter recipes. Every step uses only built-in, always-
// available tools (search_memories / search_subjects / save_memory / search_web /
// read_links / save_artifact / execute_agent_job) with their exact argument
// shapes, so a template runs out of the box — the user edits the queries/goals to
// their context.
//
// Two shapes of recipe live here:
//   1. Digest/report flows — ONE script gathers all context (search + read +
//      recall), one narrow agentic step reasons, ONE script persists the result.
//   2. End-to-end action flows — the same gather→reason pattern feeds a
//      Ditto Code job (execute_agent_job) that actually RUNS work in a repo
//      (upgrade deps, add tests, build a prototype, open a PR). That coding step
//      is gated, so it is an agentic step that parks for the user's approval
//      before it runs — the recipe's value is the precise, context-rich prompt
//      it assembles for it.
//
// Every template must run quickly and never fail on approval:
//   - every agentic step names a minimal allowedTools (empty means EVERY tool);
//   - a script step that calls a gated tool (read_links) pre-authorizes it in
//     autoApproveTools and lists every tool it calls in allowedTools;
//   - nothing ships a literal placeholder: what the user must supply is a
//     declared input (with a default where one makes sense).
// recipeTemplates.invariants.test.ts enforces all three.
//
// Invariant: never two script steps in a row. All up-front collection collapses
// into a single gatherStep (one goja run returning a named bucket per source),
// and the trailing writes collapse into a single saveAndRemember. A script step
// is only separate when an agentic step or a gated action sits next to it.
export interface RecipeTemplate {
  category: string
  label: string
  description: string
  spec: RecipeWriteSpec
}

// Small helpers to keep the specs readable.

// jsQuery turns a query template into a JS expression. `{name}` placeholders
// become the declared input `context.inputs.name`, so a template never ships a
// literal "<your topic>" into a real search — the user supplies it (or its
// default) when the workflow runs.
const jsQuery = (q: string): string => {
  const parts = q.split(/\{(\w+)\}/)
  const exprs: string[] = []
  parts.forEach((part, i) => {
    if (i % 2 === 1) exprs.push(`context.inputs.${part}`)
    else if (part) exprs.push(JSON.stringify(part))
  })
  return exprs.length ? exprs.join(" + ") : '""'
}
const jsQueries = (qs: string[]): string => `[${qs.map(jsQuery).join(", ")}]`

// Built-in tools return envelopes, not bare arrays (see the backend's
// automationexec tools.go): search_web → { queries: [{ query, results: [{ url,
// title, … }] }] }, read_links → { results: [{ url, content }] },
// search_memories / fetch_memories → { memories: [...] }. WEB_URLS collects the
// unique result URLs of a search_web call stored in `results` into `urls`.
const WEB_URLS =
  "const urls = []\nfor (const q of (results && results.queries) || []) for (const r of q.results || []) if (r && r.url && urls.indexOf(r.url) === -1) urls.push(r.url)"
const readPages = (limit: number) =>
  `urls.length ? (tools.read_links({ urls: urls.slice(0, ${limit}) }) || {}).results || [] : []`

// Every workflow runs unattended — on a schedule or in the background — so an
// agentic step that asks a question just ends the run with that question as its
// "result". Appended to every template's agentic goal.
export const UNATTENDED_GOAL =
  " This runs unattended: never ask me questions or wait for a reply — make reasonable assumptions, and if something is missing, say so briefly in the result."

// withUnattended appends UNATTENDED_GOAL to every agentic goal and fan-out
// sub-goal in a set of templates.
const withUnattended = (templates: RecipeTemplate[]): RecipeTemplate[] =>
  templates.map((t) => ({
    ...t,
    spec: {
      ...t.spec,
      steps: t.spec.steps.map((st) => {
        if (st.kind === "agentic" && st.goal)
          return { ...st, goal: st.goal + UNATTENDED_GOAL }
        const sub = (st.control as { subGoal?: string } | null | undefined)
          ?.subGoal
        if (sub)
          return {
            ...st,
            control: { ...st.control, subGoal: sub + UNATTENDED_GOAL },
          }
        return st
      }),
    },
  }))

// The tools a reasoning-only agentic step may use. An EMPTY allowedTools means
// "every connected tool", which sends every schema on every turn (slow, and it
// can overflow the context), so a step that only reasons over what earlier
// steps gathered still gets an explicit, minimal list.
const REASON_ONLY = ["search_memories"]

// Common inputs, declared once so the templates agree on names and defaults.
const topicInput = (
  description = "What to research",
  fallback = "AI agents"
) => ({
  name: "topic",
  type: "string" as const,
  required: false,
  default: fallback,
  description,
})
const nicheInput = {
  name: "niche",
  type: "string" as const,
  required: false,
  default: "AI and software",
  description: "The niche or audience you write for",
}
const repoUrlInput = {
  name: "repo_url",
  type: "string" as const,
  required: true,
  description: "Repository to work in, e.g. https://github.com/owner/repo",
}
const repoInput = {
  name: "repo",
  type: "string" as const,
  required: true,
  description: 'GitHub repository as "owner/repo"',
}

const fetchWeb = (queries: string[], outputKey: string) => ({
  name: "Search the web",
  kind: "script" as const,
  allowedTools: ["search_web"],
  script: `const results = tools.search_web({ queries: ${jsQueries(queries)} })\nreturn results`,
  outputKey,
})
// A memory search's time window, passed straight through as search_memories'
// since/until (same grammar: "yesterday", "last week", "7d", "2026-03").
// Workflow runs get no query rewriting, so "this week" left in a query is only
// embedded as words — it never bounds the search. A template that means a
// period says so here, and keeps its queries about the topic.
type MemoryWindow = { since?: string; until?: string }
type MemoryBucket = string[] | ({ queries: string[] } & MemoryWindow)

const memorySearchArgs = (queries: string[], w: MemoryWindow = {}): string =>
  [
    `queries: ${jsQueries(queries)}`,
    ...(w.since ? [`since: ${JSON.stringify(w.since)}`] : []),
    ...(w.until ? [`until: ${JSON.stringify(w.until)}`] : []),
  ].join(", ")

const fetchMemories = (
  queries: string[],
  outputKey: string,
  window?: MemoryWindow
) => ({
  name: "Fetch relevant memories",
  kind: "script" as const,
  allowedTools: ["search_memories"],
  script: `const found = tools.search_memories({ ${memorySearchArgs(queries, window)} })\nreturn found`,
  outputKey,
})
const saveArtifact = (
  name: string,
  path: string,
  title: string,
  fromKey: string
) => {
  const base = path.replace(/\.md$/i, "")
  return {
    name,
    kind: "script" as const,
    allowedTools: ["save_artifact"],
    // Timestamp the filename so re-running the recipe never collides with an
    // already-saved artifact (save_artifact rejects a duplicate path).
    script: `const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")\nconst p = "${base}-" + stamp + ".md"\nreturn tools.save_artifact({ path: p, title: "${title} (" + stamp.slice(0, 10) + ")", content: context.${fromKey} })`,
    inputMapping: { [fromKey]: fromKey },
  }
}
// dittoCodeJob builds the step that dispatches a Ditto Code agent job — the
// sandboxed coding harness that runs commands, edits files, and opens PRs.
//
// It is an AGENTIC step on purpose. execute_agent_job needs approval, and a
// script step cannot pause to ask: the backend refuses to save a script that
// calls it without pre-authorizing it. Pre-authorizing would let a template
// open PRs in a repo unattended, which none of these templates' users asked
// for. An agentic step instead parks the call as an approval, so the recipe
// assembles a precise prompt and the user decides whether it runs.
const dittoCodeJob = (
  name: string,
  instruction: string,
  opts: {
    // true → repo_url comes from inputs.repo_url; a string → that sentence.
    repo?: boolean | string
    fromKey?: string
    outputKey?: string
    condition?: {
      key: string
      op: "not_equals"
      value: string
      otherwise: "stop"
    }
  } = {}
) => {
  const append = opts.fromKey
    ? ` Append the full text of ${opts.fromKey} (from the previous step) to the end of that prompt, unchanged.`
    : ""
  const repo =
    typeof opts.repo === "string"
      ? ` ${opts.repo}`
      : opts.repo
        ? " Set repo_url to inputs.repo_url."
        : ""
  const step: {
    name: string
    kind: "agentic"
    goal: string
    allowedTools: string[]
    onError: "continue"
    outputKey?: string
    inputMapping?: Record<string, string>
    condition?: (typeof opts)["condition"]
  } = {
    name,
    kind: "agentic",
    goal: `Dispatch one Ditto Code job: call execute_agent_job exactly once, with prompt set to the instruction below.${append}${repo} Do not do the work yourself and do not call any other tool. Return the job result.\n\nInstruction: ${instruction}`,
    allowedTools: ["execute_agent_job"],
    onError: "continue",
  }
  if (opts.outputKey) step.outputKey = opts.outputKey
  if (opts.fromKey) step.inputMapping = { [opts.fromKey]: opts.fromKey }
  if (opts.condition) step.condition = opts.condition
  return step
}

// gatherStep condenses ALL up-front data collection into ONE Code Mode run —
// never a chain of script steps. It searches the web (deduping results and
// reading the top links in full), and/or recalls memories and subjects, and
// returns a single object with a named bucket per source that the next (agentic)
// step reasons over. Keeping this as one goja run avoids the overhead of
// sequential script steps.
//
// Reading links (read_links) needs approval, and a script cannot pause to ask,
// so a gather step that reads the web pre-authorizes exactly that tool — the
// same thing the chat workflow synthesizer proposes. allowedTools lists every
// tool the script calls, which is also what the pre-authorization must sit in.
const gatherStep = (g: {
  outputKey: string
  name?: string
  web?: string[]
  readLimit?: number
  memory?: Record<string, MemoryBucket>
  subjects?: Record<string, string[]>
}) => {
  const lines: string[] = ["const out = {}"]
  const allowedTools: string[] = []
  const autoApproveTools: string[] = []
  if (g.web) {
    allowedTools.push("search_web", "read_links")
    autoApproveTools.push("read_links")
    lines.push(
      `const results = tools.search_web({ queries: ${jsQueries(g.web)} })`,
      WEB_URLS,
      `out.pages = ${readPages(g.readLimit ?? 6)}`
    )
  }
  for (const [k, b] of Object.entries(g.memory ?? {})) {
    if (!allowedTools.includes("search_memories"))
      allowedTools.push("search_memories")
    const args = Array.isArray(b)
      ? memorySearchArgs(b)
      : memorySearchArgs(b.queries, b)
    lines.push(`out.${k} = tools.search_memories({ ${args} })`)
  }
  for (const [k, q] of Object.entries(g.subjects ?? {})) {
    if (!allowedTools.includes("search_subjects"))
      allowedTools.push("search_subjects")
    lines.push(`out.${k} = tools.search_subjects({ queries: ${jsQueries(q)} })`)
  }
  lines.push("return out")
  return {
    name: g.name ?? "Gather context",
    kind: "script" as const,
    script: lines.join("\n"),
    allowedTools,
    ...(autoApproveTools.length ? { autoApproveTools } : {}),
    outputKey: g.outputKey,
  }
}

// saveAndRemember condenses the trailing writes into ONE Code Mode run: it always
// saves the result as a document, and (when `remember` is set) also to memory —
// so persistence is a single script step, not two in a row.
const saveAndRemember = (opts: {
  path: string
  title: string
  fromKey: string
  name?: string
  remember?: string
}) => {
  const base = opts.path.replace(/\.md$/i, "")
  // Timestamp the artifact filename so recurring runs each save their own file
  // instead of colliding on a fixed path (save_artifact rejects duplicates).
  const lines = [
    'const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")',
    `const file = tools.save_artifact({ path: "${base}-" + stamp + ".md", title: "${opts.title} (" + stamp.slice(0, 10) + ")", content: context.${opts.fromKey} })`,
  ]
  const allowedTools = ["save_artifact"]
  if (opts.remember) {
    allowedTools.push("save_memory")
    lines.push(
      `tools.save_memory({ content: context.${opts.fromKey}, source_context: "${opts.remember}" })`
    )
  }
  // Return the saved file ({ id, path, status }) so the run shows what was
  // written, not a bare "saved".
  lines.push("return file")
  return {
    name: opts.name ?? "Save the result",
    kind: "script" as const,
    script: lines.join("\n"),
    allowedTools,
    inputMapping: { [opts.fromKey]: opts.fromKey },
  }
}

export const RECIPE_TEMPLATES: RecipeTemplate[] = withUnattended([
  // ── Workflows (graph-shaped: branch, loop, parallel, fan-out) ─────────────
  // These showcase the full workflow engine — typed inputs, a router that
  // branches and rejoins, a bounded self-revision loop, parallel gathering, and
  // fan-out over a list. They use only always-available tools; edit the goals to
  // your context. Open the Flow canvas to see the shape.
  {
    category: "Workflows",
    label: "Research with depth routing",
    description:
      "Give it a topic and a depth — a router branches to a quick summary or a deep dive, then both rejoin to save. Shows typed inputs + a branching router.",
    spec: {
      name: "Research with depth routing",
      description: "Branch on depth: a quick summary vs a deep dive",
      inputSchema: [
        {
          name: "topic",
          type: "string",
          required: true,
          description: "What to research",
        },
        {
          name: "depth",
          type: "string",
          required: false,
          default: "quick",
          description: '"quick" or "deep"',
        },
      ],
      steps: [
        {
          key: "gather",
          name: "Gather & read sources",
          kind: "script",
          allowedTools: ["search_web", "read_links"],
          autoApproveTools: ["read_links"],
          script: `const q = context.inputs.topic\nconst results = tools.search_web({ queries: [q, q + " overview", q + " latest"] })\n${WEB_URLS}\nconst pages = ${readPages(8)}\nreturn { pages: pages, count: urls.length }`,
          outputKey: "gathered",
        },
        { key: "route", name: "How deep?", kind: "router" },
        {
          key: "deep",
          name: "Deep dive",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Write a thorough, well-structured deep dive on the requested topic (inputs.topic) from the fetched sources (gathered.pages): background, current state, key players, trade-offs, and what to watch next. Cite links.",
          // Distinct output keys: the two branches are mutually exclusive, but a
          // shared output key still trips the concurrent-write guard. Save reads
          // whichever branch ran.
          outputKey: "deepBrief",
        },
        {
          key: "quick",
          name: "Quick summary",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Write a tight 5-bullet summary of the requested topic (inputs.topic) from the fetched sources (gathered.pages), most important first, each with a link.",
          outputKey: "quickBrief",
        },
        {
          key: "save",
          name: "Save the brief",
          kind: "script",
          script:
            'const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")\nconst brief = context.deepBrief || context.quickBrief\nreturn tools.save_artifact({ path: "research/" + stamp + ".md", title: "Research brief", content: brief })',
          inputMapping: { deepBrief: "deepBrief", quickBrief: "quickBrief" },
        },
      ],
      edges: [
        { from: "gather", to: "route", kind: "seq" },
        {
          from: "route",
          to: "deep",
          kind: "branch",
          guard: {
            key: "inputs.depth",
            op: "equals",
            value: "deep",
            otherwise: "skip",
          },
        },
        {
          from: "route",
          to: "quick",
          kind: "branch",
          guard: {
            key: "inputs.depth",
            op: "not_equals",
            value: "deep",
            otherwise: "skip",
          },
        },
        { from: "deep", to: "save", kind: "seq" },
        { from: "quick", to: "save", kind: "seq" },
      ],
    },
  },
  {
    category: "Workflows",
    label: "Write, critique & refine (bounded loop)",
    description:
      "Drafts on your topic, critiques itself, and loops back to revise until it passes — capped at 3 passes so it can't run away. Shows a bounded loop.",
    spec: {
      name: "Write, critique & refine",
      description: "A self-revising draft with a bounded loop",
      inputSchema: [
        {
          name: "topic",
          type: "string",
          required: true,
          description: "What to write about",
        },
      ],
      steps: [
        {
          key: "draft",
          name: "Draft",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Write a clear, engaging ~250-word piece on the requested topic (inputs.topic). If prior feedback exists (context.feedback), revise the piece to address every point.",
          outputKey: "draft",
        },
        {
          key: "review",
          name: "Critique",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Critique the draft (context.draft) for clarity, accuracy, and engagement. If it is genuinely strong, reply with exactly the word APPROVED. Otherwise list 2–3 concrete, specific fixes.",
          outputKey: "feedback",
        },
        {
          key: "publish",
          name: "Publish",
          kind: "script",
          script:
            'const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")\nreturn tools.save_artifact({ path: "writing/" + stamp + ".md", title: "Draft", content: context.draft })',
          inputMapping: { draft: "draft" },
        },
      ],
      // The loop lives on the critique step: while the feedback isn't APPROVED it
      // loops back to redraft (capped at 3 passes), otherwise it falls through to
      // publish. Loops are back-edges off any step — a router can't hold one.
      edges: [
        { from: "draft", to: "review", kind: "seq" },
        {
          from: "review",
          to: "draft",
          kind: "loop_back",
          maxIterations: 3,
          guard: {
            key: "feedback",
            op: "not_contains",
            value: "APPROVED",
            otherwise: "skip",
          },
        },
        { from: "review", to: "publish", kind: "seq" },
      ],
    },
  },
  {
    category: "Workflows",
    label: "Fan-out research digest",
    description:
      "Give it a list of subtopics — it researches each one in parallel, then weaves the findings into one digest. Shows fan-out (map a sub-goal over a list).",
    spec: {
      name: "Fan-out research digest",
      description: "Research each subtopic in parallel, then combine",
      inputSchema: [
        {
          name: "subtopics",
          type: "array",
          required: true,
          description: 'e.g. ["vector search","rerankers","evals"]',
        },
      ],
      steps: [
        {
          key: "seed",
          name: "Read the list",
          kind: "script",
          script:
            "const list = context.inputs && Array.isArray(context.inputs.subtopics) ? context.inputs.subtopics : []\nreturn list",
          outputKey: "items",
        },
        {
          key: "fan",
          name: "Research each subtopic",
          kind: "fanout",
          control: {
            sourceKey: "items",
            subGoal:
              "Research this subtopic and summarize its 3 most important, current takeaways as bullets, each with a link.",
            maxItems: 12,
            concurrency: 4,
          },
          outputKey: "findings",
        },
        {
          key: "weave",
          name: "Weave the digest",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Combine the per-subtopic findings (context.findings) into one coherent digest: a short intro, then a section per subtopic. Keep every link.",
          outputKey: "digest",
        },
        {
          key: "save",
          name: "Save the digest",
          kind: "script",
          script:
            'const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")\nreturn tools.save_artifact({ path: "digests/fanout-" + stamp + ".md", title: "Research digest", content: context.digest })',
          inputMapping: { digest: "digest" },
        },
      ],
    },
  },
  {
    // The workflow form of what used to be a separate "agent workflow": decompose
    // a goal into independent parts, run a Ditto Code agent on each in parallel,
    // then merge. Doing it here rather than in a bespoke orchestrator makes the
    // decomposition inspectable and editable before it runs, and re-runnable
    // after. The wait:true is load-bearing — without it the merge step would
    // receive job ids instead of results.
    category: "Engineering",
    label: "Parallel agents on one goal",
    description:
      "Splits a goal across several Ditto Code agents running at once, waits for all of them, then merges their results. Use for a multi-angle audit or for building separate parts of something at the same time.",
    spec: {
      name: "Parallel agents on one goal",
      description: "Fan a goal out to several Ditto Code agents, then merge",
      inputSchema: [
        {
          name: "goal",
          type: "string",
          required: true,
          description: "What the agents should accomplish together",
        },
        {
          name: "repo_url",
          type: "string",
          required: false,
          description:
            "Optional repo to clone, e.g. https://github.com/owner/repo",
        },
        {
          name: "angles",
          type: "array",
          required: true,
          description:
            'One self-contained assignment per agent, e.g. ["security review","performance review","test coverage"]',
        },
      ],
      steps: [
        {
          key: "plan",
          name: "Build one assignment per agent",
          kind: "script",
          // Each worker sees only its own prompt, so the goal is inlined into
          // every assignment rather than referenced.
          script:
            'const inputs = context.inputs || {}\nconst angles = Array.isArray(inputs.angles) ? inputs.angles : []\nconst goal = inputs.goal || ""\nconst repo = inputs.repo_url || ""\nreturn angles.map((angle) => ({\n  angle,\n  prompt: "Overall goal: " + goal + "\\n\\nYour assignment: " + angle + "\\n\\nWork only on your assignment. Report findings and any changes you made.",\n  repo_url: repo,\n}))',
          outputKey: "assignments",
        },
        {
          key: "agents",
          name: "Run an agent per assignment",
          kind: "fanout",
          control: {
            sourceKey: "assignments",
            subGoal:
              "Run a Ditto Code agent for this assignment and return its output. Call tools.execute_agent_job({ prompt: item.prompt, repo_url: item.repo_url, wait: true }) and return the result.",
            maxItems: 8,
            concurrency: 4,
          },
          outputKey: "results",
        },
        {
          key: "merge",
          name: "Merge the results",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Combine the per-agent results (context.results) into one report: a short summary of what was done overall, then a section per assignment with its findings. Call out any contradictions between agents explicitly.",
          outputKey: "report",
        },
        {
          key: "save",
          name: "Save the report",
          kind: "script",
          script:
            'const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")\nreturn tools.save_artifact({ path: "reports/parallel-agents-" + stamp + ".md", title: "Parallel agent report", content: context.report })',
          inputMapping: { report: "report" },
        },
      ],
    },
  },
  {
    category: "Workflows",
    label: "Parallel two-source brief",
    description:
      "Pulls from the web and your memories at the same time, then merges both into one brief. Shows parallel branches that fork and rejoin.",
    spec: {
      name: "Parallel two-source brief",
      description: "Gather web + memory in parallel, then synthesize",
      inputSchema: [
        {
          name: "topic",
          type: "string",
          required: true,
          description: "What to brief on",
        },
      ],
      steps: [
        {
          key: "plan",
          name: "Start",
          kind: "script",
          script:
            'return { topic: (context.inputs && context.inputs.topic) || "" }',
          outputKey: "plan",
        },
        {
          key: "web",
          name: "Search the web",
          kind: "script",
          allowedTools: ["search_web", "read_links"],
          autoApproveTools: ["read_links"],
          script: `const q = context.plan.topic\nconst results = tools.search_web({ queries: [q, q + " latest"] })\n${WEB_URLS}\nreturn ${readPages(6)}`,
          outputKey: "web",
        },
        {
          key: "mem",
          name: "Recall memories",
          kind: "script",
          script:
            'const q = context.plan.topic\nreturn tools.search_memories({ queries: [q, q + " notes"] })',
          outputKey: "mem",
        },
        {
          key: "brief",
          name: "Synthesize the brief",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Write a concise brief on the topic, combining fresh web sources (web) with my own notes (mem). Call out where they agree or conflict, and keep links.",
          outputKey: "brief",
        },
        {
          key: "save",
          name: "Save & remember",
          kind: "script",
          script:
            'const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")\nconst file = tools.save_artifact({ path: "briefs/" + stamp + ".md", title: "Brief", content: context.brief })\ntools.save_memory({ content: context.brief, source_context: "parallel brief" })\nreturn file',
          inputMapping: { brief: "brief" },
        },
      ],
      edges: [
        { from: "plan", to: "web", kind: "parallel" },
        { from: "plan", to: "mem", kind: "parallel" },
        { from: "web", to: "brief", kind: "seq" },
        { from: "mem", to: "brief", kind: "seq" },
        { from: "brief", to: "save", kind: "seq" },
      ],
    },
  },

  // ── Engineering ──────────────────────────────────────────────────────────
  {
    category: "Engineering",
    label: "Security & dependency watch",
    description:
      "Search advisories, read them in full, cross-reference your actual stack, and save a triaged action list you can remember.",
    spec: {
      name: "Security & dependency watch",
      description: "Weekly CVE / advisory scan cross-referenced to your stack",
      steps: [
        gatherStep({
          name: "Search advisories & recall our stack",
          outputKey: "gathered",
          web: [
            "new CVE vulnerabilities Node.js and npm this week",
            "security advisories for React, Postgres, and common web libraries this week",
          ],
          readLimit: 6,
          memory: {
            stack: [
              "my stack and dependencies",
              "past security notes and known risks",
            ],
          },
        }),
        {
          name: "Triage against our stack",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From the fetched advisories (gathered.pages) and my stack notes (gathered.stack), list only the vulnerabilities likely to affect what I actually run. For each: severity, the affected component, and the exact remediation step. If nothing is relevant, say so plainly.",
          outputKey: "report",
        },
        saveAndRemember({
          name: "Save & remember the report",
          path: "engineering/security-watch.md",
          title: "Security watch",
          fromKey: "report",
          remember: "recipe: security watch",
        }),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Tech radar (releases & RFCs)",
    description:
      "Search, read the top sources in full, then summarize the notable releases, breaking changes, and RFCs — saved and remembered.",
    spec: {
      name: "Tech radar",
      description: "Notable releases, breaking changes, and RFCs in your stack",
      steps: [
        gatherStep({
          name: "Search & read the sources",
          outputKey: "gathered",
          web: [
            "notable new releases and breaking changes in TypeScript, React, and Postgres this week",
            "important engineering RFCs and proposals this week",
          ],
          readLimit: 6,
        }),
        {
          name: "Summarize the signal",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From these full sources, summarize the 5 most notable items for a senior engineer — a new release, breaking change, or RFC. One or two sentences each, most impactful first, and include the link.",
          outputKey: "radar",
        },
        saveAndRemember({
          name: "Save & remember the radar",
          path: "engineering/tech-radar.md",
          title: "Tech radar",
          fromKey: "radar",
          remember: "recipe: tech radar",
        }),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Daily standup prep",
    description:
      "Turn yesterday's work notes from your memory into a clean Yesterday / Today / Blockers standup.",
    spec: {
      name: "Standup prep",
      description: "Draft a daily standup from your recent work notes",
      steps: [
        gatherStep({
          name: "Recall recent work, plans & blockers",
          outputKey: "notes",
          memory: {
            // 4 days, not "yesterday": a Monday standup reports all of Friday.
            done: {
              queries: ["what I worked on", "tasks I finished"],
              since: "4d",
            },
            plan: {
              queries: ["my plan and next steps", "what I intend to do next"],
              since: "yesterday",
            },
            blockers: {
              queries: ["blockers", "what I am stuck on"],
              since: "14d",
            },
          },
        }),
        {
          name: "Draft the standup",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Draft a crisp daily standup with three sections as short bullets — Yesterday: what I did on my most recent working day (notes.done covers the last 4 days, so on a Monday that is Friday); Today: from notes.plan (planned since yesterday); Blockers: from notes.blockers (the last two weeks), leaving out any that later notes show were resolved. Omit anything unclear rather than guessing.",
          outputKey: "standup",
        },
        saveArtifact(
          "Save the standup",
          "engineering/standup.md",
          "Daily standup",
          "standup"
        ),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Auto-ship a small safe task",
    description:
      "Pick one small, low-risk task from your notes and dispatch a coding agent to implement it (parks for approval).",
    spec: {
      name: "Auto-ship a small task",
      description: "Find a safe, well-scoped task and run a coding agent on it",
      steps: [
        fetchMemories(
          ["engineering tasks or TODOs I noted", "small cleanups I want done"],
          "tasks"
        ),
        {
          name: "Scope one task",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Pick ONE small, well-scoped, low-risk task from these notes and write a precise implementation prompt for a coding agent: exactly what to change, acceptance criteria, and constraints. If nothing is clearly safe and small, return only the word SKIP.",
          outputKey: "taskPrompt",
        },
        // First-class control flow: this step only runs when the scoping step
        // found something safe (it returns SKIP otherwise).
        dittoCodeJob(
          "Dispatch the coding agent",
          "Implement exactly the task described in the prompt below.",
          {
            fromKey: "taskPrompt",
            condition: {
              key: "taskPrompt",
              op: "not_equals",
              value: "SKIP",
              otherwise: "stop",
            },
          }
        ),
      ],
    },
  },

  {
    category: "Engineering",
    label: "Dependency upgrade PR",
    description:
      "Research the safest upgrade path for your deps, then open a tested upgrade PR with Ditto Code.",
    spec: {
      name: "Dependency upgrade PR",
      description: "Plan a dependency bump and open a tested PR",
      inputSchema: [
        {
          name: "stack",
          type: "string",
          required: false,
          default: "TypeScript, React, and Node.js",
          description: "Your main languages and frameworks",
        },
        repoUrlInput,
      ],
      steps: [
        fetchWeb(
          [
            "latest stable versions and breaking changes for the main dependencies in {stack}",
            "migration guides for recent major releases in {stack}",
          ],
          "releases"
        ),
        {
          name: "Draft the upgrade plan",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Draft a safe, ordered dependency-upgrade plan from this: which packages to bump, in what order, the known breaking changes to handle, and how to verify. Keep it concrete and actionable.",
          outputKey: "plan",
        },
        dittoCodeJob(
          "Open the upgrade PR",
          "Apply the dependency-upgrade plan below. Work on a new branch, run the full test suite, fix any breakage you can, and open a pull request that summarizes the changes and any remaining risks. Plan:",
          { repo: true, fromKey: "plan" }
        ),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Nightly repo maintenance",
    description:
      "Let Ditto Code update lockfiles, lint, format, and test your repo, then log what it did.",
    spec: {
      name: "Nightly repo maintenance",
      description: "Automated housekeeping PR + a saved log",
      inputSchema: [repoUrlInput],
      steps: [
        dittoCodeJob(
          "Run the maintenance sweep",
          "Update lockfiles to the latest compatible versions, run the linter with --fix, format the code, and run the test suite. If anything changed and the tests pass, open a chore pull request; otherwise report that the repo is already clean.",
          { repo: true, outputKey: "job" }
        ),
        {
          name: "Summarize the run",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Summarize what the maintenance job did in a few bullets: what changed, whether the tests passed, and whether a PR was opened. Flag anything that needs a human.",
          outputKey: "summary",
        },
        saveArtifact(
          "Save the maintenance log",
          "engineering/maintenance-log.md",
          "Maintenance log",
          "summary"
        ),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Test coverage booster",
    description:
      "Have Ditto Code add tests to your least-covered modules and open a PR, then report the impact.",
    spec: {
      name: "Test coverage booster",
      description: "Add tests to weak spots and open a PR",
      inputSchema: [repoUrlInput],
      steps: [
        dittoCodeJob(
          "Add missing tests",
          "Find the most important untested or under-tested modules, add focused unit tests for them, make sure the whole suite passes, and open a pull request. Do not change production behavior.",
          { repo: true, outputKey: "job" }
        ),
        {
          name: "Report the impact",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From this job result, summarize which modules got new tests and the likely coverage impact, and flag anything risky worth a closer review.",
          outputKey: "report",
        },
        saveArtifact(
          "Save the report",
          "engineering/test-coverage.md",
          "Test coverage report",
          "report"
        ),
      ],
    },
  },

  // ── Product ──────────────────────────────────────────────────────────────
  {
    category: "Product",
    label: "Competitor watch",
    description:
      "Track competitor launches, read the coverage in full, weigh it against your roadmap notes, and save the implications.",
    spec: {
      name: "Competitor watch",
      description: "What competitors shipped and what it means for us",
      steps: [
        gatherStep({
          name: "Read coverage & recall our roadmap",
          outputKey: "gathered",
          web: [
            "product launches and announcements from my top competitors this week",
            "industry news relevant to my product this week",
          ],
          readLimit: 6,
          memory: {
            roadmap: ["our roadmap and priorities", "our product positioning"],
          },
        }),
        {
          name: "Extract implications",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From the full coverage (gathered.pages) and our roadmap notes (gathered.roadmap), summarize what changed for our competitors and the market this week and the implications for us — 3 to 5 bullets, each ending with the 'so what' and whether it should change a priority.",
          outputKey: "brief",
        },
        saveAndRemember({
          name: "Save & remember the brief",
          path: "product/competitor-watch.md",
          title: "Competitor watch",
          fromKey: "brief",
          remember: "recipe: competitor watch",
        }),
      ],
    },
  },
  {
    category: "Product",
    label: "User feedback synthesis",
    description:
      "Pull feedback from your memories AND subject clusters, cluster it into themes with quotes, and save the top priorities.",
    spec: {
      name: "User feedback synthesis",
      description: "Turn scattered feedback into themes and priorities",
      steps: [
        gatherStep({
          name: "Pull feedback & graph themes",
          outputKey: "gathered",
          memory: {
            feedback: [
              "user feedback",
              "feature requests",
              "user pain points and complaints",
            ],
          },
          subjects: {
            themes: ["user feedback", "feature requests", "complaints"],
          },
        }),
        {
          name: "Cluster into themes",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Using both the raw feedback (gathered.feedback) and the discovered subjects (gathered.themes), cluster the feedback into themes. For each theme: a title, roughly how often it appears, 1-2 representative quotes, and the underlying requested outcome. End with the top 3 priorities and a recommended next step for each.",
          outputKey: "themes",
        },
        saveAndRemember({
          name: "Save & remember the themes",
          path: "product/feedback-themes.md",
          title: "Feedback themes",
          fromKey: "themes",
          remember: "recipe: feedback synthesis",
        }),
      ],
    },
  },
  {
    category: "Product",
    label: "Release notes draft",
    description:
      "Gather what shipped, recall your usual voice from past notes, and draft on-brand release notes — saved and remembered.",
    spec: {
      name: "Release notes draft",
      description: "User-facing release notes from what shipped, on-brand",
      steps: [
        gatherStep({
          name: "Recall what shipped & our voice",
          outputKey: "gathered",
          memory: {
            shipped: {
              queries: ["features shipped", "changes merged and released"],
              since: "7d",
            },
            // Unbounded on purpose: the voice lives in every past note.
            style: ["previous release notes", "our product tone and voice"],
          },
        }),
        {
          name: "Write the notes",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Write user-facing release notes from the items shipped in the last 7 days (gathered.shipped), matching the tone of our previous notes (gathered.style). Group into New, Improved, and Fixed. Friendly and concise, no internal jargon or ticket numbers.",
          outputKey: "notes",
        },
        saveAndRemember({
          name: "Save & remember the notes",
          path: "product/release-notes.md",
          title: "Release notes",
          fromKey: "notes",
          remember: "recipe: release notes",
        }),
      ],
    },
  },

  {
    category: "Product",
    label: "Prototype a feature idea",
    description:
      "Turn a feature idea from your notes into a runnable, clickable prototype built by Ditto Code.",
    spec: {
      name: "Prototype a feature idea",
      description: "Idea → build spec → working prototype",
      steps: [
        fetchMemories(
          [
            "product ideas I want to prototype",
            "feature requests worth exploring",
          ],
          "ideas"
        ),
        {
          name: "Write a build spec",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Pick the most promising idea and write a tight build spec for a clickable prototype: the core user flow, the screens, and the key interactions. Keep scope to something buildable in one pass.",
          outputKey: "spec",
        },
        dittoCodeJob(
          "Build the prototype",
          "Build a working, self-contained web prototype for the feature specified below and make it runnable with a README. Use a simple modern stack. If a git repo is connected, open a pull request; otherwise return the code and how to run it. Spec:",
          { fromKey: "spec", outputKey: "job" }
        ),
      ],
    },
  },
  {
    category: "Product",
    label: "Competitive teardown → prototype",
    description:
      "Research a competitor's feature, spec a better version, and have Ditto Code prototype it.",
    spec: {
      name: "Competitive teardown to prototype",
      description: "Teardown a rival feature and build a better one",
      inputSchema: [
        {
          name: "competitor",
          type: "string",
          required: true,
          description: "The competitor whose feature to study",
        },
        {
          name: "feature",
          type: "string",
          required: true,
          description: "The feature to tear down",
        },
      ],
      steps: [
        fetchWeb(
          [
            "how {competitor}'s {feature} works, in detail",
            "user complaints and gaps in {competitor}'s {feature}",
          ],
          "research"
        ),
        {
          name: "Teardown + our spec",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From this research, write a short teardown of the competitor's feature (inputs.competitor, inputs.feature) and a spec for a better version we could build — what to match, what to improve, and the core user flow.",
          outputKey: "spec",
        },
        dittoCodeJob(
          "Prototype our version",
          "Build a working prototype of the improved feature specified below, runnable with a README. Spec:",
          { fromKey: "spec", outputKey: "job" }
        ),
      ],
    },
  },
  {
    category: "Product",
    label: "Market & competitor deep-dive",
    description:
      "Search the market, read the top sources in full, then produce one strategic memo — a lot of cheap gathering, a single expensive synthesis.",
    spec: {
      name: "Market & competitor deep-dive",
      description: "Gather broadly, read deeply, synthesize one strategy memo",
      inputSchema: [
        {
          name: "competitor",
          type: "string",
          required: true,
          description: "The competitor to size up",
        },
        {
          name: "market",
          type: "string",
          required: true,
          description: "The market or category you compete in",
        },
      ],
      steps: [
        gatherStep({
          name: "Search & read the market",
          outputKey: "gathered",
          web: [
            "{competitor} product launches, pricing, and positioning",
            "{market} trends and new entrants this quarter",
            "customer sentiment and reviews for {competitor}",
          ],
          readLimit: 8,
        }),
        {
          name: "Write the strategy memo",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From these full sources, write a strategy memo: the competitive landscape, where the competitor (inputs.competitor) is strong vs. exposed, the 3 clearest opportunities for us, and a recommended next move. Ground each claim in the sources.",
          outputKey: "memo",
        },
        saveAndRemember({
          name: "Save & remember the memo",
          path: "product/market-deep-dive.md",
          title: "Market deep-dive",
          fromKey: "memo",
          remember: "recipe: market deep-dive",
        }),
      ],
    },
  },

  // ── Research ─────────────────────────────────────────────────────────────
  {
    category: "Research",
    label: "Deep research briefing",
    description:
      "A full research pass: search → read the top sources in full → weave in your past notes → one synthesis → save & remember. Cheap scripts do the legwork; the model reasons once.",
    spec: {
      name: "Deep research briefing",
      description:
        "Search, read sources, blend prior notes, synthesize once, save + remember",
      inputSchema: [topicInput()],
      steps: [
        gatherStep({
          name: "Search, read sources & recall notes",
          outputKey: "gathered",
          web: [
            "latest developments in {topic} this week",
            "expert analysis and primary sources on {topic}",
          ],
          readLimit: 6,
          memory: {
            priorNotes: ["{topic}", "my prior notes on {topic}"],
          },
        }),
        {
          name: "Synthesize the briefing",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Using the full source texts (gathered.pages) and my prior notes (gathered.priorNotes), write a briefing on the topic (inputs.topic): a 2-sentence what's-new, the 5 most important findings (each with why it matters and a source link), how this updates or contradicts my prior notes, and 2 open questions. This is the only reasoning step — be thorough.",
          outputKey: "briefing",
        },
        saveAndRemember({
          name: "Save & remember the briefing",
          path: "research/briefing.md",
          title: "Research briefing",
          fromKey: "briefing",
          remember: "recipe: deep research briefing",
        }),
      ],
    },
  },
  {
    category: "Research",
    label: "Topic deep-scan",
    description:
      "Search a topic, read the strongest sources in full, then produce an annotated scan with open questions.",
    spec: {
      name: "Topic deep-scan",
      description: "Annotated scan of the state of the art on a topic",
      inputSchema: [topicInput()],
      steps: [
        gatherStep({
          name: "Search & read the sources",
          outputKey: "gathered",
          web: [
            "state of the art in {topic}",
            "recent breakthroughs and debates in {topic}",
          ],
          readLimit: 6,
        }),
        {
          name: "Annotate the findings",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From these full sources, write an annotated scan: the key findings (each with a source link), where there is consensus vs. active debate, and 3 open questions worth exploring next.",
          outputKey: "scan",
        },
        saveAndRemember({
          name: "Save the scan",
          path: "research/topic-scan.md",
          title: "Topic scan",
          fromKey: "scan",
        }),
      ],
    },
  },
  {
    category: "Research",
    label: "Company / market brief",
    description:
      "Search a company or market, read the coverage in full, and produce an evidence-based one-page brief — saved and remembered.",
    spec: {
      name: "Company brief",
      description: "One-page brief on a company or market",
      inputSchema: [
        {
          name: "company",
          type: "string",
          required: true,
          description: "The company or market to brief on",
        },
      ],
      steps: [
        gatherStep({
          name: "Search & read the coverage",
          outputKey: "gathered",
          web: [
            "{company} latest news, funding, and product moves",
            "{company} market position and main competitors",
          ],
          readLimit: 6,
        }),
        {
          name: "Write the brief",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From these full sources, write a one-page brief on the company or market (inputs.company): a short overview, notable recent signals, strengths and risks, and what to watch next. Neutral and evidence-based, citing sources.",
          outputKey: "brief",
        },
        saveAndRemember({
          name: "Save & remember the brief",
          path: "research/company-brief.md",
          title: "Company brief",
          fromKey: "brief",
          remember: "recipe: company brief",
        }),
      ],
    },
  },

  {
    // Pure-script showcase: scoring, ranking, and formatting are all code the
    // user can tweak (keywords, weights, top-N) — the recipe never touches a
    // model, so it runs for free at any frequency.
    category: "Research",
    label: "Ranked link scoreboard (pure script)",
    description:
      "Search several angles, score and rank every result by rules you control in code, and save a top-10 table — zero model cost.",
    spec: {
      name: "Ranked link scoreboard",
      description: "Score, rank, and save the best links on a topic — free",
      inputSchema: [
        topicInput("What to find links about"),
        {
          name: "keywords",
          type: "array",
          required: false,
          default: ["open source", "benchmark"],
          description: "Titles containing these words score higher",
        },
      ],
      steps: [
        {
          name: "Search, score, rank & save",
          kind: "script",
          script: `// Tune the queries, keywords, and weights — the ranking is yours.
const topic = context.inputs.topic
const queries = [topic + " breakthroughs", topic + " best writing this week"]
const keywords = Array.isArray(context.inputs.keywords) ? context.inputs.keywords : []
// search_web returns { queries: [{ query, results: [{ url, title, … }] }] }.
const results = tools.search_web({ queries: queries })
const flat = []
for (const q of (results && results.queries) || []) flat.push(...(q.results || []))
const seen = {}
const scored = []
for (let i = 0; i < flat.length; i++) {
  const r = flat[i]
  if (!r || !r.url || seen[r.url]) continue
  seen[r.url] = true
  const title = String(r.title || "")
  let score = Math.max(0, 10 - i) // earlier results rank a bit higher
  for (const k of keywords) {
    if (title.toLowerCase().indexOf(k.toLowerCase()) >= 0) score += 5
  }
  scored.push({ url: r.url, title: title || r.url, score: score })
}
if (scored.length === 0) return "No results this run."
scored.sort((a, b) => b.score - a.score)
const top = scored.slice(0, 10)
let body = "# Link scoreboard\\n\\n| # | Score | Link |\\n| --- | --- | --- |\\n"
for (let i = 0; i < top.length; i++) {
  body += "| " + (i + 1) + " | " + top[i].score + " | [" + top[i].title + "](" + top[i].url + ") |\\n"
}
const stamp = new Date().toISOString().slice(0, 10)
tools.save_artifact({ path: "research/scoreboard-" + stamp + ".md", content: body })
return "Saved top " + top.length + " of " + scored.length + " links"`,
        },
      ],
    },
  },
  {
    category: "Research",
    label: "Run a data-analysis job",
    description:
      "Have Ditto Code run your analysis pipeline on the latest data, then write up the findings.",
    spec: {
      name: "Run a data-analysis job",
      description: "Execute an analysis repo and report the findings",
      inputSchema: [repoUrlInput],
      steps: [
        dittoCodeJob(
          "Run the analysis",
          "Clone the repository, run the data-analysis pipeline (or the notebook in the analysis/ directory) against the latest data, and save the resulting charts and a summary of results into the workspace.",
          { repo: true, outputKey: "job" }
        ),
        {
          name: "Interpret the results",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From this analysis output, write a short findings report: the headline result, 3 supporting points, and any caveats or anomalies worth a second look.",
          outputKey: "report",
        },
        saveArtifact(
          "Save the findings",
          "research/analysis-findings.md",
          "Analysis findings",
          "report"
        ),
      ],
    },
  },

  // ── Content ──────────────────────────────────────────────────────────────
  {
    category: "Content",
    label: "Content idea pipeline",
    description:
      "Pull this week's trends, check them against what you've already published, and save 5 fresh, non-repeating ideas.",
    spec: {
      name: "Content idea pipeline",
      description: "Fresh, non-repeating content ideas from current trends",
      inputSchema: [nicheInput],
      steps: [
        gatherStep({
          name: "Read trends & recall what I've covered",
          outputKey: "gathered",
          web: ["trending topics and discussions in {niche} this week"],
          readLimit: 5,
          memory: {
            covered: [
              "content I have already published",
              "post ideas I have used",
            ],
          },
        }),
        {
          name: "Generate ideas",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Propose 5 content ideas from these trends (gathered.pages) that do NOT repeat what I've already covered (gathered.covered). For each: a working title, the angle, a one-line hook, and the target audience.",
          outputKey: "ideas",
        },
        saveAndRemember({
          name: "Save & remember the ideas",
          path: "content/ideas.md",
          title: "Content ideas",
          fromKey: "ideas",
          remember: "recipe: content ideas",
        }),
      ],
    },
  },
  {
    category: "Content",
    label: "Newsletter draft",
    description:
      "Blend your recent notes with this week's news, read the best links in full, and draft a skimmable newsletter.",
    spec: {
      name: "Newsletter draft",
      description: "Draft a newsletter from your notes + read sources",
      inputSchema: [nicheInput],
      steps: [
        gatherStep({
          name: "Recall notes & read this week's news",
          outputKey: "gathered",
          web: ["notable news in {niche} this week"],
          readLimit: 4,
          memory: {
            notes: {
              queries: ["things worth sharing", "learnings and insights"],
              since: "7d",
            },
          },
        }),
        {
          name: "Draft the issue",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Draft a short newsletter from my notes from the past week (gathered.notes) and the read sources (gathered.pages): a one-line intro, 3 segments each with a heading and 2-3 sentences, and a closing line. Warm and skimmable.",
          outputKey: "draft",
        },
        saveAndRemember({
          name: "Save & remember the draft",
          path: "content/newsletter.md",
          title: "Newsletter draft",
          fromKey: "draft",
          remember: "recipe: newsletter",
        }),
      ],
    },
  },

  {
    category: "Content",
    label: "Publish a post to your blog repo",
    description:
      "Draft a post from this week's trends and have Ditto Code add it to your blog repo as a PR.",
    spec: {
      name: "Publish a post to your blog repo",
      description: "Trends → draft → blog PR",
      inputSchema: [nicheInput, repoUrlInput],
      steps: [
        fetchWeb(["notable news and trends in {niche} this week"], "trends"),
        {
          name: "Draft the post",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Draft a publish-ready blog post from these trends: a strong title, a short intro, 3 sections, and a takeaway. Markdown, in a clear and friendly voice.",
          outputKey: "post",
        },
        dittoCodeJob(
          "Open the blog PR",
          "Add the post below as a new markdown file under the posts/ (or content/blog/) directory with appropriate front-matter and a slug, then open a pull request. Post:",
          { repo: true, fromKey: "post" }
        ),
      ],
    },
  },

  // ── Personal ─────────────────────────────────────────────────────────────
  {
    category: "Personal",
    label: "Weekly review",
    description:
      "Reflect on your week against last week's goals, then save the review to memory AND as a document.",
    spec: {
      name: "Weekly review",
      description: "A reflective weekly review vs. last week's goals",
      steps: [
        gatherStep({
          name: "Recall this week & last week's goals",
          outputKey: "gathered",
          memory: {
            // Rolling, not calendar: run on a Monday, "this week" is empty.
            week: {
              queries: [
                "what I worked on",
                "wins and challenges",
                "open threads",
              ],
              since: "7d",
            },
            // 14 days reaches the previous review even when this run is a day
            // late; this run's own review has not been saved yet.
            lastWeek: {
              queries: ["weekly review", "goals I set for the coming week"],
              since: "14d",
            },
          },
        }),
        {
          name: "Write the review",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Write a reflective weekly review that compares the past 7 days (gathered.week) to the goals from the most recent previous weekly review (gathered.lastWeek): wins, recurring themes, what drained energy, progress on prior goals, and open threads — ending with 1-3 concrete goals for next week.",
          outputKey: "review",
        },
        saveAndRemember({
          name: "Save to memory & keep a copy",
          path: "personal/weekly-review.md",
          title: "Weekly review",
          fromKey: "review",
          remember: "recipe: weekly review",
        }),
      ],
    },
  },
  {
    category: "Personal",
    label: "Daily learning digest",
    description:
      "Search a topic, read the best explainers in full, distill 3 lessons, and save them to memory and a doc.",
    spec: {
      name: "Daily learning digest",
      description: "Read deeply on a topic; save 3 lessons",
      inputSchema: [topicInput("What you're learning", "systems design")],
      steps: [
        gatherStep({
          name: "Search & read the best explainers",
          outputKey: "gathered",
          web: ["best recent explainers and ideas about {topic}"],
          readLimit: 4,
        }),
        {
          name: "Distill the lesson",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From these full sources, teach me the 3 most useful things, concisely, each with a concrete example and a source link.",
          outputKey: "lesson",
        },
        saveAndRemember({
          name: "Save to memory & keep a copy",
          path: "personal/learning-digest.md",
          title: "Learning digest",
          fromKey: "lesson",
          remember: "recipe: learning digest",
        }),
      ],
    },
  },
])

// Category order for the picker (any category not listed falls to the end).
// "GitHub" only ever appears when the user has the GitHub MCP connected — its
// templates are built dynamically by buildGithubTemplates from the live catalog.
export const RECIPE_TEMPLATE_CATEGORIES = [
  "Workflows",
  "Engineering",
  "GitHub",
  "Product",
  "Research",
  "Content",
  "Personal",
]

// A minimal view of a catalog tool — matches AutomationTool's relevant fields.
interface CatalogTool {
  name: string
  group?: string
}

// Internal operational templates appear only when the server has included all
// required admin-only tools in this user's catalog. Non-admins never receive
// get_openrouter_credits, so this cannot expose Ditto's balance surface.
export function buildPlatformTemplates(
  catalog: CatalogTool[]
): RecipeTemplate[] {
  const present = new Set(catalog.map((tool) => tool.name))
  if (!present.has("get_openrouter_credits") || !present.has("notify_me")) {
    return []
  }
  return [
    {
      category: "Workflows",
      label: "OpenRouter balance guard",
      description:
        "Check Ditto's live OpenRouter balance and alert you only when it drops below your threshold. Set this workflow to run hourly.",
      spec: {
        name: "OpenRouter balance guard",
        description:
          "Alert me when Ditto's OpenRouter credits fall below the configured threshold",
        inputSchema: [
          {
            name: "threshold",
            type: "number",
            required: false,
            default: 25,
            description:
              "Alert when remaining credits are at or below this USD amount",
          },
        ],
        steps: [
          {
            name: "Check balance and alert if low",
            kind: "script",
            allowedTools: ["get_openrouter_credits", "notify_me"],
            script: `const credits = tools.get_openrouter_credits({})
const remaining = Number(credits.remaining)
const threshold = Number(context.inputs.threshold || 25)
if (!Number.isFinite(remaining)) throw new Error("OpenRouter returned an invalid balance")
if (remaining > threshold) return { status: "healthy", remaining: remaining, threshold: threshold, checkedAt: credits.checkedAt }

const severity = remaining <= 5 ? "critical" : "warning"
const amount = "$" + remaining.toFixed(2)
tools.notify_me({
  title: severity === "critical" ? "OpenRouter credits critical" : "OpenRouter balance low",
  body: amount + " remains in Ditto's OpenRouter account (alert threshold: $" + threshold.toFixed(2) + "). Top up credits to keep inference available.",
  severity: severity,
})
return { status: "alerted", remaining: remaining, threshold: threshold, checkedAt: credits.checkedAt }`,
          },
        ],
      },
    },
  ]
}

// buildGithubTemplates returns GitHub-flavored recipes ONLY when the user has the
// GitHub MCP connected, and only for the specific tools their server actually
// exposes. MCP tools are namespaced as "<serverPrefix>__<tool>" where the prefix
// is derived from the connected server's name (e.g. "github__search_issues"), so
// we detect the prefix from the live catalog rather than hardcoding it, and gate
// each template on the exact tools present — a template whose tools are missing is
// dropped rather than shown broken.
export function buildGithubTemplates(catalog: CatalogTool[]): RecipeTemplate[] {
  const mcp = catalog.filter(
    (t) => (t.group ?? "") === "mcp" && t.name.includes("__")
  )
  const gh = mcp.find((t) => t.name.split("__")[0].includes("github"))
  if (!gh) return []
  const prefix = gh.name.split("__")[0]
  const present = new Set(mcp.map((t) => t.name))
  const tool = (suffix: string) => `${prefix}__${suffix}`
  const has = (suffix: string) => present.has(tool(suffix))

  const out: RecipeTemplate[] = []

  // Read: PRs awaiting my review, prioritized. search_* tools take a single
  // GitHub search `query` string, so they work without owner/repo wiring.
  if (has("search_pull_requests")) {
    out.push({
      category: "GitHub",
      label: "PR review queue digest",
      description:
        "Pull the PRs awaiting your review and get them prioritized most-urgent first.",
      spec: {
        name: "PR review queue digest",
        description: "Prioritized digest of PRs awaiting your review",
        steps: [
          {
            // Pre-compute the facts in code (wait-days, ordering) so the
            // agentic step reasons over enriched data instead of raw JSON.
            name: "Find PRs and compute wait times",
            kind: "script",
            script: `const res = tools.call("${tool("search_pull_requests")}", { query: "is:open is:pr review-requested:@me" })
const list = Array.isArray(res) ? res : res && Array.isArray(res.items) ? res.items : []
if (list.length === 0) return { prs: [], note: "review queue is empty" }
const dayMs = 24 * 60 * 60 * 1000
const prs = list.map((pr) => ({
  title: pr.title || "",
  url: pr.html_url || pr.url || "",
  waitDays: pr.updated_at ? Math.floor((Date.now() - new Date(pr.updated_at).getTime()) / dayMs) : null,
}))
prs.sort((a, b) => (b.waitDays || 0) - (a.waitDays || 0))
return { prs: prs, oldestDays: prs[0].waitDays }`,
            outputKey: "prs",
          },
          {
            name: "Prioritize the queue",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "These pull requests await my review, already sorted by wait time (prs.prs, each with waitDays). List them most-urgent first with a one-line reason each (size, wait time, whether it blocks a release). Keep it short.",
            outputKey: "queue",
          },
          saveArtifact(
            "Save the digest",
            "github/review-queue.md",
            "PR review queue",
            "queue"
          ),
        ],
      },
    })
  }

  // Read: issues assigned to me, triaged.
  if (has("search_issues")) {
    out.push({
      category: "GitHub",
      label: "My open issues triage",
      description:
        "Collect the issues assigned to you and turn them into a ranked plan for the day.",
      spec: {
        name: "My open issues triage",
        description: "Rank the issues assigned to you into a day plan",
        steps: [
          {
            name: "Find my open issues",
            kind: "script",
            script: `const issues = tools.call("${tool("search_issues")}", { query: "is:open is:issue assignee:@me" })\nreturn issues`,
            outputKey: "issues",
          },
          {
            name: "Build a ranked plan",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "Group these issues into what I should tackle today vs. later. For today's items, order them by impact and effort and give a one-line first step for each.",
            outputKey: "plan",
          },
          saveArtifact(
            "Save the plan",
            "github/issue-plan.md",
            "Issue triage plan",
            "plan"
          ),
        ],
      },
    })
  }

  // Pure-script showcase: the whole recipe is ONE free goja run — fetch,
  // compute ages with Date math, filter by a threshold, sort, early-return
  // when the queue is clean, and format a markdown table in a loop.
  if (has("search_pull_requests")) {
    out.push({
      category: "GitHub",
      label: "Stale PR sweep (pure script)",
      description:
        "Flag open PRs untouched for over a week — computed, ranked, and saved entirely in code with zero model cost.",
      spec: {
        name: "Stale PR sweep",
        description: "A free, computed report of PRs going stale",
        inputSchema: [repoInput],
        steps: [
          {
            name: "Compute & save the stale list",
            kind: "script",
            script: `const res = tools.call("${tool("search_pull_requests")}", { query: "is:open is:pr repo:" + context.inputs.repo })
const list = Array.isArray(res) ? res : res && Array.isArray(res.items) ? res.items : []
const dayMs = 24 * 60 * 60 * 1000
const stale = list
  .map((pr) => ({
    title: pr.title || "",
    url: pr.html_url || pr.url || "",
    days: pr.updated_at ? Math.floor((Date.now() - new Date(pr.updated_at).getTime()) / dayMs) : 0,
  }))
  .filter((pr) => pr.days >= 7)
  .sort((a, b) => b.days - a.days)
if (stale.length === 0) return "No stale PRs — the queue is clean."

let body = "# Stale PRs (" + stale.length + ")\\n\\n| Days idle | PR |\\n| --- | --- |\\n"
for (const pr of stale) body += "| " + pr.days + " | [" + pr.title + "](" + pr.url + ") |\\n"
const stamp = new Date().toISOString().slice(0, 10)
tools.save_artifact({ path: "github/stale-prs-" + stamp + ".md", content: body })
return stale.length + " stale PRs, oldest idle " + stale[0].days + " days"`,
          },
        ],
      },
    })
  }

  // Read: recently-merged PRs → user-facing changelog draft.
  if (has("search_pull_requests")) {
    out.push({
      category: "GitHub",
      label: "Merged-PR changelog draft",
      description:
        "Summarize recently merged PRs into a friendly, user-facing changelog.",
      spec: {
        name: "Merged-PR changelog draft",
        description: "Draft a changelog from recently merged PRs",
        inputSchema: [repoInput],
        steps: [
          {
            name: "Find recently merged PRs",
            kind: "script",
            // The last 7 days, computed at run time.
            script: `const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)\nconst merged = tools.call("${tool("search_pull_requests")}", { query: "is:pr is:merged repo:" + context.inputs.repo + " merged:>=" + since })\nreturn merged`,
            outputKey: "merged",
          },
          {
            name: "Write the changelog",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "Turn these merged pull requests into a user-facing changelog grouped into New, Improved, and Fixed. Friendly and concise, no internal jargon or PR numbers.",
            outputKey: "changelog",
          },
          saveArtifact(
            "Save the changelog",
            "github/changelog.md",
            "Changelog",
            "changelog"
          ),
        ],
      },
    })
  }

  // Read: notification triage.
  if (has("list_notifications")) {
    out.push({
      category: "GitHub",
      label: "Notifications triage",
      description:
        "Sort your GitHub notifications into what needs a reply, a review, or can wait.",
      spec: {
        name: "GitHub notifications triage",
        description: "Sort your GitHub notifications by what needs action",
        steps: [
          {
            name: "Fetch notifications",
            kind: "script",
            script: `const notifs = tools.call("${tool("list_notifications")}", {})\nreturn notifs`,
            outputKey: "notifs",
          },
          {
            name: "Sort by action needed",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "Sort these GitHub notifications into three buckets — Needs a reply, Needs a review, and Can wait — with a one-line note on each item. Put the most time-sensitive first.",
            outputKey: "triage",
          },
          saveArtifact(
            "Save the triage",
            "github/notifications.md",
            "Notification triage",
            "triage"
          ),
        ],
      },
    })
  }

  // Write (parks for approval): turn a note into a real GitHub issue. The agentic
  // step calls the gated create-issue tool, so the run suspends for your Apply.
  if (has("create_issue")) {
    out.push({
      category: "GitHub",
      label: "File an issue from my notes",
      description:
        "Pick the best actionable item from your memory and open a GitHub issue (pauses for your approval).",
      spec: {
        name: "File an issue from my notes",
        description: "Draft and open a GitHub issue from your notes",
        inputSchema: [repoInput],
        steps: [
          fetchMemories(
            ["engineering tasks or TODOs I noted", "bugs I want to file"],
            "notes"
          ),
          {
            name: "Draft and open the issue",
            kind: "agentic",
            goal: `From these notes, pick the single best actionable item and open a GitHub issue in the repository inputs.repo (owner/repo) using the ${tool("create_issue")} tool — a clear title and a body with context and acceptance criteria. If nothing is worth an issue, do nothing.`,
            // Creating an issue is gated, so the run parks for your approval.
            allowedTools: [tool("create_issue")],
            outputKey: "filed",
          },
        ],
      },
    })
  }

  // Flagship end-to-end: an open issue in, an implementation PR out. Pulls ready
  // issues, scopes the best one, then hands a precise spec to a Ditto Code job
  // that implements it and opens a PR (the coding step parks for approval).
  if (has("search_issues")) {
    out.push({
      category: "GitHub",
      label: "Issue → implementation PR",
      description:
        "Pull a ready issue, scope it, and let Ditto Code implement it and open a PR that references it.",
      spec: {
        name: "Issue to implementation PR",
        description: "Turn a ready GitHub issue into an implementation PR",
        inputSchema: [repoInput],
        steps: [
          {
            name: "Find ready issues",
            kind: "script",
            script: `const issues = tools.call("${tool("search_issues")}", { query: "is:open is:issue label:ready repo:" + context.inputs.repo })\nreturn issues`,
            outputKey: "issues",
          },
          {
            name: "Scope the best one",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "From these issues, pick the single best-scoped, lowest-risk one to implement now. Write a precise implementation spec: the change, the files likely involved, acceptance criteria, and the tests to add. Reference the issue number. If none are suitable, return only the word SKIP.",
            outputKey: "spec",
          },
          // Runs only when the scoping step produced a spec (not SKIP);
          // otherwise the recipe stops gracefully.
          dittoCodeJob(
            "Implement and open a PR",
            "Implement the GitHub issue specified below and open a pull request that references it. Add or update tests and make sure the suite passes. Spec:",
            {
              repo: 'Set repo_url to "https://github.com/" followed by inputs.repo.',
              fromKey: "spec",
              condition: {
                key: "spec",
                op: "not_equals",
                value: "SKIP",
                otherwise: "stop",
              },
            }
          ),
        ],
      },
    })
  }

  return withUnattended(out)
}

// Short, high-value guidance shown on the New Recipe page.
export const RECIPE_TIPS: string[] = [
  "Prefer script steps — they're deterministic and free per run. Use an agentic step only when a step needs real reasoning (summarize, judge, write).",
  "Thread data with output keys: name a step's result, then read it later as context.<key> in a script (or it's appended to an agentic goal).",
  "Put a script step right after an agentic one to save/format its result, so the model only does the thinking.",
  "Keep each agentic goal narrow and ask for structured output so the next script can consume it cleanly.",
  "Do all gathering in ONE script step — search, read links, and recall memory in a single run that returns everything the next step needs. Avoid chaining several script steps in a row.",
  "Watch the projected cost: one cheap gather script, a single agentic synthesis, one script to save — the deep-research templates show the pattern.",
  "Pin a cheaper model per agentic step when the reasoning is light; the per-step cost updates live as you choose.",
  "Script steps are real JavaScript: filter, sort, group, and count with array methods, compute ages and thresholds with Date and Math, and early-return a clear message when nothing qualifies — the run stays free and the output honest.",
  'Gate a step with "Run only if": compare a prior output key (dotted paths like gathered.count reach into objects) and either skip just that step or stop the whole run gracefully. An agentic step that may find nothing can return exactly SKIP, and the next step runs only if its output ≠ SKIP — see the Issue → implementation PR template.',
  'Timestamp saved artifact paths (e.g. "notes/digest-" + new Date().toISOString().slice(0,10) + ".md") — a fixed path fails to save on the second run, so recurring recipes need a unique filename each run.',
]
