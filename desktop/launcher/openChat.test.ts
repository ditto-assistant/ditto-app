import { chmod, mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { describe, expect, it, vi } from "vitest"
import type { KnownField } from "./messageField"
import {
  accessibilityTurnedOn,
  type ChatComputer,
  holdClipboard,
  mergeFaces,
  type OpenChatOptions,
  PAGE_HOLD_MS,
  parseFaces,
  readFaces,
  readOpenChats,
  sendToOpenChat,
} from "./openChat"
import { MAX_LINK_PROMPT, openChatProblem } from "./openChatView"
import { buildView, type ViewInput } from "./view"

const { ComputerService } = createRequire(import.meta.url)(
  "../runtime/src/computer-service.cjs"
) as { ComputerService: new (options: object) => Record<string, unknown> }

const { buildCatalog } = createRequire(import.meta.url)(
  "../runtime/src/computer-engine.cjs"
) as {
  buildCatalog: (tools: unknown[]) => {
    name: string
    inputSchema: { properties: object }
  }[]
}
const { tools: engineTools } = createRequire(import.meta.url)(
  "../runtime/tests/fixtures/cua-driver-tools.json"
) as { tools: unknown[] }

const claude = { id: "/Applications/Claude.app", name: "Claude" }
const slack = { id: "/Applications/Slack.app", name: "Slack" }
const clock = { id: "/Applications/Clock.app", name: "Clock" }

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
    apps: [claude, slack, clock],
    profiles: [],
    listStep: null,
    playlists: [],
    agents: [],
    results: [],
    usage: { items: {}, learned: {} },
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
    now: Date.UTC(2026, 11, 1),
    ...input,
  }).groups.flatMap((group) => group.rows)

describe("chat apps in the launcher", () => {
  it("opens with Enter and takes a message with Tab, only on chat apps", () => {
    for (const [text, app] of [
      ["cla", claude],
      ["slack", slack],
    ] as const) {
      const [first] = view({ text })
      expect(first.action).toEqual({ type: "open-app", id: app.id })
      expect(first.tab?.action).toEqual({ type: "write-open-chat", app })
    }
    expect(view({ text: "clock" })[0].tab).toBeUndefined()
  })

  it("offers a new chat only where a link can start one", () => {
    const targets = (app: typeof claude) =>
      view({ text: "hello", to: { step: "open-chat", app } }).map(
        (row) => row.action
      )
    expect(targets(claude)).toEqual([
      { type: "send-open-chat", app: claude, target: "current" },
      { type: "send-open-chat", app: claude, target: "new" },
    ])
    expect(targets(slack)).toEqual([
      { type: "send-open-chat", app: slack, target: "current" },
    ])
  })

  it("says what is in the way before sending", () => {
    const long = "a".repeat(MAX_LINK_PROMPT + 5)
    const picture = [{ type: "image/png" }]
    const other = [...picture, { type: "application/pdf" }]
    expect(openChatProblem(slack, "current", "hi", other)).toMatch(/pictures/)
    expect(openChatProblem(slack, "current", "hi", picture)).toBe("")
    expect(openChatProblem(slack, "current", " ", picture)).toMatch(/^Type/)
    expect(openChatProblem(claude, "new", "hi", picture)).toBe("")
    expect(openChatProblem(claude, "new", long, [])).toMatch(/^5 characters/)
    expect(openChatProblem(claude, "current", long, [])).toBe("")
  })
})

interface Box {
  role: string
  label?: string
  value?: string
  x?: number
  y: number
  w?: number
}

const box = (more: Partial<Box> = {}): Box => ({
  role: "AXTextArea",
  label: "Write your prompt to Claude",
  y: 700,
  ...more,
})
const PID = 42
const WINDOW = 7

/**
 * The real ComputerService in front of a pretend app, so its rules about
 * stale looks and uncertain results apply here as they do on a Mac.
 */
