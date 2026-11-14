import { join } from "node:path"
import { describe, expect, it } from "vitest"
import { btcliAvailable, btcliSearchDirectories, findBtcli } from "./btcli"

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
    const fs = executables("/opt/venv/bin/btcli")
    await expect(
      findBtcli({
        pathEnv: "/usr/bin:/opt/venv/bin",
        platform: "darwin",
        home: "/Users/miner",
        canExecute: fs.canExecute,
      })
    ).resolves.toBe("/opt/venv/bin/btcli")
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

  it("searches PATH first and each directory once", () => {
    const dirs = btcliSearchDirectories({
      pathEnv: "/usr/local/bin:/a:/a",
      platform: "darwin",
      home: "/h",
    })
    expect(dirs[0]).toBe("/usr/local/bin")
    expect(new Set(dirs).size).toBe(dirs.length)
    expect(dirs).toContain("/h/.local/bin")
  })
})
