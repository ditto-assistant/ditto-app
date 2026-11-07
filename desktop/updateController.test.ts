import { describe, expect, it, vi } from "vitest"
import {
  UpdateController,
  UpdateStagingTimeout,
  validateUpdateInfo,
} from "./updateController"

const release = {
  version: "3.30.0",
  feedURL:
    "https://github.com/ditto-assistant/ditto-desktop-releases/releases/download/desktop-v3.30.0-abcdef123/latest-mac.yml",
  zipURL:
    "https://github.com/ditto-assistant/ditto-desktop-releases/releases/download/desktop-v3.30.0-abcdef123/Ditto-3.30.0-mac-arm64.zip",
}
const hash = "a".repeat(86) + "=="
const info = {
  version: "3.30.0",
  files: [{ url: "Ditto-3.30.0-mac-arm64.zip", sha512: hash, size: 4 }],
  path: "Ditto-3.30.0-mac-arm64.zip",
  sha512: hash,
}

describe("desktop update controller", () => {
  it("never downloads until requested and rejects duplicate downloads", async () => {
    let finish!: () => void
    const download = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    const controller = new UpdateController(
      async () => release,
      () => ({
        checkForUpdates: async () => ({ updateInfo: info }),
        downloadUpdate: download,
      })
    )
    expect(await controller.check()).toEqual({
      kind: "available",
      version: "3.30.0",
    })
    expect(download).not.toHaveBeenCalled()
    const first = controller.download()
    expect(await controller.download()).toEqual({ kind: "downloading" })
    expect(download).toHaveBeenCalledTimes(1)
    finish()
    expect(await first).toEqual({ kind: "ready" })
    expect(await controller.check()).toEqual({ kind: "ready" })
  })
  it("reports current, offline and interrupted download distinctly and allows retry", async () => {
    const discover = vi
      .fn()
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(Error())
      .mockResolvedValue(release)
    const download = vi
      .fn()
      .mockRejectedValueOnce(Error())
      .mockResolvedValueOnce(undefined)
    const controller = new UpdateController(discover, () => ({
      checkForUpdates: async () => ({ updateInfo: info }),
      downloadUpdate: download,
    }))
    expect(await controller.check()).toEqual({ kind: "current" })
    expect(await controller.check()).toEqual({ kind: "error" })
    expect((await controller.check()).kind).toBe("available")
    expect(await controller.download()).toEqual({ kind: "error" })
    expect((await controller.check()).kind).toBe("available")
    expect(await controller.download()).toEqual({ kind: "ready" })
  })
  it("refuses wrong versions, architecture paths and corrupt metadata", () => {
    expect(() => validateUpdateInfo(release, info)).not.toThrow()
    for (const bad of [
      { ...info, version: "3.29.9" },
      {
        ...info,
        files: [{ ...info.files[0], url: "https://example.com/evil.zip" }],
      },
      {
        ...info,
        files: [{ ...info.files[0], url: "Ditto-3.30.0-mac-x64.zip" }],
      },
      { ...info, sha512: "invalid" },
      { ...info, files: [{ ...info.files[0], size: 0 }] },
      { ...info, files: [...info.files, info.files[0]] },
    ])
      expect(() => validateUpdateInfo(release, bad)).toThrow()
  })

  it("does not retry in the same session when native staging may still complete", async () => {
    const download = vi
      .fn()
      .mockRejectedValue(new UpdateStagingTimeout("timeout"))
    const controller = new UpdateController(
      async () => release,
      () => ({
        checkForUpdates: async () => ({ updateInfo: info }),
        downloadUpdate: download,
      })
    )
    expect((await controller.check()).kind).toBe("available")
    expect((await controller.download()).kind).toBe("uncertain")
    expect((await controller.check()).kind).toBe("uncertain")
    expect(download).toHaveBeenCalledTimes(1)
  })
})
