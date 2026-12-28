import type { User } from "firebase/auth"
import { z } from "zod"
import type { ConfirmStep } from "@/lib/confirmIdentity"
import { fetchDittoAPI } from "@/lib/fetchDittoAPI"
import { toUserFacingError } from "@/lib/errors"
import { isNativePlatform } from "@/lib/platform"
import { DittoBackendError, getErrorCode, getErrorStatus } from "@/types/errors"
import {
  authenticateBrowserPasskey,
  createBrowserPasskey,
  isWebAuthnSupported,
  type PasskeyAssertionPublicKeyJSON,
  type PasskeyCreationPublicKeyJSON,
} from "@/lib/webauthn"
import { msg } from "@/i18n"
import type { Result } from "@/types/common"

export const PasskeySchema = z.object({
  id: z.string(),
  name: z.string(),
  aaguid: z.string().optional(),
  transports: z.array(z.string()).default([]),
  backupEligible: z.boolean().default(false),
  backupState: z.boolean().default(false),
  createdAt: z.string(),
  lastUsedAt: z.string().nullish(),
})

export type UserPasskey = z.infer<typeof PasskeySchema>

const PasskeyListSchema = z.object({
  passkeys: z.array(PasskeySchema),
})

const PasskeySingleSchema = z.object({
  passkey: PasskeySchema,
})

const PasskeyDeleteSchema = z.object({
  deleted: z.boolean(),
})

const PasskeyRegisterOptionsSchema = z.object({
  challengeId: z.string(),
  publicKey: z.custom<PasskeyCreationPublicKeyJSON>(),
})

const PasskeyAuthOptionsSchema = z.object({
  challengeId: z.string(),
  publicKey: z.custom<PasskeyAssertionPublicKeyJSON>(),
})

export const PasskeyVerifySchema = z.object({
  verified: z.boolean(),
  approvalProof: z.string().optional(),
  expiresAt: z.string().optional(),
  passkey: PasskeySchema.optional(),
})

export type PasskeyVerifyResponse = z.infer<typeof PasskeyVerifySchema>

export const DesktopSecurityKeyServerStatusSchema = z.object({
  connected: z.boolean(),
  supported: z.boolean(),
  platform: z.string().optional(),
  keyPresent: z.boolean().optional(),
  inflight: z.boolean().optional(),
})

export type DesktopSecurityKeyServerStatus = z.infer<
  typeof DesktopSecurityKeyServerStatusSchema
>

/** The account to act for, the active one if omitted, and a way to stop. */
type PasskeyCall = { user?: User; signal?: AbortSignal }

export function listPasskeys(
  call?: PasskeyCall
): Promise<Result<{ passkeys: UserPasskey[] }>> {
  return fetchDittoAPI("/api/v5/passkeys", PasskeyListSchema, {
    method: "GET",
    ...call,
  })
}

export function getDesktopSecurityKeyServerStatus(): Promise<
  Result<DesktopSecurityKeyServerStatus>
> {
  return fetchDittoAPI(
    "/api/v5/desktop/security-keys/status",
    DesktopSecurityKeyServerStatusSchema,
    { method: "GET" }
  )
}

export function beginPasskeyRegistration(passkeyProof?: string) {
  return fetchDittoAPI(
    "/api/v5/passkeys/register/options",
    PasskeyRegisterOptionsSchema,
    {
      method: "POST",
      body: passkeyProof ? { passkeyProof } : {},
    }
  )
}

export function finishPasskeyRegistration(payload: {
  challengeId: string
  name?: string
  clientDataJSON: string
  attestationObject: string
  transports: string[]
}) {
  return fetchDittoAPI(
    "/api/v5/passkeys/register/verify",
    PasskeySingleSchema,
    { method: "POST", body: payload }
  )
}

type PasskeyPurpose = "approve_purchase" | "verify" | "confirm_step"

