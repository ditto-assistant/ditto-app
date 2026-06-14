import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { Accessor } from "solid-js"
import type { User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { mergeUserProfileUpdate } from "@/hooks/useModelPreferences"

type GitHubToolPatch = {
  githubTools?: boolean
  githubReadOnly?: boolean
}

/**
 * Reads and updates the user's GitHub MCP tool preferences (whether the main
 * chat agent may use the official GitHub tools, and whether they are read-only).
 * Mirrors the optimistic-update + invalidate pattern used by other preference
 * hooks (see useVoicePreference).
 */
export function useGitHubToolPreferences(): {
  githubTools: Accessor<boolean>
  githubReadOnly: Accessor<boolean>
  setGitHubTools: (enabled: boolean) => void
  setGitHubReadOnly: (enabled: boolean) => void
  isPending: Accessor<boolean>
} {
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()

  const githubTools = () =>
    userQuery.data?.preferences?.tools?.githubTools ?? false
  const githubReadOnly = () =>
    userQuery.data?.preferences?.tools?.githubReadOnly ?? false

  const mutation = useMutation<
    User,
    Error,
    GitHubToolPatch,
    { previousUser: User | undefined; userId: string | undefined }
  >(() => ({
    scope: { id: "github-tool-preferences" },
    mutationFn: (patch) => updateUserPreferences({ tools: patch }),
    onMutate: async (patch) => {
      const userId = user()?.uid
      if (!userId) return { previousUser: undefined, userId }

      await queryClient.cancelQueries({ queryKey: ["user", userId] })
      const previousUser = queryClient.getQueryData<User>(["user", userId])

      queryClient.setQueryData<User>(["user", userId], (current) =>
        current
          ? {
              ...current,
              preferences: {
                ...current.preferences,
                tools: { ...current.preferences.tools, ...patch },
              },
            }
          : current
      )

      return { previousUser, userId }
    },
    onSuccess: (updatedUser, _patch, context) => {
      const userId = context?.userId
      if (!userId) return
      queryClient.setQueryData<User>(["user", userId], (currentUser) =>
        mergeUserProfileUpdate(currentUser, updatedUser)
      )
    },
    onError: (error, _patch, context) => {
      if (context?.previousUser && context.userId) {
        queryClient.setQueryData(["user", context.userId], context.previousUser)
      }
      console.error("GitHub tool preference update error:", error)
      toast.error("Couldn't save GitHub tool setting")
    },
    onSettled: (_user, _error, _patch, context) => {
      if (context?.userId) {
        queryClient.invalidateQueries({ queryKey: ["user", context.userId] })
      }
    },
  }))

  return {
    githubTools,
    githubReadOnly,
    setGitHubTools: (enabled) => mutation.mutate({ githubTools: enabled }),
    setGitHubReadOnly: (enabled) =>
      mutation.mutate({ githubReadOnly: enabled }),
    isPending: () => mutation.isPending,
  }
}
