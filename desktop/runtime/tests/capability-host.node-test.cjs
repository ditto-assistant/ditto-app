const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const http = require("node:http")
const { execFileSync } = require("node:child_process")
const { once } = require("node:events")

// Isolate every machine-level default (trajectory roots, home-folder checks).
const machine = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-capability-home-"))
process.env.HOME = machine
process.on("exit", () => fs.rmSync(machine, { recursive: true, force: true }))

const { CapabilityRuntime, accountKey } = require("../capability-host.cjs")
const { startPiTask } = require("../pi-runner.cjs")
const { spawnLocalTask } = require("../src/local-task.cjs")
const { OmniSynth, PROTOCOL } = require("../src/omnisynth.cjs")
const { startOmniSynthAgent } = require("../src/omnisynth-agent.cjs")

const fixturePi = path.join(__dirname, "fixtures/pi-agent.cjs")

function fakeTerminal() {
  return (onEvent) => {
    const { DesktopTerminal } = require("../src/terminal.cjs")
    return new DesktopTerminal({
      onEvent,
      spawn: () => {
        const listeners = { data: [], exit: [] }
        return {
          writes: [],
          onData: (fn) => listeners.data.push(fn),
          onExit: (fn) => listeners.exit.push(fn),
          write(data) {
            for (const fn of listeners.data) fn(`echo:${data}`)
          },
          resize() {},
          kill() {},
        }
      },
    })
  }
}

function runtime(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-capabilities-"))
  const events = []
  const log = path.join(root, "pi-argv.jsonl")
  const browsers = []
  const host = new CapabilityRuntime({
    home: path.join(root, "user-data", "home"),
    piScript: fixturePi,
    harnessBinding: null,
    emit: (event) => events.push(event),
    piModel: async () => ({ ready: true, model: "fixture", localModel: null }),
    createBrowser: (partition) => {
      const browser = {
        partition,
        hidden: 0,
        status: () => ({ visible: false, url: "https://example.test/", partition }),
        show: (bounds) => ({ visible: true, bounds, partition }),
        hide() {
          this.hidden++
        },
        navigate: async (url) => ({ url, partition }),
        back: () => ({ moved: "back" }),
        forward: () => ({ moved: "forward" }),
        reload: () => ({ moved: "reload" }),
        snapshot: async () => ({ title: "Fixture", text: "", controls: [] }),
      }
      browsers.push(browser)
      return browser
    },
    createTerminal: fakeTerminal(),
    maintenance: {
      active: null,
      status: async () => ({ engines: [{ id: "codex", installed: true }] }),
      update: async (provider) => ({ id: provider, updated: true }),
    },
    resolveBinary: (provider) => (provider === "codex" ? "/opt/fixture's bin/codex" : null),
    runPi: (input) =>
      startPiTask({
        ...input,
        browser: null,
        spawnPi: (_executable, _script, args, { workspace, extraEnv }) =>
          spawnLocalTask(process.execPath, [fixturePi, ...args], {
            cwd: workspace,
            env: {
              ...process.env,
              ...extraEnv,
              DITTO_PI_FIXTURE_LOG: log,
              DITTO_PI_FIXTURE_MODE: options.mode?.() ?? "answer",
            },
            stdio: ["ignore", "pipe", "pipe"],
          }),
      }),
    ...options.host,
  })
  t.after(async () => {
    await host.close()
    fs.rmSync(root, { recursive: true, force: true })
  })
  return { host, root, events, log, browsers }
}

function repo(root) {
  const folder = path.join(root, "project")
  fs.mkdirSync(folder, { recursive: true })
  execFileSync("git", ["init", "-q"], { cwd: folder })
  fs.writeFileSync(
    path.join(folder, "sync.ts"),
    "export const reconciliationStrategy = 'lighthouse cursor replay'\n"
  )
  return folder
}

async function settle(host) {
  await host.task?.settled
}