export function beginPasskeyAuthentication(
  purpose: PasskeyPurpose = "verify",
  targetId?: string,
  call?: PasskeyCall
) {
  return fetchDittoAPI(
    "/api/v5/passkeys/authenticate/options",
    PasskeyAuthOptionsSchema,
    {
      method: "POST",
      body: {
        purpose,
        ...(targetId ? { targetId } : {}),
      },
      ...call,
    }
  )
}

export function finishPasskeyAuthentication(
  payload: {
    challengeId: string
    credentialId: string
    clientDataJSON: string
    authenticatorData: string
    signature: string
    userHandle?: string
  },
  call?: PasskeyCall
) {
  return fetchDittoAPI(
    "/api/v5/passkeys/authenticate/verify",
    PasskeyVerifySchema,
    { method: "POST", body: payload, ...call }
  )
}

export function renamePasskey(passkeyId: string, name: string) {
  return fetchDittoAPI(
    `/api/v5/passkeys/${encodeURIComponent(passkeyId)}`,
    PasskeySingleSchema,
    { method: "PATCH", body: { name } }
  )
}

export function deletePasskey(passkeyId: string, passkeyProof?: string) {
  return fetchDittoAPI(
    `/api/v5/passkeys/${encodeURIComponent(passkeyId)}`,
    PasskeyDeleteSchema,
    {
      method: "DELETE",
      ...(passkeyProof
        ? { headers: { "X-Ditto-Passkey-Proof": passkeyProof } }
        : {}),
    }
  )
}

async function requestPasskeyProof(
  purpose: PasskeyPurpose,
  targetId: string,
  call?: PasskeyCall
): Promise<Result<string>> {
  if (isBundledDesktopPasskeyUnsupported()) {
    return { err: createBundledDesktopPasskeyError() }
  }
  const opts = await beginPasskeyAuthentication(purpose, targetId, call)
  if (opts.err || !opts.ok) {
    return {
      err: opts.err ?? new Error("Could not start passkey verification."),
    }
  }
  let assertion
  try {
    assertion = await authenticateBrowserPasskey(
      opts.ok.publicKey,
      call?.signal
    )
  } catch (error) {
    return {
      err:
        error instanceof Error
          ? error
          : new Error("Passkey verification was cancelled."),
    }
  }
  const verified = await finishPasskeyAuthentication(
    {
      challengeId: opts.ok.challengeId,
      credentialId: assertion.credentialId,
      clientDataJSON: assertion.clientDataJSON,
      authenticatorData: assertion.authenticatorData,
      signature: assertion.signature,
      userHandle: assertion.userHandle,
    },
    call
  )
  if (verified.err || !verified.ok?.verified || !verified.ok.approvalProof) {
    return { err: verified.err ?? new Error("Passkey verification failed.") }
  }
  return { ok: verified.ok.approvalProof }
}

/**
 * Prompts the user to verify with an existing passkey for a management step-up
 * target (e.g. "passkey:register" or "passkey:delete:<id>").
 */
export const requestPasskeyVerificationProof = (
  targetId: string
): Promise<Result<string>> => requestPasskeyProof("verify", targetId)

/**
 * A single-use proof that confirms one kind of account step for `user`.
 * Stopping it also closes the browser's passkey prompt.
 */
export const requestPasskeyConfirmationProof = (
  step: ConfirmStep,
  user: User,
  signal?: AbortSignal
): Promise<Result<string>> =>
  requestPasskeyProof("confirm_step", step, { user, signal })

/** The server takes only passkeys this old for `confirm_step`. */
const CONFIRM_PASSKEY_MIN_AGE_MS = 7 * 24 * 60 * 60 * 1000

/** Whether `user` can confirm an account step with a passkey here. */
export async function canConfirmWithPasskey(
  user: User,
  signal?: AbortSignal
): Promise<boolean> {
  if (
    isNativePlatform() ||
    isBundledDesktopPasskeyUnsupported() ||
    !isWebAuthnSupported()
  )
    return false
  const { ok } = await listPasskeys({ user, signal })
  const newest = Date.now() - CONFIRM_PASSKEY_MIN_AGE_MS
  return (
    ok?.passkeys.some((key) => Date.parse(key.createdAt) <= newest) ?? false
  )
}

