import {
  type AccessibleKnowledgeGraph,
  knowledgeGraphLabel,
} from "@/api/accessibleKnowledgeGraphs"
import type { MentionOption } from "@/components/RepoMentionPopover"
import {
  type ComposerContextMention,
  composerMentionDisplayToken,
  mentionTokenSlug,
  spaceMentionToken,
} from "@/lib/contextMentions"

export interface ActiveSpaceContext {
  kgID: string
  mode?: "personal" | "company" | "shared"
  companyID?: string
  /**
   * True when a non-main `kgID` is active but has not resolved in the cached
   * accessible-graphs list yet. Space mention options and bare rehydration fail
   * closed while unresolved so company isolation cannot silently drop.
   */
  unresolved?: boolean
}

export interface SpaceScopeChipInfo {
  alias: string
  label: string
  displayToken: string
  /** Null when the space is not yet present in the local accessible-graph cache. */
  canWrite: boolean | null
  /** Null when the space is not yet present in the local accessible-graph cache. */
  mode: "personal" | "company" | "shared" | null
}

const normalizeHandle = (value: string) =>
  value.trim().replace(/^@+/, "").toLowerCase()

type SpaceScopeRestriction =
  | { blocked: true }
  | { blocked: false; companyID: string; onlyKGID: string }

const activeSpaceRestriction = (
  activeSpace: ActiveSpaceContext
): SpaceScopeRestriction => {
  if (activeSpace.unresolved) {
    return { blocked: true }
  }
  if (activeSpace.mode === "company") {
    const companyID = activeSpace.companyID?.trim() ?? ""
    if (!companyID) {
      return { blocked: true }
    }
    return { blocked: false, companyID, onlyKGID: "" }
  }
  if (activeSpace.mode === "shared") {
    const onlyKGID = activeSpace.kgID.trim()
    if (!onlyKGID) {
      return { blocked: true }
    }
    return { blocked: false, companyID: "", onlyKGID }
  }
  return { blocked: false, companyID: "", onlyKGID: "" }
}

export function spaceLeafSlug(
  graph: Pick<AccessibleKnowledgeGraph, "alias" | "graphSlug">
): string {
  const explicit = graph.graphSlug?.trim().toLowerCase()
  if (explicit) return explicit
  const alias = normalizeHandle(graph.alias)
  const slash = alias.lastIndexOf("/")
  return slash >= 0 ? alias.slice(slash + 1) : alias
}

/**
 * Builds composer `@` autocomplete options for readable spaces the user can
 * access. Inside a shared company space, restricts choices to spaces belonging
 * to that same company so a mention never pulls personal spaces into a shared
 * transcript. Fails closed if the active space context is unresolved or missing
 * its company ID.
 */
export function buildSpaceMentionOptions(
  graphs: readonly AccessibleKnowledgeGraph[],
  activeSpace: ActiveSpaceContext,
  labels: {
    currentLabel: string
    readOnlyLabel: string
    personalDetail: string
    companyDetail: string
    sharedDetail: string
  }
): MentionOption[] {
  const restriction = activeSpaceRestriction(activeSpace)
  if (restriction.blocked) return []
  const { companyID: restrictCompanyID, onlyKGID } = restriction

  const seenKG = new Set<string>()
  const seenAliases = new Set<string>()
  const out: MentionOption[] = []
  for (const graph of graphs) {
    if (graph.canRead === false) continue
    if (!graph.alias?.trim() || !graph.kgID?.trim()) continue
    if (restrictCompanyID && graph.companyID !== restrictCompanyID) continue
    if (onlyKGID && graph.kgID !== onlyKGID) continue
    if (seenKG.has(graph.kgID)) continue

    const cleanAlias = graph.alias.trim().replace(/^@+/, "")
    const normAlias = normalizeHandle(cleanAlias)
    const token = spaceMentionToken(cleanAlias)
    if (!normAlias || !token || seenAliases.has(normAlias)) continue
    seenKG.add(graph.kgID)
    seenAliases.add(normAlias)

    const label = knowledgeGraphLabel(graph)
    const isCurrent =
      (activeSpace.kgID === "" && graph.isMain) ||
      (activeSpace.kgID !== "" && graph.kgID === activeSpace.kgID)
    const modeLabel =
      graph.mode === "company"
        ? labels.companyDetail
        : graph.mode === "shared"
          ? labels.sharedDetail
          : labels.personalDetail
    const detailParts = [cleanAlias]
    if (graph.graphPath && graph.graphPath !== cleanAlias) {
      detailParts.push(graph.graphPath)
    }
    detailParts.push(modeLabel)
    const trailing = isCurrent
      ? labels.currentLabel
      : !graph.canWrite
        ? labels.readOnlyLabel
        : undefined

    out.push({
      key: `space:${graph.kgID}`,
      kind: "space",
      label,
      displayLabel: cleanAlias,
      detail: detailParts.join(" · "),
      trailing,
      token,
      contextMention: {
        type: "space",
        id: cleanAlias,
        token,
      },
    })
  }
  return out
}

