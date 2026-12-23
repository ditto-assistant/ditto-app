"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const v8 = require("node:v8")
const {
  LocalSlackReader,
  snappyDecompress,
  decodeIdbValueWrapper,
  readSlackIndexedDbManifest,
  parseSlackReduxState,
} = require("../src/local-slack.cjs")
const { ChannelRuntime } = require("../channel-host.cjs")
const { startChannelAgent } = require("../src/channel-agent.cjs")

function removeTree(dir) {
  fs.rmSync(dir, {
    recursive: true,
    force: true,
    maxRetries: 20,
    retryDelay: 50,
  })
}

// node:test runs after hooks in registration order. A directory delete
// registered before its owner closes still sees the SQLite file locked on
// Windows. Record cleanups as resources are created and run them in reverse
// so every handle closes before its directory is removed.
function deferCleanup(t) {
  const steps = []
  t.after(async () => {
    const errors = []
    for (let i = steps.length - 1; i >= 0; i -= 1) {
      try {
        await steps[i]()
      } catch (error) {
        errors.push(error)
      }
    }
    if (errors.length > 0) throw new AggregateError(errors, "cleanup failed")
  })
  return {
    close(fn) {
      steps.push(fn)
    },
    dir(directory) {
      steps.push(() => removeTree(directory))
    },
  }
}

function encodeVarint(value) {
  const bytes = []
  let v = value
  while (v >= 0x80) {
    bytes.push((v & 0x7f) | 0x80)
    v = Math.floor(v / 128)
  }
  bytes.push(v & 0x7f)
  return Buffer.from(bytes)
}

/**
 * Encodes uncompressed literals into a valid Snappy stream (for synthetic fixtures).
 */
function snappyCompressLiterals(src) {
  const parts = [encodeVarint(src.length)]
  let offset = 0
  while (offset < src.length) {
    const chunkLen = Math.min(60, src.length - offset)
    parts.push(Buffer.from([(chunkLen - 1) << 2]))
    parts.push(src.subarray(offset, offset + chunkLen))
    offset += chunkLen
  }
  return Buffer.concat(parts)
}

function encodeIdbBlob(obj, { compression = 0x02, v8VersionOverride = null } = {}) {
  const v8Buf = Buffer.from(v8.serialize(obj))
  if (v8VersionOverride !== null) v8Buf[1] = v8VersionOverride
  // Blink SerializedScriptValue v21 + empty trailer offset (0xfe + 13 zero bytes)
  const blinkHeader = Buffer.alloc(16)
  blinkHeader[0] = 0xff
  blinkHeader[1] = 0x15
  blinkHeader[2] = 0xfe
  const payload = Buffer.concat([blinkHeader, v8Buf])
  if (compression === 0x01) {
    return Buffer.concat([Buffer.from([0xff, 0x11, 0x01]), payload])
  }
  return Buffer.concat([
    Buffer.from([0xff, 0x11, 0x02]),
    snappyCompressLiterals(payload),
  ])
}

function encodeUtf16be(str) {
  const out = Buffer.alloc(str.length * 2)
  for (let i = 0; i < str.length; i += 1) {
    out.writeUInt16BE(str.charCodeAt(i), i * 2)
  }
  return out
}

function buildBlobEntryKey(dbId, storeId, keyStr) {
  return Buffer.concat([
    Buffer.from([0x00, dbId, storeId, 0x03, 0x01]),
    encodeVarint(keyStr.length),
    encodeUtf16be(keyStr),
  ])
}

function buildBlobEntryValue(blobNumber) {
  const mime = "application/vnd.blink-idb-value-wrapper"
  return Buffer.concat([
    Buffer.from([0x00]),
    encodeVarint(blobNumber),
    encodeVarint(mime.length),
    encodeUtf16be(mime),
    encodeVarint(1024),
  ])
}

