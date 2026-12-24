/**
 * Deterministic FastCDC (Fast Content-Defined Chunking) using a 64-bit Gear
 * rolling hash with normalized chunking masks.
 *
 * Defaults match the DITTO-3929 architecture RFC:
 *   minSize = 64 KiB, avgSize = 256 KiB, maxSize = 1 MiB.
 *
 * Why FastCDC: appending turns to large JSONL transcripts or modifying pages in
 * multi-hundred-MB SQLite databases shifts byte offsets, which breaks fixed-size
 * chunk deduplication. FastCDC re-synchronizes boundaries immediately after
 * mutated regions so unchanged content keeps identical chunk IDs.
 */
import { createHash } from "node:crypto"

export interface FastCDCOptions {
  readonly minSize?: number
  readonly avgSize?: number
  readonly maxSize?: number
}

export const DEFAULT_FASTCDC_MIN_SIZE = 64 * 1024 // 64 KiB
export const DEFAULT_FASTCDC_AVG_SIZE = 256 * 1024 // 256 KiB
export const DEFAULT_FASTCDC_MAX_SIZE = 1024 * 1024 // 1 MiB

// Deterministically derive a 256-entry 32-bit Gear table from SHA-256 so the
// chunking boundaries are identical across machines, OSes, and languages.
const GEAR_TABLE: readonly number[] = (() => {
  const table: number[] = []
  for (let i = 0; i < 256; i++) {
    const digest = createHash("sha256")
      .update(`ditto-fastcdc-gear-v1:${i}`)
      .digest()
    table.push(digest.readUInt32BE(0))
  }
  return table
})()

function maskForBits(bits: number): number {
  const clamped = Math.max(1, Math.min(30, bits))
  // Spread bits across the 32-bit rolling fingerprint so Gear shifts mix cleanly.
  return ((1 << clamped) - 1) >>> 0
}

function log2Floor(n: number): number {
  return Math.floor(Math.log2(Math.max(2, n)))
}

export interface FastCDCChunkSpan {
  readonly offset: number
  readonly length: number
}

/**
 * Computes content-defined chunk spans `[offset, offset + length)` over `data`.
 */
export function computeFastCDCSpans(
  data: Uint8Array,
  options: FastCDCOptions = {}
): readonly FastCDCChunkSpan[] {
  const minSize = Math.max(256, options.minSize ?? DEFAULT_FASTCDC_MIN_SIZE)
  const avgSize = Math.max(
    minSize * 2,
    options.avgSize ?? DEFAULT_FASTCDC_AVG_SIZE
  )
  const maxSize = Math.max(
    avgSize * 2,
    options.maxSize ?? DEFAULT_FASTCDC_MAX_SIZE
  )

  if (data.length === 0) return []
  if (data.length <= minSize) {
    return [{ offset: 0, length: data.length }]
  }

  const bits = log2Floor(avgSize)
  // Normalized chunking (FastCDC paper §3.2): tighter mask before avgSize,
  // looser mask after avgSize to tighten chunk-size variance around avgSize.
  const maskS = maskForBits(bits + 1)
  const maskL = maskForBits(Math.max(1, bits - 1))

  const spans: FastCDCChunkSpan[] = []
  let start = 0
  while (start < data.length) {
    const remaining = data.length - start
    if (remaining <= minSize) {
      spans.push({ offset: start, length: remaining })
      break
    }

    const limit = Math.min(remaining, maxSize)
    const normalPoint = Math.min(limit, avgSize)
    let fp = 0
    let cut = limit

    let i = minSize
    for (; i < normalPoint; i++) {
      const byteVal = data[start + i] ?? 0
      fp = ((fp << 1) + (GEAR_TABLE[byteVal] ?? 0)) >>> 0
      if ((fp & maskS) === 0) {
        cut = i + 1
        break
      }
    }

    if (cut === limit) {
      for (; i < limit; i++) {
        const byteVal = data[start + i] ?? 0
        fp = ((fp << 1) + (GEAR_TABLE[byteVal] ?? 0)) >>> 0
        if ((fp & maskL) === 0) {
          cut = i + 1
          break
        }
      }
    }

    spans.push({ offset: start, length: cut })
    start += cut
  }

  return spans
}

/**
 * Splits `data` into content-defined subarrays without copying underlying bytes.
 */
export function chunkBuffer(
  data: Uint8Array,
  options: FastCDCOptions = {}
): readonly Uint8Array[] {
  const spans = computeFastCDCSpans(data, options)
  return spans.map((span) =>
    data.subarray(span.offset, span.offset + span.length)
  )
}
