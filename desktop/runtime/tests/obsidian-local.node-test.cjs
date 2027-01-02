const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { LocalObsidian, startOfLink } = require("../src/obsidian-cli.cjs")

function makeTempVault(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-test-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.mkdirSync(path.join(dir, ".obsidian"), { recursive: true })
  fs.mkdirSync(path.join(dir, "Projects"), { recursive: true })
  fs.mkdirSync(path.join(dir, "Templates"), { recursive: true })
  fs.writeFileSync(path.join(dir, ".obsidian", "daily-notes.json"), JSON.stringify({ folder: "Daily" }))
  fs.writeFileSync(path.join(dir, "Templates", "Spec.md"), "# {{title}}\nCreated {{date}}\n")
  fs.writeFileSync(
    path.join(dir, "Projects", "Alpha.md"),
    "---\ntags: [work]\nstatus: draft\n---\n# Alpha\n\n- [ ] Build adapter #ship\nSee [[Beta]].\n"
  )
  fs.writeFileSync(path.join(dir, "Beta.md"), "# Beta\n\nLinked target.\n")
  return dir
}

test("LocalObsidian discovers vaults from obsidian.json and executes core MCP actions", async (t) => {
  const vaultDir = makeTempVault(t)
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-cfg-"))
  const cfgPath = path.join(cfgDir, "obsidian.json")
  fs.writeFileSync(cfgPath, JSON.stringify({ vaults: { v1: { path: vaultDir, open: true } } }))
  t.after(() => fs.rmSync(cfgDir, { recursive: true, force: true }))

  const obs = new LocalObsidian({ configPath: cfgPath })
  const listed = await obs.callTool("vaults", { action: "list" })
  assert.equal(listed.total, 1)
  assert.equal(listed.vaults[0].name, path.basename(vaultDir))

  const read = await obs.callTool("read_note", { file: "Alpha" })
  assert.equal(read.path, "Projects/Alpha.md")
  assert.match(read.content, /Build adapter/)

  const search = await obs.callTool("search", { query: "Build adapter", context: true })
  assert.equal(search.total, 1)
  assert.equal(search.matches[0].line, 7)

  const tags = await obs.callTool("tags", {})
  assert.ok(tags.tags.some((t) => t.tag === "work"))
  assert.ok(tags.tags.some((t) => t.tag === "ship"))

  const bl = await obs.callTool("links", { action: "backlinks", file: "Beta" })
  assert.equal(bl.total, 1)
  assert.equal(bl.backlinks[0].path, "Projects/Alpha.md")

  const toggled = await obs.callTool("tasks", { action: "toggle", ref: "Projects/Alpha.md:7" })
  assert.equal(toggled.status, "x")

  await obs.callTool("properties", { action: "set", path: "Projects/Alpha.md", name: "status", value: "ready" })
  const prop = await obs.callTool("properties", { action: "read", path: "Projects/Alpha.md", name: "status" })
  assert.equal(prop.value, "ready")

  const created = await obs.callTool("write_note", { path: "Specs/New.md", template: "Spec", content: "Body" })
  assert.equal(created.path, "Specs/New.md")
  const specRead = await obs.callTool("read_note", { path: "Specs/New.md" })
  assert.match(specRead.content, /^# New\nCreated \d{4}-\d{2}-\d{2}/)

  const daily = await obs.callTool("daily_note", { action: "append", content: "- [ ] Standup" })
  assert.match(daily.path, /^Daily\/\d{4}-\d{2}-\d{2}\.md$/)

  // Path traversal, .obsidian plugin writes, occupied moves, and eval CLI commands must be blocked.
  await assert.rejects(() => obs.callTool("read_note", { path: "../secret.txt" }), /traversal|not allowed/i)
  await assert.rejects(
    () => obs.callTool("write_note", { path: ".obsidian/plugins/pwn/main.js", content: "alert(1)" }),
    /not allowed/i
  )
  await assert.rejects(
    () => obs.callTool("manage_file", { action: "move", path: "Projects/Alpha.md", to: "Beta.md" }),
    /already exists/i
  )
  await assert.rejects(() => obs.callTool("obsidian_cli", { command: "eval", params: { code: "1+1" } }), /not allowlisted/i)

  // Trashing two same-named notes from different folders preserves both in .trash.
  await obs.callTool("write_note", { path: "A/Same.md", content: "first" })
  await obs.callTool("write_note", { path: "B/Same.md", content: "second" })
  await obs.callTool("manage_file", { action: "delete", path: "A/Same.md" })
  await obs.callTool("manage_file", { action: "delete", path: "B/Same.md" })
  const trashed = fs.readdirSync(path.join(vaultDir, ".trash"))
  assert.equal(trashed.length, 2)

  // Concurrent task toggles on distinct lines must serialize cleanly without clobbering.
  await obs.callTool("write_note", { path: "Concurrent.md", content: "- [ ] one\n- [ ] two\n" })
  await Promise.all([
    obs.callTool("tasks", { action: "done", ref: "Concurrent.md:1" }),
    obs.callTool("tasks", { action: "done", ref: "Concurrent.md:2" }),
  ])
  const afterConcurrent = await obs.callTool("read_note", { path: "Concurrent.md" })
  assert.equal(afterConcurrent.content, "- [x] one\n- [x] two\n")

  // Round 2 regressions:
  // 1) Falsy property values (0, false) are preserved.
  await obs.callTool("properties", { action: "set", path: "Projects/Alpha.md", name: "count", value: 0 })
  assert.equal((await obs.callTool("properties", { action: "read", path: "Projects/Alpha.md", name: "count" })).value, "0")
  await obs.callTool("properties", { action: "set", path: "Projects/Alpha.md", name: "published", value: false })
  assert.equal((await obs.callTool("properties", { action: "read", path: "Projects/Alpha.md", name: "published" })).value, "false")

  // 2) Backslash folder filters work in search and random read_note.
  await obs.callTool("write_note", { path: "Journal/2026/Entry.md", content: "needle-backslash" })
  const bsSearch = await obs.callTool("search", { query: "needle-backslash", path: "Journal\\2026" })
  assert.equal(bsSearch.total, 1)
  const bsRand = await obs.callTool("read_note", { random: true, folder: "Journal\\2026" })
  assert.equal(bsRand.path, "Journal/2026/Entry.md")

  // 3) Unique notes never collide when called repeatedly on the same day.
  const u1 = await obs.callTool("write_note", { unique: true, content: "u1" })
  const u2 = await obs.callTool("write_note", { unique: true, content: "u2" })
  assert.notEqual(u1.path, u2.path)

  // 4) Ambiguous basename lookup rejects instead of silently picking a note.
  await obs.callTool("write_note", { path: "Dir1/Dup.md", content: "d1" })
  await obs.callTool("write_note", { path: "Dir2/Dup.md", content: "d2" })
  await assert.rejects(() => obs.callTool("read_note", { file: "Dup" }), /ambiguous/i)

  // 5) Symlink pointing outside the vault cannot be written through.
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-outside-"))
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
  let symlinkCreated = true
  try {
    fs.symlinkSync(outsideDir, path.join(vaultDir, "escape-link"), "dir")
  } catch (error) {
    if (process.platform !== "win32" || !["EPERM", "EACCES"].includes(error.code)) throw error
    symlinkCreated = false
  }
  if (symlinkCreated) {
    await assert.rejects(
      () => obs.callTool("write_note", { path: "escape-link/pwn.md", content: "nope" }),
      /symlink|escapes/i
    )
    // In-vault symlink pointing back to vault root must still block .obsidian access.
    fs.symlinkSync(vaultDir, path.join(vaultDir, "root-link"), "dir")
    await assert.rejects(
      () => obs.callTool("write_note", { path: "root-link/.obsidian/app.json", content: "{}" }),
      /\.obsidian/i
    )
  }

  // 5b) Win32 trailing-dot/space protected-path variants are rejected even nested.
  await assert.rejects(
    () => obs.callTool("write_note", { path: ".obsidian./plugins/pwn/main.js", content: "nope" }),
    /protected|\.obsidian/i
  )
  await assert.rejects(
    () => obs.callTool("write_note", { path: "notes/.obsidian./app.json", content: "nope" }),
    /protected|\.obsidian/i
  )

  // 5c) Ambiguous vault-name selector fails closed and asks for vault ID.
  const dupVaultParent = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-dup-"))
  t.after(() => fs.rmSync(dupVaultParent, { recursive: true, force: true }))
  const dupVaultDir = path.join(dupVaultParent, path.basename(vaultDir))
  fs.mkdirSync(dupVaultDir)
  await assert.rejects(
    () =>
      obs.callTool(
        "list_files",
        { vault: path.basename(vaultDir) },
        { customVaults: [{ id: "dup-custom-id", name: path.basename(vaultDir), path: dupVaultDir }] }
      ),
    /multiple local vaults match/i
  )

  // 6) Oversized file is rejected before read_note loads it into memory, and reported as skipped by bulk search.
  fs.writeFileSync(path.join(vaultDir, "Huge.md"), "needle-huge " + "x".repeat(130 * 1024))
  await assert.rejects(() => obs.callTool("read_note", { path: "Huge.md" }), /exceeding/i)
  const hugeSearch = await obs.callTool("search", { query: "needle-huge" })
  assert.equal(hugeSearch.total, 0)
  assert.equal(hugeSearch.partial, true)
  assert.equal(hugeSearch.skipped_files, 1)

  // 7) Frontmatter property injection via newlines is rejected.
  await assert.rejects(
    () => obs.callTool("properties", { action: "set", path: "Projects/Alpha.md", name: "status", value: "ok\n---\nevil: true" }),
    /line breaks/i
  )
  await assert.rejects(
    () => obs.callTool("properties", { action: "set", path: "Projects/Alpha.md", name: "bad\nkey", value: "ok" }),
    /invalid frontmatter property name/i
  )
})

function makeCliObsidian(t, { outsideLink = false } = {}) {
  const vaultDir = makeTempVault(t)
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-outside-"))
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(outsideDir, "Secret.md"), "private")
  // A junction needs no extra rights on Windows; elsewhere this is a symlink.
  if (outsideLink) fs.symlinkSync(outsideDir, path.join(vaultDir, "escape-link"), "junction")
  const configPath = path.join(outsideDir, "obsidian.json")
  fs.writeFileSync(configPath, JSON.stringify({ vaults: { v1: { path: vaultDir, open: true } } }))
  const runs = []
  const obs = new LocalObsidian({
    configPath,
    runBinaryImpl: async (_binary, args) => {
      runs.push(args)
      return { stdout: "ok", stderr: "", truncated: false }
    },
  })
  obs.detect = () => ({ cliInstalled: true, cliPath: "obsidian" })
  return { obs, runs, cli: (args) => obs.callTool("obsidian_cli", args) }
}

