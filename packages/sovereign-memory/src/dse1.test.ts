import "./testing/nodeWebCrypto"
import { describe, expect, it } from "vitest"
import { alloc, concat, randomBytes, toB64, toHex, utf8 } from "./bytes"
import {
  aesGcmSeal,
  generateKemKey,
  generateSigningKey,
  sha256,
  sign,
  type SigningKeyPair,
} from "./crypto"
import {
  buildRosterEntry,
  decodeEnvelope,
  deviceIdFromBytes,
  type Dse1Envelope,
  emptyRoster,
  encodeEnvelope,
  envelopeAAD,
  initialChainKey,
  newSenderState,
  type OpenContext,
  openEnvelope,
  pad,
  ratchetStep,
  receiverKey,
  type ReceiverState,
  sealEnvelope,
  type SenderState,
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
  const deviceId = deviceIdFromBytes(randomBytes(16))
  const entry = await buildRosterEntry({
    roster: emptyRoster(),
    userId: uid,
    action: "ADD",
    deviceId,
    signPub: toB64(device.publicKey),
    kemPub: toB64(kem.publicKey),
    signer: identity,
  })
  const roster = await verifyRoster([entry], identity.publicKey, uid)
  const ek = randomBytes(32)
  let sender: SenderState = await newSenderState(ek, uid, ns, 1, deviceId)
  const raws: Uint8Array<ArrayBuffer>[] = []
  const envelopes: Dse1Envelope[] = []
  for (let i = 0; i < 3; i++) {
    const sealed = await sealEnvelope({
      header: { userId: uid, deviceId, table: "memory_pairs", opKind: 1 },
      sender,
      signingKey: device,
      ops: [{ id: `m${i}`, value: { text: `memory ${i}` } }],
      now: 1_000 + i,
    })
    raws.push(sealed.raw)
    envelopes.push(sealed.envelope)
    sender = sealed.sender
  }
  return {
    identity,
    device,
    deviceId,
    roster,
    ek,
    raws,
    envelopes,
    sender,
    entries: [entry],
  }
}

const context = (
  roster: VerifiedRoster,
  ek: Uint8Array<ArrayBuffer>,
  receivers = new Map<string, ReceiverState>(),
  cutoffs: Record<string, number> = {}
): OpenContext => ({
  userId: uid,
  roster,
  epochKey: (epoch: number) => (epoch === 1 ? ek : undefined),
  receivers,
  revokedCutoff: (key) => cutoffs[key],
})

