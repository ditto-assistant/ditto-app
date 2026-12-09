"use strict"

const crypto = require("node:crypto")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const v8 = require("node:v8")
const zlib = require("node:zlib")

// Strictly read-only local Slack Desktop reader for macOS.
// Reads ONLY Slack's unencrypted local cache files:
//   - storage/root-state.json (workspace names, icons, local download paths)
//   - IndexedDB/https_app.slack.com_0.indexeddb.leveldb (active key -> blob mapping)
//   - IndexedDB/https_app.slack.com_0.indexeddb.blob (Snappy/V8 Redux persistence blobs)
//
// NEVER reads Cookies, Local Storage, Safe Storage, macOS Keychain, or auth tokens.
// Any token/secret/cookie-like fields are never copied out of decoded Redux state.

const MACOS_DIRECT_RELATIVE = path.join("Library", "Application Support", "Slack")
const MACOS_APPSTORE_RELATIVE = path.join(
  "Library",
  "Containers",
  "com.tinyspeck.slackmacgap",
  "Data",
  "Library",
  "Application Support",
  "Slack"
)

const MAX_SNAPPY_BYTES = 128 * 1024 * 1024
const MAX_BLOB_FILE_BYTES = 64 * 1024 * 1024
const MAX_LDB_FILE_BYTES = 32 * 1024 * 1024
const MAX_MANIFEST_FILES = 128
const MAX_MANIFEST_TOTAL_BYTES = 128 * 1024 * 1024
const MAX_RESOLVED_BLOB_FILES = 16
const MAX_RESOLVED_BLOB_BYTES = 128 * 1024 * 1024
const MAX_ROOT_STATE_BYTES = 16 * 1024 * 1024
const MAX_FALLBACK_BLOB_FILES = 32
const MAX_FALLBACK_TOTAL_BYTES = 64 * 1024 * 1024
const CACHE_TTL_MS = 5000
const PERSIST_KEY_PREFIX = "persist:slack-client-"
const PERSIST_KEY_PREFIX_UTF16BE = utf16beBytes(PERSIST_KEY_PREFIX)
const SLACK_ID_PATTERN = /^[A-Z0-9]{6,20}$/
const SLACK_TS_PATTERN = /^\d{9,12}\.\d{3,9}$/

const HOST_V8_SERIALIZATION_VERSION = v8.serialize({ a: 1 })[1]

function utf16beBytes(str) {
  const out = Buffer.alloc(str.length * 2)
  for (let i = 0; i < str.length; i += 1) {
    out.writeUInt16BE(str.charCodeAt(i), i * 2)
  }
  return out
}

function decodeUtf16be(buf) {
  if (buf.length % 2 !== 0) return ""
  let out = ""
  for (let i = 0; i < buf.length; i += 2) {
    out += String.fromCharCode(buf.readUInt16BE(i))
  }
  return out
}

function readVarint(buf, offset) {
  let result = 0
  let shift = 0
  let pos = offset
  while (pos < buf.length && shift <= 49) {
    const byte = buf[pos]
    pos += 1
    result += (byte & 0x7f) * 2 ** shift
    if ((byte & 0x80) === 0) {
      return { value: result, nextOffset: pos }
    }
    shift += 7
  }
  return null
}

/**
 * Pure-JS Snappy decompressor (bounded to MAX_SNAPPY_BYTES to prevent OOM on corrupt blobs).
 */
function snappyDecompress(src, maxBytes = MAX_SNAPPY_BYTES) {
  const hdr = readVarint(src, 0)
  if (!hdr) throw new Error("Invalid Snappy header.")
  const declaredLen = hdr.value
  if (!Number.isSafeInteger(declaredLen) || declaredLen < 0 || declaredLen > maxBytes) {
    throw new Error("Snappy payload exceeds safety size limit.")
  }
  const compressedRemaining = src.length - hdr.nextOffset
  // Max Snappy expansion is 64 bytes per 3-byte copy (21.33x); cap at 32x + 64 before allocating.
  if (declaredLen > compressedRemaining * 32 + 64) {
    throw new Error("Snappy declared length is implausible for compressed input.")
  }
  const out = Buffer.allocUnsafe(declaredLen)
  let srcPos = hdr.nextOffset
  let dstPos = 0

  while (srcPos < src.length) {
    const tag = src[srcPos]
    srcPos += 1
    const tagType = tag & 0x03
    if (tagType === 0) {
      const lenCode = tag >> 2
      let length
      if (lenCode < 60) {
        length = lenCode + 1
      } else {
        const extra = lenCode - 59
        if (srcPos + extra > src.length) throw new Error("Truncated Snappy literal length.")
        let rawLen = 0
        for (let k = 0; k < extra; k += 1) {
          rawLen += src[srcPos + k] * 256 ** k
        }
        srcPos += extra
        length = rawLen + 1
      }
      if (
        !Number.isSafeInteger(length) ||
        length <= 0 ||
        length > maxBytes ||
        srcPos + length > src.length ||
        dstPos + length > declaredLen
      ) {
        throw new Error("Truncated Snappy literal.")
      }
      src.copy(out, dstPos, srcPos, srcPos + length)
      srcPos += length
      dstPos += length
    } else {
      let length
      let offset
      if (tagType === 1) {
        if (srcPos >= src.length) throw new Error("Truncated Snappy copy-1.")
        length = ((tag >> 2) & 0x07) + 4
        offset = ((tag & 0xe0) << 3) | src[srcPos]
        srcPos += 1
      } else if (tagType === 2) {
        if (srcPos + 2 > src.length) throw new Error("Truncated Snappy copy-2.")
        length = (tag >> 2) + 1
        offset = src[srcPos] | (src[srcPos + 1] << 8)
        srcPos += 2
      } else {
        if (srcPos + 4 > src.length) throw new Error("Truncated Snappy copy-4.")
        length = (tag >> 2) + 1
        offset =
          (src[srcPos] |
            (src[srcPos + 1] << 8) |
            (src[srcPos + 2] << 16) |
            (src[srcPos + 3] << 24)) >>>
          0
        srcPos += 4
      }
      if (offset === 0 || offset > dstPos || dstPos + length > declaredLen) {
        throw new Error("Invalid Snappy copy offset.")
      }
      for (let k = 0; k < length; k += 1) {
        out[dstPos + k] = out[dstPos - offset + k]
      }
      dstPos += length
    }
  }
  return out.subarray(0, dstPos)
}

function tryDeserializeV8(v8Slice) {
  if (v8Slice.length < 2 || v8Slice[0] !== 0xff) return { ok: false, value: null }
  try {
    return { ok: true, value: v8.deserialize(v8Slice) }
  } catch {
    // Electron's V8 serialization format can be 1 minor version ahead of host Node
    // (e.g., V8 v16 in Electron 34+ vs V8 v15 in Node 22/24/26) while keeping
    // identical object/array/string tags for Redux JSON-like state.
    if (v8Slice[1] !== HOST_V8_SERIALIZATION_VERSION) {
      const patched = Buffer.from(v8Slice)
      patched[1] = HOST_V8_SERIALIZATION_VERSION
      try {
        return { ok: true, value: v8.deserialize(patched) }
      } catch {
        return { ok: false, value: null }
      }
    }
    return { ok: false, value: null }
  }
}

/**
 * Decodes Chromium's Blink IDBValueWrapper -> Blink SerializedScriptValue -> V8 ValueSerializer.
 */
function decodeIdbValueWrapper(raw) {
  if (!Buffer.isBuffer(raw) || raw.length < 4) return null

  let payload = raw
  // Chromium Blink IDBValueWrapper prefix: 0xff 0x11 <compressionType>
  // Verified on live macOS Slack Desktop 4.52.162 blob 2/10/1012 (`ff 11 02 9d d2 ac 06 0c ff 15 fe 00`):
  // 0x01 = uncompressed, 0x02 = Snappy, 0x03 = Zstd.
  if (raw[0] === 0xff && raw[1] === 0x11 && raw.length > 3) {
    const compression = raw[2]
    if (compression === 0x01) {
      payload = raw.subarray(3)
    } else if (compression === 0x02) {
      payload = snappyDecompress(raw.subarray(3))
    } else if (compression === 0x03 && typeof zlib.zstdDecompressSync === "function") {
      payload = zlib.zstdDecompressSync(raw.subarray(3), { maxOutputLength: MAX_SNAPPY_BYTES })
    } else {
      return null
    }
  }

  // Strip Blink SerializedScriptValue envelope if present (trying standard 14B trailer offset
  // plus fallback scan for V8 header 0xff <0x0d..0x12> 0x6f in case trailer length varies).
  const candidateOffsets = []
  if (payload.length >= 2 && payload[0] === 0xff && payload[1] >= 0x11) {
    if (payload.length >= 16 && payload[2] === 0xfe) {
      candidateOffsets.push(16)
    }
    candidateOffsets.push(2)
  } else {
    candidateOffsets.push(0)
  }

  const scanLimit = Math.min(payload.length - 3, 64)
  for (let i = 0; i <= scanLimit; i += 1) {
    if (
      payload[i] === 0xff &&
      payload[i + 1] >= 0x0d &&
      payload[i + 1] <= 0x12 &&
      payload[i + 2] === 0x6f
    ) {
      if (!candidateOffsets.includes(i)) candidateOffsets.push(i)
    }
  }

  for (const offset of candidateOffsets) {
    if (offset < 0 || offset >= payload.length || payload[offset] !== 0xff) continue
    const decoded = tryDeserializeV8(payload.subarray(offset))
    if (decoded.ok) return decoded.value
  }
  return null
}

/**
 * Decodes Chromium IndexedDB KeyPrefix byte-packed (database_id, object_store_id, index_id).
 */
function decodeIdbKeyPrefix(keyBuf) {
  if (keyBuf.length < 4) return null
  const header = keyBuf[0]
  const dbBytes = ((header >> 5) & 0x07) + 1
  const storeBytes = ((header >> 2) & 0x07) + 1
  const indexBytes = (header & 0x03) + 1
  const totalLen = 1 + dbBytes + storeBytes + indexBytes
  if (totalLen > keyBuf.length) return null
  const readLE = (off, len) => {
    let val = 0
    for (let i = 0; i < len; i += 1) val += keyBuf[off + i] * 256 ** i
    return val
  }
  const dbId = readLE(1, dbBytes)
  const storeId = readLE(1 + dbBytes, storeBytes)
  const indexId = readLE(1 + dbBytes + storeBytes, indexBytes)
  if (
    !Number.isSafeInteger(dbId) ||
    !Number.isSafeInteger(storeId) ||
    !Number.isSafeInteger(indexId)
  ) {
    return null
  }
  return { dbId, storeId, indexId, nextOffset: totalLen }
}

/**
 * Parses a Chromium IndexedDB string key starting after KeyPrefix (keyType 0x01 + varint len + UTF-16BE).
 */
