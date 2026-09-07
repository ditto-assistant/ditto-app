import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { Accessor, createMemo } from "solid-js"
import type { FusionSelection } from "@/api/fusion"
import type { User } from "@/api/getUser"
import {
  areModelPoliciesEqual,
  deleteModelPolicy,
  fetchModelPolicy,
  MAIN_AGENT_ID,
  ModelPolicy,
  ModelPolicyResponse,
  normalizeModelPolicy,
  putModelPolicy,
} from "@/api/modelPolicy"
import { modelPolicyQueryKey } from "@/hooks/modelPolicyKeys"
import { useAuth } from "@/hooks/useAuth"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useModelPreferences } from "@/hooks/useModelPreferences"

export {
  MODEL_POLICY_QUERY_KEY,
  modelPolicyQueryKey,
} from "@/hooks/modelPolicyKeys"

export interface UseModelPolicyResult {
  /** The agent id this hook is bound to (`"main"` when empty). */
  agentId: Accessor<string>
  /** Always defined: the fetched policy, else Main's legacy preferences. */
  policy: Accessor<ModelPolicy>
  /** True until the policy endpoint has answered (fallback is shown meanwhile). */
  isPending: Accessor<boolean>
  isError: Accessor<boolean>
  /** True when the agent has no override and mirrors Main. */
  inherited: Accessor<boolean>
  /** A PUT is in flight. */
  isSaving: Accessor<boolean>
  /** Model slug of the in-flight update, for row spinners. */
  pendingModel: Accessor<string | undefined>
  /** Optimistically merge a partial policy and PUT the whole thing. */
  update: (partial: Partial<ModelPolicy>) => void
  /** DELETE the agent override so it inherits Main again (no-op for Main). */
  reset: () => void
  isResetting: Accessor<boolean>
}

/**
 * The per-agent model policy (CONTRACT §1/§5). Bound to an agent id accessor
 * so the composer can follow the open thread. For `"main"` every update also
 * mirrors into the legacy `["user", uid]` / `["fusion-models", uid]` caches so
 * `useModelPreferences` / `useFusionModels` consumers (composer chip, voice…)
 * update optimistically without waiting for a refetch.
 */
