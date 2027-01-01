import { execFile } from "node:child_process"
import { readFile, stat } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { ListCache } from "./listCache"
import type { LauncherApp, LauncherProfile } from "./model"
import {
  type Call,
  type ChatComputer,
  type ComputerSession,
  findProcess,
  findWindow,
  LOOK,
} from "./openChat"

/** Where each Chrome keeps its profiles, by app name. */
const BROWSERS: Record<string, string> = {
  "Google Chrome": "Google/Chrome",
  "Google Chrome Beta": "Google/Chrome Beta",
  "Google Chrome Dev": "Google/Chrome Dev",
  "Google Chrome Canary": "Google/Chrome Canary",
}

const text = (value: unknown): string =>
  typeof value === "string" ? value.trim().slice(0, 200) : ""

const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

/**
 * The name in Chrome's Profiles menu, which is not always the one its profile
 * button shows: "Sam (Work)" for the account Sam in a profile called Work.
 * The rules are Chrome's own, from profile_attributes_entry.cc.
 */
function menuName(
  row: Record<string, unknown>,
  all: readonly Record<string, unknown>[]
): string {
  const accountOf = (of: typeof row) =>
    text(of.gaia_given_name) || text(of.gaia_name)
  const localOf = (of: typeof row) => text(of.enterprise_label) || text(of.name)
  const account = accountOf(row)
  const local = localOf(row)
  if (!account) return local
  if (same(account, local)) return account
  const both =
    row.is_using_default_name !== true ||
    text(row.enterprise_label) !== "" ||
    all.some(
      (other) =>
        other !== row &&
        accountOf(other) === account &&
        (same(account, localOf(other)) || other.is_using_default_name === true)
    )
  return both ? `${account} (${local})` : account
}

/** The profiles listed in Chrome's "Local State" file. */
export function parseProfiles(
  localState: unknown,
  app: LauncherApp
): Omit<LauncherProfile, "nickname">[] {
  const cache = (
    localState as { profile?: { info_cache?: unknown } } | null | undefined
  )?.profile?.info_cache
  if (!cache || typeof cache !== "object") return []
  const all = Object.values(cache).filter(
    (row): row is Record<string, unknown> => !!row && typeof row === "object"
  )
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
        menuName: menuName(row, all),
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

const SWITCH_MS = 10_000

/**
 * Goes to the window a profile has open, through Chrome's own Profiles menu,
 * which opens one only when there is none. Chrome's command line can't do this:
 * it always adds a window. False when nothing was chosen in the menu, such as
 * when Chrome is closed, its menus are in another language, or Ditto may not
 * use other apps. It never asks for that.
 */
export async function switchToProfile(
  profile: Pick<LauncherProfile, "appId" | "browser" | "menuName">,
  getComputer: () => ChatComputer,
  now: () => number = Date.now
): Promise<boolean> {
  if (!profile.menuName) return false
  const deadline = now() + SWITCH_MS
  let session: ComputerSession | undefined
  try {
    const computer = getComputer()
    if (computer.localPolicy?.status().localStopped) return false
    await computer.prepare()
    if (!(await computer.status()).accessibility) return false
    const live = await computer.prepareLiveCall(() => now() < deadline, {
      screen: false,
    })
    const active = await live.createSession()
    session = active
    const call: Call = (tool, args) => active.call(`computer_${tool}`, args)
    const pid = await findProcess(call, {
      id: profile.appId,
      name: profile.browser,
    })
    const window = pid ? await findWindow(call, pid) : null
    if (!pid || !window) return false
    const target = { pid, window_id: window.id }
    // Chrome can't bring itself forward from behind another app.
    await call("bring_to_front", target)
    // The driver takes the next action only after a look.
    await call("get_window_state", { ...target, ...LOOK, max_elements: 1 })
    const { isError } = await call("click", {
      ...target,
      menu: ["Profiles", profile.menuName],
    })
    return !isError
  } catch {
    return false
  } finally {
    session?.close()
  }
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
