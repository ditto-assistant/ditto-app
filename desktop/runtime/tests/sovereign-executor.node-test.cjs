"use strict"

const test = require("node:test")
const assert = require("node:assert/strict")
const fs = require("node:fs")
const os = require("node:os")
const path = require("node:path")
const { createServer } = require("node:http")
const { once } = require("node:events")

const { LocalHarness } = require("../src/local-harness.cjs")
const {
  CodemodeSidecarClient,
  SovereignLocalExecutor,
  buildSovereignMessages,
  evaluateArithmetic,
} = require("../src/sovereign-executor.cjs")

function makePngDataUrl(width, height) {
  const buf = Buffer.alloc(33)
  // PNG magic
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buf, 0)
  // IHDR chunk length (13) + type ("IHDR") + width/height
  buf.writeUInt32BE(13, 8)
  buf.write("IHDR", 12, "ascii")
  buf.writeUInt32BE(width, 16)
  buf.writeUInt32BE(height, 20)
  buf[24] = 8 // bit depth
  buf[25] = 2 // RGB
  return `data:image/png;base64,${buf.toString("base64")}`
}

const SIDECAR_BIN = path.resolve(
  __dirname,
  "../native/bin",
  process.platform === "win32"
    ? "ditto-codemode-sidecar.exe"
    : "ditto-codemode-sidecar"
)

test("buildSovereignMessages enforces fixed ordering: system + recalled memories precede trailing user turn", () => {
  const messages = buildSovereignMessages({
    systemPrompt: "SYSTEM",
    passages: ["Memory 1: Austin", "Memory 2: Coffee"],
    history: [{ question: "Hi", answer: "Hello" }],
    question: "Where do I live?",
    images: ["data:image/png;base64,iVBORw0KGgo="],
  })

  assert.equal(messages[0].role, "system")
  assert.match(messages[0].content, /SYSTEM/)
  assert.match(messages[0].content, /Memory 1: Austin/)
  assert.equal(messages[1].role, "user")
  assert.equal(messages[1].content, "Hi")
  assert.equal(messages[2].role, "assistant")
  assert.equal(messages[2].content, "Hello")
  const last = messages[messages.length - 1]
  assert.equal(last.role, "user")
  assert.ok(Array.isArray(last.content))
  assert.equal(last.content[0].text, "Where do I live?")
  assert.equal(last.content[1].image_url.url, "data:image/png;base64,iVBORw0KGgo=")
})

