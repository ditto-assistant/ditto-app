import "@/test/nodeWebCrypto"
import { beforeAll, describe, expect, it } from "vitest"
import type { Keybag } from "@/api/sovereignMemory"
import { DittoBackendError, DittoHTTPError } from "@/types/errors"
import {
  createMemoryDeviceStore,
  createMemoryRelay,
} from "@/test/sovereignRelay"
import { fromB64, fromB64u, randomBytes, toB64, toHex } from "./bytes"
import {
  generateKemKey,
  generateRecoveryCode,
  generateSigningKey,
  sha256,
} from "./crypto"
import {
  buildRosterEntry,
  decodeEnvelope,
  deviceIdFromBytes,
  receiverKey,
  verifyRoster,
} from "./dse1"
import {
  enrollSovereignVault,
  keybagParams,
  mergeMemories,
  openEpochKeybag,
  pullAndMerge,
  pushMemories,
  restoreFromRecovery,
  revokeDeviceAndRotate,
  rotationMessage,
  shredNamespace,
  unlockRoot,
} from "./vault"

const uid = "user-a"
const kg = `user_memories_${uid}`
const passphrase = "correct horse battery staple"
const measure = "ab".repeat(48)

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
    kgId: kg,
    recoveryCode: code,
    passphrase: options.passphrase ? passphrase : undefined,
    passkey: options.passkey
      ? {
          credentialId: toB64(randomBytes(16)),
          salt: randomBytes(32),
          rpId: "heyditto.ai",
          prfOutput: options.passkey,
        }
      : undefined,
  })
  return { relay, laptop, code, result }
}

/** A second device, added the way a fresh browser is: from the recovery PDF. */
async function addPhone(
  relay: ReturnType<typeof createMemoryRelay>,
  code: string
) {
  const phone = createMemoryDeviceStore()
  const { deviceId } = await restoreFromRecovery({
    uid,
    code,
    transport: relay.transport,
    store: phone,
    platform: "android",
    kgIds: [kg],
  })
  return { phone, phoneId: deviceId }
}

async function brokers(count: number) {
  return Promise.all(
    Array.from({ length: count }, async (_, i) => ({
      id: `broker-${i}`,
      zone: `zone-${i}`,
      publicKey: toB64((await generateKemKey()).publicKey),
    }))
  )
}

const push = (
  relay: ReturnType<typeof createMemoryRelay>,
  store: ReturnType<typeof createMemoryDeviceStore>,
  id: string,
  text: string,
  now?: number
) =>
  pushMemories({
    uid,
    transport: relay.transport,
    store,
    kgId: kg,
    ops: [{ id, value: { text } }],
    now: now === undefined ? undefined : () => now,
  })

