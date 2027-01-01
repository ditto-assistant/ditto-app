/**
 * Searching, playing and reading playlists in a music app, through Ditto's
 * computer use driver. The app stays where it is: nothing here brings it to
 * the front, except when it has to be opened first.
 */
import type { LauncherApp, NowPlaying } from "./model"
import { type MusicPage, readMusicPage, sameSearch } from "./musicPage"
import {
  type Call,
  type ChatComputer,
  type ComputerSession,
  findProcess,
  findWindow,
  LOOK,
  Problem,
  requirePermission,
} from "./openChat"
import type { Playlist, PlaylistList } from "./playlists"

const LIMIT_MS = 30_000
/** The app has this long to start, or to come back to the screen. */
const OPEN_MS = 15_000
/** A search that was taken shows its page well within this. */
const SEARCH_MS = 2_500
const TIDAL_SEARCH_MS = 4_000
/** TIDAL's address can change this long before its old results go. */
const STALE_MS = 1_200
const SEARCH_TRIES = 4
const RESULTS_MS = 6_000
/** Most songs start within two seconds of the press. */
const PLAYS_MS = 6_000
/** The same song again can't be told from one that just went on. */
const SAME_SONG_MS = 2_000

const NOT_STARTED = "That playlist didn’t start. It may be empty."

