import {
  type DecisionOutcome,
  decisionOutcome,
  FAILURE_APP_RECONNECT,
  FAILURE_DECISION_INVALID,
  FAILURE_INSUFFICIENT_BALANCE,
  FAILURE_NO_PROVIDER,
  FAILURE_OUTPUT_FORMAT,
  FAILURE_WALLET_RESERVED,
  foundNothing,
  type InputParam,
  type Recipe,
  type RecipeProposedAction,
  type RecipeRun,
  type RecipeRunEvent,
  type RecipeStepRun,
} from "@/api/recipes"
import { inputLabel } from "@/components/workflows/workflowInputs"
import { msg, type TranslateFn } from "@/i18n"
import { isOutOfCreditsErrorCode } from "@/lib/errors/userFacingError"
import { plainTextLines } from "@/lib/plainText"

/**
 * Pure presentation helpers for the workflow run view. The run payload is an
 * execution record (raw statuses, trigger words, tool wire names, JSON
 * outputs); these turn it into what a person reads: how long it took, which
 * step is running, what the result is, and which files it saved.
 */

/** A run that is still moving (or parked) and should keep a live clock. */
export const ACTIVE_RUN_STATUSES = new Set<RecipeRun["status"]>([
  "pending",
  "running",
  "awaiting_approval",
  "awaiting_child",
  "awaiting_input",
])

/**
 * Compact duration: "0s", "18s", "2m 05s", "1h 03m". Durations under a second
 * read as "<1s" so a fast script step does not claim it took no time at all.
 */
export function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ""
  if (ms < 1000) return ms === 0 ? "0s" : "<1s"
  const total = Math.floor(ms / 1000)
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, "0")
  if (h > 0) return `${h}h ${pad(m)}m`
  if (m > 0) return `${m}m ${pad(s)}s`
  return `${s}s`
}

/**
 * Milliseconds between two ISO timestamps. A missing end means "still going"
 * and measures to `now`; a missing or unparseable start yields null.
 */
export function elapsedMs(
  start: string | null | undefined,
  end: string | null | undefined,
  now: number = Date.now()
): number | null {
  if (!start) return null
  const from = Date.parse(start)
  if (Number.isNaN(from)) return null
  const to = end ? Date.parse(end) : now
  if (Number.isNaN(to)) return null
  return Math.max(0, to - from)
}

// Trigger and step-kind names are shared with the workflow page and chat cards.
export { runTriggerLabel, stepKindLabel, triggerLabel } from "./recipeLabels"

// The workflow tool vocabulary (automationexec's catalog) in plain words. Any
// tool not listed — an MCP server's, or one added later — falls back to its
// wire name humanized, which is readable even when it isn't pretty.
const TOOL_LABELS: Record<string, string> = {
  search_web: msg("Search the web"),
  read_links: msg("Read web pages"),
  read_link: msg("Read a web page"),
  search_memories: msg("Search memories"),
  search_subjects: msg("Search subjects"),
  search_memories_in_subjects: msg("Search memories in subjects"),
  fetch_memories: msg("Fetch memories"),
  save_memory: msg("Save a memory"),
  save_artifact: msg("Save a file"),
  send_email: msg("Send an email"),
  execute_agent_job: msg("Run a Ditto Code job"),
  create_image: msg("Create an image"),
  run_code: msg("Run code"),
  search_tools: msg("Find tools"),
  search_x: msg("Search X"),
}

/** "search_web" → "Search web"; "gmail__send_message" → "Gmail: Send message". */
export function humanize(name: string): string {
  const sentence = (s: string) => {
    const words = s.replace(/[_-]+/g, " ").trim()
    return words ? words.charAt(0).toUpperCase() + words.slice(1) : ""
  }
  const parts = name.split("__")
  if (parts.length === 2 && parts[0] && parts[1])
    return `${sentence(parts[0])}: ${sentence(parts[1]).toLowerCase()}`
  return sentence(name)
}

export function toolLabel(name: string, t: TranslateFn): string {
  const known = TOOL_LABELS[name]
  return known ? t(known) : humanize(name)
}

const asRecord = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === "object" && !Array.isArray(v)
    ? (v as Record<string, unknown>)
    : null

// Keys a structured step output commonly carries its human-readable body in.
const TEXT_KEYS = [
  "markdown",
  "summary",
  "text",
  "content",
  "result",
  "output",
  "message",
  "answer",
  "report",
] as const

// Lists whose key ends in one of these words are things a person acts on,
// so they read as a checklist rather than plain bullets: "reminders",
// "action_items", "suggestedActions" and "Next steps" all match, while
// "transactions" does not.
const CHECKLIST_WORDS = new Set([
  "action",
  "actions",
  "todo",
  "todos",
  "tasks",
  "reminder",
  "reminders",
  "checklist",
  "actionitems",
  "nextsteps",
  "followup",
  "followups",
])

// Fields an item's headline, its one-line explanation, and its done state
// usually sit in.
const LABEL_KEYS = [
  "title",
  "name",
  "task",
  "action",
  "reminder",
  "item",
  "label",
  "text",
  "summary",
  "description",
]
const DETAIL_KEYS = [
  "description",
  "details",
  "detail",
  "reason",
  "why",
  "note",
]
const DONE_KEYS = ["done", "completed", "complete", "checked"]