function mac(boxes: Box[], change: Record<string, unknown> = {}) {
  let clipboard: string | Uint8Array = "what was copied before"
  let clock = 0
  let looks = 0
  const keys: string[] = []
  const clicks: string[] = []
  /** Whether the page is asked for now, then each change. */
  const described: boolean[] = []
  const app = {
    boxes,
    onReturn: (to: Box) => void ((to.value = ""), (app.pictures = 0)),
    /** Attached above the box, and how many looks each takes to load. */
    pictures: 0,
    loads: 0,
    takesPictures: true,
    /** What the app puts beside each, as Claude does, and what else is there. */
    removable: false,
    buttons: [] as { label: string; y: number }[],
    onPaste: (to: Box, text: string) => void (to.value = text),
    effect: "unverifiable",
    failKeys: false,
    emptyLooks: 0,
    stopped: false,
    truncated: false,
    denied: false,
    /** Shows its page only once it is asked the older way. */
    silent: false,
    /** How many more looks that takes. */
    slowPage: 0,
    /** The sidebar, and what a click on one of its rows opens. */
    chats: [] as string[],
    open: "",
    onClick: (name: string) => void (app.open = name),
    /** Not running, or running with its window closed. */
    closed: "" as "" | "app" | "window",
    ...change,
  }
  const running = { pid: PID, name: "Claude", launch_path: claude.id }
  const engine = (name: string, args: Record<string, any>): object => {
    switch (name) {
      case "list_apps":
        return {
          apps: [
            { pid: 0, name: "Slack" },
            app.closed === "app" ? { ...running, pid: 0 } : running,
          ],
        }
      case "list_windows":
        if (app.closed) return { windows: [] }
        return {
          windows: [
            // A small palette of the same app in front of its main window.
            {
              pid: PID,
              window_id: 6,
              app_name: "Claude",
              z_index: 9,
              bounds: { x: 0, y: 0, width: 90, height: 40 },
            },
            {
              pid: PID,
              window_id: WINDOW,
              app_name: "Claude",
              z_index: 5,
              bounds: { x: 100, y: 50, width: 1000, height: 800 },
            },
          ],
        }
      case "get_window_state": {
        looks++
        if (
          looks <= app.emptyLooks ||
          (app.silent && !(described[0] && app.slowPage-- <= 0))
        )
          return { elements: [{ role: "AXWindow", element_token: "w" }] }
        return {
          snapshot_id: `s${looks}`,
          truncated: app.truncated,
          // As Claude, ChatGPT and Grok Bot all report it.
          elements_complete: false,
          returned_element_count: app.boxes.length + 1,
          total_element_count: app.boxes.length + 1,
          elements: [
            { role: "AXStaticText", value: "hi", element_token: `s${looks}:x` },
            ...app.chats.map((name, index) => ({
              element_index: index,
              role: "AXLink",
              label: name,
              element_token: `s${looks}:chat${index}`,
              frame: { x: 110, y: 200 + index * 34, w: 200, h: 32 },
            })),
            ...(app.open
              ? [
                  {
                    element_index: 99,
                    role: "AXHeading",
                    label: app.open,
                    frame: { x: 500, y: 60, w: 200, h: 28 },
                  },
                ]
              : []),
            ...Array.from({ length: app.pictures }, (_, index) => ({
              role: "AXImage",
              frame: { x: 420 + index * 60, y: 690, w: 50, h: 50 },
            })),
            ...(app.removable
              ? Array.from({ length: app.pictures }, (_, index) => ({
                  role: "AXButton",
                  label: "Remove image.png",
                  frame: { x: 460 + index * 60, y: 685, w: 20, h: 20 },
                }))
              : []),
            ...app.buttons.map(({ label, y }) => ({
              role: "AXButton",
              label,
              frame: { x: 450, y, w: 28, h: 28 },
            })),
            ...(app.pictures && app.loads-- > 0
              ? [
                  {
                    role: "AXProgressIndicator",
                    frame: { x: 430, y: 700, w: 20, h: 20 },
                  },
                ]
              : []),
            ...app.boxes.map((row, index) => ({
              role: row.role,
              label: row.label,
              value: row.value ?? "",
              element_token: `s${looks}:${index}`,
              frame: {
                x: 100 + (row.x ?? 300),
                y: 50 + row.y,
                w: row.w ?? 600,
                h: 60,
              },
            })),
          ],
        }
      }
      case "click": {
        const row = String(args.element_token).split(":chat")[1]
        clicks.push(app.chats[Number(row)])
        app.onClick(app.chats[Number(row)])
        return { effect: app.effect }
      }
      case "press_key": {
        keys.push([...args.modifiers, args.key].join("+"))
        if (app.failKeys) return { isError: true }
        const to = app.boxes[Number(String(args.element_token).split(":")[1])]
        if (args.key === "v" && typeof clipboard !== "string")
          app.pictures += app.takesPictures ? 1 : 0
        else if (args.key === "v") app.onPaste(to, clipboard as string)
        else app.onReturn(to)
        return { effect: app.effect }
      }
      default:
        return { effect: app.effect }
    }
  }
  const service = new ComputerService({
    dataDir: "/nowhere",
    localPolicy: {
      status: () => ({ localStopped: app.stopped }),
      evaluate: () =>
        app.denied
          ? { allowed: false, code: "denied_app", reason: "no" }
          : { allowed: true },
      appendLog: vi.fn(),
    },
    monitor: () => () => {},
    bundleIdForPid: async () => "com.example",
    namesForBundleId: async () => ["Claude"],
  } as object) as Record<string, any> & ChatComputer
  service.catalog = buildCatalog(engineTools).map((tool) => ({
    ...tool,
    name: `computer_${tool.name}`,
  }))
  service.runtime = { pid: 0, directory: "/nowhere" }
  let accessibility = change.permission !== false
  service.restart = vi.fn(async () => {
    accessibility ||= change.granted === true
  })
  service.request = async (
    request: { method: string },
    { keep = false } = {}
  ) => {
    if (request.method === "permissions_status")
      // Sending takes no picture of the screen, so it never needs this one.
      return { accessibility, screen_recording: false }
    if (request.method === "describe_page") {
      described.unshift((request as unknown as { on: boolean }).on)
      return { described: true }
    }
    if (keep) return { socket: { once: () => {}, destroy: () => {} } }
    return {}
  }
  service.callTool = async (name: string, args: Record<string, unknown>) => {
    const { session: _session, ...given } = args
    const { inputSchema } = buildCatalog(engineTools).find(
      (tool) => tool.name === name
    )!
    // The driver refuses anything its schema does not list.
    expect(Object.keys(inputSchema.properties)).toEqual(
      expect.arrayContaining(Object.keys(given))
    )
    const { isError, ...structuredContent } = engine(name, given) as {
      isError?: boolean
    }
    return { isError, structuredContent }
  }
  const known: Record<string, KnownField> = {}
  const options = {
    computer: () => service as ChatComputer,
    pickField: vi.fn<OpenChatOptions["pickField"]>(async () => undefined),
    pickBox: vi.fn<OpenChatOptions["pickBox"]>(async () => null),
    known,
    remember: (id, field) => {
      if (field) known[id] = field
      else delete known[id]
    },
    holdClipboard: async (text) => {
      const before = clipboard
      clipboard = text
      return () => (clipboard = before)
    },
    wait: async (ms) => void (clock += ms),
    now: () => clock,
  } satisfies OpenChatOptions
  return {
    app,
    keys,
    clicks,
    described,
    known,
    service,
    options,
    clipboard: () => clipboard,
    send: (text = "Ship it?\nPlease", target = claude) =>
      sendToOpenChat(target, text, options),
  }
}

