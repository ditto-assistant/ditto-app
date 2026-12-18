import type { Keybag, SovereignTransport } from "@/api/sovereignMemory"
import { evaluatePasskeyPrf } from "@/lib/webauthn"
import { withDeviceLock } from "./deviceLock"
import type { DevicePlatform, SovereignDeviceStore } from "./opfsStore"
import { zeroize } from "./bytes"
import { vaultRpId } from "./passkey"
import {
  keybagParams,
  prfSaltFromWire,
  restoreWithFactor,
  type UnlockFactor,
  VaultError,
} from "./vault"

export type UnlockRequest =
  | { kind: "passkey" }
  | Exclude<UnlockFactor, { kind: "passkey_prf" }>

/** The relay supplies the credential, never the relying party for this origin. */
export async function withVaultFactor<T>(
  bag: Keybag,
  request: UnlockRequest,
  use: (factor: UnlockFactor) => Promise<T>
): Promise<T> {
  if (request.kind !== "passkey") return use(request)
  const params = keybagParams(bag).passkey
  const rpId = vaultRpId(location.hostname)
  if (
    !params ||
    params.rpId !== rpId ||
    !bag.passkeyPrfSalt ||
    !bag.wrappedPasskeyPrf
  )
    throw new VaultError("no_matching_factor")
  const salt = prfSaltFromWire(bag.passkeyPrfSalt)
  if (salt.length !== 32) throw new VaultError("no_matching_factor")
  const prfOutput = await evaluatePasskeyPrf({
    credentialId: params.credentialId,
    rpId,
    salt,
  })
  try {
    return await use({ kind: "passkey_prf", prfOutput })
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
  const { uid, store, transport, current } = input
  const bag = await transport.keybag()
  if (!current()) throw new VaultError("not_enrolled_here")
  return withVaultFactor(bag, { kind: "passkey" }, (factor) =>
    withDeviceLock(uid, async () => {
      if (!current() || (await store.loadDevice(uid)))
        throw new VaultError("no_matching_factor")
      return restoreWithFactor(
        { ...input, kgIds: [`user_memories_${uid}`] },
        bag,
        factor
      )
    })
  )
}