test("LocalHarness.runSovereignLocalCompletion lifts limits up to max_model_len, streams SSE, passes tools & enable_thinking=false, and validates data:image/*", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-sov-harness-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  const seenBodies = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const raw = Buffer.concat(chunks).toString("utf8")

    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          data: [{ id: "ditto-9b-mlx-8bit", max_model_len: 131072 }],
        })
      )
      return
    }
    if (req.url === "/v1/chat/completions") {
      const body = JSON.parse(raw)
      seenBodies.push(body)
      if (body.stream) {
        res.writeHead(200, { "content-type": "text/event-stream" })
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "Solid " }, finish_reason: null }],
          })}\n\n`
        )
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "red." }, finish_reason: "stop" }],
            usage: { prompt_tokens: 12000, completion_tokens: 3, total_tokens: 12003 },
          })}\n\n`
        )
        res.write("data: [DONE]\n\n")
        res.end()
        return
      }
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          choices: [{ message: { role: "assistant", content: "Non-stream reply" } }],
        })
      )
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  const harness = new LocalHarness({
    dbPath: path.join(dir, "harness.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: (url, init) => {
      if (String(url).startsWith("http://127.0.0.1:11434")) {
        return Promise.reject(new Error("ollama offline"))
      }
      return fetch(url, init)
    },
  })

  // Large system prompt + large user prompt (> 8k/4k legacy cap) + data:image/* + maxTokens > 4096
  const deltas = []
  const result = await harness.runSovereignLocalCompletion(
    {
      baseUrl,
      model: "ditto-9b-mlx-8bit",
      stream: true,
      maxTokens: 8192,
      tools: [
        {
          type: "function",
          function: { name: "run_code", parameters: { type: "object" } },
        },
      ],
      messages: [
        { role: "system", content: "S".repeat(6000) },
        {
          role: "user",
          content: [
            { type: "text", text: "U".repeat(12000) },
            {
              type: "image_url",
              image_url: { url: makePngDataUrl(280, 280) },
            },
          ],
        },
      ],
    },
    {
      onDelta: (d) => {
        if (d.type === "content" && d.delta) deltas.push(d.delta)
      },
    }
  )

  assert.equal(result.ok, true)
  assert.equal(result.content, "Solid red.")
  assert.deepEqual(deltas, ["Solid ", "red."])
  assert.equal(seenBodies[0].max_tokens, 8192)
  assert.deepEqual(seenBodies[0].chat_template_kwargs, { enable_thinking: false })
  assert.equal(seenBodies[0].tools[0].function.name, "run_code")

  // Rejects non-data remote image URLs (prevents accidental SSRF/cloud leak).
  await assert.rejects(
    () =>
      harness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-9b-mlx-8bit",
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: "https://evil.example/a.png" } },
            ],
          },
        ],
      }),
    /data:image/i
  )

  // Rejects non-loopback endpoint (fail-closed, never calls cloud).
  await assert.rejects(
    () =>
      harness.runSovereignLocalCompletion({
        baseUrl: "https://api.openai.com/v1",
        model: "gpt-5",
        messages: [{ role: "user", content: "hi" }],
      }),
    /loopback/i
  )
})

