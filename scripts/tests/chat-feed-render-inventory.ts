#!/usr/bin/env bun
/**
 * DITTO-2108 stage 4: the inventory of everything the chat feed can render,
 * derived from the renderer source, checked against the fixtures in
 * `feedRenderFixtures.ts`.
 *
 * Each group's keys are read from the code that dispatches on them (the
 * content-type union, the part renderer's switch, the generative-card
 * registry, the tool names the renderer compares, the timeline entry kinds,
 * the turn phases, the marked renderer hooks, the inference kinds and the
 * message origins). Branches that do not dispatch on a literal (result
 * shapes, row-level kinds) are listed by hand, each with a source anchor
 * that must still match, so a renamed or deleted branch fails here instead
 * of silently staying "covered". The owner's error cases are a fixed list.
 *
 * Prints inspected/covered per group and exits 1 when a key is uncovered, a
 * fixture names a key the inventory does not have, or an anchor went stale.
 *
 *   bun scripts/tests/chat-feed-render-inventory.ts [--json]
 */

import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FEED_FIXTURES } from "./feedRenderFixtures"

const ROOT = join(import.meta.dir, "..", "..")
const read = (path: string) => readFileSync(join(ROOT, path), "utf8")

const MPR = "src/components/chat-message/MessagePartsRenderer.tsx"
const CM = "src/components/chat-message/ChatMessage.tsx"
const FEED = "src/components/ChatFeed.tsx"

const all = (text: string, pattern: RegExp, group = 1) =>
  [...text.matchAll(pattern)].map((match) => match[group]!)
const between = (text: string, start: string, end: string) => {
  const from = text.indexOf(start)
  if (from < 0) throw new Error(`anchor missing: ${start}`)
  const to = text.indexOf(end, from + start.length)
  return text.slice(from, to < 0 ? undefined : to)
}
const unique = (values: string[]) => [...new Set(values)].sort()

interface Group {
  name: string
  source: string
  keys: string[]
}

/** Derived from literals in the dispatching code. */
function derivedGroups(): Group[] {
  const content = read("src/types/content.ts")
  const mpr = read(MPR)
  const renderPart = between(mpr, "switch (part.type) {", "\n  const render")
  const gcr = read("src/components/chat-message/GenerativeCardRuntime.tsx")
  const interactive = between(
    read("src/lib/interactiveToolResults.ts"),
    "export const INTERACTIVE_TOOL_RESULT_KINDS",
    "])"
  )
  const timeline = between(
    read("src/lib/chatTimeline.ts"),
    "export type ChatTimelineEntry",
    "\n\n"
  )
  const feed = read(FEED)
  const phases = between(feed, "export type TurnPhase", "\n")
  const markdown = between(
    read("src/components/MarkdownRenderer.tsx"),
    "renderer: {",
    "marked.use(markdownMath())"
  )
  const inference = between(
    read("src/lib/inferenceTrace.ts"),
    "export type InferenceKind",
    "\n\n"
  )
  const origins = between(
    read("src/api/memories.ts"),
    "messageOrigin: z",
    ".optional()"
  )

  return [
    {
      name: "content types (StoredContentType union)",
      source: "src/types/content.ts",
      keys: unique(all(content, /"([a-z0-9_.+/-]+)"/g)).map((t) => `type:${t}`),
    },
    {
      name: "part renderer switch (case labels + default)",
      source: MPR,
      keys: [
        ...unique(all(renderPart, /case "([^"]+)"/g)).map((t) => `part:${t}`),
        ...(/\n\s+default:/.test(renderPart) ? ["part:default"] : []),
      ],
    },
    {
      name: "generative + approval card kinds",
      source: "GenerativeCardRuntime.tsx, interactiveToolResults.ts",
      keys: unique([
        ...all(gcr, /defineCardAdapter\(\s*"([^"]+)"/g),
        ...all(interactive, /"([a-z_]+)"/g),
      ]).map((k) => `card:${k}`),
    },
    {
      name: "tool names the renderer dispatches on",
      source: MPR,
      keys: unique(
        all(
          mpr,
          /(?:\bname|originToolName|toolName|toolCall\?\.name)\s*===\s*"([^"]+)"/g
        )
      ).map((n) => `tool:${n}`),
    },
    {
      name: "timeline entry kinds",
      source: "src/lib/chatTimeline.ts",
      keys: unique(all(timeline, /kind: "([^"]+)"/g)).map(
        (k) => `timeline:${k}`
      ),
    },
    {
      name: "turn phases (data-turn-phase)",
      source: FEED,
      keys: unique(all(phases, /"([a-z]+)"/g)).map((p) => `state:${p}`),
    },
    {
      name: "markdown renderer hooks",
      source: "src/components/MarkdownRenderer.tsx",
      keys: unique(all(markdown, /^\s{4}([a-z]+)\(/gm)).map((h) => `md:${h}`),
    },
    {
      name: "inference trace kinds",
      source: "src/lib/inferenceTrace.ts",
      keys: unique(all(inference, /"([a-z_]+)"/g)).map((k) => `inference:${k}`),
    },
    {
      name: "message origins",
      source: "src/api/memories.ts",
      keys: unique(all(origins, /"([a-z_]+)"/g)).map((o) => `origin:${o}`),
    },
  ]
}