test("obsidian_cli passes documented parameters and flags to the selected vault", async (t) => {
  const { runs, cli } = makeCliObsidian(t)
  await cli({ command: "version" })
  await cli({ command: "search", vault: "v1", params: { query: "a-b = --c", limit: 5 }, flags: ["total"] })
  await cli({ command: "read", params: { path: "Projects/Alpha.md" } })
  await cli({ command: "backlinks", params: { file: "Alpha", format: "json" }, flags: ["counts"] })
  await cli({ command: "tasks", params: { status: "-" }, flags: ["daily"] })
  assert.deepEqual(runs, [
    ["version"],
    ["vault=v1", "search", "query=a-b = --c", "limit=5", "total"],
    ["vault=v1", "read", "path=Projects/Alpha.md"],
    ["vault=v1", "backlinks", "file=Alpha", "format=json", "counts"],
    // Its links are checked, so the CLI is told which vault that was.
    ["vault=v1", "tasks", "status=-", "daily"],
  ])
})

test("obsidian_cli refuses anything outside a command's documented parameters", async (t) => {
  const { runs, cli } = makeCliObsidian(t)
  const refused = [
    { command: "version", params: { "--example": "1" } },
    { command: "version", params: { "-e": "1" } },
    { command: "version", flags: ["--example"] },
    { command: "version", flags: ["-e"] },
    { command: "version", flags: ["total"] },
    { command: "read", params: { query: "x" } },
    { command: "read", params: { constructor: "x" } },
    // The vault is chosen by args.vault, which is checked against known vaults.
    { command: "files", params: { vault: "Other" } },
    { command: "search", params: { query: "a\nb" } },
    { command: "search", params: { query: "a\0b" } },
    { command: "search", params: { query: "x".repeat(2001) } },
    { command: "search", params: { query: "a", limit: "ten" } },
    { command: "search", params: { query: "a", format: "exe" } },
  ]
  for (const args of refused) {
    await assert.rejects(() => cli(args), /not allowed|invalid/i, JSON.stringify(args).slice(0, 120))
  }
  assert.deepEqual(runs, [])
})

