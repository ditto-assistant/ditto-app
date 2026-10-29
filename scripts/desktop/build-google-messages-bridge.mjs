import { spawnSync } from "node:child_process"
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs"
import { arch, platform } from "node:os"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

// Google Messages transport: ditto-assistant/google-messages-bridge (AGPL-3.0),
// a separate process with its own source and notices. Pinned to the squash
// merge of bridge#4 (loopback-only Desktop transport, DITTO-852). The source
// desktop build pinned that PR's head, fa68130c, which has the same tree intent.
// Explicit build step: it clones over the network, so desktop:build does not run it.
const REVISION = "b54fea6374c65b8d06efbdf7139ea92761046a37"
const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..")
const source = join(root, ".tmp", "google-messages-bridge")
const bin = join(root, "desktop/runtime/native/bin")
const run = (command, args, cwd = root, env = process.env) => {
  const result = spawnSync(command, args, { cwd, stdio: "inherit", env })
  if (result.error) throw result.error
  if (result.status !== 0)
    throw new Error(`${command} ${args.join(" ")} exited ${result.status}`)
}
if (platform() !== "darwin") process.exit(0)
if (!existsSync(join(source, ".git"))) {
  mkdirSync(dirname(source), { recursive: true })
  run("git", [
    "clone",
    "https://github.com/ditto-assistant/google-messages-bridge.git",
    source,
  ])
}
run("git", ["fetch", "origin", REVISION], source)
run("git", ["checkout", "--detach", REVISION], source)
mkdirSync(bin, { recursive: true })
run(
  "go",
  [
    "build",
    "-mod=readonly",
    "-trimpath",
    "-ldflags=-s -w",
    "-o",
    join(bin, "ditto-google-messages-bridge"),
    ".",
  ],
  source,
  {
    ...process.env,
    CGO_ENABLED: "0",
    GOOS: "darwin",
    GOARCH: arch() === "x64" ? "amd64" : "arm64",
  }
)
const notices = join(root, "desktop/runtime/native/licenses/google-messages")
mkdirSync(notices, { recursive: true })
for (const file of ["LICENSE", "NOTICE", "README.md"])
  if (existsSync(join(source, file)))
    cpSync(join(source, file), join(notices, file))
writeFileSync(
  join(notices, "SOURCE.txt"),
  `Source: https://github.com/ditto-assistant/google-messages-bridge/tree/${REVISION}\nBuild: go build -mod=readonly -trimpath .\nThe Google Messages protocol runs as a separate AGPL-3.0 process.\n`
)
run(
  "git",
  [
    "archive",
    "--format=tar.gz",
    `--output=${join(notices, "source.tar.gz")}`,
    REVISION,
  ],
  source
)
console.log("Google Messages bridge built.")