describe("enrollment", () => {
  const answer = (status: number, code: string) =>
    new DittoBackendError({ status, message: code, code })

  const enroll = (
    relay: ReturnType<typeof createMemoryRelay>,
    store: ReturnType<typeof createMemoryDeviceStore>,
    recoveryCode = generateRecoveryCode()
  ) =>
    enrollSovereignVault({
      uid,
      transport: relay.transport,
      store,
      platform: "desktop",
      kgId: kg,
      recoveryCode,
    })
  const pending = async (store: ReturnType<typeof createMemoryDeviceStore>) =>
    (await store.loadState(uid)).pendingJoin
  const failures: [string, Error][] = [
    ["the relay refuses", answer(428, "sovereign_recent_sign_in_required")],
    ["the session ended", new DittoHTTPError(401, "HTTP 401")],
    ["a proxy gave up", new DittoHTTPError(499, "HTTP 499")],
    ["the connection broke", new Error("network")],
  ]

  /** As a released app leaves it: without any mark. */
  const unmark = async (store: ReturnType<typeof createMemoryDeviceStore>) => {
    const {
      pendingJoin: _pending,
      confirmedDevice: _confirmed,
      ...state
    } = await store.loadState(uid)
    await store.saveState(uid, state)
  }

  it.each(
    failures.flatMap(([name, error]) => [
      [name, error, true] as const,
      [name, error, false] as const,
    ])
  )("can join the owner's vault after %s (%#)", async (_, error, marked) => {
    const relay = createMemoryRelay(uid)
    const laptop = createMemoryDeviceStore()
    const tablet = createMemoryDeviceStore()
    relay.state.failBefore.enroll = error
    await expect(enroll(relay, tablet)).rejects.toThrow()
    expect(await pending(tablet)).toBe((await tablet.loadDevice(uid))!.deviceId)
    if (!marked) await unmark(tablet)
    const code = generateRecoveryCode()
    await enroll(relay, laptop, code)
    expect(await pending(laptop)).toBeUndefined()
    await restoreFromRecovery({
      uid,
      code,
      transport: relay.transport,
      store: tablet,
      platform: "desktop",
      kgIds: [kg],
    })
    await push(relay, laptop, "hello", "from the laptop")
    await pullAndMerge({ uid, transport: relay.transport, store: tablet })
    expect((await tablet.readMemories(uid)).map((m) => m.id)).toEqual(["hello"])
  })

  it.each(failures)("can set up again after %s", async (_, error) => {
    const relay = createMemoryRelay(uid)
    const laptop = createMemoryDeviceStore()
    relay.state.failBefore.enroll = error
    await expect(enroll(relay, laptop)).rejects.toThrow()
    const { deviceId } = await enroll(relay, laptop)
    expect((await laptop.loadDevice(uid))!.deviceId).toBe(deviceId)
    expect((await laptop.loadState(uid)).confirmedDevice).toBe(deviceId)
  })

  /** Fails at the given write, as when the tab closes there. */
  const closesAt = (
    store: ReturnType<typeof createMemoryDeviceStore>,
    write: "saveDevice" | "writeMemories" | "saveState"
  ) => {
    const closed = async () => {
      throw new Error("tab closed")
    }
    return { ...store, [write]: closed }
  }

  it.each(
    (["saveDevice", "writeMemories", "saveState"] as const).flatMap((write) => [
      [write, true] as const,
      [write, false] as const,
    ])
  )(
    "can still join the owner's vault when the tab closes at %s (marked: %s)",
    async (write, marked) => {
      const relay = createMemoryRelay(uid)
      const laptop = createMemoryDeviceStore()
      const tablet = createMemoryDeviceStore()
      relay.state.failBefore.enroll = new Error("network")
      await expect(enroll(relay, tablet)).rejects.toThrow()
      if (!marked) await unmark(tablet)
      const code = generateRecoveryCode()
      await enroll(relay, laptop, code)
      await push(relay, laptop, "hello", "from the laptop")
      const restore = (store: typeof tablet) =>
        restoreFromRecovery({
          uid,
          code,
          transport: relay.transport,
          store,
          platform: "desktop",
          kgIds: [kg],
        })
      const real = relay.transport.appendRoster
      let asked = 0
      relay.transport.appendRoster = async (entry) => {
        asked++
        return real(entry)
      }
      await expect(restore(closesAt(tablet, write))).rejects.toThrow()
      expect(asked).toBe(0)
      const left = (await tablet.loadDevice(uid))!
      expect((await tablet.loadState(uid)).confirmedDevice).toBeUndefined()
      await restore(tablet)
      const now = (await tablet.loadDevice(uid))!.deviceId
      if (write !== "saveDevice") expect(now).toBe(left.deviceId)
      expect((await tablet.loadState(uid)).confirmedDevice).toBe(now)
      expect((await tablet.readMemories(uid)).map((m) => m.id)).toEqual([
        "hello",
      ])
    }
  )

  it("is not confirmed when the vault refuses the device", async () => {
    const { relay, code } = await enrolled()
    const tablet = createMemoryDeviceStore()
    relay.state.failBefore.appendRoster = answer(
      409,
      "sovereign_roster_rejected"
    )
    await expect(
      restoreFromRecovery({
        uid,
        code,
        transport: relay.transport,
        store: tablet,
        platform: "desktop",
        kgIds: [kg],
      })
    ).rejects.toThrow()
    const state = await tablet.loadState(uid)
    expect(state.confirmedDevice).toBeUndefined()
    expect(state.pendingJoin).toBe((await tablet.loadDevice(uid))!.deviceId)
  })

  it("can set up again when the tab closes while replacing a setup", async () => {
    const relay = createMemoryRelay(uid)
    const laptop = createMemoryDeviceStore()
    relay.state.failBefore.enroll = new Error("network")
    await expect(enroll(relay, laptop)).rejects.toThrow()
    await expect(enroll(relay, closesAt(laptop, "saveDevice"))).rejects.toThrow(
      "tab closed"
    )
    const { deviceId } = await enroll(relay, laptop)
    expect((await laptop.loadState(uid)).confirmedDevice).toBe(deviceId)
  })

  // An empty vault looks like a setup that failed, except for the mark.
  it.each([
    ["confirmed at setup", false, "already_enrolled_here"],
    ["made by an earlier app", true, "earlier_setup_here"],
    ["made by an earlier app and used since", true, "already_enrolled_here"],
  ])(
    "keeps an empty vault %s, whatever the server says",
    async (name, earlier, code) => {
      const { relay, laptop } = await enrolled()
      if (earlier) await unmark(laptop)
      if (name.endsWith("since"))
        await pullAndMerge({ uid, transport: relay.transport, store: laptop })
      const device = (await laptop.loadDevice(uid))!.deviceId
      const { status } = relay.transport
      relay.transport.status = async () => ({
        ...(await status()),
        enrolled: false,
      })
      await expect(enroll(relay, laptop)).rejects.toMatchObject({ code })
      expect((await laptop.loadDevice(uid))!.deviceId).toBe(device)
    }
  )

  it.each(failures)(
    "never replaces the key of a vault that was made although %s",
    async (_, error) => {
      const relay = createMemoryRelay(uid)
      const laptop = createMemoryDeviceStore()
      relay.state.failAfter.enroll = error
      await expect(enroll(relay, laptop)).rejects.toThrow()
      const real = (await laptop.loadDevice(uid))!.deviceId
      // Trying again, also while the server can't be asked, changes nothing.
      relay.state.failBefore.status = new Error("offline")
      await expect(enroll(relay, laptop)).rejects.toThrow("offline")
      await expect(enroll(relay, laptop)).rejects.toMatchObject({
        code: "already_enrolled_here",
      })
      expect((await laptop.loadDevice(uid))!.deviceId).toBe(real)
      // The vault works, and the device is confirmed with the next exchange.
      await pullAndMerge({ uid, transport: relay.transport, store: laptop })
      expect(await pending(laptop)).toBeUndefined()
      await push(relay, laptop, "after", "still works")
    }
  )

  it("keeps a real vault even if the server says that there is none", async () => {
    const { relay, laptop, code } = await enrolled()
    await push(relay, laptop, "kept", "a memory")
    const device = (await laptop.loadDevice(uid))!.deviceId
    const { status } = relay.transport
    relay.transport.status = async () => ({
      ...(await status()),
      enrolled: false,
    })
    await expect(enroll(relay, laptop)).rejects.toMatchObject({
      code: "already_enrolled_here",
    })
    // Nor does a vault with another root take its place.
    const other = createMemoryRelay(uid)
    const otherCode = generateRecoveryCode()
    await enroll(other, createMemoryDeviceStore(), otherCode)
    await expect(
      restoreFromRecovery({
        uid,
        code: otherCode,
        transport: other.transport,
        store: laptop,
        platform: "desktop",
        kgIds: [kg],
      })
    ).rejects.toMatchObject({ code: "keybag_mismatch" })
    expect((await laptop.loadDevice(uid))!.deviceId).toBe(device)
    expect(await laptop.readMemories(uid)).toHaveLength(1)
    expect(code).not.toBe(otherCode)
  })

  it("opts into sovereign mode, checks the receipt and sends no secret", async () => {
    const prf = randomBytes(32)
    const { relay, code, result } = await enrolled({ passkey: prf })
    expect(result.receipt).toMatchObject({
      userId: uid,
      epoch: 1,
      serverWrapPresent: false,
      legacyServerWrapRemoved: true,
    })
    expect(relay.state.legacyServerWrapPresent).toBe(false)
    expect(await relay.transport.status()).toMatchObject({
      enrolled: true,
      activeDevices: 1,
      legacyServerWrapPresent: false,
    })
    const wire = relay.state.wire.join("\n")
    for (const secret of [
      code,
      code.slice("ditto_rec_".length),
      toB64(prf),
      toHex(prf),
      kg,
    ])
      expect(wire).not.toContain(secret)
    expect(relay.state.root?.wrappedPasskeyPrf).toBeTruthy()
    expect(relay.state.root?.wrappedPassphrase).toBeUndefined()
  })

  it("enrolls even if the caller wipes its PRF buffer mid-flight", async () => {
    const relay = createMemoryRelay(uid)
    const prf = randomBytes(32)
    const copy = prf.slice()
    const pending = enrollSovereignVault({
      uid,
      transport: relay.transport,
      store: createMemoryDeviceStore(),
      platform: "web",
      kgId: kg,
      recoveryCode: generateRecoveryCode(),
      passkey: {
        credentialId: "cred",
        salt: randomBytes(32),
        rpId: "heyditto.ai",
        prfOutput: prf,
      },
    })
    prf.fill(0) // an unmounting setup card
    await pending
    const keybag = await relay.transport.keybag()
    await expect(
      unlockRoot(keybag, uid, { kind: "passkey_prf", prfOutput: copy })
    ).resolves.toBeTruthy()
  })

  it("refuses a receipt that does not match what was sent", async () => {
    const relay = createMemoryRelay(uid)
    const enroll = relay.transport.enroll
    relay.transport.enroll = async (body) => ({
      ...(await enroll(body)),
      keybagCommitment: "0".repeat(64),
    })
    await expect(
      enrollSovereignVault({
        uid,
        transport: relay.transport,
        store: createMemoryDeviceStore(),
        platform: "web",
        kgId: kg,
        recoveryCode: generateRecoveryCode(),
        passphrase,
      })
    ).rejects.toMatchObject({ code: "receipt_mismatch" })
  })

  it("stops before the relay when a requested quorum cannot be built", async () => {
    const relay = createMemoryRelay(uid)
    await expect(
      enrollSovereignVault({
        uid,
        transport: relay.transport,
        store: createMemoryDeviceStore(),
        platform: "web",
        kgId: kg,
        recoveryCode: generateRecoveryCode(),
        passphrase,
        quorum: { threshold: 2, brokers: await brokers(3), pinnedMeasure: "" },
      })
    ).rejects.toThrow(/untrusted_measure/)
    expect(relay.state.root).toBeNull()
    expect(relay.state.wire).toEqual([])
  })

  it("sets up the enclave quorum, and reports a relay refusal without undoing enrollment", async () => {
    const relay = createMemoryRelay(uid)
    relay.state.brokers = await brokers(3)
    const quorum = {
      threshold: 2,
      brokers: relay.state.brokers,
      pinnedMeasure: measure,
    }
    const ok = await enrollSovereignVault({
      uid,
      transport: relay.transport,
      store: createMemoryDeviceStore(),
      platform: "web",
      kgId: kg,
      recoveryCode: generateRecoveryCode(),
      passphrase,
      quorum,
    })
    expect(ok.mpc).toMatchObject({ threshold: 2, total: 3, epoch: 1 })
    expect(relay.state.quorums).toHaveLength(1)

    const other = createMemoryRelay(uid)
    other.state.brokers = relay.state.brokers
    other.state.failBefore.mpcEnroll = new Error("brokers unreachable")
    const partial = await enrollSovereignVault({
      uid,
      transport: other.transport,
      store: createMemoryDeviceStore(),
      platform: "web",
      kgId: kg,
      recoveryCode: generateRecoveryCode(),
      passphrase,
      quorum,
    })
    expect(partial.mpc).toBeNull()
    expect(partial.mpcError).toBeInstanceOf(Error)
    expect(other.state.root).not.toBeNull()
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
    expect(JSON.stringify(relay.state)).not.toContain("penicillin")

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
    // Two writes and one deletion leave one live memory.
    expect(restored.restored).toBe(1)
    const memories = await phone.readMemories(uid)
    expect(memories.find((m) => m.id === "m1")?.value).toEqual({
      text: "Allergic to penicillin",
    })
    expect(memories.find((m) => m.id === "m2")?.deleted).toBe(true)

    // The restored device is in the signed roster and can write.
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(
      keybag.roster,
      fromB64(keybag.rootIdentityPub),
      uid
    )
    expect(roster.devices.get(restored.deviceId)?.status).toBe("active")
    await push(relay, phone, "m3", "From the phone", 3_000)
    await pullAndMerge({ uid, transport: relay.transport, store: laptop })
    expect(
      (await laptop.readMemories(uid)).find((m) => m.id === "m3")?.value
    ).toEqual({ text: "From the phone" })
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
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(
      keybag.roster,
      fromB64(keybag.rootIdentityPub),
      uid
    )
    const relayKey = await generateSigningKey()
    relay.state.roster.push(
      await buildRosterEntry({
        roster,
        userId: uid,
        action: "ADD",
        deviceId: deviceIdFromBytes(randomBytes(16)),
        signPub: toB64(relayKey.publicKey),
        kemPub: toB64(randomBytes(32)),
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
    for (const id of ["a", "b", "c"]) await push(relay, laptop, id, id)
    const [missing] = relay.state.envelopes.splice(1, 1)
    const store = createMemoryDeviceStore()
    const restore = () =>
      restoreFromRecovery({
        uid,
        code,
        transport: relay.transport,
        store,
        platform: "web",
      })
    await expect(restore()).rejects.toMatchObject({
      code: "ERR_SYNC_CHAIN_GAP",
    })
    expect(relay.state.roster).toHaveLength(1)
    expect(await store.loadDevice(uid)).toBeNull()
    expect(await store.readMemories(uid)).toEqual([])
    relay.state.envelopes.splice(1, 0, missing!)
    await expect(restore()).resolves.toMatchObject({ restored: 3 })
    expect(relay.state.roster).toHaveLength(2)
  })

  it("keeps matching memory ids in separate namespaces when one is deleted", () => {
    const first = {
      id: "shared",
      namespaceId: "a",
      deviceId: "one",
      updatedAt: 1,
      value: { text: "keep" },
      deleted: false,
    }
    const second = {
      ...first,
      namespaceId: "b",
      updatedAt: 2,
      value: null,
      deleted: true,
    }
    expect(mergeMemories([first], [second])).toEqual([first, second])
  })

  it("leaves the roster unchanged when local storage is full", async () => {
    const { relay, code } = await enrolled()
    const store = createMemoryDeviceStore()
    store.writeMemories = async () => {
      throw new Error("quota")
    }
    await expect(
      restoreFromRecovery({
        uid,
        code,
        transport: relay.transport,
        store,
        platform: "web",
      })
    ).rejects.toThrow("quota")
    // The keys stay, marked as unconfirmed, for the next try.
    const state = await store.loadState(uid)
    expect(state.pendingJoin).toBe((await store.loadDevice(uid))!.deviceId)
    expect(state.confirmedDevice).toBeUndefined()
    expect(relay.state.roster).toHaveLength(1)
  })

  it("does not join a vault with a missing recovery wrap", async () => {
    const { relay, code } = await enrolled()
    relay.state.keybags[0]!.recoveryWrappedEk = ""
    await expect(addPhone(relay, code)).rejects.toMatchObject({
      code: "no_epoch_key",
    })
    expect(relay.state.roster).toHaveLength(1)
  })

  it("stops instead of looping when a page does not advance the cursor", async () => {
    const { relay, laptop } = await enrolled()
    await push(relay, laptop, "a", "a")
    const pull = relay.transport.pull
    relay.transport.pull = async (ns, after, limit) => ({
      ...(await pull(ns, 0, limit)),
      nextCursor: after,
    })
    const fresh = await laptop.loadState(uid)
    await laptop.saveState(uid, { ...fresh, cursors: {}, receivers: {} })
    await expect(
      pullAndMerge({ uid, transport: relay.transport, store: laptop })
    ).rejects.toMatchObject({ code: "ERR_SYNC_CURSOR_STALLED" })
  })

  it("rejects a keybag swapped for another root", async () => {
    const a = await enrolled()
    const b = await enrolled()
    const keybag: Keybag = {
      ...(await a.relay.transport.keybag()),
      rootIdentityPub: (await b.relay.transport.keybag()).rootIdentityPub,
    }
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

  it("records Argon2id parameters and the passkey id, never the passphrase", () => {
    expect(keybagParams(keybag)).toMatchObject({
      v: 1,
      passphrase: { kind: "argon2id", t: 3, m: 65_536, p: 2 },
      passkey: { rpId: "heyditto.ai" },
    })
    expect(fromB64(keybag.passphraseSalt!)).toHaveLength(16)
    expect(JSON.stringify(keybag)).not.toContain(passphrase)
  })
})

describe("revoke device and rotate epoch", () => {
  it("seals the new epoch only to remaining devices and keeps recovery whole", async () => {
    const { relay, laptop, code } = await enrolled()
    await push(relay, laptop, "before", "before the revoke", 1_000)
    const { phone, phoneId } = await addPhone(relay, code)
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
    // The REVOKE entry does not cover the new keys, so the request is signed.
    const sent = relay.state.wire
      .map((body) => JSON.parse(body))
      .find((body) => body.newEpoch)
    expect(sent.revoke.deviceId).toBe(phoneId)
    expect(fromB64(sent.signature)).toHaveLength(64)
    expect(epoch).toBe(2)
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(
      keybag.roster,
      fromB64(keybag.rootIdentityPub),
      uid
    )
    expect(roster.devices.get(phoneId)?.status).toBe("revoked")
    // The relay deleted epoch 1's keybags; epoch 2 is not sealed to the phone.
    expect(keybag.epochKeybags.map((row) => row.epoch)).toEqual([2])
    expect(keybag.epochKeybags.map((row) => row.targetDeviceId)).not.toContain(
      phoneId
    )
    const phoneDevice = (await phone.loadDevice(uid))!
    for (const row of keybag.epochKeybags)
      await expect(
        openEpochKeybag(row, uid, {
          ...phoneDevice,
          deviceId: row.targetDeviceId,
        })
      ).rejects.toThrow()

    // The relay refuses pushes from the revoked device.
    await expect(push(relay, phone, "x", "after revoke")).rejects.toMatchObject(
      {
        payload: { code: "sovereign_device_inactive" },
      }
    )

    // The laptop keeps writing in epoch 2, and recovery still reads it all:
    // the history the relay can no longer decrypt came back as a snapshot.
    await push(relay, laptop, "e2", "epoch two")
    const fresh = createMemoryDeviceStore()
    await restoreFromRecovery({
      uid,
      code,
      transport: relay.transport,
      store: fresh,
      platform: "web",
      kgIds: [kg],
    })
    const restored = await fresh.readMemories(uid)
    expect(restored.find((m) => m.id === "e2")?.value).toEqual({
      text: "epoch two",
    })
    expect(restored.find((m) => m.id === "before")).toMatchObject({
      value: { text: "before the revoke" },
      updatedAt: 1_000,
    })
    expect(ns).toMatch(/^[0-9a-f]{64}$/)
  })

  it("lets another device adopt the new epoch and keep syncing", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phoneId } = await addPhone(relay, code)
    const tablet = await addPhone(relay, code)
    await revokeDeviceAndRotate({
      uid,
      transport: relay.transport,
      store: laptop,
      targetDeviceId: phoneId,
    })
    await pullAndMerge({ uid, transport: relay.transport, store: tablet.phone })
    await push(relay, tablet.phone, "t", "from the tablet in epoch 2")
    await pullAndMerge({ uid, transport: relay.transport, store: laptop })
    expect(
      (await laptop.readMemories(uid)).find((m) => m.id === "t")?.value
    ).toEqual({ text: "from the tablet in epoch 2" })
  })

  it("freezes a revoked device's history at the watermark", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phone, phoneId } = await addPhone(relay, code)
    await push(relay, phone, "p1", "phone before revoke")
    await revokeDeviceAndRotate({
      uid,
      transport: relay.transport,
      store: laptop,
      targetDeviceId: phoneId,
    })
    const state = await laptop.loadState(uid)
    const ns = Object.keys(state.epochs)[0]!
    expect(state.revokedCutoffs[receiverKey(ns, 1, phoneId)]).toBe(1)
    expect(
      (await laptop.readMemories(uid)).find((m) => m.id === "p1")?.value
    ).toEqual({ text: "phone before revoke" })
  })

  it("does not strand a committed rotation when quorum re-enrollment fails", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phoneId } = await addPhone(relay, code)
    relay.state.brokers = await brokers(3)
    relay.state.failBefore.mpcEnroll = new Error("broker outage")
    const result = await revokeDeviceAndRotate({
      uid,
      transport: relay.transport,
      store: laptop,
      targetDeviceId: phoneId,
      quorum: {
        threshold: 2,
        brokers: relay.state.brokers,
        pinnedMeasure: measure,
        required: true,
      },
    })
    expect(Object.values(result.rotated)).toEqual([2])
    expect(result.mpcErrors).toHaveLength(1)
    const state = await laptop.loadState(uid)
    expect(Object.values(state.epochs)[0]?.epoch).toBe(2)
    expect(state.pendingRotation).toBeNull()
    // The laptop can keep writing in the new epoch.
    await push(relay, laptop, "after", "after the outage")
  })

  it("refuses to rotate when a required quorum cannot be resealed", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phoneId } = await addPhone(relay, code)
    let rotations = 0
    const rotate = relay.transport.rotate
    relay.transport.rotate = async (body) => {
      rotations += 1
      return rotate(body)
    }
    for (const quorum of [
      { brokers: [], pinnedMeasure: measure },
      { brokers: await brokers(3), pinnedMeasure: "" },
    ])
      await expect(
        revokeDeviceAndRotate({
          uid,
          transport: relay.transport,
          store: laptop,
          targetDeviceId: phoneId,
          quorum: { threshold: 2, required: true, ...quorum },
        })
      ).rejects.toMatchObject({ code: "quorum_reseal_unavailable" })
    expect(rotations).toBe(0)
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(
      keybag.roster,
      fromB64(keybag.rootIdentityPub),
      uid
    )
    expect(roster.devices.get(phoneId)?.status).toBe("active")
  })

  // The server reads the same bytes: relay_pg_test.go in the backend's
  // pkg/services/sovereignsync has this hash.
  it("signs a rotation over the keys, the epoch and the owner", async () => {
    const filled = (byte: number, size: number) =>
      toB64(new Uint8Array(size).fill(byte))
    const message = rotationMessage("user-1", {
      deviceId: "dev_" + "ab".repeat(16),
      namespaceId: filled(7, 32),
      newEpoch: 3,
      purgeOldEnvelopes: false,
      keybags: [
        {
          targetDeviceId: "dev_" + "cd".repeat(16),
          hpkeEnc: filled(1, 32),
          hpkeCt: filled(2, 48),
          recoveryWrappedEk: filled(3, 60),
        },
        {
          targetDeviceId: "dev_" + "ef".repeat(16),
          hpkeEnc: filled(4, 32),
          hpkeCt: filled(5, 48),
        },
      ],
    })
    expect(toHex(await sha256(message))).toBe(
      "7d2dc6c5b4b16d03e797931079aa719ac7f8239202e1dae969f4440093fcd7f4"
    )
  })

  it("resumes a revocation whose rotation committed but whose answer was lost", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phoneId } = await addPhone(relay, code)
    // First namespace rotation fails before commit: a plain retry works.
    relay.state.failBefore.rotate = new Error("network")
    await expect(
      revokeDeviceAndRotate({
        uid,
        transport: relay.transport,
        store: laptop,
        targetDeviceId: phoneId,
      })
    ).rejects.toThrow("network")
    // Now the relay commits the REVOKE and epoch 2, but the answer is lost.
    relay.state.failAfter.rotate = new Error("connection reset")
    await expect(
      revokeDeviceAndRotate({
        uid,
        transport: relay.transport,
        store: laptop,
        targetDeviceId: phoneId,
      })
    ).rejects.toThrow("connection reset")
    expect((await laptop.loadState(uid)).pendingRotation).toMatchObject({
      targetDeviceId: phoneId,
    })
    // The phone is revoked on the relay, so only a resume can finish.
    const resumed = await revokeDeviceAndRotate({
      uid,
      transport: relay.transport,
      store: laptop,
      targetDeviceId: phoneId,
    })
    expect(Object.values(resumed.rotated)).toEqual([3])
    expect((await laptop.loadState(uid)).pendingRotation).toBeNull()
    const keybag = await relay.transport.keybag()
    expect(new Set(keybag.epochKeybags.map((row) => row.epoch))).toEqual(
      new Set([3])
    )
    expect(keybag.epochKeybags.map((row) => row.targetDeviceId)).not.toContain(
      phoneId
    )
    // A second call for the finished revocation is refused.
    await expect(
      revokeDeviceAndRotate({
        uid,
        transport: relay.transport,
        store: laptop,
        targetDeviceId: phoneId,
      })
    ).rejects.toMatchObject({ code: "unknown_device" })
  })
})

