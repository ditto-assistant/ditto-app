import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { describe, expect, it, vi } from "vitest"
import { ImageCarousel } from "./ImageCarousel"
import type { ContentV2 } from "@/api/getMemories"

const images: ContentV2[] = [
  { type: "image", content: "/first.png", alt: "First attachment" },
  {
    type: "image",
    content: "/second.png",
    alt: "Second attachment",
    artifactId: "saved-second",
    originalFilename: "second.png",
  },
]

function setup() {
  const open = vi.fn()
  const { container } = render(() => (
    <ImageCarousel images={images} onImageClick={open} />
  ))
  const frame = container.querySelector<HTMLElement>("[data-chat-image-frame]")!
  Object.defineProperty(frame, "offsetWidth", { value: 300 })
  const scroll = vi.fn((options?: ScrollToOptions | number) => {
    frame.scrollLeft =
      typeof options === "number" ? options : (options?.left ?? 0)
    fireEvent.scroll(frame)
    flush()
  })
  frame.scrollTo = scroll
  return { open, frame, scroll }
}

describe("image carousel keyboard controls", () => {
  it("keeps one image in the tab order and retains the complete part on activation", () => {
    const { open, frame } = setup()
    const first = screen.getByRole("button", {
      name: "Open image: First attachment",
    })
    const second = screen.getByRole("button", {
      name: "Open image: Second attachment",
    })
    expect(first.tabIndex).toBe(0)
    expect(second.tabIndex).toBe(-1)
    frame.scrollLeft = 300
    fireEvent.scroll(frame)
    flush()
    expect(first.tabIndex).toBe(-1)
    expect(second.tabIndex).toBe(0)
    fireEvent.click(second)
    expect(open).toHaveBeenCalledExactlyOnceWith(images[1])
  })

  it("moves image focus with arrow navigation and clamps at either end", () => {
    const { open, scroll } = setup()
    const first = screen.getByRole("button", {
      name: "Open image: First attachment",
    })
    const second = screen.getByRole("button", {
      name: "Open image: Second attachment",
    })
    first.focus()
    fireEvent.keyDown(first, { key: "ArrowRight" })
    flush()
    expect(second).toHaveFocus()
    expect(scroll).toHaveBeenLastCalledWith({ left: 300, behavior: "smooth" })
    fireEvent.keyDown(second, { key: "ArrowRight" })
    expect(second).toHaveFocus()
    fireEvent.keyDown(second, { key: "ArrowLeft" })
    flush()
    expect(first).toHaveFocus()
    fireEvent.keyDown(first, { key: "ArrowLeft" })
    expect(first).toHaveFocus()
    expect(open).not.toHaveBeenCalled()
  })

  it("lets the region and navigation buttons change images without opening a preview", () => {
    const { open } = setup()
    const region = screen.getByRole("region", {
      name: "Image carousel with 2 images",
    })
    fireEvent.keyDown(region, { key: "ArrowRight" })
    flush()
    expect(
      screen.getByRole("button", { name: "Open image: Second attachment" })
        .tabIndex
    ).toBe(0)
    fireEvent.click(screen.getByRole("button", { name: "Previous image" }))
    flush()
    expect(
      screen.getByRole("button", { name: "Open image: First attachment" })
        .tabIndex
    ).toBe(0)
    expect(open).not.toHaveBeenCalled()
  })

  it("names unlabelled pictures after their files, never an internal prefix", () => {
    render(() => (
      <ImageCarousel
        images={[
          { type: "image", content: "/a.png", originalFilename: "image.png" },
          { type: "image", content: "/b.png" },
          { type: "image", content: "/c.png", originalFilename: "image.png" },
          { type: "image", content: "/d.png", originalFilename: "trip.png" },
        ]}
        onImageClick={vi.fn()}
      />
    ))
    expect(
      screen
        .getAllByRole("button", { name: /^Open image/ })
        .map((button) => button.getAttribute("aria-label"))
    ).toEqual([
      "Open image: image.png (1 of 2)",
      "Open image: Image 2",
      "Open image: image.png (2 of 2)",
      "Open image: trip.png",
    ])
    expect(
      screen.getAllByRole("img").map((img) => img.getAttribute("alt"))
    ).toEqual([
      "image.png (1 of 2)",
      "Image 2",
      "image.png (2 of 2)",
      "trip.png",
    ])
  })
})
