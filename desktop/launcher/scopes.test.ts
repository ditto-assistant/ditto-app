import { describe, expect, it } from "vitest"
import type { LauncherAgent } from "./model"
import {
  acceleratorLabel,
  acceleratorOf,
  adoptScopes,
  isAccelerator,
  type LauncherScope,
  parseSavedScopes,
  type SavedScope,
  SCOPE_COLORS,
  type ShownScope,
  shownScopes,
} from "./scopes"
import { buildView, type ViewInput } from "./view"

const live = (id: string, more: Partial<LauncherScope> = {}) => ({
  id,
  kind: "org" as const,
  name: id,
  main: `main-${id}`,
  open: false,
  ...more,
})
const saved = (more: Partial<SavedScope> = {}): SavedScope => ({
  kind: "org",
  name: "Acme",
  main: "main-acme",
  color: "teal",
  shortcut: null,
  ...more,
})

describe("scope shortcuts", () => {
  const press = (code: string, held: string) =>
    acceleratorOf({
      code,
      ctrlKey: held.includes("⌃"),
      altKey: held.includes("⌥"),
      shiftKey: held.includes("⇧"),
      metaKey: held.includes("⌘"),
    })

  it("reads the keys, not what they type", () => {
    expect(press("Digit1", "⌥")).toBe("Alt+1")
    expect(press("KeyA", "⌘⇧")).toBe("Shift+Command+A")
    expect(press("AltLeft", "⌥")).toBeNull()
    expect(acceleratorLabel("Shift+Command+A")).toBe("⇧⌘ A")
  })

  it("leaves every app its own keys", () => {
    const works = [
      "Alt+1",
      "Alt+C",
      "Control+1",
      "Control+Alt+Left",
      "Shift+Command+A",
      "F5",
    ]
    const doesNot = [
      "Command+C",
      "Control+C",
      "A",
      "Shift+A",
      "Alt+Escape",
      "Alt+",
      "",
    ]
    expect(works.filter(isAccelerator)).toEqual(works)
    expect(doesNot.filter(isAccelerator)).toEqual([])
    // The same keys are always written the same way.
    expect(isAccelerator("Command+Shift+A")).toBe(false)
  })
})

describe("saved scopes", () => {
  it("gives each a color of its own and keeps what was chosen", () => {
    const ids = SCOPE_COLORS.map((color) => live(color))
    const first = adoptScopes({}, ids)
    expect(new Set(Object.values(first).map(({ color }) => color)).size).toBe(7)
    expect(adoptScopes(first, ids)).toBe(first)

    const chosen = { acme: saved({ color: "pink", shortcut: "Alt+1" }) }
    const renamed = adoptScopes(chosen, [live("acme", { name: "Acme Inc" })])
    expect(renamed.acme).toMatchObject({
      name: "Acme Inc",
      color: "pink",
      shortcut: "Alt+1",
    })
  })

  it("keeps the color of an account that is signed out for it", () => {
    const first = adoptScopes({}, [live("studio")])
    const both = adoptScopes(first, [live("acme")])
    expect(both.acme.color).not.toBe(both.studio.color)
  })

  it("still offers one with a shortcut before Ditto has opened", () => {
    const all = { acme: saved({ shortcut: "Alt+1" }), old: saved() }
    expect(shownScopes([], all, new Set())).toEqual([
      expect.objectContaining({
        id: "acme",
        main: "main-acme",
        shortcutActive: false,
      }),
    ])
  })

  it("reads a damaged file without two on one shortcut", () => {
    const read = parseSavedScopes([
      ["a", saved({ shortcut: "Alt+1" })],
      ["b", saved({ shortcut: "Alt+1" })],
      ["c", { ...saved(), color: "red" }],
      ["d", null],
    ])
    expect(Object.keys(read)).toEqual(["a", "b"])
    expect(read.b.shortcut).toBeNull()
  })
})

describe("the bar in a scope", () => {
  const agent = (id: string, scopes: string[], main = false) =>
    ({
      id,
      name: id,
      detail: "",
      main,
      needsYou: 0,
      unread: 0,
      lastActivityAt: 0,
      face: "",
      space: "",
      elsewhere: !main,
      account: "",
      scopes,
    }) satisfies LauncherAgent
  const acme: ShownScope = {
    ...live("acme"),
    color: "violet",
    shortcut: "Alt+2",
    shortcutActive: true,
  }
  const agents = [
    agent("main", ["everywhere"], true),
    agent("helper", ["everywhere", "acme"]),
    agent("main-acme", ["everywhere", "acme"]),
    agent("repeated", ["acme"]),
  ]
  const view = (more: Partial<ViewInput>) =>
    buildView({
      text: "",
      asking: false,
      settingsOpen: false,
      scope: acme,
      scoping: false,
      scopes: [acme],
      connected: true,
      files: [],
      to: null,
      chats: { apps: [], chats: [], loading: false },
      openChats: null,
      openLists: [],
      apps: [{ id: "/Applications/Helper.app", name: "Helper" }],
      profiles: [],
      listStep: null,
      playlists: [],
      agents,
      results: [{ id: "c", kind: "chat", title: "helper chat", detail: "" }],
      usage: { items: {}, learned: {} },
      settings: { shortcut: null, commands: true, terminal: "Terminal" },
      shortcutActive: false,
      spotlight: "none",
      commands: [],
      runs: {},
      music: null,
      now: 0,
      ...more,
    })
  const keys = (more: Partial<ViewInput>) =>
    view(more).groups.flatMap(({ rows }) => rows.map(({ key }) => key))

  it("lists only what is in it", () => {
    expect(keys({})).toEqual([
      "open-agent:main-acme",
      "open-agent:helper",
      "open-agent:repeated",
      "command:new-chat",
    ])
    expect(keys({ text: "helper" })).toEqual([
      "open-agent:helper",
      "ask:main-acme",
    ])
    expect(keys({ text: "helper", scope: { ...acme, open: true } })).toContain(
      "chat:c"
    )
    expect(keys({ scope: null })).not.toContain("open-agent:repeated")
  })

  it("asks its own main agent, never the one that is open in Ditto", () => {
    const text = "what changed since yesterday in the plan?"
    expect(keys({ text })[0]).toBe("ask:main-acme")
    // Before its agents were read, and where there is no main agent.
    const [first] = view({ text, agents: [] }).groups[0].rows
    expect(first.action).toEqual({ type: "ask", agentId: "main-acme" })
    expect(keys({ text, agents: [], scope: { ...acme, main: "" } })).toEqual([])
  })

  it("is chosen by name, with its shortcut beside it", () => {
    const { groups } = view({ scoping: true, text: "acme" })
    expect(groups.flatMap(({ rows }) => rows)).toEqual([
      expect.objectContaining({ key: "scope:acme", kind: "⌥ 2" }),
    ])
  })
})