export interface PlayOptions {
  computer: () => ChatComputer
  /** Opens the app, or brings its window back. */
  open: () => Promise<void>
  /** What macOS says is playing, asked now. */
  playing: () => Promise<NowPlaying | null>
  /** False once something else was asked for. */
  current?: () => boolean
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

export type Wanted = { song: string } | { playlist: Omit<Playlist, "detail"> }

export type PlayOutcome =
  | { played: true }
  | { played: false; problem: string; needsPermission?: true }

/** Plays the best match for a name, or one of the app's playlists. */
export async function playIn(
  app: LauncherApp,
  wanted: Wanted,
  options: PlayOptions
): Promise<PlayOutcome> {
  const now = options.now ?? Date.now
  const wait =
    options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const current = options.current ?? (() => true)
  let deadline = now() + LIMIT_MS
  let session: ComputerSession | undefined
  /** Once it may have been pressed, it is never pressed again. */
  let pressed = false
  try {
    const computer = await requirePermission(options)
    const live = await computer.prepareLiveCall(
      () => current() && now() < deadline,
      { screen: false }
    )
    const active = await live.createSession()
    session = active
    const call: Call = async (tool, args) => {
      const result = await active.call(`computer_${tool}`, args)
      if (result.structuredContent?.decision === "refused_locally")
        throw new Problem(`Ditto isn’t allowed to use ${app.name} on this Mac.`)
      return result
    }

    const findTarget = async () => {
      const pid = await findProcess(call, app)
      const window = pid ? await findWindow(call, pid) : null
      return pid && window ? { pid, window_id: window.id } : null
    }
    let target = await findTarget()
    const look = async (): Promise<MusicPage | null> => {
      if (!target) return null
      const result = await call("get_window_state", { ...target, ...LOOK })
      return result.isError
        ? null
        : readMusicPage(result.structuredContent?.elements)
    }
    /** Looks until `check` finds what it wants. */
    const lookFor = async <T>(
      ms: number,
      check: (page: MusicPage) => T | null
    ): Promise<T | null> => {
      const end = now() + ms
      for (;;) {
        const page = await look()
        const found = page && check(page)
        if (found) return found
        if (now() >= end || !current()) return null
        await wait(150)
      }
    }
    /** Starts the app, or gets its window back on the screen. */
    const open = async () => {
      deadline += OPEN_MS
      await options.open()
      const end = now() + OPEN_MS
      do {
        target = await findTarget()
        if (target && (await look())?.search) return
        await wait(300)
      } while (now() < end && current())
      throw new Problem(`${app.name} didn’t open. Try again.`)
    }
    // TIDAL can't be read until its window has been on the screen once.
    if (!target || !(await lookFor(5_000, ({ search }) => search))) await open()

    /** The best result of the search before, which can stay for a moment. */
    let old = ""
    const searchMs = app.name === "TIDAL" ? TIDAL_SEARCH_MS : SEARCH_MS
    const searchFor = async (song: string) => {
      const done = ({ searched }: MusicPage) =>
        searched !== null && sameSearch(searched, song) ? true : null
      let opened = false
      for (let tries = SEARCH_TRIES; tries > 0; tries--) {
        const page = await lookFor(4_000, (seen) => (seen.search ? seen : null))
        if (!page) throw new Problem(`${app.name} can’t be searched right now.`)
        if (done(page)) return
        old = page.best?.url ?? ""
        await call("set_value", {
          ...target,
          element_token: page.search,
          value: song,
        })
        const box = await lookFor(1_000, ({ search }) => search)
        if (!box) continue
        const { structuredContent } = await call("press_key", {
          ...target,
          element_token: box,
          key: "return",
          delivery_mode: "background",
        })
        // A window that is minimized or hidden takes no keys.
        if (
          !opened &&
          structuredContent?.code === "minimized_or_hidden_window"
        ) {
          opened = true
          await open()
          continue
        }
        if (await lookFor(searchMs, done)) return
      }
      throw new Problem(`${app.name} didn’t search. Try again.`)
    }

    let unfolded = false
    /** Leaves the sidebar the way the person had it. */
    const foldAgain = async () => {
      if (!unfolded) return
      unfolded = false
      const sidebar = (await look())?.sidebar
      if (sidebar && !sidebar.folded)
        await call("click", { ...target, element_token: sidebar.token })
    }
    /**
     * The button to press, from a look that is fresh enough to use. Null when
     * it plays already.
     */
    const findButton = async (): Promise<string | null> => {
      if ("playlist" in wanted) {
        const { name, nth } = wanted.playlist
        const row = (page: MusicPage) =>
          page.playlists.find((one) => one.name === name && one.nth === nth)
        const listed = await lookFor(4_000, (seen) =>
          row(seen) || seen.sidebar?.folded ? seen : null
        )
        const own = listed && row(listed)
        if (own?.play) return own.play
        if (own?.page) {
          // Only the one in the player lacks the button its neighbors have.
          const inPlayer = listed?.playlists.some(({ play }) => play)
          if (inPlayer && before?.playing && before.appId === app.id)
            return null
          const { link, url } = own.page
          if (listed?.open?.url !== url)
            await call("click", { ...target, element_token: link })
          const token = await lookFor(5_000, ({ open: page }) =>
            page?.url === url ? page.play : null
          )
          if (token) return token
          throw new Problem(NOT_STARTED)
        }
        if (listed?.sidebar) {
          unfolded = true
          await call("click", {
            ...target,
            element_token: listed.sidebar.token,
          })
          const token = await lookFor(2_500, (page) => row(page)?.play || null)
          if (token) return token
          await foldAgain()
        }
        throw new Problem(`That playlist isn’t in ${app.name} now.`)
      }
      await searchFor(wanted.song)
      // Rows still move right after they show, so it has to be the same twice.
      let last = ""
      const since = now()
      const token = await lookFor(RESULTS_MS, ({ searched, best }) => {
        if (searched === null || !sameSearch(searched, wanted.song)) return null
        const id = best?.url ?? best?.label ?? ""
        const same = !!best && id === last
        last = id
        if (id === old && now() - since < STALE_MS) return null
        return same ? best.token : null
      })
      if (token) return token
      throw new Problem(`${app.name} found nothing to play for that.`)
    }

    const before = await options.playing()
    const button = await findButton()
    if (!current()) return { played: false, problem: "" }
    if (!button) return { played: true }
    pressed = true
    const { isError } = await call("click", {
      ...target,
      element_token: button,
    })
    await foldAgain()
    const mark = (song: NowPlaying | null) =>
      song ? `${song.appId}\n${song.title}\n${song.artist}` : ""
    const start = now()
    do {
      const song = await options.playing()
      if (
        song?.playing &&
        song.appId === app.id &&
        (!before?.playing ||
          mark(song) !== mark(before) ||
          (!isError && now() - start >= SAME_SONG_MS))
      )
        return { played: true }
      await wait(200)
    } while (now() - start < PLAYS_MS && current())
    return {
      played: false,
      problem:
        "playlist" in wanted
          ? NOT_STARTED
          : `${app.name} has it, but it didn’t start. Press play there.`,
    }
  } catch (error) {
    if (!current()) return { played: false, problem: "" }
    if (error instanceof Problem)
      return {
        played: false,
        problem: error.message,
        ...(error.needsPermission ? { needsPermission: true } : {}),
      }
    return {
      played: false,
      problem: pressed
        ? `That may not have started. Check ${app.name}.`
        : `That didn’t reach ${app.name}. Try again.`,
    }
  } finally {
    session?.close()
  }
}

/**
 * The playlists the app lists in its sidebar, without bringing it forward or
 * asking for anything. Null when they can't be read.
 */
export async function readPlaylists(
  app: LauncherApp,
  computer: ChatComputer
): Promise<PlaylistList | null> {
  if (computer.localPolicy?.status().localStopped) return null
  let session: ComputerSession | undefined
  try {
    await computer.prepare()
    if (!(await computer.status()).accessibility) return null
    const live = await computer.prepareLiveCall(() => true, { screen: false })
    const active = await live.createSession()
    session = active
    const call: Call = (tool, args) => active.call(`computer_${tool}`, args)
    const pid = await findProcess(call, app)
    const window = pid ? await findWindow(call, pid) : null
    if (!pid || !window) return null
    // The first looks can come back empty while Chrome starts describing it.
    for (let looks = 6; looks > 0; looks--) {
      const { structuredContent: state } = await call("get_window_state", {
        ...LOOK,
        pid,
        window_id: window.id,
      })
      const { playlists, sidebar } = readMusicPage(state?.elements)
      if (playlists.length)
        return {
          appId: app.id,
          playlists: playlists.map(({ name, detail, nth }) => ({
            name,
            detail,
            nth,
          })),
        }
      if (sidebar?.folded) return null
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    return null
  } catch {
    return null
  } finally {
    session?.close()
  }
}
