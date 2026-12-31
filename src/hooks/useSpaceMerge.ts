import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createSignal } from "solid-js"
import {
  MERGE_INTO_MAIN,
  mergeSpace,
  type MergeSpaceInput,
  spaceMergePreviewPath,
  SpaceMergePreviewSchema,
  type SpaceMergeResult,
} from "@/api/spaceMerge"
import {
  activeGraphAlias,
  graphAliasMatches,
  setActiveGraphAlias,
} from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { runAfterSurfaceLeave } from "@/lib/surfaceLeaveGuard"
import { toast } from "@/lib/toast"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { Result } from "@/types/common"

const SPACE_MERGE_PREVIEW_KEY = "spaceMergePreview"

function unwrap<T>(result: Result<T>): T {
  if (result.err) throw result.err
  return result.ok as T
}

/** What merging `source` into `into` would move, and whether it may. */
export function useSpaceMergePreview(
  source: Accessor<string>,
  into: Accessor<string>
) {
  return useDittoQuery({
    queryKey: () => [SPACE_MERGE_PREVIEW_KEY, source(), into()],
    url: () => spaceMergePreviewPath(source(), into()),
    schema: SpaceMergePreviewSchema,
    enabled: () => source() !== "" && into() !== "" && source() !== into(),
    staleTime: 0,
    retry: false,
    // Another merge is running: show when it is done.
    refetchInterval: (q) =>
      q.state.data?.blocked === "space_merge_running" ? 10_000 : false,
  })
}

/**
 * Merge one of your Spaces into another and delete it. On success the Space
 * lists refresh before the promise resolves, and a person who was inside the
 * merged Space is moved into the one that received it. A large Space merges as
 * a job: `queued` is true while that job runs, also after the dialog that
 * started it has closed.
 */
export function useMergeSpace() {
  const t = useT()
  const auth = useAuth()
  const queryClient = useQueryClient()
  const [queued, setQueued] = createSignal(false, { ownedWrite: true })
  const mutation = useMutation<
    SpaceMergeResult,
    Error,
    MergeSpaceInput & {
      sourceName: string
      sourceKgID?: string
      sourceAlias?: string
    }
  >(() => ({
    mutationFn: async ({ sourceAppID, into, confirmName }) => {
      const answer = await mergeSpace(
        { sourceAppID, into, confirmName },
        { userID: auth.user()?.uid, onQueued: () => setQueued(true) }
      )
      // Here, not in a callback: what those set shows only after the refresh
      // in onSuccess, and the merge is already done.
      setQueued(false)
      return unwrap(answer)
    },
    onSuccess: async (result, input) => {
      // ?graph= may name the Space by app id, alias or storage kg id.
      const active = activeGraphAlias()
      const wasActive =
        graphAliasMatches(active, input.sourceAppID) ||
        (!!input.sourceKgID && graphAliasMatches(active, input.sourceKgID)) ||
        (!!input.sourceAlias && graphAliasMatches(active, input.sourceAlias))
      // Memories, chats, files and topics moved between Spaces, so refresh
      // every query rather than a list of keys that misses one (the Files
      // list kept showing the merged Space's files under the old one).
      queryClient.removeQueries({ queryKey: [SPACE_MERGE_PREVIEW_KEY] })
      await queryClient.invalidateQueries()
      if (wasActive) {
        const target =
          result.target.main || !result.target.appId
            ? MERGE_INTO_MAIN
            : result.target.appId
        runAfterSurfaceLeave(() => setActiveGraphAlias(target))
      }
      toast.success(
        t(msg("{{space}} was merged into {{target}} and deleted."), {
          space: input.sourceName,
          target: result.target.main
            ? t(msg("your personal Space"))
            : result.target.name ||
              result.target.appId ||
              t(msg("the other Space")),
        })
      )
    },
    onError: (error) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't merge the Spaces")),
        where: "Settings › Merge Spaces",
        // The dialog stays open with its own button to try again.
      })
    },
  }))
  return { mutation, queued }
}
