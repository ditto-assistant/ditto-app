import { afterEach, describe, expect, it } from "vitest"
import {
  clearDesktopFilesLease,
  setDesktopFilesLease,
  withDesktopFilesMetadata,
} from "./desktopFileTools"
import {
  clearDesktopObsidianLease,
  setDesktopObsidianLease,
  withDesktopObsidianMetadata,
} from "./desktopObsidianTools"

const API = "https://api.heyditto.ai"

afterEach(() => {
  clearDesktopFilesLease("u1")
  clearDesktopObsidianLease("u1")
})

describe("desktopFileTools", () => {
  it("sends its own lease next to the Obsidian one", () => {
    setDesktopObsidianLease("u1", "obsidian", API, () => "u1")
    setDesktopFilesLease("u1", "files", API, () => "u1")
    expect(
      withDesktopFilesMetadata(withDesktopObsidianMetadata({}, API), API)
    ).toEqual({ desktopObsidianLease: "obsidian", desktopFilesLease: "files" })
    clearDesktopFilesLease("u1")
    expect(
      withDesktopFilesMetadata({ desktopFilesLease: "stale" }, API)
    ).toBeUndefined()
  })

  it("stops sending the lease once another account is signed in", () => {
    let account = "u1"
    setDesktopFilesLease("u1", "files", API, () => account)
    account = "u2"
    expect(withDesktopFilesMetadata({ a: 1 }, API)).toEqual({ a: 1 })
  })
})
