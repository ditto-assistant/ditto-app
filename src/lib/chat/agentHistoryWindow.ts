// A persisted or socket-grown first page may hold dozens of Markdown replies.
// Window only the rendered rows. Card reconciliation and the query cache still
// see every message, and new messages never push a reader's anchor off screen.
export interface AgentHistoryWindow {
  scope: string
  first?: string
  windowed: boolean
  start: number
  revision: number
}

export function agentHistoryWindow(
  previous: AgentHistoryWindow | undefined,
  scope: string,
  agent: boolean,
  rows: readonly { id: string }[],
  reveal: { revision: number; trimTo?: string }
): AgentHistoryWindow {
  const revision = reveal.revision
  const opening = previous?.scope !== scope || !previous.first
  const windowed = agent && (opening ? rows.length > 6 : previous.windowed)
  let start = 0
  if (windowed && rows.length) {
    if (opening) {
      // A normal page (five) or a compact head plus its fill page (six)
      // already has a bounded mount cost.
      start = rows.length - 2
    } else if (revision !== previous.revision && reveal.trimTo) {
      const visible = rows.findIndex((row) => row.id === reveal.trimTo)
      start = Math.max(0, Math.min(visible, rows.length - 2))
    } else if (previous.start > 0) {
      start = Math.max(
        0,
        rows.findIndex((row) => row.id === previous.first)
      )
      if (revision !== previous.revision) start = Math.max(0, start - 5)
    }
  }
  return { scope, windowed, revision, start, first: rows[start]?.id }
}

export function hasHiddenReply(
  rows: readonly { id: string }[],
  start: number,
  id: string
) {
  if (!start) return false
  const index = rows.findIndex((row) => row.id === id)
  return index >= 0 && index < start
}