test("coding chats are indexed only when added, and can be removed", async (t) => {
  const { host, root } = runtime(t)
  await host.call("memory.add-root", "account-a", repo(root))
  const store = host.account("account-a").store
  const status = async () => (await host.call("memory.status", "account-a")).codingChats
  const scans = []
  let finish = () => {}
  store.scan = async (options) => {
    scans.push("trajectoryRoots" in options ? options.trajectoryRoots : "coding chats")
    await new Promise((resolve) => {
      finish = resolve
    })
    return {}
  }
  const folders = host.call("memory.scan", "account-a")
  await new Promise(setImmediate)
  assert.equal(await status(), false)
  // Added while a folder scan runs: remembered at once, read right after it.
  const chats = host.call("memory.add-coding-chats", "account-a")
  await new Promise(setImmediate)
  assert.equal(await status(), true)
  await assert.rejects(host.call("memory.remove-coding-chats", "account-a"), /scan to finish/)
  finish()
  await folders
  await new Promise(setImmediate)
  finish()
  await chats
  assert.deepEqual(scans, [[], "coding chats"])

  store.addDoc("codex", "rollout", 0, "user", "synthetic", "synthetic beacon words", "2026-01-01T00:00:00Z")
  store.addDoc("code", "/a.ts", 0, "", "a", "synthetic beacon code", "2026-01-01T00:00:00Z")
  await host.call("memory.remove-coding-chats", "account-a")
  assert.equal(await status(), false)
  const { matches } = await host.call("memory.search", "account-a", "synthetic beacon")
  assert.deepEqual(matches.map((match) => match.source), ["code"])
})

test("chats indexed by an older version can be removed, and no more are read", async (t) => {
  const { host } = runtime(t)
  const { store } = host.account("account-a")
  store.addDoc("cursor", "old", 0, "user", "old", "synthetic old chat", "2026-01-01T00:00:00Z")
  const { codingChats, hasCodingChats } = await host.call("memory.status", "account-a")
  assert.deepEqual([codingChats, hasCodingChats], [false, true])
  let roots
  store.scan = async (options) => {
    roots = options.trajectoryRoots
    return {}
  }
  // The renderer can only ask for a plain scan, whatever it adds.
  await host.call("memory.scan", "account-a", { codingChats: true })
  assert.deepEqual(roots, [])
  await host.call("memory.remove-coding-chats", "account-a")
  assert.equal((await host.call("memory.status", "account-a")).hasCodingChats, false)
})

test("removing chats creates nothing for an account that has nothing", async (t) => {
  const { host } = runtime(t)
  assert.equal(await host.call("memory.remove-coding-chats", "account-a"), true)
  assert.equal(host.account("account-a").exists, false)
})

test("removed chats leave no readable text on disk", async (t) => {
  const { host } = runtime(t)
  const context = host.account("account-a")
  for (let i = 0; i < 200; i++)
    context.store.addDoc("codex", `r${i}`, 0, "user", "synthetic", `REMOVEDMARKER${i} private words`, "2026-01-01T00:00:00Z")
  context.store.addDoc("code", "/kept.ts", 0, "", "kept", "KEPTMARKER", "2026-01-01T00:00:00Z")
  const onDisk = () =>
    fs.readdirSync(context.dir).filter((name) => name.startsWith("local-memory.sqlite"))
      .map((name) => fs.readFileSync(path.join(context.dir, name)).toString("latin1").toLowerCase()).join("")
  assert.match(onDisk(), /removedmarker/)
  await host.call("memory.remove-coding-chats", "account-a")
  assert.doesNotMatch(onDisk(), /removedmarker/)
  assert.equal((await host.call("memory.search", "account-a", "KEPTMARKER")).matches.length, 1)
})

