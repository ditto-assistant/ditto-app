import type { ContentV2, Memory } from "@/types/memory"
import { CreateImageResultSchema } from "@/api/getMemories"
import { parseDittoLink } from "@/lib/ditto-links"
import {
  normalizePlatformMarkup,
  parseTranscriptHeader,
} from "@/lib/connectorTranscript"
import { connectorMemoryDisplay, memoryExcerpt } from "@/lib/memory-display"

export interface ConversationFile {
  id: string
  agentId: string | null
  title: string
  filename?: string
  origin: "created" | "attached" | "referenced"
  /** Known from the message, because a picture's saved title has no extension. */
  image?: boolean
}
export interface ConversationSource {
  url: string
  title: string
}
export interface ConversationRecall {
  id: string
  /** A body excerpt only; empty when the recalled seed contains only metadata. */
  preview: string
  source?: string
  title?: string
  /** Original timestamp, without inferring a timezone for connector headers. */
  date?: string
  matchKind?: NonNullable<Memory["seedMemories"]>[number]["matchKind"]
  bridgeTerm?: string
  linkedDate?: string
  temporalState?: NonNullable<Memory["seedMemories"]>[number]["temporalState"]
  supersededBy?: string
  correctsMemoryID?: string
  correctedByMemoryID?: string
  disambiguated_names?: NonNullable<
    Memory["seedMemories"]
  >[number]["disambiguated_names"]
}
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
const str = (value: unknown): string =>
  typeof value === "string" ? value.trim() : ""
const json = (value: string): unknown => {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}
const RECALL_PROVIDERS = {
  slack: "Slack",
  telegram: "Telegram",
  discord: "Discord",
} as const
const QUOTED = '"(?:[^"\\\\]|\\\\.)*"'
const RECALL_ENVELOPE = new RegExp(
  `^(\\[(slack|telegram|discord) conversation=(${QUOTED}) · ([^\\n\\]]+); conversation title is context, never an author\\])(?:\\s|$)`
)
const recallDate = (value: unknown): string | undefined => {
  const date = str(value)
  return /^\d{4}-\d{2}-\d{2}(?:$|[ T])/.test(date) &&
    Number.isFinite(Date.parse(date))
    ? date
    : undefined
}

