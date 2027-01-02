"use strict"

const { spawn, spawnSync } = require("node:child_process")
const { randomUUID } = require("node:crypto")
const fs = require("node:fs")
const path = require("node:path")
const { assertLoopbackUrl } = require("./local-harness.cjs")
const { assertSafeArgument } = require("./local-model-manifest.cjs")

const DEFAULT_HOST = "127.0.0.1"
const DEFAULT_PORT = 8781
const DEFAULT_PROBE_TIMEOUT_MS = 2_000
const DEFAULT_STARTUP_TIMEOUT_MS = 30_000
const DEFAULT_MAX_CONTEXT_CAP = 131_072
const HEALTH_POLL_INTERVAL_MS = 300

const ENGINE_CANDIDATES = Object.freeze([
  { id: "vllm-mlx", command: "vllm-mlx", platforms: ["darwin"] },
  { id: "mlx_vlm.server", command: "mlx_vlm.server", platforms: ["darwin"] },
  { id: "mlx_lm.server", command: "mlx_lm.server", platforms: ["darwin"] },
  { id: "llama-server", command: "llama-server", platforms: ["darwin", "linux", "win32"] },
  { id: "ollama", command: "ollama", platforms: ["darwin", "linux", "win32"] },
])

/**
 * Ensures local MLX Qwen3.5 executor model directories have
 * `"tool_parser_type": "qwen3_coder"` in `tokenizer_config.json`.
 * Works around mlx-lm 0.32.2's `_infer_tool_parser` newline check when
 * `chat_template.jinja` emits `<tool_call><function=` inline.
 */