describe("revoke without namespaces", () => {
  it("still appends the signed revoke to the roster", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phoneId } = await addPhone(relay, code)
    // This laptop holds no namespace keys (e.g. after a shred).
    await shredNamespace({
      uid,
      transport: relay.transport,
      store: laptop,
      namespaceId: Object.keys((await laptop.loadState(uid)).epochs)[0]!,
    })
    const { rotated } = await revokeDeviceAndRotate({
      uid,
      transport: relay.transport,
      store: laptop,
      targetDeviceId: phoneId,
    })
    expect(rotated).toEqual({})
    const keybag = await relay.transport.keybag()
    const roster = await verifyRoster(
      keybag.roster,
      fromB64(keybag.rootIdentityPub),
      uid
    )
    expect(roster.devices.get(phoneId)?.status).toBe("revoked")
  })
})

describe("sync robustness", () => {
  it("splits a delta batch larger than one envelope into several", async () => {
    const { relay, laptop, code } = await enrolled()
    const big = "x".repeat(300 * 1024)
    await pushMemories({
      uid,
      transport: relay.transport,
      store: laptop,
      kgId: kg,
      ops: ["a", "b", "c", "d", "e"].map((id) => ({ id, value: { big } })),
    })
    expect(relay.state.envelopes.length).toBeGreaterThan(1)
    const fresh = createMemoryDeviceStore()
    const { restored } = await restoreFromRecovery({
      uid,
      code,
      transport: relay.transport,
      store: fresh,
      platform: "web",
    })
    expect(restored).toBe(5)
  })

  it("fills envelopes without spilling into padding twice the size", async () => {
    const { relay, laptop } = await enrolled()
    await pushMemories({
      uid,
      transport: relay.transport,
      store: laptop,
      kgId: kg,
      ops: Array.from({ length: 2000 }, (_, i) => ({
        id: String(i),
        value: { text: "x".repeat(100 + (i % 400)) },
      })),
    })
    const sizes = relay.state.envelopes.map(
      (row) => decodeEnvelope(fromB64(row.envelope)).ciphertext.length
    )
    expect(sizes.length).toBeGreaterThan(2)
    // The padded payload and its 16-byte tag.
    expect(Math.max(...sizes)).toBe(256 * 1024 + 16)
  })

  it("checkpoints a finished namespace before a later one fails", async () => {
    const { relay, laptop } = await enrolled()
    await push(relay, laptop, "kept", "kept across the failure")
    const state = await laptop.loadState(uid)
    const ns = Object.keys(state.epochs)[0]!
    await laptop.saveState(uid, { ...state, cursors: {}, receivers: {} })
    await laptop.writeMemories(uid, [])
    const broken = "f".repeat(64)
    const pull = relay.transport.pull
    relay.transport.pull = async (namespaceId, after, limit) => {
      if (namespaceId === broken) throw new Error("relay outage")
      return pull(namespaceId, after, limit)
    }
    await expect(
      pullAndMerge({
        uid,
        transport: relay.transport,
        store: laptop,
        epochKeys: new Map([
          [ns, new Map([[1, fromB64u(state.epochs[ns]!.key)]])],
          [broken, new Map([[1, randomBytes(32)]])],
        ]),
      })
    ).rejects.toThrow("relay outage")
    expect((await laptop.loadState(uid)).cursors[ns]).toBeGreaterThan(0)
    expect(
      (await laptop.readMemories(uid)).find((m) => m.id === "kept")
    ).toBeTruthy()
  })

  it("rewrites the local vault only when a pull changes it", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phone } = await addPhone(relay, code)
    const sync = { uid, transport: relay.transport, store: laptop }
    let writes = 0
    const write = laptop.writeMemories
    laptop.writeMemories = async (...args) => {
      writes++
      return write(...args)
    }
    await push(relay, laptop, "own", "first")
    expect(writes).toBe(1)
    // Its own push comes back once, then nothing does.
    expect((await pullAndMerge(sync)).merged).toBe(1)
    expect((await pullAndMerge(sync)).merged).toBe(0)
    expect(writes).toBe(1)
    await push(relay, phone, "other", "from the phone")
    await pullAndMerge(sync)
    expect(writes).toBe(2)
    await push(relay, phone, "own", "edited on the phone", Date.now() + 1000)
    await pullAndMerge(sync)
    expect(writes).toBe(3)
    const rows = await laptop.readMemories(uid)
    expect(rows.map((m) => m.id).toSorted()).toEqual(["other", "own"])
    expect(rows.find((m) => m.id === "own")?.value).toEqual({
      text: "edited on the phone",
    })
  })

  it("drops a stale watermark when the roster has the device active again", async () => {
    const { relay, laptop, code } = await enrolled()
    const { phone, phoneId } = await addPhone(relay, code)
    await push(relay, phone, "p", "from an active phone")
    const state = await laptop.loadState(uid)
    const ns = Object.keys(state.epochs)[0]!
    const key = receiverKey(ns, 1, phoneId)
    // A watermark left from an earlier enrollment of the same id.
    await laptop.saveState(uid, { ...state, revokedCutoffs: { [key]: 0 } })
    await pullAndMerge({ uid, transport: relay.transport, store: laptop })
    expect((await laptop.loadState(uid)).revokedCutoffs[key]).toBeUndefined()
    expect(
      (await laptop.readMemories(uid)).find((m) => m.id === "p")?.value
    ).toEqual({ text: "from an active phone" })
  })
})

