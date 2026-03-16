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
import { useDittoQuery } from "@/lib/useDittoQuery"

/**
 * Fetch the user's Google Workspace connection status and settings.
 */
export function useGoogleStatus() {
  return useDittoQuery({
    queryKey: "google-status",
    url: (userId) => `/api/v4/users/${userId}/google/status`,
    schema: GoogleStatusSchema,
    fallback: {
      isConnected: false,
      gmailEnabled: false,
      calendarEnabled: false,
      docsEnabled: false,
      sheetsEnabled: false,
      driveEnabled: false,
      homeEnabled: false,
      gcpProjectId: null,
      activeAccountId: null,
      accounts: [],
    },
    staleTime: 30_000,
  })
}

/**
 * Mutation to update Google service toggles.
 */
export function useUpdateGoogleSettings() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  return createMutation(() => ({
    mutationFn: (settings: GoogleSettingsUpdate) => {
      const uid = user()?.uid
      if (!uid) throw new Error("Not authenticated")
      return updateGoogleSettings(uid, settings)
    },
    onSuccess: () => {
      const uid = user()?.uid
      if (uid) {
        queryClient.invalidateQueries({ queryKey: ["google-status", uid] })
      }
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update settings")
    },
  }))
}

/**
 * Mutation to disconnect a Google account.
 */
export function useDisconnectGoogleAccount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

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
      toast.success("Google account disconnected")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to disconnect account")
    },
  }))
}

/**
 * Mutation to update Google account metadata such as nickname.
 */
export function useUpdateGoogleAccount() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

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
      toast.success("Google account updated")
    },
    onError: (error: Error) => {
      toast.error(error.message || "Failed to update Google account")
    },
  }))
}