function ensureTokenizerToolParserConfig(modelPath, toolCallParser = "qwen3_coder") {
  if (!modelPath || !toolCallParser) return { patched: false }
  const lstat = (target) => fs.lstatSync(target, { throwIfNoEntry: false })
  const dirStat = lstat(modelPath)
  const configPath = path.join(modelPath, "tokenizer_config.json")
  const configStat = dirStat && lstat(configPath)
  // The file is rewritten below, so a link could change one outside the model.
  if (dirStat?.isSymbolicLink() || configStat?.isSymbolicLink()) {
    throw new Error("The local model folder must not contain a linked tokenizer_config.json.")
  }
  if (!dirStat?.isDirectory() || !configStat?.isFile()) return { patched: false }
  const parsed = JSON.parse(fs.readFileSync(configPath, "utf8"))
  if (parsed.tool_parser_type === toolCallParser) {
    return { patched: false, alreadySet: true }
  }
  parsed.tool_parser_type = toolCallParser
  // Replaced rather than written in place, so nothing is written through a link.
  const tmpPath = `${configPath}.${randomUUID()}.tmp`
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(parsed, null, 2)}\n`, { flag: "wx" })
    fs.renameSync(tmpPath, configPath)
  } finally {
    fs.rmSync(tmpPath, { force: true })
  }
  return { patched: true, configPath }
}

/** The model's path, which must really lie in the local models folder. */
function assertInsideModelsRoot(modelsRoot, modelPath) {
  let rel = ""
  try {
    rel = path.relative(fs.realpathSync(modelsRoot), fs.realpathSync(modelPath))
  } catch {
    // Missing: refused below.
  }
  if (!rel || rel.split(path.sep)[0] === ".." || path.isAbsolute(rel)) {
    throw new Error("The local model is missing from the local models folder.")
  }
}

function whichCommand(cmd, env = process.env) {
  if (!cmd || typeof cmd !== "string") return null
  if (path.isAbsolute(cmd)) {
    return fs.existsSync(cmd) ? cmd : null
  }
  const checker = process.platform === "win32" ? "where" : "which"
  try {
    const res = spawnSync(checker, [cmd], {
      env,
      encoding: "utf8",
      timeout: 2000,
      stdio: ["ignore", "pipe", "ignore"],
    })
    if (res.status === 0 && res.stdout) {
      const first = res.stdout.trim().split(/\r?\n/)[0]?.trim()
      return first || null
    }
  } catch {
    return null
  }
  return null
}

function buildEngineLaunchSpec({
  engine,
  binaryPath,
  modelPath,
  servedModel,
  host = DEFAULT_HOST,
  port = DEFAULT_PORT,
  contextWindow = DEFAULT_MAX_CONTEXT_CAP,
  toolCallParser = "qwen3_coder",
}) {
  const wholeNumber = (value, max, fallback) => {
    const number = Math.trunc(Number(value))
    return number >= 1 && number <= max ? number : fallback
  }
  const safePort = String(wholeNumber(port, 65_535, DEFAULT_PORT))
  const safeHost = host === "localhost" || host === "::1" ? host : DEFAULT_HOST
  const chatTemplateArgs = JSON.stringify({ enable_thinking: false })
  if (engine !== "ollama") assertSafeArgument(modelPath, "model path")
  const servedName = servedModel || path.basename(String(modelPath || ""))
  if (servedName) assertSafeArgument(servedName, "served model")
  if (toolCallParser) assertSafeArgument(toolCallParser, "tool call parser")

  switch (engine) {
    case "vllm-mlx":
      return {
        command: binaryPath || "vllm-mlx",
        args: [
          "serve",
          modelPath,
          "--host",
          safeHost,
          "--port",
          safePort,
          "--served-model-name",
          servedName,
          "--enable-auto-tool-choice",
          "--tool-call-parser",
          toolCallParser || "qwen3_coder",
          "--chat-template-args",
          chatTemplateArgs,
          "--max-model-len",
          String(wholeNumber(contextWindow, DEFAULT_MAX_CONTEXT_CAP, DEFAULT_MAX_CONTEXT_CAP)),
        ],
        baseUrl: `http://${safeHost}:${safePort}/v1`,
      }
    case "mlx_vlm.server":
      return {
        command: binaryPath || "mlx_vlm.server",
        args: [
          "--host",
          safeHost,
          "--port",
          safePort,
          "--model",
          modelPath,
        ],
        baseUrl: `http://${safeHost}:${safePort}/v1`,
      }
    case "mlx_lm.server":
      return {
        command: binaryPath || "mlx_lm.server",
        args: [
          "--model",
          modelPath,
          "--host",
          safeHost,
          "--port",
          safePort,
          "--chat-template-args",
          chatTemplateArgs,
        ],
        baseUrl: `http://${safeHost}:${safePort}/v1`,
      }
    case "llama-server":
      return {
        command: binaryPath || "llama-server",
        args: [
          "--model",
          modelPath,
          "--host",
          safeHost,
          "--port",
          safePort,
          "--ctx-size",
          String(wholeNumber(contextWindow, DEFAULT_MAX_CONTEXT_CAP, DEFAULT_MAX_CONTEXT_CAP)),
          "--jinja",
          "--chat-template-kwargs",
          chatTemplateArgs,
        ],
        baseUrl: `http://${safeHost}:${safePort}/v1`,
      }
    case "ollama": {
      const trimmed = typeof modelPath === "string" ? modelPath.trim() : ""
      if (trimmed) {
        let isExistingFile = false
        try {
          isExistingFile = fs.existsSync(trimmed) && fs.statSync(trimmed).isFile()
        } catch {
          isExistingFile = false
        }
        if (/\.gguf$/i.test(trimmed) || isExistingFile) {
          throw new Error(
            "Ollama cannot directly serve raw downloaded model files; install llama-server for GGUF artifacts."
          )
        }
      }
      return {
        command: binaryPath || "ollama",
        args: ["serve"],
        baseUrl: `http://${safeHost}:${safePort}/v1`,
        env: {
          OLLAMA_HOST: `${safeHost}:${safePort}`,
        },
      }
    }
    default:
      throw new Error(`Unsupported local model runtime engine "${String(engine)}".`)
  }
}

