import { constants } from "node:fs"
import { access } from "node:fs/promises"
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
 * pipx, Homebrew and uv install locations are checked as well.
 */

export type ExecutableLookup = {
  pathEnv?: string
  platform?: NodeJS.Platform
  home?: string
  /** Resolves when the file exists and is executable; overridable for tests. */
  canExecute?: (file: string) => Promise<boolean>
}

const defaultCanExecute = async (file: string) => {
  try {
    await access(file, constants.X_OK)
    return true
  } catch {
    return false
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

export async function findBtcli(
  options: ExecutableLookup = {}
): Promise<string | null> {
  const platform = options.platform ?? process.platform
  const canExecute = options.canExecute ?? defaultCanExecute
  const names =
    platform === "win32" ? ["btcli.exe", "btcli.cmd", "btcli"] : ["btcli"]
  for (const dir of btcliSearchDirectories(options)) {
    for (const name of names) {
      const candidate = join(dir, name)
      if (await canExecute(candidate)) return candidate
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
