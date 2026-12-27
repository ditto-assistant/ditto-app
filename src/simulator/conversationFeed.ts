/**
 * The bounded v5 conversation feed (DITTO-2802), served offline.
 *
 * A port of backend `pkg/services/conversationfeed` and
 * `conversationactivity` (ditto-assistant/backend#4579, #4590) over the
 * simulator's stored `Memory` objects, so the app's consumer, its tests and
 * the large-space harness run against the contract rather than a guess at it.
 * The spec is backend `docs/conversation-feed-api.md`; every budget below is
 * the one it names, measured the way the server measures it (`encoding/json`
 * output, HTML escaping included) and enforced on that measure.
 *
 * Simulator differences, all deliberate:
 * - Cursors are the v2 mock's offsets, so a cursor from either version still
 *   continues the other (the backend's are pair IDs for the same reason).
 * - A pair's `revision` is a counter the simulator bumps on request
 *   (`bumpSimulatorPairRevision`), since stored fixtures never grow in place.
 * - The activity cursor binding is a deterministic 64-hex digest, not SHA-256:
 *   handlers here are synchronous and only need the binding to be stable.
 * - Nothing is presigned: simulator attachment URLs never expire.
 */
import type { DiscordEvent } from "@/types/messageContext"
import type { ContentV2, Memory } from "@/types/memory"
import { findStructuredOutputRecord } from "@/lib/structuredToolOutput"

// --- Budgets (backend conversationfeed/feed.go, part.go) ---------------------

export const FEED_BUDGETS = {
  pageTargetBytes: 256 << 10,
  pageMaxBytes: 512 << 10,
  maxFeedLimit: 20,
  defaultLimit: 5,
  maxPartsPerSide: 48,
  outputSideBytes: 64 << 10,
  inputSideBytes: 32 << 10,
  textPrefixBytes: 16 << 10,
  inlinePartBytes: 24 << 10,
  envelopeFieldBytes: 8 << 10,
  feedbackCommentBytes: 2 << 10,
  turnStringBytes: 1 << 10,
  identifierBytes: 512,
  feedAnnotationBytes: 16 << 10,
  defaultPartsLimit: 24,
  partsPageBytes: 256 << 10,
  partsPageSideBytes: (256 << 10) - (4 << 10),
  partBodyChunkBytes: 256 << 10,
  partResponseBytes: 512 << 10,
  partAnnotationBytes: 64 << 10,
  partSideFieldBytes: 32 << 10,
  maxPartResults: 16,
  maxRecallMemories: 50,
  recallRetrievalBytes: 32 << 10,
  activityDefaultLimit: 20,
  activityMaxLimit: 50,
  activityMaxQueryBytes: 256,
  maxCursorBytes: 256,
  maxSummaryToolNames: 32,
  maxSummaryToolNameBytes: 64,
} as const

// --- Wire types ----------------------------------------------------------------

export type FeedSide = "input" | "output"
export type FeedTruncated = {
  field: "content"
  shownBytes: number
  totalBytes: number
}
export type FeedPart = ContentV2 & {
  index: number
  truncated?: FeedTruncated
  deferred?: { bytes: number }
  callName?: string
  callIndex?: number
  contentId?: string
  hash?: string
  storageKey?: string
}
export type FeedMore = { before: number; count: number }
export type FeedSideStats = { total: number; hidden: number; more?: FeedMore }
export type FeedActivitySummary = {
  revision: string
  lastToolName?: string
  toolNames?: string[]
  total: number
  toolCallCount: number
  answerStart: number
  toolResultCount: number
  reasoningCount: number
  failedToolCount: number
  pendingToolCallCount: number
  toolNamesTruncated?: boolean
}
export type FeedTurn = {
  id: string
  timestamp: string
  messageContext?: unknown
  tokenUsage?: unknown
  activity?: FeedActivitySummary
  inference?: { supersedesOutputOf?: string; hidePrompt?: boolean }
  respondingAgent?: Memory["respondingAgent"]
  mentionChain?: Memory["mentionChain"]
  mentions?: Memory["mentions"]
  messageOrigin?: string
  authorUID?: string
  sessionID?: string
  sourceContext?: string
  source?: string
  feedbackType?: string
  feedbackComment?: string
  revision: string
  metadata?: unknown
  input: FeedPart[]
  output: FeedPart[]
  omittedFields?: string[]
  inputStats: FeedSideStats
  outputStats: FeedSideStats
  seedMemoryCount?: number
  agentSaved: boolean
}
export type FeedPage = {
  nextCursor?: string
  items: FeedTurn[]
  pageLimitedByBytes?: boolean
}

// --- Encoding measures (backend conversationfeed/encode.go) ----------------------

/** Upper bound on the bytes encoding/json writes for one code point. */
function escapedCost(cp: number): number {
  if (cp < 0x20 || cp === 0x3c || cp === 0x3e || cp === 0x26) return 6
  if (cp === 0x22 || cp === 0x5c) return 2
  if (cp === 0x2028 || cp === 0x2029) return 6
  // Lone surrogates are invalid UTF-8; Go writes �.
  if (cp >= 0xd800 && cp <= 0xdfff) return 6
  return cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
}

/** Encoded size of a string's JSON form, quotes excluded. */
export function encodedStringLen(text: string): number {
  let n = 0
  for (const ch of text) n += escapedCost(ch.codePointAt(0)!)
  return n
}

