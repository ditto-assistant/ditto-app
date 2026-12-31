import { useMutation, useQueryClient } from "@tanstack/solid-query"
import type { Accessor } from "solid-js"
import { toast } from "@/lib/toast"
import {
  deleteTeleportCapsule,
  launchTeleportCloudSession,
  type TeleportCapsulePatch,
  TeleportCapsulesResponseSchema,
  TeleportCapsuleStatusResponseSchema,
  teleportCapsulesUrl,
  teleportCapsuleUrl,
  type TeleportCloudSessionInput,
  TeleportGenerationsResponseSchema,
  TeleportTargetsResponseSchema,
  teleportTargetsUrl,
  updateTeleportCapsule,
  verifyTeleportCapsule,
} from "@/api/teleport"
import { useAuth } from "@/hooks/useAuth"
import { refreshSessionsKeepingDirectoryPages } from "@/hooks/useChatAgentDirectory"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"

export const TELEPORT_CAPSULES_QUERY_KEY = "teleportCapsules"
export const TELEPORT_CAPSULE_STATUS_QUERY_KEY = "teleportCapsuleStatus"
export const TELEPORT_TARGETS_QUERY_KEY = "teleportTargets"
export const TELEPORT_GENERATIONS_QUERY_KEY = "teleportGenerations"

export function useTeleportCapsules() {
  return useDittoQuery({
    queryKey: TELEPORT_CAPSULES_QUERY_KEY,
    url: teleportCapsulesUrl,
    schema: TeleportCapsulesResponseSchema,
    staleTime: 30 * 1000,
    retry: false,
  })
}

export function useTeleportCapsuleStatus(
  capsuleId: Accessor<string>,
  options: { enabled?: Accessor<boolean> } = {}
) {
  return useDittoQuery({
    queryKey: () => [TELEPORT_CAPSULE_STATUS_QUERY_KEY, capsuleId()],
    url: () => `${teleportCapsuleUrl(capsuleId())}/status`,
    schema: TeleportCapsuleStatusResponseSchema,
    enabled: () =>
      !!capsuleId() && (options.enabled ? options.enabled() : true),
    // Mirrors settle in the background; keep the card fresh while it is open.
    refetchInterval: 15 * 1000,
    staleTime: 10 * 1000,
  })
}

export function useTeleportTargets() {
  return useDittoQuery({
    queryKey: TELEPORT_TARGETS_QUERY_KEY,
    url: teleportTargetsUrl,
    schema: TeleportTargetsResponseSchema,
    staleTime: 60 * 1000,
    retry: false,
  })
}

export function useTeleportGenerations(
  capsuleId: Accessor<string>,
  options: { enabled?: Accessor<boolean> } = {}
) {
  return useDittoQuery({
    queryKey: () => [TELEPORT_GENERATIONS_QUERY_KEY, capsuleId()],
    url: () => `${teleportCapsuleUrl(capsuleId())}/generations`,
    schema: TeleportGenerationsResponseSchema,
    enabled: () =>
      !!capsuleId() && (options.enabled ? options.enabled() : true),
    staleTime: 30 * 1000,
  })
}

function requireUser(user: () => { uid?: string } | null | undefined) {
  if (!user()?.uid) throw new Error("User not authenticated")
}

export function useUpdateTeleportCapsule() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: { id: string; patch: TeleportCapsulePatch }) => {
      requireUser(user)
      const result = await updateTeleportCapsule(input.id, input.patch)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to update capsule")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [TELEPORT_CAPSULES_QUERY_KEY] })
      toast.success(t(msg("Capsule updated")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update capsule")))
    },
  }))
}

export function useDeleteTeleportCapsule() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (id: string) => {
      requireUser(user)
      const result = await deleteTeleportCapsule(id)
      if (result.err) throw result.err
      return id
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [TELEPORT_CAPSULES_QUERY_KEY] })
      toast.success(t(msg("Capsule deleted")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to delete capsule")))
    },
  }))
}

export function useVerifyTeleportCapsule() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (id: string) => {
      requireUser(user)
      const result = await verifyTeleportCapsule(id)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to start verification")
      }
      return result.ok
    },
    onSuccess: (_status, id) => {
      queryClient.invalidateQueries({
        queryKey: [TELEPORT_CAPSULE_STATUS_QUERY_KEY, id],
      })
      queryClient.invalidateQueries({ queryKey: [TELEPORT_CAPSULES_QUERY_KEY] })
      toast.success(t(msg("Verifying every mirror…")))
      queryClient.invalidateQueries({
        queryKey: [TELEPORT_GENERATIONS_QUERY_KEY, id],
      })
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to start verification")))
    },
  }))
}

export function useLaunchTeleportCloudSession() {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return useMutation(() => ({
    mutationFn: async (input: {
      id: string
      session: TeleportCloudSessionInput
    }) => {
      requireUser(user)
      const result = await launchTeleportCloudSession(input.id, input.session)
      if (result.err || !result.ok) {
        throw result.err ?? new Error("Failed to launch the cloud session")
      }
      return result.ok
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: [TELEPORT_CAPSULES_QUERY_KEY] })
      void refreshSessionsKeepingDirectoryPages(queryClient)
      queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
      toast.success(t(msg("Cloud session starting")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to launch the cloud session")))
    },
  }))
}
