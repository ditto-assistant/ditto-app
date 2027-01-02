"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const fsp = require("node:fs/promises")
const os = require("node:os")
const path = require("node:path")
const { EventEmitter, once } = require("node:events")
const { createServer } = require("node:http")

const {
  LocalModelRuntimeSupervisor,
  buildEngineLaunchSpec,
  ensureTokenizerToolParserConfig,
  probeLoopbackRuntime,
} = require("../src/local-model-runtime.cjs")
const { LocalRetrievalProvider } = require("../src/local-retrieval.cjs")

test("buildEngineLaunchSpec configures enable_thinking=false and qwen3_coder across MLX and GGUF engines", () => {
  const vllm = buildEngineLaunchSpec({
    engine: "vllm-mlx",
    modelPath: "/models/qwen35-9b",
    servedModel: "ditto-9b",
    port: 8781,
    contextWindow: 131072,
  })
  assert.ok(vllm.args.includes("--tool-call-parser"))
  assert.ok(vllm.args.includes("qwen3_coder"))
  assert.ok(vllm.args.includes("--chat-template-args"))
  assert.ok(vllm.args.includes('{"enable_thinking":false}'))
  assert.equal(vllm.baseUrl, "http://127.0.0.1:8781/v1")

  const mlxLm = buildEngineLaunchSpec({
    engine: "mlx_lm.server",
    modelPath: "/models/qwen35-2b",
    port: 8782,
  })
  assert.ok(mlxLm.args.includes("--chat-template-args"))
  assert.ok(mlxLm.args.includes('{"enable_thinking":false}'))

  const mlxVlm = buildEngineLaunchSpec({
    engine: "mlx_vlm.server",
    modelPath: "/models/qwen35-9b-vlm",
    port: 8783,
  })
  assert.equal(mlxVlm.command, "mlx_vlm.server")
  assert.ok(mlxVlm.args.includes("/models/qwen35-9b-vlm"))

  const llama = buildEngineLaunchSpec({
    engine: "llama-server",
    modelPath: "/models/qwen35-2b.gguf",
    port: 8784,
    contextWindow: 65536,
  })
  assert.ok(llama.args.includes("--jinja"))
  assert.ok(llama.args.includes("--chat-template-kwargs"))
  assert.ok(llama.args.includes('{"enable_thinking":false}'))
})

test("ensureTokenizerToolParserConfig patches tokenizer_config.json with tool_parser_type qwen3_coder", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-tok-patch-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const tokPath = path.join(dir, "tokenizer_config.json")
  await fsp.writeFile(tokPath, JSON.stringify({ bos_token: "<|im_start|>" }), "utf8")

  const first = ensureTokenizerToolParserConfig(dir, "qwen3_coder")
  assert.equal(first.patched, true)
  const parsed = JSON.parse(await fsp.readFile(tokPath, "utf8"))
  assert.equal(parsed.tool_parser_type, "qwen3_coder")

  // Second call is an idempotent no-op.
  const second = ensureTokenizerToolParserConfig(dir, "qwen3_coder")
  assert.equal(second.patched, false)
  assert.equal(second.alreadySet, true)

  // Corrupt tokenizer_config.json propagates error instead of silently returning patched: false.
  await fsp.writeFile(tokPath, "{not-valid-json", "utf8")
  assert.throws(() => ensureTokenizerToolParserConfig(dir, "qwen3_coder"))
})