const TEST_CRC32C_TABLE = (() => {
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
  crc = TEST_CRC32C_TABLE[(crc ^ fragType) & 0xff] ^ (crc >>> 8)
  for (let i = 0; i < payload.length; i += 1) {
    crc = TEST_CRC32C_TABLE[(crc ^ payload[i]) & 0xff] ^ (crc >>> 8)
  }
  crc = (crc ^ 0xffffffff) >>> 0
  return ((((crc >>> 15) | (crc << 17)) >>> 0) + 0xa282ead8) >>> 0
}

function buildLevelDbWal(entries) {
  // Single FULL WAL record holding a WriteBatch of Put (type=1) / Delete (type=0) ops.
  const bodyParts = []
  const hdr = Buffer.alloc(12)
  hdr.writeUInt32LE(entries[0]?.seq ?? 1, 0)
  hdr.writeUInt32LE(0, 4)
  hdr.writeUInt32LE(entries.length, 8)
  bodyParts.push(hdr)
  for (const e of entries) {
    bodyParts.push(Buffer.from([e.type]))
    bodyParts.push(encodeVarint(e.key.length))
    bodyParts.push(e.key)
    if (e.type === 1) {
      bodyParts.push(encodeVarint(e.value.length))
      bodyParts.push(e.value)
    }
  }
  const batch = Buffer.concat(bodyParts)
  const recHdr = Buffer.alloc(7)
  recHdr.writeUInt32LE(levelDbMaskedCrc32c(1, batch), 0)
  recHdr.writeUInt16LE(batch.length, 4)
  recHdr[6] = 1 // FULL record
  return Buffer.concat([recHdr, batch])
}

function createSyntheticSlackFixture(rootDir, { downloadDir = path.join(rootDir, "Downloads") } = {}) {
  const slackDir = path.join(rootDir, "Slack")
  const storageDir = path.join(slackDir, "storage")
  const ldbDir = path.join(slackDir, "IndexedDB", "https_app.slack.com_0.indexeddb.leveldb")
  const blobDir = path.join(slackDir, "IndexedDB", "https_app.slack.com_0.indexeddb.blob", "2", "10")
  fs.mkdirSync(downloadDir, { recursive: true })
  const downloadFile = path.join(downloadDir, "quarterly-plan.pdf")
  fs.mkdirSync(storageDir, { recursive: true })
  fs.mkdirSync(ldbDir, { recursive: true })
  fs.mkdirSync(blobDir, { recursive: true })
  fs.writeFileSync(downloadFile, "%PDF-1.4 synthetic fixture")

  // Deliberately place a fake Cookies file that must never be read or exposed.
  fs.writeFileSync(path.join(slackDir, "Cookies"), "SHOULD_NEVER_BE_READ_COOKIE_SECRET")

  fs.writeFileSync(
    path.join(storageDir, "root-state.json"),
    JSON.stringify({
      workspaces: {
        T0DEMO0001: {
          id: "T0DEMO0001",
          name: "Acme Synthetic",
          domain: "acme-synthetic",
          url: "https://acme-synthetic.slack.com/",
          icon: { image_88: "https://a.slack-edge.com/demo/icon_88.png" },
        },
      },
      workspacesMeta: {
        selectedWorkspaceId: "T0DEMO0001",
        selectedUserId: "U0SELF0001",
      },
      downloads: {
        T0DEMO0001: {
          DL0001: {
            id: "DL0001",
            teamId: "T0DEMO0001",
            userId: "U0ALICE001",
            url: "https://files.slack.com/files-pri/T0DEMO0001-F0FILE0001/download/quarterly-plan.pdf?t=secret-query",
            downloadState: "completed",
            downloadPath: downloadFile,
            startTime: 1760000000000,
            endTime: 1760000005000,
          },
        },
      },
    })
  )

  const staleRedux = {
    teams: { T0DEMO0001: { id: "T0DEMO0001", name: "Stale Workspace" } },
    channels: { C0STALE001: { id: "C0STALE001", name: "stale-channel", is_channel: true } },
    messages: {
      C0STALE001: {
        "1700000000.000001": { ts: "1700000000.000001", user: "U0SELF0001", text: "stale blob must be ignored" },
      },
    },
  }

  const activeRedux = {
    bootData: { user_id: "U0SELF0001" },
    teams: {
      T0DEMO0001: { id: "T0DEMO0001", name: "Acme Synthetic", domain: "acme-synthetic" },
    },
    members: {
      U0SELF0001: {
        id: "U0SELF0001",
        name: "selfuser",
        real_name: "Self Tester",
        is_self: true,
        profile: { display_name: "Self Tester", image_72: "https://avatars.slack-edge.com/self.png" },
      },
      U0ALICE001: {
        id: "U0ALICE001",
        name: "alice",
        real_name: "Alice Example",
        is_self: false,
        profile: { display_name: "Alice", image_72: "https://avatars.slack-edge.com/alice.png" },
      },
    },
    bots: {
      B0DEPLOY01: { id: "B0DEPLOY01", name: "Deploy Bot" },
    },
    channels: {
      C0ENG00001: {
        id: "C0ENG00001",
        name: "engineering",
        is_channel: true,
        topic: { value: "Release checklist & deploys" },
        updated: 1760000200000,
      },
      D0ALICE001: {
        id: "D0ALICE001",
        is_im: true,
        user: "U0ALICE001",
        updated: 1760000300000,
      },
      G0GROUP001: {
        id: "G0GROUP001",
        name: "mpdm-selfuser--alice-1",
        is_mpim: true,
        updated: 1760000100000,
      },
    },
    files: {
      F0FILE0001: {
        id: "F0FILE0001",
        name: "quarterly-plan.pdf",
        title: "Quarterly Plan",
        mimetype: "application/pdf",
        filetype: "pdf",
        size: 24,
        created: 1760000000,
        user: "U0ALICE001",
        url_private_download: "https://files.slack.com/files-pri/T0DEMO0001-F0FILE0001/download/quarterly-plan.pdf",
        permalink: "https://acme-synthetic.slack.com/files/U0ALICE001/F0FILE0001/quarterly-plan.pdf",
        channels: ["C0ENG00001"],
      },
    },
    reactions: {
      "message-1760000100.000100-C0ENG00001": [
        { name: "rocket", count: 2, users: ["U0SELF0001", "U0ALICE001"] },
      ],
    },
    messages: {
      C0ENG00001: {
        "1760000100.000100": {
          ts: "1760000100.000100",
          user: "U0ALICE001",
          text: "Hey <@U0SELF0001>, check <#C0ENG00001|engineering> and <https://example.com|docs>!",
          files: ["F0FILE0001"],
        },
        "1760000200.000200": {
          ts: "1760000200.000200",
          thread_ts: "1760000100.000100",
          user: "U0SELF0001",
          text: "",
          blocks: [
            {
              type: "rich_text",
              elements: [
                {
                  type: "rich_text_section",
                  elements: [{ type: "text", text: "Looks great from Block Kit!" }],
                },
              ],
            },
          ],
        },
        "1760000250.000300": {
          ts: "1760000250.000300",
          bot_id: "B0DEPLOY01",
          text: "",
          attachments: [
            {
              title: "Production Deploy #42",
              text: "All green in us-east",
              fields: [{ title: "Commit", value: "abc1234" }],
            },
          ],
        },
      },
      D0ALICE001: {
        "1760000300.000400": {
          ts: "1760000300.000400",
          user: "U0ALICE001",
          text: "Direct message ping about quarterly budget",
        },
      },
    },
    unreadChannelCounts: {
      D0ALICE001: { unreadCnt: 1, unreadHighlightCnt: 1 },
    },
  }

  // Write stale blob 0x1011 and active blob 0x1012 (using v8 version byte 0x10 to verify version compat!)
  fs.writeFileSync(path.join(blobDir, "1011"), encodeIdbBlob(staleRedux))
  fs.writeFileSync(
    path.join(blobDir, "1012"),
    encodeIdbBlob(activeRedux, { compression: 0x02, v8VersionOverride: 0x10 })
  )

  const key = buildBlobEntryKey(2, 1, "persist:slack-client-T0DEMO0001-U0SELF0001")
  const wal = buildLevelDbWal([
    { seq: 10, type: 1, key, value: buildBlobEntryValue(0x1011) },
    { seq: 11, type: 0, key },
    { seq: 12, type: 1, key, value: buildBlobEntryValue(0x1012) },
  ])
  fs.writeFileSync(path.join(ldbDir, "000001.log"), wal)

  return { slackDir, downloadFile }
}

test("snappyDecompress and decodeIdbValueWrapper decode Snappy+Blink+V8 payloads including v16 version bump", () => {
  const payload = Buffer.from("hello local slack world ".repeat(20))
  const compressed = snappyCompressLiterals(payload)
  assert.deepEqual(snappyDecompress(compressed), payload)

  const blob = encodeIdbBlob({ ok: true, count: 42 }, { compression: 0x02, v8VersionOverride: 0x10 })
  assert.deepEqual(decodeIdbValueWrapper(blob), { ok: true, count: 42 })

  const uncompressed = encodeIdbBlob({ raw: "yes" }, { compression: 0x01 })
  assert.deepEqual(decodeIdbValueWrapper(uncompressed), { raw: "yes" })
})

test("LocalSlackReader resolves active WAL blob, ignores stale blobs, formats mrkdwn/BlockKit/attachments, and links local downloads", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-"))
  t.after(() => removeTree(root))
  const { slackDir, downloadFile } = createSyntheticSlackFixture(root)

  const manifest = readSlackIndexedDbManifest(
    path.join(slackDir, "IndexedDB", "https_app.slack.com_0.indexeddb.leveldb")
  )
  assert.equal(manifest.blobs.length, 1)
  assert.equal(manifest.blobs[0].blobNumber, 0x1012)
  assert.equal(manifest.blobs[0].teamId, "T0DEMO0001")

  const reader = new LocalSlackReader({ dataDirs: [slackDir] })
  const status = reader.status()
  assert.equal(status.connected, true)
  assert.equal(status.readOnly, true)
  assert.equal(status.accounts.length, 1)
  assert.equal(status.accounts[0].user.displayName, "Acme Synthetic")
  assert.equal(status.stats.messages, 4)
  assert.equal(status.stats.downloadedFiles, 1)

  const convs = reader.conversations()
  assert.equal(convs.length, 3)
  assert.equal(convs.some((c) => c.id === "C0STALE001"), false, "stale blob must never leak")

  const dm = convs.find((c) => c.id === "D0ALICE001")
  assert.equal(dm.kind, "direct")
  assert.equal(dm.title, "Alice")
  assert.equal(dm.hasUnread, true)
  assert.equal(dm.mentionCount, 1)

  const group = convs.find((c) => c.id === "G0GROUP001")
  assert.equal(group.kind, "group")
  assert.equal(group.title, "Alice")

  const engMsgs = reader.messages("C0ENG00001", 80)
  assert.equal(engMsgs.length, 3)
  assert.equal(engMsgs[0].content, "Hey @Self Tester, check #engineering and docs (https://example.com)!")
  assert.equal(engMsgs[0].reactions[0].emoji, ":rocket:")
  assert.equal(engMsgs[0].reactions[0].byMe, true)
  assert.equal(engMsgs[0].attachments[0].localPath, downloadFile)
  assert.equal(engMsgs[0].attachments[0].downloadedOnDisk, true)

  assert.equal(engMsgs[1].content, "Looks great from Block Kit!")
  assert.equal(engMsgs[1].replyToId, "1760000100.000100")
  assert.equal(engMsgs[1].author.isSelf, true)

  assert.match(engMsgs[2].content, /Production Deploy #42/)
  assert.match(engMsgs[2].content, /Commit: abc1234/)
  assert.equal(engMsgs[2].author.displayName, "Deploy Bot")

  // Pagination beforeId
  const older = reader.messages("C0ENG00001", 10, engMsgs[1].id)
  assert.equal(older.length, 1)
  assert.equal(older[0].id, engMsgs[0].id)

  // Full-text on-device search
  const hits = reader.searchMessages("quarterly budget")
  assert.equal(hits.length, 1)
  assert.equal(hits[0].channelId, "D0ALICE001")
  assert.equal(hits[0].channelTitle, "Alice")

  // File listing with downloadedOnly filter
  const downloadedFiles = reader.listFiles({ downloadedOnly: true })
  assert.equal(downloadedFiles.length, 1)
  assert.equal(downloadedFiles[0].localPath, downloadFile)
  assert.equal(downloadedFiles[0].downloadedOnDisk, true)
})

test("Windows Slack permission denial does not mention macOS", (t) => {
  if (process.platform === "win32" || (typeof process.getuid === "function" && process.getuid() === 0)) {
    return
  }
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-win-deny-"))
  const slackDir = path.join(root, "Slack")
  fs.mkdirSync(slackDir, { mode: 0o000 })
  t.after(() => {
    try {
      fs.chmodSync(slackDir, 0o700)
    } catch {
      // Ignore cleanup errors.
    }
    removeTree(root)
  })
  const reader = new LocalSlackReader({
    platform: "win32",
    homeDir: root,
    env: { APPDATA: root },
  })
  const probe = reader.probeLocation()
  assert.equal(probe.state, "permission_denied")
  assert.match(probe.detail, /Windows/)
  assert.doesNotMatch(probe.detail, /macOS|Full Disk Access/i)
})

test("LocalSlackReader reports macOS permission_denied cleanly when directory is unreadable", { skip: process.platform === "win32" }, (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-perm-"))
  const lockedDir = path.join(root, "Slack")
  fs.mkdirSync(lockedDir, { mode: 0o000 })
  t.after(() => {
    try {
      fs.chmodSync(lockedDir, 0o700)
    } catch {
      // Ignore cleanup errors.
    }
    removeTree(root)
  })

  // Running as root ignores chmod 000; skip only when UID === 0.
  if (typeof process.getuid === "function" && process.getuid() === 0) return

  const reader = new LocalSlackReader({ dataDirs: [lockedDir] })
  const status = reader.status()
  assert.equal(status.connected, false)
  assert.equal(status.permissionDenied, true)
  assert.equal(status.reason, "permission_denied")
  assert.match(status.detail, /Full Disk Access/i)
})

test("ChannelRuntime + channel-agent expose read-only local Slack and refuse sends", async (t) => {
  const cleanup = deferCleanup(t)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-host-"))
  cleanup.dir(root)
  const { slackDir } = createSyntheticSlackFixture(root)

  const runtime = new ChannelRuntime({
    home: path.join(root, "state"),
    binaryDir: path.join(root, "bin"),
    slackDataDirs: [slackDir],
  })
  cleanup.close(() => runtime.close())

  const status = await runtime.call("status", "slack")
  assert.equal(status.connected, true)
  assert.equal(status.readOnly, true)

  const convs = await runtime.call("conversations", "slack")
  assert.equal(convs.length, 3)

  const hits = await runtime.call("search", "slack", "Block Kit")
  assert.equal(hits.length, 1)
  assert.equal(hits[0].channelId, "C0ENG00001")

  const files = await runtime.call("files", "slack", { downloadedOnly: true })
  assert.equal(files.length, 1)

  await assert.rejects(
    runtime.call("send", "slack", "C0ENG00001", "nope", "00000000-0000-0000-0000-000000000001", "T0DEMO0001"),
    /read-only/i
  )

  const bridge = await startChannelAgent({
    channelRuntime: runtime,
    services: ["slack"],
  })
  cleanup.close(() => bridge.close())

  const callBridge = async (body) => {
    const res = await fetch(`http://127.0.0.1:${bridge.port}/channel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridge.token}`,
      },
      body: JSON.stringify(body),
    })
    return { status: res.status, json: await res.json() }
  }

  const searchRes = await callBridge({ service: "slack", action: "search_messages", query: "Deploy" })
  assert.equal(searchRes.status, 200)
  assert.equal(searchRes.json.results.length, 1)

  const sendRes = await callBridge({
    service: "slack",
    action: "send_message",
    channelId: "C0ENG00001",
    content: "should be refused",
  })
  assert.equal(sendRes.status, 400)
  assert.match(sendRes.json.error, /read-only/i)
})