// How deep a digest is laid out before the rest shows as inline JSON.
const MAX_DEPTH = 3

type Scalar = string | number | boolean

const isScalar = (v: unknown): v is Scalar =>
  typeof v === "string" || typeof v === "number" || typeof v === "boolean"

const isBlank = (v: unknown): boolean =>
  v == null ||
  (typeof v === "string" && !v.trim()) ||
  (Array.isArray(v) && v.length === 0) ||
  (typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 0)

/** "actionItems" / "action_items" → "Action items". */
function keyLabel(key: string): string {
  const words = key
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase()
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : key
}

const isChecklistKey = (key: string) => {
  const words = keyLabel(key).toLowerCase().split(" ")
  const last = words[words.length - 1] ?? ""
  const lastTwo = words.slice(-2).join("")
  return CHECKLIST_WORDS.has(last) || CHECKLIST_WORDS.has(lastTwo)
}

const scalarText = (v: Scalar): string =>
  typeof v === "boolean" ? (v ? "Yes" : "No") : String(v).trim()

// Continuation lines of a list item are indented so they stay inside it.
const indent = (s: string, by: string) => s.replace(/\n/g, `\n${by}`)

// A code span fenced longer than any backtick run inside it, so a value like
// "run `bun test`" cannot close it early.
const inlineJSON = (v: unknown) => {
  const json = JSON.stringify(v)
  const longest = Math.max(0, ...(json.match(/`+/g) ?? []).map((r) => r.length))
  const fence = "`".repeat(longest + 1)
  return longest ? `${fence} ${json} ${fence}` : fence + json + fence
}

// A headline sits inside one bold span on the bullet line, so any line break
// in it would split the list item or the bold.
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim()

// A suggestNextSteps list: the run page already renders it as Next steps.
const isNextStepsList = (v: unknown) =>
  Array.isArray(v) &&
  v.some((item) => {
    const r = asRecord(item)
    return typeof r?.title === "string" && typeof r?.prompt === "string"
  })

function firstString(rec: Record<string, unknown>, keys: string[]) {
  for (const k of keys) {
    const v = rec[k]
    if (typeof v === "string" && v.trim()) return k
  }
  return null
}

/** One list item: "**Headline** — detail", then its other fields nested. */
function itemLines(
  item: unknown,
  checklist: boolean,
  depth: number,
  pad: string
): string[] {
  const done = (rec: Record<string, unknown> | null) =>
    !!rec && DONE_KEYS.some((k) => rec[k] === true)
  const bullet = (rec: Record<string, unknown> | null) =>
    checklist ? `- [${done(rec) ? "x" : " "}] ` : "- "
  if (isScalar(item))
    return [pad + bullet(null) + indent(scalarText(item), pad + "  ")]
  const rec = asRecord(item)
  if (!rec || depth >= MAX_DEPTH) return [pad + bullet(null) + inlineJSON(item)]
  const labelKey = firstString(rec, LABEL_KEYS)
  const detailKey = firstString(
    rec,
    DETAIL_KEYS.filter((k) => k !== labelKey)
  )
  const used = new Set([labelKey, detailKey, ...(checklist ? DONE_KEYS : [])])
  let head = ""
  if (labelKey) head = `**${oneLine(rec[labelKey] as string)}**`
  if (detailKey) head += (head ? " — " : "") + oneLine(rec[detailKey] as string)
  const rest = Object.entries(rec).filter(
    ([k, v]) => !used.has(k) && !isBlank(v)
  )
  if (!head && rest.length > 0) {
    // No headline field: the first plain field stands in for one.
    const i = rest.findIndex(([, v]) => isScalar(v))
    if (i >= 0) {
      const [k, v] = rest.splice(i, 1)[0]
      head = `**${keyLabel(k)}:** ${oneLine(scalarText(v as Scalar))}`
    }
  }
  if (!head && rest.length > 0) {
    // Only nested fields: the first one's label becomes the bullet line, so
    // the record is not shown once as JSON and again field by field.
    const [k, v] = rest.shift()!
    const [first, ...nested] = fieldLines(k, v, depth + 1, pad)
    return [
      pad + bullet(rec) + first.slice(pad.length + 2),
      ...nested,
      ...rest.flatMap(([k, v]) => fieldLines(k, v, depth + 1, pad + "  ")),
    ]
  }
  const lines = [
    pad + bullet(rec) + indent(head || inlineJSON(rec), pad + "  "),
  ]
  for (const [k, v] of rest)
    lines.push(...fieldLines(k, v, depth + 1, pad + "  "))
  return lines
}

/** A nested field as "- **Key:** value", or a labelled sub-list. */
function fieldLines(
  key: string,
  value: unknown,
  depth: number,
  pad: string
): string[] {
  const label = `**${keyLabel(key)}:**`
  if (isScalar(value))
    return [`${pad}- ${label} ${indent(scalarText(value), pad + "  ")}`]
  if (depth >= MAX_DEPTH) return [`${pad}- ${label} ${inlineJSON(value)}`]
  if (Array.isArray(value)) {
    const checklist = isChecklistKey(key)
    return [
      `${pad}- ${label}`,
      ...value.flatMap((v) => itemLines(v, checklist, depth + 1, pad + "  ")),
    ]
  }
  const rec = asRecord(value)
  if (!rec) return [`${pad}- ${label} ${inlineJSON(value)}`]
  return [
    `${pad}- ${label}`,
    ...Object.entries(rec)
      .filter(([, v]) => !isBlank(v))
      .flatMap(([k, v]) => fieldLines(k, v, depth + 1, pad + "  ")),
  ]
}

/** A top-level field as its own "### Key" section. */
function sectionMarkdown(key: string, value: unknown): string {
  const heading = `### ${keyLabel(key)}`
  if (Array.isArray(value)) {
    const checklist = isChecklistKey(key)
    const lines = value.flatMap((v) => itemLines(v, checklist, 1, ""))
    return `${heading}\n\n${lines.join("\n")}`
  }
  const rec = asRecord(value)
  if (!rec) return `${heading}\n\n${scalarText(value as Scalar)}`
  const lines = Object.entries(rec)
    .filter(([, v]) => !isBlank(v))
    .flatMap(([k, v]) => fieldLines(k, v, 1, ""))
  return `${heading}\n\n${lines.join("\n")}`
}

/**
 * A structured result (a digest of reminders, actions, findings…) laid out
 * as a person would write it: the prose body first, each list or group as a
 * headed section, actionable lists as a checklist. The raw JSON stays on the
 * step's details view.
 */
function structuredToMarkdown(output: unknown): string {
  if (Array.isArray(output))
    return output.flatMap((v) => itemLines(v, false, 0, "")).join("\n")
  const rec = asRecord(output)
  if (!rec) return ""
  const textKey = firstString(rec, [...TEXT_KEYS])
  const parts: string[] = []
  if (textKey) parts.push((rec[textKey] as string).trim())
  const facts: string[] = []
  for (const [k, v] of Object.entries(rec)) {
    if (k === textKey || isBlank(v)) continue
    if (k === "suggestions" && isNextStepsList(v)) continue
    if (isScalar(v)) {
      // Beside a prose body, loose scalars (counts, ids) are bookkeeping.
      if (!textKey) facts.push(`**${keyLabel(k)}:** ${scalarText(v)}`)
      continue
    }
    parts.push(sectionMarkdown(k, v))
  }
  if (facts.length) parts.splice(textKey ? 1 : 0, 0, facts.join("  \n"))
  return parts.join("\n\n")
}

/**
 * Renders a step output as markdown. A string is already prose; an object or
 * list becomes a readable summary — its text field, then headed sections and
 * checklists for its structured parts. Only a value with nothing to lay out
 * falls back to a fenced JSON block.
 */
export function outputToMarkdown(output: unknown): string {
  if (output == null) return ""
  if (typeof output === "string") {
    // A step that answered in JSON text ({"reasoning":"","results":[…]}) is
    // laid out like any structured result, never shown as raw JSON.
    const parsed = parseJSONText(output)
    return parsed === undefined ? output.trim() : outputToMarkdown(parsed)
  }
  if (typeof output === "number" || typeof output === "boolean")
    return String(output)
  // An empty list is no result, so an earlier step's output leads instead.
  if (Array.isArray(output) && output.length === 0) return ""
  const md = structuredToMarkdown(output)
  if (md) return md
  return "```json\n" + JSON.stringify(output, null, 2) + "\n```"
}

/** An object or list written as JSON text; undefined for anything else. */
function parseJSONText(text: string): unknown {
  const trimmed = text.trim()
  if (!/^[[{]/.test(trimmed)) return undefined
  try {
    const value: unknown = JSON.parse(trimmed)
    return value && typeof value === "object" ? value : undefined
  } catch {
    return undefined
  }
}

/**
 * JSON text that did not parse, so it was not laid out: `{"news":{"quer…`,
 * `[{"id":…` or `[[{"query":…`. Prose that merely opens with brackets
 * (`[[Note]] …`) is not JSON: after `[[` only `{`, `[` or `"` counts, and
 * an object must open with a quoted key and its colon.
 */
const CUT_OFF_JSON = /^(?:\{\s*"(?:\\.|[^"\\])*"\s*:|\[\s*(?:[{"]|\[\s*[{["]))/

/** What a step returns when it only did something: nothing to preview. */
const ACKNOWLEDGEMENT = /^(?:done|ok|okay|sent|success)\.?$/i

/** An output that only says an action happened ("done", "sent"). */
export const isAcknowledgement = (output: unknown): boolean =>
  ACKNOWLEDGEMENT.test(outputToMarkdown(output))

/**
 * A step's output in one short line of plain words, for a list of steps: the
 * full data waits behind "Show data". Empty when there is nothing worth a
 * line: no output, a bare acknowledgement ("done"), or JSON that was cut off
 * before it could be read.
 */
export function outputPreview(output: unknown, max = 140): string {
  const md = outputToMarkdown(output)
  // JSON inside a code fence needs no check here: plainTextLines drops a fence,
  // closed or cut off, and keeps any prose around it.
  if (CUT_OFF_JSON.test(md) || ACKNOWLEDGEMENT.test(md)) return ""
  return plainTextLines(md, max)
}

const hasOutput = (sr: RecipeStepRun) => outputToMarkdown(sr.output) !== ""

/**
 * The result a person came for: the output of the last step that produced
 * one. Routers and skipped steps are passed over — a router's "output" is its
 * branch decision, not the workflow's answer. So is a decision step that took
 * a branch: its answer chose the path, and the path made the result.
 */
export function selectFinalOutput(
  steps: RecipeStepRun[]
): RecipeStepRun | null {
  for (let i = steps.length - 1; i >= 0; i--) {
    const sr = steps[i]
    if (sr.status === "skipped" || sr.kind === "router") continue
    if (sr.kind === "decision" && sr.edgeTaken) continue
    if (hasOutput(sr)) return sr
  }
  return null
}

const isBrief = (md: string) => md.length < 200 && !md.includes("\n")

/**
 * The step whose output the result page leads with. Normally the final output;
 * but a trailing step that only confirms a save ("saved", "Saved the digest to
 * digests/w39.md", or save_artifact's own { id, path, status } record) is
 * bookkeeping — the file card already says so — and the substance is the last
 * AI step's output that went INTO the file. A short line from a trailing
 * script step reads the same way even when no file card was found.
 */
export function selectResultStep(
  steps: RecipeStepRun[],
  savedFile: boolean
): RecipeStepRun | null {
  const final = selectFinalOutput(steps)
  if (!final) return null
  const confirmsSave =
    isSavedRecord(final.output) ||
    (isBrief(outputToMarkdown(final.output)) &&
      (savedFile || final.kind === "script"))
  // The answer a trailing acknowledgement ("done") came after: the last
  // earlier output that is neither a save record, an acknowledgement, nor a
  // script's own confirmation of a save ("saved", "Saved the digest to …").
  // Any other short script result ("42") is an answer and is kept.
  const saidBefore = () =>
    selectFinalOutput(
      steps
        .slice(0, steps.indexOf(final))
        .filter(
          (s) =>
            !isSavedRecord(s.output) &&
            !isAcknowledgement(s.output) &&
            !(
              s.kind === "script" &&
              /^saved\b/i.test(outputToMarkdown(s.output))
            )
        )
    )
  // An AI step can end on "done" too, with nothing saved.
  if (!confirmsSave) {
    return (isAcknowledgement(final.output) && saidBefore()) || final
  }
  const earlier = steps
    .slice(0, steps.indexOf(final))
    .filter(
      (s) => !isSavedRecord(s.output) && !isBrief(outputToMarkdown(s.output))
    )
  const substance =
    selectFinalOutput(earlier.filter((s) => s.kind === "agentic")) ??
    (savedFile ? selectFinalOutput(earlier) : null)
  if (substance) return substance
  // A final step that only says "done" (it sent the result somewhere) is not
  // the result, however short the answer before it was: lead with that
  // answer rather than the acknowledgement.
  if (isAcknowledgement(final.output)) {
    const said = saidBefore()
    if (said) return said
  }
  // A bare save record says nothing the file card doesn't.
  return isSavedRecord(final.output) ? null : final
}

export interface SavedFile {
  id: string
  path: string
}

const parseJSON = (v: unknown): unknown => {
  if (typeof v !== "string") return v
  try {
    return JSON.parse(v)
  } catch {
    return undefined
  }
}

// save_artifact's own answer, alone or as a list — nothing else in it.
function isSavedRecord(v: unknown): boolean {
  if (Array.isArray(v)) return v.length > 0 && v.every(isSavedRecord)
  const rec = asRecord(v)
  return (
    !!rec &&
    typeof rec.id === "string" &&
    typeof rec.path === "string" &&
    rec.status === "saved"
  )
}

// save_artifact answers { id, path, revision, status: "saved" }. Recognize that
// shape wherever it surfaces, nested at most a few levels (a script step
// commonly returns it inside its own result object).
function collectSaved(v: unknown, out: SavedFile[], depth = 0) {
  if (depth > 4 || v == null) return
  if (Array.isArray(v)) {
    for (const item of v) collectSaved(item, out, depth + 1)
    return
  }
  const rec = asRecord(v)
  if (!rec) return
  if (
    typeof rec.id === "string" &&
    rec.id &&
    typeof rec.path === "string" &&
    rec.path &&
    (rec.status === "saved" || "revision" in rec)
  ) {
    out.push({ id: rec.id, path: rec.path })
    return
  }
  for (const val of Object.values(rec)) collectSaved(val, out, depth + 1)
}

/**
 * Every file the run saved with save_artifact, from the places that result can
 * land: the tool_result event the runner records after each save (script and
 * AI steps alike), an applied parked action, an agentic step's tool results
 * (recorded in the next model turn's input), and — for runs recorded before
 * tool_result existed — a script step's returned output.
 */
export function findSavedFiles(
  steps: RecipeStepRun[],
  actions: RecipeProposedAction[],
  events: RecipeRunEvent[]
): SavedFile[] {
  const found: SavedFile[] = []
  for (const a of actions)
    if (a.toolName === "save_artifact" && a.status === "applied")
      collectSaved(parseJSON(a.result), found)
  for (const e of events) {
    if (e.type === "tool_result") {
      const p = asRecord(e.payload)
      if (p?.tool === "save_artifact") collectSaved(parseJSON(p.result), found)
      continue
    }
    if (e.type !== "agent_turn") continue
    const input = asRecord(e.payload)?.input
    if (!Array.isArray(input)) continue
    for (const m of input) {
      const rec = asRecord(m)
      if (rec?.role === "tool" && rec.name === "save_artifact")
        collectSaved(parseJSON(rec.content), found)
    }
  }
  for (const sr of steps) collectSaved(sr.output, found)
  const seen = new Set<string>()
  return found.filter((f) => !seen.has(f.id) && !!seen.add(f.id))
}

/** Distinct tools a step called, in first-use order, from its timeline. */
export function stepToolNames(events: RecipeRunEvent[]): string[] {
  const names: string[] = []
  const add = (n: unknown) => {
    if (typeof n === "string" && n && !names.includes(n)) names.push(n)
  }
  for (const e of events) {
    const p = asRecord(e.payload)
    if (
      e.type === "tool_call" ||
      e.type === "action_auto_applied" ||
      e.type === "action_parked"
    )
      add(p?.tool)
    else if (e.type === "agent_turn" && Array.isArray(p?.toolCalls))
      for (const c of p.toolCalls) add(asRecord(c)?.name)
  }
  return names
}

/**
 * What a fan-out step didn't run for: its list wasn't there, or was longer than
 * the step takes. The step finishes as usual either way, so only the backend's
 * events (recipes/fanout.go) tell.
 */
export function fanoutNote(events: RecipeRunEvent[], t: TranslateFn): string {
  for (const e of events) {
    const p = asRecord(e.payload)
    if (e.type === "list_missing" && typeof p?.source === "string")
      return t(
        msg(
          "There was no list called “{{key}}”, so this step had nothing to run for."
        ),
        { key: p.source }
      )
    if (
      e.type === "items_left_out" &&
      typeof p?.ran === "number" &&
      typeof p.total === "number"
    )
      return t(
        msg(
          "Only the first {{ran}} of {{total}} items are included, because Max items is {{ran}}."
        ),
        { ran: p.ran, total: p.total }
      )
  }
  return ""
}

/**
 * True when the recipe's graph actually branches, loops or fans out — the
 * only case where a drawn flow says more than the step list already does.
 */
export function hasBranching(recipe: Recipe | undefined): boolean {
  if (!recipe) return false
  if (recipe.steps.some((s) => s.kind !== "agentic" && s.kind !== "script"))
    return true
  return recipe.edges.some((e) => e.kind !== "seq")
}

/**
 * Whether a run is paused for another workflow. The server also pauses a run
 * ("awaiting_child") while a Parallel step's items are worked on, and that is
 * the run's own step, so it reads as running.
 */
export function waitsOnSubWorkflow(run: RecipeRun): boolean {
  return (
    run.status === "awaiting_child" &&
    (run.stepRuns ?? []).some(
      (s) => s.kind === "subrecipe" && s.status === "running"
    )
  )
}

export interface RunProgress {
  /** The step executing now, when one is. */
  current: RecipeStepRun | null
  /** 1-based index of `current` (or of the next step) among the run's steps. */
  index: number
  /** Planned step count, or 0 when a branching graph makes it unknowable. */
  total: number
  completed: number
}

export function runProgress(
  steps: RecipeStepRun[],
  recipe: Recipe | undefined
): RunProgress {
  const done = steps.filter(
    (s) => s.status === "completed" || s.status === "skipped"
  ).length
  const currentIdx = steps.findIndex(
    (s) => s.status === "running" || s.status === "awaiting_approval"
  )
  const total =
    recipe && !hasBranching(recipe)
      ? Math.max(recipe.steps.length, steps.length)
      : 0
  return {
    current: currentIdx >= 0 ? steps[currentIdx] : null,
    index:
      currentIdx >= 0 ? currentIdx + 1 : Math.min(done + 1, total || done + 1),
    total,
    completed: done,
  }
}

/**
 * Steps of a linear recipe that have not started yet, so a running run can
 * show what is still ahead instead of only what already happened.
 */
export function upcomingSteps(
  steps: RecipeStepRun[],
  recipe: Recipe | undefined
): Recipe["steps"] {
  if (!recipe || hasBranching(recipe)) return []
  const started = new Set(steps.map((s) => s.stepId))
  return [...recipe.steps]
    .sort((a, b) => a.position - b.position)
    .filter((s) => !started.has(s.id))
}

/** A suggested next action from a run: what, why, and the request to send. */
export interface NextStep {
  title: string
  reason: string
  prompt: string
}

/**
 * The run's suggested next steps: the latest step that offered any (a
 * suggestNextSteps AI step answers {summary, suggestions}). Incomplete
 * entries are dropped.
 */
export function findNextSteps(steps: RecipeStepRun[]): NextStep[] {
  for (let i = steps.length - 1; i >= 0; i--) {
    const rec = asRecord(parseJSON(steps[i].output))
    const list = rec?.suggestions
    if (!Array.isArray(list)) continue
    const out: NextStep[] = []
    for (const item of list) {
      const r = asRecord(item)
      const title = typeof r?.title === "string" ? r.title.trim() : ""
      const prompt = typeof r?.prompt === "string" ? r.prompt.trim() : ""
      const reason = typeof r?.reason === "string" ? r.reason.trim() : ""
      if (title && prompt) out.push({ title, reason, prompt })
    }
    if (out.length) return out.slice(0, 3)
  }
  return []
}

// --- A run that found nothing ------------------------------------------------

/**
 * How a run that finished with nothing to show reads.
 *
 * - `fault`: "Finished, but found nothing", with Fix it. A workflow's first
 *   run that comes back empty probably has something wrong with it, and so
 *   does one whose first-run check failed.
 * - `quiet`: "Finished. Nothing new this time." A workflow that has worked
 *   before and finds nothing on a later run has usually just had a quiet
 *   week; the copy doesn't assume a fault.
 */
export type EmptyRunTone = "fault" | "quiet"

/** A history this long may be cut off, so its oldest run proves nothing. */
const RUN_HISTORY_MAY_BE_CUT = 50

/**
 * Whether `run` is the workflow's first run to complete, as far as the
 * history shows. Undefined while the history isn't known.
 */
export function isFirstCompletedRun(
  run: Pick<RecipeRun, "id" | "createdAt" | "firstRunCheck">,
  history: readonly Pick<RecipeRun, "id" | "createdAt" | "status">[] | undefined
): boolean | undefined {
  // The backend checks a workflow's first completed run, and only that one.
  if (run.firstRunCheck) return true
  if (!history) return undefined
  const earlier = history.some(
    (other) =>
      other.id !== run.id &&
      other.status === "completed" &&
      other.createdAt < run.createdAt
  )
  if (earlier) return false
  return history.length >= RUN_HISTORY_MAY_BE_CUT ? false : true
}

export function emptyRunTone(
  run: Pick<RecipeRun, "firstRunCheck">,
  firstRun: boolean | undefined
): EmptyRunTone {
  if (run.firstRunCheck?.verdict === "failed") return "fault"
  // Not known yet: say the calm thing rather than raise a false alarm.
  return firstRun ? "fault" : "quiet"
}

/** The first-run check's sentence, with a plain default when it has none. */
export function firstRunCheckSummary(
  check: NonNullable<RecipeRun["firstRunCheck"]>,
  t: TranslateFn
): string {
  const summary = check.summary.trim()
  if (summary) return summary
  switch (check.verdict) {
    case "passed":
      return t(msg("It did what was asked."))
    case "partial":
      return t(msg("It missed part of what was asked."))
    case "failed":
      return t(msg("It didn't do what was asked."))
  }
}

// --- A completed run with failed steps ---------------------------------------

/**
 * "1 step failed", for a run that carried on past a failed step and completed;
 * "" when none failed. Also "" when its decision step had no usable answer:
 * the run already says so, and that is the failed step.
 */
export function failedStepsLabel(
  run: Pick<RecipeRun, "status" | "outcome" | "outcomeReason" | "failedSteps">,
  t: TranslateFn
): string {
  if (run.status !== "completed" || decisionOutcome(run) === "unusable")
    return ""
  const count = run.failedSteps
  if (!count) return ""
  return count === 1
    ? t(msg("1 step failed"))
    : t(msg("{{count}} steps failed"), { count })
}

// --- A run that failed -------------------------------------------------------

/** A step as the editor numbers and names it: "Step 1", "Research pricing". */
export interface StepRef {
  number: number
  name: string
}

export interface RunFailure {
  /**
   * Why it failed, in the backend's one plain sentence for the workflow's
   * owner ("Ditto finished the work but couldn't format the result. Run it
   * again."). Empty when the backend has no plain reason for this failure.
   */
  reason: string
  /** The failure's code ("output_format"), or "". */
  code: string
  /** The step it stopped at, when one can be named. */
  step: StepRef | null
  /** Whether it stopped at a Code step, which has code to check. */
  codeStep: boolean
  /** The technical text. It belongs under "Show error details" only. */
  detail: string
}

// The runner writes a failed run's error as "step 0 (Name) failed: detail",
// counting steps from zero. Nobody reads a workflow as starting at step 0.
const STEP_ERROR = /^step (\d+) \((.*?)\) failed:\s*/

// The same prefix wherever the stored text is shown whole: also after an
// approval, and behind the name of the sub-workflow it happened in. An error
// from saving a workflow ("step 1 (Name): …") already counts from one.
const STORED_STEP =
  /^((?:sub-workflow ".*?" child failed: )*)step (\d+)(?= \([\s\S]*?\) failed(?: after approval)?:)/

/** A run's stored error with its step numbered as the editor shows it. */
export const readableRunError = (message: string): string =>
  message.replace(
    STORED_STEP,
    (_, before: string, n: string) => `${before}step ${Number(n) + 1}`
  )

/** The step's place in the workflow as the editor lists it, from 1. */
export function stepNumber(
  sr: RecipeStepRun,
  recipe: Recipe | undefined
): number {
  if (recipe && sr.stepId) {
    const i = [...recipe.steps]
      .sort((a, b) => a.position - b.position)
      .findIndex((s) => s.id === sr.stepId)
    if (i >= 0) return i + 1
  }
  return sr.position + 1
}

/**
 * What a failed run says: the plain reason when the backend gives one, the
 * step it stopped at (numbered and named as the editor shows it, never
 * "step 0"), and the technical text for the details view.
 */
export function runFailure(
  run: Pick<RecipeRun, "errorMessage" | "failureCode" | "failureReason">,
  steps: RecipeStepRun[],
  recipe?: Recipe
): RunFailure {
  const failed = steps.find((s) => s.status === "failed")
  const raw = (run.errorMessage || failed?.errorMessage || "").trim()
  const named = STEP_ERROR.exec(raw)
  const step: StepRef | null = failed
    ? { number: stepNumber(failed, recipe), name: failed.name }
    : named
      ? { number: Number(named[1]) + 1, name: named[2] }
      : null
  const code = run.failureCode || failed?.failureCode || ""
  const reason = (run.failureReason || failed?.failureReason || "").trim()
  return {
    reason,
    code,
    step,
    codeStep: failed?.kind === "script",
    // A refused balance check has nothing technical to add to its reason.
    // Otherwise the step is already named above it, in the editor's numbering.
    detail:
      code === FAILURE_INSUFFICIENT_BALANCE && reason
        ? ""
        : named && step
          ? raw.slice(named[0].length)
          : raw,
  }
}

/**
 * Whether running it again is the remedy: nothing in the workflow needs
 * fixing, the answer just didn't come out in shape this time.
 */
export const runAgainFixes = (failure: Pick<RunFailure, "code">): boolean =>
  failure.code === FAILURE_OUTPUT_FORMAT ||
  failure.code === FAILURE_NO_PROVIDER ||
  failure.code === FAILURE_WALLET_RESERVED ||
  failure.code === FAILURE_DECISION_INVALID

/**
 * Whether adding credits is the remedy. The workflow is fine, so the person is
 * sent to billing rather than to its steps.
 */
export const addCreditsFixes = (failure: Pick<RunFailure, "code">): boolean =>
  failure.code === FAILURE_INSUFFICIENT_BALANCE ||
  isOutOfCreditsErrorCode(failure.code)

// --- A run whose decision step decided what happened ------------------------

export interface RunDecision {
  /**
   * "unusable": the decision had no usable answer, so nothing that depended
   * on it ran. "no_action": it answered, and the path it chose had nothing
   * to do.
   */
  outcome: DecisionOutcome
  /** The decision step's run, when the step runs are attached. */
  step: RecipeStepRun | null
  /**
   * For "unusable": the backend's plain reason (the step's failureReason),
   * or "" when it has none.
   */
  reason: string
}

/**
 * What a completed run's decision step did, when that is why the run has
 * nothing to show: the backend's outcome reason when it recorded one, else (a
 * run detail from an older backend) the step runs themselves. A failed
 * decision step in a completed run had no usable answer: it took no branch
 * rather than fail the run. A completed decision that was the last step to
 * run chose a path with nothing on it. A run with a result is left alone: a
 * failed decision on one path does not explain what another path produced,
 * and its own step row already says why it failed.
 */
export function runDecision(
  run: Pick<RecipeRun, "status" | "outcome" | "outcomeReason">,
  steps: RecipeStepRun[]
): RunDecision | null {
  if (run.status !== "completed" || !foundNothing(run)) return null
  const decisions = steps.filter((s) => s.kind === "decision")
  const failed = decisions.find((s) => s.status === "failed") ?? null
  const ran = steps.filter((s) => s.status !== "skipped")
  const last = ran[ran.length - 1]
  const chose =
    last?.kind === "decision" && last.status === "completed" ? last : null
  const recorded = decisionOutcome(run)
  const outcome: DecisionOutcome | null =
    recorded ?? (failed ? "unusable" : chose ? "no_action" : null)
  if (!outcome) return null
  const step = outcome === "unusable" ? failed : (chose ?? null)
  return {
    outcome,
    step,
    reason: outcome === "unusable" ? (failed?.failureReason ?? "").trim() : "",
  }
}

// The backend stores a reconnect failure as
// "app_reconnect_required[<connection>:<app>:<need>]: <message> (reference <ref>)",
// where the connection is the native Google account or a Composio app.
const RECONNECT_TARGET =
  /app_reconnect_required\[(google|composio):([a-z]+):[a-z]*\]/

const RECONNECT_APP_NAMES: Record<string, string> = {
  gmail: "Gmail",
  googlecalendar: "Google Calendar",
  googledocs: "Google Docs",
  googlesheets: "Google Sheets",
  googledrive: "Google Drive",
}

/** Where a run that needs an app reconnected sends the person. */
export interface ReconnectTarget {
  /** The app's connection panel in Apps & services. */
  href: string
  /** The app to name on the button ("Gmail"), or "" when it isn't known. */
  app: string
}

/**
 * The connection to reconnect, when the run failed because a connected app
 * refused a call for a missing permission; undefined for any other failure.
 * A Composio app opens its own panel; the native Google connection opens the
 * Google Workspace account panel, since one grant covers all its services.
 */
export function reconnectTarget(
  failure: Pick<RunFailure, "code" | "detail">
): ReconnectTarget | undefined {
  if (failure.code !== FAILURE_APP_RECONNECT) return undefined
  const m = RECONNECT_TARGET.exec(failure.detail)
  if (!m) return { href: "/settings/apps", app: "" }
  const [, source, app] = m
  if (source === "google")
    return {
      href: "/settings/apps?connect=google&connectSource=ditto",
      app: "Google",
    }
  return {
    href: `/settings/apps?connect=${encodeURIComponent(app)}&connectSource=composio`,
    app: RECONNECT_APP_NAMES[app] ?? "",
  }
}

/** "Stopped at step 2: Write the digest.", or "" when no step can be named. */
export function stoppedAtLine(
  failure: Pick<RunFailure, "step">,
  t: TranslateFn
): string {
  const step = failure.step
  if (!step) return ""
  const name = step.name.trim()
  return name
    ? t(msg("Stopped at step {{n}}: {{name}}."), { n: step.number, name })
    : t(msg("Stopped at step {{n}}."), { n: step.number })
}

/**
 * The inputs a run was started with, to show them and to start it again the
 * same way. The runner keeps them in the run's context under "inputs", from the
 * first step it finishes. Until then, and for good when the first step fails,
 * the context is the values as they were sent (backend runner.go seedState).
 */
export function runInputs(
  run: Pick<RecipeRun, "context"> &
    Partial<Pick<RecipeRun, "currentStep" | "frontier">>
): Record<string, unknown> | undefined {
  const context = asRecord(run.context)
  if (!context) return undefined
  let inputs = asRecord(context.inputs)
  if (!inputs && !run.currentStep && run.frontier == null) {
    // An event's own content travels beside the values.
    const { event: _event, ...sent } = context
    inputs = sent
  }
  return inputs && Object.keys(inputs).length > 0 ? inputs : undefined
}

/** One input of a run, in words. */
export interface RunInputLine {
  name: string
  label: string
  value: string
}

function inputValueText(
  value: unknown,
  param: InputParam | undefined,
  t: TranslateFn
): string {
  if (value === null || value === undefined) return ""
  if (typeof value === "boolean") return value ? t(msg("Yes")) : t(msg("No"))
  if (Array.isArray(value) && value.every((v) => typeof v !== "object"))
    return value
      .map((v) => inputValueText(v, param, t))
      .filter(Boolean)
      .join(", ")
  if (typeof value === "object") return JSON.stringify(value)
  const text = String(value).trim()
  return param?.options?.find((o) => o.value === text)?.label?.trim() || text
}

/**
 * What a run was given for each of the workflow's inputs, in the order the
 * workflow asks for them. Blank ones are left out. An input the workflow no
 * longer has is still listed when the run is known to have had it.
 */
export function runInputLines(
  run: Parameters<typeof runInputs>[0],
  params: InputParam[],
  t: TranslateFn
): RunInputLine[] {
  const inputs = runInputs(run)
  if (!inputs) return []
  const seeded = !!asRecord(asRecord(run.context)?.inputs)
  const known = params.map((p) => p.name)
  const names = [
    ...known,
    ...(seeded ? Object.keys(inputs).filter((n) => !known.includes(n)) : []),
  ]
  return names.flatMap((name) => {
    const param = params.find((p) => p.name === name)
    const value = Object.hasOwn(inputs, name)
      ? inputValueText(inputs[name], param, t)
      : ""
    return value ? [{ name, label: inputLabel(param ?? { name }), value }] : []
  })
}

/** Cuts text to at most `max`, never through the middle of an emoji. */
export function shortenText(text: string, max: number): string {
  if (text.length <= max) return text
  const cut = text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "")
  return `${cut.trimEnd()}…`
}

// A row shows one line of this; the rest would only weigh the page down.
const SUMMARY_VALUE_MAX = 120

/** A run's inputs on one line: "City: Boston · Days: 7". */
export function runInputSummary(lines: RunInputLine[]): string {
  return lines
    .map(
      ({ label, value }) =>
        `${label}: ${shortenText(value.replace(/\s+/g, " "), SUMMARY_VALUE_MAX)}`
    )
    .join(" · ")
}

/** How the run history is ordered. Newest first is the default. */
export type RunSortOrder = "newest" | "oldest" | "status"

/** When a run happened, as the history shows it: started, else queued. */
export function runTime(run: {
  startedAt?: string | null
  createdAt: string
}): string {
  return run.startedAt || run.createdAt
}

// Sorting by status puts what needs the person first, then what is still
// moving, then how finished runs ended. Runs with the same status stay
// newest first. Workflow runs and scheduled-automation runs share these.
const STATUS_SORT_RANK: Record<string, number> = {
  awaiting_approval: 0,
  awaiting_input: 1,
  failed: 2,
  running: 3,
  awaiting_child: 4,
  pending: 5,
  completed: 6,
  cancelled: 7,
}

type SortableRun = {
  id: string
  status: string
  startedAt?: string | null
  createdAt: string
}

/**
 * The run history in the chosen order, without touching the list given.
 * `time` is the moment the history shows for a run.
 */
export function sortRuns<R extends SortableRun>(
  runs: readonly R[],
  order: RunSortOrder,
  time: (run: R) => string = runTime
): R[] {
  const at = (r: R) => Date.parse(time(r)) || 0
  const newestFirst = (a: R, b: R) =>
    at(b) - at(a) || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  const rank = (r: R) => STATUS_SORT_RANK[r.status] ?? 99
  return [...runs].sort((a, b) => {
    if (order === "oldest") return -newestFirst(a, b)
    if (order === "status") return rank(a) - rank(b) || newestFirst(a, b)
    return newestFirst(a, b)
  })
}
