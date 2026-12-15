import "@/test/nodeWebCrypto"
import { beforeAll, describe, expect, it } from "vitest"
import type { Keybag } from "@/api/sovereignMemory"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import { fromB64u, randomBytes, toB64u, toHex } from "./bytes"
import { generateRecoveryCode, generateSigningKey } from "./crypto"
import { buildRosterEntry, verifyRoster } from "./dse1"
import {
  enrollSovereignVault,
  openEpochKey,
  pullAndMerge,
  pushMemories,
  restoreFromRecovery,
  revokeDeviceAndRotate,
  shredNamespace,
  unlockRoot,
} from "./vault"

const uid = "user-a"
const kg = `user_memories_${uid}`
// Small Argon2 cost keeps the suite fast; production uses t=3, m=64 MiB, p=2.
const passphrase = "correct horse battery staple"

async function enrolled(
  options: { passphrase?: boolean; passkey?: Uint8Array<ArrayBuffer> } = {}
) {
  const relay = createMemoryRelay(uid)
  const laptop = createMemoryDeviceStore()
  const code = generateRecoveryCode()
  const result = await enrollSovereignVault({
    uid,
    transport: relay.transport,
    store: laptop,
    platform: "desktop",
    kgIds: [kg],
    recoveryCode: code,
    passphrase: options.passphrase ? passphrase : undefined,
    passkey: options.passkey
      ? {
          credentialId: toB64u(randomBytes(16)),
          salt: randomBytes(32),
          rpId: "heyditto.ai",
          prfOutput: options.passkey,
        }
      : undefined,
  })
  return { relay, laptop, code, result }
}

describe("enrollment", () => {
  it("opts into sovereign mode and sends no secret to the relay", async () => {
    const prf = randomBytes(32)
    const { relay, code, result } = await enrolled({ passkey: prf })
    expect(result.status).toMatchObject({
      tier: "sovereign",
      enrolled: true,
      serverRecoveryWrapDestroyed: true,
      activeDeviceCount: 1,
    })
    const wire = relay.state.wire.join("\n")
    expect(wire).not.toContain(code)
    expect(wire).not.toContain(code.slice("ditto_rec_".length))
    expect(wire).not.toContain(toB64u(prf))
    expect(wire).not.toContain(toHex(prf))
    expect(wire).not.toContain(kg)
    expect(relay.state.keybag?.factors.map((f) => f.kind)).toEqual([
      "recovery",
      "passkey_prf",
    ])
  })
})

