import { type Accessor } from "solid-js"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type FusionSelection,
  FusionSelectionSchema,
  MAX_FUSION_MODELS,
  updateFusionSelection,
} from "@/api/fusion"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { createQueryProjection } from "@/lib/createQueryProjection"

const EMPTY_SELECTION: FusionSelection = { models: [], enabled: false }

/**
 * Fusion mode selection + mutation.
 *
 * Projects data outside render tracking so consumers never register an ancestor
 * Suspense, including on cached mounts and background refreshes. Mutations update the
 * `["fusion-models", userId]` cache, mirroring `useModelPreferences`.
 */
export function useFusionModels(
  kgId: Accessor<string | undefined> | undefined,
  canWrite: () => boolean
) {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useDittoQuery({
    queryKey: "fusion-models",
    url: "/api/v5/models/fusion",
    schema: FusionSelectionSchema,
    fallback: EMPTY_SELECTION,
  })

  const selection = createQueryProjection(
    (): FusionSelection =>
      query.isLoading || query.isPending
        ? EMPTY_SELECTION
        : (query.data ?? EMPTY_SELECTION)
  )

  const models = (): string[] => selection().models
  const enabled = (): boolean => selection().enabled
  const count = (): number => selection().models.length
  const isModelInFusion = (slug: string): boolean =>
    selection().models.includes(slug)

  const fusionQueryKey = () => ["fusion-models", user()?.uid]

  const mutation = useMutation(() => ({
    mutationFn: (next: FusionSelection & { billingKGID?: string }) =>
      updateFusionSelection(
        { models: next.models, enabled: next.enabled },
        next.billingKGID
      ),
    onMutate: async (next: FusionSelection & { billingKGID?: string }) => {
      const key = fusionQueryKey()
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<FusionSelection>(key)
      queryClient.setQueryData<FusionSelection>(key, {
        models: next.models,
        enabled: next.enabled,
      })
      return { previous }
    },
    onError: (error, _next, context) => {
      if (context?.previous) {
        queryClient.setQueryData(fusionQueryKey(), context.previous)
      }
      console.error("Fusion selection update error:", error)
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: fusionQueryKey() })
    },
  }))

  const persist = (next: FusionSelection) =>
    mutation.mutate({ ...next, billingKGID: kgId?.() })

  /** Persist a full new selection. */
  const setModels = (slugs: string[]) => {
    if (!canWrite()) return false
    persist({
      models: slugs.slice(0, MAX_FUSION_MODELS),
      enabled: enabled(),
    })
  }

  /** Flip the enabled flag while leaving the saved set intact. */
  const setEnabled = (value: boolean) => {
    if (!canWrite()) return false
    persist({ models: models(), enabled: value })
  }

  /**
   * Toggle a model in/out of the fusion set.
   *
   * @returns `true` if the toggle was applied, `undefined` if writes are unavailable,
   *   or `false` if it was rejected
   *   because the set is already at the {@link MAX_FUSION_MODELS} cap (the
   *   caller should surface a toast in that case).
   */
  const toggleModel = (slug: string): boolean | undefined => {
    if (!canWrite()) return undefined
    const current = models()
    if (current.includes(slug)) {
      persist({
        models: current.filter((m) => m !== slug),
        enabled: enabled(),
      })
      return true
    }
    if (current.length >= MAX_FUSION_MODELS) {
      return false
    }
    persist({ models: [...current, slug], enabled: enabled() })
    return true
  }

  return {
    models,
    enabled,
    count,
    isModelInFusion,
    setEnabled,
    setModels,
    toggleModel,
    get isPending() {
      return mutation.isPending
    },
  }
}
