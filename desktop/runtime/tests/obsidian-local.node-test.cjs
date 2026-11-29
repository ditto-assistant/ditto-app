const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { LocalObsidian } = require("../src/obsidian-cli.cjs")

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