const problem = (text: RegExp) => ({
  sent: false,
  problem: expect.stringMatching(text),
})

describe("sending into the open conversation", () => {
  it("pastes, reads it back, presses Return, and returns the clipboard", async () => {
    const it = mac([box()])
    expect(await it.send()).toEqual({ sent: true })
    expect(it.keys).toEqual(["cmd+v", "return"])
    expect(it.clipboard()).toBe("what was copied before")
    // One box needs nobody's opinion.
    expect(it.options.pickField).not.toHaveBeenCalled()
    expect(it.service.sessions.size).toBe(0)
  })

  const pictures = [new Uint8Array([1]), new Uint8Array([2])]

  it("adds pictures after the message, and waits for them to load", async () => {
    const it = mac([box()], { loads: 6 })
    const loading: number[] = []
    const { onReturn } = it.app
    it.app.onReturn = (to: Box) => {
      loading.push(it.app.pictures, Math.max(0, it.app.loads))
      onReturn(to)
    }
    expect(
      await sendToOpenChat(claude, "Look", { ...it.options, pictures })
    ).toEqual({ sent: true })
    expect(it.keys).toEqual(["cmd+v", "cmd+v", "cmd+v", "return"])
    expect(loading).toEqual([2, 0])
    expect(it.clipboard()).toBe("what was copied before")
  })

  it("sees a picture land while the box pushes the chat's buttons away", async () => {
    const buttons = ["Copy", "Retry", "Share"].map((label) => ({
      label,
      y: 600,
    }))
    const it = mac([box()], { removable: true, buttons })
    const { holdClipboard } = it.options
    it.options.holdClipboard = async (held) => {
      if (typeof held !== "string") it.app.buttons.forEach((b) => (b.y = 200))
      return holdClipboard(held)
    }
    const one = { ...it.options, pictures: pictures.slice(1) }
    expect(await sendToOpenChat(claude, "Look", one)).toEqual({ sent: true })
  })

  it("does not take one of the chat's own buttons for a picture", async () => {
    const it = mac([box()], {
      takesPictures: false,
      buttons: [{ label: "Copy", y: 200 }],
    })
    const { holdClipboard } = it.options
    it.options.holdClipboard = async (held) => {
      if (typeof held !== "string") it.app.buttons[0].y = 600
      return holdClipboard(held)
    }
    expect(
      await sendToOpenChat(claude, "Look", { ...it.options, pictures })
    ).toEqual(problem(/picture may not be/))
  })

  it("finishes what an earlier try left in the box, adding nothing twice", async () => {
    const it = mac([box({ value: "Look" })], { removable: true, pictures: 1 })
    let sent = 0
    it.app.onReturn = (to: Box) => {
      sent = it.app.pictures
      to.value = ""
    }
    expect(
      await sendToOpenChat(claude, "Look", { ...it.options, pictures })
    ).toEqual({ sent: true })
    expect(sent).toBe(2)
    expect(it.keys).toEqual(["cmd+v", "return"])
  })

  it("starts a new chat that has the message, then adds the pictures", async () => {
    // The old chat stays there for a moment, with a draft of its own.
    const it = mac([box({ value: "Look at an older thought" })])
    const start = vi.fn(async () => {
      let waits = 0
      const { wait } = it.options
      it.options.wait = async (ms) => {
        if (++waits === 3) it.app.boxes = [box({ value: "Look" })]
        await wait(ms)
      }
    })
    const options = {
      ...it.options,
      wait: (ms: number) => it.options.wait(ms),
      pictures,
      start,
    }
    expect(await sendToOpenChat(claude, "Look", options)).toEqual({
      sent: true,
    })
    expect(start).toHaveBeenCalledTimes(1)
    expect(it.keys).toEqual(["cmd+v", "cmd+v", "return"])
  })

  it("starts no new chat while an open one has the same message", async () => {
    const it = mac([box({ value: "Look" })])
    const start = vi.fn(async () => {})
    expect(
      await sendToOpenChat(claude, "Look", { ...it.options, start })
    ).toEqual(problem(/Pick that chat/))
    expect(start).not.toHaveBeenCalled()
    expect(it.keys).toEqual([])
  })

  it("writes in no other chat when the new one never shows", async () => {
    const it = mac([box({ value: "half a thought" })])
    const start = async () => {}
    expect(
      await sendToOpenChat(claude, "Look", { ...it.options, pictures, start })
    ).toEqual(problem(/wasn’t sent/))
    expect(it.keys).toEqual([])
  })

  it("sends nothing when a picture does not show up", async () => {
    const it = mac([box()], { takesPictures: false })
    expect(
      await sendToOpenChat(claude, "Look", { ...it.options, pictures })
    ).toEqual(problem(/picture may not be/))
    expect(it.keys).toEqual(["cmd+v", "cmd+v"])
    expect(it.clipboard()).toBe("what was copied before")
  })

  it("does not trust a page that is still filling in", async () => {
    const it = mac([])
    const wait = it.options.wait
    let waits = 0
    it.options.wait = async (ms) => {
      if (++waits === 1)
        it.app.boxes.push(box({ role: "AXTextField", label: "", y: 100 }))
      if (waits === 2) it.app.boxes.push(box())
      await wait(ms)
    }
    expect(await it.send()).toEqual({ sent: true })
    expect(it.app.boxes[0].value).toBeUndefined()
  })

  it("waits for an app that has not described its page yet", async () => {
    const it = mac([box()], { emptyLooks: 3 })
    expect(await it.send()).toEqual({ sent: true })
  })

  const two = () => [
    box({ label: "Message Maya Okafor", y: 700 }),
    box({ label: "Rename Acme launch", y: 20 }),
  ]

  it("asks which box once, then remembers it", async () => {
    const it = mac(two())
    it.options.pickField.mockResolvedValue(0)
    expect(await it.send()).toEqual({ sent: true })
    expect(await it.send("Another")).toEqual({ sent: true })
    expect(it.options.pickField).toHaveBeenCalledTimes(1)
  })

  it("asks again when an update changes the box it knew", async () => {
    const it = mac(two())
    it.options.pickField.mockResolvedValue(0)
    await it.send()
    it.app.boxes = [
      box({ role: "AXTextField", label: "Reply to Maya Okafor", y: 640 }),
      box({ label: "Rename Acme launch", y: 20 }),
    ]
    expect(await it.send()).toEqual({ sent: true })
    expect(it.options.pickField).toHaveBeenCalledTimes(2)
    expect(it.known.claude).toMatchObject({ role: "AXTextField" })
  })

  const thread = () => [
    box({ label: "Ask Claude a question", y: 700 }),
    box({ label: "Reply in thread", y: 640, x: 700, w: 280 }),
  ]

  it("has the person point at the box when two take messages", async () => {
    const it = mac(thread())
    // Even one it knew: which conversation is meant changes every time.
    it.known.claude = { role: "AXTextArea", label: "ask a", id: "", bottom: 1 }
    it.options.pickBox.mockImplementation(async (over, boxes) => {
      expect(over).toEqual({ x: 100, y: 50, w: 1000, h: 800 })
      return boxes.findIndex((row) => row.name === "Reply in thread")
    })
    expect(await it.send("Ship it")).toEqual({ sent: false, placed: true })
    // It lands there and waits for their own Return.
    expect(it.app.boxes.map((row) => row.value ?? "")).toEqual(["", "Ship it"])
    expect(it.keys).toEqual(["cmd+v"])
    expect(it.options.pickField).not.toHaveBeenCalled()
  })

  it("writes nothing when the person points at nothing", async () => {
    const it = mac(thread())
    expect(await it.send()).toEqual(problem(/^Not sent/))
    expect(it.keys).toEqual([])
  })

  it("never tells anyone, or keeps, a name or what is written", async () => {
    const it = mac([
      ...two(),
      box({ label: "", y: 300, value: "my secret notes" }),
    ])
    it.options.pickField.mockResolvedValue(0)
    expect(await it.send()).toEqual({ sent: true })
    const said = JSON.stringify([it.options.pickField.mock.calls, it.known])
    expect(said).toContain('"message"')
    expect(said).not.toMatch(/maya|okafor|acme|secret/i)
  })

  it("asks the person when nobody else knows, and types nowhere without an answer", async () => {
    const it = mac(two())
    it.options.pickField.mockResolvedValue(null)
    expect(await it.send()).toEqual(problem(/^Not sent/))
    // Nobody could be asked, and two boxes would do.
    it.options.pickField.mockResolvedValue(undefined)
    expect(await it.send()).toEqual(problem(/^Not sent/))
    expect(it.options.pickBox).toHaveBeenCalledTimes(2)
    expect(it.keys).toEqual([])
  })

  it("takes the only large box when nobody can be asked", async () => {
    const it = mac([box(), box({ role: "AXTextField", label: "", y: 20 })])
    expect(await it.send()).toEqual({ sent: true })
  })

  it("trusts only a known box when it cannot see the whole window", async () => {
    const it = mac([box()], { truncated: true })
    expect(await it.send()).toEqual(problem(/^Not sent/))
    expect(it.keys).toEqual([])
    it.app.truncated = false
    await it.send()
    it.app.truncated = true
    expect(await it.send("Again")).toEqual({ sent: true })
  })

  it("never writes in a search box", async () => {
    const it = mac([box({ label: "Search chats" })])
    expect(await it.send()).toEqual(problem(/No conversation is open/))
    expect(it.keys).toEqual([])
  })

  it("leaves an unsent draft alone", async () => {
    const it = mac([box({ value: "half a thought" })])
    expect(await it.send()).toEqual(problem(/unsent draft/))
    expect(it.keys).toEqual([])
    expect(it.app.boxes[0].value).toBe("half a thought")
  })

  it("does not press Return when the text did not land, and forgets the box", async () => {
    const it = mac([box()], { onPaste: () => {} })
    it.known.claude = { role: "AXTextArea", label: "", id: "", bottom: 1 }
    expect(await it.send()).toEqual(problem(/wasn’t sent/))
    expect(it.keys).toEqual(["cmd+v"])
    expect(it.known).toEqual({})
    expect(it.clipboard()).toBe("what was copied before")
  })

  it("says to try again when the driver sent no key", async () => {
    const it = mac([box()], { failKeys: true })
    expect(await it.send()).toEqual(problem(/didn’t reach Claude/))
    expect(it.keys).toEqual(["cmd+v"])
  })

  it("presses Return once, even when it cannot tell whether it went", async () => {
    const it = mac([box()], { onReturn: () => {} })
    expect(await it.send()).toEqual(problem(/may not have sent/))
    expect(it.keys).toEqual(["cmd+v", "return"])
  })

  it("stops for a closed app, a local stop, and a denied app", async () => {
    expect(await mac([box()]).send("hi", slack)).toEqual(
      problem(/Slack isn’t open/)
    )
    for (const [change, reason] of [
      [{ stopped: true }, /stopped on this Mac/],
      [{ denied: true }, /isn’t allowed to use Claude/],
    ] as const) {
      const it = mac([box()], change)
      expect(await it.send()).toEqual(problem(reason))
      expect(it.keys).toEqual([])
    }
  })

  it("asks for the permission that is off, once a restart did not help", async () => {
    const it = mac([box()], { permission: false })
    expect(await it.send()).toEqual({
      ...problem(/Accessibility/),
      needsPermission: true,
    })
    expect(it.keys).toEqual([])
    const granted = mac([box()], { permission: false, granted: true })
    expect(await granted.send()).toEqual({ sent: true })
  })
})

