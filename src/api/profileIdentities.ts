import type { User } from "firebase/auth"
import { z } from "zod"
import { passkeyProofHeaders } from "@/lib/confirmIdentity"
import { fetchDittoAPIOrThrow } from "@/lib/fetchDittoAPI"

/**
 * The GitHub account and wallet addresses on a profile (DITTO-5341, backend
 * pkg/api/v5/profile_identities.go). `verified` means that the owner proved
 * the account is theirs. Without it, they only say so.
 */
export const PROFILE_IDENTITIES_URL = "/api/v5/profile/identities"

export const PROFILE_IDENTITY_KINDS = [
  "github",
  "bittensor_hotkey",
  "bittensor_coldkey",
  "ethereum",
  "solana",
  "bitcoin",
  "other",
] as const
export type ProfileIdentityKind = (typeof PROFILE_IDENTITY_KINDS)[number]

export const ProfileIdentitySchema = z.object({
  id: z.string().min(1),
  // A kind added later must not hide the rest of the list.
  kind: z.string(),
  network: z.string().optional(),
  value: z.string(),
  url: z.string().optional(),
  githubUserID: z.number().optional(),
  public: z.boolean(),
  verified: z.boolean(),
  verifiable: z.boolean(),
  addedAt: z.string(),
  changedAt: z.string().optional(),
  verifiedAt: z.string().optional(),
})
export type ProfileIdentity = z.infer<typeof ProfileIdentitySchema>

export const ProfileIdentityEventSchema = z.object({
  at: z.string(),
  action: z.string(),
  kind: z.string(),
  network: z.string().optional(),
  value: z.string(),
  previousValue: z.string().optional(),
})
export type ProfileIdentityEvent = z.infer<typeof ProfileIdentityEventSchema>

export const ProfileIdentitiesSchema = z.object({
  identities: z.array(ProfileIdentitySchema),
  history: z.array(ProfileIdentityEventSchema),
})

const ChallengeSchema = z.object({
  /** One line. Sign its exact UTF-8 bytes. */
  message: z.string().min(1),
  expiresAt: z.string(),
})
export type ProfileIdentityChallenge = z.infer<typeof ChallengeSchema>

const entry = (id: string) =>
  `${PROFILE_IDENTITIES_URL}/${encodeURIComponent(id)}`

export function addProfileIdentity(
  body: {
    kind: ProfileIdentityKind
    network?: string
    value: string
    public: boolean
  },
  user?: User,
  passkeyProof?: string
): Promise<ProfileIdentity> {
  return fetchDittoAPIOrThrow(
    () => PROFILE_IDENTITIES_URL,
    ProfileIdentitySchema,
    { method: "POST", body, user, headers: passkeyProofHeaders(passkeyProof) }
  )
}

export function updateProfileIdentity(
  id: string,
  body: { value?: string; network?: string; public?: boolean },
  user?: User,
  passkeyProof?: string
): Promise<ProfileIdentity> {
  return fetchDittoAPIOrThrow(() => entry(id), ProfileIdentitySchema, {
    method: "PATCH",
    body,
    user,
    headers: passkeyProofHeaders(passkeyProof),
  })
}

export async function removeProfileIdentity(id: string): Promise<void> {
  await fetchDittoAPIOrThrow(() => entry(id), z.unknown(), {
    method: "DELETE",
  })
}

/** Reads the GitHub account from the GitHub sign-in of this Ditto account. */
export function verifyProfileGitHub(
  isPublic: boolean
): Promise<ProfileIdentity> {
  return fetchDittoAPIOrThrow(
    () => `${PROFILE_IDENTITIES_URL}/github/verify`,
    ProfileIdentitySchema,
    { method: "POST", body: { public: isPublic } }
  )
}

export function createProfileIdentityChallenge(
  id: string
): Promise<ProfileIdentityChallenge> {
  return fetchDittoAPIOrThrow(() => `${entry(id)}/challenge`, ChallengeSchema, {
    method: "POST",
    body: {},
  })
}

export function verifyProfileIdentity(
  id: string,
  proof: { signature: string; cryptoType?: "sr25519" | "ed25519" }
): Promise<ProfileIdentity> {
  return fetchDittoAPIOrThrow(
    () => `${entry(id)}/verify`,
    ProfileIdentitySchema,
    { method: "POST", body: proof }
  )
}
