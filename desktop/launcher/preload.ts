/**
 * The launcher panel. The page itself runs no script (its CSP allows none);
 * this isolated preload draws it and talks to the main process, so nothing in
 * the page can reach IPC.
 */
import { ipcRenderer } from "electron"
import { chatProblem, couldBeName, type Destination } from "./chats"
import {
  EMAIL_APP,
  LAUNCHER_PANEL_CHANNEL,
  LAUNCHER_PANEL_EVENT,
  type LauncherApp,
  type LauncherChat,
  type LauncherChatApp,
  type LauncherChats,
  type LauncherFile,
  type LauncherPanelEvent,
  type LauncherProfile,
  type LauncherResult,
  type LauncherSettings,
  type LauncherSnapshot,
  type LauncherUsage,
  MAX_FILE_BYTES,
  MAX_FILES,
  type MusicCommand,
  type NowPlaying,
  type ShellCommand,
  type ShellRun,
  type SpotlightConflict,
} from "./model"
import {
  keepChosen,
  openChatProblem,
  type OpenChats,
  type OpenChatTarget,
  parseChatTarget,
} from "./openChatView"
import { isRunnable, typedCommand } from "./commands"
import { commandGlyph, commandTitle, musicKeys, offered } from "./music"
import type { PlaylistList } from "./playlists"
import { normalizeQuery } from "./rank"
import { agentsIn, EVERYWHERE, type ShownScope } from "./scopes"
import {
  FIELD_HEIGHT,
  fitHeight,
  fitWidth,
  LAUNCHER_SIZE,
  type Size,
} from "./size"
import {
  buildView,
  type ListStep,
  type Row,
  type RowAction,
  type View,
} from "./view"

const GLYPHS = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 4.5 4.5",
  ask: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-5 4v-4A2 2 0 0 1 4 14Z",
  chat: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-5 4v-4A2 2 0 0 1 4 14Z",
  mail: "M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm-1.5 2.5L12 13l8.5-5.5",
  file: "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v5h5",
  live: "M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  keyboard:
    "M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm3 4h.01M11 10h.01M15 10h.01M8 14h8",
  sum: "M8 5v6M5 8h6M14 8h5M5.5 14.5l5 5M10.5 14.5l-5 5M14 15.5h5M14 18.5h5",
  terminal: "m5 7 5 5-5 5M12.5 17H19",
  play: "M8 5.5v13l10.5-6.5Z",
  pause: "M9 5.5v13M15 5.5v13",
  next: "M6 6v12l8.5-6ZM18 6v12",
  previous: "M18 6v12l-8.5-6ZM6 6v12",
  shuffle:
    "M4 7h2.5c4.5 0 6.5 10 11 10H20M4 17h2.5c1.6 0 2.9-1.3 4-3M13.5 10c1.1-1.7 2.4-3 4-3H20M17.5 4.5 20 7l-2.5 2.5M17.5 14.5 20 17l-2.5 2.5",
  repeat:
    "M4 11V9.5A2.5 2.5 0 0 1 6.5 7H20M17.5 4.5 20 7l-2.5 2.5M20 13v1.5a2.5 2.5 0 0 1-2.5 2.5H4M6.5 14.5 4 17l2.5 2.5",
  check: "m5 12.5 4.5 4.5L19 7.5",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-6 8a6 6 0 0 0 12 0M12 17v4",
} as const

const NO_CHATS: LauncherChats = { apps: [], chats: [], loading: false }

const state = {
  apps: [] as LauncherApp[],
  profiles: [] as LauncherProfile[],
  /** The lists opened over the search, each with what to go back to. */
  listSteps: [] as { step: ListStep; text: string }[],
  snapshot: null as LauncherSnapshot | null,
  scopes: [] as ShownScope[],
  /**
   * Where the bar looks. Null is everywhere. One that is gone stays until the
   * person picks another, so a message never goes somewhere else instead.
   */
  scope: null as ShownScope | null,
  /** Choosing where, with the text to go back to. */
  scoping: null as string | null,
  usage: { items: {}, learned: {} } as LauncherUsage,
  settings: {
    shortcut: null,
    commands: true,
    terminal: "Terminal",
  } as LauncherSettings,
  shortcutActive: false,
  spotlight: "none" as SpotlightConflict,
  commands: [] as ShellCommand[],
  runs: {} as Record<string, ShellRun>,
  music: null as NowPlaying | null,
  results: [] as LauncherResult[],
  resultsQuery: "",
  asking: false,
  settingsOpen: false,
  dictation: "off" as "off" | "starting" | "on" | "finishing",
  /** Send as soon as the last words of a voice prompt arrive. */
  sendAfterDictation: false,
  /** The message on its way to a chat. The bar is locked until it lands. */
  sending: null as string | null,
  to: null as Destination | null,
  /** The message itself, while the field is used to find a chat. */
  message: "",
  /** Where it was going before the picker opened, to go back to. */
  previous: null as Destination | null,
  /** What found the app being written in, to go back to. */
  openChatSearch: "",
  openChats: null as OpenChats | null,
  openLists: [] as OpenChats[],
  playlists: [] as PlaylistList[],
  /** The app whose playlists are being read. */
  playlistsOf: "",
  /** A message is on its way into another app. */
  openChatBusy: false,
  /** The name typed to find the chat being written to, to go back to. */
  found: "",
  chats: NO_CHATS,
  /** An unsent message keeps its id while nothing about it changes. */
  attempt: null as { id: string; of: string } | null,
  selected: null as string | null,
}
const icons = new Map<string, string>()
interface Attached {
  file: LauncherFile
  preview: string | null
}
let files: Attached[] = []
let dictationBase = ""
let view: View = { mode: "search", groups: [] }
let rows: Row[] = []
let searchTimer: ReturnType<typeof setTimeout> | undefined
let nameTimer: ReturnType<typeof setTimeout> | undefined
let sentTimer: ReturnType<typeof setTimeout> | undefined
/** How long "Sent to Maya" stays up. */
const SENT_MS = 700

const invoke = (operation: string, ...args: unknown[]): Promise<boolean> =>
  ipcRenderer
    .invoke(LAUNCHER_PANEL_CHANNEL, operation, ...args)
    .then((ok) => ok === true)
    .catch(() => false)

function element<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  className = "",
  text = ""
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag)
  if (className) node.className = className
  if (text) node.textContent = text
  return node
}

