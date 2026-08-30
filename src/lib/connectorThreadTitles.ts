import type { Session } from "@/api/sessions"

/**
 * Display-title disambiguation for connector-backed threads.
 *
 * A synced Telegram or Slack account routinely produces sidebar rows that
 * carry the SAME label. Two shapes show up in real accounts:
 *
 *   - Two different conversations legitimately share a name — a group and a
 *     supergroup/channel both called "Ditto Board" are separate histories.
 *   - A DM whose contact name never resolved falls back to a literal
 *     placeholder ("Telegram user"), so every unnamed DM renders identically.
 *
 * Either way the user is looking at distinct histories behind one label and
 * cannot tell which row is which. We fix that at render time only, and only
 * where a collision actually exists: a unique title is NEVER decorated, so the
 * overwhelming majority of rows read exactly as they do today.
 *
 * Resolution order, per collision:
 *   1. `metadata.threadKind` → a short human qualifier ("Group", "Channel",
 *      "DM", "Group DM"). Used only when it actually separates the rows.
 *   2. Otherwise a short, stable discriminator from the `metadata.threadId`
 *      tail — deterministic, so it never changes as the session list reorders.
 *
 * Collisions are scoped PER PROVIDER, matching how the sidebar folders these
 * threads: the same name under Slack and under Telegram already reads as two
 * different things, because each folder carries its own brand mark.
 */

/** Separator between a title and its qualifier. */
const SEPARATOR = " · "

/** How many trailing characters of a thread-id tail form the short suffix. */
const ID_SUFFIX_LENGTH = 4

/**
 * Human labels for the thread kinds the connectors emit.
 *
 * Kept short on purpose: these render inside a sidebar row that already
 * ellipsizes, so "DM" beats "Direct message" and pairs with "Group DM".
 * Unknown or missing kinds intentionally have no entry — those fall through to
 * the id-based discriminator rather than inventing a label.
 */
const THREAD_KIND_LABELS: Record<string, string> = {
  group: "Group",
  supergroup: "Channel",
  channel: "Channel",
  dm: "DM",
  "group-dm": "Group DM",
}

/** The resolved parts of one thread's display title. */
interface ResolvedTitle {
  /** The undecorated title, never empty. */
  base: string
  /** Appended only when this thread collides with another in its folder. */
  qualifier?: string
}

function capitalize(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1)
}

/**
 * The undecorated title for a connector thread. Total by construction: a blank
 * title falls back to the connector's own name so a row is never empty.
 */
export function connectorThreadBaseTitle(session: Session): string {
  const title = session.title?.trim()
  if (title) return title
  const connector = session.metadata?.connector?.trim()
  if (connector) return connector
  const provider = session.metadata?.provider?.trim()
  if (provider) return capitalize(provider)
  return "Untitled chat"
}

/** Case-insensitive key two titles collide on. */
function normalizeTitle(title: string): string {
  return title.trim().toLowerCase()
}

/**
 * The identifying tail of a thread id: `channel:4449218883` → `4449218883`.
 * Falls back to the session id, which is itself stable and unique, so a thread
 * missing `metadata.threadId` can still be told apart from its twin.
 */
function discriminatorSource(session: Session): string {
  const threadID = session.metadata?.threadId?.trim()
  const raw = threadID || session.id
  const tail = raw.split(":").pop()?.trim()
  return tail || raw
}

function shortSuffix(source: string): string {
  return source.length <= ID_SUFFIX_LENGTH
    ? source
    : source.slice(-ID_SUFFIX_LENGTH)
}

/**
 * Resolve every session's base title plus, where it collides inside its own
 * connector folder, the qualifier that tells it apart.
 */
function resolveConnectorTitles(
  sessions: readonly Session[]
): Map<string, ResolvedTitle> {
  const resolved = new Map<string, ResolvedTitle>()
  // Bucket by provider FIRST: the sidebar already folders by service, so the
  // same name under two different connectors is not a collision.
  const buckets = new Map<string, Session[]>()
  for (const session of sessions) {
    const base = connectorThreadBaseTitle(session)
    resolved.set(session.id, { base })
    const provider = session.metadata?.provider ?? ""
    const key = `${provider}\u0000${normalizeTitle(base)}`
    const bucket = buckets.get(key)
    if (bucket) bucket.push(session)
    else buckets.set(key, [session])
  }

  for (const bucket of buckets.values()) {
    if (bucket.length < 2) continue // unique title: never decorated

    // A kind qualifier earns its place only when it is unambiguous on its own.
    // Four DMs all kind="dm" share one label, so none of them may use it; an
    // unknown/missing kind has no label to use in the first place.
    const kindCounts = new Map<string, number>()
    for (const session of bucket) {
      const label = THREAD_KIND_LABELS[session.metadata?.threadKind ?? ""]
      if (!label) continue
      kindCounts.set(label, (kindCounts.get(label) ?? 0) + 1)
    }

    const needsID: Session[] = []
    for (const session of bucket) {
      const label = THREAD_KIND_LABELS[session.metadata?.threadKind ?? ""]
      if (label && kindCounts.get(label) === 1) {
        const entry = resolved.get(session.id)
        if (entry) entry.qualifier = label
      } else {
        needsID.push(session)
      }
    }
    if (needsID.length === 0) continue

    // Short suffixes read best, but must stay unique: if two ids happen to end
    // the same way, widen the whole group to the full tail rather than ship a
    // discriminator that does not discriminate.
    const sources = needsID.map(discriminatorSource)
    const shorts = sources.map(shortSuffix)
    const useShort = new Set(shorts).size === shorts.length
    needsID.forEach((session, index) => {
      const entry = resolved.get(session.id)
      if (entry) entry.qualifier = useShort ? shorts[index] : sources[index]
    })
  }

  return resolved
}

/**
 * Display title per session id: the thread's own title, plus a qualifier only
 * where it would otherwise be indistinguishable from another thread in the
 * same connector folder. Never empty.
 *
 * Derived at render time — callers must not write these back onto the session
 * objects or the query cache.
 */
export function disambiguateConnectorTitles(
  sessions: readonly Session[]
): Map<string, string> {
  const out = new Map<string, string>()
  for (const [id, { base, qualifier }] of resolveConnectorTitles(sessions)) {
    out.set(id, qualifier ? `${base}${SEPARATOR}${qualifier}` : base)
  }
  return out
}

/**
 * Just the qualifiers, for surfaces that build their own label from different
 * metadata (the connector chat header prefers `metadata.chat`) but still need
 * to agree with the sidebar about which threads need telling apart. Only
 * colliding sessions appear.
 */
export function connectorThreadQualifiers(
  sessions: readonly Session[]
): Map<string, string> {
  const out = new Map<string, string>()
  for (const [id, { qualifier }] of resolveConnectorTitles(sessions)) {
    if (qualifier) out.set(id, qualifier)
  }
  return out
}

/** Append a qualifier to a label the caller derived itself. */
export function withConnectorTitleQualifier(
  label: string,
  qualifier: string | undefined
): string {
  return qualifier ? `${label}${SEPARATOR}${qualifier}` : label
}
