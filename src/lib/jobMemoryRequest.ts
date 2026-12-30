/**
 * A Ditto Code job's wish to delete, change or publish a memory (DITTO-4838).
 * The server files it instead of running it, and takes an approval only from a
 * screen that showed this text (`textShown`).
 */
export type JobMemoryRequest = {
  whatHappens: string
  title: string
  text: string
  /** What `text` would become, also if that is nothing. Set for a change only. */
  newText: string | undefined
  answer: string
  /** What the job asked for besides the texts above. */
  change: { key: string; value: string }[]
  /** What that overwrites. */
  replaces: { key: string; value: string }[]
  findings: string[]
  attachments: string[]
  /** What a newer server says and this version has no place for. */
  other: { key: string; value: string }[]
  space: string
}

type Row = {
  requestId?: string | null
  surface?: string | null
  arguments?: unknown
}

/** Only the server writes these ids, so a tool result can't pass as one. */
export const isJobMemoryRow = (row: Row | undefined): boolean =>
  row?.surface === "mcp" && !!row.requestId?.startsWith("job-memory:")

const text = (value: unknown): string =>
  typeof value === "string" ? value : ""
// Nothing is left out: an entry that is no text is shown as it came.
const list = (value: unknown): string[] =>
  Array.isArray(value)
    ? value.map((item) =>
        typeof item === "string" ? item : JSON.stringify(item)
      )
    : []

const entries = (value: unknown): { key: string; value: string }[] =>
  value && typeof value === "object"
    ? Object.entries(value as Record<string, unknown>).map(([key, item]) => ({
        key,
        value: typeof item === "string" ? item : JSON.stringify(item),
      }))
    : []

// Shown in its own place, or technical: ids and the hash of the attachments.
const PLACED = new Set([
  "what_happens",
  "title",
  "text",
  "new_text",
  "answer",
  "change",
  "replaces",
  "privacy_findings",
  "attachments",
  "space",
  "memoryId",
  "version",
])

// Shown as the old and the new text already.
const SHOWN_AS_TEXT = new Set(["content", "edits"])
// Says nothing to a person. "Review exact arguments" has it.
const TECHNICAL = new Set(["baseRevision"])

/** Undefined when the row is no such request, or has no text to decide about. */
export function jobMemoryRequest(
  row: Row | undefined
): JobMemoryRequest | undefined {
  if (!isJobMemoryRow(row)) return undefined
  const args = row?.arguments
  if (!args || typeof args !== "object") return undefined
  const card = args as Record<string, unknown>
  const whatHappens = text(card.what_happens).trim()
  if (!whatHappens || typeof card.text !== "string") return undefined
  const newText = typeof card.new_text === "string" ? card.new_text : undefined
  return {
    whatHappens,
    title: text(card.title),
    text: card.text,
    newText,
    answer: text(card.answer),
    change: entries(card.change).filter(
      ({ key }) =>
        !TECHNICAL.has(key) &&
        (newText === undefined || !SHOWN_AS_TEXT.has(key))
    ),
    replaces: entries(card.replaces),
    findings: list(card.privacy_findings),
    attachments: list(card.attachments),
    other: entries(card).filter(({ key }) => !PLACED.has(key)),
    space: text(card.space),
  }
}