export function useModelPolicy(
  agentId: Accessor<string>
): UseModelPolicyResult {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const legacyPreferences = useModelPreferences()
  const fusion = useFusionModels()

  const resolvedAgentId = createMemo(
    () => (agentId() ?? "").trim() || MAIN_AGENT_ID
  )
  const isMain = () => resolvedAgentId() === MAIN_AGENT_ID
  const uid = () => user()?.uid
  const queryKey = () => modelPolicyQueryKey(uid(), resolvedAgentId())

  const query = useQuery(() => ({
    queryKey: queryKey(),
    queryFn: () => fetchModelPolicy(resolvedAgentId()),
    enabled: !!uid(),
    staleTime: 30 * 1000,
    gcTime: 30 * 60 * 1000,
    retry: 1,
  }))

  // Main's legacy columns double as the fallback while the endpoint is pending
  // (or missing on an older backend); other agents inherit Main anyway.
  const legacyPolicy = (): ModelPolicy =>
    normalizeModelPolicy({
      mode: fusion.enabled() ? "fusion" : "single",
      model: legacyPreferences.preferences.mainModel,
      fusionModels: fusion.models(),
      reasoningEffort: legacyPreferences.preferences.reasoningEffort,
    })

  const policy = (): ModelPolicy => {
    if (query.isSuccess && query.data?.policy) return query.data.policy
    return legacyPolicy()
  }

  const inherited = (): boolean => {
    if (query.isSuccess && query.data?.policy) return query.data.inherited
    return !isMain()
  }

  const mirrorIntoLegacyCaches = (next: ModelPolicy) => {
    const userId = uid()
    if (!userId || !isMain()) return
    queryClient.setQueryData(["user", userId], (old: User | undefined) => {
      if (!old) return old
      return {
        ...old,
        preferences: {
          ...old.preferences,
          preferredModels: {
            ...old.preferences?.preferredModels,
            mainModel: next.model,
          },
          reasoningEffort: next.reasoningEffort,
        },
      }
    })
    queryClient.setQueryData<FusionSelection>(["fusion-models", userId], {
      models: next.fusionModels,
      enabled: next.mode === "fusion",
    })
  }

  const invalidateLegacyCaches = () => {
    const userId = uid()
    if (!userId || !isMain()) return
    queryClient.invalidateQueries({ queryKey: ["user", userId] })
    queryClient.invalidateQueries({ queryKey: ["fusion-models", userId] })
  }

  // Rapid successive updates (slider drags, chip taps) overlap; only let the
  // last one to settle refetch so an early response never clobbers a newer
  // optimistic state.
  let inflight = 0

  const mutation = useMutation(() => ({
    mutationFn: async (next: ModelPolicy) => {
      if (!uid()) throw new Error("No user")
      return await putModelPolicy(resolvedAgentId(), next)
    },
    onMutate: async (next: ModelPolicy) => {
      inflight += 1
      const key = queryKey()
      await queryClient.cancelQueries({ queryKey: key })
      const previous = queryClient.getQueryData<ModelPolicyResponse>(key)
      const previousUser = isMain()
        ? queryClient.getQueryData<User>(["user", uid()])
        : undefined
      const previousFusion = isMain()
        ? queryClient.getQueryData<FusionSelection>(["fusion-models", uid()])
        : undefined
      queryClient.setQueryData<ModelPolicyResponse>(key, (old) => ({
        agentId: resolvedAgentId(),
        source: isMain() ? "main" : "agent",
        ...old,
        policy: next,
        inherited: false,
      }))
      mirrorIntoLegacyCaches(next)
      return { previous, previousUser, previousFusion }
    },
    onError: (error: unknown, _next: ModelPolicy, context) => {
      if (context?.previous) {
        queryClient.setQueryData(queryKey(), context.previous)
      }
      const userId = uid()
      if (userId && isMain()) {
        if (context?.previousUser) {
          queryClient.setQueryData(["user", userId], context.previousUser)
        }
        if (context?.previousFusion) {
          queryClient.setQueryData(
            ["fusion-models", userId],
            context.previousFusion
          )
        }
      }
      console.error("Model policy update error:", error)
    },
    onSuccess: (data: ModelPolicyResponse) => {
      if (inflight <= 1) queryClient.setQueryData(queryKey(), data)
    },
    onSettled: () => {
      inflight = Math.max(0, inflight - 1)
      if (inflight > 0) return
      queryClient.invalidateQueries({ queryKey: queryKey() })
      invalidateLegacyCaches()
    },
  }))

  const resetMutation = useMutation(() => ({
    mutationFn: async () => {
      if (!uid()) throw new Error("No user")
      if (isMain()) throw new Error("The main agent policy cannot be reset")
      return await deleteModelPolicy(resolvedAgentId())
    },
    onSuccess: (data: ModelPolicyResponse) => {
      queryClient.setQueryData(queryKey(), data)
    },
    onError: (error: unknown) => {
      console.error("Model policy reset error:", error)
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: queryKey() })
    },
  }))

  const update = (partial: Partial<ModelPolicy>) => {
    const current = policy()
    const next = normalizeModelPolicy({ ...current, ...partial })
    if (areModelPoliciesEqual(current, next)) return
    mutation.mutate(next)
  }

  const reset = () => {
    if (isMain()) return
    resetMutation.mutate()
  }

  return {
    agentId: resolvedAgentId,
    policy,
    isPending: () => query.isPending,
    isError: () => query.isError,
    inherited,
    isSaving: () => mutation.isPending,
    pendingModel: () =>
      mutation.isPending ? mutation.variables?.model : undefined,
    update,
    reset,
    isResetting: () => resetMutation.isPending,
  }
}

/**
 * Write a policy for an agent whose id is only known after it was created
 * (the agent editor's create flow). Primes the policy cache so the composer
 * chip and Settings → Models reflect the override without a refetch.
 */
export function useSaveAgentModelPolicy(): (
  agentId: string,
  policy: ModelPolicy
) => Promise<ModelPolicyResponse> {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return async (agentId, policy) => {
    const resolved = agentId.trim() || MAIN_AGENT_ID
    const response = await putModelPolicy(
      resolved,
      normalizeModelPolicy(policy)
    )
    queryClient.setQueryData(
      modelPolicyQueryKey(user()?.uid, resolved),
      response
    )
    return response
  }
}
