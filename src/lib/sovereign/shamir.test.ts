import "@/test/nodeWebCrypto"
import { describe, expect, it } from "vitest"
import type { Broker } from "@/api/sovereignMemory"
import { copyBytes, fromB64u, randomBytes, toB64u, toHex } from "./bytes"
import { generateKemKey, hpkeOpen, type KemKeyPair } from "./crypto"
import {
  buildQuorumEnrollment,
  combine,
  gfDiv,
  gfMul,
  shareAAD,
  shareInfo,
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
  async function brokers(count: number) {
    const keys: KemKeyPair[] = []
    const list: Broker[] = []
    for (let i = 0; i < count; i++) {
      const kem = await generateKemKey()
      keys.push(kem)
      list.push({
        brokerId: `broker-${i}`,
        region: "us-east",
        status: "healthy",
        kemPub: toB64u(kem.publicKey),
        launchMeasure: measure,
        attestedAt: "2026-12-15T00:00:00Z",
      })
    }
    return { keys, list }
  }

  it("seals 2-of-3 shares that brokers open and recombine", async () => {
    const { keys, list } = await brokers(3)
    const epochKey = randomBytes(32)
    const request = await buildQuorumEnrollment({
      userId: "u",
      namespaceId: "c".repeat(64),
      epoch: 1,
      epochKey: copyBytes(epochKey),
      threshold: 2,
      brokers: list,
      reportedMeasure: measure,
      pinnedMeasure: measure,
    })
    expect(request).toMatchObject({ threshold: 2, total: 3 })
    expect(JSON.stringify(request)).not.toContain(toB64u(epochKey))
    const opened = await Promise.all(
      request.shares.map(async (share, index) => ({
        x: share.x,
        y: await hpkeOpen(
          keys[index]!,
          share.sealed,
          shareInfo(measure, share.brokerId),
          shareAAD("u", "c".repeat(64), 1, share.x)
        ),
      }))
    )
    expect(toHex(combine([opened[0]!, opened[2]!], 2))).toBe(toHex(epochKey))
    // A share opened under another broker's binding fails.
    await expect(
      hpkeOpen(
        keys[0]!,
        request.shares[0]!.sealed,
        shareInfo(measure, "broker-1"),
        shareAAD("u", "c".repeat(64), 1, 1)
      )
    ).rejects.toMatchObject({ code: "unwrap_failed" })
    expect(fromB64u(request.shares[0]!.sealed.enc)).toHaveLength(32)
  })

  it("refuses an unpinned or mismatched launch measurement", async () => {
    const { list } = await brokers(3)
    const base = {
      userId: "u",
      namespaceId: "c".repeat(64),
      epoch: 1,
      epochKey: randomBytes(32),
      threshold: 2,
      brokers: list,
    }
    await expect(
      buildQuorumEnrollment({
        ...base,
        reportedMeasure: measure,
        pinnedMeasure: "",
      })
    ).rejects.toThrow(/untrusted_measure/)
    await expect(
      buildQuorumEnrollment({
        ...base,
        reportedMeasure: "cd".repeat(48),
        pinnedMeasure: measure,
      })
    ).rejects.toThrow(/untrusted_measure/)
    await expect(
      buildQuorumEnrollment({
        ...base,
        brokers: [
          ...list.slice(0, 2),
          { ...list[2]!, launchMeasure: "ee".repeat(48) },
        ],
        reportedMeasure: measure,
        pinnedMeasure: measure,
      })
    ).rejects.toThrow(/untrusted_measure/)
  })

  it("needs enough reachable brokers", async () => {
    const { list } = await brokers(3)
    await expect(
      buildQuorumEnrollment({
        userId: "u",
        namespaceId: "c".repeat(64),
        epoch: 1,
        epochKey: randomBytes(32),
        threshold: 3,
        brokers: list.map((b, i) =>
          i === 0 ? { ...b, status: "offline" } : b
        ),
        reportedMeasure: measure,
        pinnedMeasure: measure,
      })
    ).rejects.toThrow(/not_enough_brokers/)
  })
})
