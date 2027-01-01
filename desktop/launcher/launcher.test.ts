import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"

const windows = vi.hoisted(() => ({
  all: [] as unknown[],
  focused: null as unknown,
}))
vi.mock("electron", () => ({
  ipcRenderer: {},
  BrowserWindow: {
    getAllWindows: () => windows.all,
    getFocusedWindow: () => windows.focused,
  },
}))

import {
  LAUNCHER_APP_CHANNEL as APP_CHANNEL,
  LAUNCHER_APP_EVENT as APP_EVENT,
} from "../preloadLauncher"
import { AppIcons, scanApps, watchApps } from "./apps"
import { calculate } from "./calculate"
import { chatProblem } from "./chats"
import { parseAppHistory, readAppHistory } from "./history"
import {
  LAUNCHER_APP_CHANNEL,
  LAUNCHER_APP_EVENT,
  type LauncherAgent,
  type LauncherChat,
  type LauncherChatApp,
  type LauncherUsage,
  MAX_FILE_BYTES,
  parsePrompt,
  parseSnapshot,
} from "./model"
import {
  appKey,
  chatKey,
  frequentApps,
  matchScore,
  rankApps,
  recordUsage,
  typoScore,
} from "./rank"
import { spotlightConflict } from "./spotlight"
import { parseStore } from "./store"
import { buildView, type ViewInput } from "./view"
import { dialogParentWindow, markLauncherWindow } from "./windows"

const NOW = Date.UTC(2026, 11, 1)
const DAY = 86_400_000
const actionId = "0b8f0a52-3c57-4f0e-9d57-0d9f3a1c2b4e"
const none: LauncherUsage = { items: {}, learned: {} }
const apps = [
  "Safari",
  "Slack",
  "Visual Studio Code",
  "System Settings",
  "Google Chrome",
  "Calculator",
  "Calendar",
].map((name) => ({ id: `/Applications/${name}.app`, name }))
const agent = (id: string, more: Partial<LauncherAgent> = {}) => ({
  id,
  name: id,
  detail: "",
  main: false,
  needsYou: 0,
  unread: 0,
  lastActivityAt: 0,
  face: "",
  space: "",
  elsewhere: false,
  account: "",
  scopes: ["everywhere"],
  ...more,
})
const agents = [
  agent("Ditto", { main: true }),
  agent("Research"),
  agent("Inbox"),
]
const view = (input: Partial<ViewInput>) =>
  buildView({
    text: "",
    asking: false,
    settingsOpen: false,
    scope: null,
    scoping: false,
    scopes: [],
    connected: true,
    files: [],
    to: null,
    chats: { apps: [], chats: [], loading: false },
    openChats: null,
    openLists: [],
    apps,
    profiles: [],
    listStep: null,
    playlists: [],
    agents,
    results: [],
    usage: none,
    settings: {
      shortcut: "Command+Space",
      commands: true,
      terminal: "Terminal",
    },
    commands: [],
    runs: {},
    music: null,
    shortcutActive: true,
    spotlight: "none",
    now: NOW,
    ...input,
  })
const titles = (input: Partial<ViewInput>) =>
  view(input).groups.flatMap((group) => group.rows.map((row) => row.title))
const first = (query: string, usage = none) =>
  rankApps(apps, query, usage, NOW, 5)[0]?.item.name

describe("agent faces", () => {
  const face = (value: string) =>
    parseSnapshot({ agents: [agent("a", { face: value })] })?.agents[0].face

  it("takes a PNG picture and nothing else", () => {
    const png = "data:image/png;base64,iVBORw0KGgo="
    expect(face(png)).toBe(png)
    expect(face("<svg/>")).toBe("")
    expect(face("https://example.com/a.png")).toBe("")
  })

  it("drops a picture that is too long instead of cutting it short", () => {
    expect(face(`data:image/png;base64,${"A".repeat(60_000)}`)).toBe("")
  })
})