test("LocalModelRuntimeSupervisor excludes Ollama for raw GGUF files, enforces engines allow-list, validates Ollama model presence, and ignores stale child events", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-rt-ollama-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const ggufPath = path.join(dir, "model.gguf")
  await fsp.writeFile(ggufPath, Buffer.from("GGUF-test"))

  // 1. Raw GGUF manifests MUST NOT select Ollama when llama-server is unavailable
  //    (even if Ollama is listed in engines or requested as preferredEngine).
  const onlyOllama = new LocalModelRuntimeSupervisor({
    platform: "linux",
    whichImpl: (cmd) => (cmd === "ollama" ? "/usr/bin/ollama" : null),
  })
  assert.equal(
    onlyOllama.pickEngineForManifest({
      format: "gguf",
      runtime: { engine: "llama-server" },
    }),
    null
  )
  assert.equal(
    onlyOllama.pickEngineForManifest(
      {
        format: "gguf",
        runtime: { engines: ["llama-server", "ollama"] },
      },
      "ollama"
    ),
    null
  )
  const rawBinPath = path.join(dir, "artifact.bin")
  await fsp.writeFile(rawBinPath, Buffer.from("RAW-MODEL"))
  const existingModelDir = path.join(dir, "installed-ollama-rev")
  await fsp.mkdir(existingModelDir, { recursive: true })

  // Existing model directory passed by localModels.runtime-start is accepted for Ollama;
  // raw .gguf paths and existing file paths continue to be rejected.
  const ollamaDirSpec = buildEngineLaunchSpec({
    engine: "ollama",
    modelPath: existingModelDir,
    servedModel: "ditto-2b",
    port: 8781,
  })
  assert.equal(ollamaDirSpec.command, "ollama")
  assert.equal(ollamaDirSpec.env.OLLAMA_HOST, "127.0.0.1:8781")

  assert.throws(
    () =>
      buildEngineLaunchSpec({
        engine: "ollama",
        modelPath: ggufPath,
        servedModel: "ditto-2b",
        port: 8781,
      }),
    /cannot directly serve raw downloaded model files/i
  )
  assert.throws(
    () =>
      buildEngineLaunchSpec({
        engine: "ollama",
        modelPath: rawBinPath,
        servedModel: "ditto-2b",
        port: 8781,
      }),
    /cannot directly serve raw downloaded model files/i
  )

  // Manifest engines allow-list rejects unlisted engines even if available.
  const mlxOnly = new LocalModelRuntimeSupervisor({
    platform: "darwin",
    whichImpl: (cmd) => (cmd === "llama-server" ? "/usr/bin/llama-server" : null),
  })
  assert.equal(
    mlxOnly.pickEngineForManifest({
      format: "mlx",
      runtime: { engines: ["vllm-mlx", "mlx_lm.server"] },
    }),
    null
  )

  // 2. For native `format: "ollama"` manifests, honor OLLAMA_HOST port and verify
  //    the selected servedModel is registered in /v1/models (failing closed if absent).
  let availableModels = [{ id: "ditto-2b:latest" }]
  const server = createServer((req, res) => {
    if (req.url === "/health" || req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ status: "ok", data: availableModels }))
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const port = server.address().port
  let lastSpawnEnv = null
  const children = []
  const fakeSpawn = (_cmd, _args, opts) => {
    lastSpawnEnv = opts?.env || {}
    const child = new EventEmitter()
    child.pid = 1000 + children.length
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {
      setImmediate(() => child.emit("exit", 0, "SIGTERM"))
      return true
    }
    children.push(child)
    return child
  }

  const supervisor = new LocalModelRuntimeSupervisor({
    platform: "linux",
    port,
    spawnImpl: fakeSpawn,
    whichImpl: (cmd) => (cmd === "ollama" ? "/usr/bin/ollama" : null),
  })

  const started = await supervisor.start({
    port,
    modelId: "ditto-2b",
    manifest: {
      format: "ollama",
      context_window: 32768,
      runtime: { engines: ["ollama"], served_model: "ditto-2b" },
    },
  })
  assert.equal(started.status, "running")
  assert.equal(lastSpawnEnv.OLLAMA_HOST, `127.0.0.1:${port}`)

  // 3. Stale child error/exit events must NEVER clobber replacement supervisor state.
  const firstChild = children[0]
  await supervisor.start({
    port,
    modelId: "ditto-2b",
    manifest: {
      format: "ollama",
      context_window: 32768,
      runtime: { engines: ["ollama"], served_model: "ditto-2b" },
    },
  })
  const secondPid = supervisor._state.pid
  firstChild.emit("error", new Error("stale boom"))
  firstChild.emit("exit", 1, null)
  assert.equal(supervisor._state.status, "running")
  assert.equal(supervisor._state.pid, secondPid)
  assert.equal(supervisor._state.lastError, null)

  // 4. Fail closed if the requested Ollama model is not registered.
  availableModels = [{ id: "other-model:latest" }]
  await assert.rejects(
    () =>
      supervisor.start({
        port,
        modelId: "ditto-2b",
        manifest: {
          format: "ollama",
          runtime: { engines: ["ollama"], served_model: "ditto-2b" },
        },
      }),
    /not registered in Ollama/
  )
  assert.equal(supervisor._state.status, "error")

  // 5. Failed tokenizer_config.json patch prevents MLX runtime from spawning.
  const brokenMlxDir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-broken-mlx-"))
  t.after(() => fs.rmSync(brokenMlxDir, { recursive: true, force: true }))
  await fsp.writeFile(path.join(brokenMlxDir, "tokenizer_config.json"), "{broken", "utf8")
  let spawnedBroken = false
  const brokenSup = new LocalModelRuntimeSupervisor({
    platform: "darwin",
    spawnImpl: () => {
      spawnedBroken = true
      return new EventEmitter()
    },
    whichImpl: (cmd) => (cmd === "mlx_lm.server" ? "/usr/local/bin/mlx_lm.server" : null),
  })
  await assert.rejects(() =>
    brokenSup.start({
      modelPath: brokenMlxDir,
      manifest: { format: "mlx", runtime: { engines: ["mlx_lm.server"] } },
    })
  )
  assert.equal(spawnedBroken, false)
})

