import { useMutation, useQueryClient } from "@tanstack/solid-query"
import { setupKeyring, type SetupKeyringResponse } from "@/api/secrets"
import { toast } from "sonner-solid"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"

/**
 * Hooks for the secrets vault.
 *
 * A SUBSET of `v2`'s src/hooks/useSecrets.ts — vault setup only, which is what
 * memory encryption needs before a graph can be enrolled. Names and behaviour
 * match `v2`; grow this file by copying from there.
 *
 * Every mutation invalidates broadly rather than surgically. The vault's state
 * is cross-cutting, so a narrow invalidation leaves the UI telling the user
 * something that is no longer true about their own credentials.
 *
 * Following the repo convention, the mutation hooks own their toasts and
 * components swallow the rejection.
 */

const SECRETS_KEY = "secrets"

// --- Invalidation -----------------------------------------------------------

function useInvalidateSecrets() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return () => {
    queryClient.invalidateQueries({ queryKey: [SECRETS_KEY] })
    const userId = user()?.uid
    if (userId) {
      queryClient.invalidateQueries({ queryKey: [SECRETS_KEY, userId] })
    }
  }
}

// --- Keyring mutations ------------------------------------------------------

export function useSetupVault() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<SetupKeyringResponse, Error, string>(() => ({
    mutationFn: async (passphrase) => {
      const result = await setupKeyring(passphrase)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Secrets vault created")))
    },
    onError: (error: Error) =>
      toast.error(error.message || t(msg("Couldn't create your vault"))),
  }))
}
