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

export const toB64u = (bytes: Uint8Array): string => encodeBase64URL(bytes)
export const fromB64u = (value: string): Bytes => decodeBase64URL(value)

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
