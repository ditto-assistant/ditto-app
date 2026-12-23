import { afterEach, expect, it } from "vitest"
import {
  clearDesktopMusicLease,
  desktopMusicLease,
  setDesktopMusicLease,
  withDesktopMusicMetadata,
} from "./desktopMusicTools"

afterEach(() => clearDesktopMusicLease("owner"))

it("revokes the outbound lease immediately when the signed-in account or API changes", () => {
  let uid = "owner"
  setDesktopMusicLease(uid, "lease", "https://api.heyditto.ai", () => uid)
  expect(desktopMusicLease("https://api.heyditto.ai", uid)).toBe("lease")
  expect(desktopMusicLease("https://be-1-api.heyditto.ai", uid)).toBe("")
  expect(desktopMusicLease("https://api.heyditto.ai", "other")).toBe("")
  uid = "other"
  expect(desktopMusicLease("https://api.heyditto.ai")).toBe("")
})

it("replaces stale queued capabilities and removes them after disconnect", () => {
  const metadata = { custom: "kept", desktopToolsLease: "stale" }
  setDesktopMusicLease("owner", "current", "api", () => "owner")
  expect(withDesktopMusicMetadata(metadata, "api")).toEqual({
    custom: "kept",
    desktopToolsLease: "current",
  })
  clearDesktopMusicLease("owner")
  expect(withDesktopMusicMetadata(metadata, "api")).toEqual({ custom: "kept" })
  expect(metadata.desktopToolsLease).toBe("stale")
})
