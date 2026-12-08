import { cleanup, fireEvent, render, waitFor } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FLAG_ANDROID_RENDERING_STABILITY } from "@/api/features"
import { setTestFlags } from "@/test/featureFlags"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

import { FileDirectoryRow } from "./FileDirectoryControls"

beforeEach(() => {
  setTestFlags({})
})

afterEach(() => {
  cleanup()
  setTestFlags({})
})

describe("FileDirectoryRow broken thumbnail recovery", () => {
  it("falls back to the file icon and clears has-preview when android_rendering_stability is on", async () => {
    setTestFlags({ [FLAG_ANDROID_RENDERING_STABILITY]: true })
    const [previewURL, setPreviewURL] = createSignal(
      "https://storage.example.com/broken-thumb.png"
    )

    const { container } = render(() => (
      <FileDirectoryRow
        detail="Main Ditto · PNG · 24 KB"
        icon="image"
        kind="PNG"
        previewURL={previewURL()}
        title="Screenshot"
        onClick={vi.fn()}
      />
    ))

    const kindBadge = container.querySelector(".file-kind")!
    expect(kindBadge.classList.contains("has-preview")).toBe(true)
    const img = container.querySelector("img")!
    expect(img).toBeTruthy()

    fireEvent.error(img)

    await waitFor(() => {
      expect(container.querySelector("img")).toBeNull()
      expect(kindBadge.classList.contains("has-preview")).toBe(false)
    })

    // Updating the row to a fresh URL restores the image preview automatically.
    setPreviewURL("https://storage.example.com/fresh-thumb.png")
    await waitFor(() => {
      const nextImg = container.querySelector("img")
      expect(nextImg?.getAttribute("src")).toBe(
        "https://storage.example.com/fresh-thumb.png"
      )
      expect(kindBadge.classList.contains("has-preview")).toBe(true)
    })

    // Switching back to the original URL clears its prior failure so it can retry.
    setPreviewURL("https://storage.example.com/broken-thumb.png")
    await waitFor(() => {
      const retryImg = container.querySelector("img")
      expect(retryImg?.getAttribute("src")).toBe(
        "https://storage.example.com/broken-thumb.png"
      )
      expect(kindBadge.classList.contains("has-preview")).toBe(true)
    })
  })

  it("keeps legacy behavior unchanged when android_rendering_stability is off by default", () => {
    const { container } = render(() => (
      <FileDirectoryRow
        detail="Main Ditto · PNG · 24 KB"
        icon="image"
        kind="PNG"
        previewURL="https://storage.example.com/broken-thumb.png"
        title="Screenshot"
        onClick={vi.fn()}
      />
    ))

    const img = container.querySelector("img")!
    fireEvent.error(img)

    expect(container.querySelector("img")).not.toBeNull()
    expect(
      container.querySelector(".file-kind")?.classList.contains("has-preview")
    ).toBe(true)
  })

  it("applies recorded thumbnail failures if the stability flag resolves to true after the error", async () => {
    const { container } = render(() => (
      <FileDirectoryRow
        detail="Main Ditto · PNG · 24 KB"
        icon="image"
        kind="PNG"
        previewURL="https://storage.example.com/early-broken-thumb.png"
        title="Screenshot"
        onClick={vi.fn()}
      />
    ))

    // Error occurs before the async feature flag resolves.
    fireEvent.error(container.querySelector("img")!)
    expect(container.querySelector("img")).not.toBeNull()

    // Once the flag resolves to true, the broken thumbnail falls back cleanly.
    setTestFlags({ [FLAG_ANDROID_RENDERING_STABILITY]: true })
    await waitFor(() => {
      expect(container.querySelector("img")).toBeNull()
      expect(
        container.querySelector(".file-kind")?.classList.contains("has-preview")
      ).toBe(false)
    })
  })

  it("ignores stale error events fired on a superseded thumbnail image after URL refresh", async () => {
    setTestFlags({ [FLAG_ANDROID_RENDERING_STABILITY]: true })
    const [previewURL, setPreviewURL] = createSignal(
      "https://storage.example.com/old-thumb.png"
    )

    const { container } = render(() => (
      <FileDirectoryRow
        detail="Main Ditto · PNG · 24 KB"
        icon="image"
        kind="PNG"
        previewURL={previewURL()}
        title="Screenshot"
        onClick={vi.fn()}
      />
    ))

    const oldImg = container.querySelector("img")!
    setPreviewURL("https://storage.example.com/new-thumb.png")
    await waitFor(() =>
      expect(container.querySelector("img")?.getAttribute("src")).toBe(
        "https://storage.example.com/new-thumb.png"
      )
    )

    // A late error from the old <img> must not hide the refreshed thumbnail.
    fireEvent.error(oldImg)
    expect(container.querySelector("img")?.getAttribute("src")).toBe(
      "https://storage.example.com/new-thumb.png"
    )
  })
})
