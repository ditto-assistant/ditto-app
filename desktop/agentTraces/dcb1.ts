/**
 * Client-side zero-knowledge encryption & wire framing for Ditto Desktop's
 * coding-agent trace backup lane (`dcb1`, DITTO-3929).
 *
 * Wire layout (matches backend `pkg/services/agenttracebackup/dcb1.go`):
 *   Bytes  0..3  : magic       = "dcb1"
 *   Byte   4     : version     = 0x01
 *   Byte   5     : compression = 0x00 (none) | 0x01 (deflate)
 *   Bytes  6..7  : flags       = uint16 big-endian (bit 0 = manifest frame)
 *   Bytes  8..19 : nonce       = 12-byte AES-256-GCM CSPRNG IV
 *   Bytes 20..35 : auth_tag    = 16-byte AES-256-GCM tag
 *   Bytes 36..N  : ciphertext  = encrypted payload
 */
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  hkdfSync,
  randomBytes,
} from "node:crypto"
import { deflateRawSync, inflateRawSync } from "node:zlib"
import type { EncryptedBackupManifestV1 } from "./types"

export const DCB1_MAGIC = Buffer.from("dcb1", "ascii")
export const DCB1_VERSION = 1
export const DCB1_COMPRESSION_NONE = 0
export const DCB1_COMPRESSION_DEFLATE = 1
export const DCB1_FLAG_CHUNK = 0
export const DCB1_FLAG_MANIFEST = 1 << 0
export const DCB1_HEADER_SIZE = 36

const CHUNK_ID_RE = /^[0-9a-f]{64}$/

export interface BackupSubkeys {
  readonly chunkIdKey: Buffer
  readonly chunkEncKey: Buffer
  readonly manifestKey: Buffer
}

function assertKey32(key: Uint8Array, label: string): void {
  if (key.length !== 32) {
    throw new Error(`${label} must be 32 bytes (got ${key.length})`)
  }
}

/**
 * Generates a fresh 256-bit client-only Backup Root Key (BRK).
 */
export function generateBackupRootKey(): Buffer {
  return randomBytes(32)
}

/**
 * Derives a Backup Root Key (BRK) from a Local-First Root Key (LFRK) as
 * specified in DITTO-3570 / DITTO-3929.
 */
export function deriveBackupRootKeyFromLFRK(
  lfrk: Uint8Array,
  userId: string
): Buffer {
  assertKey32(lfrk, "LFRK")
  if (!userId) throw new Error("userId is required for BRK derivation")
  return Buffer.from(
    hkdfSync(
      "sha256",
      lfrk,
      Buffer.from("ditto-e2ee-trace-backup-v1", "utf8"),
      Buffer.from(`brk|${userId}`, "utf8"),
      32
    )
  )
}

/**
 * Derives domain-separated subkeys for chunk IDs, chunk encryption, and
 * manifest encryption strictly inside the client boundary.
 */
export function deriveBackupSubkeys(
  brk: Uint8Array,
  userId: string
): BackupSubkeys {
  assertKey32(brk, "BRK")
  if (!userId) throw new Error("userId is required for subkey derivation")
  const salt = Buffer.from("ditto-dcb1-subkeys-v1", "utf8")
  return {
    chunkIdKey: Buffer.from(
      hkdfSync(
        "sha256",
        brk,
        salt,
        Buffer.from(`ditto-dcb1-chunk-id-v1|${userId}`, "utf8"),
        32
      )
    ),
    chunkEncKey: Buffer.from(
      hkdfSync(
        "sha256",
        brk,
        salt,
        Buffer.from(`ditto-dcb1-chunk-enc-v1|${userId}`, "utf8"),
        32
      )
    ),
    manifestKey: Buffer.from(
      hkdfSync(
        "sha256",
        brk,
        salt,
        Buffer.from(`ditto-dcb1-manifest-v1|${userId}`, "utf8"),
        32
      )
    ),
  }
}

/**
 * Computes an opaque, per-user keyed chunk identifier (64 lowercase hex chars).
 * Identical plaintext chunks produce identical chunkIds for the same user
 * (cross-device deduplication) while preventing cross-user confirmation attacks.
 */
export function computeChunkId(
  chunkIdKey: Uint8Array,
  plaintextChunk: Uint8Array
): string {
  assertKey32(chunkIdKey, "chunkIdKey")
  return createHmac("sha256", chunkIdKey).update(plaintextChunk).digest("hex")
}

