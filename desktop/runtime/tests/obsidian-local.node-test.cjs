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
  const cfgPath = path.join(os.tmpdir(), `obsidian-cfg-${Date.now()}.json`)
  fs.writeFileSync(cfgPath, JSON.stringify({ vaults: { v1: { path: vaultDir, open: true } } }))
  t.after(() => fs.rmSync(cfgPath, { force: true }))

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

  // Path traversal and eval CLI commands must be blocked.
  await assert.rejects(() => obs.callTool("read_note", { path: "../secret.txt" }), /traversal|not allowed/i)
  await assert.rejects(() => obs.callTool("obsidian_cli", { command: "eval", params: { code: "1+1" } }), /not allowlisted/i)
})
