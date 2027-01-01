import { describe, expect, it, vi } from "vitest"
import type { LauncherApp, NowPlaying } from "./model"
import { playIn, readPlaylists as read, type Wanted } from "./musicApp"
import { readMusicPage } from "./musicPage"
import type { ChatComputer } from "./openChat"
import {
  parsePlaylists,
  type PlaylistList,
  playlistsTab,
  playQuery,
} from "./playlists"

const tidal: LauncherApp = { id: "/Applications/TIDAL.app", name: "TIDAL" }
const readPlaylists = (
  app: LauncherApp,
  computer: ChatComputer,
  before?: PlaylistList
) => {
  let clock = 0
  return read(app, computer, before, {
    wait: async (ms) => void (clock += ms),
    now: () => clock,
  })
}
const site = "https://desktop.tidal.com"

interface Node {
  role: string
  label?: string
  value?: string
  url?: string
  inside?: Node[]
}
const text = (value: string): Node => ({
  role: "AXStaticText",
  label: value,
  value,
})
const button = (label: string): Node => ({ role: "AXButton", label })
const link = (label: string, path: string): Node => ({
  role: "AXLink",
  label,
  url: site + path,
})
/** A result, as its page lists it: what it is, then who made it. */
const result = (name: string, path: string, artist?: string): Node[] => [
  { role: "AXGroup", label: name, inside: [button("Play")] },
  link(name, path),
  ...(artist ? [link(artist, "/artist/a/1")] : []),
]
const artistFirst = [
  ...result("The Harbour Lights", "/artist/the-harbour-lights/1"),
  ...result("Evening", "/track/8", "The Harbour Lights"),
  ...result("Evening Tide", "/track/9", "The Harbour Lights"),
]
const LISTS = [
  { name: "Focus", items: "17 items", path: "/playlist/a" },
  { name: "Sunday Kitchen", items: "1 item", path: "/playlist/b" },
  { name: "Focus", items: "4 items", path: "/playlist/c" },
]