/**
 * End-to-end passkey registration flow: fetches a server-minted challenge
 * (automatically performing existing-passkey step-up when adding another
 * passkey), prompts the OS/browser authenticator via WebAuthn, and persists the
 * verified credential on the backend.
 */
export async function registerNewPasskey(
  name?: string
): Promise<Result<UserPasskey>> {
  if (isBundledDesktopPasskeyUnsupported()) {
    return { err: createBundledDesktopPasskeyError() }
  }
  let opts = await beginPasskeyRegistration()
  if (
    opts.err &&
    (getErrorCode(opts.err) === "passkey_step_up_required" ||
      (getErrorStatus(opts.err) === 428 &&
        getErrorCode(opts.err) !== "passkey_reauth_required"))
  ) {
    const stepUp = await requestPasskeyVerificationProof("passkey:register")
    if (stepUp.err || !stepUp.ok) {
      return { err: stepUp.err ?? opts.err }
    }
    opts = await beginPasskeyRegistration(stepUp.ok)
  }
  if (opts.err || !opts.ok) {
    return {
      err: opts.err ?? new Error("Could not start passkey registration."),
    }
  }
  let credential
  try {
    credential = await createBrowserPasskey(opts.ok.publicKey)
  } catch (error) {
    return {
      err:
        error instanceof Error
          ? error
          : new Error("Passkey creation was cancelled."),
    }
  }
  const verified = await finishPasskeyRegistration({
    challengeId: opts.ok.challengeId,
    name: name?.trim() || defaultPasskeyLabel(),
    clientDataJSON: credential.clientDataJSON,
    attestationObject: credential.attestationObject,
    transports: credential.transports,
  })
  if (verified.err || !verified.ok) {
    return {
      err:
        verified.err ??
        new Error("Passkey registration could not be verified."),
    }
  }
  return { ok: verified.ok.passkey }
}

/**
 * Removes a passkey, performing existing-passkey step-up verification when the
 * server requires it (preventing session-only removal of the purchase gate).
 */
export async function removePasskeyWithStepUp(
  passkeyId: string
): Promise<Result<{ deleted: boolean }>> {
  const first = await deletePasskey(passkeyId)
  if (
    !first.err ||
    (getErrorCode(first.err) !== "passkey_step_up_required" &&
      !(
        getErrorStatus(first.err) === 428 &&
        getErrorCode(first.err) !== "passkey_reauth_required"
      ))
  ) {
    return first
  }
  const stepUp = await requestPasskeyVerificationProof(
    `passkey:delete:${passkeyId}`
  )
  if (stepUp.err || !stepUp.ok) {
    return { err: stepUp.err ?? first.err }
  }
  return deletePasskey(passkeyId, stepUp.ok)
}

export function formatPasskeyError(
  error: unknown,
  t: (descriptor: ReturnType<typeof msg>) => string
): { message: string; isUnexpected: boolean } {
  const code = getErrorCode(error)
  if (code === "passkey_origin_rejected") {
    return {
      message: isBundledDesktopPasskeyUnsupported()
        ? t(
            msg(
              "Passkeys can't be used inside Ditto Desktop. Open heyditto.ai in your browser to manage passkeys or approve purchases."
            )
          )
        : t(
            msg(
              "Passkeys can't be used here. Approve or manage passkeys on heyditto.ai or in Ditto Desktop."
            )
          ),
      isUnexpected: false,
    }
  }
  if (code === "passkey_reauth_required") {
    return {
      message: t(
        msg(
          "Sign out and sign back in to confirm your identity before changing your passkeys."
        )
      ),
      isUnexpected: false,
    }
  }
  if (code === "passkey_step_up_required") {
    return {
      message: t(
        msg(
          "Verify with an existing passkey, or sign out and back in if you lost your keys."
        )
      ),
      isUnexpected: false,
    }
  }
  if (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "NotAllowedError")
  ) {
    return {
      message: t(msg("Passkey verification was cancelled.")),
      isUnexpected: false,
    }
  }
  return {
    message: toUserFacingError(error, t).message,
    isUnexpected: true,
  }
}

