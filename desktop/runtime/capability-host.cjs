const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { randomUUID } = require("node:crypto")
const { accountKey } = require("./account-key.cjs")
const { MemoryStore, notACodingChat, redact } = require("./src/memory.cjs")
const {
  projectFolder,
  defaultWorkspace,
  isDittoData,
  resolveWorkspace,
} = require("./src/workspace.cjs")
const { binaryFor } = require("./src/code-providers.cjs")
const {
  detectCliProxy,
  pickPreferredModel,
  STATUS_TIMEOUT_MS,
  LAUNCH_TIMEOUT_MS,
} = require("./src/cliproxy.cjs")
const { cancelLocalTask } = require("./src/local-task.cjs")
const { EngineMaintenance } = require("./src/maintenance.cjs")
const { DesktopTerminal } = require("./src/terminal.cjs")
const { OmniSynth } = require("./src/omnisynth.cjs")
const { OmniSynthRelay } = require("./src/omnisynth-relay.cjs")
const { LocalObsidian } = require("./src/obsidian-cli.cjs")
const { ObsidianRelay } = require("./src/obsidian-relay.cjs")
const { LocalHarness } = require("./src/local-harness.cjs")
const { LocalHarnessRelay } = require("./src/local-harness-relay.cjs")
const { LocalModelManager } = require("./src/local-model-manager.cjs")
const { LocalModelRuntimeSupervisor } = require("./src/local-model-runtime.cjs")
const { LocalRetrievalProvider } = require("./src/local-retrieval.cjs")
const { SovereignLocalExecutor } = require("./src/sovereign-executor.cjs")
const {
  detectLocalEnvironment,
  excerptEngineLabel,
} = require("./src/local-env.cjs")
const {
  LocalChatController,
  listLocalChatHistory,
} = require("./src/local-chat.cjs")
const { T3CliClient } = require("./src/t3-cli.cjs")
const { startPiTask } = require("./pi-runner.cjs")
const { removeStaleTaskDirs, spawnPiAuth } = require("./src/pi-sandbox.cjs")
const { expiringSignIns, piAgentDir } = require("./src/pi-agent-dir.cjs")

const LOGIN_ARGS = {
  codex: ["login"],
  claude: ["auth", "login"],
  cursor: ["login"],
  grok: ["login"],
}
const quote = (value) => `'${String(value).replaceAll("'", "'\\''")}'`
const MAX_ROOTS = 20

// Index, settings, Pi runs and Pi model sign-in live in the account's own
// directory; nothing is read across accounts.

