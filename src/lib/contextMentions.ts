import type { MessageMention, PromptContextMention } from "@/api/LLM"
import { isMainAgentID } from "@/lib/mainAgentIdentity"

export const mentionTokenSlug = (value: string) =>
  value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)

const tokenSlug = mentionTokenSlug

export const agentMentionToken = (name: string, id: string) =>
  `@agent:${tokenSlug(name) || "agent"}--${id.trim()}`

export const userMentionToken = (handle: string, uid: string) =>
  `@user:${tokenSlug(handle.replace(/^@/, "")) || "user"}--${uid.trim()}`

export const spaceMentionToken = (alias: string) => {
  const normalized = alias
    .trim()
    .replace(/^@+/, "")
    .split("/")
    .map((segment) =>
      mentionTokenSlug(segment)
        .replace(/\.{2,}/g, "-")
        .replace(/^[.-]+|[.-]+$/g, "")
    )
    .filter(Boolean)
    .join("/")
  return normalized ? `@space:${normalized}` : ""
}

export const extractStructuredMentions = (
  mentions: readonly PromptContextMention[]
): MessageMention[] => {
  const seen = new Set<string>()
  const out: MessageMention[] = []
  for (const m of mentions) {
    if (m.type !== "agent" && m.type !== "user") continue
    const key = `${m.type}\0${m.id}`
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ type: m.type, id: m.id, token: m.token })
  }
  return out
}

/**
 * Older drafts can hold the main agent under a default name the app no longer
 * shows. Add these last, so an agent that really has that name still wins.
 */
export const legacyMainAgentMentions = (
  candidates: ReadonlyArray<{ mention: PromptContextMention }>
) =>
  candidates
    .filter(
      ({ mention }) => mention.type === "agent" && isMainAgentID(mention.id)
    )
    .flatMap(({ mention }) =>
      ["@Main Agent", "@Main Ditto"].map((displayToken) => ({
        displayToken,
        mention,
      }))
    )

/**
 * Resolves visible `@AgentName` / `@handle` display tokens in a message back
 * to structured mentions when a composer draft was restored across a reload
 * (where plain text survives in storage, while in-memory `composerMentions`
 * resets). Longest display token matches first so `@Research Assistant` beats
 * `@Research`.
 *
 * `committed` are the mentions already picked. They keep their own text, so a
 * same-named agent never takes one over, and none is found inside one.
 */
export const rehydrateDisplayMentions = (
  message: string,
  candidates: ReadonlyArray<{
    displayToken: string
    mention: PromptContextMention
  }>,
  committed: readonly ComposerContextMention[] = []
): ComposerContextMention[] => {
  if (!message.includes("@") || candidates.length === 0) return []
  const picked = new Set<unknown>(committed)
  // The sort is stable: of two equal texts, the picked one comes first.
  const sorted = [...committed, ...candidates]
    .filter((c) => c.displayToken.startsWith("@") && c.displayToken.length > 1)
    .sort((a, b) => b.displayToken.length - a.displayToken.length)
  const found: ComposerContextMention[] = []
  const seen = new Set<string>()
  const occupied: Array<[number, number]> = []
  const overlapsOccupied = (start: number, end: number) =>
    occupied.some(([s, e]) => start < e && end > s)

  for (const item of sorted) {
    const key = `${item.mention.type}\0${item.mention.id}`
    if (seen.has(key)) continue
    let searchFrom = 0
    while (searchFrom < message.length) {
      const idx = message.indexOf(item.displayToken, searchFrom)
      if (idx < 0) break
      const end = idx + item.displayToken.length
      searchFrom = idx + 1
      if (overlapsOccupied(idx, end)) continue
      const before = idx > 0 ? message[idx - 1] : ""
      const after = message[end] ?? ""
      const afterNext = message[end + 1] ?? ""
      const validBefore = !before || !/[\p{L}\p{N}_.-]/u.test(before)
      // Reject slug-continuation characters (letters, digits, `_`, `-`, `/`, or
      // mid-token `.`) so `@alice` does not match inside `@alice-2` or
      // `@alice.smith`, while accepting ASCII and Unicode/CJK punctuation
      // (`，`, `。`, `—`) and sentence-ending `.`.
      const validAfter =
        !after ||
        (!/[\p{L}\p{N}_/.-]/u.test(after) && after !== "+") ||
        (after === "." && (!afterNext || !/[\p{L}\p{N}_.-]/u.test(afterNext)))
      if (validBefore && validAfter) {
        seen.add(key)
        occupied.push([idx, end])
        if (picked.has(item)) continue
        found.push({
          mention: item.mention,
          displayToken: item.displayToken,
        })
        break
      }
    }
  }
  return found
}

export const appMentionToken = (slug: string) => `@app:${tokenSlug(slug)}`

export const githubRepoMentionToken = (fullName: string) =>
  `@repo:${fullName.trim().replace(/\s+/g, "")}`

export const mcpServerMentionToken = (name: string, id: string) => {
  const namePart = tokenSlug(name) || "server"
  const idPart = tokenSlug(id).replace(/[._-]/g, "").slice(0, 8) || "connected"
  return `@mcp:${namePart}-${idPart}`
}

// The name keeps a sent message readable; the id's first characters keep two
// workflows with the same name apart. The backend reads the id from the
// mention itself, never from this token.
export const workflowMentionToken = (name: string, id: string) =>
  `@workflow:${tokenSlug(name) || "workflow"}-${tokenSlug(id).replace(/[._-]/g, "").slice(0, 8)}`

