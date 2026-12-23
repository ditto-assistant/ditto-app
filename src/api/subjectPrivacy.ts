import { z } from "zod"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import {
  authenticateBrowserPasskey,
  type PasskeyAssertionPublicKeyJSON,
} from "@/lib/webauthn"
import { finishPasskeyAuthentication } from "@/api/passkeys"
import type { Result } from "@/types/common"

/**
 * Hidden and locked memory subjects (backend: /api/v5/subject-privacy).
 *
 * - hidden: out of the subject list, search and the memory map unless the
 *   person asks to show hidden subjects. Links still open.
 * - locked: out of everything, and refused on open, until unlocked with a
 *   passkey (Face ID, Touch ID, Windows Hello…), the PIN, or a fresh sign-in.
 *
 * Only the app UI is affected: Ditto and connected agents still recall the
 * memories under a hidden or locked subject.
 */

export type SubjectPrivacyMode = "hidden" | "locked" | "visible"

export const SubjectPrivacyItemSchema = z.object({
  subjectId: z.string(),
  kgId: z.string().default(""),
  mode: z.enum(["hidden", "locked"]),
  subjectText: z.string().optional(),
  updatedAt: z.string().optional(),
})
export type SubjectPrivacyItem = z.infer<typeof SubjectPrivacyItemSchema>

export const SubjectPrivacyStateSchema = z.object({
  subjects: z.array(SubjectPrivacyItemSchema).default([]),
  passkeyCount: z.number().default(0),
  hiddenCount: z.number().default(0),
  lockedCount: z.number().default(0),
  pinSet: z.boolean().default(false),
  unlocked: z.boolean().default(false),
  pinLockedUntil: z.string().optional(),
})
export type SubjectPrivacyState = z.infer<typeof SubjectPrivacyStateSchema>

const UnlockSchema = z.object({ token: z.string(), expiresAt: z.string() })
export type SubjectUnlockGrant = z.infer<typeof UnlockSchema>

const SetModeSchema = z.object({
  subjectId: z.string(),
  kgId: z.string().default(""),
  mode: z.enum(["hidden", "locked", "visible"]),
})

const PinSchema = z.object({ pinSet: z.boolean() })
const LockSchema = z.object({ locked: z.boolean() })

const PasskeyAuthOptionsSchema = z.object({
  challengeId: z.string(),
  publicKey: z.custom<PasskeyAssertionPublicKeyJSON>(),
})

export function getSubjectPrivacy(): Promise<Result<SubjectPrivacyState>> {
  return fetchDittoAPI("/api/v5/subject-privacy", SubjectPrivacyStateSchema, {
    method: "GET",
  })
}

export function setSubjectPrivacyMode(
  subjectId: string,
  mode: SubjectPrivacyMode,
  kgId?: string
) {
  return fetchDittoAPI(
    `/api/v5/subject-privacy/subjects/${encodeURIComponent(subjectId)}`,
    SetModeSchema,
    { method: "PUT", body: { mode, ...(kgId ? { kgId } : {}) } }
  )
}

export function setSubjectLockPIN(pin: string, currentPin?: string) {
  return fetchDittoAPI("/api/v5/subject-privacy/pin", PinSchema, {
    method: "PUT",
    body: { pin, ...(currentPin ? { currentPin } : {}) },
  })
}

export function removeSubjectLockPIN() {
  return fetchDittoAPI("/api/v5/subject-privacy/pin", PinSchema, {
    method: "DELETE",
  })
}

export function unlockSubjectsWithPIN(pin: string) {
  return fetchDittoAPI("/api/v5/subject-privacy/unlock", UnlockSchema, {
    method: "POST",
    body: { pin },
  })
}

/** The forgotten-PIN path: works within a few minutes of signing in again. */
export function unlockSubjectsWithReauth() {
  return fetchDittoAPI("/api/v5/subject-privacy/unlock", UnlockSchema, {
    method: "POST",
    body: { reauth: true },
  })
}

export function lockSubjects() {
  return fetchDittoAPI("/api/v5/subject-privacy/lock", LockSchema, {
    method: "POST",
  })
}

/**
 * Passkey unlock: a WebAuthn assertion with the unlock_subjects purpose, then
 * the single-use proof is exchanged for an unlock session.
 */
export async function unlockSubjectsWithPasskey(): Promise<
  Result<SubjectUnlockGrant>
> {
  const opts = await fetchDittoAPI(
    "/api/v5/passkeys/authenticate/options",
    PasskeyAuthOptionsSchema,
    { method: "POST", body: { purpose: "unlock_subjects" } }
  )
  if (opts.err || !opts.ok) {
    return { err: opts.err ?? new Error("Could not start passkey unlock.") }
  }
  let assertion
  try {
    assertion = await authenticateBrowserPasskey(opts.ok.publicKey)
  } catch (error) {
    return {
      err:
        error instanceof Error
          ? error
          : new Error("Passkey unlock was cancelled."),
    }
  }
  const verified = await finishPasskeyAuthentication({
    challengeId: opts.ok.challengeId,
    credentialId: assertion.credentialId,
    clientDataJSON: assertion.clientDataJSON,
    authenticatorData: assertion.authenticatorData,
    signature: assertion.signature,
    userHandle: assertion.userHandle,
  })
  if (verified.err || !verified.ok?.verified || !verified.ok.approvalProof) {
    return { err: verified.err ?? new Error("Passkey verification failed.") }
  }
  return fetchDittoAPI("/api/v5/subject-privacy/unlock", UnlockSchema, {
    method: "POST",
    body: { passkeyProof: verified.ok.approvalProof },
  })
}
