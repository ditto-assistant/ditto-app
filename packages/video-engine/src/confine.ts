/**
 * What a render may reach. VIDEO_ENGINE_CONFINE=1 (set by Ditto Desktop) keeps
 * every file it reads or writes in the project and work dir; the network
 * fences apply to everyone.
 */
import {
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  statSync,
} from "node:fs"
import { basename, dirname, join, resolve, sep } from "node:path"
import type { BrowserContext } from "playwright"

export const confined = () => process.env.VIDEO_ENGINE_CONFINE === "1"

export class ConfineError extends Error {}

/**
 * Where a path really ends up, every link followed and spelled as on the disk,
 * also when it does not exist yet. null when that cannot be told, as for a
 * link to nowhere: writing there would create its target.
 */
function finalPath(path: string): string | null {
  try {
    return realpathSync.native(path)
  } catch {
    let isThere = true
    try {
      isThere = lstatSync(path, { throwIfNoEntry: false }) !== undefined
    } catch {}
    const parent = dirname(path)
    if (isThere || parent === path) return null
    const above = finalPath(parent)
    return above && join(above, basename(path))
  }
}

/** Whether a file really is one of `roots` or in one. */
export function leadsInside(file: string, roots: string[]): boolean {
  const target = finalPath(resolve(file))
  return (
    target !== null &&
    roots.some((r) => {
      const root = finalPath(resolve(r))
      return (
        root !== null &&
        (target === root ||
          target.startsWith(root.endsWith(sep) ? root : root + sep))
      )
    })
  )
}

/**
 * The one check for files a stage reads or writes (python/confine.py is its
 * twin): confined, `file` must really be in one of `roots`. Returns it.
 */
export function confineFile(file: string, ...roots: string[]): string {
  if (confined() && !leadsInside(file, roots))
    throw new ConfineError(`${file} leads outside the project`)
  return file
}

/** A file of the work dir to read. It may be missing. */
export const workFile = (work: string, ...parts: string[]) =>
  confineFile(resolve(work, ...parts), work)

/** A file to write in the work dir, with its folder made. */
export function outputFile(work: string, ...parts: string[]): string {
  const file = workFile(work, ...parts)
  mkdirSync(dirname(file), { recursive: true })
  return file
}

/** A file the caller named: anywhere, unless it claims to be in the work dir. */
export function callerFile(file: string, work: string): string {
  return resolve(file).startsWith(resolve(work) + sep)
    ? confineFile(file, work)
    : file
}

/** The folders of a work dir that stages write in and read back. */
const STAGE_DIRS = ["audio", "rec", "chrome", "build", "film", "lifts", "out"]

/**
 * The first link in the stages' folders that leads out of the work dir. An
 * early, clear error: each file is checked again as it is used.
 */
export function linkOutOfWork(work: string): string | null {
  const pending = STAGE_DIRS.map((name) => resolve(work, name))
  const seen = new Set<string>()
  for (let path = pending.pop(); path; path = pending.pop()) {
    if (!lstatSync(path, { throwIfNoEntry: false })) continue
    const real = finalPath(path)
    if (!real || !leadsInside(path, [work])) return path
    if (seen.has(real) || !statSync(real).isDirectory()) continue
    seen.add(real)
    for (const entry of readdirSync(real, { withFileTypes: true }))
      if (entry.isDirectory() || entry.isSymbolicLink())
        pending.push(resolve(real, entry.name))
  }
  return null
}

/** The origin of a URL, or null when it is not one. */
export function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/**
 * Chromium flags that let a browser reach only `hosts`. Redirects do not pass
 * a page's fence, so the browser itself must not find any other host.
 */
export const onlyHosts = (...hosts: string[]) => [
  `--host-resolver-rules=${["MAP * ~NOTFOUND", ...hosts.map((h) => `EXCLUDE ${h}`)].join(", ")}`,
]

/**
 * Keeps the pages of a context, and their service workers, to the addresses
 * `allows` accepts.
 */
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