async function ollamaModel(agentDir, prepare) {
  try {
    const response = await fetch("http://127.0.0.1:11434/api/tags", {
      signal: AbortSignal.timeout(1500),
    })
    const data = await response.json()
    const model = [
      "qwen2.5:14b-instruct-q4_K_M",
      "qwen2.5:7b-instruct-q4_K_M",
      "qwen2.5:7b",
    ]
      .map((name) => data.models?.find((item) => item.name === name))
      .find(Boolean)
    if (!model) return null
    if (!prepare) return model.name
    await fsp.mkdir(agentDir, { recursive: true, mode: 0o700 })
    await fsp.writeFile(
      path.join(agentDir, "models.json"),
      JSON.stringify(
        {
          providers: {
            ollama: {
              baseUrl: "http://127.0.0.1:11434/v1",
              api: "openai-completions",
              apiKey: "ollama",
              models: [{ id: model.name }],
            },
          },
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
    return model.name
  } catch {
    return null
  }
}

// Pi runs here outside a task's sandbox, so it loads nothing but sign-ins and
// settings from disk.
const PI_NO_ADDONS = [
  "--no-extensions",
  "--no-skills",
  "--no-themes",
  "--no-prompt-templates",
  "--no-context-files",
  "--no-approve",
]
const SIGN_IN_MARGIN_MS = 60 * 60 * 1000

function piAuth(execPath, piScript, agentDir, command, { renew = false } = {}) {
  return new Promise((resolve) => {
    let child
    try {
      child = spawnPiAuth(
        execPath,
        [piScript, "auth", ...command, ...PI_NO_ADDONS],
        {
          agentDir,
          renew,
          env: {
            ...process.env,
            ELECTRON_RUN_AS_NODE: "1",
            PI_CODING_AGENT_DIR: agentDir,
            DITTO_CODING_AGENT_DIR: agentDir,
          },
        }
      )
    } catch {
      return resolve({ code: 1, output: "" })
    }
    let output = ""
    child.stdout?.on("data", (chunk) => (output += chunk))
    child.on("error", () => resolve({ code: 1, output }))
    child.on("close", (code) => resolve({ code, output }))
  })
}

async function piSignedIn(execPath, piScript, agentDir, prepare) {
  // No agent directory means no model sign-in yet; do not let a probe create it.
  if (!fs.existsSync(piScript) || !fs.existsSync(agentDir)) return false
  // A task cannot renew a sign-in itself (pi-sandbox.cjs), so start it with
  // time to spare. Offline, a sign-in that is still valid is used as it is.
  if (prepare)
    for (const provider of expiringSignIns(agentDir, SIGN_IN_MARGIN_MS))
      await piAuth(
        execPath,
        piScript,
        agentDir,
        ["print-bearer-token", "--min-expiry", "1h", "--provider", provider],
        { renew: true }
      )
  const { code, output } = await piAuth(execPath, piScript, agentDir, [
    "check",
    "--json",
    "--no-refresh",
    "--provider",
    "openai-codex",
  ])
  try {
    return code === 0 && JSON.parse(output).status === "ready"
  } catch {
    return code === 0
  }
}

async function cliProxyModel(agentDir, prepare, detectProxy = detectCliProxy) {
  try {
    const detection = await detectProxy({
      timeoutMs: prepare ? LAUNCH_TIMEOUT_MS : STATUS_TIMEOUT_MS,
    })
    if (!detection || detection.state !== "ready" || !detection.models?.length)
      return null
    const model = pickPreferredModel(detection.models, "pi")
    if (!model) return null
    if (!prepare) return model
    await fsp.mkdir(agentDir, { recursive: true, mode: 0o700 })
    await fsp.writeFile(
      path.join(agentDir, "models.json"),
      JSON.stringify(
        {
          providers: {
            cliproxy: {
              baseUrl: detection.baseUrl,
              api: "openai-completions",
              apiKey: detection.apiKey || "cliproxy",
              models: detection.models.map((item) => ({ id: item.id })),
            },
          },
        },
        null,
        2
      ),
      { mode: 0o600 }
    )
    return model
  } catch {
    return null
  }
}

async function defaultPiModel({
  execPath,
  piScript,
  agentDir,
  prepare,
  detectProxy = detectCliProxy,
}) {
  const proxyModel = await cliProxyModel(agentDir, prepare, detectProxy)
  if (proxyModel)
    return {
      ready: true,
      model: `CLIProxy ${proxyModel}`,
      localModel: null,
      cliProxyModel: proxyModel,
      viaCliProxy: true,
    }
  const localModel = await ollamaModel(agentDir, prepare)
  if (localModel)
    return { ready: true, model: `Local ${localModel}`, localModel }
  const signedIn = await piSignedIn(execPath, piScript, agentDir, prepare)
  return {
    ready: signedIn,
    model: signedIn ? "Ditto Code account model" : "Model sign-in needed",
    localModel: null,
  }
}

// Optional Rust harness (ditto-assistant/ditto-harness, pinned 8785d38 in the
// source build). Absent from a build, the keyword index still works.
async function openRustHarness(bindingPath, dir) {
  if (!bindingPath || !fs.existsSync(bindingPath)) return null
  const { Harness } = require(bindingPath)
  const harness = await Harness.open(path.join(dir, "ditto-harness.sqlite"), {
    embedder: "hash",
  })
  await harness.seedUser("local")
  return harness
}

// Named local capability operations only. The renderer never names a path to
// read, a command to run or a URL to fetch except through these validated verbs.
// The signed-out shell's account (DesktopLocalShell.tsx).
const SIGNED_OUT_UID = "local"

class CapabilityRuntime {
  constructor({
    home,
    modelsRoot = null,
    execPath = process.execPath,
    piScript,
    harnessBinding,
    codemodeSidecar = null,
    emit = () => {},
    Store = MemoryStore,
    openHarness = openRustHarness,
    piModel = defaultPiModel,
    runPi = startPiTask,
    createBrowser = () => null,
    createTerminal = (onEvent) => new DesktopTerminal({ onEvent }),
    maintenance,
    omnisynth = new OmniSynth(),
    getChannelRuntime = () => null,
    approveChannelAction,
    externalBusy = () => false,
    gammaTransport = null,
    cloudPaused = () => false,
    localHarnessOptions = null,
    localModelManager = null,
    localModelRuntime = null,
    resolveBinary = binaryFor,
    writeCommand = (file, text) => fsp.writeFile(file, text, { mode: 0o700 }),
  }) {
    fs.mkdirSync(home, { recursive: true, mode: 0o700 })
    this.home = fs.realpathSync(home)
    // What Ditto Desktop stores, for every account.
    this.privateRoot = path.dirname(this.home)
    this.modelsRoot = modelsRoot
      ? path.resolve(modelsRoot)
      : path.join(path.dirname(this.home), "local-models")
    Object.assign(this, {
      execPath,
      piScript,
      harnessBinding,
      codemodeSidecar,
      emit,
      Store,
      openHarness,
      piModel,
      runPi,
      createBrowser,
      omnisynth,
      getChannelRuntime,
      approveChannelAction,
      externalBusy,
      localHarnessOptions,
      resolveBinary,
      writeCommand,
    })
    this.accounts = new Map()
    this.active = null
    this.task = null
    this.scans = new Map()
    this.removals = new Map()
    this.operations = new Set()
    this.closing = false
    this.localModelManager =
      localModelManager ||
      new LocalModelManager({
        modelsRoot: this.modelsRoot,
        emit: (event) => this.emit(event),
      })
    this.localModelManager.startBackgroundUpdateChecks?.()
    this.localModelRuntime =
      localModelRuntime ||
      new LocalModelRuntimeSupervisor({
        modelsRoot: this.modelsRoot,
        emit: (event) => this.emit(event),
      })
    this.localRetrieval = new LocalRetrievalProvider({
      modelManager: this.localModelManager,
    })
    this.terminal = createTerminal((event) => {
      const [owner, ...rest] = event.key.split(":")
      if (owner !== this.active?.key.slice(0, 12)) return
      this.emit({ scope: "terminal", ...event, key: rest.join(":") })
    })
    this.maintenance =
      maintenance ??
      new EngineMaintenance({
        busy: () => Boolean(this.task) || this.externalBusy(),
        onStatus: (status) => this.emit({ scope: "engines", ...status }),
      })
    this.localChat = new LocalChatController({
      gammaTransport,
      cloudPaused,
      emit: (event) => {
        if (event.accountKey && event.accountKey !== this.active?.key) return
        const { accountKey: _acct, ...publicEvent } = event
        this.emit(publicEvent)
      },
    })
    this.t3 = new T3CliClient()
  }
  /** An account's stored data, without making it the account in use. */
  contextFor(uid) {
    const key = accountKey(uid)
    let context = this.accounts.get(key)
    if (!context) {
      const dir = path.join(this.home, "accounts", key)
      const Store = this.Store
      // The store opens on the first write, never on a status read, so a
      // ditto-desktop import can still claim this account's empty folder.
      context = {
        uid,
        key,
        dir,
        opened: null,
        agentDir: path.join(dir, "pi-agent"),
        harness: null,
        browser: null,
        get exists() {
          return (
            Boolean(this.opened) ||
            fs.existsSync(path.join(dir, "local-memory.sqlite"))
          )
        },
        get store() {
          if (!this.opened) {
            fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
            const store = new Store(dir)
            // Reopening never resumes a task interrupted by quit or crash.
            store.db
              .prepare(
                "UPDATE pi_runs SET status='interrupted',finished_at=? WHERE status='running'"
              )
              .run(new Date().toISOString())
            this.opened = store
          }
          return this.opened
        },
      }
      this.accounts.set(key, context)
    }
    return context
  }
  account(uid) {
    const context = this.contextFor(uid)
    if (this.active !== context) {
      if (this.active) this.deactivate(this.active)
      this.active = context
      this.syncChannelRelayLocalHarness()
    }
    return context
  }
  // Switching accounts stops the previous account's live surfaces; its stored
  // data stays in its own directory for when that account returns.
  deactivate(context) {
    context.omnisynthRelay?.stop()
    context.obsidianRelay?.stop()
    context.localHarnessRelay?.stop()
    context.sovereignExecutor?.cancel()
    if (this.active === context) {
      this.active = null
      if (!this.closing) this.syncChannelRelayLocalHarness()
    }
    if (this.task?.context === context) {
      this.task.cancelled = true
      cancelLocalTask(this.task.child)
    }
    this.localChat.cancel(undefined, context.key)
    for (const key of [...this.terminal.sessions.keys()])
      if (key.startsWith(`${context.key.slice(0, 12)}:`))
        this.terminal.close(key)
    context.browser?.hide()
  }
  syncChannelRelayLocalHarness() {
    const channelRuntime =
      typeof this.getChannelRuntime === "function"
        ? this.getChannelRuntime()
        : null
    if (
      !channelRuntime ||
      typeof channelRuntime.setLocalHarnessBridge !== "function"
    ) {
      return
    }
    channelRuntime.setLocalHarnessBridge({
      localHarness: (uid) =>
        uid && this.active?.uid === uid ? this.localHarness(this.active) : null,
      localHarnessPolicy: (uid) => {
        if (!uid || this.active?.uid !== uid) {
          return { enabled: false, memorySearch: false, modelRun: false }
        }
        const remoteAccess =
          this.setting(this.active, "localHarnessRemoteAccess", false) === true
        const modelAccess =
          this.setting(this.active, "localHarnessModelAccess", false) === true
        return {
          enabled: remoteAccess,
          memorySearch: remoteAccess,
          modelRun: remoteAccess && modelAccess,
        }
      },
    })
  }
  localHarness(context) {
    if (!context.localHarnessAdapter) {
      const cfg = this.setting(context, "localHarnessConfig", {})
      const safeCfg =
        cfg && typeof cfg === "object" && !Array.isArray(cfg) ? cfg : {}
      context.localHarnessAdapter = new LocalHarness({
        dbPath: path.join(context.dir, "ditto-harness.sqlite"),
        bindingPath: this.harnessBinding,
        embedder: safeCfg.embedder || "auto",
        ollamaBaseUrl: safeCfg.ollamaBaseUrl || undefined,
        openaiCompatBaseUrl: safeCfg.openaiCompatBaseUrl || "",
        embedModel: safeCfg.embedModel || undefined,
        defaultModel: safeCfg.defaultModel || "",
        fallbackStore: () => (context.exists ? context.store : null),
        ...(this.localHarnessOptions &&
        typeof this.localHarnessOptions === "object"
          ? this.localHarnessOptions
          : {}),
      })
    }
    return context.localHarnessAdapter
  }
  sovereignExecutor(context) {
    if (!context.sovereignExecutor) {
      context.sovereignExecutor = new SovereignLocalExecutor({
        localHarness: this.localHarness(context),
        sidecarBinaryPath: this.codemodeSidecar || "",
        retrievalProvider: this.localRetrieval,
        emit: (event) => {
          if (this.active === context) this.emit(event)
        },
      })
    }
    return context.sovereignExecutor
  }
  harness(context) {
    if (this.openHarness !== openRustHarness) {
      context.harness ||= this.openHarness(
        this.harnessBinding,
        context.dir
      ).catch(() => {
        context.harness = null
        return null
      })
      return context.harness
    }
    context.harness ||= this.localHarness(context)
      .ensureOpen()
      .catch(() => {
        context.harness = null
        return null
      })
    return context.harness
  }
  browser(context) {
    context.browser ||= this.createBrowser(
      `persist:ditto-browser-${context.key}`,
      (status) => this.emit({ scope: "browser", status })
    )
    if (!context.browser) throw new Error("Open Ditto in a window first.")
    return context.browser
  }
  setting(context, key, fallback) {
    return context.exists ? context.store.getSetting(key, fallback) : fallback
  }
  workspace(context) {
    const selected = this.setting(context, "workspace", null)
    const folder = resolveWorkspace(context.dir, selected, this.privateRoot)
    if (context.exists && selected !== folder)
      context.store.setSetting("workspace", folder)
    return folder
  }
  roots(context) {
    return this.setting(context, "codeRoots", [])
  }
  call(method, uid, ...args) {
    const operation = (async () => {
      if (this.closing) throw new Error("Local capabilities are closing.")
      if (typeof method !== "string")
        throw new Error("Unsupported local operation.")
      if (method === "omnisynth.unlink") {
        if (this.active?.key === accountKey(uid))
          this.active.omnisynthRelay?.stop()
        return true
      }
      if (method === "obsidian.unlink") {
        if (this.active?.key === accountKey(uid))
          this.active.obsidianRelay?.stop()
        return true
      }
      if (method === "localHarness.unlink") {
        if (this.active?.key === accountKey(uid))
          this.active.localHarnessRelay?.stop()
        return true
      }
      if (method === "localChat.past") {
        // Chats made signed out, read by whoever is signed in. Going through
        // account() would stop that person's relays and running task.
        const past = this.contextFor(SIGNED_OUT_UID)
        return past.exists
          ? listLocalChatHistory(past.store, args[0])
          : { sessions: [], activeSession: null, messages: [] }
      }
      return this.perform(method, this.account(uid), ...args)
    })()
    this.operations.add(operation)
    const done = () => this.operations.delete(operation)
    operation.then(done, done)
    return operation
  }
  async perform(method, context, ...args) {
    // Read through the getter: a destructured store would open it eagerly.
    const store = {
      get: () => context.store,
    }
    switch (method) {
      case "memory.status":
        return {
          stats: context.exists ? store.get().stats() : {},
          roots: this.roots(context),
          codingChats: this.codingChats(context),
          hasCodingChats: context.exists && store.get().hasCodingChats(),
          scanning:
            this.scans.has(context.key) || this.removals.has(context.key),
          memoryEngine: context.exists
            ? Boolean(await this.harness(context))
            : Boolean(
                this.harnessBinding && fs.existsSync(this.harnessBinding)
              ),
        }
      case "memory.scan":
        return this.scan(context)
      case "memory.add-coding-chats":
        return this.addCodingChats(context)
      case "memory.remove-coding-chats":
        if (!context.exists) return true
        await this.removeCodingChats(context)
        return true
      case "memory.search": {
        const query = args[0]
        if (typeof query !== "string" || query.length > 500)
          throw new Error("Enter a shorter search.")
        if (!context.exists) return { matches: [], memories: [] }
        const matches = query.trim() ? store.get().search(query, 15) : []
        const engine = await this.harness(context)
        let memories = []
        if (engine && query.trim())
          memories = await engine
            .searchMemories("local", query, { limit: 6, minSimilarity: 0.1 })
            .then((found) => found.filter(notACodingChat))
            .catch(() => [])
        return {
          matches: matches.map(({ source, title, path: file, body }) => ({
            source,
            title,
            path: file,
            excerpt: String(body).slice(0, 600),
          })),
          memories,
        }
      }
      case "memory.add-root": {
        const folder = projectFolder(args[0])
        if (!folder)
          throw new Error(
            "Choose an existing folder instead of your entire home directory."
          )
        const roots = this.roots(context)
        if (!roots.includes(folder) && roots.length >= MAX_ROOTS)
          throw new Error("Remove a folder before adding another.")
        const next = [...new Set([...roots, folder])]
        store.get().setSetting("codeRoots", next)
        return next
      }
      case "memory.remove-root": {
        const next = this.roots(context).filter((root) => root !== args[0])
        store.get().setSetting("codeRoots", next)
        return next
      }
      case "memory.export":
        if (!context.exists) throw new Error("Scan a folder before exporting.")
        return store.get().exportDittoImport()
      case "pi.status":
        return {
          workspace: this.workspace(context),
          defaultWorkspace: defaultWorkspace(context.dir),
          available: Boolean(this.piScript && fs.existsSync(this.piScript)),
          model: await this.piModel({
            execPath: this.execPath,
            piScript: this.piScript,
            agentDir: piAgentDir(context.dir),
            prepare: false,
          }),
          omnisynthAccess:
            this.setting(context, "omnisynthAccess", false) === true,
          active:
            this.task?.context === context ? (this.task.id ?? null) : null,
          runs: (context.exists ? store.get().recentPiRuns(20) : [])
            .filter((run) => run.provider === "pi")
            .map(({ id, prompt, response, status, session_id }) => ({
              id,
              prompt,
              response,
              status,
              sessionId: session_id,
            })),
        }
      case "pi.set-workspace": {
        if (this.task)
          throw new Error("Stop the local task before changing folders.")
        const folder =
          args[0] === null
            ? defaultWorkspace(context.dir)
            : projectFolder(args[0])
        if (!folder)
          throw new Error(
            "Choose an existing project folder instead of your entire home directory."
          )
        if (isDittoData(folder, context.dir, this.privateRoot))
          throw new Error(
            "Choose a folder outside Ditto's own data for your project."
          )
        store.get().setSetting("workspace", folder)
        return folder
      }
      case "pi.run":
        return this.runPiTask(context, args[0], args[1])
      case "pi.cancel":
        if (this.task?.context !== context) return false
        if (!this.task.child) {
          this.task.cancelled = true
          return true
        }
        return cancelLocalTask(this.task.child)
      case "pi.login": {
        if (!this.piScript || !fs.existsSync(this.piScript))
          throw new Error("Ditto Code is not included in this build.")
        piAgentDir(context.dir, { create: true })
        if (process.platform === "win32") {
          const escapeCmd = (v) => String(v).replaceAll("%", "%%")
          const file = path.join(context.dir, "Set up Ditto Code model.cmd")
          await this.writeCommand(
            file,
            [
              "@echo off",
              "setlocal",
              `cd /d "${escapeCmd(os.homedir())}"`,
              `set "PI_CODING_AGENT_DIR=${escapeCmd(context.agentDir)}"`,
              `set "DITTO_CODING_AGENT_DIR=${escapeCmd(context.agentDir)}"`,
              "set ELECTRON_RUN_AS_NODE=1",
              `"${escapeCmd(this.execPath)}" "${escapeCmd(this.piScript)}" ${PI_NO_ADDONS.join(" ")}`,
              "",
            ].join("\r\n")
          )
          return { command: file }
        }
        const file = path.join(context.dir, "Set up Ditto Code model.command")
        await this.writeCommand(
          file,
          `#!/bin/zsh\ncd ${quote(os.homedir())}\nPI_CODING_AGENT_DIR=${quote(context.agentDir)} DITTO_CODING_AGENT_DIR=${quote(context.agentDir)} ELECTRON_RUN_AS_NODE=1 ${quote(this.execPath)} ${quote(this.piScript)} ${PI_NO_ADDONS.join(" ")}\n`
        )
        return { command: file }
      }
      case "engines.status":
        return this.maintenance.status()
      case "engines.update":
        if (typeof args[0] !== "string")
          throw new Error("Unsupported coding engine.")
        return this.maintenance.update(args[0])
      case "engines.login": {
        const provider = args[0]
        if (!Object.hasOwn(LOGIN_ARGS, provider))
          throw new Error("Unsupported coding engine.")
        const binary = this.resolveBinary(provider)
        if (!binary) throw new Error("This coding engine is not installed.")
        // The engine's own sign-in runs in Terminal under its own credential
        // store; Ditto never sees or stores the provider credential.
        if (process.platform === "win32") {
          const escapeCmd = (v) => String(v).replaceAll("%", "%%")
          const file = path.join(context.dir, `Sign in to ${provider}.cmd`)
          await this.writeCommand(
            file,
            [
              "@echo off",
              "setlocal",
              `cd /d "${escapeCmd(os.homedir())}"`,
              [binary, ...LOGIN_ARGS[provider]]
                .map((part) => `"${escapeCmd(part)}"`)
                .join(" "),
              "",
            ].join("\r\n")
          )
          return { command: file }
        }
        const file = path.join(context.dir, `Sign in to ${provider}.command`)
        await this.writeCommand(
          file,
          `#!/bin/zsh\ncd ${quote(os.homedir())}\n${[binary, ...LOGIN_ARGS[provider]].map(quote).join(" ")}\n`
        )
        return { command: file }
      }
      case "terminal.open": {
        const [key, cols, rows] = args
        const opened = this.terminal.open(
          this.terminalKey(context, key),
          this.workspace(context),
          cols,
          rows
        )
        return { ...opened, key }
      }
      case "terminal.write":
        return this.terminal.write(this.terminalKey(context, args[0]), args[1])
      case "terminal.resize":
        return this.terminal.resize(
          this.terminalKey(context, args[0]),
          args[1],
          args[2]
        )
      case "terminal.close":
        return this.terminal.close(this.terminalKey(context, args[0]))
      case "browser.status":
        return context.browser?.status() ?? { visible: false, url: "" }
      case "browser.show": {
        const bounds = args[0]
        if (
          !bounds ||
          !["x", "y", "width", "height"].every((side) =>
            Number.isFinite(bounds[side])
          )
        )
          throw new Error("Place the browser panel first.")
        return this.browser(context).show(bounds)
      }
      case "browser.hide":
        context.browser?.hide()
        return true
      case "browser.navigate":
        return this.browser(context).navigate(args[0])
      case "browser.back":
      case "browser.forward":
      case "browser.reload":
        return this.browser(context)[method.slice(8)]()
      case "browser.snapshot":
        return this.browser(context).snapshot()
      case "omnisynth.status":
        return {
          ...(await this.omnisynth.status({ includeTools: false })),
          access: this.setting(context, "omnisynthAccess", false) === true,
          chatAccess:
            this.setting(context, "omnisynthChatAccess", false) === true,
          cloudConnected: Boolean(context.omnisynthRelay?.status().connected),
        }
      case "omnisynth.set-chat-access":
        if (typeof args[0] !== "boolean")
          throw new Error("Choose whether chat agents may use Strudel.")
        store.get().setSetting("omnisynthChatAccess", args[0])
        if (!args[0]) context.omnisynthRelay?.stop()
        this.emit({ scope: "omnisynth", type: "access", enabled: args[0] })
        return args[0]
      case "omnisynth.link":
        context.omnisynthRelay ||= new OmniSynthRelay({
          omnisynth: this.omnisynth,
          enabled: () =>
            !this.closing &&
            this.active === context &&
            this.setting(context, "omnisynthChatAccess", false) === true,
          onChange: (status) => {
            if (this.active === context)
              this.emit({ scope: "omnisynth", type: "relay", ...status })
          },
        })
        return context.omnisynthRelay.link(context.uid, args[0], args[1])
      case "omnisynth.set-access":
        if (typeof args[0] !== "boolean")
          throw new Error("Choose whether Ditto Code may use OmniSynth.")
        store.get().setSetting("omnisynthAccess", args[0])
        return args[0]
      case "omnisynth.launch":
        if (
          this.setting(context, "omnisynthAccess", false) !== true &&
          this.setting(context, "omnisynthChatAccess", false) !== true
        )
          throw new Error("Turn on OmniSynth access first.")
        return this.omnisynth.launch()
      case "obsidian.status": {
        this.localObsidian ||= new LocalObsidian()
        const customVaults = this.setting(context, "obsidianCustomVaults", [])
        const mode = this.setting(context, "obsidianMode", "auto")
        return {
          ...this.localObsidian.detect(),
          enabled: this.setting(context, "obsidianLocalAccess", false) === true,
          mode,
          vaults: this.localObsidian
            .listVaults(customVaults)
            .map(({ id, name, path: vPath, open, source }) => ({
              id,
              name,
              path: vPath,
              open,
              source,
            })),
          cloudConnected: Boolean(context.obsidianRelay?.status().connected),
        }
      }
      case "obsidian.set-enabled": {
        if (typeof args[0] !== "boolean")
          throw new Error(
            "Choose whether chat agents may access local Obsidian vaults."
          )
        store.get().setSetting("obsidianLocalAccess", args[0])
        if (
          args[1] === "auto" ||
          args[1] === "cli" ||
          args[1] === "filesystem"
        ) {
          store.get().setSetting("obsidianMode", args[1])
        }
        if (!args[0]) context.obsidianRelay?.stop()
        this.emit({ scope: "obsidian", type: "access", enabled: args[0] })
        return args[0]
      }
      case "obsidian.install-cli": {
        this.localObsidian ||= new LocalObsidian()
        const result = await this.localObsidian.installCli()
        this.emit({ scope: "obsidian", type: "cli", ...result })
        return result
      }
      case "obsidian.add-vault": {
        const folder = projectFolder(args[0])
        if (!folder) {
          throw new Error(
            "Choose an existing vault folder instead of your home or root directory."
          )
        }
        const existing = this.setting(context, "obsidianCustomVaults", [])
        if (!existing.some((v) => v.path === folder)) {
          if (existing.length >= MAX_ROOTS) {
            throw new Error(
              `You can add at most ${MAX_ROOTS} custom Obsidian vault folders.`
            )
          }
          const next = [
            ...existing,
            { id: randomUUID(), name: path.basename(folder), path: folder },
          ]
          store.get().setSetting("obsidianCustomVaults", next)
        }
        this.emit({ scope: "obsidian", type: "vaults" })
        return true
      }
      case "obsidian.remove-vault": {
        const vaultId = typeof args[0] === "string" ? args[0] : ""
        const existing = this.setting(context, "obsidianCustomVaults", [])
        const next = existing.filter((v) => v.id !== vaultId)
        store.get().setSetting("obsidianCustomVaults", next)
        this.emit({ scope: "obsidian", type: "vaults" })
        return true
      }
      case "obsidian.link": {
        this.localObsidian ||= new LocalObsidian()
        context.obsidianRelay ||= new ObsidianRelay({
          obsidian: this.localObsidian,
          enabled: () =>
            !this.closing &&
            this.active === context &&
            this.setting(context, "obsidianLocalAccess", false) === true,
          getConfig: () => ({
            customVaults: this.setting(context, "obsidianCustomVaults", []),
            mode: this.setting(context, "obsidianMode", "auto"),
          }),
          onChange: (status) => {
            if (this.active === context)
              this.emit({ scope: "obsidian", type: "relay", ...status })
          },
        })
        return context.obsidianRelay.link(context.uid, args[0], args[1])
      }
      case "localHarness.status": {
        const adapter = this.localHarness(context)
        const probeEndpoints = args[0]?.probeEndpoints !== false
        const status = await adapter.status({ probeEndpoints })
        return {
          ...status,
          remoteAccess:
            this.setting(context, "localHarnessRemoteAccess", false) === true,
          modelAccess:
            this.setting(context, "localHarnessModelAccess", false) === true,
          cloudConnected: Boolean(
            context.localHarnessRelay?.status().connected
          ),
        }
      }
      case "localHarness.set-enabled": {
        const patch = args[0] && typeof args[0] === "object" ? args[0] : {}
        if (
          patch.remoteAccess !== undefined &&
          typeof patch.remoteAccess !== "boolean"
        ) {
          throw new Error(
            "Choose whether remote agents may query the local harness."
          )
        }
        if (
          patch.modelAccess !== undefined &&
          typeof patch.modelAccess !== "boolean"
        ) {
          throw new Error("Choose whether remote agents may run local models.")
        }
        const adapter = this.localHarness(context)
        const configPatch = {}
        for (const key of [
          "embedder",
          "ollamaBaseUrl",
          "openaiCompatBaseUrl",
          "embedModel",
          "defaultModel",
        ]) {
          if (patch[key] !== undefined) configPatch[key] = patch[key]
        }
        if (Object.keys(configPatch).length > 0) {
          adapter.configure(configPatch)
          const existing = this.setting(context, "localHarnessConfig", {})
          const merged = {
            ...(existing && typeof existing === "object" ? existing : {}),
            ...configPatch,
          }
          store.get().setSetting("localHarnessConfig", merged)
          context.harness = null
        }
        if (patch.remoteAccess !== undefined) {
          store.get().setSetting("localHarnessRemoteAccess", patch.remoteAccess)
          if (!patch.remoteAccess) {
            context.localHarnessRelay?.stop()
          }
        }
        if (patch.modelAccess !== undefined) {
          store.get().setSetting("localHarnessModelAccess", patch.modelAccess)
        }
        this.syncChannelRelayLocalHarness()
        const remoteAccess =
          this.setting(context, "localHarnessRemoteAccess", false) === true
        const modelAccess =
          this.setting(context, "localHarnessModelAccess", false) === true
        this.emit({
          scope: "localHarness",
          type: "access",
          remoteAccess,
          modelAccess,
        })
        return { remoteAccess, modelAccess }
      }
      case "localHarness.search": {
        const req = args[0] && typeof args[0] === "object" ? args[0] : {}
        return this.localHarness(context).searchMemories(req)
      }
      case "localHarness.run": {
        const req = args[0] && typeof args[0] === "object" ? args[0] : {}
        return this.localHarness(context).runModel(req)
      }
      case "localHarness.link": {
        const adapter = this.localHarness(context)
        context.localHarnessRelay ||= new LocalHarnessRelay({
          localHarness: adapter,
          enabled: () =>
            !this.closing &&
            this.active === context &&
            this.setting(context, "localHarnessRemoteAccess", false) === true,
          getPolicy: () => ({
            memorySearch:
              this.setting(context, "localHarnessRemoteAccess", false) === true,
            modelRun:
              this.setting(context, "localHarnessRemoteAccess", false) ===
                true &&
              this.setting(context, "localHarnessModelAccess", false) === true,
          }),
          onChange: (status) => {
            if (this.active === context)
              this.emit({ scope: "localHarness", type: "relay", ...status })
          },
        })
        return context.localHarnessRelay.link(context.uid, args[0], args[1])
      }
      case "localChat.env":
        return {
          ...(await detectLocalEnvironment({
            harnessAvailable: Boolean(
              this.harnessBinding && fs.existsSync(this.harnessBinding)
            ),
          })),
          excerptEngines: this.excerptEngines(context),
        }
      case "localChat.history":
        return context.exists
          ? listLocalChatHistory(store.get(), args[0])
          : { sessions: [], activeSession: null, messages: [] }
      case "localChat.send": {
        const req = args[0] && typeof args[0] === "object" ? args[0] : {}
        const harness = await this.harness(context)
        if (this.closing || this.active !== context)
          throw new Error("This account is no longer active.")
        return this.localChat.send({
          accountKey: context.key,
          store: store.get(),
          harness,
          workspace: this.workspace(context),
          stateDir: path.join(context.dir, "provider-runtime"),
          sessionId: req.sessionId,
          prompt: req.prompt,
          engineId: req.engineId,
          trialSession: req.trialSession,
          mayIncludeExcerpts: () =>
            this.excerptEngines(context).includes(req.engineId),
        })
      }
      case "localChat.set-excerpts": {
        const { engineId, allowed } = args[0] ?? {}
        if (!excerptEngineLabel(engineId))
          throw new Error("This engine cannot be given excerpts.")
        const engines = this.excerptEngines(context)
        const others = engines.filter((id) => id !== engineId)
        const next = allowed === true ? [...others, engineId] : others
        if (next.length !== engines.length)
          store.get().setSetting("excerptEngines", next)
        return next
      }
      case "localChat.cancel":
        return this.localChat.cancel(args[0], context.key)
      case "localChat.save-memory": {
        const note = args[0] && typeof args[0] === "object" ? args[0] : {}
        const prompt = typeof note.prompt === "string" ? note.prompt.trim() : ""
        const response =
          typeof note.response === "string" ? note.response.trim() : ""
        if (!prompt || prompt.length > 8000 || response.length > 16000)
          throw new Error("Enter a valid memory note.")
        const engine = await this.harness(context)
        if (engine) {
          try {
            return await engine.saveMemory({
              userId: "local",
              sessionId:
                typeof note.sessionId === "string" ? note.sessionId : "notes",
              prompt: redact(prompt),
              response: redact(response || prompt),
              source: "desktop-local-note",
            })
          } catch {
            // Fall through to the local SQLite store so the note is not lost.
          }
        }
        const saved = store
          .get()
          .addDoc(
            "local-note",
            `note:${randomUUID()}`,
            0,
            "user",
            prompt.slice(0, 80),
            response ? `${prompt}\n\n${response}` : prompt,
            new Date().toISOString()
          )
        return { saved: Boolean(saved), fallback: true }
      }
      case "localModels.status":
        return this.localModelManager.getStatus()
      case "localModels.check-updates":
        return this.localModelManager.checkForUpdates(
          args[0] && typeof args[0] === "object" ? args[0] : {}
        )
      case "localModels.set-catalog-url":
        return this.localModelManager.setCatalogUrl(args[0])
      case "localModels.download":
        return this.localModelManager.downloadModel(
          args[0],
          args[1] && typeof args[1] === "object" ? args[1] : {}
        )
      case "localModels.cancel-download":
        return this.localModelManager.cancelDownload(args[0])
      case "localModels.activate":
        return this.localModelManager.activateModel(args[0], args[1] ?? null)
      case "localModels.rollback":
        return this.localModelManager.rollbackModel(args[0])
      case "localModels.delete":
        return this.localModelManager.deleteModel(args[0], args[1] ?? null)
      case "localModels.runtime-status":
        return this.localModelRuntime.status(
          args[0] && typeof args[0] === "object" ? args[0] : {}
        )
      case "localModels.runtime-start": {
        const opts = args[0] && typeof args[0] === "object" ? args[0] : {}
        let target = null
        if (typeof opts.modelId === "string" && opts.modelId.trim()) {
          await this.localModelManager.activateModel(opts.modelId.trim())
        }
        target = await this.localModelManager.getActiveModel("executor")
        if (!target) {
          const err = new Error(
            "Install a local 2B or 9B Sovereign model before starting the local runtime."
          )
          err.code = "sovereign_local_model_not_installed"
          throw err
        }
        return this.localModelRuntime.start({
          modelPath:
            target.manifest.format === "gguf"
              ? target.artifactPath
              : target.dir,
          modelId: target.modelId,
          manifest: target.manifest,
          engine: opts.engine || null,
          port: opts.port,
        })
      }
      case "localModels.runtime-stop":
        return this.localModelRuntime.stop()
      case "sovereignLocal.answer": {
        const req = args[0] && typeof args[0] === "object" ? args[0] : {}
        const rtStatus = await this.localModelRuntime.status({
          probe: true,
          externalBaseUrl: typeof req.baseUrl === "string" ? req.baseUrl : "",
        })
        const activeModel =
          await this.localModelManager.getActiveModel("executor")
        const baseUrl =
          (typeof req.baseUrl === "string" && req.baseUrl.trim()) ||
          rtStatus.baseUrl ||
          activeModel?.manifest?.runtime?.base_url ||
          ""
        const model =
          (typeof req.model === "string" && req.model.trim()) ||
          rtStatus.servedModel ||
          activeModel?.manifest?.runtime?.served_model ||
          activeModel?.modelId ||
          ""
        return this.sovereignExecutor(context).execute({
          ...req,
          baseUrl,
          model,
        })
      }
      case "sovereignLocal.cancel":
        return this.sovereignExecutor(context).cancel(args[0])
      case "sovereignLocal.retrieval-status":
        return this.localRetrieval.status()
      case "sovereignLocal.rank-passages":
        return this.localRetrieval.rankPassages(
          args[0] && typeof args[0] === "object" ? args[0] : {}
        )
      case "sovereignLocal.pack-context":
        return this.localRetrieval.packContext(
          args[0] && typeof args[0] === "object" ? args[0] : {}
        )
      case "t3.status":
        return this.t3.status()
      case "t3.threads":
        // Always scope to the account's main-process-validated workspace folder;
        // the renderer never picks arbitrary filesystem paths.
        return this.t3.listThreads({ project: this.workspace(context) })
      case "t3.start": {
        const req = args[0] && typeof args[0] === "object" ? args[0] : {}
        return this.t3.startThread({
          project: this.workspace(context),
          message: req.message,
          title: req.title,
          worktree: req.worktree,
          branch: req.branch,
        })
      }
      case "t3.send": {
        const req = args[0] && typeof args[0] === "object" ? args[0] : {}
        return this.t3.sendThread({
          project: this.workspace(context),
          threadId: req.threadId,
          message: req.message,
        })
      }
      case "t3.show": {
        const req = args[0] && typeof args[0] === "object" ? args[0] : {}
        return this.t3.showThread({
          project: this.workspace(context),
          threadId: req.threadId,
          messages: req.messages,
        })
      }
      default:
        throw new Error("Unsupported local operation.")
    }
  }
  terminalKey(context, key) {
    if (typeof key !== "string" || !/^[\w-]{1,80}$/.test(key))
      throw new Error("Invalid terminal conversation.")
    return `${context.key.slice(0, 12)}:${key}`
  }
  // Codex and Cursor chats are read only after the person adds them. Ones an
  // older version indexed stay, shown as removable, but no more are read.
  codingChats(context) {
    return this.setting(context, "indexCodingChats", false) === true
  }
  addCodingChats(context) {
    const removal = this.removals.get(context.key)
    if (removal) {
      // The last choice wins: a removal asked for after this one cancels it.
      const asked = context.removalsAsked
      return removal
        .catch(() => {})
        .then(() =>
          this.closing || context.removalsAsked !== asked
            ? {}
            : this.addCodingChats(context)
        )
    }
    context.store.setSetting("indexCodingChats", true)
    const running = this.scans.get(context.key)
    if (!running) return this.scan(context)
    // The running scan may have started without them.
    return running
      .catch(() => {})
      .then((result) => (this.closing ? result : this.scan(context)))
  }
  excerptEngines(context) {
    const saved = this.setting(context, "excerptEngines", [])
    return Array.isArray(saved)
      ? [...new Set(saved)].filter(excerptEngineLabel)
      : []
  }
  /** One removal at a time: asking again waits for the one under way. */
  removeCodingChats(context) {
    context.removalsAsked = (context.removalsAsked ?? 0) + 1
    const running = this.removals.get(context.key)
    if (running) return running
    if (this.scans.has(context.key))
      throw new Error("Wait for the scan to finish first.")
    const removal = context.store
      .removeCodingChats()
      .finally(() => this.removals.delete(context.key))
    this.removals.set(context.key, removal)
    return removal
  }
  scan(context) {
    const running = this.scans.get(context.key)
    if (running) return running
    const removal = this.removals.get(context.key)
    const scan = (async () => {
      if (removal) {
        // The index is being rewritten. Scan once that is over.
        await removal.catch(() => {})
        if (this.closing) return {}
      }
      const codingChats = this.codingChats(context)
      // A scan can outlive an account switch; only the active account hears it.
      const emit = (event) => {
        if (this.active === context) this.emit(event)
      }
      const progress = (message) =>
        emit({ scope: "memory", type: "progress", message })
      const result = await context.store.scan({
        roots: this.roots(context),
        ...(codingChats ? {} : { trajectoryRoots: [] }),
        progress,
      })
      // Coding chats are not copied into the memory engine: it cannot delete
      // them again, and the index above already finds them.
      emit({ scope: "memory", type: "done" })
      return { ...result, stats: context.store.stats() }
    })().finally(() => this.scans.delete(context.key))
    this.scans.set(context.key, scan)
    return scan
  }
  async runPiTask(context, question, sessionId) {
    if (this.task) throw new Error("Ditto Code is already working.")
    if (this.maintenance.active)
      throw new Error("Wait for the coding engine update to finish first.")
    if (!this.piScript || !fs.existsSync(this.piScript))
      throw new Error("Ditto Code is not included in this build.")
    const task = { context, child: null, cancelled: false, id: null }
    this.task = task
    try {
      const workspace = this.workspace(context)
      removeStaleTaskDirs(context.dir)
      const agentDir = piAgentDir(context.dir, { create: true })
      const model = await this.piModel({
        execPath: this.execPath,
        piScript: this.piScript,
        agentDir,
        prepare: true,
      })
      const check = () => {
        if (task.cancelled || this.closing)
          throw new Error("Local task stopped before starting.")
      }
      check()
      let browser = null
      try {
        browser = this.browser(context)
      } catch {
        browser = null
      }
      const started = await this.runPi({
        store: context.store,
        question,
        sessionId: sessionId ?? undefined,
        workspace,
        defaultWorkspace: defaultWorkspace(context.dir),
        agentDir,
        dataDir: context.dir,
        // Everything Ditto Desktop stores, for this account and every other.
        privateDirs: [this.privateRoot],
        execPath: this.execPath,
        piScript: this.piScript,
        model,
        harness: await this.harness(context),
        browser,
        omnisynth:
          this.setting(context, "omnisynthAccess", false) === true
            ? this.omnisynth
            : null,
        channelRuntime:
          typeof this.getChannelRuntime === "function"
            ? this.getChannelRuntime()
            : null,
        approveChannelAction: this.approveChannelAction,
        check,
        onBrowserOpen: () => this.emit({ scope: "browser", type: "open" }),
        onEvent: (event) => {
          if (this.active === context) this.emit({ scope: "pi", ...event })
        },
      })
      task.child = started.child
      task.id = started.id
      task.settled = started.result
        .catch(() => {})
        .finally(() => {
          if (this.task === task) this.task = null
        })
      if (task.cancelled) cancelLocalTask(task.child)
      return { id: started.id }
    } catch (error) {
      if (this.task === task) this.task = null
      throw error
    }
  }
  close() {
    if (this.closed) return this.closed
    this.closing = true
    for (const context of this.accounts.values()) {
      context.omnisynthRelay?.stop()
      context.obsidianRelay?.stop()
      context.localHarnessRelay?.stop()
    }
    if (this.task?.child) cancelLocalTask(this.task.child)
    this.terminal.closeAll()
    this.closed = Promise.allSettled([
      this.task?.settled,
      ...this.operations,
    ]).then(async () => {
      await this.localModelManager?.close?.()
      await this.localModelRuntime?.close?.()
      for (const context of this.accounts.values()) {
        context.browser?.close?.()
        await context.sovereignExecutor?.close?.()
        await context.localHarnessAdapter?.close?.()
        const harness = await context.harness
        await harness?.close?.()
        context.opened?.close()
      }
    })
    return this.closed
  }
}

module.exports = { CapabilityRuntime, accountKey }