/** Longest code-point prefix whose encoded form fits in `maxEncoded`. */
export function prefixWithin(text: string, maxEncoded: number): string {
  let used = 0
  let end = 0
  for (const ch of text) {
    const cost = escapedCost(ch.codePointAt(0)!)
    if (used + cost > maxEncoded) return text.slice(0, end)
    used += cost
    end += ch.length
  }
  return text
}

export function utf8Length(text: string): number {
  let n = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
  }
  return n
}

/**
 * Exact size `encoding/json` (HTML escaping on) writes for a JSON value:
 * JSON.stringify's UTF-8 length plus the escapes Go adds and JS does not.
 */
export function goEncodedLength(value: unknown): number {
  const text = JSON.stringify(value) ?? "null"
  let n = 0
  for (const ch of text) {
    const cp = ch.codePointAt(0)!
    if (cp === 0x3c || cp === 0x3e || cp === 0x26) n += 6
    else if (cp === 0x2028 || cp === 0x2029) n += 6
    else n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4
  }
  return n
}

/** Cut to at most `n` UTF-8 bytes on a code-point boundary. */
export function prefixBytes(text: string, n: number): string {
  if (utf8Length(text) <= n) return text
  let used = 0
  let end = 0
  for (const ch of text) {
    const size = utf8Length(ch)
    if (used + size > n) break
    used += size
    end += ch.length
  }
  return text.slice(0, end)
}

/** Cut to at most `units` UTF-16 code units, never splitting a pair. */
export function prefixUTF16(text: string, units: number): string {
  let end = 0
  for (const ch of text) {
    if (end + ch.length > units) break
    end += ch.length
  }
  return text.slice(0, end)
}

/** UTF-8 byte offset → string index, or -1 off a code-point boundary. */
function byteOffsetToIndex(text: string, offset: number): number {
  if (offset === 0) return 0
  let bytes = 0
  let index = 0
  for (const ch of text) {
    if (bytes === offset) return index
    if (bytes > offset) return -1
    bytes += utf8Length(ch)
    index += ch.length
  }
  return bytes === offset ? index : -1
}

// --- Visibility (backend conversationfeed/visibility.go) ---------------------------

