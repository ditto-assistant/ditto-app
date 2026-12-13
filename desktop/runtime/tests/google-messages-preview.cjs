// Workstation-only credential boundary for the Boat simulator. Requires a
// minted trip-planner ID token on stdin, never in argv or the child environment.
const { spawn } = require("node:child_process")
const fs = require("node:fs")
const path = require("node:path")
const { createInterface } = require("node:readline")

function previewTarget(pr, token) {
  if (!/^[1-9][0-9]*$/.test(pr) || token.split(".").length !== 3) throw new Error("Invalid preview")
  const claims = JSON.parse(Buffer.from(token.split(".")[1], "base64url"))
  const name = `pr${pr}-trip-planner`
  if (claims.sub !== "preview-" + name ||
      claims.email !== name + "@preview-test.heyditto.ai" ||
      !Number.isFinite(claims.exp) || claims.exp * 1000 <= Date.now()) {
    throw new Error("Use this PR's minted trip-planner account.")
  }
  // The preview verifies the signature. No host override or redirects.
  return `wss://pr-${pr}-api.heyditto.ai/api/v5/desktop/channels/ws`
}

function simulatorCommand(box, dir, mode) {
  if (!/^bx_[a-z0-9]+$/.test(box) ||
      !/^\/home\/user\/ws\/[a-z0-9][a-z0-9._-]{0,119}$/.test(dir) ||
      !["paired", "ambiguous", "unpaired", "revoked", "unavailable", "queued", "lost-receipt"].includes(mode)) throw new Error("Invalid simulator arguments")
  return ["ssh", box, `cd ${dir} && node desktop/runtime/tests/fixtures/google-messages.cjs ${mode}`]
}

// Project just the fields used by Desktop's text path. Reject unknown
// parameters rather than stripping send options and changing the intent.
const parameters = new Map([
  ["list_accounts", []],
  ["list_conversations", ["accountId", "query", "limit", "offset"]],
  ["read_messages", ["accountId", "channelId", "beforeId", "limit", "forCloudSync"]],
  ["send_message", ["accountId", "channelId", "content", "actionId"]],
])

function simulatorRequest({ id, service, action, params = {}, deadline }) {
  const keys = parameters.get(action)
  if (service !== "googlemessages" || !keys || typeof id !== "string" ||
      !Number.isSafeInteger(deadline) || !params || typeof params !== "object" ||
      Array.isArray(params) || Object.entries(params).some(([key, value]) =>
        !keys.includes(key) || !["string", "number", "boolean"].includes(typeof value))) {
    throw new Error("Unexpected preview request")
  }
  return JSON.stringify({ id, service, action, params, deadline }) + "\n"
}

function run(pr, box, dir, mode = "paired") {
  if (process.stdin.isTTY) throw new Error("Expected an ID token on stdin.")
  const token = fs.readFileSync(0, "utf8").trim()
  const target = previewTarget(pr, token)
  const args = simulatorCommand(box, dir, mode)
  const socket = new WebSocket(target, { headers: { Authorization: "Bearer " + token } })
  let child
  let ready = false
  let stopped = false
  function stop(error) {
    if (stopped) return
    stopped = true
    if (error) {
      process.stderr.write("Preview connection interrupted. Check the lane, account and Boat workspace.\n")
      process.exitCode = 1
    }
    child?.stdin.end()
    socket.close()
  }
  const fail = () => stop(true)
  process.once("SIGINT", () => stop(false))
  process.once("SIGTERM", () => stop(false))
  socket.onerror = fail
  socket.onclose = fail
  setTimeout(() => { if (!ready) fail() }, 30_000).unref()
  socket.onmessage = ({ data }) => {
    if (stopped) return
    try {
      const frame = JSON.parse(data)
      if (!child) {
        if (frame?.type !== "ready") return fail()
        child = spawn("boat", args, { stdio: ["pipe", "pipe", "inherit"] })
        child.on("error", fail)
        child.on("exit", fail)
        child.stdin.on("error", fail)
        const lines = createInterface({ input: child.stdout })
        lines.on("line", (line) => {
          if (stopped) return
          try {
            const reply = JSON.parse(line)
            if (reply.type === "simulated_outbox") {
              // Preserve the actual outgoing link for recipient QA. Do not log it.
              fs.mkdirSync(".tmp", { recursive: true })
              const capture = fs.mkdtempSync(path.join(".tmp", "simulated-message-"))
              fs.writeFileSync(path.join(capture, "message.json"), JSON.stringify(reply.message),
                { mode: 0o600, flag: "wx" })
              process.stderr.write(`Simulated outbox entry in ${capture}/message.json\n`)
              return
            }
            socket.send(line)
            if (reply.type === "presence") {
              ready = true
              process.stderr.write(`PR ${pr}, simulated Google Messages ${mode}, ${reply.accounts.length} accounts\n`)
            }
          } catch { fail() }
        })
        return
      }
      child.stdin.write(simulatorRequest(frame))
    } catch { fail() }
  }
}

if (require.main === module) {
  try {
    run(...process.argv.slice(2))
  } catch {
    process.stderr.write("Use the preview PR number, Boat ID, /home/user/ws/... path, optional mode and matching trip-planner ID token on stdin.\n")
    process.exitCode = 1
  }
}
module.exports = { previewTarget, simulatorCommand, simulatorRequest }
