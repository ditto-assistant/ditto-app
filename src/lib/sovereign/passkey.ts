import {
  createPrfPasskey,
  evaluatePasskeyPrf,
  isWebAuthnSupported,
  PasskeyPrfError,
} from "@/lib/webauthn"
import { copyBytes, randomBytes, utf8 } from "./bytes"
import { sha256 } from "./crypto"
import type { PasskeyFactorInput } from "./vault"

/** WebAuthn exists; PRF support is only known once the authenticator answers. */
export const passkeyVaultAvailable = (): boolean =>
  isWebAuthnSupported() && typeof location !== "undefined"

/**
 * Create a vault passkey and read its PRF output. The output stays in RAM and
 * is turned into a key-encryption key by the vault engine; Ditto receives only
 * the credential id, the salt and the resulting AES-GCM wrap.
 */
export async function setupVaultPasskey(input: {
  uid: string
  userName: string
}): Promise<PasskeyFactorInput> {
  const salt = randomBytes(32)
  const rpId = location.hostname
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
  })
  if (!created.prfEnabled) throw new PasskeyPrfError("prf_unavailable")
  const prfOutput =
    created.prfFirst ??
    (await evaluatePasskeyPrf({
      credentialId: created.credentialId,
      salt,
      rpId,
    }))
  return { credentialId: created.credentialId, salt, rpId, prfOutput }
}
