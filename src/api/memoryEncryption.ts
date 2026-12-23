import { z } from "zod"
import { WalletUnlockModeSchema, type WalletUnlockProof } from "@/api/secrets"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"
import { DittoHTTPError } from "@/types/errors"

/**
 * Memory content encryption (backend roadmap 2026-09-memory-encryption).
 *
 * The public UI offers one policy: encrypt memories AND their search data
 * together through /enable. The separate modes remain in the wire contract
 * so older, partially encrypted graphs can be detected and completed:
 *
 *   subjectTextMode   plaintext | encrypted  — seals the concept layer, costs
 *                                              indexed substring search over it
 *   embeddingMode     plaintext | encrypted  — seals the vectors, costs
 *                                              approximate nearest-neighbour search
 *
 * Enrolment and both modes are ONE-WAY from the app: the backend has no user
 * un-enrol route and refuses to turn either mode back off (`mode_irreversible`).
 *
 * `tier` also exists. "sealed" is enforced as a POLICY check — the server keeps
 * the wrapping it needs to decrypt, but no user-present read path is wired.
 * It is no longer offered: the backend refuses new
 * seals (`sealed_tier_unavailable`, `sealedTierAvailable` is always false). The
 * client still has to render a graph that is already sealed, and let its owner
 * unseal it.
 */

/** One capability sealing a graph turns off. Rendered, never hardcoded. */
export const SealedTierConsequenceSchema = z.object({
  id: z.string(),
  capability: z.string(),
  detail: z.string(),
})
export type SealedTierConsequence = z.infer<typeof SealedTierConsequenceSchema>

export const EncryptionTierSchema = z.enum(["standard", "sealed"])
export const EncryptionModeSchema = z.enum(["plaintext", "encrypted"])
/** `decrypting` is an operator un-enrol in progress (there is no user route). */
export const BackfillStateSchema = z.enum([
  "",
  "pending",
  "running",
  "done",
  "failed",
  "decrypting",
])
export type BackfillState = z.infer<typeof BackfillStateSchema>

/**
 * Why `canEnrol` is false. Kept a string rather than an enum on purpose: the
 * gate is `canEnrol`, and a reason code this client does not know yet should
 * still render the read-only block (with generic copy) rather than turn the
 * whole panel into an error. Every code the contract names has specific copy.
 */
export const ENROL_BLOCKED_REASONS = [
  "not_owner",
  "company_graph",
  "shared_graph",
  "feature_disabled",
  "vault_not_configured",
  "unattended_unavailable",
  "already_enrolled",
] as const
export type EnrolBlockedReason = (typeof ENROL_BLOCKED_REASONS)[number]

/**
 * The GET/POST response, parsed STRICTLY.
 *
 * Every field the panel decides on is required and every state field is an
 * enum. An earlier version defaulted each field to its unencrypted value, so
 * `{}` — a proxy error page, a wrong-route mock, a renamed key — parsed as
 * "Not encrypted" and rendered a live "Turn on encryption" button. A shape this
 * client does not understand now fails validation, and the panel renders the
 * failure as an error, which is the one honest answer.
 */
export const GraphEncryptionSchema = z.object({
  kgId: z.string(),
  enrolled: z.boolean(),
  tier: EncryptionTierSchema,
  subjectTextMode: EncryptionModeSchema,
  embeddingMode: EncryptionModeSchema,
  backfillState: BackfillStateSchema,
  /** User-safe text explaining a `failed` backfill. */
  backfillError: z.string(),
  /** Above this many memories an encrypted-embedding graph loses vector search
   * entirely. Positive by contract; a 0 would make every warning a lie. */
  exhaustiveRescoreCap: z.number().int().positive(),
  /** Older backends keep the legacy safeguard. Never assume pilot support. */
  privateSearchIndexAvailable: z.boolean().optional(),
  /** memory_pairs in this graph, compared against the cap. */
  memoryCount: z.number().int().nonnegative(),
  /** Memories not yet converted while enrolled; 0 otherwise. */
  unencryptedMemories: z.number().int().nonnegative(),
  /** Whether the CALLER has a secrets vault. */
  vaultConfigured: z.boolean(),
  /** Whether the caller could enrol this graph right now. */
  canEnrol: z.boolean(),
  unifiedEncryptionAvailable: z.boolean().optional(),
  canEnableEncryption: z.boolean().optional(),
  enableBlockedReason: z.string().optional(),
  /** Present when the caller's vault uses a Bittensor coldkey. */
  walletUnlockMode: WalletUnlockModeSchema.optional(),
  walletAddress: z.string().optional(),
  walletCryptoType: z.enum(["sr25519", "ed25519"]).optional(),
  /** "" when `canEnrol`; otherwise one of ENROL_BLOCKED_REASONS. */
  enrolBlockedReason: z.string(),
  /** Whether the caller may change this graph's settings (owner, enrolled). */
  canManage: z.boolean(),
  /** Always false today. The client never offers sealing when false. */
  sealedTierAvailable: z.boolean(),
  lexicalSearchDisabled: z.boolean(),
  /** Server-maintained exclusions; displayed before and after enrollment. */
  notYetProtected: z.array(z.string()).nullish(),
  /** Empty while sealing is not offered; used only to name what an unseal
   * turns back on, when the server still sends it. */
  sealedTierConsequences: z.array(SealedTierConsequenceSchema).nullish(),
})
export type GraphEncryption = z.infer<typeof GraphEncryptionSchema>

