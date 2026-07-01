import type { RecipeWriteSpec } from "@/api/recipes"

// Domain-organized starter recipes. Every step uses only built-in, always-
// available tools (search_memories / search_subjects / save_memory / search_web /
// read_links / save_artifact / execute_agent_job) with their exact argument
// shapes, so a template runs out of the box — the user edits the queries/goals to
// their context. Each follows the script-first pattern: a cheap script fetches,
// one narrow agentic step reasons, a script deterministically saves the result.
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

export const RECIPE_TEMPLATES: RecipeTemplate[] = [
  // ── Engineering ──────────────────────────────────────────────────────────
  {
    category: "Engineering",
    label: "Security & dependency watch",
    description:
      "Scan the web for new vulnerabilities in your stack and save a triaged action list.",
    spec: {
      name: "Security & dependency watch",
      description: "Weekly CVE / advisory scan for your stack, triaged",
      steps: [
        fetchWeb(
          [
            "new CVE vulnerabilities Node.js and npm this week",
            "security advisories for React, Postgres, and common web libraries this week",
          ],
          "advisories"
        ),
        {
          name: "Triage what affects us",
          kind: "agentic",
          goal: "From these advisories, list only the vulnerabilities likely to affect a modern web stack (Node/React/Postgres). For each: severity, what it affects, and the recommended action. Skip anything irrelevant; if nothing is relevant, say so.",
          outputKey: "report",
        },
        saveArtifact(
          "Save the watch report",
          "engineering/security-watch.md",
          "Security watch",
          "report"
        ),
      ],
    },
  },
  {
    category: "Engineering",
    label: "Tech radar (releases & RFCs)",
    description:
      "Track notable releases, breaking changes, and RFCs in your stack, summarized for a senior engineer.",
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
        {
          name: "Summarize the signal",
          kind: "agentic",
          goal: "Summarize the 5 most notable items for a senior engineer — a new release, breaking change, or RFC. One or two sentences each, most impactful first, and include a link when present.",
          outputKey: "radar",
        },
        saveArtifact(
          "Save the radar",
          "engineering/tech-radar.md",
          "Tech radar",
          "radar"
        ),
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

  // ── Product ──────────────────────────────────────────────────────────────
  {
    category: "Product",
    label: "Competitor watch",
    description:
      "Track competitor launches and news, distilled into implications for your roadmap.",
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
        {
          name: "Extract implications",
          kind: "agentic",
          goal: "Summarize what changed for our competitors and the market this week and the implications for our roadmap — 3 to 5 bullets, each ending with the 'so what' for us.",
          outputKey: "brief",
        },
        saveArtifact(
          "Save the brief",
          "product/competitor-watch.md",
          "Competitor watch",
          "brief"
        ),
      ],
    },
  },
  {
    category: "Product",
    label: "User feedback synthesis",
    description:
      "Cluster feedback saved in your memory into themes with quotes and top priorities.",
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
          name: "Cluster into themes",
          kind: "agentic",
          goal: "Cluster this feedback into themes. For each theme: a title, roughly how often it appears, 1-2 representative quotes, and the underlying requested outcome. End with the top 3 priorities.",
          outputKey: "themes",
        },
        saveArtifact(
          "Save the themes",
          "product/feedback-themes.md",
          "Feedback themes",
          "themes"
        ),
      ],
    },
  },
  {
    category: "Product",
    label: "Release notes draft",
    description:
      "Turn what shipped (from your memory) into friendly user-facing release notes.",
    spec: {
      name: "Release notes draft",
      description: "User-facing release notes from what shipped",
      steps: [
        fetchMemories(
          [
            "shipped this week",
            "features merged and released",
            "changes users will notice",
          ],
          "shipped"
        ),
        {
          name: "Write the notes",
          kind: "agentic",
          goal: "Write user-facing release notes from these shipped items, grouped into New, Improved, and Fixed. Friendly and concise, no internal jargon or ticket numbers.",
          outputKey: "notes",
        },
        saveArtifact(
          "Save the notes",
          "product/release-notes.md",
          "Release notes",
          "notes"
        ),
      ],
    },
  },

  // ── Research ─────────────────────────────────────────────────────────────
  {
    category: "Research",
    label: "Topic deep-scan",
    description:
      "Scan the web on a topic and produce an annotated summary with open questions.",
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
        {
          name: "Annotate the findings",
          kind: "agentic",
          goal: "Write an annotated scan of these sources: the key findings, where there is consensus vs. active debate, and 3 open questions worth exploring next.",
          outputKey: "scan",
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
      "Research a company or market and produce a one-page brief of signals and risks.",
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
        {
          name: "Write the brief",
          kind: "agentic",
          goal: "Write a one-page brief: a short overview, notable recent signals, strengths and risks, and what to watch next. Neutral and evidence-based.",
          outputKey: "brief",
        },
        saveArtifact(
          "Save the brief",
          "research/company-brief.md",
          "Company brief",
          "brief"
        ),
      ],
    },
  },

  // ── Content ──────────────────────────────────────────────────────────────
  {
    category: "Content",
    label: "Content idea pipeline",
    description:
      "Turn this week's trends in your niche into 5 ready-to-write content ideas.",
    spec: {
      name: "Content idea pipeline",
      description: "Fresh content ideas from current trends",
      steps: [
        fetchWeb(
          ["trending topics and discussions in <your niche> this week"],
          "trends"
        ),
        {
          name: "Generate ideas",
          kind: "agentic",
          goal: "Propose 5 content ideas from these trends. For each: a working title, the angle, a one-line hook, and the target audience.",
          outputKey: "ideas",
        },
        saveArtifact(
          "Save the ideas",
          "content/ideas.md",
          "Content ideas",
          "ideas"
        ),
      ],
    },
  },
  {
    category: "Content",
    label: "Newsletter draft",
    description:
      "Combine your recent notes and this week's news into a short newsletter draft.",
    spec: {
      name: "Newsletter draft",
      description: "Draft a newsletter from your notes + current news",
      steps: [
        {
          name: "Gather material",
          kind: "script",
          script:
            'const mem = tools.search_memories({ queries: ["things worth sharing", "recent learnings"] })\nconst web = tools.search_web({ queries: ["notable news in <your niche> this week"] })\nreturn { fromMemory: mem, fromWeb: web }',
          outputKey: "material",
        },
        {
          name: "Draft the issue",
          kind: "agentic",
          goal: "Draft a short newsletter from this material: a one-line intro, 3 segments each with a heading and 2-3 sentences, and a closing line. Warm and skimmable.",
          outputKey: "draft",
        },
        saveArtifact(
          "Save the draft",
          "content/newsletter.md",
          "Newsletter draft",
          "draft"
        ),
      ],
    },
  },

  // ── Personal ─────────────────────────────────────────────────────────────
  {
    category: "Personal",
    label: "Weekly review",
    description:
      "Reflect on your week from memory and save a review back to your memories.",
    spec: {
      name: "Weekly review",
      description: "A reflective weekly review, saved to memory",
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
          name: "Write the review",
          kind: "agentic",
          goal: "Write a reflective weekly review: wins, recurring themes, what drained energy, and the open threads to carry into next week.",
          outputKey: "review",
        },
        saveMemory("Save to memory", "review", "recipe: weekly review"),
      ],
    },
  },
  {
    category: "Personal",
    label: "Daily learning digest",
    description:
      "Learn 3 useful things about a topic each day and save them to your memory.",
    spec: {
      name: "Daily learning digest",
      description: "Teach me 3 things about a topic, saved to memory",
      steps: [
        fetchWeb(
          ["best recent explainers and ideas about <a topic you're learning>"],
          "material"
        ),
        {
          name: "Distill the lesson",
          kind: "agentic",
          goal: "Teach me the 3 most useful things from this material, concisely, each with a concrete example.",
          outputKey: "lesson",
        },
        saveMemory("Save to memory", "lesson", "recipe: learning digest"),
      ],
    },
  },
]

// Category order for the picker (any category not listed falls to the end).
export const RECIPE_TEMPLATE_CATEGORIES = [
  "Engineering",
  "Product",
  "Research",
  "Content",
  "Personal",
]

// Short, high-value guidance shown on the New Recipe page.
export const RECIPE_TIPS: string[] = [
  "Prefer script steps — they're deterministic and free per run. Use an agentic step only when a step needs real reasoning (summarize, judge, write).",
  "Thread data with output keys: name a step's result, then read it later as context.<key> in a script (or it's appended to an agentic goal).",
  "Put a script step right after an agentic one to save/format its result, so the model only does the thinking.",
  "Keep each agentic goal narrow and ask for structured output so the next script can consume it cleanly.",
]
