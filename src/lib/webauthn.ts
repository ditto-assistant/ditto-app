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
  publicKey: PasskeyAssertionPublicKeyJSON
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
