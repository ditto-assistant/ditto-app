export function nextConnectorChallengeSelection(
  previous: ReadonlySet<string>,
  id: string,
  multiSelect: boolean
): Set<string> {
  if (!multiSelect) return new Set([id])

  const next = new Set(previous)
  if (next.has(id)) {
    next.delete(id)
  } else {
    next.add(id)
  }
  return next
}