test("LocalSlackReader hardens Snappy bounds, multi-byte IDB KeyPrefix, newest snapshot precedence, .sst fingerprint, and async loader", async (t) => {
  // Snappy 4-byte literal length with high bit set must throw instead of looping.
  assert.throws(() => snappyDecompress(Buffer.from([0x10, 0xfc, 0xfa, 0xff, 0xff, 0xff])))
  // Implausible declared length must throw before allocating.
  assert.throws(() => snappyDecompress(Buffer.from([0x80, 0x80, 0x80, 0x20, 0x00, 0x41])))

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-hardened-"))
  t.after(() => removeTree(root))
  const { slackDir } = createSyntheticSlackFixture(root)

  // Multi-byte KeyPrefix (dbId=300, storeId=260) + newer blob for same workspace T0DEMO0001.
  const multiDbDir = path.join(slackDir, "IndexedDB", "https_app.slack.com_0.indexeddb.blob", "300", "10")
  fs.mkdirSync(multiDbDir, { recursive: true })
  const newerRedux = {
    bootData: { user_id: "U0NEW00001" },
    teams: { T0DEMO0001: { id: "T0DEMO0001", name: "Acme Synthetic", domain: "acme-synthetic" } },
    members: { U0NEW00001: { id: "U0NEW00001", name: "newuser", is_self: true, profile: { display_name: "New User" } } },
    channels: { C0NEW00001: { id: "C0NEW00001", name: "fresh-channel", is_channel: true } },
    messages: {
      C0NEW00001: {
        "1760000999.000100": { ts: "1760000999.000100", user: "U0NEW00001", text: "Newest snapshot wins" },
      },
    },
  }
  fs.writeFileSync(path.join(multiDbDir, "1020"), encodeIdbBlob(newerRedux))

  const multiBytePrefix = Buffer.from([(1 << 5) | (1 << 2) | 0, 0x2c, 0x01, 0x04, 0x01, 0x03, 0x01])
  const newerKeyStr = "persist:slack-client-T0DEMO0001-U0NEW00001"
  const newerKey = Buffer.concat([multiBytePrefix, encodeVarint(newerKeyStr.length), encodeUtf16be(newerKeyStr)])
  const olderKey = buildBlobEntryKey(2, 1, "persist:slack-client-T0DEMO0001-U0SELF0001")
  const ldbDir = path.join(slackDir, "IndexedDB", "https_app.slack.com_0.indexeddb.leveldb")
  fs.writeFileSync(
    path.join(ldbDir, "000002.log"),
    buildLevelDbWal([
      { seq: 20, type: 1, key: olderKey, value: buildBlobEntryValue(0x1012) },
      { seq: 21, type: 1, key: newerKey, value: buildBlobEntryValue(0x1020) },
    ])
  )

  const reader = new LocalSlackReader({ dataDirs: [slackDir] })
  const fp1 = reader.computeFingerprint(slackDir)
  fs.writeFileSync(path.join(ldbDir, "000003.sst"), Buffer.from("synthetic-sst-touch"))
  const fp2 = reader.computeFingerprint(slackDir)
  assert.notEqual(fp1, fp2, ".sst file changes must update cache fingerprint")

  const [status, convs, hits] = await Promise.all([
    reader.statusAsync(),
    reader.conversationsAsync(),
    reader.searchMessagesAsync("Newest snapshot wins"),
  ])
  assert.equal(status.connected, true)
  assert.equal(convs[0].id, "C0NEW00001")
  assert.equal(hits.length, 1)

  // Distinct persisted snapshots whose keys differ only by separators stay distinct (SHA-256 fallback).
  const keylessA = parseSlackReduxState(
    { channels: { C0A0000001: { id: "C0A0000001", name: "alpha", is_channel: true } } },
    { key: "persist:slack-client-a:b" },
    null
  )
  const keylessB = parseSlackReduxState(
    { channels: { C0B0000001: { id: "C0B0000001", name: "beta", is_channel: true } } },
    { key: "persist:slack-client-a-b" },
    null
  )
  assert.notEqual(keylessA.accountId, keylessB.accountId)
  assert.doesNotMatch(keylessA.accountId, /[:\s/\\]/)
})

