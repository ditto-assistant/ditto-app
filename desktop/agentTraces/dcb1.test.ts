import { randomBytes } from "node:crypto"
import { describe, expect, it } from "vitest"
import {
  computeChunkId,
  DCB1_MAGIC,
  deriveBackupRootKeyFromLFRK,
  deriveBackupSubkeys,
  generateBackupRootKey,
  openChunkFrame,
  openManifestFrame,
  sealChunkFrame,
  sealManifestFrame,
} from "./dcb1"
import { chunkBuffer } from "./fastcdc"
import type { EncryptedBackupManifestV1 } from "./types"

function deterministicPseudoRandomBytes(length: number, seed: number): Buffer {
  const buf = Buffer.alloc(length)
  let x = seed >>> 0
  for (let i = 0; i < length; i++) {
    x = (Math.imul(x, 1664525) + 1013904223) >>> 0
    buf[i] = (x >>> 24) & 0xff
  }
  return buf
}

describe("FastCDC and dcb1 client-side encryption", () => {
  it("reuses unchanged FastCDC chunks after appending or prepending data", () => {
    const opts = { minSize: 1024, avgSize: 4096, maxSize: 16384 }
    const base = deterministicPseudoRandomBytes(96 * 1024, 42)
    const appended = Buffer.concat([
      base,
      deterministicPseudoRandomBytes(8 * 1024, 99),
    ])
    const prepended = Buffer.concat([
      deterministicPseudoRandomBytes(3000, 7),
      base,
    ])

    const brk = generateBackupRootKey()
    const subkeys = deriveBackupSubkeys(brk, "user-cdc")
    const baseIds = new Set(
      chunkBuffer(base, opts).map((c) => computeChunkId(subkeys.chunkIdKey, c))
    )
    const appendedIds = chunkBuffer(appended, opts).map((c) =>
      computeChunkId(subkeys.chunkIdKey, c)
    )
    const prependedIds = chunkBuffer(prepended, opts).map((c) =>
      computeChunkId(subkeys.chunkIdKey, c)
    )

    const appendedReuse = appendedIds.filter((id) => baseIds.has(id)).length
    const prependedReuse = prependedIds.filter((id) => baseIds.has(id)).length

    expect(baseIds.size).toBeGreaterThan(8)
    expect(appendedReuse / baseIds.size).toBeGreaterThan(0.85)
    expect(prependedReuse / baseIds.size).toBeGreaterThan(0.75)
  })

  it("derives unlinkable chunk IDs across users and rejects cross-user/tampered frames", () => {
    const lfrkA = randomBytes(32)
    const lfrkB = randomBytes(32)
    const subA = deriveBackupSubkeys(
      deriveBackupRootKeyFromLFRK(lfrkA, "user-a"),
      "user-a"
    )
    const subB = deriveBackupSubkeys(
      deriveBackupRootKeyFromLFRK(lfrkB, "user-b"),
      "user-b"
    )

    const plaintext = Buffer.from(
      "secret prompt discussing sk-proj-live-key-1234567890abcdef and repo architecture",
      "utf8"
    )
    const sealedA = sealChunkFrame(subA, "user-a", plaintext)
    const sealedB = sealChunkFrame(subB, "user-b", plaintext)

    // Keyed HMAC chunk IDs prevent cross-user confirmation attacks.
    expect(sealedA.chunkId).not.toBe(sealedB.chunkId)
    expect(sealedA.frame.subarray(0, 4).equals(DCB1_MAGIC)).toBe(true)
    expect(sealedA.frame.toString("utf8")).not.toContain("secret prompt")
    expect(sealedA.frame.toString("utf8")).not.toContain("sk-proj-live-key")

    // Exact roundtrip for rightful owner.
    const opened = openChunkFrame(
      subA,
      "user-a",
      sealedA.chunkId,
      sealedA.frame
    )
    expect(opened.equals(plaintext)).toBe(true)

    // Cross-user AAD / key rejection.
    expect(() =>
      openChunkFrame(subA, "user-b", sealedA.chunkId, sealedA.frame)
    ).toThrow()
    expect(() =>
      openChunkFrame(subB, "user-a", sealedA.chunkId, sealedA.frame)
    ).toThrow()

    // Tampered ciphertext bit rejection.
    const tampered = Buffer.from(sealedA.frame)
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 0xff
    expect(() =>
      openChunkFrame(subA, "user-a", sealedA.chunkId, tampered)
    ).toThrow()
  })

  it("seals and opens dcb1 encrypted snapshot manifests without leaking metadata", () => {
    const subkeys = deriveBackupSubkeys(generateBackupRootKey(), "user-m")
    const manifest: EncryptedBackupManifestV1 = {
      version: 1,
      snapshotId: "snap_20261213_abcdef",
      deviceId: "dev_macmini_01",
      createdAt: "2026-12-13T14:00:00.000Z",
      scrubbedSecrets: false,
      artifacts: [
        {
          adapterId: "claude_code",
          relativeKey: "claude/projects/top-secret-repo/session-1.jsonl",
          kind: "transcript_jsonl",
          sizeBytes: 4096,
          mtimeMs: 1700000000000,
          sha256Hex: "a".repeat(64),
          chunkIds: ["b".repeat(64)],
          secretFindingsCount: 2,
        },
      ],
    }

    const frame = sealManifestFrame(subkeys, "user-m", manifest)
    expect(frame.subarray(0, 4).equals(DCB1_MAGIC)).toBe(true)
    expect(frame.toString("utf8")).not.toContain("top-secret-repo")
    expect(frame.toString("utf8")).not.toContain("session-1.jsonl")

    const opened = openManifestFrame(
      subkeys,
      "user-m",
      manifest.snapshotId,
      manifest.deviceId,
      frame
    )
    expect(opened).toEqual(manifest)

    // Wrong snapshotId / deviceId in AAD fails authentication.
    expect(() =>
      openManifestFrame(
        subkeys,
        "user-m",
        "snap_other_000000",
        manifest.deviceId,
        frame
      )
    ).toThrow()
  })
})
