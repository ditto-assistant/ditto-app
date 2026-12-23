export interface ArtifactEditSnapshot {
  artifactId: string
  title: string
  path: string
  content: string
}

export interface ArtifactEditHistory {
  past: ArtifactEditSnapshot[]
  current: ArtifactEditSnapshot
  future: ArtifactEditSnapshot[]
  limit: number
}

export const artifactEditSnapshotsEqual = (
  a: ArtifactEditSnapshot,
  b: ArtifactEditSnapshot
) =>
  a.artifactId === b.artifactId &&
  a.title === b.title &&
  a.path === b.path &&
  a.content === b.content

export const createArtifactEditHistory = (
  current: ArtifactEditSnapshot,
  limit = 50
): ArtifactEditHistory => ({
  past: [],
  current,
  future: [],
  limit,
})

/** Adopt the saved conflict revision while keeping the local draft as redo. */
export const createArtifactConflictReloadHistory = (
  authoritative: ArtifactEditSnapshot,
  recoverableDraft: ArtifactEditSnapshot,
  limit = 50
): ArtifactEditHistory => ({
  past: [],
  current: authoritative,
  future: artifactEditSnapshotsEqual(authoritative, recoverableDraft)
    ? []
    : [recoverableDraft],
  limit,
})

export const pushArtifactEditSnapshot = (
  history: ArtifactEditHistory,
  snapshot: ArtifactEditSnapshot
): ArtifactEditHistory => {
  if (snapshot.artifactId !== history.current.artifactId) {
    return createArtifactEditHistory(snapshot, history.limit)
  }
  if (artifactEditSnapshotsEqual(history.current, snapshot)) return history

  return {
    ...history,
    past: [...history.past, history.current].slice(-history.limit),
    current: snapshot,
    future: [],
  }
}

export const clearArtifactEditRedo = (
  history: ArtifactEditHistory
): ArtifactEditHistory =>
  history.future.length === 0 ? history : { ...history, future: [] }

export const canUndoArtifactEdit = (
  history: ArtifactEditHistory | null,
  active?: ArtifactEditSnapshot | null
) => {
  if (!history) return false
  if (active && !artifactEditSnapshotsEqual(history.current, active)) {
    return true
  }
  return history.past.length > 0
}

export const canRedoArtifactEdit = (history: ArtifactEditHistory | null) =>
  !!history && history.future.length > 0

export const undoArtifactEdit = (
  history: ArtifactEditHistory,
  active?: ArtifactEditSnapshot | null
): ArtifactEditHistory => {
  if (active && !artifactEditSnapshotsEqual(history.current, active)) {
    // TLA+ counterexample (Initial -> undoDirty -> undoDirty -> redo):
    // repeating an uncommitted undo with the same active draft duplicated
    // future[0] and left a no-op redo step after redoing.
    if (
      history.future[0] &&
      artifactEditSnapshotsEqual(history.future[0], active)
    ) {
      return history
    }
    return {
      ...history,
      future: [active, ...history.future].slice(0, history.limit),
    }
  }
  if (history.past.length === 0) return history

  const current = history.past.at(-1)!
  return {
    ...history,
    past: history.past.slice(0, -1),
    current,
    future: [history.current, ...history.future].slice(0, history.limit),
  }
}

export const redoArtifactEdit = (
  history: ArtifactEditHistory
): ArtifactEditHistory => {
  if (history.future.length === 0) return history

  const [current, ...future] = history.future
  return {
    ...history,
    past: [...history.past, history.current].slice(-history.limit),
    current,
    future,
  }
}
