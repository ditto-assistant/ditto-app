// Stands in for the Pi CLI's sign-in commands. Signed in only when started
// without add-ons, and reports whether its settings folder could be changed.
const fs = require("node:fs")
const path = require("node:path")

const argv = process.argv.slice(2)
const isolated = ["--no-extensions", "--no-skills", "--no-themes"].every((flag) => argv.includes(flag))
if (argv[1] === "check") {
  try {
    fs.writeFileSync(path.join(process.env.PI_CODING_AGENT_DIR, "changed-by-check"), "")
  } catch {
    /* Expected where the check runs read-only. */
  }
}
process.stdout.write(JSON.stringify({ status: isolated ? "ready" : "not_ready" }))
