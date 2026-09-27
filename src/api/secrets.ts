import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Client for the per-user secrets vault (backend
 * docs/roadmap/2026-08-per-user-secrets.md).
 *
 * Two rules shape this whole module, and both come from the backend's design
 * rather than from preference:
 *
 * 1. No endpoint here ever returns a secret VALUE. The only projection of a
 *    value that may cross the wire is `valueHint` ("AIza…9f2c"). If you find
 *    yourself adding a field that could hold plaintext, something is wrong.
 * 2. Anything that reads or writes ciphertext takes the passphrase in the
 *    request body. There is no ambient unlocked state on the HTTP surface, so
 *    a stolen session token alone cannot plant or read a credential. The
 *    passphrase is passed per-call and never persisted client-side.
 */

// --- Vocabulary -------------------------------------------------------------

export const SecretsVocabularySchema = z.object({
  surfaces: z.array(z.string()),
  tiers: z.array(z.string()),
  accessModes: z.array(z.string()),
})
export type SecretsVocabulary = z.infer<typeof SecretsVocabularySchema>

/**
 * The server's own vocabulary for surfaces/tiers/modes.
 *
 * Fetched rather than hardcoded on purpose: a client-side list drifts the
 * moment the backend adds a surface, and a secret scoped to a surface the
 * picker does not know about becomes uneditable.
 *
 * Requires auth. It reads like public reference data, but the backend keeps it
 * behind the same Firebase middleware as the rest of /api/v5.
 */
export function getSecretsVocabulary(): Promise<Result<SecretsVocabulary>> {
  return fetchDittoAPI("/api/v5/secrets/vocabulary", SecretsVocabularySchema)
}

// --- Keyring ----------------------------------------------------------------

export const KeyringSchema = z.object({
  configured: z.boolean(),
  /** False when the vault is sealed: no server wrapping, so no 3am workflow. */
  unattendedAvailable: z.boolean(),
  rotatedAt: z.string().optional().nullable(),
  envTag: z.string().optional(),
})
export type Keyring = z.infer<typeof KeyringSchema>

export const SetupKeyringResponseSchema = z.object({
  recoveryCode: z.string(),
  keyring: KeyringSchema,
})
export type SetupKeyringResponse = z.infer<typeof SetupKeyringResponseSchema>

/** The bare `{"status": …}` acknowledgement several keyring routes answer. */
export const StatusSchema = z.object({ status: z.string() })

export function getKeyring(): Promise<Result<Keyring>> {
  return fetchDittoAPI("/api/v5/secrets/keyring", KeyringSchema)
}

/**
 * First-time vault setup. The returned recovery code is shown EXACTLY once and
 * is unrecoverable after the response is discarded, so the caller must put it
 * in front of the user before navigating away.
 */
export function setupKeyring(
  passphrase: string
): Promise<Result<SetupKeyringResponse>> {
  return fetchDittoAPI("/api/v5/secrets/keyring", SetupKeyringResponseSchema, {
    method: "POST",
    body: { passphrase },
  })
}

/**
 * Change and recovery answer `{"status":"rotated"|"recovered"}`, not a
 * keyring. They were parsed with KeyringSchema, which requires `configured`,
 * so every SUCCESSFUL change or recovery failed validation client-side and was
 * reported as a failure — the locked-out user who had just reset their
 * passphrase was told it had not worked, and the dialog stayed open.
 */
export function rotatePassphrase(
  currentPassphrase: string,
  newPassphrase: string
): Promise<Result<{ status: string }>> {
  return fetchDittoAPI("/api/v5/secrets/keyring/rotate", StatusSchema, {
    method: "POST",
    body: { currentPassphrase, newPassphrase },
  })
}

export function recoverPassphrase(
  recoveryCode: string,
  newPassphrase: string
): Promise<Result<{ status: string }>> {
  return fetchDittoAPI("/api/v5/secrets/keyring/recover", StatusSchema, {
    method: "POST",
    body: { recoveryCode, newPassphrase },
  })
}

export const RecoveryKitResponseSchema = z.object({
  recoveryCode: z.string(),
  issuedAt: z.string(),
})
export type RecoveryKitResponse = z.infer<typeof RecoveryKitResponseSchema>