/** A pretend TIDAL that obeys the driver, which takes only its newest tokens. */
function mac(change: Record<string, unknown> = {}) {
  const app = {
    url: "/",
    box: "",
    folded: false,
    /** The path of the playlist the player holds. */
    loaded: "",
    /** Its page can't be read until it was on the screen once. */
    drawn: true,
    /** How many playlists are loaded, of `lists`. The end loads two more. */
    loads: 99,
    lists: LISTS,
    inFront: false,
    /** How many times "home" is refused, as while the person types. */
    busy: 0,
    /** Looks come back empty once a key was pressed. */
    blind: false,
    minimized: false,
    /** Looks for which the results of the search before stay. */
    stale: 0,
    results: {} as Record<string, Node[]>,
    empty: false,
    playing: null as NowPlaying | null,
    ...change,
  }
  let clock = 0
  let looks = 0
  let shown: Record<string, any>[] = []
  let stale = { looks: 0, results: [] as Node[] }
  const pressed: string[] = []
  const keys: string[] = []

  const draw = () => {
    const all: Record<string, unknown>[] = []
    const look = `s${++looks}`
    const add = ({ inside = [], ...node }: Node, parent: number) => {
      const index = all.length
      all.push({
        element_index: index,
        parent_index: parent,
        element_token: `${look}:${index}`,
        ...node,
      })
      for (const child of inside) add(child, index)
    }
    add({ role: "AXWindow", label: "TIDAL" }, -1)
    if (!app.drawn || (app.blind && keys.length)) return all
    add({ role: "AXWebArea", label: "TIDAL", url: site + app.url }, 0)
    add(button(app.folded ? "Expand sidebar" : "Collapse sidebar"), 1)
    add(link("Home", "/"), 1)
    for (const { name, items, path } of app.lists.slice(0, app.loads))
      add(
        {
          ...link(`${name} ${items}`, path),
          inside: [
            app.folded || app.loaded === path
              ? { role: "AXImage" }
              : button("Play"),
            text(name),
            text(items),
          ],
        },
        1
      )
    add({ role: "AXTextField", label: "Search", value: app.box }, 1)
    if (app.url.startsWith("/playlist/")) {
      add({ role: "AXHeading", label: "Focus" }, 1)
      if (!app.empty) add(button("Play"), 1)
      add(button("Shuffle"), 1)
      add({ role: "AXTextField", label: "Search" }, 1)
      add({ role: "AXTable", label: "Tracklist" }, 1)
    }
    if (app.url.startsWith("/search")) {
      const query = new URL(site + app.url).searchParams.get("q") ?? ""
      const old = stale.looks-- > 0
      for (const node of old ? stale.results : (app.results[query] ?? []))
        add(node, 1)
    }
    // Someone else's playlist on the page isn't one of the person's.
    add(link("Playlist of the day", "/playlist/z"), 1)
    add(button("Now Playing"), 1)
    add(button("Play"), 1)
    return all
  }
  const start = (title: string) => {
    pressed.push(title)
    app.playing = {
      appId: tidal.id,
      appName: tidal.name,
      title,
      artist: "",
      playing: true,
      next: true,
      previous: true,
      repeat: null,
      shuffle: null,
      art: "",
    }
  }
  const open = vi.fn(async () => {
    app.drawn = true
    app.minimized = false
  })
  const engine = (name: string, args: Record<string, any>): object => {
    const at = shown.find((row) => row.element_token === args.element_token)
    if (args.element_token && !at) return { isError: true }
    switch (name) {
      case "computer_list_apps":
        return {
          apps: [
            {
              pid: 4,
              name: tidal.name,
              launch_path: tidal.id,
              active: app.inFront,
            },
          ],
        }
      case "computer_list_windows":
        return {
          windows: [
            {
              pid: 4,
              window_id: 9,
              bounds: { x: 0, y: 0, width: 1200, height: 900 },
            },
          ],
        }
      case "computer_get_window_state":
        return { elements: (shown = draw()) }
      case "computer_set_value":
        app.box = args.value
        return {}
      case "computer_press_key": {
        if (app.minimized)
          return { isError: true, code: "minimized_or_hidden_window" }
        if (args.key === "home" && app.busy-- > 0) return { isError: true }
        keys.push(args.key)
        if (args.key !== "return") {
          if (args.key === "end") app.loads += 2
          return {}
        }
        const query = new URL(site + app.url).searchParams.get("q") ?? ""
        stale = { looks: app.stale, results: app.results[query] ?? [] }
        app.url = `/search?${new URLSearchParams({ q: app.box })}`
        return {}
      }
      case "computer_click": {
        if (at?.role === "AXLink") {
          app.url = String(at.url).slice(site.length)
          pressed.push(app.url)
          return {}
        }
        const holder = shown[Number(at?.parent_index)]
        start(
          holder?.role === "AXWebArea"
            ? "its page"
            : String(holder?.url ?? holder?.label).replace(site, "")
        )
        return {}
      }
    }
    return {}
  }
  const computer = {
    prepare: async () => {},
    status: async () => ({ running: true, accessibility: true }),
    restart: async () => {},
    prepareLiveCall: async (current: () => boolean) => ({
      createSession: async () => ({
        call: async (name: string, args: Record<string, unknown>) => {
          if (!current()) throw new Error("No longer current")
          const { isError, ...structuredContent } = engine(name, args) as {
            isError?: boolean
          }
          return { isError, structuredContent }
        },
        close: () => {},
      }),
    }),
  } as unknown as ChatComputer
  const play = (wanted: Wanted) =>
    playIn(tidal, wanted, {
      computer: () => computer,
      open,
      playing: async () => app.playing,
      wait: async (ms) => void (clock += ms),
      now: () => clock,
    })
  return { app, computer, draw, keys, open, play, pressed }
}
const song = (title: string): NowPlaying => ({
  appId: tidal.id,
  appName: tidal.name,
  title,
  artist: "",
  playing: true,
  next: true,
  previous: true,
  repeat: null,
  shuffle: null,
  art: "",
})

