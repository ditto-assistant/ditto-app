const http = require("node:http")
const crypto = require("node:crypto")
const { quickStart } = require("./omnisynth.cjs")

// A per-task loopback bridge, like browser-agent.cjs: the sandboxed agent gets a
// random port and bearer token for this task only, never OmniSynth's own token.
// Exactly the five PR #29 verbs cross it; closing the task revokes it.
async function startOmniSynthAgent(omnisynth) {
  const token = crypto.randomBytes(32).toString("hex")
  let closed = false
  let closing
  const server = http.createServer(async (request, response) => {
    response.setHeader("Content-Type", "application/json; charset=utf-8")
    if (
      closed ||
      request.method !== "POST" ||
      request.url !== "/omnisynth" ||
      request.headers.authorization !== `Bearer ${token}`
    ) {
      response.writeHead(403).end(JSON.stringify({ error: "Unavailable" }))
      return
    }
    try {
      request.setEncoding("utf8")
      let body = ""
      for await (const chunk of request) {
        body += chunk
        if (body.length > 120000) throw new Error("OmniSynth request is too large.")
      }
      if (closed) throw new Error("This coding task has ended.")
      const input = JSON.parse(body)
      let result
      switch (input.action) {
        case "status": {
          const status = await omnisynth.status({ includeTools: input.includeTools !== false })
          result = { ...status, quickStart: quickStart(status) }
          break
        }
        case "state":
          result = { state: await omnisynth.state() }
          break
        case "tool":
          result = { result: await omnisynth.callTool(input.name, input.arguments ?? {}) }
          break
        case "generate":
          result = await omnisynth.generate({
            prompt: input.prompt,
            attachments: input.attachments ?? [],
            mode: input.mode ?? "iterate",
          })
          break
        case "launch": {
          const status = await omnisynth.launch(input.prompt)
          result = { ...status, quickStart: quickStart(status) }
          break
        }
        default:
          throw new Error("Unsupported OmniSynth action.")
      }
      response.writeHead(200).end(JSON.stringify(result))
    } catch (error) {
      response
        .writeHead(400)
        .end(JSON.stringify({ error: error instanceof Error ? error.message : String(error) }))
    }
  })
  await new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  return {
    port: server.address().port,
    token,
    close: () => {
      closed = true
      closing ||= new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections()
      })
      return closing
    },
  }
}

module.exports = { startOmniSynthAgent }
