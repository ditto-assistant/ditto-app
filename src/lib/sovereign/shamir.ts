/**
 * Shamir secret sharing over GF(2^8) and the Path B quorum enrollment that
 * uses it (DITTO-3566).
 *
 * Path B is opt-in: a user who wants Ditto to keep working on their memories
 * while every device is off splits one namespace epoch key t-of-n (2-of-3 or
 * 3-of-5) and seals each share with HPKE to a key broker that runs a pinned,
 * open-source enclave build. No single broker, and not Ditto's API servers,
 * can rebuild the key; t brokers inside attested enclaves can.
 */
import type { Broker, MpcEnrollRequest } from "@/api/sovereignMemory"
import {
  alloc,
  type Bytes,
  concat,
  copyBytes,
  fromB64,
  fromHex,
  toB64,
  u8,
  zeroize,
} from "./bytes"
import { hpkeSeal, mpcShareInfo } from "./crypto"

// GF(256) with the AES polynomial x^8 + x^4 + x^3 + x + 1 (0x11b), generator 3.
const EXP = new Uint8Array(512)
const LOG = new Uint8Array(256)
{
  let x = 1
  for (let i = 0; i < 255; i++) {
    EXP[i] = x
    LOG[x] = i
    // multiply by 3 = x * 2 ^ x
    let doubled = x << 1
    if (doubled & 0x100) doubled ^= 0x11b
    x = doubled ^ x
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255]!
}

export const gfMul = (a: number, b: number): number =>
  a === 0 || b === 0 ? 0 : EXP[LOG[a]! + LOG[b]!]!

export const gfDiv = (a: number, b: number): number => {
  if (b === 0) throw new RangeError("division by zero in GF(256)")
  if (a === 0) return 0
  return EXP[(LOG[a]! + 255 - LOG[b]!) % 255]!
}

export interface Share {
  /** Evaluation point, 1..255. */
  x: number
  y: Bytes
}

export class ShamirError extends Error {
  constructor(
    readonly code:
      | "bad_threshold"
      | "not_enough_shares"
      | "duplicate_share"
      | "share_length_mismatch"
      | "untrusted_measure"
      | "not_enough_brokers"
      | "zone_concentration",
    message: string = code
  ) {
    super(message)
    this.name = "ShamirError"
  }
}

/** Split `secret` into `total` shares; any `threshold` of them rebuild it. */
export function split(
  secret: Bytes,
  threshold: number,
  total: number
): Share[] {
  if (
    !Number.isInteger(threshold) ||
    !Number.isInteger(total) ||
    threshold < 2 ||
    total < threshold ||
    total > MAX_SHARES
  )
    throw new ShamirError("bad_threshold")
  const shares: Share[] = Array.from({ length: total }, (_, i) => ({
    x: i + 1,
    y: alloc(secret.length),
  }))
  const coefficients = alloc(threshold)
  for (let byte = 0; byte < secret.length; byte++) {
    coefficients[0] = secret[byte]!
    crypto.getRandomValues(coefficients.subarray(1))
    for (const share of shares) {
      // Horner's rule from the highest coefficient down.
      let y = 0
      for (let k = threshold - 1; k >= 0; k--)
        y = gfMul(y, share.x) ^ coefficients[k]!
      share.y[byte] = y
    }
  }
  zeroize(coefficients)
  return shares
}

/** Lagrange interpolation at x = 0. Needs at least `threshold` distinct shares. */
export function combine(shares: readonly Share[], threshold: number): Bytes {
  if (shares.length < threshold || threshold < 2)
    throw new ShamirError("not_enough_shares")
  const used = shares.slice(0, threshold)
  const xs = new Set(used.map((share) => share.x))
  if (xs.size !== used.length || xs.has(0))
    throw new ShamirError("duplicate_share")
  const length = used[0]!.y.length
  if (used.some((share) => share.y.length !== length))
    throw new ShamirError("share_length_mismatch")
  const secret = alloc(length)
  for (let i = 0; i < used.length; i++) {
    // basis_i(0) = prod_{j != i} x_j / (x_j - x_i); subtraction is XOR.
    let basis = 1
    for (let j = 0; j < used.length; j++) {
      if (i === j) continue
      basis = gfMul(basis, gfDiv(used[j]!.x, used[j]!.x ^ used[i]!.x))
    }
    const y = used[i]!.y
    for (let byte = 0; byte < length; byte++)
      secret[byte] = secret[byte]! ^ gfMul(y[byte]!, basis)
  }
  return secret
}

