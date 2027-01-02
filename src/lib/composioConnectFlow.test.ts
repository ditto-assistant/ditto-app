import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  beginComposioBundleRun,
  cancelComposioBundleRun,
  clearComposioCallbackParam,
  clearComposioConnectParam,
  composioBundleStepStates,
  type ComposioLinkNavigator,
  finishComposioCallbackEarly,
  isComposioCallbackPage,
  matchesComposioConnectSlug,
  newComposioBundleRun,
  onComposioConnectionComplete,
  readComposioBundleRun,
  readComposioConnectParam,
  resumeComposioBundleRun,
  resumeNativeComposioBundleRun,
  signalComposioConnectionComplete,
  writeComposioBundleRun,
} from "./composioConnectFlow"

/**
 * Stands in for the window running the hosted flow. In production this is the
 * popup itself after the first hop — Google's COOP puts it out of the opener's
 * reach, so the same interface is driven from whichever window is live.
 */
const fakeWindow = () => {
  const win = {
    visited: [] as string[],
    closed: false,
    navigate(url: string) {
      win.visited.push(url)
    },
    close() {
      win.closed = true
    },
  }
  return win
}

const linkFor =
  (fail: string[] = []) =>
  async (slug: string) => {
    if (fail.includes(slug)) throw new Error("toolkit unavailable")
    return `https://connect.composio.dev/${slug}`
  }

const navigatorFor = (
  win: ReturnType<typeof fakeWindow>,
  fail: string[] = []
): ComposioLinkNavigator => ({
  mintLink: linkFor(fail),
  navigate: win.navigate,
  close: win.close,
})

beforeEach(() => {
  localStorage.clear()
})

describe("beginComposioBundleRun", () => {
  it("sends the window to the first toolkit and leaves the rest queued", async () => {
    const win = fakeWindow()

    const run = await beginComposioBundleRun(
      ["gmail", "googlecalendar"],
      navigatorFor(win)
    )

    expect(win.visited).toEqual(["https://connect.composio.dev/gmail"])
    expect(win.closed).toBe(false)
    expect(run.index).toBe(0)
    // The record must outlive this window: the popup reads it after Composio
    // redirects back, in a page load this tab knows nothing about.
    expect(readComposioBundleRun()?.slugs).toEqual(["gmail", "googlecalendar"])
  })

  it("tells the minter which run each link belongs to, across a resume", async () => {
    const win = fakeWindow()
    const mintLink = vi.fn<ComposioLinkNavigator["mintLink"]>(
      async (slug) => `https://connect.composio.dev/${slug}`
    )
    const navigator = { ...navigatorFor(win), mintLink }
    const run = await beginComposioBundleRun(
      ["googledocs", "googlesheets"],
      navigator
    )
    await resumeComposioBundleRun(navigator)
    expect(
      mintLink.mock.calls.map(([slug, owner]) => [slug, owner.startedAt])
    ).toEqual([
      ["googledocs", run.startedAt],
      ["googlesheets", run.startedAt],
    ])
  })

  it("skips a toolkit whose link will not mint instead of stalling the run", async () => {
    const win = fakeWindow()

    await beginComposioBundleRun(
      ["googleslides", "gmail"],
      navigatorFor(win, ["googleslides"])
    )

    expect(win.visited).toEqual(["https://connect.composio.dev/gmail"])
    expect(readComposioBundleRun()?.failed).toEqual(["googleslides"])
  })

  it("finishes and releases the window when nothing can be authorized", async () => {
    const win = fakeWindow()

    const run = await beginComposioBundleRun(
      ["gmail"],
      navigatorFor(win, ["gmail"])
    )

    expect(run.status).toBe("done")
    expect(run.failed).toEqual(["gmail"])
    expect(win.closed).toBe(true)
  })
})

