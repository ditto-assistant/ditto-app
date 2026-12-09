// Build electron-updater metadata from the exact release artifact (macOS arm64
// ZIP or Windows x64 NSIS installer) attached to a draft.
// This script deliberately does not publish or sign anything.
import { createHash } from "node:crypto"
import { createReadStream, statSync, writeFileSync } from "node:fs"
import { basename } from "node:path"

const [version, artifact, output] = process.argv.slice(2)
if (!version || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version))
  throw new Error("A stable X.Y.Z version is required")
const allowedNames = new Set([
  `Ditto-${version}-mac-arm64.zip`,
  `Ditto-${version}-win-x64.exe`,
])
if (!artifact || !allowedNames.has(basename(artifact)) || !output)
  throw new Error(
    "Expected the matching Apple silicon ZIP or Windows x64 installer and output path"
  )
const stat = statSync(artifact)
if (!stat.isFile() || stat.size === 0)
  throw new Error("Update artifact is empty or not a file")
const hash = createHash("sha512")
for await (const chunk of createReadStream(artifact)) hash.update(chunk)
const sha512 = hash.digest("base64")
const name = basename(artifact)
writeFileSync(
  output,
  JSON.stringify(
    {
      version,
      files: [{ url: name, sha512, size: stat.size }],
      path: name,
      sha512,
      releaseDate: new Date().toISOString(),
    },
    null,
    2
  ) + "\n"
)