const ASK_USER_QUESTION = "AskUserQuestion"
const ARTIFACTS_TOOL = "artifacts"
const INLINE_TOOL_CALLS = 10
const CARD_KIND = /^[a-z][a-z0-9_]*$/
const CARD_KIND_LITERAL = /kind\\*"\s*:\s*\\*"[a-z][a-z0-9_]*\\*"/
const ASIDE_PROMPT =
  /^\[SUGGESTION MODE:|^describe your most recent action in 3-5 words using present tense/i
const KNOWN_KINDS = new Set([
  "chat",
  "tool_round",
  "aside",
  "compaction",
  "title",
  "auto_review",
  "structured_output",
  "probe",
])

type InferenceKind = { kind: string; sessionId: string }

export function feedInferenceContext(
  sourceContext: string | undefined,
  input: readonly ContentV2[] | undefined
): InferenceKind | null {
  if (!sourceContext || !sourceContext.trimStart().startsWith("{")) return null
  let raw: Record<string, unknown>
  try {
    raw = JSON.parse(sourceContext) as Record<string, unknown>
  } catch {
    return null
  }
  if (raw.v !== 1 || typeof raw.kind !== "string") return null
  const kind = KNOWN_KINDS.has(raw.kind) ? raw.kind : "chat"
  const context = {
    kind,
    sessionId: typeof raw.sessionId === "string" ? raw.sessionId : "",
  }
  if (
    raw.api === "anthropic" &&
    (kind === "chat" || kind === "tool_round") &&
    ASIDE_PROMPT.test(
      (input ?? [])
        .map((part) => part.content ?? "")
        .join("\n")
        .trim()
    )
  )
    context.kind = "aside"
  return context
}

const chatKind = (context: InferenceKind) =>
  context.kind === "chat" || context.kind === "tool_round"
const blank = (text: string | undefined) => !(text ?? "").trim()

/** Each result index → the last call carrying its id (activity pairing). */
export function callOwners(parts: readonly ContentV2[]): Map<number, number> {
  const last = new Map<string, number>()
  parts.forEach((part, i) => {
    if (part.type === "tool_call" && part.toolCall)
      last.set(part.toolCall.id, i)
  })
  const owners = new Map<number, number>()
  parts.forEach((part, i) => {
    const id = part.toolCallResponse?.id
    if (id && last.has(id)) owners.set(i, last.get(id)!)
  })
  return owners
}

const acceptsCard = (record: Record<string, unknown>) =>
  typeof record.kind === "string" && CARD_KIND.test(record.kind)

function mayHoldRecord(output: string): boolean {
  const text = output.trimStart()
  return (
    text !== "" &&
    (text[0] === "{" || text[0] === '"' || output.includes("```"))
  )
}

export function isCardResult(part: ContentV2, callName: string): boolean {
  const response = part.toolCallResponse
  if (part.type !== "tool_result" || !response) return false
  if (callName === ARTIFACTS_TOOL || response.originToolName === ARTIFACTS_TOOL)
    return true
  const out = response.output ?? ""
  if (
    out.includes("viewUrl") ||
    out.startsWith('Your questions have been answered: "') ||
    out.startsWith('The user answered: "')
  )
    return true
  return (
    mayHoldRecord(out) &&
    CARD_KIND_LITERAL.test(out) &&
    !!findStructuredOutputRecord(out, acceptsCard)
  )
}

const isQuestionCall = (part: ContentV2) =>
  part.type === "tool_call" && part.toolCall?.name === ASK_USER_QUESTION

function sideParts(memory: Memory, side: FeedSide): ContentV2[] {
  return (side === "input" ? memory.input : memory.output) ?? []
}

/** Which parts of one side render by default. */
export function visibleParts(
  memory: Memory,
  side: FeedSide,
  expanded = false
): boolean[] {
  const parts = sideParts(memory, side)
  const vis = parts.map(() => false)
  const context = feedInferenceContext(memory.sourceContext, memory.input)
  if (context && !chatKind(context) && !expanded) return vis
  const owners = callOwners(parts)
  const callName = (i: number) =>
    owners.has(i) ? (parts[owners.get(i)!]!.toolCall?.name ?? "") : ""
  if (side === "input") {
    parts.forEach((part, i) => {
      if (part.type === "reasoning" || part.type === "seed_memories") return
      if (part.type === "tool_call") vis[i] = isQuestionCall(part)
      else if (part.type === "tool_result")
        vis[i] = isCardResult(part, callName(i))
      else vis[i] = true
    })
    return vis
  }
  let answerStart = parts.length
  while (answerStart > 0 && parts[answerStart - 1]!.type === "text")
    answerStart--
  let toolCalls = 0
  let lastText = -1
  parts.forEach((part, i) => {
    if (part.type === "tool_call") toolCalls++
    else if (part.type === "text" && !blank(part.content)) lastText = i
  })
  const allText = !!context && toolCalls <= INLINE_TOOL_CALLS
  let prevText = -1
  parts.forEach((part, i) => {
    switch (part.type) {
      case "text":
        vis[i] = allText || i >= answerStart || i === lastText
        if (!blank(part.content)) prevText = i
        return
      case "reasoning":
      case "seed_memories":
        return
      case "tool_call":
      case "tool_result":
        if (isQuestionCall(part) || isCardResult(part, callName(i))) {
          vis[i] = true
          if (prevText >= 0) vis[prevText] = true
        }
        return
      default:
        vis[i] = true
    }
  })
  return vis
}

// --- Part building ------------------------------------------------------------------

function cloneBodies(part: ContentV2): FeedPart {
  const copy = { ...part } as FeedPart
  if (part.toolCall) copy.toolCall = { ...part.toolCall }
  if (part.toolCallResponse)
    copy.toolCallResponse = { ...part.toolCallResponse }
  if (part.a2ui) copy.a2ui = { ...part.a2ui }
  if (part.safety) copy.safety = { ...part.safety }
  return copy
}

function capIdentifiers(part: FeedPart) {
  const cut = (value: string | undefined) =>
    value === undefined
      ? value
      : prefixBytes(value, FEED_BUDGETS.identifierBytes)
  if (part.toolCall) {
    part.toolCall.id = cut(part.toolCall.id)!
    part.toolCall.name = cut(part.toolCall.name)!
  }
  if (part.toolCallResponse) {
    part.toolCallResponse.id = cut(part.toolCallResponse.id)!
    if (part.toolCallResponse.originToolName !== undefined)
      part.toolCallResponse.originToolName = cut(
        part.toolCallResponse.originToolName
      )
  }
  if (part.a2ui) {
    part.a2ui.uiId = cut(part.a2ui.uiId)!
    if (part.a2ui.actionId) part.a2ui.actionId = cut(part.a2ui.actionId)
    if (part.a2ui.cardTitle) part.a2ui.cardTitle = cut(part.a2ui.cardTitle)
    if (part.a2ui.actionLabel)
      part.a2ui.actionLabel = cut(part.a2ui.actionLabel)
  }
  for (const key of [
    "originalFilename",
    "artifactId",
    "contentId",
    "hash",
    "storageKey",
  ] as const) {
    if (typeof part[key] === "string") part[key] = cut(part[key])
  }
}

function setCall(
  part: FeedPart,
  owners: Map<number, number>,
  parts: readonly ContentV2[]
) {
  if (!part.toolCallResponse) return
  const owner = owners.get(part.index)
  if (owner === undefined) return
  part.callName = prefixBytes(
    parts[owner]!.toolCall?.name ?? "",
    FEED_BUDGETS.identifierBytes
  )
  part.callIndex = owner
}

/** Upper bound on a part's full encoded size without encoding its bodies. */
function estimateEncoded(
  part: ContentV2,
  index: number,
  owners: Map<number, number>,
  parts: readonly ContentV2[]
): number {
  const keyOverhead = 32
  const body = (text: string | undefined) =>
    text ? encodedStringLen(text) + keyOverhead : 0
  const copy = cloneBodies(part)
  let n = body(copy.content)
  copy.content = ""
  if (copy.toolCall) {
    n += body(copy.toolCall.args)
    copy.toolCall.args = ""
  }
  if (copy.toolCallResponse) {
    n += body(copy.toolCallResponse.output)
    copy.toolCallResponse.output = ""
  }
  copy.index = index
  setCall(copy, owners, parts)
  return n + goEncodedLength(copy)
}

/** A placeholder: type, address, identity and safety; no body. */
function stubPart(
  part: ContentV2,
  index: number,
  owners: Map<number, number>,
  parts: readonly ContentV2[],
  full: number
): [FeedPart, number] {
  const source = cloneBodies(part)
  capIdentifiers(source)
  const stub: FeedPart = {
    type: prefixBytes(String(part.type), 128) as ContentV2["type"],
    content: "",
    index,
    deferred: { bytes: full },
  }
  if (source.id !== undefined) stub.id = source.id
  if (source.originalFilename !== undefined)
    stub.originalFilename = source.originalFilename
  if (source.artifactId !== undefined) stub.artifactId = source.artifactId
  if (source.a2ui) stub.a2ui = source.a2ui
  if (source.safety) stub.safety = source.safety
  if (source.toolCall)
    stub.toolCall = {
      id: source.toolCall.id,
      name: source.toolCall.name,
      args: "",
    }
  if (source.toolCallResponse)
    stub.toolCallResponse = {
      id: source.toolCallResponse.id,
      output: "",
      ...(source.toolCallResponse.originToolName
        ? { originToolName: source.toolCallResponse.originToolName }
        : {}),
    }
  setCall(stub, owners, parts)
  return [stub, goEncodedLength(stub)]
}

/** A wire copy: identifiers capped, long text cut, oversized parts deferred. */
function buildPart(
  part: ContentV2,
  index: number,
  owners: Map<number, number>,
  parts: readonly ContentV2[]
): [FeedPart, number] {
  const full = estimateEncoded(part, index, owners, parts)
  if (
    part.annotations != null &&
    goEncodedLength(part.annotations) > FEED_BUDGETS.feedAnnotationBytes
  )
    return stubPart(part, index, owners, parts, full)
  const copy = cloneBodies(part)
  capIdentifiers(copy)
  copy.index = index
  setCall(copy, owners, parts)
  if (copy.type === "text") {
    const body = copy.content ?? ""
    if (encodedStringLen(body) > FEED_BUDGETS.textPrefixBytes) {
      const shown = prefixWithin(body, FEED_BUDGETS.textPrefixBytes)
      copy.content = shown
      copy.truncated = {
        field: "content",
        shownBytes: utf8Length(shown),
        totalBytes: utf8Length(body),
      }
    }
  } else if (
    full >
    FEED_BUDGETS.inlinePartBytes + FEED_BUDGETS.identifierBytes
  ) {
    return stubPart(part, index, owners, parts, full)
  }
  const n = goEncodedLength(copy)
  if (n > FEED_BUDGETS.inlinePartBytes)
    return stubPart(part, index, owners, parts, full)
  return [copy, n]
}

/** Visible parts below `before`, latest first, within a budget and a cap. */
function planSide(
  memory: Memory,
  side: FeedSide,
  before: number,
  maxParts: number,
  budget: number,
  expanded: boolean
): { parts: FeedPart[]; stats: FeedSideStats } {
  const parts = sideParts(memory, side)
  const vis = visibleParts(memory, side, expanded)
  const owners = callOwners(parts)
  let hidden = 0
  const candidates: number[] = []
  for (let i = parts.length - 1; i >= 0; i--) {
    if (!vis[i]) {
      hidden++
      continue
    }
    if (i < before) candidates.push(i)
  }
  const kept: FeedPart[] = []
  let used = 2
  let more: FeedMore | undefined
  for (let k = 0; k < candidates.length; k++) {
    const i = candidates[k]!
    if (k === maxParts) {
      more = { before: i + 1, count: candidates.length - k }
      break
    }
    let [part, n] = buildPart(parts[i]!, i, owners, parts)
    if (used + n + 1 > budget && !part.deferred)
      [part, n] = stubPart(
        parts[i]!,
        i,
        owners,
        parts,
        estimateEncoded(parts[i]!, i, owners, parts)
      )
    if (used + n + 1 > budget) {
      more = { before: i + 1, count: candidates.length - k }
      break
    }
    kept.push(part)
    used += n + 1
  }
  kept.sort((a, b) => a.index - b.index)
  return {
    parts: kept,
    stats: { total: parts.length, hidden, ...(more ? { more } : {}) },
  }
}

// --- Activity (backend conversationactivity) -----------------------------------

const toolResultFailed = (output: string, toolName: string) => {
  if (toolName === "run_code" || !output.includes("error")) return false
  try {
    const record = JSON.parse(output.trim()) as unknown
    if (!record || typeof record !== "object" || Array.isArray(record))
      return false
    if (!("error" in record)) return false
    const error = (record as { error: unknown }).error
    if (error === null || error === false || error === "") return false
    return true
  } catch {
    return false
  }
}

type OutputScan = {
  calls: Map<string, number>
  results: Map<number, number>
  lastResult: Map<string, number>
  completed: Set<string>
  answerStart: number
  toolCalls: number
  output: ContentV2[]
}

function scanOutput(memory: Memory): OutputScan {
  const output = memory.output ?? []
  let answerStart = output.length
  while (answerStart > 0 && output[answerStart - 1]!.type === "text")
    answerStart--
  const scan: OutputScan = {
    calls: new Map(),
    results: new Map(),
    lastResult: new Map(),
    completed: new Set(),
    answerStart,
    toolCalls: 0,
    output,
  }
  output.slice(0, answerStart).forEach((part, i) => {
    if (part.type !== "tool_call") return
    scan.toolCalls++
    if (part.toolCall) scan.calls.set(part.toolCall.id, i)
  })
  output.forEach((part, i) => {
    const id = part.toolCallResponse?.id
    if (!id) return
    const call = scan.calls.get(id)
    if (call !== undefined && i < answerStart)
      scan.results.set(call, (scan.results.get(call) ?? 0) + 1)
    if (part.type === "tool_result") {
      scan.lastResult.set(id, i)
      scan.completed.add(id)
    } else if (
      part.type === "tool_result_image" &&
      part.content &&
      !part.content.startsWith("data:")
    )
      scan.completed.add(id)
  })
  return scan
}

const pairedResult = (scan: OutputScan, part: ContentV2) =>
  !!part.toolCallResponse?.id && scan.calls.has(part.toolCallResponse.id)

function callStatus(
  scan: OutputScan,
  call: ContentV2
): "done" | "failed" | "pending" {
  if (!call.toolCall) return "done"
  const id = call.toolCall.id
  const last = id ? scan.lastResult.get(id) : undefined
  if (last !== undefined)
    return toolResultFailed(
      scan.output[last]!.toolCallResponse?.output ?? "",
      call.toolCall.name
    )
      ? "failed"
      : "done"
  if (id && scan.completed.has(id)) return "done"
  return "pending"
}

export function summarizeActivity(
  memory: Memory,
  revision: string
): FeedActivitySummary {
  const scan = scanOutput(memory)
  const summary: FeedActivitySummary = {
    revision,
    total: 0,
    toolCallCount: scan.toolCalls,
    answerStart: scan.answerStart,
    toolResultCount: 0,
    reasoningCount: 0,
    failedToolCount: 0,
    pendingToolCallCount: 0,
  }
  const unresolved = new Map<string, number>()
  const seen = new Set<string>()
  const names: string[] = []
  for (const part of scan.output.slice(0, scan.answerStart)) {
    if (!pairedResult(scan, part)) summary.total++
    if (part.type === "reasoning") summary.reasoningCount++
    else if (part.type === "tool_result") summary.toolResultCount++
    else if (part.type === "tool_call") {
      const name = part.toolCall?.name ?? ""
      const status = callStatus(scan, part)
      if (status === "failed")
        unresolved.set(name, (unresolved.get(name) ?? 0) + 1)
      else if (status === "done") unresolved.delete(name)
      else summary.pendingToolCallCount++
      if (!name) continue
      const label = prefixBytes(name, FEED_BUDGETS.maxSummaryToolNameBytes)
      summary.lastToolName = label
      if (seen.has(label)) continue
      seen.add(label)
      if (names.length === FEED_BUDGETS.maxSummaryToolNames) {
        summary.toolNamesTruncated = true
        continue
      }
      names.push(label)
    }
  }
  if (names.length) summary.toolNames = names
  for (const count of unresolved.values()) summary.failedToolCount += count
  if (!summary.lastToolName) delete summary.lastToolName
  return summary
}

/** Deterministic 64-hex binding for an activity cursor (not cryptographic). */
function binding(parts: string[]): string {
  const text = JSON.stringify(parts)
  let out = ""
  for (let round = 0; round < 8; round++) {
    let h = (0x811c9dc5 ^ round) >>> 0
    for (let i = 0; i < text.length; i++)
      h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0
    out += h.toString(16).padStart(8, "0")
  }
  return out
}

const base64url = (text: string) =>
  btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const unbase64url = (text: string) =>
  atob(text.replace(/-/g, "+").replace(/_/g, "/"))

export type ActivityEntry = {
  type: string
  label: string
  preview: string
  outputIndex: number
  position: number
  resultCount: number
  failed?: boolean
}
export type ActivityPage = {
  nextCursor?: string
  revision: string
  items: ActivityEntry[]
  total: number
  filteredTotal: number
  toolCallCount: number
  answerStart: number
}

export class FeedRequestError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string
  ) {
    super(message)
  }
}

