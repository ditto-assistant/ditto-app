/**
 * What plays on this Mac and its buttons, in whichever app it is. macOS tells
 * this only to its own programs, so a script asks through osascript. Nobody
 * has to give a permission for it, and no window comes to the front.
 */
import { execFile } from "node:child_process"
import type { LauncherApp, MusicCommand, NowPlaying } from "./model"

const TIMEOUT_MS = 6_000
const MAX_COVER = 600_000
const COVER_TRIES = 3
/** How often a looped song is looked at. */
export const LOOP_CHECK_MS = 10_000
/** A check that finds the end this close waits for it. */
const LOOP_NEAR_S = LOOP_CHECK_MS / 1000 + 3

/** What the script says about the song. */
export interface Heard {
  pid: number
  app: string
  title: string
  artist: string
  album: string
  playing: boolean
  /** The commands the app takes now, by macOS's numbers. */
  commands: number[]
  /** macOS's numbers, 0 when the app doesn't say. */
  repeat: number
  shuffle: number
  cover: string
}

const PLAY = 0
const PAUSE = 1
const NEXT = 4
const PREVIOUS = 5
const SEEK = 24
const REPEAT = 25
const SHUFFLE = 26

/**
 * `ask` is JSON: `send`, `repeat`, `shuffle` or `loop` when there is something
 * to do, `pid` for whom it is meant, and `song` whose cover is known already.
 */
const SCRIPT = String.raw`
ObjC.import("Foundation")
const ns = (name) => $.NSClassFromString(name)
const has = (x) => x !== undefined && x !== null && !(x.isNil && x.isNil())
const text = (x) => (has(x) ? String(ObjC.unwrap(x) ?? "") : "")
const spin = (s) => $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(s))

function look() {
  const R = ns("MRNowPlayingRequest")
  const path = R.localNowPlayingPlayerPath
  const item = R.localNowPlayingItem
  if (!has(path) || !has(path.client) || !has(item)) return null
  const info = item.nowPlayingInfo
  if (!has(info)) return null
  const of = (key) => text(info.objectForKey("kMRMediaRemoteNowPlayingInfo" + key))
  const heard = {
    pid: Number(path.client.processIdentifier),
    app: text(path.client.displayName),
    title: of("Title"),
    artist: of("Artist"),
    album: of("Album"),
    playing: !!R.localIsPlaying,
  }
  heard.song = JSON.stringify([heard.pid, heard.title, heard.artist, heard.album])
  const data = item.metadata
  heard.left = has(data) ? Number(data.duration) - Number(data.calculatedPlaybackPosition) : NaN
  return heard
}

function commands() {
  const list = ns("MRNowPlayingRequest").localSupportedCommands
  const found = []
  for (let i = 0; has(list) && i < Number(list.count); i++) {
    const one = list.objectAtIndex(i)
    if (one.isEnabled) found.push(Number(one.command))
  }
  return found
}

/** The cover and the modes come only to someone who waits for them. */
function details(wantCover) {
  const seen = { cover: "", repeat: 0, shuffle: 0 }
  const Controller = ns("MRNowPlayingController")
  const queue = ns("MRPlaybackQueueRequest").defaultPlaybackQueueRequest
  queue.setArtworkWidth(120)
  queue.setArtworkHeight(120)
  const setup = ns("MRNowPlayingControllerConfiguration").alloc.initWithDestination(
    Controller.localRouteController.destination
  )
  setup.setPlaybackQueueRequest(queue)
  setup.setRequestPlaybackQueue(true)
  setup.setRequestPlaybackState(true)
  setup.setRequestSupportedCommands(true)
  setup.setSingleShot(true)
  const controller = Controller.alloc.initWithConfiguration(setup)
  controller.beginLoadingUpdates
  const end = Date.now() + 700
  while (Date.now() < end) {
    spin(0.02)
    const answer = controller.response
    if (!has(answer) || !has(answer.playbackQueue)) continue
    seen.repeat = Number(answer.repeatMode) || 0
    seen.shuffle = Number(answer.shuffleMode) || 0
    if (!wantCover) break
    const items = answer.playbackQueue.contentItems
    const item = has(items) && Number(items.count) ? items.objectAtIndex(0) : null
    if (!has(item) || !has(item.artwork) || !has(item.artwork.imageData)) continue
    const type = text(item.metadata.artworkMIMEType) || "image/jpeg"
    seen.cover = "data:" + type + ";base64," +
      text(item.artwork.imageData.base64EncodedStringWithOptions(0))
    break
  }
  controller.endLoadingUpdates
  return seen
}

function run(argv) {
  const ask = JSON.parse(argv[0])
  $.NSBundle.bundleWithPath("/System/Library/PrivateFrameworks/MediaRemote.framework/").load
  let heard = look()
  if (!heard) return "null"
  // Something else took over since the person looked.
  const meant = ask.pid === undefined || ask.pid === heard.pid
  let changed = null
  if (meant && ask.send !== undefined) {
    ObjC.bindFunction("MRMediaRemoteSendCommand", ["bool", ["int", "id"]])
    const before = heard
    $.MRMediaRemoteSendCommand(ask.send, $())
    changed = (now) => now.song !== before.song || now.playing !== before.playing
  }
  if (meant && ask.repeat !== undefined) {
    ObjC.bindFunction("MRMediaRemoteSetRepeatMode", ["void", ["int"]])
    $.MRMediaRemoteSetRepeatMode(ask.repeat)
    spin(0.2)
  }
  if (meant && ask.shuffle !== undefined) {
    ObjC.bindFunction("MRMediaRemoteSetShuffleMode", ["void", ["int"]])
    $.MRMediaRemoteSetShuffleMode(ask.shuffle)
    spin(0.2)
  }
  if (changed) {
    const end = Date.now() + 1500
    do {
      spin(0.05)
      heard = look() ?? heard
    } while (!changed(heard) && Date.now() < end)
  }
  if (ask.loop && heard.song === ask.loop && heard.playing && heard.left < ask.near) {
    // Paused, moved or skipped meanwhile: it is looked at again before the end.
    while (heard && heard.song === ask.loop && heard.playing && heard.left > 0.5 && heard.left < ask.near + 1)
      { spin(Math.min(0.5, Math.max(0.02, heard.left - 0.45))); heard = look() }
    if (heard && heard.song === ask.loop && heard.playing && heard.left <= 0.5) {
      ObjC.bindFunction("MRMediaRemoteSetElapsedTime", ["void", ["double"]])
      $.MRMediaRemoteSetElapsedTime(0)
      spin(0.2)
    }
    if (!heard) return "null"
  }
  const takes = commands()
  const wantCover = heard.song !== ask.song
  const more = wantCover || takes.includes(${REPEAT}) || takes.includes(${SHUFFLE})
    ? details(wantCover)
    : { cover: "", repeat: 0, shuffle: 0 }
  delete heard.left
  return JSON.stringify({ ...heard, ...more, commands: takes, meant })
}
`

