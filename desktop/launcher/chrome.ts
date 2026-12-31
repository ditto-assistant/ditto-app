import { execFile } from "node:child_process"
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { ListCache } from "./listCache"
import type { LauncherApp, LauncherProfile } from "./model"

/** Where each Chrome keeps its profiles, by app name. */
const BROWSERS: Record<string, string> = {
  "Google Chrome": "Google/Chrome",
  "Google Chrome Beta": "Google/Chrome Beta",
  "Google Chrome Dev": "Google/Chrome Dev",
  "Google Chrome Canary": "Google/Chrome Canary",
}

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim().slice(0, 200) : ""

/** The profiles listed in Chrome's "Local State" file. */
export function parseProfiles(
  localState: unknown,
  app: LauncherApp
): Omit<LauncherProfile, "nickname">[] {
  const cache = (
    localState as { profile?: { info_cache?: unknown } } | null | undefined
  )?.profile?.info_cache
  if (!cache || typeof cache !== "object") return []
  return Object.entries(cache).flatMap(([directory, value]) => {
    // Its folder name goes on a command line, so nothing but a plain name.
    if (!/^[\w][\w .-]{0,99}$/.test(directory)) return []
    if (!value || typeof value !== "object") return []
    const row = value as Record<string, unknown>
    if (row.is_ephemeral === true || row.is_omitted_from_profile_list === true)
      return []
    // Chrome shows the account's name until the person names the profile.
    const account = text(row.gaia_given_name) || text(row.gaia_name)
    const name =
      (row.is_using_default_name === true && account) ||
      text(row.name) ||
      account ||
      directory
    return [
      {
        id: `${app.name}/${directory}`,
        appId: app.id,
        browser: app.name,
        directory,
        name,
        email: text(row.user_name),
        activeAt: typeof row.active_time === "number" ? row.active_time : 0,
      },
    ]
  })
}

/** Read again only once Chrome has written its file again. */
export async function readProfiles(
  apps: readonly LauncherApp[],
  lists: ListCache,
  support = join(homedir(), "Library", "Application Support")
): Promise<Omit<LauncherProfile, "nickname">[]> {
  const found = await Promise.all(
    apps.map(async (app) => {
      if (!Object.hasOwn(BROWSERS, app.name)) return []
      const file = join(support, BROWSERS[app.name], "Local State")
      const profiles = await lists.refresh({
        key: `profiles:${app.id}`,
        stamp: async () => {
          const { ino, mtimeMs, size } = await stat(file)
          return `${ino}:${mtimeMs}:${size}`
        },
        // Caught mid-write, the last list stays until the next look.
        read: async () =>
          parseProfiles(JSON.parse(await readFile(file, "utf8")), app),
      })
      return profiles ?? []
    })
  )
  return found.flat()
}

/**
 * Opens a profile, or a link in it. `-n` is what makes macOS pass the arguments
 * on when Chrome is already running: the second copy hands them over and quits.
 */
export function openProfile(
  profile: Pick<LauncherProfile, "appId" | "directory">,
  url: string | null,
  run: typeof execFile = execFile
): Promise<boolean> {
  return new Promise((resolve) => {
    run(
      "/usr/bin/open",
      [
        ...["-n", "-a", profile.appId, "--args"],
        `--profile-directory=${profile.directory}`,
        ...(url ? [url] : []),
      ],
      { timeout: 15_000 },
      (error) => resolve(!error)
    )
  })
}
