/**
 * Browser WebAuthn (W3C Level 2/3) helpers for Ditto's first-party passkeys.
 * Uses base64url (RFC 4648 §5, no padding) matching the backend V5 passkeys API.
 */

export function encodeBase64URL(buffer: ArrayBuffer | Uint8Array): string {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer)
  let binary = ""
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i]!)
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export function decodeBase64URL(input: string): Uint8Array<ArrayBuffer> {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/")
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4)
  const binary = atob(padded)
  const buffer = new ArrayBuffer(binary.length)
  const out = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i)
  }
  return out
}

export function isWebAuthnSupported(): boolean {
  return (
    typeof window !== "undefined" &&
    typeof navigator !== "undefined" &&
    typeof window.PublicKeyCredential === "function" &&
    typeof navigator.credentials?.create === "function" &&
    typeof navigator.credentials?.get === "function"
  )
}

export interface PasskeyCreationPublicKeyJSON {
  challenge: string
  rp: { id?: string; name: string }
  user: { id: string; name: string; displayName: string }
  pubKeyCredParams: { type: "public-key"; alg: number }[]
  excludeCredentials?: {
    type: "public-key"
    id: string
    transports?: string[]
  }[]
  authenticatorSelection?: {
    authenticatorAttachment?: AuthenticatorAttachment
    residentKey?: ResidentKeyRequirement
    requireResidentKey?: boolean
    userVerification?: UserVerificationRequirement
  }
  timeout?: number
  attestation?: AttestationConveyancePreference
}

export interface PasskeyAssertionPublicKeyJSON {
  challenge: string
  rpId?: string
  allowCredentials?: {
    type: "public-key"
    id: string
    transports?: string[]
  }[]
  userVerification?: UserVerificationRequirement
  timeout?: number
}

export interface SerializedRegistrationCredential {
  clientDataJSON: string
  attestationObject: string
  transports: string[]
}

export interface SerializedAssertionCredential {
  credentialId: string
  clientDataJSON: string
  authenticatorData: string
  signature: string
  userHandle?: string
}

export async function createBrowserPasskey(
  publicKey: PasskeyCreationPublicKeyJSON
): Promise<SerializedRegistrationCredential> {
  if (!isWebAuthnSupported()) {
    throw new Error("Passkeys are not supported in this browser.")
  }
  const options: PublicKeyCredentialCreationOptions = {
    challenge: decodeBase64URL(publicKey.challenge),
    rp: publicKey.rp,
    user: {
      id: decodeBase64URL(publicKey.user.id),
      name: publicKey.user.name,
      displayName: publicKey.user.displayName,
    },
    pubKeyCredParams: publicKey.pubKeyCredParams,
    excludeCredentials: (publicKey.excludeCredentials ?? []).map((item) => ({
      type: "public-key",
      id: decodeBase64URL(item.id),
      transports: item.transports as AuthenticatorTransport[] | undefined,
    })),
    authenticatorSelection: publicKey.authenticatorSelection,
    timeout: publicKey.timeout,
    attestation: publicKey.attestation,
  }

  const cred = (await navigator.credentials.create({
    publicKey: options,
  })) as PublicKeyCredential | null
  if (!cred) {
    throw new Error("Passkey creation was cancelled.")
  }
  const response = cred.response as AuthenticatorAttestationResponse
  const transports =
    typeof response.getTransports === "function"
      ? (response.getTransports() ?? [])
      : []
  return {
    clientDataJSON: encodeBase64URL(response.clientDataJSON),
    attestationObject: encodeBase64URL(response.attestationObject),
    transports,
  }
}

export async function authenticateBrowserPasskey(
  publicKey: PasskeyAssertionPublicKeyJSON,
  signal?: AbortSignal
): Promise<SerializedAssertionCredential> {
  if (!isWebAuthnSupported()) {
    throw new Error("Passkeys are not supported in this browser.")
  }
  const options: PublicKeyCredentialRequestOptions = {
    challenge: decodeBase64URL(publicKey.challenge),
    rpId: publicKey.rpId,
    allowCredentials: (publicKey.allowCredentials ?? []).map((item) => ({
      type: "public-key",
      id: decodeBase64URL(item.id),
      transports: item.transports as AuthenticatorTransport[] | undefined,
    })),
    userVerification: publicKey.userVerification,
    timeout: publicKey.timeout,
  }

  const cred = (await navigator.credentials.get({
    publicKey: options,
    signal,
  })) as PublicKeyCredential | null
  if (!cred) {
    throw new Error("Passkey verification was cancelled.")
  }
  const response = cred.response as AuthenticatorAssertionResponse
  return {
    credentialId: encodeBase64URL(cred.rawId),
    clientDataJSON: encodeBase64URL(response.clientDataJSON),
    authenticatorData: encodeBase64URL(response.authenticatorData),
    signature: encodeBase64URL(response.signature),
    userHandle: response.userHandle
      ? encodeBase64URL(response.userHandle)
      : undefined,
  }
}

// ---------------------------------------------------------------------------
// WebAuthn PRF (`extensions.prf`) for Sovereign Memory vault unlock
// ---------------------------------------------------------------------------