interface Ask {
  pid?: number
  send?: number
  repeat?: number
  shuffle?: number
  loop?: string
  near?: number
  song?: string
}

export type RunScript = (
  script: string,
  ask: string,
  signal?: AbortSignal
) => Promise<string>

const osascript: RunScript = (script, ask, signal) =>
  new Promise((resolve, reject) => {
    execFile(
      "/usr/bin/osascript",
      ["-l", "JavaScript", "-e", script, ask],
      {
        // Only a loop waits; anything else is done long before.
        timeout: signal ? 2 * LOOP_CHECK_MS : TIMEOUT_MS,
        maxBuffer: 4 * 1024 * 1024,
        signal,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout))
    )
  })

const line = (value: unknown) =>
  typeof value === "string"
    ? value.replace(/\s+/g, " ").trim().slice(0, 300)
    : ""
const number = (value: unknown) => (Number.isInteger(value) ? Number(value) : 0)

export function parseHeard(
  output: string
): (Heard & { song: string; meant: boolean }) | null {
  const row = JSON.parse(output) as Record<string, unknown> | null
  const title = line(row?.title)
  // A page that makes a sound without saying what it is has nothing to show.
  if (!row || !title || typeof row.song !== "string") return null
  const cover = typeof row.cover === "string" ? row.cover : ""
  return {
    pid: number(row.pid),
    app: line(row.app),
    title,
    artist: line(row.artist),
    album: line(row.album),
    playing: row.playing === true,
    commands: Array.isArray(row.commands) ? row.commands.map(number) : [],
    repeat: number(row.repeat),
    shuffle: number(row.shuffle),
    cover:
      cover.length <= MAX_COVER &&
      /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(cover)
        ? cover
        : "",
    song: row.song,
    meant: row.meant !== false,
  }
}

const REPEATS = ["off", "off", "one", "all"] as const

/**
 * Keeps what plays at hand, so the launcher opens with it, and presses its
 * buttons. Nothing of it is stored or logged.
 */
export class MusicPlayer {
  private heard: ReturnType<typeof parseHeard> = null
  private cover = ""
  /** A cover can come later than its song, and some songs have none. */
  private coverTries = 0
  /** Failed looks in a row. */
  private failures = 0
  /** The song Ditto starts over, for an app that has no loop to turn on. */
  private loop: string | null = null
  /** Ends a script that waits to start the song over. */
  private waiting: AbortController | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  /** One script at a time, in the order they were asked for. */
  private last: Promise<unknown> = Promise.resolve()
  private reading: Promise<void> | null = null
  private stopped = false

