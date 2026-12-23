#!/usr/bin/env bun
/**
 * Keeps recently deployed JS and CSS chunks on the site after a release.
 *
 * Firebase Hosting serves only the files of the latest deploy, and nearly
 * every release renames hundreds of content-hashed chunks. A tab opened before
 * the release still asks for the old names when it first opens Settings, a
 * PDF, and so on. The service worker precaches the app shell only, so the host
 * has to answer those requests. This copies chunks retired within
 * RETAIN_HOURS into the build about to be deployed.
 *
 * STORE (persisted between runs by actions/cache) holds the chunk files and an
 * index of when each was retired; null means the latest deploy has it. An
 * empty or lost store only shortens the grace period: a tab whose chunk is
 * gone gets the "Update required" prompt, as before.
 *
 * Usage: bun scripts/release/retain-assets.ts <build dir> <store dir>
 */
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs"
import { join } from "node:path"

export const RETAIN_HOURS = 48

/** A content-hashed chunk directly in assets/: its name fixes its content. */
const HASHED_CHUNK = /^[^/\\]+-[\w-]{8,}\.(js|css)$/

export type AssetIndex = Record<string, string | null>

const readIndex = (path: string): AssetIndex => {
  if (!existsSync(path)) return {}
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as AssetIndex
    return parsed && typeof parsed === "object" ? parsed : {}
  } catch {
    console.warn("::warning::Unreadable asset index; starting a new one.")
    return {}
  }
}

/**
 * Adds retained chunks to `buildDir`, and records this build in `storeDir`.
 * A chunk counts as retired from the first deploy that lacks it, however long
 * it had been live before that.
 */
export function retainAssets(
  buildDir: string,
  storeDir: string,
  now = new Date()
): { current: number; retained: number; expired: number } {
  const buildAssets = join(buildDir, "assets")
  const storeAssets = join(storeDir, "assets")
  const indexPath = join(storeDir, "index.json")
  mkdirSync(storeAssets, { recursive: true })

  const current = readdirSync(buildAssets).filter((name) =>
    HASHED_CHUNK.test(name)
  )
  if (current.length === 0) throw new Error(`no chunks in ${buildAssets}`)

  const previous = readIndex(indexPath)
  const index: AssetIndex = {}
  for (const name of current) {
    copyFileSync(join(buildAssets, name), join(storeAssets, name))
    index[name] = null
  }

  let retained = 0
  let expired = 0
  const cutoff = now.getTime() - RETAIN_HOURS * 60 * 60 * 1000
  for (const [name, retiredAt] of Object.entries(previous)) {
    if (name in index || !HASHED_CHUNK.test(name)) continue
    const file = join(storeAssets, name)
    if (!existsSync(file)) continue
    const retired = retiredAt ?? now.toISOString()
    // An unreadable date compares false and expires.
    if (!(Date.parse(retired) >= cutoff)) {
      rmSync(file)
      expired += 1
      continue
    }
    copyFileSync(file, join(buildAssets, name))
    index[name] = retired
    retained += 1
  }
  // Files a damaged index no longer mentions would otherwise stay for good.
  for (const name of readdirSync(storeAssets)) {
    if (!(name in index)) rmSync(join(storeAssets, name))
  }
  writeFileSync(indexPath, JSON.stringify(index))
  return { current: current.length, retained, expired }
}

if (import.meta.main) {
  const [buildDir, storeDir] = process.argv.slice(2)
  if (!buildDir || !storeDir) {
    throw new Error("usage: retain-assets.ts <build dir> <store dir>")
  }
  const { current, retained, expired } = retainAssets(buildDir, storeDir)
  console.log(
    `chunks: ${current} in this build, ${retained} kept from earlier releases, ${expired} expired`
  )
}