async function probeLoopbackRuntime(baseUrl, fetchImpl = globalThis.fetch, timeoutMs = DEFAULT_PROBE_TIMEOUT_MS) {
  const safeBase = assertLoopbackUrl(baseUrl, "Local runtime base URL")
  if (typeof fetchImpl !== "function") {
    return { reachable: false, healthy: false, baseUrl: safeBase, models: [], maxModelLen: null }
  }
  const rootUrl = safeBase.replace(/\/v1$/, "")
  const modelsUrl = safeBase.endsWith("/v1") ? `${safeBase}/models` : `${safeBase}/v1/models`

  let healthy = false
  try {
    const healthRes = await fetchImpl(`${rootUrl}/health`, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    })
    healthy = healthRes.ok
  } catch {
    healthy = false
  }

  try {
    const modelsRes = await fetchImpl(modelsUrl, {
      method: "GET",
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    })
    if (!modelsRes.ok) {
      return {
        reachable: healthy,
        healthy,
        baseUrl: safeBase,
        models: [],
        maxModelLen: null,
      }
    }
    const payload = await modelsRes.json().catch(() => null)
    const rawList = Array.isArray(payload?.data)
      ? payload.data
      : Array.isArray(payload?.models)
        ? payload.models
        : []
    const models = rawList
      .map((item) => {
        const id =
          typeof item?.id === "string"
            ? item.id.trim()
            : typeof item?.name === "string"
              ? item.name.trim()
              : ""
        const rawLen = Number(
          item?.max_model_len ??
            item?.context_length ??
            item?.max_context_length ??
            item?.meta?.n_ctx_train ??
            0
        )
        const maxModelLen =
          Number.isFinite(rawLen) && rawLen > 0
            ? Math.min(DEFAULT_MAX_CONTEXT_CAP, Math.trunc(rawLen))
            : null
        return id ? { id, maxModelLen } : null
      })
      .filter(Boolean)

    const maxModelLen =
      models.find((m) => m.maxModelLen !== null)?.maxModelLen ?? null
    return {
      reachable: true,
      healthy: healthy || models.length > 0,
      baseUrl: safeBase,
      models,
      maxModelLen,
    }
  } catch {
    return {
      reachable: healthy,
      healthy,
      baseUrl: safeBase,
      models: [],
      maxModelLen: null,
    }
  }
}

/**
 * Managed loopback OpenAI-compatible runtime supervisor.
 *
 * Detects installed engines (`vllm-mlx`, `mlx_lm.server`, `llama-server`, `ollama`),
 * launches the selected model on 127.0.0.1 with `--chat-template-args '{"enable_thinking": false}'`
 * and `qwen3_coder` tool parsing, probes `/health` and `/v1/models`, and shuts down
 * cleanly on Electron `before-quit`.
 */
class LocalModelRuntimeSupervisor {
  constructor({
    spawnImpl = spawn,
    whichImpl = whichCommand,
    fetchImpl = globalThis.fetch,
    emit = () => {},
    platform = process.platform,
    defaultPort = DEFAULT_PORT,
    startupTimeoutMs = DEFAULT_STARTUP_TIMEOUT_MS,
    modelsRoot = null,
  } = {}) {
    this.modelsRoot = modelsRoot
    this.spawnImpl = spawnImpl
    this.whichImpl = whichImpl
    this.fetchImpl = fetchImpl
    this.emit = typeof emit === "function" ? emit : () => {}
    this.platform = platform
    this.defaultPort = defaultPort
    this.startupTimeoutMs = startupTimeoutMs

    this._child = null
    this._stopPromise = null
    this._state = {
      status: "stopped", // stopped | starting | running | error
      managed: false,
      engine: null,
      baseUrl: `http://${DEFAULT_HOST}:${defaultPort}/v1`,
      modelId: null,
      servedModel: null,
      pid: null,
      maxModelLen: null,
      lastError: null,
      stderrTail: [],
    }
  }

