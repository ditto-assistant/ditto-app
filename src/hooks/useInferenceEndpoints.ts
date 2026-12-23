import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "@/lib/toast"
import {
  createInferenceAPIKey,
  createInferenceEndpoint,
  deleteInferenceEndpoint,
  type InferenceAPIKeyInput,
  InferenceAPIKeysResponseSchema,
  InferenceEndpointHealthSchema,
  type InferenceEndpointInput,
  InferenceEndpointsResponseSchema,
  InferenceModelsSeenResponseSchema,
  InferenceSavingsSchema,
  InferenceSessionsResponseSchema,
  InferenceToolsResponseSchema,
  InferenceTracesResponseSchema,
  InferenceWebhookListSchema,
  revokeInferenceAPIKey,
  updateInferenceEndpoint,
} from "@/api/inferenceEndpoints"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const INFERENCE_ENDPOINTS_QUERY_KEY = "inferenceEndpoints"
export const INFERENCE_KEYS_QUERY_KEY = "inferenceEndpointKeys"
export const INFERENCE_WEBHOOKS_QUERY_KEY = "inferenceEndpointWebhooks"

/**
 * The caller's endpoints. With a `kg` accessor the list is instead every
 * endpoint recording into that graph (any owner), for that Ditto's members.
 */
export function useInferenceEndpoints(
  kg?: Accessor<string | undefined>,
  enabled?: Accessor<boolean>
) {
  const scope = () => kg?.() || ""
  return useDittoQuery({
    // The caller-scoped list keeps its original key so persisted caches stay
    // warm; only a graph-scoped list gets its own key.
    queryKey: () =>
      scope()
        ? [INFERENCE_ENDPOINTS_QUERY_KEY, scope()]
        : [INFERENCE_ENDPOINTS_QUERY_KEY],
    url: () =>
      scope()
        ? `/api/v5/inference/endpoints?kg=${encodeURIComponent(scope())}`
        : "/api/v5/inference/endpoints",
    schema: InferenceEndpointsResponseSchema,
    enabled,
    staleTime: 60 * 1000,
  })
}

export function useInferenceTools() {
  return useDittoQuery({
    queryKey: "inferenceTools",
    url: "/api/v5/inference/tools",
    schema: InferenceToolsResponseSchema,
    staleTime: 60 * 1000,
  })
}

export function useInferenceEndpointKeys(endpointId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => [INFERENCE_KEYS_QUERY_KEY, endpointId()],
    url: () =>
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId())}/keys`,
    schema: InferenceAPIKeysResponseSchema,
    staleTime: 30 * 1000,
  })
}

export function useInferenceModelsSeen(endpointId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["inferenceModelsSeen", endpointId()],
    url: () =>
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId())}/models-seen`,
    schema: InferenceModelsSeenResponseSchema,
    staleTime: 15 * 1000,
  })
}

export function useInferenceSavings(endpointId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["inferenceSavings", endpointId()],
    url: () =>
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId())}/savings`,
    schema: InferenceSavingsSchema,
    staleTime: 30 * 1000,
  })
}

export function useInferenceSessions(endpointId: Accessor<string>) {
  return useDittoQuery({
    queryKey: () => ["inferenceSessions", endpointId()],
    url: () =>
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId())}/sessions`,
    schema: InferenceSessionsResponseSchema,
    staleTime: 15 * 1000,
  })
}

/**
 * The health of everything an endpoint routes to. Polled while the panel is
 * open: this is what someone looks at when a session hangs, so a verdict
 * that is a minute stale defeats the point.
 */
export function useInferenceEndpointHealth(
  endpointId: Accessor<string>,
  enabled: Accessor<boolean> = () => true
) {
  return useDittoQuery({
    enabled: () => !!endpointId() && enabled(),
    queryKey: () => ["inferenceEndpointHealth", endpointId()],
    url: () =>
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId())}/status`,
    schema: InferenceEndpointHealthSchema,
    staleTime: 15 * 1000,
    refetchInterval: 30 * 1000,
  })
}

/** An endpoint's status-webhook subscriptions. */
export function useInferenceWebhooks(
  endpointId: Accessor<string>,
  enabled: Accessor<boolean> = () => true
) {
  return useDittoQuery({
    enabled: () => !!endpointId() && enabled(),
    queryKey: () => [INFERENCE_WEBHOOKS_QUERY_KEY, endpointId()],
    url: () =>
      `/api/v5/inference/endpoints/${encodeURIComponent(endpointId())}/webhooks`,
    schema: InferenceWebhookListSchema,
    staleTime: 60 * 1000,
  })
}

export function useInferenceTraces(
  sessionId: Accessor<string>,
  enabled: Accessor<boolean> = () => true
) {
  return useDittoQuery({
    enabled: () => !!sessionId() && enabled(),
    queryKey: () => ["inferenceTraces", sessionId()],
    url: () =>
      `/api/v5/inference/sessions/${encodeURIComponent(sessionId())}/traces`,
    schema: InferenceTracesResponseSchema,
    staleTime: 15 * 1000,
  })
}

export function useCreateInferenceEndpoint() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: InferenceEndpointInput) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createInferenceEndpoint(input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create endpoint")
      }
      return result.ok
    },
    onSuccess: (endpoint) => {
      queryClient.invalidateQueries({
        queryKey: [INFERENCE_ENDPOINTS_QUERY_KEY],
      })
      queryClient.invalidateQueries({ queryKey: ["entitlements"] })
      toast.success(
        t(msg("Endpoint {{slug}} created"), { slug: endpoint.slug })
      )
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to create endpoint")))
    },
  }))
}

export function useUpdateInferenceEndpoint() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { id: string; input: InferenceEndpointInput }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await updateInferenceEndpoint(vars.id, vars.input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update endpoint")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: [INFERENCE_ENDPOINTS_QUERY_KEY],
      })
      toast.success(t(msg("Endpoint updated")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update endpoint")))
    },
  }))
}

export function useDeleteInferenceEndpoint() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { id: string; slug: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await deleteInferenceEndpoint(vars.id)
      if (result.err) throw result.err
      return vars
    },
    onSuccess: (vars) => {
      queryClient.invalidateQueries({
        queryKey: [INFERENCE_ENDPOINTS_QUERY_KEY],
      })
      queryClient.invalidateQueries({ queryKey: ["entitlements"] })
      toast.success(t(msg("Endpoint {{slug}} deleted"), { slug: vars.slug }))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to delete endpoint")))
    },
  }))
}

export function useCreateInferenceKey() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: {
      endpointId: string
      input: InferenceAPIKeyInput
    }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await createInferenceAPIKey(vars.endpointId, vars.input)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to create key")
      }
      return result.ok
    },
    onSuccess: (_key, vars) => {
      queryClient.invalidateQueries({
        queryKey: [INFERENCE_KEYS_QUERY_KEY, vars.endpointId],
      })
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to create key")))
    },
  }))
}

export function useRevokeInferenceKey() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (vars: { endpointId: string; keyId: string }) => {
      if (!user()?.uid) throw new Error("User not authenticated")
      const result = await revokeInferenceAPIKey(vars.endpointId, vars.keyId)
      if (result.err) throw result.err
      return vars
    },
    onSuccess: (vars) => {
      queryClient.invalidateQueries({
        queryKey: [INFERENCE_KEYS_QUERY_KEY, vars.endpointId],
      })
      toast.success(t(msg("Key revoked")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to revoke key")))
    },
  }))
}