/**
 * Issue a new recovery kit, authorised by the CURRENT passphrase. The code it
 * replaces stops working the moment this succeeds, and the new one is shown
 * exactly once — the caller must put it in front of the user before anything
 * else, exactly like setup.
 */
export function reissueRecoveryKit(
  currentPassphrase: string
): Promise<Result<RecoveryKitResponse>> {
  return fetchDittoAPI(
    "/api/v5/secrets/keyring/recovery-kit",
    RecoveryKitResponseSchema,
    { method: "POST", body: { currentPassphrase } }
  )
}

/** Irreversible: deletes the keyring and every secret under it. */
export function destroyVault(
  passphrase: string
): Promise<Result<{ status: string }>> {
  return fetchDittoAPI("/api/v5/secrets/keyring", StatusSchema, {
    method: "DELETE",
    body: { passphrase },
  })
}

// --- Secrets ----------------------------------------------------------------

export const SecretMetadataSchema = z.object({
  scope: z.string(),
  name: z.string(),
  description: z.string().optional(),
  /** The ONLY projection of a value that may reach the client. */
  valueHint: z.string().optional(),
  tier: z.string(),
  kind: z.string(),
  accessMode: z.string(),
  allowedHosts: z.array(z.string()),
  allowedSurfaces: z.array(z.string()),
  createdAt: z.string(),
  updatedAt: z.string(),
  lastUsedAt: z.string().optional().nullable(),
})
export type SecretMetadata = z.infer<typeof SecretMetadataSchema>

const SecretsListSchema = z.object({ secrets: z.array(SecretMetadataSchema) })

export function listSecrets(
  scope?: string
): Promise<Result<{ secrets: SecretMetadata[] }>> {
  const url =
    scope === undefined
      ? "/api/v5/secrets"
      : `/api/v5/secrets?scope=${encodeURIComponent(scope)}`
  return fetchDittoAPI(url, SecretsListSchema)
}

export interface PutSecretInput {
  passphrase: string
  name: string
  value: string
  scope?: string
  description?: string
  tier?: string
  accessMode?: string
  allowedHosts?: string[]
  allowedSurfaces?: string[]
}

/**
 * Create or replace a secret. Re-submitting an existing name rotates the value
 * in place and preserves the row id, so a grant naming this secret keeps
 * working across a rotation.
 */
export function putSecret(
  input: PutSecretInput
): Promise<Result<SecretMetadata>> {
  return fetchDittoAPI("/api/v5/secrets", SecretMetadataSchema, {
    method: "PUT",
    body: input,
  })
}

export interface PatchSecretInput {
  name: string
  scope?: string
  description?: string
  accessMode?: string
  allowedHosts?: string[]
  allowedSurfaces?: string[]
  /**
   * Required only when the edit WIDENS access — adding a host or surface, or
   * loosening the access mode. Tightening never needs it, which is the point:
   * the safe action stays the cheap one.
   */
  passphrase?: string
}

export function patchSecret(
  input: PatchSecretInput
): Promise<Result<SecretMetadata>> {
  return fetchDittoAPI("/api/v5/secrets", SecretMetadataSchema, {
    method: "PATCH",
    body: input,
  })
}

/** Irreversible — the ciphertext is gone. Gated on the passphrase for that reason. */
export function deleteSecret(
  name: string,
  passphrase: string,
  scope?: string
): Promise<Result<{ status: string }>> {
  return fetchDittoAPI("/api/v5/secrets", StatusSchema, {
    method: "DELETE",
    body: { name, passphrase, scope },
  })
}

// --- Sudo gate: grants ------------------------------------------------------

export const GrantSchema = z.object({
  id: z.string(),
  sessionKind: z.string(),
  sessionId: z.string(),
  scope: z.string().optional(),
  grantedAt: z.string(),
  expiresAt: z.string(),
  names: z.array(z.string()),
  /** Lives in process memory; will not survive a backend restart. */
  sealed: z.boolean(),
})
export type Grant = z.infer<typeof GrantSchema>

const GrantsListSchema = z.object({ grants: z.array(GrantSchema) })