const invalidActivity = () =>
  new FeedRequestError(
    400,
    "activity_invalid",
    "Choose valid activity page options."
  )

export function activityPage(
  memory: Memory,
  graph: string,
  revision: string,
  options: { query?: string; cursor?: string; limit?: number }
): ActivityPage {
  const limit = options.limit ?? FEED_BUDGETS.activityDefaultLimit
  const rawQuery = options.query ?? ""
  if (
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > FEED_BUDGETS.activityMaxLimit ||
    utf8Length(rawQuery) > FEED_BUDGETS.activityMaxQueryBytes
  )
    throw invalidActivity()
  const query = rawQuery.trim().toLowerCase()
  const bound = binding(["activity-v1", graph, memory.id, revision, query])
  let offset = 0
  if (options.cursor) {
    if (options.cursor.length > FEED_BUDGETS.maxCursorBytes)
      throw invalidActivity()
    let decoded: { b?: unknown; o?: unknown }
    try {
      decoded = JSON.parse(unbase64url(options.cursor)) as typeof decoded
    } catch {
      throw invalidActivity()
    }
    if (
      typeof decoded.b !== "string" ||
      !/^[0-9a-f]{64}$/.test(decoded.b) ||
      typeof decoded.o !== "number" ||
      !Number.isInteger(decoded.o) ||
      decoded.o <= 0 ||
      Object.keys(decoded).length !== 2
    )
      throw invalidActivity()
    if (decoded.b !== bound)
      throw new FeedRequestError(
        409,
        "activity_changed",
        "This activity changed. Reload its first page."
      )
    offset = decoded.o
  }
  const scan = scanOutput(memory)
  const page: ActivityPage = {
    items: [],
    revision,
    total: 0,
    filteredTotal: 0,
    toolCallCount: scan.toolCalls,
    answerStart: scan.answerStart,
  }
  scan.output.slice(0, scan.answerStart).forEach((part, i) => {
    if (pairedResult(scan, part)) return
    page.total++
    let label = String(part.type).replaceAll("_", " ")
    if (part.type === "text") label = "Agent"
    if (part.toolCall?.name) label = part.toolCall.name
    const preview =
      (part.type === "text" || part.type === "reasoning") &&
      !part.toolCall &&
      !part.toolCallResponse
        ? prefixUTF16(part.content ?? "", 200)
        : ""
    if (query && !`${label} ${preview}`.toLowerCase().includes(query)) return
    page.filteredTotal++
    if (page.filteredTotal <= offset || page.items.length === limit) return
    const entry: ActivityEntry = {
      type: prefixBytes(String(part.type), 64),
      label: prefixBytes(label, 256),
      preview,
      outputIndex: i,
      position: page.total,
      resultCount: scan.results.get(i) ?? 0,
    }
    if (part.toolCall && callStatus(scan, part) === "failed")
      entry.failed = true
    page.items.push(entry)
  })
  if (offset > page.filteredTotal) throw invalidActivity()
  const next = offset + page.items.length
  if (next < page.filteredTotal)
    page.nextCursor = base64url(JSON.stringify({ b: bound, o: next }))
  return page
}

