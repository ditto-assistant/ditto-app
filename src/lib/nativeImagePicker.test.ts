import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

const mockPickImages = vi.fn()
vi.mock("@capacitor/camera", () => ({
  Camera: {
    pickImages: (...args: unknown[]) => mockPickImages(...args),
  },
}))

import { pickNativeImages } from "./nativeImagePicker"

beforeEach(() => {
  // fetch(webPath) -> blob of the requested type
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) => ({
      blob: async () => new Blob([`bytes:${url}`], { type: "image/png" }),
    }))
  )
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("pickNativeImages", () => {
  it("converts picked gallery photos into typed File objects", async () => {
    mockPickImages.mockResolvedValue({
      photos: [
        { webPath: "capacitor://localhost/_cap_/a", format: "png" },
        { webPath: "capacitor://localhost/_cap_/b", format: "jpeg" },
      ],
    })

    const files = await pickNativeImages()

    expect(files).toHaveLength(2)
    expect(files[0]).toBeInstanceOf(File)
    expect(files[0].type).toBe("image/png")
    expect(files[0].name).toMatch(/\.png$/)
    expect(files[1].name).toMatch(/\.jpeg$/)
  })

  it("returns an empty array when the user cancels", async () => {
    mockPickImages.mockRejectedValue(new Error("User cancelled photos app"))

    const files = await pickNativeImages()

    expect(files).toEqual([])
  })

  it("re-throws non-cancellation errors so callers can fall back", async () => {
    mockPickImages.mockRejectedValue(
      new Error('"Camera" plugin is not implemented on android')
    )

    await expect(pickNativeImages()).rejects.toThrow(/not implemented/)
  })

  it("skips photos whose bytes can't be read instead of failing all", async () => {
    mockPickImages.mockResolvedValue({
      photos: [
        { webPath: "good", format: "png" },
        { webPath: "bad", format: "png" },
      ],
    })
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "bad") throw new Error("network error")
        return { blob: async () => new Blob(["ok"], { type: "image/png" }) }
      })
    )

    const files = await pickNativeImages()

    expect(files).toHaveLength(1)
  })
})
