import { mkdir, mkdtemp, rm, utimes, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({ ipcRenderer: {} }))

import {
  LAUNCHER_APP_CHANNEL as APP_CHANNEL,
  LAUNCHER_APP_EVENT as APP_EVENT,
} from "../preloadLauncher"
import { AppIcons, scanApps } from "./apps"
import {
  LAUNCHER_APP_CHANNEL,
  LAUNCHER_APP_EVENT,
  type LauncherAgent,
  type LauncherUsage,
  MAX_FILE_BYTES,
  parsePrompt,
  parseSnapshot,
} from "./model"
import { appKey, matchScore, rankApps, recordUsage } from "./rank"
import { spotlightConflict } from "./spotlight"
import { parseStore } from "./store"
import { buildView, type ViewInput } from "./view"

const NOW = Date.UTC(2026, 11, 1)
const DAY = 86_400_000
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
    hasFiles: false,
    apps,
    agents,
    results: [],
    usage: none,
    settings: { shortcut: "Command+Space" },
    shortcutActive: true,
    spotlight: "none",
    now: NOW,
    ...input,
  })
const titles = (input: Partial<ViewInput>) =>
  view(input).groups.flatMap((group) => group.rows.map((row) => row.title))
const first = (query: string, usage = none) =>
  rankApps(apps, query, usage, NOW, 5)[0]?.item.name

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
    })
    expect(rows[0]).toBe("Reviewer")
    expect(rows).toContain("Slack")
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
    { hasFiles: true },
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
    expect(parsePrompt({ text: "  ", files: [] })).toBeNull()
    const big = new Uint8Array(MAX_FILE_BYTES + 1)
    const small = new Uint8Array([1])
    expect(
      parsePrompt({
        text: "hi",
        files: [{ name: "big", bytes: big }, { bytes: small }, "x"],
      })?.files
    ).toEqual([{ name: "file", type: "", bytes: small }])
  })

  it("reads a damaged settings file as empty", () => {
    const empty = { settings: { shortcut: null }, usage: none }
    expect(parseStore("nope")).toEqual(empty)
    expect(
      parseStore({
        settings: { shortcut: "Command+Q" },
        usage: { items: { a: { score: "1" } }, learned: { a: 1 } },
      })
    ).toEqual(empty)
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