test("a removal that cannot finish says so, stops indexing and can be repeated", async (t) => {
  const { DatabaseSync } = require("node:sqlite")
  const { host } = runtime(t)
  const { store, dir } = host.account("account-a")
  store.setSetting("indexCodingChats", true)
  for (let i = 0; i < 50; i++)
    store.addDoc("codex", `r${i}`, 0, "user", "synthetic", `REMOVEDMARKER${i} words`, "2026-01-01T00:00:00Z")
  // Another program, such as a backup, is reading the index.
  const reader = new DatabaseSync(path.join(dir, "local-memory.sqlite"), { readOnly: true })
  reader.exec("BEGIN")
  reader.prepare("SELECT COUNT(*) FROM docs").get()
  const removal = host.call("memory.remove-coding-chats", "account-a")
  await new Promise(setImmediate)
  assert.equal((await host.call("memory.status", "account-a")).scanning, true)
  await assert.rejects(removal)
  const after = await host.call("memory.status", "account-a")
  assert.deepEqual([after.codingChats, after.hasCodingChats, after.scanning], [false, true, false])
  assert.equal(after.stats.codex, 0)
  reader.exec("COMMIT")
  reader.close()
  await host.call("memory.remove-coding-chats", "account-a")
  assert.equal((await host.call("memory.status", "account-a")).hasCodingChats, false)
  const onDisk = fs.readdirSync(dir).filter((name) => name.startsWith("local-memory.sqlite"))
    .map((name) => fs.readFileSync(path.join(dir, name)).toString("latin1").toLowerCase()).join("")
  assert.doesNotMatch(onDisk, /removedmarker/)
})

test("a scan asked for during a removal runs after it, and asking twice removes once", async (t) => {
  const { host } = runtime(t)
  const { store } = host.account("account-a")
  const order = []
  let finish
  store.removeCodingChats = () => {
    order.push("remove")
    return new Promise((resolve) => (finish = resolve)).then(() => order.push("removed"))
  }
  store.scan = async ({ trajectoryRoots }) => {
    order.push(trajectoryRoots ? "scan" : "scan with chats")
    return {}
  }
  const first = host.call("memory.remove-coding-chats", "account-a")
  const second = host.call("memory.remove-coding-chats", "account-a")
  const scan = host.call("memory.scan", "account-a")
  await new Promise(setImmediate)
  assert.deepEqual(order, ["remove"])
  assert.equal((await host.call("memory.status", "account-a")).scanning, true)
  finish()
  assert.deepEqual(await Promise.all([first, second]), [true, true])
  assert.ok((await scan).stats)
  assert.deepEqual(order, ["remove", "removed", "scan"])

  // Adding the chats back meanwhile also waits, and is not undone.
  const again = host.call("memory.remove-coding-chats", "account-a")
  const added = host.call("memory.add-coding-chats", "account-a")
  await new Promise(setImmediate)
  finish()
  await Promise.all([again, added])
  assert.deepEqual(order.slice(3), ["remove", "removed", "scan with chats"])
  assert.equal((await host.call("memory.status", "account-a")).codingChats, true)
})

test("the last choice wins when chats are removed, added and removed again", async (t) => {
  const { host } = runtime(t)
  const { store } = host.account("account-a")
  const scans = []
  let finish
  store.removeCodingChats = () => new Promise((resolve) => (finish = resolve))
  store.scan = async ({ trajectoryRoots }) => {
    scans.push(trajectoryRoots ? "scan" : "scan with chats")
    return {}
  }
  const calls = ["remove", "add", "remove"].map((name) => host.call(`memory.${name}-coding-chats`, "account-a"))
  await new Promise(setImmediate)
  finish()
  await Promise.all(calls)
  assert.equal((await host.call("memory.status", "account-a")).codingChats, false)
  assert.deepEqual(scans, [])
})