// --- Turns and pages ------------------------------------------------------------------

/** Pair revisions. Fixtures never grow in place, so tests bump them. */
const pairRevisions = new Map<string, number>()
export const simulatorPairRevision = (id: string) =>
  String(pairRevisions.get(id) ?? 1)
export function bumpSimulatorPairRevision(id: string): string {
  const next = (pairRevisions.get(id) ?? 1) + 1
  pairRevisions.set(id, next)
  return String(next)
}
export function resetSimulatorPairRevisions() {
  pairRevisions.clear()
}

const timestampOf = (memory: Memory) => {
  const time = new Date(memory.timestamp as unknown as string | Date)
  return Number.isFinite(time.getTime())
    ? time.toISOString()
    : String(memory.timestamp)
}

/** One turn's default view within its budgets. */
export function feedTurn(memory: Memory): FeedTurn {
  const revision = simulatorPairRevision(memory.id)
  const turn: FeedTurn = {
    id: memory.id,
    timestamp: timestampOf(memory),
    revision,
    input: [],
    output: [],
    inputStats: { total: 0, hidden: 0 },
    outputStats: { total: 0, hidden: 0 },
    agentSaved: !!memory.agentSaved,
  }
  if (memory.messageOrigin) turn.messageOrigin = memory.messageOrigin
  if (memory.feedbackType) turn.feedbackType = memory.feedbackType
  if (memory.seedMemories?.length)
    turn.seedMemoryCount = memory.seedMemories.length
  const omitted: string[] = []
  const small = (
    name: "authorUID" | "sessionID" | "source",
    value: string | undefined
  ) => {
    if (!value) return
    if (encodedStringLen(value) > FEED_BUDGETS.turnStringBytes)
      omitted.push(name)
    else turn[name] = value
  }
  small("authorUID", memory.authorUID)
  small(
    "sessionID",
    (memory as Memory & { sessionID?: string }).sessionID ?? undefined
  )
  small("source", memory.source)
  if (memory.sourceContext) {
    if (goEncodedLength(memory.sourceContext) > FEED_BUDGETS.envelopeFieldBytes)
      omitted.push("sourceContext")
    else turn.sourceContext = memory.sourceContext
  }
  if (memory.feedbackComment) {
    if (
      encodedStringLen(memory.feedbackComment) >
      FEED_BUDGETS.feedbackCommentBytes
    )
      omitted.push("feedbackComment")
    else turn.feedbackComment = memory.feedbackComment
  }
  for (const [name, value] of [
    ["metadata", memory.metadata],
    ["mentions", memory.mentions],
    ["respondingAgent", memory.respondingAgent],
    ["mentionChain", memory.mentionChain],
    ["tokenUsage", memory.tokenUsage],
    ["messageContext", fitDiscordEvent(memory.messageContext)],
  ] as const) {
    if (value == null) continue
    if (goEncodedLength(value) > FEED_BUDGETS.envelopeFieldBytes)
      omitted.push(name)
    else (turn as Record<string, unknown>)[name] = value
  }
  const input = planSide(
    memory,
    "input",
    memory.input?.length ?? 0,
    FEED_BUDGETS.maxPartsPerSide,
    FEED_BUDGETS.inputSideBytes,
    false
  )
  const output = planSide(
    memory,
    "output",
    memory.output?.length ?? 0,
    FEED_BUDGETS.maxPartsPerSide,
    FEED_BUDGETS.outputSideBytes,
    false
  )
  turn.input = input.parts
  turn.inputStats = input.stats
  turn.output = output.parts
  turn.outputStats = output.stats
  const summary = summarizeActivity(memory, revision)
  if (summary.total > 0) turn.activity = summary
  if (omitted.length) turn.omittedFields = omitted
  return turn
}