/**
 * Resolves metadata for the visible space scope chip shown above the composer
 * when a space mention is active in the draft.
 */
export function resolveSpaceScopeChipInfo(
  mention: ComposerContextMention,
  graphs: readonly AccessibleKnowledgeGraph[],
  activeSpace?: ActiveSpaceContext
): SpaceScopeChipInfo {
  const cleanAlias = mention.mention.id.trim().replace(/^@+/, "")
  const norm = normalizeHandle(cleanAlias)
  const restriction = activeSpace ? activeSpaceRestriction(activeSpace) : null
  const eligible = restriction?.blocked
    ? []
    : graphs.filter(
        (g) =>
          g.canRead !== false &&
          (!restriction?.companyID || g.companyID === restriction.companyID) &&
          (!restriction?.onlyKGID || g.kgID === restriction.onlyKGID)
      )
  const matched = eligible.find(
    (g) => normalizeHandle(g.alias) === norm || g.appID?.toLowerCase() === norm
  )
  return {
    alias: cleanAlias,
    label: matched ? knowledgeGraphLabel(matched) : cleanAlias,
    displayToken: mention.displayToken,
    canWrite: matched ? Boolean(matched.canWrite) : null,
    mode: matched?.mode ?? null,
  }
}

/**
 * Removes a space mention's display token from the composer text cleanly when
 * the user dismisses the scope chip or replaces the active space mention,
 * including tokens followed by punctuation, without rewriting unrelated
 * whitespace elsewhere in the draft.
 */
export function removeSpaceMentionFromText(
  message: string,
  displayToken: string
): string {
  if (!displayToken || !message.includes(displayToken)) return message
  const escaped = displayToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  const tokenRe = new RegExp(
    `(^|[^\\w.-])(${escaped})(?=$|[^A-Za-z0-9._:/-]|\\.(?![A-Za-z0-9_-])|:(?=$|\\s))`,
    "g"
  )
  let result = ""
  let lastIndex = 0
  let matchedAny = false
  for (const match of message.matchAll(tokenRe)) {
    const start = match.index ?? 0
    const lead = match[1] ?? ""
    const tokenStart = start + lead.length
    const tokenEnd = tokenStart + (match[2]?.length ?? 0)
    matchedAny = true

    const beforeChunk = message.slice(lastIndex, tokenStart)
    const nextChar = message[tokenEnd] ?? ""
    const prevChar = tokenStart > 0 ? (message[tokenStart - 1] ?? "") : ""

    if (
      prevChar === " " &&
      (nextChar === " " || nextChar === "" || /^[,.;:!?)\]]/.test(nextChar))
    ) {
      result += beforeChunk.slice(0, -1)
      lastIndex = tokenEnd
    } else if ((tokenStart === 0 || prevChar === "\n") && nextChar === " ") {
      result += beforeChunk
      lastIndex = tokenEnd + 1
    } else {
      result += beforeChunk
      lastIndex = tokenEnd
    }
  }
  if (!matchedAny) return message
  result += message.slice(lastIndex)
  return result
}

/**
 * Rehydrates unambiguous bare space handles (such as `@crm` or `@ditto/crm`)
 * in a submitted message into a structured `space` context mention when the
 * handle uniquely matches one readable space and does not collide with an
 * addressable agent or user.
 *
 * A turn accepts at most one space scope. If a handle is ambiguous, collides
 * with an agent/user, or multiple distinct readable spaces are named in the
 * same message, bare handles are left untouched so the backend performs normal
 * fallback and explains why.
 */