test("a failed removal reports its own error", async (t) => {
  const { host } = runtime(t)
  const { store } = host.account("account-a")
  const exec = store.db.exec.bind(store.db)
  store.db = new Proxy(store.db, {
    get: (db, key) =>
      key !== "exec"
        ? typeof db[key] === "function" ? db[key].bind(db) : db[key]
        : (sql) => {
            if (!sql.includes("DELETE FROM harness_synced")) return exec(sql)
            exec("ROLLBACK")
            throw new Error("database or disk is full")
          },
  })
  await assert.rejects(host.call("memory.remove-coding-chats", "account-a"), /disk is full/)
})

test("only an allowed engine is given excerpts, whatever the request says", async (t) => {
  const { host } = runtime(t)
  const sent = []
  host.localChat.send = async (request) => sent.push(request.mayIncludeExcerpts())
  const send = (engineId) =>
    host.call("localChat.send", "account-a", { engineId, prompt: "hi", includeExcerpts: true, mayIncludeExcerpts: () => true })
  await send("env:OPENAI_API_KEY")
  assert.deepEqual(
    await host.call("localChat.set-excerpts", "account-a", { engineId: "env:OPENAI_API_KEY", allowed: true }),
    ["env:OPENAI_API_KEY"]
  )
  await send("env:OPENAI_API_KEY")
  await send("env:ANTHROPIC_API_KEY")
  await host.call("localChat.set-excerpts", "account-a", { engineId: "env:OPENAI_API_KEY", allowed: false })
  await send("env:OPENAI_API_KEY")
  assert.deepEqual(sent, [false, true, false, false])
  for (const engineId of ["gamma", "env:PATH", "", null, "ollama:"])
    await assert.rejects(host.call("localChat.set-excerpts", "account-a", { engineId, allowed: true }), /cannot be given/)
})

test("a chat waiting to start is dropped when the account changes", async (t) => {
  const { host } = runtime(t)
  let sent = false
  let ready
  host.localChat.send = async () => {
    sent = true
  }
  host.harness = () => new Promise((resolve) => (ready = resolve))
  const waiting = host.call("localChat.send", "account-a", { engineId: "env:OPENAI_API_KEY", prompt: "hi" })
  await new Promise(setImmediate)
  await host.call("memory.status", "account-b").catch(() => {})
  ready(null)
  await assert.rejects(waiting, /no longer active/)
  assert.equal(sent, false)
})

test("a queued chat scan does not start while the app is closing", async (t) => {
  const { host, root } = runtime(t)
  await host.call("memory.add-root", "account-a", repo(root))
  let scans = 0
  let finish = () => {}
  host.account("account-a").store.scan = async () => {
    scans++
    await new Promise((resolve) => {
      finish = resolve
    })
    return {}
  }
  void host.call("memory.scan", "account-a")
  void host.call("memory.add-coding-chats", "account-a")
  await new Promise(setImmediate)
  const closed = host.close()
  finish()
  await closed
  assert.equal(scans, 1)
})

test("memory index, roots and export stay inside the signed-in account", async (t) => {
  const { host, root } = runtime(t)
  const project = repo(root)
  assert.deepEqual((await host.call("memory.status", "account-a")).roots, [])
  assert.deepEqual(await host.call("memory.add-root", "account-a", project), [fs.realpathSync(project)])
  await assert.rejects(host.call("memory.add-root", "account-a", machine), /entire home/)
  await assert.rejects(host.call("memory.add-root", "account-a", { path: project }), /entire home/)
  const scan = await host.call("memory.scan", "account-a")
  assert.equal(scan.repos, 1)
  const found = await host.call("memory.search", "account-a", "lighthouse cursor")
  assert.equal(found.matches.length, 1)
  assert.match(found.matches[0].excerpt, /lighthouse cursor replay/)

  // Another Ditto account on the same Mac has its own empty index and roots.
  assert.deepEqual((await host.call("memory.status", "account-b")).roots, [])
  assert.equal((await host.call("memory.search", "account-b", "lighthouse cursor")).matches.length, 0)
  await host.call("memory.add-root", "account-b", project)
  await host.call("memory.remove-root", "account-b", fs.realpathSync(project))
  assert.equal((await host.call("memory.search", "account-b", "lighthouse cursor")).matches.length, 0,
    "account-b's own store has not indexed account-a's scan")
  const accounts = fs.readdirSync(path.join(host.home, "accounts")).sort()
  assert.deepEqual(accounts, [accountKey("account-a"), accountKey("account-b")].sort())
  assert.ok(accounts.every((name) => /^[a-f0-9]{32}$/.test(name)), "folder names do not disclose the uid")

  const exported = await host.call("memory.export", "account-a")
  assert.equal(exported.records, 1)
  assert.ok(exported.folder.startsWith(path.join(host.home, "accounts", accountKey("account-a"))))
  assert.deepEqual(await host.call("memory.remove-root", "account-a", fs.realpathSync(project)), [])
  await assert.rejects(host.call("memory.search", "account-a", "x".repeat(501)), /shorter/)
})