function glyph(name: keyof typeof GLYPHS): SVGSVGElement {
  const ns = "http://www.w3.org/2000/svg"
  const svg = document.createElementNS(ns, "svg")
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("width", "20")
  svg.setAttribute("height", "20")
  svg.setAttribute("aria-hidden", "true")
  const path = document.createElementNS(ns, "path")
  path.setAttribute("d", GLYPHS[name])
  path.setAttribute("fill", "none")
  path.setAttribute("stroke", "currentColor")
  path.setAttribute("stroke-width", "1.8")
  path.setAttribute("stroke-linecap", "round")
  path.setAttribute("stroke-linejoin", "round")
  svg.append(path)
  return svg
}

function picture(src: string): HTMLImageElement {
  const image = element("img")
  image.src = src
  image.alt = ""
  image.draggable = false
  return image
}

function dot(color: string | null): HTMLElement {
  const node = element("span", "dot")
  if (color) node.dataset.color = color
  return node
}

function rowIcon(row: Row): Node {
  const { icon } = row
  if (icon.type === "dot") return dot(icon.color)
  if (icon.type === "cover") {
    const cover = picture(icon.src)
    cover.className = "row__cover"
    return cover
  }
  if (icon.type === "glyph") return glyph(icon.name)
  if (icon.type === "face") return picture(icon.src)
  const src = icons.get(icon.id)
  return src ? picture(src) : document.createTextNode("")
}

/** For a pointer. musicKeys tells a screen reader the keys that do the same. */
function musicButtons(music: NowPlaying): HTMLElement {
  const box = element("span", "music")
  box.setAttribute("aria-hidden", "true")
  for (const command of offered(music)) {
    const button = element("button", "music__button")
    button.type = "button"
    button.tabIndex = -1
    button.dataset.music = command
    button.title = commandTitle(command, music)
    const on =
      (command === "shuffle" && music.shuffle) ||
      (command === "repeat" && music.repeat !== "off")
    button.classList.toggle("is-on", !!on)
    button.append(glyph(commandGlyph(command, music)))
    box.append(button)
  }
  return box
}

function build() {
  const input = element("textarea")
  input.rows = 1
  input.spellcheck = false
  input.setAttribute("role", "combobox")
  input.setAttribute(
    "aria-label",
    "Search apps, agents and people, or ask Ditto"
  )
  input.setAttribute("aria-expanded", "true")
  input.setAttribute("aria-controls", "list")
  input.setAttribute("aria-autocomplete", "list")
  const mark = element("div", "bar__mark")
  const button = (label: string, name: keyof typeof GLYPHS) => {
    const node = element("button", "bar__button")
    node.type = "button"
    node.title = label
    node.setAttribute("aria-label", label)
    node.append(glyph(name))
    // Typing continues after a click on a button.
    node.addEventListener("mousedown", (event) => event.preventDefault())
    return node
  }
  const scope = element("button", "scope")
  scope.type = "button"
  scope.title = "Choose where to look"
  scope.addEventListener("mousedown", (event) => event.preventDefault())
  const mic = button("Speak a prompt", "mic")
  const live = button("Start Live Mode", "live")
  const quote = element("div", "quote")
  const field = element("div", "bar__field")
  field.append(input)
  const bar = element("header", "bar")
  bar.append(mark, field, mic, live)
  const attachments = element("div", "files")
  const list = element("div", "list")
  list.id = "list"
  list.setAttribute("role", "listbox")
  list.setAttribute("aria-label", "Results")
  const notice = element("div", "foot__notice")
  notice.setAttribute("role", "status")
  const hints = element("div", "foot__hints")
  const foot = element("footer", "foot")
  const who = element("div", "foot__who")
  foot.append(scope, notice, who, hints)
  document.body.append(bar, quote, attachments, list, foot)
  return {
    input,
    field,
    bar,
    foot,
    scope,
    who,
    mark,
    mic,
    live,
    quote,
    attachments,
    list,
    notice,
    hints,
  }
}

type Elements = ReturnType<typeof build>

