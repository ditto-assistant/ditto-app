import { type Accessor, createMemo } from "solid-js"
import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import {
  type ArchivedSpace,
  archivedSpaceForAlias,
  archiveSpace,
  listAllArchivedSpaces,
  type SpaceArchiveResult,
  unarchiveSpace,
} from "@/api/spaceArchive"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { useAuth } from "@/hooks/useAuth"

export const ARCHIVED_SPACES_QUERY_KEY = "archivedSpaces"

/**
 * The archived Spaces the user can still read. Default pickers never list
 * them; this is where they are found and restored. `enabled` lets a surface
 * ask only when it needs the answer.
 */
export function useArchivedSpaces(enabled: Accessor<boolean> = () => true) {
  const { user } = useAuth()
  return useQuery(() => {
    // Captured with the key, as useDittoQuery does, so an account switch can
    // never store one account's pages under the other's key.
    const queryUser = user()
    return {
      queryKey: [ARCHIVED_SPACES_QUERY_KEY, queryUser?.uid],
      queryFn: async ({ signal }) => ({
        spaces: await listAllArchivedSpaces({
          signal,
          user: queryUser ?? undefined,
        }),
      }),
      enabled: enabled() && !!queryUser?.uid,
      staleTime: 30_000,
      refetchOnWindowFocus: true,
    }
  })
}

export type ActiveArchivedSpaceLookup = {
  /** The archived Space the active alias names, if any. */
  space: Accessor<ArchivedSpace | undefined>
  /**
   * The archived list could not be loaded, so whether the active Space is
   * archived is not known (a confirmed non-match is not a failure).
   */
  failed: Accessor<boolean>
  /**
   * The first lookup is still in flight: neither a match nor a confirmed
   * non-match yet, so callers should not call the Space unavailable.
   */
  checking: Accessor<boolean>
  retry: () => void
}

/**
 * The archived Space the current `?graph=` points at, when the active Space is
 * not available, and whether that lookup failed. Lets Home say "archived" (and
 * offer Restore) instead of "unavailable", and offer to try again when it
 * could not tell. Only asks while the active Space is missing.
 */
export function useActiveArchivedSpaceLookup(): ActiveArchivedSpaceLookup {
  const graph = useActiveGraphState()
  const missing = () => graph().status === "missing"
  const archived = useArchivedSpaces(missing)
  const space = createMemo(() => {
    if (!missing()) return undefined
    return archivedSpaceForAlias(
      queryData(archived)?.spaces ?? [],
      activeGraphAlias()
    )
  })
  return {
    space,
    failed: () => missing() && archived.isError && !space(),
    checking: () => missing() && archived.isLoading && !space(),
    retry: () => void archived.refetch(),
  }
}

/**
 * Why a missing active Space cannot take writes, from its archived lookup:
 * archived, still being checked, could not be checked (the lookup failed), or
 * unavailable (checked, and not an archived Space the user can see). Only a
 * settled non-match is "unavailable".
 */
export type MissingSpaceReason =
  | "archived"
  | "checking"
  | "unknown"
  | "unavailable"

export function missingSpaceReason(
  lookup: Pick<ActiveArchivedSpaceLookup, "space" | "checking" | "failed">
): MissingSpaceReason {
  if (lookup.space()) return "archived"
  if (lookup.checking()) return "checking"
  if (lookup.failed()) return "unknown"
  return "unavailable"
}

// Every list a Space's archive state changes: the pickers, the switch-into
// list, the archived list, and the plan's Space count.
const SPACE_LIST_KEYS = [
  ["accessibleKnowledgeGraphs"],
  ["writableGraphs"],
  ["dedicatedGraphs"],
  [ARCHIVED_SPACES_QUERY_KEY],
  ["billingResources"],
  ["entitlements"],
] as const

function useInvalidateSpaceLists() {
  const queryClient = useQueryClient()
  return () =>
    Promise.all(
      SPACE_LIST_KEYS.map((queryKey) =>
        queryClient.invalidateQueries({ queryKey: [...queryKey] })
      )
    )
}

export type ArchiveSpaceInput = {
  appID: string
  label: string
  /** The alias the Space is selected by, to leave it if it is active. */
  alias?: string
}

/**
 * Archive a Space. Nothing in it is deleted. If the user is in that Space,
 * they are moved to their personal Space, because an archived Space cannot be
 * written to. The toast offers Undo for a mistaken choice of Space.
 */
export function useArchiveSpace() {
  const t = useT()
  const invalidate = useInvalidateSpaceLists()
  const restore = useRestoreSpace()
  return useMutation(() => ({
    mutationFn: (input: ArchiveSpaceInput) => archiveSpace(input.appID),
    onSuccess: async (result: SpaceArchiveResult, input: ArchiveSpaceInput) => {
      if (input.alias && graphAliasMatches(activeGraphAlias(), input.alias)) {
        setActiveGraphAlias("main")
      }
      await invalidate()
      toast.success(
        result.changed
          ? t(msg("Archived {{label}}"), { label: input.label })
          : t(msg("{{label}} was already archived"), { label: input.label }),
        {
          description: t(
            msg(
              "Everything in it is kept and read-only. Find it under Archived Spaces to restore it."
            )
          ),
          duration: 8_000,
          action: result.changed
            ? {
                label: t(msg("Undo")),
                onClick: () =>
                  void restore
                    .mutate({ appID: input.appID, label: input.label })
                    .catch(() => undefined),
              }
            : undefined,
        }
      )
    },
    onError: (error: unknown) => {
      notifyError(error, t, { operation: t(msg("Couldn't archive the Space")) })
    },
  }))
}

export type RestoreSpaceInput = {
  appID: string
  label: string
  /**
   * The alias the user is viewing this archived Space by, when they restore it
   * from that view. If restoring had to move the Space to a new address, that
   * alias now names whichever Space took the old one, so the view follows the
   * restored Space instead. Leave it out everywhere else: an active alias
   * there names a Space the user chose, possibly the one that took the slug.
   */
  alias?: string
}

/**
 * Restore an archived Space. It counts against the plan's Space limit again,
 * so the backend can refuse it at the limit (space_limit_reached), which
 * notifyError turns into the upgrade prompt.
 */
export function useRestoreSpace() {
  const t = useT()
  const invalidate = useInvalidateSpaceLists()
  return useMutation(() => ({
    mutationFn: (input: RestoreSpaceInput) => unarchiveSpace(input.appID),
    onSuccess: async (result: SpaceArchiveResult, input: RestoreSpaceInput) => {
      await invalidate()
      if (
        result.previousSlug &&
        input.alias &&
        graphAliasMatches(activeGraphAlias(), input.alias)
      ) {
        // The storage id names only the restored Space, personal or
        // organization; the active-graph hook rewrites it to that Space's
        // canonical alias once the refreshed list has it.
        setActiveGraphAlias(result.kgID)
      }
      const description = result.previousSlug
        ? t(
            msg(
              "Another Space took its old address, so it is now at {{slug}}. Its contents are unchanged."
            ),
            { slug: result.slug }
          )
        : t(msg("It is writable again, with its contents unchanged."))
      toast.success(
        result.changed
          ? t(msg("Restored {{label}}"), { label: input.label })
          : t(msg("{{label}} is not archived"), { label: input.label }),
        { description }
      )
    },
    onError: (error: unknown) => {
      notifyError(error, t, { operation: t(msg("Couldn't restore the Space")) })
    },
  }))
}
