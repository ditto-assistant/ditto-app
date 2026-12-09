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
}

export interface SpaceScopeChipInfo {
  alias: string
  label: string
  displayToken: string
  canWrite: boolean
  mode: "personal" | "company" | "shared"
}

const normalizeHandle = (value: string) =>
  value.trim().replace(/^@+/, "").toLowerCase()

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
 * transcript.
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
  const restrictCompanyID =
    activeSpace.mode === "company" && activeSpace.companyID
      ? activeSpace.companyID
      : ""

  const seen = new Set<string>()
  const out: MentionOption[] = []
  for (const graph of graphs) {
    if (graph.canRead === false) continue
    if (!graph.alias?.trim() || !graph.kgID?.trim()) continue
    if (restrictCompanyID && graph.companyID !== restrictCompanyID) continue
    if (seen.has(graph.kgID)) continue
    seen.add(graph.kgID)

    const cleanAlias = graph.alias.trim().replace(/^@+/, "")
    const label = knowledgeGraphLabel(graph)
    const token = spaceMentionToken(cleanAlias)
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
  graphs: readonly AccessibleKnowledgeGraph[]
): SpaceScopeChipInfo {
  const cleanAlias = mention.mention.id.trim().replace(/^@+/, "")
  const norm = normalizeHandle(cleanAlias)
  const matched = graphs.find(
    (g) => normalizeHandle(g.alias) === norm || g.appID?.toLowerCase() === norm
  )
  return {
    alias: cleanAlias,
    label: matched ? knowledgeGraphLabel(matched) : cleanAlias,
    displayToken: mention.displayToken,
    canWrite: matched ? Boolean(matched.canWrite) : false,
    mode: matched?.mode ?? "shared",
  }
}

/**
 * Removes a space mention's display token from the composer text cleanly when
 * the user dismisses the scope chip or replaces the active space mention.
 */
export function removeSpaceMentionFromText(
  message: string,
  displayToken: string
): string {
  if (!displayToken || !message.includes(displayToken)) return message
  const escaped = displayToken.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
  return message
    .replace(
      new RegExp(`(^|\\s)${escaped}(?=\\s|$)`, "g"),
      (match, lead: string) => (lead ? " " : "")
    )
    .replace(/^ +/, "")
    .replace(/ {2,}/g, " ")
}

/**
 * Rehydrates unambiguous bare space handles (such as `@crm` or `@ditto/crm`)
 * in a submitted message into a structured `space` context mention when the
 * handle uniquely matches one readable space and does not collide with an
 * addressable agent or user.
 *
 * Ambiguous or unknown handles are left untouched as plain text so the backend
 * falls back to normal agent mention behavior and reports why.
 */
export function rehydrateSpaceMentions(
  message: string,
  graphs: readonly AccessibleKnowledgeGraph[],
  activeSpace: ActiveSpaceContext,
  agentAndUserNames: ReadonlySet<string>
): ComposerContextMention[] {
  if (!message.includes("@") || graphs.length === 0) return []
  const restrictCompanyID =
    activeSpace.mode === "company" && activeSpace.companyID
      ? activeSpace.companyID
      : ""
  const readable = graphs.filter(
    (g) =>
      g.canRead !== false &&
      Boolean(g.alias?.trim()) &&
      Boolean(g.kgID?.trim()) &&
      (!restrictCompanyID || g.companyID === restrictCompanyID)
  )
  if (readable.length === 0) return []

  const tokenRe = /(^|[^\w.-])@([A-Za-z0-9][A-Za-z0-9_/-]*)/g
  const resolved: ComposerContextMention[] = []
  const seenKG = new Set<string>()
  for (const match of message.matchAll(tokenRe)) {
    const rawHandle = match[2] ?? ""
    if (!rawHandle) continue
    // Skip structured mention prefixes such as @agent:, @app:, @space:.
    const matchEnd = (match.index ?? 0) + match[0].length
    if (message[matchEnd] === ":") continue
    const norm = normalizeHandle(rawHandle)
    if (!norm) continue
    if (!norm.includes("/") && agentAndUserNames.has(norm)) {
      // Agent/user collision -> let backend handle ambiguity fallback.
      return []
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
      if (!seenKG.has(space.kgID)) {
        seenKG.add(space.kgID)
        const cleanAlias = space.alias.trim().replace(/^@+/, "")
        resolved.push({
          displayToken: composerMentionDisplayToken(rawHandle),
          mention: {
            type: "space",
            id: cleanAlias,
            token: spaceMentionToken(cleanAlias),
          },
        })
      }
    }
  }
  return resolved.length === 1 ? resolved : []
}