function parseIdbPersistKey(keyBuf) {
  const prefix = decodeIdbKeyPrefix(keyBuf)
  if (!prefix) return null
  const idx = keyBuf.indexOf(PERSIST_KEY_PREFIX_UTF16BE, prefix.nextOffset)
  if (idx < prefix.nextOffset) return null
  const keyStr = decodeUtf16be(keyBuf.subarray(idx))
  if (!keyStr.startsWith(PERSIST_KEY_PREFIX)) return null
  const suffix = keyStr.slice(PERSIST_KEY_PREFIX.length)
  const parts = suffix.split("-")
  const teamId = parts[0] && SLACK_ID_PATTERN.test(parts[0]) ? parts[0] : ""
  const userId = parts[1] && SLACK_ID_PATTERN.test(parts[1]) ? parts[1] : ""
  return { key: keyStr, dbId: prefix.dbId, indexId: prefix.indexId, teamId, userId }
}

/**
 * Parses a Chromium IndexedDB BlobEntryKey value (external blob number + optional mime type).
 */
function parseBlobEntryValue(valBuf) {
  if (!Buffer.isBuffer(valBuf) || valBuf.length < 2) return null
  // ExternalObjectType: 0 = kBlob (type byte 0x00, blobNumber varint, mimeLen varint, mime UTF-16BE, size varint)
  if (valBuf[0] !== 0x00) return null
  const blobNum = readVarint(valBuf, 1)
  if (!blobNum || blobNum.value <= 0) return null
  return { blobNumber: blobNum.value }
}

const CRC32C_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0x82f63b78 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function levelDbMaskedCrc32c(fragType, payload) {
  let crc = 0xffffffff
  crc = CRC32C_TABLE[(crc ^ fragType) & 0xff] ^ (crc >>> 8)
  for (let i = 0; i < payload.length; i += 1) {
    crc = CRC32C_TABLE[(crc ^ payload[i]) & 0xff] ^ (crc >>> 8)
  }
  crc = (crc ^ 0xffffffff) >>> 0
  return ((((crc >>> 15) | (crc << 17)) >>> 0) + 0xa282ead8) >>> 0
}

/**
 * Parses LevelDB WriteBatch records from a WAL `.log` file.
 * LevelDB log blocks are 32 KiB; each fragment has [4B crc][2B len][1B type: 1=FULL,2=FIRST,3=MIDDLE,4=LAST].
 */
function readLevelDbWal(buf, emitEntry) {
  const BLOCK_SIZE = 32768
  let blockStart = 0
  let pending = []

  const processRecord = (record) => {
    if (record.length < 12) return
    const seqLow = record.readUInt32LE(0)
    const seqHigh = record.readUInt32LE(4)
    let seq = seqLow + seqHigh * 2 ** 32
    const count = record.readUInt32LE(8)
    let pos = 12
    for (let i = 0; i < count && pos < record.length; i += 1) {
      const recType = record[pos]
      pos += 1
      const keyLen = readVarint(record, pos)
      if (!keyLen || keyLen.nextOffset + keyLen.value > record.length) break
      const key = record.subarray(keyLen.nextOffset, keyLen.nextOffset + keyLen.value)
      pos = keyLen.nextOffset + keyLen.value
      if (recType === 1) {
        const valLen = readVarint(record, pos)
        if (!valLen || valLen.nextOffset + valLen.value > record.length) break
        const value = record.subarray(valLen.nextOffset, valLen.nextOffset + valLen.value)
        pos = valLen.nextOffset + valLen.value
        emitEntry({ seq, type: 1, key, value })
      } else if (recType === 0) {
        emitEntry({ seq, type: 0, key, value: Buffer.alloc(0) })
      } else {
        break
      }
      seq += 1
    }
  }

  while (blockStart < buf.length) {
    const blockEnd = Math.min(blockStart + BLOCK_SIZE, buf.length)
    let pos = blockStart
    while (pos + 7 <= blockEnd) {
      const storedCrc = buf.readUInt32LE(pos)
      const length = buf.readUInt16LE(pos + 4)
      const fragType = buf[pos + 6]
      pos += 7
      if (fragType === 0 || fragType > 4 || pos + length > blockEnd) {
        pending = []
        break
      }
      const slice = buf.subarray(pos, pos + length)
      pos += length
      if (levelDbMaskedCrc32c(fragType, slice) !== storedCrc) {
        pending = []
        break
      }
      if (fragType === 1) {
        pending = []
        processRecord(slice)
      } else if (fragType === 2) {
        pending = [slice]
      } else if (fragType === 3) {
        if (pending.length > 0) pending.push(slice)
      } else if (fragType === 4) {
        if (pending.length > 0) {
          pending.push(slice)
          processRecord(Buffer.concat(pending))
          pending = []
        }
      }
    }
    blockStart += BLOCK_SIZE
  }
}

/**
 * Reads a LevelDB SSTable block (uncompressed type 0 or Snappy type 1) into key/value pairs.
 */
function readSstBlock(fileBuf, offset, size) {
  if (offset < 0 || size < 4 || offset + size + 5 > fileBuf.length) return []
  const compressionType = fileBuf[offset + size]
  const rawBlock = fileBuf.subarray(offset, offset + size)
  let block
  if (compressionType === 0) {
    block = rawBlock
  } else if (compressionType === 1) {
    try {
      block = snappyDecompress(rawBlock, MAX_LDB_FILE_BYTES)
    } catch {
      return []
    }
  } else {
    return []
  }
  if (block.length < 4) return []
  const numRestarts = block.readUInt32LE(block.length - 4)
  if (numRestarts === 0 || numRestarts > Math.floor((block.length - 4) / 4)) return []
  const limit = block.length - 4 - numRestarts * 4
  if (limit < 0 || limit > block.length) return []
  const restartOffsets = new Set()
  let prevRestart = -1
  for (let i = 0; i < numRestarts; i += 1) {
    const rOff = block.readUInt32LE(limit + i * 4)
    if (i === 0 && rOff !== 0) return []
    if (rOff >= limit || rOff <= prevRestart) return []
    prevRestart = rOff
    restartOffsets.add(rOff)
  }

  const entries = []
  const seenOffsets = new Set()
  let pos = 0
  let prevKey = Buffer.alloc(0)
  while (pos < limit) {
    seenOffsets.add(pos)
    const shared = readVarint(block, pos)
    if (!shared) return []
    const nonShared = readVarint(block, shared.nextOffset)
    if (!nonShared) return []
    const valLen = readVarint(block, nonShared.nextOffset)
    if (!valLen) return []
    pos = valLen.nextOffset
    if (pos + nonShared.value + valLen.value > limit) return []
    if (shared.value > prevKey.length) return []
    const key = Buffer.concat([
      prevKey.subarray(0, shared.value),
      block.subarray(pos, pos + nonShared.value),
    ])
    pos += nonShared.value
    const value = block.subarray(pos, pos + valLen.value)
    pos += valLen.value
    prevKey = key
    entries.push({ key, value })
  }
  if (pos !== limit) return []
  for (const rOff of restartOffsets) {
    if (!seenOffsets.has(rOff)) return []
  }
  return entries
}

/**
 * Reads a LevelDB `.ldb` / `.sst` table file and emits internal key/value entries.
 */
function readLevelDbSst(buf, emitEntry) {
  // LevelDB footer is 48 bytes; magic number at end is 0xdb4775248b80fb57 (little-endian).
  if (buf.length < 48) return
  const footer = buf.subarray(buf.length - 48)
  if (
    footer.readUInt32LE(40) !== 0x8b80fb57 ||
    footer.readUInt32LE(44) !== 0xdb477524
  ) {
    return
  }
  // Skip metaindex BlockHandle (2 varints), read index BlockHandle (2 varints).
  const metaOff = readVarint(footer, 0)
  if (!metaOff) return
  const metaSize = readVarint(footer, metaOff.nextOffset)
  if (!metaSize) return
  const idxOff = readVarint(footer, metaSize.nextOffset)
  if (!idxOff) return
  const idxSize = readVarint(footer, idxOff.nextOffset)
  if (!idxSize) return

  const indexEntries = readSstBlock(buf, idxOff.value, idxSize.value)
  for (const idxEntry of indexEntries) {
    const blkOff = readVarint(idxEntry.value, 0)
    if (!blkOff) continue
    const blkSize = readVarint(idxEntry.value, blkOff.nextOffset)
    if (!blkSize) continue
    const dataEntries = readSstBlock(buf, blkOff.value, blkSize.value)
    for (const entry of dataEntries) {
      if (entry.key.length < 8) continue
      const userKey = entry.key.subarray(0, entry.key.length - 8)
      const tagBuf = entry.key.subarray(entry.key.length - 8)
      const recType = tagBuf[0]
      // 56-bit sequence number stored in bytes 1..7 (tag = (seq << 8) | type)
      let seq = 0
      for (let b = 7; b >= 1; b -= 1) {
        seq = seq * 256 + tagBuf[b]
      }
      emitEntry({ seq, type: recType, key: userKey, value: entry.value })
    }
  }
}

/**
 * Scans a Chromium IndexedDB LevelDB directory strictly read-only and returns
 * the latest active `persist:slack-client-*` external blob references and inline values.
 */
function readSlackIndexedDbManifest(leveldbDir) {
  let names
  try {
    names = fs.readdirSync(leveldbDir)
  } catch {
    return { blobs: [], inlineValues: [] }
  }

  const latestByCompositeKey = new Map()
  const consider = ({ seq, type, key, value }) => {
    const parsed = parseIdbPersistKey(key)
    if (!parsed) return
    if (parsed.indexId !== 1 && parsed.indexId !== 3) return
    const composite = `${parsed.indexId}:${parsed.key}`
    const prev = latestByCompositeKey.get(composite)
    if (prev && prev.seq > seq) return
    latestByCompositeKey.set(composite, {
      seq,
      type,
      parsed,
      value: Buffer.from(value),
    })
  }

  // Scan newest LevelDB file numbers first (numeric order so 1000000.ldb > 999999.ldb).
  const parseFileNum = (name) => {
    const m = /^(\d+)\.(?:ldb|sst|log)$/.exec(name)
    return m ? Number.parseInt(m[1], 10) : -1
  }
  const files = names
    .filter((name) => name.endsWith(".ldb") || name.endsWith(".sst") || name.endsWith(".log"))
    .sort((a, b) => parseFileNum(b) - parseFileNum(a) || b.localeCompare(a))

  let filesRead = 0
  let bytesRead = 0
  for (const name of files) {
    if (filesRead >= MAX_MANIFEST_FILES || bytesRead >= MAX_MANIFEST_TOTAL_BYTES) break
    const full = path.join(leveldbDir, name)
    let stat
    try {
      stat = fs.statSync(full)
    } catch {
      continue
    }
    if (!stat.isFile() || stat.size === 0 || stat.size > MAX_LDB_FILE_BYTES) continue
    if (bytesRead + stat.size > MAX_MANIFEST_TOTAL_BYTES) continue
    let buf
    try {
      buf = fs.readFileSync(full)
    } catch {
      continue
    }
    filesRead += 1
    bytesRead += buf.length
    if (name.endsWith(".log")) {
      readLevelDbWal(buf, consider)
    } else {
      readLevelDbSst(buf, consider)
    }
  }

  const blobs = []
  const inlineValues = []
  for (const entry of latestByCompositeKey.values()) {
    if (entry.type !== 1) continue // deleted
    if (entry.parsed.indexId === 3) {
      const meta = parseBlobEntryValue(entry.value)
      if (meta) {
        blobs.push({
          key: entry.parsed.key,
          dbId: entry.parsed.dbId,
          teamId: entry.parsed.teamId,
          userId: entry.parsed.userId,
          blobNumber: meta.blobNumber,
          seq: entry.seq,
        })
      }
    } else if (entry.parsed.indexId === 1) {
      // Inline ObjectStoreDataKey value starts with [version varint] [IDBValueWrapper bytes...]
      const ver = readVarint(entry.value, 0)
      if (ver && ver.nextOffset < entry.value.length) {
        inlineValues.push({
          key: entry.parsed.key,
          dbId: entry.parsed.dbId,
          teamId: entry.parsed.teamId,
          userId: entry.parsed.userId,
          rawValue: entry.value.subarray(ver.nextOffset),
          seq: entry.seq,
        })
      }
    }
  }

  blobs.sort((a, b) => b.seq - a.seq)
  inlineValues.sort((a, b) => b.seq - a.seq)
  return { blobs, inlineValues }
}

