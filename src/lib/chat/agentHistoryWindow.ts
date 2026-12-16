// A persisted or socket-grown first page may hold dozens of Markdown replies.
// Window only the rendered rows. Card reconciliation and the query cache still
// see every message, and new messages never push a reader's anchor off screen.
export interface AgentHistoryWindow {
  scope: string
  first?: string
  start: number
  revision: number
}

export function agentHistoryWindow(
  previous: AgentHistoryWindow | undefined,
  scope: string,
  agent: boolean,
  rows: readonly { id: string }[],
  reveal: { revision: number; all: boolean }
): AgentHistoryWindow {
  const revision = reveal.revision
  const opening = previous?.scope !== scope || !previous.first
  let start = 0
  if (agent && rows.length) {
    if (opening) {
      // A normal page (five) or a compact head plus its fill page (six)
      // already has a bounded mount cost.
      if (rows.length > 6) start = rows.length - 2
    } else if (previous.start > 0) {
      start = Math.max(
        0,
        rows.findIndex((row) => row.id === previous.first)
      )
      if (revision !== previous.revision)
        start = reveal.all ? 0 : Math.max(0, start - 5)
    }
  }
  return { scope, revision, start, first: rows[start]?.id }
}
