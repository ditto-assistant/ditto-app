import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
import { notifyError } from "@/lib/errors"
import {
  disconnectGoogleAccount,
  GoogleAccountUpdate,
  GoogleSettingsUpdate,
  GoogleStatusSchema,
  updateGoogleAccount,
  updateGoogleSettings,
} from "@/api/apps"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import type { Accessor } from "solid-js"

/**
 * Fetch the user's Google Workspace connection status and settings.
 */
export function useGoogleStatus(
  options: {
    enabled?: boolean | Accessor<boolean>
  } = {}
) {
  return useDittoQuery({
    queryKey: "google-status",
    url: (userId) => `/api/v4/users/${userId}/google/status`,
    schema: GoogleStatusSchema,
    // Failure is not evidence of disconnection. Every observer shares this
    // query key, so all must preserve the same authoritative error contract.
    enabled: options.enabled,
    staleTime: 0,
    retry: false,
  })
}

/**
 * Mutation to update Google service toggles.
 */
export function useUpdateGoogleSettings() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()

  return useMutation(() => ({
    mutationFn: async (settings: GoogleSettingsUpdate) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")
      const status = await updateGoogleSettings(uid, settings)
      return { status, uid }
    },
    onSuccess: ({ status, uid }) => {
      queryClient.setQueryData(["google-status", uid], status)
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update settings")))
    },
  }))
}

/**
 * Mutation to disconnect a Google account.
 */
export function useDisconnectGoogleAccount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()

  return useMutation(() => ({
    mutationFn: (accountId: string) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")
      return disconnectGoogleAccount(uid, accountId)
    },
    onSuccess: () => {
      const uid = user()?.uid
      if (uid) {
        queryClient.invalidateQueries({ queryKey: ["google-status", uid] })
      }
      toast.success(t(msg("Google account disconnected")))
    },
    // The copy comes from the error's code and carries its reference; the
    // raw response body never reaches the person (DITTO-2816).
    onError: (error: Error, accountId: string) => {
      notifyError(error, t, {
        operation: t(msg("Couldn't disconnect {{name}}"), { name: "Google" }),
        where: "Apps › Disconnect",
        id: `google-disconnect:${accountId}`,
      })
    },
  }))
}

/**
 * Disconnect every legacy Google Workspace account after the user has moved
 * to the corresponding Composio apps. Each account still goes through the
 * existing owner-scoped disconnect endpoint; partial failures are surfaced
 * without hiding accounts that were successfully disconnected.
 */
export function useDisconnectAllGoogleAccounts() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()
  // Same contract as a single disconnect: the first refusal's reference, never
  // its raw response body (DITTO-2816).
  const notifyDisconnectAllFailed = (error: unknown) =>
    notifyError(error, t, {
      operation: t(
        msg("Couldn't disconnect your old Google Workspace connections")
      ),
      where: "Apps › Disconnect",
      id: "google-disconnect-all",
    })

  return useMutation(() => ({
    mutationFn: async (accountIds: string[]) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")

      const results = await Promise.allSettled(
        accountIds.map((accountId) => disconnectGoogleAccount(uid, accountId))
      )
      const firstFailure = results.find(
        (result): result is PromiseRejectedResult =>
          result.status === "rejected"
      )
      return {
        uid,
        total: results.length,
        disconnected: results.filter((result) => result.status === "fulfilled")
          .length,
        error: firstFailure?.reason as unknown,
      }
    },
    onSuccess: ({ uid, total, disconnected, error }) => {
      void queryClient.invalidateQueries({
        queryKey: ["google-status", uid],
      })

      if (disconnected === total) {
        toast.success(t(msg("Old Google Workspace connections disconnected")))
        return
      }
      if (disconnected === 0) {
        notifyDisconnectAllFailed(error)
        return
      }
      toast.warning(
        t(
          msg(
            "Disconnected {{disconnected}} of {{total}} old Google Workspace connections. Try again for the remaining accounts."
          ),
          { disconnected, total }
        )
      )
    },
    onError: (error: Error) => notifyDisconnectAllFailed(error),
  }))
}

/**
 * Mutation to update Google account metadata such as nickname.
 */
export function useUpdateGoogleAccount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()

  return useMutation(() => ({
    mutationFn: ({
      accountId,
      update,
    }: {
      accountId: string
      update: GoogleAccountUpdate
    }) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")
      return updateGoogleAccount(uid, accountId, update)
    },
    onSuccess: () => {
      const uid = user()?.uid
      if (uid) {
        queryClient.invalidateQueries({ queryKey: ["google-status", uid] })
      }
      toast.success(t(msg("Google account updated")))
    },
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to update Google account")))
    },
  }))
}
