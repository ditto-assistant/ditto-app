/**
 * DITTO-2108 stage 4: one fixture per renderer the chat feed can reach, plus
 * the error cases. Pure data, shared by the simulator probe
 * (`simulator-feed-render-coverage.ts`) and the inventory
 * (`chat-feed-render-inventory.ts`, which checks every key a fixture
 * `covers` against the keys it derives from the renderer source).
 *
 * A history fixture is served as the conversations endpoint's raw JSON
 * (`window.__dittoSimulator.seedFeedFixture`), newest pair first, so the
 * app's own schema parses it: a malformed row reaches the app exactly as a
 * backend would send it. A stream fixture publishes raw socket frames through
 * the in-page server (`publishFrame`), so they carry event ids and replay on
 * a reconnect. Every fixture names a marker the oracle must find rendered;
 * that is what proves the case reached its renderer rather than a fallback.
 */

import genUIBackendResult from "../../src/components/chat-message/__fixtures__/genUIBackendResult.json"
import servedViews from "../../src/components/chat-message/served-views.json"

export type Part = Record<string, unknown>

/** What the oracle checks after the fixture settles. */
export interface FeedExpectation {
  /** Text that must be rendered somewhere in the feed. */
  text?: string[]
  /**
   * Text that must be rendered OUTSIDE a `<pre>`/`<code>` block: a card
   * renders its fields as UI, the generic fallback dumps JSON into a `<pre>`.
   */
  asUI?: string[]
  /** Selectors that must match inside the feed. */
  selector?: string[]
  /** Text that must NOT be rendered (e.g. raw error text). */
  absentText?: string[]
  /** `.message-pair` rows the fixture must render (exact). */
  rows?: number
  /** The feed shows its whole-thread error state instead of rows. */
  feedError?: boolean
  /** data-turn-phase values that must be observed while the case runs. */
  phases?: string[]
}

export type StreamStep =
  | { frame: Record<string, unknown>; waitMs?: number }
  | { action: "dropSocket" | "closeSocket"; waitMs?: number }
  /** Save pairs to the thread's history (what the backend persists). */
  | { append: unknown[]; waitMs?: number }

/** Save the streamed turn as a pair, then end the stream naming it. */
const saveAndFinish = (
  pairID: string,
  reply: string,
  seq: number
): StreamStep[] => [
  { append: [pair(pairID, "", reply)] },
  {
    frame: { type: "pair.created", seq, id: pairID, data: { pairID } },
  },
  {
    frame: { type: "stream.done", seq: seq + 1, data: { pairID } },
    waitMs: 1200,
  },
]

export interface FeedFixture {
  id: string
  /** Inventory keys this fixture exercises (see the inventory script). */
  covers: string[]
  /**
   * Covered by an existing scroll-harness scenario instead of this probe
   * (the probe skips it; the coverage table cites that scenario).
   */
  coveredBy?: string
  /** Why the case exists, in one line; shown in the coverage table. */
  note: string
  /** Raw conversations items, newest first. */
  items?: unknown[]
  /** Open a thread the simulator already seeds instead. */
  thread?: string
  /** Frames published after the thread opens (real chat socket). */
  stream?: StreamStep[]
  /**
   * Console errors the case is expected to log (substring match), each with
   * the reason in the fixture's note: e.g. the app's own schema rejecting a
   * deliberately malformed page.
   */
  allowConsole?: string[]
  /** Feature flags the case turns on for its tab (and back off after). */
  flags?: string[]
  /** Images under /qa-media/ answer slowly (4 s) or fail (404). */
  media?: "slow" | "broken"
  /** Scroll up to the middle before the slow content lands. */
  readMidHistory?: boolean
  /**
   * The case needs the backend (moderation, live mode, real providers); the
   * simulator can only show the client half. Reported, not skipped silently.
   */
  backendOnly?: string
  expect: FeedExpectation
}

let pairSequence = 0
const at = (minute: number) =>
  `2026-10-30T12:${String(minute % 60).padStart(2, "0")}:00.000Z`

/** One saved pair in the conversations wire shape. */
export const pair = (
  id: string,
  input: Part[] | string,
  output: Part[] | string,
  extra: Record<string, unknown> = {}
) => ({
  id,
  timestamp: at(pairSequence++),
  score: 1,
  vector_distance: 0,
  depth: 0,
  input: typeof input === "string" ? [text(input)] : input,
  output: typeof output === "string" ? [text(output)] : output,
  ...extra,
})

export const text = (content: string): Part => ({ type: "text", content })
const call = (id: string, name: string, args: unknown): Part => ({
  type: "tool_call",
  content: "",
  toolCall: {
    id,
    name,
    args: typeof args === "string" ? args : JSON.stringify(args),
  },
})
const result = (
  id: string,
  output: unknown,
  originToolName?: string
): Part => ({
  type: "tool_result",
  content: "",
  toolCallResponse: {
    id,
    output: typeof output === "string" ? output : JSON.stringify(output),
    ...(originToolName ? { originToolName } : {}),
  },
})
/** A tool call and its result in one reply, the shape history returns. */
const tool = (
  id: string,
  name: string,
  args: unknown,
  output: unknown,
  lead = "Let me check."
): Part[] => [text(lead), call(id, name, args), result(id, output, name)]
/** A result whose call is not in the parts (renders on its own). */
const orphan = (id: string, name: string, output: unknown): Part[] => [
  text("Here is what came back."),
  result(id, output, name),
]

const media = (name: string) => `/qa-media/${name}.svg`
/** Less common audio types that share the same player as wav and mp3. */
const UNCOMMON_AUDIO = [
  "audio/aac",
  "audio/flac",
  "audio/m4a",
  "audio/mpga",
  "audio/opus",
  "audio/pcm",
  "audio/x-aac",
  "audio/x-m4a",
  "audio/x-wav",
]
const absoluteMedia = (name: string) => `http://__ORIGIN__/qa-media/${name}.svg`

const MARKDOWN_ALL = [
  "# QA heading one",
  "",
  "Paragraph with **bold**, _emphasis_, ~~strike~~ and `inline code`.",
  "",
  "> QA quoted line",
  "",
  "- [x] QA done task",
  "- [ ] QA open task",
  "",
  "1. First",
  "2. Second",
  "",
  "| QA col | Value |",
  "| --- | --- |",
  "| a | 1 |",
  "",
  "```python",
  "print('QA code block')",
  "```",
  "",
  "Inline math $a^2 + b^2 = c^2$ and display:",
  "",
  "$$\\int_0^1 x\\,dx$$",
  "",
  "[QA external link](https://example.com/qa) and [QA memory](ditto://memory/qa-mem-1)",
  "",
  '<span style="color: red">QA styled html</span>',
  "",
  "---",
].join("\n")

