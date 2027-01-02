import {
  app,
  BrowserWindow,
  clipboard,
  globalShortcut,
  ipcMain,
  nativeImage,
  Notification,
  screen,
  shell,
  systemPreferences,
} from "electron"
import type { IpcMainInvokeEvent, WebContents } from "electron"
import { randomUUID } from "node:crypto"
import { join } from "node:path"
import { AppIcons, macAppRoots, scanApps, watchApps } from "./apps"
import { openProfile, readProfiles, switchToProfile } from "./chrome"
import { holdsSecret, isRunnable, learnCommands, mergeRuns } from "./commands"
import { readAppHistory } from "./history"
import { ListCache, type ListSource } from "./listCache"
import type { FieldDescription, Frame } from "./messageField"
import {
  EMAIL_APP,
  LAUNCHER_APP_CHANNEL,
  LAUNCHER_APP_EVENT,
  LAUNCHER_PANEL_CHANNEL,
  LAUNCHER_PANEL_EVENT,
  type LauncherApp,
  type LauncherAppEvent,
  type LauncherPanelEvent,
  type LauncherPreferences,
  type LauncherPrompt,
  type LauncherSettings,
  type LauncherSnapshot,
  MAX_PROMPT_LENGTH,
  parseChats,
  parseDictation,
  parseFiles,
  parsePrompt,
  parseResults,
  parseSnapshot,
  type ShellCommand,
  type ShellRun,
  type SpotlightConflict,
} from "./model"
import { pickBox } from "./boxPicker"
import { colorDisc, cutOut } from "./faces"
import {
  accessibilityTurnedOn,
  type ChatComputer,
  type Face,
  holdClipboard,
  mergeFaces,
  newClaudeChat,
  parseFaces,
  readFaces,
  readOpenChats,
  sendToOpenChat,
} from "./openChat"
import {
  chatAppId,
  findTarget,
  hasNewChat,
  isT3Code,
  openChatProblem,
  type OpenChats,
  parseChatTarget,
  parseOpenChats,
} from "./openChatView"
import { playIn, readPlaylists, type Wanted } from "./musicApp"
import {
  isMusicApp,
  MAX_SONG,
  parsePlaylists,
  type PlaylistList,
} from "./playlists"
import { watchKeyboard } from "./keyboard"
import { isMusicCommand } from "./music"
import { MusicPlayer, type RunScript } from "./nowPlaying"
import type { SecretCipher } from "../localWallet"
import { linkKey, MAX_NICKNAME, parseLink, profileKey } from "./profiles"
import { appKey, chatKey, recordUsage, runKey } from "./rank"
import {
  addToZshHistory,
  openInTerminal,
  QuietRuns,
  readShellHistory,
  TERMINALS,
  watchShellHistory,
} from "./shell"
import {
  adoptScopes,
  EVERYWHERE,
  isAccelerator,
  isScopeColor,
  type ScopePatch,
  shownScopes,
} from "./scopes"
import {
  type Anchor,
  type Bounds,
  boundsAt,
  boundsBetween,
  defaultAnchor,
  GROW_MS,
  LAUNCHER_SIZE,
  parseSize,
  sameBounds,
  type Size,
} from "./size"
import { KEYBOARD_SETTINGS_URL, readSpotlightConflict } from "./spotlight"
import { isLauncherShortcut, LauncherStore } from "./store"
import { T3Code } from "./t3Code"
import { markLauncherWindow } from "./windows"

/** Reopening sooner than this continues where the person left off. */
const KEEP_DRAFT_MS = 90_000
/** Longer after a click away, which may be to fetch something for the prompt. */
const KEEP_LEFT_MS = 10 * 60_000
/** A prompt waiting for Ditto to open is dropped after this, never sent late. */
const PENDING_MS = 120_000
const ICON_SIZE = 64
/** How long a signed-in window may take to say which box takes messages. */
const PICK_FIELD_MS = 6_000
/** How old the record of opened apps may get before it is read again. */
const HISTORY_MS = 10 * 60_000
/** How often the open launcher looks at what plays. */
const MUSIC_MS = 2_000
/** How old the chats of an app may get before they are read ahead of time. */
const CHATS_MS = 10 * 60_000

export interface LauncherOptions {
  /** The bundled panel page. */
  page: string
  preload: string
  /** The Mac helper that lends the clipboard to a paste. */
  computerHelper: string
  /** Seals the lists that are kept for the next time Ditto starts. */
  cipher: SecretCipher
  /** The page that lights up the boxes a message could go in. */
  boxPicker: string
  /** Ditto's computer use driver, which types into other apps. */
  computer: () => ChatComputer
  /**
   * Opens the Accessibility setting with the card for it, and returns what
   * takes the card away. `onClose` runs when the person closes it.
   */
  askAccessibility: (onClose: () => void) => (() => void) | undefined
  trustedSender: (event: IpcMainInvokeEvent) => boolean
  /** Shows Ditto's main window, creating it when there is none. */
  openAppWindow: () => void
  isQuitting: () => boolean
  logError: (message: string, error?: unknown) => void
  log?: (message: string) => void
  appRoots?: string[]
  renderIcon?: (path: string) => Promise<Buffer | null>
  readSpotlight?: () => Promise<SpotlightConflict>
  readHistory?: typeof readAppHistory
  /** Asks macOS what plays. */
  runMusicScript?: RunScript
  /** Where the shell keeps its history, and commands start. */
  home?: string
}

export interface LauncherHandle {
  open: () => void
  start: () => Promise<void>
  /** Which Ditto account is signed in now, or null for none. */
  setAccount: (uid: string | null) => void
  /** This account was signed out on this computer. */
  forgetAccount: (uid: string) => Promise<void>
}

async function renderMacIcon(path: string): Promise<Buffer | null> {
  try {
    const size = { width: ICON_SIZE, height: ICON_SIZE }
    return (await nativeImage.createThumbnailFromPath(path, size)).toPNG()
  } catch {
    return (await app.getFileIcon(path, { size: "normal" })).toPNG()
  }
}

/** Twice the size of a row's icon. */
const FACE_PX = 56