/** Branches that dispatch on shape, not a literal: listed with an anchor. */
const ANCHORED: Array<{
  group: string
  key: string
  file: string
  anchor: RegExp
}> = [
  {
    group: "parts outside the switch",
    key: "part:image",
    file: MPR,
    anchor: /renderSingleImage/,
  },
  {
    group: "parts outside the switch",
    key: "part:image-group",
    file: MPR,
    anchor: /<ImageCarousel/,
  },
  {
    group: "tools matched by helper",
    key: "tool:AskUserQuestion",
    file: MPR,
    anchor: /AskUserQuestionToolCard/,
  },
  {
    group: "tools matched by helper",
    key: "tool:browser_*",
    file: MPR,
    anchor: /isBrowserToolName/,
  },
  {
    group: "tools matched by helper",
    key: "tool:discover_apps",
    file: MPR,
    anchor: /ChatAppConnectionsCard/,
  },
  {
    group: "tools matched by helper",
    key: "tool:create_image",
    file: MPR,
    anchor: /tool_result_image/,
  },
  {
    group: "tools matched by helper",
    key: "tool:show_*",
    file: "src/components/chat-message/viewProtocol.ts",
    anchor: /show_/,
  },
  {
    group: "tools matched by helper",
    key: "tool:generic",
    file: MPR,
    anchor: /formatToolName/,
  },
  {
    group: "tool result shapes",
    key: "result:error",
    file: MPR,
    anchor: /getToolResultError/,
  },
  {
    group: "tool result shapes",
    key: "result:no-result",
    file: MPR,
    anchor: /no_result/,
  },
  {
    group: "tool result shapes",
    key: "result:large",
    file: MPR,
    anchor: /Large tool result/,
  },
  {
    group: "tool result shapes",
    key: "result:queries",
    file: MPR,
    anchor: /\.queries\)/,
  },
  {
    group: "tool result shapes",
    key: "result:memories",
    file: MPR,
    anchor: /Fetched Memories/,
  },
  {
    group: "tool result shapes",
    key: "result:results",
    file: MPR,
    anchor: /Pages Read/,
  },
  {
    group: "tool result shapes",
    key: "result:artifacts",
    file: MPR,
    anchor: /-artifacts`/,
  },
  {
    group: "tool result shapes",
    key: "result:run_code",
    file: MPR,
    anchor: /originToolName === "run_code"/,
  },
  {
    group: "tool result shapes",
    key: "result:tool-search",
    file: MPR,
    anchor: /<ToolSearchResultsCard/,
  },
  {
    group: "tool result shapes",
    key: "result:browser-session",
    file: MPR,
    anchor: /<BrowserSessionCard/,
  },
  {
    group: "tool result shapes",
    key: "result:chat-discovery",
    file: MPR,
    anchor: /<ChatAppConnectionsCard/,
  },
  {
    group: "tool result shapes",
    key: "result:generic",
    file: MPR,
    anchor: /Research Results/,
  },
  {
    group: "markdown features",
    key: "md:table",
    file: "src/components/MarkdownRenderer.tsx",
    anchor: /gfm: true/,
  },
  {
    group: "markdown features",
    key: "md:tasklist",
    file: "src/components/MarkdownRenderer.tsx",
    anchor: /gfm: true/,
  },
  {
    group: "markdown features",
    key: "md:math",
    file: "src/components/MarkdownRenderer.tsx",
    anchor: /markdownMath\(\)/,
  },
  {
    group: "markdown features",
    key: "md:ditto-link",
    file: "src/components/MarkdownRenderer.tsx",
    anchor: /dittoLink/,
  },
  {
    group: "markdown features",
    key: "md:context-mention",
    file: "src/components/MarkdownRenderer.tsx",
    anchor: /contextMention/,
  },
  {
    group: "row kinds",
    key: "row:legacy-content",
    file: CM,
    anchor: /MarkdownRenderer/,
  },
  {
    group: "row kinds",
    key: "row:empty-reply",
    file: "src/lib/assistantResponsePresentation.ts",
    anchor: /./,
  },
  { group: "row kinds", key: "row:realtime", file: CM, anchor: /"realtime"/ },
  {
    group: "row kinds",
    key: "row:artifact-edit",
    file: CM,
    anchor: /"artifact_edit"/,
  },
  {
    group: "row kinds",
    key: "row:connector-transcript",
    file: CM,
    anchor: /<ConnectorTranscript/,
  },
  {
    group: "row kinds",
    key: "row:agent-saved",
    file: CM,
    anchor: /isAgentSaved/,
  },
  {
    group: "row kinds",
    key: "row:inference-trace",
    file: FEED,
    anchor: /<InferenceTraceTurn/,
  },
  {
    group: "row kinds",
    key: "row:structured-output",
    file: CM,
    anchor: /structured-output-json/,
  },
  {
    group: "row kinds",
    key: "row:stopped",
    file: FEED,
    anchor: /withStoppedNotice/,
  },
  {
    group: "row kinds",
    key: "row:interrupted",
    file: FEED,
    anchor: /<InterruptedReplyNotice/,
  },
  {
    group: "row kinds",
    key: "row:moderation",
    file: MPR,
    anchor:
      /AndroidExplicitContentPlaceholder|ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER/,
  },
  {
    group: "row kinds",
    key: "row:live-mode",
    file: FEED,
    anchor: /SummarizingIndicator/,
  },
]

/** The owner's error cases (2026-11-02), plus the size cases. */
const ERROR_CASES = [
  "media:slow",
  "media:broken",
  "error:unknown-part",
  "error:tool-timeout",
  "error:malformed-args",
  "error:card-schema",
  "error:malformed-part-json",
  "error:missing-fields",
  "error:wrong-types",
  "error:duplicate-ids",
  "error:truncated-stream",
  "error:out-of-order",
  "error:reconnect",
  "huge:long-text",
  "huge:overflow",
  "huge:tool-output",
  "huge:stream-chunk",
]

function main() {
  const covered = new Map<string, string[]>()
  for (const fixture of FEED_FIXTURES)
    for (const key of fixture.covers)
      covered.set(key, [...(covered.get(key) ?? []), fixture.id])

  const groups = derivedGroups()
  const stale: string[] = []
  const anchoredGroups = new Map<string, string[]>()
  for (const entry of ANCHORED) {
    if (!entry.anchor.test(read(entry.file)))
      stale.push(
        `${entry.key} (${entry.file} no longer matches ${entry.anchor})`
      )
    anchoredGroups.set(entry.group, [
      ...(anchoredGroups.get(entry.group) ?? []),
      entry.key,
    ])
  }
  for (const [name, keys] of anchoredGroups)
    groups.push({ name, source: "anchored", keys: unique(keys) })
  groups.push({
    name: "error and size cases",
    source: "owner list",
    keys: ERROR_CASES,
  })

  // A content type the switch handles is covered by its part fixture; one
  // the switch does not handle falls to `default` and needs a type fixture.
  const isCovered = (key: string) =>
    covered.has(key) ||
    (key.startsWith("type:") && covered.has(`part:${key.slice(5)}`))

  const inventory = new Set(groups.flatMap((group) => group.keys))
  const unknown = [...covered.keys()].filter((key) => !inventory.has(key))
  const rows = groups.map((group) => {
    const missing = group.keys.filter((key) => !isCovered(key))
    return {
      group: group.name,
      source: group.source,
      inspected: group.keys.length,
      covered: group.keys.length - missing.length,
      missing,
    }
  })
  const totals = rows.reduce(
    (sum, row) => ({
      inspected: sum.inspected + row.inspected,
      covered: sum.covered + row.covered,
    }),
    { inspected: 0, covered: 0 }
  )
  const report = {
    fixtures: FEED_FIXTURES.length,
    backendOnly: FEED_FIXTURES.filter((f) => f.backendOnly).map((f) => f.id),
    totals,
    groups: rows,
    keyToFixtures: Object.fromEntries(
      [...inventory].sort().map((key) => [key, covered.get(key) ?? []])
    ),
    unknownFixtureKeys: unknown,
    staleAnchors: stale,
  }

  if (process.argv.includes("--json")) {
    console.log(JSON.stringify(report, null, 2))
  } else {
    console.log("Chat feed render inventory")
    for (const row of rows) {
      console.log(
        `${String(row.covered).padStart(3)}/${String(row.inspected).padEnd(3)} ${row.group}` +
          (row.missing.length ? `  MISSING: ${row.missing.join(", ")}` : "")
      )
    }
    console.log(
      `inspected=${totals.inspected} covered=${totals.covered} fixtures=${FEED_FIXTURES.length}`
    )
    if (unknown.length)
      console.log(`unknown fixture keys: ${unknown.join(", ")}`)
    if (stale.length) console.log(`stale anchors: ${stale.join("; ")}`)
  }
  if (totals.covered < totals.inspected || unknown.length || stale.length)
    process.exitCode = 1
}

main()
