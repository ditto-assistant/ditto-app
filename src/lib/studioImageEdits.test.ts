import { describe, expect, it } from "vitest"
import { cropForAspect, isImageEditRecipe } from "./studioImageEdits"

describe("Studio image edit boundaries", () => {
  it("centers aspect presets in the image's rotated coordinate space", () => {
    expect(cropForAspect("square", 1600, 900, 0)).toMatchObject({
      x: 0.21875,
      y: 0,
      width: 0.5625,
      height: 1,
    })
    expect(cropForAspect("portrait", 1600, 900, 90)).toMatchObject({
      x: 0,
      width: 1,
    })
  })

  it("rejects corrupt or out-of-bounds recovery recipes", () => {
    expect(isImageEditRecipe({ brightness: Number.NaN })).toBe(false)
    expect(
      isImageEditRecipe({
        rotation: 0,
        flipX: false,
        flipY: false,
        brightness: 100,
        contrast: 100,
        saturation: 100,
        crop: { x: 0.9, y: 0, width: 0.3, height: 1 },
      })
    ).toBe(false)
  })
})