/** The PRF extension shapes, kept local so older DOM typings still compile. */
interface PrfClientInputs {
  prf: {
    eval?: { first: BufferSource }
    evalByCredential?: Record<string, { first: BufferSource }>
  }
}
interface PrfClientOutputs {
  prf?: { enabled?: boolean; results?: { first?: ArrayBuffer } }
}

export class PasskeyPrfError extends Error {
  constructor(
    readonly code:
      | "unsupported"
      | "cancelled"
      | "prf_unavailable"
      | "already_added",
    message: string = code
  ) {
    super(message)
    this.name = "PasskeyPrfError"
  }
}

/**
 * With `evalByCredential` too, the result is in `results`: WebAuthn returns the
 * one for the passkey that was used, and has no output keyed by credential.
 */
function prfOutput(cred: PublicKeyCredential): Uint8Array<ArrayBuffer> | null {
  const results = cred.getClientExtensionResults() as PrfClientOutputs
  const first = results.prf?.results?.first
  if (!first || first.byteLength < 32) return null
  const out = new Uint8Array(new ArrayBuffer(first.byteLength))
  out.set(new Uint8Array(first))
  return out
}

/**
 * Create a passkey that will unlock this account's Sovereign Memory vault.
 *
 * The credential is local to the authenticator: the challenge is random and
 * nothing is registered with Ditto, because the passkey's only job here is to
 * evaluate a PRF. Some authenticators already return the PRF output at
 * creation; the rest need one `evaluatePasskeyPrf` call.
 */
export async function createPrfPasskey(options: {
  rpName: string
  rpId?: string
  userHandle: Uint8Array<ArrayBuffer>
  userName: string
  displayName: string
  salt: Uint8Array<ArrayBuffer>
  /**
   * The vault's other passkeys. A password manager that holds one of them would
   * replace it, because they share a user handle, so it has to refuse instead.
   */
  exclude?: readonly string[]
}): Promise<{
  credentialId: string
  prfEnabled: boolean
  prfFirst: Uint8Array<ArrayBuffer> | null
}> {
  if (!isWebAuthnSupported()) throw new PasskeyPrfError("unsupported")
  const challenge = new Uint8Array(new ArrayBuffer(32))
  crypto.getRandomValues(challenge)
  const extensions: PrfClientInputs = { prf: { eval: { first: options.salt } } }
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.create({
      publicKey: {
        challenge,
        rp: { name: options.rpName, id: options.rpId },
        user: {
          id: options.userHandle,
          name: options.userName,
          displayName: options.displayName,
        },
        pubKeyCredParams: [
          { type: "public-key", alg: -7 },
          { type: "public-key", alg: -257 },
        ],
        authenticatorSelection: {
          residentKey: "preferred",
          userVerification: "required",
        },
        excludeCredentials: (options.exclude ?? []).map((id) => ({
          type: "public-key",
          id: decodeBase64URL(id),
        })),
        timeout: 120_000,
        extensions: extensions as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError")
      throw new PasskeyPrfError("cancelled")
    if (error instanceof DOMException && error.name === "InvalidStateError")
      throw new PasskeyPrfError("already_added")
    throw error
  }
  if (!cred) throw new PasskeyPrfError("cancelled")
  const results = cred.getClientExtensionResults() as PrfClientOutputs
  const first = prfOutput(cred)
  return {
    credentialId: encodeBase64URL(cred.rawId),
    prfEnabled: results.prf?.enabled === true || first !== null,
    prfFirst: first,
  }
}

/**
 * Evaluate the PRF of whichever of these passkeys the person uses. The output
 * never leaves the device.
 */
export async function evaluatePasskeyPrf(options: {
  passkeys: readonly { credentialId: string; salt: Uint8Array<ArrayBuffer> }[]
  rpId?: string
}): Promise<{ credentialId: string; prfOutput: Uint8Array<ArrayBuffer> }> {
  if (!isWebAuthnSupported()) throw new PasskeyPrfError("unsupported")
  const challenge = new Uint8Array(new ArrayBuffer(32))
  crypto.getRandomValues(challenge)
  const [only, ...others] = options.passkeys
  if (!only) throw new PasskeyPrfError("unsupported")
  const extensions: PrfClientInputs = {
    prf:
      others.length === 0
        ? { eval: { first: only.salt } }
        : {
            evalByCredential: Object.fromEntries(
              options.passkeys.map(({ credentialId, salt }) => [
                credentialId,
                { first: salt },
              ])
            ),
          },
  }
  let cred: PublicKeyCredential | null
  try {
    cred = (await navigator.credentials.get({
      publicKey: {
        challenge,
        rpId: options.rpId,
        allowCredentials: options.passkeys.map(({ credentialId }) => ({
          type: "public-key",
          id: decodeBase64URL(credentialId),
        })),
        userVerification: "required",
        timeout: 120_000,
        extensions: extensions as AuthenticationExtensionsClientInputs,
      },
    })) as PublicKeyCredential | null
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError")
      throw new PasskeyPrfError("cancelled")
    throw error
  }
  if (!cred) throw new PasskeyPrfError("cancelled")
  const first = prfOutput(cred)
  if (!first) throw new PasskeyPrfError("prf_unavailable")
  return { credentialId: encodeBase64URL(cred.rawId), prfOutput: first }
}