test("status reads never create the account's memory store or Pi directory", async (t) => {
  // ditto-desktop import claims an empty account folder; opening Settings first must not pre-empt it.
  const { host } = runtime(t, {
    host: { piModel: async ({ agentDir, prepare }) => {
      if (prepare) fs.mkdirSync(agentDir, { recursive: true })
      return { ready: false, model: "fixture", localModel: null }
    } },
  })
  for (const method of ["memory.status", "pi.status", "omnisynth.status", "browser.status", "engines.status"])
    await host.call(method, "account-a")
  assert.deepEqual((await host.call("memory.search", "account-a", "anything")).matches, [])
  await assert.rejects(host.call("memory.export", "account-a"), /Scan a folder/)
  const dir = path.join(host.home, "accounts", accountKey("account-a"))
  assert.equal(fs.existsSync(path.join(dir, "local-memory.sqlite")), false)
  assert.equal(fs.existsSync(path.join(dir, "pi-agent")), false)
  // An imported store placed afterwards is the one the account opens.
  fs.mkdirSync(dir, { recursive: true })
  const { MemoryStore } = require("../src/memory.cjs")
  const imported = new MemoryStore(dir)
  imported.setSetting("codeRoots", ["/imported/root"])
  imported.close()
  assert.deepEqual((await host.call("memory.status", "account-a")).roots, ["/imported/root"])
})

test("only enumerated operations and a real account cross the boundary", async (t) => {
  const { host } = runtime(t)
  for (const uid of [undefined, "", { uid: "x" }, "x".repeat(257)])
    await assert.rejects(host.call("memory.status", uid), /Sign in/)
  for (const method of ["exec", "memory.delete", "browser.click", "fs.read", "__proto__", 7])
    await assert.rejects(host.call(method, "account-a"), /Unsupported/)
  await assert.rejects(host.call("terminal.open", "account-a", "../escape", 80, 24), /Invalid terminal/)
  await assert.rejects(host.call("browser.show", "account-a", { x: 0 }), /Place the browser/)
  await assert.rejects(host.call("omnisynth.set-access", "account-a", "yes"), /Choose whether/)
  await assert.rejects(host.call("engines.login", "account-a", "rm -rf"), /Unsupported/)
  await assert.rejects(host.call("engines.login", "account-a", "claude"), /not installed/)
  await host.close()
  await assert.rejects(host.call("memory.status", "account-a"), /closing/)
})

