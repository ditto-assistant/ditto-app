import "@/test/nodeWebCrypto"
import { describe, expect, it } from "vitest"
import type { Dse1Envelope } from "@/api/sovereignMemory"
import { Dse1EnvelopeSchema } from "@/api/sovereignMemory"
import { randomBytes, toB64u, toHex, utf8 } from "./bytes"
import {
  generateKemKey,
  generateSigningKey,
  type SigningKeyPair,
} from "./crypto"
import {
  buildRosterEntry,
  emptyRoster,
  envelopeAAD,
  newSenderState,
  openEnvelope,
  pad,
  type ReceiverState,
  sealEnvelope,
  unpad,
  type VerifiedRoster,
  verifyRoster,
} from "./dse1"

const uid = "user-a"
const ns = "a".repeat(64)

async function setup() {
  const identity = await generateSigningKey()
  const device = await generateSigningKey()
  const kem = await generateKemKey()
  const deviceId = toHex(randomBytes(16))
  const entry = await buildRosterEntry({
    roster: emptyRoster(),
    action: "add",
    deviceId,
    platform: "web",
    signPub: toB64u(device.publicKey),
    kemPub: toB64u(kem.publicKey),
    signer: identity,
  })
  const roster = await verifyRoster([entry], toB64u(identity.publicKey))
  const ek = randomBytes(32)
  let sender = await newSenderState(ek, uid, ns, 1, deviceId)
  const envelopes: Dse1Envelope[] = []
  for (let i = 0; i < 3; i++) {
    const sealed = await sealEnvelope({
      header: { userId: uid, deviceId, table: "memory_pairs", opKind: 1 },
      sender,
      signingKey: device,
      ops: [{ id: `m${i}`, value: { text: `memory ${i}` } }],
      now: 1_000 + i,
    })
    envelopes.push(sealed.envelope)
    sender = sealed.sender
  }
  return { identity, device, deviceId, roster, ek, envelopes, entries: [entry] }
}

const context = (
  roster: VerifiedRoster,
  ek: Uint8Array<ArrayBuffer>,
  receivers = new Map<string, ReceiverState>()
) => ({
  userId: uid,
  roster,
  epochKey: (epoch: number) => (epoch === 1 ? ek : undefined),
  receivers,
})

describe("dse1 envelopes", () => {
  it("round-trips in order and matches the wire schema", async () => {
    const { roster, ek, envelopes } = await setup()
    const ctx = context(roster, ek)
    for (let i = 0; i < envelopes.length; i++) {
      expect(Dse1EnvelopeSchema.parse(envelopes[i])).toEqual(envelopes[i])
      const payload = await openEnvelope(envelopes[i]!, ctx)
      expect(payload.ops[0]).toEqual({
        id: `m${i}`,
        value: { text: `memory ${i}` },
      })
    }
    // The ciphertext carries no plaintext and uses a fresh key per envelope.
    expect(JSON.stringify(envelopes)).not.toContain("memory 0")
    expect(envelopes[0]!.nonce).not.toBe(envelopes[1]!.nonce)
  })

  it.each([
    ["table", { table: "subjects" as const }],
    ["epoch", { epoch: 2 }],
    ["user", { userId: "user-b" }],
    ["namespace", { namespaceId: "b".repeat(64) }],
    ["op kind", { opKind: 2 as const }],
  ])("rejects a tampered %s", async (_label, change) => {
    const { roster, ek, envelopes } = await setup()
    const tampered = { ...envelopes[0]!, ...change }
    await expect(
      openEnvelope(tampered, {
        ...context(roster, ek),
        epochKey: () => ek,
      })
    ).rejects.toMatchObject({
      code: expect.stringMatching(/ERR_SYNC_(BAD_SIGNATURE|AAD_MISMATCH)/),
    })
  })

  it("binds every header field into the AAD", async () => {
    const { envelopes } = await setup()
    const base = envelopeAAD(envelopes[0]!)
    for (const change of [
      { seq: 9 },
      { table: "subjects" as const },
      { epoch: 7 },
      { deviceId: "f".repeat(32) },
    ])
      expect(toHex(envelopeAAD({ ...envelopes[0]!, ...change }))).not.toBe(
        toHex(base)
      )
  })

  it("rejects an envelope from a device absent from the roster (ghost)", async () => {
    const { roster, ek, envelopes } = await setup()
    const ghost = { ...envelopes[0]!, deviceId: "e".repeat(32) }
    await expect(
      openEnvelope(ghost, context(roster, ek))
    ).rejects.toMatchObject({ code: "ERR_SYNC_GHOST_DEVICE" })
  })

  it("rejects a re-signed envelope from a key the roster does not hold", async () => {
    const { roster, ek, envelopes } = await setup()
    // A relay that knows the epoch key still cannot sign for the device.
    const forger = await generateSigningKey()
    const { deviceId } = envelopes[0]!
    const sealed = await sealEnvelope({
      header: { userId: uid, deviceId, table: "memory_pairs", opKind: 1 },
      sender: await newSenderState(ek, uid, ns, 1, deviceId),
      signingKey: forger,
      ops: [{ id: "forged", value: { text: "injected" } }],
    })
    await expect(
      openEnvelope(sealed.envelope, context(roster, ek))
    ).rejects.toMatchObject({ code: "ERR_SYNC_BAD_SIGNATURE" })
  })

  it("detects a withheld envelope and a replay", async () => {
    const { roster, ek, envelopes } = await setup()
    const ctx = context(roster, ek)
    await openEnvelope(envelopes[0]!, ctx)
    await expect(openEnvelope(envelopes[2]!, ctx)).rejects.toMatchObject({
      code: "ERR_SYNC_CHAIN_GAP",
    })
    await expect(openEnvelope(envelopes[0]!, ctx)).rejects.toMatchObject({
      code: "ERR_SYNC_REPLAY",
    })
    await openEnvelope(envelopes[1]!, ctx)
    await openEnvelope(envelopes[2]!, ctx)
  })

  it("pads to buckets and unpads exactly", () => {
    for (const size of [0, 1, 255, 256, 1000]) {
      const data = randomBytes(size)
      const padded = pad(data)
      expect(padded.length).toBeGreaterThanOrEqual(256)
      expect(Math.log2(padded.length) % 1).toBe(0)
      expect(toHex(unpad(padded))).toBe(toHex(data))
    }
    expect(() => unpad(utf8("no marker\0\0"))).toThrow()
  })
})

