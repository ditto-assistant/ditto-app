/**
 * Byte helpers shared by the Sovereign Memory client crypto.
 *
 * Every buffer handed to WebCrypto is a `Uint8Array<ArrayBuffer>` so the
 * strict DOM `BufferSource` typing accepts it without casts.
 */
import { decodeBase64URL, encodeBase64URL } from "@/lib/webauthn"

export type Bytes = Uint8Array<ArrayBuffer>

export const alloc = (length: number): Bytes =>
  new Uint8Array(new ArrayBuffer(length))

/**
 * Copy any byte view into a fresh, exactly sized ArrayBuffer-backed array.
 * Uses `ArrayBuffer.isView`, not `instanceof`, because WebCrypto may hand back
 * an ArrayBuffer from another realm (an iframe, or Node's WebCrypto under
 * jsdom), and `instanceof` would misread it as an empty view.
 */
export function copyBytes(input: ArrayBuffer | ArrayBufferView): Bytes {
  const view = ArrayBuffer.isView(input)
    ? new Uint8Array(input.buffer, input.byteOffset, input.byteLength)
    : new Uint8Array(input)
  const out = alloc(view.length)
  out.set(view)
  return out
}

export function randomBytes(length: number): Bytes {
  const out = alloc(length)
  crypto.getRandomValues(out)
  return out
}

export function concat(...parts: Uint8Array[]): Bytes {
  const out = alloc(parts.reduce((sum, part) => sum + part.length, 0))
  let offset = 0
  for (const part of parts) {
    out.set(part, offset)
    offset += part.length
  }
  return out
}

const encoder = new TextEncoder()
const decoder = new TextDecoder("utf-8", { fatal: true })

export const utf8 = (value: string): Bytes => copyBytes(encoder.encode(value))
export const fromUtf8 = (value: Uint8Array): string => decoder.decode(value)

export function u16be(value: number): Bytes {
  if (!Number.isInteger(value) || value < 0 || value > 0xffff)
    throw new RangeError("u16 out of range")
  const out = alloc(2)
  new DataView(out.buffer).setUint16(0, value)
  return out
}

export function u32be(value: number): Bytes {
  if (!Number.isInteger(value) || value < 0 || value > 0xffffffff)
    throw new RangeError("u32 out of range")
  const out = alloc(4)
  new DataView(out.buffer).setUint32(0, value)
  return out
}

export function u64be(value: number | bigint): Bytes {
  const big = BigInt(value)
  if (big < 0n || big > 0xffffffffffffffffn)
    throw new RangeError("u64 out of range")
  const out = alloc(8)
  new DataView(out.buffer).setBigUint64(0, big)
  return out
}

export const u8 = (value: number): Bytes => {
  if (!Number.isInteger(value) || value < 0 || value > 0xff)
    throw new RangeError("u8 out of range")
  return copyBytes(Uint8Array.of(value))
}

export const toHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")

export function fromHex(hex: string): Bytes {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/i.test(hex))
    throw new Error("invalid hex")
  const out = alloc(hex.length / 2)
  for (let i = 0; i < out.length; i++)
    out[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

// The whole vault goes through these on every read and write, so they use the
// browser's own codec (Chrome 140, Safari 18.2, Firefox 133) when it has one.
// The loops below take about 100 times as long.
type Codec = { alphabet: "base64" | "base64url"; omitPadding?: boolean }
const nativeEncode = (
  Uint8Array.prototype as { toBase64?: (options: Codec) => string }
).toBase64
const nativeDecode = (
  Uint8Array as unknown as {
    fromBase64?: (value: string, options: Codec) => Bytes
  }
).fromBase64

export const toB64u = (bytes: Uint8Array): string =>
  nativeEncode
    ? nativeEncode.call(bytes, { alphabet: "base64url", omitPadding: true })
    : encodeBase64URL(bytes)
export function fromB64u(value: string): Bytes {
  if (nativeDecode)
    try {
      return nativeDecode.call(Uint8Array, value, { alphabet: "base64url" })
    } catch {
      // The decoder below also takes standard base64, or reports the error.
    }
  return decodeBase64URL(value)
}

/** Thrown for any malformed base64 input, so callers can map one error. */
export class Base64Error extends Error {
  constructor() {
    super("invalid base64")
    this.name = "Base64Error"
  }
}

/**
 * Standard, padded base64 (RFC 4648 §4). This is how Go's `encoding/json`
 * writes and reads `[]byte`, so every binary field on the relay wire uses it.
 */
export function toB64(bytes: Uint8Array): string {
  if (nativeEncode) return nativeEncode.call(bytes, { alphabet: "base64" })
  let binary = ""
  for (let i = 0; i < bytes.length; i++)
    binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
}

const B64_PATTERN =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/

export function fromB64(value: string): Bytes {
  if (nativeDecode) {
    let out: Bytes
    try {
      out = nativeDecode.call(Uint8Array, value, { alphabet: "base64" })
    } catch {
      throw new Base64Error()
    }
    // It also skips whitespace and allows missing padding, so check that the
    // text has the length and ending these bytes are written with. The pattern
    // below says the same, but took a third of the time of a large pull.
    if (
      value.length !== Math.ceil(out.length / 3) * 4 ||
      value.endsWith("=") !== out.length % 3 > 0
    )
      throw new Base64Error()
    return out
  }
  if (!B64_PATTERN.test(value)) throw new Base64Error()
  let binary: string
  try {
    binary = atob(value)
  } catch {
    throw new Base64Error()
  }
  const out = alloc(binary.length)
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i)
  return out
}

/** Strict base64url decode: rejects lengths and characters `atob` would. */
export function fromB64uStrict(value: string): Bytes {
  if (!/^[A-Za-z0-9_-]*$/.test(value) || value.length % 4 === 1)
    throw new Base64Error()
  try {
    return fromB64u(value)
  } catch {
    throw new Base64Error()
  }
}

/**
 * The relay's canonical context encoding (`sovereigncrypto.Bind`): the domain,
 * then each part, each with a big-endian uint32 length prefix, so no two
 * different tuples encode the same bytes. Used for HPKE info strings, AADs and
 * roster hashes.
 */
export function bind(domain: string, ...parts: Uint8Array[]): Bytes {
  const all = [utf8(domain), ...parts]
  return concat(...all.flatMap((part) => [u32be(part.length), part]))
}

/** Lowercase hex check for fixed-size ids. */
export const isHex = (value: string, bytes: number) =>
  value.length === bytes * 2 && /^[0-9a-f]*$/.test(value)

/** Constant-time over equal lengths; lengths are not secret here. */
export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!
  return diff === 0
}

/** Best-effort wipe of key material held in JS memory. */
export function zeroize(...buffers: (Uint8Array | null | undefined)[]): void {
  for (const buffer of buffers) buffer?.fill(0)
}