// Router snapshot deduplication (backend conversationfeed/inference.go).
const partIdentity = (part: ContentV2) =>
  part.toolCall?.id
    ? `call:${part.toolCall.id}`
    : part.toolCallResponse?.id
      ? `result:${part.toolCallResponse.id}`
      : part.type === "text"
        ? `text:${part.content}`
        : `part:${JSON.stringify(part)}`

const inputText = (input: readonly ContentV2[] | undefined) =>
  (input ?? [])
    .map((part) => (part.type === "text" ? part.content : ""))
    .join("\n")
    .trim()

/** Newest-first window → per newer pair: hide its prompt / supersede a pair. */
export function projectFeedInference(
  window: readonly Memory[]
): Map<string, { supersedesOutputOf?: string; hidePrompt?: boolean }> {
  const sessions = new Map<
    string,
    { id: string; prompt: string; text: string; output: ContentV2[] }
  >()
  const result = new Map<
    string,
    { supersedesOutputOf?: string; hidePrompt?: boolean }
  >()
  for (const memory of [...window].reverse()) {
    const context = feedInferenceContext(memory.sourceContext, memory.input)
    if (!context?.sessionId || !chatKind(context)) continue
    const output = memory.output ?? []
    const current = {
      id: memory.id,
      prompt: JSON.stringify(memory.input ?? []),
      text: inputText(memory.input),
      output,
    }
    const previous = sessions.get(context.sessionId)
    let continuation = false
    if (context.kind === "tool_round" && previous) {
      const calls = new Set(
        previous.output.flatMap((part) =>
          part.toolCall?.id ? [part.toolCall.id] : []
        )
      )
      const shared = output.some(
        (part) => !!part.toolCall?.id && calls.has(part.toolCall.id)
      )
      continuation =
        previous.prompt === current.prompt ||
        (current.text !== "" && previous.text === current.text && shared)
      if (continuation && previous.output.length > 0) {
        const prefix =
          previous.output.length <= output.length &&
          previous.output.every(
            (part, i) => JSON.stringify(part) === JSON.stringify(output[i])
          )
        let inOrder = false
        if (!prefix && shared) {
          const keys = output.map(partIdentity)
          let cursor = 0
          inOrder = previous.output.every((part) => {
            const at = keys.indexOf(partIdentity(part), cursor)
            if (at < 0) return false
            cursor = at + 1
            return true
          })
        }
        if (prefix || inOrder)
          result.set(memory.id, {
            ...result.get(memory.id),
            supersedesOutputOf: previous.id,
          })
      }
    }
    if (continuation)
      result.set(memory.id, { ...result.get(memory.id), hidePrompt: true })
    sessions.set(context.sessionId, current)
  }
  return result
}