export function rehydrateSpaceMentions(
  message: string,
  graphs: readonly AccessibleKnowledgeGraph[],
  activeSpace: ActiveSpaceContext,
  agentAndUserNames: ReadonlySet<string>
): ComposerContextMention[] {
  if (!message.includes("@") || graphs.length === 0) return []
  const restriction = activeSpaceRestriction(activeSpace)
  if (restriction.blocked) return []
  const { companyID: restrictCompanyID, onlyKGID } = restriction
  const readable = graphs.filter(
    (g) =>
      g.canRead !== false &&
      Boolean(g.alias?.trim()) &&
      Boolean(g.kgID?.trim()) &&
      (!restrictCompanyID || g.companyID === restrictCompanyID) &&
      (!onlyKGID || g.kgID === onlyKGID)
  )
  if (readable.length === 0) return []

  const tokenRe = /(^|[^\w.-])@([A-Za-z0-9][A-Za-z0-9_/-]*)/g
  const resolved: ComposerContextMention[] = []
  const seenKG = new Set<string>()
  for (const match of message.matchAll(tokenRe)) {
    const rawHandle = match[2] ?? ""
    if (!rawHandle) continue
    // Reject structured prefixes (e.g. @space:, @agent:) and dotted suffixes
    // (such as @crm.bot) after the matched handle while allowing sentence-ending dots.
    const matchEnd = (match.index ?? 0) + match[0].length
    const nextChar = message[matchEnd] ?? ""
    const nextNextChar = message[matchEnd + 1] ?? ""
    if (
      nextChar === ":" ||
      nextChar === "@" ||
      (nextChar === "." && /[A-Za-z0-9_-]/.test(nextNextChar))
    ) {
      continue
    }
    const norm = normalizeHandle(rawHandle)
    if (!norm) continue
    const handleStart = matchEnd - rawHandle.length
    const restLower = message.slice(handleStart).toLowerCase()
    let collidesWithAgentOrUser =
      agentAndUserNames.has(norm) ||
      [...agentAndUserNames].some((name) => mentionTokenSlug(name) === norm)
    if (!collidesWithAgentOrUser) {
      for (const candidate of agentAndUserNames) {
        if (
          candidate.startsWith(`${norm} `) &&
          restLower.startsWith(candidate)
        ) {
          const afterCandidate = restLower[candidate.length] ?? ""
          if (!afterCandidate || !/[a-z0-9_-]/.test(afterCandidate)) {
            collidesWithAgentOrUser = true
            break
          }
        }
      }
    }
    if (collidesWithAgentOrUser) {
      // Skip only the colliding handle so an unrelated space mention in the
      // same message is preserved; the colliding handle remains plain text.
      continue
    }

    const tier1 = readable.filter((g) => {
      const alias = normalizeHandle(g.alias)
      const appID = (g.appID ?? "").trim().toLowerCase()
      const graphPath = (g.graphPath ?? "").trim().toLowerCase()
      return (
        alias === norm ||
        (appID !== "" && appID === norm) ||
        (graphPath !== "" && graphPath === norm) ||
        (norm.includes("/") && alias.endsWith(`/${norm}`))
      )
    })
    let matches = tier1
    if (matches.length === 0 && !norm.includes("/")) {
      matches = readable.filter((g) => spaceLeafSlug(g) === norm)
    }
    if (matches.length === 0 && !norm.includes("/")) {
      matches = readable.filter(
        (g) => mentionTokenSlug(knowledgeGraphLabel(g)) === norm
      )
    }

    if (matches.length > 1) {
      // Ambiguous handle -> do not guess; let backend fall back cleanly.
      return []
    }
    if (matches.length === 1) {
      const space = matches[0]!
      const cleanAlias = space.alias.trim().replace(/^@+/, "")
      const token = spaceMentionToken(cleanAlias)
      if (!token) continue
      if (!seenKG.has(space.kgID)) {
        seenKG.add(space.kgID)
        resolved.push({
          displayToken: composerMentionDisplayToken(rawHandle),
          mention: {
            type: "space",
            id: cleanAlias,
            token,
          },
        })
      }
    }
  }
  return resolved.length === 1 ? resolved : []
}
