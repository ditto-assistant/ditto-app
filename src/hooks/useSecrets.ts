import { useMutation, useQueryClient } from "@tanstack/solid-query"
import {
  AccessLogEntrySchema,
  type BindAutomationInput,
  bindAutomationSecrets,
  BrowserLoginSchema,
  deleteSecret,
  destroyVault,
  type Grant,
  GrantSchema,
  KeyringSchema,
  patchSecret,
  type PatchSecretInput,
  putBrowserLogin,
  type PutBrowserLoginInput,
  putSecret,
  type PutSecretInput,
  recoverPassphrase,
  type RecoveryKitResponse,
  reissueRecoveryKit,
  revokeGrant,
  type RevokeGrantInput,
  rotatePassphrase,
  type SecretMetadata,
  SecretMetadataSchema,
  SecretsVocabularySchema,
  setupKeyring,
  type SetupKeyringResponse,
  type UnlockInput,
  unlockSecrets,
} from "@/api/secrets"
import { vaultActionErrorMessage, vaultErrorMessage } from "@/api/secretsErrors"
import { toast } from "sonner-solid"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { z } from "zod"

/**
 * Hooks for the secrets vault.
 *
 * Every mutation here invalidates broadly rather than surgically. The vault's
 * state is cross-cutting — writing a secret can flip the keyring's
 * `unattendedAvailable` (the last standard-tier secret leaving takes the whole
 * vault sealed), and revoking a grant changes what the access log will show —
 * so a narrow invalidation leaves the UI telling the user something that is no
 * longer true about their own credentials.
 *
 * Following the repo convention, the mutation hooks own their toasts and
 * components swallow the rejection. The error toast surfaces the server's own
 * message rather than a generic one: the vault's failures are specific and
 * actionable ("incorrect secrets passphrase", "this secret is sealed", "a
 * secret of a different kind already uses that name"), and flattening them to
 * "Something went wrong" would strip exactly the part the user needs.
 *
 * The exception is the keyring itself (setup, change, recovery): there the
 * server's message is wrong for the person reading it — a mistyped recovery
 * code comes back as "incorrect secrets passphrase" — so those map status to
 * copy via vaultErrorMessage.
 */

const SECRETS_KEY = "secrets"

// --- Queries ----------------------------------------------------------------

export function useSecretsVocabulary() {
  return useDittoQuery({
    queryKey: "secretsVocabulary",
    url: "/api/v5/secrets/vocabulary",
    schema: SecretsVocabularySchema,
    // Authenticated, despite looking like static reference data: the backend
    // does NOT list /api/v5/secrets/vocabulary in its auth allowlist, so a
    // requiresAuth:false query fires before auth is ready and 401s.
    staleTime: 5 * 60 * 1000,
  })
}

export function useSecretsKeyring() {
  return useDittoQuery({
    queryKey: [SECRETS_KEY, "keyring"],
    url: "/api/v5/secrets/keyring",
    schema: KeyringSchema,
    staleTime: 30 * 1000,
  })
}

export function useSecretsList() {
  return useDittoQuery({
    queryKey: [SECRETS_KEY, "list"],
    url: "/api/v5/secrets",
    schema: z.object({ secrets: z.array(SecretMetadataSchema) }),
    staleTime: 30 * 1000,
  })
}

export function useSecretGrants() {
  return useDittoQuery({
    queryKey: [SECRETS_KEY, "grants"],
    url: "/api/v5/secrets/grants",
    schema: z.object({ grants: z.array(GrantSchema) }),
    // Grants expire on a wall clock, so a long stale time would show the user
    // an unlock that has already lapsed.
    staleTime: 10 * 1000,
  })
}

export function useSecretsAccessLog(limit = 100) {
  return useDittoQuery({
    queryKey: [SECRETS_KEY, "access-log", limit],
    url: `/api/v5/secrets/access-log?limit=${limit}`,
    schema: z.object({ entries: z.array(AccessLogEntrySchema) }),
    staleTime: 15 * 1000,
  })
}

export function useBrowserLogins() {
  return useDittoQuery({
    queryKey: [SECRETS_KEY, "logins"],
    url: "/api/v5/secrets/logins",
    schema: z.object({ logins: z.array(BrowserLoginSchema) }),
    staleTime: 30 * 1000,
  })
}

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
      toast.error(vaultErrorMessage(error, "setup", t)),
  }))
}

