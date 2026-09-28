import type { RecipeWriteSpec } from "@/api/recipes"

// Starter workflows. Two sets live here:
//   - RECIPE_TEMPLATES: built-in tools only (memory, web, files, Ditto Code),
//     so they run for everyone out of the box.
//   - buildConnectedTemplates / buildGithubTemplates / buildPlatformTemplates:
//     built from the live tool catalog, so a template that needs Gmail,
//     Calendar, Sheets, Slack, Linear or GitHub appears only when that
//     connection's tools are actually in it (a missing tool is dropped, never
//     shown broken).
//
// Planning rules (the LLMCompiler / ReWOO shape: plan once, run the tools
// without the model, reason once):
//   - ALL up-front collection is ONE script step (gatherStep). Where one lookup
//     depends on another (a meeting's attendees → memories about them), the
//     script resolves the dependency in code, not with a model call.
//   - ONE AI step does the reasoning. A second AI step must earn its place (a
//     critique loop, a branch, a different job) — never a step that only
//     re-summarizes or only forwards a prompt to a tool.
//   - ONE script persists and delivers the result (saveAndDeliver).
//   - Never two script steps in a row.
//
// Every template must run quickly and never fail on approval:
//   - every agentic step names a minimal allowedTools (empty means EVERY tool);
//   - a script step that calls a gated tool pre-authorizes it in
//     autoApproveTools and lists every tool it calls in allowedTools;
//   - nothing ships a literal placeholder: what the user must supply is a
//     declared input (with a default where one makes sense).
// recipeTemplates.invariants.test.ts enforces all of it.
export interface RecipeTemplate {
  category: string
  label: string
  description: string
  // Connections the template uses, in words the person recognizes ("Gmail",
  // "Google Calendar"). Shown on the gallery card.
  apps?: string[]
  // A template whose name promises a cadence ("Weekly review") carries it, so
  // creating it schedules it instead of leaving a manual workflow.
  schedule?: { cronExpr: string }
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

// A timestamp for file names, so a recurring run never collides with an
// already-saved artifact (save_artifact rejects a duplicate path).
const STAMP =
  'const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")'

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
const stackInput = {
  name: "stack",
  type: "string" as const,
  required: false,
  default: "Node.js, React, and PostgreSQL",
  description: "Your main languages, frameworks, and databases",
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

// A raw block of gather-script code for a connected source: the lines it adds,
// and the tools those lines call (gated ones pre-authorized).
interface GatherSource {
  lines: string[]
  tools: string[]
  preauthorize?: string[]
}

// gatherStep condenses ALL up-front data collection into ONE Code Mode run —
// never a chain of script steps. It searches the web (deduping results and
// reading the top links in full), recalls memories and subjects, and runs any
// connected-app sources, returning one object with a named bucket per source
// that the next (agentic) step reasons over.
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
  sources?: GatherSource[]
}) => {
  const lines: string[] = ["const out = {}"]
  const allowedTools: string[] = []
  const autoApproveTools: string[] = []
  const allow = (names: string[]) => {
    for (const n of names) if (!allowedTools.includes(n)) allowedTools.push(n)
  }
  for (const s of g.sources ?? []) {
    // Sources share helper declarations (unwrap); declare each only once.
    for (const line of s.lines)
      if (!line.startsWith("const unwrap") || !lines.includes(line))
        lines.push(line)
    allow(s.tools)
    for (const n of s.preauthorize ?? [])
      if (!autoApproveTools.includes(n)) autoApproveTools.push(n)
  }
  if (g.web) {
    allow(["search_web", "read_links"])
    autoApproveTools.push("read_links")
    lines.push(
      `const results = tools.search_web({ queries: ${jsQueries(g.web)} })`,
      WEB_URLS,
      `out.pages = ${readPages(g.readLimit ?? 6)}`
    )
  }
  for (const [k, b] of Object.entries(g.memory ?? {})) {
    allow(["search_memories"])
    const args = Array.isArray(b)
      ? memorySearchArgs(b)
      : memorySearchArgs(b.queries, b)
    lines.push(`out.${k} = tools.search_memories({ ${args} })`)
  }
  for (const [k, q] of Object.entries(g.subjects ?? {})) {
    allow(["search_subjects"])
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

// Slack workflow tools, backed by the person's own Slack install. Reading is
// read-only; slack_send_dm can only message its owner, so it runs unattended.
export const SLACK_READ = "slack_read_channel"
export const SLACK_SEARCH = "slack_search_messages"
export const SLACK_DM = "slack_send_dm"

// saveAndDeliver condenses the trailing writes into ONE Code Mode run: it always
// saves the result as a document, and optionally also remembers it and sends it
// to the person's own Slack DM (slack_send_dm can only message its owner, so
// it runs without asking) — persistence and delivery are a single script step.
const saveAndDeliver = (opts: {
  path: string
  title: string
  fromKey: string
  name?: string
  remember?: string
  dm?: boolean
}) => {
  const base = opts.path.replace(/\.md$/i, "")
  const lines = [
    STAMP,
    `const file = tools.save_artifact({ path: "${base}-" + stamp + ".md", title: "${opts.title} (" + stamp.slice(0, 10) + ")", content: context.${opts.fromKey} })`,
  ]
  const allowedTools = ["save_artifact"]
  if (opts.remember) {
    allowedTools.push("save_memory")
    lines.push(
      `tools.save_memory({ content: context.${opts.fromKey}, source_context: "${opts.remember}" })`
    )
  }
  if (opts.dm) {
    allowedTools.push(SLACK_DM)
    lines.push(
      `tools.${SLACK_DM}({ text: "*${opts.title}*\\n\\n" + String(context.${opts.fromKey} || "") })`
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

// ── Ditto Code steps ────────────────────────────────────────────────────────
//
// execute_agent_job needs approval, and a script step cannot pause to ask: the
// backend refuses to save a script that calls it without pre-authorizing it,
// and pre-authorizing would let a template open PRs unattended. So the step
// that dispatches a job is agentic, and the run parks for the person's Apply.
//
// Two consequences shape these templates:
//   - The reasoning and the dispatch are ONE AI step (scopeAndDispatch): the
//     step that writes the spec also sends it. A separate "dispatch" AI step
//     would be a model call that only forwards a prompt.
//   - Nothing runs after a parked dispatch that reads the job's result. The
//     approval dispatches without waiting (a coding job runs for minutes), so a
//     later step would only ever see a job id. The job reports its own summary
//     and opens its own PR.

const repoSentence = (repo?: boolean | string) =>
  typeof repo === "string"
    ? ` ${repo}`
    : repo
      ? " Set repo_url to inputs.repo_url."
      : ""

// scopeAndDispatch: one AI step that reasons over the gathered context, writes
// a precise spec, and dispatches ONE Ditto Code job with it.
const scopeAndDispatch = (
  name: string,
  reasoning: string,
  opts: { repo?: boolean | string; skip?: boolean } = {}
) => ({
  name,
  kind: "agentic" as const,
  goal: `${reasoning} Then dispatch it: call execute_agent_job exactly once, with prompt set to the complete spec you wrote.${repoSentence(opts.repo)} Do not do the work yourself and call no other tool.${opts.skip ? " If nothing qualifies, call no tool and reply only with the word SKIP." : ""} Reply with the spec and the job id.`,
  allowedTools: ["execute_agent_job"],
  outputKey: "dispatched",
})

// dispatchJob: a template with no reasoning before the job still needs an
// agentic step, only so the dispatch parks for approval. It is the one kind of
// AI step here that does no reasoning; it stays the workflow's ONLY step.
const dispatchJob = (
  name: string,
  instruction: string,
  repo?: boolean | string
) => ({
  name,
  kind: "agentic" as const,
  goal: `Dispatch one Ditto Code job: call execute_agent_job exactly once, with prompt set to the instruction below.${repoSentence(repo)} Do not do the work yourself and do not call any other tool. Reply with the job id.\n\nInstruction: ${instruction} Finish with a short summary of what you changed, whether the tests passed, and anything that needs a human.`,
  allowedTools: ["execute_agent_job"],
  outputKey: "dispatched",
})

export const RECIPE_TEMPLATES: RecipeTemplate[] = withUnattended([
  // ── Everyday ───────────────────────────────────────────────────────────────
  {
    category: "Everyday",
    label: "Weekly review",
    description:
      "Every Monday: compares your week with last week's goals and sets 1–3 new ones. Saved to memory and as a document.",
    schedule: { cronExpr: "0 9 * * 1" },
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
        saveAndDeliver({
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
    category: "Everyday",
    label: "Follow-up tracker",
    description:
      "Finds promises you made in the last two weeks that you haven't closed, and alerts you only when some are still open.",
    schedule: { cronExpr: "0 16 * * 1-5" },
    spec: {
      name: "Follow-up tracker",
      description: "Catch commitments you haven't followed up on",
      steps: [
        gatherStep({
          name: "Recall commitments & what happened since",
          outputKey: "gathered",
          memory: {
            promised: {
              queries: [
                "I promised to",
                "I will send",
                "I need to follow up with",
                "I owe someone a reply",
              ],
              since: "14d",
            },
            done: {
              queries: ["I sent", "I followed up", "done", "I replied to"],
              since: "14d",
            },
          },
        }),
        {
          // The delivery is conditional, so it belongs to the one AI step that
          // judges: it calls notify_me only when something is still open.
          name: "Find open follow-ups & alert me",
          kind: "agentic",
          allowedTools: ["notify_me"],
          goal: 'From the commitments I made (gathered.promised), leave out any that later notes (gathered.done) show I completed. If any remain open, call notify_me once: title "Open follow-ups", body a short list — who, what, and since when — most overdue first. If none remain, call no tool. Either way, reply with the list (or "Nothing open").',
          outputKey: "open",
        },
      ],
    },
  },
  {
    category: "Everyday",
    label: "Daily learning digest",
    description:
      "Each morning: reads the best explainers on a topic in full and saves 3 lessons to memory and a doc.",
    schedule: { cronExpr: "0 7 * * *" },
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
          goal: "From these full sources (gathered.pages), teach me the 3 most useful things about the topic (inputs.topic), concisely, each with a concrete example and a source link.",
          outputKey: "lesson",
        },
        saveAndDeliver({
          name: "Save to memory & keep a copy",
          path: "personal/learning-digest.md",
          title: "Learning digest",
          fromKey: "lesson",
          remember: "recipe: learning digest",
        }),
      ],
    },
  },

  // ── Research & writing ─────────────────────────────────────────────────────
  {
    category: "Research & writing",
    label: "Deep research briefing",
    description:
      "Searches, reads the top sources in full, weaves in your past notes, and writes one briefing — saved and remembered.",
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
            "latest developments in {topic}",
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
          goal: "Using the full source texts (gathered.pages) and my prior notes (gathered.priorNotes), write a briefing on the topic (inputs.topic): a 2-sentence what's-new, the 5 most important findings (each with why it matters and a source link), where there is consensus vs. active debate, how this updates or contradicts my prior notes, and 2 open questions.",
          outputKey: "briefing",
        },
        saveAndDeliver({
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
    category: "Research & writing",
    label: "Company or market brief",
    description:
      "An evidence-based one-pager on a company or market: recent moves, position, strengths, risks, and what to watch.",
    spec: {
      name: "Company or market brief",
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
            "{company} market position, pricing, and main competitors",
            "{company} customer reviews and sentiment",
          ],
          readLimit: 6,
          memory: { mine: ["{company}"] },
        }),
        {
          name: "Write the brief",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "From these full sources (gathered.pages) and anything I already know (gathered.mine), write a one-page brief on the company or market (inputs.company): a short overview, notable recent signals, strengths and risks, and what to watch next. Neutral and evidence-based, citing sources.",
          outputKey: "brief",
        },
        saveAndDeliver({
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
    category: "Research & writing",
    label: "Content idea pipeline",
    description:
      "Pulls this week's trends, checks them against what you've already published, and saves 5 fresh, non-repeating ideas.",
    spec: {
      name: "Content idea pipeline",
      description: "Fresh, non-repeating content ideas from current trends",
      inputSchema: [nicheInput],
      steps: [
        gatherStep({
          name: "Read trends & recall what I've covered",
          outputKey: "gathered",
          web: ["trending topics and discussions in {niche}"],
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
        saveAndDeliver({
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
    category: "Research & writing",
    label: "Newsletter draft",
    description:
      "Blends your notes from the past week with this week's news and drafts a skimmable newsletter.",
    spec: {
      name: "Newsletter draft",
      description: "Draft a newsletter from your notes + read sources",
      inputSchema: [nicheInput],
      steps: [
        gatherStep({
          name: "Recall notes & read the news",
          outputKey: "gathered",
          web: ["notable news in {niche}"],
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
        saveAndDeliver({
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
    category: "Research & writing",
    label: "Publish a post to your blog repo",
    description:
      "Drafts a post from current trends and has Ditto Code add it to your blog repo as a pull request (asks before it runs).",
    spec: {
      name: "Publish a post to your blog repo",
      description: "Trends → draft → blog PR",
      inputSchema: [nicheInput, repoUrlInput],
      steps: [
        gatherStep({
          name: "Read this week's trends",
          outputKey: "gathered",
          web: ["notable news and trends in {niche}"],
          readLimit: 4,
        }),
        scopeAndDispatch(
          "Draft the post & open the PR",
          "Draft a publish-ready blog post from these trends (gathered.pages): a strong title, a short intro, 3 sections, and a takeaway, in Markdown and a clear, friendly voice. The spec for the coding agent is: add this post as a new markdown file under the posts/ (or content/blog/) directory with appropriate front-matter and a slug, then open a pull request — followed by the full post.",
          { repo: true }
        ),
      ],
    },
  },

  // ── Product ────────────────────────────────────────────────────────────────
  {
    category: "Product",
    label: "Competitor watch",
    description:
      "Every Monday: reads what your named competitors shipped, weighs it against your roadmap notes, and saves the implications.",
    schedule: { cronExpr: "0 9 * * 1" },
    spec: {
      name: "Competitor watch",
      description: "What competitors shipped and what it means for us",
      inputSchema: [
        {
          name: "competitors",
          type: "string",
          required: true,
          description: 'Who to watch, e.g. "Notion, Coda, and Airtable"',
        },
      ],
      steps: [
        gatherStep({
          name: "Read coverage & recall our roadmap",
          outputKey: "gathered",
          web: [
            "{competitors} product launches and announcements",
            "{competitors} pricing and positioning changes",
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
          goal: "From the full coverage (gathered.pages) of the competitors (inputs.competitors) and our roadmap notes (gathered.roadmap), summarize what changed for them recently and the implications for us — 3 to 5 bullets, each ending with the 'so what' and whether it should change a priority. Ignore coverage older than a few weeks.",
          outputKey: "brief",
        },
        saveAndDeliver({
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
      "Pulls feedback from your memories and subject clusters, groups it into themes with quotes, and saves the top priorities.",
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
        saveAndDeliver({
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
    label: "Prototype a feature idea",
    description:
      "Turns an idea (yours, or the best one in your notes) into a spec and a runnable prototype built by Ditto Code (asks before it runs).",
    spec: {
      name: "Prototype a feature idea",
      description: "Idea → build spec → working prototype",
      inputSchema: [
        {
          name: "idea",
          type: "string",
          required: false,
          default: "",
          description:
            "The idea to build — leave empty to pick from your notes",
        },
      ],
      steps: [
        gatherStep({
          name: "Recall ideas & context",
          outputKey: "gathered",
          memory: {
            ideas: [
              "product ideas I want to prototype",
              "feature requests worth exploring",
            ],
          },
        }),
        scopeAndDispatch(
          "Write the spec & build it",
          "If an idea was given (inputs.idea), use it; otherwise pick the most promising one from my notes (gathered.ideas). Write a tight build spec for a clickable prototype: the core user flow, the screens, the key interactions, and a simple modern stack — scoped to something buildable in one pass, runnable with a README. If a git repo is connected, the agent opens a pull request; otherwise it returns the code and how to run it."
        ),
      ],
    },
  },

  // ── Engineering ────────────────────────────────────────────────────────────
  {
    category: "Engineering",
    label: "Daily standup prep",
    description:
      "Each weekday morning: turns your recent work notes into a clean Yesterday / Today / Blockers standup.",
    schedule: { cronExpr: "30 8 * * 1-5" },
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
        saveAndDeliver({
          name: "Save the standup",
          path: "engineering/standup.md",
          title: "Daily standup",
          fromKey: "standup",
        }),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Security & dependency watch",
    description:
      "Every Monday: reads new advisories for your stack, cross-references your notes, and saves a triaged action list.",
    schedule: { cronExpr: "0 9 * * 1" },
    spec: {
      name: "Security & dependency watch",
      description: "Weekly CVE / advisory scan cross-referenced to your stack",
      inputSchema: [stackInput],
      steps: [
        gatherStep({
          name: "Search advisories & recall our stack",
          outputKey: "gathered",
          web: [
            "new CVE vulnerabilities and security advisories for {stack}",
            "critical security patches released for {stack}",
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
          goal: "From the fetched advisories (gathered.pages), my stack (inputs.stack), and my stack notes (gathered.stack), list only the recent vulnerabilities likely to affect what I actually run. For each: severity, the affected component, and the exact remediation step. If nothing is relevant, say so plainly.",
          outputKey: "report",
        },
        saveAndDeliver({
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
    label: "Auto-ship a small safe task",
    description:
      "Picks one small, low-risk task from your notes and has a coding agent implement it (asks before it runs).",
    spec: {
      name: "Auto-ship a small task",
      description: "Find a safe, well-scoped task and run a coding agent on it",
      steps: [
        gatherStep({
          name: "Recall noted tasks",
          outputKey: "tasks",
          memory: {
            todos: [
              "engineering tasks or TODOs I noted",
              "small cleanups I want done",
            ],
          },
        }),
        scopeAndDispatch(
          "Scope one task & dispatch it",
          "Pick ONE small, well-scoped, low-risk task from these notes (tasks.todos) and write a precise implementation spec for a coding agent: exactly what to change, the repository (as a GitHub URL, if the notes name one), acceptance criteria, and constraints.",
          { skip: true }
        ),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Dependency upgrade PR",
    description:
      "Reads the release notes and migration guides for your stack, plans a safe upgrade, and has Ditto Code open a tested PR (asks before it runs).",
    spec: {
      name: "Dependency upgrade PR",
      description: "Plan a dependency bump and open a tested PR",
      inputSchema: [stackInput, repoUrlInput],
      steps: [
        gatherStep({
          name: "Read releases & migration guides",
          outputKey: "releases",
          web: [
            "latest stable versions and breaking changes for {stack}",
            "migration guides for recent major releases of {stack}",
          ],
          readLimit: 4,
        }),
        scopeAndDispatch(
          "Plan the upgrade & open the PR",
          "From these release notes and guides (releases.pages), write a safe, ordered dependency-upgrade plan: which packages to bump, in what order, the known breaking changes to handle, and how to verify. The spec for the coding agent is: work on a new branch, apply this plan, run the full test suite, fix what breaks, and open a pull request summarizing the changes and remaining risks — followed by the plan.",
          { repo: true }
        ),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Repo maintenance sweep",
    description:
      "Has Ditto Code update lockfiles, lint, format, and test your repo, and open a chore PR if anything changed (asks before it runs).",
    spec: {
      name: "Repo maintenance sweep",
      description: "Automated housekeeping PR",
      inputSchema: [repoUrlInput],
      steps: [
        dispatchJob(
          "Run the maintenance sweep",
          "Update lockfiles to the latest compatible versions, run the linter with --fix, format the code, and run the test suite. If anything changed and the tests pass, open a chore pull request; otherwise report that the repo is already clean.",
          true
        ),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Test coverage booster",
    description:
      "Has Ditto Code add tests to your least-covered modules and open a PR (asks before it runs).",
    spec: {
      name: "Test coverage booster",
      description: "Add tests to weak spots and open a PR",
      inputSchema: [repoUrlInput],
      steps: [
        dispatchJob(
          "Add missing tests",
          "Find the most important untested or under-tested modules, add focused unit tests for them, make sure the whole suite passes, and open a pull request. Do not change production behavior. In the summary, list which modules got tests and the likely coverage impact.",
          true
        ),
      ],
    },
  },
  {
    // Fan-out runs the multi-agent orchestrator: one Ditto Code agent per item,
    // then its own synthesis of all of them. That synthesis IS the merged
    // report, so no AI step follows it — only the save.
    category: "Engineering",
    label: "Parallel agents on one goal",
    description:
      "Splits a goal across several Ditto Code agents running at once, then merges their results. For a multi-angle audit, or building separate parts at the same time.",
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
          default: "",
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
          // Each worker sees only its own item, so the goal and repo are
          // inlined into every assignment rather than referenced.
          script:
            'const inputs = context.inputs || {}\nconst angles = Array.isArray(inputs.angles) ? inputs.angles : []\nconst repo = inputs.repo_url ? "\\n\\nRepository: " + inputs.repo_url : ""\nreturn angles.map((angle) => "Overall goal: " + (inputs.goal || "") + repo + "\\n\\nYour assignment: " + angle + "\\n\\nWork only on your assignment. Report your findings and any changes you made.")',
          outputKey: "assignments",
        },
        {
          key: "agents",
          name: "Run an agent per assignment",
          kind: "fanout",
          control: {
            sourceKey: "assignments",
            subGoal:
              "Carry out this assignment exactly as written and report what you found and changed. Then combine all the reports into one: a short overall summary, a section per assignment, and any contradictions between them called out explicitly.",
            maxItems: 8,
            concurrency: 4,
          },
          outputKey: "report",
        },
        {
          key: "save",
          name: "Save the report",
          kind: "script",
          script: `${STAMP}\nreturn tools.save_artifact({ path: "reports/parallel-agents-" + stamp + ".md", title: "Parallel agent report", content: typeof context.report === "string" ? context.report : JSON.stringify(context.report, null, 2) })`,
          allowedTools: ["save_artifact"],
          inputMapping: { report: "report" },
        },
      ],
    },
  },

  // ── Flow patterns (graph-shaped: branch, loop, parallel) ───────────────────
  // These showcase the workflow engine — typed inputs, a router that branches
  // and rejoins, a bounded self-revision loop, and parallel gathering. Open the
  // Flow canvas to see the shape.
  {
    category: "Flow patterns",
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
          script: `${STAMP}\nconst brief = context.deepBrief || context.quickBrief\nreturn tools.save_artifact({ path: "research/" + stamp + ".md", title: "Research brief", content: brief })`,
          allowedTools: ["save_artifact"],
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
    category: "Flow patterns",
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
          // A second AI step that earns its place: the critic judges the
          // draft independently, and its verdict drives the loop.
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
          script: `${STAMP}\nreturn tools.save_artifact({ path: "writing/" + stamp + ".md", title: "Draft", content: context.draft })`,
          allowedTools: ["save_artifact"],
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
    category: "Flow patterns",
    label: "Parallel two-source brief",
    description:
      "Searches the web and your memories at the same time, then merges both into one brief. Shows parallel branches that fork and rejoin.",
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
          // A workflow has one entry step, so the fork needs a node to fork
          // from. It does real work: both branches search the queries planned
          // here, so they stay consistent and are edited in one place.
          key: "plan",
          name: "Plan the searches",
          kind: "script",
          script:
            'const t = String((context.inputs && context.inputs.topic) || "").trim()\nreturn { web: [t, t + " latest"], notes: [t, t + " notes"] }',
          outputKey: "plan",
        },
        {
          key: "web",
          name: "Search the web",
          kind: "script",
          allowedTools: ["search_web", "read_links"],
          autoApproveTools: ["read_links"],
          script: `const results = tools.search_web({ queries: context.plan.web })\n${WEB_URLS}\nreturn ${readPages(6)}`,
          inputMapping: { plan: "plan" },
          outputKey: "web",
        },
        {
          key: "mem",
          name: "Recall memories",
          kind: "script",
          allowedTools: ["search_memories"],
          script:
            "return tools.search_memories({ queries: context.plan.notes })",
          inputMapping: { plan: "plan" },
          outputKey: "mem",
        },
        {
          key: "brief",
          name: "Synthesize the brief",
          kind: "agentic",
          allowedTools: [...REASON_ONLY],
          goal: "Write a concise brief on the topic (inputs.topic), combining fresh web sources (web) with my own notes (mem). Call out where they agree or conflict, and keep links.",
          outputKey: "brief",
        },
        {
          key: "save",
          ...saveAndDeliver({
            name: "Save & remember",
            path: "briefs/brief.md",
            title: "Brief",
            fromKey: "brief",
            remember: "parallel brief",
          }),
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
])

// Category order for the picker (any category not listed falls to the end).
// "Quick jobs" are the one-step templates (workflowTemplates.ts); the
// connected-app categories appear only when their tools are in the catalog.
export const RECIPE_TEMPLATE_CATEGORIES = [
  "Quick jobs",
  "Everyday",
  "Research & writing",
  "Product",
  "Engineering",
  "GitHub",
  "Flow patterns",
]

// A minimal view of a catalog tool — matches AutomationTool's relevant fields.
export interface CatalogTool {
  name: string
  group?: string
}

// ── Connected apps ──────────────────────────────────────────────────────────
//
// The same capability comes from different connections under different names:
// native Google (calendar_list_events) vs Composio (googlecalendar__events_list),
// and email can only be READ through Composio Gmail (native Gmail is send-only).
// Templates are written against a capability; buildConnectedTemplates resolves
// it to whichever tool name this person's catalog actually has, and skips the
// template when none does.

const CAL_NATIVE = "calendar_list_events"
const CAL_COMPOSIO = "googlecalendar__events_list"
const GMAIL_FETCH = "gmail__fetch_emails"
const GMAIL_DRAFT = "gmail__create_email_draft"
const SHEETS_READ = "sheets_read"

// A tool result may arrive bare, or wrapped by the connection ({ data: … }).
const UNWRAP =
  "const unwrap = (r, key) => { if (Array.isArray(r)) return r; if (!r) return []; if (Array.isArray(r[key])) return r[key]; if (r.data && Array.isArray(r.data[key])) return r.data[key]; if (Array.isArray(r.data)) return r.data; return [] }"

// calendarSource: events starting in the next `hours`, slimmed to what a brief
// needs, into out.events.
function calendarSource(tool: string, hours: number): GatherSource {
  const args =
    tool === CAL_NATIVE
      ? "{ time_min: now.toISOString(), time_max: end.toISOString(), max_results: 25 }"
      : '{ calendarId: "primary", timeMin: now.toISOString(), timeMax: end.toISOString(), singleEvents: true, orderBy: "startTime", maxResults: 25 }'
  return {
    tools: [tool],
    // Composio's list verb ("events_list") isn't a recognized read verb, so the
    // backend gates it; a read is safe to pre-authorize.
    preauthorize: tool === CAL_COMPOSIO ? [tool] : [],
    lines: [
      UNWRAP,
      `const now = new Date(), end = new Date(now.getTime() + ${hours} * 3600 * 1000)`,
      `out.events = unwrap(tools.call("${tool}", ${args}), "items").map((e) => ({ title: e.summary || "", start: (e.start && (e.start.dateTime || e.start.date)) || "", end: (e.end && (e.end.dateTime || e.end.date)) || "", location: e.location || "", attendees: (e.attendees || []).map((a) => a.displayName || a.email).filter(Boolean), description: String(e.description || "").slice(0, 500) }))`,
    ],
  }
}

// peopleMemories: one memory search over the meeting titles and attendees, so
// the brief can say what I already know about each — the dependency on the
// calendar result is resolved here in code, not by a model call.
const PEOPLE_MEMORIES: GatherSource = {
  tools: ["search_memories"],
  lines: [
    "const who = []",
    'for (const e of out.events) { if (e.title) who.push(e.title); for (const a of e.attendees) { const n = String(a).split("@")[0].replace(/[._]/g, " "); if (who.indexOf(n) === -1) who.push(n) } }',
    "out.aboutThem = who.length ? tools.search_memories({ queries: who.slice(0, 10) }) : { memories: [] }",
  ],
}

// inboxSource: unread, non-promotional mail from the last day into out.inbox.
const inboxSource = (query: string, max: number): GatherSource => ({
  tools: [GMAIL_FETCH],
  lines: [
    UNWRAP,
    `out.inbox = unwrap(tools.call("${GMAIL_FETCH}", { query: ${JSON.stringify(query)}, max_results: ${max} }), "messages").map((m) => ({ id: m.messageId || m.id || "", threadId: m.threadId || "", from: m.sender || m.from || "", subject: m.subject || "", snippet: String(m.messageText || m.snippet || (m.preview && m.preview.body) || "").slice(0, 600) }))`,
  ],
})

// slackMentionsSource: messages that mention me or are addressed to me.
const SLACK_MENTIONS: GatherSource = {
  tools: [SLACK_SEARCH],
  lines: [
    `out.slack = tools.${SLACK_SEARCH}({ query: "@me", since_hours: 24, limit: 30 })`,
  ],
}

export function buildConnectedTemplates(
  catalog: CatalogTool[]
): RecipeTemplate[] {
  const present = new Set(catalog.map((t) => t.name))
  const has = (n: string) => present.has(n)
  const cal = has(CAL_NATIVE)
    ? CAL_NATIVE
    : has(CAL_COMPOSIO)
      ? CAL_COMPOSIO
      : ""
  const gmail = has(GMAIL_FETCH)
  const slackRead = has(SLACK_READ)
  const slackSearch = has(SLACK_SEARCH)
  const dm = has(SLACK_DM)
  const out: RecipeTemplate[] = []

  // The day ahead in one page: calendar + what I know about each meeting, plus
  // unread mail and Slack mentions when those are connected. Delivered to my
  // Slack DM when Slack is connected.
  if (cal) {
    const apps = ["Google Calendar"]
    const sources = [calendarSource(cal, 16), PEOPLE_MEMORIES]
    if (gmail) {
      apps.push("Gmail")
      sources.push(
        inboxSource(
          "is:unread newer_than:1d -category:promotions -category:social",
          15
        )
      )
    }
    if (slackSearch) {
      apps.push("Slack")
      sources.push(SLACK_MENTIONS)
    }
    out.push({
      category: "Everyday",
      label: "Morning brief",
      description: `Each weekday at 7:30: your meetings with what you already know about each one${gmail ? ", the email that needs you" : ""}${slackSearch ? ", and your Slack mentions" : ""} — on one page${dm ? ", sent to your Slack DM" : ""}.`,
      apps,
      schedule: { cronExpr: "30 7 * * 1-5" },
      spec: {
        name: "Morning brief",
        description: "Your day ahead on one page",
        steps: [
          gatherStep({
            name: "Gather today's meetings, mail & mentions",
            outputKey: "day",
            sources,
          }),
          {
            name: "Write the brief",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: `Write my morning brief. Meetings: today's meetings (day.events) in time order — for each, one line of prep from what I already know about the topic or people (day.aboutThem); skip that line when there's nothing useful.${gmail ? " Email: only the messages in day.inbox that ask me something or need a decision, each with sender, one-line gist, and the action." : ""}${slackSearch ? " Slack: mentions in day.slack that need a reply, same format." : ""} End with the single most important thing to get done today. Skimmable; no filler.`,
            outputKey: "brief",
          },
          saveAndDeliver({
            name: dm ? "Save & send to Slack" : "Save the brief",
            path: "daily/morning-brief.md",
            title: "Morning brief",
            fromKey: "brief",
            dm,
          }),
        ],
      },
    })

    // Deeper than the morning brief, per meeting: who is coming, what I know
    // about them, and fresh news about the external companies they're from.
    out.push({
      category: "Everyday",
      label: "Meeting prep",
      description:
        "For your next day of meetings: who's attending, what you already know about them, and fresh news on the companies they're from.",
      apps: ["Google Calendar"],
      schedule: { cronExpr: "0 17 * * 0-4" },
      spec: {
        name: "Meeting prep",
        description: "Prep notes for tomorrow's meetings",
        steps: [
          gatherStep({
            name: "Gather meetings, people & company news",
            outputKey: "prep",
            sources: [
              calendarSource(cal, 24),
              PEOPLE_MEMORIES,
              {
                // External companies come from attendee email domains; the
                // web search for them is planned here, from the calendar
                // result, without a model call.
                tools: ["search_web"],
                lines: [
                  'const personal = ["gmail.com", "googlemail.com", "outlook.com", "hotmail.com", "icloud.com", "yahoo.com", "me.com"]',
                  "const domains = []",
                  'for (const e of out.events) for (const a of e.attendees) { const d = String(a).split("@")[1]; if (d && personal.indexOf(d) === -1 && domains.indexOf(d) === -1) domains.push(d) }',
                  'out.companies = domains.length ? tools.search_web({ queries: domains.slice(0, 5).map((d) => d.split(".")[0] + " company news") }) : { queries: [] }',
                ],
              },
            ],
          }),
          {
            name: "Write the prep notes",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "For each meeting in the next 24 hours (prep.events), write prep notes: the goal of the meeting as best you can tell, who's attending, what I already know about the people and topic (prep.aboutThem), relevant recent news about their companies (prep.companies), and 2-3 questions or points I should raise. Skip meetings with no attendees. If there are no meetings, say so in one line.",
            outputKey: "notes",
          },
          saveAndDeliver({
            name: dm ? "Save & send to Slack" : "Save the prep notes",
            path: "daily/meeting-prep.md",
            title: "Meeting prep",
            fromKey: "notes",
            dm,
          }),
        ],
      },
    })
  }

  // Inbox triage that acts: sorts unread mail and leaves reply DRAFTS in Gmail,
  // written with what I know about each sender. Drafts are never sent, so the
  // draft tool is pre-authorized; I review and send them myself.
  if (gmail && has(GMAIL_DRAFT)) {
    out.push({
      category: "Everyday",
      label: "Inbox triage with reply drafts",
      description:
        "Each weekday morning: sorts your unread mail and leaves reply drafts in Gmail, written with what Ditto knows about each sender. Nothing is sent.",
      apps: ["Gmail"],
      schedule: { cronExpr: "0 8 * * 1-5" },
      spec: {
        name: "Inbox triage with reply drafts",
        description: "Sort unread mail and draft replies",
        steps: [
          gatherStep({
            name: "Fetch unread mail & recall senders",
            outputKey: "mail",
            sources: [
              inboxSource(
                "is:unread newer_than:1d -category:promotions -category:social",
                20
              ),
              {
                tools: ["search_memories"],
                lines: [
                  "const senders = []",
                  'for (const m of out.inbox) { const n = String(m.from).replace(/<.*>/, "").replace(/"/g, "").trim(); if (n && senders.indexOf(n) === -1) senders.push(n) }',
                  "out.aboutSenders = senders.length ? tools.search_memories({ queries: senders.slice(0, 10) }) : { memories: [] }",
                ],
              },
            ],
          }),
          {
            name: "Triage & draft replies",
            kind: "agentic",
            allowedTools: [GMAIL_DRAFT],
            autoApproveTools: [GMAIL_DRAFT],
            goal: `Sort these unread emails (mail.inbox) into Needs a reply, FYI, and Can archive. For each one that needs a reply, call ${GMAIL_DRAFT} with recipient_email set to the sender's address, thread_id set to its threadId, a "Re: " subject, and a short reply in my voice that uses what I know about the sender (mail.aboutSenders). Never promise anything I haven't already committed to; where you'd need a fact you don't have, leave a [bracketed] gap for me. Then reply with the three lists — one line each.`,
            outputKey: "triage",
          },
          saveAndDeliver({
            name: dm ? "Save & send to Slack" : "Save the triage",
            path: "daily/inbox-triage.md",
            title: "Inbox triage",
            fromKey: "triage",
            dm,
          }),
        ],
      },
    })
  }

  // A digest of the Slack channels I can't keep up with, delivered to my DM.
  if (slackRead) {
    out.push({
      category: "Everyday",
      label: "Slack channel digest",
      description:
        "Each weekday: the decisions, questions for you, and action items from the channels you name — in one DM instead of a hundred messages.",
      apps: ["Slack"],
      schedule: { cronExpr: "0 9 * * 1-5" },
      spec: {
        name: "Slack channel digest",
        description: "Decisions, asks, and action items from busy channels",
        inputSchema: [
          {
            name: "channels",
            type: "array",
            required: true,
            description: 'Channels to digest, e.g. ["general","product"]',
          },
        ],
        steps: [
          gatherStep({
            name: "Read the channels",
            outputKey: "gathered",
            sources: [
              {
                tools: [SLACK_READ],
                lines: [
                  "const chans = Array.isArray(context.inputs.channels) ? context.inputs.channels : []",
                  `out.channels = chans.slice(0, 8).map((c) => ({ channel: c, read: tools.${SLACK_READ}({ channel: String(c).replace(/^#/, ""), since_hours: 24, limit: 150 }) }))`,
                ],
              },
            ],
          }),
          {
            name: "Write the digest",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "From the last day of these Slack channels (gathered.channels), write a digest with a section per channel: decisions made, open questions — especially any directed at me — and action items with their owners. Skip chatter. If a channel was quiet, say so in one line.",
            outputKey: "digest",
          },
          saveAndDeliver({
            name: dm ? "Save & send to Slack" : "Save the digest",
            path: "slack/channel-digest.md",
            title: "Slack digest",
            fromKey: "digest",
            dm,
          }),
        ],
      },
    })

    // Feedback lives where customers and the team talk about it.
    out.push({
      category: "Product",
      label: "Feedback from a Slack channel",
      description:
        "Reads a week of your feedback channel, joins it with feedback in your memory, and saves themes with quotes and priorities.",
      apps: ["Slack"],
      schedule: { cronExpr: "0 9 * * 5" },
      spec: {
        name: "Feedback from a Slack channel",
        description: "Weekly feedback themes from Slack + memory",
        inputSchema: [
          {
            name: "channel",
            type: "string",
            required: true,
            description: 'The feedback channel, e.g. "customer-feedback"',
          },
        ],
        steps: [
          gatherStep({
            name: "Read the channel & recall feedback",
            outputKey: "gathered",
            sources: [
              {
                tools: [SLACK_READ],
                lines: [
                  `out.slack = tools.${SLACK_READ}({ channel: String(context.inputs.channel).replace(/^#/, ""), since_hours: 168, limit: 300 })`,
                ],
              },
            ],
            memory: {
              feedback: {
                queries: ["user feedback", "feature requests", "complaints"],
                since: "7d",
              },
            },
          }),
          {
            name: "Cluster into themes",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "Cluster this week's feedback from Slack (gathered.slack) and my notes (gathered.feedback) into themes. For each: a title, roughly how often it came up, 1-2 verbatim quotes, and the outcome people actually want. End with the top 3 priorities and a next step for each.",
            outputKey: "themes",
          },
          saveAndDeliver({
            name: "Save & remember the themes",
            path: "product/slack-feedback.md",
            title: "Feedback themes",
            fromKey: "themes",
            remember: "recipe: slack feedback",
            dm,
          }),
        ],
      },
    })
  }

  // A spreadsheet the person already keeps (budget, pipeline, habit log…): the
  // numbers are computed in code, and the model only comments on them.
  if (has(SHEETS_READ)) {
    out.push({
      category: "Everyday",
      label: "Spreadsheet digest",
      description:
        "Reads a Google Sheet you keep, computes totals and the latest changes in code, and writes a short commentary on what moved.",
      apps: ["Google Sheets"],
      schedule: { cronExpr: "0 9 * * 1" },
      spec: {
        name: "Spreadsheet digest",
        description: "Totals, changes, and what they mean",
        inputSchema: [
          {
            name: "spreadsheet_id",
            type: "string",
            required: true,
            description: "The ID from the sheet's URL (between /d/ and /edit)",
          },
          {
            name: "range",
            type: "string",
            required: false,
            default: "Sheet1!A1:Z500",
            description: "The range to read, in A1 notation",
          },
        ],
        steps: [
          {
            name: "Read the sheet & compute the numbers",
            kind: "script",
            allowedTools: [SHEETS_READ],
            script: `const r = tools.${SHEETS_READ}({ spreadsheet_id: context.inputs.spreadsheet_id, range: context.inputs.range })
const rows = (r && r.values) || []
if (rows.length < 2) return { note: "The range has no data rows." }
const header = rows[0].map(String)
const data = rows.slice(1)
const num = (v) => { const n = Number(String(v).replace(/[$,%\\s]/g, "")); return Number.isFinite(n) ? n : null }
const columns = []
for (let c = 0; c < header.length; c++) {
  const vals = data.map((row) => num(row[c])).filter((n) => n !== null)
  if (vals.length < Math.max(2, data.length / 2)) continue
  const sum = vals.reduce((a, b) => a + b, 0)
  const last = vals[vals.length - 1], prev = vals[vals.length - 2]
  columns.push({ column: header[c], total: sum, average: sum / vals.length, min: Math.min(...vals), max: Math.max(...vals), latest: last, change: last - prev, changePct: prev ? ((last - prev) / Math.abs(prev)) * 100 : null })
}
return { rows: data.length, header: header, columns: columns, latestRow: data[data.length - 1] }`,
            outputKey: "numbers",
          },
          {
            name: "Explain what moved",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "These numbers were computed from my spreadsheet (numbers). Write a short digest: the headline change, the 3 most notable movements (use the computed values — don't recompute), anything unusual, and one suggestion. If numbers.note is set, just report it.",
            outputKey: "digest",
          },
          saveAndDeliver({
            name: dm ? "Save & send to Slack" : "Save the digest",
            path: "sheets/digest.md",
            title: "Spreadsheet digest",
            fromKey: "digest",
            dm,
          }),
        ],
      },
    })
  }

  // Linear through Composio: its list action's arguments come from Composio's
  // schema, so the one AI step calls it itself instead of a script guessing.
  const linear = catalog.find((t) =>
    /^linear__list(_linear)?_issues$/.test(t.name)
  )
  if (linear) {
    out.push({
      category: "Engineering",
      label: "Linear sprint digest",
      description:
        "Summarizes your assigned Linear issues — what's in progress, what's blocked, and what to pick up next — and saves it.",
      apps: ["Linear"],
      schedule: { cronExpr: "0 9 * * 1-5" },
      spec: {
        name: "Linear sprint digest",
        description: "Your Linear issues, prioritized",
        steps: [
          {
            name: "Read my issues & write the digest",
            kind: "agentic",
            allowedTools: [linear.name],
            goal: `Call ${linear.name} once to list the open issues assigned to me. Then write a digest: In progress, Blocked (and on what), and the 3 issues to pick up next with a one-line reason each. Keep it short.`,
            outputKey: "digest",
          },
          saveAndDeliver({
            name: dm ? "Save & send to Slack" : "Save the digest",
            path: "engineering/linear-digest.md",
            title: "Linear digest",
            fromKey: "digest",
            dm,
          }),
        ],
      },
    })
  }

  return withUnattended(out)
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
      category: "Flow patterns",
      label: "OpenRouter balance guard",
      description:
        "Check Ditto's live OpenRouter balance and alert you only when it drops below your threshold. Runs hourly.",
      schedule: { cronExpr: "0 * * * *" },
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
  const apps = ["GitHub"]
  // GitHub search results arrive as a bare list or as { items }.
  const LIST =
    "const list = Array.isArray(res) ? res : res && Array.isArray(res.items) ? res.items : []"

  const out: RecipeTemplate[] = []

  // Read: PRs awaiting my review, prioritized. search_* tools take a single
  // GitHub search `query` string, so they work without owner/repo wiring.
  if (has("search_pull_requests")) {
    out.push({
      category: "GitHub",
      label: "PR review queue digest",
      description:
        "Each weekday morning: the PRs awaiting your review, most urgent first.",
      apps,
      schedule: { cronExpr: "0 9 * * 1-5" },
      spec: {
        name: "PR review queue digest",
        description: "Prioritized digest of PRs awaiting your review",
        steps: [
          {
            // Pre-compute the facts in code (wait-days, ordering) so the
            // agentic step reasons over enriched data instead of raw JSON.
            name: "Find PRs and compute wait times",
            kind: "script",
            allowedTools: [tool("search_pull_requests")],
            script: `const res = tools.call("${tool("search_pull_requests")}", { query: "is:open is:pr review-requested:@me" })
${LIST}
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
            goal: "These pull requests await my review, already sorted by wait time (prs.prs, each with waitDays). List them most-urgent first with a one-line reason each (size, wait time, whether it blocks a release). Keep it short. If prs.note is set, just report it.",
            outputKey: "queue",
          },
          saveAndDeliver({
            name: "Save the digest",
            path: "github/review-queue.md",
            title: "PR review queue",
            fromKey: "queue",
          }),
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
      label: "Stale PR sweep (no AI)",
      description:
        "Flags open PRs untouched for over a week — computed, ranked, and saved entirely in code with zero model cost.",
      apps,
      schedule: { cronExpr: "0 9 * * 1" },
      spec: {
        name: "Stale PR sweep",
        description: "A free, computed report of PRs going stale",
        inputSchema: [repoInput],
        steps: [
          {
            name: "Compute & save the stale list",
            kind: "script",
            allowedTools: [tool("search_pull_requests"), "save_artifact"],
            script: `const res = tools.call("${tool("search_pull_requests")}", { query: "is:open is:pr repo:" + context.inputs.repo })
${LIST}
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
${STAMP}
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
        "Every Friday: turns the week's merged PRs into a friendly, user-facing changelog.",
      apps,
      schedule: { cronExpr: "0 15 * * 5" },
      spec: {
        name: "Merged-PR changelog draft",
        description: "Draft a changelog from recently merged PRs",
        inputSchema: [repoInput],
        steps: [
          {
            name: "Find recently merged PRs",
            kind: "script",
            allowedTools: [tool("search_pull_requests")],
            // The last 7 days, computed at run time.
            script: `const since = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10)\nconst res = tools.call("${tool("search_pull_requests")}", { query: "is:pr is:merged repo:" + context.inputs.repo + " merged:>=" + since })\n${LIST}\nreturn list.map((pr) => ({ title: pr.title || "", body: String(pr.body || "").slice(0, 400), labels: (pr.labels || []).map((l) => l.name || l) }))`,
            outputKey: "merged",
          },
          {
            name: "Write the changelog",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "Turn these merged pull requests (merged) into a user-facing changelog grouped into New, Improved, and Fixed. Friendly and concise, no internal jargon or PR numbers. Leave out purely internal changes (CI, refactors, tests).",
            outputKey: "changelog",
          },
          saveAndDeliver({
            name: "Save the changelog",
            path: "github/changelog.md",
            title: "Changelog",
            fromKey: "changelog",
          }),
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
        "Sorts your GitHub notifications into what needs a reply, a review, or can wait.",
      apps,
      spec: {
        name: "GitHub notifications triage",
        description: "Sort your GitHub notifications by what needs action",
        steps: [
          {
            name: "Fetch notifications",
            kind: "script",
            allowedTools: [tool("list_notifications")],
            script: `const res = tools.call("${tool("list_notifications")}", {})\n${LIST}\nreturn list.map((n) => ({ reason: n.reason || "", title: (n.subject && n.subject.title) || "", type: (n.subject && n.subject.type) || "", repo: (n.repository && n.repository.full_name) || "", updated: n.updated_at || "" }))`,
            outputKey: "notifs",
          },
          {
            name: "Sort by action needed",
            kind: "agentic",
            allowedTools: [...REASON_ONLY],
            goal: "Sort these GitHub notifications (notifs) into three buckets — Needs a reply, Needs a review, and Can wait — with a one-line note on each item. Put the most time-sensitive first.",
            outputKey: "triage",
          },
          saveAndDeliver({
            name: "Save the triage",
            path: "github/notifications.md",
            title: "Notification triage",
            fromKey: "triage",
          }),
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
        "Picks the best actionable item from your memory and opens a GitHub issue (asks before it's filed).",
      apps,
      spec: {
        name: "File an issue from my notes",
        description: "Draft and open a GitHub issue from your notes",
        inputSchema: [repoInput],
        steps: [
          gatherStep({
            name: "Recall noted tasks & bugs",
            outputKey: "notes",
            memory: {
              todos: [
                "engineering tasks or TODOs I noted",
                "bugs I want to file",
              ],
            },
          }),
          {
            name: "Draft and open the issue",
            kind: "agentic",
            goal: `From these notes (notes.todos), pick the single best actionable item and open a GitHub issue in the repository inputs.repo (owner/repo) using the ${tool("create_issue")} tool — a clear title and a body with context and acceptance criteria. If nothing is worth an issue, do nothing and say so.`,
            // Creating an issue is gated, so the run parks for your approval.
            allowedTools: [tool("create_issue")],
            outputKey: "filed",
          },
        ],
      },
    })
  }

  // Flagship end-to-end: an open issue in, an implementation PR out. Pulls ready
  // issues, then ONE AI step picks the best one, writes the spec, and hands it
  // to a Ditto Code job (which parks for approval).
  if (has("search_issues")) {
    out.push({
      category: "GitHub",
      label: "Issue → implementation PR",
      description:
        "Pulls a ready issue, scopes it, and has Ditto Code implement it and open a PR that references it (asks before it runs).",
      apps,
      spec: {
        name: "Issue to implementation PR",
        description: "Turn a ready GitHub issue into an implementation PR",
        inputSchema: [repoInput],
        steps: [
          {
            name: "Find ready issues",
            kind: "script",
            allowedTools: [tool("search_issues")],
            script: `const res = tools.call("${tool("search_issues")}", { query: "is:open is:issue label:ready repo:" + context.inputs.repo })\n${LIST}\nreturn list.map((i) => ({ number: i.number, title: i.title || "", body: String(i.body || "").slice(0, 1500), url: i.html_url || "" }))`,
            outputKey: "issues",
          },
          scopeAndDispatch(
            "Scope the best issue & dispatch it",
            "From these issues (issues), pick the single best-scoped, lowest-risk one to implement now. Write a precise implementation spec: the change, the files likely involved, acceptance criteria, and the tests to add; it must reference the issue number, and the agent must open a pull request that references it and make sure the suite passes.",
            {
              repo: 'Set repo_url to "https://github.com/" followed by inputs.repo.',
              skip: true,
            }
          ),
        ],
      },
    })
  }

  return withUnattended(out)
}

// All catalog-dependent templates, for a gallery that has the tool catalog.
export function buildCatalogTemplates(
  catalog: CatalogTool[]
): RecipeTemplate[] {
  return [
    ...buildConnectedTemplates(catalog),
    ...buildGithubTemplates(catalog),
    ...buildPlatformTemplates(catalog),
  ]
}

// Short, high-value guidance shown on the New Recipe page.
export const RECIPE_TIPS: string[] = [
  "Prefer script steps — they're deterministic and free per run. Use an AI step only when a step needs real reasoning (summarize, judge, write).",
  "Plan once, reason once: gather everything in ONE script step (search, read links, recall memory, call your apps), let ONE AI step think, then ONE script step save and deliver.",
  "When one lookup depends on another (a meeting's attendees → what you know about them), do both in the same script — code resolves the dependency for free; a model call doesn't need to.",
  "A second AI step is fine when it does different work — a critic that judges a draft, a branch, a separate job. It's waste when it only re-summarizes or forwards a prompt.",
  "Thread data with output keys: name a step's result, then read it later as context.<key> in a script (or it's appended to an AI goal).",
  "Keep each AI goal narrow and ask for structured output so the next script can consume it cleanly.",
  "Pin a cheaper model per AI step when the reasoning is light; the per-step cost updates live as you choose.",
  "Script steps are real JavaScript: filter, sort, group, and count with array methods, compute ages and thresholds with Date and Math, and early-return a clear message when nothing qualifies — the run stays free and the output honest.",
  'Gate a step with "Run only if": compare a prior output key (dotted paths like gathered.count reach into objects) and either skip just that step or stop the whole run gracefully.',
  'Timestamp saved artifact paths (e.g. "notes/digest-" + new Date().toISOString().slice(0,10) + ".md") — a fixed path fails to save on the second run, so recurring workflows need a unique filename each run.',
]
