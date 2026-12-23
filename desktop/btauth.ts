import { createHash } from "node:crypto"
import { ss58Encode } from "./localWallet"

/**
 * Bittensor btauth/1 (bt.http_auth) request signing for Ditto Desktop's
 * no-sign-in gamma path (Gamma Integration Standard V1.3 §4, §4a;
 * DITTO-2803). The wire format follows the SDK's normative "Signed
 * requests" guide byte for byte: the signature covers the UTF-8 bytes of
 * exactly eight lines joined by "\n", with no trailing newline.
 *
 * This module only builds payloads and headers. Keys stay in the main
 * process (gammaWallet.ts); nothing here is reachable from the renderer.
 */

export const BTAUTH_TAG = "btauth/1"
export const BTAUTH_HEADER = {
  version: "X-Bittensor-Version",
  hotkey: "X-Bittensor-Hotkey",
  receiver: "X-Bittensor-Receiver",
  nonce: "X-Bittensor-Nonce",
  crypto: "X-Bittensor-Crypto",
  signature: "X-Bittensor-Signature",
} as const

export type BtauthScheme = "sr25519" | "ed25519"

/** A hotkey that can sign raw bytes. The secret never leaves `sign`. */
export interface BtauthSigner {
  readonly scheme: BtauthScheme
  readonly address: string
  /** 0x + lowercase hex signature over exactly these bytes. */
  sign(message: Uint8Array): Promise<string> | string
}

export function sha256Hex(body: Uint8Array): string {
  return createHash("sha256").update(body).digest("hex")
}

/**
 * The request target in its wire (percent-encoded) form: path plus ?query,
 * exactly as fetch will send it. WHATWG URL serializes `pathname` and
 * `search` already percent-encoded, and fetch sends those same bytes.
 */
export function requestTarget(url: URL | string): string {
  const parsed = typeof url === "string" ? new URL(url) : url
  return `${parsed.pathname || "/"}${parsed.search}`
}

export interface PayloadInput {
  scheme: BtauthScheme
  method: string
  target: string
  body: Uint8Array
  nonce: string
  sender: string
  /** The receiver hotkey; "-" means unbound (Ditto refuses unbound). */
  receiver: string
}

/** The exact btauth/1 payload bytes. */
export function btauthPayload(input: PayloadInput): Uint8Array {
  if (!/^\d+$/.test(input.nonce)) throw new Error("btauth: nonce is decimal")
  if (/[\r\n]/.test(input.target) || !input.target.startsWith("/"))
    throw new Error("btauth: request target must be a single-line path")
  const lines = [
    BTAUTH_TAG,
    input.scheme,
    input.method.toUpperCase(),
    input.target,
    sha256Hex(input.body),
    input.nonce,
    input.sender,
    input.receiver || "-",
  ]
  return new TextEncoder().encode(lines.join("\n"))
}

let lastNonce = 0n

/**
 * A fresh unix-nanosecond nonce for every attempt. It is kept as a decimal
 * string end to end (it exceeds Number.MAX_SAFE_INTEGER), and it strictly
 * increases within this process so two requests in the same millisecond
 * never share one.
 */
export function freshNonce(nowMs: number = Date.now()): string {
  let next = BigInt(Math.floor(nowMs)) * 1_000_000n
  if (next <= lastNonce) next = lastNonce + 1n
  lastNonce = next
  return next.toString()
}

export interface SignRequestInput {
  method: string
  url: URL | string
  body?: Uint8Array
  receiver: string
  nonce?: string
}

/** The six (five for sr25519) btauth/1 headers for one request. */
export async function btauthHeaders(
  signer: BtauthSigner,
  input: SignRequestInput
): Promise<Record<string, string>> {
  // Ditto always names its publisher hotkey, and the header must carry the
  // exact receiver the payload signs, so an unbound request ("" or "-") is
  // refused rather than signed as "-" under a header that disagrees.
  if (!isSs58Address(input.receiver))
    throw new Error("btauth: the receiver must be an SS58 hotkey")
  const nonce = input.nonce ?? freshNonce()
  const payload = btauthPayload({
    scheme: signer.scheme,
    method: input.method,
    target: requestTarget(input.url),
    body: input.body ?? new Uint8Array(),
    nonce,
    sender: signer.address,
    receiver: input.receiver,
  })
  const signature = await signer.sign(payload)
  if (!/^0x[0-9a-f]{128}$/.test(signature))
    throw new Error("btauth: signer returned a malformed signature")
  const headers: Record<string, string> = {
    [BTAUTH_HEADER.version]: "1",
    [BTAUTH_HEADER.hotkey]: signer.address,
    [BTAUTH_HEADER.receiver]: input.receiver,
    [BTAUTH_HEADER.nonce]: nonce,
    [BTAUTH_HEADER.signature]: signature,
  }
  // Omitted entirely for sr25519, per the wire format.
  if (signer.scheme === "ed25519") headers[BTAUTH_HEADER.crypto] = "ed25519"
  return headers
}

// --- SS58 decode ---------------------------------------------------------

const BASE58_ALPHABET =
  "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"

function base58Decode(text: string): Uint8Array | null {
  let value = 0n
  for (const char of text) {
    const digit = BASE58_ALPHABET.indexOf(char)
    if (digit < 0) return null
    value = value * 58n + BigInt(digit)
  }
  const bytes: number[] = []
  while (value > 0n) {
    bytes.unshift(Number(value & 0xffn))
    value >>= 8n
  }
  for (const char of text) {
    if (char !== "1") break
    bytes.unshift(0)
  }
  return Uint8Array.from(bytes)
}

/**
 * The 32-byte public key of a one-byte-prefix SS58 address, or null when the
 * text is not one (bad alphabet, length or checksum).
 */
export function ss58Decode(address: unknown): Uint8Array | null {
  if (
    typeof address !== "string" ||
    !/^[1-9A-HJ-NP-Za-km-z]{46,48}$/.test(address)
  )
    return null
  const raw = base58Decode(address)
  if (!raw || raw.length !== 35 || raw[0] > 63) return null
  const publicKey = raw.subarray(1, 33)
  try {
    if (ss58Encode(publicKey, raw[0]) !== address) return null
  } catch {
    return null
  }
  return new Uint8Array(publicKey)
}

/** Whether text is a valid SS58 address. */
export const isSs58Address = (address: unknown): address is string =>
  ss58Decode(address) !== null
