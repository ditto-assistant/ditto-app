// The public release repository contains unrelated drafts and prereleases. Only
// a published stable release with the exact platform assets is eligible.
const RELEASE_HOST =
  "https://github.com/ditto-assistant/ditto-desktop-releases/releases/download"

type Version = [number, number, number]

function version(value: unknown): Version | null {
  if (
    typeof value !== "string" ||
    !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(value)
  )
    return null
  const parts = value.split(".").map(Number)
  if (!parts.every(Number.isSafeInteger)) return null
  return parts as Version
}

function newer(candidate: Version, current: Version): boolean {
  for (let i = 0; i < 3; i++) {
    if (candidate[i] !== current[i]) return candidate[i] > current[i]
  }
  return false
}

export interface UpdateRelease {
  version: string
  feedURL: string
  zipURL: string
}

function releaseAssetsForTarget(
  versionString: string,
  platform: string,
  arch: string
): { artifactName: string; feedName: string } | null {
  if (platform === "darwin" && arch === "arm64") {
    return {
      artifactName: `Ditto-${versionString}-mac-arm64.zip`,
      feedName: "latest-mac.yml",
    }
  }
  if (platform === "win32" && arch === "x64") {
    return {
      artifactName: `Ditto-${versionString}-win-x64.exe`,
      feedName: "latest.yml",
    }
  }
  return null
}

export function selectUpdateRelease(
  data: unknown,
  currentVersion: string,
  platform: string,
  arch: string
): UpdateRelease | null {
  if (
    !(platform === "darwin" && arch === "arm64") &&
    !(platform === "win32" && arch === "x64")
  )
    return null
  const current = version(currentVersion)
  if (!current) throw new Error("Invalid installed desktop version")
  if (!data || typeof data !== "object")
    throw new Error("Invalid desktop release")
  const release = data as Record<string, unknown>
  if (
    release.draft !== false ||
    release.prerelease !== false ||
    typeof release.published_at !== "string"
  )
    throw new Error("Desktop release is not published stable")
  if (typeof release.tag_name !== "string")
    throw new Error("Invalid desktop release tag")
  const match =
    /^desktop-v((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))-[0-9a-f]{9}$/.exec(
      release.tag_name
    )
  const next = version(match?.[1])
  if (!match || !next) throw new Error("Invalid desktop release tag")
  if (!newer(next, current)) return null
  if (!Array.isArray(release.assets))
    throw new Error("Missing desktop release assets")
  const targetAssets = releaseAssetsForTarget(match[1], platform, arch)
  if (!targetAssets) return null
  const base = `${RELEASE_HOST}/${release.tag_name}`
  const { artifactName, feedName } = targetAssets
  for (const name of [artifactName, feedName]) {
    const assets = release.assets.filter((asset: unknown) =>
      Boolean(
        asset &&
        typeof asset === "object" &&
        (asset as Record<string, unknown>).name === name
      )
    ) as Record<string, unknown>[]
    if (
      assets.length !== 1 ||
      assets[0].state !== "uploaded" ||
      assets[0].browser_download_url !== `${base}/${name}`
    )
      throw new Error(`Missing or invalid desktop release asset: ${name}`)
  }
  return {
    version: match[1],
    feedURL: `${base}/${feedName}`,
    zipURL: `${base}/${artifactName}`,
  }
}
