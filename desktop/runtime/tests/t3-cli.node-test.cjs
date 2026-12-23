const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { T3CliClient, findT3Binary } = require("../src/t3-cli.cjs")

function makeFakeT3Script(dir) {
  const script = path.join(dir, "t3")
  fs.writeFileSync(
    script,
    `#!${process.execPath}
const fs = require("node:fs")
const args = process.argv.slice(2)
const stdin = fs.readFileSync(0, "utf8")
if (args[0] === "status") {
  console.log(JSON.stringify({ service: "running", version: "0.9.0" }))
  process.exit(0)
}
if (args[0] === "thread" && args[1] === "list") {
  // Emit UTF-8 multibyte text split across stdout writes to verify chunk decoding.
  const payload = Buffer.from(
    JSON.stringify([{ id: "thr-1", title: "Fix login — café 🚀", state: "idle" }]) + "\\n",
    "utf8"
  )
  const splitAt = payload.indexOf(Buffer.from("🚀", "utf8")) + 2
  process.stdout.write(payload.subarray(0, splitAt))
  setTimeout(() => {
    process.stdout.write(payload.subarray(splitAt))
    process.exit(0)
  }, 5)
  return
}
if (args[0] === "thread" && args[1] === "start") {
  console.log(JSON.stringify({ id: "thr-new", args, message: stdin }))
  process.exit(0)
}
if (args[0] === "thread" && args[1] === "send") {
  console.log(JSON.stringify({ ok: true, args, message: stdin }))
  process.exit(0)
}
if (args[0] === "thread" && args[1] === "show") {
  console.log(JSON.stringify({ id: args[args.length - 1], messages: [{ role: "assistant", text: "done" }] }))
  process.exit(0)
}
console.error("unknown args: " + args.join(" "))
process.exit(2)
`,
    { mode: 0o755 }
  )
  return script
}

test(
  "findT3Binary locates executable file and ignores directories",
  { skip: process.platform === "win32" },
  () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-t3-find-"))
    try {
      // A directory named t3 must not be treated as a binary.
      fs.mkdirSync(path.join(dir, "t3"))
      assert.equal(
        findT3Binary({ env: { PATH: dir }, home: dir, extraDirs: [] }),
        null
      )
      const binDir = path.join(dir, "bin")
      fs.mkdirSync(binDir)
      const fake = makeFakeT3Script(binDir)
      assert.equal(
        findT3Binary({ env: { PATH: binDir }, home: dir, extraDirs: [] }),
        fake
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
)

test("findT3Binary on win32 ignores unspawnable .cmd/.bat shims and selects t3.exe", () => {
  const files = new Set([
    path.join("C:\\bin", "t3.cmd"),
    path.join("C:\\bin", "t3.bat"),
  ])
  const exists = (p) => files.has(p)
  const stat = () => ({ isFile: () => true })
  assert.equal(
    findT3Binary({
      env: { PATH: "C:\\bin" },
      platform: "win32",
      extraDirs: [],
      exists,
      stat,
    }),
    null
  )
  files.add(path.join("C:\\bin", "t3.exe"))
  assert.equal(
    findT3Binary({
      env: { PATH: "C:\\bin" },
      platform: "win32",
      extraDirs: [],
      exists,
      stat,
    }),
    path.join("C:\\bin", "t3.exe")
  )
})

test(
  "T3CliClient runs status, list, start, send, show safely via stdin and refuses flag injection",
  { skip: process.platform === "win32" },
  async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-t3-cli-"))
    try {
      makeFakeT3Script(dir)
      const client = new T3CliClient({
        env: { ...process.env, PATH: dir },
        home: dir,
        extraDirs: [],
      })

      const st = await client.status()
      assert.equal(st.available, true)
      assert.equal(st.status.service, "running")

      const listed = await client.listThreads({ project: dir })
      assert.equal(listed.threads.length, 1)
      assert.equal(listed.threads[0].id, "thr-1")
      assert.equal(listed.threads[0].title, "Fix login — café 🚀")

      const started = await client.startThread({
        project: dir,
        title: "Ship Phase 2",
        message: "--dangerous-flag-looking prompt\nsecond line",
      })
      assert.equal(started.id, "thr-new")
      assert.equal(started.message, "--dangerous-flag-looking prompt\nsecond line")
      assert.ok(started.args.includes("--"))
      assert.equal(started.args[started.args.length - 1], "-")

      // Owned workspace thread succeeds; unowned thread is refused.
      const sent = await client.sendThread({
        project: dir,
        threadId: "thr-1",
        message: "follow-up instructions",
      })
      assert.equal(sent.ok, true)
      assert.equal(sent.message, "follow-up instructions")

      const shown = await client.showThread({
        project: dir,
        threadId: "thr-1",
        messages: 5,
      })
      assert.equal(shown.id, "thr-1")
      assert.equal(shown.messages[0].text, "done")

      await assert.rejects(
        () =>
          client.sendThread({
            project: dir,
            threadId: "thr-other-workspace",
            message: "cross-workspace attempt",
          }),
        /does not belong to the active workspace/
      )
      await assert.rejects(
        () =>
          client.showThread({
            project: dir,
            threadId: "thr-other-workspace",
          }),
        /does not belong to the active workspace/
      )

      // Flag injection on project, threadId, and branch must be refused.
      await assert.rejects(
        () => client.startThread({ project: "--evil", message: "hi" }),
        /Invalid T3 project/
      )
      await assert.rejects(
        () => client.sendThread({ threadId: "-bad", message: "hi" }),
        /Invalid T3 thread id/
      )
      await assert.rejects(
        () =>
          client.startThread({
            project: dir,
            branch: "--upload-pack",
            message: "hi",
          }),
        /Invalid worktree branch/
      )
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  }
)

test("T3CliClient returns available: false cleanly when t3 is absent", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-t3-none-"))
  try {
    const client = new T3CliClient({
      env: { PATH: dir },
      home: dir,
      extraDirs: [],
    })
    const st = await client.status()
    assert.deepEqual(st, { available: false, binaryPath: null, status: null })
    await assert.rejects(() => client.listThreads({ project: dir }), /not installed/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