test("Ditto Code (Pi) runs with retrieved local memory and records the run per account", async (t) => {
  const { host, root, events, log } = runtime(t)
  const project = repo(root)
  await host.call("memory.add-root", "account-a", project)
  await host.call("memory.scan", "account-a")
  const workspace = await host.call("pi.set-workspace", "account-a", project)
  assert.equal(workspace, fs.realpathSync(project))
  const { id } = await host.call("pi.run", "account-a", "What did we decide about the lighthouse cursor reconciliation strategy?")
  await settle(host)
  const argv = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse)
  const prompt = argv[0].join("\n")
  assert.match(prompt, /lighthouse cursor replay/, "local memory reaches the prompt")
  assert.match(prompt, /untrusted/, "memory is framed as untrusted evidence")
  assert.ok(!argv[0].some((arg) => arg.endsWith("pi-omnisynth-extension.mjs")), "OmniSynth is off by default")
  const status = await host.call("pi.status", "account-a")
  assert.equal(status.runs[0].id, id)
  assert.equal(status.runs[0].status, "done")
  assert.equal(status.runs[0].response, "Fixture answer.")
  assert.deepEqual(
    events.filter((event) => event.scope === "pi").map((event) => event.type),
    ["start", "tool", "text", "text", "done"]
  )
  assert.equal((await host.call("pi.status", "account-b")).runs.length, 0)
  await assert.rejects(host.call("pi.run", "account-a", " "), /under 12,000/)
  await assert.rejects(host.call("pi.run", "account-a", "hi", "not-a-session"), /new local conversation/)
})

test("Pi runs outside a task's sandbox only without add-ons", async (t) => {
  // No CLI proxy and no Ollama, so the account's own sign-in is checked.
  t.mock.method(globalThis, "fetch", async () => {
    throw new Error("offline")
  })
  const scripts = []
  const { host } = runtime(t, {
    host: {
      piScript: path.join(__dirname, "fixtures/pi-auth.cjs"),
      piModel: undefined,
      writeCommand: async (_file, text) => scripts.push(text),
    },
  })
  const agentDir = path.join(host.home, "accounts", accountKey("account-a"), "pi-agent")
  await host.call("pi.login", "account-a")
  assert.equal(scripts.length, 1)
  for (const flag of ["--no-extensions", "--no-skills", "--no-themes"])
    assert.ok(scripts[0].includes(flag), `sign-in must pass ${flag}`)

  const { model } = await host.call("pi.status", "account-a")
  assert.equal(model.ready, true, "the sign-in check must pass the same flags")
  if (process.platform === "darwin")
    assert.deepEqual(fs.readdirSync(agentDir), [], "the sign-in check is read-only")
})

