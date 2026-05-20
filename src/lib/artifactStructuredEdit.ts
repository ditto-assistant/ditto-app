import { z } from "zod"

export const artifactEditPromptMarker = "DITTO_ARTIFACT_EDIT_REQUEST_V1"

export type ArtifactStructuredBlockKind =
  | "heading"
  | "paragraph"
  | "list"
  | "blockquote"
  | "code"
  | "table"

export interface ArtifactStructuredBlock {
  id: string
  kind: ArtifactStructuredBlockKind
  markdown: string
  startLine: number
  endLine: number
  headingPath: string[]
}

export interface ArtifactStructuredDocument {
  blocks: ArtifactStructuredBlock[]
}

const slugify = (value: string) =>
  value
    .toLowerCase()
    .replace(/[`*_#[\](){}<>]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48) || "block"

const hashString = (value: string) => {
  let hash = 5381
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 33) ^ value.charCodeAt(index)
  }
  return (hash >>> 0).toString(36)
}

const headingText = (markdown: string) => {
  const match = /^(#{1,6})\s+(.+)$/.exec(markdown.trim())
  return match ? { level: match[1].length, text: match[2].trim() } : null
}

const blockKind = (markdown: string): ArtifactStructuredBlockKind => {
  const trimmed = markdown.trimStart()
  if (/^#{1,6}\s+/.test(trimmed)) return "heading"
  if (trimmed.startsWith("```")) return "code"
  if (/^>\s?/.test(trimmed)) return "blockquote"
  if (/^([-*]\s+|\d+\.\s+)/.test(trimmed)) return "list"
  if (trimmed.includes("|") && /\n\s*\|?\s*:?-{3,}:?\s*\|/.test(trimmed)) {
    return "table"
  }
  return "paragraph"
}

const makeBlock = (
  markdown: string,
  startLine: number,
  endLine: number,
  ordinal: number,
  headingPath: string[]
): ArtifactStructuredBlock => {
  const kind = blockKind(markdown)
  const heading = headingText(markdown)
  const idLabel =
    heading?.text || headingPath.at(-1) || markdown.split(/\r?\n/, 1)[0] || kind
  return {
    id: `${kind}:${slugify(idLabel)}:${ordinal}:${hashString(markdown)}`,
    kind,
    markdown,
    startLine,
    endLine,
    headingPath,
  }
}

const isFence = (line: string) => line.trimStart().startsWith("```")
const isListLine = (line: string) => /^(\s*[-*]\s+|\s*\d+\.\s+)/.test(line)
const isQuoteLine = (line: string) => /^\s*>\s?/.test(line)
const isTableSeparator = (line: string) =>
  line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .every((cell) => /^:?-{3,}:?$/.test(cell.trim()))

export const parseArtifactMarkdown = (
  markdown: string
): ArtifactStructuredDocument => {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n")
  const blocks: ArtifactStructuredBlock[] = []
  const headingStack: string[] = []
  let index = 0

  const pushBlock = (start: number, end: number) => {
    const value = lines
      .slice(start, end + 1)
      .join("\n")
      .trimEnd()
    if (!value.trim()) return
    const heading = headingText(value)
    if (heading) {
      headingStack.splice(heading.level - 1)
      headingStack[heading.level - 1] = heading.text
    }
    blocks.push(
      makeBlock(value, start + 1, end + 1, blocks.length, [...headingStack])
    )
  }

  while (index < lines.length) {
    if (!lines[index].trim()) {
      index += 1
      continue
    }

    const start = index
    if (isFence(lines[index])) {
      index += 1
      while (index < lines.length && !isFence(lines[index])) index += 1
      pushBlock(start, Math.min(index, lines.length - 1))
      index += 1
      continue
    }

    if (
      index + 1 < lines.length &&
      lines[index].includes("|") &&
      isTableSeparator(lines[index + 1])
    ) {
      index += 2
      while (index < lines.length && lines[index].includes("|")) index += 1
      pushBlock(start, index - 1)
      continue
    }

    if (isListLine(lines[index])) {
      index += 1
      while (index < lines.length && isListLine(lines[index])) index += 1
      pushBlock(start, index - 1)
      continue
    }

    if (isQuoteLine(lines[index])) {
      index += 1
      while (index < lines.length && isQuoteLine(lines[index])) index += 1
      pushBlock(start, index - 1)
      continue
    }

    index += 1
    while (
      index < lines.length &&
      lines[index].trim() &&
      !isFence(lines[index]) &&
      !isListLine(lines[index]) &&
      !isQuoteLine(lines[index]) &&
      !/^#{1,6}\s+/.test(lines[index])
    ) {
      index += 1
    }
    pushBlock(start, index - 1)
  }

  return { blocks }
}

export const serializeArtifactMarkdown = (
  document: ArtifactStructuredDocument
) => document.blocks.map((block) => block.markdown.trimEnd()).join("\n\n")

const normalizeArtifactEditOperation = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value
  }
  const operation = value as Record<string, unknown>
  return {
    ...operation,
    blockId: operation.blockId ?? operation.block_id,
    markdown: operation.markdown ?? operation.content,
  }
}