test("the Obsidian binary never receives a switch or control character", async () => {
  const { runBinary } = new LocalObsidian({ configPath: "unused" })
  for (const args of [["--version"], ["version", "-v"], ["version", "/v"], ["a\nb"], ["a\0b"], [""], [1]]) {
    await assert.rejects(() => runBinary(process.execPath, args), /Invalid Obsidian CLI argument/)
  }
})

test("Obsidian CLI paths cannot leave the vault", async (t) => {
  const { obs, runs, cli } = makeCliObsidian(t, { outsideLink: true })
  for (const target of ["escape-link", "escape-link/note.md", "escape-link/new/note.md", "../secret.md", ".obsidian/app.json"]) {
    const escape = /escapes|traversal|not allowed/i
    await assert.rejects(() => cli({ command: "read", params: { path: target } }), escape, target)
    await assert.rejects(() => cli({ command: "read", vault: "v1", params: { file: target } }), escape, target)
    await assert.rejects(() => obs.callTool("history", { action: "read", path: target }), escape, target)
    await assert.rejects(() => obs.callTool("history", { action: "list", file: target }), escape, target)
  }
  for (const version of ["1 --x", "-1", "0", "latest"]) {
    await assert.rejects(() => obs.callTool("history", { action: "read", path: "Beta.md", version }), /invalid history version/i)
  }
  assert.deepEqual(runs, [])

  // Only the actions that use a version check it.
  await obs.callTool("history", { action: "status", version: "latest" })
  const note = await obs.callTool("read_note", { path: "Beta.md", version: "latest" }, { mode: "cli" })
  assert.equal(note.path, "Beta.md")
  assert.deepEqual(runs.splice(0), [["vault=v1", "sync:status"]])

  await obs.callTool("history", { action: "read", path: "Beta.md", version: 3 })
  await obs.callTool("history", { action: "restore", path: "Beta.md" })
  await obs.callTool("history", { action: "diff", path: "Projects/Deleted.md", version: "2" })
  assert.deepEqual(runs, [
    ["vault=v1", "sync:read", "path=Beta.md", "version=3"],
    ["vault=v1", "sync:restore", "path=Beta.md", "version=1"],
    ["vault=v1", "diff", "path=Projects/Deleted.md", "from=2"],
  ])
})