  constructor(
    private readonly apps: () => readonly LauncherApp[],
    private readonly onChange: () => void,
    private readonly logError: (message: string, error?: unknown) => void,
    private readonly runScript: RunScript = osascript
  ) {}

  get now(): NowPlaying | null {
    const { heard } = this
    if (!heard) return null
    const takes = (command: number) => heard.commands.includes(command)
    return {
      appId: this.apps().find(({ name }) => name === heard.app)?.id ?? "",
      appName: heard.app || "Music",
      title: heard.title,
      artist: heard.artist,
      playing: heard.playing,
      next: takes(NEXT),
      previous: takes(PREVIOUS),
      repeat: takes(REPEAT)
        ? (REPEATS[heard.repeat] ?? "off")
        : this.loop === heard.song
          ? "one"
          : takes(SEEK)
            ? "off"
            : null,
      shuffle: takes(SHUFFLE) ? heard.shuffle > 1 : null,
      art: this.cover,
    }
  }

  /** Looks again. Asking twice at once is one look. */
  refresh(): Promise<void> {
    this.reading ??= this.ask({})
      .then(() => {})
      .finally(() => {
        this.reading = null
      })
    return this.reading
  }

  /** False when it did not reach the song that was shown. */
  async press(command: MusicCommand): Promise<boolean> {
    const { heard, now } = this
    if (!heard || !now) return false
    const { pid } = heard
    switch (command) {
      case "toggle":
        return this.ask({ pid, send: now.playing ? PAUSE : PLAY })
      case "next":
      case "previous":
        if (!now[command]) return false
        // Said out loud, skipping means being done with this one.
        this.endLoop()
        return this.ask({ pid, send: command === "next" ? NEXT : PREVIOUS })
      case "shuffle":
        if (now.shuffle === null) return false
        return this.ask({ pid, shuffle: now.shuffle ? 1 : 3 })
      case "repeat":
        if (now.repeat === null) return false
        if (heard.commands.includes(REPEAT))
          return this.ask({ pid, repeat: now.repeat === "one" ? 1 : 2 })
        if (this.loop) this.endLoop()
        else {
          this.loop = heard.song
          this.watchLoop(0)
        }
        this.onChange()
        return true
    }
  }

  stop() {
    this.stopped = true
    this.endLoop()
  }

  private endLoop() {
    this.loop = null
    clearTimeout(this.timer)
    this.waiting?.abort()
  }

  private watchLoop(ms = LOOP_CHECK_MS) {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      const { loop } = this
      if (!loop) return
      this.waiting = new AbortController()
      // Beside the others: it can wait for the end of the song.
      void this.look({ loop, near: LOOP_NEAR_S }, this.waiting.signal).then(
        () => {
          if (this.loop === loop) this.watchLoop()
        }
      )
    }, ms)
    this.timer.unref?.()
  }

  private ask(ask: Ask): Promise<boolean> {
    const asked = this.last.then(() => this.look(ask))
    this.last = asked
    return asked
  }

  private async look(ask: Ask, signal?: AbortSignal): Promise<boolean> {
    if (this.stopped) return false
    const before = JSON.stringify(this.now)
    let ok = false
    try {
      const song =
        this.cover || this.coverTries >= COVER_TRIES
          ? this.heard?.song
          : undefined
      const heard = parseHeard(
        await this.runScript(SCRIPT, JSON.stringify({ ...ask, song }), signal)
      )
      this.failures = 0
      ok = !!heard?.meant
      // Another look may have replaced the cover that this one left out.
      const known = !!song && heard?.song === song
      if (known && song !== this.heard?.song) return ok
      if (heard && !known) {
        const same = heard.song === this.heard?.song
        this.coverTries = same ? this.coverTries + 1 : 1
        this.cover = heard.cover
      }
      this.heard = heard
      // It moved on to another song, by itself or in the app.
      if (this.loop && heard?.song !== this.loop) this.endLoop()
    } catch (error) {
      if (signal?.aborted) return false
      // The script's own words could hold a title.
      const code = (error as { code?: unknown } | null)?.code
      if (!this.failures++)
        this.logError(`Could not ask what is playing (${String(code)})`)
      // One failed look doesn't mean that the music stopped. Two could be hiding it.
      if (this.failures > 1) this.heard = null
    }
    if (JSON.stringify(this.now) !== before) this.onChange()
    return ok
  }
}
