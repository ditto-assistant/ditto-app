import {
  createPrfPasskey,
  evaluatePasskeyPrf,
  isWebAuthnSupported,
  PasskeyPrfError,
} from "@/lib/webauthn"
import { copyBytes, randomBytes, utf8 } from "./bytes"
import { sha256 } from "./crypto"
import type { PasskeyFactorInput } from "./vault"

/**
 * The WebAuthn RP ID for a vault passkey: the registrable domain on Ditto's
 * own hosts, as Ditto's first-party passkeys use, so a passkey made on one
 * Ditto host (app, a preview) still unlocks from another. Elsewhere (local
 * development) the exact hostname.
 */
export function vaultRpId(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, "")
  return host === "heyditto.ai" || host.endsWith(".heyditto.ai")
    ? "heyditto.ai"
    : host
}

/** WebAuthn exists; PRF support is only known once the authenticator answers. */
export const passkeyVaultAvailable = (): boolean =>
  typeof location !== "undefined" &&
  // The packaged ditto-desktop://app origin can expose the APIs but cannot
  // register or assert a heyditto.ai credential.
  (location.protocol === "https:" ||
    (location.protocol === "http:" && location.hostname === "localhost")) &&
  isWebAuthnSupported()

/**
 * Create a vault passkey and read its PRF output. The output stays in RAM and
 * is turned into a key-encryption key by the vault engine; Ditto receives only
 * the credential id, the salt and the resulting AES-GCM wrap.
 */
export async function setupVaultPasskey(input: {
  uid: string
  userName: string
  /** Credential ids of the passkeys the vault already has. */
  exclude?: readonly string[]
}): Promise<PasskeyFactorInput> {
  const salt = randomBytes(32)
  const rpId = vaultRpId(location.hostname)
  const userHandle = copyBytes(
    (await sha256(utf8(`ditto-sovereign-passkey|${input.uid}`))).subarray(0, 16)
  )
  const created = await createPrfPasskey({
    rpName: "Ditto",
    rpId,
    userHandle,
    userName: input.userName,
    displayName: "Ditto Vault",
    salt,
    exclude: input.exclude,
  })
  if (!created.prfEnabled) throw new PasskeyPrfError("prf_unavailable")
  const prfOutput =
    created.prfFirst ??
    (
      await evaluatePasskeyPrf({
        passkeys: [{ credentialId: created.credentialId, salt }],
        rpId,
      })
    ).prfOutput
  return { credentialId: created.credentialId, salt, rpId, prfOutput }
}