test("SovereignLocalExecutor runs unified run_code loop against the compiled Go VFS sidecar and pauses on unapproved search_web", async (t) => {
  assert.ok(
    fs.existsSync(SIDECAR_BIN),
    `Expected compiled Go sidecar at ${SIDECAR_BIN}`
  )
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-sov-exec-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  let turnStep = 0
  let scenario = "codemode"
  const capturedRequests = []

  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    const raw = Buffer.concat(chunks).toString("utf8")

    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          data: [{ id: "ditto-2b-mlx-8bit", max_model_len: 131072 }],
        })
      )
      return
    }
    if (req.url === "/v1/chat/completions") {
      const body = JSON.parse(raw)
      capturedRequests.push(body)
      turnStep += 1

      if (scenario === "codemode") {
        if (turnStep === 1) {
          // Round 1: invoke run_code using mcp.search_vault_memories + mcp.calculator + virtual bash VFS
          const code = [
            'const hits = await mcp.search_vault_memories({ query: "Austin" });',
            'const sum = await mcp.calculator({ expression: "(40 + 2) * 2" });',
            'vfs.writeFile("/results/calc.txt", String(sum.result));',
            'const bashOut = bash("cat /results/calc.txt | tr 8 9");',
            "return { count: hits.results.length, calc: sum.result, bashOut: bashOut.stdout.trim() };",
          ].join("\n")
          const argJson = JSON.stringify({ code })
          const mid = Math.floor(argJson.length / 2)
          if (body.stream) {
            res.writeHead(200, { "content-type": "text/event-stream" })
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_1",
                          type: "function",
                          function: { name: "run_code", arguments: argJson.slice(0, mid) },
                        },
                      ],
                    },
                    finish_reason: null,
                  },
                ],
              })}\n\n`
            )
            res.write(
              `data: ${JSON.stringify({
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          function: { arguments: argJson.slice(mid) },
                        },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
              })}\n\n`
            )
            res.write("data: [DONE]\n\n")
            res.end()
            return
          }
          res.writeHead(200, { "content-type": "application/json" })
          res.end(
            JSON.stringify({
              choices: [
                {
                  finish_reason: "tool_calls",
                  message: {
                    role: "assistant",
                    content: "",
                    tool_calls: [
                      {
                        id: "call_1",
                        type: "function",
                        function: { name: "run_code", arguments: argJson },
                      },
                    ],
                  },
                },
              ],
            })
          )
          return
        }
        // Round 2: final streamed answer citing sidecar tool output
        const toolMsg = body.messages.find((m) => m.role === "tool")
        const answer = `Verified locally: ${toolMsg?.content || "missing"}`
        res.writeHead(200, { "content-type": "text/event-stream" })
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: answer }, finish_reason: "stop" }],
          })}\n\n`
        )
        res.write("data: [DONE]\n\n")
        res.end()
        return
      }

      if (scenario === "approval") {
        // Model calls mcp.search_web inside run_code -> must pause and return approval.query
        res.writeHead(200, { "content-type": "application/json" })
        res.end(
          JSON.stringify({
            choices: [
              {
                finish_reason: "tool_calls",
                message: {
                  role: "assistant",
                  content: "",
                  tool_calls: [
                    {
                      id: "call_web",
                      type: "function",
                      function: {
                        name: "run_code",
                        arguments: JSON.stringify({
                          code: 'return await mcp.search_web({ query: "Austin weather" });',
                        }),
                      },
                    },
                  ],
                },
              },
            ],
          })
        )
        return
      }
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  const harness = new LocalHarness({
    dbPath: path.join(dir, "harness.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: (url, init) => {
      if (String(url).startsWith("http://127.0.0.1:11434")) {
        return Promise.reject(new Error("ollama offline"))
      }
      return fetch(url, init)
    },
  })

  const deltas = []
  const executor = new SovereignLocalExecutor({
    localHarness: harness,
    sidecarBinaryPath: SIDECAR_BIN,
    emit: (ev) => {
      if (ev.scope === "sovereign-local" && ev.type === "delta" && ev.delta) {
        deltas.push(ev.delta)
      }
    },
  })
  t.after(() => executor.close())

  // Scenario 1: full run_code + Goja + go-bash VFS + host vault callback
  const result = await executor.execute({
    baseUrl,
    model: "ditto-2b-mlx-8bit",
    question: "Check my Austin memory and calculate (40+2)*2",
    passages: ["Home base is Austin, Texas."],
    stream: true,
  })

  assert.equal(result.rounds, 2)
  assert.match(result.answer, /"count":1/)
  assert.match(result.answer, /"calc":84/)
  assert.match(result.answer, /"bashOut":"94"/)
  assert.equal(deltas.join(""), result.answer)
  // Verify fixed ordering on round 1: system with recalled memory precedes trailing user turn
  assert.equal(capturedRequests[0].messages[0].role, "system")
  assert.match(capturedRequests[0].messages[0].content, /Home base is Austin/)
  assert.equal(
    capturedRequests[0].messages[capturedRequests[0].messages.length - 1].role,
    "user"
  )

  // Scenario 2: unapproved search_web pauses cleanly and asks approval for ONLY the query string
  scenario = "approval"
  turnStep = 0
  const paused = await executor.execute({
    baseUrl,
    model: "ditto-2b-mlx-8bit",
    question: "What is the weather in Austin?",
    passages: ["Home base is Austin, Texas."],
    stream: false,
  })
  assert.deepEqual(paused.approval, { query: "Austin weather" })
})