test("a note's name never finds a file through a link that leaves the vault", async (t) => {
  const { obs, runs, cli } = makeCliObsidian(t, { outsideLink: true })
  await assert.rejects(() => cli({ command: "read", params: { file: "Secret" } }), /not found/i)
  await assert.rejects(() => obs.callTool("history", { action: "read", file: "Secret" }), /not found/i)
  assert.deepEqual(runs, [])
  // Names inside the vault are resolved here instead of by Obsidian.
  await cli({ command: "read", params: { file: "Alpha" } })
  assert.deepEqual(runs, [["vault=v1", "read", "path=Projects/Alpha.md"]])
})

test("a link that leaves the vault is refused even when its target is missing", async (t) => {
  const { obs } = makeCliObsidian(t)
  const [{ path: vaultDir }] = obs.listVaults()
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-outside-"))
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
  const missing = path.join(outsideDir, "missing")
  const link = (target, name) => fs.symlinkSync(target, path.join(vaultDir, name), "junction")
  link(missing, "gone")
  link(path.join(vaultDir, "gone"), "gone-twice")
  link(path.join(vaultDir, "loop"), "loop")
  for (const dir of ["gone", "gone-twice"]) {
    for (const notePath of [`${dir}/note.md`, `${dir}/sub/note.md`]) {
      await assert.rejects(
        () => obs.callTool("write_note", { path: notePath, content: "x", overwrite: true }),
        /escapes/i,
        notePath
      )
    }
    await assert.rejects(() => obs.callTool("manage_file", { action: "move", path: "Beta.md", to: `${dir}/Beta.md` }), /escapes/i)
  }
  await assert.rejects(() => obs.callTool("write_note", { path: "loop/note.md", content: "x" }), /too many links/i)
  assert.deepEqual(fs.readdirSync(outsideDir), [])

  // Links that stay inside the vault keep working, with a target or without.
  link(path.join(vaultDir, "Projects"), "alias")
  link(path.join(vaultDir, "Later"), "later-link")
  assert.equal((await obs.callTool("read_note", { path: "alias/Alpha.md" })).path, "alias/Alpha.md")
  fs.mkdirSync(path.join(vaultDir, "Later"))
  await obs.callTool("write_note", { path: "later-link/note.md", content: "x" })
  assert.equal(fs.readFileSync(path.join(vaultDir, "Later", "note.md"), "utf8"), "x")
})

