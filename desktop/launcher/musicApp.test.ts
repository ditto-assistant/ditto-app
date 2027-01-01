import { describe, expect, it, vi } from "vitest"
import type { LauncherApp, NowPlaying } from "./model"
import { playIn, readPlaylists, type Wanted } from "./musicApp"
import { readMusicPage } from "./musicPage"
import type { ChatComputer } from "./openChat"
import { parsePlaylists, playQuery } from "./playlists"
import { buildView, type ViewInput } from "./view"

const yt: LauncherApp = {
  id: "/Users/me/Applications/Chrome Apps.localized/YouTube Music.app",
  name: "YouTube Music",
}
const notes: LauncherApp = { id: "/A/Notes.app", name: "Notes" }

/** As the driver reports the window, without what nothing here reads. */
interface Node {
  role: string
  label?: string
  value?: string
  url?: string
  inside?: Node[]
}
const site = "https://music.youtube.com"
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
const playlist = (name: string, detail: string): Node => ({
  role: "AXLink",
  label: `${name} ${detail} Play`,
  inside: [text(name), text(detail), button("Play")],
})
const playerBar: Node = {
  role: "AXToolbar",
  label: "Player bar",
  inside: [button("Previous"), button("Play"), button("Next")],
}
const songCard = [
  {
    ...link("Play Evening Tide - The Harbour Lights", "/watch?v=1"),
    inside: [button("Play Evening Tide - The Harbour Lights")],
  },
  link("Evening Tide", "/watch?v=1"),
  text("Song"),
  link("The Harbour Lights", "/channel/1"),
  button("Play"),
  button("Save to playlist"),
]
const rows = [
  button("Play Evening Tide (Live) - The Harbour Lights"),
  link("Evening Tide (Live)", "/watch?v=2"),
]
const artistCard = [
  link("The Harbour Lights", "/channel/1"),
  text("Artist"),
  button("Shuffle"),
  button("Mix"),
]

function page(
  url: string,
  { folded = false, results = [] as Node[], lists = [] as Node[] } = {},
  look = "s1"
) {
  const all: Record<string, unknown>[] = []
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
  add({ role: "AXWindow", label: "YouTube Music" }, -1)
  add({ role: "AXWebArea", label: "YouTube Music", url: site + url }, 0)
  add({ role: "AXCheckBox", label: "Guide", value: folded ? "0" : "1" }, 1)
  add({ role: "AXComboBox", label: "Search songs" }, 1)
  add({ role: "AXLink", label: "Home", inside: [text("Home")] }, 1)
  if (!folded) for (const row of lists) add(row, 1)
  if (url.startsWith("/search")) {
    add({ role: "AXRadioButton", label: "YT MUSIC", value: "1" }, 1)
    add({ role: "AXRadioButton", label: "Songs", value: "0" }, 1)
  }
  for (const row of results) add(row, 1)
  add(playerBar, 1)
  return all
}
const LISTS = [
  playlist("Liked Music", "Auto playlist"),
  playlist("Focus", "Sam"),
  playlist("Focus", "Kim"),
]

describe("the YouTube Music window", () => {
  const best = (results: Node[]) =>
    readMusicPage(page("/search?q=a", { results, lists: LISTS })).best?.label

  it("plays the card of the best result, and shuffles an artist", () => {
    expect(best([...songCard, ...rows])).toBe("Play")
    expect(best([...artistCard, ...rows])).toBe("Shuffle")
  })

  it("takes the first row that plays when there is no card", () => {
    expect(best(rows)).toBe("Play Evening Tide (Live) - The Harbour Lights")
    // In another language, where a card's button has no name that is known.
    const german = [
      button("Evening Tide von The Harbour Lights wiedergeben"),
      link("Evening Tide", "/watch?v=1"),
      button("Wiedergeben"),
    ]
    expect(best(german)).toBe(german[0].label)
  })

  it("never takes the player bar or a playlist for a result", () => {
    expect(best([])).toBeUndefined()
    expect(readMusicPage(page("/", { lists: LISTS })).best).toBeNull()
  })

  it("reads what was searched for, and the playlists", () => {
    const read = readMusicPage(
      page("/search?q=evening+tide+%26+caf%C3%A9", { lists: LISTS })
    )
    expect(read.searched).toBe("evening tide & café")
    expect(
      read.playlists.map(({ name, detail, nth }) => [name, detail, nth])
    ).toEqual([
      ["Liked Music", "Auto playlist", 0],
      ["Focus", "Sam", 0],
      ["Focus", "Kim", 1],
    ])
    expect(readMusicPage(null)).toMatchObject({ search: null, playlists: [] })
  })
})