  detectEngines() {
    const engines = []
    for (const candidate of ENGINE_CANDIDATES) {
      if (!candidate.platforms.includes(this.platform)) continue
      const bin = this.whichImpl(candidate.command)
      engines.push({
        id: candidate.id,
        command: candidate.command,
        available: Boolean(bin),
        binaryPath: bin,
      })
    }
    return engines
  }

  pickEngineForManifest(manifest, preferredEngine = null) {
    const detected = this.detectEngines()
    const available = detected.filter((e) => e.available)
    const format = manifest?.format || null
    const formatAllowed =
      format === "mlx"
        ? new Set(["vllm-mlx", "mlx_vlm.server", "mlx_lm.server"])
        : format === "gguf"
          ? new Set(["llama-server"])
          : format === "ollama"
            ? new Set(["ollama"])
            : null

    const manifestEngines = Array.isArray(manifest?.runtime?.engines)
      ? manifest.runtime.engines.filter((e) => typeof e === "string" && e.trim())
      : []
    const manifestAllowSet =
      manifestEngines.length > 0
        ? new Set([
            ...manifestEngines,
            ...(manifest?.runtime?.engine ? [manifest.runtime.engine] : []),
          ])
        : null

    const allowedAvailable = available.filter((e) => {
      if (formatAllowed && !formatAllowed.has(e.id)) return false
      if (manifestAllowSet && !manifestAllowSet.has(e.id)) return false
      return true
    })

    const wantedOrder = []
    if (preferredEngine) {
      if (
        (!formatAllowed || formatAllowed.has(preferredEngine)) &&
        (!manifestAllowSet || manifestAllowSet.has(preferredEngine))
      ) {
        wantedOrder.push(preferredEngine)
      }
    }
    if (manifest?.runtime?.engine) wantedOrder.push(manifest.runtime.engine)
    if (manifestEngines.length > 0) wantedOrder.push(...manifestEngines)

    if (format === "mlx") {
      if (manifest?.runtime?.supports_vision) {
        wantedOrder.push("vllm-mlx", "mlx_vlm.server", "mlx_lm.server")
      } else {
        wantedOrder.push("vllm-mlx", "mlx_lm.server", "mlx_vlm.server")
      }
    } else if (format === "gguf") {
      // Raw downloaded GGUF files require llama-server; never fall back to Ollama.
      wantedOrder.push("llama-server")
    } else if (format === "ollama") {
      wantedOrder.push("ollama")
    } else {
      wantedOrder.push("vllm-mlx", "mlx_lm.server", "llama-server", "ollama")
    }

    for (const id of wantedOrder) {
      const found = allowedAvailable.find((e) => e.id === id)
      if (found) return found
    }
    // Never fall back outside the manifest's declared format or engine allow-list.
    if (manifestAllowSet || formatAllowed) {
      return null
    }
    return allowedAvailable[0] || null
  }

  async status({ probe = true, externalBaseUrl = "" } = {}) {
    const engines = this.detectEngines()
    const targetUrl = externalBaseUrl
      ? assertLoopbackUrl(externalBaseUrl, "External local runtime URL")
      : this._state.baseUrl

    let probeResult = {
      reachable: false,
      healthy: false,
      baseUrl: targetUrl,
      models: [],
      maxModelLen: null,
    }
    if (probe && targetUrl) {
      probeResult = await probeLoopbackRuntime(targetUrl, this.fetchImpl)
    }

    const running =
      (this._child !== null && this._state.status === "running") ||
      probeResult.healthy

    return {
      status: running
        ? "running"
        : this._state.status === "starting"
          ? "starting"
          : this._state.status === "error"
            ? "error"
            : "stopped",
      managed: Boolean(this._child),
      engine: this._state.engine,
      baseUrl: probeResult.baseUrl || this._state.baseUrl,
      modelId: this._state.modelId,
      servedModel:
        this._state.servedModel || probeResult.models[0]?.id || null,
      pid: this._state.pid,
      healthy: probeResult.healthy,
      reachable: probeResult.reachable,
      models: probeResult.models,
      maxModelLen: probeResult.maxModelLen || this._state.maxModelLen,
      lastError: this._state.lastError,
      availableEngines: engines,
    }
  }