function blobPathForRef(blobRoot, dbId, blobNumber) {
  // Chromium IndexedDBBackingStore::GetBlobFileNameForKey formats bucket (`blobNumber >> 8`)
  // and filename as lowercase hex (verified on live macOS Slack 4.52.162: `2/10/1012`).
  const hex = blobNumber.toString(16)
  const bucket = Math.floor(blobNumber / 256).toString(16).padStart(2, "0")
  return path.join(blobRoot, String(dbId), bucket, hex)
}

function collectBlobFiles(blobRoot) {
  const found = []
  function walk(dir, depth) {
    if (depth > 4) return
    let entries
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(full, depth + 1)
      } else if (entry.isFile()) {
        try {
          const stat = fs.statSync(full)
          if (stat.size > 0 && stat.size <= MAX_BLOB_FILE_BYTES) {
            found.push({ path: full, size: stat.size, mtimeMs: stat.mtimeMs })
          }
        } catch {
          // Ignore unreadable transient blob files.
        }
      }
    }
  }
  walk(blobRoot, 0)
  found.sort((a, b) => b.mtimeMs - a.mtimeMs || b.size - a.size)
  return found
}

async function collectBlobFilesAsync(blobRoot, yieldTick) {
  const found = []
  async function walk(dir, depth) {
    if (depth > 4) return
    let entries
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full, depth + 1)
      } else if (entry.isFile()) {
        try {
          const stat = await fs.promises.stat(full)
          if (stat.size > 0 && stat.size <= MAX_BLOB_FILE_BYTES) {
            found.push({ path: full, size: stat.size, mtimeMs: stat.mtimeMs })
          }
        } catch {
          // Ignore unreadable transient blob files.
        }
      }
      if (found.length % 32 === 0) await yieldTick()
    }
  }
  await walk(blobRoot, 0)
  found.sort((a, b) => b.mtimeMs - a.mtimeMs || b.size - a.size)
  return found
}

function safeHttpsUrl(raw) {
  if (typeof raw !== "string" || !raw.trim() || raw.length > 2048) return ""
  try {
    const parsed = new URL(raw.trim())
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return ""
    return parsed.toString()
  } catch {
    return ""
  }
}

function stripUrlQuery(raw) {
  const safe = safeHttpsUrl(raw)
  if (!safe) return ""
  try {
    const parsed = new URL(safe)
    parsed.search = ""
    parsed.hash = ""
    return parsed.toString()
  } catch {
    return ""
  }
}

function slackTsToIso(ts) {
  if (typeof ts !== "string" && typeof ts !== "number") return ""
  const num = Number.parseFloat(String(ts))
  if (!Number.isFinite(num) || num <= 0) return ""
  return new Date(Math.round(num * 1000)).toISOString()
}

function compareSlackTsAsc(a, b) {
  const na = Number.parseFloat(String(a || "0")) || 0
  const nb = Number.parseFloat(String(b || "0")) || 0
  if (na !== nb) return na - nb
  return String(a || "").localeCompare(String(b || ""))
}

function extractBlockKitText(blocks) {
  if (!Array.isArray(blocks) || blocks.length === 0) return ""
  const lines = []
  const visitElements = (elements) => {
    if (!Array.isArray(elements)) return ""
    const parts = []
    for (const el of elements) {
      if (!el || typeof el !== "object") continue
      if (el.type === "text" && typeof el.text === "string") {
        parts.push(el.text)
      } else if (el.type === "link") {
        parts.push(el.text || el.url || "")
      } else if (el.type === "user" && typeof el.user_id === "string") {
        parts.push(`<@${el.user_id}>`)
      } else if (el.type === "channel" && typeof el.channel_id === "string") {
        parts.push(`<#${el.channel_id}>`)
      } else if (el.type === "emoji" && typeof el.name === "string") {
        parts.push(`:${el.name}:`)
      } else if (el.type === "broadcast" && typeof el.range === "string") {
        parts.push(`@${el.range}`)
      } else if (Array.isArray(el.elements)) {
        const inner = visitElements(el.elements)
        if (inner) parts.push(inner)
      }
    }
    return parts.join("")
  }

  for (const block of blocks) {
    if (!block || typeof block !== "object") continue
    if (block.text && typeof block.text.text === "string") {
      lines.push(block.text.text)
    } else if (Array.isArray(block.elements)) {
      const inner = visitElements(block.elements)
      if (inner.trim()) lines.push(inner.trim())
    }
  }
  return lines.join("\n").trim()
}

function extractSlackAttachmentsText(attachments) {
  if (!Array.isArray(attachments) || attachments.length === 0) return ""
  const blocks = []
  for (const att of attachments) {
    if (!att || typeof att !== "object") continue
    const parts = []
    if (typeof att.pretext === "string" && att.pretext.trim()) parts.push(att.pretext.trim())
    if (typeof att.author_name === "string" && att.author_name.trim()) parts.push(att.author_name.trim())
    if (typeof att.title === "string" && att.title.trim()) {
      const link = safeHttpsUrl(att.title_link)
      parts.push(link ? `${att.title.trim()} (${link})` : att.title.trim())
    }
    if (typeof att.text === "string" && att.text.trim()) parts.push(att.text.trim())
    if (Array.isArray(att.fields)) {
      for (const field of att.fields) {
        if (!field || typeof field !== "object") continue
        const t = typeof field.title === "string" ? field.title.trim() : ""
        const v = typeof field.value === "string" ? field.value.trim() : ""
        if (t && v) parts.push(`${t}: ${v}`)
        else if (v) parts.push(v)
      }
    }
    if (parts.length === 0 && typeof att.fallback === "string" && att.fallback.trim()) {
      parts.push(att.fallback.trim())
    }
    if (parts.length > 0) blocks.push(parts.join("\n"))
  }
  return blocks.join("\n\n").trim()
}

function formatSlackText(rawText, memberLookup, channelLookup) {
  if (typeof rawText !== "string" || !rawText) return ""
  return rawText
    .replace(/<@([A-Z0-9]+)(?:\|([^>]+))?>/g, (_m, userId, fallback) => {
      const name = memberLookup.get(userId)?.displayName || fallback || userId
      return `@${name}`
    })
    .replace(/<#([A-Z0-9]+)(?:\|([^>]+))?>/g, (_m, channelId, fallback) => {
      const name = fallback || channelLookup.get(channelId) || channelId
      return `#${name}`
    })
    .replace(/<!subteam\^[^|>]+(?:\|([^>]+))?>/g, (_m, label) => label || "@group")
    .replace(/<!(here|channel|everyone)(?:\|[^>]+)?>/g, (_m, kw) => `@${kw}`)
    .replace(/<(https?:\/\/[^|>]+)\|([^>]+)>/g, "$2 ($1)")
    .replace(/<(https?:\/\/[^>]+)>/g, "$1")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
}

function formatMpimName(rawName, members, selfUserId) {
  if (typeof rawName === "string" && rawName.startsWith("mpdm-")) {
    const cleaned = rawName
      .replace(/^mpdm-/, "")
      .replace(/-\d+$/, "")
      .split("--")
      .filter(Boolean)
    if (cleaned.length > 0) {
      const resolved = cleaned.map((handle) => {
        for (const m of members.values()) {
          if (m.handle && m.handle.toLowerCase() === handle.toLowerCase()) {
            return m.displayName || handle
          }
        }
        return handle
      })
      const others = resolved.filter((name) => {
        const self = selfUserId ? members.get(selfUserId) : null
        return !self || name !== self.displayName
      })
      return (others.length > 0 ? others : resolved).join(", ")
    }
  }
  return rawName || "Group DM"
}

function parseRootStateWorkspaces(parsed) {
  const workspaces = new Map()
  if (parsed?.workspaces && typeof parsed.workspaces === "object") {
    for (const [id, ws] of Object.entries(parsed.workspaces)) {
      if (!ws || typeof ws !== "object") continue
      const wsId = typeof ws.id === "string" && ws.id ? ws.id : id
      workspaces.set(wsId, {
        id: wsId,
        name: typeof ws.name === "string" ? ws.name : wsId,
        domain: typeof ws.domain === "string" ? ws.domain : "",
        url: safeHttpsUrl(ws.url),
        avatarUrl: safeHttpsUrl(ws.icon?.image_88 || ws.icon?.image_68),
      })
    }
  }
  return workspaces
}

function readRootState(slackDir) {
  const filePath = path.join(slackDir, "storage", "root-state.json")
  const stFile = fs.statSync(filePath)
  if (!stFile.isFile() || stFile.size === 0 || stFile.size > MAX_ROOT_STATE_BYTES) return null
  const raw = fs.readFileSync(filePath, "utf8")
  const parsed = JSON.parse(raw)
  const workspaces = parseRootStateWorkspaces(parsed)

  const downloads = []
  if (parsed?.downloads && typeof parsed.downloads === "object") {
    for (const [teamId, teamDownloads] of Object.entries(parsed.downloads)) {
      if (!teamDownloads || typeof teamDownloads !== "object") continue
      for (const [downloadId, dl] of Object.entries(teamDownloads)) {
        if (!dl || typeof dl !== "object") continue
        const downloadPath = typeof dl.downloadPath === "string" ? dl.downloadPath : ""
        let existsOnDisk = false
        let sizeBytes = 0
        if (downloadPath) {
          try {
            const st = fs.statSync(downloadPath)
            if (st.isFile()) {
              existsOnDisk = true
              sizeBytes = st.size
            }
          } catch {
            existsOnDisk = false
          }
        }
        downloads.push({
          id: typeof dl.id === "string" && dl.id ? dl.id : downloadId,
          teamId: typeof dl.teamId === "string" && dl.teamId ? dl.teamId : teamId,
          userId: typeof dl.userId === "string" ? dl.userId : "",
          url: stripUrlQuery(dl.url),
          downloadState: typeof dl.downloadState === "string" ? dl.downloadState : "",
          downloadPath,
          filename: downloadPath ? path.basename(downloadPath) : "",
          existsOnDisk,
          sizeBytes,
          startTime: typeof dl.startTime === "number" ? dl.startTime : 0,
          endTime: typeof dl.endTime === "number" ? dl.endTime : 0,
        })
      }
    }
  }

  return {
    workspaces,
    selectedWorkspaceId:
      typeof parsed?.workspacesMeta?.selectedWorkspaceId === "string"
        ? parsed.workspacesMeta.selectedWorkspaceId
        : "",
    selectedUserId:
      typeof parsed?.workspacesMeta?.selectedUserId === "string"
        ? parsed.workspacesMeta.selectedUserId
        : "",
    downloads,
  }
}

