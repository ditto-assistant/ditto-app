import type { PassportVendorID } from "@/api/passport"
import { NOTE_EXTENSIONS } from "@/lib/noteExtensions"
import { extractPastedJSON, pastedJSONCandidates } from "./extractPastedJSON"

export interface HistoryImportIntent {
  vendor?: PassportVendorID
  file?: File
  incomplete?: true
}

const sources: [RegExp, PassportVendorID][] = [
  [/\b(?:chat[ -]?gpt|openai)\b/i, "chatgpt"],
  [/\b(?:claude|anthropic)\b/i, "claude"],
  [/\bgemini\b/i, "gemini"],
  [/\bgrok\b/i, "grok"],
  [/\bperplexity\b/i, "perplexity"],
  [/\b(?:ditto |memory )passport\b/i, "ditto"],
  [/\bobsidian\b/i, "obsidian"],
  [/\bjoplin\b/i, "joplin"],
  [/\bgoogle keep\b/i, "google_keep"],
  [/\bapple notes\b/i, "apple_notes"],
  [/\bmarkdown\b/i, "markdown"],
]

/** Keep skill/workflow requests out of Passport, including mixed requests. */
export function mentionsSkillImport(text: string): boolean {
  const start = pasteSource(text)?.start ?? -1
  return /\b(?:skills?|plugins?|workflows?)\b/i.test(
    start < 0 ? text : text.slice(0, start)
  )
}