describe("agents in other Spaces", () => {
  const here = [
    agent("Ditto", { main: true, space: "Personal Space" }),
    agent("Research", { space: "Personal Space" }),
  ]
  const away = agent('["r","acme"]', {
    name: "Research",
    space: "Acme",
    elsewhere: true,
    needsYou: 1,
    lastActivityAt: NOW,
  })
  const all = [away, ...here]
  const rowsOf = (input: Partial<ViewInput>) =>
    view({ agents: all, apps: [], ...input }).groups.flatMap(({ rows }) => rows)
  const used = recordUsage(none, `agent:${away.id}`, "", NOW)

  it("says which Space each one is in", () => {
    const found = rowsOf({ text: "research" }).filter(
      ({ action }) => action.type === "open-agent"
    )
    expect(found.map(({ kind }) => kind).sort()).toEqual([
      "Acme",
      "Personal Space",
    ])
  })

  it("finds one by its Space, below those found by name", () => {
    expect(rowsOf({ text: "research acme" })[0]).toMatchObject({
      kind: "Acme",
      action: { type: "open-agent", id: away.id },
    })
    const named = agent("Acme helper", { space: "Personal Space" })
    expect(
      rowsOf({ text: "acme", agents: [away, named] }).map(({ title }) => title)
    ).toEqual(["Acme helper", "Research", expect.any(String)])
  })

  it("leaves them out of an untouched bar until one is used", () => {
    const kinds = (usage: LauncherUsage) =>
      rowsOf({ usage }).map(({ kind }) => kind)
    expect(kinds(none)).not.toContain("Acme")
    expect(kinds(used)).toContain("Acme")
  })

  it("never puts one ahead of this Space's main agent for a prompt", () => {
    const targets = (usage: LauncherUsage) =>
      rowsOf({ text: "write this up for me please", usage })
        .filter(({ action }) => action.type === "ask")
        .map(({ title, kind }) => `${title} in ${kind}`)
    const [ditto, near, far] = [
      "Ditto in Personal Space",
      "Research in Personal Space",
      "Research in Acme",
    ]
    expect(targets(none)).toEqual([ditto, near, far])
    expect(targets(used)).toEqual([ditto, far, near])
  })

  it("keeps the Space through the published snapshot", () => {
    expect(parseSnapshot({ agents: [away] })?.agents[0]).toEqual(away)
  })
})

describe("launcher ranking", () => {
  it.each([
    ["sl", "Slack"],
    ["vsc", "Visual Studio Code"],
    ["vscode", "Visual Studio Code"],
    ["chrome", "Google Chrome"],
    ["settings", "System Settings"],
    ["SAFÁRI", "Safari"],
  ])("finds %s", (query, name) => {
    expect(
      first(query.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase())
    ).toBe(name)
  })

  it("does not match a sentence or scattered letters to a name", () => {
    expect(matchScore("s".repeat(65), "s".repeat(80))).toBe(0)
    expect(matchScore("svd", "Visual Studio Code")).toBe(0)
  })

  it("puts what the person opened for a query first the next time", () => {
    expect(first("cal")).toBe("Calendar")
    const key = appKey("/Applications/Calculator.app")
    expect(first("cal", recordUsage(none, key, "cal", NOW))).toBe("Calculator")
  })

  it.each([
    ["chorm", "Google Chrome"],
    ["chrmoe", "Google Chrome"],
    ["hcrome", "Google Chrome"],
    ["chromw", "Google Chrome"],
    ["slakc", "Slack"],
    ["calender", "Calendar"],
    ["visaul studoi", "Visual Studio Code"],
  ])("finds the app meant by %s", (query, name) => {
    expect(first(query)).toBe(name)
    const result = view({ text: query })
    expect(result.mode).toBe("search")
    expect(result.groups[0].rows[0].title).toBe(name)
    // Asking Ditto stays one step away, for when it was no slip.
    expect(result.groups.at(-1)?.rows[0].action.type).toBe("ask")
  })

  it("finds an agent by a misspelled name", () => {
    expect(titles({ text: "reserach" })[0]).toBe("Research")
  })

  it.each([
    "hello",
    "thanks",
    "good idea",
    "chorm is slow, can you look at why",
  ])("still asks Ditto for %s", (text) => {
    expect(view({ text }).mode).toBe("prompt")
  })

  it("does not guess from a short word or a wrong first letter", () => {
    expect(typoScore("test", "TextEdit")).toBe(0)
    expect(typoScore("motion", "Notion")).toBe(0)
    expect(typoScore("ntoe", "Notes")).toBeGreaterThan(0)
  })

  it("never guesses when something has that name", () => {
    const named = [...apps, { id: "stack", name: "Stack" }]
    const key = appKey("/Applications/Slack.app")
    let usage = none
    for (let i = 0; i < 50; i++) usage = recordUsage(usage, key, "", NOW)
    const found = (query: string) =>
      rankApps(named, query, usage, NOW, 5).map(({ item }) => item.name)
    expect(found("stack")).toEqual(["Stack"])
    expect(found("slakc")).toEqual(["Slack"])
  })

  it("gives up quickly on a name made of repeated words", () => {
    const started = performance.now()
    matchScore(`${"a".repeat(63)}b`, "aa ".repeat(100))
    expect(performance.now() - started).toBeLessThan(500)
  })

  it("keeps the latest searches, numbers included", () => {
    let usage = none
    for (let i = 0; i < 300; i++)
      usage = recordUsage(usage, "app:x", `q${i}`, NOW + i)
    usage = recordUsage(usage, "app:calc", "123", NOW + 300)
    expect(usage.learned["123"]?.id).toBe("app:calc")
    expect(usage.learned.q0).toBeUndefined()
    expect(Object.keys(usage.learned)).toHaveLength(300)
    expect(parseStore({ usage }).usage).toEqual(usage)
  })

  it("never stores a prompt, and lets old habits fade", () => {
    const usage = recordUsage(none, "app:x", "what is on my calendar", NOW)
    expect(usage.learned).toEqual({})
    const later = recordUsage(usage, "app:x", "", NOW + 14 * DAY)
    expect(later.items["app:x"].score).toBeCloseTo(1.5)
  })
})

