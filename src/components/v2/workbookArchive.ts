import { Inflate } from "fflate"

// Bound browser import work before ExcelJS materializes XML or shared strings.
export const WORKBOOK_ARCHIVE_LIMITS = {
  entries: 2048,
  entryBytes: 32 * 1024 * 1024,
  totalBytes: 64 * 1024 * 1024,
}

/** Inspect every central-directory payload with a streaming inflater. Directory
 * sizes provide an early rejection only; actual emitted bytes enforce the cap.
 * 1 KiB compressed chunks bound each inflater step's temporary output as well. */
export function assertWorkbookArchive(
  data: ArrayBuffer,
  limits = WORKBOOK_ARCHIVE_LIMITS
): void {
  const bytes = ArrayBuffer.isView(data)
    ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    : new Uint8Array(data)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const invalid = () => new Error("This workbook has an invalid ZIP archive.")
  const oversized = () =>
    new Error("This workbook expands beyond the safe import limit.")
  let end = -1
  for (
    let offset = bytes.length - 22;
    offset >= Math.max(0, bytes.length - 65557);
    offset--
  ) {
    if (
      view.getUint32(offset, true) === 0x06054b50 &&
      offset + 22 + view.getUint16(offset + 20, true) === bytes.length
    ) {
      end = offset
      break
    }
  }
  if (end < 0) throw invalid()
  const count = view.getUint16(end + 10, true)
  const directorySize = view.getUint32(end + 12, true)
  const directoryOffset = view.getUint32(end + 16, true)
  if (
    !count ||
    count > limits.entries ||
    view.getUint16(end + 4, true) !== 0 ||
    view.getUint16(end + 6, true) !== 0 ||
    view.getUint16(end + 8, true) !== count ||
    directoryOffset + directorySize !== end
  )
    throw invalid()
  const names = new Set<string>()
  const offsets = new Set<number>()
  const decoder = new TextDecoder("utf-8", { fatal: true })
  let cursor = directoryOffset
  let total = 0
  for (let index = 0; index < count; index++) {
    if (cursor + 46 > end || view.getUint32(cursor, true) !== 0x02014b50)
      throw invalid()
    const flags = view.getUint16(cursor + 8, true)
    const method = view.getUint16(cursor + 10, true)
    const compressed = view.getUint32(cursor + 20, true)
    const declared = view.getUint32(cursor + 24, true)
    const nameLength = view.getUint16(cursor + 28, true)
    const next =
      cursor +
      46 +
      nameLength +
      view.getUint16(cursor + 30, true) +
      view.getUint16(cursor + 32, true)
    const local = view.getUint32(cursor + 42, true)
    if (
      next > end ||
      flags & 1 ||
      ![0, 8].includes(method) ||
      local + 30 > directoryOffset
    )
      throw invalid()
    const name = decoder.decode(
      bytes.subarray(cursor + 46, cursor + 46 + nameLength)
    )
    if (
      names.has(name) ||
      offsets.has(local) ||
      view.getUint32(local, true) !== 0x04034b50
    )
      throw invalid()
    names.add(name)
    offsets.add(local)
    const localNameLength = view.getUint16(local + 26, true)
    const start =
      local + 30 + localNameLength + view.getUint16(local + 28, true)
    if (
      start + compressed > directoryOffset ||
      view.getUint16(local + 8, true) !== method ||
      view.getUint16(local + 6, true) & 1 ||
      decoder.decode(
        bytes.subarray(local + 30, local + 30 + localNameLength)
      ) !== name
    )
      throw invalid()
    if (declared > limits.entryBytes || declared > limits.totalBytes - total)
      throw oversized()
    let expanded = 0
    const consume = (chunk: Uint8Array) => {
      expanded += chunk.byteLength
      total += chunk.byteLength
      if (expanded > limits.entryBytes || total > limits.totalBytes)
        throw oversized()
    }
    if (method === 0) consume(bytes.subarray(start, start + compressed))
    else {
      const inflater = new Inflate(consume)
      if (!compressed) throw invalid()
      for (let offset = 0; offset < compressed; offset += 1024) {
        inflater.push(
          bytes.subarray(
            start + offset,
            start + Math.min(offset + 1024, compressed)
          ),
          offset + 1024 >= compressed
        )
      }
    }
    if (expanded !== declared) throw invalid()
    cursor = next
  }
  if (cursor !== end) throw invalid()
}
