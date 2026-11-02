import { spawnSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync } from "node:fs"
import { arch, platform } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// Optional Rust memory engine: ditto-assistant/ditto-harness (MIT) Node
// binding, pinned to a reviewed revision (8785d38: turso 0.8.3). Explicit step:
// it clones and compiles Rust, so desktop:build does not run it. Without it the
// local keyword index still works and status reports the engine as off.
const REVISION = "8785d38"
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const source = join(root, ".tmp", "ditto-harness")
const target = join(root, "desktop/runtime/native/bin/ditto-harness.node")
const run = (command, args, cwd = root) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit" })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} exited ${result.status}`)
}
if (!existsSync(join(source, ".git"))) {
  mkdirSync(dirname(source), { recursive: true })
  run("git", [
    "clone",
    "https://github.com/ditto-assistant/ditto-harness.git",
    source,
  ])
}
// A clone made for an older pin does not have the new revision yet.
run("git", ["fetch", "--quiet", "origin"], source)
run("git", ["checkout", "--detach", REVISION], source)
const nodeDir = join(source, "crates", "node")
run("npm", ["ci", "--ignore-scripts"], nodeDir)
run("npm", ["run", "build"], nodeDir)
mkdirSync(dirname(target), { recursive: true })
copyFileSync(
  join(nodeDir, `ditto-harness-node.${platform()}-${arch()}.node`),
  target
)
console.log(`Ditto memory harness ready at ${target}`)