test("LocalModelRuntimeSupervisor probes /health + /v1/models max_model_len and manages start/stop cleanly", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-rt-sup-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  await fsp.writeFile(
    path.join(dir, "tokenizer_config.json"),
    JSON.stringify({}),
    "utf8"
  )

  const server = createServer((req, res) => {
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ status: "ok" }))
      return
    }
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          data: [
            {
              id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
              max_model_len: 131072,
            },
          ],
        })
      )
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const port = server.address().port
  const probe = await probeLoopbackRuntime(`http://127.0.0.1:${port}/v1`)
  assert.equal(probe.healthy, true)
  assert.equal(probe.maxModelLen, 131072)

  let spawnedSpec = null
  let killedSignals = []
  const fakeSpawn = (cmd, args) => {
    spawnedSpec = { cmd, args }
    const child = new EventEmitter()
    child.pid = 424242
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = (sig) => {
      killedSignals.push(sig)
      setImmediate(() => child.emit("exit", 0, sig))
      return true
    }
    return child
  }

  const supervisor = new LocalModelRuntimeSupervisor({
    platform: "darwin",
    port,
    spawnImpl: fakeSpawn,
    whichImpl: (cmd) => (cmd === "mlx_lm.server" ? "/usr/local/bin/mlx_lm.server" : null),
  })

  const started = await supervisor.start({
    port,
    modelPath: dir,
    modelId: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
    manifest: {
      model_id: "ditto/qwen35-9b-codemode-executor:v6.5-fp8",
      format: "mlx",
      context_window: 131072,
      runtime: {
        engines: ["mlx_lm.server"],
        tool_call_parser: "qwen3_coder",
      },
    },
  })
  assert.equal(started.status, "running")
  assert.equal(started.healthy, true)
  assert.equal(started.engine, "mlx_lm.server")
  assert.equal(started.maxModelLen, 131072)
  assert.ok(spawnedSpec.args.includes('{"enable_thinking":false}'))

  // Ensure tokenizer_config.json was patched prior to launch.
  const tok = JSON.parse(
    await fsp.readFile(path.join(dir, "tokenizer_config.json"), "utf8")
  )
  assert.equal(tok.tool_parser_type, "qwen3_coder")

  const stopped = await supervisor.stop()
  assert.equal(stopped.stopped, true)
  assert.ok(killedSignals.includes("SIGTERM"))
})

