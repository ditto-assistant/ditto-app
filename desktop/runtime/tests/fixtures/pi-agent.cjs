// Stands in for the Pi CLI. Records its argv, then streams Pi's JSON events.
const fs = require("node:fs")

const log = process.env.DITTO_PI_FIXTURE_LOG
if (log) fs.appendFileSync(log, `${JSON.stringify(process.argv.slice(2))}\n`)
const mode = process.env.DITTO_PI_FIXTURE_MODE || "answer"
const emit = (event) => process.stdout.write(`${JSON.stringify(event)}\n`)

if (mode === "hang") {
  emit({ type: "tool_execution_start", toolName: "read" })
  setInterval(() => {}, 1000)
} else if (mode === "fail") {
  process.stderr.write("pi could not reach its model\n")
  process.exit(3)
} else {
  emit({ type: "tool_execution_start", toolName: "read" })
  emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "Fixture " } })
  emit({ type: "message_update", assistantMessageEvent: { type: "text_delta", delta: "answer." } })
  emit({ type: "agent_end", messages: [] })
}
