/**
 * Formal TLA-ts spec for `src/lib/chat/agentHistoryWindow.ts`.
 *
 * Imports the real production windowing reducer directly and verifies:
 * - `start` is always within `[0, rows.length]` (and `0` when `rows` is empty
 *   or not windowed).
 * - `first` always equals `rows[start]?.id`.
 * - Non-agent threads are never windowed (`windowed === false`, `start === 0`).
 * - `hasHiddenReply(rows, start, id)` is true iff `id` appears strictly before
 *   `start`, and never true for `rows[start]` or later.
 * - `revealMore` (bumping `revision` without `trimTo`) monotonically decreases
 *   or preserves `start`.
 */

import {
  type AgentHistoryWindow,
  agentHistoryWindow,
  hasHiddenReply,
} from "./agentHistoryWindow.ts"

const ROW_IDS = ["m1", "m2", "m3", "m4", "m5", "m6", "m7", "m8"]

let scope = "s1"
let agent = true
let rowCount = 7
let revision = 0
let savedCount = 0
let win: AgentHistoryWindow | undefined = undefined
let revealIncreasedStart = false
let ops = 0
const MAX_OPS = 4

function currentRows(): { id: string }[] {
  const out: { id: string }[] = []
  for (let i = 0; i < rowCount; i++) {
    out.push({ id: ROW_IDS[i] })
  }
  return out
}

export function recompute(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  win = agentHistoryWindow(
    win,
    scope,
    agent,
    currentRows(),
    { revision },
    savedCount
  )
}

export function revealMore(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const prevStart = win?.start ?? 0
  const wasSameScope = win?.scope === scope && win.windowed
  revision = revision + 1
  win = agentHistoryWindow(
    win,
    scope,
    agent,
    currentRows(),
    { revision },
    savedCount
  )
  if (wasSameScope && win.start > prevStart) {
    revealIncreasedStart = true
  }
}

export function trimToM2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  revision = revision + 1
  win = agentHistoryWindow(
    win,
    scope,
    agent,
    currentRows(),
    { revision, trimTo: "m2" },
    savedCount
  )
}

export function appendRow(): void {
  if (ops >= MAX_OPS || rowCount >= ROW_IDS.length) return
  ops = ops + 1
  rowCount = rowCount + 1
  win = agentHistoryWindow(
    win,
    scope,
    agent,
    currentRows(),
    { revision },
    savedCount
  )
}

export function switchScopeNonAgent(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  scope = "s2"
  agent = false
  savedCount = 0
  win = agentHistoryWindow(
    win,
    scope,
    agent,
    currentRows(),
    { revision },
    savedCount
  )
}

export function switchScopeWithSaved(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  scope = "s3"
  agent = true
  savedCount = 2
  win = agentHistoryWindow(
    win,
    scope,
    agent,
    currentRows(),
    { revision },
    savedCount
  )
}

export function invStartInBounds(): boolean {
  if (!win) return true
  const rows = currentRows()
  if (rows.length === 0) return win.start === 0
  return win.start >= 0 && win.start < rows.length
}

export function invFirstMatchesStartRow(): boolean {
  if (!win) return true
  const rows = currentRows()
  return win.first === rows[win.start]?.id
}

export function invNonAgentNeverWindowed(): boolean {
  if (!win || agent) return true
  return !win.windowed && win.start === 0
}

export function invHiddenReplyConsistent(): boolean {
  if (!win) return true
  const rows = currentRows()
  for (let i = 0; i < rows.length; i++) {
    const hidden = hasHiddenReply(rows, win.start, rows[i].id)
    if (hidden !== i < win.start) return false
  }
  return true
}

export function invRevealMoreNeverIncreasesStart(): boolean {
  return !revealIncreasedStart
}
