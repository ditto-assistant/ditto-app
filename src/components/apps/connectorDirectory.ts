/** Merge independently paginated A–Z sources without exposing later native
 * rows ahead of provider rows that have not been fetched yet. */
export function mergeDirectoryEntries<
  T extends { app: { name: string; slug: string } },
>(
  entries: T[],
  sources: { apps: { name: string; slug: string }[]; hasNextPage: boolean }[]
): T[] {
  // Match the provider's lowercased lexical ordering, including punctuation.
  const compare = (
    a: { name: string; slug: string },
    b: { name: string; slug: string }
  ) => {
    const left = a.name.toLowerCase()
    const right = b.name.toLowerCase()
    return left < right
      ? -1
      : left > right
        ? 1
        : a.slug < b.slug
          ? -1
          : a.slug > b.slug
            ? 1
            : 0
  }
  const cursors = sources
    .filter((source) => source.hasNextPage)
    .map((source) => source.apps.at(-1))
  // A source with no first page cannot establish an ordering boundary yet.
  if (cursors.some((cursor) => !cursor)) return []
  const boundary = cursors
    .filter((cursor) => cursor !== undefined)
    .sort(compare)[0]
  return entries
    .filter((entry) => !boundary || compare(entry.app, boundary) <= 0)
    .toSorted((left, right) => compare(left.app, right.app))
}
