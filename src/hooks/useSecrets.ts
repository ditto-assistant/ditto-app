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
  type Keyring,
  KeyringSchema,
  patchSecret,
  type PatchSecretInput,
  putBrowserLogin,
  type PutBrowserLoginInput,
  putSecret,
  type PutSecretInput,
  recoverPassphrase,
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
import { toast } from "sonner-solid"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorStatus } from "@/types/errors"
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
      toast.error(error.message || t(msg("Couldn't create your vault"))),
  }))
}

export function useRotatePassphrase() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<
    Keyring,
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
      toast.error(error.message || t(msg("Couldn't change your passphrase"))),
  }))
}

export function useRecoverPassphrase() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useMutation<
    Keyring,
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
      toast.success(t(msg("Passphrase reset")))
    },
    onError: (error: Error) =>
      toast.error(error.message || t(msg("Couldn't reset your passphrase"))),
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
      toast.error(error.message || t(msg("Couldn't destroy the vault"))),
  }))
}

// --- Secret mutations -------------------------------------------------------

/**
 * A rejected secret write is the one vault failure that does NOT belong in a
 * toast.
 *
 * The other failures name themselves ("incorrect secrets passphrase", "this
 * secret is sealed"), but a 400 from this endpoint arrives as "invalid secrets
 * request" and nothing else: the validator's message goes to the backend's log,
 * not the response body. Only the form knows which field it was about, so the
 * form renders it there, and a toast alongside would repeat it in the vaguer of
 * the two places.
 */
function isValidationRejection(error: Error): boolean {
  return getErrorStatus(error) === 400
}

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
    onError: (error: Error) => {
      if (isValidationRejection(error)) return
      toast.error(error.message || t(msg("Couldn't save that secret")))
    },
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
    onError: (error: Error) => {
      if (isValidationRejection(error)) return
      toast.error(error.message || t(msg("Couldn't update that secret")))
    },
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
      toast.error(error.message || t(msg("Couldn't delete that secret"))),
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
      toast.error(error.message || t(msg("Couldn't unlock"))),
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
      toast.error(error.message || t(msg("Couldn't revoke that unlock"))),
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
      toast.error(error.message || t(msg("Couldn't save that login"))),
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
        error.message || t(msg("Couldn't authorize that automation"))
      ),
  }))
}