describe("signed device roster", () => {
  it("rejects a ghost device the relay appends with its own key", async () => {
    const { identity, entries, roster } = await setup()
    const relayKey = await generateSigningKey()
    const ghost = await buildRosterEntry({
      roster,
      action: "add",
      deviceId: "d".repeat(32),
      platform: "desktop",
      signPub: toB64u(relayKey.publicKey),
      kemPub: toB64u((await generateKemKey()).publicKey),
      signer: relayKey,
    })
    await expect(
      verifyRoster([...entries, ghost], toB64u(identity.publicKey))
    ).rejects.toMatchObject({ code: "ERR_ROSTER_UNAUTHORIZED_SIGNER" })
  })

  it("rejects a roster whose first entry is not signed by the root identity", async () => {
    const { identity } = await setup()
    const device: SigningKeyPair = await generateSigningKey()
    const first = await buildRosterEntry({
      roster: emptyRoster(),
      action: "add",
      deviceId: "1".repeat(32),
      platform: "web",
      signPub: toB64u(device.publicKey),
      kemPub: toB64u((await generateKemKey()).publicKey),
      signer: device,
    })
    await expect(
      verifyRoster([first], toB64u(identity.publicKey))
    ).rejects.toMatchObject({ code: "ERR_ROSTER_UNAUTHORIZED_SIGNER" })
  })

  it("rejects reordering, dropped entries and edited fields", async () => {
    const { identity, entries, roster, device } = await setup()
    const second = await buildRosterEntry({
      roster,
      action: "add",
      deviceId: "2".repeat(32),
      platform: "android",
      signPub: toB64u((await generateSigningKey()).publicKey),
      kemPub: toB64u((await generateKemKey()).publicKey),
      signer: device,
    })
    const pub = toB64u(identity.publicKey)
    const ok = await verifyRoster([...entries, second], pub)
    expect(ok.devices.size).toBe(2)
    expect(ok.devices.get("2".repeat(32))?.addedByRoot).toBe(false)
    await expect(verifyRoster([second], pub)).rejects.toMatchObject({
      code: "ERR_ROSTER_BROKEN_CHAIN",
    })
    await expect(
      verifyRoster([entries[0]!, { ...second, platform: "ios" }], pub)
    ).rejects.toMatchObject({ code: "ERR_ROSTER_BAD_SIGNATURE" })
  })

  it("marks revoked devices and refuses their new-epoch envelopes", async () => {
    const { identity, entries, roster, deviceId, device, ek, envelopes } =
      await setup()
    const revoke = await buildRosterEntry({
      roster,
      action: "revoke",
      deviceId,
      platform: "web",
      signPub: toB64u(device.publicKey),
      kemPub: roster.devices.get(deviceId)!.kemPub,
      signer: identity,
      now: new Date(5_000),
    })
    const after = await verifyRoster(
      [...entries, revoke],
      toB64u(identity.publicKey)
    )
    expect(after.devices.get(deviceId)?.status).toBe("revoked")
    await expect(
      openEnvelope(envelopes[0]!, { ...context(after, ek), latestEpoch: 1 })
    ).rejects.toMatchObject({ code: "ERR_SYNC_REVOKED_DEVICE" })
    // History from before the rotation still opens.
    const payload = await openEnvelope(envelopes[0]!, {
      ...context(after, ek),
      latestEpoch: 2,
    })
    expect(payload.ops[0]?.id).toBe("m0")
  })
})