async function readRootStateAsync(slackDir) {
  const filePath = path.join(slackDir, "storage", "root-state.json")
  const stFile = await fs.promises.stat(filePath)
  if (!stFile.isFile() || stFile.size === 0 || stFile.size > MAX_ROOT_STATE_BYTES) return null
  const raw = await fs.promises.readFile(filePath, "utf8")
  const parsed = JSON.parse(raw)
  const workspaces = parseRootStateWorkspaces(parsed)

  const downloads = []
  if (parsed?.downloads && typeof parsed.downloads === "object") {
    for (const [teamId, teamDownloads] of Object.entries(parsed.downloads)) {
      if (!teamDownloads || typeof teamDownloads !== "object") continue
      for (const [downloadId, dl] of Object.entries(teamDownloads)) {
        if (!dl || typeof dl !== "object") continue
        const downloadPath = typeof dl.downloadPath === "string" ? dl.downloadPath : ""
        let existsOnDisk = false
        let sizeBytes = 0
        if (downloadPath) {
          try {
            const st = await fs.promises.stat(downloadPath)
            if (st.isFile()) {
              existsOnDisk = true
              sizeBytes = st.size
            }
          } catch {
            existsOnDisk = false
          }
        }
        downloads.push({
          id: typeof dl.id === "string" && dl.id ? dl.id : downloadId,
          teamId: typeof dl.teamId === "string" && dl.teamId ? dl.teamId : teamId,
          userId: typeof dl.userId === "string" ? dl.userId : "",
          url: stripUrlQuery(dl.url),
          downloadState: typeof dl.downloadState === "string" ? dl.downloadState : "",
          downloadPath,
          filename: downloadPath ? path.basename(downloadPath) : "",
          existsOnDisk,
          sizeBytes,
          startTime: typeof dl.startTime === "number" ? dl.startTime : 0,
          endTime: typeof dl.endTime === "number" ? dl.endTime : 0,
        })
      }
    }
  }

  return {
    workspaces,
    selectedWorkspaceId:
      typeof parsed?.workspacesMeta?.selectedWorkspaceId === "string"
        ? parsed.workspacesMeta.selectedWorkspaceId
        : "",
    selectedUserId:
      typeof parsed?.workspacesMeta?.selectedUserId === "string"
        ? parsed.workspacesMeta.selectedUserId
        : "",
    downloads,
  }
}

function buildReactionIndex(rawReactions) {
  // Slack stores reactions under keys like `message-1761059030.250000-C01234567`
  const byChannelTs = new Map()
  if (!rawReactions || typeof rawReactions !== "object") return byChannelTs
  for (const [key, list] of Object.entries(rawReactions)) {
    if (!Array.isArray(list) || list.length === 0) continue
    const match = /^message-(\d+\.\d+)-([A-Z0-9]+)$/.exec(key)
    if (!match) continue
    const [, ts, channelId] = match
    const normalized = list
      .filter((r) => r && typeof r === "object" && typeof r.name === "string")
      .map((r) => ({
        emoji: `:${r.name}:`,
        count: Number.isFinite(Number(r.count))
          ? Number(r.count)
          : Array.isArray(r.users)
            ? r.users.length
            : 1,
        byMe: false,
        users: Array.isArray(r.users) ? r.users.filter((u) => typeof u === "string") : [],
      }))
    if (normalized.length > 0) {
      byChannelTs.set(`${channelId}:${ts}`, normalized)
    }
  }
  return byChannelTs
}

/**
 * Normalizes a decoded Slack IndexedDB Redux persistence object into structured
 * workspaces, members, conversations, messages, and file records.
 */
