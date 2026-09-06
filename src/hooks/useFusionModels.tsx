import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  type FusionSelection,
  FusionSelectionSchema,
  MAX_FUSION_MODELS,
  updateFusionSelection,
} from "@/api/fusion"
import { MAIN_AGENT_ID } from "@/api/modelPolicy"
import { modelPolicyQueryKey } from "@/hooks/modelPolicyKeys"
import { useAuth } from "@/hooks/useAuth"
import { useDittoQuery } from "@/lib/useDittoQuery"

const EMPTY_SELECTION: FusionSelection = { models: [], enabled: false }

/**
 * Fusion mode selection + mutation.
 *
 * Exposes guarded derived accessors so consumers never suspend: every read of
 * the query `.data` is gated behind `isLoading`/`isPending` (see CLAUDE.md
 * "Guard at the source"). Mutations optimistically update the
 * `["fusion-models", userId]` cache, mirroring `useModelPreferences`.
 */
export function useFusionModels() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const query = useDittoQuery({
    queryKey: "fusion-models",
    url: "/api/v5/models/fusion",
    schema: FusionSelectionSchema,
    fallback: EMPTY_SELECTION,
  })

  // Guarded derived accessors — return the empty-state value while pending so a
  // consumer reading these during render never triggers Suspense.
  const selection = (): FusionSelection =>
    query.isLoading || query.isPending
      ? EMPTY_SELECTION
      : (query.data ?? EMPTY_SELECTION)

  const models = (): string[] => selection().models
  const enabled = (): boolean => selection().enabled
  const count = (): number => selection().models.length
  const isModelInFusion = (slug: string): boolean =>
    selection().models.includes(slug)

  const fusionQueryKey = () => ["fusion-models", user()?.uid]

  const mutation = useMutation(() => ({
    mutationFn: (next: FusionSelection) => updateFusionSelection(next),
    onMutate: async (next: FusionSelection) => {
      const key = fusionQueryKey()
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<FusionSelection>(key)
      queryClient.setQueryData<FusionSelection>(key, next)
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
      // The Main agent's model policy mirrors the fusion selection.
      queryClient.invalidateQueries({
        queryKey: modelPolicyQueryKey(user()?.uid, MAIN_AGENT_ID),
      })
    },
  }))

  /** Persist a full new selection. */
  const setModels = (slugs: string[]) => {
    mutation.mutate({
      models: slugs.slice(0, MAX_FUSION_MODELS),
      enabled: enabled(),
    })
  }

  /** Flip the enabled flag while leaving the saved set intact. */
  const setEnabled = (value: boolean) => {
    mutation.mutate({ models: models(), enabled: value })
  }

  /**
   * Toggle a model in/out of the fusion set.
   *
   * @returns `true` if the toggle was applied, `false` if it was rejected
   *   because the set is already at the {@link MAX_FUSION_MODELS} cap (the
   *   caller should surface a toast in that case).
   */
  const toggleModel = (slug: string): boolean => {
    const current = models()
    if (current.includes(slug)) {
      mutation.mutate({
        models: current.filter((m) => m !== slug),
        enabled: enabled(),
      })
      return true
    }
    if (current.length >= MAX_FUSION_MODELS) {
      return false
    }
    mutation.mutate({ models: [...current, slug], enabled: enabled() })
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