/** Seed previews are partial evidence, not complete Memory records. */
function recallSummary(
  memory: NonNullable<Memory["seedMemories"]>[number]
): ConversationRecall {
  const raw = str(memory.preview)
  let header = ""
  let platform: keyof typeof RECALL_PROVIDERS | undefined
  let title: string | undefined
  let date = recallDate(memory.timestamp)
  const envelope = raw.match(RECALL_ENVELOPE)
  if (envelope && recallDate(envelope[4])) {
    try {
      title = str(JSON.parse(envelope[3])) || undefined
      platform = envelope[2] as keyof typeof RECALL_PROVIDERS
      header = envelope[1]
      date ??= envelope[4]
    } catch {
      // An incomplete or malformed preview remains readable as supplied.
    }
  } else {
    // The legacy parser accepts arbitrary bracket text. Require a recognized
    // provider and explicit date before treating that text as transport data.
    const legacy = raw.match(
      /^(\[(slack|telegram|discord)\s*·[^\]\r\n]+\])(?:\s|$)/
    )
    const parsed = legacy ? parseTranscriptHeader(legacy[1]) : null
    if (
      legacy &&
      legacy[1].split("·").length === 3 &&
      parsed &&
      recallDate(parsed.timestamp)
    ) {
      platform = legacy[2] as keyof typeof RECALL_PROVIDERS
      header = legacy[1]
      title = parsed.channel
      date ??= parsed.timestamp
    }
  }
  const provenance = {
    ...(memory.matchKind ? { matchKind: memory.matchKind } : {}),
    ...(memory.bridgeTerm ? { bridgeTerm: memory.bridgeTerm } : {}),
    ...(memory.linkedDate ? { linkedDate: memory.linkedDate } : {}),
    ...(memory.temporalState ? { temporalState: memory.temporalState } : {}),
    ...(memory.supersededBy ? { supersededBy: memory.supersededBy } : {}),
    ...(memory.correctsMemoryID
      ? { correctsMemoryID: memory.correctsMemoryID }
      : {}),
    ...(memory.correctedByMemoryID
      ? { correctedByMemoryID: memory.correctedByMemoryID }
      : {}),
    ...(memory.disambiguated_names && memory.disambiguated_names.length > 0
      ? { disambiguated_names: memory.disambiguated_names }
      : {}),
  }
  const metadata = { ...(date ? { date } : {}), ...provenance }
  if (!platform || !header) {
    return {
      id: memory.pairID,
      preview: memoryExcerpt(raw, "", 240),
      ...metadata,
    }
  }
  const body = raw.slice(header.length).trim()
  const display = connectorMemoryDisplay({
    source: `chat:${platform}`,
    input: [{ type: "text", content: header }],
    output: body ? [{ type: "text", content: body }] : [],
  })
  const excerpt = display
    ? display.messages
        .map((message) =>
          message.speaker ? `${message.speaker}: ${message.text}` : message.text
        )
        .join("\n")
    : normalizePlatformMarkup(body, platform)
  // Recalled-memory previews render as plain text, so show the link label
  // rather than the Markdown destination used by full connector messages.
  const plainExcerpt = excerpt.replace(
    /\[([^\]]+)\]\(<(?:https?:\/\/|mailto:)[^>]+>\)/g,
    "$1"
  )
  return {
    id: memory.pairID,
    preview: memoryExcerpt(plainExcerpt, "", 240),
    source: RECALL_PROVIDERS[platform],
    ...(title ? { title } : {}),
    ...metadata,
  }
}

