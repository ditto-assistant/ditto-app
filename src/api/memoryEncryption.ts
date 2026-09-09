import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { Result } from "@/types/common"

/**
 * Memory content encryption (backend roadmap 2026-09-memory-encryption).
 *
 * A graph is enrolled once, and then has three INDEPENDENT dimensions, each
 * with a cost the user is meant to see before choosing it:
 *
 *   tier              standard | sealed      — sealed drops the server wrapping,
 *                                              so every unattended surface goes dark
 *   subjectTextMode   plaintext | encrypted  — seals the concept layer, costs
 *                                              indexed substring search over it
 *   embeddingMode     plaintext | encrypted  — seals the vectors, costs
 *                                              approximate nearest-neighbour search
 *
 * They are separate on purpose: enrolment protects the corpus, and each of the
 * other three trades a capability for a narrower threat model. Presenting them
 * as one switch would make a user accept costs they did not ask for.
 */

/** One capability sealing a graph turns off. The backend derives this list and
 * a CI check keeps it complete, so it is rendered rather than hardcoded here. */
export const SealedTierConsequenceSchema = z.object({
  id: z.string(),
  capability: z.string(),
  detail: z.string(),
})
export type SealedTierConsequence = z.infer<typeof SealedTierConsequenceSchema>

export const GraphEncryptionSchema = z.object({
  kgID: z.string().optional().default(""),
  enrolled: z.boolean().optional().default(false),
  tier: z.string().optional().default("standard"),
  subjectTextMode: z.string().optional().default("plaintext"),
  embeddingMode: z.string().optional().default("plaintext"),
  /** pending | running | done | failed — "encrypted" is not one moment for a
   * graph that already has memories in it. */
  backfillState: z.string().optional().default(""),
  backfillError: z.string().optional().default(""),
  /** What encryption does NOT cover. Empty now that every derived sink is
   * converted, and rendered whenever it is not: the backend adds an entry in
   * the same change that opens a gap. */
  notYetProtected: z.array(z.string()).nullish(),
  lexicalSearchDisabled: z.boolean().optional().default(false),
  sealedTierConsequences: z.array(SealedTierConsequenceSchema).nullish(),
  /** Above this many memories a sealed-embedding graph loses vector search
   * entirely, so the warning can be specific rather than general. */
  exhaustiveRescoreCap: z.number().optional().default(0),
})
export type GraphEncryption = z.infer<typeof GraphEncryptionSchema>

const encryptionPath = (kgID: string) =>
  `/api/v5/graphs/${encodeURIComponent(kgID)}/encryption`

/** Enrol a graph. The passphrase is not merely authorization: the graph's key is
 * wrapped under a key derived from the owner's DEK, and only the passphrase path
 * produces a DEK that is provably theirs. */
export function enrolGraphEncryption(
  kgID: string,
  passphrase: string
): Promise<Result<GraphEncryption>> {
  return fetchDittoAPI(encryptionPath(kgID), GraphEncryptionSchema, {
    method: "POST",
    body: { passphrase },
  })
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

/**
 * Move a graph between the standard and sealed tiers.
 *
 * Sealing requires every consequence id, and that is not ceremony: the backend
 * refuses the request otherwise. A boolean "confirm" would be satisfied by a
 * client that never rendered the list, so passing the ids is what makes "the
 * user was shown what this turns off" true rather than assumed — and a NEW
 * consequence fails this call loudly instead of sealing a graph whose owner was
 * told something incomplete.
 */
export function setGraphEncryptionTier(
  kgID: string,
  tier: "standard" | "sealed",
  acknowledgedConsequences: string[]
): Promise<Result<GraphEncryption>> {
  return fetchDittoAPI(`${encryptionPath(kgID)}/tier`, GraphEncryptionSchema, {
    method: "POST",
    body: { tier, acknowledgedConsequences },
  })
}