describe("launcher view", () => {
  it("opens on agents, the ones that need the person first", () => {
    const rows = titles({
      agents: [...agents, agent("Reviewer", { needsYou: 1 })],
      usage: recordUsage(none, appKey("/Applications/Slack.app"), "", NOW),
    })
    expect(rows[0]).toBe("Reviewer")
    expect(rows).toContain("Slack")
  })

  it("says how to get agents when Ditto isn't signed in or open", () => {
    const row = "Open Ditto to See Your Agents"
    expect(titles({ agents: [], connected: false })).toContain(row)
    expect(titles({ agents: [] })).not.toContain(row)
  })

  it("puts what plays on top, and its buttons under the app it plays in", () => {
    const music = {
      appId: apps[1].id,
      appName: "Slack",
      title: "Tide",
      artist: "",
      playing: true,
      next: true,
      previous: true,
      repeat: null,
      shuffle: null,
      art: "",
    }
    expect(titles({ music })[0]).toBe("Tide")
    expect(titles({ music, text: "slack" }).slice(0, 2)).toEqual([
      "Slack",
      "Tide",
    ])
    expect(titles({ music, text: "pause" })[0]).toBe("Pause")
  })

  it("keeps a name search on the app, with asking Ditto one step away", () => {
    const result = view({ text: "slack" })
    expect(result.mode).toBe("search")
    expect(result.groups[0].rows[0].title).toBe("Slack")
    expect(result.groups.at(-1)?.rows[0].action).toEqual({
      type: "ask",
      agentId: "Ditto",
    })
  })

  it.each([
    { text: "xqzw" },
    { text: "summarize what changed in the repo since Monday" },
    { files: [{ name: "a.png", size: 1, type: "" }] },
  ])("asks the main agent first for %o", (input) => {
    const result = view(input)
    expect(result.mode).toBe("prompt")
    expect(result.groups[0].rows[0].action).toEqual({
      type: "ask",
      agentId: "Ditto",
    })
    expect(result.groups[0].rows.length).toBe(agents.length)
  })

  it("can still ask Ditto before any agents are known", () => {
    expect(view({ text: "xqzw", agents: [] }).groups[0].rows[0].action).toEqual(
      { type: "ask", agentId: null }
    )
  })

  it("says when Spotlight still answers the chosen shortcut", () => {
    const [group] = view({
      settingsOpen: true,
      spotlight: "command-space",
    }).groups
    expect(group.rows[0].action).toEqual({ type: "keyboard-settings" })
    expect(view({ settingsOpen: true }).groups).toHaveLength(1)
  })
})

