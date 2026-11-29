import type { ChatAgent } from "@/api/chatAgents"
import type { Session } from "@/api/sessions"

export interface MainAgentIdentity {
  agentId: string
  mainThreadId: string
  name: string
  /** No persisted main is known; create a child explicitly before sending. */
  virtual: boolean
}

export function mainAgentDisplayName(name?: string): string {
  const value = name?.trim()
  return value && !["Main Agent", "New Chat"].includes(value)
    ? value
    : "Main Ditto"
}

/**
 * True when Main Ditto has been given a custom name (e.g. "Charles", "Jim").
 * Note: Postgres stores Main's default title in `chat_threads.title` as
 * "Main Ditto" (with legacy placeholders "Main Agent" / "New Chat") without a
 * separate `is_custom_name` column, so those sentinel values represent the
 * default uncustomized state.
 */
export function hasCustomMainAgentName(name?: string): boolean {
  return mainAgentDisplayName(name) !== "Main Ditto"
}

/**
 * Visible short name for Main Ditto in sidebar, rail, composer, and menus:
 * shows any custom name the user chose, or `defaultLabel` ("Ditto") when
 * Main Ditto still carries its default name.
 */
export function mainAgentVisibleName(
  name?: string,
  defaultLabel = "Ditto"
): string {
  const display = mainAgentDisplayName(name)
  return display === "Main Ditto" ? defaultLabel : display
}

/**
 * Whether an agent id names a Main: the personal alias "main", or a Space's
 * Main, whose identity is always minted as `main:<kgID>` (see
 * `isCanonicalSpaceMainSession`).
 */
export function isMainAgentID(agentId: string | undefined): boolean {
  return agentId === "main" || !!agentId?.startsWith("main:")
}

/** Only this exact returned identity can resolve the Main alias in a Space. */
export function isCanonicalSpaceMainSession(
  session: Session,
  kgID: string | undefined
): boolean {
  return (
    !!kgID &&
    session.id === `main:${kgID}` &&
    session.agentId === session.id &&
    session.threadKind === "main" &&
    session.kgID === kgID
  )
}

/** Resolve from bounded, already-loaded metadata. Never invent a Space ID. */
export function resolveMainAgentIdentity(
  kgID: string | undefined,
  agents: readonly ChatAgent[],
  sessions: readonly Session[] = []
): MainAgentIdentity {
  const canonical = kgID
    ? agents.find(
        (agent) =>
          agent.id === `main:${kgID}` &&
          agent.mainThreadId === agent.id &&
          agent.kgId === kgID
      )
    : undefined
  const mainSession = kgID
    ? sessions.find((session) => isCanonicalSpaceMainSession(session, kgID))
    : undefined
  if (canonical || mainSession) {
    const id = canonical?.id ?? mainSession!.id
    return {
      agentId: id,
      mainThreadId: id,
      name: mainAgentDisplayName(canonical?.name ?? mainSession?.title),
      virtual: !canonical && new Date(mainSession!.createdAt).getTime() <= 0,
    }
  }
  const legacy = agents.find(
    (agent) => agent.id === "main" && (!kgID || agent.kgId === kgID)
  )
  return {
    agentId: "main",
    mainThreadId: legacy?.mainThreadId || "main",
    name: mainAgentDisplayName(legacy?.name),
    virtual: !!kgID && !legacy,
  }
}
