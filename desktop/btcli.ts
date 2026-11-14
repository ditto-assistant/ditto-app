import { constants } from "node:fs"
import { access, readdir } from "node:fs/promises"
import { homedir } from "node:os"
import { delimiter, join } from "node:path"

/**
 * Whether the Bittensor CLI (`btcli`) is installed, so Sign in with Bittensor
 * can offer "Sign with btcli" (DITTO-2803). This only looks for an
 * executable file by name: it never runs btcli, spawns a shell, or reads a
 * wallet. The person runs `btcli wallet sign` themselves and pastes the
 * signature back.
 *
 * A Mac app launched from the Dock gets a minimal PATH, so the usual pip,
 * pipx, Homebrew and uv install locations are checked as well. On Windows,
 * `pip install --user` and the python.org per-user installer put scripts in a
 * folder named for the Python version, which is often not on PATH; those
 * folders are listed, never run.
 */

export type ExecutableLookup = {
  pathEnv?: string
  platform?: NodeJS.Platform
  home?: string
  /** Windows `%APPDATA%`; defaults to the environment's. */
  appData?: string
  /** Windows `%LOCALAPPDATA%`; defaults to the environment's. */
  localAppData?: string
  /** Resolves when the file exists and is executable; overridable for tests. */
  canExecute?: (file: string, platform: NodeJS.Platform) => Promise<boolean>
  /** The entry names in a directory, [] when it is missing; overridable for tests. */
  listDirectory?: (dir: string) => Promise<string[]>
}

/** What Windows runs by extension; it has no execute bit to check. */
const WINDOWS_EXECUTABLE = /\.(exe|cmd|bat)$/i
const WINDOWS_BTCLI_NAMES = ["btcli.exe", "btcli.cmd", "btcli.bat"]

/**
 * On Windows `access(X_OK)` only says the file exists, so a file counts as a
 * program only when its extension is one Windows runs.
 */
export async function canExecuteFile(
  file: string,
  platform: NodeJS.Platform = process.platform
): Promise<boolean> {
  if (platform === "win32" && !WINDOWS_EXECUTABLE.test(file)) return false
  try {
    await access(file, platform === "win32" ? constants.F_OK : constants.X_OK)
    return true
  } catch {
    return false
  }
}

const listDirectory = async (dir: string): Promise<string[]> => {
  try {
    return await readdir(dir)
  } catch {
    return []
  }
}

export function btcliSearchDirectories(
  options: Pick<ExecutableLookup, "pathEnv" | "platform" | "home"> = {}
): string[] {
  const platform = options.platform ?? process.platform
  const home = options.home ?? homedir()
  const fromPath = (options.pathEnv ?? process.env.PATH ?? "")
    .split(platform === "win32" ? ";" : delimiter)
    .map((dir) => dir.trim())
    .filter(Boolean)
  const common =
    platform === "win32"
      ? [join(home, ".local", "bin")]
      : [
          join(home, ".local", "bin"),
          join(home, ".cargo", "bin"),
          "/opt/homebrew/bin",
          "/usr/local/bin",
          "/usr/bin",
        ]
  return [...new Set([...fromPath, ...common])]
}

/**
 * `%APPDATA%\Python\Python3*\Scripts` (pip --user) and
 * `%LOCALAPPDATA%\Programs\Python\Python3*\Scripts` (per-user python.org
 * install), newest version first.
 */
export async function windowsPythonScriptDirectories(
  options: Pick<
    ExecutableLookup,
    "appData" | "localAppData" | "listDirectory"
  > = {}
): Promise<string[]> {
  const list = options.listDirectory ?? listDirectory
  const appData = options.appData ?? process.env.APPDATA
  const localAppData = options.localAppData ?? process.env.LOCALAPPDATA
  const roots = [
    appData ? join(appData, "Python") : "",
    localAppData ? join(localAppData, "Programs", "Python") : "",
  ].filter(Boolean)
  const dirs: string[] = []
  for (const root of roots) {
    const versions = (await list(root))
      .filter((name) => /^python3/i.test(name))
      .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
    for (const version of versions) dirs.push(join(root, version, "Scripts"))
  }
  return dirs
}

export async function findBtcli(
  options: ExecutableLookup = {}
): Promise<string | null> {
  const platform = options.platform ?? process.platform
  const canExecute = options.canExecute ?? canExecuteFile
  const names = platform === "win32" ? WINDOWS_BTCLI_NAMES : ["btcli"]
  const dirs =
    platform === "win32"
      ? [
          ...new Set([
            ...btcliSearchDirectories(options),
            ...(await windowsPythonScriptDirectories(options)),
          ]),
        ]
      : btcliSearchDirectories(options)
  for (const dir of dirs) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (await canExecute(candidate, platform)) return candidate
    }
  }
  return null
}

/** The renderer learns only yes or no, not where btcli lives. */
export async function btcliAvailable(
  options: ExecutableLookup = {}
): Promise<boolean> {
  return (await findBtcli(options)) !== null
}
