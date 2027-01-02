import { Inflate } from "fflate"
import { WorkbookError } from "./workbookError"

// ZIP's original filename encoding is IBM Code Page 437 when bit 11 is clear.
// TextDecoder does not provide CP437 in browsers, so map its upper half here.
const cp437Upper = [
  "\u00c7\u00fc\u00e9\u00e2\u00e4\u00e0\u00e5\u00e7\u00ea\u00eb\u00e8\u00ef\u00ee\u00ec\u00c4\u00c5\u00c9\u00e6\u00c6\u00f4\u00f6\u00f2\u00fb\u00f9\u00ff\u00d6\u00dc\u00a2\u00a3\u00a5\u20a7\u0192",
  "\u00e1\u00ed\u00f3\u00fa\u00f1\u00d1\u00aa\u00ba\u00bf\u2310\u00ac\u00bd\u00bc\u00a1\u00ab\u00bb\u2591\u2592\u2593\u2502\u2524\u2561\u2562\u2556\u2555\u2563\u2551\u2557\u255d\u255c\u255b\u2510",
  "\u2514\u2534\u252c\u251c\u2500\u253c\u255e\u255f\u255a\u2554\u2569\u2566\u2560\u2550\u256c\u2567\u2568\u2564\u2565\u2559\u2558\u2552\u2553\u256b\u256a\u2518\u250c\u2588\u2584\u258c\u2590\u2580",
  "\u03b1\u00df\u0393\u03c0\u03a3\u03c3\u00b5\u03c4\u03a6\u0398\u03a9\u03b4\u221e\u03c6\u03b5\u2229\u2261\u00b1\u2265\u2264\u2320\u2321\u00f7\u2248\u00b0\u2219\u00b7\u221a\u207f\u00b2\u25a0\u00a0",
].join("")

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
  const invalid = () =>
    new WorkbookError("This workbook has an invalid ZIP archive.")
  const oversized = () =>
    new WorkbookError("This workbook expands beyond the safe import limit.")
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
  const utf8Decoder = new TextDecoder("utf-8", { fatal: true })
  const decodeName = (name: Uint8Array, flags: number) => {
    if (flags & 0x0800) {
      try {
        return utf8Decoder.decode(name)
      } catch {
        throw invalid()
      }
    }
    if (name.every((byte) => byte < 0x80)) return utf8Decoder.decode(name)
    return Array.from(name, (byte) =>
      byte < 0x80 ? String.fromCharCode(byte) : cp437Upper[byte - 0x80]
    ).join("")
  }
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
    const name = decodeName(
      bytes.subarray(cursor + 46, cursor + 46 + nameLength),
      flags
    )
    if (
      names.has(name) ||
      offsets.has(local) ||
      view.getUint32(local, true) !== 0x04034b50
    )
      throw invalid()
    names.add(name)
    offsets.add(local)
    const localFlags = view.getUint16(local + 6, true)
    const localNameLength = view.getUint16(local + 26, true)
    const start =
      local + 30 + localNameLength + view.getUint16(local + 28, true)
    if (
      start + compressed > directoryOffset ||
      view.getUint16(local + 8, true) !== method ||
      localFlags & 1 ||
      ((localFlags ^ flags) & 0x0800) !== 0 ||
      decodeName(
        bytes.subarray(local + 30, local + 30 + localNameLength),
        localFlags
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
