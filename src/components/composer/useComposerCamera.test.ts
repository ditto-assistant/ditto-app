import { describe, expect, it } from "vitest"
import { capturedPhotoFile } from "./useComposerCamera"

// A capture arrives as a data URL and has to become a File, because that is
// what every send path (platform attachment, prompt upload) takes.
describe("capturedPhotoFile", () => {
  const jpeg =
    "data:image/jpeg;base64," +
    btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xd9))

  it("decodes a base64 capture into a named image File", () => {
    const file = capturedPhotoFile(jpeg, "photo.jpg")
    expect(file.name).toBe("photo.jpg")
    expect(file.type).toBe("image/jpeg")
    expect(file.size).toBe(4)
  })

  it("names the capture by default so it is never a nameless attachment", () => {
    expect(capturedPhotoFile(jpeg).name).toMatch(
      /^photo-\d{4}-\d{2}-\d{2}-\d{6}\.jpg$/
    )
  })

  it("refuses anything that is not a data URL", () => {
    expect(() => capturedPhotoFile("https://example.com/p.jpg")).toThrow()
    expect(() => capturedPhotoFile("data:image/jpeg")).toThrow()
  })
})