const normalizeArtifactEditPlan = (value: unknown) => {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return value
  }
  const plan = value as Record<string, unknown>
  return {
    ...plan,
    artifactId: plan.artifactId ?? plan.artifact_id,
    agentId: plan.agentId ?? plan.agent_id,
    baseRevision: plan.baseRevision ?? plan.base_revision,
  }
}

export const ArtifactEditOperationSchema = z.preprocess(
  normalizeArtifactEditOperation,
  z.discriminatedUnion("type", [
    z.object({
      type: z.literal("replace_block"),
      blockId: z.string().min(1),
      markdown: z.string(),
    }),
    z.object({
      type: z.literal("insert_before"),
      blockId: z.string().min(1),
      markdown: z.string(),
    }),
    z.object({
      type: z.literal("insert_after"),
      blockId: z.string().min(1),
      markdown: z.string(),
    }),
    z.object({
      type: z.literal("delete_block"),
      blockId: z.string().min(1),
    }),
    z.object({
      type: z.literal("append"),
      markdown: z.string(),
    }),
  ])
)

export const ArtifactEditPlanSchema = z.preprocess(
  normalizeArtifactEditPlan,
  z.object({
    type: z.literal("artifact.edit_plan").optional(),
    artifactId: z.string().min(1),
    agentId: z.string().optional(),
    baseRevision: z.number().int().nonnegative(),
    operations: z.array(ArtifactEditOperationSchema).min(1),
    summary: z.string().optional(),
  })
)

export type ArtifactEditPlan = z.infer<typeof ArtifactEditPlanSchema>

