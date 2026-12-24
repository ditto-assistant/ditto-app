import { describe, expect, it } from "vitest"
import {
  graphOfPath,
  isSettingsPath,
  planSettingsHistoryStep,
  samePlace,
  SETTINGS_RETURN_STATE_KEY,
  settingsReturnFromState,
} from "@/lib/settingsHistory"

const from = (path: string) => ({ [SETTINGS_RETURN_STATE_KEY]: path })

describe("isSettingsPath", () => {
  it.each([
    ["/settings", true],
    ["/settings/models", true],
    ["/settings?graph=a", true],
    ["/settingsx", false],
    ["/chat/settings", false],
    ["/ai/models", false],
    ["/", false],
  ])("%s → %s", (path, expected) => {
    expect(isSettingsPath(path)).toBe(expected)
  })
})

describe("settingsReturnFromState", () => {
  it("reads the recorded return path", () => {
    expect(settingsReturnFromState({ _depth: 3, ...from("/chat/a") })).toBe(
      "/chat/a"
    )
  })
  it.each([null, undefined, 1, "x", {}, { [SETTINGS_RETURN_STATE_KEY]: 4 }])(
    "ignores %p",
    (state) => {
      expect(settingsReturnFromState(state)).toBeUndefined()
    }
  )
  it("never treats a Settings page as somewhere to return to", () => {
    // A return target inside Settings is exactly the old loop.
    expect(settingsReturnFromState(from("/settings/models"))).toBeUndefined()
  })
})

describe("planSettingsHistoryStep", () => {
  it("entering Settings pushes and records where from", () => {
    expect(
      planSettingsHistoryStep({
        current: "/chat/t1?graph=a",
        desired: "/settings/models?graph=a",
        normalize: false,
        entryState: { _depth: 2 },
      })
    ).toEqual({
      kind: "navigate",
      replace: false,
      state: from("/chat/t1?graph=a"),
    })
  })

  it("moving between Settings pages replaces and keeps the return path", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/models",
        desired: "/settings/apps",
        normalize: false,
        entryState: { _depth: 3, ...from("/chat/t1") },
      })
    ).toEqual({ kind: "navigate", replace: true, state: from("/chat/t1") })
  })

  it("leaving for the page Settings was opened from pops the entry", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/apps",
        desired: "/chat/t1",
        normalize: false,
        entryState: { _depth: 3, ...from("/chat/t1") },
      })
    ).toEqual({ kind: "back" })
  })

  // The return path is the raw URL; the exit is rebuilt by URLSearchParams
  // (review on #3934). An equivalent query in another encoding still pops.
  it.each([
    ["/chat/t1?graph=team%20a", "/chat/t1?graph=team+a"],
    ["/chat/t1?b=2&graph=a", "/chat/t1?graph=a&b=2"],
    ["/chat/t%C3%A9", "/chat/t\u00e9"],
  ])(
    "pops when the return path %s and the exit %s are the same place",
    (recorded, desired) => {
      expect(
        planSettingsHistoryStep({
          current: "/settings/apps",
          desired,
          normalize: false,
          entryState: from(recorded),
        })
      ).toEqual({ kind: "back" })
    }
  )

  it("pops when Settings was opened on an explicit ?graph=main and exits to Main", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/models",
        desired: "/chat",
        normalize: false,
        entryState: from("/chat?graph=main"),
      })
    ).toEqual({ kind: "back" })
  })

  it("leaving for somewhere else pushes", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/apps",
        desired: "/files",
        normalize: false,
        entryState: from("/chat/t1"),
      })
    ).toEqual({ kind: "navigate", replace: false })
  })

  it("leaving an entry with no return path (a direct link) pushes", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/models",
        desired: "/",
        normalize: false,
        entryState: { _depth: 0 },
      })
    ).toEqual({ kind: "navigate", replace: false })
  })

  it("a redirect into Settings replaces and claims no return path", () => {
    expect(
      planSettingsHistoryStep({
        current: "/customize/models",
        desired: "/settings/models",
        normalize: true,
        entryState: { _depth: 4 },
      })
    ).toEqual({ kind: "navigate", replace: true })
  })

  it("normalizing out of Settings never pops", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/friends",
        desired: "/friends",
        normalize: true,
        entryState: from("/friends"),
      })
    ).toEqual({ kind: "navigate", replace: true })
  })

  // A Memory space switch inside Settings (review on #3934): popping would
  // land on the old space's entry and switch back, so the exit writes over
  // the Settings entry and Back reaches the opener instead of Settings.
  it.each([["/chat/t1?graph=b"], ["/?graph=b"], ["/chat?graph=b"]])(
    "leaving after a space switch replaces the entry (%s)",
    (desired) => {
      expect(
        planSettingsHistoryStep({
          current: "/settings/models?graph=b",
          desired,
          normalize: false,
          entryState: from("/chat/t1?graph=a"),
        })
      ).toEqual({ kind: "navigate", replace: true })
    }
  )

  it("leaving after switching back to Main replaces too", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/models",
        desired: "/chat/t1",
        normalize: false,
        entryState: from("/chat/t1?graph=a"),
      })
    ).toEqual({ kind: "navigate", replace: true })
  })

  it("a different page in the same space still pushes", () => {
    expect(
      planSettingsHistoryStep({
        current: "/settings/apps?graph=a",
        desired: "/files?graph=a",
        normalize: false,
        entryState: from("/chat/t1?graph=a"),
      })
    ).toEqual({ kind: "navigate", replace: false })
  })

  it("leaves non-Settings navigation alone", () => {
    expect(
      planSettingsHistoryStep({
        current: "/chat/a",
        desired: "/files",
        normalize: false,
        entryState: null,
      })
    ).toEqual({ kind: "navigate", replace: false })
    expect(
      planSettingsHistoryStep({
        current: "/chat/a",
        desired: "/chat/b",
        normalize: true,
        entryState: null,
      })
    ).toEqual({ kind: "navigate", replace: true })
  })
})

describe("graphOfPath", () => {
  it.each([
    ["/chat", "main"],
    ["/chat?graph=main", "main"],
    ["/chat?graph=team-a", "team-a"],
    ["/settings/models?x=1&graph=b", "b"],
  ])("%s → %s", (path, graph) => {
    expect(graphOfPath(path)).toBe(graph)
  })
})

describe("samePlace", () => {
  it("ignores query encoding and order", () => {
    expect(samePlace("/chat/a?x=1%202&y=3", "/chat/a?y=3&x=1+2")).toBe(true)
  })
  it("treats an explicit ?graph=main as Main", () => {
    expect(samePlace("/chat?graph=main", "/chat")).toBe(true)
    expect(samePlace("/chat/a?graph=main&x=1", "/chat/a?x=1")).toBe(true)
    expect(samePlace("/chat?graph=main", "/chat?graph=team")).toBe(false)
  })
  it("distinguishes paths, values and hashes", () => {
    expect(samePlace("/chat/a", "/chat/b")).toBe(false)
    expect(samePlace("/chat/a?graph=a", "/chat/a?graph=b")).toBe(false)
    expect(samePlace("/chat/a#x", "/chat/a#y")).toBe(false)
  })
})
