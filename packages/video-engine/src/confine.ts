/**
 * What a render may reach. VIDEO_ENGINE_CONFINE=1 (set by Ditto Desktop) keeps
 * every file it reads or writes in the project and work dir; the network
 * fences apply to everyone.
 */
import { lstatSync, mkdirSync, readdirSync, realpathSync } from "node:fs"
import { dirname, resolve, sep } from "node:path"
import type { BrowserContext } from "playwright"

export const confined = () => process.env.VIDEO_ENGINE_CONFINE === "1"

/** Whether an existing file, links followed, is one of `roots` or in one. */
export function leadsInside(file: string, roots: string[]): boolean {
  const real = (path: string) => {
    try {
      return realpathSync.native(path)
    } catch {
      return null
    }
  }
  const target = real(file)
  return (
    target !== null &&
    roots.some((r) => {
      const root = real(r)
      return (
        root !== null &&
        (target === root ||
          target.startsWith(root.endsWith(sep) ? root : root + sep))
      )
    })
  )
}

/** The folders of a work dir that stages write in and read back. */
const STAGE_DIRS = ["audio", "rec", "chrome", "build", "film", "out"]

/** The first link in the stages' folders that leads out of `roots`, if any. */
export function linkOutOfWork(work: string, roots: string[]): string | null {
  const pending = STAGE_DIRS.map((name) => resolve(work, name))
  for (let path = pending.pop(); path; path = pending.pop()) {
    const at = lstatSync(path, { throwIfNoEntry: false })
    if (at?.isSymbolicLink()) {
      if (!leadsInside(path, roots)) return path
    } else if (at?.isDirectory())
      for (const entry of readdirSync(path, { withFileTypes: true }))
        if (entry.isDirectory() || entry.isSymbolicLink())
          pending.push(resolve(path, entry.name))
  }
  return null
}

/**
 * A file the engine is about to write in the work dir, with its folder made.
 * Confined, neither the folder nor the file may be a link that leads away.
 */
export function outputFile(work: string, ...parts: string[]): string {
  const file = resolve(work, ...parts)
  if (confined()) {
    // Each folder in turn: mkdir would follow a link to make the next one.
    let dir = resolve(work)
    for (const name of parts.join("/").split("/").slice(0, -1)) {
      dir = resolve(dir, name)
      mkdirSync(dir, { recursive: true })
      if (!leadsInside(dir, [work]))
        throw new Error(`${dir} leads outside the work dir`)
    }
    if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink())
      throw new Error(`${file} must not be a link`)
  }
  mkdirSync(dirname(file), { recursive: true })
  return file
}

/** The origin of a URL, or null when it is not one. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/** Keeps the pages of a context to the addresses `allows` accepts. */
export async function fence(
  ctx: BrowserContext,
  allows: (url: URL) => boolean
): Promise<void> {
  await ctx.route(
    (url) => !allows(url),
    (r) => r.abort()
  )
  // Requests are routed without web sockets, which have their own route.
  await ctx.routeWebSocket(
    (url) => !allows(url),
    (ws) => ws.close()
  )
}
