import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "sonner-solid"
import { Accessor } from "solid-js"
import type { User } from "@/api/getUser"
import { updateUserPreferences } from "@/api/userPreferences"
import { useAuth } from "@/hooks/useAuth"
import { useUser } from "@/hooks/useUser"
import { useRetainedUserTools } from "@/hooks/useRetainedUserTools"
import { msg, useT } from "@/i18n"
import { mergeUserProfileUpdate } from "@/hooks/useModelPreferences"

type CodeModePatch = {
  codeMode?: boolean
}

/**
 * Reads and updates the user's Code Mode preference. When on, the chat agent is
 * forced into Code Mode (the model discovers tools with search_tools and calls
 * them by writing JavaScript via run_code, instead of being handed every tool's
 * schema). When unset, the backend auto-switches above a tool-count threshold.
 *
 * Mirrors useGitHubToolPreferences: optimistic update + invalidate, and sends
 * the full `tools` object (the backend persists it wholesale) so other tool
 * preferences are preserved.
 */
export function useCodeModePreference(): {
  codeMode: Accessor<boolean>
  setCodeMode: (enabled: boolean) => void
  isPending: Accessor<boolean>
} {
  const { user } = useAuth()
  const userQuery = useUser()
  const queryClient = useQueryClient()
  const t = useT()

  const safeTools = useRetainedUserTools(userQuery)
  // Default off in the UI. An explicit value (true/false) reflects the user's
  // choice; undefined ("never set") displays as off.
  const codeMode = () => safeTools()?.codeMode ?? false

  // The backend persists `tools` wholesale, so send the full object (current
  // values + this patch) to avoid clobbering the other tool preferences.
  const fullTools = (patch: CodeModePatch) => {
    const t = safeTools()
    return {
      // Preserve provider-specific and future tool preferences the current app
      // version does not know about yet.
      ...t,
      imageGeneration: t?.imageGeneration ?? true,
      googleSearch: t?.googleSearch ?? true,
      readLinks: t?.readLinks ?? true,
      githubTools: t?.githubTools ?? true,
      githubReadOnly: t?.githubReadOnly ?? false,
      ...patch,
    }
  }

  const mutation = useMutation<
    User,
    Error,
    CodeModePatch,
    { previousUser: User | undefined; userId: string | undefined }
  >(() => ({
    scope: { id: "code-mode-preference" },
    mutationFn: (patch) => updateUserPreferences({ tools: fullTools(patch) }),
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
      console.error("Code Mode preference update error:", error)
      toast.error(t(msg("Couldn't save Code Mode setting")))
    },
    onSettled: (_user, _error, _patch, context) => {
      if (context?.userId) {
        queryClient.invalidateQueries({ queryKey: ["user", context.userId] })
      }
    },
  }))

  return {
    codeMode,
    setCodeMode: (enabled) => mutation.mutate({ codeMode: enabled }),
    isPending: () =>
      (safeTools() === undefined && userQuery.isPending) || mutation.isPending,
  }
}