/**
 * Backend `DiscordEvent.Fit`, closely enough for the simulator: an event over
 * the envelope is sent as a `partial` copy with shortened messages.
 */
function fitDiscordEvent(context: unknown): unknown {
  const event = (context as { discordEvent?: DiscordEvent } | undefined)
    ?.discordEvent
  const room = FEED_BUDGETS.envelopeFieldBytes
  if (!event || goEncodedLength(context) <= room) return context
  const { instructions: _, topic: __, gaps: ___, ...header } = event
  const messages: DiscordEvent["messages"] = []
  const fitted = () => ({
    discordEvent: { ...header, messages, partial: true },
  })
  for (const { replyTo: _, attachments, ...message } of [
    ...event.messages,
  ].reverse()) {
    messages.unshift({
      ...message,
      content:
        message.content.length > 300
          ? `${message.content.slice(0, 300)}…`
          : message.content,
      ...(attachments
        ? { attachments: attachments.map(({ name }) => ({ name })) }
        : {}),
    })
    if (goEncodedLength(fitted()) > room) {
      messages.shift()
      break
    }
  }
  return fitted()
}

/**
 * Assemble a feed page from the turns a v2-shaped page returned plus the one
 * row after it (for snapshot comparison only). The first turn is always kept;
 * later turns stop at the page target. `cursor` is the offset of `memories[0]`.
 */
export function assembleFeedPage(
  memories: readonly Memory[],
  lookahead: Memory | undefined,
  cursor: number,
  hasMore: boolean
): FeedPage {
  const inference = projectFeedInference(
    lookahead ? [...memories, lookahead] : memories
  )
  const page: FeedPage = { items: [] }
  let used = goEncodedLength({
    items: [],
    nextCursor: "x".repeat(FEED_BUDGETS.maxCursorBytes),
    pageLimitedByBytes: true,
  })
  for (const memory of memories) {
    const turn = feedTurn(memory)
    const projected = inference.get(memory.id)
    if (projected?.supersedesOutputOf || projected?.hidePrompt)
      turn.inference = projected
    const n = goEncodedLength(turn) + 1
    if (page.items.length > 0 && used + n > FEED_BUDGETS.pageTargetBytes) {
      page.pageLimitedByBytes = true
      break
    }
    page.items.push(turn)
    used += n
  }
  if (page.pageLimitedByBytes || hasMore)
    page.nextCursor = String(cursor + page.items.length)
  return page
}

// --- Lazy reads -------------------------------------------------------------------------

export type PartsPage = {
  more?: FeedMore
  revision: string
  side: FeedSide
  parts: FeedPart[]
}

export function partsPage(
  memory: Memory,
  side: FeedSide,
  before: number | undefined,
  limit: number
): PartsPage {
  const total = sideParts(memory, side).length
  const bound =
    before === undefined || before < 0 || before > total ? total : before
  const planned = planSide(
    memory,
    side,
    bound,
    limit,
    FEED_BUDGETS.partsPageSideBytes,
    true
  )
  return {
    revision: simulatorPairRevision(memory.id),
    side,
    parts: planned.parts,
    ...(planned.stats.more ? { more: planned.stats.more } : {}),
  }
}

type BodyField = "content" | "toolCall.args" | "toolCallResponse.output"

function bodyField(part: ContentV2): BodyField {
  if (part.type === "tool_call" && part.toolCall) return "toolCall.args"
  if (part.type === "tool_result_image" && part.toolCallResponse)
    // Go's len(): UTF-8 bytes (conversationfeed/part.go), not UTF-16 units.
    return utf8Length(part.content ?? "") >
      utf8Length(part.toolCallResponse.output ?? "")
      ? "content"
      : "toolCallResponse.output"
  if (part.type === "tool_result" && part.toolCallResponse)
    return "toolCallResponse.output"
  return "content"
}

