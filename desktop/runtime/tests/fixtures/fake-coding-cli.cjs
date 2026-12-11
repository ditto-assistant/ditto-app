// A stand-in for the `opencode` and `pi` CLIs in cli-harness tests.
//
// The test's wrapper script exports FAKE_CLI_KIND (opencode | pi),
// FAKE_CLI_MODE and FAKE_CLI_LOG. The fixture records the argv, cwd, stdin
// and environment it received (plus any Pi launch agent dir) to FAKE_CLI_LOG,
// then prints that CLI's JSON event stream for the mode:
//   ok     text and one tool call, exit 0
//   error  the CLI's failure shape (OpenCode: error event + exit 1;
//          Pi: assistant stopReason "error" + exit 0), naming the proxy key
//   hang   some text, then waits forever with a grandchild in its process
//          group; both ignore SIGTERM
//   big    one JSON line over the harness's line cap, then the ok stream
//   flood  many text deltas
const { spawn } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")

const kind = process.env.FAKE_CLI_KIND
const mode = process.env.FAKE_CLI_MODE || "ok"
const write = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)

function agentDir() {
  const dir = process.env.PI_CODING_AGENT_DIR
  if (!dir) return null
  const models = path.join(dir, "models.json")
  return {
    dir,
    dirMode: fs.statSync(dir).mode & 0o777,
    modelsMode: fs.existsSync(models) ? fs.statSync(models).mode & 0o777 : null,
    models: fs.existsSync(models) ? fs.readFileSync(models, "utf8") : null,
  }
}

const opencode = {
  text: (text, id = "prt_text") =>
    write({ type: "text", sessionID: "ses_fake", part: { id, type: "text", text } }),
  tool: () =>
    write({
      type: "tool_use",
      sessionID: "ses_fake",
      part: {
        id: "prt_tool",
        type: "tool",
        tool: "shell",
        state: { status: "completed", input: { command: "npm test" }, output: "ok", title: "shell" },
      },
    }),
  ok() {
    write({ type: "step_start", sessionID: "ses_fake", part: { type: "step-start" } })
    this.tool()
    this.text("Fixed the failing test.")
    write({ type: "step_finish", sessionID: "ses_fake", part: { type: "step-finish", reason: "stop" } })
  },
  error() {
    write({
      type: "error",
      sessionID: "ses_fake",
      error: {
        type: "provider.auth",
        message: `invalid api key ${process.env.CLIPROXY_API_KEY || "none"}`,
        status: 401,
      },
    })
    process.exitCode = 1
  },
}

const pi = {
  delta: (delta) =>
    write({
      type: "message_update",
      assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta },
    }),
  ok() {
    write({ type: "session", version: 3, id: "fake", cwd: process.cwd() })
    write({ type: "agent_start" })
    write({ type: "message_start", message: { role: "assistant", content: [] } })
    write({
      type: "tool_execution_start",
      toolCallId: "call_1",
      toolName: "bash",
      args: { command: "npm test" },
    })
    write({
      type: "tool_execution_end",
      toolCallId: "call_1",
      toolName: "bash",
      result: { content: [] },
      isError: false,
    })
    write({ type: "message_start", message: { role: "assistant", content: [] } })
    this.delta("Fixed the ")
    this.delta("failing test.")
    write({
      type: "message_end",
      message: { role: "assistant", content: [], stopReason: "stop" },
    })
    write({ type: "agent_settled", aborted: false })
  },
  error() {
    write({ type: "message_start", message: { role: "assistant", content: [] } })
    write({
      type: "message_end",
      message: {
        role: "assistant",
        content: [],
        stopReason: "error",
        errorMessage: `401 invalid key ${process.env.CLIPROXY_API_KEY || "none"}`,
      },
    })
    write({ type: "agent_settled", aborted: false })
  },
}

let stdin = ""
process.stdin.setEncoding("utf8")
process.stdin.on("data", (chunk) => (stdin += chunk))
process.stdin.on("end", () => {
  fs.writeFileSync(
    process.env.FAKE_CLI_LOG,
    JSON.stringify({
      kind,
      argv: process.argv.slice(2),
      cwd: process.cwd(),
      stdin,
      env: Object.fromEntries(
        Object.entries(process.env).filter(([name]) => !name.startsWith("FAKE_CLI_"))
      ),
      agentDir: agentDir(),
    })
  )
  const cli = kind === "pi" ? pi : opencode
  switch (mode) {
    case "error":
      return cli.error()
    case "big":
      write({ type: "padding", data: "x".repeat(1_100_000) })
      return cli.ok()
    case "flood":
      for (let i = 0; i < 50; i++) {
        if (kind === "pi") pi.delta("0123456789")
        else opencode.text("0123456789".repeat(i + 1))
      }
      return
    case "hang": {
      process.on("SIGTERM", () => {})
      const grandchild = spawn(
        process.execPath,
        ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 1000)"],
        { stdio: ["ignore", "inherit", "inherit"] }
      )
      grandchild.once("spawn", () => {
        fs.writeFileSync(`${process.env.FAKE_CLI_LOG}.grandchild`, String(grandchild.pid))
        if (kind === "pi") pi.delta("Working")
        else opencode.text("Working")
      })
      setInterval(() => {}, 1000)
      return
    }
    default:
      return cli.ok()
  }
})