describe("resumeComposioBundleRun", () => {
  it("advances to the next toolkit from inside the window that owns the flow", async () => {
    const win = fakeWindow()
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googlecalendar"]))

    const run = await resumeComposioBundleRun(navigatorFor(win))

    expect(run?.connected).toEqual(["gmail"])
    expect(win.visited).toEqual(["https://connect.composio.dev/googlecalendar"])
    expect(win.closed).toBe(false)
  })

  it("closes the window after the last toolkit", async () => {
    const win = fakeWindow()
    writeComposioBundleRun({
      ...newComposioBundleRun(["gmail", "googlecalendar"]),
      index: 1,
      connected: ["gmail"],
    })

    const run = await resumeComposioBundleRun(navigatorFor(win))

    expect(run?.status).toBe("done")
    expect(run?.connected).toEqual(["gmail", "googlecalendar"])
    expect(win.closed).toBe(true)
    expect(win.visited).toEqual([])
  })

  it("stops where it is when the run was cancelled from the other window", async () => {
    const win = fakeWindow()
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googlecalendar"]))
    cancelComposioBundleRun()

    const run = await resumeComposioBundleRun(navigatorFor(win))

    expect(run?.status).toBe("cancelled")
    expect(win.visited).toEqual([])
    expect(win.closed).toBe(true)
    expect(readComposioBundleRun()).toBeNull()
  })

  it("leaves a single connection alone so it keeps closing itself", async () => {
    const win = fakeWindow()

    expect(await resumeComposioBundleRun(navigatorFor(win))).toBeNull()
    expect(win.visited).toEqual([])
  })

  it("ignores a run abandoned mid-consent rather than hijacking a later connect", async () => {
    const win = fakeWindow()
    const stale = newComposioBundleRun(["gmail", "googlecalendar"])
    writeComposioBundleRun({
      ...stale,
      startedAt: Date.now() - 60 * 60_000,
    })

    expect(await resumeComposioBundleRun(navigatorFor(win))).toBeNull()
    expect(win.visited).toEqual([])
  })
})

describe("resumeNativeComposioBundleRun", () => {
  it("advances only once the backend confirms the step connected", async () => {
    const win = fakeWindow()
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googlecalendar"]))
    const isConnected = vi.fn(async () => true)

    const run = await resumeNativeComposioBundleRun(
      navigatorFor(win),
      isConnected
    )

    expect(isConnected).toHaveBeenCalledWith("gmail")
    expect(run?.connected).toEqual(["gmail"])
    expect(run?.status).toBe("running")
    expect(win.visited).toEqual(["https://connect.composio.dev/googlecalendar"])
  })

  it("stops without recording a connection when consent was dismissed", async () => {
    const win = fakeWindow()
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googlecalendar"]))

    const run = await resumeNativeComposioBundleRun(
      navigatorFor(win),
      async () => false
    )

    expect(run?.status).toBe("cancelled")
    expect(run?.connected).toEqual([])
    expect(win.visited).toEqual([])
    expect(win.closed).toBe(true)
  })

  it("advances an unchecked step as unconfirmed, never as connected", async () => {
    const win = fakeWindow()
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googlecalendar"]))

    const failed = await resumeNativeComposioBundleRun(navigatorFor(win), () =>
      Promise.reject(new Error("offline"))
    )
    expect(failed?.status).toBe("running")
    expect(failed?.index).toBe(1)
    expect(failed?.connected).toEqual([])
    expect(failed?.unconfirmed).toEqual(["gmail"])
    expect(win.visited).toEqual(["https://connect.composio.dev/googlecalendar"])
  })

  it("never reports the final step connected when its check is unknown", async () => {
    // The final bundle step: dismissed sheet, catalog confirmation unknown.
    // The dialog reports onConnected and the success toast from `connected`,
    // so this run must finish with nothing in it.
    for (const check of [
      async () => undefined,
      () => Promise.reject(new Error("offline")),
    ]) {
      localStorage.clear()
      const win = fakeWindow()
      writeComposioBundleRun({
        ...newComposioBundleRun(["gmail", "googlecalendar"]),
        index: 1,
        connected: ["gmail"],
      })

      const run = await resumeNativeComposioBundleRun(navigatorFor(win), check)

      expect(run?.status).toBe("done")
      expect(run?.connected).toEqual(["gmail"])
      expect(run?.unconfirmed).toEqual(["googlecalendar"])
      expect(win.closed).toBe(true)
      expect(run && composioBundleStepStates(run)).toEqual({
        gmail: "connected",
        googlecalendar: "unconfirmed",
      })
    }
  })

  it("records a confirmed final step as connected", async () => {
    const win = fakeWindow()
    writeComposioBundleRun({
      ...newComposioBundleRun(["gmail", "googlecalendar"]),
      index: 1,
      connected: ["gmail"],
    })

    const run = await resumeNativeComposioBundleRun(
      navigatorFor(win),
      async () => true
    )

    expect(run?.status).toBe("done")
    expect(run?.connected).toEqual(["gmail", "googlecalendar"])
    expect(run?.unconfirmed).toEqual([])
  })

  it("does not apply a stale check to a run started while it was pending", async () => {
    const win = fakeWindow()
    writeComposioBundleRun(
      newComposioBundleRun(["gmail", "googlecalendar"], Date.now() - 1_000)
    )

    const run = await resumeNativeComposioBundleRun(
      navigatorFor(win),
      async () => {
        // The first run is stopped and a new one starts at the same index.
        writeComposioBundleRun(
          newComposioBundleRun(["gmail", "googlecalendar"], Date.now())
        )
        return true
      }
    )

    expect(run?.status).toBe("running")
    expect(run?.index).toBe(0)
    expect(run?.connected).toEqual([])
    expect(win.visited).toEqual([])
  })

  it("does nothing when the run was stopped while the check was in flight", async () => {
    const win = fakeWindow()
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googlecalendar"]))

    const run = await resumeNativeComposioBundleRun(
      navigatorFor(win),
      async () => {
        cancelComposioBundleRun()
        return true
      }
    )

    expect(run?.status).toBe("cancelled")
    expect(run?.connected).toEqual([])
    expect(win.visited).toEqual([])
  })
})

