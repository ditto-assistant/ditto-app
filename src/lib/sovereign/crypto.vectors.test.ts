/**
 * Golden vectors from the relay's own Go reference code (backend PR #6205,
 * `pkg/services/sovereignsync/{sovereigncrypto,dse1}`, `mpcbroker`), so this
 * client and the relay agree byte for byte on every construction the other
 * side checks or a second client must reproduce. Regenerate with the
 * generator described in `__fixtures__/README.md`.
 */
import "@/test/nodeWebCrypto"
import { describe, expect, it } from "vitest"
import type { RosterEntryWire } from "@/api/sovereignMemory"
import vectors from "./__fixtures__/go-reference-vectors.json"
import { alloc, fromB64, fromHex, toB64, toHex, utf8 } from "./bytes"
import {
  aesGcmOpen,
  deriveRecoveryKek,
  deriveRootKeys,
  epochKeybagInfo,
  hpkeOpen,
  mpcShareInfo,
  namespaceId,
  rootWrapAAD,
  unwrapRoot,
  x25519FromSeed,
} from "./crypto"
import {
  decodeEnvelope,
  encodeEnvelope,
  envelopeAAD,
  initialChainKey,
  ratchetStep,
  rosterEntryHash,
  unpad,
  verifyEnvelopeSignature,
  verifyRoster,
} from "./dse1"
import { combine, decodeShare } from "./shamir"
import { keybagCommitment } from "./vault"

const v = vectors
const b = (value: string) => fromB64(value)

async function messageKey(seq: number) {
  let chain = await initialChainKey(
    b(v.epochKey),
    v.uid,
    toHex(b(v.namespaceId)),
    1,
    v.deviceId
  )
  for (let i = 0; i < seq; i++) chain = (await ratchetStep(chain)).nextChainKey
  return (await ratchetStep(chain)).messageKey
}

describe("Go reference vectors", () => {
  it("derives the recovery KEK, opens Go's root wraps and re-derives the root keys", async () => {
    const kek = await deriveRecoveryKek(v.recoveryCode)
    expect(toB64(kek)).toBe(v.recoveryKek)
    const lfrk = await unwrapRoot(
      kek,
      v.wrappedRecovery,
      rootWrapAAD(v.uid, "recovery", 1)
    )
    expect(toB64(lfrk)).toBe(v.lfrk)
    // Go's reference wraps a passkey factor directly under the PRF output.
    expect(
      toB64(
        await unwrapRoot(
          b(v.prf),
          v.wrappedPasskeyPrf,
          rootWrapAAD(v.uid, "passkey_prf", 1)
        )
      )
    ).toBe(v.lfrk)
    const root = await deriveRootKeys(lfrk, v.uid)
    expect(toB64(root.identity.publicKey)).toBe(v.identityPub)
    expect(await namespaceId(root.metaKey, v.kgId)).toBe(
      toHex(b(v.namespaceId))
    )
  })

  it("opens a Go-sealed epoch keybag with the device's X25519 key", async () => {
    const kem = await x25519FromSeed(b(v.deviceKemPriv))
    expect(toB64(kem.publicKey)).toBe(v.deviceKemPub)
    const ek = await hpkeOpen(
      kem,
      { enc: b(v.keybagHpkeEnc), ciphertext: b(v.keybagHpkeCt) },
      epochKeybagInfo(v.uid, b(v.namespaceId), 1, v.deviceId),
      alloc(0)
    )
    expect(toB64(ek)).toBe(v.epochKey)
  })

  it("verifies Go's signed roster with the same entry hashes and head", async () => {
    for (const [index, entry] of v.roster.entries()) {
      const { signature: _signature, ...unsigned } = entry
      expect(
        toB64(
          await rosterEntryHash(
            unsigned as Omit<RosterEntryWire, "signature">,
            v.uid
          )
        )
      ).toBe(v.rosterHashes[index])
    }
    const roster = await verifyRoster(
      v.roster as never,
      b(v.identityPub),
      v.uid
    )
    expect(roster.headHash).toBe(toHex(b(v.rosterHead)))
    expect(roster.devices.get(v.deviceId)?.status).toBe("active")
    expect(roster.devices.get(v.roster[1]!.deviceId)?.status).toBe("revoked")
    // The same chain under another user id does not verify.
    await expect(
      verifyRoster(v.roster as never, b(v.identityPub), "someone-else")
    ).rejects.toMatchObject({ code: "ERR_ROSTER_BAD_SIGNATURE" })
  })

  it("parses, verifies, opens and re-encodes Go's dse1 envelope byte for byte", async () => {
    const raw = b(v.envelope)
    const envelope = decodeEnvelope(raw)
    expect(envelope).toMatchObject({
      userId: v.uid,
      namespaceId: toHex(b(v.namespaceId)),
      deviceId: v.deviceId,
      epoch: 1,
      seq: 2,
      table: "memory_pairs",
      opKind: 1,
    })
    expect(toB64(envelopeAAD(envelope))).toBe(v.envelopeAad)
    expect(toHex(encodeEnvelope(envelope))).toBe(toHex(raw))
    const signPub = v.roster[0]!.deviceSignPub
    expect(await verifyEnvelopeSignature(envelope, b(signPub))).toBe(true)
    expect(toB64(await messageKey(0))).toBe(v.messageKey0)
    expect(toB64(await messageKey(3))).toBe(v.messageKey3)
    const plaintext = await aesGcmOpen(
      await messageKey(2),
      envelope.nonce,
      envelope.ciphertext,
      envelopeAAD(envelope)
    )
    expect(new TextDecoder().decode(unpad(plaintext))).toBe(
      '{"hello":"sovereign"}'
    )
    // A flipped header bit breaks the signature the relay checks.
    expect(
      await verifyEnvelopeSignature({ ...envelope, seq: 3 }, b(signPub))
    ).toBe(false)
  })

  it("recombines Go's Shamir shares and opens a broker share sealed by Go", async () => {
    const ek = combine([decodeShare(b(v.share0)), decodeShare(b(v.share1))], 2)
    expect(toB64(ek)).toBe(v.epochKey)
    const broker = await x25519FromSeed(b(v.brokerPriv))
    expect(toB64(broker.publicKey)).toBe(v.brokerPub)
    const share = await hpkeOpen(
      broker,
      { enc: b(v.shareHpkeEnc), ciphertext: b(v.shareHpkeCt) },
      mpcShareInfo({
        uid: v.uid,
        namespaceId: b(v.namespaceId),
        epoch: 1,
        brokerId: "broker-a",
        threshold: 2,
        total: 3,
        pinnedMeasure: b(v.pinnedMeasure),
        rootIdentityPub: b(v.identityPub),
      }),
      alloc(0)
    )
    expect(toB64(share)).toBe(v.share0)
  })

  it("computes the enrollment receipt's keybag commitment", async () => {
    expect(
      await keybagCommitment({
        uid: v.uid,
        rootVersion: 1,
        rootIdentityPub: b(v.identityPub),
        wrappedPasskeyPrf: b(v.wrappedPasskeyPrf),
        passkeyPrfSalt: b(v.passkeyPrfSalt),
        wrappedRecovery: b(v.wrappedRecovery),
      })
    ).toBe(v.keybagCommitment)
    expect(fromHex(v.keybagCommitment)).toHaveLength(32)
    expect(utf8(v.recoveryCode)).toHaveLength(74)
  })
})