export interface UnlockInput {
  sessionKind: string
  sessionId: string
  passphrase: string
  scope?: string
  /** Empty means every secret in the scope — the deliberate "unlock all". */
  names?: string[]
  ttlSeconds?: number
}

export function unlockSecrets(input: UnlockInput): Promise<Result<Grant>> {
  return fetchDittoAPI("/api/v5/secrets/unlock", GrantSchema, {
    method: "POST",
    body: input,
  })
}

export function listGrants(): Promise<Result<{ grants: Grant[] }>> {
  return fetchDittoAPI("/api/v5/secrets/grants", GrantsListSchema)
}

export type RevokeGrantInput =
  | { grantId: string }
  | { sessionKind: string; sessionId: string }
  | { all: true }

export function revokeGrant(
  input: RevokeGrantInput
): Promise<Result<{ status: string }>> {
  return fetchDittoAPI("/api/v5/secrets/grants", StatusSchema, {
    method: "DELETE",
    body: input,
  })
}

// --- Access log -------------------------------------------------------------

export const AccessLogEntrySchema = z.object({
  at: z.string(),
  secretName: z.string(),
  surface: z.string(),
  sessionKind: z.string().optional(),
  targetHost: z.string().optional(),
  outcome: z.string(),
})
export type AccessLogEntry = z.infer<typeof AccessLogEntrySchema>

const AccessLogSchema = z.object({ entries: z.array(AccessLogEntrySchema) })

/**
 * The denials are the interesting rows: a `denied_host` entry is the only
 * visible trace of a prompt-injected agent trying to send a credential
 * somewhere it should not go.
 */
export function listAccessLog(
  limit = 100
): Promise<Result<{ entries: AccessLogEntry[] }>> {
  return fetchDittoAPI(
    `/api/v5/secrets/access-log?limit=${limit}`,
    AccessLogSchema
  )
}

// --- Browser logins ---------------------------------------------------------

export const BrowserLoginSchema = z.object({
  name: z.string(),
  scope: z.string().optional(),
  description: z.string().optional(),
  /** Redacted: "al***@example.com". The real username never reaches a client. */
  usernameHint: z.string().optional(),
  accessMode: z.string(),
  tier: z.string(),
  domains: z.array(z.string()),
  hasTotp: z.boolean(),
})
export type BrowserLogin = z.infer<typeof BrowserLoginSchema>

const BrowserLoginsSchema = z.object({ logins: z.array(BrowserLoginSchema) })

export function listBrowserLogins(): Promise<
  Result<{ logins: BrowserLogin[] }>
> {
  return fetchDittoAPI("/api/v5/secrets/logins", BrowserLoginsSchema)
}

export interface PutBrowserLoginInput {
  passphrase: string
  name: string
  username: string
  password: string
  /** Required: a login with no domain could be offered on any page. */
  domains: string[]
  scope?: string
  description?: string
  totpSeed?: string
  tier?: string
  accessMode?: string
}

export function putBrowserLogin(
  input: PutBrowserLoginInput
): Promise<Result<BrowserLogin>> {
  return fetchDittoAPI("/api/v5/secrets/logins", BrowserLoginSchema, {
    method: "PUT",
    body: input,
  })
}

export function listBrowserLoginsForPage(
  pageUrl: string
): Promise<Result<{ logins: BrowserLogin[] }>> {
  return fetchDittoAPI(
    `/api/v5/secrets/logins/for-page?url=${encodeURIComponent(pageUrl)}`,
    BrowserLoginsSchema
  )
}

// --- Automations ------------------------------------------------------------

export interface BindAutomationInput {
  automationId: string
  passphrase: string
  scope?: string
  names?: string[]
}

/**
 * The answer to the cron deadlock: a scheduled run has no human to answer a
 * passphrase prompt, so the passphrase is collected once here, while the user
 * is saving the automation, and the grant outlives the session.
 */
export function bindAutomationSecrets(
  input: BindAutomationInput
): Promise<Result<Grant>> {
  return fetchDittoAPI("/api/v5/secrets/automations/bind", GrantSchema, {
    method: "POST",
    body: input,
  })
}
