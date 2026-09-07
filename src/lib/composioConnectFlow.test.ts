import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  completeComposioCallbackPage,
  composioBundleRunActive,
  type ComposioConnectPopup,
  connectComposioAppsInSequence,
  setComposioBundleRunActive,
} from "./composioConnectFlow"

const fakePopup = () => {
  const popup = {
    closed: false,
    visited: [] as string[],
    navigate(url: string) {
      popup.visited.push(url)
    },
    close() {
      popup.closed = true
    },
  }
  return popup as ComposioConnectPopup & { visited: string[]; closed: boolean }
}

beforeEach(() => {
  localStorage.clear()
})

describe("connectComposioAppsInSequence", () => {
  it("walks every toolkit through the one window the click opened", async () => {
    const popup = fakePopup()
    const states: string[] = []

    const result = await connectComposioAppsInSequence({
      slugs: ["gmail", "googlecalendar"],
      popup,
      connect: async (slug) => `https://connect.composio.dev/${slug}`,
      awaitCompletion: async () => "completed",
      onState: (slug, state) => states.push(`${slug}:${state}`),
    })

    expect(popup.visited).toEqual([
      "https://connect.composio.dev/gmail",
      "https://connect.composio.dev/googlecalendar",
    ])
    expect(result.connected).toEqual(["gmail", "googlecalendar"])
    expect(states).toEqual([
      "gmail:connecting",
      "gmail:connected",
      "googlecalendar:connecting",
      "googlecalendar:connected",
    ])
    // The run owns the window, so it also has to give it back.
    expect(popup.closed).toBe(true)
  })

  it("keeps going when one toolkit refuses to mint a link", async () => {
    const popup = fakePopup()

    const result = await connectComposioAppsInSequence({
      slugs: ["gmail", "googleslides", "googledrive"],
      popup,
      connect: async (slug) => {
        if (slug === "googleslides") throw new Error("toolkit unavailable")
        return `https://connect.composio.dev/${slug}`
      },
      awaitCompletion: async () => "completed",
    })

    expect(result.connected).toEqual(["gmail", "googledrive"])
    expect(result.failed).toEqual(["googleslides"])
    expect(result.stopped).toEqual([])
  })

  it("stops the run when the person closes the window mid-flow", async () => {
    const popup = fakePopup()

    const result = await connectComposioAppsInSequence({
      slugs: ["gmail", "googlecalendar", "googledrive"],
      popup,
      connect: async (slug) => `https://connect.composio.dev/${slug}`,
      awaitCompletion: async (slug) => {
        if (slug === "googlecalendar") return "interrupted"
        return "completed"
      },
    })

    expect(result.connected).toEqual(["gmail"])
    expect(result.stopped).toEqual(["googlecalendar", "googledrive"])
    expect(popup.visited).toHaveLength(2)
  })

  it("never touches a window that is already gone", async () => {
    const popup = fakePopup()
    popup.closed = true

    const result = await connectComposioAppsInSequence({
      slugs: ["gmail"],
      popup,
      connect: async () => {
        throw new Error("connect must not be called")
      },
      awaitCompletion: async () => "completed",
    })

    expect(result.stopped).toEqual(["gmail"])
    expect(popup.visited).toEqual([])
  })

  it("marks the run only for its duration, so a later single connect still self-closes", async () => {
    const popup = fakePopup()
    let activeDuringRun = false

    await connectComposioAppsInSequence({
      slugs: ["gmail"],
      popup,
      connect: async (slug) => `https://connect.composio.dev/${slug}`,
      awaitCompletion: async () => {
        activeDuringRun = composioBundleRunActive()
        return "completed"
      },
    })

    expect(activeDuringRun).toBe(true)
    expect(composioBundleRunActive()).toBe(false)
  })
})

describe("completeComposioCallbackPage", () => {
  const callbackWindow = (search: string) => {
    const close = vi.fn()
    const replaceState = vi.fn()
    return {
      close,
      replaceState,
      target: {
        location: { href: `https://app.heyditto.ai/settings/apps${search}` },
        history: { state: null, replaceState },
        close,
      } as unknown as Window,
    }
  }

  it("ignores a normal Apps page load", () => {
    const { target, close } = callbackWindow("")
    expect(completeComposioCallbackPage(target)).toBe(false)
    expect(close).not.toHaveBeenCalled()
  })

  it("closes itself after a single connection and tells the opener", () => {
    const { target, close, replaceState } = callbackWindow(
      "?composio_connection=complete"
    )

    expect(completeComposioCallbackPage(target)).toBe(true)
    expect(close).toHaveBeenCalledOnce()
    expect(replaceState).toHaveBeenCalled()
    expect(
      localStorage.getItem("apps:composio-connection-complete")
    ).toBeTruthy()
  })

  it("stays open during a bundle run so the next Google service can reuse it", () => {
    setComposioBundleRunActive(true)
    const { target, close } = callbackWindow("?composio_connection=complete")

    expect(completeComposioCallbackPage(target)).toBe(true)
    expect(close).not.toHaveBeenCalled()
  })

  it("closes itself when a crashed tab left the bundle marker behind", () => {
    localStorage.setItem(
      "apps:composio-bundle-run",
      String(Date.now() - 60 * 60_000)
    )
    const { target, close } = callbackWindow("?composio_connection=complete")

    expect(completeComposioCallbackPage(target)).toBe(true)
    expect(close).toHaveBeenCalledOnce()
  })

  it("writes a different value each time, or the opener never hears the second one", () => {
    const first = callbackWindow("?composio_connection=complete")
    completeComposioCallbackPage(first.target)
    const firstValue = localStorage.getItem("apps:composio-connection-complete")

    const second = callbackWindow("?composio_connection=complete")
    completeComposioCallbackPage(second.target)

    expect(localStorage.getItem("apps:composio-connection-complete")).not.toBe(
      firstValue
    )
  })
})
