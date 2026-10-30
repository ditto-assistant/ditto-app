import { flush } from "solid-js"
import { fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"

import {
  telegramAvatarColor,
  telegramAvatarInitial,
  V2TelegramAvatar,
} from "./V2TelegramAvatar"

const mocks = vi.hoisted(() => ({
  source: null as (() => string | null) | null,
}))

vi.mock("@/hooks/useConnectorAvatar", () => ({
  useConnectorAvatar: () => mocks.source!,
}))

afterEach(() => {
  mocks.source = null
})

describe("V2TelegramAvatar", () => {
  it("uses the first letter after leading symbols and a stable peer color", () => {
    expect(telegramAvatarInitial("☝️🤓 the nerds")).toBe("T")
    expect(telegramAvatarInitial("roman wang")).toBe("R")
    expect(telegramAvatarColor("user:42")).toBe(telegramAvatarColor("user:42"))
  })

  it("keeps one fixed-size colored tile and hides a stripped thumbnail until a full photo arrives", async () => {
    const [url, setUrl] = createSignal<string | null>("blob:thumbnail")
    mocks.source = url
    const { container } = render(() => (
      <V2TelegramAvatar threadId="user:42" title="Alex" size={34} />
    ))
    const tile = container.querySelector(".v2-telegram-avatar") as HTMLElement
    expect(tile).toHaveTextContent("A")
    expect(tile.style.width).toBe("34px")
    expect(tile.style.height).toBe("34px")

    const thumbnail = container.querySelector("img") as HTMLImageElement
    Object.defineProperty(thumbnail, "naturalWidth", { value: 32 })
    Object.defineProperty(thumbnail, "naturalHeight", { value: 32 })
    await fireEvent.load(thumbnail)
    flush()
    expect(container.querySelector("img")).toBeNull()

    setUrl("blob:full")
    flush()
    expect(
      (container.querySelector("img") as HTMLImageElement).getAttribute("src")
    ).toBe("blob:full")
    expect(screen.getByText("A")).toBe(tile)
  })
})