test("LocalRetrievalProvider bridges DocPointer v3, Tools Head v2, and CPM v3 over loopback with potion-base-8M fallback", async (t) => {
  // 1. When no companion models are installed, seamlessly fall back to potion-base-8M.
  const emptyProvider = new LocalRetrievalProvider({
    modelManager: { async getActiveModel() { return null } },
  })
  const fallbackRank = await emptyProvider.rankPassages({
    query: "Where do I live?",
    passages: ["Austin", "Rome"],
    limit: 2,
  })
  assert.equal(fallbackRank.used, false)
  assert.equal(fallbackRank.provider, "potion-base-8M")
  assert.deepEqual(fallbackRank.passages, ["Austin", "Rome"])

  // 2. When companion loopback services are running, rankPassages, shortlistTools, and packContext use them.
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString("utf8")) : {}
    if (req.url === "/health" || req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ status: "ok", data: [{ id: "local-companion" }] }))
      return
    }
    if (req.url === "/v1/embeddings") {
      // Query aligns with second item ("Austin") over first ("Rome")
      const inputs = body.input || []
      const data = inputs.map((text, index) => ({
        index,
        embedding: String(text).toLowerCase().includes("austin") || index === 0
          ? [1, 0]
          : [0, 1],
      }))
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data }))
      return
    }
    if (req.url === "/v1/context-packet") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ passages: ["[packed] Austin residence"] }))
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  const provider = new LocalRetrievalProvider({
    modelManager: {
      async getActiveModel(role) {
        return {
          modelId: `ditto/${role}:v3`,
          revision: "c".repeat(40),
          manifest: {
            runtime: { base_url: baseUrl, served_model: `ditto/${role}:v3` },
          },
        }
      },
    },
  })

  const ranked = await provider.rankPassages({
    query: "residence",
    passages: ["Rome flight", "Austin residence"],
    limit: 1,
  })
  assert.equal(ranked.used, true)
  assert.equal(ranked.provider, "ditto/doc_pointer:v3")
  assert.deepEqual(ranked.passages, ["Austin residence"])

  const shortlisted = await provider.shortlistTools({
    query: "austin",
    tools: [
      { name: "rome_tool", description: "Rome flights" },
      { name: "austin_tool", description: "Austin weather" },
    ],
    limit: 1,
  })
  assert.equal(shortlisted.used, true)
  assert.deepEqual(shortlisted.tools.map((x) => x.name), ["austin_tool"])

  const packed = await provider.packContext({
    query: "residence",
    passages: ["Long Austin passage..."],
    budgetTokens: 512,
  })
  assert.equal(packed.used, true)
  assert.deepEqual(packed.passages, ["[packed] Austin residence"])
})

test("LocalModelRuntimeSupervisor awaits in-progress stop() before spawning a replacement child", async (t) => {
  const server = createServer((req, res) => {
    if (req.url === "/health" || req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ status: "ok", data: [{ id: "ditto-2b" }] }))
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const port = server.address().port
  const events = []
  let releaseFirstExit = () => {}
  let spawnCount = 0

  const fakeSpawn = () => {
    spawnCount += 1
    const id = spawnCount
    events.push(`spawn-${id}`)
    const child = new EventEmitter()
    child.pid = 2000 + id
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {
      events.push(`kill-${id}`)
      if (id === 1) {
        releaseFirstExit = () => {
          events.push("exit-1")
          child.emit("exit", 0, "SIGTERM")
        }
      } else {
        setImmediate(() => {
          events.push(`exit-${id}`)
          child.emit("exit", 0, "SIGTERM")
        })
      }
      return true
    }
    return child
  }

  const supervisor = new LocalModelRuntimeSupervisor({
    platform: "linux",
    defaultPort: port,
    spawnImpl: fakeSpawn,
    whichImpl: (cmd) => (cmd === "ollama" ? "/usr/bin/ollama" : null),
  })

  await supervisor.start({
    port,
    modelId: "ditto-2b",
    manifest: {
      format: "ollama",
      runtime: { engines: ["ollama"], served_model: "ditto-2b" },
    },
  })

  // Start stopping (child-1 has NOT exited yet), concurrently call stop() again AND start() a replacement.
  const stop1 = supervisor.stop()
  const stop2 = supervisor.stop()
  const restart = supervisor.start({
    port,
    modelId: "ditto-2b",
    manifest: {
      format: "ollama",
      runtime: { engines: ["ollama"], served_model: "ditto-2b" },
    },
  })

  await new Promise((r) => setImmediate(r))
  // Child-2 MUST NOT have spawned while child-1 is still exiting.
  assert.equal(spawnCount, 1)

  releaseFirstExit()
  await Promise.all([stop1, stop2])
  const restarted = await restart
  assert.equal(restarted.status, "running")
  assert.equal(spawnCount, 2)
  assert.ok(events.indexOf("exit-1") < events.indexOf("spawn-2"))
  await supervisor.stop()
})

