import { createHash } from "node:crypto"
import { type FSWatcher, watch } from "node:fs"
import { mkdir, readdir, readFile, stat, writeFile } from "node:fs/promises"
import { homedir } from "node:os"
import { basename, join } from "node:path"
import type { LauncherApp } from "./model"

export function macAppRoots(home = homedir()): string[] {
  return [
    "/Applications",
    join(home, "Applications"),
    "/System/Applications",
    // Safari lives on its own volume since macOS 13.
    "/System/Cryptexes/App/System/Applications",
    // Only for Finder; everything else in there is not opened by hand.
    "/System/Library/CoreServices/Finder.app",
  ]
}

/**
 * Every .app in the roots and one folder below them ("Utilities", a vendor's
 * folder). A bundle's own helpers are never listed. The first of two apps with
 * the same name wins, so the copy in /Applications beats the system's.
 */
export async function scanApps(
  roots: readonly string[]
): Promise<LauncherApp[]> {
  const found = await Promise.all(roots.map((root) => scan(root, 1)))
  const byName = new Map<string, LauncherApp>()
  for (const path of found.flat()) {
    const name = basename(path, ".app")
    if (!byName.has(name)) byName.set(name, { id: path, name })
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name))
}

async function scan(path: string, depth: number): Promise<string[]> {
  if (path.endsWith(".app")) {
    return (await stat(path).catch(() => null))?.isDirectory() ? [path] : []
  }
  const rows = await readdir(path, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(
    rows.map(async (row) => {
      if (row.name.startsWith(".")) return []
      const child = join(path, row.name)
      // Homebrew and Nix link apps into /Applications.
      if (row.name.endsWith(".app"))
        return row.isDirectory() || row.isSymbolicLink() ? [child] : []
      return depth > 0 && row.isDirectory() ? scan(child, depth - 1) : []
    })
  )
  return nested.flat()
}

/** Icons as PNG data URLs, kept on disk so a restart shows them at once. */
export class AppIcons {
  private readonly memory = new Map<string, { icon: string; mtimeMs: number }>()

  constructor(
    private readonly dir: () => string,
    private readonly render: (path: string) => Promise<Buffer | null>
  ) {}

  known(): Record<string, string> {
    return Object.fromEntries(
      [...this.memory].map(([id, { icon }]) => [id, icon])
    )
  }

  /** Loads what is missing or was updated, a few at a time, reporting in small batches. */
  async load(
    apps: readonly LauncherApp[],
    onIcons: (icons: Record<string, string>) => void
  ): Promise<void> {
    const queue = [...apps]
    while (queue.length > 0) {
      const batch = queue.splice(0, 12)
      const icons: Record<string, string> = {}
      await Promise.all(
        batch.map(async ({ id }) => {
          const mtimeMs = await stat(id).then(
            (info) => info.mtimeMs,
            () => null
          )
          if (mtimeMs === null || this.memory.get(id)?.mtimeMs === mtimeMs)
            return
          const png = await this.read(id, mtimeMs).catch(() => null)
          if (!png) return
          const icon = `data:image/png;base64,${png.toString("base64")}`
          icons[id] = icon
          this.memory.set(id, { icon, mtimeMs })
        })
      )
      if (Object.keys(icons).length > 0) onIcons(icons)
    }
  }

  private async read(path: string, mtimeMs: number): Promise<Buffer | null> {
    const key = createHash("sha256").update(`${path}\0${mtimeMs}`).digest("hex")
    const file = join(this.dir(), `${key}.png`)
    const cached = await readFile(file).catch(() => null)
    if (cached && cached.byteLength > 0) return cached
    const png = await this.render(path)
    if (!png || png.byteLength === 0) return null
    await mkdir(this.dir(), { recursive: true })
    await writeFile(file, png).catch(() => {})
    return png
  }
}

/** Calls back shortly after an app is installed, moved or removed. */
export function watchApps(
  roots: readonly string[],
  onChange: () => void,
  retryMs = 60_000
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined
  const changed = () => {
    clearTimeout(timer)
    timer = setTimeout(onChange, 1500)
  }
  const watchers = new Map<string, FSWatcher>()
  const arm = (root: string) => {
    try {
      // Recursive, since the scan also looks one folder down.
      const watcher = watch(root, { recursive: true }, changed)
      watchers.set(root, watcher)
      watcher.on("error", () => {
        watcher.close()
        watchers.delete(root)
      })
      return true
    } catch {
      return false
    }
  }
  for (const root of roots) arm(root)
  // A folder can come and go, e.g. ~/Applications.
  const rearm = setInterval(() => {
    for (const root of roots) if (!watchers.has(root) && arm(root)) changed()
  }, retryMs)
  rearm.unref()
  return () => {
    clearTimeout(timer)
    clearInterval(rearm)
    for (const watcher of watchers.values()) watcher.close()
  }
}
