import { useMutation, useQuery, useQueryClient } from "@tanstack/solid-query"
import { type Accessor, createMemo } from "solid-js"
import type { FusionSelection } from "@/api/fusion"
import type { User } from "@/api/getUser"
import {
  areModelPoliciesEqual,
  deleteModelPolicy,
  fetchModelPolicy,
  MAIN_AGENT_ID,
  type ModelPolicy,
  type ModelPolicyResponse,
  normalizeModelPolicy,
  putModelPolicy,
} from "@/api/modelPolicy"
import { modelPolicyQueryKey } from "@/hooks/modelPolicyKeys"
import { useAuth } from "@/hooks/useAuth"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useModelPreferences } from "@/hooks/useModelPreferences"

export function useModelPolicy(agentId: Accessor<string>) {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const legacy = useModelPreferences()
  const fusion = useFusionModels()
  const resolvedAgentId = createMemo(() => agentId().trim() || MAIN_AGENT_ID)
  const uid = () => user()?.uid
  const isMain = () => resolvedAgentId() === MAIN_AGENT_ID
  const queryKey = () => modelPolicyQueryKey(uid(), resolvedAgentId())
  const query = useQuery(() => ({
    queryKey: queryKey(),
    queryFn: () => fetchModelPolicy(resolvedAgentId()),
    enabled: !!uid(),
    staleTime: 30_000,
    retry: 1,
  }))
  const fallback = () =>
    normalizeModelPolicy({
      mode: fusion.enabled() ? "fusion" : "single",
      model: legacy.preferences.mainModel,
      fusionModels: fusion.models(),
      reasoningEffort: legacy.preferences.reasoningEffort,
    })
  const policy = () =>
    query.isSuccess && query.data?.policy ? query.data.policy : fallback()

  const mirrorMain = (next: ModelPolicy, userId: string) => {
    queryClient.setQueryData<User>(["user", userId], (old) =>
      old
        ? {
            ...old,
            preferences: {
              ...old.preferences,
              preferredModels: {
                ...old.preferences.preferredModels,
                mainModel: next.model,
              },
              reasoningEffort: next.reasoningEffort,
            },
          }
        : old
    )
    queryClient.setQueryData<FusionSelection>(["fusion-models", userId], {
      enabled: next.mode === "fusion",
      models: next.fusionModels,
    })
  }

  type SaveRequest = {
    agentId: string
    key: ReturnType<typeof modelPolicyQueryKey>
    main: boolean
    userId: string
    next: ModelPolicy
  }
  let saveTail: Promise<unknown> = Promise.resolve()
  const revisions = new Map<string, number>()
  const revisionKey = (request: Pick<SaveRequest, "key">) =>
    request.key.join("\u0000")
  const nextRevision = (request: Pick<SaveRequest, "key">) => {
    const key = revisionKey(request)
    const revision = (revisions.get(key) ?? 0) + 1
    revisions.set(key, revision)
    return revision
  }

  const mutation = useMutation(() => ({
    mutationFn: (request: SaveRequest) => {
      const operation = saveTail.then(() =>
        putModelPolicy(request.agentId, request.next)
      )
      saveTail = operation.catch(() => undefined)
      return operation
    },
    onMutate: async (request: SaveRequest) => {
      const revision = nextRevision(request)
      const previous = queryClient.getQueryData<ModelPolicyResponse>(
        request.key
      )
      const previousUser = request.main
        ? queryClient.getQueryData<User>(["user", request.userId])
        : undefined
      const previousFusion = request.main
        ? queryClient.getQueryData<FusionSelection>([
            "fusion-models",
            request.userId,
          ])
        : undefined
      queryClient.setQueryData<ModelPolicyResponse>(request.key, {
        agentId: request.agentId,
        source: request.main ? "main" : "agent",
        inherited: false,
        policy: request.next,
      })
      if (request.main) mirrorMain(request.next, request.userId)
      await queryClient.cancelQueries({ queryKey: request.key })
      return { previous, previousUser, previousFusion, revision }
    },
    onError: (_error, request, context) => {
      if (revisions.get(revisionKey(request)) !== context?.revision) return
      if (context?.previous) {
        queryClient.setQueryData(request.key, context.previous)
      }
      if (request.main && context?.previousUser) {
        queryClient.setQueryData(["user", request.userId], context.previousUser)
      }
      if (request.main && context?.previousFusion) {
        queryClient.setQueryData(
          ["fusion-models", request.userId],
          context.previousFusion
        )
      }
    },
    onSuccess: (data, request, context) => {
      if (revisions.get(revisionKey(request)) === context?.revision) {
        queryClient.setQueryData(request.key, data)
      }
    },
    onSettled: (_data, _error, request, context) => {
      if (revisions.get(revisionKey(request)) !== context?.revision) return
      queryClient.invalidateQueries({ queryKey: request.key })
      if (request.main) {
        queryClient.invalidateQueries({ queryKey: ["user", request.userId] })
        queryClient.invalidateQueries({
          queryKey: ["fusion-models", request.userId],
        })
      }
    },
  }))
  const resetMutation = useMutation(() => ({
    mutationFn: (request: Omit<SaveRequest, "next">) => {
      const operation = saveTail.then(() => deleteModelPolicy(request.agentId))
      saveTail = operation.catch(() => undefined)
      return operation
    },
    onSuccess: (data, request) => queryClient.setQueryData(request.key, data),
    onSettled: (_data, _error, request) =>
      queryClient.invalidateQueries({ queryKey: request.key }),
  }))
  const update = (partial: Partial<ModelPolicy>) => {
    // Never manufacture an override from the legacy fallback while the
    // selected agent's inherited/custom policy is still loading.
    if (!query.isSuccess) return
    const next = normalizeModelPolicy({ ...policy(), ...partial })
    if (areModelPoliciesEqual(policy(), next)) return
    const userId = uid()
    if (!userId) return
    const currentAgentId = resolvedAgentId()
    mutation.mutate({
      agentId: currentAgentId,
      key: modelPolicyQueryKey(userId, currentAgentId),
      main: currentAgentId === MAIN_AGENT_ID,
      userId,
      next,
    })
  }
  return {
    agentId: resolvedAgentId,
    policy,
    inherited: () =>
      query.isSuccess && query.data ? query.data.inherited : !isMain(),
    isPending: () => query.isPending,
    isError: () => query.isError,
    isSaving: () => query.isPending || mutation.isPending,
    pendingModel: () =>
      mutation.isPending ? mutation.variables?.next.model : undefined,
    update,
    reset: () => {
      const userId = uid()
      const currentAgentId = resolvedAgentId()
      if (!userId || currentAgentId === MAIN_AGENT_ID) return
      resetMutation.mutate({
        agentId: currentAgentId,
        key: modelPolicyQueryKey(userId, currentAgentId),
        main: false,
        userId,
      })
    },
    isResetting: () => resetMutation.isPending,
  }
}

export { modelPolicyQueryKey } from "@/hooks/modelPolicyKeys"