describe("launcher input from other windows", () => {
  it("uses the same channel names in both preloads", () => {
    expect([APP_CHANNEL, APP_EVENT]).toEqual([
      LAUNCHER_APP_CHANNEL,
      LAUNCHER_APP_EVENT,
    ])
  })

  it("drops malformed agents and files", () => {
    expect(parseSnapshot(null)).toBeNull()
    const snapshot = parseSnapshot({
      agents: [agent("a", { face: "<img>" }), { id: "b" }, agent("a"), 4],
    })
    expect(snapshot?.agents).toEqual([agent("a")])
    expect(parsePrompt({ actionId, text: "  ", files: [] })).toBeNull()
    const big = new Uint8Array(MAX_FILE_BYTES + 1)
    const small = new Uint8Array([1])
    expect(
      parsePrompt({
        actionId,
        text: "hi",
        files: [{ name: "big", bytes: big }, { bytes: small }, "x"],
      })?.files
    ).toEqual([{ name: "file", type: "", bytes: small }])
  })

  it("suggests commands unless that was turned off", () => {
    const on = (settings: object) => parseStore({ settings }).settings.commands
    // Saved before there was a choice.
    expect(on({ shortcut: "Command+Space" })).toBe(true)
    expect(on({ commands: true })).toBe(true)
    expect(on({ commands: false })).toBe(false)
  })

  it("reads a damaged settings file as empty", () => {
    const empty = {
      settings: { shortcut: null, commands: true, terminal: "Terminal" },
      usage: none,
      ran: [],
      nicknames: {},
      fields: {},
      scopes: {},
    }
    expect(parseStore("nope")).toEqual(empty)
    const field = { role: "AXTextArea", label: "message", id: "", bottom: 0.9 }
    expect(
      parseStore({ fields: { slack: field, claude: { role: "AXButton" } } })
    ).toEqual({ ...empty, fields: { slack: field } })
    expect(
      parseStore({
        settings: { shortcut: "Command+Q" },
        usage: { items: { a: { score: "1" } }, learned: { a: 1 } },
      })
    ).toEqual(empty)
  })
})