describe("composioBundleStepStates", () => {
  it("shows the queue the way the dialog reads it", () => {
    const states = composioBundleStepStates({
      ...newComposioBundleRun(["gmail", "googlecalendar", "googledrive"]),
      index: 1,
      connected: ["gmail"],
    })

    expect(states).toEqual({
      gmail: "connected",
      googlecalendar: "connecting",
      googledrive: "queued",
    })
  })

  it("reports what a stopped run never reached", () => {
    const states = composioBundleStepStates({
      ...newComposioBundleRun(["gmail", "googledrive"]),
      index: 1,
      connected: ["gmail"],
      status: "cancelled",
    })

    expect(states).toEqual({ gmail: "connected", googledrive: "stopped" })
  })
})

describe("callback signalling", () => {
  const callbackWindow = (search: string) =>
    ({
      location: { href: `https://app.heyditto.ai/settings/apps${search}` },
      history: { state: null, replaceState: vi.fn() },
      close: vi.fn(),
    }) as unknown as Window

  it("recognizes only a real callback load", () => {
    expect(isComposioCallbackPage(callbackWindow(""))).toBe(false)
    expect(
      isComposioCallbackPage(callbackWindow("?composio_connection=complete"))
    ).toBe(true)
  })

  it("carries the selected reconnect ID through callback storage and clears it from the URL", () => {
    const target = callbackWindow(
      "?composio_connection=complete&composio_reconnect_id=ca-selected"
    )
    const listener = vi.fn()
    const stop = onComposioConnectionComplete(listener)
    signalComposioConnectionComplete(target)
    const value = localStorage.getItem("apps:composio-connection-complete")!
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "apps:composio-connection-complete",
        newValue: value,
      })
    )
    expect(listener).toHaveBeenCalledWith("ca-selected")
    clearComposioCallbackParam(target)
    expect(target.history.replaceState).toHaveBeenCalledWith(
      null,
      "",
      "/settings/apps"
    )
    stop()
  })

  it("writes a different value each time, or the opener never hears the second one", () => {
    signalComposioConnectionComplete()
    const first = localStorage.getItem("apps:composio-connection-complete")
    signalComposioConnectionComplete()

    expect(localStorage.getItem("apps:composio-connection-complete")).not.toBe(
      first
    )
  })
})

// DITTO-1818: the popup only closed once Settings › Apps had mounted inside
// it, signed in, at the right route. A single connection needs none of that.
describe("finishComposioCallbackEarly", () => {
  const popupAt = (search: string) =>
    ({
      location: { href: `https://app.heyditto.ai/settings/apps${search}` },
      history: { state: null, replaceState: vi.fn() },
      close: vi.fn(),
      closed: false,
      setTimeout: vi.fn(),
    }) as unknown as Window & { close: ReturnType<typeof vi.fn> }

  it("signals the opener and closes a single connection's window before the app renders", () => {
    const target = popupAt("?composio_connection=complete")
    const listener = vi.fn()
    const stop = onComposioConnectionComplete(listener)

    expect(finishComposioCallbackEarly(target)).toBe(true)

    const value = localStorage.getItem("apps:composio-connection-complete")
    expect(value).not.toBeNull()
    window.dispatchEvent(
      new StorageEvent("storage", {
        key: "apps:composio-connection-complete",
        newValue: value,
      })
    )
    expect(listener).toHaveBeenCalledTimes(1)
    expect(target.close).toHaveBeenCalledTimes(1)
    expect(target.history.replaceState).toHaveBeenCalledWith(
      null,
      "",
      "/settings/apps"
    )
    stop()
  })

  it("does nothing on an ordinary page load", () => {
    const target = popupAt("")
    expect(finishComposioCallbackEarly(target)).toBe(false)
    expect(target.close).not.toHaveBeenCalled()
    expect(localStorage.getItem("apps:composio-connection-complete")).toBeNull()
  })

  it("leaves a multi-app run in progress to the Apps surface that mints its next link", () => {
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googledrive"]))
    const target = popupAt("?composio_connection=complete")

    expect(finishComposioCallbackEarly(target)).toBe(false)
    expect(target.close).not.toHaveBeenCalled()
    expect(readComposioBundleRun()?.status).toBe("running")
  })

  it("ends a run that was stopped from the dialog along with its window", () => {
    writeComposioBundleRun(newComposioBundleRun(["gmail", "googledrive"]))
    cancelComposioBundleRun()
    const target = popupAt("?composio_connection=complete")

    expect(finishComposioCallbackEarly(target)).toBe(true)
    expect(target.close).toHaveBeenCalledTimes(1)
    expect(readComposioBundleRun()).toBeNull()
  })
})