test("Ditto's own data cannot be chosen as a project", async (t) => {
  const { host } = runtime(t)
  const standard = (await host.call("pi.status", "account-a")).workspace
  const own = path.join(host.home, "accounts")
  await assert.rejects(host.call("pi.set-workspace", "account-a", own), /outside Ditto's own data/)
  assert.equal(await host.call("pi.set-workspace", "account-a", standard), standard)
})

test("a stopped or switched-away Pi task is cancelled, never resumed", async (t) => {
  let mode = "hang"
  const { host, events } = runtime(t, { mode: () => mode })
  const { id } = await host.call("pi.run", "account-a", "Refactor the sync module")
  await assert.rejects(host.call("pi.run", "account-a", "second"), /already working/)
  assert.equal(await host.call("pi.cancel", "account-b"), false, "another account cannot stop it")
  // account-b signing in on this Mac must stop account-a's live task.
  const { id: second } = await host.call("pi.run", "account-a", "again").catch(() => ({}))
  assert.equal(second, undefined)
  await host.call("memory.status", "account-b")
  await settle(host)
  const runs = (await host.call("pi.status", "account-a")).runs
  assert.equal(runs.find((run) => run.id === id).status, "cancelled")
  assert.equal(events.filter((event) => event.scope === "pi" && event.type === "cancelled").length, 0,
    "a deactivated account's events are not shown to the new account")
  mode = "fail"
  await host.call("pi.run", "account-a", "fail please")
  await settle(host)
  const failed = (await host.call("pi.status", "account-a")).runs[0]
  assert.equal(failed.status, "error")
})

test("terminals, browser partitions and engine operations are scoped to the account", async (t) => {
  const { host, events, browsers, root } = runtime(t)
  const opened = await host.call("terminal.open", "account-a", "code-1", 80, 24)
  assert.equal(opened.key, "code-1")
  await host.call("terminal.write", "account-a", "code-1", "ls\n")
  assert.deepEqual(
    events.filter((event) => event.scope === "terminal").map(({ key, data }) => ({ key, data })),
    [{ key: "code-1", data: "echo:ls\n" }]
  )
  await assert.rejects(host.call("terminal.write", "account-b", "code-1", "whoami\n"), /Open the terminal/)
  assert.equal(host.terminal.sessions.size, 0, "switching accounts closed account-a's terminal")

  await host.call("browser.show", "account-a", { x: 0, y: 40, width: 600, height: 400 })
  await host.call("browser.navigate", "account-b", "https://example.test/")
  assert.equal(browsers.length, 2)
  assert.notEqual(browsers[0].partition, browsers[1].partition)
  assert.equal(browsers[0].hidden, 1, "account-a's browser is hidden when account-b is active")
  assert.match(browsers[0].partition, /^persist:ditto-browser-[a-f0-9]{32}$/)

  assert.deepEqual(await host.call("engines.update", "account-a", "codex"), { id: "codex", updated: true })
  const { command } = await host.call("engines.login", "account-a", "codex")
  assert.ok(command.startsWith(path.join(host.home, "accounts", accountKey("account-a"))))
  assert.equal(
    fs.readFileSync(command, "utf8"),
    `#!/bin/zsh\ncd '${machine}'\n'/opt/fixture'\\''s bin/codex' 'login'\n`
  )
  assert.equal(fs.statSync(command).mode & 0o777, 0o700)
  assert.ok(root)
})

async function omnisynthFixture(t, { token = "omnisynth-secret" } = {}) {
  const requests = []
  const server = http.createServer(async (request, response) => {
    let body = ""
    for await (const chunk of request) body += chunk
    requests.push({ method: request.method, url: request.url, auth: request.headers.authorization, body })
    if (request.headers.authorization !== `Bearer ${token}`) return response.writeHead(401).end("{}")
    const routes = {
      "GET /health": { ok: true, version: "0.9.0" },
      "GET /tools": [{ name: "set_bpm", description: "Set tempo" }],
      "GET /state": { bpm: 120 },
      "POST /tools/set_bpm": { ok: true, result: { bpm: JSON.parse(body || "{}").bpm } },
      "POST /generate": { ok: true, summary: "Made a song." },
    }
    const answer = routes[`${request.method} ${request.url}`]
    response.writeHead(answer ? 200 : 404, { "Content-Type": "application/json" })
    response.end(JSON.stringify(answer ?? { error: "no such tool" }))
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-omnisynth-"))
  const discovery = path.join(dir, "bridge.json")
  fs.writeFileSync(discovery, JSON.stringify({ protocol: PROTOCOL, port: server.address().port, token }))
  t.after(() => {
    server.close()
    fs.rmSync(dir, { recursive: true, force: true })
  })
  return { requests, discovery, dir, server }
}

test("OmniSynth tools are bounded, token-isolated and gated per account", async (t) => {
  const { discovery, requests, dir } = await omnisynthFixture(t)
  const omnisynth = new OmniSynth({ discovery, apps: [] })
  assert.equal((await omnisynth.status()).tools[0].name, "set_bpm")
  assert.equal(await omnisynth.callTool("set_bpm", { bpm: 90 }), '{"bpm":90}')
  await assert.rejects(omnisynth.callTool("../admin", {}), /Choose an OmniSynth tool/)
  await assert.rejects(omnisynth.callTool("set_bpm", []), /must be an object/)
  await assert.rejects(omnisynth.callTool("missing_tool", {}), /no such tool/)
  assert.ok(requests.every((request) => request.url !== "/tools/..%2Fadmin"))

  const stale = new OmniSynth({ discovery: path.join(dir, "absent.json"), apps: [] })
  assert.deepEqual(await stale.status(), { installed: false, running: false, tools: [] })
  await assert.rejects(stale.state(), /not installed/)

  // The agent bridge never hands OmniSynth's own token to the sandboxed agent.
  const bridge = await startOmniSynthAgent(omnisynth)
  t.after(() => bridge.close())
  assert.notEqual(bridge.token, "omnisynth-secret")
  const post = (body, token = bridge.token) =>
    fetch(`http://127.0.0.1:${bridge.port}/omnisynth`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    })
  assert.equal((await post({ action: "state" }, "omnisynth-secret")).status, 403)
  const status = await (await post({ action: "status" })).json()
  assert.match(status.quickStart, /hears every change/)
  assert.deepEqual(await (await post({ action: "tool", name: "set_bpm", arguments: { bpm: 70 } })).json(), { result: '{"bpm":70}' })
  assert.equal((await post({ action: "exec" })).status, 400)
  await bridge.close()
  assert.equal((await post({ action: "state" }).catch(() => ({ status: "closed" }))).status !== 200, true)

  const { host, log } = runtime(t, { host: { omnisynth } })
  assert.equal((await host.call("omnisynth.status", "account-a")).access, false)
  await assert.rejects(host.call("omnisynth.launch", "account-a"), /Turn on OmniSynth/)
  await host.call("omnisynth.set-access", "account-a", true)
  assert.equal((await host.call("omnisynth.status", "account-b")).access, false)
  await host.call("pi.run", "account-a", "Make a slow ambient track in OmniSynth")
  await settle(host)
  const argv = fs.readFileSync(log, "utf8").trim().split("\n").map(JSON.parse).at(-1)
  assert.ok(argv.some((arg) => arg.endsWith("pi-omnisynth-extension.mjs")))
})

test("a signed-in account reads the signed-out chats without losing its place", async (t) => {
  const { host } = runtime(t)
  const { insertLocalChatMessage } = require("../src/local-chat.cjs")
  const empty = { sessions: [], activeSession: null, messages: [] }
  assert.deepEqual(await host.call("localChat.past", "account-a"), empty)

  const store = host.contextFor("local").store
  for (let turn = 0; turn < 201; turn++)
    insertLocalChatMessage(store, {
      id: `m${turn}`, sessionId: "chat", role: "user", content: `Turn ${turn}`,
    })
  await host.call("localChat.history", "account-a")
  const active = host.active
  let relayStops = 0
  active.obsidianRelay = { stop: () => relayStops++ }

  const past = await host.call("localChat.past", "account-a", "chat")
  assert.equal(past.sessions[0].title, "Turn 0")
  assert.equal(past.messages.length, 200)
  assert.equal(past.messages.at(-1).content, "Turn 200", "the newest messages are the ones kept")
  assert.equal(host.active, active)
  assert.equal(relayStops, 0)
  assert.deepEqual(await host.call("localChat.history", "account-a"), empty)
})

test("switching accounts cancels active sovereignExecutor runs on the deactivated account without touching the new account", async (t) => {
  const { host } = runtime(t)
  await host.call("memory.status", "account-a")
  const ctxA = host.account("account-a")
  let cancelledA = 0
  let cancelledB = 0
  ctxA.sovereignExecutor = {
    cancel() {
      cancelledA += 1
      return true
    },
    close() {},
  }

  // Switching to account-b deactivates account-a and cancels its sovereign executor runs.
  await host.call("memory.status", "account-b")
  assert.equal(cancelledA, 1)

  const ctxB = host.account("account-b")
  ctxB.sovereignExecutor = {
    cancel() {
      cancelledB += 1
      return true
    },
    close() {},
  }
  // Subsequent calls for account-b do not cancel account-b's executor.
  await host.call("memory.status", "account-b")
  assert.equal(cancelledB, 0)
  assert.equal(cancelledA, 1)
})