  async start({
    modelPath,
    modelId = null,
    manifest = null,
    engine = null,
    port = this.defaultPort,
    waitReady = true,
  } = {}) {
    if (this._stopPromise) {
      await this._stopPromise
    }
    if (this._child) {
      await this.stop()
    }
    const picked = this.pickEngineForManifest(manifest, engine)
    if (!picked) {
      const err =
        "No supported local model runtime found (install vllm-mlx, mlx_lm, llama-server, or ollama)."
      this._state = {
        ...this._state,
        status: "error",
        lastError: err,
      }
      throw new Error(err)
    }

    const resolvedModelPath =
      modelPath ||
      manifest?.runtime?.artifact_path ||
      manifest?.hf_repo ||
      ""
    if (!resolvedModelPath && picked.id !== "ollama") {
      throw new Error("A downloaded local model path is required to start the runtime.")
    }
    if (this.modelsRoot && picked.id !== "ollama") {
      assertInsideModelsRoot(this.modelsRoot, resolvedModelPath)
    }

    const toolCallParser =
      manifest?.runtime?.tool_parser_type ||
      manifest?.runtime?.tool_call_parser ||
      "qwen3_coder"
    if (
      picked.id === "mlx_lm.server" ||
      picked.id === "vllm-mlx" ||
      picked.id === "mlx_vlm.server"
    ) {
      ensureTokenizerToolParserConfig(resolvedModelPath, toolCallParser)
    }

    const servedModel =
      manifest?.runtime?.served_model || modelId || path.basename(resolvedModelPath)
    const spec = buildEngineLaunchSpec({
      engine: picked.id,
      binaryPath: picked.binaryPath,
      modelPath: resolvedModelPath,
      servedModel,
      host: DEFAULT_HOST,
      port,
      contextWindow: manifest?.context_window || DEFAULT_MAX_CONTEXT_CAP,
      toolCallParser,
    })

    this._state = {
      status: "starting",
      managed: true,
      engine: picked.id,
      baseUrl: spec.baseUrl,
      modelId: modelId || manifest?.model_id || null,
      servedModel,
      pid: null,
      maxModelLen: manifest?.context_window || null,
      lastError: null,
      stderrTail: [],
    }
    this.emit({
      scope: "local-models",
      type: "runtime-status",
      ...this._state,
    })

    const child = this.spawnImpl(spec.command, spec.args, {
      env: { ...process.env, ...(spec.env || {}) },
      stdio: ["ignore", "pipe", "pipe"],
    })
    this._child = child
    this._state.pid = child.pid ?? null

    const recordStderr = (chunk) => {
      if (this._child !== child) return
      const lines = String(chunk || "")
        .split(/\r?\n/)
        .map((s) => s.trim())
        .filter(Boolean)
      if (!lines.length) return
      this._state.stderrTail = [...this._state.stderrTail, ...lines].slice(-20)
    }
    child.stderr?.on?.("data", recordStderr)
    child.stdout?.on?.("data", () => {})

    child.on("error", (err) => {
      if (this._child !== child) return
      this._child = null
      this._state.status = "error"
      this._state.managed = false
      this._state.pid = null
      this._state.lastError = String(err?.message || "Failed to start local runtime.")
      this.emit({
        scope: "local-models",
        type: "runtime-status",
        ...this._state,
      })
    })

    child.on("exit", (code, signal) => {
      if (this._child !== child) return
      this._child = null
      const expected = this._state.status === "stopped"
      this._state.managed = false
      this._state.pid = null
      if (!expected) {
        this._state.status = code === 0 ? "stopped" : "error"
        if (code !== 0) {
          this._state.lastError = `Local runtime exited (${code ?? signal ?? "unknown"}).`
        }
      }
      this.emit({
        scope: "local-models",
        type: "runtime-status",
        ...this._state,
      })
    })

    if (!waitReady) {
      return this.status({ probe: false })
    }

    const deadline = Date.now() + this.startupTimeoutMs
    while (Date.now() < deadline) {
      if (this._child !== child) {
        throw new Error(
          this._state.lastError ||
            "Local model runtime exited before becoming healthy."
        )
      }
      const probe = await probeLoopbackRuntime(spec.baseUrl, this.fetchImpl, 1000)
      if (probe.healthy) {
        // For Ollama manifests (pre-registered Ollama tags), fail closed if
        // the requested servedModel is not actually loaded/registered in Ollama.
        if (picked.id === "ollama" && servedModel) {
          const hasModel = probe.models.some(
            (m) => m.id === servedModel || m.id === `${servedModel}:latest`
          )
          if (!hasModel) {
            await this.stop()
            const msg = `Selected Ollama model "${servedModel}" is not registered in Ollama.`
            this._state.status = "error"
            this._state.lastError = msg
            this.emit({
              scope: "local-models",
              type: "runtime-status",
              ...this._state,
            })
            throw new Error(msg)
          }
        }
        // For vLLM-MLX servers, verify the requested servedModel is actually exposed.
        if (picked.id === "vllm-mlx" && servedModel) {
          const hasModel = probe.models.some((m) => m.id === servedModel)
          if (!hasModel) {
            await this.stop()
            const msg = `Selected vLLM model "${servedModel}" is not exposed by the vLLM server.`
            this._state.status = "error"
            this._state.lastError = msg
            this.emit({
              scope: "local-models",
              type: "runtime-status",
              ...this._state,
            })
            throw new Error(msg)
          }
        }
        this._state.status = "running"
        if (probe.maxModelLen) {
          this._state.maxModelLen = probe.maxModelLen
        }
        this.emit({
          scope: "local-models",
          type: "runtime-status",
          ...this._state,
        })
        return this.status({ probe: true })
      }
      await new Promise((resolve) => setTimeout(resolve, HEALTH_POLL_INTERVAL_MS))
    }

    await this.stop()
    this._state.status = "error"
    this._state.lastError = "Timed out waiting for local model runtime to become healthy."
    this.emit({
      scope: "local-models",
      type: "runtime-status",
      ...this._state,
    })
    throw new Error(this._state.lastError)
  }

