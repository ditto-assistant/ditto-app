// A stable release must move forwards even when GitHub's latest release is
// chosen by publication history. Never republish a version with new bytes.
import { readFileSync } from "node:fs"

const [candidate, latestFile] = process.argv.slice(2)
const parse = (value) => {
  if (!/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value ?? ""))
    throw new Error("Expected a stable desktop version")
  return value.split(".").map(BigInt)
}
const next = parse(candidate)
if (latestFile) {
  const latest = JSON.parse(readFileSync(latestFile, "utf8"))
  if (latest.draft !== false || latest.prerelease !== false)
    throw new Error("Latest release is not stable")
  const match =
    /^desktop-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-[0-9a-f]{9}$/.exec(
      latest.tag_name ?? ""
    )
  if (!match)
    throw new Error("Latest release does not use the desktop version contract")
  const old = parse(match[1])
  const firstDifference = next.findIndex((part, i) => part !== old[i])
  if (firstDifference === -1 || next[firstDifference] < old[firstDifference])
    throw new Error(
      "Stable desktop version must be newer than the latest published release"
    )
}
