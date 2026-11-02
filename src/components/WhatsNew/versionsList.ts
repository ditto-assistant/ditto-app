import type { Component } from "solid-js"
import type { VersionNotes } from "./versions/schema"
import { lazyVersionNotes } from "./versions/VersionNotesView"

export interface VersionEntry {
  version: string
  Component: Component
}

// Non-eager glob: every version's JSON stays its own lazy-loaded chunk, same
// as the old per-version TSX components.
const versionModules = import.meta.glob<{ default: VersionNotes }>(
  "./versions/*.json"
)

const versionFromPath = (path: string) =>
  path.replace("./versions/", "").replace(".json", "")

const compareVersions = (a: string, b: string) => {
  const pa = a.split(".").map((n) => parseInt(n, 10))
  const pb = b.split(".").map((n) => parseInt(n, 10))
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0)
    if (diff !== 0) return diff
  }
  return 0
}

export const ALL_VERSIONS_NEWEST_FIRST: VersionEntry[] = Object.entries(
  versionModules
)
  .map(([path, loader]) => ({
    version: versionFromPath(path),
    Component: lazyVersionNotes(loader),
  }))
  .sort((a, b) => compareVersions(b.version, a.version))

export const VERSION_COMPONENTS_BY_VERSION: Record<string, Component> =
  Object.fromEntries(
    ALL_VERSIONS_NEWEST_FIRST.map((entry) => [entry.version, entry.Component])
  )
