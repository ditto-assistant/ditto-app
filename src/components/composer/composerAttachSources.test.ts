import { describe, expect, it } from "vitest"
import {
  composerAttachSources,
  composerGalleryAccept,
  composerOffersAttachSource,
} from "./composerAttachSources"

describe("composerAttachSources", () => {
  it("offers camera, gallery and files on a phone", () => {
    expect(
      composerAttachSources({ hasCamera: true, isHandheld: true })
    ).toEqual(["camera", "gallery", "files"])
  })

  it("drops the gallery on a laptop, where the file dialog already browses photos", () => {
    expect(
      composerAttachSources({ hasCamera: true, isHandheld: false })
    ).toEqual(["camera", "files"])
  })

  it("drops the camera on a machine that has none", () => {
    expect(
      composerAttachSources({ hasCamera: false, isHandheld: false })
    ).toEqual(["files"])
  })

  it("keeps the gallery on a cameraless tablet", () => {
    expect(
      composerAttachSources({ hasCamera: false, isHandheld: true })
    ).toEqual(["gallery", "files"])
  })

  it("always reaches files, so a PDF is never unattachable", () => {
    for (const hasCamera of [true, false]) {
      for (const isHandheld of [true, false]) {
        expect(
          composerOffersAttachSource({ hasCamera, isHandheld }, "files")
        ).toBe(true)
      }
    }
  })

  it("accepts video from the gallery only where the surface carries it", () => {
    expect(composerGalleryAccept(true)).toBe("image/*,video/*")
    expect(composerGalleryAccept(false)).toBe("image/*")
  })
})
