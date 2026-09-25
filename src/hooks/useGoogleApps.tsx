import { createMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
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

const disconnectedGoogleStatus = {
  isConnected: false,
  gmailEnabled: false,
  calendarEnabled: false,
  docsEnabled: false,
  sheetsEnabled: false,
  driveEnabled: false,
  gcpProjectId: null,
  accounts: [],
}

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
    fallback: disconnectedGoogleStatus,
    placeholderData: disconnectedGoogleStatus,
    enabled: options.enabled,
    staleTime: 0,
  })
}

/**
 * Mutation to update Google service toggles.
 */
export function useUpdateGoogleSettings() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()

  return createMutation(() => ({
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

  return createMutation(() => ({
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
    onError: (error: Error) => {
      toast.error(error.message || t(msg("Failed to disconnect account")))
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

  return createMutation(() => ({
    mutationFn: async (accountIds: string[]) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")

      const results = await Promise.allSettled(
        accountIds.map((accountId) => disconnectGoogleAccount(uid, accountId))
      )
      return {
        uid,
        total: results.length,
        disconnected: results.filter((result) => result.status === "fulfilled")
          .length,
      }
    },
    onSuccess: ({ uid, total, disconnected }) => {
      void queryClient.invalidateQueries({
        queryKey: ["google-status", uid],
      })

      if (disconnected === total) {
        toast.success(t(msg("Old Google Workspace connections disconnected")))
        return
      }
      if (disconnected === 0) {
        toast.error(
          t(msg("Couldn't disconnect your old Google Workspace connections"))
        )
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
    onError: (error: Error) => {
      toast.error(
        error.message ||
          t(msg("Couldn't disconnect your old Google Workspace connections"))
      )
    },
  }))
}

/**
 * Mutation to update Google account metadata such as nickname.
 */
export function useUpdateGoogleAccount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const t = useT()

  return createMutation(() => ({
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
