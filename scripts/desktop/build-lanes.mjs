// Run independent desktop build commands at the same time.
//
// Usage: node scripts/desktop/build-lanes.mjs '<command>' '<command>' ...
//
// Every command gets its own shell. A failure in one is reported once the
// others finish, so no lane is left writing build output in the background.
import { spawn } from "node:child_process"

const commands = process.argv.slice(2)
if (!commands.length)
  throw new Error("usage: build-lanes.mjs '<command>' '<command>' ...")

const lanes = commands.map(
  (command) =>
    new Promise((done) => {
      const started = Date.now()
      const child = spawn(command, { shell: true, stdio: "inherit" })
      const finish = (outcome) => {
        const seconds = Math.round((Date.now() - started) / 1000)
        console.log(`[build-lanes] ${command}: ${outcome} after ${seconds}s`)
        done(outcome === "ok")
      }
      child.on("error", (error) => finish(`could not start (${error.code})`))
      child.on("close", (code, signal) =>
        finish(code === 0 ? "ok" : `failed (${signal ?? `exit ${code}`})`)
      )
    })
)
if (!(await Promise.all(lanes)).every(Boolean)) process.exitCode = 1
