import type { RecipeWriteSpec } from "@/api/recipes"

// Domain-organized starter recipes. Every step uses only built-in, always-
// available tools (search_memories / search_subjects / save_memory / search_web /
// read_links / save_artifact / execute_agent_job) with their exact argument
// shapes, so a template runs out of the box — the user edits the queries/goals to
// their context.
//
// Two shapes of recipe live here:
//   1. Digest/report flows — a cheap script fetches, one narrow agentic step
//      reasons, a script deterministically saves the result.
//   2. End-to-end action flows — the same gather→reason pattern feeds a
//      Ditto Code job (execute_agent_job) that actually RUNS work in a repo
//      (upgrade deps, add tests, build a prototype, open a PR). That coding step
//      is gated, so it parks for the user's approval before it runs — the
//      recipe's value is the precise, context-rich prompt it assembles for it.
export interface RecipeTemplate {
  category: string
  label: string
  description: string
  spec: RecipeWriteSpec
}

// Small helpers to keep the specs readable.
const fetchWeb = (queries: string[], outputKey: string) => ({
  name: "Search the web",
  kind: "script" as const,
  script: `const results = tools.search_web({ queries: ${JSON.stringify(queries)} })\nreturn results`,
  outputKey,
})
const fetchMemories = (queries: string[], outputKey: string) => ({
  name: "Fetch relevant memories",
  kind: "script" as const,
  script: `const found = tools.search_memories({ queries: ${JSON.stringify(queries)} })\nreturn found`,
  outputKey,
})
const saveArtifact = (
  name: string,
  path: string,
  title: string,
  fromKey: string
) => ({
  name,
  kind: "script" as const,
  script: `tools.save_artifact({ path: "${path}", title: "${title}", content: context.${fromKey} })\nreturn "saved " + "${path}"`,
  inputMapping: { [fromKey]: fromKey },
})
const saveMemory = (name: string, fromKey: string, sourceContext: string) => ({
  name,
  kind: "script" as const,
  script: `tools.save_memory({ content: context.${fromKey}, source_context: "${sourceContext}" })\nreturn "saved to memory"`,
  inputMapping: { [fromKey]: fromKey },
})

// dittoCodeJob builds a script step that dispatches a Ditto Code agent job — the
// sandboxed coding harness that runs commands, edits files, and opens PRs.
// promptExpr is a raw JS expression (it may concatenate context.<key> from an
// earlier step). The job is a gated action, so when the recipe runs unattended
// it parks for the user's approval before executing.
const dittoCodeJob = (
  name: string,
  promptExpr: string,
  opts: { repoUrl?: string; fromKey?: string; outputKey?: string } = {}
) => {
  const args = opts.repoUrl
    ? `{ prompt: ${promptExpr}, repo_url: "${opts.repoUrl}" }`
    : `{ prompt: ${promptExpr} }`
  const step: {
    name: string
    kind: "script"
    script: string
    onError: "continue"
    outputKey?: string
    inputMapping?: Record<string, string>
  } = {
    name,
    kind: "script",
    script: `const job = tools.execute_agent_job(${args})\nreturn job`,
    onError: "continue",
  }
  if (opts.outputKey) step.outputKey = opts.outputKey
  if (opts.fromKey) step.inputMapping = { [opts.fromKey]: opts.fromKey }
  return step
}

// dedupeUrls is a pure Code Mode step that flattens web-search results (which may
// be an array-per-query) into a de-duplicated list of the top source URLs — a
// cheap data-wrangling step that keeps the expensive reasoning step small.
const dedupeUrls = (fromKey: string, outputKey: string, limit = 8) => ({
  name: "Collect the top source links",
  kind: "script" as const,
  script: `const items = Array.isArray(context.${fromKey}) ? context.${fromKey} : []
const urls = []
const push = (r) => { if (r && r.url && urls.indexOf(r.url) === -1) urls.push(r.url) }
for (const r of items) { if (Array.isArray(r)) r.forEach(push); else push(r) }
return urls.slice(0, ${limit})`,
  inputMapping: { [fromKey]: fromKey },
  outputKey,
})

// readLinks fetches the full text of a prior step's URL list.
const readLinks = (fromKey: string, outputKey: string) => ({
  name: "Read the sources in full",
  kind: "script" as const,
  script: `const pages = tools.read_links({ urls: context.${fromKey} })\nreturn pages`,
  inputMapping: { [fromKey]: fromKey },
  outputKey,
})