/** A pretend app that obeys the driver, which takes only its newest tokens. */
function mac(change: Record<string, unknown> = {}) {
  const app = {
    running: true,
    url: "/",
    box: "",
    folded: false,
    minimized: false,
    /** How many times Enter does nothing, as it sometimes does. */
    deaf: 0,
    /** How many times Enter is refused for another reason. */
    refused: 0,
    results: [...songCard, ...rows],
    plays: true,
    accessibility: true,
    ...change,
  }
  let clock = 0
  let looks = 0
  let shown: Record<string, unknown>[] = []
  let song: NowPlaying | null = null
  const pressed: string[] = []
  const open = vi.fn(async () => {
    app.running = true
    app.minimized = false
  })
  const engine = (name: string, args: Record<string, any>): object => {
    const at = shown.find((row) => row.element_token === args.element_token)
    if (args.element_token && !at) return { isError: true }
    switch (name) {
      case "computer_list_apps":
        return app.running
          ? { apps: [{ pid: 4, name: yt.name, launch_path: yt.id }] }
          : { apps: [] }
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
        shown = page(
          app.url,
          {
            folded: app.folded,
            lists: LISTS,
            results: app.url.startsWith("/search") ? app.results : [],
          },
          `s${++looks}`
        )
        return { elements: shown }
      case "computer_set_value":
        app.box = args.value
        return {}
      case "computer_press_key":
        if (app.minimized)
          return { isError: true, code: "minimized_or_hidden_window" }
        if (app.refused-- > 0) return { isError: true, code: "busy" }
        if (app.deaf-- > 0) return {}
        app.url = `/search?${new URLSearchParams({ q: app.box })}`
        return {}
      case "computer_click": {
        if (at?.label === "Guide") {
          app.folded = !app.folded
          pressed.push("Guide")
          return {}
        }
        const holder = shown[Number(at?.parent_index)]
        const label = holder?.role === "AXLink" ? holder.label : at?.label
        pressed.push(String(label))
        if (app.plays)
          song = {
            appId: yt.id,
            appName: yt.name,
            title: String(label),
            artist: "",
            playing: true,
            next: true,
            previous: true,
            repeat: null,
            shuffle: null,
            art: "",
          }
        return {}
      }
    }
    return {}
  }
  const computer = {
    prepare: async () => {},
    status: async () => ({
      running: true,
      accessibility: app.accessibility,
      screenRecording: false,
    }),
    restart: async () => {},
    describePage: async () => true,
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
  const play = (wanted: Wanted, current?: () => boolean) =>
    playIn(yt, wanted, {
      computer: () => computer,
      open,
      playing: async () => song,
      current,
      wait: async (ms) => void (clock += ms),
      now: () => clock,
    })
  return { app, clock: () => clock, computer, open, play, pressed }
}

describe("playing by name", () => {
  it("searches the app and plays the best result where it is", async () => {
    const { app, open, play, pressed } = mac()
    expect(await play({ song: "evening tide" })).toEqual({ played: true })
    expect(app.url).toBe("/search?q=evening+tide")
    expect(pressed).toEqual(["Play"])
    expect(open).not.toHaveBeenCalled()
  })

  it("presses Enter again when the app missed it", async () => {
    const { play, pressed } = mac({ deaf: 2 })
    expect(await play({ song: "evening tide" })).toEqual({ played: true })
    expect(pressed).toEqual(["Play"])
  })

  it("opens the app when it is closed or minimized", async () => {
    for (const change of [{ running: false }, { minimized: true }]) {
      const { open, play } = mac(change)
      expect(await play({ song: "evening tide" })).toEqual({ played: true })
      expect(open).toHaveBeenCalledTimes(1)
    }
  })

  it("leaves the app where it is when Enter is refused for another reason", async () => {
    const { open, play } = mac({ refused: 1 })
    expect(await play({ song: "evening tide" })).toEqual({ played: true })
    expect(open).not.toHaveBeenCalled()
  })

  it("says what went wrong, and presses Play only once", async () => {
    const empty = await mac({ results: [] }).play({ song: "zzz" })
    expect(empty).toMatchObject({ played: false })
    expect("problem" in empty && empty.problem).toMatch(/found nothing/)
    const silent = mac({ plays: false })
    const outcome = await silent.play({ song: "evening tide" })
    expect("problem" in outcome && outcome.problem).toMatch(/didn’t start/)
    expect(silent.pressed).toEqual(["Play"])
  })

  it("plays the same song again without a long wait", async () => {
    const { clock, play, pressed } = mac()
    await play({ song: "evening tide" })
    const from = clock()
    expect(await play({ song: "evening tide" })).toEqual({ played: true })
    expect(clock() - from).toBeLessThan(3_000)
    expect(pressed).toEqual(["Play", "Play"])
  })

  it("needs Accessibility, and stops once something else was asked for", async () => {
    expect(
      await mac({ accessibility: false }).play({ song: "a" })
    ).toMatchObject({ needsPermission: true })
    const { play, pressed } = mac()
    expect(await play({ song: "a" }, () => false)).toMatchObject({
      played: false,
    })
    expect(pressed).toEqual([])
  })
})

describe("playlists", () => {
  it("lists them, and nothing when the sidebar is folded", async () => {
    const list = await readPlaylists(yt, mac().computer)
    expect(list?.playlists).toHaveLength(3)
    expect(JSON.stringify(list)).not.toContain("s1:")
    expect(parsePlaylists(JSON.parse(JSON.stringify(list)))).toEqual(list)
    expect(await readPlaylists(yt, mac({ folded: true }).computer)).toBeNull()
    expect(
      await readPlaylists(yt, mac({ accessibility: false }).computer)
    ).toBeNull()
  })

  it("plays the one that was chosen among two with the same name", async () => {
    const { play, pressed } = mac()
    expect(await play({ playlist: { name: "Focus", nth: 1 } })).toEqual({
      played: true,
    })
    expect(pressed).toEqual(["Focus Kim Play"])
  })

  it("says that one that doesn't start may be empty", async () => {
    const outcome = await mac({ plays: false }).play({
      playlist: { name: "Focus", nth: 0 },
    })
    expect("problem" in outcome && outcome.problem).toMatch(/may be empty/)
  })

  it("unfolds the sidebar for it, and folds it again", async () => {
    const { app, play, pressed } = mac({ folded: true })
    await play({ playlist: { name: "Liked Music", nth: 0 } })
    expect(pressed).toEqual([
      "Guide",
      "Liked Music Auto playlist Play",
      "Guide",
    ])
    expect(app.folded).toBe(true)
    const gone = mac({ folded: true })
    expect(await gone.play({ playlist: { name: "Gone", nth: 0 } })).toEqual({
      played: false,
      problem: "That playlist isn’t in YouTube Music now.",
    })
    expect(gone.app.folded).toBe(true)
  })
})

describe("music in the launcher", () => {
  const view = (input: Partial<ViewInput>) =>
    buildView({
      text: "",
      asking: false,
      settingsOpen: false,
      files: [],
      scope: null,
      scoping: false,
      scopes: [],
      to: null,
      chats: { apps: [], chats: [], loading: false },
      openChats: null,
      openLists: [],
      apps: [notes, yt],
      profiles: [],
      playlists: [
        {
          appId: yt.id,
          playlists: [
            { name: "Liked Music", detail: "Auto playlist", nth: 0 },
            { name: "Deep Focus", detail: "Sam", nth: 0 },
          ],
        },
      ],
      listStep: null,
      agents: [],
      connected: true,
      results: [],
      usage: { items: {}, learned: {} },
      settings: {
        shortcut: "Command+Space",
        commands: false,
        terminal: "Terminal",
      },
      shortcutActive: true,
      spotlight: "none",
      commands: [],
      runs: {},
      music: null,
      now: 0,
      ...input,
    })
  const first = (text: string) => view({ text }).groups[0]?.rows[0]

  it("plays what follows play, in the app that is named or there", () => {
    const song = (name: string) => ({
      type: "play-song",
      appId: yt.id,
      song: name,
    })
    expect(first("play evening tide")?.action).toEqual(song("evening tide"))
    expect(first("play Blue on YouTube Music")?.action).toEqual(song("Blue"))
    for (const text of ["play", "play music", "play some songs", "playground"])
      expect(first(text)?.action.type).not.toBe("play-song")
    expect(view({ text: "play blue", apps: [notes] }).groups[0].label).not.toBe(
      "Play"
    )
  })

  it("still offers to ask an agent", () => {
    const { groups } = view({ text: "play devil's advocate on this" })
    expect(groups.at(-1)?.rows[0].action.type).toBe("ask")
  })

  it("leaves long and several-line text alone", () => {
    expect(playQuery("play a\nb", [yt])).toBeNull()
    expect(playQuery(`play ${"word ".repeat(11)}`, [yt])).toBeNull()
  })

  it("puts a playlist of that name first", () => {
    for (const text of ["play liked music", "play my deep focus playlist"])
      expect(first(text)?.action.type).toBe("play-playlist")
    // Found in the middle of a name, it may not be what was meant.
    const { rows } = view({ text: "play focus" }).groups[0]
    expect(rows.map(({ action }) => action.type)).toEqual([
      "play-song",
      "play-playlist",
    ])
  })

  it("finds a playlist by name, and lists them behind Tab", () => {
    expect(first("deep fo")).toMatchObject({
      title: "Deep Focus",
      kind: "Playlist",
    })
    expect(first("youtube")?.tab).toEqual({
      label: "Playlists",
      action: { type: "pick-playlist", appId: yt.id },
    })
    const listStep = { step: "playlists", appId: yt.id } as const
    const all = view({ listStep })
    expect(all.mode).toBe("playlists")
    expect(all.groups[0].rows).toHaveLength(2)
    expect(view({ listStep, text: "zzz" }).groups).toEqual([])
  })
})
