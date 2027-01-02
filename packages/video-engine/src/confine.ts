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

/**
 * Whether a path still holds a "..". After a link that is not the folder the
 * text suggests, so such a path is never inside anything.
 */
const climbs = (path: string) =>
  path.split(sep === "\\" ? /[\\/]/ : "/").includes("..")

/** Whether a file really is one of `roots` or in one. */
export function leadsInside(file: string, roots: string[]): boolean {
  if ([file, ...roots].some(climbs)) return false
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

/**
 * A file the caller named: anywhere, unless its path goes through the work dir,
 * however that is spelled. Then it has to stay there.
 */
export function callerFile(file: string, work: string): string {
  const unknown = climbs(file) || finalPath(resolve(work)) === null
  for (let at = resolve(file); ; at = dirname(at)) {
    if (unknown || leadsInside(at, [work])) return confineFile(file, work)
    if (at === dirname(at)) return file
  }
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

/** A URL's host and port, as the browser's resolver rules name it. */
export function addressOf(url: string): string {
  const { hostname, port, protocol } = new URL(url)
  return `${hostname}:${port || (/^(https|wss):$/.test(protocol) ? 443 : 80)}`
}

/**
 * Chromium flags that let a browser reach only `addresses`: a host and port, or
 * a host for any port. The browser applies them to everything it connects to,
 * also for redirects and for workers, which do not pass a page's fence. A proxy
 * would look names up by itself, so none is used, and WebRTC's own datagrams
 * are off.
 */
export function onlyAddresses(...addresses: string[]): string[] {
  // Each one becomes part of a rule.
  const bad = addresses.find(
    (a) => !/^(\[[\da-f:]+\]|[\da-z.-]+)(:\d{1,5})?$/i.test(a)
  )
  if (bad !== undefined)
    throw new Error(`${JSON.stringify(bad)} is not a host and port`)
  return [
    `--host-resolver-rules=${[...addresses.map((a) => `MAP ${a} ${a}`), "MAP * ~NOTFOUND"].join(", ")}`,
    "--no-proxy-server",
    "--force-webrtc-ip-handling-policy=disable_non_proxied_udp",
  ]
}

/**
 * Keeps the pages of a context to the URLs `allows` accepts, with a clear error
 * for each other one. The browser's own limit is onlyAddresses.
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
