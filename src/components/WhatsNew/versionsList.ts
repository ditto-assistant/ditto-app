import { type Component, createComponent, lazy } from "solid-js"

export interface VersionEntry {
  version: string
  Component: Component
}

const versionModules = import.meta.glob<{ default: Component }>(
  "./versions/V[0-9]*.tsx"
)

const versionFromPath = (path: string) =>
  path.replace("./versions/V", "").replace(".tsx", "").replace(/_/g, ".")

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
    // Each mount owns its lazy request. Resetting a release-note error boundary
    // therefore invokes the loader again instead of reusing a rejected promise.
    Component: ((props) => createComponent(lazy(loader), props)) as Component,
  }))
  .sort((a, b) => compareVersions(b.version, a.version))

export const VERSION_COMPONENTS_BY_VERSION: Record<string, Component> =
  Object.fromEntries(
    ALL_VERSIONS_NEWEST_FIRST.map((entry) => [entry.version, entry.Component])
  )