function lengthPrefixedUtf8(value: string): Buffer {
  const bytes = Buffer.from(value, "utf8")
  if (bytes.length > 0xffff) {
    throw new Error("AAD field exceeds uint16 length limit")
  }
  const lenBuf = Buffer.alloc(2)
  lenBuf.writeUInt16BE(bytes.length, 0)
  return Buffer.concat([lenBuf, bytes, Buffer.from([0x00])])
}

function buildChunkAAD(
  userId: string,
  chunkId: string,
  version: number,
  compression: number,
  flags: number
): Buffer {
  const tail = Buffer.alloc(4)
  tail.writeUInt8(version, 0)
  tail.writeUInt8(compression, 1)
  tail.writeUInt16BE(flags, 2)
  return Buffer.concat([
    Buffer.from("dcb1\0", "ascii"),
    lengthPrefixedUtf8(userId),
    lengthPrefixedUtf8(chunkId),
    tail,
  ])
}

function buildManifestAAD(
  userId: string,
  snapshotId: string,
  deviceId: string,
  version: number,
  compression: number,
  flags: number
): Buffer {
  const tail = Buffer.alloc(4)
  tail.writeUInt8(version, 0)
  tail.writeUInt8(compression, 1)
  tail.writeUInt16BE(flags, 2)
  return Buffer.concat([
    Buffer.from("dcb1-manifest\0", "ascii"),
    lengthPrefixedUtf8(userId),
    lengthPrefixedUtf8(snapshotId),
    lengthPrefixedUtf8(deviceId),
    tail,
  ])
}

function maybeCompress(plaintext: Uint8Array): {
  readonly payload: Buffer
  readonly compression: number
} {
  const raw = Buffer.from(
    plaintext.buffer,
    plaintext.byteOffset,
    plaintext.byteLength
  )
  if (raw.length < 64) {
    return { payload: raw, compression: DCB1_COMPRESSION_NONE }
  }
  const compressed = deflateRawSync(raw, { level: 6 })
  if (compressed.length < raw.length) {
    return { payload: compressed, compression: DCB1_COMPRESSION_DEFLATE }
  }
  return { payload: raw, compression: DCB1_COMPRESSION_NONE }
}

function maybeDecompress(payload: Buffer, compression: number): Buffer {
  if (compression === DCB1_COMPRESSION_NONE) return payload
  if (compression === DCB1_COMPRESSION_DEFLATE) {
    return inflateRawSync(payload)
  }
  throw new Error(`Unsupported dcb1 compression codec: ${compression}`)
}

function sealWithAADBuilder(
  key32: Buffer,
  plaintext: Uint8Array,
  flags: number,
  buildAAD: (compression: number) => Buffer
): Buffer {
  const { payload, compression } = maybeCompress(plaintext)
  const nonce = randomBytes(12)
  const aad = buildAAD(compression)
  const cipher = createCipheriv("aes-256-gcm", key32, nonce)
  cipher.setAAD(aad)
  const ciphertext = Buffer.concat([cipher.update(payload), cipher.final()])
  const tag = cipher.getAuthTag()

  const header = Buffer.alloc(DCB1_HEADER_SIZE)
  DCB1_MAGIC.copy(header, 0)
  header.writeUInt8(DCB1_VERSION, 4)
  header.writeUInt8(compression, 5)
  header.writeUInt16BE(flags, 6)
  nonce.copy(header, 8)
  tag.copy(header, 20)
  return Buffer.concat([header, ciphertext])
}

function openWithAADBuilder(
  key32: Buffer,
  frame: Uint8Array,
  expectedFlags: number,
  buildAAD: (version: number, compression: number, flags: number) => Buffer
): Buffer {
  const buf = Buffer.from(frame.buffer, frame.byteOffset, frame.byteLength)
  if (buf.length < DCB1_HEADER_SIZE) {
    throw new Error("dcb1 frame truncated below header size")
  }
  if (!buf.subarray(0, 4).equals(DCB1_MAGIC)) {
    throw new Error("dcb1 frame missing magic header")
  }
  const version = buf.readUInt8(4)
  if (version !== DCB1_VERSION) {
    throw new Error(`Unsupported dcb1 version: ${version}`)
  }
  const compression = buf.readUInt8(5)
  const flags = buf.readUInt16BE(6)
  if (flags !== expectedFlags) {
    throw new Error(`Unexpected dcb1 flags: 0x${flags.toString(16)}`)
  }
  const nonce = buf.subarray(8, 20)
  const tag = buf.subarray(20, 36)
  const ciphertext = buf.subarray(36)

  const aad = buildAAD(version, compression, flags)
  const decipher = createDecipheriv("aes-256-gcm", key32, nonce)
  decipher.setAAD(aad)
  decipher.setAuthTag(tag)
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ])
  return maybeDecompress(decrypted, compression)
}

