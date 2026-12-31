import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { musicHits, musicKeys, offered } from "./music"
import { LOOP_CHECK_MS, MusicPlayer, parseHeard } from "./nowPlaying"

const PNG = "data:image/png;base64,iVBORw0KGgo="
const YT = "/Users/me/Applications/Chrome Apps.localized/YouTube Music.app"
const song = (title: string, more: object = {}) => ({
  pid: 7,
  app: "YouTube Music",
  title,
  artist: "The Harbour Lights",
  album: "",
  playing: true,
  commands: [0, 1, 2, 3, 4, 5, 24],
  repeat: 0,
  shuffle: 0,
  cover: PNG,
  song: title,
  meant: true,
  ...more,
})

function player(first: object | null) {
  const mac = { plays: first as object | null }
  const asked: Record<string, unknown>[] = []
  const signals: (AbortSignal | undefined)[] = []
  const changed = vi.fn()
  const logged = vi.fn()
  const run = vi.fn((script: string, ask: string, signal?: AbortSignal) => {
    // It has to be a script that can be read at all.
    new Function(script)
    asked.push(JSON.parse(ask))
    signals.push(signal)
    return Promise.resolve(JSON.stringify(mac.plays))
  })
  const music = new MusicPlayer(
    () => [{ id: YT, name: "YouTube Music" }],
    changed,
    logged,
    run
  )
  return { music, mac, asked, signals, changed, logged, run }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe("what is playing", () => {
  it("belongs to the app in the launcher's list", async () => {
    const { music, changed } = player(song("Tide"))
    await music.refresh()
    expect(music.now).toMatchObject({
      appId: YT,
      title: "Tide",
      playing: true,
      art: PNG,
      shuffle: null,
      repeat: "off",
    })
    await music.refresh()
    expect(changed).toHaveBeenCalledTimes(1)
  })

  it("keeps the cover that a later look leaves out", async () => {
    const { music, mac, asked } = player(song("Tide"))
    await music.refresh()
    mac.plays = song("Tide", { cover: "", playing: false })
    await music.refresh()
    expect(asked[1].song).toBe("Tide")
    expect(music.now).toMatchObject({ art: PNG, playing: false })
  })

  it("stops asking for a cover that never comes", async () => {
    const { music, asked } = player(song("Tide", { cover: "" }))
    for (let i = 0; i < 4; i++) await music.refresh()
    expect(asked.map((ask) => ask.song)).toEqual([
      undefined,
      undefined,
      undefined,
      "Tide",
    ])
  })

  it("shows nothing without a title, and only takes a picture as cover", () => {
    expect(parseHeard("null")).toBeNull()
    expect(parseHeard(JSON.stringify(song(" ")))).toBeNull()
    const cover = "https://example.com/a.png"
    expect(parseHeard(JSON.stringify(song("a", { cover })))?.cover).toBe("")
  })

  it("logs a failure once, without what the script said", async () => {
    const { music, run, logged } = player(null)
    run.mockRejectedValue(new Error("Secret Song"))
    await music.refresh()
    await music.refresh()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(JSON.stringify(logged.mock.calls)).not.toContain("Secret")
    expect(music.now).toBeNull()
  })
})

describe("a look that fails", () => {
  it("keeps the song once, and drops it when it fails again", async () => {
    const { music, run } = player(song("Tide"))
    await music.refresh()
    run.mockRejectedValueOnce(new Error("busy"))
    await music.refresh()
    expect(music.now).toMatchObject({ title: "Tide", art: PNG })
    await music.refresh()
    run.mockRejectedValue(new Error("gone"))
    await music.refresh()
    expect(music.now).not.toBeNull()
    await music.refresh()
    expect(music.now).toBeNull()
  })
})

describe("the buttons", () => {
  it("leave out a skip that the app doesn't take, and never send it", async () => {
    const { music, asked } = player(song("Live", { commands: [0, 1, 2] }))
    await music.refresh()
    expect(music.now && offered(music.now)).toEqual(["toggle"])
    expect(await music.press("next")).toBe(false)
    expect(await music.press("previous")).toBe(false)
    expect(asked).toHaveLength(1)
  })

  it("send what the shown state calls for, to the app it was shown for", async () => {
    const { music, mac, asked } = player(song("Tide"))
    await music.refresh()
    mac.plays = song("Tide", { playing: false })
    await music.press("toggle")
    await music.press("toggle")
    await music.press("next")
    expect(asked.slice(1).map(({ pid, send }) => [pid, send])).toEqual([
      [7, 1],
      [7, 0],
      [7, 4],
    ])
  })

  it("say so when another app plays by now", async () => {
    const { music, mac } = player(song("Tide"))
    await music.refresh()
    mac.plays = song("Other", { pid: 8, meant: false })
    expect(await music.press("next")).toBe(false)
  })

  it("use the app's own loop and shuffle when it has them", async () => {
    const own = { commands: [0, 1, 4, 5, 24, 25, 26], repeat: 1, shuffle: 1 }
    const { music, asked } = player(song("Tide", own))
    await music.refresh()
    await music.press("repeat")
    await music.press("shuffle")
    expect(asked[1].repeat).toBe(2)
    expect(asked[2].shuffle).toBe(3)
  })

  it("loop a song in an app that has no loop, until another one plays", async () => {
    const { music, mac, asked, signals } = player(song("Tide"))
    await music.refresh()
    await music.press("repeat")
    expect(music.now?.repeat).toBe("one")
    await vi.advanceTimersByTimeAsync(LOOP_CHECK_MS)
    expect(asked.filter((ask) => ask.loop === "Tide")).toHaveLength(2)
    mac.plays = song("Dunes")
    await vi.advanceTimersByTimeAsync(LOOP_CHECK_MS)
    expect(music.now).toMatchObject({ title: "Dunes", repeat: "off" })
    const looks = asked.length
    await vi.advanceTimersByTimeAsync(5 * LOOP_CHECK_MS)
    expect(asked).toHaveLength(looks)
    expect(signals.at(-1)?.aborted).toBe(true)
  })

  it("end a loop that waits for the song's end when it is turned off", async () => {
    const { music, run, signals } = player(song("Tide"))
    await music.refresh()
    run.mockImplementation((_script, _ask, signal) => {
      signals.push(signal)
      return new Promise((_resolve, reject) =>
        signal?.addEventListener("abort", () => reject(new Error("aborted")))
      )
    })
    await music.press("repeat")
    await vi.advanceTimersByTimeAsync(0)
    await music.press("repeat")
    await vi.advanceTimersByTimeAsync(0)
    expect(signals.at(-1)?.aborted).toBe(true)
    expect(music.now).toMatchObject({ title: "Tide", repeat: "off" })
  })
})

describe("typing a command", () => {
  const now = {
    appId: YT,
    appName: "YouTube Music",
    title: "Tide",
    artist: "",
    playing: true,
    next: true,
    previous: true,
    repeat: "off" as const,
    shuffle: null,
    art: "",
  }
  it.each([
    ["pause", "Pause"],
    ["next song", "Next song"],
    ["skip this track", "Next song"],
    ["loop", "Loop this song"],
    ["prev", "Previous song"],
  ])("%s", (typed, title) => {
    expect(musicHits(typed, now)[0]?.row.title).toBe(title)
  })
  it("tells a screen reader the keys, and only for what the app takes", () => {
    expect(musicKeys(now, false)).toBe(
      "Playing in YouTube Music. Enter pauses. Right arrow plays the next song. Left arrow plays the previous song. Or type loop."
    )
    expect(musicKeys(now, true)).toBe(
      "Playing in YouTube Music. Enter pauses. Or type next, previous, loop."
    )
    const live = { ...now, playing: false, next: false, previous: false }
    expect(musicKeys({ ...live, repeat: null }, false)).toBe(
      "Paused in YouTube Music. Enter plays."
    )
  })
  it("offers only what the app takes, and nothing when nothing plays", () => {
    expect(musicHits("shuffle", now)).toEqual([])
    expect(offered(now)).not.toContain("shuffle")
    expect(musicHits("pause", null)).toEqual([])
    expect(musicHits("the song", now)).toEqual([])
  })
})
