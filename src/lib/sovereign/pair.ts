import type { SovereignTransport } from "@/api/sovereignMemory"
import { bind, fromB64, fromB64uStrict, toB64u, utf8 } from "./bytes"
import { sign, verify } from "./crypto"
import { withDeviceLock } from "./deviceLock"
import type { DevicePlatform, SovereignDeviceStore } from "./opfsStore"
import {
  deviceStanding,
  loadVerifiedRoster,
  restoreWithFactor,
  VaultError,
} from "./vault"

interface PairContext {
  uid: string
  store: SovereignDeviceStore
  transport: SovereignTransport
  current: () => boolean
}
const lifetime = 120000
// A signed introduction, never an unlock credential. A successful ADD changes
// the roster head and invalidates all introductions against the previous head.
const message = (uid: string, head: string, expires: string) =>
  bind("ditto/pair/v1", utf8(uid), utf8(head), utf8(expires))

export async function createIntroduction({
  uid,
  store,
  transport,
  current,
}: PairContext) {
  const device = await store.loadDevice(uid)
  if (!device || !current()) throw new VaultError("not_enrolled_here")
  const bag = await transport.keybag()
  const roster = await loadVerifiedRoster(bag, uid, device.identityPub)
  if (!bag.wrappedPassphrase) throw new VaultError("no_matching_factor")
  if (!current() || roster.devices.get(device.deviceId)?.status !== "active")
    throw new VaultError("device_revoked")
  const expires = String(Date.now() + lifetime)
  const signature = await sign(
    device.signing.privateKey,
    message(uid, roster.headHash, expires)
  )
  if (!current()) throw new VaultError("not_enrolled_here")
  return [device.deviceId, expires, toB64u(signature)].join(".")
}

export function pairDevice(
  ctx: PairContext & { platform: DevicePlatform },
  invitation: string,
  passphrase: string
) {
  const { uid, store, transport, current } = ctx
  return withDeviceLock(uid, async () => {
    let existing = await store.loadDevice(uid)
    const pending =
      !!existing &&
      (await store.loadState(uid)).pendingJoin === existing.deviceId
    const confirmed =
      !!existing && (await deviceStanding(store, existing)) === "confirmed"
    if (!current() || (confirmed && !pending))
      throw new VaultError("already_enrolled_here")
    const match = /^(dev_[a-f0-9]{32})\.(\d{13})\.([\w-]{86})$/.exec(
      invitation.trim()
    )
    if (!match) throw new VaultError("no_matching_factor")
    const [, id, expires, signature] = match
    const bag = await transport.keybag()
    // Left over from a setup that never became a vault. The invitation is
    // signed, as for a device that has nothing yet.
    if (existing && !confirmed && existing.identityPub !== bag.rootIdentityPub)
      existing = null
    const roster = await loadVerifiedRoster(bag, uid, existing?.identityPub)
    if (existing && roster.devices.has(existing.deviceId))
      throw new VaultError("already_enrolled_here")
    const peer = roster.devices.get(id)
    if (
      peer?.status !== "active" ||
      !(await verify(
        fromB64(peer.signPub),
        fromB64uStrict(signature),
        message(uid, roster.headHash, expires)
      ))
    )
      throw new VaultError("no_matching_factor")
    const valid = () =>
      current() &&
      Number(expires) > Date.now() &&
      // Allow an issuer clock up to 15 seconds ahead. Never relax expiry.
      Number(expires) <= Date.now() + lifetime + 15000
    if (!valid()) throw new VaultError("no_matching_factor")
    return restoreWithFactor(
      {
        uid,
        store,
        transport,
        platform: ctx.platform,
        kgIds: ["user_memories_" + uid],
        current: valid,
      },
      bag,
      { kind: "passphrase", passphrase }
    )
  })
}