function parseSlackReduxState(redux, meta = {}, rootState = null) {
  if (!redux || typeof redux !== "object") return null
  const hasSlackData = Boolean(
    (redux.channels && typeof redux.channels === "object") ||
      (redux.messages && typeof redux.messages === "object") ||
      (redux.teams && typeof redux.teams === "object")
  )
  if (!hasSlackData) return null

  // Determine workspace/team ID and self user ID
  let teamId = meta.teamId || ""
  if (!teamId && redux.workspace?.focusedWorkspaces?.[0]) {
    teamId = String(redux.workspace.focusedWorkspaces[0])
  }
  if (!teamId && redux.teams && typeof redux.teams === "object") {
    const firstTeam = Object.values(redux.teams).find(
      (t) => t && typeof t === "object" && !t._other_account && typeof t.id === "string"
    )
    teamId = firstTeam?.id || Object.keys(redux.teams)[0] || ""
  }
  if (!teamId && rootState?.selectedWorkspaceId) {
    teamId = rootState.selectedWorkspaceId
  }
  if (!teamId) {
    teamId =
      typeof meta.key === "string" && meta.key
        ? `local-workspace-k${crypto.createHash("sha256").update(meta.key).digest("hex").slice(0, 32)}`
        : "local-workspace"
  }

  const rootWs = rootState?.workspaces?.get(teamId)
  const reduxTeam = redux.teams?.[teamId]
  const workspaceName =
    rootWs?.name ||
    (typeof reduxTeam?.name === "string" && reduxTeam.name) ||
    teamId
  const workspaceDomain =
    rootWs?.domain ||
    (typeof reduxTeam?.domain === "string" && reduxTeam.domain) ||
    ""
  const workspaceAvatarUrl =
    rootWs?.avatarUrl ||
    safeHttpsUrl(reduxTeam?.icon?.image_88 || reduxTeam?.icon?.image_68)

  let selfUserId =
    meta.userId ||
    (typeof redux.bootData?.user_id === "string" ? redux.bootData.user_id : "") ||
    ""

  const members = new Map()
  if (redux.members && typeof redux.members === "object") {
    for (const [id, m] of Object.entries(redux.members)) {
      if (!m || typeof m !== "object") continue
      const memberId = typeof m.id === "string" && m.id ? m.id : id
      if (m.is_self && !selfUserId) selfUserId = memberId
      const displayName =
        (typeof m.profile?.display_name === "string" && m.profile.display_name.trim()) ||
        (typeof m.profile?.real_name === "string" && m.profile.real_name.trim()) ||
        (typeof m.real_name === "string" && m.real_name.trim()) ||
        (typeof m.name === "string" && m.name.trim()) ||
        memberId
      members.set(memberId, {
        id: memberId,
        displayName,
        handle: typeof m.name === "string" ? m.name : "",
        avatarUrl: safeHttpsUrl(m.profile?.image_72 || m.profile?.image_192 || m.profile?.image_48),
        isBot: Boolean(m.is_bot || m.is_app_user),
        isSelf: Boolean(m.is_self || (selfUserId && memberId === selfUserId)),
      })
    }
  }
  if (selfUserId && members.has(selfUserId)) {
    members.get(selfUserId).isSelf = true
  }

  const bots = new Map()
  if (redux.bots && typeof redux.bots === "object") {
    for (const [id, b] of Object.entries(redux.bots)) {
      if (!b || typeof b !== "object") continue
      const botId = typeof b.id === "string" && b.id ? b.id : id
      bots.set(botId, {
        id: botId,
        displayName: (typeof b.name === "string" && b.name.trim()) || botId,
        avatarUrl: safeHttpsUrl(b.icons?.image_72 || b.icons?.image_48 || b.icons?.image_36),
        isBot: true,
        isSelf: false,
      })
    }
  }

  // Index local downloads from root-state.json for matching against file metadata
  const downloads = (rootState?.downloads || []).filter(
    (d) => !d.teamId || d.teamId === teamId
  )
  const downloadByUrl = new Map()
  for (const dl of downloads) {
    if (dl.url) downloadByUrl.set(dl.url, dl)
  }

  const reduxFiles = new Map()
  if (redux.files && typeof redux.files === "object") {
    for (const [id, f] of Object.entries(redux.files)) {
      if (!f || typeof f !== "object") continue
      const fileId = typeof f.id === "string" && f.id ? f.id : id
      reduxFiles.set(fileId, f)
    }
  }

  const normalizeFile = (rawFile) => {
    if (!rawFile || typeof rawFile !== "object") return null
    const id = typeof rawFile.id === "string" ? rawFile.id : ""
    const enriched = (id && reduxFiles.get(id)) || rawFile
    const cleanPrivate = stripUrlQuery(enriched.url_private || rawFile.url_private)
    const cleanDownload = stripUrlQuery(enriched.url_private_download || rawFile.url_private_download)
    const matchedDl =
      (cleanDownload && downloadByUrl.get(cleanDownload)) ||
      (cleanPrivate && downloadByUrl.get(cleanPrivate)) ||
      null
    const filename =
      (typeof enriched.name === "string" && enriched.name) ||
      (typeof enriched.title === "string" && enriched.title) ||
      matchedDl?.filename ||
      id ||
      "Attachment"
    return {
      id: id || filename,
      filename,
      title: typeof enriched.title === "string" ? enriched.title : filename,
      contentType: typeof enriched.mimetype === "string" ? enriched.mimetype : "",
      filetype: typeof enriched.filetype === "string" ? enriched.filetype : "",
      size: Number.isFinite(Number(enriched.size)) ? Number(enriched.size) : matchedDl?.sizeBytes || 0,
      permalink: safeHttpsUrl(enriched.permalink),
      ...(matchedDl?.downloadPath
        ? {
            localPath: matchedDl.downloadPath,
            downloadedOnDisk: matchedDl.existsOnDisk,
          }
        : { downloadedOnDisk: false }),
      createdAt:
        typeof enriched.created === "number" && enriched.created > 0
          ? new Date(enriched.created * 1000).toISOString()
          : "",
      userId: typeof enriched.user === "string" ? enriched.user : "",
    }
  }

  const channelLookup = new Map()
  if (redux.channels && typeof redux.channels === "object") {
    for (const [id, ch] of Object.entries(redux.channels)) {
      if (ch && typeof ch === "object" && typeof ch.name === "string" && ch.name) {
        channelLookup.set(id, ch.name)
      }
    }
  }

  const reactionIndex = buildReactionIndex(redux.reactions)

  // Parse messages per channel
  const messagesByChannel = new Map()
  const latestTsByChannel = new Map()
  if (redux.channelLatests && typeof redux.channelLatests === "object") {
    for (const [cid, ts] of Object.entries(redux.channelLatests)) {
      if (typeof ts === "string" && ts) latestTsByChannel.set(cid, ts)
    }
  }

  let totalMessages = 0
  if (redux.messages && typeof redux.messages === "object") {
    for (const [channelId, tsMap] of Object.entries(redux.messages)) {
      if (!tsMap || typeof tsMap !== "object") continue
      const list = []
      let maxTs = latestTsByChannel.get(channelId) || ""
      for (const [tsKey, rawMsg] of Object.entries(tsMap)) {
        if (!rawMsg || typeof rawMsg !== "object") continue
        if (rawMsg.is_ephemeral || rawMsg.no_display) continue
        const ts =
          (typeof rawMsg.ts === "string" && SLACK_TS_PATTERN.test(rawMsg.ts) && rawMsg.ts) ||
          (SLACK_TS_PATTERN.test(tsKey) ? tsKey : "")
        if (!ts) continue

        const primaryText =
          (typeof rawMsg.text === "string" && rawMsg.text.trim()) ||
          extractBlockKitText(rawMsg.blocks)
        const attachmentText = extractSlackAttachmentsText(rawMsg.attachments)
        const rawText =
          primaryText && attachmentText && !primaryText.includes(attachmentText)
            ? `${primaryText}\n${attachmentText}`
            : primaryText || attachmentText
        const formattedText = formatSlackText(rawText, members, channelLookup)

        const msgFiles = []
        if (Array.isArray(rawMsg.files)) {
          for (const f of rawMsg.files) {
            const norm = normalizeFile(typeof f === "string" ? reduxFiles.get(f) : f)
            if (norm) msgFiles.push(norm)
          }
        }

        // Skip empty system tombstones with neither text nor attachments
        if (!formattedText.trim() && msgFiles.length === 0) continue

        const userId = typeof rawMsg.user === "string" ? rawMsg.user : ""
        const botId = typeof rawMsg.bot_id === "string" ? rawMsg.bot_id : ""
        const member = userId ? members.get(userId) : null
        const bot = botId ? bots.get(botId) : null
        const botProfileName =
          typeof rawMsg.bot_profile?.name === "string" ? rawMsg.bot_profile.name : ""
        const author = member
          ? {
              id: member.id,
              displayName: member.displayName,
              handle: member.handle,
              avatarUrl: member.avatarUrl,
              isSelf: member.isSelf,
              isBot: member.isBot,
            }
          : bot
            ? {
                id: bot.id,
                displayName: bot.displayName,
                avatarUrl: bot.avatarUrl,
                isSelf: false,
                isBot: true,
              }
            : {
                id: userId || botId || "unknown",
                displayName:
                  (typeof rawMsg.username === "string" && rawMsg.username.trim()) ||
                  botProfileName ||
                  userId ||
                  botId ||
                  "Unknown",
                isSelf: Boolean(selfUserId && userId === selfUserId),
                isBot: Boolean(botId || rawMsg.subtype === "bot_message"),
              }

        const threadTs =
          typeof rawMsg.thread_ts === "string" && SLACK_TS_PATTERN.test(rawMsg.thread_ts)
            ? rawMsg.thread_ts
            : ""
        const isThreadReply = Boolean(threadTs && threadTs !== ts)
        const editedTs =
          rawMsg.edited && typeof rawMsg.edited.ts === "string" ? rawMsg.edited.ts : ""

        const rawRxns = reactionIndex.get(`${channelId}:${ts}`) || []
        const reactions = rawRxns.map((r) => ({
          emoji: r.emoji,
          count: r.count,
          byMe: Boolean(selfUserId && r.users.includes(selfUserId)),
        }))

        if (!maxTs || compareSlackTsAsc(maxTs, ts) < 0) maxTs = ts

        list.push({
          id: ts,
          accountId: teamId,
          channelId,
          guildId: teamId,
          content: formattedText,
          timestamp: slackTsToIso(ts) || new Date(0).toISOString(),
          ...(editedTs ? { editedAt: slackTsToIso(editedTs) } : {}),
          ...(isThreadReply ? { replyToId: threadTs, threadId: threadTs } : {}),
          ...(!isThreadReply && threadTs && Number(rawMsg.reply_count) > 0
            ? { threadId: threadTs }
            : {}),
          author,
          attachments: msgFiles.map((f) => ({
            id: f.id,
            filename: f.filename,
            contentType: f.contentType || undefined,
            size: f.size || undefined,
            ...(f.permalink ? { url: f.permalink } : {}),
            ...(f.localPath ? { localPath: f.localPath } : {}),
            downloadedOnDisk: f.downloadedOnDisk,
          })),
          ...(reactions.length > 0 ? { reactions } : {}),
        })
      }

      if (list.length > 0) {
        list.sort((a, b) => compareSlackTsAsc(a.id, b.id))
        messagesByChannel.set(channelId, list)
        latestTsByChannel.set(channelId, maxTs)
        totalMessages += list.length
      }
    }
  }

  // Build conversations list from redux.channels + any channel IDs that exist in redux.messages
  const conversations = []
  const seenChannels = new Set()
  const unreadCounts =
    redux.unreadChannelCounts && typeof redux.unreadChannelCounts === "object"
      ? redux.unreadChannelCounts
      : {}

  const addChannel = (channelId, ch) => {
    if (seenChannels.has(channelId)) return
    seenChannels.add(channelId)

    const cachedMsgs = messagesByChannel.get(channelId) || []
    const isIm = Boolean(ch?.is_im || channelId.startsWith("D"))
    const isMpim = Boolean(ch?.is_mpim)
    const isPrivate = Boolean(ch?.is_private || ch?.is_group)

    let kind = "channel"
    let title = (typeof ch?.name === "string" && ch.name.trim()) || channelId
    let avatarUrl = ""
    let handle = ""
    let participants

    if (isIm) {
      kind = "direct"
      const peerId = typeof ch?.user === "string" ? ch.user : ""
      const peer = peerId ? members.get(peerId) : null
      if (peer) {
        title = peer.displayName
        avatarUrl = peer.avatarUrl || ""
        handle = peer.handle || ""
        participants = [peer]
      } else if (cachedMsgs.length > 0) {
        const otherMsg = cachedMsgs.find((m) => m.author && !m.author.isSelf)
        if (otherMsg?.author?.displayName) title = otherMsg.author.displayName
      }
    } else if (isMpim) {
      kind = "group"
      title = formatMpimName(ch?.name, members, selfUserId)
    }

    const latestTs = latestTsByChannel.get(channelId) || ""
    const latestMessageAt =
      slackTsToIso(latestTs) ||
      (typeof ch?.updated === "number" && ch.updated > 0
        ? new Date(ch.updated).toISOString()
        : "")

    const unreadEntry = unreadCounts[channelId]
    const unreadCnt = Number(unreadEntry?.unreadCnt) || 0
    const mentionCount = Number(unreadEntry?.unreadHighlightCnt) || 0
    const topic =
      (typeof ch?.topic?.value === "string" && ch.topic.value.trim()) ||
      (typeof ch?.purpose?.value === "string" && ch.purpose.value.trim()) ||
      ""

    conversations.push({
      id: channelId,
      accountId: teamId,
      title,
      kind,
      ...(topic ? { topic } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      ...(handle ? { handle } : {}),
      guildId: teamId,
      guildName: workspaceName,
      ...(workspaceAvatarUrl ? { guildAvatarUrl: workspaceAvatarUrl } : {}),
      ...(isPrivate && !isIm && !isMpim ? { categoryName: "Private Channels" } : {}),
      ...(!isPrivate && !isIm && !isMpim ? { categoryName: "Channels" } : {}),
      ...(latestTs ? { lastMessageId: latestTs } : {}),
      ...(latestMessageAt ? { latestMessageAt } : {}),
      hasUnread: unreadCnt > 0 || mentionCount > 0,
      mentionCount,
      archived: Boolean(ch?.is_archived),
      cachedMessageCount: cachedMsgs.length,
      ...(participants ? { participants } : {}),
    })
  }

  if (redux.channels && typeof redux.channels === "object") {
    for (const [channelId, ch] of Object.entries(redux.channels)) {
      if (!ch || typeof ch !== "object" || ch.isNonExistent) continue
      addChannel(channelId, ch)
    }
  }
  for (const channelId of messagesByChannel.keys()) {
    addChannel(channelId, null)
  }

  // Sort: channels with cached messages and most recent activity first
  conversations.sort((a, b) => {
    const hasA = a.cachedMessageCount > 0 ? 1 : 0
    const hasB = b.cachedMessageCount > 0 ? 1 : 0
    if (hasA !== hasB) return hasB - hasA
    const ta = Date.parse(a.latestMessageAt || "") || 0
    const tb = Date.parse(b.latestMessageAt || "") || 0
    if (ta !== tb) return tb - ta
    return a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
  })

  // Collect all known files (Redux files + message-embedded files + local downloads)
  const fileById = new Map()
  for (const [id, rawFile] of reduxFiles.entries()) {
    const norm = normalizeFile(rawFile)
    if (!norm) continue
    const chIds = [
      ...(Array.isArray(rawFile.channels) ? rawFile.channels : []),
      ...(Array.isArray(rawFile.ims) ? rawFile.ims : []),
      ...(Array.isArray(rawFile.groups) ? rawFile.groups : []),
    ].filter((c) => typeof c === "string")
    fileById.set(id, {
      ...norm,
      accountId: teamId,
      workspaceName,
      channelIds: chIds,
      authorName: (norm.userId && members.get(norm.userId)?.displayName) || "",
    })
  }
  for (const [channelId, msgs] of messagesByChannel.entries()) {
    for (const msg of msgs) {
      for (const att of msg.attachments || []) {
        const existing = fileById.get(att.id)
        if (existing) {
          if (!existing.channelIds.includes(channelId)) existing.channelIds.push(channelId)
        } else {
          fileById.set(att.id, {
            id: att.id,
            filename: att.filename || "Attachment",
            title: att.filename || "Attachment",
            contentType: att.contentType || "",
            filetype: "",
            size: att.size || 0,
            permalink: att.url || "",
            ...(att.localPath ? { localPath: att.localPath } : {}),
            downloadedOnDisk: Boolean(att.downloadedOnDisk),
            createdAt: msg.timestamp,
            userId: msg.author?.id || "",
            accountId: teamId,
            workspaceName,
            channelIds: [channelId],
            authorName: msg.author?.displayName || "",
          })
        }
      }
    }
  }
  for (const dl of downloads) {
    const alreadyMatched = [...fileById.values()].some(
      (f) => f.localPath && dl.downloadPath && f.localPath === dl.downloadPath
    )
    if (alreadyMatched) continue
    fileById.set(`download:${dl.id}`, {
      id: dl.id,
      filename: dl.filename || dl.id,
      title: dl.filename || dl.id,
      contentType: "",
      filetype: path.extname(dl.filename || "").replace(/^\./, ""),
      size: dl.sizeBytes || 0,
      permalink: "",
      localPath: dl.downloadPath,
      downloadedOnDisk: dl.existsOnDisk,
      createdAt: dl.endTime ? new Date(dl.endTime).toISOString() : "",
      userId: dl.userId,
      accountId: teamId,
      workspaceName,
      channelIds: [],
      authorName: (dl.userId && members.get(dl.userId)?.displayName) || "",
    })
  }

  const selfMember = selfUserId ? members.get(selfUserId) : null

  return {
    accountId: teamId,
    workspaceName,
    domain: workspaceDomain,
    avatarUrl: workspaceAvatarUrl,
    selfUserId,
    selfDisplayName: selfMember?.displayName || "",
    selfHandle: selfMember?.handle || "",
    conversations,
    messagesByChannel,
    files: [...fileById.values()].sort(
      (a, b) => (Date.parse(b.createdAt || "") || 0) - (Date.parse(a.createdAt || "") || 0)
    ),
    stats: {
      channels: conversations.length,
      channelsWithMessages: messagesByChannel.size,
      messages: totalMessages,
      members: members.size,
      files: fileById.size,
      downloadedFiles: [...fileById.values()].filter((f) => f.downloadedOnDisk).length,
    },
  }
}

function isPermissionError(err) {
  return Boolean(err && (err.code === "EPERM" || err.code === "EACCES"))
}

function defaultMacSlackCandidates(homeDir = os.homedir()) {
  return [
    {
      kind: "direct",
      dir: path.join(homeDir, MACOS_DIRECT_RELATIVE),
    },
    {
      kind: "appstore",
      dir: path.join(homeDir, MACOS_APPSTORE_RELATIVE),
    },
  ]
}

function defaultWinSlackCandidates(homeDir = os.homedir(), env = process.env) {
  const candidates = []
  const appData =
    (typeof env?.APPDATA === "string" && env.APPDATA.trim()) ||
    path.join(homeDir, "AppData", "Roaming")
  candidates.push({
    kind: "direct",
    dir: path.join(appData, "Slack"),
  })
  const localAppData =
    (typeof env?.LOCALAPPDATA === "string" && env.LOCALAPPDATA.trim()) ||
    path.join(homeDir, "AppData", "Local")
  const packagesDir = path.join(localAppData, "Packages")
  try {
    for (const entry of fs.readdirSync(packagesDir)) {
      if (/^91750D7E\.Slack_/i.test(entry)) {
        candidates.push({
          kind: "appstore",
          dir: path.join(packagesDir, entry, "LocalCache", "Roaming", "Slack"),
        })
      }
    }
  } catch {
    // Microsoft Store Packages directory may not exist.
  }
  return candidates
}

class LocalSlackReader {
  constructor(options = {}) {
    this.platform = options.platform ?? process.platform
    this.homeDir = options.homeDir ?? os.homedir()
    this.env = options.env ?? process.env
    this.customDirs = Array.isArray(options.dataDirs)
      ? options.dataDirs.map((dir) => ({ kind: "custom", dir }))
      : typeof options.dataDir === "string" && options.dataDir.trim()
        ? [{ kind: "custom", dir: options.dataDir.trim() }]
        : null
    const normalizedDownloadDirs = Array.isArray(options.downloadDirs)
      ? [
          ...new Set(
            options.downloadDirs
              .map((dir) => (typeof dir === "string" ? dir.trim() : ""))
              .filter((dir) => dir && path.isAbsolute(dir))
          ),
        ]
      : []
    this.customDownloadDirs =
      normalizedDownloadDirs.length > 0 ? normalizedDownloadDirs : null
    this.cacheTtlMs =
      typeof options.cacheTtlMs === "number" && options.cacheTtlMs >= 0
        ? options.cacheTtlMs
        : CACHE_TTL_MS
    this.cached = null
  }

  approvedDownloadRoots() {
    const roots = [path.join(this.homeDir, "Downloads")]
    for (const entry of defaultMacSlackCandidates(this.homeDir)) {
      if (entry.kind === "appstore") {
        roots.push(path.resolve(entry.dir, "..", "..", "..", "Downloads"))
      }
    }
    if (this.customDownloadDirs) {
      for (const dir of this.customDownloadDirs) {
        roots.push(dir)
      }
    }
    return [...new Set(roots)]
  }

  candidates() {
    if (this.customDirs) return this.customDirs
    if (this.platform === "win32") {
      return defaultWinSlackCandidates(this.homeDir, this.env)
    }
    return defaultMacSlackCandidates(this.homeDir)
  }

  invalidateCache() {
    this.cached = null
  }

  /**
   * Probes candidate Slack Desktop directories strictly read-only and classifies
   * availability and macOS TCC permission requirements.
   */
  probeLocation() {
    if (this.platform !== "darwin" && this.platform !== "win32" && !this.customDirs) {
      return {
        state: "unsupported_platform",
        dir: "",
        installKind: "",
        detail: "Direct local Slack data access is supported on macOS and Windows.",
      }
    }

    let deniedCandidate = null
    for (const candidate of this.candidates()) {
      try {
        const stat = fs.statSync(candidate.dir)
        if (!stat.isDirectory()) continue
      } catch (err) {
        if (isPermissionError(err)) {
          deniedCandidate ||= candidate
        }
        continue
      }

      // Directory exists; verify we can actually read inside it (macOS TCC
      // "Access data from other apps" / Full Disk Access often fails on readdir/open).
      try {
        fs.readdirSync(candidate.dir)
      } catch (err) {
        if (isPermissionError(err)) {
          deniedCandidate ||= candidate
          continue
        }
        continue
      }

      // Also probe IndexedDB and storage subdirectories for TCC denials.
      const idbDir = path.join(candidate.dir, "IndexedDB")
      const storageDir = path.join(candidate.dir, "storage")
      for (const sub of [idbDir, storageDir]) {
        try {
          if (fs.existsSync(sub)) fs.readdirSync(sub)
        } catch (err) {
          if (isPermissionError(err)) {
            deniedCandidate ||= candidate
          }
        }
      }

      return {
        state: "readable",
        dir: candidate.dir,
        installKind: candidate.kind,
        detail: "",
      }
    }

    if (deniedCandidate) {
      const isAppStore = deniedCandidate.kind === "appstore"
      return {
        state: "permission_denied",
        dir: deniedCandidate.dir,
        installKind: deniedCandidate.kind,
        permissionRequired: isAppStore ? "app_data_or_full_disk_access" : "full_disk_access",
        detail: isAppStore
          ? 'Allow Ditto to access Slack data in macOS ("Access data from other apps" or System Settings → Privacy & Security → Full Disk Access).'
          : "Allow Ditto in System Settings → Privacy & Security → Full Disk Access to read local Slack Desktop data.",
      }
    }

    return {
      state: "not_installed",
      dir: "",
      installKind: "",
      detail:
        this.platform === "darwin"
          ? "Slack Desktop local data was not found on this Mac. Install and open Slack Desktop to read cached workspaces locally."
          : "Slack Desktop local data was not found. Install and open Slack Desktop to read cached workspaces locally.",
    }
  }

  computeFingerprint(slackDir) {
    const parts = [slackDir]
    const check = (filePath, label = path.basename(filePath)) => {
      try {
        const st = fs.statSync(filePath)
        parts.push(`${label}:${st.size}:${Math.trunc(st.mtimeMs)}`)
      } catch {
        // Absent
      }
    }
    check(path.join(slackDir, "storage", "root-state.json"))
    const ldbDir = path.join(slackDir, "IndexedDB", "https_app.slack.com_0.indexeddb.leveldb")
    try {
      for (const name of fs.readdirSync(ldbDir).sort()) {
        if (
          name.endsWith(".ldb") ||
          name.endsWith(".sst") ||
          name.endsWith(".log") ||
          name === "CURRENT" ||
          name.startsWith("MANIFEST-")
        ) {
          check(path.join(ldbDir, name))
        }
      }
    } catch {
      // Absent
    }
    // Check blob directory & bucket directory mtimes (O(buckets)) without walking every blob file.
    const blobRoot = path.join(slackDir, "IndexedDB", "https_app.slack.com_0.indexeddb.blob")
    check(blobRoot, "blob-root")
    try {
      for (const dbEntry of fs.readdirSync(blobRoot, { withFileTypes: true })) {
        if (!dbEntry.isDirectory()) continue
        const dbDir = path.join(blobRoot, dbEntry.name)
        check(dbDir, `blob-db:${dbEntry.name}`)
        try {
          for (const bucketEntry of fs.readdirSync(dbDir, { withFileTypes: true })) {
            if (!bucketEntry.isDirectory()) continue
            check(path.join(dbDir, bucketEntry.name), `blob-b:${dbEntry.name}/${bucketEntry.name}`)
          }
        } catch {
          // Ignore unreadable db dir
        }
      }
    } catch {
      // Absent
    }
    return parts.join("|")
  }

  loadSnapshot() {
    const probe = this.probeLocation()
    if (probe.state !== "readable") {
      return {
        probe,
        workspaces: new Map(),
        permissionDenied: probe.state === "permission_denied",
      }
    }

    const now = Date.now()
    let fingerprint = null
    if (
      this.cached &&
      this.cached.dir === probe.dir &&
      now - this.cached.loadedAt < this.cacheTtlMs
    ) {
      // Throttle stat checks within 500ms; otherwise verify lightweight directory/table fingerprint.
      if (now - this.cached.checkedAt < 500) {
        return this.cached.snapshot
      }
      fingerprint = this.computeFingerprint(probe.dir)
      if (fingerprint === this.cached.fingerprint) {
        this.cached.checkedAt = now
        return this.cached.snapshot
      }
    }

    if (fingerprint === null) {
      fingerprint = this.computeFingerprint(probe.dir)
    }
    let rootState = null
    let rootStatePermDenied = false
    try {
      rootState = readRootState(probe.dir)
    } catch (err) {
      if (isPermissionError(err)) rootStatePermDenied = true
    }

    const idbRoot = path.join(probe.dir, "IndexedDB")
    const ldbDir = path.join(idbRoot, "https_app.slack.com_0.indexeddb.leveldb")
    const blobRoot = path.join(idbRoot, "https_app.slack.com_0.indexeddb.blob")

    let idbPermDenied = false
    try {
      if (fs.existsSync(ldbDir)) fs.readdirSync(ldbDir)
      if (fs.existsSync(blobRoot)) fs.readdirSync(blobRoot)
    } catch (err) {
      if (isPermissionError(err)) idbPermDenied = true
    }

    if (rootStatePermDenied || idbPermDenied) {
      const deniedProbe = {
        state: "permission_denied",
        dir: probe.dir,
        installKind: probe.installKind,
        permissionRequired:
          probe.installKind === "appstore" ? "app_data_or_full_disk_access" : "full_disk_access",
        detail:
          probe.installKind === "appstore"
            ? 'Allow Ditto to access Slack data in macOS ("Access data from other apps" or System Settings → Privacy & Security → Full Disk Access).'
            : "Allow Ditto in System Settings → Privacy & Security → Full Disk Access to read local Slack Desktop data.",
      }
      return { probe: deniedProbe, workspaces: new Map(), permissionDenied: true }
    }

    const workspaces = new Map()
    const seenKeys = new Set()
    let blobPermDenied = false

    // 1. Resolve active snapshots from LevelDB (external blobs + inline values)
    const manifest = readSlackIndexedDbManifest(ldbDir)
    let resolvedBlobFiles = 0
    let resolvedBlobBytes = 0
    for (const ref of manifest.blobs) {
      if (
        resolvedBlobFiles >= MAX_RESOLVED_BLOB_FILES ||
        resolvedBlobBytes >= MAX_RESOLVED_BLOB_BYTES
      ) {
        break
      }
      const dedupeKey = ref.teamId ? `${ref.teamId}:${ref.userId}` : ref.key
      if (seenKeys.has(dedupeKey)) continue
      const blobPath = blobPathForRef(blobRoot, ref.dbId, ref.blobNumber)
      try {
        const stat = fs.statSync(blobPath)
        if (!stat.isFile() || stat.size === 0 || stat.size > MAX_BLOB_FILE_BYTES) continue
        if (resolvedBlobBytes + stat.size > MAX_RESOLVED_BLOB_BYTES) continue
        resolvedBlobFiles += 1
        resolvedBlobBytes += stat.size
        const raw = fs.readFileSync(blobPath)
        const decoded = decodeIdbValueWrapper(raw)
        const ws = parseSlackReduxState(decoded, ref, rootState)
        // manifest.blobs is sorted newest-first; keep the newest snapshot per workspace.
        if (ws && !workspaces.has(ws.accountId)) {
          seenKeys.add(dedupeKey)
          workspaces.set(ws.accountId, ws)
        }
      } catch (err) {
        if (isPermissionError(err)) {
          // Keep decoding remaining blobs so one unreadable file does not discard other workspaces.
          blobPermDenied = true
        }
      }
    }

    for (const inlineRef of manifest.inlineValues) {
      const dedupeKey = inlineRef.teamId ? `${inlineRef.teamId}:${inlineRef.userId}` : inlineRef.key
      if (seenKeys.has(dedupeKey)) continue
      try {
        const decoded = decodeIdbValueWrapper(inlineRef.rawValue)
        const ws = parseSlackReduxState(decoded, inlineRef, rootState)
        if (ws && !workspaces.has(ws.accountId)) {
          seenKeys.add(dedupeKey)
          workspaces.set(ws.accountId, ws)
        }
      } catch {
        // Ignore undecodable inline record.
      }
    }

    // 2. Bounded fallback: if LevelDB had no resolved blobs (e.g. mid-compaction), scan newest blobs up to budget.
    // Skip fallback when an active manifest blob was permission-denied so stale blobs cannot mask denial.
    if (workspaces.size === 0 && !blobPermDenied) {
      let scannedFiles = 0
      let scannedBytes = 0
      for (const blob of collectBlobFiles(blobRoot)) {
        if (
          scannedFiles >= MAX_FALLBACK_BLOB_FILES ||
          scannedBytes + blob.size > MAX_FALLBACK_TOTAL_BYTES
        ) {
          break
        }
        scannedFiles += 1
        scannedBytes += blob.size
        try {
          const raw = fs.readFileSync(blob.path)
          const decoded = decodeIdbValueWrapper(raw)
          const ws = parseSlackReduxState(decoded, {}, rootState)
          if (ws && !workspaces.has(ws.accountId)) {
            workspaces.set(ws.accountId, ws)
          }
        } catch {
          // Ignore non-Redux blobs.
        }
      }
    }

    if (workspaces.size === 0 && blobPermDenied) {
      const deniedProbe = {
        state: "permission_denied",
        dir: probe.dir,
        installKind: probe.installKind,
        permissionRequired:
          probe.installKind === "appstore" ? "app_data_or_full_disk_access" : "full_disk_access",
        detail:
          probe.installKind === "appstore"
            ? 'Allow Ditto to access Slack data in macOS ("Access data from other apps" or System Settings → Privacy & Security → Full Disk Access).'
            : "Allow Ditto in System Settings → Privacy & Security → Full Disk Access to read local Slack Desktop data.",
      }
      return { probe: deniedProbe, workspaces: new Map(), permissionDenied: true }
    }

    const snapshot = {
      probe,
      workspaces,
      permissionDenied: false,
      rootState,
    }
    this.cached = {
      dir: probe.dir,
      fingerprint,
      loadedAt: now,
      checkedAt: now,
      snapshot,
    }
    return snapshot
  }

  /**
   * Non-blocking async snapshot loader using fs.promises + event-loop yields and
   * single-flight deduplication so shared Electron runtime channels stay responsive.
   */
  async loadSnapshotAsync() {
    if (this._inFlightSnapshot) return this._inFlightSnapshot
    const run = (async () => {
      const yieldTick = () => new Promise((resolve) => setImmediate(resolve))
      const probe = this.probeLocation()
      if (probe.state !== "readable") {
        return {
          probe,
          workspaces: new Map(),
          permissionDenied: probe.state === "permission_denied",
        }
      }

      const now = Date.now()
      let fingerprint = null
      if (
        this.cached &&
        this.cached.dir === probe.dir &&
        now - this.cached.loadedAt < this.cacheTtlMs
      ) {
        if (now - this.cached.checkedAt < 500) {
          return this.cached.snapshot
        }
        fingerprint = this.computeFingerprint(probe.dir)
        if (fingerprint === this.cached.fingerprint) {
          this.cached.checkedAt = now
          return this.cached.snapshot
        }
      }

      if (fingerprint === null) {
        fingerprint = this.computeFingerprint(probe.dir)
      }

      let rootState = null
      let permDenied = false
      try {
        rootState = await readRootStateAsync(probe.dir)
      } catch (err) {
        if (isPermissionError(err)) permDenied = true
      }

      const idbRoot = path.join(probe.dir, "IndexedDB")
      const ldbDir = path.join(idbRoot, "https_app.slack.com_0.indexeddb.leveldb")
      const blobRoot = path.join(idbRoot, "https_app.slack.com_0.indexeddb.blob")

      let ldbNames = []
      try {
        ldbNames = await fs.promises.readdir(ldbDir)
      } catch (err) {
        if (isPermissionError(err)) permDenied = true
      }
      try {
        await fs.promises.readdir(blobRoot)
      } catch (err) {
        if (isPermissionError(err)) permDenied = true
      }

      if (permDenied) {
        const deniedProbe = {
          state: "permission_denied",
          dir: probe.dir,
          installKind: probe.installKind,
          permissionRequired:
            probe.installKind === "appstore" ? "app_data_or_full_disk_access" : "full_disk_access",
          detail:
            probe.installKind === "appstore"
              ? 'Allow Ditto to access Slack data in macOS ("Access data from other apps" or System Settings → Privacy & Security → Full Disk Access).'
              : "Allow Ditto in System Settings → Privacy & Security → Full Disk Access to read local Slack Desktop data.",
        }
        return { probe: deniedProbe, workspaces: new Map(), permissionDenied: true }
      }

      const latestByCompositeKey = new Map()
      const consider = ({ seq, type, key, value }) => {
        const parsed = parseIdbPersistKey(key)
        if (!parsed || (parsed.indexId !== 1 && parsed.indexId !== 3)) return
        const composite = `${parsed.indexId}:${parsed.key}`
        const prev = latestByCompositeKey.get(composite)
        if (prev && prev.seq > seq) return
        latestByCompositeKey.set(composite, { seq, type, parsed, value: Buffer.from(value) })
      }

      const parseFileNum = (name) => {
        const m = /^(\d+)\.(?:ldb|sst|log)$/.exec(name)
        return m ? Number.parseInt(m[1], 10) : -1
      }
      const tableFiles = ldbNames
        .filter((name) => name.endsWith(".ldb") || name.endsWith(".sst") || name.endsWith(".log"))
        .sort((a, b) => parseFileNum(b) - parseFileNum(a) || b.localeCompare(a))
      let filesRead = 0
      let bytesRead = 0
      for (const name of tableFiles) {
        if (filesRead >= MAX_MANIFEST_FILES || bytesRead >= MAX_MANIFEST_TOTAL_BYTES) break
        const full = path.join(ldbDir, name)
        try {
          const st = await fs.promises.stat(full)
          if (!st.isFile() || st.size === 0 || st.size > MAX_LDB_FILE_BYTES) continue
          if (bytesRead + st.size > MAX_MANIFEST_TOTAL_BYTES) continue
          const buf = await fs.promises.readFile(full)
          filesRead += 1
          bytesRead += buf.length
          if (name.endsWith(".log")) readLevelDbWal(buf, consider)
          else readLevelDbSst(buf, consider)
        } catch {
          // Ignore unreadable transient LevelDB table
        }
        await yieldTick()
      }

      const blobs = []
      const inlineValues = []
      for (const entry of latestByCompositeKey.values()) {
        if (entry.type !== 1) continue
        if (entry.parsed.indexId === 3) {
          const meta = parseBlobEntryValue(entry.value)
          if (meta) {
            blobs.push({
              key: entry.parsed.key,
              dbId: entry.parsed.dbId,
              teamId: entry.parsed.teamId,
              userId: entry.parsed.userId,
              blobNumber: meta.blobNumber,
              seq: entry.seq,
            })
          }
        } else if (entry.parsed.indexId === 1) {
          const ver = readVarint(entry.value, 0)
          if (ver && ver.nextOffset < entry.value.length) {
            inlineValues.push({
              key: entry.parsed.key,
              dbId: entry.parsed.dbId,
              teamId: entry.parsed.teamId,
              userId: entry.parsed.userId,
              rawValue: entry.value.subarray(ver.nextOffset),
              seq: entry.seq,
            })
          }
        }
      }
      blobs.sort((a, b) => b.seq - a.seq)
      inlineValues.sort((a, b) => b.seq - a.seq)

      const workspaces = new Map()
      const seenKeys = new Set()
      let blobPermDenied = false

      let resolvedBlobFiles = 0
      let resolvedBlobBytes = 0
      for (const ref of blobs) {
        if (
          resolvedBlobFiles >= MAX_RESOLVED_BLOB_FILES ||
          resolvedBlobBytes >= MAX_RESOLVED_BLOB_BYTES
        ) {
          break
        }
        const dedupeKey = ref.teamId ? `${ref.teamId}:${ref.userId}` : ref.key
        if (seenKeys.has(dedupeKey)) continue
        const blobPath = blobPathForRef(blobRoot, ref.dbId, ref.blobNumber)
        try {
          const stat = await fs.promises.stat(blobPath)
          if (!stat.isFile() || stat.size === 0 || stat.size > MAX_BLOB_FILE_BYTES) continue
          if (resolvedBlobBytes + stat.size > MAX_RESOLVED_BLOB_BYTES) continue
          resolvedBlobFiles += 1
          resolvedBlobBytes += stat.size
          const raw = await fs.promises.readFile(blobPath)
          await yieldTick()
          const decoded = decodeIdbValueWrapper(raw)
          const ws = parseSlackReduxState(decoded, ref, rootState)
          if (ws && !workspaces.has(ws.accountId)) {
            seenKeys.add(dedupeKey)
            workspaces.set(ws.accountId, ws)
          }
        } catch (err) {
          if (isPermissionError(err)) {
            // Keep decoding remaining blobs so one unreadable file does not discard other workspaces.
            blobPermDenied = true
          }
        }
      }

      for (const inlineRef of inlineValues) {
        const dedupeKey = inlineRef.teamId ? `${inlineRef.teamId}:${inlineRef.userId}` : inlineRef.key
        if (seenKeys.has(dedupeKey)) continue
        try {
          const decoded = decodeIdbValueWrapper(inlineRef.rawValue)
          const ws = parseSlackReduxState(decoded, inlineRef, rootState)
          if (ws && !workspaces.has(ws.accountId)) {
            seenKeys.add(dedupeKey)
            workspaces.set(ws.accountId, ws)
          }
        } catch {
          // Ignore undecodable inline record.
        }
        await yieldTick()
      }

      if (workspaces.size === 0 && !blobPermDenied) {
        let scannedFiles = 0
        let scannedBytes = 0
        for (const blob of await collectBlobFilesAsync(blobRoot, yieldTick)) {
          if (
            scannedFiles >= MAX_FALLBACK_BLOB_FILES ||
            scannedBytes + blob.size > MAX_FALLBACK_TOTAL_BYTES
          ) {
            break
          }
          scannedFiles += 1
          scannedBytes += blob.size
          try {
            const raw = await fs.promises.readFile(blob.path)
            await yieldTick()
            const decoded = decodeIdbValueWrapper(raw)
            const ws = parseSlackReduxState(decoded, {}, rootState)
            if (ws && !workspaces.has(ws.accountId)) {
              workspaces.set(ws.accountId, ws)
            }
          } catch {
            // Ignore non-Redux blobs.
          }
        }
      }

      if (workspaces.size === 0 && blobPermDenied) {
        const deniedProbe = {
          state: "permission_denied",
          dir: probe.dir,
          installKind: probe.installKind,
          permissionRequired:
            probe.installKind === "appstore" ? "app_data_or_full_disk_access" : "full_disk_access",
          detail:
            probe.installKind === "appstore"
              ? 'Allow Ditto to access Slack data in macOS ("Access data from other apps" or System Settings → Privacy & Security → Full Disk Access).'
              : "Allow Ditto in System Settings → Privacy & Security → Full Disk Access to read local Slack Desktop data.",
        }
        return { probe: deniedProbe, workspaces: new Map(), permissionDenied: true }
      }

      const snapshot = {
        probe,
        workspaces,
        permissionDenied: false,
        rootState,
      }
      this.cached = {
        dir: probe.dir,
        fingerprint,
        loadedAt: now,
        checkedAt: now,
        snapshot,
      }
      return snapshot
    })()

    this._inFlightSnapshot = run
    try {
      return await run
    } finally {
      if (this._inFlightSnapshot === run) {
        this._inFlightSnapshot = null
      }
    }
  }

  async statusAsync() {
    const snap = await this.loadSnapshotAsync()
    return this._formatStatus(snap)
  }

  async conversationsAsync(accountId = "") {
    const snap = await this.loadSnapshotAsync()
    return this._formatConversations(snap, accountId)
  }

  async messagesAsync(conversationId, limit = 80, beforeId = "", accountId = "") {
    if (typeof conversationId !== "string" || !conversationId.trim()) {
      throw new Error("Choose a Slack conversation.")
    }
    const snap = await this.loadSnapshotAsync()
    return this._formatMessages(snap, conversationId, limit, beforeId, accountId)
  }

  async searchMessagesAsync(query, options = {}) {
    const q = typeof query === "string" ? query.trim() : ""
    if (!q) return []
    const snap = await this.loadSnapshotAsync()
    return this._formatSearch(snap, q, options)
  }

  async listFilesAsync(options = {}) {
    const snap = await this.loadSnapshotAsync()
    return this._formatFiles(snap, options)
  }

  status() {
    return this._formatStatus(this.loadSnapshot())
  }

  _formatStatus(snap) {
    if (snap.probe.state !== "readable") {
      return {
        connected: false,
        readOnly: true,
        permissionDenied: snap.probe.state === "permission_denied",
        reason: snap.probe.state,
        installKind: snap.probe.installKind || undefined,
        dataDir: snap.probe.dir || undefined,
        permissionRequired: snap.probe.permissionRequired || undefined,
        detail: snap.probe.detail,
        accounts: [],
      }
    }

    const workspaces = [...snap.workspaces.values()]
    if (workspaces.length === 0) {
      return {
        connected: false,
        readOnly: true,
        permissionDenied: false,
        reason: "empty_cache",
        installKind: snap.probe.installKind,
        dataDir: snap.probe.dir,
        detail:
          "Slack Desktop is installed, but no local workspace cache was found yet. Open Slack Desktop and visit a channel to populate local cache.",
        accounts: [],
      }
    }

    const totalMessages = workspaces.reduce((sum, w) => sum + w.stats.messages, 0)
    const totalChannels = workspaces.reduce((sum, w) => sum + w.stats.channels, 0)
    const accounts = workspaces.map((ws) => ({
      accountId: ws.accountId,
      connected: true,
      user: {
        id: ws.accountId,
        displayName: ws.workspaceName,
        handle: ws.domain || ws.selfHandle || ws.accountId,
        ...(ws.avatarUrl ? { avatarUrl: ws.avatarUrl } : {}),
      },
      detail: `${ws.stats.channels} channels · ${ws.stats.messages} cached messages`,
      stats: ws.stats,
    }))

    const primary = accounts[0]
    return {
      connected: true,
      readOnly: true,
      permissionDenied: false,
      reason: "connected",
      installKind: snap.probe.installKind,
      dataDir: snap.probe.dir,
      detail: `Reading local Slack cache (${workspaces.length} ${workspaces.length === 1 ? "workspace" : "workspaces"}, ${totalChannels} channels, ${totalMessages} cached messages). Read-only.`,
      user: primary.user,
      accounts,
      stats: {
        workspaces: workspaces.length,
        channels: totalChannels,
        messages: totalMessages,
        files: workspaces.reduce((sum, w) => sum + w.stats.files, 0),
        downloadedFiles: workspaces.reduce((sum, w) => sum + w.stats.downloadedFiles, 0),
      },
    }
  }

  resolveWorkspaces(snap, accountId = "") {
    const all = [...snap.workspaces.values()]
    if (!accountId) return all
    const needle = String(accountId).trim().toLowerCase()
    const matched = all.filter(
      (ws) =>
        ws.accountId.toLowerCase() === needle ||
        ws.workspaceName.toLowerCase() === needle ||
        (ws.domain && ws.domain.toLowerCase() === needle)
    )
    if (matched.length === 0) {
      throw new Error(`Local Slack workspace "${accountId}" was not found.`)
    }
    return matched
  }

  conversations(accountId = "") {
    return this._formatConversations(this.loadSnapshot(), accountId)
  }

  _formatConversations(snap, accountId = "") {
    if (snap.permissionDenied) throw new Error(snap.probe.detail)
    const targetWorkspaces = this.resolveWorkspaces(snap, accountId)
    const rows = targetWorkspaces.flatMap((ws) => ws.conversations)
    rows.sort((a, b) => {
      const hasA = (a.cachedMessageCount || 0) > 0 ? 1 : 0
      const hasB = (b.cachedMessageCount || 0) > 0 ? 1 : 0
      if (hasA !== hasB) return hasB - hasA
      const ta = Date.parse(a.latestMessageAt || "") || 0
      const tb = Date.parse(b.latestMessageAt || "") || 0
      if (ta !== tb) return tb - ta
      return a.title.localeCompare(b.title, undefined, { sensitivity: "base" })
    })
    return rows
  }

  messages(conversationId, limit = 80, beforeId = "", accountId = "") {
    if (typeof conversationId !== "string" || !conversationId.trim()) {
      throw new Error("Choose a Slack conversation.")
    }
    return this._formatMessages(this.loadSnapshot(), conversationId, limit, beforeId, accountId)
  }

  _formatMessages(snap, conversationId, limit = 80, beforeId = "", accountId = "") {
    if (snap.permissionDenied) throw new Error(snap.probe.detail)
    const targetWorkspaces = this.resolveWorkspaces(snap, accountId)
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(limit) || 80))

    let list = null
    for (const ws of targetWorkspaces) {
      if (ws.messagesByChannel.has(conversationId)) {
        list = ws.messagesByChannel.get(conversationId)
        break
      }
    }
    if (!list) return []

    let filtered = list
    if (beforeId) {
      filtered = list.filter((msg) => compareSlackTsAsc(msg.id, beforeId) < 0)
    }
    const start = Math.max(0, filtered.length - safeLimit)
    const page = filtered.slice(start)
    if (page.length > 0 && start > 0) {
      return page.map((msg, idx) => (idx === 0 ? { ...msg, hasMoreOlder: true } : msg))
    }
    return page
  }

  searchMessages(query, options = {}) {
    const q = typeof query === "string" ? query.trim() : ""
    if (!q) return []
    return this._formatSearch(this.loadSnapshot(), q, options)
  }

  _formatSearch(snap, q, options = {}) {
    if (snap.permissionDenied) throw new Error(snap.probe.detail)
    const targetWorkspaces = this.resolveWorkspaces(snap, options.accountId || "")
    const channelFilter = typeof options.channelId === "string" ? options.channelId.trim() : ""
    const safeLimit = Math.max(1, Math.min(100, Math.trunc(options.limit) || 30))
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean)

    const hits = []
    for (const ws of targetWorkspaces) {
      const convById = new Map(ws.conversations.map((c) => [c.id, c]))
      for (const [channelId, msgs] of ws.messagesByChannel.entries()) {
        if (channelFilter && channelId !== channelFilter) continue
        const conv = convById.get(channelId)
        const channelTitle = conv?.title || channelId
        for (const msg of msgs) {
          const fileNames = (msg.attachments || []).map((a) => a.filename || "").join(" ")
          const haystack = `${msg.content || ""} ${msg.author?.displayName || ""} ${msg.author?.handle || ""} ${channelTitle} ${fileNames}`.toLowerCase()
          if (tokens.every((tok) => haystack.includes(tok))) {
            hits.push({
              ...msg,
              channelTitle,
              channelKind: conv?.kind || "channel",
              workspaceName: ws.workspaceName,
            })
          }
        }
      }
    }

    hits.sort((a, b) => compareSlackTsAsc(b.id, a.id))
    return hits.slice(0, safeLimit)
  }

  listFiles(options = {}) {
    return this._formatFiles(this.loadSnapshot(), options)
  }

  _formatFiles(snap, options = {}) {
    if (snap.permissionDenied) throw new Error(snap.probe.detail)
    const targetWorkspaces = this.resolveWorkspaces(snap, options.accountId || "")
    const channelFilter = typeof options.channelId === "string" ? options.channelId.trim() : ""
    const downloadedOnly = Boolean(options.downloadedOnly)
    const safeLimit = Math.max(1, Math.min(200, Math.trunc(options.limit) || 50))

    const files = []
    for (const ws of targetWorkspaces) {
      for (const file of ws.files) {
        if (downloadedOnly && !file.downloadedOnDisk) continue
        if (channelFilter && !file.channelIds.includes(channelFilter)) continue
        files.push(file)
      }
    }
    files.sort((a, b) => (Date.parse(b.createdAt || "") || 0) - (Date.parse(a.createdAt || "") || 0))
    return files.slice(0, safeLimit)
  }
}

module.exports = {
  LocalSlackReader,
  snappyDecompress,
  decodeIdbValueWrapper,
  readSlackIndexedDbManifest,
  parseSlackReduxState,
  extractBlockKitText,
  formatSlackText,
  defaultMacSlackCandidates,
  MACOS_DIRECT_RELATIVE,
  MACOS_APPSTORE_RELATIVE,
}
