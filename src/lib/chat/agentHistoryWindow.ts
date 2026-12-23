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
  reveal: { revision: number; trimTo?: string },
  savedCount = 0
): AgentHistoryWindow {
  const revision = reveal.revision
  // Consecutive scheduled saves can fill the entire compact head. Mount
  // the preceding turn with them instead of forcing a second reveal frame.
  const initialCount = Math.max(2, savedCount + 1)
  // A note-only head can arrive a commit before its cached fill.
  const opening =
    previous?.scope !== scope ||
    !previous.first ||
    (savedCount > 0 &&
      rows.length > savedCount &&
      rows.slice(-savedCount).some((row) => row.id === previous.first) &&
      previous.start === 0 &&
      previous.revision === revision)
  const windowed =
    agent &&
    (opening
      ? rows.length > (savedCount ? initialCount : 6)
      : previous.windowed)
  let start = 0
  if (windowed && rows.length) {
    if (opening) {
      // Show the note and newest answer first. The normal underfill path
      // reveals more cached rows if they fit, without a network read.
      start = rows.length - initialCount
    } else {
      const changed = revision !== previous.revision
      const trimTo = changed && reveal.trimTo
      // A DOM anchor may have disappeared during cache reconciliation.
      // Keep the current range instead of exposing every cached reply.
      const anchor =
        previous.start > 0
          ? rows.findIndex((row) => row.id === previous.first)
          : 0
      const retained = anchor < 0 ? previous.start : anchor
      const visible = trimTo ? rows.findIndex((row) => row.id === trimTo) : -1
      start = Math.max(
        0,
        Math.min(visible < 0 ? retained : visible, rows.length - initialCount)
      )
      if (changed && !trimTo) start = Math.max(0, start - 5)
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
