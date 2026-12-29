/**
 * The launcher panel. The page itself runs no script (its CSP allows none);
 * this isolated preload draws it and talks to the main process, so nothing in
 * the page can reach IPC.
 */
import { ipcRenderer } from "electron"
import {
  LAUNCHER_PANEL_CHANNEL,
  LAUNCHER_PANEL_EVENT,
  type LauncherApp,
  type LauncherFile,
  type LauncherPanelEvent,
  type LauncherResult,
  type LauncherSettings,
  type LauncherSnapshot,
  type LauncherUsage,
  MAX_FILE_BYTES,
  MAX_FILES,
  type SpotlightConflict,
} from "./model"
import { normalizeQuery } from "./rank"
import { buildView, type Row, type RowAction, type View } from "./view"

const GLYPHS = {
  search: "M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14Zm5 12 4.5 4.5",
  ask: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-5 4v-4A2 2 0 0 1 4 14Z",
  chat: "M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-5 4v-4A2 2 0 0 1 4 14Z",
  file: "M7 3h7l5 5v11a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm7 0v5h5",
  live: "M4 10v4M8 7v10M12 4v16M16 8v8M20 10v4",
  settings: "M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5",
  keyboard:
    "M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1Zm3 4h.01M11 10h.01M15 10h.01M8 14h8",
  check: "m5 12.5 4.5 4.5L19 7.5",
  mic: "M12 3a3 3 0 0 0-3 3v5a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-6 8a6 6 0 0 0 12 0M12 17v4",
  pin: "M9 3h6l-1 6 3 3v2H7v-2l3-3-1-6Zm3 11v7",
} as const