test("LocalRetrievalProvider.shortlistTools falls back to lexical-fallback when embeddings endpoint returns HTTP 200 with empty data", async () => {
  const provider = new LocalRetrievalProvider({
    modelManager: {
      async getActiveModel(role) {
        return {
          modelId: `ditto/${role}:v2`,
          revision: "d".repeat(40),
          manifest: {
            runtime: {
              base_url: "http://127.0.0.1:8783/v1",
              served_model: `ditto/${role}:v2`,
            },
          },
        }
      },
    },
    fetchImpl: async (url) => {
      if (String(url).endsWith("/health") || String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ status: "ok", data: [{ id: "ditto/tools_head:v2" }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      if (String(url).endsWith("/embeddings")) {
        return new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      return new Response("not found", { status: 404 })
    },
  })

  const res = await provider.shortlistTools({
    query: "weather",
    tools: [
      { name: "tool_a", description: "A" },
      { name: "tool_b", description: "B" },
      { name: "tool_c", description: "C" },
    ],
    limit: 2,
  })
  assert.equal(res.used, false)
  assert.equal(res.provider, "lexical-fallback")
  assert.deepEqual(
    res.tools.map((t) => t.name),
    ["tool_a", "tool_b"]
  )
})

test("LocalRetrievalProvider falls back cleanly on partial or malformed embeddings responses", async () => {
  let responsePayload = { data: [{ index: 0, embedding: [1, 0] }] } // 1 vector for 3 inputs
  const provider = new LocalRetrievalProvider({
    modelManager: {
      async getActiveModel(role) {
        return {
          modelId: `ditto/${role}:v3`,
          revision: "e".repeat(40),
          manifest: {
            runtime: {
              base_url: "http://127.0.0.1:8783/v1",
              served_model: `ditto/${role}:v3`,
            },
          },
        }
      },
    },
    fetchImpl: async (url) => {
      if (String(url).endsWith("/health") || String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ status: "ok", data: [{ id: "ditto/doc_pointer:v3" }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      if (String(url).endsWith("/embeddings")) {
        return new Response(JSON.stringify(responsePayload), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
      }
      return new Response("not found", { status: 404 })
    },
  })

  const partialRank = await provider.rankPassages({
    query: "home",
    passages: ["Austin", "Rome"],
    limit: 2,
  })
  assert.equal(partialRank.used, false)
  assert.equal(partialRank.provider, "potion-base-8M")
  assert.deepEqual(partialRank.passages, ["Austin", "Rome"])

  const partialShortlist = await provider.shortlistTools({
    query: "weather",
    tools: [
      { name: "tool_a", description: "A" },
      { name: "tool_b", description: "B" },
      { name: "tool_c", description: "C" },
    ],
    limit: 2,
  })
  assert.equal(partialShortlist.used, false)
  assert.equal(partialShortlist.provider, "lexical-fallback")

  // Matching count but an empty embedding vector must also reject and fall back.
  responsePayload = {
    data: [
      { index: 0, embedding: [1, 0] },
      { index: 1, embedding: [] },
      { index: 2, embedding: [0, 1] },
    ],
  }
  const emptyVecRank = await provider.rankPassages({
    query: "home",
    passages: ["Austin", "Rome"],
    limit: 2,
  })
  assert.equal(emptyVecRank.used, false)
  assert.equal(emptyVecRank.provider, "potion-base-8M")
})

test("LocalModelRuntimeSupervisor fails closed for missing vllm-mlx model and emits final error runtime-status on failed starts", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-rt-vllm-err-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  await fsp.writeFile(
    path.join(dir, "tokenizer_config.json"),
    JSON.stringify({ tool_parser_type: "qwen3_coder" }),
    "utf8"
  )

  let mode = "wrong-model"
  const server = createServer((req, res) => {
    if (mode === "unhealthy") {
      res.writeHead(503).end("starting")
      return
    }
    if (req.url === "/health") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ status: "ok" }))
      return
    }
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(JSON.stringify({ data: [{ id: "wrong-model" }] }))
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const port = server.address().port
  const statusEvents = []
  let killed = 0
  const fakeSpawn = () => {
    const child = new EventEmitter()
    child.pid = 77777
    child.stdout = new EventEmitter()
    child.stderr = new EventEmitter()
    child.kill = () => {
      killed += 1
      setImmediate(() => child.emit("exit", 0, "SIGTERM"))
      return true
    }
    return child
  }

  // 1. vllm-mlx rejects healthy probe when servedModel is missing and ends with status="error" event.
  const vllmSup = new LocalModelRuntimeSupervisor({
    platform: "darwin",
    defaultPort: port,
    spawnImpl: fakeSpawn,
    whichImpl: (cmd) => (cmd === "vllm-mlx" ? "/usr/local/bin/vllm-mlx" : null),
    emit: (ev) => {
      if (ev.type === "runtime-status") statusEvents.push({ ...ev })
    },
  })
  await assert.rejects(
    () =>
      vllmSup.start({
        port,
        modelPath: dir,
        modelId: "ditto/qwen35-9b",
        manifest: {
          format: "mlx",
          runtime: { engines: ["vllm-mlx"], served_model: "ditto-9b-expected" },
        },
      }),
    /not exposed by the vLLM server/i
  )
  assert.equal(killed, 1)
  assert.equal(vllmSup._state.status, "error")
  const lastVllmEvent = statusEvents.at(-1)
  assert.equal(lastVllmEvent?.status, "error")
  assert.match(lastVllmEvent?.lastError || "", /not exposed by the vLLM server/i)

  // 2. Missing Ollama model also emits final status="error" event after stop().
  const ollamaEvents = []
  const ollamaSup = new LocalModelRuntimeSupervisor({
    platform: "linux",
    defaultPort: port,
    spawnImpl: fakeSpawn,
    whichImpl: (cmd) => (cmd === "ollama" ? "/usr/bin/ollama" : null),
    emit: (ev) => {
      if (ev.type === "runtime-status") ollamaEvents.push({ ...ev })
    },
  })
  await assert.rejects(
    () =>
      ollamaSup.start({
        port,
        modelId: "ditto-2b",
        manifest: {
          format: "ollama",
          runtime: { engines: ["ollama"], served_model: "ditto-2b" },
        },
      }),
    /not registered in Ollama/i
  )
  assert.equal(ollamaEvents.at(-1)?.status, "error")
  assert.match(ollamaEvents.at(-1)?.lastError || "", /not registered in Ollama/i)

  // 3. Startup timeout emits final status="error" event after stop().
  mode = "unhealthy"
  const timeoutEvents = []
  const timeoutSup = new LocalModelRuntimeSupervisor({
    platform: "darwin",
    defaultPort: port,
    startupTimeoutMs: 1,
    spawnImpl: fakeSpawn,
    whichImpl: (cmd) => (cmd === "vllm-mlx" ? "/usr/local/bin/vllm-mlx" : null),
    emit: (ev) => {
      if (ev.type === "runtime-status") timeoutEvents.push({ ...ev })
    },
  })
  await assert.rejects(
    () =>
      timeoutSup.start({
        port,
        modelPath: dir,
        modelId: "ditto/qwen35-9b",
        manifest: {
          format: "mlx",
          runtime: { engines: ["vllm-mlx"], served_model: "ditto-9b-expected" },
        },
      }),
    /timed out/i
  )
  assert.equal(timeoutEvents.at(-1)?.status, "error")
  assert.match(timeoutEvents.at(-1)?.lastError || "", /timed out/i)
})

test("model server arguments are never options", () => {
  const spec = { engine: "vllm-mlx", modelPath: "/models/a", servedModel: "a", toolCallParser: "qwen3_coder" }
  for (const engine of ["vllm-mlx", "mlx_vlm.server", "mlx_lm.server", "llama-server"]) {
    assert.ok(buildEngineLaunchSpec({ ...spec, engine }).args.includes("/models/a"))
    for (const over of [{ modelPath: "--example" }, { modelPath: "a\nb" }, { servedModel: "-e" }, { toolCallParser: "--example" }]) {
      assert.throws(() => buildEngineLaunchSpec({ ...spec, engine, ...over }), /^Error: Invalid/, JSON.stringify(over))
    }
  }
})

test("model server numbers and names have safe fallbacks", () => {
  const spec = { engine: "vllm-mlx", modelPath: "/models/a", port: -1, contextWindow: -1 }
  for (const number of [-1, 0, Infinity, NaN, 1e9]) {
    const { args, baseUrl } = buildEngineLaunchSpec({ ...spec, port: number, contextWindow: number })
    assert.equal(baseUrl, "http://127.0.0.1:8781/v1")
    assert.equal(args.at(-1), "131072")
  }
  assert.equal(buildEngineLaunchSpec({ ...spec, port: 8080.5 }).baseUrl, "http://127.0.0.1:8080/v1")
  assert.throws(() => buildEngineLaunchSpec({ ...spec, modelPath: "/models/--example" }), /served model/)
})

test("starting a model never touches files outside the local models folder", async (t) => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "ditto-model-confine-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const modelsRoot = path.join(dir, "models")
  const outside = path.join(dir, "outside")
  const inside = path.join(modelsRoot, "m", "rev")
  await fsp.mkdir(outside)
  await fsp.mkdir(inside, { recursive: true })
  const original = '{"bos_token":"keep"}'
  const outsideConfig = path.join(outside, "tokenizer_config.json")
  await fsp.writeFile(outsideConfig, original)
  await fsp.symlink(outside, path.join(modelsRoot, "linked"), "junction")

  const spawned = []
  const runtime = new LocalModelRuntimeSupervisor({
    modelsRoot,
    platform: "darwin",
    whichImpl: (command) => (command === "mlx_lm.server" ? "/bin/mlx_lm.server" : null),
    spawnImpl: (_command, args) => {
      spawned.push(args)
      return new EventEmitter()
    },
    fetchImpl: async () => new Response("", { status: 503 }),
  })
  const manifest = (artifact_path) => ({
    format: "mlx",
    hf_repo: "owner/name",
    runtime: { ...(artifact_path ? { artifact_path } : {}) },
  })
  for (const modelPath of [outside, modelsRoot, path.join(modelsRoot, "linked"), path.join(modelsRoot, "missing")]) {
    await assert.rejects(() => runtime.start({ modelPath, manifest: manifest() }), /local models folder/, modelPath)
    await assert.rejects(() => runtime.start({ manifest: manifest(modelPath) }), /local models folder/, modelPath)
  }
  await assert.rejects(() => runtime.start({ manifest: manifest() }), /local models folder/)

  if (process.platform !== "win32") {
    const config = path.join(inside, "tokenizer_config.json")
    await fsp.symlink(outsideConfig, config)
    await assert.rejects(() => runtime.start({ modelPath: inside, manifest: manifest() }), /linked tokenizer_config/)
    await fsp.unlink(config)
  }
  assert.deepEqual(spawned, [])
  assert.equal(await fsp.readFile(outsideConfig, "utf8"), original)

  await fsp.writeFile(path.join(inside, "tokenizer_config.json"), original)
  await runtime.start({ modelPath: inside, modelId: "m", manifest: manifest(), waitReady: false })
  assert.equal(spawned.length, 1)
  assert.deepEqual(JSON.parse(await fsp.readFile(path.join(inside, "tokenizer_config.json"), "utf8")), {
    bos_token: "keep",
    tool_parser_type: "qwen3_coder",
  })
  assert.deepEqual(await fsp.readdir(inside), ["tokenizer_config.json"])
})

test("the desktop runtime confines models to its models folder", () => {
  const source = fs.readFileSync(path.join(__dirname, "../capability-host.cjs"), "utf8")
  assert.match(source, /new LocalModelRuntimeSupervisor\(\{\s*modelsRoot: this\.modelsRoot/)
})
