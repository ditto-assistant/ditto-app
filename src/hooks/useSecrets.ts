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
  type RecoverPassphraseResponse,
  reissueRecoveryKit,
  type ReissueRecoveryKitResponse,
  revokeGrant,
  type RevokeGrantInput,
  rotatePassphrase,
  type RotatePassphraseResponse,
  type SecretMetadata,
  SecretMetadataSchema,
  SecretsVocabularySchema,
  setupKeyring,
  type SetupKeyringResponse,
  setupKeyringWithWallet,
  type SetupWalletKeyringInput,
  type UnlockInput,
  unlockSecrets,
  type VerifyWalletUnlockResponse,
  verifyWalletVaultUnlock,
  type WalletUnlockProof,
} from "@/api/secrets"
import { toast } from "@/lib/toast"
import { useAuth } from "@/hooks/useAuth"
import { msg, useT } from "@/i18n"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { useSecretMutation } from "@/lib/useSecretMutation"
import { notifyError } from "@/lib/errors"
import { getErrorCode } from "@/types/errors"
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
 * components swallow the rejection, except saving a secret: put and patch
 * fail inside a modal dialog, which shows the failure itself. The remaining
 * hooks' error toasts surface the server's own message rather than a generic
 * one: the vault's failures are specific and actionable ("incorrect secrets
 * passphrase", "this secret is sealed"), and flattening them to "Something
 * went wrong" would strip exactly the part the user needs.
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

export function useInvalidateSecrets() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  return () => {
    const pending: Promise<void>[] = [
      queryClient.invalidateQueries({ queryKey: [SECRETS_KEY] }),
    ]
    const userId = user()?.uid
    if (userId) {
      pending.push(
        queryClient.invalidateQueries({ queryKey: [SECRETS_KEY, userId] })
      )
    }
    return Promise.all(pending).then(() => undefined)
  }
}

// --- Keyring mutations ------------------------------------------------------

export function useSetupVault() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<SetupKeyringResponse, Error, string>(() => ({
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

export function useSetupVaultWithWallet() {
  const t = useT()
  const queryClient = useQueryClient()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<
    SetupKeyringResponse,
    Error,
    SetupWalletKeyringInput
  >(() => ({
    mutationFn: async (input) => {
      const result = await setupKeyringWithWallet(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      void queryClient.invalidateQueries({ queryKey: ["graphEncryption"] })
      toast.success(t(msg("TAO wallet vault created")))
    },
  }))
}

export class WalletUnlockIncompleteError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "WalletUnlockIncompleteError"
  }
}

export function useVerifyWalletVaultUnlock() {
  const t = useT()
  return useSecretMutation<
    VerifyWalletUnlockResponse,
    Error,
    WalletUnlockProof
  >(() => ({
    mutationFn: async (walletProof) => {
      const result = await verifyWalletVaultUnlock(walletProof)
      if (result.err) throw result.err
      if (!result.ok.unlocked || !result.ok.graphKeyOpened) {
        throw new WalletUnlockIncompleteError(
          t(
            msg(
              "Wallet signature verified, but Ditto couldn't unlock your encrypted memories. Try again or use your recovery kit."
            )
          )
        )
      }
      return result.ok
    },
    onSuccess: () => {
      toast.success(t(msg("TAO wallet unlock verified")))
    },
  }))
}

export function useRotatePassphrase() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<
    RotatePassphraseResponse,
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
      notifyError(error, t, {
        operation: t(msg("Couldn't change your passphrase")),
        where: "Secrets › change passphrase",
      }),
  }))
}

export function useRecoverPassphrase() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<
    RecoverPassphraseResponse,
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
      notifyError(error, t, {
        operation: t(msg("Couldn't reset your passphrase")),
        where: "Secrets › recover passphrase",
      }),
  }))
}

export function useReissueRecoveryKit() {
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<
    ReissueRecoveryKitResponse,
    Error,
    string | { walletProof: WalletUnlockProof }
  >(() => ({
    mutationFn: async (auth) => {
      const result = await reissueRecoveryKit(auth)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => invalidate(),
    // No error toast: callers render failures inline inside the open modal
    // dialog (DITTO-2321).
  }))
}

export function useDestroyVault() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<
    { status: string },
    Error,
    string | { walletProof: WalletUnlockProof }
  >(() => ({
    mutationFn: async (auth) => {
      const result = await destroyVault(auth)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Vault destroyed")))
    },
    onError: (error: Error) => {
      // The dialog explains these policy refusals without requesting another passphrase.
      const code = getErrorCode(error)
      if (
        code === "vault_has_encrypted_graphs" ||
        code === "vault_has_retained_traffic"
      )
        return
      notifyError(error, t, {
        operation: t(msg("Couldn't destroy the vault")),
        where: "Secrets › destroy vault",
      })
    },
  }))
}

// --- Secret mutations -------------------------------------------------------

export function usePutSecret() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<SecretMetadata, Error, PutSecretInput>(() => ({
    mutationFn: async (input) => {
      const result = await putSecret(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Secret saved")))
    },
    // No error toast: SecretFormDialog, the only caller, shows the failure
    // inline. A toast lands in the notification drawer, which the open modal
    // makes unreachable, so it read as "nothing happened" (DITTO-2321).
  }))
}

export function usePatchSecret() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<SecretMetadata, Error, PatchSecretInput>(() => ({
    mutationFn: async (input) => {
      const result = await patchSecret(input)
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Secret updated")))
    },
    // No error toast: SecretFormDialog shows the failure inline (DITTO-2321).
  }))
}

export function useDeleteSecret() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<
    { status: string },
    Error,
    {
      name: string
      passphrase?: string
      walletProof?: WalletUnlockProof
      scope?: string
    }
  >(() => ({
    mutationFn: async ({ name, passphrase, walletProof, scope }) => {
      const result = await deleteSecret(
        name,
        walletProof ? { walletProof } : (passphrase ?? ""),
        scope
      )
      if (result.err) throw result.err
      return result.ok
    },
    onSuccess: () => {
      invalidate()
      toast.success(t(msg("Secret deleted")))
    },
    onError: (error: Error) =>
      notifyError(error, t, {
        operation: t(msg("Couldn't delete that secret")),
        where: "Secrets › delete",
      }),
  }))
}

// --- Gate mutations ---------------------------------------------------------

export function useUnlockSecrets() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<Grant, Error, UnlockInput>(() => ({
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
  return useSecretMutation<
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
    // No error toast: SaveBrowserLoginDialog, the only caller, shows the
    // failure inline. A toast lands in the drawer the modal makes unreachable.
  }))
}

// --- Automations ------------------------------------------------------------

export function useBindAutomationSecrets() {
  const t = useT()
  const invalidate = useInvalidateSecrets()
  return useSecretMutation<Grant, Error, BindAutomationInput>(() => ({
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