/**
 * Prompts the user to verify with a registered passkey and returns a
 * short-lived, single-use, target-bound proof token for purchase approval.
 */
export const requestPasskeyApprovalProof = (
  targetId: string
): Promise<Result<string>> => requestPasskeyProof("approve_purchase", targetId)

export const NATIVE_PASSKEY_APPROVAL_GUIDANCE =
  "Approve this purchase on heyditto.ai or in Ditto Desktop."

export const DESKTOP_PASSKEY_APPROVAL_GUIDANCE =
  "Approve this purchase on heyditto.ai in your browser."

/**
 * Packaged Ditto Desktop serves the renderer from `ditto-desktop://app`,
 * which cannot run WebAuthn ceremonies for relying party `heyditto.ai`.
 */
export function isBundledDesktopPasskeyUnsupported(): boolean {
  return (
    !isNativePlatform() &&
    typeof window !== "undefined" &&
    !/^https?:\/\//i.test(window.location.origin)
  )
}

function createBundledDesktopPasskeyError(): DittoBackendError {
  return new DittoBackendError({
    status: 403,
    code: "passkey_origin_rejected",
    message: DESKTOP_PASSKEY_APPROVAL_GUIDANCE,
  })
}

export function isPasskeyApprovalRetryableError(error: unknown): boolean {
  const code = getErrorCode(error)
  return (
    code === "passkey_required" ||
    code === "passkey_always_not_allowed" ||
    (getErrorStatus(error) === 428 && code !== "passkey_reauth_required")
  )
}

export function isPasskeyGuidanceError(error: unknown): boolean {
  const code = getErrorCode(error)
  if (
    code === "passkey_origin_rejected" ||
    code === "passkey_reauth_required" ||
    code === "passkey_step_up_required"
  ) {
    return true
  }
  return (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "NotAllowedError")
  )
}

/**
 * Runs an approval API call and, if the backend replies with 428
 * `passkey_required` (or `passkey_always_not_allowed`), performs the WebAuthn
 * ceremony bound to `targetId` and retries once with the single-use proof.
 * On Capacitor native mobile, returns a typed `passkey_origin_rejected` error
 * so callers format localized web/Desktop guidance via `formatPasskeyError`.
 */
export async function resolveApprovalWithPasskeyRetry<T>(
  targetId: string,
  invoke: (passkeyProof?: string) => Promise<Result<T>>,
  onPasskeyRetry?: () => void
): Promise<Result<T>> {
  const first = await invoke()
  if (!first.err || !isPasskeyApprovalRetryableError(first.err)) {
    return first
  }
  if (isNativePlatform()) {
    return {
      err: new DittoBackendError({
        status: 403,
        code: "passkey_origin_rejected",
        message: NATIVE_PASSKEY_APPROVAL_GUIDANCE,
      }),
    }
  }
  if (isBundledDesktopPasskeyUnsupported()) {
    return { err: createBundledDesktopPasskeyError() }
  }
  const proof = await requestPasskeyApprovalProof(targetId)
  if (proof.err || !proof.ok) {
    return { err: proof.err ?? first.err }
  }
  onPasskeyRetry?.()
  return invoke(proof.ok)
}

function defaultPasskeyLabel(): string {
  if (typeof navigator === "undefined") return "This computer"
  const ua = navigator.userAgent
  if (/Macintosh|Mac OS X/i.test(ua)) return "Mac passkey"
  if (/Windows/i.test(ua)) return "Windows passkey"
  if (/iPhone/i.test(ua)) return "iPhone passkey"
  if (/iPad/i.test(ua)) return "iPad passkey"
  if (/Android/i.test(ua)) return "Android passkey"
  if (/Linux/i.test(ua)) return "Linux passkey"
  return "This computer"
}