describe("shred", () => {
  it("removes a shredded namespace from a pending revocation", async () => {
    const { relay, laptop } = await enrolled()
    const state = await laptop.loadState(uid)
    const ns = Object.keys(state.epochs)[0]!
    await laptop.saveState(uid, {
      ...state,
      pendingRotation: {
        targetDeviceId: `dev_${"9".repeat(32)}`,
        namespaces: [ns, "e".repeat(64)],
      },
    })
    await shredNamespace({
      uid,
      transport: relay.transport,
      store: laptop,
      namespaceId: ns,
    })
    expect((await laptop.loadState(uid)).pendingRotation?.namespaces).toEqual([
      "e".repeat(64),
    ])
  })

  it("removes the namespace on the relay and locally", async () => {
    const { relay, laptop } = await enrolled()
    await push(relay, laptop, "gone", "forget me")
    const ns = (await laptop.loadState(uid)).namespaces[kg]!
    await shredNamespace({
      uid,
      transport: relay.transport,
      store: laptop,
      namespaceId: ns,
    })
    expect(relay.state.shredded).toEqual([ns])
    expect(relay.state.envelopes).toHaveLength(0)
    expect(relay.state.keybags).toHaveLength(0)
    expect((await relay.transport.status()).namespaces).toEqual([])
    expect(await laptop.readMemories(uid)).toEqual([])
    expect((await laptop.loadState(uid)).epochs[ns]).toBeUndefined()
  })
})
