import { describe, expect, it } from "vitest"
import { libraryThumbnailURL } from "./libraryThumbnail"

const url = "https://example.com/full.png"
const image = {
  previewURL: url,
  downloadURL: url,
  fileURL: "",
  sizeBytes: 2_450_000,
}

describe("libraryThumbnailURL", () => {
  it("does not use full downloads as icons, even when the API calls them previews", () => {
    const rows = Array.from({ length: 101 }, (_, index) => ({
      ...image,
      sizeBytes: index === 0 ? 32000 : image.sizeBytes,
    }))
    const requested = rows.filter((row) => libraryThumbnailURL(row))
    expect(requested.map((row) => row.sizeBytes)).toEqual([32000])
    expect(libraryThumbnailURL({ ...image, previewURL: "" })).toBe("")
    expect(libraryThumbnailURL({ ...image, sizeBytes: 0 })).toBe("")
    expect(libraryThumbnailURL(image, true)).toBe(url)
  })

  it("keeps local previews and rejects unsafe URLs in both layouts", () => {
    const local = "blob:https://example.com/abc"
    expect(libraryThumbnailURL({ ...image, previewURL: local })).toBe(local)
    for (const grid of [false, true]) {
      expect(
        libraryThumbnailURL(
          { ...image, previewURL: "javascript:void(0)", sizeBytes: 10 },
          grid
        )
      ).toBe("")
    }
  })
})
