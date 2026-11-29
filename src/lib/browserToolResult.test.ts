import { describe, expect, it } from "vitest"
import {
  findBrowserSessionInToolResult,
  isAboutBlankBrowserSession,
  isBrowserToolName,
  isSuppressedBlankBrowserResult,
  parseBrowserToolResult,
} from "./browserToolResult"

const session = {
  id: "session-1",
  viewUrl: "/api/v5/browser/sessions/session-1/view/",
  page: { title: "Ditto", url: "https://app.heyditto.ai" },
}

describe("parseBrowserToolResult", () => {
  it("parses browser metadata carried by an image tool result", () => {
    expect(parseBrowserToolResult(JSON.stringify(session))).toEqual(session)
  })
})

describe("isBrowserToolName", () => {
  it.each([
    "browser_navigate",
    "browser_observe",
    "browser_snapshot",
    "browser_scroll",
    "browser_interact",
    "browser_wait",
    "browser_tabs",
    "browser_debug",
    "browser_self_test",
  ])("recognizes %s", (name) => {
    expect(isBrowserToolName(name)).toBe(true)
  })

  it("does not claim non-browser image tools", () => {
    expect(isBrowserToolName("create_image")).toBe(false)
    expect(isBrowserToolName(undefined)).toBe(false)
  })
})

describe("findBrowserSessionInToolResult", () => {
  it("finds the session a direct browser tool returns at the root", () => {
    expect(findBrowserSessionInToolResult(JSON.stringify(session))).toEqual(
      session
    )
  })

  it("finds the session a Code Mode script returned from run_code", () => {
    expect(
      findBrowserSessionInToolResult(
        JSON.stringify({ return: session, console: "", error: "" })
      )
    ).toEqual(session)
  })

  it("finds a session nested inside the returned value", () => {
    expect(
      findBrowserSessionInToolResult({
        return: { steps: [{ opened: session }] },
      })
    ).toEqual(session)
  })

  it("finds a session in a still-encoded nested payload", () => {
    expect(
      findBrowserSessionInToolResult({ return: JSON.stringify(session) })
    ).toEqual(session)
  })

  it("finds a session a script re-encoded on the way out", () => {
    expect(
      findBrowserSessionInToolResult(
        JSON.stringify({ return: JSON.stringify(session), console: "" })
      )
    ).toEqual(session)
  })

  it("finds the session the backend attaches to a run_code envelope", () => {
    // ditto-assistant/backend#2659: a script that returns only a field still
    // has to open the live view, so the envelope carries `browser`.
    expect(
      findBrowserSessionInToolResult(
        JSON.stringify({
          return: "DittoBench \u2014 Tools, Memory & Speed",
          console: "",
          browser: session,
        })
      )
    ).toEqual(session)
  })

  it("keeps walking past a wrapper that has no view of its own", () => {
    // The outer object parses as a session but has nothing to open; the live
    // one underneath it must still win.
    expect(
      findBrowserSessionInToolResult({
        id: "outer",
        viewUrl: "",
        page: { title: "", url: "" },
        browser: session,
      })
    ).toEqual(session)
  })

  it("ignores a run that produced no session", () => {
    expect(
      findBrowserSessionInToolResult(
        JSON.stringify({ return: null, console: "opened\n", error: "" })
      )
    ).toBeNull()
    expect(findBrowserSessionInToolResult("plain text output")).toBeNull()
    expect(
      findBrowserSessionInToolResult(JSON.stringify({ id: "img-1" }))
    ).toBeNull()
    expect(findBrowserSessionInToolResult(undefined)).toBeNull()
  })

  it("ignores a session with no view to open", () => {
    expect(
      findBrowserSessionInToolResult({ return: { ...session, viewUrl: "" } })
    ).toBeNull()
  })

  it("stops searching past the depth cap", () => {
    expect(
      findBrowserSessionInToolResult({ a: { b: { c: { d: session } } } })
    ).toEqual(session)
    expect(
      findBrowserSessionInToolResult({ a: { b: { c: { d: { e: session } } } } })
    ).toBeNull()
  })
})

describe("about:blank and unrendered browser session detection (FB-112)", () => {
  const blankSession = {
    id: "ditto-c-blank",
    viewUrl: "/api/v5/browser/sessions/ditto-c-blank/view/?ticket=t",
    mode: "desktop" as const,
    page: { title: "", url: "about:blank" },
  }

  it("identifies cold-start about:blank pages without flagging empty desktop takeovers", () => {
    expect(isAboutBlankBrowserSession(blankSession)).toBe(true)
    expect(
      isAboutBlankBrowserSession({
        page: { title: "about:blank", url: " ABOUT:BLANK " },
      })
    ).toBe(true)
    expect(isAboutBlankBrowserSession(session)).toBe(false)
    expect(isAboutBlankBrowserSession({ page: { title: "", url: "" } })).toBe(
      false
    )
    expect(
      isAboutBlankBrowserSession({
        page: { title: "Real Page", url: "about:blank" },
      })
    ).toBe(false)
  })

  it("suppresses about:blank results when the tool reported rendered: false", () => {
    expect(
      isSuppressedBlankBrowserResult(
        JSON.stringify({
          return: { rendered: false, steps: [{ action: "open" }] },
          browser: blankSession,
        }),
        blankSession
      )
    ).toBe(true)
    expect(
      isSuppressedBlankBrowserResult(
        { rendered: false, ...blankSession },
        blankSession
      )
    ).toBe(true)
    expect(
      isSuppressedBlankBrowserResult(
        { return: { rendered: true }, browser: blankSession },
        blankSession
      )
    ).toBe(false)
    expect(
      isSuppressedBlankBrowserResult(
        { return: { rendered: false }, browser: session },
        session
      )
    ).toBe(false)
  })

  it("caps recursion depth across multiply JSON-encoded strings", () => {
    let encoded: string = JSON.stringify({ rendered: false })
    for (let i = 0; i < 6; i++) {
      encoded = JSON.stringify(encoded)
    }
    expect(isSuppressedBlankBrowserResult(encoded, blankSession)).toBe(false)
  })
})