const LONG_LINE = `QA-unbroken-${"x".repeat(1200)}`
const WIDE_TABLE = [
  `| ${Array.from({ length: 24 }, (_, i) => `Column ${i}`).join(" | ")} |`,
  `| ${Array.from({ length: 24 }, () => "---").join(" | ")} |`,
  `| ${Array.from({ length: 24 }, (_, i) => `cell-${i}-QA-wide`).join(" | ")} |`,
].join("\n")

export const FEED_FIXTURES: FeedFixture[] = [
  /* ----------------------------- text & markdown ----------------------------- */
  {
    id: "markdown-every-feature",
    covers: [
      "part:text",
      "timeline:memory",
      "state:final",
      "md:code",
      "md:blockquote",
      "md:codespan",
      "md:html",
      "md:link",
      "md:table",
      "md:tasklist",
      "md:math",
      "md:ditto-link",
    ],
    note: "Every markdown feature the renderer wires, in one reply.",
    items: [pair("qa-md-1", "Show me markdown", MARKDOWN_ALL)],
    expect: {
      text: ["QA heading one", "QA quoted line", "QA styled html"],
      phases: ["final"],
      selector: [
        ".markdown-content table",
        ".markdown-content pre code",
        '.markdown-content input[type="checkbox"]',
        ".markdown-content blockquote",
        '.markdown-content a[href="https://example.com/qa"]',
        ".markdown-content .katex",
      ],
    },
  },
  {
    id: "markdown-image-and-context-mention",
    covers: ["md:image", "md:context-mention"],
    note: "A markdown image and a ditto-context:// mention chip.",
    media: "slow",
    items: [
      pair(
        "qa-md-img",
        "Show an image inline",
        `Here: ![QA inline image](${absoluteMedia("md-inline")})\n\nAlso see [Roadmap](ditto-context://artifact/qa-artifact-1).`
      ),
    ],
    expect: {
      selector: ['.markdown-content img[alt="QA inline image"]'],
    },
  },
  {
    id: "legacy-content-only-pair",
    covers: ["row:legacy-content"],
    note: "A pre-v2 pair (legacy prompt/response fields, no parts). The schema drops those fields and the feed draws only parts, so this is an empty row: ChatMessage's legacy-content branch is not reachable from the feed.",
    items: [
      {
        id: "qa-legacy-1",
        timestamp: at(1),
        score: 1,
        vector_distance: 0,
        depth: 0,
        prompt: "QA legacy prompt",
        response: "QA legacy response",
      },
    ],
    expect: { rows: 1, absentText: ["QA legacy response"] },
  },
  {
    id: "empty-reply",
    covers: ["row:empty-reply"],
    note: "A saved pair whose reply has no parts at all.",
    items: [pair("qa-empty-1", "QA empty prompt", [])],
    expect: { text: ["QA empty prompt"], rows: 1 },
  },
  {
    id: "very-long-reply",
    covers: ["huge:long-text"],
    note: "A 200 KB markdown reply (many blocks).",
    items: [
      pair(
        "qa-long-1",
        "Write a lot",
        Array.from(
          { length: 400 },
          (_, i) =>
            `## QA section ${i}\n\nLorem ipsum dolor sit amet, consectetur adipiscing elit. ${"Sed do eiusmod tempor incididunt ut labore. ".repeat(8)}`
        ).join("\n\n")
      ),
    ],
    expect: { text: ["QA section 0", "QA section 399"] },
  },
  {
    id: "unbroken-long-line-and-wide-table",
    covers: ["huge:overflow"],
    note: "A 1,200-character unbroken token, a 24-column table and a long code line: no page-wide horizontal scroll.",
    items: [
      pair(
        "qa-wide-1",
        "Overflow",
        `${LONG_LINE}\n\n${WIDE_TABLE}\n\n\`\`\`\n${"const qa = 1; ".repeat(120)}\n\`\`\``
      ),
    ],
    expect: { text: ["cell-0-QA-wide"] },
  },

  /* ---------------------------------- media --------------------------------- */
  {
    id: "single-image-slow",
    covers: ["part:image", "media:slow"],
    note: "One image part that takes 4 s to load, read from mid-history.",
    media: "slow",
    readMidHistory: true,
    items: [
      pair(
        "qa-img-1",
        [
          text("QA one slow image"),
          { type: "image", content: media("slow-one"), alt: "QA slow image" },
        ],
        "Got it."
      ),
      ...Array.from({ length: 6 }, (_, i) =>
        pair(
          `qa-img-filler-${i}`,
          `Filler question ${i}`,
          `Filler answer ${i}. ${"Some words to take up room. ".repeat(10)}`
        )
      ),
    ],
    expect: { selector: ['img[alt="QA slow image"]'] },
  },
  {
    id: "image-group-broken",
    covers: ["part:image-group", "media:broken"],
    note: "Three images that all fail to load (404): the group keeps its frame.",
    media: "broken",
    items: [
      pair(
        "qa-imgs-1",
        [
          text("QA three broken images"),
          { type: "image", content: media("broken-a"), alt: "QA broken a" },
          { type: "image", content: media("broken-b"), alt: "QA broken b" },
          { type: "image", content: media("broken-c"), alt: "QA broken c" },
        ],
        "Those are the screenshots."
      ),
    ],
    expect: { text: ["QA three broken images"] },
  },
  {
    id: "existing-image-gallery",
    covers: ["part:image-group", "part:image"],
    note: "The simulator's seeded gallery thread (slow wide/portrait/square images).",
    thread: "sim-images-gallery",
    expect: { selector: [".message-pair img"] },
  },
  {
    id: "generated-image",
    covers: ["part:tool_result_image", "tool:create_image"],
    note: "The seeded generated-image thread (create_image result).",
    thread: "sim-generated-image-qa",
    expect: { selector: [".message-pair img"] },
  },
  {
    id: "generated-image-in-progress-and-broken",
    covers: ["part:tool_result_image", "media:broken"],
    note: "A create_image result still empty (in progress) and one whose URL fails.",
    media: "broken",
    items: [
      pair("qa-genimg-1", "Draw two things", [
        call("qa-ci-1", "create_image", { prompt: "a cat" }),
        {
          type: "tool_result_image",
          content: "",
          toolCallResponse: {
            id: "qa-ci-1",
            output: JSON.stringify({ title: "QA pending image" }),
            originToolName: "create_image",
          },
        },
        call("qa-ci-2", "create_image", { prompt: "a dog" }),
        {
          type: "tool_result_image",
          content: absoluteMedia("broken-gen"),
          toolCallResponse: {
            id: "qa-ci-2",
            output: JSON.stringify({ title: "QA broken generated" }),
            originToolName: "create_image",
          },
        },
      ]),
    ],
    expect: { rows: 1 },
  },
  {
    id: "files-and-audio",
    covers: [
      "part:application/pdf",
      "part:text/markdown",
      "part:text/csv",
      "part:audio/mpeg",
      "part:audio/wav",
      "part:audio/mp3",
      "part:audio/mp4",
      "part:audio/ogg",
      "part:audio/webm",
    ],
    note: "PDF, markdown and CSV attachments and every audio type with a player.",
    items: [
      pair(
        "qa-files-1",
        [
          text("QA files attached"),
          {
            type: "application/pdf",
            content: media("doc"),
            originalFilename: "qa-report.pdf",
          },
          {
            type: "text/markdown",
            content: media("notes"),
            originalFilename: "qa-notes.md",
          },
          {
            type: "text/csv",
            content: media("table"),
            originalFilename: "qa-table.csv",
          },
          {
            type: "audio/mpeg",
            content: media("voice"),
            originalFilename: "qa-voice.mp3",
          },
          {
            type: "audio/wav",
            content: media("voice2"),
            originalFilename: "qa-voice.wav",
          },
          ...["audio/mp3", "audio/mp4", "audio/ogg", "audio/webm"].map(
            (type, index) => ({
              type,
              content: media(`voice-extra-${index}`),
              originalFilename: `qa-voice-${index}`,
            })
          ),
        ],
        "Read them."
      ),
    ],
    expect: {
      text: ["qa-report.pdf", "qa-notes.md", "qa-table.csv"],
      selector: ["audio"],
    },
  },
  {
    id: "word-and-uncommon-audio",
    covers: [
      "type:application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ...UNCOMMON_AUDIO.map((type) => `type:${type}`),
    ],
    note: "A Word attachment stays downloadable and every uncommon audio type keeps its player.",
    items: [
      pair(
        "qa-word-audio-1",
        [
          text("QA Word and audio attachments"),
          {
            type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            content: media("doc"),
            originalFilename: "qa-letter.docx",
          },
          ...UNCOMMON_AUDIO.map((type, index) => ({
            type,
            content: media(`voice-uncommon-${index}`),
            originalFilename: `qa-uncommon-${index}`,
          })),
        ],
        "Received."
      ),
    ],
    expect: {
      text: [
        "QA Word and audio attachments",
        "qa-letter.docx",
        "qa-uncommon-0",
        "qa-uncommon-8",
      ],
      selector: ["audio"],
    },
  },
  {
    id: "unknown-part-type",
    covers: ["part:default", "error:unknown-part"],
    note: "A reply made only of a part type this build does not know.",
    items: [
      pair("qa-unknown-1", "QA unknown part prompt", [
        { type: "hologram/v9", content: "QA-should-not-render-raw" },
      ]),
    ],
    expect: {
      text: [
        "QA unknown part prompt",
        "This reply has content this version of Ditto can't show.",
      ],
      absentText: ["QA-should-not-render-raw", "No reply was saved."],
    },
  },
  {
    id: "unknown-part-beside-text",
    covers: ["part:default", "error:unknown-part"],
    note: "An unknown part between two text parts: the text still renders.",
    items: [
      pair("qa-unknown-2", "QA mixed parts", [
        text("QA before unknown."),
        { type: "x-future-widget", content: "{}" },
        text("QA after unknown."),
      ]),
    ],
    expect: { text: ["QA before unknown.", "QA after unknown."] },
  },

  /* ------------------------------ tools and cards ---------------------------- */
  {
    id: "seeded-tool-status",
    covers: ["tool:generic", "result:error", "result:no-result"],
    note: "The seeded tool-status thread: done, rate-limited error and interrupted calls.",
    thread: "sim-tool-status",
    expect: { text: ["PR #42 is open"] },
  },
  {
    id: "discord-read-transcript",
    covers: ["tool:generic"],
    note: "A connected-chat read (DITTO-2216): one collapsed tool row whose expanded result is transcript bubbles, not JSON.",
    items: [
      pair("qa-discord-1", "What's going on in #miners?", [
        call("qa-dc-1", "discord_read_messages", {
          connection_id: "702d16c8-402f-479c-bf45-907fbc26c756",
          account_binding: "qa-binding",
          session_id: "chan-miners",
        }),
        result(
          "qa-dc-1",
          {
            messages: [
              { text: "Restarted it, back up now", sender_name: "Sam" },
              { text: "Logs show an OOM at 03:12", sender_name: "Sam" },
              { text: "Miner 7 is down again", sender_name: "Priya" },
            ],
            has_more: false,
            synced_mirror_only: true,
          },
          "discord_read_messages"
        ),
        text(
          "Miner 7 went down after an OOM; Sam restarted it and it is back up."
        ),
      ]),
    ],
    expect: { text: ["Read Discord messages", "Sam restarted it"] },
  },
  {
    id: "tool-error-orphan",
    covers: ["result:error"],
    note: "A tool result carrying an error object, with its call missing.",
    items: [
      pair(
        "qa-toolerr-1",
        "Read my calendar",
        orphan("qa-te-1", "google_calendar__list_events", {
          error: { message: "QA upstream 503", code: "upstream_unavailable" },
          hint: "Try again in a minute.",
        })
      ),
    ],
    expect: { text: ["upstream_unavailable"] },
  },
  {
    id: "tool-call-never-answered",
    covers: ["result:no-result", "error:tool-timeout"],
    note: "A finished turn whose tool call never got a result (a timeout).",
    items: [
      pair("qa-timeout-1", "Search the web", [
        text("Searching."),
        call("qa-to-1", "search_web", { query: "QA timeout" }),
      ]),
    ],
    expect: { text: ["Searching."] },
  },
  {
    id: "tool-call-bad-json-args",
    covers: ["tool:generic", "error:malformed-args"],
    note: "A tool call whose args are not JSON.",
    items: [
      pair("qa-badargs-1", "Run it", [
        text("Running."),
        call("qa-ba-1", "run_code", "{not json"),
        result("qa-ba-1", "ok", "run_code"),
      ]),
    ],
    expect: { text: ["Running."] },
  },
  {
    id: "run-code",
    covers: [
      "tool:run_code",
      "result:run_code",
      "part:tool_call",
      "part:tool_result",
    ],
    note: "Code mode: script plus a return/console/error envelope.",
    items: [
      pair(
        "qa-rc-1",
        "Compute",
        tool(
          "qa-rc-1",
          "run_code",
          { code: "return 1 + 1 // QA script" },
          { return: { qa: "QA return value" }, console: ["QA console line"] }
        )
      ),
    ],
    expect: { rows: 1, selector: ['[data-testid="code-mode-script"]'] },
  },
  {
    id: "large-tool-result",
    covers: ["result:large", "huge:tool-output"],
    note: "A 200 KB tool result, an orphan so it renders on its own.",
    items: [
      pair(
        "qa-large-1",
        "Dump it",
        orphan("qa-lg-1", "fetch_url", "QA large ".repeat(25_000))
      ),
    ],
    expect: { text: ["Large tool result"] },
  },
  {
    id: "search-results-queries",
    covers: ["result:queries", "tool:search_subjects"],
    note: "Web and subject search results grouped by query.",
    items: [
      pair(
        "qa-q-1",
        "Look it up",
        orphan("qa-q-1", "search_web", {
          queries: [
            {
              query: "QA query one",
              rationale: "why",
              results: [
                {
                  url: "https://example.com/a",
                  title: "QA result title",
                  description: "d",
                },
              ],
            },
          ],
        })
      ),
      pair(
        "qa-q-2",
        "Subjects",
        orphan("qa-q-2", "search_subjects", {
          queries: [
            {
              query: "QA subject query",
              results: [
                {
                  id: "subj-1",
                  name: "QA subject name",
                  description: "",
                  pairCount: 3,
                },
              ],
            },
          ],
        })
      ),
    ],
    expect: { text: ["QA query one", "QA subject query"] },
  },
  {
    id: "fetched-memories-and-pages",
    covers: ["result:memories", "result:results"],
    note: "Fetched memories and pages read.",
    items: [
      pair(
        "qa-mem-1",
        "Recall",
        orphan("qa-m-1", "fetch_memories", {
          memories: [
            { id: "m1", timestamp: at(3), summary: "QA fetched memory" },
          ],
        })
      ),
      pair(
        "qa-pages-1",
        "Read",
        orphan("qa-p-1", "read_links", {
          results: [{ url: "https://example.com/p", title: "QA page read" }],
        })
      ),
    ],
    expect: { text: ["Fetched memories", "Pages read"] },
  },
  {
    id: "generic-orphan-results",
    covers: ["result:generic"],
    note: "Orphan results: a JSON object, an XML string and plain markdown.",
    items: [
      pair(
        "qa-gen-1",
        "Generic",
        orphan("qa-g-1", "github__list_issues", { qaIssues: ["QA issue one"] })
      ),
      pair(
        "qa-gen-2",
        "XML",
        orphan(
          "qa-g-2",
          "memory_search",
          "<memories><m>QA xml memory</m></memories>"
        )
      ),
      pair(
        "qa-gen-3",
        "Plain",
        orphan("qa-g-3", "notes", "QA plain **markdown** result")
      ),
    ],
    expect: { rows: 3, text: ["QA issue one", "QA xml memory", "QA plain"] },
  },
  {
    id: "tool-search-results",
    covers: ["tool:search_tools", "result:tool-search"],
    note: "search_tools signature list.",
    items: [
      pair(
        "qa-ts-1",
        "What can you do",
        tool(
          "qa-ts-1",
          "search_tools",
          { query: "QA calendar" },
          "2 tool(s).\nmcp.calendar.list(): Events\n  // QA list events\nmcp.calendar.create(title: string): Event\n  // create an event"
        )
      ),
    ],
    expect: { selector: ['[data-testid="tool-search-results"]'] },
  },
  {
    id: "artifacts-result",
    covers: ["tool:artifacts", "result:artifacts"],
    note: "An artifacts tool result with one file.",
    items: [
      pair(
        "qa-art-1",
        "Save it",
        tool(
          "qa-art-1",
          "artifacts",
          { operation: "create" },
          {
            operation: "create",
            artifact: {
              id: "qa-art-id",
              agentId: "main",
              title: "QA artifact title",
              path: "/qa.md",
              revision: 1,
            },
          }
        )
      ),
    ],
    expect: { text: ["QA artifact title"] },
  },
  {
    id: "ask-user-question",
    covers: ["tool:AskUserQuestion"],
    note: "AskUserQuestion pending (no answer) and answered.",
    items: [
      pair("qa-ask-1", "Plan my trip", [
        call("qa-ask-1", "AskUserQuestion", {
          questions: [
            {
              question: "QA which city?",
              header: "City",
              multiSelect: false,
              options: [{ label: "Lisbon" }, { label: "Porto" }],
            },
          ],
        }),
      ]),
    ],
    expect: {
      selector: ['[data-testid="ask-user-question"]'],
      text: ["QA which city?"],
    },
  },
  {
    id: "seeded-inference-traces",
    covers: [
      "row:inference-trace",
      "tool:AskUserQuestion",
      "inference:chat",
      "inference:aside",
    ],
    note: "The seeded Router inference thread: chat, AskUserQuestion and aside turns.",
    // The simulator does not serve /api/v5/sessions/<id> (remote session
    // access); the header's lookup fails its schema (a mock gap, see report).
    allowConsole: ["/api/v5/sessions/"],
    thread: "external:inference-sim-named",
    expect: { selector: ['[data-testid="inference-trace-turn"]'] },
  },
  {
    id: "gen-ui-card",
    covers: ["card:gen_ui", "tool:gen_ui"],
    note: "The backend's gen_ui contract fixture.",
    items: [
      pair(
        "qa-genui-1",
        "Log my workout",
        tool("qa-gu-1", "gen_ui", {}, genUIBackendResult, "Here you go.")
      ),
    ],
    expect: { rows: 1, asUI: ["Log today's session"] },
  },
  {
    id: "skill-import-card",
    covers: ["card:skill_imported", "tool:import_skill"],
    note: "A saved skill remains usable in chat after reloading its tool result.",
    items: [
      pair(
        "qa-skill-import",
        "Import this skill",
        tool(
          "qa-import",
          "import_skill",
          {},
          {
            kind: "skill_imported",
            status: "created",
            type: "skill",
            name: "weekly-report",
            source: "SKILL.md",
            invocation: "/weekly-report",
            agentId: "main",
            kgId: "user_memories_sim-user-001",
            revision: 1,
          }
        )
      ),
    ],
    expect: {
      rows: 1,
      asUI: ["Skill saved", "SKILL.md", "Copy command"],
      text: ["From SKILL.md", "/weekly-report"],
      selector: ['[data-generative-card-kind="skill_imported"]'],
    },
  },
  {
    id: "billing-control-card",
    covers: ["card:billing_control"],
    note: "The manage_billing gen-UI card (billing_control), only shown for that tool.",
    items: [
      pair(
        "qa-billing-1",
        "Show my plan",
        tool(
          "qa-bc-1",
          "manage_billing",
          {},
          {
            ...genUIBackendResult,
            kind: "billing_control",
            uiId: "qa-billing-ui",
            title: "QA billing card",
            // A billing card carries server facts only: no generated actions
            // or inputs (BillingControlTransportSchema).
            sections: [{ type: "facts", title: "Plan", body: "", items: [] }],
            actions: [],
            inputs: [],
            // The contract fixture's A2UI surface is keyed by its own uiId.
            a2ui: undefined,
            billingControl: { kind: "billing", view: "overview" },
          }
        )
      ),
    ],
    expect: { rows: 1, asUI: ["QA billing card"] },
  },
  {
    id: "folded-thread-marker",
    covers: ["timeline:folded-thread"],
    note: "Folded chat pills preserve rows, composer and draft across navigation.",
    coveredBy: "folded-thread-pills-keep-composer-and-rows",
    expect: {},
  },
  {
    id: "views-every-type",
    covers: ["card:view", "tool:show_*"],
    note: "Every served view type (facts, table, list, metric, compare, timeline).",
    thread: "sim-views",
    expect: { selector: ['[data-testid="view-card"]'] },
  },
  {
    id: "views-served-json",
    covers: ["card:view"],
    note: "The served-views.json contract, as orphan view results.",
    items: (servedViews as unknown[]).map((view, index) =>
      pair(
        `qa-view-${index}`,
        `View ${index}`,
        orphan(`qa-v-${index}`, "show_facts", view)
      )
    ),
    expect: { selector: ['[data-testid="view-card"]'] },
  },
  {
    id: "workflow-proposal",
    covers: ["card:workflow_approval_proposal", "card:recipe_proposal"],
    note: "The seeded workflow proposal thread.",
    thread: "sim-workflow-proposal",
    expect: { rows: 1 },
  },
  {
    id: "recipe-update-proposal",
    covers: ["card:recipe_update_proposal"],
    note: "The seeded workflow edit thread.",
    thread: "sim-workflow-edit",
    expect: { rows: 1 },
  },
  {
    id: "automation-proposal",
    covers: ["card:automation_proposal"],
    note: "The seeded automation proposal thread.",
    thread: "sim-automation-proposal",
    expect: { rows: 1 },
  },
  {
    id: "small-generative-cards",
    covers: ["card:ui_action", "card:settings_proposal", "card:workflow_guide"],
    note: "ui_action, settings proposal and workflow guide cards.",
    items: [
      pair(
        "qa-card-ui",
        "Open settings",
        orphan("qa-c-1", "ui_action", {
          kind: "ui_action",
          title: "QA open appearance",
          action: { type: "open_setting", target: "appearance" },
        })
      ),
      pair(
        "qa-card-settings",
        "Dark mode",
        orphan("qa-c-2", "propose_settings", {
          kind: "settings_proposal",
          domain: "appearance",
          changes: [
            { key: "theme", label: "QA Theme", from: "light", to: "dark" },
          ],
          patch: { theme: "dark" },
          status: "pending",
        })
      ),
      pair(
        "qa-card-guide",
        "Guide",
        orphan("qa-c-3", "workflow_guide", {
          kind: "workflow_guide",
          recipeId: "r1",
          recipeName: "QA guide recipe",
        })
      ),
    ],
    expect: {
      rows: 3,
      asUI: ["QA open appearance", "QA Theme", "QA guide recipe"],
    },
  },
  {
    id: "workflow-generative-cards",
    covers: [
      "card:workflow_card",
      "card:workflow_action_proposal",
      "card:recipe_run_proposal",
    ],
    note: "Workflow card, workflow action and run proposals.",
    items: [
      pair(
        "qa-card-wf",
        "Workflow",
        orphan("qa-c-4", "workflow_card", {
          kind: "workflow_card",
          recipeId: "r2",
          name: "QA workflow card",
          kgId: "",
          state: "active",
        })
      ),
      pair(
        "qa-card-wfa",
        "Pause it",
        orphan("qa-c-5", "workflow_action", {
          kind: "workflow_action_proposal",
          status: "pending",
          action: "pause",
          recipeId: "r2",
          name: "QA paused workflow",
          summary: "QA pause summary",
        })
      ),
      pair(
        "qa-card-run",
        "Run it",
        orphan("qa-c-6", "run_workflow", {
          kind: "recipe_run_proposal",
          status: "pending",
          recipeId: "r3",
          recipeName: "QA run recipe",
        })
      ),
    ],
    expect: {
      rows: 3,
      asUI: ["QA workflow card", "QA paused workflow", "QA run recipe"],
    },
  },
  {
    id: "approval-cards-with-call",
    covers: [
      "card:tool_approval_proposal",
      "card:browser_action_proposal",
      "card:feedback_followup_proposal",
      "card:feedback_proposal",
    ],
    note: "Approval cards WITH their tool call in the reply (history's shape).",
    allowConsole: ["/api/v5/tool-approvals/"],
    items: [
      pair(
        "qa-appr-tool",
        "Use the tool",
        tool(
          "qa-ap-1",
          "request_tool_approval",
          {},
          {
            kind: "tool_approval_proposal",
            status: "pending",
            spec: {
              approvalId: "qa-approval-1",
              toolName: "slack__send",
              toolTitle: "QA Send Slack message",
              summary: "QA approval summary",
            },
          }
        )
      ),
      pair(
        "qa-appr-browser",
        "Click buy",
        tool(
          "qa-ap-2",
          "browser_act",
          {},
          {
            kind: "browser_action_proposal",
            status: "awaiting_confirmation",
            confirmationToken: "tok",
            action: "click",
            classification: "externally_consequential",
            dry_run: {
              action: "click",
              target: { text: "QA Buy button" },
              description: "QA click the buy button",
            },
          }
        )
      ),
      pair(
        "qa-appr-followup",
        "Follow up",
        tool(
          "qa-ap-3",
          "feedback_followup",
          {},
          {
            kind: "feedback_followup_proposal",
            status: "pending",
            message: "m",
            reportId: "rep-1",
            title: "QA follow-up title",
            body: "QA follow-up body",
          }
        )
      ),
      pair(
        "qa-appr-feedback",
        "Report a bug",
        tool(
          "qa-ap-4",
          "file_feedback_for_team",
          {},
          {
            kind: "feedback_proposal",
            status: "pending",
            message: "m",
            spec: {
              category: "bug",
              title: "QA feedback title",
              summary: "QA feedback summary",
            },
          }
        )
      ),
    ],
    expect: {
      rows: 4,
      asUI: [
        "QA Send Slack message",
        "QA Buy button",
        "QA follow-up title",
        "QA feedback title",
      ],
    },
  },
  {
    id: "proposal-cards-with-call",
    covers: [
      "card:artifact_delete_proposal",
      "card:composio_action_proposal",
      "card:job_approval_proposal",
      "card:workflow_template_list",
    ],
    note: "Delete, connected-app action, job and template cards with their call.",
    items: [
      pair(
        "qa-appr-delete",
        "Delete file",
        tool(
          "qa-ap-5",
          "artifacts",
          {},
          {
            kind: "artifact_delete_proposal",
            status: "pending",
            message: "m",
            spec: {
              agentId: "main",
              artifactId: "qa-del-art",
              path: "/qa-delete.md",
              title: "QA delete target",
            },
          }
        )
      ),
      pair(
        "qa-appr-composio",
        "Send email",
        tool(
          "qa-ap-6",
          "composio_execute",
          {},
          {
            kind: "composio_action_proposal",
            status: "awaiting_confirmation",
            spec: {
              proposalId: "p1",
              appName: "Gmail",
              toolkitSlug: "gmail",
              actionName: "QA Send email",
              toolSlug: "GMAIL_SEND",
              arguments: {},
              expiresAt: "2099-01-01T00:00:00Z",
            },
          }
        )
      ),
      pair(
        "qa-appr-job",
        "Run a job",
        tool(
          "qa-ap-7",
          "start_job",
          {},
          {
            kind: "job_approval_proposal",
            status: "pending",
            jobId: "job-1",
            prompt: "QA job prompt",
          }
        )
      ),
      pair(
        "qa-appr-templates",
        "Templates",
        tool(
          "qa-ap-8",
          "list_workflow_templates",
          {},
          {
            kind: "workflow_template_list",
            templates: [
              {
                id: "t1",
                label: "QA template label",
                description: "d",
                category: "c",
                steps: 2,
                ready: true,
              },
            ],
            total: 1,
          }
        )
      ),
    ],
    expect: {
      rows: 4,
      asUI: [
        "QA delete target",
        "QA Send email",
        "QA job prompt",
        "QA template label",
      ],
    },
  },
  {
    id: "approval-cards-orphan",
    covers: [
      "card:tool_approval_proposal",
      "card:browser_action_proposal",
      "card:feedback_followup_proposal",
    ],
    note: "The three approval cards outside the registry, with the call missing.",
    // The simulator answers GET /api/v5/tool-approvals/<id> with the list
    // body, so the card's own load fails its schema (a mock gap, see report).
    allowConsole: ["/api/v5/tool-approvals/"],
    items: [
      pair(
        "qa-orph-tool",
        "Use the tool",
        orphan("qa-op-1", "request_tool_approval", {
          kind: "tool_approval_proposal",
          status: "pending",
          spec: {
            approvalId: "qa-approval-2",
            toolName: "slack__send",
            toolTitle: "QA orphan tool approval",
          },
        })
      ),
      pair(
        "qa-orph-browser",
        "Click buy",
        orphan("qa-op-2", "browser_act", {
          kind: "browser_action_proposal",
          status: "awaiting_confirmation",
          confirmationToken: "tok",
          action: "click",
          classification: "externally_consequential",
          dry_run: {
            action: "click",
            target: { text: "QA Buy button" },
            description: "QA orphan browser click",
          },
        })
      ),
      pair(
        "qa-orph-followup",
        "Follow up",
        orphan("qa-op-3", "feedback_followup", {
          kind: "feedback_followup_proposal",
          status: "pending",
          message: "m",
          reportId: "rep-2",
          title: "QA orphan follow-up",
          body: "b",
        })
      ),
    ],
    expect: {
      rows: 3,
      asUI: ["QA Buy button", "QA orphan follow-up"],
    },
  },
  {
    id: "card-schema-mismatch",
    covers: ["error:card-schema"],
    note: "A known card kind with the wrong field types: falls back, no crash.",
    items: [
      pair(
        "qa-badcard-1",
        "Broken card",
        orphan("qa-bc-1", "propose_settings", {
          kind: "settings_proposal",
          domain: 42,
          changes: "not-an-array",
          status: { nested: true },
        })
      ),
    ],
    expect: { rows: 1 },
  },
  {
    id: "browser-session",
    covers: ["tool:browser_*", "result:browser-session"],
    note: "A browser tool result carrying a live session.",
    items: [
      pair(
        "qa-bs-1",
        "Open the site",
        tool(
          "qa-bs-1",
          "browser_open",
          { url: "https://example.com" },
          {
            id: "sess-1",
            viewUrl: "/api/v5/browser/sessions/sess-1/view?ticket=qa",
            page: { title: "QA browser page", url: "https://example.com" },
          }
        )
      ),
    ],
    expect: { rows: 1, asUI: ["QA browser page"] },
  },
  {
    id: "remote-computer-repeat",
    covers: ["tool:browser_*", "result:browser-session"],
    note: "FB-112: two replies open the same computer (takeover, then a refresh); only the newest card shows.",
    items: [
      // Newest first: the refresh reply (13:05), then the first takeover (13:00).
      pair(
        "qa-rc-2",
        "I can't see the desktop",
        tool(
          "qa-rc-2",
          "computer_browser",
          { action: "takeover" },
          {
            id: "ditto-c-qa-repeat",
            viewUrl:
              "/api/v5/browser/sessions/ditto-c-qa-repeat/view/?ticket=2",
            mode: "desktop",
            page: {
              title: "QA refreshed takeover",
              url: "https://x.com/login",
            },
          }
        ),
        { timestamp: "2026-10-30T13:05:00.000Z" }
      ),
      pair(
        "qa-rc-1",
        "Open the computer and log me in",
        tool(
          "qa-rc-1",
          "computer_browser",
          { action: "takeover" },
          {
            id: "ditto-c-qa-repeat",
            viewUrl:
              "/api/v5/browser/sessions/ditto-c-qa-repeat/view/?ticket=1",
            mode: "desktop",
            page: { title: "QA first takeover", url: "https://x.com/login" },
          }
        ),
        { timestamp: "2026-10-30T13:00:00.000Z" }
      ),
    ],
    expect: {
      rows: 2,
      text: ["QA refreshed takeover"],
      absentText: ["QA first takeover"],
    },
  },
  {
    id: "chat-app-discovery",
    covers: ["tool:discover_apps", "result:chat-discovery"],
    note: "App discovery offer.",
    items: [
      pair(
        "qa-disc-1",
        "Connect Notion",
        tool(
          "qa-ds-1",
          "discover_apps",
          {},
          {
            kind: "chat_discovery",
            showConnectActions: true,
            apps: [
              {
                slug: "notion",
                name: "QA Notion",
                source: "ditto",
                connectionStatus: "available",
                connectUrl:
                  "/connections/apps?connect=notion&connectSource=ditto",
              },
            ],
          }
        )
      ),
    ],
    expect: { rows: 1, asUI: ["QA Notion"] },
  },

  /* ---------------------------- reasoning & extras --------------------------- */
  {
    id: "reasoning-seed-memories-usage",
    covers: ["part:reasoning", "part:seed_memories", "part:token_usage"],
    note: "Thinking, recalled memories and token usage on one reply.",
    items: [
      pair("qa-think-1", "Think about it", [
        { type: "reasoning", content: "QA thinking step" },
        {
          type: "seed_memories",
          content: JSON.stringify({
            memories: [
              {
                pairID: "p1",
                parent: "",
                preview: "QA recalled memory",
                timestamp: at(5),
                cosineSim: 0.8,
              },
            ],
          }),
        },
        text("QA reasoned answer."),
        {
          type: "token_usage",
          content: JSON.stringify({
            inputTokens: 1200,
            outputTokens: 300,
            model: "claude-sonnet",
            agentTurns: 1,
            costCredits: 12,
            billed: true,
            costAvailable: true,
          }),
        },
      ]),
    ],
    expect: { text: ["QA reasoned answer."] },
  },
  {
    id: "turn-compaction-part",
    covers: ["part:compaction"],
    note: "A saved in-turn compaction part stays hidden while surrounding text renders.",
    items: [
      pair("qa-compact-1", "Long task", [
        {
          type: "compaction",
          content: JSON.stringify({
            id: "c1",
            createdAt: at(6),
            stage: "fold",
            turn: 3,
            foldedMessages: 12,
            charsBefore: 40000,
            charsAfter: 4000,
            summary: "QA compaction summary",
          }),
        },
        text("Continuing."),
      ]),
    ],
    expect: {
      text: ["Continuing."],
      absentText: ["Working context compacted", "QA compaction summary"],
    },
  },
  {
    id: "malformed-structured-parts",
    covers: ["error:malformed-part-json"],
    note: "token_usage, seed_memories and compaction parts with broken JSON.",
    items: [
      pair("qa-badjson-1", "QA broken parts prompt", [
        { type: "token_usage", content: "{nope" },
        { type: "seed_memories", content: "[]]" },
        { type: "compaction", content: "not json" },
        text("QA text survives broken parts."),
      ]),
    ],
    expect: { text: ["QA text survives broken parts."] },
  },
  {
    id: "stopped-and-interrupted",
    covers: ["row:stopped", "row:interrupted"],
    note: "A reply the user stopped and one the server marked interrupted.",
    items: [
      pair("qa-stop-1", "Stop me", "Partial answer", {
        tokenUsage: {
          inputTokens: 1,
          outputTokens: 1,
          model: "m",
          agentTurns: 1,
          costCredits: 0,
          billed: false,
          costAvailable: false,
          stopped: true,
        },
      }),
      pair("qa-int-1", "Interrupt me", "QA cut off answer", {
        interrupted: true,
      }),
    ],
    expect: { text: ["You stopped this response"] },
  },

  /* ------------------------------ row-level kinds ---------------------------- */
  {
    id: "agent-message-origin",
    covers: ["origin:mcp", "row:agent-saved"],
    note: "Seeded MCP-delivered and agent-saved turns.",
    thread: "sim-agent-message-origin",
    expect: {
      selector: ['[data-testid="agent-activity-note"][data-kind="exchange"]'],
    },
  },
  {
    id: "app-connected-and-welcome",
    covers: ["origin:app_connected", "origin:agent_welcome"],
    note: "System markers for a newly connected app and an agent welcome.",
    items: [
      pair("qa-welcome-1", "Created QA agent", "QA welcome reply", {
        messageOrigin: "agent_welcome",
      }),
      pair("qa-conn-1", "Connected Notion", "QA connected reply", {
        messageOrigin: "app_connected",
      }),
    ],
    expect: { text: ["QA welcome reply", "QA connected reply"] },
  },
  {
    id: "chat-platform-activity",
    covers: ["origin:chat_platform"],
    note: "A Discord mention the agent's bot answered, folded into one row.",
    items: [
      pair(
        "qa-discord-1",
        "QA discord mention: is the miner down?",
        "QA discord reply: checking the logs",
        {
          messageOrigin: "chat_platform",
          source: "discord",
          sourceContext: "discord channel 123",
        }
      ),
    ],
    expect: {
      selector: ['[data-testid="chat-platform-activity"]'],
      // The harness opens every disclosure before checking, so the exchange
      // is read through the opened row. That it starts collapsed is pinned by
      // ChatPlatformActivityRow.test.tsx.
      text: [
        "Mentioned in Discord, agent replied",
        "QA discord mention: is the miner down?",
        "QA discord reply: checking the logs",
      ],
    },
  },
  {
    id: "connector-transcript",
    covers: ["row:connector-transcript"],
    note: "A Slack-sourced user turn and its transcript reply.",
    items: [
      pair(
        "qa-conn-tr-1",
        "[Slack · #qa · 10:00]\nQA slack message",
        "QA slack reply",
        { source: "chat:slack:T1:C1" }
      ),
    ],
    expect: { text: ["QA slack message"] },
  },
  {
    id: "realtime-and-artifact-edit",
    covers: ["row:realtime", "row:artifact-edit"],
    note: "A voice-session summary pair and an artifact-edit pair.",
    items: [
      pair("qa-rt-1", "QA voice prompt", "QA voice summary", {
        source: "realtime",
      }),
      pair("qa-ae-1", "QA edit prompt", "QA edited the file", {
        source: "artifact_edit",
      }),
    ],
    expect: { text: ["QA voice summary", "QA edited the file"] },
  },
  {
    id: "inference-trace-kinds",
    covers: [
      "row:structured-output",
      "inference:tool_round",
      "inference:compaction",
      "inference:title",
      "inference:auto_review",
      "inference:structured_output",
    ],
    note: "One Router-recorded pair per remaining inference kind (tool round, compaction, title, auto review, structured output, probe).",
    items: [
      ...[
        "tool_round",
        "compaction",
        "title",
        "auto_review",
        "structured_output",
        "probe",
      ]
        .slice(0, 5)
        .map((kind) =>
          pair(
            `qa-inf-${kind}`,
            `QA ${kind} prompt`,
            kind === "structured_output" || kind === "title"
              ? '{"qa":"QA structured value"}'
              : `QA ${kind} reply`,
            {
              sourceContext: JSON.stringify({
                v: 1,
                kind,
                model: "qa-model",
                api: "openai",
              }),
            }
          )
        ),
    ],
    expect: { selector: ['[data-testid="inference-trace-turn"]'] },
  },
  {
    id: "inference-probe-kind",
    covers: ["inference:probe"],
    note: "A probe inference pair (the sixth kind; a page holds five).",
    items: [
      pair("qa-inf-probe", "QA probe prompt", "QA probe reply", {
        sourceContext: JSON.stringify({
          v: 1,
          kind: "probe",
          model: "qa-model",
          api: "openai",
        }),
      }),
    ],
    expect: { rows: 1, text: ["QA probe reply"] },
  },
  {
    id: "conversation-start-and-days",
    covers: ["timeline:conversation-start", "timeline:day"],
    note: "A Home-started conversation across two days.",
    items: [
      {
        ...pair("qa-day-2", "QA second day", "Second day answer"),
        timestamp: "2026-10-30T12:00:00.000Z",
      },
      {
        ...pair("qa-day-1", "QA first day", "First day answer", {
          metadata: { conversationStart: "home" },
        }),
        timestamp: "2026-10-28T12:00:00.000Z",
      },
    ],
    expect: { text: ["QA first day", "QA second day"] },
  },

  /* ----------------------------- malformed history --------------------------- */
  {
    id: "duplicate-pair-ids",
    covers: ["error:duplicate-ids"],
    note: "The same pair id twice in one page: one row, no crash.",
    items: [
      pair("qa-dup-1", "QA duplicated prompt", "First copy"),
      pair("qa-dup-1", "QA duplicated prompt", "Second copy"),
    ],
    expect: { rows: 1, text: ["QA duplicated prompt"] },
  },
  {
    id: "missing-optional-fields",
    covers: ["error:missing-fields"],
    note: "Rows missing score/vector_distance/depth and parts missing content.",
    items: [
      {
        id: "qa-min-1",
        timestamp: at(9),
        input: [{ type: "text" }],
        output: [{ type: "text", content: "QA minimal row" }],
      },
    ],
    expect: { text: ["QA minimal row"] },
  },
  {
    id: "wrong-types-in-row",
    covers: ["error:wrong-types"],
    note: "A row whose output is an object, not an array: the schema rejects the page.",
    allowConsole: ["Zod validation failed"],
    items: [
      pair("qa-ok-1", "QA good row", "Fine"),
      {
        id: "qa-bad-1",
        timestamp: "not a date",
        input: "QA wrong type input",
        output: { type: "text" },
      },
    ],
    expect: { feedError: true },
  },
  {
    id: "null-part-fields",
    covers: ["error:wrong-types"],
    note: "Parts whose toolCall/toolCallResponse fields are null or numbers.",
    items: [
      pair("qa-null-1", "QA null fields", [
        {
          type: "tool_call",
          content: "",
          toolCall: { id: 7, name: "x", args: "{}" },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: { id: 7, output: "QA numeric id result" },
        },
        text("QA after null fields."),
      ]),
    ],
    expect: { text: ["QA after null fields."] },
  },

  /* ------------------------------- live stream faults ------------------------ */
  {
    id: "stream-truncated-then-error",
    covers: [
      "error:truncated-stream",
      "state:pending",
      "state:streaming",
      "state:failed",
      "timeline:failed",
    ],
    note: "A queued turn's stream stops after three chunks, then ends in stream.error and a failed queue row (the backend's failAgentChatQueueMessage).",
    items: [pair("qa-st-base", "QA stream base", "Before the stream.")],
    stream: [
      {
        frame: {
          type: "message",
          id: "__TURN__",
          messageID: "__TURN__",
          turnID: "__TURN__",
          role: "user",
          status: "running",
          content: "QA truncated prompt",
        },
        waitMs: 80,
      },
      { frame: { type: "stream.start", seq: 1 }, waitMs: 80 },
      { frame: { type: "chat.content", seq: 2, content: "QA partial " } },
      { frame: { type: "chat.content", seq: 3, content: "reply " } },
      {
        frame: { type: "chat.content", seq: 4, content: "text" },
        waitMs: 2500,
      },
      {
        frame: {
          type: "stream.error",
          seq: 5,
          error: "QA raw upstream failure text",
          retryable: true,
        },
      },
      {
        frame: {
          type: "message",
          id: "__TURN__",
          messageID: "__TURN__",
          turnID: "__TURN__",
          role: "user",
          status: "failed",
          content: "QA truncated prompt",
          code: "generation_failed",
          error: "QA raw failure detail",
          retryable: true,
        },
        waitMs: 1200,
      },
    ],
    expect: {
      text: ["QA truncated prompt"],
      selector: ['[data-testid="failed-chat-prompt"]'],
      absentText: ["QA raw upstream failure text", "QA raw failure detail"],
      phases: ["pending", "streaming", "failed"],
    },
  },
  {
    id: "stream-out-of-order",
    covers: ["error:out-of-order"],
    note: "Chunks arrive as seq 2, 4, 3, then done; and a chunk after done.",
    items: [pair("qa-oo-base", "QA order base", "Before.")],
    stream: [
      { frame: { type: "stream.start", seq: 1 }, waitMs: 60 },
      { frame: { type: "chat.content", seq: 2, content: "QA-one " } },
      { frame: { type: "chat.content", seq: 4, content: "QA-three" } },
      {
        frame: { type: "chat.content", seq: 3, content: "QA-two " },
        waitMs: 200,
      },
      ...saveAndFinish("qa-saved-oo", "QA-one QA-two QA-three", 5),
      {
        frame: { type: "chat.content", seq: 7, content: " QA-after-done" },
        waitMs: 600,
      },
    ],
    expect: { text: ["QA-one"] },
  },
  {
    id: "stream-duplicate-frames",
    covers: ["error:duplicate-ids", "error:out-of-order"],
    note: "stream.start twice and the same chunk twice (same seq).",
    items: [pair("qa-dupf-base", "QA dup base", "Before.")],
    stream: [
      { frame: { type: "stream.start", seq: 1 }, waitMs: 60 },
      { frame: { type: "chat.content", seq: 2, content: "QA-dup-chunk " } },
      { frame: { type: "stream.start", seq: 1 }, waitMs: 60 },
      { frame: { type: "chat.content", seq: 2, content: "QA-dup-chunk " } },
      { frame: { type: "chat.content", seq: 3, content: "end" }, waitMs: 200 },
      ...saveAndFinish("qa-saved-dupf", "QA-dup-chunk end", 4),
    ],
    expect: { text: ["QA-dup-chunk"] },
  },
  {
    id: "stream-reconnect-mid-stream",
    covers: ["error:reconnect"],
    note: "The socket is hard-dropped mid-stream; the client resumes and the rest arrives.",
    items: [pair("qa-rc-base", "QA reconnect base", "Before.")],
    stream: [
      { frame: { type: "stream.start", seq: 1 }, waitMs: 60 },
      {
        frame: { type: "chat.content", seq: 2, content: "QA-before-drop " },
        waitMs: 150,
      },
      { action: "dropSocket" },
      // Published while the client is away: it must arrive through resume.
      {
        frame: { type: "chat.content", seq: 3, content: "QA-after-drop" },
        waitMs: 4000,
      },
      ...saveAndFinish("qa-saved-rc", "QA-before-drop QA-after-drop", 4),
    ],
    expect: { text: ["QA-before-drop", "QA-after-drop"] },
  },
  {
    id: "stream-huge-chunk",
    covers: ["huge:stream-chunk"],
    note: "One 500 KB chat.content frame mid-stream.",
    items: [pair("qa-hc-base", "QA huge chunk base", "Before.")],
    stream: [
      { frame: { type: "stream.start", seq: 1 }, waitMs: 60 },
      {
        frame: {
          type: "chat.content",
          seq: 2,
          content: `QA-huge-start ${"word ".repeat(100_000)}`,
        },
        waitMs: 1500,
      },
      ...saveAndFinish("qa-saved-hc", "QA-huge-start (saved)", 3),
    ],
    expect: { text: ["QA-huge-start"] },
  },

  /* ----------------------------- backend-produced ---------------------------- */
  {
    id: "moderation-and-live-mode",
    covers: ["row:moderation", "row:live-mode"],
    note: "Android moderation placeholders and live-mode summaries.",
    backendOnly:
      "Moderation needs the backend's classifier and an Android build; live mode needs a voice session. Spot-checked on the preview where reachable.",
    items: [
      pair(
        "qa-mod-1",
        [
          {
            type: "text",
            content: "QA flagged prompt",
            safety: {
              flagged: true,
              explicit: true,
              code: "moderation_blocked",
            },
          },
        ],
        "QA moderated reply"
      ),
    ],
    expect: { text: ["QA moderated reply"] },
  },
]

/** The pair ids a fixture serves (newest first), for the oracle. */
export const fixtureRowCount = (fixture: FeedFixture): number | undefined =>
  fixture.expect.rows