describe("sending to a chat", () => {
  const chat = (
    app: string,
    title: string,
    more: Partial<LauncherChat> = {}
  ): LauncherChat => ({
    id: `${app}/${title}`,
    app: { id: app.toLowerCase(), name: app },
    title,
    detail: "",
    sendsAs: "Sends as @me",
    lastActivityAt: 0,
    limits: { files: 2, fileBytes: 10, totalBytes: 15, characters: 20 },
    ...more,
  })
  const chats = {
    apps: [
      { id: "slack", name: "Slack" },
      { id: "telegram", name: "Telegram" },
      { id: "email", name: "Email" },
    ],
    chats: [
      chat("Slack", "design", { lastActivityAt: 1 }),
      chat("Slack", "Maya Chen", { lastActivityAt: 2 }),
      chat("Telegram", "Maya Chen", { lastActivityAt: 3 }),
    ],
    loading: false,
  }
  const pick = (text: string, app: LauncherChatApp | null = null) =>
    view({ text, chats, to: { step: "pick", app } }).groups.flatMap((group) =>
      group.rows.map((row) => [row.title, row.kind])
    )

  it("lists the latest chats, then the apps", () => {
    expect(pick("")).toEqual([
      ["Maya Chen", "Telegram"],
      ["Maya Chen", "Slack"],
      ["design", "Slack"],
      ["Slack", "Choose a chat"],
      ["Telegram", "Choose a chat"],
      ["Email", "Choose a chat"],
    ])
  })

  it("finds a chat by name, by app, or by both", () => {
    expect(pick("slack maya")[0]).toEqual(["Maya Chen", "Slack"])
    expect(pick("slack")[0]).toEqual(["Slack", "Choose a chat"])
    expect(pick("maya", chats.apps[0])).toEqual([["Maya Chen", "Slack"]])
    expect(pick("nobody")).toEqual([])
  })

  const search = (text: string, more: Partial<ViewInput> = {}) =>
    view({ text, chats, ...more })
  const named = (text: string, more: Partial<ViewInput> = {}) =>
    (
      search(text, more).groups.find((group) => group.label === "Message")
        ?.rows ?? []
    ).map((row) => [row.title, row.detail, row.kind])

  it("lists each app a person can be reached in when their name is typed", () => {
    const { mode, groups } = search("maya")
    expect(mode).toBe("search")
    expect(groups[0].label).toBe("Message")
    expect(named("maya")).toEqual([
      ["Maya Chen", "Sends as @me", "Telegram"],
      ["Maya Chen", "Sends as @me", "Slack"],
    ])
    expect(named("slack maya").map((row) => row[2])).toEqual(["Slack"])
    // Enter and Tab write the message; neither sends the name.
    const [row] = groups[0].rows
    expect(row.action).toEqual({ type: "write-chat", chat: chats.chats[2] })
    expect(row.tab?.action).toBe(row.action)
  })

  it("finds who a picture is for, and nothing that can't take one", () => {
    const files = [{ name: "a.png", size: 1, type: "image/png" }]
    expect(named("maya", { files })).toEqual(named("maya"))
    const claude = { id: "/Applications/Claude.app", name: "Claude" }
    const clock = { id: "/Applications/Clock.app", name: "Clock" }
    const [first, ...others] = search("cl", {
      files,
      apps: [clock, claude],
    }).groups
    expect(first.rows.map((row) => row.action)).toEqual([
      { type: "write-open-chat", app: claude },
    ])
    expect(first.rows[0].tab?.action).toEqual(first.rows[0].action)
    expect(others.flatMap(({ rows }) => rows)[0].action.type).toBe("ask")
  })

  it("finds a chat or project of an app by its name", () => {
    const claude = { id: "/Applications/Claude.app", name: "Claude" }
    const listed = (name: string, project = false) => ({
      name,
      project,
      section: "Pinned",
      nth: 0,
    })
    const given = {
      apps: [claude],
      openLists: [
        {
          appId: claude.id,
          open: "",
          chats: [listed("Rose garden", true), listed("Taxes")],
        },
        {
          appId: "/Applications/Gone.app",
          open: "",
          chats: [listed("Garden")],
        },
      ],
    }
    const target = "chat:0:Rose garden"
    const files = [{ name: "a.png", size: 1, type: "image/png" }]
    for (const more of [{}, { files }]) {
      const [row, ...others] = search("garden", { ...given, ...more }).groups[0]
        .rows
      expect(row).toMatchObject({
        title: "Rose garden",
        kind: "Claude project",
      })
      expect(row.action).toEqual({
        type: "write-open-chat",
        app: claude,
        target,
      })
      expect(others).toEqual([])
    }
    const to = { step: "pick", app: null } as const
    expect(search("garden", { ...given, to }).groups[0].rows[0].action).toEqual(
      { type: "pick-open-chat", app: claude, target }
    )
  })

  it("offers this Mac's chat apps for a message that is already written", () => {
    const claude = { id: "/Applications/Claude.app", name: "Claude" }
    const to = { step: "pick", app: null } as const
    const labels = (text: string) =>
      search(text, { to, apps: [claude] }).groups.map(({ label }) => label)
    expect(labels("cla")[0]).toBe("Apps on this Mac")
    expect(labels("").at(-1)).toBe("Apps on this Mac")
    expect(labels("maya")).not.toContain("Apps on this Mac")
  })

  it("leaves apps and requests as they were", () => {
    const slack = search("slack")
    expect(slack.groups[0].rows[0].action.type).toBe("open-app")
    expect(named("slack")).toEqual([])
    // An app of the same name stays first.
    const same = { ...chats, chats: [chat("Slack", "Safari")] }
    expect(search("safari", { chats: same }).groups[0].label).toBe("Results")
    expect(named("m")).toEqual([])
    expect(named("ask maya about the launch")).toEqual([])
    expect(search("ask maya about the launch").mode).toBe("prompt")
  })

  it("puts the app last used for a name first", () => {
    const key = chatKey(chats.chats[1].id)
    const usage = recordUsage(none, key, "maya", NOW)
    expect(named("maya", { usage })[0][2]).toBe("Slack")
  })

  it("offers email only for a whole address", () => {
    expect(pick("dana@example.com")).toEqual([["dana@example.com", "Email"]])
    expect(pick("dana@", chats.apps[2])).toEqual([])
    expect(pick("dana@example.com", chats.apps[0])).toEqual([])
  })

  it("shows only the chosen chat under the message, with whose account", () => {
    const { mode, groups } = view({
      text: "slack",
      chats,
      to: { step: "chat", chat: chats.chats[1] },
    })
    expect(mode).toBe("chat")
    expect(groups.flatMap((group) => group.rows)).toEqual([
      expect.objectContaining({
        title: "Maya Chen",
        detail: "Sends as @me",
        kind: "Slack",
        action: { type: "send-chat", chat: chats.chats[1] },
      }),
    ])
  })

  it("says what is in the way before sending", () => {
    const file = (size: number) => ({ name: "a.png", size })
    const slack = chats.chats[0]
    const text = chat("LinkedIn", "Kai", {
      limits: { files: 0, fileBytes: 0, totalBytes: 0, characters: 0 },
    })
    expect(chatProblem(slack, "hi", [file(10)])).toBe("")
    expect(chatProblem(slack, "x".repeat(21), [])).toMatch(/^1 characters/)
    expect(chatProblem(slack, "", [file(11)])).toMatch(/over Slack/)
    expect(chatProblem(slack, "", [file(9), file(9)])).toMatch(/together/)
    expect(chatProblem(slack, "", [1, 1, 1].map(file))).toMatch(/up to 2/)
    expect(chatProblem(text, "hi", [file(1)])).toMatch(/text only/)
  })

  it("never turns a chat it can't read into a prompt for an agent", () => {
    const prompt = { actionId, text: "hi", files: [] }
    expect(parsePrompt({ ...prompt, chat: { id: "x" } })).toBeNull()
    expect(
      parsePrompt({ ...prompt, agentId: "a", chat: chats.chats[0] })
    ).toEqual({ ...prompt, agentId: null, chat: chats.chats[0] })
    expect(parsePrompt({ ...prompt, actionId: "1" })).toBeNull()
  })
})