  async stop() {
    if (this._stopPromise) {
      return this._stopPromise
    }
    const child = this._child
    this._child = null
    this._state.status = "stopped"
    this._state.managed = false
    this._state.pid = null
    if (!child) {
      this.emit({
        scope: "local-models",
        type: "runtime-status",
        ...this._state,
      })
      return { stopped: true }
    }
    const stopPromise = new Promise((resolve) => {
      let settled = false
      const done = () => {
        if (settled) return
        settled = true
        clearTimeout(killTimer)
        resolve()
      }
      const killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL")
        } catch {
          // ignore
        }
        done()
      }, 3000)
      if (typeof killTimer.unref === "function") killTimer.unref()
      child.once("exit", done)
      try {
        child.kill("SIGTERM")
      } catch {
        done()
      }
    })
      .then(() => {
        this.emit({
          scope: "local-models",
          type: "runtime-status",
          ...this._state,
        })
        return { stopped: true }
      })
      .finally(() => {
        if (this._stopPromise === stopPromise) {
          this._stopPromise = null
        }
      })
    this._stopPromise = stopPromise
    return stopPromise
  }

  async close() {
    await this.stop()
  }
}

module.exports = {
  LocalModelRuntimeSupervisor,
  buildEngineLaunchSpec,
  ensureTokenizerToolParserConfig,
  probeLoopbackRuntime,
  ENGINE_CANDIDATES,
  DEFAULT_PORT,
  DEFAULT_MAX_CONTEXT_CAP,
}