test("a relative link cannot climb out of the vault", { skip: process.platform === "win32" }, async (t) => {
  const { obs } = makeCliObsidian(t)
  const [{ path: vaultDir }] = obs.listVaults()
  fs.symlinkSync("Projects/../../outside.md", path.join(vaultDir, "up.md"))
  fs.symlinkSync("../Beta.md", path.join(vaultDir, "Projects", "beta-link.md"))
  await assert.rejects(() => obs.callTool("write_note", { path: "up.md", content: "x", overwrite: true }), /escapes/i)
  assert.match((await obs.callTool("read_note", { path: "Projects/beta-link.md" })).content, /Linked target/)
})

test("Windows link targets are read as Windows reads them", () => {
  const start = (target) => {
    const { from, parts } = startOfLink("C:\\Vault\\Sub", target, path.win32)
    return [from, parts.filter(Boolean).join("/")]
  }
  assert.deepEqual(start("\\\\?\\C:\\Vault\\Notes\\"), ["C:\\", "Vault/Notes"])
  assert.deepEqual(start("D:\\Other"), ["D:\\", "Other"])
  assert.deepEqual(start("\\Other"), ["C:\\", "Other"])
  assert.deepEqual(start("..\\Notes/a.md"), ["C:\\Vault\\Sub", "../Notes/a.md"])
  for (const share of ["\\\\server\\share\\x", "\\\\?\\UNC\\server\\share\\x"]) {
    assert.deepEqual(start(share), ["\\\\server\\share\\", "x"])
  }
  for (const target of [
    "D:secret.md",
    "c:",
    "\\\\?\\D:secret.md",
    "\\\\?\\Volume{12345678-1234-1234-1234-123456789abc}\\x",
    "\\\\?\\GLOBALROOT\\Device\\x",
    "\\\\.\\C:\\x",
    "\\??\\C:\\x",
  ]) {
    assert.throws(() => start(target), /escapes/i, target)
  }
})

test("a link with a backslash in its name is still followed", { skip: process.platform === "win32" }, async (t) => {
  const { obs, runs, cli } = makeCliObsidian(t)
  const [{ path: vaultDir }] = obs.listVaults()
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-outside-"))
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(outsideDir, "Secret.md"), "private")
  fs.symlinkSync(outsideDir, path.join(vaultDir, "dir\\escape"))
  await assert.rejects(() => cli({ command: "read", params: { file: "Secret" } }), /not found/i)
  assert.deepEqual(runs, [])
})

test("a link loop does not stop other notes, and names may start with dots", async (t) => {
  const { obs, runs, cli } = makeCliObsidian(t)
  const [{ path: vaultDir }] = obs.listVaults()
  fs.symlinkSync(path.join(vaultDir, "loop"), path.join(vaultDir, "loop"), "junction")
  await cli({ command: "read", params: { file: "Alpha" } })
  assert.deepEqual(runs, [["vault=v1", "read", "path=Projects/Alpha.md"]])
  fs.writeFileSync(path.join(vaultDir, "..draft.md"), "draft")
  assert.equal((await obs.callTool("read_note", { path: "..draft.md" })).content, "draft")
})

test("deleting a note never moves it through a linked trash folder", async (t) => {
  const { obs } = makeCliObsidian(t)
  const [{ path: vaultDir }] = obs.listVaults()
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-outside-"))
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
  fs.symlinkSync(outsideDir, path.join(vaultDir, ".trash"), "junction")
  await assert.rejects(() => obs.callTool("manage_file", { action: "delete", path: "Beta.md" }), /escapes/i)
  assert.deepEqual(fs.readdirSync(outsideDir), [])
  assert.ok(fs.existsSync(path.join(vaultDir, "Beta.md")))

  fs.unlinkSync(path.join(vaultDir, ".trash"))
  await obs.callTool("manage_file", { action: "delete", path: "Beta.md" })
  assert.ok(fs.existsSync(path.join(vaultDir, ".trash", "Beta.md")))
})