function deriveChunkDek(chunkEncKey: Buffer, chunkId: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      chunkEncKey,
      Buffer.from("ditto-dcb1-chunk-dek-v1", "utf8"),
      Buffer.from(`chunk|${chunkId}`, "utf8"),
      32
    )
  )
}

function deriveManifestDek(manifestKey: Buffer, snapshotId: string): Buffer {
  return Buffer.from(
    hkdfSync(
      "sha256",
      manifestKey,
      Buffer.from("ditto-dcb1-manifest-dek-v1", "utf8"),
      Buffer.from(`manifest|${snapshotId}`, "utf8"),
      32
    )
  )
}

/**
 * Encrypts a single plaintext chunk into a `dcb1` binary frame bound to
 * `(userId, chunkId)`.
 */
export function sealChunkFrame(
  subkeys: BackupSubkeys,
  userId: string,
  plaintextChunk: Uint8Array,
  precomputedChunkId?: string
): { readonly chunkId: string; readonly frame: Buffer } {
  const chunkId =
    precomputedChunkId ?? computeChunkId(subkeys.chunkIdKey, plaintextChunk)
  if (!CHUNK_ID_RE.test(chunkId)) {
    throw new Error("Invalid chunkId format")
  }
  const dek = deriveChunkDek(subkeys.chunkEncKey, chunkId)
  const frame = sealWithAADBuilder(
    dek,
    plaintextChunk,
    DCB1_FLAG_CHUNK,
    (compression) =>
      buildChunkAAD(userId, chunkId, DCB1_VERSION, compression, DCB1_FLAG_CHUNK)
  )
  return { chunkId, frame }
}

/**
 * Decrypts a `dcb1` chunk frame and verifies both AEAD authenticity and keyed
 * `chunkId` integrity against the decrypted plaintext.
 */
export function openChunkFrame(
  subkeys: BackupSubkeys,
  userId: string,
  chunkId: string,
  frame: Uint8Array
): Buffer {
  if (!CHUNK_ID_RE.test(chunkId)) {
    throw new Error("Invalid chunkId format")
  }
  const dek = deriveChunkDek(subkeys.chunkEncKey, chunkId)
  const plaintext = openWithAADBuilder(
    dek,
    frame,
    DCB1_FLAG_CHUNK,
    (version, compression, flags) =>
      buildChunkAAD(userId, chunkId, version, compression, flags)
  )
  const verifiedId = computeChunkId(subkeys.chunkIdKey, plaintext)
  if (verifiedId !== chunkId) {
    throw new Error("Decrypted chunk plaintext does not match expected chunkId")
  }
  return plaintext
}

/**
 * Encrypts a snapshot manifest JSON object into a `dcb1` manifest frame.
 */
export function sealManifestFrame(
  subkeys: BackupSubkeys,
  userId: string,
  manifest: EncryptedBackupManifestV1
): Buffer {
  const dek = deriveManifestDek(subkeys.manifestKey, manifest.snapshotId)
  const encoded = Buffer.from(JSON.stringify(manifest), "utf8")
  return sealWithAADBuilder(dek, encoded, DCB1_FLAG_MANIFEST, (compression) =>
    buildManifestAAD(
      userId,
      manifest.snapshotId,
      manifest.deviceId,
      DCB1_VERSION,
      compression,
      DCB1_FLAG_MANIFEST
    )
  )
}

/**
 * Decrypts and validates a `dcb1` snapshot manifest frame.
 */
export function openManifestFrame(
  subkeys: BackupSubkeys,
  userId: string,
  snapshotId: string,
  deviceId: string,
  frame: Uint8Array
): EncryptedBackupManifestV1 {
  const dek = deriveManifestDek(subkeys.manifestKey, snapshotId)
  const plaintext = openWithAADBuilder(
    dek,
    frame,
    DCB1_FLAG_MANIFEST,
    (version, compression, flags) =>
      buildManifestAAD(
        userId,
        snapshotId,
        deviceId,
        version,
        compression,
        flags
      )
  )
  const parsed = JSON.parse(plaintext.toString("utf8")) as unknown
  if (
    !parsed ||
    typeof parsed !== "object" ||
    (parsed as { version?: unknown }).version !== 1 ||
    (parsed as { snapshotId?: unknown }).snapshotId !== snapshotId ||
    (parsed as { deviceId?: unknown }).deviceId !== deviceId ||
    !Array.isArray((parsed as { artifacts?: unknown }).artifacts)
  ) {
    throw new Error("Decrypted dcb1 manifest failed structural validation")
  }
  return parsed as EncryptedBackupManifestV1
}
