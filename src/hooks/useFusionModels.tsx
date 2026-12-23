import { optimisticMutate } from "@/lib/optimisticMutate"
import { queryData } from "@/lib/queryData"
import { type Accessor } from "solid-js"
import type { User } from "firebase/auth"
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

type FusionMutation = FusionSelection & { billingKGID?: string; actor: User }

const EMPTY_SELECTION: FusionSelection = { models: [], enabled: false }

/**
 * Fusion mode selection + mutation.
 * Selection is actor-global; kgId scopes write authorization, not saved data.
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
      query.isPending ? EMPTY_SELECTION : (queryData(query) ?? EMPTY_SELECTION)
  )

  const models = (): string[] => selection().models
  const enabled = (): boolean => selection().enabled
  const count = (): number => selection().models.length
  const isModelInFusion = (slug: string): boolean =>
    selection().models.includes(slug)

  const mutation = useMutation(() => ({
    mutationFn: (next: FusionMutation) =>
      updateFusionSelection(
        { models: next.models, enabled: next.enabled },
        next.billingKGID,
        next.actor
      ),
  }))

  const persist = (next: FusionSelection) => {
    const actor = user()
    if (!actor || !canWrite()) return false
    const input = { ...next, billingKGID: kgId?.(), actor }
    const key = ["fusion-models", actor.uid]
    void (async () => {
      await queryClient.cancelQueries({ queryKey: key })
      try {
        await optimisticMutate(
          () => {
            const previous = queryClient.getQueryData<FusionSelection>(key)
            queryClient.setQueryData<FusionSelection>(key, next)
            return () => {
              if (previous) queryClient.setQueryData(key, previous)
              else void queryClient.resetQueries({ queryKey: key, exact: true })
            }
          },
          () => mutation.mutate(input)
        )
      } catch (error) {
        console.error("Fusion selection update error:", error)
      } finally {
        void queryClient.invalidateQueries({ queryKey: key })
      }
    })()
    return true
  }

  /** Persist a full new selection. */
  const setModels = (slugs: string[]) => {
    return persist({
      models: slugs.slice(0, MAX_FUSION_MODELS),
      enabled: enabled(),
    })
  }

  /** Flip the enabled flag while leaving the saved set intact. */
  const setEnabled = (value: boolean) => {
    return persist({ models: models(), enabled: value })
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
    if (!user() || !canWrite()) return undefined
    const current = models()
    if (current.includes(slug)) {
      return persist({
        models: current.filter((m) => m !== slug),
        enabled: enabled(),
      })
    }
    if (current.length >= MAX_FUSION_MODELS) {
      return false
    }
    return persist({ models: [...current, slug], enabled: enabled() })
  }

  return {
    models,
    enabled,
    count,
    isModelInFusion,
    setEnabled,
    setModels,
    toggleModel,
    canPersist: () => !!user() && canWrite(),
    get isPending() {
      return mutation.isPending
    },
  }
}