describe("connect requests", () => {
  const pageWindow = (search: string) =>
    ({
      location: { href: `https://app.heyditto.ai/settings/apps${search}` },
      history: { state: null, replaceState: vi.fn() },
    }) as unknown as Window

  it("reads one app slug and nothing that is not one", () => {
    expect(readComposioConnectParam(pageWindow("?connect=Jira"))).toBe("jira")
    expect(
      readComposioConnectParam(pageWindow("?connect=google_calendar"))
    ).toBe("google_calendar")
    expect(readComposioConnectParam(pageWindow(""))).toBe("")
    expect(readComposioConnectParam(pageWindow("?connect=%3Cscript%3E"))).toBe(
      ""
    )
    expect(
      readComposioConnectParam(pageWindow(`?connect=${"a".repeat(65)}`))
    ).toBe("")
  })

  it("drops only the connect parameter", () => {
    const win = pageWindow("?connect=jira&tab=apps#top")
    clearComposioConnectParam(win)
    expect(win.history.replaceState).toHaveBeenCalledWith(
      null,
      "",
      "/settings/apps?tab=apps#top"
    )
  })

  it("matches a Router tool prefix to a hyphenated toolkit slug", () => {
    expect(
      matchesComposioConnectSlug("google-calendar", "google_calendar")
    ).toBe(true)
    expect(matchesComposioConnectSlug("jira", "jira")).toBe(true)
    expect(matchesComposioConnectSlug("jira", "")).toBe(false)
    expect(matchesComposioConnectSlug("jira_cloud", "jira")).toBe(false)
  })
})

describe("concurrent mintLink and same-ms run isolation (TLA+ regressions)", () => {
  it("does not navigate when a run is cancelled while mintLink is in flight", async () => {
    const win = fakeWindow()
    const mint = Promise.withResolvers<string>()
    const started = beginComposioBundleRun(["gmail", "googlecalendar"], {
      mintLink: () => mint.promise,
      navigate: win.navigate,
      close: win.close,
    })

    cancelComposioBundleRun()
    mint.resolve("https://connect.composio.dev/gmail")
    await started

    expect(win.visited).toEqual([])
    expect(readComposioBundleRun()?.status).toBe("cancelled")
  })

  it("does not resurrect a cancelled run or close the window when a stale mintLink rejects", async () => {
    const win = fakeWindow()
    const mint = Promise.withResolvers<string>()
    const started = beginComposioBundleRun(["gmail"], {
      mintLink: () => mint.promise,
      navigate: win.navigate,
      close: win.close,
    })

    cancelComposioBundleRun()
    mint.reject(new Error("aborted"))
    await started

    expect(readComposioBundleRun()?.status).toBe("cancelled")
    expect(readComposioBundleRun()?.failed).toEqual([])
    expect(win.closed).toBe(false)
  })

  it("ignores a stale mintLink rejection after a newer run starts in the same millisecond", async () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000)
    try {
      const win1 = fakeWindow()
      const win2 = fakeWindow()
      const mint1 = Promise.withResolvers<string>()
      const run1Promise = beginComposioBundleRun(["gmail", "googlecalendar"], {
        mintLink: () => mint1.promise,
        navigate: win1.navigate,
        close: win1.close,
      })

      await beginComposioBundleRun(["notion", "slack"], navigatorFor(win2))

      mint1.reject(new Error("stale failure"))
      await run1Promise

      expect(readComposioBundleRun()?.slugs).toEqual(["notion", "slack"])
      expect(readComposioBundleRun()?.status).toBe("running")
      expect(readComposioBundleRun()?.index).toBe(0)
      expect(win1.visited).toEqual([])
      expect(win1.closed).toBe(false)
    } finally {
      nowSpy.mockRestore()
    }
  })

  it("ignores a stale native isConnected check when a new run starts in the same millisecond", async () => {
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_500)
    try {
      const win = fakeWindow()
      writeComposioBundleRun(newComposioBundleRun(["gmail", "googlecalendar"]))

      const run = await resumeNativeComposioBundleRun(
        navigatorFor(win),
        async () => {
          writeComposioBundleRun(newComposioBundleRun(["notion", "slack"]))
          return true
        }
      )

      expect(run?.slugs).toEqual(["notion", "slack"])
      expect(run?.index).toBe(0)
      expect(run?.connected).toEqual([])
      expect(win.visited).toEqual([])
    } finally {
      nowSpy.mockRestore()
    }
  })
})
