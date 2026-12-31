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
  SovereignLocalExecutor,
  buildSovereignMessages,
} = require("../src/sovereign-executor.cjs")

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
              image_url: { url: "data:image/png;base64,iVBORw0KGgo=" },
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

  // 3. Single image counts realistically (~1600 tokens) and rejects against 1024-token context.
  await assert.rejects(
    () =>
      harness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b-smallctx",
        messages: [
          {
            role: "user",
            content: [
              { type: "image_url", image_url: { url: "data:image/png;base64,AA==" } },
            ],
          },
        ],
      }),
    (err) => err?.code === "sovereign_local_context_exceeded"
  )

  // 4. Oversized non-stream JSON response body is rejected before JSON.parse.
  mode = "oversized"
  await assert.rejects(
    () =>
      harness.runSovereignLocalCompletion({
        baseUrl,
        model: "ditto-2b-smallctx",
        stream: false,
        messages: [{ role: "user", content: "hi" }],
      }),
    (err) => err?.code === "sovereign_local_model_failed"
  )
})
