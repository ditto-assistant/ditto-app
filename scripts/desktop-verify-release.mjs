// Validate the downloaded draft bytes and GitHub's records immediately before
// publishing. This script cannot make a release public.
import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { basename } from "node:path"

const [releaseFile, metadataFile, zip, tag, source, expectedSha256] =
  process.argv.slice(2)
const match =
  /^desktop-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-[0-9a-f]{9}$/.exec(
    tag ?? ""
  )
if (
  !match ||
  !/^[0-9a-f]{40}$/.test(source ?? "") ||
  !tag.endsWith(source.slice(0, 9))
)
  throw new Error("Invalid tag or source commit")
if (!/^[0-9a-f]{64}$/.test(expectedSha256 ?? ""))
  throw new Error("Expected the reviewed ZIP SHA-256")
const version = match[1]
const zipName = `Ditto-${version}-mac-arm64.zip`
if (basename(zip ?? "") !== zipName) throw new Error("Unexpected ZIP name")
const release = JSON.parse(readFileSync(releaseFile, "utf8"))
if (
  release.tag_name !== tag ||
  release.draft !== true ||
  release.prerelease !== false ||
  !release.body?.includes(`Built from ditto-app ${source}.`)
)
  throw new Error(
    "Release is not the expected stable draft from the reviewed source"
  )
const required = [
  zipName,
  `Ditto-${version}-mac-arm64.dmg`,
  "SHA256SUMS.txt",
  "latest-mac.yml",
]
if (
  !Array.isArray(release.assets) ||
  release.assets.length !== required.length ||
  required.some(
    (name) =>
      release.assets.filter(
        (asset) => asset.name === name && asset.state === "uploaded"
      ).length !== 1
  )
)
  throw new Error("Draft has missing, duplicated, or unexpected assets")
const bytes = readFileSync(zip)
const sha256 = createHash("sha256").update(bytes).digest("hex")
const sha512 = createHash("sha512").update(bytes).digest("base64")
const asset = release.assets.find((item) => item.name === zipName)
if (
  sha256 !== expectedSha256 ||
  asset.size !== statSync(zip).size ||
  asset.digest !== `sha256:${sha256}`
)
  throw new Error("ZIP differs from the reviewed or GitHub-recorded bytes")
const metadataBytes = readFileSync(metadataFile)
const metadataAsset = release.assets.find(
  (item) => item.name === "latest-mac.yml"
)
if (
  metadataAsset.size !== metadataBytes.length ||
  metadataAsset.digest !==
    `sha256:${createHash("sha256").update(metadataBytes).digest("hex")}`
)
  throw new Error("Update metadata differs from GitHub's recorded bytes")
const metadata = JSON.parse(metadataBytes)
if (
  metadata.version !== version ||
  metadata.path !== zipName ||
  metadata.sha512 !== sha512 ||
  metadata.files?.length !== 1 ||
  metadata.files[0].url !== zipName ||
  metadata.files[0].sha512 !== sha512 ||
  metadata.files[0].size !== bytes.length
)
  throw new Error("Update metadata does not match the ZIP")
console.log(`Verified draft ${tag}, source ${source} and ZIP SHA-256 ${sha256}`)