function run(ui: Elements) {
  const { input } = ui

  const say = (text: string) => {
    ui.notice.textContent = text
  }

  /** Enter without looking opens an agent, as it does when nothing plays. */
  const firstRow = () => rows.find((row) => !row.music) ?? rows[0]
  const selectedRow = () =>
    rows.find((row) => row.key === state.selected) ?? firstRow()

  /** On an untouched bar, Tab keeps meaning "Send to a chat". */
  const tabOf = (row: Row | undefined): Row["tab"] =>
    input.value || state.selected ? row?.tab : undefined

  const highlight = (scroll: boolean) => {
    const selected = selectedRow()
    for (const node of ui.list.querySelectorAll<HTMLElement>(".row")) {
      const on = node.dataset.key === selected?.key
      node.setAttribute("aria-selected", String(on))
      if (!on) continue
      input.setAttribute("aria-activedescendant", node.id)
      if (scroll) node.scrollIntoView({ block: "nearest" })
    }
    if (!selected) input.removeAttribute("aria-activedescendant")
    // Writing to an agent shows whose face will answer.
    const asking = selected?.action.type === "ask" && view.mode === "prompt"
    const face = asking || view.mode === "chat"
    const terminal = view.mode === "terminal"
    ui.mark.replaceChildren(
      face ? rowIcon(selected) : glyph(terminal ? "terminal" : "search")
    )
    const agentId =
      selected?.action.type === "ask"
        ? selected.action.agentId
        : selected?.action.type === "open-agent"
          ? selected.action.id
          : null
    const account = state.snapshot?.agents.find(
      ({ id }) => id === agentId
    )?.account
    ui.who.textContent = account ? `As ${account}` : ""
    const verb = !selected
      ? ""
      : selected.action.type === "ask" ||
          selected.action.type === "send-chat" ||
          (selected.action.type === "send-open-chat" &&
            (input.value.trim() || files.length > 0))
        ? "Send"
        : selected.action.type === "open-agent"
          ? "Open chat"
          : selected.action.type === "write-chat" ||
              selected.action.type === "write-open-chat"
            ? "Write"
            : selected.action.type === "open-app" ||
                selected.action.type === "send-open-chat" ||
                selected.action.type === "open-profile"
              ? "Open"
              : selected.action.type === "copy"
                ? "Copy"
                : selected.action.type === "run" ||
                    selected.action.type === "run-typed"
                  ? "Run"
                  : selected.action.type === "music" && state.music
                    ? commandTitle(selected.action.command, state.music)
                    : selected.action.type === "play-song" ||
                        selected.action.type === "play-playlist"
                      ? "Play"
                      : "Choose"
    const hint = (key: string, text: string) => {
      const node = element("span")
      node.append(element("kbd", "", key), document.createTextNode(text))
      return node
    }
    const hints: Node[] = []
    const tab = tabOf(selected)
    if (selected?.action.type === "open-agent") hints.push(hint("→", "Write"))
    if (selected?.action.type === "run" && !selected.action.terminal)
      hints.push(hint("⌥↵", `Run in ${state.settings.terminal}`))
    const music = selected?.music
    if (music && !input.value && (music.next || music.previous))
      hints.push(hint("←→", "Skip"))
    if (view.mode === "prompt") hints.push(hint("↑↓", "Pick agent"))
    if (selected?.action.type === "open-profile")
      hints.push(hint("⌘E", "Nickname"))
    if (view.mode === "search" && !input.value && !state.selected)
      hints.push(hint("!", "Terminal"))
    if (["pick", "profiles", "playlists", "scopes"].includes(view.mode))
      hints.push(hint("esc", "Back"))
    else if (tab) {
      // Not said twice when Enter does the same.
      if (tab.action !== selected?.action) hints.push(hint("⇥", tab.label))
    } else if (state.scope) {
      // Chats in other apps are not in a scope.
    } else if (view.mode === "chat") hints.push(hint("⇥", "Change chat"))
    else if (view.mode === "prompt" || !input.value)
      hints.push(hint("⇥", "Send to a chat"))
    if (verb) hints.push(hint("↵", verb))
    ui.hints.replaceChildren(...hints)
  }

  const drawScope = () => {
    const { scope } = state
    ui.scope.hidden = !scope && state.scopes.length === 0
    ui.scope.replaceChildren(
      dot(scope?.color ?? null),
      element("span", "scope__name", scope?.name ?? "Everywhere"),
      element("kbd", "", "⌘K")
    )
    ui.scope.setAttribute(
      "aria-label",
      `Looking in ${scope?.name ?? "every space"}. Change`
    )
    ui.scope.setAttribute("aria-expanded", String(state.scoping !== null))
    document.body.dataset.color = scope?.color ?? ""
  }

  const draw = () => {
    drawScope()
    view = buildView({
      scope: state.scope,
      scoping: state.scoping !== null,
      scopes: state.scopes,
      text: input.value,
      asking: state.asking,
      settingsOpen: state.settingsOpen,
      files: files.map(({ file }) => ({
        name: file.name,
        size: file.bytes.byteLength,
        type: file.type,
      })),
      to: state.to,
      chats: state.chats,
      openChats: state.openChats,
      openLists: state.openLists,
      playlists: state.playlists,
      apps: state.apps,
      profiles: state.profiles,
      listStep: state.listSteps.at(-1)?.step ?? null,
      agents: state.snapshot?.agents ?? [],
      connected: state.snapshot !== null,
      results:
        state.resultsQuery === normalizeQuery(input.value) ? state.results : [],
      usage: state.usage,
      settings: state.settings,
      shortcutActive: state.shortcutActive,
      spotlight: state.spotlight,
      commands: state.commands,
      runs: state.runs,
      music: state.music,
      now: Date.now(),
    })
    rows = view.groups.flatMap((group) => group.rows)
    ui.bar.classList.toggle("is-terminal", view.mode === "terminal")
    const picking = state.to?.step === "pick"
    if (!picking && !lookingForChats()) doneListing()
    ui.quote.textContent = picking ? state.message : ""
    let index = 0
    ui.list.replaceChildren(
      ...view.groups.map((group) => {
        const box = element("div")
        box.setAttribute("role", "group")
        box.setAttribute("aria-label", group.label)
        const label = element("div", "group", group.label)
        label.setAttribute("aria-hidden", "true")
        box.append(label)
        for (const row of group.rows) {
          const node = element("div", "row")
          node.id = `row-${index++}`
          node.dataset.key = row.key
          node.setAttribute("role", "option")
          const icon = element("span", "row__icon")
          icon.append(rowIcon(row))
          node.append(
            icon,
            element("span", "row__title", row.title),
            element("span", "row__detail", row.detail)
          )
          if (row.badge)
            node.append(
              element(
                "span",
                row.badge.urgent ? "row__badge is-urgent" : "row__badge",
                row.badge.text
              )
            )
          if (row.music) {
            node.append(musicButtons(row.music))
            node.setAttribute(
              "aria-description",
              musicKeys(row.music, !!input.value)
            )
          } else if (row.kind)
            node.append(element("span", "row__kind", row.kind))
          box.append(node)
        }
        return box
      })
    )
    if (picking && rows.length === 0) {
      const app = state.to?.step === "pick" ? state.to.app : null
      ui.list.append(
        element(
          "div",
          "empty",
          app?.id === EMAIL_APP
            ? "Type the whole address"
            : state.chats.loading
              ? "Looking for your chats…"
              : normalizeQuery(input.value)
                ? "No chat by that name"
                : "No chats to send to yet. Connect a chat app in Ditto."
        )
      )
    }
    if (view.mode === "terminal" && rows.length === 0)
      ui.list.append(
        element(
          "div",
          "empty",
          `Type a command to run in ${state.settings.terminal}`
        )
      )
    if (view.mode === "profiles" && rows.length === 0 && input.value)
      ui.list.append(element("div", "empty", "No profile by that name"))
    if (view.mode === "playlists" && rows.length === 0)
      ui.list.append(
        element(
          "div",
          "empty",
          state.playlistsOf
            ? "Looking for your playlists…"
            : input.value
              ? "No playlist by that name"
              : "No playlists found. Open the app once and try again."
        )
      )
    if (view.mode === "scopes" && rows.length === 0)
      ui.list.append(element("div", "empty", "No space by that name"))
    const looking = view.mode === "search" || view.mode === "prompt"
    if (looking && state.scope && rows.length === 0)
      ui.list.append(
        element("div", "empty", `No agents found in ${state.scope.name}`)
      )
    highlight(false)
  }

  const placeholder = () => {
    const { to, scope } = state
    if (state.scoping !== null) return "Choose where to look"
    if (state.settingsOpen) return "Choose a shortcut"
    if (state.dictation !== "off") return "Listening…"
    const step = state.listSteps.at(-1)?.step
    if (step?.step === "pick") return "Find a profile"
    if (step?.step === "playlists") return "Find a playlist"
    if (step?.step === "name") return "Nickname"
    if (to?.step === "chat")
      return `Message ${to.chat.title} on ${to.chat.app.name}`
    if (to?.step === "open-chat") return `Message ${to.app.name}`
    if (to?.app?.id === EMAIL_APP) return "Email address"
    if (to) return to.app ? `Find a ${to.app.name} chat` : "Send to…"
    const row = selectedRow()
    return state.asking
      ? [`Message ${row?.title ?? "Ditto"}`, row?.kind]
          .filter(Boolean)
          .join(" in ")
      : scope
        ? `Search or ask in ${scope.name}`
        : "Search apps, agents and people, or ask Ditto"
  }

  /** The window's size once it has grown, and the screen it can grow into. */
  let size: Size = LAUNCHER_SIZE
  let room: Size = {
    width: window.screen.availWidth,
    height: window.screen.availHeight,
  }

  /** How tall the text is in a launcher this wide, whatever its size is now. */
  const textHeight = (width: number) => {
    const beside = window.innerWidth - ui.field.clientWidth
    input.style.width = `${width - beside}px`
    input.style.height = `${FIELD_HEIGHT}px`
    return input.scrollHeight
  }

  /**
   * Lays the text out for the size the launcher is growing to, so no line
   * breaks again on the way there, and asks for that size.
   */
  const fit = () => {
    input.placeholder = placeholder()
    const { scrollTop } = input
    const atEnd = input.selectionEnd === input.value.length
    // A scroll bar would narrow the text being measured.
    input.style.overflowY = "hidden"
    // The message is out of the field while a chat is picked for it. The
    // launcher waits as it is, instead of closing up and opening again.
    const picking = state.to?.step === "pick"
    const width = picking
      ? size.width
      : fitWidth(
          textHeight(LAUNCHER_SIZE.width),
          size.width > LAUNCHER_SIZE.width,
          room
        )
    const text = textHeight(width)
    const fitted = fitHeight(
      {
        text,
        extras: ui.quote.offsetHeight + ui.attachments.offsetHeight,
        chrome:
          ui.bar.offsetHeight -
          ui.field.offsetHeight +
          ui.foot.offsetHeight +
          document.body.offsetHeight -
          document.body.clientHeight,
      },
      picking ? size.height : 0,
      room
    )
    input.style.height = `${fitted.text}px`
    input.style.overflowY = fitted.text < text ? "auto" : "hidden"
    input.scrollTop = atEnd ? input.scrollHeight : scrollTop
    ui.list.style.height = `${fitted.list}px`
    if (width === size.width && fitted.height === size.height) return
    size = { width, height: fitted.height }
    void invoke("size", size.width, size.height)
  }

  const edited = () => {
    // Here the text is the message, so the chat picked for it stays.
    const picked = state.asking || state.to?.step === "open-chat"
    if (!picked) state.selected = null
    state.settingsOpen = false
    say("")
    draw()
    fit()
    ui.list.scrollTop = 0
    if (picked) highlight(true)
    clearTimeout(searchTimer)
    clearTimeout(nameTimer)
    const query = normalizeQuery(input.value)
    if (state.listSteps.length || state.scoping !== null) return
    if (state.to) {
      if (state.to.step === "pick")
        searchTimer = setTimeout(() => void findChats(), 120)
      return
    }
    // A command can hold a password. It stays on this Mac.
    if (view.mode === "terminal") return
    // Names answer at once; Ditto's own search follows when typing pauses.
    if (query.length >= 2 && query.length <= 64)
      searchTimer = setTimeout(() => void invoke("search", query), 120)
    // The first letter asks at once, so people are there before their name is.
    if (lookingForChats())
      nameTimer = setTimeout(() => void findChats(), listing ? 120 : 0)
  }

  /** What is typed in the main search may be, or become, someone's name. */
  const lookingForChats = () =>
    !state.to &&
    !state.scope &&
    state.scoping === null &&
    !state.asking &&
    !state.settingsOpen &&
    !state.listSteps.length &&
    typedCommand(input.value) === null &&
    (couldBeName(input.value) || normalizeQuery(input.value).length === 1)

  /** Ditto keeps its chat list fresh only while the bar is looking for one. */
  let listing = false
  const doneListing = () => {
    clearTimeout(nameTimer)
    if (!listing) return
    listing = false
    if (state.to?.step === "pick") clearTimeout(searchTimer)
    void invoke("chats-done")
  }

  const findChats = async () => {
    if (state.to?.step !== "pick" && !lookingForChats()) return
    const appId = state.to?.step === "pick" ? (state.to.app?.id ?? null) : null
    listing = true
    const asked = await invoke("chats", input.value.trim(), appId)
    if (!asked && state.to?.step === "pick")
      say("Open Ditto to send to your chats")
  }

  const show = (to: Destination | null, text: string) => {
    state.to = to
    if (to?.step !== "pick") doneListing()
    state.asking = false
    state.settingsOpen = false
    input.value = text
    edited()
    input.setSelectionRange(text.length, text.length)
  }

  const pick = (app: LauncherChatApp | null) => {
    if (state.to?.step !== "pick") {
      state.message = input.value
      state.previous = state.to
    }
    show({ step: "pick", app }, "")
    clearTimeout(searchTimer)
    void findChats()
  }

  /** One step out of the picker, with the message as it was. */
  const back = () => {
    if (state.to?.step === "pick" && state.to.app) {
      pick(null)
      return
    }
    if (state.to?.step === "open-chat") {
      show(null, input.value || state.openChatSearch)
      return
    }
    if (state.to?.step === "chat") {
      show(null, input.value || state.found)
      state.found = ""
      return
    }
    show(state.previous, state.message)
  }

  const enterList = (step: ListStep, text = "") => {
    state.listSteps.push({ step, text: input.value })
    state.selected = null
    input.value = text
    edited()
    input.select()
  }

  const leaveList = () => {
    const last = state.listSteps.pop()
    if (!last) return
    input.value = last.text
    edited()
    // Back on the profile that was being named.
    if (last.step.step === "name") {
      state.selected = `profile:${last.step.id}`
      highlight(true)
    }
  }
  /** Out of the profiles altogether, for something else to use the field. */
  const closeLists = () => {
    while (state.listSteps.length) leaveList()
  }

  const closeScopes = () => {
    if (state.scoping === null) return
    input.value = state.scoping
    state.scoping = null
    state.selected = null
    edited()
  }
  const openScopes = () => {
    if (state.scoping !== null) return closeScopes()
    if (state.sending || state.dictation !== "off" || ui.scope.hidden) return
    while (state.to?.step === "pick") back()
    closeLists()
    state.settingsOpen = false
    state.scoping = input.value
    state.selected = `scope:${state.scope?.id ?? EVERYWHERE}`
    input.value = ""
    draw()
    fit()
    highlight(true)
  }
  /** What is written stays, and goes to the new place's main agent. */
  const setScope = (id: string) => {
    if (state.sending) return
    closeScopes()
    closeLists()
    while (state.to?.step === "pick") back()
    const scope = state.scopes.find((one) => one.id === id) ?? null
    if (scope?.id === state.scope?.id) return
    state.scope = scope
    state.to = null
    state.asking = false
    state.selected = null
    state.results = []
    state.resultsQuery = ""
    edited()
  }
  /** Who a message goes to when nobody was picked. */
  const defaultAgent = (): string | null =>
    state.scope
      ? state.scope.main || null
      : (agentsIn(state.snapshot?.agents ?? [], null).find(({ main }) => main)
          ?.id ?? null)

  const drawFiles = () => {
    ui.attachments.replaceChildren(
      ...files.map((attached) => {
        const chip = element("div", "file")
        chip.append(
          attached.preview ? picture(attached.preview) : glyph("file"),
          element("span", "", attached.file.name)
        )
        const remove = element("button", "", "✕")
        remove.type = "button"
        remove.setAttribute("aria-label", `Remove ${attached.file.name}`)
        remove.addEventListener("click", () => {
          if (state.sending) return
          if (attached.preview) URL.revokeObjectURL(attached.preview)
          files = files.filter((other) => other !== attached)
          drawFiles()
          draw()
          input.focus()
        })
        chip.append(remove)
        return chip
      })
    )
    fit()
  }

  const attach = async (picked: File[]) => {
    if (state.sending) return
    closeScopes()
    closeLists()
    for (const file of picked) {
      if (files.length >= MAX_FILES) {
        say(`Up to ${MAX_FILES} files at a time`)
        break
      }
      if (file.size > MAX_FILE_BYTES) {
        say(`${file.name} is larger than 25 MB`)
        continue
      }
      // A dropped folder has no bytes to read.
      const bytes = await file.arrayBuffer().catch(() => null)
      if (!bytes?.byteLength) {
        say(`${file.name || "That"} can’t be attached`)
        continue
      }
      files.push({
        file: {
          name: file.name || "pasted-image.png",
          type: file.type,
          bytes: new Uint8Array(bytes),
        },
        preview: file.type.startsWith("image/")
          ? URL.createObjectURL(file)
          : null,
      })
    }
    drawFiles()
    draw()
    input.focus()
  }

  const clear = () => {
    for (const { preview } of files) if (preview) URL.revokeObjectURL(preview)
    files = []
    input.value = ""
    input.readOnly = false
    state.sending = null
    state.listSteps = []
    state.scoping = null
    state.to = null
    doneListing()
    state.message = ""
    state.found = ""
    state.previous = null
    state.attempt = null
    state.asking = false
    state.settingsOpen = false
    state.selected = null
    state.results = []
    state.resultsQuery = ""
    clearTimeout(searchTimer)
    say("")
    drawFiles()
    draw()
    fit()
    ui.list.scrollTop = 0
  }

  const setDictation = (next: typeof state.dictation) => {
    state.dictation = next
    if (next === "off") state.sendAfterDictation = false
    const on = next !== "off"
    ui.mic.classList.toggle("is-recording", on)
    ui.mic.setAttribute("aria-pressed", String(on))
    ui.mic.title = on ? "Stop" : "Speak a prompt"
    ui.mic.setAttribute("aria-label", ui.mic.title)
    input.readOnly = on
    fit()
  }

  const toggleDictation = () => {
    if (state.sending) return
    input.focus()
    closeScopes()
    // What is said is the message, not the name of a chat.
    while (state.to?.step === "pick") back()
    closeLists()
    if (state.dictation === "off") {
      dictationBase = input.value.trim()
      say("")
      setDictation("starting")
      void invoke("dictation", "start")
    } else if (state.dictation === "on") {
      setDictation("finishing")
      void invoke("dictation", "stop")
    } else {
      setDictation("off")
      void invoke("dictation", "cancel")
    }
  }

  /** The id for this message: a retry of the very same one reuses it. */
  const attemptId = (chat: LauncherChat | null, text: string): string => {
    const of = JSON.stringify([
      chat?.id ?? null,
      text,
      files.map(({ file }) => [file.name, file.bytes.byteLength]),
    ])
    if (state.attempt?.of !== of)
      state.attempt = { id: crypto.randomUUID(), of }
    return state.attempt.id
  }

  const ask = async (
    agentId: string | null,
    chat: LauncherChat | null = null
  ) => {
    if (state.dictation === "on") {
      setDictation("finishing")
      state.sendAfterDictation = true
      void invoke("dictation", "stop")
      return
    }
    if (state.dictation !== "off" || state.sending) return
    const text = input.value.trim()
    if (!text && files.length === 0) {
      say("Type a message first")
      return
    }
    const sizes = files.map(({ file }) => ({
      name: file.name,
      size: file.bytes.byteLength,
    }))
    const problem = chat && chatProblem(chat, text, sizes)
    if (problem) {
      say(problem)
      return
    }
    // Without an agent it would go to the Space that is open in Ditto.
    if (state.scope && !agentId) {
      say(`Choose an agent in ${state.scope.name}`)
      return
    }
    const actionId = attemptId(chat, text)
    state.sending = actionId
    input.readOnly = true
    if (chat) say(`Sending to ${chat.title}…`)
    const sent = await invoke(
      "prompt",
      {
        agentId,
        chat,
        actionId,
        text,
        files: files.map((attached) => attached.file),
      },
      state.found
    )
    // The bar stays until the chat app has it; "sent" or "restore" follows.
    if (sent && chat && chat.app.id !== EMAIL_APP) return
    state.sending = null
    input.readOnly = false
    // Kept on failure, so nothing the person wrote is lost.
    if (sent) clear()
    else say("That didn’t send. Try again.")
  }

  const sendOpenChat = async (app: LauncherApp, target: OpenChatTarget) => {
    if (state.dictation === "on") {
      setDictation("finishing")
      state.sendAfterDictation = true
      void invoke("dictation", "stop")
      return
    }
    if (state.dictation !== "off") return
    if (state.openChatBusy) {
      say("Still sending the last one")
      return
    }
    const text = input.value.trim()
    const pictures = files.map(({ file }) => file)
    // With nothing written, it goes there instead.
    const problem = openChatProblem(app, target, text, pictures)
    if (problem) {
      say(problem)
      return
    }
    state.openChatBusy = true
    // The bar hides so the app can take the keys, and comes back with the
    // message and the reason if it did not go.
    const kept = {
      to: state.to,
      search: state.openChatSearch,
      selected: state.selected,
      openChats: state.openChats,
    }
    const sent = await invoke("open-chat", app.id, target, text, pictures)
    state.openChatBusy = false
    if (state.to === kept.to) {
      // The bar never closed, or it is as it was.
      if (sent) clear()
      return
    }
    if (sent) return
    // It didn't go, so it comes back, before anything written since.
    const notice = ui.notice.textContent ?? ""
    const typed = input.value
    const mixed = !!typed || files.length > 0
    closeLists()
    state.openChatSearch = kept.search
    // The picked chat has to be there to stay picked. Another one may be open.
    if (!state.openChats && kept.openChats)
      state.openChats = { ...kept.openChats, open: "" }
    show(mixed ? null : kept.to, typed ? `${text} ${typed}` : text)
    if (!mixed) state.selected = kept.selected
    await attach(
      pictures.map(
        (file) =>
          new File([new Uint8Array(file.bytes)], file.name, { type: file.type })
      )
    )
    say(notice)
  }

  const openSettings = () => {
    closeLists()
    state.settingsOpen = true
    state.selected = null
    draw()
    fit()
  }

  const writeInApp = (
    app: LauncherApp,
    target: OpenChatTarget | undefined,
    text: string
  ) => {
    // One that was found by name is picked already, in the list it came from.
    const list = target && state.openLists.find(({ appId }) => appId === app.id)
    state.openChats = list ?? null
    state.selected = target ? `open-chat:${target}` : null
    show({ step: "open-chat", app }, text)
    highlight(true)
    void invoke("open-chats", app.id)
  }

  const act = async (action: RowAction, inTerminal = false) => {
    if (state.sending) return
    const query = input.value
    switch (action.type) {
      case "ask":
        return ask(action.agentId)
      case "send-chat":
        return ask(null, action.chat)
      case "write-open-chat":
        state.openChatSearch = query
        writeInApp(action.app, action.target, "")
        return
      case "pick-open-chat":
        state.openChatSearch = ""
        writeInApp(action.app, action.target, state.message)
        return
      case "send-open-chat":
        return sendOpenChat(action.app, action.target)
      case "pick-app":
        pick(action.app)
        return
      case "write-chat":
        show({ step: "chat", chat: action.chat }, "")
        state.found = query
        return
      case "pick-chat":
        state.found = ""
        show({ step: "chat", chat: action.chat }, state.message)
        return
      case "copy":
        clear()
        await invoke("copy", action.text)
        return
      case "music":
        clear()
        await invoke("music", action.command, true)
        return
      case "open-app":
        clear()
        await invoke("open-app", action.id, query)
        return
      case "run":
        clear()
        await invoke("run", action.line, query, inTerminal || action.terminal)
        return
      case "run-typed":
        if (!isRunnable(action.line)) {
          say("That command can’t be run from here")
          return
        }
        clear()
        if (await invoke("run-typed", action.line)) return
        // It didn't open, so what was typed comes back with the reason.
        if (!input.value) {
          const notice = ui.notice.textContent ?? ""
          show(null, `!${action.line}`)
          say(notice)
        }
        return
      case "edit-command":
        show(null, `!${action.line}`)
        return
      case "open-profile":
        clear()
        await invoke("open-profile", action.id, query, action.url)
        return
      case "play-song":
        clear()
        if (await invoke("play-song", action.appId, action.song)) return
        // It didn't play, so what was typed comes back with the reason.
        if (!input.value) {
          const notice = ui.notice.textContent ?? ""
          show(null, query)
          say(notice)
        }
        return
      case "play-playlist": {
        // What filters the list means nothing outside it: that stays cleared.
        const typed = state.listSteps.length ? "" : query
        clear()
        if (
          await invoke("play-playlist", action.appId, action.name, action.nth)
        )
          return
        if (typed && !input.value) {
          const notice = ui.notice.textContent ?? ""
          show(null, typed)
          say(notice)
        }
        return
      }
      case "pick-playlist":
        state.playlistsOf = action.appId
        enterList({ step: "playlists", appId: action.appId })
        await invoke("playlists", action.appId)
        if (state.playlistsOf === action.appId) state.playlistsOf = ""
        draw()
        return
      case "pick-profile":
        enterList({ step: "pick", appId: action.appId })
        return
      case "name-profile":
        if (await invoke("name-profile", action.id, action.nickname))
          leaveList()
        else say("That profile is gone from Chrome")
        return
      case "open-agent":
        clear()
        await invoke("open-agent", action.id, query)
        return
      case "open-result":
        clear()
        await invoke("open-result", action.kind, action.id)
        return
      case "command":
        clear()
        await invoke("command", action.command, action.agentId)
        return
      case "scope":
        setScope(action.id)
        return
      case "settings":
        // What was typed was the search that found this row.
        input.value = ""
        openSettings()
        return
      case "shortcut": {
        const ok = await invoke("shortcut", action.accelerator)
        say(ok ? "" : "That shortcut is already in use")
        return
      }
      case "keyboard-settings":
        await invoke("keyboard-settings")
    }
  }

  /** From a button: the bar stays, to press another. */
  const press = (command: MusicCommand) => void invoke("music", command, false)

  const move = (step: number) => {
    if (rows.length === 0) return
    const at = rows.indexOf(selectedRow())
    state.selected = rows[(at + step + rows.length) % rows.length].key
    highlight(true)
    if (state.asking) fit()
  }

  const startAsking = (agentId: string) => {
    state.asking = true
    state.selected = `ask:${agentId}`
    input.value = ""
    draw()
    highlight(true)
    fit()
  }

  const escape = () => {
    if (state.dictation !== "off") {
      setDictation("off")
      input.value = dictationBase
      void invoke("dictation", "cancel")
      edited()
    } else if (state.sending) void invoke("hide")
    else if (state.scoping !== null) closeScopes()
    else if (state.settingsOpen) {
      state.settingsOpen = false
      state.selected = null
      say("")
      draw()
      fit()
    } else if (state.listSteps.length) leaveList()
    else if (state.to) back()
    else if (input.value || files.length || state.asking) {
      clear()
    } else {
      void invoke("hide")
    }
  }

  input.addEventListener("input", edited)
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return
    if (state.sending) {
      event.preventDefault()
      if (event.key === "Escape") escape()
      return
    }
    const command = event.metaKey || event.ctrlKey
    const atEnd =
      input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length
    const row = selectedRow()
    const step = state.listSteps.at(-1)?.step
    const tab = tabOf(row)
    let handled = true
    // With a chat chosen, no key sends the message anywhere else.
    if (event.metaKey && event.key === "k") openScopes()
    else if (
      event.key === "Enter" &&
      command &&
      !state.to &&
      !step &&
      state.scoping === null
    )
      void ask(defaultAgent())
    else if (event.key === "Enter" && !event.shiftKey) {
      if (!event.repeat && row) void act(row.action, event.altKey)
    } else if (event.key === "Escape") escape()
    else if (event.key === "ArrowDown") move(1)
    else if (event.key === "ArrowUp") move(-1)
    else if (event.ctrlKey && event.key === "n") move(1)
    else if (event.ctrlKey && event.key === "p") move(-1)
    else if (
      event.key === "ArrowRight" &&
      atEnd &&
      !command &&
      !event.shiftKey &&
      row?.action.type === "open-agent"
    )
      startAsking(row.action.id)
    else if (
      (event.key === "ArrowRight" || event.key === "ArrowLeft") &&
      !input.value &&
      !command &&
      !event.shiftKey &&
      row?.music
    ) {
      if (!event.repeat) press(event.key === "ArrowRight" ? "next" : "previous")
    } else if (
      event.key === "ArrowRight" &&
      atEnd &&
      !command &&
      !event.shiftKey &&
      !step &&
      tab
    )
      void act(tab.action)
    else if (
      event.metaKey &&
      event.key === "e" &&
      row?.action.type === "open-profile"
    ) {
      const { id } = row.action
      const nickname = state.profiles.find((one) => one.id === id)?.nickname
      enterList({ step: "name", id }, nickname)
    } else if (
      (event.key === "Backspace" || event.key === "ArrowLeft") &&
      !input.value &&
      !event.repeat &&
      step
    )
      leaveList()
    else if (
      (event.key === "Backspace" || event.key === "ArrowLeft") &&
      !input.value &&
      state.scoping !== null
    ) {
      // Before what the picker lies over, such as a chat being written to.
      if (!event.repeat) closeScopes()
    } else if (
      (event.key === "Backspace" || event.key === "ArrowLeft") &&
      !input.value &&
      state.to
    )
      back()
    else if (
      (event.key === "Backspace" || event.key === "ArrowLeft") &&
      !input.value &&
      state.asking
    ) {
      state.asking = false
      state.selected = null
      draw()
      fit()
    } else if (
      event.key === "Backspace" &&
      !input.value &&
      !event.repeat &&
      state.scope
    )
      setScope(EVERYWHERE)
    else if (event.metaKey && event.key === ",")
      void act({ type: "command", command: "launcher-settings" })
    else if (event.metaKey && /^[1-9]$/.test(event.key)) {
      const nth = rows.filter((one) => !one.music)[Number(event.key) - 1]
      if (nth) void act(nth.action)
    } else if (event.key === "Tab") {
      // Focus stays in the field; the list is driven from here.
      if (event.repeat || state.dictation !== "off") {
        // Held down, it would run through the picker and choose for you.
      } else if (event.shiftKey) {
        if (step) leaveList()
        else if (state.to) back()
      } else if (step) {
        if (step.step !== "name") move(1)
      } else if (tab) {
        void act(tab.action)
      } else if (state.scoping !== null) {
        move(1)
      } else if (state.scope) {
        // Chats in other apps are not in a scope.
      } else if (view.mode === "terminal") {
        // Nothing to complete, and a command is no message for a chat.
      } else if (state.to?.step !== "pick") pick(null)
      else if (row) void act(row.action)
    } else handled = false
    if (handled) event.preventDefault()
  })
  input.addEventListener("paste", (event) => {
    const pasted = [...(event.clipboardData?.files ?? [])]
    if (pasted.length === 0) return
    event.preventDefault()
    void attach(pasted)
  })

  ui.scope.addEventListener("click", () => {
    openScopes()
    input.focus()
  })
  ui.mic.addEventListener("click", toggleDictation)
  ui.live.addEventListener("click", () => {
    // Without an agent it would start in the Space that is open in Ditto.
    if (state.scope && !state.scope.main) {
      say(`Live Mode needs a main agent in ${state.scope.name}`)
      return
    }
    const agentId = state.scope?.main
    void act({ type: "command", command: "live", agentId })
  })

  const rowAt = (event: Event) => {
    const node = (event.target as HTMLElement).closest<HTMLElement>(".row")
    return rows.find((row) => row.key === node?.dataset.key)
  }
  // Only a moving pointer selects: the list redraws under a resting one.
  ui.list.addEventListener("mousemove", (event) => {
    if (!event.movementX && !event.movementY) return
    const row = rowAt(event)
    if (!row || row.key === selectedRow()?.key) return
    state.selected = row.key
    highlight(false)
  })
  ui.list.addEventListener("mousedown", (event) => event.preventDefault())
  ui.list.addEventListener("click", (event) => {
    const row = rowAt(event)
    if (!row) return
    const button = (event.target as HTMLElement).closest<HTMLElement>(
      "[data-music]"
    )
    if (button) return press(button.dataset.music as MusicCommand)
    state.selected = row.key
    void act(row.action)
  })

  document.addEventListener("dragover", (event) => {
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "copy"
    document.body.classList.add("is-dropping")
  })
  document.addEventListener("dragleave", (event) => {
    if (!event.relatedTarget) document.body.classList.remove("is-dropping")
  })
  document.addEventListener("drop", (event) => {
    event.preventDefault()
    document.body.classList.remove("is-dropping")
    const dropped = [...(event.dataTransfer?.files ?? [])]
    if (dropped.length) {
      void attach(dropped)
      return
    }
    const text = event.dataTransfer?.getData("text/plain")
    if (!text || state.sending) return
    // The next words heard would replace it.
    if (state.dictation !== "off") {
      say("Stop dictation before dropping text")
      return
    }
    if (state.to?.step === "pick") {
      state.message = [state.message, text].filter(Boolean).join(" ")
      draw()
      fit()
      return
    }
    input.value = input.value ? `${input.value} ${text}` : text
    edited()
    input.focus()
  })

  const hear = (event: Extract<LauncherPanelEvent, { type: "dictation" }>) => {
    if (state.dictation === "off") return
    const { phase, text } = event.dictation
    if (phase === "error") {
      setDictation("off")
      say(text || "Voice isn’t available right now")
      return
    }
    if (phase === "listening") {
      if (state.dictation === "starting") setDictation("on")
      return
    }
    input.value = [dictationBase, text.trim()].filter(Boolean).join(" ")
    const send = state.sendAfterDictation
    if (phase === "done") setDictation("off")
    const chosen = state.selected
    edited()
    if (phase === "done" && send && state.to?.step === "chat")
      void ask(null, state.to.chat)
    else if (phase === "done" && send && state.to?.step === "open-chat") {
      // Nothing was heard, which is not a wish to leave the bar.
      if (!input.value.trim()) return say("Didn’t catch that")
      void sendOpenChat(
        state.to.app,
        parseChatTarget(chosen?.replace("open-chat:", "")) ?? "current"
      )
    } else if (phase === "done" && send) {
      const row = rows.find((candidate) => candidate.key === chosen)
      void ask(row?.action.type === "ask" ? row.action.agentId : defaultAgent())
    }
  }

  ipcRenderer.on(
    LAUNCHER_PANEL_EVENT,
    (_event, message: LauncherPanelEvent) => {
      switch (message.type) {
        case "state":
          state.apps = message.apps
          state.profiles = message.profiles
          state.snapshot = message.snapshot
          state.scopes = message.scopes
          state.scope =
            message.scopes.find(({ id }) => id === state.scope?.id) ??
            state.scope
          // Signed out: the last account's chats must not linger either.
          if (!message.snapshot) state.chats = NO_CHATS
          state.usage = message.usage
          state.settings = message.settings
          state.shortcutActive = message.shortcutActive
          state.spotlight = message.spotlight
          state.commands = message.commands
          state.runs = message.runs
          draw()
          break
        case "icons":
          for (const [id, src] of Object.entries(message.icons))
            icons.set(id, src)
          draw()
          break
        case "music":
          state.music = message.music
          draw()
          break
        case "results":
          state.results = message.results
          state.resultsQuery = message.query
          draw()
          break
        case "chats":
          state.chats = message
          if (state.to?.step !== "chat") draw()
          break
        case "sent": {
          if (state.sending !== message.actionId) break
          const to = state.to?.step === "chat" ? state.to.chat.title : ""
          clear()
          say(`Sent to ${to}`)
          clearTimeout(sentTimer)
          sentTimer = setTimeout(() => {
            if (input.value || files.length || state.to) return
            void invoke("hide")
          }, SENT_MS)
          break
        }
        case "room":
          room = message.room
          fit()
          break
        case "hidden":
          clearTimeout(sentTimer)
          // It is still on its way, and comes back here if it fails.
          if (state.sending || state.openChatBusy) clear()
          doneListing()
          // Another chat may be open by the time the bar is back.
          state.openChats = null
          break
        case "scope":
          if (state.scope?.id === message.scope) void invoke("hide")
          else setScope(message.scope)
          break
        case "shown":
          // The plain shortcut goes on with what was left in the bar.
          if (
            message.scope !== null &&
            (message.scope !== EVERYWHERE ||
              !(input.value || files.length || state.to || state.asking))
          )
            setScope(message.scope)
          void findChats()
          if (state.to?.step === "open-chat")
            void invoke("open-chats", state.to.app.id)
          fit()
          input.focus()
          input.select()
          requestAnimationFrame(() => void invoke("painted"))
          break
        case "open-chats":
          // What Enter would do for a written message stays what it is.
          if (input.value.trim() && state.to?.step === "open-chat")
            state.selected ??= selectedRow()?.key ?? null
          state.openChats = keepChosen(
            message.listed,
            state.openChats,
            parseChatTarget(state.selected?.replace("open-chat:", ""))
          )
          draw()
          break
        case "open-lists":
          state.openLists = message.lists
          draw()
          break
        case "playlists":
          state.playlists = message.lists
          draw()
          break
        case "reset":
          state.scope = null
          clear()
          break
        case "dictation":
          hear(message)
          break
        case "restore": {
          const { prompt, text } = message
          if (state.sending === prompt.actionId) {
            // Never left the bar, so there is nothing to put back.
            state.sending = null
            input.readOnly = false
            say(text)
            break
          }
          if (state.sending) clear()
          while (state.to?.step === "pick") back()
          closeLists()
          const typed = input.value
          const mixed = !!typed || files.length > 0
          // Two messages in one field: the person says again where it goes.
          state.to =
            prompt.chat && !mixed ? { step: "chat", chat: prompt.chat } : null
          state.found = ""
          closeScopes()
          // Back to where that agent is, so trying again sends it there.
          if (
            prompt.agentId
              ? !agentsIn(state.snapshot?.agents ?? [], state.scope).some(
                  ({ id }) => id === prompt.agentId
                ) && state.scope?.main !== prompt.agentId
              : state.scope
          )
            state.scope =
              state.scopes.find(({ main }) => main === prompt.agentId) ?? null
          state.asking = prompt.agentId !== null
          state.settingsOpen = false
          input.value = typed ? `${prompt.text} ${typed}` : prompt.text
          edited()
          if (prompt.agentId) state.selected = `ask:${prompt.agentId}`
          void attach(
            prompt.files.map(
              (file) =>
                new File([new Uint8Array(file.bytes)], file.name, {
                  type: file.type,
                })
            )
          ).then(() => {
            say(text)
            if (prompt.chat && !mixed) {
              attemptId(prompt.chat, prompt.text)
              state.attempt!.id = prompt.actionId
            }
          })
          break
        }
        case "notice":
          say(message.text)
      }
    }
  )

  draw()
  fit()
  void invoke("ready")
}

window.addEventListener("DOMContentLoaded", () => run(build()))