// Claude's initial JSONL probe needs type, uuid and sessionId. Once the
// transcript is established, metadata and compact summaries can omit IDs.
function claudeRecord(prefix: string, continuation = false): boolean {
  const metadata =
    /"type"\s*:\s*"(?:file-history-snapshot|queue-operation|progress|system)"/.test(
      prefix
    )
  if (
    /"sessionId"\s*:/.test(prefix) &&
    /"uuid"\s*:/.test(prefix) &&
    (metadata || /"type"\s*:\s*"(?:user|assistant)"/.test(prefix))
  )
    return true
  if (!continuation) return false
  return (
    metadata ||
    /"type"\s*:\s*"summary"/.test(prefix) ||
    (/"message"\s*:\s*\{/.test(prefix) &&
      (/"isCompactSummary"\s*:\s*true/.test(prefix) ||
        /"type"\s*:\s*"(?:user|assistant)"/.test(prefix)))
  )
}

// Recognize only the wire formats; the Passport adapters validate and parse
// them. Never interpret text inside an export as a command, even a skill prompt.
function jsonSource(prefix: string): PassportVendorID | null {
  if (!/^\s*[[{]/.test(prefix)) return null
  if (
    /"memories"\s*:\s*\[/.test(prefix) &&
    (/"vendor"\s*:\s*"paste"/i.test(prefix) ||
      /"memories"\s*:\s*\[\s*\{\s*"(?:prompt|response)"\s*:/.test(prefix))
  )
    return "paste"
  if (
    /"mapping"\s*:\s*\{/.test(prefix) &&
    /"(?:current_node|create_time|author)"\s*:/.test(prefix)
  )
    return "chatgpt"
  if (/"chat_messages"\s*:\s*\[/.test(prefix) || claudeRecord(prefix))
    return "claude"
  if (/"header"\s*:\s*"Gemini(?: Apps)?"/i.test(prefix)) return "gemini"
  if (
    /"conversation"\s*:\s*\{/.test(prefix) &&
    /"responses"\s*:\s*\[/.test(prefix)
  )
    return "grok"
  if (
    /"threads"\s*:\s*\[/.test(prefix) &&
    (/"(?:query|citations)"\s*:/.test(prefix) ||
      (/"messages"\s*:\s*\[/.test(prefix) &&
        /"role"\s*:\s*"(?:user|assistant)"/.test(prefix) &&
        /"content"\s*:/.test(prefix)))
  )
    return "perplexity"
  if (
    /"(?:textContent|listContent)"\s*:/.test(prefix) &&
    /"(?:userEdited|created)TimestampUsec"\s*:/.test(prefix)
  )
    return "google_keep"
  return null
}

const probeBytes = 64 * 1024

function pasteSource(text: string) {
  // Never combine markers from unrelated JSON examples. Probes are bounded
  // per document, including a truncated export that should stay out of chat.
  for (const { start, end } of pastedJSONCandidates(text, true)) {
    const source = jsonSource(
      text.slice(start, Math.min(end, start + probeBytes))
    )
    if (source) return { source, start }
  }
  return null
}

export function isHistoryPaste(text: string): boolean {
  return pasteSource(text) !== null
}

// The chat card accepts the same files as Settings. ChatGPT requires a
// ZIP containing a conversations array, and pasted Gemini data uses the
// Takeout directory layout. Only wrap JSON synthesized by this clipboard path, never a
// user-picked file that failed the vendor's accept check.
const pastedArchives = new WeakMap<File, "chatgpt" | "gemini">()

export async function prepareHistoryImportFile(
  file: File,
  vendor: PassportVendorID
): Promise<File> {
  if (pastedArchives.get(file) !== vendor) return file
  const { zipFilesToFile } = await import("./zipFolder")
  const entry =
    vendor === "chatgpt"
      ? "conversations.json"
      : "Takeout/My Activity/Gemini Apps/MyActivity.json"
  return zipFilesToFile([new File([file], entry)], "history.zip")
}

export function historyImportIntent(text: string): HistoryImportIntent | null {
  const pasted = pasteSource(text)?.source
  if (pasted) {
    const data = extractPastedJSON(text, true, (candidate, continuation) => {
      const prefix = candidate.slice(0, probeBytes)
      return continuation
        ? pasted === "claude" && claudeRecord(prefix, true)
        : jsonSource(prefix) === pasted
    })
    if (!data) {
      return { vendor: pasted, incomplete: true }
    }
    let body = data
    if (pasted === "chatgpt" && data.startsWith("{")) {
      try {
        const parsed = JSON.parse(data)
        body = Array.isArray(parsed.conversations)
          ? JSON.stringify(parsed.conversations)
          : "[" + data + "]"
      } catch {
        return { vendor: pasted, incomplete: true }
      }
    }
    const file = new File([body], "history.json", { type: "application/json" })
    if (pasted === "chatgpt" || pasted === "gemini")
      pastedArchives.set(file, pasted)
    return { vendor: pasted, file }
  }
  if (text.length > 512 || mentionsSkillImport(text)) return null
  const request = text
    .trim()
    .replace(/\s+/g, " ")
    .replace(/^(?:hey |hi )?ditto[,!]? /i, "")
    .replace(
      /^(?:how (?:do|can) i|(?:can|could|would|will) you|can i|i(?: want| need|['’]d like) to|let['’]s) /i,
      ""
    )
    .replace(/^(?:please )?(?:help me )?/i, "")
  if (
    !/^(?:import|bring|move|transfer|migrate|upload|restore|load)\b/i.test(
      request
    )
  )
    return null
  if (
    /\b(?:bring up|history of|browser history|search history|medical history|order history)\b/i.test(
      request
    )
  )
    return null
  const matches = sources.filter(([pattern]) => pattern.test(request))
  const hasHistory =
    /\b(?:(?:my |chat |conversation |ai )history|memories)\b/i.test(request)
  const importingChats =
    /\b(?:import|migrate)\b.*\b(?:chats|conversations)\b/i.test(request)
  const namedSource =
    matches.length &&
    (/\b(?:history|chats|conversations|export|data|zip|archive|transcripts?|passport|notes|vault|sessions?)\b/i.test(
      request
    ) ||
      /^import (?:from )?[\w.-]+[?!.]?$/i.test(request))
  if (!hasHistory && !importingChats && !namedSource) return null
  return matches.length === 1 ? { vendor: matches[0][1] } : {}
}

type Detection = {
  conversations?: boolean
  vendor: PassportVendorID | "unknown" | null
  skill: boolean
}

const skillName = /(?:^|[./_-])skill\.md$|\.skill$/i
const conversationName = /(?:^|\/)conversations(?:-\d+)?\.json$/i
const uncertain: Detection = { vendor: "unknown", skill: false }

// Only inspect ZIP central-directory names. JSZip.loadAsync and unzipSync
// require the entire file in memory; we don't need any decompressed content.
// Corrupt, truncated or unsupported directories must not fall through to chat.
async function inspectArchive(file: File): Promise<Detection> {
  const tailStart = Math.max(0, file.size - 22 - 65535)
  const tail = new DataView(await file.slice(tailStart).arrayBuffer())
  let end = tail.byteLength - 22
  while (
    end >= 0 &&
    (tail.getUint32(end, true) !== 0x06054b50 ||
      end + 22 + tail.getUint16(end + 20, true) !== tail.byteLength)
  )
    end--
  if (end < 0 || tail.getUint32(end + 4, true) !== 0) return uncertain
  const offset = tail.getUint32(end + 16, true)
  const size = tail.getUint32(end + 12, true)
  if (offset + size !== tailStart + end || size > 16 * 1024 * 1024)
    return uncertain
  const directory = new DataView(
    await file.slice(offset, offset + size).arrayBuffer()
  )
  const decoder = new TextDecoder()
  const vendors = new Set<PassportVendorID>()
  let skill = skillName.test(file.name)
  let conversations = false
  let claude = false
  let count = 0
  for (let cursor = 0; cursor < size; count++) {
    if (cursor + 46 > size || directory.getUint32(cursor, true) !== 0x02014b50)
      return uncertain
    const length = directory.getUint16(cursor + 28, true)
    const next =
      cursor +
      46 +
      length +
      directory.getUint16(cursor + 30, true) +
      directory.getUint16(cursor + 32, true)
    if (next > size) return uncertain
    const name = decoder
      .decode(new Uint8Array(directory.buffer, cursor + 46, length))
      .toLowerCase()
      .replaceAll("\\", "/")
    cursor = next
    if (skillName.test(name)) skill = true
    if (conversationName.test(name)) conversations = true
    if (/(?:^|\/)(?:users|projects|projects\/[^/]+)\.json$/.test(name))
      claude = true
    if (/(?:^|\/)prod-grok-backend\.json$/.test(name)) vendors.add("grok")
    if (/(?:^|\/)gemini apps\/.*\.(?:json|html)$/.test(name))
      vendors.add("gemini")
    if (/(?:^|\/)keep\/.*\.json$/.test(name)) vendors.add("google_keep")
    if (/(?:^|\/)\.claude\/projects\/.*\.jsonl$/.test(name))
      vendors.add("claude")
    if (/(?:^|\/)(?:encrypted-passport\.json|memories\.jsonl)$/.test(name))
      vendors.add("ditto")
    if (/(?:^|\/)\.obsidian\//.test(name)) vendors.add("obsidian")
  }
  if (
    count !== tail.getUint16(end + 10, true) ||
    count !== tail.getUint16(end + 8, true)
  )
    return uncertain
  // Legacy ChatGPT and Claude ZIPs share conversations.json. Passport checks
  // the record shape and corrects this hint before publishing the preview.
  if (conversations) vendors.add(claude ? "claude" : "chatgpt")
  if (vendors.size > 1 || (skill && vendors.size))
    return { vendor: "unknown", skill, conversations }
  return { vendor: [...vendors][0] ?? null, skill, conversations }
}

function isArchive(file: File): boolean {
  return (
    /\.zip$/i.test(file.name) ||
    /^application\/(?:zip|x-zip(?:-compressed)?)(?:;|$)/i.test(file.type)
  )
}

/** Keep regular image, PDF, audio and other attachment routing synchronous. */
export function isHistoryFileCandidate(file: File): boolean {
  return (
    isArchive(file) ||
    /\.(?:jsonl?|jex|skill)$/i.test(file.name) ||
    NOTE_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext)) ||
    file.type.includes("json")
  )
}

async function inspect(file: File): Promise<Detection> {
  if (!isHistoryFileCandidate(file)) return { vendor: null, skill: false }
  const name = file.name.toLowerCase()
  // JEX is TAR. A generic archive MIME from the picker must not force
  // ZIP handling. Still check actual ZIP bytes for renamed skill bundles.
  const jex = name.endsWith(".jex")
  if (!jex && isArchive(file)) return inspectArchive(file)
  const head = new Uint8Array(await file.slice(0, probeBytes).arrayBuffer())
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4)
    return inspectArchive(file)
  const prefix = new TextDecoder().decode(head)
  const skill =
    skillName.test(name) ||
    (/^---\r?\n/.test(prefix) &&
      /^name:/m.test(prefix) &&
      /^description:/m.test(prefix))
  let vendor: Detection["vendor"] = pasteSource(prefix)?.source ?? null
  if (name === "prod-grok-backend.json") vendor = "grok"
  if (jex) vendor = "joplin"
  if (!vendor && conversationName.test(name)) vendor = "unknown"
  return { vendor: skill && vendor ? "unknown" : vendor, skill }
}

// The picker and attachment paths share one bounded read. Cache only the
// classification, keyed by immutable File identity; never retain payloads.
const detections = new WeakMap<File, Promise<Detection>>()
function detect(file: File): Promise<Detection> {
  const previous = detections.get(file)
  if (previous) return previous
  const result = inspect(file).catch(() => {
    // Block this attempt, but let a later pick retry a transient read error.
    detections.delete(file)
    return uncertain
  })
  detections.set(file, result)
  return result
}

export async function isSkillFile(file: File): Promise<boolean> {
  return (await detect(file)).skill
}

/** null = regular chat/skill file. Unknown stays out of generic ingestion. */
export async function detectHistoryFile(
  file: File
): Promise<Detection["vendor"]> {
  return (await detect(file)).vendor
}

export async function hasConversationArchive(file: File) {
  return !!(await detect(file)).conversations
}