export const applyArtifactEditPlan = (
  document: ArtifactStructuredDocument,
  plan: ArtifactEditPlan
): ArtifactStructuredDocument => {
  let blocks = [...document.blocks]

  const blockIndexForOperation = (blockId: string) => {
    const exactIndex = blocks.findIndex((block) => block.id === blockId)
    if (exactIndex >= 0) return exactIndex

    if (/^\d+$/.test(blockId)) {
      const numericIndex = Number(blockId)
      if (numericIndex >= 1 && numericIndex <= blocks.length) {
        return numericIndex - 1
      }
      if (numericIndex >= 0 && numericIndex < blocks.length) {
        return numericIndex
      }
    }

    return -1
  }

  for (const operation of plan.operations) {
    if (operation.type === "append") {
      if (operation.markdown.trim()) {
        blocks.push(
          makeBlock(
            operation.markdown.trimEnd(),
            blocks.at(-1)?.endLine ?? 1,
            blocks.at(-1)?.endLine ?? 1,
            blocks.length,
            blocks.at(-1)?.headingPath ?? []
          )
        )
      }
      continue
    }

    if (
      blocks.length === 0 &&
      operation.type !== "delete_block" &&
      /^\d+$/.test(operation.blockId) &&
      operation.markdown.trim()
    ) {
      blocks.push(makeBlock(operation.markdown.trimEnd(), 1, 1, 0, []))
      continue
    }

    const blockIndex = blockIndexForOperation(operation.blockId)
    if (blockIndex < 0) {
      throw new Error(
        `Edit plan references an unknown block: ${operation.blockId}`
      )
    }

    if (operation.type === "delete_block") {
      blocks = blocks.filter((_, index) => index !== blockIndex)
      continue
    }

    const nextBlock = makeBlock(
      operation.markdown.trimEnd(),
      blocks[blockIndex].startLine,
      blocks[blockIndex].endLine,
      blockIndex,
      blocks[blockIndex].headingPath
    )

    if (operation.type === "replace_block") {
      blocks = blocks.map((block, index) =>
        index === blockIndex ? nextBlock : block
      )
    } else if (operation.type === "insert_before") {
      blocks = [
        ...blocks.slice(0, blockIndex),
        nextBlock,
        ...blocks.slice(blockIndex),
      ]
    } else {
      blocks = [
        ...blocks.slice(0, blockIndex + 1),
        nextBlock,
        ...blocks.slice(blockIndex + 1),
      ]
    }
  }

  return {
    blocks: parseArtifactMarkdown(serializeArtifactMarkdown({ blocks })).blocks,
  }
}

const stripJsonFence = (value: string) => {
  const trimmed = value.trim()
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed)
  return fenced ? fenced[1].trim() : trimmed
}

const findJsonObjectText = (value: string) => {
  const firstBrace = value.indexOf("{")
  if (firstBrace < 0) return null

  let depth = 0
  let inString = false
  let escaped = false
  for (let index = firstBrace; index < value.length; index += 1) {
    const char = value[index]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === "\\") {
      escaped = inString
      continue
    }
    if (char === '"') {
      inString = !inString
      continue
    }
    if (inString) continue
    if (char === "{") depth += 1
    if (char === "}") {
      depth -= 1
      if (depth === 0) return value.slice(firstBrace, index + 1)
    }
  }
  return null
}

const parseArtifactEditPlanCandidate = (
  value: unknown,
  depth = 0
): ArtifactEditPlan | null => {
  if (depth > 4) return null

  const direct = ArtifactEditPlanSchema.safeParse(value)
  if (direct.success) return direct.data

  if (typeof value === "string") {
    const stripped = stripJsonFence(value)
    try {
      return parseArtifactEditPlanCandidate(JSON.parse(stripped), depth + 1)
    } catch {
      const objectText = findJsonObjectText(stripped)
      if (!objectText || objectText === stripped) return null
      try {
        return parseArtifactEditPlanCandidate(JSON.parse(objectText), depth + 1)
      } catch {
        return null
      }
    }
  }

  if (Array.isArray(value)) {
    for (const item of value) {
      const plan = parseArtifactEditPlanCandidate(item, depth + 1)
      if (plan) return plan
    }
    return null
  }

  if (!value || typeof value !== "object") return null

  const record = value as Record<string, unknown>
  for (const key of [
    "data",
    "output",
    "Output",
    "result",
    "plan",
    "editPlan",
    "edit_plan",
  ]) {
    const plan = parseArtifactEditPlanCandidate(record[key], depth + 1)
    if (plan) return plan
  }

  return null
}

export const parseArtifactEditPlan = (value: unknown): ArtifactEditPlan => {
  const plan = parseArtifactEditPlanCandidate(value)
  if (!plan) throw new Error("No artifact edit plan found")
  return plan
}

export const artifactDocumentForPrompt = (
  document: ArtifactStructuredDocument
) => ({
  blocks: document.blocks.map((block, index) => ({
    position: index + 1,
    id: block.id,
    kind: block.kind,
    headingPath: block.headingPath,
    markdown: block.markdown,
  })),
})