describe("TIDAL", () => {
  it("is one of the apps with playlists and play by name", () => {
    expect(playlistsTab(tidal)?.label).toBe("Playlists")
    expect(playQuery("play evening tide on tidal", [tidal])).toEqual({
      wanted: "evening tide",
      app: tidal,
    })
  })

  it("lists the sidebar's playlists, folded or not, and no others", async () => {
    for (const folded of [false, true]) {
      const list = await readPlaylists(tidal, mac({ folded }).computer)
      expect(list).toEqual({
        appId: tidal.id,
        playlists: [
          { name: "Focus", detail: "17 items", nth: 0 },
          { name: "Sunday Kitchen", detail: "1 item", nth: 0 },
          { name: "Focus", detail: "4 items", nth: 1 },
        ],
      })
    }
  })

  const many = Array.from({ length: 5 }, (_, nth) => ({
    name: `List ${nth}`,
    items: "3 items",
    path: `/playlist/${nth}`,
  }))
  const names = (list: PlaylistList | null) =>
    list?.playlists.map(({ name }) => name)

  it("loads the playlists the sidebar holds back, once", async () => {
    const { computer, keys } = mac({ lists: many, loads: 2 })
    const list = await readPlaylists(tidal, computer)
    expect(names(list)).toEqual(many.map(({ name }) => name))
    expect(list?.partial).toBeUndefined()
    expect(keys).toEqual(["end", "end", "end", "home"])
    await readPlaylists(tidal, computer, list!)
    expect(keys).toHaveLength(4)
  })

  it("keeps what it knew when it can't load the rest", async () => {
    const whole = await readPlaylists(tidal, mac({ lists: many }).computer)
    for (const change of [{ inFront: true }, { minimized: true }]) {
      const { computer, keys } = mac({ lists: many, loads: 2, ...change })
      const list = await readPlaylists(tidal, computer, whole!)
      expect(names(list)).toEqual(names(whole))
      expect(list?.partial).toBe(true)
      expect(parsePlaylists(JSON.parse(JSON.stringify(list)))).toEqual(list)
      expect(keys).toEqual([])
      // It is read in full once that is possible.
      const later = mac({ lists: many, loads: 2 })
      const again = await readPlaylists(tidal, later.computer, list!)
      expect(again?.partial).toBeUndefined()
      expect(later.keys).toContain("end")
    }
  })

  it("goes back to the top, though the person uses the Mac", async () => {
    const { computer, keys } = mac({ lists: many, loads: 2, busy: 2 })
    expect(names(await readPlaylists(tidal, computer))).toHaveLength(5)
    expect(keys.at(-1)).toBe("home")
  })

  it("doesn't take a list for whole when it couldn't see the end", async () => {
    const { computer } = mac({ lists: many, loads: 2, blind: true })
    const list = await readPlaylists(tidal, computer)
    expect(names(list)).toHaveLength(2)
    expect(list?.partial).toBe(true)
  })

  it("loads more to play one further down", async () => {
    for (const minimized of [false, true]) {
      const { open, play, pressed } = mac({ lists: many, loads: 2, minimized })
      expect(await play({ playlist: { name: "List 4", nth: 0 } })).toEqual({
        played: true,
      })
      expect(pressed).toEqual(["/playlist/4"])
      expect(open).toHaveBeenCalledTimes(minimized ? 1 : 0)
    }
    const { play, pressed } = mac({ lists: many, loads: 2 })
    expect(await play({ playlist: { name: "Gone", nth: 0 } })).toEqual({
      played: false,
      problem: "That playlist isn’t in TIDAL now.",
    })
    expect(pressed).toEqual([])
  })

  it("plays a playlist from the sidebar, without leaving the page", async () => {
    const { open, play, pressed } = mac()
    expect(await play({ playlist: { name: "Focus", nth: 1 } })).toEqual({
      played: true,
    })
    expect(pressed).toEqual(["/playlist/c"])
    expect(open).not.toHaveBeenCalled()
  })

  it("plays one without a button from its own page", async () => {
    for (const change of [{ folded: true }, { loaded: "/playlist/a" }]) {
      const { play, pressed } = mac(change)
      expect(await play({ playlist: { name: "Focus", nth: 0 } })).toEqual({
        played: true,
      })
      expect(pressed).toEqual(["/playlist/a", "its page"])
    }
  })

  it("leaves the one that plays already alone", async () => {
    const { play, pressed } = mac({
      loaded: "/playlist/a",
      playing: song("Evening Tide"),
    })
    expect(await play({ playlist: { name: "Focus", nth: 0 } })).toEqual({
      played: true,
    })
    expect(pressed).toEqual([])
  })

  it("never presses the player's own Play for an empty playlist", async () => {
    const { play, pressed } = mac({ folded: true, empty: true })
    expect(await play({ playlist: { name: "Focus", nth: 0 } })).toMatchObject({
      played: false,
    })
    expect(pressed).toEqual(["/playlist/a"])
  })

  it("plays the song that was named, though its artist comes first", async () => {
    const results = {
      "evening tide harbour lights": artistFirst,
      "the harbour lights": artistFirst,
      "harbor lights evning": artistFirst,
    }
    for (const [query, wanted] of [
      ["evening tide harbour lights", "Evening Tide"],
      ["the harbour lights", "The Harbour Lights"],
      // Nothing matches all of it, so TIDAL's own order stands.
      ["harbor lights evning", "The Harbour Lights"],
    ]) {
      const { play, pressed } = mac({ results })
      expect(await play({ song: query })).toEqual({ played: true })
      expect(pressed).toEqual([wanted])
    }
  })

  it("waits for the results of the search before to go", async () => {
    const { play, pressed } = mac({
      url: "/search?q=old",
      // Two seconds and more.
      stale: 15,
      results: {
        old: result("Old Song", "/track/1"),
        new: result("New Song", "/track/2"),
      },
    })
    expect(await play({ song: "new" })).toEqual({ played: true })
    expect(pressed).toEqual(["New Song"])
  })

  it("opens TIDAL when it can't be read or searched where it is", async () => {
    for (const change of [{ drawn: false }, { minimized: true }]) {
      const { open, play, pressed } = mac({
        ...change,
        results: { a: result("A", "/track/1") },
      })
      expect(await play({ song: "a" })).toEqual({ played: true })
      expect(open).toHaveBeenCalledTimes(1)
      expect(pressed).toEqual(["A"])
    }
  })

  it("is told apart from another site by its address", () => {
    const page = mac().draw()
    const other = page.map((row) =>
      row.role === "AXWebArea" ? { ...row, url: "https://nottidal.com/" } : row
    )
    expect(readMusicPage(page).playlists).toHaveLength(3)
    expect(readMusicPage(other).playlists).toHaveLength(0)
  })
})