/** States in which the server is still converting, so the client polls. */
export function isEncryptionInFlight(state: BackfillState): boolean {
  return state === "pending" || state === "running" || state === "decrypting"
}

/** How often to re-read state while the server is converting memories. */
export const ENCRYPTION_POLL_MS = 3000

/** The query's refetchInterval: poll only while the state moves on its own. */
export function encryptionPollInterval(
  data: GraphEncryption | undefined
): number | false {
  return data && isEncryptionInFlight(data.backfillState)
    ? ENCRYPTION_POLL_MS
    : false
}

const encryptionPath = (kgID: string) =>
  `/api/v5/graphs/${encodeURIComponent(kgID)}/encryption`

export type GraphEncryptionAuth =
  | string
  | { passphrase: string; walletProof?: never }
  | { walletProof: WalletUnlockProof; passphrase?: never }

function graphEncryptionAuthBody(
  auth: GraphEncryptionAuth
): { passphrase: string } | { walletProof: WalletUnlockProof } {
  if (typeof auth === "string") return { passphrase: auth }
  if ("walletProof" in auth && auth.walletProof) {
    return { walletProof: auth.walletProof }
  }
  return { passphrase: auth.passphrase ?? "" }
}

/** Enrol a graph. The passphrase or wallet proof is not merely authorization:
 * the graph's key is wrapped under a key derived from the owner's DEK. No
 * `tier` is sent: anything but the default is refused. */
export function enrolGraphEncryption(
  kgID: string,
  auth: GraphEncryptionAuth
): Promise<Result<GraphEncryption>> {
  return fetchDittoAPI(encryptionPath(kgID), GraphEncryptionSchema, {
    method: "POST",
    body: graphEncryptionAuthBody(auth),
  })
}

/** One atomic content + search policy. Never falls back to sequential writes. */
export function enableGraphEncryption(
  kgID: string,
  auth: GraphEncryptionAuth
): Promise<Result<GraphEncryption>> {
  return fetchDittoAPI(
    `${encryptionPath(kgID)}/enable`,
    GraphEncryptionSchema,
    {
      method: "POST",
      body: graphEncryptionAuthBody(auth),
    }
  )
}

export function setGraphSubjectTextEncryption(
  kgID: string
): Promise<Result<GraphEncryption>> {
  return fetchDittoAPI(
    `${encryptionPath(kgID)}/subject-text`,
    GraphEncryptionSchema,
    { method: "POST", body: {} }
  )
}

export function setGraphEmbeddingEncryption(
  kgID: string
): Promise<Result<GraphEncryption>> {
  return fetchDittoAPI(
    `${encryptionPath(kgID)}/embeddings`,
    GraphEncryptionSchema,
    { method: "POST", body: { acknowledgedAnnLoss: true } }
  )
}

/** A retry resumes only the unfinished part; never assume both writes succeeded. */
export async function hideGraphSearchData(
  kgID: string
): Promise<Result<GraphEncryption>> {
  let result = await fetchDittoAPI(encryptionPath(kgID), GraphEncryptionSchema)
  if (result.err) return result
  if (!result.ok.canManage)
    return {
      err: new DittoHTTPError(403, "Search privacy is not available", {
        payload: { code: "not_owner" },
      }),
    }
  if (
    result.ok.embeddingMode !== "encrypted" &&
    !result.ok.privateSearchIndexAvailable &&
    result.ok.memoryCount > result.ok.exhaustiveRescoreCap
  ) {
    return {
      err: new DittoHTTPError(400, "Search privacy size limit exceeded", {
        payload: { code: "search_privacy_size_limit" },
      }),
    }
  }
  if (result.ok.subjectTextMode !== "encrypted") {
    result = await setGraphSubjectTextEncryption(kgID)
    if (result.err) return result
  }
  if (result.ok.embeddingMode !== "encrypted") {
    result = await setGraphEmbeddingEncryption(kgID)
  }
  return result
}

/**
 * Move a sealed graph back to the standard tier.
 *
 * The only tier change this client makes. Sealing is not offered, so the type
 * does not allow asking for it; the backend needs no acknowledgement to unseal
 * because it restores capability rather than removing it.
 */
export function unsealGraphEncryption(
  kgID: string
): Promise<Result<GraphEncryption>> {
  return fetchDittoAPI(`${encryptionPath(kgID)}/tier`, GraphEncryptionSchema, {
    method: "POST",
    body: { tier: "standard", acknowledgedConsequences: [] },
  })
}
