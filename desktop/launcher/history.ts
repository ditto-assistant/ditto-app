import { execFile } from "node:child_process"
import { posix } from "node:path"
import type { LauncherApp, UsageEntry } from "./model"
import { decayed } from "./rank"

const DATE = /(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) \+0000/g
const AT_ONCE = 8

/**
 * How much an app is used, from what macOS keeps about it: the days it was
 * opened, where recent ones count most, and the total as a nudge between apps
 * opened on the same days. Undefined when macOS has nothing.
 */
export function parseAppHistory(
  mdls: string,
  now: number
): UsageEntry | undefined {
  const times = (text = "") =>
    [...text.matchAll(DATE)]
      .map(([, day, time]) => Date.parse(`${day}T${time}Z`))
      .filter((at) => Number.isFinite(at) && at <= now)
  const listed = times(/kMDItemUsedDates\s*=\s*\(([^)]*)\)/.exec(mdls)?.[1])
  const days = listed.length
    ? listed
    : times(/kMDItemLastUsedDate\s*=.*/.exec(mdls)?.[0])
  if (days.length === 0) return undefined
  const opened = Number(/kMDItemUseCount\s*=\s*(\d+)/.exec(mdls)?.[1] ?? 0)
  const recent = days.reduce(
    (sum, at) => sum + decayed({ score: 1, at }, now),
    0
  )
  return { score: recent * (1 + Math.log10(1 + opened) / 4), at: now }
}

const mdls = (path: string): Promise<string> =>
  new Promise((resolve) => {
    execFile(
      "/usr/bin/mdls",
      [
        ...["-name", "kMDItemUsedDates"],
        ...["-name", "kMDItemUseCount"],
        ...["-name", "kMDItemLastUsedDate"],
        path,
      ],
      { timeout: 3000 },
      (error, stdout) => resolve(error ? "" : stdout)
    )
  })

/** macOS's own record of how often each app is opened, by app id. */
export async function readAppHistory(
  apps: readonly LauncherApp[],
  read: (path: string) => Promise<string> = mdls
): Promise<Map<string, UsageEntry>> {
  const now = Date.now()
  const history = new Map<string, UsageEntry>()
  const queue = [...apps]
  const next = async (): Promise<void> => {
    const app = queue.shift()
    if (!app) return
    // Safari's real folder is hidden; its history is kept under /Applications.
    const paths = app.id.startsWith("/System/Cryptexes/")
      ? [app.id, posix.join("/Applications", posix.basename(app.id))]
      : [app.id]
    for (const path of paths) {
      const used = parseAppHistory(await read(path), now)
      if (used && used.score > (history.get(app.id)?.score ?? 0))
        history.set(app.id, used)
    }
    return next()
  }
  await Promise.all(Array.from({ length: AT_ONCE }, next))
  return history
}
