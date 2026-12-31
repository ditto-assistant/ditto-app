const test = require("node:test")
const assert = require("node:assert/strict")
const { execFileSync } = require("node:child_process")
const { randomUUID } = require("node:crypto")
const { EventEmitter } = require("node:events")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { LocalFiles, grantableFolder } = require("../src/local-files.cjs")
const { LocalFilesRelay } = require("../src/local-files-relay.cjs")

function setup(t) {
  const base = fs.realpathSync.native(
    fs.mkdtempSync(path.join(os.tmpdir(), "ditto-files-"))
  )
  t.after(() => fs.rmSync(base, { recursive: true, force: true }))
  const root = path.join(base, "Documents")
  const put = (name, content) => {
    const file = path.join(root, name)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, content)
  }
  put("notes.md", "# Trip\nBook the ferry to Bainbridge\n")
  put("deep/er/plan.txt", "Ferry times\n")
  put("node_modules/x/index.js", "ferry\n")
  put(".env", "TOKEN=ferry\n")
  put("server.pem", "ferry\n")
  put("photo.bin", Buffer.from([1, 0, 2]))
  fs.writeFileSync(path.join(base, "outside.txt"), "ferry outside\n")
  let folders = [{ id: "docs", name: "Documents", path: root }]
  return {
    base,
    root,
    put,
    files: new LocalFiles({ getFolders: () => folders }),
    grant: (next) => (folders = next),
  }
}

test("lists, searches and reads files in a granted folder", async (t) => {
  const { files } = setup(t)
  assert.deepEqual(await files.callTool("list_folders", {}), {
    folders: [{ id: "docs", name: "Documents", available: true }],
  })
  const listed = await files.callTool("list_files", { folder: "docs" })
  assert.deepEqual(
    listed.entries.map(({ name, type }) => [name, type]),
    [
      ["deep", "folder"],
      ["node_modules", "folder"],
      ["notes.md", "file"],
      ["photo.bin", "file"],
    ]
  )
  assert.equal(listed.withheld, 2)
  const found = await files.callTool("search_files", { query: "FERRY" })
  assert.equal(found.complete, true)
  assert.deepEqual(
    found.matches.map(({ path: file, line, excerpt }) => [file, line, excerpt]),
    [
      ["notes.md", 2, "Book the ferry to Bainbridge"],
      ["deep/er/plan.txt", 1, "Ferry times"],
    ]
  )
  const byName = await files.callTool("search_files", {
    query: "plan",
    folder: "Documents",
    content: false,
  })
  assert.equal(byName.matches[0].path, "deep/er/plan.txt")
  const read = await files.callTool("read_file", {
    folder: "docs",
    path: "deep/er/plan.txt",
  })
  assert.equal(read.content, "Ferry times\n")
  assert.equal(read.next_offset, undefined)
})

test("answers never carry a full path on this computer", async (t) => {
  const { base, files } = setup(t)
  for (const [name, args] of [
    ["list_folders", {}],
    ["list_files", { folder: "docs" }],
    ["search_files", { query: "ferry" }],
    ["read_file", { folder: "docs", path: "notes.md" }],
  ])
    assert.ok(!JSON.stringify(await files.callTool(name, args)).includes(base))
  await assert.rejects(
    files.callTool("read_file", { folder: "docs", path: "missing.txt" }),
    (error) => !error.message.includes(base) && /does not exist/.test(error)
  )
})

test("refuses every way out of the folder", async (t) => {
  const { base, root, files } = setup(t)
  fs.symlinkSync(path.join(base, "outside.txt"), path.join(root, "link.txt"))
  fs.symlinkSync(base, path.join(root, "up"))
  fs.symlinkSync(path.join(root, ".env"), path.join(root, "innocent.txt"))
  fs.linkSync(path.join(base, "outside.txt"), path.join(root, "hard.txt"))
  const read = (file) =>
    files.callTool("read_file", { folder: "docs", path: file })
  await assert.rejects(read("hard.txt"), /linked from another place/)
  await assert.rejects(read("../outside.txt"), /outside the granted folder/)
  await assert.rejects(read("deep/../../outside.txt"), /outside the granted/)
  await assert.rejects(read(path.join(root, "notes.md")), /relative/)
  await assert.rejects(read("link.txt"), /outside the granted folder/)
  await assert.rejects(read("up/outside.txt"), /outside the granted folder/)
  await assert.rejects(
    files.callTool("list_files", { folder: "docs", path: "up" }),
    /outside the granted folder/
  )
  await assert.rejects(read("innocent.txt"), /Hidden files/)
  const found = await files.callTool("search_files", { query: "outside" })
  assert.deepEqual(found.matches, [])
})

test("a search does not follow a folder swapped for a link", async (t) => {
  const { base, root } = setup(t)
  const outside = path.join(base, "private")
  fs.mkdirSync(outside)
  fs.writeFileSync(path.join(outside, "ferry-secret.txt"), "ferry\n")
  // The clock is read once at the start, then after each listing.
  let reads = 0
  const files = new LocalFiles({
    getFolders: () => [{ id: "docs", name: "Documents", path: root }],
    now: () => {
      if (++reads === 2) {
        fs.rmSync(path.join(root, "deep"), { recursive: true })
        fs.symlinkSync(outside, path.join(root, "deep"))
      }
      return 0
    },
  })
  const found = await files.callTool("search_files", { query: "ferry" })
  assert.ok(reads > 2)
  assert.deepEqual(
    found.matches.map(({ path: file }) => file),
    ["notes.md"]
  )
})