describe("spotlightConflict", () => {
  const entry = (enabled: boolean, keys: number[]) =>
    JSON.stringify({ enabled, value: { parameters: keys, type: "standard" } })
  it.each([
    ["never changed", null, "command-space"],
    ["on", entry(true, [32, 49, 1 << 20]), "command-space"],
    ["turned off", entry(false, [32, 49, 1 << 20]), "none"],
    ["moved to Option", entry(true, [32, 49, 1 << 19]), "none"],
  ])("%s", (_name, json, expected) => {
    expect(spotlightConflict(json)).toBe(expected)
  })
})

describe("app scan", () => {
  it("lists apps one folder deep, once each, never a bundle's helpers", async () => {
    const root = await mkdtemp(join(tmpdir(), "launcher-"))
    try {
      for (const path of [
        "a/Notes.app/Contents/Helper.app",
        "a/Utilities/Terminal.app",
        "a/Deep/er/Hidden.app",
        "b/Notes.app",
      ])
        await mkdir(join(root, path), { recursive: true })
      await writeFile(join(root, "a/readme.txt"), "")
      const found = await scanApps([
        join(root, "a"),
        join(root, "b"),
        join(root, "missing"),
      ])
      expect(found).toEqual([
        { id: join(root, "a/Notes.app"), name: "Notes" },
        { id: join(root, "a/Utilities/Terminal.app"), name: "Terminal" },
      ])

      const render = vi.fn(async () => Buffer.from("png"))
      const load = async () => {
        const icons = new AppIcons(() => join(root, "icons"), render)
        await icons.load(found, () => {})
        return Object.keys(icons.known())
      }
      expect(await load()).toHaveLength(2)
      expect(await load()).toHaveLength(2)
      expect(render).toHaveBeenCalledTimes(2)

      // An updated app shows its new icon without a restart.
      const icons = new AppIcons(() => join(root, "icons"), render)
      await icons.load(found, () => {})
      await utimes(found[0].id, new Date(0), new Date(0))
      const fresh: string[] = []
      await icons.load(found, (loaded) => fresh.push(...Object.keys(loaded)))
      expect(fresh).toEqual([found[0].id])
      expect(render).toHaveBeenCalledTimes(3)
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe("dialogParentWindow", () => {
  it("never puts a dialog on the launcher", () => {
    const window = () =>
      ({ isDestroyed: () => false, webContents: {} }) as never
    const [bar, first, second] = [window(), window(), window()]
    markLauncherWindow(bar)
    windows.all = [bar, first, second]
    windows.focused = bar
    expect(dialogParentWindow()).toBe(first)
    windows.focused = second
    expect(dialogParentWindow()).toBe(second)
    windows.all = [bar]
    windows.focused = bar
    expect(dialogParentWindow()).toBeNull()
  })
})

describe("watchApps", () => {
  it("starts watching a folder that appears later", async () => {
    const dir = await mkdtemp(join(tmpdir(), "launcher-watch-"))
    const root = join(dir, "Applications")
    const appeared = Promise.withResolvers<void>()
    const installed = Promise.withResolvers<void>()
    const waiting = [appeared, installed]
    const stop = watchApps([root], () => waiting.shift()?.resolve(), 20)
    try {
      await mkdir(root)
      await appeared.promise
      await mkdir(join(root, "New.app"))
      await installed.promise
    } finally {
      stop()
      await rm(dir, { recursive: true, force: true })
    }
  })
})

describe("app history from macOS", () => {
  const mdls = (count: number, ...daysAgo: number[]) => {
    const dates = daysAgo.map((days) =>
      new Date(NOW - days * DAY).toISOString().replace("T", " ").slice(0, 19)
    )
    return `kMDItemLastUsedDate = ${dates[0]} +0000
kMDItemUseCount     = ${count}
kMDItemUsedDates    = (
${dates.map((date) => `    "${date} +0000"`).join(",\n")}
)
`
  }
  const nothing = `kMDItemLastUsedDate = (null)
kMDItemUseCount     = (null)
kMDItemUsedDates    = (null)
`

  it("lists apps by how much they are opened, never by name", () => {
    const record: Record<string, string> = {
      Slack: mdls(40, 0, 1, 2, 3),
      "Google Chrome": mdls(900, 0, 1, 2, 3),
      Calculator: mdls(300, 90, 91, 92, 93, 94, 95),
      Safari: mdls(2, 1),
    }
    const used = apps.map((app) => ({
      ...app,
      used: parseAppHistory(record[app.name] ?? nothing, NOW),
    }))
    const names = (list: { name: string }[]) => list.map((app) => app.name)
    expect(names(frequentApps(used, none, NOW, 8))).toEqual([
      "Google Chrome",
      "Slack",
      "Safari",
      "Calculator",
    ])
    expect(frequentApps(apps, none, NOW, 8)).toEqual([])
    expect(names(rankApps(used, "s", none, NOW, 2).map((r) => r.item))).toEqual(
      ["Slack", "Safari"]
    )
  })

  it("falls back to the last time it was opened", () => {
    const last = "kMDItemLastUsedDate = 2026-11-30 00:00:00 +0000\n"
    expect(parseAppHistory(last, NOW)?.score).toBeCloseTo(0.95, 2)
    expect(parseAppHistory("", NOW)).toBeUndefined()
  })

  it("finds Safari's history where macOS keeps it", async () => {
    const id = "/System/Cryptexes/App/System/Applications/Safari.app"
    const history = await readAppHistory([{ id, name: "Safari" }], async (at) =>
      at === "/Applications/Safari.app" ? mdls(5, 1) : nothing
    )
    expect(history.get(id)?.score).toBeGreaterThan(0)
  })
})

describe("answers", () => {
  it.each([
    ["2+2", "4"],
    ["0.1 + 0.2 =", "0.3"],
    ["1,200 * 3", "3,600"],
    ["2 + 3 × 4", "14"],
    ["(2 + 3) x 4", "20"],
    ["-2^2", "-4"],
    ["2^-1", "0.5"],
    ["2 ** 3 ** 2", "512"],
    ["15% of 80", "12"],
    ["80 + 10%", "88"],
    ["80 - 10%", "72"],
    ["10 km in miles", "6.21371192237 mi"],
    ["72 f to c", "22.2222222222 °C"],
    ["0 c to f", "32 °F"],
    ["10 in in cm", "25.4 cm"],
    ["5 lbs to kg", "2.26796185 kg"],
    ["(1+1) h to min", "120 min"],
    ["2 gb in mb", "2,000 MB"],
  ])("%s is %s", (text, shown) => {
    expect(calculate(text)?.shown).toBe(shown)
  })

  it.each([
    "42",
    "2 +",
    "1/0",
    "(2",
    "2026-12-29",
    "555-1234",
    "415-555-1234",
    "7-zip",
    "1password",
    "5 km to kg",
    "3 things to do",
    "",
  ])("leaves %j alone", (text) => {
    expect(calculate(text)).toBeNull()
  })

  it("puts the answer first, and still offers to ask Ditto", () => {
    const { groups } = view({ text: "1,200 * 3" })
    expect(groups[0].rows[0].action).toEqual({ type: "copy", text: "3600" })
    expect(groups.at(-1)?.rows[0].action.type).toBe("ask")
    expect(view({ text: "2+2", asking: true }).mode).toBe("prompt")
  })
})
