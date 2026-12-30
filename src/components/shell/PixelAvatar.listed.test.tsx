import { render } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { LISTED } from "@/components/pixel3d/listed"
import type { PixelWish } from "@/components/pixel3d/studio"
import PixelAvatar from "./PixelAvatar"

const wishes = vi.hoisted((): unknown[] => [])
vi.mock("@/components/pixel3d/Pixel3D", () => ({
  default: (props: { wish: PixelWish }) => {
    wishes.push(props.wish)
    return null
  },
}))

const wishFor = (listed: boolean, hideProp = false) => {
  render(() => (
    <PixelAvatar
      id="a1"
      name="Writer"
      size={36}
      listed={listed}
      hideProp={hideProp}
    />
  ))
  return wishes.at(-1) as PixelWish
}

describe("PixelAvatar in a list of agents", () => {
  beforeEach(() => {
    wishes.length = 0
  })

  it("wears its outfit at the desktop size, with room around it for a hat", () => {
    const wish = wishFor(true)
    expect(wish.listed).toBe(true)
    expect(wish.outfit).not.toBe("none")
    expect(wish.width).toBeCloseTo(36 * LISTED.room)
    expect(wish.height).toBeCloseTo(36 * LISTED.room)
  })

  it("stays bare where props are hidden", () => {
    expect(wishFor(true, true).outfit).toBe("none")
  })

  it("leaves small Pixels elsewhere as they were", () => {
    const wish = wishFor(false)
    expect(wish.listed).toBeFalsy()
    expect(wish.outfit).toBe("none")
    expect(wish.width).toBe(36)
  })
})
