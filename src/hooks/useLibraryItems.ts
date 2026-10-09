import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo, createSignal, untrack } from "solid-js"
import { toast } from "sonner-solid"
import {
  LIBRARY_PROVIDER_GOOGLE_DRIVE,
  type LibraryItem,
  libraryItemsPath,
  type LibraryPage,
  LibraryPageSchema,
  type LibrarySource,
  setLibrarySourceEnabled,
  updateLibraryItem,
} from "@/api/library"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useAuth } from "@/hooks/useAuth"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"
import { hasErrorStatus } from "@/types/errors"

const EMPTY: LibraryPage = { items: [], nextCursor: "", sources: [] }
/** Touched files are few; five pages is far beyond any real account. */
const PAGE_SIZE = 100
const MAX_PAGES = 5

export interface LibraryItemsController {
  /** Newest activity first. Hidden items only while `includeHidden` is on. */
  items: Accessor<LibraryItem[]>
  sources: Accessor<LibrarySource[]>
  /**
   * False until the backend answers, and permanently false on a backend
   * without the Library API (it answers 404) — the surface then shows Ditto's
   * own files only and offers no Drive source.
   */
  available: Accessor<boolean>
  /** Unsupported API404 remains graceful absence, not a listing failure. */
  isError: Accessor<boolean>
  refetch: () => Promise<unknown>
  /** Google Drive's source row, when the backend reports one. */
  driveSource: Accessor<LibrarySource | undefined>
  setFavorite: (item: LibraryItem, favorite: boolean) => Promise<void>
  setHidden: (item: LibraryItem, hidden: boolean) => Promise<void>
  setSourceEnabled: (provider: string, enabled: boolean) => Promise<void>
}

/** Every page of the account's library items for one graph. */
export async function fetchAllLibraryItems(
  kg: string | undefined,
  includeHidden: boolean
): Promise<LibraryPage> {
  let cursor = ""
  const items: LibraryItem[] = []
  let sources: LibrarySource[] = []
  for (let page = 0; page < MAX_PAGES; page++) {
    const result = await fetchDittoAPIOrThrow(
      libraryItemsPath({ kg, cursor, limit: PAGE_SIZE, includeHidden }),
      LibraryPageSchema
    )
    items.push(...result.items)
    if (page === 0) sources = result.sources
    if (!result.nextCursor || result.nextCursor === cursor) break
    cursor = result.nextCursor
  }
  return { items, nextCursor: "", sources }
}

/**
 * The Library's external items (Google Drive files the agent touched) for the
 * active graph.
 *
 * Seeded with an empty page (`initialDataUpdatedAt: 0`) and read untracked
 * behind `dataUpdatedAt`, so no reader can suspend the Files surface or the
 * shell above it. Favorite, hide and the source switch are optimistic against
 * the cache and roll back with a toast when the server refuses them.
 */
export function useLibraryItems(options: {
  enabled: Accessor<boolean>
  includeHidden: Accessor<boolean>
}): LibraryItemsController {
  const { user } = useAuth()
  const kgID = useActiveGraphKgID()
  const client = useQueryClient()
  const key = () =>
    [
      "library-items",
      kgID() ?? "",
      user()?.uid ?? "",
      options.includeHidden(),
    ] as const
  const query = useQuery(() => ({
    queryKey: key(),
    enabled: options.enabled() && !!user()?.uid && kgID() !== undefined,
    queryFn: ({ queryKey }) =>
      fetchAllLibraryItems(queryKey[1] || undefined, queryKey[3]),
    initialData: EMPTY,
    initialDataUpdatedAt: 0,
    staleTime: 60_000,
    // A backend without the Library answers 404; asking again will not change it.
    retry: false,
  }))

  // dataUpdatedAt is a millisecond stamp: an optimistic write and its rollback
  // inside one millisecond share it, so local writes also bump a revision.
  const [revision, setRevision] = createSignal(0)
  // Read the cache, not the query proxy: the proxy's `.data` is backed by a
  // resource that only catches up on the next fetch, so an optimistic write
  // and its rollback would show a stale value in between. The cache is what
  // setQueryData writes, and reading it can never suspend.
  const page = createMemo(() => {
    void query.dataUpdatedAt
    void revision()
    return (
      untrack(() => client.getQueryData<LibraryPage>(key())) ??
      untrack(() => query.data) ??
      EMPTY
    )
  })
  const available = () =>
    query.dataUpdatedAt > 0 &&
    (query.isSuccess ||
      (query.isError && !hasErrorStatus(query.error, 404)))
  const sources = createMemo(() => (available() ? page().sources : []))
  // The server stops listing a switched-off source; filtering here as well
  // makes the switch take effect before that refetch lands.
  const items = createMemo(() => {
    if (!available()) return []
    const off = new Set(
      sources()
        .filter((source) => !source.enabled)
        .map((source) => source.provider)
    )
    return page().items.filter((item) => !off.has(item.provider))
  })

  const kg = () => kgID() || undefined
  /** Every cached variant (with and without hidden items) of this scope. */
  const scopeKey = () => ["library-items", kgID() ?? "", user()?.uid ?? ""]
  const patchCache = (update: (page: LibraryPage) => LibraryPage) => {
    const snapshots = client.getQueriesData<LibraryPage>({
      queryKey: scopeKey(),
    })
    for (const [cacheKey, value] of snapshots) {
      if (value) client.setQueryData<LibraryPage>(cacheKey, update(value))
    }
    setRevision((value) => value + 1)
    return () => {
      for (const [cacheKey, value] of snapshots)
        client.setQueryData(cacheKey, value)
      setRevision((value) => value + 1)
    }
  }
  const settle = () =>
    void client.invalidateQueries({
      queryKey: scopeKey(),
      refetchType: "active",
    })

  const patchItem = async (
    item: LibraryItem,
    patch: { favorite?: boolean; hidden?: boolean },
    failure: string
  ): Promise<void> => {
    const rollback = patchCache((current) => ({
      ...current,
      items: current.items.map((candidate) =>
        candidate.id === item.id ? { ...candidate, ...patch } : candidate
      ),
    }))
    const result = await updateLibraryItem(item.id, patch, kg())
    if (result.err) {
      rollback()
      toast.error(failure)
    }
    settle()
  }

  return {
    items,
    sources,
    available,
    isError: () => query.isError && !hasErrorStatus(query.error, 404),
    refetch: () => query.refetch(),
    driveSource: () =>
      sources().find(
        (source) => source.provider === LIBRARY_PROVIDER_GOOGLE_DRIVE
      ),
    setFavorite: (item, favorite) =>
      patchItem(
        item,
        { favorite },
        favorite
          ? "Couldn’t add the file to Favorites"
          : "Couldn’t remove the file from Favorites"
      ),
    setHidden: (item, hidden) =>
      patchItem(
        item,
        { hidden },
        hidden ? "Couldn’t hide the file" : "Couldn’t show the file"
      ),
    setSourceEnabled: async (provider, enabled) => {
      const rollback = patchCache((current) => ({
        ...current,
        sources: current.sources.map((source) =>
          source.provider === provider ? { ...source, enabled } : source
        ),
      }))
      const result = await setLibrarySourceEnabled(provider, enabled)
      if (result.err) {
        rollback()
        toast.error("Couldn’t update the Library source")
      }
      settle()
    },
  }
}