describe("sending to a chat from the app's own list", () => {
  const chat = (name: string) => ({ name, section: "", nth: 0, project: false })
  const listing = (change: Record<string, unknown> = {}) =>
    mac([box()], { chats: ["Launch", "Hiring"], open: "Launch", ...change })
  const sendTo = (it: ReturnType<typeof mac>, name: string) =>
    sendToOpenChat(claude, "hi", { ...it.options, chat: chat(name) })

  it("opens it first, then sends", async () => {
    const it = listing()
    expect(await sendTo(it, "Hiring")).toEqual({ sent: true })
    expect(it.clicks).toEqual(["Hiring"])
    expect(it.keys).toEqual(["cmd+v", "return"])
  })

  it("only goes there when there is no message", async () => {
    const it = listing()
    const go = (name: string) =>
      sendToOpenChat(claude, "", { ...it.options, chat: chat(name) })
    expect(await go("Hiring")).toEqual({ sent: true })
    expect(it.clicks).toEqual(["Hiring"])
    expect(it.keys).toEqual([])
    it.app.onClick = () => {}
    expect(await go("Launch")).toEqual({
      sent: false,
      problem: "Couldn’t open “Launch”.",
    })
  })

  it("writes in the chat's own box, not in a thread open beside it", async () => {
    const boxes = [
      box({ label: "Write your prompt to Claude", y: 700 }),
      box({ label: "Write your reply to Claude", y: 700, x: 720, w: 260 }),
    ]
    for (const name of ["Launch", "Hiring"]) {
      const it = listing({ boxes: boxes.map((row) => ({ ...row })) })
      const sent: string[] = []
      it.app.onReturn = (to: Box) => {
        sent.push(to.label!)
        to.value = ""
      }
      expect(await sendTo(it, name)).toEqual({ sent: true })
      expect(sent).toEqual(["Write your prompt to Claude"])
      expect(it.options.pickBox).not.toHaveBeenCalled()
    }
  })

  it("leaves the open one as it is", async () => {
    const it = listing()
    expect(await sendTo(it, "Launch")).toEqual({ sent: true })
    expect(it.clicks).toEqual([])
  })

  it("writes nothing unless the app says that the right one opened", async () => {
    const stuck = listing({ onClick: () => {} })
    expect(await sendTo(stuck, "Hiring")).toEqual(problem(/open “Hiring”/))
    expect(stuck.keys).toEqual([])
    const gone = listing({ chats: ["Launch"] })
    expect(await sendTo(gone, "Hiring")).toEqual(problem(/isn’t in Claude’s/))
    expect(gone.keys).toEqual([])
  })

  const openable = (it: ReturnType<typeof mac>) =>
    vi.fn(async () => {
      it.app.closed = ""
    })

  it("opens an app that is closed, or has no window, and goes to the chat", async () => {
    for (const closed of ["app", "window"]) {
      // It opens with another chat, and takes a while to list any.
      const it = listing({ closed, emptyLooks: 30 })
      const options = { ...it.options, open: openable(it) }
      for (const text of ["", "hi"])
        expect(
          await sendToOpenChat(claude, text, {
            ...options,
            chat: chat("Hiring"),
          })
        ).toEqual({ sent: true })
      expect(options.open).toHaveBeenCalledTimes(1)
      expect(it.clicks).toEqual(["Hiring"])
      expect(it.keys).toEqual(["cmd+v", "return"])
    }
  })

  it("clicks again when an app that just started missed the first one", async () => {
    const it = listing({ closed: "app" })
    it.app.onClick = (name: string) => {
      if (it.clicks.length === 2) it.app.open = name
    }
    const options = { ...it.options, open: openable(it), chat: chat("Hiring") }
    expect(await sendToOpenChat(claude, "hi", options)).toEqual({ sent: true })
    expect(it.clicks).toEqual(["Hiring", "Hiring"])
    expect(it.keys).toEqual(["cmd+v", "return"])
  })

  it("leaves a message unsent in whatever chat a closed app opens with", async () => {
    const it = mac([box()], { closed: "app" })
    const options = { ...it.options, open: openable(it) }
    expect(await sendToOpenChat(claude, "hi", options)).toEqual({
      sent: false,
      placed: true,
    })
    expect(it.keys).toEqual(["cmd+v"])
  })

  it("sends nothing when the app stays closed or the chat is gone from it", async () => {
    const go = async (it: ReturnType<typeof mac>, open: () => Promise<void>) =>
      sendToOpenChat(claude, "hi", { ...it.options, open, chat: chat("Gone") })
    const stuck = listing({ closed: "app" })
    expect(await go(stuck, async () => {})).toEqual(problem(/isn’t open/))
    const missing = () => Promise.reject(new Error("no app"))
    expect(await go(stuck, missing)).toEqual(problem(/could not be opened/))
    const other = listing({ closed: "app" })
    expect(await go(other, openable(other))).toEqual(problem(/isn’t in/))
    expect([stuck.keys, other.keys, other.clicks]).toEqual([[], [], []])
  })

  it("asks a silent app for its page once, waits, and lets it stop after", async () => {
    vi.useFakeTimers()
    try {
      // As ChatGPT does: nothing for a while after it is asked.
      const it = listing({ silent: true, slowPage: 10 })
      const read = readOpenChats(claude, it.service)
      await vi.advanceTimersByTimeAsync(5_000)
      expect((await read)?.chats).toHaveLength(2)
      expect(await sendTo(it, "Hiring")).toEqual({ sent: true })
      expect(it.described).toEqual([true])
      await vi.advanceTimersByTimeAsync(PAGE_HOLD_MS)
      expect(it.described).toEqual([false, true])
      const other = listing()
      await sendTo(other, "Hiring")
      expect(other.described).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it("keeps looking while an app is slow to describe its window", async () => {
    const it = listing({ emptyLooks: 5 })
    expect((await readOpenChats(claude, it.service))?.chats).toHaveLength(2)
  })

  it("says when an app lists its chats only once it is in view", async () => {
    vi.useFakeTimers()
    try {
      const it = listing({ silent: true, slowPage: 1000 })
      const read = readOpenChats(claude, it.service)
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await read).toMatchObject({ chats: [], hidden: true })
      expect(it.described).toEqual([true])
      // In view now, so it is asked afresh.
      it.app.slowPage = 3
      const again = readOpenChats(claude, it.service)
      await vi.advanceTimersByTimeAsync(5_000)
      expect((await again)?.chats).toHaveLength(2)
      expect(it.described).toEqual([true, false, true])
    } finally {
      vi.useRealTimers()
    }
  })

  it("lists chats without bringing the app forward or asking for anything", async () => {
    const it = listing()
    const called = vi.spyOn(it.service, "callTool")
    expect(await readOpenChats(claude, it.service)).toEqual({
      open: "Launch",
      chats: [chat("Launch"), chat("Hiring")],
      pictured: false,
    })
    expect(new Set(called.mock.calls.map(([name]) => name))).toEqual(
      new Set(["list_apps", "list_windows", "get_window_state"])
    )
    const off = mac([box()], { permission: false })
    expect(await readOpenChats(claude, off.service)).toBeNull()
  })
})

describe("the faces of listed chats", () => {
  it("cuts them from a picture of the window, only if that is allowed", async () => {
    const row = (index: number, name: string) => [
      {
        element_index: index,
        role: "AXButton",
        label: name,
        element_token: `s1:${index}`,
        frame: { x: 110, y: 100 + index * 80, w: 300, h: 80 },
      },
      {
        element_index: index + 1,
        parent_index: index,
        role: "AXStaticText",
        value: name,
        frame: { x: 190, y: 110 + index * 80, w: 90, h: 20 },
      },
    ]
    const call = vi.fn(async (name: string, _args: object) => ({
      content: [{ type: "image", data: "AAAA" }],
      structuredContent: {
        computer_list_apps: { apps: [{ pid: 42, launch_path: claude.id }] },
        computer_list_windows: {
          windows: [
            {
              pid: 42,
              window_id: 7,
              bounds: { x: 100, y: 50, width: 1000, height: 800 },
            },
          ],
        },
      }[name] ?? {
        elements: [
          ...row(1, "Scout"),
          ...row(3, "Twin"),
          ...row(5, "Twin"),
          ...row(7, "Plain"),
        ],
      },
    }))
    let screenRecording = true
    const computer = {
      status: async () => ({
        running: true,
        accessibility: true,
        screenRecording,
      }),
      prepareLiveCall: async () => ({
        createSession: async () => ({ call, close: () => {} }),
      }),
    } as unknown as ChatComputer
    const cut = vi.fn((_picture: Buffer, _window: object, areas: object[]) =>
      areas.map((_, index) =>
        index ? null : { src: "data:face", whole: true }
      )
    )
    expect(await readFaces(claude, computer, cut)).toEqual({
      Scout: { src: "data:face", whole: true },
    })
    // Two of one name can't be told apart later, so neither is asked for.
    expect(cut.mock.calls[0][2]).toHaveLength(2)
    call.mockClear()
    screenRecording = false
    expect(await readFaces(claude, computer, cut)).toEqual({})
    expect(call).not.toHaveBeenCalled()
  })
})

describe("saved faces", () => {
  const face = (letter: string, whole = true) => ({
    src: `data:image/png;base64,${letter}`,
    whole,
  })

  it("keep a whole one over one that is cut off, and ones out of view", () => {
    const before = { Ana: face("a"), Ben: face("b", false), Cy: face("c") }
    const seen = { Ana: face("x", false), Ben: face("y"), Di: face("z") }
    expect(mergeFaces(before, seen)).toEqual({
      ...{ Ana: face("a"), Ben: face("y") },
      ...{ Cy: face("c"), Di: face("z") },
    })
  })

  it("come back as they were, without anything that is no picture", () => {
    const faces = { Ana: face("a"), constructor: face("b", false) }
    const saved = JSON.parse(JSON.stringify(faces))
    expect(parseFaces(saved)).toEqual(faces)
    expect(
      parseFaces({
        Ana: face("a"),
        Ben: { src: "https://example.com/a.png", whole: true },
        Cy: null,
      })
    ).toEqual({ Ana: face("a") })
    expect(parseFaces([])).toBeNull()
    expect(parseFaces(null)).toBeNull()
  })
})

describe("waiting for Accessibility", () => {
  it("notices when it is turned on, after a restart if that is what it takes", async () => {
    const it = mac([box()], { permission: false, granted: true })
    const wait = vi.fn(async () => {})
    const on = accessibilityTurnedOn(it.service, { current: () => true, wait })
    expect(await on).toBe(true)
    expect(it.service.restart).toHaveBeenCalledTimes(1)
  })

  it("stops when nobody is waiting any more, and in the end", async () => {
    const it = mac([box()], { permission: false })
    const wait = vi.fn(async () => {})
    let asked = 0
    const current = () => ++asked < 3
    expect(await accessibilityTurnedOn(it.service, { current, wait })).toBe(
      false
    )
    expect(wait).toHaveBeenCalledTimes(3)
    expect(
      await accessibilityTurnedOn(it.service, { current: () => true, wait })
    ).toBe(false)
  })
})

describe("the clipboard helper", () => {
  // The helper is a Mac program, stood in for here by a shell script.
  it.skipIf(process.platform === "win32")(
    "gets the text on stdin and is let go by closing it",
    async () => {
      const dir = await mkdtemp(join(tmpdir(), "launcher-chat-"))
      try {
        const helper = join(dir, "helper")
        await writeFile(
          helper,
          `#!/bin/sh\necho "$@" > "${dir}/args"\nread line\necho "$line" > "${dir}/in"\necho '{"ready":true}'\ncat > /dev/null\necho done > "${dir}/end"\n`
        )
        await chmod(helper, 0o755)
        const release = await holdClipboard(helper, "secret\nline ✓")
        const read = (name: string) => readFile(join(dir, name), "utf8")
        expect(Buffer.from(await read("in"), "base64").toString()).toBe(
          "secret\nline ✓"
        )
        expect(await read("args")).toBe("hold-clipboard text\n")
        await expect(read("end")).rejects.toThrow()
        release()
        await vi.waitFor(async () => expect(await read("end")).toBe("done\n"))
        await expect(holdClipboard(join(dir, "no"), "x")).rejects.toThrow()
      } finally {
        await rm(dir, { recursive: true, force: true })
      }
    }
  )
})
