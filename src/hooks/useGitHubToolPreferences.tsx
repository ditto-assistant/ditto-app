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
  const t = useT()

  // GitHub tools are ON by default once an account is connected — `undefined`
  // means "never set", which the backend treats as enabled. Only an explicit
  // `false` disables them.
  const safeTools = useRetainedUserTools(userQuery)
  const githubTools = () => safeTools()?.githubTools ?? true
  const githubReadOnly = () => safeTools()?.githubReadOnly ?? false

  // The backend persists `tools` wholesale, so always send the full object
  // (current values + this patch) to avoid clobbering the other tool prefs.
  const fullTools = (patch: GitHubToolPatch) => {
    const t = safeTools()
    return {
      imageGeneration: t?.imageGeneration ?? true,
      googleSearch: t?.googleSearch ?? true,
      readLinks: t?.readLinks ?? true,
      githubTools: t?.githubTools ?? true,
      githubReadOnly: t?.githubReadOnly ?? false,
      // Preserve the code-mode preference: the backend stores `tools` wholesale,
      // so omitting it here would clear it when GitHub settings change.
      ...(t?.codeMode !== undefined ? { codeMode: t.codeMode } : {}),
      ...patch,
    }
  }

  const mutation = useMutation(() => ({
    scope: { id: "github-tool-preferences" },
    mutationFn: (patch: GitHubToolPatch) =>
      updateUserPreferences({ tools: fullTools(patch) }),
  }))

  const persist = async (patch: GitHubToolPatch) => {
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
      console.error("GitHub tool preference update error:", error)
      toast.error(t(msg("Couldn't save GitHub tool setting")))
    } finally {
      void queryClient.invalidateQueries({ queryKey: key })
    }
  }

  return {
    githubTools,
    githubReadOnly,
    setGitHubTools: (enabled) => persist({ githubTools: enabled }),
    setGitHubReadOnly: (enabled) => persist({ githubReadOnly: enabled }),
    isPending: () =>
      (safeTools() === undefined && userQuery.isPending) || mutation.isPending,
  }
}
