/**
 * Formal TLA-ts spec for `src/lib/artifactEditHistory.ts`.
 *
 * Imports the real production undo/redo/conflict-reload functions directly and
 * verifies bounded history lengths, artifact isolation across switches, no
 * duplicate adjacent snapshots, and undo/redo predicate consistency.
 */

import {
  type ArtifactEditHistory,
  type ArtifactEditSnapshot,
  artifactEditSnapshotsEqual,
  canRedoArtifactEdit,
  canUndoArtifactEdit,
  clearArtifactEditRedo,
  createArtifactConflictReloadHistory,
  createArtifactEditHistory,
  pushArtifactEditSnapshot,
  redoArtifactEdit,
  undoArtifactEdit,
} from "./artifactEditHistory.ts"

const LIMIT = 2
const MAX_OPS = 5

function snap(artifactId: string, content: string): ArtifactEditSnapshot {
  return {
    artifactId,
    title: "Doc",
    path: "/doc.md",
    content,
  }
}

let history: ArtifactEditHistory = createArtifactEditHistory(
  snap("a1", "v1"),
  LIMIT
)
let ops = 0

export function pushV1(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  history = pushArtifactEditSnapshot(
    history,
    snap(history.current.artifactId, "v1")
  )
}

export function pushV2(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  history = pushArtifactEditSnapshot(
    history,
    snap(history.current.artifactId, "v2")
  )
}

export function pushV3(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  history = pushArtifactEditSnapshot(
    history,
    snap(history.current.artifactId, "v3")
  )
}

export function switchArtifact(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const nextId = history.current.artifactId === "a1" ? "a2" : "a1"
  history = pushArtifactEditSnapshot(history, snap(nextId, "v1"))
}

export function conflictReloadWithDraft(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const id = history.current.artifactId
  history = createArtifactConflictReloadHistory(
    snap(id, "server"),
    snap(id, "local-draft"),
    LIMIT
  )
}

export function conflictReloadMatching(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  const id = history.current.artifactId
  history = createArtifactConflictReloadHistory(
    snap(id, "server"),
    snap(id, "server"),
    LIMIT
  )
}

export function undoSynced(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  history = undoArtifactEdit(history, history.current)
}

export function undoDirty(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  history = undoArtifactEdit(history, snap(history.current.artifactId, "dirty"))
}

export function redo(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  history = redoArtifactEdit(history)
}

export function clearRedo(): void {
  if (ops >= MAX_OPS) return
  ops = ops + 1
  history = clearArtifactEditRedo(history)
}

export function invPastAndFutureBounded(): boolean {
  return history.past.length <= LIMIT && history.future.length <= LIMIT
}

export function invAllEntriesMatchCurrentArtifact(): boolean {
  const id = history.current.artifactId
  for (const item of history.past) {
    if (item.artifactId !== id) return false
  }
  for (const item of history.future) {
    if (item.artifactId !== id) return false
  }
  return true
}

export function invNoAdjacentDuplicateCurrent(): boolean {
  if (history.past.length > 0) {
    const prev = history.past[history.past.length - 1]
    if (prev && artifactEditSnapshotsEqual(prev, history.current)) return false
  }
  if (history.future.length > 0) {
    const next = history.future[0]
    if (next && artifactEditSnapshotsEqual(next, history.current)) return false
  }
  return true
}

export function invCanUndoMatchesPast(): boolean {
  return canUndoArtifactEdit(history) === history.past.length > 0
}

export function invCanRedoMatchesFuture(): boolean {
  return canRedoArtifactEdit(history) === history.future.length > 0
}

export function invDirtyActiveAlwaysUndoable(): boolean {
  return (
    canUndoArtifactEdit(
      history,
      snap(history.current.artifactId, "__unsaved__")
    ) === true
  )
}