describe("full roundtrip", () => {
  it("encrypt → push → fresh-device recovery restore", async () => {
    const { relay, laptop, code } = await enrolled()
    await pushMemories({
      uid,
      transport: relay.transport,
      store: laptop,
      kgId: kg,
      ops: [
        { id: "m1", value: { text: "Allergic to penicillin" } },
        { id: "m2", value: { text: "Prefers window seats" } },
      ],
      now: () => 1_000,
    })
    await pushMemories({
      uid,
      transport: relay.transport,
      store: laptop,
      kgId: kg,
      ops: [{ id: "m2", value: null, deleted: true }],
      now: () => 2_000,
    })
    expect(JSON.stringify(relay.state.envelopes)).not.toContain("penicillin")

    // A brand-new browser with nothing but the recovery code.
    const phone = createMemoryDeviceStore()
    const restored = await restoreFromRecovery({
      uid,
      code,
      transport: relay.transport,
      store: phone,
      platform: "web",
      kgIds: [kg],
    })
    expect(restored.restored).toBe(3)
    const memories = await phone.readMemories(uid)
    expect(memories.find((m) => m.id === "m1")?.value).toEqual({
      text: "Allergic to penicillin",
    })
    expect(memories.find((m) => m.id === "m2")?.deleted).toBe(true)

    // The restored device is in the signed roster and can write.
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(keybag.roster, keybag.identityPub)
    expect(roster.devices.get(restored.deviceId)?.status).toBe("active")
    await pushMemories({
      uid,
      transport: relay.transport,
      store: phone,
      kgId: kg,
      ops: [{ id: "m3", value: { text: "From the phone" } }],
      now: () => 3_000,
    })
    await pullAndMerge({ uid, transport: relay.transport, store: laptop })
    const laptopMemories = await laptop.readMemories(uid)
    expect(laptopMemories.find((m) => m.id === "m3")?.value).toEqual({
      text: "From the phone",
    })
  })

  it("refuses a wrong recovery code", async () => {
    const { relay } = await enrolled()
    await expect(
      restoreFromRecovery({
        uid,
        code: generateRecoveryCode(),
        transport: relay.transport,
        store: createMemoryDeviceStore(),
        platform: "web",
      })
    ).rejects.toMatchObject({ code: "unwrap_failed" })
  })

  it("stops restore when the relay injects a ghost device", async () => {
    const { relay, code } = await enrolled()
    const keybag = relay.state.keybag!
    const roster = await verifyRoster(keybag.roster, keybag.identityPub)
    const relayKey = await generateSigningKey()
    keybag.roster.push(
      await buildRosterEntry({
        roster,
        action: "add",
        deviceId: "9".repeat(32),
        platform: "desktop",
        signPub: toB64u(relayKey.publicKey),
        kemPub: toB64u(randomBytes(32)),
        signer: relayKey,
      })
    )
    await expect(
      restoreFromRecovery({
        uid,
        code,
        transport: relay.transport,
        store: createMemoryDeviceStore(),
        platform: "web",
      })
    ).rejects.toMatchObject({ code: "ERR_ROSTER_UNAUTHORIZED_SIGNER" })
  })

  it("detects a relay that withholds an envelope", async () => {
    const { relay, laptop, code } = await enrolled()
    for (const id of ["a", "b", "c"])
      await pushMemories({
        uid,
        transport: relay.transport,
        store: laptop,
        kgId: kg,
        ops: [{ id, value: { text: id } }],
      })
    relay.state.envelopes.splice(1, 1)
    await expect(
      restoreFromRecovery({
        uid,
        code,
        transport: relay.transport,
        store: createMemoryDeviceStore(),
        platform: "web",
      })
    ).rejects.toMatchObject({ code: "ERR_SYNC_CHAIN_GAP" })
  })

  it("rejects a keybag swapped for another root", async () => {
    const a = await enrolled()
    const b = await enrolled()
    const keybag = structuredClone(a.relay.state.keybag!)
    keybag.identityPub = b.relay.state.keybag!.identityPub
    await expect(
      unlockRoot(keybag, uid, { kind: "recovery", code: a.code })
    ).rejects.toMatchObject({ code: "keybag_mismatch" })
  })
})

describe("unlock factors", () => {
  // Production Argon2id cost (t=3, m=64 MiB, p=2) runs twice: once to wrap at
  // enrollment and once to unwrap. Both happen here, not inside the test.
  const prf = randomBytes(32)
  let keybag: Keybag
  let code: string
  let viaPass: Uint8Array
  beforeAll(async () => {
    const setup = await enrolled({ passkey: prf, passphrase: true })
    code = setup.code
    keybag = await setup.relay.transport.keybag()
    viaPass = (
      await unlockRoot(keybag, uid, { kind: "passphrase", passphrase })
    ).lfrk
  })

  it("unwraps the same root with passkey PRF, passphrase and recovery", async () => {
    const viaPrf = await unlockRoot(keybag, uid, {
      kind: "passkey_prf",
      prfOutput: prf,
    })
    const viaCode = await unlockRoot(keybag, uid, { kind: "recovery", code })
    expect(toHex(viaPrf.lfrk)).toBe(toHex(viaCode.lfrk))
    expect(toHex(viaPass)).toBe(toHex(viaCode.lfrk))
    await expect(
      unlockRoot(keybag, uid, {
        kind: "passkey_prf",
        prfOutput: randomBytes(32),
      })
    ).rejects.toMatchObject({ code: "unwrap_failed" })
  })

  it("records Argon2id parameters, never the passphrase", () => {
    const factor = keybag.factors.find((f) => f.kind === "passphrase")
    expect(factor).toMatchObject({
      kdf: { kind: "argon2id", t: 3, m: 65_536, p: 2 },
    })
    expect(JSON.stringify(keybag)).not.toContain(passphrase)
  })
})

