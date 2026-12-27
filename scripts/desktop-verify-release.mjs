// Validate the downloaded draft bytes and GitHub's records immediately before
// publishing. This script cannot make a release public.
import { createHash } from "node:crypto"
import { readFileSync, statSync } from "node:fs"
import { basename } from "node:path"
import { gunzipSync } from "node:zlib"

// The DMG and SHA256SUMS.txt are checked too: the DMG is the file the
// downloads page links, so the bytes verified for Gatekeeper must be the bytes
// GitHub publishes (DITTO-2435).
const [
  releaseFile,
  metadataFile,
  zip,
  tag,
  source,
  expectedSha256,
  dmg,
  sums,
  blockmap,
] = process.argv.slice(2)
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
const dmgName = `Ditto-${version}-mac-arm64.dmg`
const blockmapName = `${zipName}.blockmap`
if (basename(zip ?? "") !== zipName) throw new Error("Unexpected ZIP name")
if (basename(dmg ?? "") !== dmgName) throw new Error("Unexpected DMG name")
if (basename(blockmap ?? "") !== blockmapName)
  throw new Error("Unexpected block map name")
if (basename(sums ?? "") !== "SHA256SUMS.txt")
  throw new Error("Unexpected checksum file name")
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
const requiredMac = [
  zipName,
  blockmapName,
  dmgName,
  "SHA256SUMS.txt",
  "latest-mac.yml",
]
const optionalWin = [
  `Ditto-${version}-win-x64.exe`,
  "SHA256SUMS-win.txt",
  "latest.yml",
]
const hasAllExpected = (names) =>
  Array.isArray(release.assets) &&
  release.assets.length === names.length &&
  names.every(
    (name) =>
      release.assets.filter(
        (asset) => asset.name === name && asset.state === "uploaded"
      ).length === 1
  )
if (
  !hasAllExpected(requiredMac) &&
  !hasAllExpected([...requiredMac, ...optionalWin])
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
// Bind the locally verified DMG and checksum file to GitHub's recorded bytes.
const recorded = (name, bytes) => {
  const item = release.assets.find((candidate) => candidate.name === name)
  if (
    item.size !== bytes.length ||
    item.digest !== `sha256:${createHash("sha256").update(bytes).digest("hex")}`
  )
    throw new Error(`${name} differs from GitHub's recorded bytes`)
}
// Installed apps use the block map to download only what changed. One that
// describes another ZIP would send every update back to a full download.
const blockmapBytes = readFileSync(blockmap)
recorded(blockmapName, blockmapBytes)
const blocks = JSON.parse(gunzipSync(blockmapBytes)).files
if (
  blocks?.length !== 1 ||
  blocks[0].offset !== 0 ||
  blocks[0].checksums.length !== blocks[0].sizes.length ||
  blocks[0].sizes.reduce((total, size) => total + size, 0) !== bytes.length
)
  throw new Error("Block map does not cover the ZIP")
const dmgBytes = readFileSync(dmg)
const dmgSha256 = createHash("sha256").update(dmgBytes).digest("hex")
recorded(dmgName, dmgBytes)
const sumsBytes = readFileSync(sums)
recorded("SHA256SUMS.txt", sumsBytes)
const listed = new Map()
for (const line of sumsBytes.toString("utf8").split("\n").filter(Boolean)) {
  const entry = /^([0-9a-f]{64}) [ *](\S+)$/.exec(line)
  if (!entry || listed.has(entry[2]))
    throw new Error("SHA256SUMS.txt has a malformed or duplicated line")
  listed.set(entry[2], entry[1])
}
if (
  listed.size !== 2 ||
  listed.get(dmgName) !== dmgSha256 ||
  listed.get(zipName) !== sha256
)
  throw new Error("SHA256SUMS.txt does not list exactly the DMG and ZIP bytes")
console.log(
  `Verified draft ${tag}, source ${source}, ZIP SHA-256 ${sha256} and DMG SHA-256 ${dmgSha256}`
)