test("SovereignLocalExecutor buffers intermediate text from tool-call rounds and LocalHarness enforces context headroom + response bounds", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-sov-bounds-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  let round = 0
  let mode = "intermediate"
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const c of req) chunks.push(c)
    if (req.url === "/v1/models") {
      res.writeHead(200, { "content-type": "application/json" })
      res.end(
        JSON.stringify({
          data: [{ id: "ditto-2b-smallctx", max_model_len: 1024 }],
        })
      )
      return
    }
    if (req.url === "/v1/chat/completions") {
      round += 1
      if (mode === "oversized") {
        res.writeHead(200, { "content-type": "application/json" })
        res.end(
          JSON.stringify({
            choices: [{ message: { role: "assistant", content: "A".repeat(2_200_000) } }],
          })
        )
        return
      }
      if (round === 1) {
        // Emit intermediate chatter AND a tool call in the same SSE stream
        res.writeHead(200, { "content-type": "text/event-stream" })
        res.write(
          `data: ${JSON.stringify({
            choices: [{ delta: { content: "INTERMEDIATE_LEAK " }, finish_reason: null }],
          })}\n\n`
        )
        res.write(
          `data: ${JSON.stringify({
            choices: [
              {
                delta: {
                  tool_calls: [
                    {
                      index: 0,
                      id: "c1",
                      type: "function",
                      function: {
                        name: "calculator",
                        arguments: JSON.stringify({ expression: "2 + 2" }),
                      },
                    },
                  ],
                },
                finish_reason: "tool_calls",
              },
            ],
          })}\n\n`
        )
        res.write("data: [DONE]\n\n")
        res.end()
        return
      }
      res.writeHead(200, { "content-type": "text/event-stream" })
      res.write(
        `data: ${JSON.stringify({
          choices: [{ delta: { content: "FINAL_ANSWER" }, finish_reason: "stop" }],
        })}\n\n`
      )
      res.write("data: [DONE]\n\n")
      res.end()
      return
    }
    res.writeHead(404).end()
  })
  server.listen(0, "127.0.0.1")
  await once(server, "listening")
  t.after(() => server.close())

  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`
  const harness = new LocalHarness({
    dbPath: path.join(dir, "h.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: (url, init) =>
      String(url).startsWith("http://127.0.0.1:11434")
        ? Promise.reject(new Error("ollama offline"))
        : fetch(url, init),
  })

  // 1. Intermediate chatter from a tool-call round must never leak to delta listeners.
  const emitted = []
  const executor = new SovereignLocalExecutor({
    localHarness: harness,
    sidecarBinaryPath: path.join(dir, "no-sidecar"),
    emit: (ev) => {
      if (ev.scope === "sovereign-local" && ev.type === "delta") {
        emitted.push(ev.delta)
      }
    },
  })
  t.after(() => executor.close())

  const res = await executor.execute({
    baseUrl,
    model: "ditto-2b-smallctx",
    question: "2 + 2?",
    stream: true,
  })
  assert.equal(res.answer, "FINAL_ANSWER")
  assert.deepEqual(emitted, ["FINAL_ANSWER"])

  // 2. Prompt leaving < 256 context tokens fails with sovereign_local_context_exceeded.
  await assert.rejects(
    () =>
      harness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b-smallctx",
        messages: [{ role: "user", content: "x".repeat(3200) }], // 800 tokens leaves 224 < 256
      }),
    (err) => err?.code === "sovereign_local_context_exceeded"
  )

  // 3. Resolution-aware image token estimation:
  //    - A 280x280 PNG (~104 visual tokens) fits cleanly inside a 1024-token context.
  //    - A 4096x4096 PNG (~21,613 visual tokens, well above 1,600) is rejected locally
  //      with sovereign_local_context_exceeded without hitting /chat/completions.
  mode = "tool"
  let chatCallsBeforeImage = round
  const smallImgRes = await harness.runSovereignLocalCompletion({
    baseUrl,
    model: "ditto-2b-smallctx",
    stream: true,
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Describe" },
          { type: "image_url", image_url: { url: makePngDataUrl(280, 280) } },
        ],
      },
    ],
  })
  assert.equal(smallImgRes.ok, true)
  assert.ok(round > chatCallsBeforeImage)

  // High-res image exceeding 1,600 tokens AND exceeding an 8,192-token window must reject locally.
  let highResChatCalls = 0
  const highResHarness = new LocalHarness({
    dbPath: path.join(dir, "h-img.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "ditto-9b-vlm", max_model_len: 8192 }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      highResChatCalls += 1
      return new Response("{}", { status: 200 })
    },
  })
  await assert.rejects(
    () =>
      highResHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-9b-vlm",
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: makePngDataUrl(4096, 4096) } },
            ],
          },
        ],
      }),
    (err) => err?.code === "sovereign_local_context_exceeded"
  )
  assert.equal(highResChatCalls, 0)

  // 4. Oversized non-stream JSON response body is rejected before JSON.parse and cancels the reader.
  let readerCancelled = false
  let readerReleased = false
  const oversizedHarness = new LocalHarness({
    dbPath: path.join(dir, "h-over.sqlite"),
    bindingPath: path.join(dir, "missing.node"),
    openaiCompatBaseUrl: baseUrl,
    fetchImpl: async (url) => {
      if (String(url).endsWith("/models")) {
        return new Response(
          JSON.stringify({ data: [{ id: "ditto-2b-smallctx", max_model_len: 8192 }] }),
          { status: 200, headers: { "content-type": "application/json" } }
        )
      }
      let reads = 0
      return {
        ok: true,
        status: 200,
        body: {
          getReader() {
            return {
              async read() {
                reads += 1
                if (reads <= 4) {
                  return { done: false, value: Buffer.alloc(700 * 1024, 0x61) }
                }
                return { done: true, value: undefined }
              },
              async cancel() {
                readerCancelled = true
              },
              releaseLock() {
                readerReleased = true
              },
            }
          },
        },
      }
    },
  })
  await assert.rejects(
    () =>
      oversizedHarness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b-smallctx",
        stream: false,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_model_failed"
  )
  assert.equal(readerCancelled, true)
  assert.equal(readerReleased, true)
})

test("CodemodeSidecarClient.runCode serializes overlapping runs so each keeps its own toolHandler", async () => {
  const client = new CodemodeSidecarClient({ binaryPath: "" })
  const seenHandlers = []
  let activeInFlight = 0
  let maxConcurrent = 0
  let releaseFirst
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve
  })
  let notifyFirstEntered
  const firstEntered = new Promise((resolve) => {
    notifyFirstEntered = resolve
  })

  client.request = async (_method, params) => {
    activeInFlight += 1
    maxConcurrent = Math.max(maxConcurrent, activeInFlight)
    try {
      if (params.tag === "run-1") {
        notifyFirstEntered()
        await firstGate
      }
      const out = await client._toolHandler("echo", { tag: params.tag })
      seenHandlers.push({ tag: params.tag, out })
      return { result: out }
    } finally {
      activeInFlight -= 1
    }
  }

  const p1 = client.runCode({ tag: "run-1" }, async (_tool, args) => `h1:${args.tag}`)
  const p2 = client.runCode({ tag: "run-2" }, async (_tool, args) => `h2:${args.tag}`)
  await firstEntered
  await new Promise((r) => setImmediate(r))
  assert.equal(activeInFlight, 1)
  releaseFirst()
  const [r1, r2] = await Promise.all([p1, p2])

  assert.equal(maxConcurrent, 1)
  assert.equal(r1.result, "h1:run-1")
  assert.equal(r2.result, "h2:run-2")
  assert.deepEqual(seenHandlers, [
    { tag: "run-1", out: "h1:run-1" },
    { tag: "run-2", out: "h2:run-2" },
  ])
  assert.equal(client._toolHandler, null)
})

test("evaluateArithmetic gives exponentiation higher precedence than unary minus while supporting negative exponents", () => {
  assert.equal(evaluateArithmetic("-2^2"), -4)
  assert.equal(evaluateArithmetic("2^-2"), 0.25)
  assert.equal(evaluateArithmetic("(-2)^2"), 4)
  assert.equal(evaluateArithmetic("-2^-2"), -0.25)
  assert.equal(evaluateArithmetic("2^3^2"), 512)
  assert.equal(evaluateArithmetic("--2^3"), 8)
})

test("CodemodeSidecarClient._handleHostToolCall ignores write failure when sidecar closes mid-callback", async () => {
  const client = new CodemodeSidecarClient({ binaryPath: "" })
  let releaseTool
  const toolGate = new Promise((resolve) => {
    releaseTool = resolve
  })
  let notifyToolStarted
  const toolStarted = new Promise((resolve) => {
    notifyToolStarted = resolve
  })

  client._toolHandler = async () => {
    notifyToolStarted()
    await toolGate
    return { ok: true }
  }
  client._writeFrame = () => {
    throw new Error("Codemode sidecar is not running")
  }

  let unhandled = null
  const onUnhandled = (err) => {
    unhandled = err
  }
  process.once("unhandledRejection", onUnhandled)
  try {
    const callbackPromise = client._handleHostToolCall({
      id: 42,
      params: { tool: "calculator", args: { expression: "1+1" } },
    })
    await toolStarted
    client.close()
    releaseTool()
    await callbackPromise
    await new Promise((r) => setImmediate(r))
    assert.equal(unhandled, null)
  } finally {
    process.off("unhandledRejection", onUnhandled)
  }
})

test("CodemodeSidecarClient.runCode and SovereignLocalExecutor.cancel abort both active and queued Code Mode runs", async (t) => {
  // 1. Queued cancellation: aborting a queued run rejects immediately without invoking request("run_code"),
  //    while the active run and subsequent queued runs still execute in order.
  const client = new CodemodeSidecarClient({ binaryPath: "" })
  const startedTags = []
  let releaseFirst
  const firstGate = new Promise((resolve) => {
    releaseFirst = resolve
  })
  let notifyFirstStarted
  const firstStarted = new Promise((resolve) => {
    notifyFirstStarted = resolve
  })

  client.request = async (_method, params) => {
    startedTags.push(params.tag)
    if (params.tag === "first") {
      notifyFirstStarted()
      await firstGate
    }
    return { tag: params.tag }
  }

  const p1 = client.runCode({ tag: "first" }, async () => null)
  await firstStarted

  const queuedAbort = new AbortController()
  const p2 = client.runCode(
    { tag: "queued-aborted" },
    async () => null,
    { signal: queuedAbort.signal }
  )
  const p3 = client.runCode({ tag: "third" }, async () => null)

  queuedAbort.abort()
  await assert.rejects(p2, (err) => err?.name === "AbortError")
  // p3 must still wait for p1 to finish before starting.
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(startedTags, ["first"])

  releaseFirst()
  const [r1, r3] = await Promise.all([p1, p3])
  assert.equal(r1.tag, "first")
  assert.equal(r3.tag, "third")
  assert.deepEqual(startedTags, ["first", "third"])

  // 2. Active cancellation via SovereignLocalExecutor.cancel(runId):
  //    aborts an in-flight Code Mode run and propagates signal into host tool handler.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-sov-cancel-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  let observedToolSignal = null
  let notifyToolInFlight
  const toolInFlight = new Promise((resolve) => {
    notifyToolInFlight = resolve
  })
  let chatCalls = 0
  const fakeHarness = {
    async runSovereignLocalCompletion() {
      chatCalls += 1
      return {
        ok: true,
        content: "",
        toolCalls: [
          {
            id: "call_cancel",
            type: "function",
            function: {
              name: "run_code",
              arguments: JSON.stringify({
                code: 'return await mcp.slow_tool({});',
              }),
            },
          },
        ],
        finishReason: "tool_calls",
      }
    },
  }

  const executor = new SovereignLocalExecutor({
    localHarness: fakeHarness,
    sidecarBinaryPath: path.join(dir, "unused"),
  })
  t.after(() => executor.close())

  // Wire sidecar.runCode to invoke the provided toolHandler with the active signal.
  let sidecarAborted = false
  executor.sidecar.isAvailable = () => true
  executor.sidecar.runCode = async (_params, toolHandler, options = {}) => {
    const signal = options.signal
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          sidecarAborted = true
        },
        { once: true }
      )
    }
    const result = await toolHandler("slow_tool", {}, { signal })
    return { return: result }
  }

  const runPromise = executor.execute({
    runId: "cancel-active-1",
    baseUrl: "http://127.0.0.1:8781/v1",
    model: "ditto-2b",
    question: "Run slow tool",
    stream: false,
    extraToolHandlers: {
      slow_tool: async (_args, { signal }) => {
        observedToolSignal = signal
        notifyToolInFlight()
        return new Promise((_resolve, reject) => {
          signal.addEventListener(
            "abort",
            () => {
              const err = new Error("aborted")
              err.name = "AbortError"
              reject(err)
            },
            { once: true }
          )
        })
      },
    },
  })
  await toolInFlight
  assert.ok(observedToolSignal)
  assert.equal(observedToolSignal.aborted, false)

  assert.equal(executor.cancel("cancel-active-1"), true)
  await assert.rejects(runPromise, (err) => err?.name === "AbortError")
  assert.equal(observedToolSignal.aborted, true)
  assert.equal(sidecarAborted, true)
  assert.equal(chatCalls, 1)
})

test("search_vault_memories and read_vault_artifact operate on retrieval-packed effectivePassages", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ditto-sov-pack-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  let round = 0
  let capturedToolOutput = null
  const fakeHarness = {
    async runSovereignLocalCompletion({ messages }) {
      round += 1
      if (round === 1) {
        return {
          ok: true,
          content: "",
          toolCalls: [
            {
              id: "call_pack",
              type: "function",
              function: {
                name: "run_code",
                arguments: JSON.stringify({ code: "return true;" }),
              },
            },
          ],
          finishReason: "tool_calls",
        }
      }
      const toolMsg = messages.find((m) => m.role === "tool")
      capturedToolOutput = JSON.parse(toolMsg.content)
      return {
        ok: true,
        content: "Packed answer",
        toolCalls: [],
        finishReason: "stop",
      }
    },
  }

  const executor = new SovereignLocalExecutor({
    localHarness: fakeHarness,
    sidecarBinaryPath: path.join(dir, "unused"),
    retrievalProvider: {
      async packContext() {
        // Reorder and filter input passages: drop "Rome" and place "Kyoto" at passage_1.
        return {
          used: true,
          passages: ["Kyoto trip in April", "Austin home base"],
        }
      },
    },
  })
  t.after(() => executor.close())

  executor.sidecar.isAvailable = () => true
  executor.sidecar.runCode = async (_params, toolHandler) => {
    const searchFiltered = await toolHandler("search_vault_memories", {
      query: "Rome",
    })
    const searchKyoto = await toolHandler("search_vault_memories", {
      query: "Kyoto",
    })
    const passage1 = await toolHandler("read_vault_artifact", {
      id: "passage_1",
    })
    const passage3 = await toolHandler("read_vault_artifact", {
      id: "passage_3",
    })
    return {
      return: {
        searchFiltered,
        searchKyoto,
        passage1,
        passage3,
      },
    }
  }

  const res = await executor.execute({
    baseUrl: "http://127.0.0.1:8781/v1",
    model: "ditto-2b",
    question: "Where is my April trip?",
    passages: ["Rome layover", "Austin home base", "Kyoto trip in April"],
    stream: false,
  })

  assert.equal(res.answer, "Packed answer")
  assert.deepEqual(capturedToolOutput.return.searchFiltered.results, [])
  assert.equal(capturedToolOutput.return.searchKyoto.results[0].id, "passage_1")
  assert.equal(
    capturedToolOutput.return.searchKyoto.results[0].text,
    "Kyoto trip in April"
  )
  assert.equal(
    capturedToolOutput.return.passage1.content,
    "Kyoto trip in April"
  )
  assert.match(capturedToolOutput.return.passage3.error, /not found/i)
})