describe("revoke device and rotate epoch", () => {
  it("seals the new epoch only to remaining devices", async () => {
    const { relay, laptop, code } = await enrolled()
    const phone = createMemoryDeviceStore()
    const { deviceId: phoneId } = await restoreFromRecovery({
      uid,
      code,
      transport: relay.transport,
      store: phone,
      platform: "android",
      kgIds: [kg],
    })
    await expect(
      revokeDeviceAndRotate({
        uid,
        transport: relay.transport,
        store: laptop,
        targetDeviceId: (await laptop.loadDevice(uid))!.deviceId,
      })
    ).rejects.toMatchObject({ code: "cannot_revoke_self" })

    const { rotated } = await revokeDeviceAndRotate({
      uid,
      transport: relay.transport,
      store: laptop,
      targetDeviceId: phoneId,
    })
    const [ns, epoch] = Object.entries(rotated)[0]!
    expect(epoch).toBe(2)
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(keybag.roster, keybag.identityPub)
    expect(roster.devices.get(phoneId)?.status).toBe("revoked")
    const epoch2 = keybag.epochKeys.filter(
      (w) => w.namespaceId === ns && w.epoch === 2
    )
    expect(epoch2.map((w) => w.target)).not.toContain(phoneId)

    // The revoked phone cannot open any epoch-2 wrap with its own key.
    const phoneDevice = (await phone.loadDevice(uid))!
    for (const wrap of epoch2)
      await expect(openEpochKey(wrap, uid, phoneDevice.kem)).rejects.toThrow()

    // The relay refuses pushes from the revoked device.
    await expect(
      pushMemories({
        uid,
        transport: relay.transport,
        store: phone,
        kgId: kg,
        ops: [{ id: "x", value: { text: "after revoke" } }],
      })
    ).rejects.toMatchObject({ code: "device_not_active" })

    // The laptop keeps writing in epoch 2, and recovery still reads it all.
    await pushMemories({
      uid,
      transport: relay.transport,
      store: laptop,
      kgId: kg,
      ops: [{ id: "e2", value: { text: "epoch two" } }],
    })
    const fresh = createMemoryDeviceStore()
    await restoreFromRecovery({
      uid,
      code,
      transport: relay.transport,
      store: fresh,
      platform: "web",
    })
    expect(
      (await fresh.readMemories(uid)).find((m) => m.id === "e2")?.value
    ).toEqual({ text: "epoch two" })
    expect(fromB64u(keybag.recoveryKemPub)).toHaveLength(32)
  })
})

describe("revoke without namespaces", () => {
  it("still appends the signed revoke to the roster", async () => {
    const { relay, laptop, code } = await enrolled()
    const phone = createMemoryDeviceStore()
    const { deviceId: phoneId } = await restoreFromRecovery({
      uid,
      code,
      transport: relay.transport,
      store: phone,
      platform: "android",
    })
    // This laptop holds no namespace keys (e.g. after a shred).
    await laptop.saveState(uid, {
      ...(await laptop.loadState(uid)),
      epochs: {},
      senders: {},
    })
    const { rotated } = await revokeDeviceAndRotate({
      uid,
      transport: relay.transport,
      store: laptop,
      targetDeviceId: phoneId,
    })
    expect(rotated).toEqual({})
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(keybag.roster, keybag.identityPub)
    expect(roster.devices.get(phoneId)?.status).toBe("revoked")
  })
})

describe("shred", () => {
  it("removes the namespace on the relay and locally", async () => {
    const { relay, laptop } = await enrolled()
    await pushMemories({
      uid,
      transport: relay.transport,
      store: laptop,
      kgId: kg,
      ops: [{ id: "gone", value: { text: "forget me" } }],
    })
    const ns = (await laptop.loadState(uid)).namespaces[kg]!
    await shredNamespace({
      uid,
      transport: relay.transport,
      store: laptop,
      namespaceId: ns,
    })
    expect(relay.state.shredded).toEqual([ns])
    expect(relay.state.envelopes).toHaveLength(0)
    expect(await laptop.readMemories(uid)).toEqual([])
    expect((await laptop.loadState(uid)).epochs[ns]).toBeUndefined()
  })
})
