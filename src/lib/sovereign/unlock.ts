import type { Keybag, SovereignTransport } from "@/api/sovereignMemory"
import { evaluatePasskeyPrf } from "@/lib/webauthn"
import { withDeviceLock } from "./deviceLock"
import type { DevicePlatform, SovereignDeviceStore } from "./opfsStore"
import { zeroize } from "./bytes"
import { wireBytes } from "./crypto"
import { vaultRpId } from "./passkey"
import { vaultPasskeys } from "./passkeys"
import { restoreWithFactor, type UnlockFactor, VaultError } from "./vault"

export type UnlockRequest =
  | { kind: "passkey" }
  | Exclude<UnlockFactor, { kind: "passkey_prf" }>

/** The relay supplies the credential, never the relying party for this origin. */
export async function withVaultFactor<T>(
  bag: Keybag,
  uid: string,
  request: UnlockRequest,
  use: (factor: UnlockFactor) => Promise<T>
): Promise<T> {
  if (request.kind !== "passkey") return use(request)
  const rpId = vaultRpId(location.hostname)
  const passkeys = (await vaultPasskeys(bag, uid)).passkeys
    .filter((passkey) => passkey.rpId === rpId)
    .map((passkey) => ({ ...passkey, salt: wireBytes(passkey.salt) }))
    .filter((passkey) => passkey.salt.length === 32)
  if (passkeys.length === 0) throw new VaultError("no_matching_factor")
  const { credentialId, prfOutput } = await evaluatePasskeyPrf({
    passkeys,
    rpId,
  })
  try {
    const used = passkeys.find((p) => p.credentialId === credentialId)
    if (!used) throw new VaultError("no_matching_factor")
    return await use({
      kind: "passkey_prf",
      prfOutput,
      wrapped: used.wrapped,
    })
  } finally {
    zeroize(prfOutput)
  }
}

/** Only add a new browser. Never replace a local identity on passkey unlock. */
export async function joinWithPasskey(input: {
  uid: string
  store: SovereignDeviceStore
  transport: SovereignTransport
  platform: DevicePlatform
  current: () => boolean
}) {
  const { uid, transport, current } = input
  const bag = await transport.keybag()
  if (!current()) throw new VaultError("not_enrolled_here")
  return withVaultFactor(bag, uid, { kind: "passkey" }, (factor) =>
    withDeviceLock(uid, async () => {
      if (!current()) throw new VaultError("not_enrolled_here")
      return restoreWithFactor(
        { ...input, kgIds: [`user_memories_${uid}`] },
        bag,
        factor
      )
    })
  )
}