export function useRotatePassphrase() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<
    { status: string },
    Error,
    { currentPassphrase: string; newPassphrase: string }
  >(() => ({
    mutationFn: async ({ currentPassphrase, newPassphrase }) => {
      const result = await rotatePassphrase(currentPassphrase, newPassphrase)
      if (result.err) throw result.err
      return result.ok
    },
    // A rotation revokes every live grant server-side, so the grants list on
    // screen is stale the instant this returns.
    onSuccess: () => {
      invalidate()
      toast.success(
        t(msg("Passphrase changed. Every active unlock was revoked."))
      )
    },
    onError: (error: Error) =>
      toast.error(vaultErrorMessage(error, "rotate", t)),
  }))
}

export function useRecoverPassphrase() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<
    { status: string },
    Error,
    { recoveryCode: string; newPassphrase: string }
  >(() => ({
    mutationFn: async ({ recoveryCode, newPassphrase }) => {
      const result = await recoverPassphrase(recoveryCode, newPassphrase)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      // The backend keeps the recovery wrapping on use, so the kit the user
      // just typed from still works. RotatePassphraseDialog follows this with
      // the offer to replace it; the toast only confirms the reset.
      toast.success(
        t(
          msg(
            "Passphrase reset. Your recovery kit still works until you replace it."
          )
        )
      )
    },
    onError: (error: Error) =>
      toast.error(vaultErrorMessage(error, "recover", t)),
  }))
}

/**
 * Replace the recovery kit. The old code stops working when this resolves, and
 * the new one exists only in the returned value — the caller must show it.
 * No success toast: the next screen IS the confirmation, and a toast saying
 * "done" over a code the user has not saved yet invites them to look away.
 */
export function useReissueRecoveryKit() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<RecoveryKitResponse, Error, string>(() => ({
    mutationFn: async (currentPassphrase) => {
      const result = await reissueRecoveryKit(currentPassphrase)
      if (result.err) throw result.err
      return result.ok
    },
    // The access log gained a row; nothing else about the vault changed.
    onSuccess: () => invalidate(),
    onError: (error: Error) =>
      toast.error(vaultErrorMessage(error, "reissue", t)),
  }))
}

export function useDestroyVault() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<{ status: string }, Error, string>(() => ({
    mutationFn: async (passphrase) => {
      const result = await destroyVault(passphrase)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Vault destroyed")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't destroy the vault")))
      ),
  }))
}

// --- Secret mutations -------------------------------------------------------

export function usePutSecret() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<SecretMetadata, Error, PutSecretInput>(() => ({
    mutationFn: async (input) => {
      const result = await putSecret(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Secret saved")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't save that secret")))
      ),
  }))
}

export function usePatchSecret() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<SecretMetadata, Error, PatchSecretInput>(() => ({
    mutationFn: async (input) => {
      const result = await patchSecret(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Secret updated")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't update that secret")))
      ),
  }))
}

export function useDeleteSecret() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<
    { status: string },
    Error,
    { name: string; passphrase: string; scope?: string }
  >(() => ({
    mutationFn: async ({ name, passphrase, scope }) => {
      const result = await deleteSecret(name, passphrase, scope)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Secret deleted")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't delete that secret")))
      ),
  }))
}

// --- Gate mutations ---------------------------------------------------------

export function useUnlockSecrets() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<Grant, Error, UnlockInput>(() => ({
    mutationFn: async (input) => {
      const result = await unlockSecrets(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Unlocked")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't unlock")))
      ),
  }))
}

export function useRevokeGrant() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<{ status: string }, Error, RevokeGrantInput>(() => ({
    mutationFn: async (input) => {
      const result = await revokeGrant(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Unlock revoked")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't revoke that unlock")))
      ),
  }))
}

// --- Browser logins ---------------------------------------------------------

export function usePutBrowserLogin() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<
    z.infer<typeof BrowserLoginSchema>,
    Error,
    PutBrowserLoginInput
  >(() => ({
    mutationFn: async (input) => {
      const result = await putBrowserLogin(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Login saved")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't save that login")))
      ),
  }))
}

// --- Automations ------------------------------------------------------------

export function useBindAutomationSecrets() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<Grant, Error, BindAutomationInput>(() => ({
    mutationFn: async (input) => {
      const result = await bindAutomationSecrets(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Automation authorized")))
    },
    onError: (error: Error) =>
      toast.error(
        vaultActionErrorMessage(error, t) ??
          (error.message || t(msg("Couldn't authorize that automation")))
      ),
  }))
}