describe("dse1 envelopes", () => {
  it("round-trips in order through the relay's CBOR encoding", async () => {
    const { roster, ek, raws, envelopes } = await setup()
    const ctx = context(roster, ek)
    for (let i = 0; i < raws.length; i++) {
      expect(decodeEnvelope(raws[i]!)).toEqual(envelopes[i])
      expect(toHex(encodeEnvelope(envelopes[i]!))).toBe(toHex(raws[i]!))
      const { payload } = await openEnvelope(raws[i]!, ctx)
      expect(payload.ops[0]).toEqual({
        id: `m${i}`,
        value: { text: `memory ${i}` },
      })
    }
    // The ciphertext carries no plaintext and uses a fresh key per envelope.
    expect(new TextDecoder().decode(raws[0])).not.toContain("memory 0")
    expect(toHex(envelopes[0]!.nonce)).not.toBe(toHex(envelopes[1]!.nonce))
  })

  it.each([
    ["table", { table: "subjects" as const }],
    ["epoch", { epoch: 2 }],
    ["user", { userId: "user-b" }],
    ["namespace", { namespaceId: "b".repeat(64) }],
    ["op kind", { opKind: 2 as const }],
  ])("rejects a tampered %s", async (_label, change) => {
    const { roster, ek, envelopes } = await setup()
    const tampered = encodeEnvelope({ ...envelopes[0]!, ...change })
    await expect(
      openEnvelope(tampered, { ...context(roster, ek), epochKey: () => ek })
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
      { deviceId: deviceIdFromBytes(randomBytes(16)) },
    ])
      expect(toHex(envelopeAAD({ ...envelopes[0]!, ...change }))).not.toBe(
        toHex(base)
      )
  })

  it("refuses malformed CBOR the relay's parser refuses", async () => {
    const { raws, envelopes } = await setup()
    const truncated = raws[0]!.slice(0, raws[0]!.length - 1)
    expect(() => decodeEnvelope(truncated)).toThrow(/ERR_SYNC_MALFORMED/)
    const trailing = new Uint8Array([...raws[0]!, 0])
    expect(() => decodeEnvelope(trailing)).toThrow(/ERR_SYNC_MALFORMED/)
    expect(() =>
      decodeEnvelope(
        encodeEnvelope({ ...envelopes[0]!, nonce: randomBytes(11) })
      )
    ).toThrow(/ERR_SYNC_MALFORMED/)
    expect(() =>
      decodeEnvelope(
        encodeEnvelope({ ...envelopes[0]!, table: "users" as "opaque" })
      )
    ).toThrow(/ERR_SYNC_MALFORMED/)
  })

  it("accepts only the canonical encoding, so a relay cannot re-encode a signed envelope", async () => {
    const { raws } = await setup()
    const raw = raws[0]!
    // Key 7 (seq) holds 0 as the one-byte head 0x00; widen it to 0x18 0x00.
    const seqAt = raw.indexOf(0x07, 1)
    const widened = new Uint8Array([
      ...raw.subarray(0, seqAt + 1),
      0x18,
      ...raw.subarray(seqAt + 1),
    ])
    expect(() => decodeEnvelope(widened)).toThrow(/ERR_SYNC_MALFORMED/)
    // Swap keys 0 and 1 by re-encoding the map out of order.
    const reordered = new Uint8Array(raw)
    expect(reordered[1]).toBe(0x00)
    reordered[1] = 0x01
    expect(() => decodeEnvelope(reordered)).toThrow(/ERR_SYNC_MALFORMED/)
  })

  it("rejects a correctly signed envelope whose payload lacks the fields callers read", async () => {
    const { roster, ek, deviceId, device } = await setup()
    const header = {
      userId: uid,
      namespaceId: ns,
      epoch: 1,
      deviceId,
      seq: 0,
      table: "memory_pairs" as const,
      opKind: 1 as const,
    }
    const { messageKey } = await ratchetStep(
      await initialChainKey(ek, uid, ns, 1, deviceId)
    )
    const aad = envelopeAAD(header)
    const { nonce, ciphertext } = await aesGcmSeal(
      messageKey,
      pad(utf8(JSON.stringify({ prevEnvHash: "0".repeat(64), ops: [] }))),
      aad
    )
    const deviceSig = await sign(
      device.privateKey,
      await sha256(concat(utf8("dse1-sig"), alloc(1), aad, nonce, ciphertext))
    )
    const raw = encodeEnvelope({ ...header, nonce, ciphertext, deviceSig })
    await expect(openEnvelope(raw, context(roster, ek))).rejects.toMatchObject({
      code: "ERR_SYNC_MALFORMED",
    })
  })

  it("rejects an envelope from a device absent from the roster (ghost)", async () => {
    const { roster, ek, envelopes } = await setup()
    const ghost = encodeEnvelope({
      ...envelopes[0]!,
      deviceId: deviceIdFromBytes(randomBytes(16)),
    })
    await expect(
      openEnvelope(ghost, context(roster, ek))
    ).rejects.toMatchObject({ code: "ERR_SYNC_GHOST_DEVICE" })
  })

  it("rejects a re-signed envelope from a key the roster does not hold", async () => {
    const { roster, ek, deviceId } = await setup()
    // A relay that knows the epoch key still cannot sign for the device.
    const forger = await generateSigningKey()
    const sealed = await sealEnvelope({
      header: { userId: uid, deviceId, table: "memory_pairs", opKind: 1 },
      sender: await newSenderState(ek, uid, ns, 1, deviceId),
      signingKey: forger,
      ops: [{ id: "forged", value: { text: "injected" } }],
    })
    await expect(
      openEnvelope(sealed.raw, context(roster, ek))
    ).rejects.toMatchObject({ code: "ERR_SYNC_BAD_SIGNATURE" })
  })

  it("detects a withheld envelope and a replay", async () => {
    const { roster, ek, raws } = await setup()
    const ctx = context(roster, ek)
    await openEnvelope(raws[0]!, ctx)
    await expect(openEnvelope(raws[2]!, ctx)).rejects.toMatchObject({
      code: "ERR_SYNC_CHAIN_GAP",
    })
    await expect(openEnvelope(raws[0]!, ctx)).rejects.toMatchObject({
      code: "ERR_SYNC_REPLAY",
    })
    await openEnvelope(raws[1]!, ctx)
    await openEnvelope(raws[2]!, ctx)
  })

  it("says which epoch key is missing", async () => {
    const { roster, raws } = await setup()
    await expect(
      openEnvelope(raws[0]!, {
        ...context(roster, randomBytes(32)),
        epochKey: () => undefined,
      })
    ).rejects.toMatchObject({ code: "ERR_SYNC_NO_EPOCH_KEY" })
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
      userId: uid,
      action: "ADD",
      deviceId: deviceIdFromBytes(randomBytes(16)),
      signPub: toB64(relayKey.publicKey),
      kemPub: toB64((await generateKemKey()).publicKey),
      signer: relayKey,
    })
    await expect(
      verifyRoster([...entries, ghost], identity.publicKey, uid)
    ).rejects.toMatchObject({ code: "ERR_ROSTER_UNAUTHORIZED_SIGNER" })
  })

  it("rejects a roster whose first entry is not signed by the root identity", async () => {
    const { identity } = await setup()
    const device: SigningKeyPair = await generateSigningKey()
    const first = await buildRosterEntry({
      roster: emptyRoster(),
      userId: uid,
      action: "ADD",
      deviceId: deviceIdFromBytes(randomBytes(16)),
      signPub: toB64(device.publicKey),
      kemPub: toB64((await generateKemKey()).publicKey),
      signer: device,
    })
    await expect(
      verifyRoster([first], identity.publicKey, uid)
    ).rejects.toMatchObject({ code: "ERR_ROSTER_UNAUTHORIZED_SIGNER" })
  })

  it("rejects reordering, dropped entries and edited fields", async () => {
    const { identity, entries, roster, device } = await setup()
    const secondId = deviceIdFromBytes(randomBytes(16))
    const second = await buildRosterEntry({
      roster,
      userId: uid,
      action: "ADD",
      deviceId: secondId,
      signPub: toB64((await generateSigningKey()).publicKey),
      kemPub: toB64((await generateKemKey()).publicKey),
      signer: device,
    })
    const ok = await verifyRoster([...entries, second], identity.publicKey, uid)
    expect(ok.devices.size).toBe(2)
    expect(ok.devices.get(secondId)?.addedByRoot).toBe(false)
    await expect(
      verifyRoster([second], identity.publicKey, uid)
    ).rejects.toMatchObject({ code: "ERR_ROSTER_BROKEN_CHAIN" })
    await expect(
      verifyRoster(
        [
          entries[0]!,
          {
            ...second,
            deviceKemPub: toB64((await generateKemKey()).publicKey),
          },
        ],
        identity.publicKey,
        uid
      )
    ).rejects.toMatchObject({ code: "ERR_ROSTER_BAD_SIGNATURE" })
  })

  it("refuses a revoked device's envelopes past this device's watermark, including backdated ones", async () => {
    const { identity, entries, roster, deviceId, device, ek, raws, sender } =
      await setup()
    const revoke = await buildRosterEntry({
      roster,
      userId: uid,
      action: "REVOKE",
      deviceId,
      signPub: toB64(device.publicKey),
      kemPub: roster.devices.get(deviceId)!.kemPub,
      signer: identity,
    })
    const after = await verifyRoster(
      [...entries, revoke],
      identity.publicKey,
      uid
    )
    expect(after.devices.get(deviceId)?.status).toBe("revoked")
    expect(after.devices.get(deviceId)?.revokedSeq).toBe(1)

    // The watermark: three envelopes from it had been accepted when this
    // device first saw the revocation. Those stay readable.
    const key = receiverKey(ns, 1, deviceId)
    const receivers = new Map<string, ReceiverState>()
    const cutoffs: Record<string, number> = { [key]: 3 }
    const ctx = context(after, ek, receivers, cutoffs)
    for (const raw of raws) await openEnvelope(raw, ctx)
    // The revoked device still holds epoch 1's key and its signing key, so it
    // can seal a correctly chained envelope and claim an old timestamp.
    const backdated = await sealEnvelope({
      header: { userId: uid, deviceId, table: "memory_pairs", opKind: 1 },
      sender,
      signingKey: device,
      ops: [{ id: "late", value: { text: "written after revocation" } }],
      now: 1,
    })
    await expect(openEnvelope(backdated.raw, ctx)).rejects.toMatchObject({
      code: "ERR_SYNC_REVOKED_DEVICE",
    })
    // No watermark at all means nothing from the revoked device is accepted.
    await expect(
      openEnvelope(raws[0]!, context(after, ek))
    ).rejects.toMatchObject({ code: "ERR_SYNC_REVOKED_DEVICE" })
  })
})