test("bookmarks are never read or written through a link that leaves the vault", async (t) => {
  const { obs } = makeCliObsidian(t)
  const [{ path: vaultDir }] = obs.listVaults()
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-outside-"))
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
  const outsideFile = path.join(outsideDir, "bookmarks.json")
  fs.writeFileSync(outsideFile, JSON.stringify({ items: [{ private: true }] }))
  // The daily-note folder still comes from shared settings.
  fs.writeFileSync(path.join(outsideDir, "daily-notes.json"), JSON.stringify({ folder: "Shared" }))
  const bookmarks = (args) => obs.callTool("bookmarks_and_bases", args)

  await bookmarks({ action: "bookmark_add", path: "Beta.md" })
  assert.equal((await bookmarks({ action: "bookmarks" })).total, 1)

  fs.rmSync(path.join(vaultDir, ".obsidian"), { recursive: true })
  fs.symlinkSync(outsideDir, path.join(vaultDir, ".obsidian"), "junction")
  await assert.rejects(() => bookmarks({ action: "bookmarks" }), /escapes/i)
  await assert.rejects(() => bookmarks({ action: "bookmark_add", path: "Beta.md" }), /escapes/i)
  assert.deepEqual(JSON.parse(fs.readFileSync(outsideFile, "utf8")), { items: [{ private: true }] })
  assert.match((await obs.callTool("daily_note", { action: "path" })).path, /^Shared\//)
})

/** A vault whose stand-in for Obsidian follows every link, as the real one may. */
function makeLinkedVault(t) {
  const made = makeCliObsidian(t)
  const [{ path: vaultDir }] = made.obs.listVaults()
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-obsidian-outside-"))
  t.after(() => fs.rmSync(outsideDir, { recursive: true, force: true }))
  const outsideNote = "---\noutside-key: 1\n---\n#outside-tag\n- [ ] outside task needle\n[[Alpha]]\n"
  fs.writeFileSync(path.join(outsideDir, "Secret.md"), outsideNote)
  fs.writeFileSync(path.join(vaultDir, ".obsidian", "Hidden.md"), outsideNote)
  fs.writeFileSync(path.join(vaultDir, "Projects", "Needle.md"), "first\na needle here\n")
  const everything = (dir, seen = new Set()) => {
    const real = fs.realpathSync(dir)
    if (seen.has(real)) return ""
    seen.add(real)
    return fs
      .readdirSync(dir)
      .filter((name) => !name.startsWith("."))
      .map((name) => {
        const full = path.join(dir, name)
        const stat = fs.statSync(full, { throwIfNoEntry: false })
        return stat?.isDirectory() ? everything(full, seen) : stat ? `${name}\n${fs.readFileSync(full, "utf8")}` : ""
      })
      .join("\n")
  }
  const state = { duringRun: null }
  made.obs.runBinary = async (_binary, args) => {
    made.runs.push(args)
    state.duringRun?.()
    return { stdout: args.includes("daily:path") ? "Daily/today.md" : everything(vaultDir), stderr: "", truncated: false }
  }
  const link = (target, name) => fs.symlinkSync(target, path.join(vaultDir, name), "junction")
  return { ...made, vaultDir, outsideDir, link, state }
}

const WIDE_COMMANDS = [
  { command: "search", params: { query: "needle" } },
  { command: "search:context", params: { query: "needle" } },
  { command: "search:context", params: { query: "needle", format: "json" } },
  { command: "files" },
  { command: "folders" },
  { command: "folder", params: { path: "Projects" } },
  { command: "tags" },
  { command: "properties" },
  { command: "aliases" },
  { command: "tasks" },
  { command: "orphans" },
  { command: "deadends" },
  { command: "unresolved" },
  { command: "backlinks", params: { file: "Alpha" } },
  { command: "bases" },
  { command: "templates" },
]

for (const [name, addLink] of Object.entries({
  "a folder outside": ({ link, outsideDir }) => link(outsideDir, "Shared"),
  "a protected folder": ({ link, vaultDir }) => link(path.join(vaultDir, ".obsidian"), "Projects/settings"),
  "a chain of links": ({ link, vaultDir, outsideDir }) => {
    link(outsideDir, "Projects/second")
    link(path.join(vaultDir, "Projects", "second"), "first")
  },
})) {
  test(`vault-wide answers leave out ${name}`, async (t) => {
    const vault = makeLinkedVault(t)
    addLink(vault)
    for (const args of WIDE_COMMANDS) {
      const { output, note } = await vault.cli(args)
      assert.doesNotMatch(output, /Secret|Hidden|outside/, args.command)
      assert.match(note, /leads outside/)
    }
    assert.deepEqual(vault.runs, [], "Obsidian is never asked")
    const answer = async (args) => (await vault.cli(args)).output
    assert.equal(await answer({ command: "search", params: { query: "needle" } }), "Projects/Needle.md")
    assert.equal(await answer({ command: "search", params: { query: "NEEDLE" }, flags: ["case"] }), "")
    assert.equal(await answer({ command: "search", params: { query: "needle" }, flags: ["total"] }), "1")
    assert.equal(
      await answer({ command: "search:context", params: { query: "needle" } }),
      "Projects/Needle.md:2: a needle here"
    )
    assert.equal(await answer({ command: "files", params: { folder: "Projects" } }), "Projects/Alpha.md\nProjects/Needle.md")
    assert.match(await answer({ command: "tasks", flags: ["todo"] }), /Build adapter/)
    // The open note or a base may be one of the linked files.
    for (const args of [
      { command: "read" },
      { command: "outline" },
      { command: "backlinks" },
      { command: "tags", flags: ["active"] },
      { command: "tags", params: { path: "Beta.md" }, flags: ["active"] },
      { command: "base:query", params: { path: "Projects/All.base" } },
      { command: "base:views" },
    ])
      await assert.rejects(() => vault.cli(args), /needs a note's path/, args.command)
    assert.deepEqual(vault.runs, [])
  })
}

test("a note's name never finds a file in a protected folder", { skip: process.platform === "win32" }, async (t) => {
  for (const links of [
    { "Projects/cfg.md": "../.obsidian/Hidden.md" },
    { "Projects/hidden-dir": "../.obsidian" },
    { "Projects/hidden-dir": "../.obsidian", ".obsidian/escape.md": "../../outside.md" },
    { "Projects/one.md": "two.md", "Projects/two.md": "../.obsidian/Hidden.md" },
  ]) {
    const { obs, runs, cli, vaultDir } = makeLinkedVault(t)
    for (const [name, target] of Object.entries(links)) fs.symlinkSync(target, path.join(vaultDir, name))
    for (const file of ["cfg", "Hidden", "escape", "one", "two"]) {
      await assert.rejects(() => cli({ command: "read", params: { file } }), /not found/i, file)
      await assert.rejects(() => obs.callTool("history", { action: "read", file }), /not found/i, file)
    }
    assert.deepEqual(runs, [])
    await cli({ command: "read", params: { file: "Alpha" } })
    assert.deepEqual(runs, [["vault=v1", "read", "path=Projects/Alpha.md"]])
  }
})

test("links between a vault's own folders leave Obsidian in charge", async (t) => {
  const { runs, cli, link, vaultDir } = makeLinkedVault(t)
  link(path.join(vaultDir, "Projects"), "alias")
  link(path.join(vaultDir, "alias"), "alias-twice")
  link(vaultDir, "Projects/root")
  await cli({ command: "read", params: { file: "Alpha" } })
  await cli({ command: "search", params: { query: "needle", path: "alias" } })
  assert.deepEqual(runs, [
    ["vault=v1", "read", "file=Alpha"],
    ["vault=v1", "search", "query=needle", "path=alias"],
  ])
})

test("a folder is searched through a link to it when Obsidian is not asked", async (t) => {
  const { cli, link, vaultDir, outsideDir } = makeLinkedVault(t)
  link(path.join(vaultDir, "Projects"), "alias")
  link(outsideDir, "Shared")
  const found = await cli({ command: "search", params: { query: "needle", path: "alias" } })
  assert.equal(found.output, "Projects/Needle.md")
  await assert.rejects(() => cli({ command: "search", params: { query: "needle", path: "Shared" } }), /escapes/i)
})

test("settings shared by a link keep search and the daily note working", async (t) => {
  const { obs, runs, cli, vaultDir, outsideDir, link } = makeLinkedVault(t)
  fs.rmSync(path.join(vaultDir, ".obsidian"), { recursive: true })
  fs.writeFileSync(path.join(outsideDir, "daily-notes.json"), JSON.stringify({ folder: "Journal" }))
  fs.writeFileSync(path.join(outsideDir, "templates.json"), JSON.stringify({ folder: "Projects" }))
  link(outsideDir, ".obsidian")
  await cli({ command: "search", params: { query: "needle" } })
  await cli({ command: "daily:read" })
  assert.deepEqual(runs.splice(0), [
    ["vault=v1", "search", "query=needle"],
    ["vault=v1", "daily:read"],
  ])
  assert.match((await obs.callTool("daily_note", { action: "path" })).path, /^Journal\//)
  assert.deepEqual((await obs.callTool("templates", { action: "list" })).templates, ["Alpha", "Needle"])

  // With a link outside, the daily note is found first and then read by its path.
  link(outsideDir, "Shared")
  await cli({ command: "daily:read" })
  await cli({ command: "tasks", flags: ["daily", "todo"] })
  assert.deepEqual(runs, [
    ["vault=v1", "daily:path"],
    ["vault=v1", "read", "path=Daily/today.md"],
    ["vault=v1", "daily:path"],
    ["vault=v1", "tasks", "path=Daily/today.md", "todo"],
  ])
  link(outsideDir, "Daily")
  await assert.rejects(() => cli({ command: "daily:read" }), /escapes/i)
})

test("a link added while Obsidian answers never shows what it leads to", async (t) => {
  const { cli, obs, state, link, vaultDir, outsideDir } = makeLinkedVault(t)
  const addLink = () => link(outsideDir, "Shared")
  const removeLink = () => fs.rmSync(path.join(vaultDir, "Shared"), { recursive: true })
  for (const args of WIDE_COMMANDS) {
    state.duringRun = addLink
    assert.doesNotMatch((await cli(args)).output, /Secret|outside/, args.command)
    removeLink()
  }
  for (const ask of [
    () => cli({ command: "read", params: { file: "Alpha" } }),
    () => obs.callTool("history", { action: "read", file: "Alpha" }),
  ]) {
    state.duringRun = addLink
    await assert.rejects(ask, /needs a note's path/)
    removeLink()
  }
  state.duringRun = () => {
    fs.rmSync(path.join(vaultDir, "Beta.md"))
    fs.symlinkSync(path.join(outsideDir, "Secret.md"), path.join(vaultDir, "Beta.md"))
  }
  if (process.platform !== "win32")
    await assert.rejects(() => cli({ command: "read", params: { path: "Beta.md" } }), /escapes/i)
})

test("history without a note is refused when a link leads outside, before or while it runs", async (t) => {
  const { obs, runs, state, link, outsideDir, vaultDir } = makeLinkedVault(t)
  const actions = ["list", "diff", "read", "restore"]
  for (const action of actions) {
    state.duringRun = null
    await obs.callTool("history", { action })
    state.duringRun = () => link(outsideDir, "Shared")
    await assert.rejects(() => obs.callTool("history", { action }), /needs a note's path/, action)
    fs.rmSync(path.join(vaultDir, "Shared"), { recursive: true })
  }
  link(outsideDir, "Shared")
  runs.length = 0
  for (const action of actions)
    await assert.rejects(() => obs.callTool("history", { action }), /needs a note's path/, action)
  assert.deepEqual(runs, [])
  // These read no note, and a path needs no look at the rest of the vault.
  state.duringRun = null
  await obs.callTool("history", { action: "status" })
  await obs.callTool("history", { action: "read", path: "Beta.md", file: "Secret" })
  assert.deepEqual(runs, [
    ["vault=v1", "sync:status"],
    ["vault=v1", "sync:read", "path=Beta.md", "version=1"],
  ])
})

test("a command names one note, by its path or by its name", async (t) => {
  const { runs, cli } = makeLinkedVault(t)
  for (const command of ["read", "tags", "backlinks", "open"])
    for (const params of [
      { file: "Alpha", path: "Beta.md" },
      { path: "Beta.md", file: "Alpha" },
    ])
      await assert.rejects(() => cli({ command, params }), /not both/, command)
  assert.deepEqual(runs, [])
})

test("a call to Obsidian that does not say what it reads counts as the whole vault", async (t) => {
  const { obs, runs, link, outsideDir } = makeLinkedVault(t)
  const [vault] = obs.listVaults()
  link(outsideDir, "Shared")
  for (const scope of [undefined, {}, { reads: "notes", paths: [] }, { reads: "other" }])
    await assert.rejects(() => obs.askObsidian(vault, ["read"], scope), /needs a note's path/)
  await assert.rejects(() => obs.askObsidian(null, ["read"]), /needs a note's path/)
  const notes = { reads: "notes", paths: ["Beta.md", "Shared/Secret.md"] }
  await assert.rejects(() => obs.askObsidian(vault, ["read"], notes), /escapes/)
  assert.deepEqual(runs, [])
})

test("another spelling of a protected folder is still protected", async (t) => {
  const { obs, cli, vaultDir } = makeLinkedVault(t)
  for (const spelling of [".OBSIDIAN", ".ob\u017fidian"]) {
    if (!fs.existsSync(path.join(vaultDir, spelling))) continue // The disk knows one spelling.
    const note = `${spelling}/Hidden.md`
    await assert.rejects(() => obs.callTool("read_note", { path: note }), /not allowed/, spelling)
    await assert.rejects(() => cli({ command: "read", params: { path: note } }), /not allowed/, spelling)
  }
})