test("withholds hidden files, keys and secrets in text", async (t) => {
  const { files, put } = setup(t)
  const read = (file) =>
    files.callTool("read_file", { folder: "docs", path: file })
  for (const name of [
    ".env",
    "server.pem",
    "prod.env",
    "app.env.local",
    "id_ed25519",
    "ssh_host_ed25519_key",
    "ssh_host_key",
    "credentials.json",
    ".ssh/config",
    "vault.KDBX",
  ]) {
    put(name, "x")
    await assert.rejects(read(name), /Hidden files, keys/, name)
  }
  put("config.yml", "password: correcthorsebattery\n")
  assert.ok(!(await read("config.yml")).content.includes("correcthorse"))
  const probe = await files.callTool("search_files", { query: "correcthorse" })
  assert.deepEqual(probe.matches, [])
  await assert.rejects(read("photo.bin"), /not a text file/)
})

test("reads long files in parts without splitting a character", async (t) => {
  const { files, put } = setup(t)
  const long = "a" + "é漢🙂".repeat(12_000)
  put("long.txt", long)
  let content = ""
  let offset = 0
  let parts = 0
  do {
    const part = await files.callTool("read_file", {
      folder: "docs",
      path: "long.txt",
      offset,
    })
    content += part.content
    offset = part.next_offset
    parts++
  } while (offset)
  assert.ok(parts > 1)
  assert.equal(content, long)
})

test("does not wait on a pipe", { skip: process.platform === "win32" }, async (t) => {
  const { root, files } = setup(t)
  execFileSync("mkfifo", [path.join(root, "pipe")])
  await assert.rejects(
    files.callTool("read_file", { folder: "docs", path: "pipe" }),
    /not a file/
  )
})

test("a removed, moved or swapped folder stops working", async (t) => {
  const { base, root, files, grant } = setup(t)
  const read = () =>
    files.callTool("read_file", { folder: "docs", path: "notes.md" })
  const pending = read()
  grant([])
  await assert.rejects(pending, /removed/)
  await assert.rejects(read(), /not granted/)
  grant([{ id: "docs", name: "Documents", path: root }])
  fs.renameSync(root, path.join(base, "Elsewhere"))
  await assert.rejects(read(), /moved or removed/)
  fs.symlinkSync(path.join(base, "Elsewhere"), root)
  await assert.rejects(read(), /moved or removed/)
})

test("refuses folders that are too broad or private", (t) => {
  const { base } = setup(t)
  const home = path.join(base, "home")
  for (const dir of [
    "Documents/Work",
    ".ssh",
    "Library/Keychains",
    "Library/CloudStorage/Drive",
  ])
    fs.mkdirSync(path.join(home, dir), { recursive: true })
  const grantable = (dir) => grantableFolder(path.join(home, dir), home)
  assert.equal(grantable("Documents"), path.join(home, "Documents"))
  assert.equal(grantable("Documents/Work"), path.join(home, "Documents/Work"))
  assert.ok(grantable("Library/CloudStorage/Drive"))
  for (const dir of [".", "..", ".ssh", "Library", "Library/Keychains", "gone"])
    assert.equal(grantable(dir), null, dir)
  assert.equal(grantableFolder("/", home), null)
  assert.equal(grantableFolder("Documents", home), null)
  fs.symlinkSync(home, path.join(base, "alias"))
  assert.equal(grantableFolder(path.join(base, "alias"), home), null)
})

test("the relay runs only the file tools, inside an open turn", async (t) => {
  const { files, grant } = setup(t)
  class Socket extends EventEmitter {
    static OPEN = 1
    readyState = 1
    sent = []
    constructor() {
      super()
      Socket.last = this
      queueMicrotask(() =>
        this.emit(
          "message",
          JSON.stringify({ type: "ready", leaseID: randomUUID() })
        )
      )
    }
    send(data) {
      this.sent.push(JSON.parse(data))
    }
    ping() {}
    terminate() {
      this.readyState = 3
    }
  }
  const claims = { sub: "me", exp: Date.now() / 1000 + 600 }
  const token = `x.${Buffer.from(JSON.stringify(claims)).toString("base64url")}.x`
  const relay = new LocalFilesRelay({
    files,
    enabled: () => files.listFolders().length > 0,
    WebSocketImpl: Socket,
  })
  t.after(() => relay.stop())
  const linked = await relay.link("me", token, "https://api.heyditto.ai")
  assert.equal(linked.connected, true)
  const socket = Socket.last
  const turnID = randomUUID()
  const ask = async (method, params) => {
    const frame = {
      id: randomUUID(),
      turnID,
      method,
      params,
      deadline: Math.floor(Date.now() / 1000) + 60,
    }
    await relay.handle(socket, frame)
    return socket.sent.find(({ id }) => id === frame.id)?.result
  }
  const read = {
    name: "read_file",
    arguments: { folder: "docs", path: "notes.md" },
  }
  assert.equal((await ask("call", read)).ok, false)
  assert.deepEqual(await ask("open"), { ok: true })
  assert.match((await ask("call", read)).result.content, /ferry/)
  assert.equal(
    (await ask("call", { name: "write_file", arguments: {} })).ok,
    false
  )
  // Removed while the read is running: the turn hears why, not what was read.
  const pending = ask("call", read)
  grant([])
  const late = await pending
  assert.equal(late.ok, false)
  assert.equal(late.result, undefined)
  assert.match(late.error, /turned off/)
})