function cutFaces(picture: Buffer, window: Frame, areas: Frame[]) {
  const image = nativeImage.createFromBuffer(picture)
  const { width, height } = image.getSize()
  const bitmap = { data: image.toBitmap(), width, height }
  return areas.map((area) => {
    const at = { ...area, x: area.x - window.x, y: area.y - window.y }
    const scale = width / window.w
    const whole = cutOut(bitmap, at, scale)
    const face = whole ?? colorDisc(bitmap, at, scale)
    if (!face) return null
    const src = nativeImage
      .createFromBitmap(Buffer.from(face.data), face)
      .resize({ width: FACE_PX, height: FACE_PX, quality: "best" })
      .toDataURL()
    return { src, whole: whole !== null }
  })
}

/**
 * The Ditto launcher: a small bar over any app, opened by a global shortcut.
 *
 * The window is made once and then only shown and hidden, with the app list
 * and icons already in it, so opening it costs no load. It holds no account
 * credentials. Agents come from the signed-in Ditto window, and prompts go
 * back to that window to be sent like any typed message.
 */
export function registerLauncher(options: LauncherOptions): LauncherHandle {
  const roots = options.appRoots ?? macAppRoots()
  const readHistory = options.readHistory ?? readAppHistory
  const readSpotlight = options.readSpotlight ?? readSpotlightConflict
  const store = new LauncherStore(
    () => join(app.getPath("userData"), "launcher.json"),
    options.logError
  )
  const icons = new AppIcons(
    () => join(app.getPath("userData"), "launcher-icons"),
    options.renderIcon ?? renderMacIcon
  )

  let panel: BrowserWindow | null = null
  let panelReady = false
  let openWhenReady: { scope: string | null } | null = null
  let apps: LauncherApp[] = []
  let profiles: Awaited<ReturnType<typeof readProfiles>> = []
  let snapshot: LauncherSnapshot | null = null
  /** The shortcuts that work, by accelerator. */
  const registered = new Set<string>()
  const shortcutActive = () => registered.has(store.settings.shortcut ?? "")
  const scopes = () =>
    shownScopes(snapshot?.scopes ?? [], store.scopes, registered)
  let spotlight: SpotlightConflict = "none"
  let dictating = false
  let shownAt = 0
  const home = options.home ?? app.getPath("home")
  const t3Code = new T3Code({ home })
  let commands: ShellCommand[] = []
  const runs: Record<string, ShellRun> = {}
  const quietRuns = new QuietRuns(home)
  /** A command that finished while the launcher was closed. */
  let finished = ""
  let account: string | null = null
  let unwatchHistory: (() => void) | undefined
  let resetTimer: ReturnType<typeof setTimeout> | undefined
  let unwatchKeyboard: (() => void) | undefined
  /** A message waits in the bar until the person opens it again. */
  let keepDraft = false
  /** The conversations the bar was last told an app has. */
  let listed: OpenChats | null = null
  /** The lists taken from other apps. */
  const lists = new ListCache({
    dir: () => join(app.getPath("userData"), "launcher-lists"),
    cipher: options.cipher,
    logError: options.logError,
  })
  /** Pictures of an app's chats. Saved too, so they show while it is closed. */
  const picturesOf = (
    chatApp: LauncherApp
  ): ListSource<Record<string, Face>> => ({
    key: `faces:${chatApp.id}`,
    read: async () => {
      const seen = await readFaces(chatApp, options.computer(), cutFaces)
      return Object.keys(seen).length
        ? mergeFaces(lists.peek(picturesOf(chatApp)) ?? {}, seen)
        : null
    },
    parse: parseFaces,
  })
  const facesOf = (chatApp: LauncherApp) =>
    Object.fromEntries(
      Object.entries(lists.peek(picturesOf(chatApp)) ?? {}).map(
        ([name, { src }]) => [name, src]
      )
    )
  /** The apps whose last look showed chats with pictures. */
  const pictured = new Set<string>()
  const chatsOf = (chatApp: LauncherApp): ListSource<OpenChats> => ({
    key: `chats:${chatApp.id}`,
    read: async () => {
      if (isT3Code(chatApp)) {
        const chats = await t3Code.chats()
        return {
          ...{ appId: chatApp.id, open: "", chats: chats ?? [] },
          ...(chats ? {} : { hidden: true as const }),
        }
      }
      const read = await readOpenChats(chatApp, options.computer())
      if (!read) return null
      const { pictured: has, ...list } = read
      if (has) pictured.add(chatApp.id)
      else pictured.delete(chatApp.id)
      return { appId: chatApp.id, ...list }
    },
    keep: (list) => !list.hidden,
    parse: parseOpenChats,
  })
  /**
   * An app that is on another Space takes seconds to describe its window the
   * first time. For the apps that were used from here before, that happens as
   * the bar opens. It asks for no permission.
   */
  const warmUp = async () => {
    tellLists()
    tellPlaylists()
    for (const row of apps.filter(isMusicApp))
      if (lists.peek(playlistsOf(row))) await learnPlaylists(row, CHATS_MS)
    for (const row of apps) {
      const id = chatAppId(row)
      const source = chatsOf(row)
      if (!id || !(Object.hasOwn(store.fields, id) || lists.peek(source)))
        continue
      const before = lists.peek(source)
      await lists.refresh({ ...source, freshMs: CHATS_MS })
      if (lists.peek(source) !== before) tellLists()
    }
  }
  /** So a chat or project can be found by name before its app is picked. */
  const tellLists = () =>
    send({
      type: "open-lists",
      lists: apps.flatMap((row) => {
        const list = chatAppId(row) ? lists.peek(chatsOf(row)) : undefined
        return list ? [{ ...list, open: "", faces: facesOf(row) }] : []
      }),
    })
  const playlistsOf = (musicApp: LauncherApp): ListSource<PlaylistList> => ({
    key: `playlists:${musicApp.id}`,
    read: () =>
      readPlaylists(
        musicApp,
        options.computer(),
        lists.peek(playlistsOf(musicApp))
      ),
    parse: parsePlaylists,
  })
  const tellPlaylists = () =>
    send({
      type: "playlists",
      lists: apps
        .filter(isMusicApp)
        .flatMap((row) => lists.peek(playlistsOf(row)) ?? []),
    })
  const learnPlaylists = async (musicApp: LauncherApp, freshMs = 0) => {
    await lists.refresh({ ...playlistsOf(musicApp), freshMs })
    tellPlaylists()
  }
  /** Goes up with each thing to play, so only the last one is pressed. */
  let plays = 0
  /** Plays it behind the closed bar, which comes back if that fails. */
  const play = async (
    musicApp: LauncherApp,
    wanted: Wanted
  ): Promise<boolean> => {
    const turn = ++plays
    const outcome = await playIn(musicApp, wanted, {
      computer: options.computer,
      open: async () => {
        const problem = await shell.openPath(musicApp.id)
        if (problem) throw new Error(problem)
      },
      playing: async () => {
        await music.refresh()
        return music.now
      },
      current: () => turn === plays && !options.isQuitting(),
    })
    // The name of what was asked for is nobody else's business.
    options.log?.(
      `launcher play in ${musicApp.name}: ${outcome.played ? "playing" : outcome.needsPermission ? "no permission" : "failed"}`
    )
    if (outcome.played) {
      remember(appKey(musicApp.id), "")
      void learnPlaylists(musicApp, CHATS_MS)
      return true
    }
    // Something else was asked for since, and that one answers.
    if (turn !== plays) return true
    if (outcome.needsPermission) {
      askAccessibility({
        why: "Ditto needs Accessibility to play music in other apps",
        then: () => void play(musicApp, wanted),
      })
      return true
    }
    show()
    send({ type: "notice", text: outcome.problem })
    return false
  }
  /** Stops waiting for a permission. Set while one is asked for. */
  let permissionAsked: (() => void) | undefined

  /** The Ditto window whose controller is listening. */
  let appContents: WebContents | null = null
  let pending: { event: LauncherAppEvent } | null = null
  let pendingTimer: ReturnType<typeof setTimeout> | undefined
  /** Handed over but not confirmed sent. Kept so a failure loses nothing. */
  const unconfirmed = new Map<string, LauncherPrompt>()

  /** Questions about text boxes that the Ditto window has yet to answer. */
  const picking = new Map<string, (index?: number | null) => void>()
  const pickField = (app: string, fields: FieldDescription[]) =>
    new Promise<number | null | undefined>((resolve) => {
      if (!appContents || appContents.isDestroyed()) return resolve(undefined)
      const id = randomUUID()
      const answer = (index?: number | null) => {
        clearTimeout(timer)
        picking.delete(id)
        resolve(index)
      }
      const timer = setTimeout(answer, PICK_FIELD_MS)
      picking.set(id, answer)
      appContents.send(LAUNCHER_APP_EVENT, {
        type: "pick-field",
        id,
        app,
        fields,
      } satisfies LauncherAppEvent)
    })

  const send = (event: LauncherPanelEvent) => {
    if (panel && !panel.isDestroyed() && panelReady)
      panel.webContents.send(LAUNCHER_PANEL_EVENT, event)
  }
  const sendState = () =>
    send({
      type: "state",
      apps,
      profiles: profiles.map((profile) => ({
        ...profile,
        nickname: store.nicknames[profile.id] ?? "",
      })),
      snapshot,
      scopes: scopes(),
      usage: store.usage,
      settings: store.settings,
      shortcutActive: shortcutActive(),
      spotlight,
      commands,
      runs,
    })

  const sendMusic = () => send({ type: "music", music: music.now })
  const music = new MusicPlayer(
    () => apps,
    sendMusic,
    options.logError,
    options.runMusicScript
  )
  let musicTimer: ReturnType<typeof setInterval> | undefined
  const followMusic = () => {
    clearInterval(musicTimer)
    void music.refresh()
    musicTimer = setInterval(() => {
      if (panel && !panel.isDestroyed() && panel.isVisible())
        void music.refresh()
      else clearInterval(musicTimer)
    }, MUSIC_MS)
  }

  let historyAt = -Infinity
  const refreshHistory = async () => {
    historyAt = performance.now()
    const history = await readHistory(apps)
    apps = apps.map((row) => ({
      ...row,
      used: history.get(row.id) ?? row.used,
    }))
    sendState()
  }

  /** The shell's history has commands the list doesn't know yet. */
  let commandsStale = true
  const refreshCommands = async () => {
    commandsStale = false
    // Said while the launcher was open; the new list knows when it ran.
    for (const [line, { phase }] of Object.entries(runs))
      if (phase === "done") delete runs[line]
    const history = store.settings.commands ? await readShellHistory(home) : []
    // Turned off while it was read.
    if (!store.settings.commands) {
      commands = []
      sendState()
      return
    }
    commands = learnCommands(mergeRuns(history, store.ran), Date.now())
    sendState()
  }
  const commandsFailed = (error: unknown) => {
    // Read again the next time the launcher closes.
    commandsStale = true
    options.logError("Could not read the shell history", error)
  }

  const followHistory = () => {
    unwatchHistory?.()
    unwatchHistory = store.settings.commands
      ? watchShellHistory(home, () => {
          commandsStale = true
          if (!panel?.isVisible()) void refreshCommands().catch(commandsFailed)
        })
      : undefined
    void refreshCommands().catch(commandsFailed)
  }

  const ranCommand = async (line: string, at: number) => {
    // Turned off while it ran.
    if (!store.settings.commands || holdsSecret(line)) return
    await store.update({ ran: [...store.ran, { line, at }].slice(-1000) })
    await addToZshHistory(home, line, at).catch(commandsFailed)
    commandsStale = true
    if (!panel?.isVisible()) await refreshCommands().catch(commandsFailed)
  }

  const terminals = () =>
    apps.filter((row) => (TERMINALS as readonly string[]).includes(row.name))

  const runInTerminal = async (line: string): Promise<boolean> => {
    const found = terminals()
    const terminal =
      found.find((row) => row.name === store.settings.terminal) ??
      found.find((row) => row.name === "Terminal")
    try {
      if (!terminal) throw new Error("No terminal was found")
      await openInTerminal(
        line,
        terminal.id,
        join(app.getPath("userData"), "launcher-terminal")
      )
    } catch (error) {
      options.logError("Could not open a terminal", error)
      show()
      send({ type: "notice", text: "The terminal could not be opened." })
      return false
    }
    await ranCommand(line, Date.now())
    return true
  }

  const runInBackground = async (line: string): Promise<void> => {
    const at = Date.now()
    const ending = quietRuns.start(line)
    runs[line] = { phase: "running", said: "" }
    sendState()
    const result = await ending
    if (!result) return
    const { ok, said } = result
    runs[line] = ok ? { phase: "done", said: "" } : { phase: "failed", said }
    if (ok && !panel?.isVisible()) finished = line
    if (ok) await ranCommand(line, at)
    sendState()
    if (options.isQuitting() || !Notification.isSupported()) return
    const notification = new Notification({
      title: ok ? "Command finished" : "Command didn’t finish",
      // What it said can be private: a click shows that in the launcher.
      body: line,
      silent: ok,
    })
    if (!ok)
      notification.on("click", () => {
        show()
        send({ type: "notice", text: said || "That command didn’t finish." })
      })
    notification.show()
  }

  const refreshProfiles = async () => {
    const found = await readProfiles(apps, lists)
    if (JSON.stringify(found) === JSON.stringify(profiles)) return
    profiles = found
    sendState()
  }

  let scanning: Promise<void> | null = null
  const refreshApps = () => {
    scanning ??= scanApps(roots)
      .then(async (found) => {
        const before = new Map(apps.map((row) => [row.id, row.used]))
        apps = found.map((row) => ({ ...row, used: before.get(row.id) }))
        sendState()
        await Promise.all([
          refreshHistory(),
          refreshProfiles(),
          icons.load(found, (loaded) => send({ type: "icons", icons: loaded })),
        ])
      })
      .catch((error: unknown) =>
        options.logError("Could not list apps for the launcher", error)
      )
      .finally(() => {
        scanning = null
      })
    return scanning
  }

  const hide = (keepMs = KEEP_DRAFT_MS) => {
    if (!panel || panel.isDestroyed() || !panel.isVisible()) return
    unwatchKeyboard?.()
    panel.hide()
    send({ type: "hidden" })
    // They have been told now.
    for (const [line, { phase }] of Object.entries(runs))
      if (phase === "failed") delete runs[line]
    sendState()
    // While hidden, so the list never reorders under the person's hand.
    if (!scanning && performance.now() - historyAt > HISTORY_MS)
      void refreshHistory()
    if (commandsStale) void refreshCommands().catch(commandsFailed)
    if (!scanning) void refreshProfiles()
    if (dictating) stopDictation("cancel")
    clearTimeout(resetTimer)
    if (!keepDraft)
      resetTimer = setTimeout(() => send({ type: "reset" }), keepMs)
  }

  const watchBar = (window: BrowserWindow) => {
    unwatchKeyboard?.()
    unwatchKeyboard = watchKeyboard({
      visible: () => !window.isDestroyed() && window.isVisible(),
      focused: () => window.isFocused(),
      // macOS takes focus to ask for the microphone.
      held: () => dictating,
      takeEscape: (pressed) => {
        if (!globalShortcut.register("Escape", pressed)) return () => {}
        return () => globalShortcut.unregister("Escape")
      },
      close: () => hide(KEEP_LEFT_MS),
    })
  }

  /** What the panel asked for, where it hangs from, and where it was last put. */
  let wanted: Size = LAUNCHER_SIZE
  let anchor: Anchor = { x: 0, y: 0 }
  let placed: Bounds | null = null
  let growTimer: ReturnType<typeof setTimeout> | undefined
  let room: Size | null = null

  const tellRoom = ({ width, height }: Size) => {
    if (room?.width === width && room.height === height) return
    room = { width, height }
    send({ type: "room", room })
  }

  const put = (window: BrowserWindow, bounds: Bounds) => {
    placed = bounds
    window.setBounds(bounds)
  }

  const place = (window: BrowserWindow) => {
    const { workArea } = screen.getDisplayNearestPoint(
      screen.getCursorScreenPoint()
    )
    clearTimeout(growTimer)
    anchor = defaultAnchor(workArea)
    put(window, boundsAt(anchor, wanted, workArea))
    tellRoom(workArea)
  }

  /** Follows the prompt to its new size. */
  const grow = (window: BrowserWindow) => {
    clearTimeout(growTimer)
    // The next open places it.
    if (!window.isVisible()) return
    const from = window.getBounds()
    // The person dragged it, so it grows from there. A pixel is only rounding.
    const moved = placed && { x: from.x - placed.x, y: from.y - placed.y }
    if (moved && Math.max(Math.abs(moved.x), Math.abs(moved.y)) > 1)
      anchor = { x: anchor.x + moved.x, y: anchor.y + moved.y }
    const { workArea, displayFrequency } = screen.getDisplayMatching(from)
    tellRoom(workArea)
    const to = boundsAt(anchor, wanted, workArea)
    if (sameBounds(from, to)) return
    const still = systemPreferences.getAnimationSettings().prefersReducedMotion
    const started = performance.now()
    const step = () => {
      if (window.isDestroyed() || !window.isVisible()) return
      const ms = still ? GROW_MS : performance.now() - started
      put(window, boundsBetween(from, to, ms))
      if (ms < GROW_MS)
        growTimer = setTimeout(step, 1000 / (displayFrequency || 60))
      // macOS keeps the shadow of the shape it had.
      else if (process.platform === "darwin") window.invalidateShadow()
    }
    step()
  }

  const show = (scope: string | null = null) => {
    const window = ensurePanel()
    if (!panelReady) {
      openWhenReady = { scope }
      return
    }
    clearTimeout(resetTimer)
    keepDraft = false
    shownAt = performance.now()
    if (!window.isVisible()) place(window)
    send({ type: "shown", scope })
    tellShown()
    // A macOS panel takes the keyboard when shown without activating Ditto, so
    // the app underneath stays in front and gets focus back on hide.
    window.show()
    if (process.platform !== "darwin") window.focus()
    followMusic()
    watchBar(window)
    if (store.settings.shortcut === "Command+Space") void refreshSpotlight()
    void warmUp()
    // One may have been added in Chrome since the bar was last open.
    if (!scanning) void refreshProfiles()
    // macOS may not be allowed to show the notification that said so.
    if (finished) send({ type: "notice", text: `Finished: ${finished}` })
    finished = ""
  }

  /**
   * The bar stays out of the way while a permission is turned on, and comes
   * back with the message once it is. Sending still takes an Enter: another
   * conversation may be open by then.
   */
  const askAccessibility = ({
    why = "Ditto needs Accessibility to write in other apps",
    then = () => {
      show()
      send({ type: "notice", text: "Ready. Press Enter to send" })
    },
  }: { why?: string; then?: () => void } = {}) => {
    permissionAsked?.()
    keepDraft = true
    clearTimeout(resetTimer)
    let waiting = true
    let closeCard: (() => void) | undefined
    const stop = () => {
      waiting = false
      closeCard?.()
      if (permissionAsked === stop) permissionAsked = undefined
    }
    const finish = (next: () => void) => {
      if (!waiting) return
      stop()
      next()
    }
    permissionAsked = stop
    closeCard = options.askAccessibility(() =>
      finish(() => {
        show()
        send({ type: "notice", text: why })
      })
    )
    void accessibilityTurnedOn(options.computer(), {
      current: () => waiting && !options.isQuitting(),
    }).then((on) => (on ? finish(then) : stop()))
  }

  const refreshSpotlight = async () => {
    const next = await readSpotlight()
    if (next === spotlight) return
    spotlight = next
    sendState()
  }

  function ensurePanel(): BrowserWindow {
    if (panel && !panel.isDestroyed()) return panel
    panelReady = false
    wanted = LAUNCHER_SIZE
    room = null
    const window = new BrowserWindow({
      ...LAUNCHER_SIZE,
      show: false,
      frame: false,
      transparent: true,
      hasShadow: true,
      resizable: false,
      movable: true,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      title: "Ditto Launcher",
      ...(process.platform === "darwin" ? { type: "panel" } : {}),
      webPreferences: {
        preload: options.preload,
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        webSecurity: true,
        devTools: !app.isPackaged,
        // It must paint the next open while still hidden.
        backgroundThrottling: false,
        spellcheck: false,
      },
    })
    panel = window
    markLauncherWindow(window)
    if (process.platform === "darwin") {
      window.setAlwaysOnTop(true, "pop-up-menu")
      window.setVisibleOnAllWorkspaces(true, {
        visibleOnFullScreen: true,
        skipTransformProcessType: true,
      })
    }
    const { webContents } = window
    webContents.setWindowOpenHandler(() => ({ action: "deny" }))
    webContents.on("will-navigate", (event) => event.preventDefault())
    webContents.on("will-redirect", (event) => event.preventDefault())
    webContents.ipc.handle(
      LAUNCHER_PANEL_CHANNEL,
      (event, operation: unknown, ...args: unknown[]) => {
        if (event.senderFrame !== webContents.mainFrame) return false
        return handlePanel(operation, args)
      }
    )
    webContents.on("render-process-gone", (_event, details) => {
      if (options.isQuitting()) return
      options.logError(`Launcher window stopped (${details.reason})`)
      window.destroy()
    })
    window.once("closed", () => {
      if (panel !== window) return
      unwatchKeyboard?.()
      clearTimeout(resetTimer)
      panel = null
      panelReady = false
      dictating = false
    })
    window.loadFile(options.page).catch((error: unknown) => {
      if (window.isDestroyed()) return
      options.logError("Could not load the launcher", error)
      window.destroy()
    })
    void refreshApps()
    // Not before: someone who never opens the launcher has no use for it.
    if (store.settings.commands && !unwatchHistory) followHistory()
    return window
  }

  const restorePrompt = (id: string, text: string) => {
    const prompt = unconfirmed.get(id)
    if (!prompt) return
    clearTimeout(resetTimer)
    const window = ensurePanel()
    if (!panelReady) {
      window.webContents.once("did-finish-load", () => restorePrompt(id, text))
      return
    }
    unconfirmed.delete(id)
    send({ type: "restore", prompt, text })
    if (window.isVisible()) return
    place(window)
    // Without the keyboard: the person may be typing somewhere else by now.
    window.showInactive()
    // Esc may be meant for the app in front, so closing must not lose it.
    keepDraft = true
    watchBar(window)
  }

  const tellShown = () => {
    if (appContents && !appContents.isDestroyed())
      appContents.send(LAUNCHER_APP_EVENT, {
        type: "shown",
      } satisfies LauncherAppEvent)
  }

  const deliver = (event: LauncherAppEvent, reveal: boolean): void => {
    const live = appContents && !appContents.isDestroyed() ? appContents : null
    if (reveal || !live) {
      options.openAppWindow()
      if (process.platform === "darwin") app.focus({ steal: true })
    }
    if (live) live.send(LAUNCHER_APP_EVENT, event)
    else {
      if (pending) expirePending()
      pending = { event }
      clearTimeout(pendingTimer)
      pendingTimer = setTimeout(expirePending, PENDING_MS)
    }
  }

  const expirePending = () => {
    const waiting = pending
    pending = null
    if (waiting?.event.type === "prompt")
      restorePrompt(waiting.event.id, "Ditto didn’t open, so this wasn’t sent.")
  }

  const stopDictation = (action: "stop" | "cancel") => {
    if (action === "cancel") dictating = false
    if (appContents && !appContents.isDestroyed())
      appContents.send(LAUNCHER_APP_EVENT, { type: "dictation", action })
  }

  const remember = (key: unknown, query: unknown) => {
    if (typeof key !== "string" || !key || key.length > 1024) return
    void store.update({
      usage: recordUsage(
        store.usage,
        key,
        typeof query === "string" ? query : "",
        Date.now()
      ),
    })
    sendState()
  }

  async function handlePanel(
    operation: unknown,
    args: unknown[]
  ): Promise<boolean> {
    switch (operation) {
      case "ready": {
        panelReady = true
        sendState()
        sendMusic()
        send({ type: "icons", icons: icons.known() })
        if (openWhenReady) {
          const { scope } = openWhenReady
          openWhenReady = null
          show(scope)
        }
        return true
      }
      case "painted":
        options.log?.(
          `launcher painted ${(performance.now() - shownAt).toFixed(1)}ms after it was asked for`
        )
        return true
      case "size": {
        const size = parseSize(args[0], args[1])
        if (!size || !panel || panel.isDestroyed()) return false
        wanted = size
        grow(panel)
        return true
      }
      case "hide":
        hide()
        return true
      case "copy": {
        const text = args[0]
        if (typeof text !== "string" || text.length > 100) return false
        clipboard.writeText(text)
        hide()
        return true
      }
      case "music": {
        const [command, done] = args
        if (!isMusicCommand(command)) return false
        if (done === true) hide()
        if (await music.press(command)) return true
        if (done === true) show()
        send({
          type: "notice",
          text: music.now
            ? "Could not change what is playing. Try again."
            : "Nothing is playing now.",
        })
        return false
      }
      case "play-song":
      case "play-playlist": {
        const [appId, name, nth] = args
        const musicApp = apps.find((row) => row.id === appId)
        if (!musicApp || !isMusicApp(musicApp)) return false
        if (typeof name !== "string" || !name.trim() || /\n/.test(name))
          return false
        if (operation === "play-song") {
          if (name.length > MAX_SONG) return false
          hide()
          return play(musicApp, { song: name })
        }
        // Only one that was listed.
        const listed = lists
          .peek(playlistsOf(musicApp))
          ?.playlists.find((row) => row.name === name && row.nth === nth)
        if (!listed) return false
        hide()
        return play(musicApp, {
          playlist: { name: listed.name, nth: listed.nth },
        })
      }
      case "playlists": {
        const musicApp = apps.find((row) => row.id === args[0])
        if (!musicApp || !isMusicApp(musicApp)) return false
        tellPlaylists()
        await learnPlaylists(musicApp)
        if (lists.peek(playlistsOf(musicApp))) return true
        const computer = options.computer()
        const allowed = await computer.status().then(
          ({ accessibility }) => accessibility,
          () => true
        )
        if (allowed || computer.localPolicy?.status().localStopped) return false
        hide()
        askAccessibility({
          why: "Ditto needs Accessibility to read your playlists",
          then: () => {
            show()
            void learnPlaylists(musicApp)
          },
        })
        return false
      }
      case "open-app": {
        // Only something the scan found: the panel never names a path to open.
        const found = apps.find((row) => row.id === args[0])
        if (!found) return false
        hide()
        const problem = await shell.openPath(found.id)
        if (problem) {
          options.logError(`Could not open an app: ${problem}`)
          void refreshApps()
          show()
          send({ type: "notice", text: `${found.name} could not be opened.` })
          return false
        }
        remember(appKey(found.id), args[1])
        return true
      }
      case "open-chats": {
        const chatApp = apps.find((row) => row.id === args[0])
        if (!chatApp || !chatAppId(chatApp)) return false
        // Seen before: shown at once, without saying which one is open now.
        const source = chatsOf(chatApp)
        const before = lists.peek(source)
        if (before) {
          listed = { ...before, open: "", faces: facesOf(chatApp) }
          send({ type: "open-chats", listed })
        }
        const read = await lists.refresh(source)
        // The bar may have moved on to another app meanwhile. It checks.
        if (!read || read === before || (read.hidden && before)) return false
        const shown = { ...read, faces: facesOf(chatApp) }
        listed = shown
        send({ type: "open-chats", listed })
        if (!pictured.has(chatApp.id)) return true
        // The names come first: a picture of the window can take a while.
        void lists.refresh(picturesOf(chatApp)).then((seen) => {
          if (!seen) return
          if (listed !== shown) return
          listed = { ...shown, faces: facesOf(chatApp) }
          send({ type: "open-chats", listed })
        })
        return true
      }
      case "open-chat": {
        const [appId, wanted, raw, attached] = args
        const target = parseChatTarget(wanted)
        const chatApp = apps.find((row) => row.id === appId)
        if (!chatApp || !chatAppId(chatApp)) return false
        if (!target || (target === "new" && !hasNewChat(chatApp))) return false
        const list = listed?.appId === chatApp.id ? listed : null
        // The open one was offered by name, so it goes to that one even if
        // the app has moved on. Without a name it is whatever is open.
        const named = list?.chats.filter(({ name }) => name === list.open) ?? []
        const chat =
          target === "new"
            ? null
            : target === "current"
              ? named.length === 1
                ? named[0]
                : null
              : list
                ? findTarget(list, target)
                : undefined
        if (chat === undefined) {
          send({
            type: "notice",
            text: "That chat isn’t listed now. Pick one.",
          })
          return false
        }
        if (typeof raw !== "string" || raw.length > MAX_PROMPT_LENGTH)
          return false
        const text = raw.trim()
        const pictures = parseFiles(attached)
        if (openChatProblem(chatApp, target, text, pictures)) return false
        // One left behind must not go unnoticed.
        if (Array.isArray(attached) && attached.length !== pictures.length) {
          send({ type: "notice", text: "A picture can’t be sent. Remove it." })
          return false
        }
        hide()
        // These need no permission: macOS opens them.
        const opening =
          target === "new" && !text
            ? shell.openExternal(newClaudeChat(text))
            : target === "current" && !text && !chat
              ? shell.openPath(chatApp.id).then((problem) => {
                  if (problem) throw new Error(problem)
                })
              : null
        let started = false
        const start = async () => {
          started = true
          await shell.openExternal(newClaudeChat(text))
        }
        const result =
          opening !== null
            ? await opening.then(
                () => ({ sent: true as const }),
                () => ({
                  sent: false as const,
                  problem: `${chatApp.name} could not be opened.`,
                  needsPermission: undefined,
                  placed: undefined,
                })
              )
            : chat?.ref
              ? await t3Code.send(chatApp, chat.ref, text)
              : await sendToOpenChat(chatApp, text, {
                  chat: chat ?? undefined,
                  start: target === "new" ? start : undefined,
                  open: async () => {
                    const problem = await shell.openPath(chatApp.id)
                    if (problem) throw new Error(problem)
                  },
                  pictures: pictures.map(({ bytes }) => bytes),
                  computer: options.computer,
                  pickField,
                  pickBox: (over, boxes) =>
                    pickBox(options.boxPicker, over, boxes, text, pictures),
                  known: store.fields,
                  remember: (id, field) => {
                    const { [id]: _old, ...rest } = store.fields
                    void store.update({
                      fields: field ? { ...rest, [id]: field } : rest,
                    })
                  },
                  holdClipboard: (value) =>
                    holdClipboard(options.computerHelper, value),
                })
        // Without the permission to press Enter there, the link still fills in
        // a new chat for the person to send.
        const outcome =
          target === "new" &&
          "needsPermission" in result &&
          !started &&
          pictures.length === 0 &&
          (await start().then(
            () => true,
            () => false
          ))
            ? { sent: false as const, placed: true as const }
            : result
        // A reason can name a chat, and a chat can name a person.
        const how = outcome.sent
          ? text
            ? "sent"
            : "opened"
          : outcome.placed
            ? "placed"
            : outcome.problem?.replace(/“.*”/su, "a chat")
        options.log?.(`launcher message to ${chatApp.name}: ${how}`)
        if (outcome.sent || outcome.placed) {
          remember(appKey(chatApp.id), "")
          return true
        }
        if (outcome.needsPermission) {
          askAccessibility()
          return false
        }
        show()
        send({ type: "notice", text: outcome.problem })
        return false
      }
      case "run": {
        // Only something it was given: the panel never names a command to run.
        const [line, query, inTerminal] = args
        const found = commands.find((command) => command.line === line)
        if (!found) return false
        hide()
        remember(runKey(found.line), query)
        if (inTerminal === true || found.terminal)
          return runInTerminal(found.line)
        void runInBackground(found.line).catch((error: unknown) =>
          options.logError("Could not finish a launcher command", error)
        )
        return true
      }
      case "run-typed": {
        // The person's own words, so only ever in a terminal they can see.
        const line = args[0]
        if (!isRunnable(line)) return false
        hide()
        if (commands.some((command) => command.line === line))
          remember(runKey(line), "")
        return runInTerminal(line)
      }
      case "open-profile": {
        const [id, query, link] = args
        const profile = profiles.find((row) => row.id === id)
        const url = typeof link === "string" ? parseLink(link) : null
        if (!profile || (link !== null && !url)) return false
        hide()
        // A link already goes to the window that is open.
        const switched =
          !url && (await switchToProfile(profile, options.computer))
        if (!switched && !(await openProfile(profile, url))) {
          options.logError("Could not open a browser profile")
          void refreshApps()
          show()
          send({ type: "notice", text: `${profile.name} could not be opened.` })
          return false
        }
        options.log?.(
          `launcher browser profile: ${switched ? "switched to" : "opened"}`
        )
        if (url) remember(linkKey(url, profile.id), "")
        remember(profileKey(profile.id), url ? "" : query)
        return true
      }
      case "name-profile": {
        const [id, nickname] = args
        if (typeof nickname !== "string") return false
        if (!profiles.some((row) => row.id === id)) return false
        const { [id as string]: _old, ...rest } = store.nicknames
        const name = nickname.trim().slice(0, MAX_NICKNAME)
        void store.update({
          nicknames: name ? { ...rest, [id as string]: name } : rest,
        })
        sendState()
        return true
      }
      case "open-agent": {
        if (typeof args[0] !== "string") return false
        hide()
        remember(`agent:${args[0]}`, args[1])
        deliver({ type: "open-agent", agentId: args[0] }, true)
        return true
      }
      case "open-result": {
        const [kind, id] = args
        if ((kind !== "chat" && kind !== "file") || typeof id !== "string")
          return false
        hide()
        deliver({ type: "open-result", kind, id }, true)
        return true
      }
      case "command": {
        const [command, agentId] = args
        if (
          command !== "new-chat" &&
          command !== "settings" &&
          command !== "launcher-settings" &&
          command !== "live"
        )
          return false
        hide()
        deliver(
          {
            type: "command",
            command,
            agentId: typeof agentId === "string" ? agentId : null,
          },
          true
        )
        return true
      }
      case "prompt": {
        const prompt = parsePrompt(args[0])
        if (!prompt) return false
        const { chat } = prompt
        if (chat && chat.app.id !== EMAIL_APP) {
          // Sent from behind the bar, which stays to say whether it went.
          // The name it was found by finds it first the next time.
          remember(chatKey(chat.id), args[1])
          const id = randomUUID()
          unconfirmed.set(id, prompt)
          deliver({ type: "prompt", id, prompt }, false)
          return true
        }
        if (prompt.agentId) remember(`agent:${prompt.agentId}`, "")
        hide()
        const id = randomUUID()
        unconfirmed.set(id, prompt)
        deliver({ type: "prompt", id, prompt }, true)
        return true
      }
      case "search": {
        const query = args[0]
        if (typeof query !== "string" || !appContents) return false
        if (!appContents.isDestroyed())
          appContents.send(LAUNCHER_APP_EVENT, {
            type: "search",
            query: query.slice(0, 128),
          })
        return true
      }
      case "chats": {
        const [query, appId] = args
        if (typeof query !== "string") return false
        if (!appContents || appContents.isDestroyed()) return false
        appContents.send(LAUNCHER_APP_EVENT, {
          type: "chats",
          query: query.slice(0, 128),
          appId: typeof appId === "string" ? appId : null,
        } satisfies LauncherAppEvent)
        return true
      }
      case "chats-done":
        if (appContents && !appContents.isDestroyed())
          appContents.send(LAUNCHER_APP_EVENT, {
            type: "chats-done",
          } satisfies LauncherAppEvent)
        return true
      case "dictation": {
        const action = args[0]
        if (action === "start") {
          dictating = true
          deliver({ type: "dictation", action }, false)
          return true
        }
        if (action !== "stop" && action !== "cancel") return false
        stopDictation(action)
        return true
      }
      case "shortcut": {
        const shortcut = args[0]
        if (shortcut !== null && !isLauncherShortcut(shortcut)) return false
        await configure({ shortcut })
        // One that a scope has is refused, and the old one stays.
        return (
          store.settings.shortcut === shortcut &&
          (!shortcut || shortcutActive())
        )
      }
      case "keyboard-settings":
        await shell.openExternal(KEYBOARD_SETTINGS_URL)
        return true
      default:
        return false
    }
  }

  const isOpen = () => !!panel && !panel.isDestroyed() && panel.isVisible()
  const toggle = () => (isOpen() ? hide() : show(EVERYWHERE))
  /** The panel hides if it is already looking there. */
  const toggleScope = (scope: string) =>
    isOpen() ? send({ type: "scope", scope }) : show(scope)

  const forgetShortcuts = () => {
    for (const shortcut of registered) globalShortcut.unregister(shortcut)
    registered.clear()
  }
  const hasShortcut = () =>
    !!store.settings.shortcut ||
    Object.values(store.scopes).some(({ shortcut }) => shortcut)
  const applyShortcuts = () => {
    forgetShortcuts()
    const register = (shortcut: string | null, pressed: () => void) => {
      if (!shortcut || registered.has(shortcut)) return
      try {
        if (globalShortcut.register(shortcut, pressed)) registered.add(shortcut)
      } catch (error) {
        options.logError("Could not register a launcher shortcut", error)
      }
    }
    register(store.settings.shortcut, toggle)
    for (const [id, { shortcut }] of Object.entries(store.scopes))
      register(shortcut, () => toggleScope(id))
  }

  const configureScope = (value: unknown) => {
    const { id, color, shortcut } = (value ?? {}) as Partial<
      Record<keyof ScopePatch, unknown>
    >
    if (typeof id !== "string" || !Object.hasOwn(store.scopes, id)) return
    const scope = { ...store.scopes[id] }
    if (isScopeColor(color)) scope.color = color
    const taken = [
      store.settings.shortcut,
      ...Object.entries(store.scopes).map(([other, saved]) =>
        other === id ? null : saved.shortcut
      ),
    ].includes(shortcut as string)
    if (shortcut === null || (isAccelerator(shortcut) && !taken))
      scope.shortcut = shortcut
    void store.update({ scopes: { ...store.scopes, [id]: scope } })
    applyShortcuts()
    if (scope.shortcut) ensurePanel()
  }

  let loaded = false
  /** Remembers each scope's color, and where its shortcut goes. */
  const adopt = () => {
    // Writing before the file was read would lose what is in it.
    if (!loaded) return
    const next = adoptScopes(store.scopes, snapshot?.scopes ?? [])
    if (next !== store.scopes) void store.update({ scopes: next })
  }

  const configure = async (value: unknown) => {
    const patch = (value ?? {}) as Partial<Record<string, unknown>>
    const settings: LauncherSettings = { ...store.settings }
    const { shortcut, commands: suggest, terminal } = patch
    if (
      shortcut === null ||
      (isLauncherShortcut(shortcut) &&
        !Object.values(store.scopes).some((one) => one.shortcut === shortcut))
    )
      settings.shortcut = shortcut
    if (typeof suggest === "boolean") settings.commands = suggest
    if (terminals().some((row) => row.name === terminal))
      settings.terminal = terminal as string
    const before = store.settings
    void store.update({ settings })
    if (settings.shortcut !== before.shortcut) {
      applyShortcuts()
      if (settings.shortcut) ensurePanel()
    }
    if (patch.scope) configureScope(patch.scope)
    if (settings.commands !== before.commands) {
      // Turning it off also forgets what was run from here.
      if (!settings.commands) void store.update({ ran: [] })
      if (panel || !settings.commands) followHistory()
    }
    await refreshSpotlight()
    sendState()
  }

  const preferences = async (): Promise<LauncherPreferences> => {
    // Without a shortcut nothing has listed the apps yet.
    if (apps.length === 0) await refreshApps()
    await refreshSpotlight()
    return {
      ...store.settings,
      shortcutActive: shortcutActive(),
      scopes: scopes(),
      spotlight,
      terminals: terminals().map((row) => row.name),
    }
  }

  const forgetApp = (contents: WebContents) => {
    if (appContents !== contents || options.isQuitting()) return
    appContents = null
    for (const id of [...unconfirmed.keys()])
      restorePrompt(id, "Ditto reloaded. Check the chat before sending again.")
    if (dictating) {
      dictating = false
      send({ type: "dictation", dictation: { phase: "error", text: "" } })
    }
  }
  const watched = new WeakSet<WebContents>()
  const followApp = (contents: WebContents) => {
    appContents = contents
    if (watched.has(contents)) return
    watched.add(contents)
    contents.once("destroyed", () => forgetApp(contents))
    contents.on("render-process-gone", () => forgetApp(contents))
    // A reload drops the controller; it reports ready again once it is back.
    contents.on("did-start-navigation", (details) => {
      if (details.isMainFrame && !details.isSameDocument) forgetApp(contents)
    })
  }

  ipcMain.handle(
    LAUNCHER_APP_CHANNEL,
    (event, operation: unknown, value: unknown) => {
      if (!options.trustedSender(event)) return false
      switch (operation) {
        case "ready": {
          followApp(event.sender)
          const waiting = pending
          pending = null
          clearTimeout(pendingTimer)
          if (waiting) event.sender.send(LAUNCHER_APP_EVENT, waiting.event)
          if (panel?.isVisible()) tellShown()
          return true
        }
        case "preferences":
          return preferences()
        case "configure":
          return configure(value).then(preferences)
        case "keyboard-settings":
          return shell.openExternal(KEYBOARD_SETTINGS_URL).then(() => true)
        case "publish":
          // Null when signed out: the last account's agents must not linger.
          snapshot = parseSnapshot(value)
          adopt()
          sendState()
          return true
        case "results": {
          const row = value as { query?: unknown; results?: unknown } | null
          if (typeof row?.query !== "string") return false
          send({
            type: "results",
            query: row.query,
            results: parseResults(row.results),
          })
          return true
        }
        case "chats":
          send({ type: "chats", ...parseChats(value) })
          return true
        case "dictation": {
          const dictation = parseDictation(value)
          if (!dictation) return false
          if (dictation.phase === "done" || dictation.phase === "error")
            dictating = false
          send({ type: "dictation", dictation })
          return true
        }
        case "field-picked": {
          const row = value as { id?: unknown; index?: unknown } | null
          if (typeof row?.id !== "string") return false
          const { index } = row
          picking.get(row.id)?.(
            index === null || Number.isInteger(index)
              ? (index as number | null)
              : undefined
          )
          return true
        }
        case "prompt-done": {
          const row = value as {
            id?: unknown
            sent?: unknown
            reason?: unknown
          } | null
          if (typeof row?.id !== "string") return false
          if (row.sent === true) {
            const prompt = unconfirmed.get(row.id)
            unconfirmed.delete(row.id)
            if (prompt?.chat) send({ type: "sent", actionId: prompt.actionId })
          } else
            restorePrompt(
              row.id,
              typeof row.reason === "string" && row.reason
                ? row.reason.slice(0, 200)
                : "That didn’t send. Try again."
            )
          return true
        }
        default:
          return false
      }
    }
  )

  const forgetLists = () => {
    listed = null
  }

  return {
    open: () => show(),
    setAccount(uid) {
      if (uid !== account) forgetLists()
      account = uid
      void lists.setOwner(uid)
    },
    forgetAccount(uid) {
      if (uid === account) forgetLists()
      return lists.forget(uid)
    },
    async start() {
      await store.load()
      loaded = true
      adopt()
      applyShortcuts()
      if (store.settings.shortcut && !shortcutActive())
        options.logError("The launcher shortcut is taken by another app")
      const stopWatching = watchApps(roots, () => {
        if (panel) void refreshApps()
      })
      app.once("will-quit", () => {
        stopWatching()
        music.stop()
        unwatchHistory?.()
        quietRuns.stopAll()
        forgetShortcuts()
      })
      // Without a shortcut nobody asked for it, so it costs nothing until the
      // menu opens it.
      if (hasShortcut()) ensurePanel()
    },
  }
}