function readField(part: FeedPart, field: BodyField): string {
  if (field === "toolCall.args") return part.toolCall?.args ?? ""
  if (field === "toolCallResponse.output")
    return part.toolCallResponse?.output ?? ""
  return part.content ?? ""
}

function writeField(part: FeedPart, field: BodyField, value: string) {
  if (field === "toolCall.args" && part.toolCall) part.toolCall.args = value
  else if (field === "toolCallResponse.output" && part.toolCallResponse)
    part.toolCallResponse.output = value
  else part.content = value
}

export type PartRead = {
  body: {
    nextOffset?: number
    field: BodyField
    offset: number
    length: number
    totalBytes: number
  }
  revision: string
  side: FeedSide
  results?: FeedPart[]
  omitted?: string[]
  part: FeedPart
  resultsMore?: number
}

export function partRead(
  memory: Memory,
  side: FeedSide,
  index: number,
  offset: number
): PartRead {
  const parts = sideParts(memory, side)
  if (!Number.isInteger(index) || index < 0 || index >= parts.length)
    throw new FeedRequestError(
      404,
      "conversation_not_found",
      "This conversation is unavailable."
    )
  const owners = callOwners(parts)
  const copy = cloneBodies(parts[index]!)
  const field = bodyField(copy)
  const body = readField(copy, field)
  const start = byteOffsetToIndex(body, offset)
  if (!Number.isInteger(offset) || offset < 0 || start < 0)
    throw new FeedRequestError(
      400,
      "conversation_part_invalid",
      "Choose a valid part of this conversation."
    )
  capIdentifiers(copy)
  const read: PartRead = {
    revision: simulatorPairRevision(memory.id),
    side,
    part: copy,
    body: { field, offset, length: 0, totalBytes: utf8Length(body) },
  }
  const omitted: string[] = []
  if (
    copy.annotations != null &&
    goEncodedLength(copy.annotations) > FEED_BUDGETS.partAnnotationBytes
  ) {
    delete copy.annotations
    omitted.push("annotations")
  }
  for (const other of [
    "content",
    "toolCall.args",
    "toolCallResponse.output",
  ] as const) {
    if (other === field) continue
    const present =
      other === "content"
        ? true
        : other === "toolCall.args"
          ? !!copy.toolCall
          : !!copy.toolCallResponse
    if (
      present &&
      encodedStringLen(readField(copy, other)) > FEED_BUDGETS.partSideFieldBytes
    ) {
      writeField(copy, other, "")
      omitted.push(other)
    }
  }
  const chunk = prefixWithin(body.slice(start), FEED_BUDGETS.partBodyChunkBytes)
  writeField(copy, field, chunk)
  copy.index = index
  setCall(copy, owners, parts)
  read.body.length = utf8Length(chunk)
  const next = offset + read.body.length
  if (next < read.body.totalBytes) read.body.nextOffset = next
  if (omitted.length) read.omitted = omitted
  if (copy.type === "tool_call" && copy.toolCall) {
    const results = [...owners]
      .filter(([, owner]) => owner === index)
      .map(([result]) => result)
      .sort((a, b) => a - b)
    let remaining =
      FEED_BUDGETS.partResponseBytes - goEncodedLength(read) - 1024
    const kept: FeedPart[] = []
    for (let k = 0; k < results.length; k++) {
      const r = results[k]!
      if (k === FEED_BUDGETS.maxPartResults) {
        read.resultsMore = results.length - k
        break
      }
      let [part, n] = buildPart(parts[r]!, r, owners, parts)
      if (n + 1 > remaining && !part.deferred)
        [part, n] = stubPart(
          parts[r]!,
          r,
          owners,
          parts,
          estimateEncoded(parts[r]!, r, owners, parts)
        )
      if (n + 1 > remaining) {
        read.resultsMore = results.length - k
        break
      }
      kept.push(part)
      remaining -= n + 1
    }
    if (kept.length) read.results = kept
  }
  return read
}

export type Recall = {
  retrieval?: unknown
  revision: string
  memories: unknown[]
  total: number
  retrievalOmitted?: boolean
}

export function recallFor(memory: Memory): Recall {
  const nodes = memory.seedMemories ?? []
  const recall: Recall = {
    revision: simulatorPairRevision(memory.id),
    total: nodes.length,
    memories: nodes.slice(0, FEED_BUDGETS.maxRecallMemories).map((node) => ({
      ...node,
      pairID: prefixBytes(node.pairID, FEED_BUDGETS.identifierBytes),
      ...(node.parent !== undefined
        ? { parent: prefixBytes(node.parent, FEED_BUDGETS.identifierBytes) }
        : {}),
      ...(node.preview !== undefined
        ? { preview: prefixUTF16(node.preview, 200) }
        : {}),
      ...(node.lexicalSnippet !== undefined
        ? { lexicalSnippet: prefixUTF16(node.lexicalSnippet, 400) }
        : {}),
    })),
  }
  if (memory.retrievalMetadata) {
    if (
      goEncodedLength(memory.retrievalMetadata) >
      FEED_BUDGETS.recallRetrievalBytes
    )
      recall.retrievalOmitted = true
    else recall.retrieval = memory.retrievalMetadata
  }
  return recall
}
