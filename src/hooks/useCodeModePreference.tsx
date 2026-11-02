import { optimisticMutate } from "@/lib/optimisticMutate"
import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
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

  const mutation = useMutation(() => ({
    scope: { id: "code-mode-preference" },
    mutationFn: (patch: CodeModePatch) =>
      updateUserPreferences({ tools: fullTools(patch) }),
  }))

  const persist = async (patch: CodeModePatch) => {
    const userId = user()?.uid
    if (!userId) return
    const key = ["user", userId]
    await queryClient.cancelQueries({ queryKey: key })
    try {
      const updatedUser = await optimisticMutate(
        () => {
          const previousUser = queryClient.getQueryData<User>(key)
          queryClient.setQueryData<User>(key, (current) =>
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
          return () => {
            queryClient.setQueryData(key, previousUser)
          }
        },
        () => mutation.mutate(patch)
      )
      queryClient.setQueryData<User>(key, (current) =>
        mergeUserProfileUpdate(current, updatedUser)
      )
    } catch (error) {
      console.error("Code Mode preference update error:", error)
      toast.error(t(msg("Couldn't save Code Mode setting")))
    } finally {
      void queryClient.invalidateQueries({ queryKey: key })
    }
  }

  return {
    codeMode,
    setCodeMode: (enabled) => persist({ codeMode: enabled }),
    isPending: () =>
      (safeTools() === undefined && userQuery.isPending) || mutation.isPending,
  }
}