export const RECIPE_TEMPLATES: RecipeTemplate[] = [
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
        fetchWeb(
          [
            "new CVE vulnerabilities Node.js and npm this week",
            "security advisories for React, Postgres, and common web libraries this week",
          ],
          "results"
        ),
        dedupeUrls("results", "urls", 6),
        readLinks("urls", "advisories"),
        fetchMemories(
          ["my stack and dependencies", "past security notes and known risks"],
          "stack"
        ),
        {
          name: "Triage against our stack",
          kind: "agentic",
          goal: "Cross-reference these advisories against my stack notes. List only the vulnerabilities likely to affect what I actually run. For each: severity, the affected component, and the exact remediation step. If nothing is relevant, say so plainly.",
          outputKey: "report",
          inputMapping: { advisories: "advisories", stack: "stack" },
        },
        saveArtifact(
          "Save the watch report",
          "engineering/security-watch.md",
          "Security watch",
          "report"
        ),
        saveMemory(
          "Remember this week's risks",
          "report",
          "recipe: security watch"
        ),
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
        fetchWeb(
          [
            "notable new releases and breaking changes in TypeScript, React, and Postgres this week",
            "important engineering RFCs and proposals this week",
          ],
          "results"
        ),
        dedupeUrls("results", "urls", 6),
        readLinks("urls", "pages"),
        {
          name: "Summarize the signal",
          kind: "agentic",
          goal: "From these full sources, summarize the 5 most notable items for a senior engineer — a new release, breaking change, or RFC. One or two sentences each, most impactful first, and include the link.",
          outputKey: "radar",
          inputMapping: { pages: "pages" },
        },
        saveArtifact(
          "Save the radar",
          "engineering/tech-radar.md",
          "Tech radar",
          "radar"
        ),
        saveMemory("Remember the highlights", "radar", "recipe: tech radar"),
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
        fetchMemories(
          ["what I worked on yesterday", "current blockers", "today's plan"],
          "notes"
        ),
        {
          name: "Draft the standup",
          kind: "agentic",
          goal: "Draft a crisp daily standup from these notes with three sections — Yesterday, Today, Blockers — as short bullets. Omit anything unclear rather than guessing.",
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
          goal: "Pick ONE small, well-scoped, low-risk task from these notes and write a precise implementation prompt for a coding agent: exactly what to change, acceptance criteria, and constraints. If nothing is clearly safe and small, return only the word SKIP.",
          outputKey: "taskPrompt",
        },
        {
          name: "Dispatch the coding agent",
          kind: "script",
          script:
            'if (String(context.taskPrompt).trim() === "SKIP") { return "nothing safe to do this run" }\nconst job = tools.execute_agent_job({ prompt: context.taskPrompt })\nreturn job',
          inputMapping: { taskPrompt: "taskPrompt" },
          onError: "continue",
        },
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
      steps: [
        fetchWeb(
          [
            "latest stable versions and breaking changes for the main dependencies in <your stack>",
            "migration guides for recent major releases of <key dependency>",
          ],
          "releases"
        ),
        {
          name: "Draft the upgrade plan",
          kind: "agentic",
          goal: "Draft a safe, ordered dependency-upgrade plan from this: which packages to bump, in what order, the known breaking changes to handle, and how to verify. Keep it concrete and actionable.",
          outputKey: "plan",
        },
        dittoCodeJob(
          "Open the upgrade PR",
          '"Repository https://github.com/<owner>/<repo>. Apply this dependency-upgrade plan: " + context.plan + " Work on a new branch, run the full test suite, fix any breakage you can, and open a pull request that summarizes the changes and any remaining risks."',
          { repoUrl: "https://github.com/<owner>/<repo>", fromKey: "plan" }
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
      steps: [
        dittoCodeJob(
          "Run the maintenance sweep",
          '"In repository https://github.com/<owner>/<repo>: update lockfiles to the latest compatible versions, run the linter with --fix, format the code, and run the test suite. If anything changed and the tests pass, open a chore pull request; otherwise report that the repo is already clean."',
          { repoUrl: "https://github.com/<owner>/<repo>", outputKey: "job" }
        ),
        {
          name: "Summarize the run",
          kind: "agentic",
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
      steps: [
        dittoCodeJob(
          "Add missing tests",
          '"In repository https://github.com/<owner>/<repo>: find the most important untested or under-tested modules, add focused unit tests for them, make sure the whole suite passes, and open a pull request. Do not change production behavior."',
          { repoUrl: "https://github.com/<owner>/<repo>", outputKey: "job" }
        ),
        {
          name: "Report the impact",
          kind: "agentic",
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
        fetchWeb(
          [
            "product launches and announcements from my top competitors this week",
            "industry news relevant to my product this week",
          ],
          "news"
        ),
        dedupeUrls("news", "urls", 6),
        readLinks("urls", "pages"),
        fetchMemories(
          ["our roadmap and priorities", "our product positioning"],
          "roadmap"
        ),
        {
          name: "Extract implications",
          kind: "agentic",
          goal: "From the full coverage and our roadmap notes, summarize what changed for our competitors and the market this week and the implications for us — 3 to 5 bullets, each ending with the 'so what' and whether it should change a priority.",
          outputKey: "brief",
          inputMapping: { pages: "pages", roadmap: "roadmap" },
        },
        saveArtifact(
          "Save the brief",
          "product/competitor-watch.md",
          "Competitor watch",
          "brief"
        ),
        saveMemory(
          "Remember the takeaways",
          "brief",
          "recipe: competitor watch"
        ),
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
        fetchMemories(
          [
            "user feedback",
            "feature requests",
            "user pain points and complaints",
          ],
          "feedback"
        ),
        {
          name: "Find feedback themes in the graph",
          kind: "script",
          script:
            'const subjects = tools.search_subjects({ queries: ["user feedback", "feature requests", "complaints"] })\nreturn subjects',
          outputKey: "subjects",
        },
        {
          name: "Cluster into themes",
          kind: "agentic",
          goal: "Using both the raw feedback and the discovered subjects, cluster the feedback into themes. For each theme: a title, roughly how often it appears, 1-2 representative quotes, and the underlying requested outcome. End with the top 3 priorities and a recommended next step for each.",
          outputKey: "themes",
          inputMapping: { feedback: "feedback", subjects: "subjects" },
        },
        saveArtifact(
          "Save the themes",
          "product/feedback-themes.md",
          "Feedback themes",
          "themes"
        ),
        saveMemory(
          "Remember the priorities",
          "themes",
          "recipe: feedback synthesis"
        ),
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
        fetchMemories(
          ["shipped this week", "features merged and released"],
          "shipped"
        ),
        {
          name: "Recall our voice",
          kind: "script",
          script:
            'const style = tools.search_memories({ queries: ["previous release notes", "our product tone and voice"] })\nreturn style',
          outputKey: "style",
        },
        {
          name: "Write the notes",
          kind: "agentic",
          goal: "Write user-facing release notes from the shipped items, matching the tone of our previous notes. Group into New, Improved, and Fixed. Friendly and concise, no internal jargon or ticket numbers.",
          outputKey: "notes",
          inputMapping: { shipped: "shipped", style: "style" },
        },
        saveArtifact(
          "Save the notes",
          "product/release-notes.md",
          "Release notes",
          "notes"
        ),
        saveMemory("Remember these notes", "notes", "recipe: release notes"),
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
          goal: "Pick the most promising idea and write a tight build spec for a clickable prototype: the core user flow, the screens, and the key interactions. Keep scope to something buildable in one pass.",
          outputKey: "spec",
        },
        dittoCodeJob(
          "Build the prototype",
          '"Build a working, self-contained web prototype for this feature and make it runnable with a README. Spec: " + context.spec + " Use a simple modern stack. If a git repo is connected, open a pull request; otherwise return the code and how to run it."',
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
      steps: [
        fetchWeb(
          [
            "how <competitor>'s <feature> works, in detail",
            "user complaints and gaps in <competitor>'s <feature>",
          ],
          "research"
        ),
        {
          name: "Teardown + our spec",
          kind: "agentic",
          goal: "From this research, write a short teardown of the competitor's feature and a spec for a better version we could build — what to match, what to improve, and the core user flow.",
          outputKey: "spec",
        },
        dittoCodeJob(
          "Prototype our version",
          '"Build a working prototype of this improved feature, runnable with a README. Spec: " + context.spec',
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
      steps: [
        fetchWeb(
          [
            "<competitor> product launches, pricing, and positioning",
            "<market/category> trends and new entrants this quarter",
            "customer sentiment and reviews for <competitor>",
          ],
          "results"
        ),
        dedupeUrls("results", "urls", 8),
        readLinks("urls", "pages"),
        {
          name: "Write the strategy memo",
          kind: "agentic",
          goal: "From these full sources, write a strategy memo: the competitive landscape, where <competitor> is strong vs. exposed, the 3 clearest opportunities for us, and a recommended next move. Ground each claim in the sources.",
          outputKey: "memo",
          inputMapping: { pages: "pages" },
        },
        saveArtifact(
          "Save the memo",
          "product/market-deep-dive.md",
          "Market deep-dive",
          "memo"
        ),
        {
          name: "Remember the highlights",
          kind: "script",
          script:
            'tools.save_memory({ content: "Market deep-dive:\\n\\n" + context.memo, source_context: "recipe: market deep-dive" })\nreturn "remembered"',
          inputMapping: { memo: "memo" },
          onError: "continue",
        },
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
      steps: [
        fetchWeb(
          [
            "latest developments in <your topic> this week",
            "expert analysis and primary sources on <your topic>",
          ],
          "results"
        ),
        dedupeUrls("results", "urls", 6),
        readLinks("urls", "pages"),
        {
          name: "Recall what I already know",
          kind: "script",
          script:
            'const prior = tools.search_memories({ queries: ["<your topic>", "my prior notes on <your topic>"] })\nreturn prior',
          outputKey: "priorNotes",
        },
        {
          name: "Synthesize the briefing",
          kind: "agentic",
          goal: "Using the full source texts and my prior notes, write a briefing on <your topic>: a 2-sentence what's-new, the 5 most important findings (each with why it matters and a source link), how this updates or contradicts my prior notes, and 2 open questions. This is the only reasoning step — be thorough.",
          outputKey: "briefing",
          // Blend the fetched pages with recalled memory into one synthesis.
          inputMapping: { pages: "pages", priorNotes: "priorNotes" },
        },
        saveArtifact(
          "Save the briefing",
          "research/briefing.md",
          "Research briefing",
          "briefing"
        ),
        {
          name: "Remember the takeaway",
          kind: "script",
          script:
            'tools.save_memory({ content: "Research briefing on <your topic>:\\n\\n" + context.briefing, source_context: "recipe: deep research briefing" })\nreturn "remembered"',
          inputMapping: { briefing: "briefing" },
          onError: "continue",
        },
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
      steps: [
        fetchWeb(
          [
            "state of the art in <your topic>",
            "recent breakthroughs and debates in <your topic>",
          ],
          "sources"
        ),
        dedupeUrls("sources", "urls", 6),
        readLinks("urls", "pages"),
        {
          name: "Annotate the findings",
          kind: "agentic",
          goal: "From these full sources, write an annotated scan: the key findings (each with a source link), where there is consensus vs. active debate, and 3 open questions worth exploring next.",
          outputKey: "scan",
          inputMapping: { pages: "pages" },
        },
        saveArtifact(
          "Save the scan",
          "research/topic-scan.md",
          "Topic scan",
          "scan"
        ),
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
      steps: [
        fetchWeb(
          [
            "<company> latest news, funding, and product moves",
            "<company> market position and main competitors",
          ],
          "raw"
        ),
        dedupeUrls("raw", "urls", 6),
        readLinks("urls", "pages"),
        {
          name: "Write the brief",
          kind: "agentic",
          goal: "From these full sources, write a one-page brief: a short overview, notable recent signals, strengths and risks, and what to watch next. Neutral and evidence-based, citing sources.",
          outputKey: "brief",
          inputMapping: { pages: "pages" },
        },
        saveArtifact(
          "Save the brief",
          "research/company-brief.md",
          "Company brief",
          "brief"
        ),
        saveMemory("Remember the brief", "brief", "recipe: company brief"),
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
      steps: [
        dittoCodeJob(
          "Run the analysis",
          '"Clone repository https://github.com/<owner>/<repo>, run the data-analysis pipeline (or the notebook in the analysis/ directory) against the latest data, and save the resulting charts and a summary of results into the workspace."',
          { repoUrl: "https://github.com/<owner>/<repo>", outputKey: "job" }
        ),
        {
          name: "Interpret the results",
          kind: "agentic",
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
      steps: [
        fetchWeb(
          ["trending topics and discussions in <your niche> this week"],
          "trends"
        ),
        {
          name: "Recall what I've covered",
          kind: "script",
          script:
            'const covered = tools.search_memories({ queries: ["content I have already published", "post ideas I have used"] })\nreturn covered',
          outputKey: "covered",
        },
        {
          name: "Generate ideas",
          kind: "agentic",
          goal: "Propose 5 content ideas from these trends that do NOT repeat what I've already covered. For each: a working title, the angle, a one-line hook, and the target audience.",
          outputKey: "ideas",
          inputMapping: { trends: "trends", covered: "covered" },
        },
        saveArtifact(
          "Save the ideas",
          "content/ideas.md",
          "Content ideas",
          "ideas"
        ),
        saveMemory("Remember the shortlist", "ideas", "recipe: content ideas"),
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
      steps: [
        {
          name: "Gather material",
          kind: "script",
          script:
            'const mem = tools.search_memories({ queries: ["things worth sharing", "recent learnings"] })\nconst web = tools.search_web({ queries: ["notable news in <your niche> this week"] })\nreturn { fromMemory: mem, fromWeb: web }',
          outputKey: "material",
        },
        {
          name: "Read the top links",
          kind: "script",
          script:
            "const web = context.material && context.material.fromWeb ? context.material.fromWeb : []\nconst urls = []\nconst push = (r) => { if (r && r.url && urls.indexOf(r.url) === -1) urls.push(r.url) }\nfor (const r of (Array.isArray(web) ? web : [])) { if (Array.isArray(r)) r.forEach(push); else push(r) }\nreturn urls.length ? tools.read_links({ urls: urls.slice(0, 4) }) : []",
          inputMapping: { material: "material" },
          outputKey: "pages",
        },
        {
          name: "Draft the issue",
          kind: "agentic",
          goal: "Draft a short newsletter from my notes and these read sources: a one-line intro, 3 segments each with a heading and 2-3 sentences, and a closing line. Warm and skimmable.",
          outputKey: "draft",
          inputMapping: { material: "material", pages: "pages" },
        },
        saveArtifact(
          "Save the draft",
          "content/newsletter.md",
          "Newsletter draft",
          "draft"
        ),
        saveMemory("Remember the issue", "draft", "recipe: newsletter"),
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
      steps: [
        fetchWeb(
          ["notable news and trends in <your niche> this week"],
          "trends"
        ),
        {
          name: "Draft the post",
          kind: "agentic",
          goal: "Draft a publish-ready blog post from these trends: a strong title, a short intro, 3 sections, and a takeaway. Markdown, in a clear and friendly voice.",
          outputKey: "post",
        },
        dittoCodeJob(
          "Open the blog PR",
          '"In repository https://github.com/<owner>/<repo>: add this post as a new markdown file under the posts/ (or content/blog/) directory with appropriate front-matter and a slug, then open a pull request. Post: " + context.post',
          { repoUrl: "https://github.com/<owner>/<repo>", fromKey: "post" }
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
        fetchMemories(
          [
            "what I worked on this week",
            "wins and challenges this week",
            "open threads",
          ],
          "week"
        ),
        {
          name: "Recall last week's goals",
          kind: "script",
          script:
            'const last = tools.search_memories({ queries: ["last weekly review", "goals I set for this week"] })\nreturn last',
          outputKey: "lastWeek",
        },
        {
          name: "Write the review",
          kind: "agentic",
          goal: "Write a reflective weekly review that compares this week to the goals from last week's review: wins, recurring themes, what drained energy, progress on prior goals, and open threads — ending with 1-3 concrete goals for next week.",
          outputKey: "review",
          inputMapping: { week: "week", lastWeek: "lastWeek" },
        },
        saveMemory("Save to memory", "review", "recipe: weekly review"),
        saveArtifact(
          "Also keep a copy",
          "personal/weekly-review.md",
          "Weekly review",
          "review"
        ),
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
      steps: [
        fetchWeb(
          ["best recent explainers and ideas about <a topic you're learning>"],
          "material"
        ),
        dedupeUrls("material", "urls", 4),
        readLinks("urls", "pages"),
        {
          name: "Distill the lesson",
          kind: "agentic",
          goal: "From these full sources, teach me the 3 most useful things, concisely, each with a concrete example and a source link.",
          outputKey: "lesson",
          inputMapping: { pages: "pages" },
        },
        saveMemory("Save to memory", "lesson", "recipe: learning digest"),
        saveArtifact(
          "Keep a copy",
          "personal/learning-digest.md",
          "Learning digest",
          "lesson"
        ),
      ],
    },
  },
]

// Category order for the picker (any category not listed falls to the end).
// "GitHub" only ever appears when the user has the GitHub MCP connected — its
// templates are built dynamically by buildGithubTemplates from the live catalog.
export const RECIPE_TEMPLATE_CATEGORIES = [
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
            name: "Find PRs awaiting my review",
            kind: "script",
            script: `const prs = tools.${tool("search_pull_requests")}({ query: "is:open is:pr review-requested:@me" })\nreturn prs`,
            outputKey: "prs",
          },
          {
            name: "Prioritize the queue",
            kind: "agentic",
            goal: "From these pull requests awaiting my review, list them most-urgent first with a one-line reason each (size, how long it's been waiting, whether it blocks a release). Keep it short.",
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
            script: `const issues = tools.${tool("search_issues")}({ query: "is:open is:issue assignee:@me" })\nreturn issues`,
            outputKey: "issues",
          },
          {
            name: "Build a ranked plan",
            kind: "agentic",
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
        steps: [
          {
            name: "Find recently merged PRs",
            kind: "script",
            script: `const merged = tools.${tool("search_pull_requests")}({ query: "is:pr is:merged repo:<owner>/<repo> merged:>=<start-date>" })\nreturn merged`,
            outputKey: "merged",
          },
          {
            name: "Write the changelog",
            kind: "agentic",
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
            script: `const notifs = tools.${tool("list_notifications")}({})\nreturn notifs`,
            outputKey: "notifs",
          },
          {
            name: "Sort by action needed",
            kind: "agentic",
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
        steps: [
          fetchMemories(
            ["engineering tasks or TODOs I noted", "bugs I want to file"],
            "notes"
          ),
          {
            name: "Draft and open the issue",
            kind: "agentic",
            goal: `From these notes, pick the single best actionable item and open a GitHub issue in <owner>/<repo> using the ${tool("create_issue")} tool — a clear title and a body with context and acceptance criteria. If nothing is worth an issue, do nothing.`,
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
        steps: [
          {
            name: "Find ready issues",
            kind: "script",
            script: `const issues = tools.${tool("search_issues")}({ query: "is:open is:issue label:ready repo:<owner>/<repo>" })\nreturn issues`,
            outputKey: "issues",
          },
          {
            name: "Scope the best one",
            kind: "agentic",
            goal: "From these issues, pick the single best-scoped, lowest-risk one to implement now. Write a precise implementation spec: the change, the files likely involved, acceptance criteria, and the tests to add. Reference the issue number. If none are suitable, return only the word SKIP.",
            outputKey: "spec",
          },
          {
            name: "Implement and open a PR",
            kind: "script",
            script:
              'if (String(context.spec).trim() === "SKIP") { return "no suitable issue this run" }\nconst job = tools.execute_agent_job({ prompt: "Repository https://github.com/<owner>/<repo>. Implement this GitHub issue and open a pull request that references it. Add or update tests and make sure the suite passes. Spec: " + context.spec, repo_url: "https://github.com/<owner>/<repo>" })\nreturn job',
            inputMapping: { spec: "spec" },
            onError: "continue",
          },
        ],
      },
    })
  }

  return out
}

// Short, high-value guidance shown on the New Recipe page.
export const RECIPE_TIPS: string[] = [
  "Prefer script steps — they're deterministic and free per run. Use an agentic step only when a step needs real reasoning (summarize, judge, write).",
  "Thread data with output keys: name a step's result, then read it later as context.<key> in a script (or it's appended to an agentic goal).",
  "Put a script step right after an agentic one to save/format its result, so the model only does the thinking.",
  "Keep each agentic goal narrow and ask for structured output so the next script can consume it cleanly.",
  "Watch the projected cost: gather, dedupe, and format with cheap scripts, and spend a single agentic synthesis step on the reasoning — the deep-research templates show the pattern.",
  "Pin a cheaper model per agentic step when the reasoning is light; the per-step cost updates live as you choose.",
]
