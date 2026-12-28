import type { User } from "firebase/auth"
import { z } from "zod"
import { passkeyProofHeaders } from "@/lib/confirmIdentity"
import { fetchDittoAPI, fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * Sign in with Bittensor (DITTO-2803, backend pkg/api/v5/auth_bittensor.go).
 * Signed-out screens ask `status` which of the two wallet sign-in options
 * is enabled. The endpoint answers 404 when both flags are off.
 */
const BASE = "/api/v5/auth/bittensor"

export type BittensorCryptoType = "sr25519" | "ed25519"
/**
 * "link" adds a sign-in coldkey to the signed-in account; "link-deposit-key"
 * adds a payment key whose gamma spends credit it (Pay with TAO);
 * "vault-setup" and "vault-unlock" bind and unlock encrypted vaults/memories.
 */
export type BittensorPurpose =
  | "sign-in"
  | "link"
  | "link-deposit-key"
  | "vault-setup"
  | "vault-unlock"

/** Every purpose but sign-in is bound to the signed-in account. */
const forAccount = (purpose: BittensorPurpose) => purpose !== "sign-in"

const CryptoTypeSchema = z.enum(["sr25519", "ed25519"])

export const BittensorStatusSchema = z.object({
  enabled: z.boolean(),
  /**
   * Desktop instant start (DITTO-3077, global `desktop_instant_start`): the
   * desktop app may sign a new person in with a key it creates on the
   * device. Absent from backends before it.
   */
  instantStart: z.boolean().optional(),
  /**
   * Mobile Sign in with TAO (global `sign_in_with_bittensor_mobile`, gated on
   * `sign_in_with_bittensor`): native iOS and Android builds may offer TAO
   * sign-in via PKCE wallet/browser approval. Absent from older backends.
   */
  mobileEnabled: z.boolean().optional(),
})
export type BittensorStatus = {
  enabled: boolean
  instantStart: boolean
  mobileEnabled: boolean
}

export const BittensorChallengeSchema = z.object({
  challengeId: z.string().min(1),
  /** One line. Sign its exact UTF-8 bytes. */
  message: z.string().min(1),
  expiresAt: z.string(),
  /** Vault unlock mode selected by the backend for vault-setup/vault-unlock. */
  mode: z.enum(["ed25519_hkdf", "wallet_challenge"]).optional(),
})
export type BittensorChallenge = z.infer<typeof BittensorChallengeSchema>

/** A desktop sign-in waiting for approval in the browser. */
export const BittensorPendingChallengeSchema = BittensorChallengeSchema.extend({
  address: z.string().min(1),
  cryptoType: CryptoTypeSchema,
})
export type BittensorPendingChallenge = z.infer<
  typeof BittensorPendingChallengeSchema
>

export const BittensorIdentitySchema = z.object({
  id: z.string().min(1),
  address: z.string().min(1),
  publicKey: z.string(),
  cryptoType: z.string(),
  /** "sign-in" for a coldkey that signs in; "deposit-key" for payments. */
  kind: z.string(),
  label: z.string().optional(),
  createdAt: z.string(),
  lastUsedAt: z.string().optional(),
})
export type BittensorIdentity = z.infer<typeof BittensorIdentitySchema>

export const BittensorVerifySchema = z.object({
  userID: z.string().optional(),
  customToken: z.string().optional(),
  newAccount: z.boolean().optional(),
  redeemRequired: z.boolean().optional(),
  identity: BittensorIdentitySchema.optional(),
})
export type BittensorVerifyResult = z.infer<typeof BittensorVerifySchema>

export const BittensorRedeemSchema = z.object({
  userID: z.string().min(1),
  customToken: z.string().min(1),
  /** Not sent today; read when the backend starts to. */
  newAccount: z.boolean().optional(),
})

export const BittensorIdentitiesSchema = z.object({
  identities: z.array(BittensorIdentitySchema),
})

/**
 * What the backend's wallet endpoints offer. A 404 (both flags off), a
 * failure or an unreadable answer is everything off.
 */
export async function fetchBittensorStatus(): Promise<BittensorStatus> {
  const result = await fetchDittoAPI(`${BASE}/status`, BittensorStatusSchema)
  const enabled = result.ok?.enabled === true
  return {
    enabled,
    instantStart: result.ok?.instantStart === true,
    mobileEnabled: enabled && result.ok?.mobileEnabled === true,
  }
}

/** True only when the backend answers that wallet sign-in is on. */
export async function fetchBittensorSignInEnabled(): Promise<boolean> {
  return (await fetchBittensorStatus()).enabled
}

export function createBittensorChallenge(
  request: {
    address: string
    cryptoType: BittensorCryptoType
    purpose: BittensorPurpose
    /** base64url(sha256(verifier)); sign-in from the desktop app only. */
    codeChallenge?: string
  },
  /** The account to act for; the active one when omitted. */
  user?: User,
  passkeyProof?: string
): Promise<BittensorChallenge> {
  // Linking and vault challenges are bound to the signed-in account, so they
  // must carry its token: the function-form URL refuses to send without one.
  const url = forAccount(request.purpose)
    ? () => `${BASE}/challenge`
    : `${BASE}/challenge`
  return fetchDittoAPIOrThrow(url, BittensorChallengeSchema, {
    method: "POST",
    body: request,
    user,
    headers: passkeyProofHeaders(passkeyProof),
  })
}

export function getBittensorChallenge(
  challengeID: string
): Promise<BittensorPendingChallenge> {
  return fetchDittoAPIOrThrow(
    `${BASE}/challenge/${encodeURIComponent(challengeID)}`,
    BittensorPendingChallengeSchema
  )
}

export function verifyBittensorChallenge(
  request: {
    challengeId: string
    signature: string
    deviceFingerprint?: string
  },
  options: { purpose: BittensorPurpose; user?: User } = { purpose: "sign-in" }
): Promise<BittensorVerifyResult> {
  const url = forAccount(options.purpose)
    ? () => `${BASE}/verify`
    : `${BASE}/verify`
  return fetchDittoAPIOrThrow(url, BittensorVerifySchema, {
    method: "POST",
    body: request,
    user: options.user,
  })
}

export const DesktopFreeInferenceSessionSchema = z.object({
  baseUrl: z.string().min(1),
  apiKey: z.string().min(1),
  model: z.string().min(1),
  models: z.array(z.string()),
  expiresAt: z.string(),
})
export type DesktopFreeInferenceSession = z.infer<
  typeof DesktopFreeInferenceSessionSchema
>

/**
 * Mints a short-lived Ditto Router session key backed by the $1 free desktop
 * Bittensor-first ladder (Instant -> Engy -> GM -> Haiku 5.5) with cloud
 * recall/record disabled so local memories stay on disk in Turso.
 */
export function createDesktopFreeInferenceSession(
  idToken: string
): Promise<DesktopFreeInferenceSession> {
  return fetchDittoAPIOrThrow(
    "/api/v5/desktop/free-inference/session",
    DesktopFreeInferenceSessionSchema,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${idToken}` },
    }
  )
}

export function redeemBittensorChallenge(request: {
  challengeId: string
  verifier: string
}): Promise<z.infer<typeof BittensorRedeemSchema>> {
  return fetchDittoAPIOrThrow(`${BASE}/redeem`, BittensorRedeemSchema, {
    method: "POST",
    body: request,
  })
}

export async function listBittensorIdentities(): Promise<BittensorIdentity[]> {
  const body = await fetchDittoAPIOrThrow(
    () => `${BASE}/identities`,
    BittensorIdentitiesSchema
  )
  return body.identities
}

export async function unlinkBittensorIdentity(
  identityID: string,
  user?: User,
  passkeyProof?: string
): Promise<void> {
  await fetchDittoAPIOrThrow(
    () => `${BASE}/identities/${encodeURIComponent(identityID)}`,
    z.unknown(),
    { method: "DELETE", user, headers: passkeyProofHeaders(passkeyProof) }
  )
}