test("Slack channel-agent strips localPath while preserving attachment metadata and sizes, and packets confine Slack downloads to explicit/default approved roots", async (t) => {
  const { createKnowledgePacket } = require("../src/packets.cjs")
  const cleanup = deferCleanup(t)
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-pkt-"))
  cleanup.dir(root)
  const customDownloadDir = path.join(root, "custom-slack-saves")
  const { slackDir } = createSyntheticSlackFixture(root, { downloadDir: customDownloadDir })

  // Custom data dir + distinct configured download dir (not a guessed sibling Downloads/).
  const runtime = new ChannelRuntime({
    home: path.join(root, "state"),
    binaryDir: path.join(root, "bin"),
    slackDataDirs: [slackDir],
    slackDownloadDirs: [customDownloadDir],
  })
  cleanup.close(() => runtime.close())

  const bridge = await startChannelAgent({ channelRuntime: runtime, services: ["slack"] })
  cleanup.close(() => bridge.close())

  const callBridge = async (body) => {
    const res = await fetch(`http://127.0.0.1:${bridge.port}/channel`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${bridge.token}`,
      },
      body: JSON.stringify(body),
    })
    return { status: res.status, json: await res.json() }
  }

  const readRes = await callBridge({ service: "slack", action: "read_messages", channelId: "C0ENG00001" })
  assert.equal(readRes.status, 200)
  assert.equal(readRes.json.messages[0].attachments.length, 1)
  assert.equal(readRes.json.messages[0].attachments[0].filename, "quarterly-plan.pdf")
  assert.equal(readRes.json.messages[0].attachments[0].sizeBytes, 24)
  assert.equal(readRes.json.messages[0].attachments[0].downloadedOnDisk, true)
  assert.equal("localPath" in readRes.json.messages[0].attachments[0], false)

  const searchRes = await callBridge({ service: "slack", action: "search_messages", query: "quarterly-plan" })
  assert.equal(searchRes.status, 200)
  assert.equal(searchRes.json.results[0].attachments[0].sizeBytes, 24)
  assert.equal("localPath" in searchRes.json.results[0].attachments[0], false)

  const filesRes = await callBridge({ service: "slack", action: "list_files", downloadedOnly: true })
  assert.equal(filesRes.status, 200)
  assert.equal(filesRes.json.files.length, 1)
  assert.equal(filesRes.json.files[0].sizeBytes, 24)
  assert.equal("localPath" in filesRes.json.files[0], false)

  // File inside explicitly configured custom download dir is localized into the packet.
  const packet = await runtime.call("packet", "slack", "C0ENG00001", "T0DEMO0001")
  const manifest = JSON.parse(fs.readFileSync(path.join(packet.folder, "manifest.json"), "utf8"))
  assert.equal(manifest.attachments.length, 1)
  assert.equal(manifest.attachments[0].status, "localized")
  assert.equal(
    fs.readFileSync(path.join(packet.folder, manifest.attachments[0].path), "utf8"),
    "%PDF-1.4 synthetic fixture"
  )

  // Sibling Downloads/ next to a custom Slack data dir is NOT implicitly approved.
  const siblingRoot = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-sibling-"))
  cleanup.dir(siblingRoot)
  const { slackDir: siblingSlackDir } = createSyntheticSlackFixture(siblingRoot)
  const unconfiguredRuntime = new ChannelRuntime({
    home: path.join(siblingRoot, "state"),
    binaryDir: path.join(siblingRoot, "bin"),
    slackDataDirs: [siblingSlackDir],
  })
  cleanup.close(() => unconfiguredRuntime.close())
  const siblingPacket = await unconfiguredRuntime.call("packet", "slack", "C0ENG00001", "T0DEMO0001")
  const siblingManifest = JSON.parse(
    fs.readFileSync(path.join(siblingPacket.folder, "manifest.json"), "utf8")
  )
  assert.equal(siblingManifest.attachments[0].status, "unavailable")
  assert.match(siblingManifest.attachments[0].error, /approved download directories/i)

  // Default App Store Slack candidate approves its container Data/Downloads directory
  // while still rejecting arbitrary outside files.
  const fakeHome = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-local-slack-appstore-"))
  cleanup.dir(fakeHome)
  const appStoreDownloads = path.join(
    fakeHome,
    "Library",
    "Containers",
    "com.tinyspeck.slackmacgap",
    "Data",
    "Downloads"
  )
  fs.mkdirSync(appStoreDownloads, { recursive: true })
  const appStoreFile = path.join(appStoreDownloads, "container-note.txt")
  fs.writeFileSync(appStoreFile, "APP_STORE_CONTAINER_DOWNLOAD")
  const outsideFile = path.join(fakeHome, "outside-secret.txt")
  fs.writeFileSync(outsideFile, "DO_NOT_COPY_OUTSIDE_ROOT")

  const appStoreReader = new LocalSlackReader({ platform: "darwin", homeDir: fakeHome })
  assert.ok(
    appStoreReader.approvedDownloadRoots().includes(appStoreDownloads),
    "default App Store Slack container Data/Downloads must be approved"
  )
  const appStoreChannels = {
    localSlack: appStoreReader,
    conversations: async () => [{ id: "C0APP00001", title: "appstore-test" }],
    messages: async () => [
      {
        id: "1760000100.000100",
        content: "app store attachments",
        timestamp: "2026-10-09T12:00:00.000Z",
        author: { displayName: "Tester" },
        attachments: [
          {
            id: "F0APP00001",
            filename: "container-note.txt",
            downloadedOnDisk: true,
            localPath: appStoreFile,
          },
          {
            id: "F0OUT00001",
            filename: "outside-secret.txt",
            downloadedOnDisk: true,
            localPath: outsideFile,
          },
        ],
      },
    ],
  }
  const appStorePacket = await createKnowledgePacket(
    path.join(fakeHome, "packets"),
    appStoreChannels,
    "slack",
    "C0APP00001"
  )
  const appStoreManifest = JSON.parse(
    fs.readFileSync(path.join(appStorePacket.folder, "manifest.json"), "utf8")
  )
  assert.equal(appStoreManifest.attachments[0].status, "localized")
  assert.equal(
    fs.readFileSync(path.join(appStorePacket.folder, appStoreManifest.attachments[0].path), "utf8"),
    "APP_STORE_CONTAINER_DOWNLOAD"
  )
  assert.equal(appStoreManifest.attachments[1].status, "unavailable")
  assert.match(appStoreManifest.attachments[1].error, /approved download directories/i)
})