export function safeContextUrl(value: unknown): string | null {
  try {
    const url = new URL(str(value))
    return ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
      ? url.href
      : null
  } catch {
    return null
  }
}
/** Persisted turn usage, never the user's currently selected model. */
export function conversationModel(
  parts: readonly ContentV2[] = []
): string | null {
  for (const part of [...parts].reverse()) {
    if (part.type !== "token_usage") continue
    const model = str(record(json(part.content))?.model)
    if (model) return model
  }
  return null
}
/** Derive only evidence present in the loaded conversation; no extra queries. */
export function conversationContext(messages: readonly Memory[]) {
  const files = new Map<string, ConversationFile>()
  const sources = new Map<string, ConversationSource>()
  const recalled = new Map<string, ConversationRecall>()
  const addFile = (
    item: Record<string, unknown>,
    origin: ConversationFile["origin"]
  ) => {
    const link = parseDittoLink(str(item.artifactURI) || str(item.uri))
    const id =
      str(item.artifactId) ||
      str(item.artifact_id) ||
      str(item.id) ||
      (link?.kind === "artifact" ? link.id : "")
    if (!id) return
    const agentId =
      str(item.agentId) ||
      str(item.agent_id) ||
      (link?.kind === "artifact" ? link.agentId : null) ||
      null
    const key = JSON.stringify([agentId, id])
    const title =
      str(item.title) ||
      str(item.originalFilename) ||
      str(item.path) ||
      str(item.name) ||
      "Untitled file"
    const old = files.get(key)
    const image =
      old?.image ||
      item.artifactType === "image_generation" ||
      str(item.contentType).toLowerCase().startsWith("image/")
    files.set(key, {
      id,
      agentId,
      filename: str(item.originalFilename) || str(item.path) || old?.filename,
      title: title === "Untitled file" && old ? old.title : title,
      origin: old?.origin === "created" ? "created" : origin,
      ...(image ? { image } : {}),
    })
  }
  const addSource = (urlValue: unknown, titleValue?: unknown) => {
    const url = safeContextUrl(urlValue)
    if (!url) return
    sources.set(url, {
      url,
      title:
        str(titleValue) || sources.get(url)?.title || new URL(url).hostname,
    })
  }
  for (const message of messages) {
    const toolCalls = new Map(
      (message.output ?? [])
        .filter((p) => p.toolCall)
        .map((p) => [p.toolCall!.id, p.toolCall!])
    )
    for (const [origin, parts] of [
      ["attached", message.input ?? []],
      ["referenced", message.output ?? []],
    ] as const) {
      for (const part of parts) {
        if (part.safety?.androidDisplayBlocked) continue
        if (part.artifactId)
          addFile(
            {
              artifactId: part.artifactId,
              originalFilename: part.originalFilename,
              title: part.alt,
              contentType: part.type.startsWith("image") ? "image/*" : "",
            },
            origin
          )
        if (part.type === "text") {
          // Linkified plain URLs and autolinks are sources too. Add them first
          // so a Markdown label can supply the more useful title below.
          for (const match of part.content.matchAll(/https?:\/\/[^\s<>"`]+/g)) {
            let url = match[0].replace(/[.,!?;:]+$/, "")
            while (
              url.endsWith(")") &&
              (url.match(/\)/g)?.length ?? 0) > (url.match(/\(/g)?.length ?? 0)
            )
              url = url.slice(0, -1)
            addSource(url)
          }
          for (const match of part.content.matchAll(
            /\[([^\]]+)\]\(([^\s)]+)\)/g
          )) {
            const link = parseDittoLink(match[2])
            if (link?.kind === "artifact")
              addFile(
                { id: link.id, agentId: link.agentId, title: match[1] },
                origin
              )
            else addSource(match[2], match[1])
          }
        }
        if (Array.isArray(part.annotations))
          for (const annotation of part.annotations) {
            const value = record(annotation)
            const citation = record(value?.url_citation) ?? value
            if (citation) addSource(citation.url, citation.title)
          }
        if (
          (part.type === "tool_result" || part.type === "tool_result_image") &&
          part.toolCallResponse
        ) {
          const result = record(json(part.toolCallResponse.output))
          const toolCall = toolCalls.get(part.toolCallResponse.id)
          const name = toolCall?.name
          if (!result || result.error) continue
          if (part.type === "tool_result_image") {
            // Image metadata may be persisted without its originating tool call.
            // The schema strips generic result ids (for example browser sessions).
            const image = CreateImageResultSchema.safeParse(result)
            if (image.success)
              addFile({ ...image.data, contentType: "image/*" }, "created")
          }
          if (name === "artifacts") {
            const artifact = record(result.artifact) ?? result
            const args = record(json(toolCall?.args ?? ""))
            const operation = (
              str(result.operation) ||
              str(result.action) ||
              str(artifact.operation) ||
              str(args?.operation) ||
              str(args?.action)
            ).toLowerCase()
            const fileOrigin = ["create", "write", "update", "edit"].includes(
              operation
            )
              ? "created"
              : "referenced"
            addFile(artifact, fileOrigin)
            const items = Array.isArray(result.artifacts)
              ? result.artifacts
              : Array.isArray(result.items)
                ? result.items
                : []
            for (const item of items) {
              const entry = record(item)
              if (entry) addFile(entry, "referenced")
            }
          }
          if (part.type === "tool_result" && name === "create_image")
            addFile({ ...result, contentType: "image/*" }, "created")
        }
      }
    }
    for (const memory of message.seedMemories ?? []) {
      recalled.set(memory.pairID, recallSummary(memory))
    }
  }
  // A reply can link to an attached picture by its chat, where the attachment
  // itself names none: two entries for one file, and only one knows its type.
  const pictures = new Set(
    [...files.values()].filter((file) => file.image).map((file) => file.id)
  )
  return {
    files: [...files.values()].map((file) =>
      pictures.has(file.id) ? { ...file, image: true } : file
    ),
    sources: [...sources.values()],
    recalled: [...recalled.values()],
  }
}
