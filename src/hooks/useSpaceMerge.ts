import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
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
  })
}

/**
 * Merge one of your Spaces into another and delete it. On success the Space
 * lists refresh before the promise resolves, and a person who was inside the
 * merged Space is moved into the one that received it.
 */
export function useMergeSpace() {
  const t = useT()
  const queryClient = useQueryClient()
  const mutation = useMutation<
    SpaceMergeResult,
    Error,
    MergeSpaceInput & {
      sourceName: string
      sourceKgID?: string
      sourceAlias?: string
    }
  >(() => ({
    mutationFn: async ({ sourceAppID, into, confirmName }) =>
      unwrap(await mergeSpace({ sourceAppID, into, confirmName })),
    onSuccess: async (result, input) => {
      // ?graph= may name the Space by app id, alias or storage kg id.
      const active = activeGraphAlias()
      const wasActive =
        graphAliasMatches(active, input.sourceAppID) ||
        (!!input.sourceKgID && graphAliasMatches(active, input.sourceKgID)) ||
        (!!input.sourceAlias && graphAliasMatches(active, input.sourceAlias))
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["accessibleKnowledgeGraphs"],
        }),
        queryClient.invalidateQueries({ queryKey: ["dedicatedGraphs"] }),
        queryClient.invalidateQueries({ queryKey: ["companyGraphs"] }),
        queryClient.invalidateQueries({ queryKey: ["adminApps"] }),
        // Pickers of writable Spaces and the Space count against the plan.
        queryClient.invalidateQueries({ queryKey: ["writableGraphs"] }),
        queryClient.invalidateQueries({ queryKey: ["entitlements"] }),
        queryClient.invalidateQueries({ queryKey: ["billingResources"] }),
        // Memories moved between Spaces.
        queryClient.invalidateQueries({ queryKey: ["memory-count"] }),
        queryClient.removeQueries({ queryKey: [SPACE_MERGE_PREVIEW_KEY] }),
      ])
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
  return mutation
}
