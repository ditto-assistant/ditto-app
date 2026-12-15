import "@/test/nodeWebCrypto"
import { describe, expect, it } from "vitest"
import type { Broker } from "@/api/sovereignMemory"
import {
  alloc,
  copyBytes,
  fromB64,
  fromHex,
  randomBytes,
  toB64,
  toHex,
} from "./bytes"
import {
  generateKemKey,
  hpkeOpen,
  type KemKeyPair,
  mpcShareInfo,
} from "./crypto"
import {
  buildQuorumEnrollment,
  combine,
  decodeShare,
  gfDiv,
  gfMul,
  split,
} from "./shamir"

const subsets = <T>(items: T[], size: number): T[][] =>
  size === 0
    ? [[]]
    : items.flatMap((item, index) =>
        subsets(items.slice(index + 1), size - 1).map((rest) => [item, ...rest])
      )

describe("GF(256)", () => {
  it("multiplies and divides as inverses", () => {
    expect(gfMul(0x57, 0x83)).toBe(0xc1) // FIPS-197 example
    for (let a = 1; a < 256; a++) expect(gfMul(gfDiv(1, a), a)).toBe(1)
  })
})

describe("Shamir split/combine", () => {
  it.each([
    [2, 3],
    [3, 5],
  ])("%i-of-%i: every threshold subset rebuilds the secret", (t, n) => {
    const secret = randomBytes(32)
    const shares = split(secret, t, n)
    expect(shares).toHaveLength(n)
    for (const subset of subsets(shares, t))
      expect(toHex(combine(subset, t))).toBe(toHex(secret))
  })

  it("fewer shares than the threshold cannot rebuild it", () => {
    const secret = randomBytes(32)
    const shares = split(secret, 3, 5)
    expect(() => combine(shares.slice(0, 2), 3)).toThrow(/not_enough_shares/)
    // Treating two shares as a 2-of-n split yields a different value.
    expect(toHex(combine(shares.slice(0, 2), 2))).not.toBe(toHex(secret))
  })

  it("refuses duplicate shares and bad thresholds", () => {
    const shares = split(randomBytes(16), 2, 3)
    expect(() => combine([shares[0]!, shares[0]!], 2)).toThrow(
      /duplicate_share/
    )
    expect(() => split(randomBytes(16), 1, 3)).toThrow(/bad_threshold/)
    expect(() => split(randomBytes(16), 4, 3)).toThrow(/bad_threshold/)
  })
})

describe("Path B quorum enrollment", () => {
  const measure = "ab".repeat(48)
  const ns = "c".repeat(64)
  const zones = ["gcp-us-east1", "aws-eu-west-1", "hetzner-fsn1"]
  async function brokers(count: number, zoneOf = (i: number) => zones[i % 3]!) {
    const keys: KemKeyPair[] = []
    const list: Broker[] = []
    for (let i = 0; i < count; i++) {
      const kem = await generateKemKey()
      keys.push(kem)
      list.push({
        id: `broker-${i}`,
        zone: zoneOf(i),
        publicKey: toB64(kem.publicKey),
      })
    }
    return { keys, list }
  }
  const identity = randomBytes(32)
  const base = (list: Broker[], epochKey = randomBytes(32)) => ({
    userId: "u",
    namespaceId: ns,
    epoch: 1,
    epochKey,
    threshold: 2,
    brokers: list,
    pinnedMeasure: measure,
    rootIdentityPub: identity,
  })

  it("seals 2-of-3 shares that brokers open under MPCShareInfo and recombine", async () => {
    const { keys, list } = await brokers(3)
    const epochKey = randomBytes(32)
    const request = await buildQuorumEnrollment(base(list, copyBytes(epochKey)))
    expect(request).toMatchObject({
      threshold: 2,
      totalNodes: 3,
      epoch: 1,
      namespaceId: toB64(fromHex(ns)),
      pinnedLaunchMeasure: toB64(fromHex(measure)),
    })
    expect(Object.keys(request.shares[0]!).sort()).toEqual([
      "brokerId",
      "hpkeCt",
      "hpkeEnc",
    ])
    expect(JSON.stringify(request)).not.toContain(toB64(epochKey))
    const info = (brokerId: string) =>
      mpcShareInfo({
        uid: "u",
        namespaceId: fromHex(ns),
        epoch: 1,
        brokerId,
        threshold: 2,
        total: 3,
        pinnedMeasure: fromHex(measure),
        rootIdentityPub: identity,
      })
    const opened = await Promise.all(
      request.shares.map(async (share, index) =>
        decodeShare(
          await hpkeOpen(
            keys[index]!,
            { enc: fromB64(share.hpkeEnc), ciphertext: fromB64(share.hpkeCt) },
            info(share.brokerId),
            alloc(0)
          )
        )
      )
    )
    expect(toHex(combine([opened[0]!, opened[2]!], 2))).toBe(toHex(epochKey))
    // A share opened under another broker's binding fails.
    await expect(
      hpkeOpen(
        keys[0]!,
        {
          enc: fromB64(request.shares[0]!.hpkeEnc),
          ciphertext: fromB64(request.shares[0]!.hpkeCt),
        },
        info("broker-1"),
        alloc(0)
      )
    ).rejects.toMatchObject({ code: "unwrap_failed" })
    expect(fromB64(request.shares[0]!.hpkeEnc)).toHaveLength(32)
  })

  it("refuses a build that pins no 48-byte launch measurement", async () => {
    const { list } = await brokers(3)
    for (const pinnedMeasure of ["", "ab".repeat(32), "AB".repeat(48)])
      await expect(
        buildQuorumEnrollment({ ...base(list), pinnedMeasure })
      ).rejects.toThrow(/untrusted_measure/)
  })

  it("needs enough distinct brokers and refuses a zone holding a threshold", async () => {
    const { list } = await brokers(3)
    await expect(
      buildQuorumEnrollment({ ...base(list.slice(0, 1)) })
    ).rejects.toThrow(/not_enough_brokers/)
    await expect(
      buildQuorumEnrollment({ ...base(list), threshold: 4 })
    ).rejects.toThrow(/not_enough_brokers/)
    await expect(
      buildQuorumEnrollment({ ...base([list[0]!, list[0]!, list[1]!]) })
    ).rejects.toThrow(/not_enough_brokers/)
    const sameZone = await brokers(3, (i) => (i < 2 ? "gcp" : "aws"))
    await expect(buildQuorumEnrollment(base(sameZone.list))).rejects.toThrow(
      /zone_concentration/
    )
  })
})
