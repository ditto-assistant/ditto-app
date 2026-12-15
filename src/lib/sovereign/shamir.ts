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
  fromB64u,
  u32be,
  u8,
  utf8,
  zeroize,
} from "./bytes"
import { hpkeSeal } from "./crypto"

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
      | "not_enough_brokers",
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
    total > 255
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
// Path B quorum enrollment
// ---------------------------------------------------------------------------

/**
 * The enclave launch measurement this build trusts, from
 * `VITE_SOVEREIGN_LAUNCH_MEASURE` (lowercase hex SHA-384 of the reproducible,
 * open-source enclave image). Empty when the build pins none, in which case
 * quorum enrollment stays off: the client never takes the relay's word for
 * which code a broker runs.
 */
export function pinnedLaunchMeasure(): string {
  const value = (import.meta.env?.VITE_SOVEREIGN_LAUNCH_MEASURE ?? "") as string
  return /^[0-9a-f]{64,128}$/.test(value) ? value : ""
}

export const shareInfo = (launchMeasure: string, brokerId: string) =>
  utf8(`ditto-sovereign-mpc-v1|${launchMeasure}|${brokerId}`)

export const shareAAD = (
  userId: string,
  namespaceId: string,
  epoch: number,
  x: number
) =>
  concat(
    utf8("ditto-sovereign-mpc-share"),
    alloc(1),
    utf8(userId),
    alloc(1),
    utf8(namespaceId),
    alloc(1),
    u32be(epoch),
    u8(x)
  )

/**
 * Split an epoch key t-of-n and seal each share to one attested broker.
 * Refuses unless the relay-reported measurement and every chosen broker's
 * measurement equal the build's pinned one, and enough healthy brokers exist.
 */
export async function buildQuorumEnrollment(input: {
  userId: string
  namespaceId: string
  epoch: number
  epochKey: Bytes
  threshold: number
  brokers: readonly Broker[]
  reportedMeasure: string
  pinnedMeasure: string
}): Promise<MpcEnrollRequest> {
  const pinned = input.pinnedMeasure
  if (!pinned || input.reportedMeasure !== pinned)
    throw new ShamirError("untrusted_measure")
  const eligible = input.brokers.filter(
    (broker) => broker.status !== "offline" && broker.launchMeasure === pinned
  )
  if (input.brokers.some((broker) => broker.launchMeasure !== pinned))
    throw new ShamirError("untrusted_measure")
  if (eligible.length < input.threshold || eligible.length < 2)
    throw new ShamirError("not_enough_brokers")
  const shares = split(input.epochKey, input.threshold, eligible.length)
  try {
    const sealed = await Promise.all(
      shares.map(async (share, index) => {
        const broker = eligible[index]!
        return {
          brokerId: broker.brokerId,
          x: share.x,
          sealed: await hpkeSeal(
            fromB64u(broker.kemPub),
            shareInfo(pinned, broker.brokerId),
            shareAAD(input.userId, input.namespaceId, input.epoch, share.x),
            copyBytes(share.y)
          ),
        }
      })
    )
    return {
      namespaceId: input.namespaceId,
      epoch: input.epoch,
      threshold: input.threshold,
      total: eligible.length,
      launchMeasure: pinned,
      shares: sealed,
    }
  } finally {
    for (const share of shares) zeroize(share.y)
  }
}

/** Short, human-checkable form of a measurement for the status panel. */
export const shortMeasure = (measure: string) =>
  measure.length > 16 ? `${measure.slice(0, 8)}…${measure.slice(-8)}` : measure