/**
 * The workflow a sent `@workflow:` mention stands for (`mentionId` is the token
 * without its prefix): the exact token, or, once the workflow was renamed, the
 * id part when only one workflow has it.
 */
export const workflowForMention = <T extends { id: string; name: string }>(
  mentionId: string,
  workflows: readonly T[]
): T | undefined => {
  const token = `@workflow:${mentionId}`
  const exact = workflows.find(
    (w) => workflowMentionToken(w.name, w.id) === token
  )
  if (exact) return exact
  const idPart = (value: string) => value.slice(value.lastIndexOf("-") + 1)
  const sameId = workflows.filter(
    (w) => idPart(workflowMentionToken(w.name, w.id)) === idPart(token)
  )
  return sameId.length === 1 ? sameId[0] : undefined
}

/** The agent a sent `@agent:` mention stands for, by the id its token ends in. */
export const agentForMention = <T extends { id: string }>(
  mentionId: string,
  agents: readonly T[]
): T | undefined => agents.find(({ id }) => mentionId.endsWith(`--${id}`))

export interface ComposerContextMention {
  mention: PromptContextMention
  displayToken: string
  iconUrl?: string
  iconKind?: "github" | "google" | "x"
}

export const composerMentionDisplayToken = (label: string) =>
  `@${label.trim().replace(/\s+/g, " ")}`

/**
 * The composer's mentions with one more picked. Text is matched back to a
 * mention by what it shows, so two workflows cannot show the same thing: a
 * second workflow with the same name as one already picked replaces it,
 * instead of both being sent under the first one's token. Only workflows:
 * they are the ones named by people, and so the ones that share names. An
 * app or a file that happens to read the same as a workflow is kept.
 */
export const addComposerMention = (
  current: readonly ComposerContextMention[],
  added: ComposerContextMention
): ComposerContextMention[] => {
  const isEntity = (type: PromptContextMention["type"]) =>
    type === "agent" || type === "user"
  return [
    ...current.filter(({ mention, displayToken }) => {
      if (added.mention.type === "space" && mention.type === "space") {
        return false
      }
      if (
        isEntity(mention.type) &&
        isEntity(added.mention.type) &&
        displayToken === added.displayToken
      ) {
        return false
      }
      return (
        mention.type !== added.mention.type ||
        (mention.id !== added.mention.id &&
          !(mention.type === "workflow" && displayToken === added.displayToken))
      )
    }),
    added,
  ]
}

export const activeComposerContextMentions = (
  message: string,
  mentions: readonly ComposerContextMention[]
): ComposerContextMention[] => {
  const seen = new Set<string>()
  return mentions.filter(({ mention, displayToken }) => {
    const key = `${mention.type}\0${mention.id}`
    if (!message.includes(displayToken) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

export const serializeComposerMentions = (
  message: string,
  mentions: readonly ComposerContextMention[]
): string => {
  const active = activeComposerContextMentions(message, mentions).sort(
    (a, b) => b.displayToken.length - a.displayToken.length
  )
  if (active.length === 0) return message
  const byDisplay = new Map<string, string>()
  for (const { mention, displayToken } of active) {
    if (!byDisplay.has(displayToken)) byDisplay.set(displayToken, mention.token)
  }
  const pattern = new RegExp(
    [...byDisplay.keys()].map(escapeRegExp).join("|"),
    "g"
  )
  return message.replace(
    pattern,
    (matched) => byDisplay.get(matched) ?? matched
  )
}

export const removeComposerMentionBeforeCaret = (
  message: string,
  caret: number,
  mentions: readonly ComposerContextMention[]
): { message: string; caret: number } | null => {
  if (caret <= 0) return null

  const beforeCaret = message.slice(0, caret)
  const generatedTrailingSpace = beforeCaret.endsWith(" ") ? " " : ""
  const mentionEnd = caret - generatedTrailingSpace.length
  const match = activeComposerContextMentions(message, mentions)
    .filter(({ displayToken }) =>
      message.slice(0, mentionEnd).endsWith(displayToken)
    )
    .sort((a, b) => b.displayToken.length - a.displayToken.length)[0]
  if (!match) return null

  const start = mentionEnd - match.displayToken.length
  return {
    message: message.slice(0, start) + message.slice(caret),
    caret: start,
  }
}

export const activeContextMentions = (
  message: string,
  mentions: readonly PromptContextMention[]
): PromptContextMention[] => {
  const seen = new Set<string>()
  return mentions.filter((mention) => {
    const key = `${mention.type}\0${mention.id}`
    if (!message.includes(mention.token) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// The ID keeps identical filenames distinct; the slug keeps saved messages readable.
export const artifactMentionToken = (name: string, id: string) =>
  `@file:${tokenSlug(name) || "file"}--${id}`

export const artifactMentionId = (value: string): string | null =>
  value.match(
    /(?:^|--)([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i
  )?.[1] ?? null

/** Case-insensitive subsequence search, with contiguous matches ranked first. */
export const fuzzyFileScore = (query: string, value: string): number => {
  const needle = query.trim().toLocaleLowerCase()
  const haystack = value.toLocaleLowerCase()
  if (!needle) return 0
  const exact = haystack.indexOf(needle)
  if (exact >= 0) return exact
  let position = 0
  let gaps = 0
  for (const character of needle) {
    if (/\s/.test(character)) continue
    const next = haystack.indexOf(character, position)
    if (next < 0) return Infinity
    gaps += next - position
    position = next + 1
  }
  return haystack.length + gaps
}