// ---------------------------------------------------------------------------
// Path B quorum enrollment (`POST /mpc/enroll`)
// ---------------------------------------------------------------------------

/** SHA-384 launch measurement size, `sevsnp.MeasurementSize`. */
export const MEASURE_BYTES = 48
/** `mpcbroker.MaxShares`. */
export const MAX_SHARES = 16

/**
 * The enclave launch measurement this build trusts, from
 * `VITE_SOVEREIGN_LAUNCH_MEASURE` (lowercase hex SHA-384 of the reproducible,
 * open-source enclave image). Empty when the build pins none, in which case
 * quorum enrollment stays off. The relay does not report a measurement: the
 * client pins its own and binds it into every share, and each broker refuses
 * an enclave whose attested measurement differs.
 */
export function pinnedLaunchMeasure(): string {
  const value = (import.meta.env?.VITE_SOVEREIGN_LAUNCH_MEASURE ?? "") as string
  return /^[0-9a-f]{96}$/.test(value) ? value : ""
}

/** A share on the wire: `x || y`, as `mpcbroker.Share` encodes it. */
export const encodeShare = (share: Share): Bytes => concat(u8(share.x), share.y)

export function decodeShare(bytes: Bytes): Share {
  if (bytes.length < 2 || bytes[0] === 0)
    throw new ShamirError("share_length_mismatch")
  return { x: bytes[0]!, y: copyBytes(bytes.subarray(1)) }
}

/**
 * Split an epoch key t-of-n across every configured broker and HPKE-seal one
 * share to each, bound (`MPCShareInfo`) to the quorum shape, the pinned
 * enclave image and the root identity. Refuses, before anything is sent,
 * unless this build pins a measurement, the brokers are distinct with valid
 * keys, 2 <= t <= n <= 16, and no host zone would hold a threshold of shares.
 */
export async function buildQuorumEnrollment(input: {
  userId: string
  namespaceId: string
  epoch: number
  epochKey: Bytes
  threshold: number
  brokers: readonly Broker[]
  pinnedMeasure: string
  rootIdentityPub: Bytes
}): Promise<MpcEnrollRequest> {
  if (!/^[0-9a-f]{96}$/.test(input.pinnedMeasure))
    throw new ShamirError("untrusted_measure")
  const pinned = fromHex(input.pinnedMeasure)
  const brokers = [...input.brokers]
  const total = brokers.length
  if (
    total < 2 ||
    total > MAX_SHARES ||
    input.threshold > total ||
    new Set(brokers.map((broker) => broker.id)).size !== total
  )
    throw new ShamirError("not_enough_brokers")
  const perZone = new Map<string, number>()
  for (const broker of brokers) {
    const held = (perZone.get(broker.zone) ?? 0) + 1
    if (held >= input.threshold) throw new ShamirError("zone_concentration")
    perZone.set(broker.zone, held)
  }
  const keys = brokers.map((broker) => fromB64(broker.publicKey))
  if (keys.some((key) => key.length !== 32))
    throw new ShamirError("not_enough_brokers")
  const nsBytes = fromHex(input.namespaceId)
  const shares = split(input.epochKey, input.threshold, total)
  try {
    const sealed = await Promise.all(
      shares.map(async (share, index) => {
        const broker = brokers[index]!
        const plaintext = encodeShare(share)
        try {
          const { enc, ciphertext } = await hpkeSeal(
            keys[index]!,
            mpcShareInfo({
              uid: input.userId,
              namespaceId: nsBytes,
              epoch: input.epoch,
              brokerId: broker.id,
              threshold: input.threshold,
              total,
              pinnedMeasure: pinned,
              rootIdentityPub: input.rootIdentityPub,
            }),
            alloc(0),
            plaintext
          )
          return {
            brokerId: broker.id,
            hpkeEnc: toB64(enc),
            hpkeCt: toB64(ciphertext),
          }
        } finally {
          zeroize(plaintext)
        }
      })
    )
    return {
      namespaceId: toB64(nsBytes),
      pinnedLaunchMeasure: toB64(pinned),
      shares: sealed,
      epoch: input.epoch,
      threshold: input.threshold,
      totalNodes: total,
    }
  } finally {
    for (const share of shares) zeroize(share.y)
  }
}

/** Short, human-checkable form of a measurement for the status panel. */
export const shortMeasure = (measure: string) =>
  measure.length > 16 ? `${measure.slice(0, 8)}…${measure.slice(-8)}` : measure
