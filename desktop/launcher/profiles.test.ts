import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"

vi.mock("electron", () => ({}))

import {
  openProfile,
  parseProfiles,
  readProfiles,
  switchToProfile,
} from "./chrome"
import { ListCache } from "./listCache"
import type { LauncherUsage } from "./model"
import type { ChatComputer } from "./openChat"
import { linkKey, parseLink, profileKey } from "./profiles"
import { recordUsage } from "./rank"
import { parseStore } from "./store"
import { buildView, type ViewInput } from "./view"

const NOW = Date.UTC(2026, 11, 1)
const none: LauncherUsage = { items: {}, learned: {} }
const chrome = { id: "/Applications/Google Chrome.app", name: "Google Chrome" }
const apps = [
  chrome,
  { id: "/Applications/Slack.app", name: "Slack" },
  { id: "/Applications/Chronicle.app", name: "Chronicle" },
]
const localState = {
  profile: {
    info_cache: {
      Default: {
        name: "Person 1",
        is_using_default_name: true,
        gaia_name: "Sam Lee",
        gaia_given_name: "Sam",
        user_name: "sam@example.com",
        active_time: 1,
      },
      "Profile 1": {
        name: "Acme",
        user_name: "sam@acme.example",
        active_time: 3,
      },
      "Profile 2": { name: "Client", active_time: 2 },
      "Profile 3": { name: "Temporary", is_ephemeral: true },
      "../Escape": { name: "Bad" },
      "--flag": { name: "Bad" },
    },
  },
}
const read = parseProfiles(localState, chrome)
const profiles = (nicknames: Record<string, string> = {}) =>
  read.map((row) => ({ ...row, nickname: nicknames[row.directory] ?? "" }))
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
    profiles: profiles(),
    listStep: null,
    playlists: [],
    agents: [],
    results: [],
    usage: none,
    settings: {
      shortcut: "Command+Space",
      commands: false,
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
  view(input).groups[0]?.rows.map((row) => row.title) ?? []

describe("reading Chrome's profiles", () => {
  it("names them as Chrome does, and skips what can't be opened", () => {
    expect(read.map(({ name, email }) => [name, email])).toEqual([
      ["Sam", "sam@example.com"],
      ["Acme", "sam@acme.example"],
      ["Client", ""],
    ])
    expect(parseProfiles({ profile: [] }, chrome)).toEqual([])
    expect(parseProfiles(null, chrome)).toEqual([])
  })

  it("reads each installed Chrome, and nothing for one never opened", async () => {
    const support = await mkdtemp(join(tmpdir(), "profiles-"))
    try {
      await mkdir(join(support, "Google/Chrome"), { recursive: true })
      const file = join(support, "Google/Chrome/Local State")
      const canary = { id: "/x.app", name: "Google Chrome Canary" }
      await writeFile(file, JSON.stringify(localState))
      const lists = new ListCache({
        dir: () => support,
        cipher: { isEncryptionAvailable: () => false } as never,
        logError: vi.fn(),
      })
      const names = async () =>
        (await readProfiles([...apps, canary], lists, support)).map(
          ({ name }) => name
        )
      expect(await readProfiles([...apps, canary], lists, support)).toEqual(
        read
      )
      // Half written: the last list stays, and it is read again after that.
      await writeFile(file, "{")
      expect(await names()).toEqual(["Sam", "Acme", "Client"])
      const { Default } = localState.profile.info_cache
      await writeFile(
        file,
        JSON.stringify({ profile: { info_cache: { Default } } })
      )
      expect(await names()).toEqual(["Sam"])
    } finally {
      await rm(support, { recursive: true })
    }
  })

  it("passes the profile and the link to Chrome as separate arguments", async () => {
    const run = vi.fn((_file, _args, _options, done) => done(null))
    const url = "https://example.com/?a=1&b=$(x)"
    expect(await openProfile(read[1], url, run as never)).toBe(true)
    expect(run.mock.calls[0].slice(0, 2)).toEqual([
      "/usr/bin/open",
      [
        ...["-n", "-a", chrome.id, "--args"],
        "--profile-directory=Profile 1",
        url,
      ],
    ])
  })
})

describe("names in Chrome's Profiles menu", () => {
  const names = (...rows: Record<string, unknown>[]) =>
    parseProfiles({ profile: { info_cache: { ...rows } } }, chrome).map(
      (row) => row.menuName
    )
  const sam = { gaia_given_name: "Sam", gaia_name: "Sam Lee" }

  it("puts the profile's own name after the account's", () => {
    expect(
      names(
        { ...sam, name: "Work" },
        { ...sam, name: "sam" },
        { name: "Client" },
        { gaia_name: "Ana", name: "Person 4", is_using_default_name: true },
        { ...sam, name: "x", enterprise_label: "Acme" }
      )
    ).toEqual(["Sam (Work)", "Sam", "Client", "Ana", "Sam (Acme)"])
  })

  it("tells two unnamed profiles of the same person apart", () => {
    const unnamed = { ...sam, is_using_default_name: true }
    expect(
      names({ ...unnamed, name: "Person 1" }, { ...unnamed, name: "Person 2" })
    ).toEqual(["Sam (Person 1)", "Sam (Person 2)"])
  })
})

describe("switching to a profile", () => {
  /** Chrome as the driver has it, with these profiles in its menu. */
  const mac = ({
    menu = ["Sam", "Acme", "Client"],
    windows = true,
    running = true,
    accessibility = true,
    stopped = false,
  } = {}) => {
    const chosen: string[] = []
    let front = false
    let looked = true
    const engine = (name: string, args: Record<string, unknown>) => {
      switch (name) {
        case "computer_list_apps":
          return {
            apps: [
              { pid: 7, name: "Slack", launch_path: apps[1].id },
              {
                pid: running ? 42 : 0,
                name: chrome.name,
                launch_path: chrome.id,
              },
            ],
          }
        case "computer_list_windows": {
          const bounds = { x: 0, y: 0, width: 900, height: 700 }
          return {
            windows: windows
              ? [{ pid: 42, window_id: 5, bounds, layer: 0, z_index: 3 }]
              : [],
          }
        }
        case "computer_bring_to_front":
          front = true
          looked = false
          return { effect: "partial" }
        case "computer_get_window_state":
          looked = true
          return { elements: [] }
        case "computer_click": {
          const [top, item] = args.menu as string[]
          if (!front || !looked || top !== "Profiles" || !menu.includes(item))
            return { isError: true }
          chosen.push(item)
          return {}
        }
      }
      throw new Error(name)
    }
    const close = vi.fn()
    const computer = {
      localPolicy: { status: () => ({ localStopped: stopped }) },
      prepare: async () => {},
      status: async () => ({ accessibility }),
      prepareLiveCall: async () => ({
        createSession: async () => ({
          call: async (name: string, args: Record<string, unknown>) => {
            const { isError, ...structuredContent } = engine(name, args) as {
              isError?: boolean
            }
            return { isError, structuredContent }
          },
          close,
        }),
      }),
    } as unknown as ChatComputer
    return { chosen, close, go: () => switchToProfile(read[1], () => computer) }
  }

  it("chooses it in Chrome's own menu", async () => {
    const { chosen, close, go } = mac()
    expect(await go()).toBe(true)
    expect(chosen).toEqual(["Acme"])
    expect(close).toHaveBeenCalledOnce()
  })

  it("leaves it to be opened when the menu can't be used", async () => {
    for (const state of [
      { running: false },
      { windows: false },
      { accessibility: false },
      { stopped: true },
      { menu: ["Sam"] },
    ]) {
      const { chosen, go } = mac(state)
      expect(await go()).toBe(false)
      expect(chosen).toEqual([])
    }
  })
})

describe("finding a profile", () => {
  it("lists them under Chrome, the last used first", () => {
    expect(titles({ text: "chrome" })).toEqual([
      "Google Chrome",
      "Acme",
      "Client",
      "Sam",
    ])
    expect(titles({ text: "slack" })).toEqual(["Slack"])
  })

  it("puts the one picked for a search above Chrome the next time", () => {
    const usage = recordUsage(none, profileKey(read[2].id), "chrome", NOW)
    expect(titles({ text: "chrome", usage })[0]).toBe("Client")
  })

  it("finds one by name, email, browser and name, or nickname", () => {
    expect(titles({ text: "acme" })[0]).toBe("Acme")
    expect(titles({ text: "sam@ex" })[0]).toBe("Sam")
    expect(titles({ text: "chrome client" })[0]).toBe("Client")
    const named = profiles({ "Profile 2": "slack" })
    const [row] = view({ text: "slack", profiles: named }).groups[0].rows
    expect(row).toMatchObject({
      title: "slack",
      detail: "Client",
      action: { type: "open-profile", id: read[2].id, url: null },
    })
  })

  it("offers nothing to choose when Chrome has one profile", () => {
    const one = profiles().slice(0, 1)
    expect(titles({ text: "chrome", profiles: one })).toEqual(["Google Chrome"])
  })

  it("lists and filters them after Tab", () => {
    const listStep = { step: "pick", appId: chrome.id } as const
    expect(titles({ listStep })).toEqual(["Acme", "Client", "Sam"])
    expect(titles({ listStep, text: "cli" })).toEqual(["Client"])
    expect(titles({ listStep, text: "zzz" })).toEqual([])
  })

  it("saves a nickname, and removes one left empty", () => {
    const listStep = { step: "name", id: read[1].id } as const
    const rows = (input: Partial<ViewInput>) =>
      view({ listStep, ...input }).groups.flatMap((group) => group.rows)
    expect(rows({ text: " work " })[0].action).toMatchObject({
      nickname: "work",
    })
    expect(rows({})).toEqual([])
    const named = profiles({ "Profile 1": "work" })
    expect(rows({ profiles: named })[0].title).toBe("Remove the nickname")
    expect(
      parseStore({ nicknames: { a: "work", b: 3, c: "" } }).nicknames
    ).toEqual({ a: "work" })
  })
})

describe("links", () => {
  it.each([
    ["https://example.com/a?b=c", "https://example.com/a?b=c"],
    ["github.com", "https://github.com/"],
    ["docs.example.travel/x", "https://docs.example.travel/x"],
    ["localhost:3000/a", "http://localhost:3000/a"],
  ])("reads %s as a link", (text, url) => {
    expect(parseLink(text)).toBe(url)
  })

  it.each([
    "main.ts",
    "notes.md",
    "sam@example.com",
    "file:///etc/passwd",
    "javascript:alert(1)",
    "see https://example.com",
    "15/3",
    "",
  ])("leaves %j alone", (text) => {
    expect(parseLink(text)).toBeNull()
  })

  it("offers every profile, the one used for that site first", () => {
    const text = "https://github.com/a"
    expect(titles({ text })).toEqual(["Acme", "Client", "Sam"])
    const usage = recordUsage(none, linkKey(text, read[0].id), "", NOW)
    expect(titles({ text: "github.com/b", usage })[0]).toBe("Sam")
    expect(titles({ text: "example.com", usage })[0]).toBe("Acme")
    const { groups } = view({ text })
    expect(groups[0].rows[0].action).toMatchObject({ url: text })
    expect(groups.at(-1)?.rows[0].action.type).toBe("ask")
  })

  it("still asks Ditto about a link without Chrome", () => {
    expect(view({ text: "github.com", profiles: [] }).mode).toBe("prompt")
  })
})
