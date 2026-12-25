/// <reference lib="dom" />
import { createSignal, flush, Show } from "solid-js"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { describe, expect, it, vi } from "vitest"

vi.mock("@/hooks/useHomeScreen", () => ({ requestBrowser: vi.fn() }))

import { BrowserSessionCard } from "./BrowserSessionCard"
import { requestBrowser } from "@/hooks/useHomeScreen"

const desktop = (id: string, title = "x.com", url = "https://x.com/login") => ({
  id,
  viewUrl: `/api/v5/browser/sessions/${id}/view/?ticket=t`,
  mode: "desktop" as const,
  page: { title, url },
})

const cards = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLElement>("[data-browser-session-card]"))
const visible = (root: HTMLElement) => cards(root).filter((el) => !el.hidden)

describe("BrowserSessionCard: one card per live session (FB-112)", () => {
  it("shows only the newest card for a repeated session in one feed, across replies", async () => {
    const { container } = render(() => (
      <div class="messages-scroll-view">
        <div data-turn="1">
          <BrowserSessionCard session={desktop("ditto-c-abc", "first")} />
        </div>
        <div data-turn="2">
          <BrowserSessionCard session={desktop("ditto-c-abc", "refresh")} />
        </div>
      </div>
    ))
    await waitFor(() => expect(visible(container)).toHaveLength(1))
    expect(cards(container)).toHaveLength(2)
    expect(visible(container)[0].textContent).toContain("refresh")
    expect(cards(container)[0].getAttribute("data-superseded")).toBe("true")
  })

  it("keeps a card per distinct session", async () => {
    const { container } = render(() => (
      <div class="messages-scroll-view">
        <BrowserSessionCard session={desktop("ditto-c-one")} />
        <BrowserSessionCard session={desktop("ditto-c-two")} />
      </div>
    ))
    await waitFor(() => expect(cards(container)).toHaveLength(2))
    await Promise.resolve()
    expect(visible(container)).toHaveLength(2)
  })

  it("never hides cards outside a chat feed", async () => {
    const { container } = render(() => (
      <div>
        <BrowserSessionCard session={desktop("ditto-c-abc")} />
        <BrowserSessionCard session={desktop("ditto-c-abc")} />
      </div>
    ))
    await waitFor(() => expect(cards(container)).toHaveLength(2))
    await Promise.resolve()
    expect(visible(container)).toHaveLength(2)
  })

  it("shows the earlier card again when the newer one unmounts", async () => {
    const [showSecond, setShowSecond] = createSignal(true)
    const { container } = render(() => (
      <div class="messages-scroll-view">
        <BrowserSessionCard session={desktop("ditto-c-abc", "first")} />
        <Show when={showSecond()}>
          <BrowserSessionCard session={desktop("ditto-c-abc", "second")} />
        </Show>
      </div>
    ))
    await waitFor(() => expect(visible(container)).toHaveLength(1))
    setShowSecond(false)
    flush()
    await waitFor(() => expect(visible(container)).toHaveLength(1))
    expect(visible(container)[0].textContent).toContain("first")
  })

  it("does not let a later about:blank card supersede a navigated card for the same session", async () => {
    const { container } = render(() => (
      <div class="messages-scroll-view">
        <div data-turn="1">
          <BrowserSessionCard
            session={desktop(
              "ditto-c-abc",
              "X - The Everything App / X",
              "https://x.com"
            )}
          />
        </div>
        <div data-turn="2">
          <BrowserSessionCard
            session={desktop("ditto-c-abc", "", "about:blank")}
          />
        </div>
      </div>
    ))
    await waitFor(() => expect(visible(container)).toHaveLength(1))
    expect(visible(container)[0].textContent).toContain(
      "X - The Everything App / X"
    )
    expect(cards(container)[1].getAttribute("data-superseded")).toBe("true")
  })

  it("hides an earlier cold-start about:blank card once a later navigated card appears in the feed", async () => {
    const { container } = render(() => (
      <div class="messages-scroll-view">
        <div data-turn="1">
          <BrowserSessionCard
            session={desktop("ditto-c-cold", "", "about:blank")}
          />
        </div>
        <div data-turn="2">
          <BrowserSessionCard
            session={desktop(
              "ditto-c-live",
              "X - The Everything App / X",
              "https://x.com"
            )}
          />
        </div>
      </div>
    ))
    await waitFor(() => expect(visible(container)).toHaveLength(1))
    expect(visible(container)[0].textContent).toContain(
      "X - The Everything App / X"
    )
    expect(cards(container)[0].getAttribute("data-superseded")).toBe("true")
  })

  it("re-reconciles when a mounted card updates reactively from about:blank to a real page", async () => {
    const [second, setSecond] = createSignal(
      desktop("ditto-c-live", "", "about:blank")
    )
    const { container } = render(() => (
      <div class="messages-scroll-view">
        <div data-turn="1">
          <BrowserSessionCard
            session={desktop("ditto-c-cold", "", "about:blank")}
          />
        </div>
        <div data-turn="2">
          <BrowserSessionCard session={second()} />
        </div>
      </div>
    ))
    await waitFor(() => expect(cards(container)).toHaveLength(2))
    await Promise.resolve()
    // Two distinct blank sessions before navigation: both are visible initially.
    expect(visible(container)).toHaveLength(2)

    setSecond(desktop("ditto-c-live", "X", "https://x.com"))
    flush()
    await waitFor(() => expect(visible(container)).toHaveLength(1))
    expect(visible(container)[0].textContent).toContain("X")
    expect(cards(container)[0].getAttribute("data-superseded")).toBe("true")
  })
})

describe("BrowserSessionCard: watching and taking control", () => {
  it("opens the same computer to watch or to control", () => {
    const session = desktop("ditto-c-abc")
    render(() => <BrowserSessionCard session={session} />)
    fireEvent.click(screen.getByRole("button", { name: "Watch live" }))
    expect(vi.mocked(requestBrowser).mock.lastCall).toEqual([session])
    fireEvent.click(screen.getByRole("button", { name: "Take control" }))
    expect(vi.mocked(requestBrowser).mock.lastCall).toEqual([
      session,
      { control: true },
    ])
  })
})
