const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const path = require("node:path")
const os = require("node:os")
const { DatabaseSync } = require("node:sqlite")
const {
  legacyImportPaths,
  inspectLegacyImport,
  scheduleLegacyImport,
  runPendingLegacyImport,
} = require("../legacy-import.cjs")

function snapshot(root) {
  const out = {}
  const walk = (relative) => {
    const full = path.join(root, relative)
    if (fs.statSync(full).isDirectory())
      for (const name of fs.readdirSync(full).sort())
        walk(path.join(relative, name))
    else out[relative] = fs.readFileSync(full).toString("base64")
  }
  walk("")
  return out
}

function fixture(t) {
  const root = fs.realpathSync(
    fs.mkdtempSync(path.join(os.tmpdir(), "ditto-legacy-import-"))
  )
  const source = path.join(root, "hey-ditto-local")
  const userData = path.join(root, "ditto-app-profile")
  fs.mkdirSync(path.join(source, "pi/sessions"), { recursive: true })
  fs.mkdirSync(path.join(source, "knowledge-packets"))
  fs.mkdirSync(userData)
  fs.writeFileSync(path.join(source, "pi/sessions/s.jsonl"), '{"role":"user"}\n')
  fs.writeFileSync(path.join(source, "knowledge-packets/p.json"), "{}")
  fs.writeFileSync(path.join(source, "discord-send-receipts.json"), "[]")
  fs.writeFileSync(
    path.join(source, "ditto-account.json"),
    '{"key":"fixture-secret-not-to-copy"}'
  )
  const memory = new DatabaseSync(path.join(source, "local-memory.sqlite"))
  memory.exec(
    "PRAGMA journal_mode=WAL;CREATE TABLE notes(v TEXT);INSERT INTO notes VALUES('legacy memory');"
  )
  const chats = new DatabaseSync(path.join(source, "chat-sync.sqlite"))
  chats.exec("CREATE TABLE chats(v TEXT);INSERT INTO chats VALUES('legacy chat');")
  chats.close()
  t.after(() => {
    memory.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { root, source, userData, paths: legacyImportPaths({ source, userData }) }
}

const read = (file, table) => {
  const db = new DatabaseSync(file, { readOnly: true })
  try {
    return db.prepare(`SELECT v FROM ${table}`).get().v
  } finally {
    db.close()
  }
}

test("a missing legacy folder reports absent and schedules nothing", (t) => {
  const f = fixture(t)
  const paths = legacyImportPaths({
    source: path.join(f.root, "missing"),
    userData: f.userData,
  })
  assert.equal(inspectLegacyImport(paths).state, "absent")
  assert.throws(() => scheduleLegacyImport(paths, "x"), /changed after review/)
  assert.equal(fs.existsSync(paths.pending), false)
})

test("a reviewed import places each entry in its runtime home and leaves the source untouched", async (t) => {
  const f = fixture(t)
  const before = snapshot(f.source)
  const review = inspectLegacyImport(f.paths)
  assert.equal(review.state, "ready")
  assert.deepEqual(review.setAside, [])
  assert.ok(review.excluded.includes("credentials"))
  scheduleLegacyImport(f.paths, review.reviewID)
  assert.equal(inspectLegacyImport(f.paths).state, "pending")

  const result = await runPendingLegacyImport(f.paths)
  assert.equal(result.state, "imported")
  const home = (...p) => path.join(f.userData, ...p)
  assert.equal(read(home("local-runtime/local-memory.sqlite"), "notes"), "legacy memory")
  assert.equal(read(home("local-channels/chat-sync.sqlite"), "chats"), "legacy chat")
  assert.ok(fs.existsSync(home("local-runtime/pi/sessions/s.jsonl")))
  assert.ok(fs.existsSync(home("local-channels/knowledge-packets/p.json")))
  assert.ok(fs.existsSync(home("local-channels/discord-send-receipts.json")))
  const copied = Object.keys(snapshot(f.userData))
  assert.equal(copied.some((file) => file.endsWith("ditto-account.json")), false)
  assert.deepEqual(snapshot(f.source), before)
  assert.equal(fs.existsSync(f.paths.pending), false)
  assert.equal(fs.existsSync(f.paths.staging), false)
  assert.equal(inspectLegacyImport(f.paths).state, "imported")
  assert.equal(await runPendingLegacyImport(f.paths), undefined)
})

test("data the new app already wrote is set aside with its sidecars, never merged or deleted", async (t) => {
  const f = fixture(t)
  const runtime = path.join(f.userData, "local-runtime")
  fs.mkdirSync(runtime)
  const fresh = new DatabaseSync(path.join(runtime, "local-memory.sqlite"))
  fresh.exec("PRAGMA journal_mode=WAL;CREATE TABLE notes(v TEXT);INSERT INTO notes VALUES('new app');")
  const sidecars = ["-wal", "-shm"].filter((s) =>
    fs.existsSync(path.join(runtime, "local-memory.sqlite" + s))
  )
  const review = inspectLegacyImport(f.paths)
  assert.deepEqual(
    review.setAside,
    ["local-runtime/local-memory.sqlite", ...sidecars.map((s) => "local-runtime/local-memory.sqlite" + s)].sort()
  )
  fresh.close()
  const afterClose = inspectLegacyImport(f.paths)
  scheduleLegacyImport(f.paths, afterClose.reviewID)
  const result = await runPendingLegacyImport(f.paths, () => new Date("2026-10-29T00:00:00Z"))
  assert.equal(result.state, "imported")
  const aside = path.join(f.userData, "before-desktop-import-2026-10-29T00-00-00-000Z")
  assert.equal(read(path.join(aside, "local-runtime/local-memory.sqlite"), "notes"), "new app")
  assert.equal(read(path.join(runtime, "local-memory.sqlite"), "notes"), "legacy memory")
})

test("a stale review cannot be scheduled", (t) => {
  const f = fixture(t)
  const review = inspectLegacyImport(f.paths)
  fs.writeFileSync(path.join(f.source, "pi/sessions/later.jsonl"), "{}\n")
  assert.throws(() => scheduleLegacyImport(f.paths, review.reviewID), /changed after review/)
  assert.equal(fs.existsSync(f.paths.pending), false)
})

test("a source change after scheduling fails closed and places nothing", async (t) => {
  const f = fixture(t)
  const before = snapshot(f.source)
  scheduleLegacyImport(f.paths, inspectLegacyImport(f.paths).reviewID)
  fs.appendFileSync(path.join(f.source, "discord-send-receipts.json"), " ")
  const result = await runPendingLegacyImport(f.paths)
  assert.equal(result.state, "failed")
  assert.match(result.reason, /changed after review/)
  assert.equal(fs.existsSync(path.join(f.userData, "local-runtime")), false)
  assert.equal(fs.existsSync(path.join(f.userData, "local-channels")), false)
  assert.equal(fs.existsSync(f.paths.staging), false)
  assert.equal(fs.existsSync(f.paths.pending), false)
  const after = snapshot(f.source)
  delete after["discord-send-receipts.json"]
  delete before["discord-send-receipts.json"]
  assert.deepEqual(after, before)
  const retry = inspectLegacyImport(f.paths)
  assert.equal(retry.state, "ready")
  assert.match(retry.lastFailure.reason, /changed after review/)
})

test("new-app data that appears after scheduling is not overwritten", async (t) => {
  const f = fixture(t)
  scheduleLegacyImport(f.paths, inspectLegacyImport(f.paths).reviewID)
  const channels = path.join(f.userData, "local-channels")
  fs.mkdirSync(channels)
  fs.writeFileSync(path.join(channels, "discord-send-receipts.json"), "new")
  const result = await runPendingLegacyImport(f.paths)
  assert.equal(result.state, "failed")
  assert.equal(fs.readFileSync(path.join(channels, "discord-send-receipts.json"), "utf8"), "new")
  assert.equal(fs.existsSync(path.join(f.userData, "local-runtime")), false)
})
