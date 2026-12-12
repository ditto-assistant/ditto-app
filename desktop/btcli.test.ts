import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { delimiter, join } from "node:path"
import { describe, expect, it } from "vitest"
import {
  btcliAvailable,
  btcliSearchDirectories,
  canExecuteFile,
  findBtcli,
} from "./btcli"

const executables = (...files: string[]) => {
  const set = new Set(files)
  const seen: string[] = []
  return {
    seen,
    canExecute: async (file: string) => {
      seen.push(file)
      return set.has(file)
    },
  }
}

describe("btcli lookup", () => {
  it("finds btcli on PATH", async () => {
    const fs = executables(join("/opt/venv/bin", "btcli"))
    await expect(
      findBtcli({
        pathEnv: ["/usr/bin", "/opt/venv/bin"].join(delimiter),
        platform: "darwin",
        home: "/Users/miner",
        canExecute: fs.canExecute,
      })
    ).resolves.toBe(join("/opt/venv/bin", "btcli"))
  })

  it("finds a pip --user install that a Dock-launched app's PATH misses", async () => {
    const home = "/Users/miner"
    const fs = executables(join(home, ".local", "bin", "btcli"))
    await expect(
      btcliAvailable({
        pathEnv: "/usr/bin:/bin",
        platform: "darwin",
        home,
        canExecute: fs.canExecute,
      })
    ).resolves.toBe(true)
  })

  it("answers false when btcli is nowhere", async () => {
    const fs = executables()
    await expect(
      btcliAvailable({
        pathEnv: "/usr/bin",
        platform: "linux",
        home: "/home/miner",
        canExecute: fs.canExecute,
      })
    ).resolves.toBe(false)
    // Only names "btcli" are probed; nothing is run, no wallet is read.
    expect(fs.seen.every((file) => file.endsWith("btcli"))).toBe(true)
    expect(fs.seen.some((file) => file.includes(".bittensor"))).toBe(false)
  })

  it("probes Windows executable names", async () => {
    const fs = executables(join("C:\\Python\\Scripts", "btcli.exe"))
    await expect(
      findBtcli({
        pathEnv: "C:\\Python\\Scripts;C:\\Windows",
        platform: "win32",
        home: "C:\\Users\\miner",
        canExecute: fs.canExecute,
      })
    ).resolves.toBe(join("C:\\Python\\Scripts", "btcli.exe"))
  })

  it("does not count a bare btcli file on Windows", async () => {
    // Windows runs files by extension; X_OK there only checks existence.
    const fs = executables(join("C:\\Tools", "btcli"))
    await expect(
      findBtcli({
        pathEnv: "C:\\Tools",
        platform: "win32",
        home: "C:\\Users\\miner",
        appData: "",
        localAppData: "",
        canExecute: fs.canExecute,
      })
    ).resolves.toBeNull()
    expect(fs.seen.every((file) => /\.(exe|cmd|bat)$/.test(file))).toBe(true)
  })

  it("accepts a Windows file only with an executable extension", async () => {
    const dir = await mkdtemp(join(tmpdir(), "btcli-"))
    try {
      const bare = join(dir, "btcli")
      const exe = join(dir, "btcli.exe")
      await writeFile(bare, "")
      await chmod(bare, 0o755)
      await writeFile(exe, "")
      await chmod(exe, 0o644)
      await expect(canExecuteFile(bare, "win32")).resolves.toBe(false)
      await expect(canExecuteFile(exe, "win32")).resolves.toBe(true)
      await expect(
        canExecuteFile(join(dir, "nope.exe"), "win32")
      ).resolves.toBe(false)
      // Windows does not implement POSIX execute bits.
      if (process.platform === "win32") return
      await expect(canExecuteFile(bare, "linux")).resolves.toBe(true)
      await expect(canExecuteFile(exe, "linux")).resolves.toBe(false)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it("finds pip's per-user Scripts folders on Windows without running anything", async () => {
    const appData = "C:\\Users\\miner\\AppData\\Roaming"
    const localAppData = "C:\\Users\\miner\\AppData\\Local"
    const listed: string[] = []
    const folders: Record<string, string[]> = {
      [join(appData, "Python")]: ["Python27", "Python311", "Python312"],
      [join(localAppData, "Programs", "Python")]: ["Python313", "Launcher"],
    }
    const listDirectory = async (dir: string) => {
      listed.push(dir)
      return folders[dir] ?? []
    }
    const userInstall = join(appData, "Python", "Python311", "Scripts")
    const fs = executables(join(userInstall, "btcli.exe"))
    const lookup = {
      pathEnv: "C:\\Windows",
      platform: "win32" as const,
      home: "C:\\Users\\miner",
      appData,
      localAppData,
      listDirectory,
      canExecute: fs.canExecute,
    }
    await expect(findBtcli(lookup)).resolves.toBe(
      join(userInstall, "btcli.exe")
    )
    // Only the two Python roots are listed, newest Python 3 first, no Python 2.
    expect(listed).toEqual(Object.keys(folders))
    expect(fs.seen).toContain(
      join(appData, "Python", "Python312", "Scripts", "btcli.exe")
    )
    expect(fs.seen.some((file) => file.includes("Python27"))).toBe(false)

    const programs = join(localAppData, "Programs", "Python", "Python313")
    await expect(
      btcliAvailable({
        ...lookup,
        canExecute: executables(join(programs, "Scripts", "btcli.exe"))
          .canExecute,
      })
    ).resolves.toBe(true)
  })

  it("searches PATH first and each directory once", () => {
    const dirs = btcliSearchDirectories({
      pathEnv: ["/usr/local/bin", "/a", "/a"].join(delimiter),
      platform: "darwin",
      home: "/h",
    })
    expect(dirs[0]).toBe("/usr/local/bin")
    expect(new Set(dirs).size).toBe(dirs.length)
    expect(dirs).toContain(join("/h", ".local", "bin"))
  })
})
