import {
  type Bytes,
  concat,
  fromUtf8,
  utf8,
} from "@heyditto/sovereign-memory/bytes"

/**
 * Change this whenever the model, the way text is split, or the layout below
 * changes. Vectors saved under another name are worked out again.
 */
const FORMAT = "potion-base-8M/400/int8/1"
const SIZE = 256

export type QuantizedVector = { data: Int8Array; scale: number }
export type SavedEntry = {
  version: string
  /** Length of the text the vectors were made from. */
  length: number
  vectors: QuantizedVector[]
}

/** Layout: header length (4 bytes), header, scales (4 each), vectors. */
export function packVectors(entries: ReadonlyMap<string, SavedEntry>): Bytes {
  const rows: [string, string, number, number][] = []
  const all: QuantizedVector[] = []
  for (const [id, { version, length, vectors }] of entries) {
    rows.push([id, version, length, vectors.length])
    for (const vector of vectors) all.push(vector)
  }
  const json = JSON.stringify({ format: FORMAT, rows })
  let header = utf8(json)
  // Spaces after JSON are ignored; they keep the scales on a 4-byte boundary.
  if (header.length % 4)
    header = concat(header, utf8(" ".repeat(4 - (header.length % 4))))
  const scalesAt = 4 + header.length
  const dataAt = scalesAt + all.length * 4
  const out = new Uint8Array(dataAt + all.length * SIZE)
  new DataView(out.buffer).setUint32(0, header.length, true)
  out.set(header, 4)
  const scales = new Float32Array(out.buffer, scalesAt, all.length)
  const data = new Int8Array(out.buffer, dataAt)
  all.forEach((vector, i) => {
    scales[i] = vector.scale
    data.set(vector.data, i * SIZE)
  })
  return out
}

/** Nothing for another format, so the vectors are worked out again. */
export function unpackVectors(bytes: Bytes): Map<string, SavedEntry> {
  const entries = new Map<string, SavedEntry>()
  const { buffer } = bytes
  const headerLength = new DataView(buffer).getUint32(0, true)
  const { format, rows } = JSON.parse(
    fromUtf8(bytes.subarray(4, 4 + headerLength))
  ) as { format: string; rows: [string, string, number, number][] }
  if (format !== FORMAT) return entries
  const total = rows.reduce((sum, row) => sum + row[3], 0)
  const scalesAt = 4 + headerLength
  const dataAt = scalesAt + total * 4
  const scales = new Float32Array(buffer, scalesAt, total)
  let i = 0
  for (const [id, version, length, count] of rows) {
    const vectors: QuantizedVector[] = []
    for (let end = i + count; i < end; i++)
      vectors.push({
        data: new Int8Array(buffer, dataAt + i * SIZE, SIZE),
        scale: scales[i]!,
      })
    entries.set(id, { version, length, vectors })
  }
  return entries
}