const state = {
  apps: [] as LauncherApp[],
  snapshot: null as LauncherSnapshot | null,
  usage: { items: {}, learned: {} } as LauncherUsage,
  settings: { shortcut: null } as LauncherSettings,
  shortcutActive: false,
  spotlight: "none" as SpotlightConflict,
  results: [] as LauncherResult[],
  resultsQuery: "",
  asking: false,
  settingsOpen: false,
  pinned: false,
  dictation: "off" as "off" | "starting" | "on" | "finishing",
  /** Send as soon as the last words of a voice prompt arrive. */
  sendAfterDictation: false,
  sending: false,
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

function rowIcon(row: Row): Node {
  const { icon } = row
  if (icon.type === "glyph") return glyph(icon.name)
  // An <img> never runs what is inside its SVG.
  if (icon.type === "face")
    return picture(`data:image/svg+xml,${encodeURIComponent(icon.svg)}`)
  const src = icons.get(icon.id)
  return src ? picture(src) : document.createTextNode("")
}

function build() {
  const input = element("textarea")
  input.rows = 1
  input.spellcheck = false
  input.setAttribute("role", "combobox")
  input.setAttribute("aria-label", "Search apps and agents, or ask Ditto")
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
  const mic = button("Speak a prompt", "mic")
  const live = button("Start Live Mode", "live")
  const pin = button("Keep open while I use other apps", "pin")
  const bar = element("header", "bar")
  bar.append(mark, input, mic, live, pin)
  const attachments = element("div", "files")
  const list = element("div", "list")
  list.id = "list"
  list.setAttribute("role", "listbox")
  list.setAttribute("aria-label", "Results")
  const notice = element("div", "foot__notice")
  notice.setAttribute("role", "status")
  const hints = element("div", "foot__hints")
  const foot = element("footer", "foot")
  foot.append(notice, hints)
  document.body.append(bar, attachments, list, foot)
  return { input, mark, mic, live, pin, attachments, list, notice, hints }
}

type Elements = ReturnType<typeof build>

function run(ui: Elements) {
  const { input } = ui

  const say = (text: string) => {
    ui.notice.textContent = text
  }

  const selectedRow = () =>
    rows.find((row) => row.key === state.selected) ?? rows[0]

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
    ui.mark.replaceChildren(asking ? rowIcon(selected) : glyph("search"))
    const verb = !selected
      ? ""
      : selected.action.type === "ask"
        ? "Send"
        : selected.action.type === "open-agent"
          ? "Open chat"
          : selected.action.type === "open-app"
            ? "Open"
            : "Choose"
    const hint = (key: string, text: string) => {
      const node = element("span")
      node.append(element("kbd", "", key), document.createTextNode(text))
      return node
    }
    const hints: Node[] = []
    if (selected?.action.type === "open-agent") hints.push(hint("→", "Write"))
    if (view.mode === "prompt") hints.push(hint("↑↓", "Pick agent"))
    if (verb) hints.push(hint("↵", verb))
    ui.hints.replaceChildren(...hints)
  }

  const draw = () => {
    view = buildView({
      text: input.value,
      asking: state.asking,
      settingsOpen: state.settingsOpen,
      hasFiles: files.length > 0,
      apps: state.apps,
      agents: state.snapshot?.agents ?? [],
      results:
        state.resultsQuery === normalizeQuery(input.value) ? state.results : [],
      usage: state.usage,
      settings: state.settings,
      shortcutActive: state.shortcutActive,
      spotlight: state.spotlight,
      now: Date.now(),
    })
    rows = view.groups.flatMap((group) => group.rows)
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
          if (row.kind) node.append(element("span", "row__kind", row.kind))
          box.append(node)
        }
        return box
      })
    )
    highlight(false)
  }

  const fit = () => {
    input.style.height = "36px"
    input.style.height = `${Math.min(156, input.scrollHeight)}px`
    input.placeholder = state.settingsOpen
      ? "Choose a shortcut"
      : state.dictation !== "off"
        ? "Listening…"
        : state.asking
          ? `Message ${selectedRow()?.title ?? "Ditto"}`
          : "Search apps and agents, or ask Ditto"
  }

  const edited = () => {
    state.selected = state.asking ? state.selected : null
    state.settingsOpen = false
    say("")
    draw()
    fit()
    ui.list.scrollTop = 0
    clearTimeout(searchTimer)
    const query = normalizeQuery(input.value)
    // Names answer at once; Ditto's own search follows when typing pauses.
    if (query.length >= 2 && query.length <= 64)
      searchTimer = setTimeout(() => void invoke("search", query), 120)
  }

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
  }

  const attach = async (picked: File[]) => {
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
    input.focus()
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

  const ask = async (agentId: string | null) => {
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
    state.sending = true
    const sent = await invoke("prompt", {
      agentId,
      text,
      files: files.map((attached) => attached.file),
    })
    state.sending = false
    // Kept on failure, so nothing the person wrote is lost.
    if (sent) clear()
    else say("That didn’t send. Try again.")
  }

  const openSettings = () => {
    state.settingsOpen = true
    state.selected = null
    input.value = ""
    draw()
    fit()
  }

  const act = async (action: RowAction) => {
    const query = input.value
    switch (action.type) {
      case "ask":
        return ask(action.agentId)
      case "open-app":
        clear()
        await invoke("open-app", action.id, query)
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
        await invoke("command", action.command)
        return
      case "settings":
        openSettings()
        return
      case "shortcut": {
        const ok = await invoke("shortcut", action.accelerator)
        say(ok ? "" : "Another app is using that shortcut")
        return
      }
      case "keyboard-settings":
        await invoke("keyboard-settings")
    }
  }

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

  const setPinned = (pinned: boolean) => {
    state.pinned = pinned
    ui.pin.setAttribute("aria-pressed", String(pinned))
    void invoke("pin", pinned)
  }

  const escape = () => {
    if (state.dictation !== "off") {
      setDictation("off")
      input.value = dictationBase
      void invoke("dictation", "cancel")
      edited()
    } else if (
      input.value ||
      files.length ||
      state.asking ||
      state.settingsOpen
    ) {
      clear()
    } else {
      setPinned(false)
      void invoke("hide")
    }
  }

  input.addEventListener("input", edited)
  input.addEventListener("keydown", (event) => {
    if (event.isComposing) return
    const command = event.metaKey || event.ctrlKey
    const atEnd =
      input.selectionStart === input.value.length &&
      input.selectionEnd === input.value.length
    const row = selectedRow()
    let handled = true
    if (event.key === "Enter" && command) {
      const agents = state.snapshot?.agents ?? []
      void ask(agents.find((agent) => agent.main)?.id ?? null)
    } else if (event.key === "Enter" && !event.shiftKey) {
      if (!event.repeat && row) void act(row.action)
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
      (event.key === "Backspace" || event.key === "ArrowLeft") &&
      !input.value &&
      state.asking
    ) {
      state.asking = false
      state.selected = null
      draw()
      fit()
    } else if (event.metaKey && event.key === ",") openSettings()
    else if (event.metaKey && /^[1-9]$/.test(event.key)) {
      const nth = rows[Number(event.key) - 1]
      if (nth) void act(nth.action)
    } else if (event.key === "Tab") {
      // Focus stays in the field; the list is driven from here.
    } else handled = false
    if (handled) event.preventDefault()
  })
  input.addEventListener("paste", (event) => {
    const pasted = [...(event.clipboardData?.files ?? [])]
    if (pasted.length === 0) return
    event.preventDefault()
    void attach(pasted)
  })

  ui.mic.addEventListener("click", toggleDictation)
  ui.live.addEventListener("click", () => {
    void act({ type: "command", command: "live" })
  })
  ui.pin.addEventListener("click", () => setPinned(!state.pinned))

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
    if (!text) return
    // The next words heard would replace it.
    if (state.dictation !== "off") {
      say("Stop dictation before dropping text")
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
    if (phase === "done" && send) {
      const row = rows.find((candidate) => candidate.key === chosen)
      void ask(
        row?.action.type === "ask"
          ? row.action.agentId
          : (state.snapshot?.agents.find((agent) => agent.main)?.id ?? null)
      )
    }
  }

  ipcRenderer.on(
    LAUNCHER_PANEL_EVENT,
    (_event, message: LauncherPanelEvent) => {
      switch (message.type) {
        case "state":
          state.apps = message.apps
          state.snapshot = message.snapshot
          state.usage = message.usage
          state.settings = message.settings
          state.shortcutActive = message.shortcutActive
          state.spotlight = message.spotlight
          draw()
          break
        case "icons":
          for (const [id, src] of Object.entries(message.icons))
            icons.set(id, src)
          draw()
          break
        case "results":
          state.results = message.results
          state.resultsQuery = message.query
          draw()
          break
        case "shown":
          fit()
          input.focus()
          input.select()
          requestAnimationFrame(() => void invoke("painted"))
          break
        case "reset":
          clear()
          break
        case "dictation":
          hear(message)
          break
        case "restore": {
          const { prompt, text } = message
          const typed = input.value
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
          ).then(() => say(text))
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
