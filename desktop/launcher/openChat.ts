/**
 * Sending what was typed in the bar into the conversation that is open in
 * another app, through Ditto's computer use driver.
 *
 * Return is pressed only after the message was read back from the box it went
 * in, and nothing is tried twice once it may have been sent.
 */
import { spawn } from "node:child_process"
import type { PickableBox } from "./boxPicker"
import {
  type ChatRow,
  findChat,
  isOpen,
  type ListedChat,
  readChats,
} from "./chatList"
import {
  attachedSince,
  attachments,
  describeField,
  type Field,
  type FieldDescription,
  findAgain,
  findKnown,
  type Frame,
  holds,
  holdsOnly,
  type KnownField,
  knownField,
  parseFrame,
  readFields,
  type Surroundings,
  surroundings,
  takesMessages,
} from "./messageField"
import type { LauncherApp } from "./model"
import { chatAppId } from "./openChatView"

/** After this the driver takes no more calls for this message. */
const LIMIT_MS = 30_000
/** An app gets this long to take in one picture. */
const PICTURE_MS = 10_000
/** A new chat has this long to open, even if the app has to start first. */
const START_MS = 15_000
/** After it was opened, a chat app has this long to show its chats. */
const OPEN_MS = 30_000
/** How long someone gets to turn a permission on. */
const PERMISSION_S = 180

export const LOOK = {
  include_screenshot: false,
  tree_format: "elements",
  // A web page nests far deeper than the driver looks unless told to.
  max_elements: 5000,
  max_depth: 100,
  timeout_ms: 4000,
}

export interface ToolResult {
  isError?: boolean
  structuredContent?: Record<string, unknown> | null
  content?: { type: string; data?: string }[]
}

export interface ComputerSession {
  call(name: string, args: Record<string, unknown>): Promise<ToolResult>
  close(): void
}

/** The part of ComputerService this needs. */
export interface ChatComputer {
  localPolicy?: { status(): { localStopped: boolean } }
  prepare(): Promise<void>
  status(): Promise<{
    running: boolean
    accessibility: boolean
    screenRecording: boolean
  }>
  restart(): Promise<unknown>
  /** Asks an app that shows no page to describe it, or lets it stop. */
  describePage(pid: number, on: boolean): Promise<boolean>
  prepareLiveCall(
    current: () => boolean,
    options?: { screen?: boolean }
  ): Promise<{ createSession(): Promise<ComputerSession> }>
}

export interface OpenChatOptions {
  /** A conversation from the app's own list, to open first. */
  chat?: ListedChat
  /** Opens a new chat with the message in it, in place of one that is there. */
  start?: () => Promise<void>
  /** Opens the app, for when it is closed or has no window. */
  open?: () => Promise<void>
  /** Pasted after the message, one at a time. */
  pictures?: readonly Uint8Array[]
  computer: () => ChatComputer
  /**
   * Which box takes messages: its index, null when none clearly does, or
   * undefined when nobody could be asked.
   */
  pickField: (
    app: string,
    fields: FieldDescription[]
  ) => Promise<number | null | undefined>
  /** Has the person choose, by pointing at a box in the app itself. */
  pickBox: (over: Frame, boxes: PickableBox[]) => Promise<number | null>
  known: Record<string, KnownField>
  remember: (app: string, field: KnownField | null) => void
  /** Puts this on the clipboard until the returned function is called. */
  holdClipboard: (content: string | Uint8Array) => Promise<() => void>
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

export type OpenChatOutcome =
  | { sent: true }
  /** In the box that was chosen, for the person to send. */
  | {
      sent: false
      placed: true
      problem?: undefined
      needsPermission?: undefined
    }
  | { sent: false; placed?: undefined; problem: string; needsPermission?: true }

/** ChatGPT describes its page this long after it is asked, at the latest. */
const PAGE_MS = 6_000
/** It then stays described this long after its last use. */
export const PAGE_HOLD_MS = 60_000
/** Which apps describe their page for Ditto now, and when each is let go. */
const described = new WeakMap<
  ChatComputer,
  Map<number, { asked: number; timer: ReturnType<typeof setTimeout> }>
>()

/**
 * Some apps show only their window frame until they are asked for the page.
 * Chromium does that two seconds after the last time it was asked, only while
 * the window can be seen, and drops it as soon as it is told to stop. So
 * nobody turns it off right after a look. It is still turned off in the end:
 * it can change how the app's windows move.
 */
function pageOnDemand(computer: ChatComputer, pid: number) {
  const held = described.get(computer) ?? new Map()
  described.set(computer, held)
  const hold = (asked: number) => {
    clearTimeout(held.get(pid)?.timer)
    const timer = setTimeout(() => {
      held.delete(pid)
      void computer.describePage(pid, false)
    }, PAGE_HOLD_MS)
    timer.unref?.()
    held.set(pid, { asked, timer })
  }
  let waited = false
  return {
    /** True the first time that the page is not there, and worth a wait. */
    async need(elements: unknown) {
      // A look that failed says nothing about the page.
      if (waited || !Array.isArray(elements)) return false
      if (
        elements.length > 40 ||
        elements.some((row) => row?.role === "AXWebArea")
      )
        return false
      waited = true
      const asked = held.get(pid)?.asked
      // Asked long enough ago to be there by now, if the window was in view
      // then. It may be now, so ask afresh.
      const late = asked !== undefined && Date.now() - asked >= PAGE_MS
      if (late) await computer.describePage(pid, false)
      if (late || asked === undefined) {
        hold(Date.now())
        await computer.describePage(pid, true)
      }
      return true
    },
    waited: () => waited,
    done() {
      const last = held.get(pid)
      if (last) hold(last.asked)
    },
  }
}

/** One look at a window. */
interface Look {
  elements: unknown
  fields: Field[]
  /** False when the driver ran out of time or room before the end. */
  complete: boolean
}

/** A reason to stop that is written for the person. */
export class Problem extends Error {
  constructor(
    text: string,
    readonly needsPermission = false
  ) {
    super(text)
  }
}

/** Documented to open a new chat with the message filled in, never sent. */
export const newClaudeChat = (text: string) =>
  `claude://claude.ai/new${text ? `?q=${encodeURIComponent(text)}` : ""}`

/**
 * A small Mac helper holds the clipboard and gives back what was on it when
 * its input closes, so it is returned even if Ditto quits.
 */
export function holdClipboard(
  helper: string,
  content: string | Uint8Array
): Promise<() => void> {
  return new Promise((resolve, reject) => {
    const kind = typeof content === "string" ? "text" : "picture"
    const child = spawn(helper, ["hold-clipboard", kind], {
      stdio: ["pipe", "pipe", "ignore"],
    })
    const failed = () => {
      clearTimeout(timer)
      child.stdin.destroy()
      reject(new Error("Could not use the clipboard."))
    }
    const timer = setTimeout(failed, 5_000)
    child.stdin.on("error", () => {})
    child.once("error", failed)
    child.once("close", failed)
    child.stdout.once("data", () => {
      clearTimeout(timer)
      resolve(() => child.stdin.end())
    })
    child.stdin.write(
      `${Buffer.from(content as Uint8Array).toString("base64")}\n`
    )
  })
}

export async function requirePermission(
  options: Pick<OpenChatOptions, "computer">
) {
  const computer = options.computer()
  if (computer.localPolicy?.status().localStopped)
    throw new Problem("Computer use is stopped on this Mac. Resume it first.")
  const { running } = await computer.status()
  await computer.prepare()
  if ((await computer.status()).accessibility) return computer
  // A running helper may hear about a new permission only once it restarts.
  if (running) {
    await computer.restart()
    if ((await computer.status()).accessibility) return computer
  }
  throw new Problem("Turn on Ditto Computer Use in Accessibility", true)
}

/** Resolves true once Ditto Computer Use may control apps, or false in the end. */
export async function accessibilityTurnedOn(
  computer: ChatComputer,
  {
    current,
    wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  }: { current: () => boolean; wait?: (ms: number) => Promise<void> }
): Promise<boolean> {
  for (let second = 1; second <= PERMISSION_S; second++) {
    await wait(1_000)
    if (!current()) return false
    try {
      if (second % 5 === 0) await computer.restart()
      if ((await computer.status()).accessibility) return current()
    } catch {
      // The helper may be between two starts.
    }
  }
  return false
}

/** With no text, it only goes to the chat. */
export async function sendToOpenChat(
  app: LauncherApp,
  text: string,
  options: OpenChatOptions
): Promise<OpenChatOutcome> {
  const appId = chatAppId(app)
  if (!appId) return { sent: false, problem: `${app.name} can’t be used here.` }
  const now = options.now ?? Date.now
  const wait =
    options.wait ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  const pictures = options.pictures ?? []
  const limit =
    LIMIT_MS + pictures.length * PICTURE_MS + (options.start ? START_MS : 0)
  let deadline = now() + limit
  const unsure = `It’s in ${app.name}, but may not have sent. Check there first.`
  const unsent = `Check ${app.name}: your message may be in it, but wasn’t sent.`
  const lost = `That didn’t reach ${app.name}. Try again.`

  let session: ComputerSession | undefined
  /** How far it got, for what to say when a call fails part way. */
  let stage: "before" | "written" | "sent" = "before"
  let page: ReturnType<typeof pageOnDemand> | undefined
  try {
    const computer = await requirePermission(options)
    // It reads the window's text and never a picture of it, so this needs no
    // Screen Recording.
    const live = await computer.prepareLiveCall(() => now() < deadline, {
      screen: false,
    })
    const active = await live.createSession()
    session = active

    const call = async (tool: string, args: Record<string, unknown>) => {
      const result = await active.call(`computer_${tool}`, args)
      if (result.structuredContent?.decision === "refused_locally")
        throw new Problem(`Ditto isn’t allowed to use ${app.name} on this Mac.`)
      return result
    }

    const { start } = options
    let pid = await findProcess(call, app)
    let window = pid ? await findWindow(call, pid) : null
    if (start) {
      // The new chat is known by its message, so no other box may have it.
      const { structuredContent: old } = window
        ? await call("get_window_state", { pid, window_id: window.id, ...LOOK })
        : {}
      if (
        window &&
        readFields(old?.elements, window.frame).some((row) =>
          holdsOnly(row, text)
        )
      )
        throw new Problem(
          `This is already in the chat open in ${app.name}. Pick that chat to finish it.`
        )
      window = null
      await start()
      stage = "written"
      const end = now() + START_MS
      while (!window && now() < end) {
        pid = await findProcess(call, app)
        window = pid ? await findWindow(call, pid) : null
        if (!window) await wait(300)
      }
    }
    const { chat } = options
    /** It was closed, so which conversation it opens with is a surprise. */
    let opened = false
    if (!window && !start && options.open) {
      deadline += OPEN_MS
      try {
        await options.open()
      } catch {
        throw new Problem(`${app.name} could not be opened.`)
      }
      opened = true
      // The first window can be a splash screen, and its page is empty at
      // first, so each look starts from the window that is there by then.
      const end = now() + OPEN_MS
      for (let ready = false; !ready && now() < end; ) {
        await wait(300)
        pid = await findProcess(call, app)
        window = pid ? await findWindow(call, pid) : null
        if (!pid || !window) continue
        page ??= pageOnDemand(computer, pid)
        // A splash screen can be gone before it was looked at.
        const state = await call("get_window_state", {
          ...{ pid, window_id: window.id },
          ...LOOK,
        }).then(
          ({ structuredContent }) => structuredContent,
          (error: unknown) => {
            if (error instanceof Problem) throw error
          }
        )
        ready = chat
          ? !!findChat(readChats(state?.elements, window.frame), chat)
          : readFields(state?.elements, window.frame).length > 0
        if (!ready) await page.need(state?.elements)
      }
    }
    if (!pid) throw new Problem(`${app.name} isn’t open. Open it first.`)
    page ??= pageOnDemand(computer, pid)
    if (!window) throw new Problem(`No window is open in ${app.name}.`)
    const { frame } = window
    const target = { pid, window_id: window.id }

    const look = async (): Promise<Look | null> => {
      const result = await call("get_window_state", {
        ...target,
        ...LOOK,
      })
      const state = result.structuredContent
      return result.isError || !state
        ? null
        : {
            elements: state.elements,
            fields: readFields(state.elements, frame),
            complete:
              state.truncated !== true &&
              // `elements_complete` is no help: it is false for every web page,
              // even when each element was returned.
              state.returned_element_count === state.total_element_count,
          }
    }
    /** Looks until `check` finds what it wants. */
    const lookFor = async <T>(
      ms: number,
      check: (fields: Field[], complete: boolean, look: Look) => T | null
    ): Promise<T | null> => {
      let end = now() + ms
      for (;;) {
        const seen = await look()
        if (seen && !seen.fields.length && (await page?.need(seen.elements)))
          end = Math.max(end, now() + PAGE_MS)
        const found = seen && check(seen.fields, seen.complete, seen)
        if (found) return found
        if (now() >= end) return null
        await wait(150)
      }
    }

    // It has to be in front for its web page to take keys.
    await call("bring_to_front", target)
    if (chat) {
      const list = (seen: Look) => readChats(seen.elements, frame)
      const at = await lookFor(4_000, (_fields, _complete, seen) => {
        const listed = list(seen)
        const row = findChat(listed, chat)
        return row ? { row, open: isOpen(listed, chat) } : null
      })
      if (!at) throw new Problem(`“${chat.name}” isn’t in ${app.name}’s list.`)
      let row: ChatRow | null = at.open ? null : at.row
      // An app that has just started can show a row before it takes a click.
      for (let clicks = opened ? 3 : 1; row; clicks--) {
        await call("click", { ...target, element_token: row.token })
        // Nothing is written until the app itself says that it is open.
        let again: ChatRow | undefined
        const there = await lookFor(6_000, (_fields, _complete, seen) => {
          const listed = list(seen)
          again = findChat(listed, chat)
          return listed.open === chat.name ? true : null
        })
        if (there) break
        if (clicks > 1 && again) row = again
        else
          throw new Problem(
            `Couldn’t open “${chat.name}”.${text ? " Nothing was sent." : ""}`
          )
      }
    }
    if (!text) return { sent: true }
    const press = (to: Field, key: string, modifiers: string[]) =>
      call("press_key", {
        ...target,
        element_token: to.token,
        key,
        modifiers,
        delivery_mode: "foreground",
      })

    /** Puts the message in the box of the chat that is open. */
    const write = async () => {
      // An app describes its page only once it is asked, so the first looks can
      // come back empty.
      let partial: Field[] = []
      let before = ""
      const places = (found: Field[]) =>
        JSON.stringify(found.map(({ role, label, at }) => [role, label, at]))
      let title: Frame | undefined
      const fields = await lookFor(4_000, (found, complete, view) => {
        if (chat) title = readChats(view.elements, frame).title
        if (!complete) partial = found
        // A page that is still loading can be missing a box, so it has to look
        // the same twice.
        const same = complete && found.length > 0 && places(found) === before
        before = complete ? places(found) : ""
        return same ? found : null
      })
      if (!fields && !partial.length)
        throw new Problem(`No conversation is open in ${app.name} right now.`)
      const seen = fields ?? partial
      // With part of the window missing, a better box could be too. Only one
      // that is known from before will do without asking.
      let field = fields
        ? ((title && boxUnder(title, fields, frame)) ??
          (await chooseField(appId, fields, options)))
        : findKnown(partial, options.known[appId])
      let chosen = false
      if (!field) {
        deadline = Infinity
        const index = await options.pickBox(
          frame,
          seen.map(({ at, name }) => ({
            name: name || app.name,
            frame: {
              x: frame.x + at.x * frame.w,
              y: frame.y + at.y * frame.h,
              w: at.w * frame.w,
              h: at.h * frame.h,
            },
          }))
        )
        deadline = now() + limit
        field = index === null ? null : (seen[index] ?? null)
        if (!field) throw new Problem("Not sent. Press Enter to try again.")
        chosen = true
        await call("bring_to_front", target)
      }
      // Someone's half-written message is never sent along, or replaced. This
      // same message is what an earlier try left there.
      const drafted = (at: Field) => at.value && !holdsOnly(at, text)
      if (drafted(field))
        throw new Problem("That conversation already has an unsent draft")

      // Asking can take a moment, and the driver wants a fresh look anyway.
      const box = await lookFor(1_000, (found) => findAgain(found, field))
      if (!box) throw new Problem(lost)
      if (drafted(box))
        throw new Problem("That conversation already has an unsent draft")
      if (box.value) return { box, filled: box, field, chosen, resumed: true }
      const release = await options.holdClipboard(text)
      let filled: Field | null
      try {
        stage = "written"
        const result = await press(box, "v", ["cmd"])
        filled = await lookFor(2_500, (found) => {
          const again = findAgain(found, box)
          return again && holds(again, text) ? again : null
        })
        if (!filled) {
          // This box may be the wrong one, so the next try looks afresh.
          options.remember(appId, null)
          const empty = (await look())?.fields.every((row) => !holds(row, text))
          throw new Problem(result.isError && empty ? lost : unsent)
        }
      } finally {
        release()
      }
      return { box, filled, field, chosen, resumed: false }
    }

    /** The box of the new chat is the one that has just this message in it. */
    const started = async () => {
      const box = await lookFor(START_MS, (found) => {
        const same = found.filter((row) => holdsOnly(row, text))
        return same.length === 1 ? same[0] : null
      })
      if (!box) throw new Problem(unsent)
      return { box, filled: box, field: null, chosen: false, resumed: false }
    }

    const written = start ? await started() : await write()
    const { box, field, chosen, resumed } = written
    let { filled } = written
    /** The box, once what is around it stops changing. */
    const settled = (ms: number, since?: Surroundings) => {
      let last: string | null = null
      return lookFor(ms, (found, complete, view) => {
        const again = complete ? findAgain(found, box) : null
        if (!again || !holds(again, text)) return null
        const around = surroundings(view.elements, frame, again)
        const same = around.near.join("\n") === last
        last = around.near.join("\n")
        return same &&
          !around.loading &&
          (!since || attachedSince(since, around))
          ? { again, around }
          : null
      })
    }
    for (let next = 0; next < pictures.length; next++) {
      const before = await settled(2_500)
      if (!before) throw new Problem(unsent)
      filled = before.again
      // An earlier try can have left some of the pictures there too.
      if (resumed && next < attachments(before.around)) continue
      const giveBack = await options.holdClipboard(pictures[next])
      try {
        await press(before.again, "v", ["cmd"])
        const after = await settled(PICTURE_MS, before.around)
        if (!after)
          throw new Problem(
            `Your message is in ${app.name}, but the picture may not be. Nothing was sent.`
          )
        filled = after.again
      } finally {
        giveBack()
      }
    }
    // Someone who had to choose, or who could not know which conversation the
    // app would open with, sees it land and sends it themselves.
    if (chosen || (opened && !chat)) return { sent: false, placed: true }
    if (field) options.remember(appId, knownField(field))

    stage = "sent"
    await press(filled, "return", [])
    const gone = await lookFor(4_000, (found, complete) =>
      found.length &&
      (complete || findAgain(found, box)) &&
      !found.some((row) => holds(row, text))
        ? true
        : null
    )
    return gone ? { sent: true } : { sent: false, problem: unsure }
  } catch (error) {
    if (error instanceof Problem)
      return {
        sent: false,
        problem: error.message,
        ...(error.needsPermission ? { needsPermission: true } : {}),
      }
    return {
      sent: false,
      problem: { before: lost, written: unsent, sent: unsure }[stage],
    }
  } finally {
    page?.done()
    session?.close()
  }
}

export interface Face {
  src: string
  /** Not just its color. */
  whole: boolean
}

/** An app's saved pictures are at most this many, and this long each. */
const MAX_FACES = 120
const MAX_FACE_LENGTH = 40_000

/**
 * Newer pictures on top of the ones from before. One that scrolls half out of
 * view doesn't replace a whole one.
 */
export function mergeFaces(
  before: Record<string, Face>,
  seen: Record<string, Face>
): Record<string, Face> {
  const kept = Object.entries(before).filter(
    ([name, { whole }]) =>
      !Object.hasOwn(seen, name) || (whole && !seen[name].whole)
  )
  const keptNames = new Set(kept.map(([name]) => name))
  const fresh = Object.entries(seen).filter(([name]) => !keptNames.has(name))
  return Object.fromEntries([...fresh, ...kept].slice(0, MAX_FACES))
}

/** Saved pictures, as they were. */
export function parseFaces(saved: unknown): Record<string, Face> | null {
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return null
  return Object.fromEntries(
    Object.entries(saved).flatMap(([name, row]): [string, Face][] => {
      const { src, whole } = (row ?? {}) as Partial<Record<keyof Face, unknown>>
      return typeof src === "string" &&
        src.length <= MAX_FACE_LENGTH &&
        /^data:image\/png;base64,[\w+/=]+$/.test(src)
        ? [[name, { src, whole: whole === true }]]
        : []
    })
  )
}

/**
 * Pictures of the chats the app lists, by name. It takes a picture of the
 * window, so it does nothing unless Screen Recording is already on, and it
 * never asks for that. A name that two chats share gets none.
 */
export async function readFaces(
  app: LauncherApp,
  computer: ChatComputer,
  cut: (picture: Buffer, window: Frame, areas: Frame[]) => (Face | null)[]
): Promise<Record<string, Face>> {
  let session: ComputerSession | undefined
  try {
    if (computer.localPolicy?.status().localStopped) return {}
    if (!(await computer.status()).screenRecording) return {}
    const live = await computer.prepareLiveCall(() => true)
    const active = await live.createSession()
    session = active
    const call: Call = (tool, args) => active.call(`computer_${tool}`, args)
    const pid = await findProcess(call, app)
    const window = pid ? await findWindow(call, pid) : null
    if (!pid || !window) return {}
    const { content, structuredContent: state } = await call(
      "get_window_state",
      {
        ...LOOK,
        include_screenshot: true,
        max_image_dimension: 0,
        // A message sent meanwhile waits for this.
        capture_timeout_ms: 3000,
        pid,
        window_id: window.id,
      }
    )
    const picture = content?.find((part) => part.type === "image")?.data
    if (!picture) return {}
    const { rows } = readChats(state?.elements, window.frame)
    const pictured = rows.flatMap(({ name, face }) =>
      face && rows.filter((row) => row.name === name).length === 1
        ? [{ name, face }]
        : []
    )
    const faces = cut(
      Buffer.from(picture, "base64"),
      window.frame,
      pictured.map(({ face }) => face)
    )
    return Object.fromEntries(
      pictured.flatMap(({ name }, index) => {
        const face = faces[index]
        return face ? [[name, face]] : []
      })
    )
  } catch {
    return {}
  } finally {
    session?.close()
  }
}

/**
 * What the app's window lists right now, without bringing it forward or asking
 * for anything. Null when it can't be read.
 */
export async function readOpenChats(
  app: LauncherApp,
  computer: ChatComputer
): Promise<{
  open: string
  chats: ListedChat[]
  pictured: boolean
  /** It lists its chats only once its window was in view. */
  hidden?: true
} | null> {
  if (computer.localPolicy?.status().localStopped) return null
  let session: ComputerSession | undefined
  let page: ReturnType<typeof pageOnDemand> | undefined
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
    page = pageOnDemand(computer, pid)
    // The first looks can come back empty while the app starts describing
    // itself. On another Space that took more than three.
    for (let looks = 6; looks > 0; looks--) {
      // One look can fail and the next one work.
      const state = await call("get_window_state", {
        ...LOOK,
        pid,
        window_id: window.id,
      }).then(
        ({ structuredContent }) => structuredContent,
        () => undefined
      )
      const { open, rows } = readChats(state?.elements, window.frame)
      if (open || rows.length)
        return {
          open,
          chats: rows.map(({ token: _token, face: _face, ...row }) => row),
          pictured: rows.some(({ face }) => face),
        }
      if (await page.need(state?.elements)) looks = PAGE_MS / 300
      await new Promise((resolve) => setTimeout(resolve, 300))
    }
    return page.waited()
      ? { open: "", chats: [], pictured: false, hidden: true }
      : null
  } catch {
    return null
  } finally {
    page?.done()
    session?.close()
  }
}

export type Call = (
  tool: string,
  args: Record<string, unknown>
) => Promise<ToolResult>

const rows = (value: unknown) =>
  (Array.isArray(value) ? value : []) as Record<string, unknown>[]

export async function findProcess(call: Call, app: LauncherApp) {
  const listed = rows((await call("list_apps", {})).structuredContent?.apps)
  const running = listed.filter((row) => Number(row.pid) > 0)
  const found =
    running.find((row) => row.launch_path === app.id) ??
    running.find((row) => row.name === app.name)
  return found ? Number(found.pid) : null
}

/** Whether the person is in the app now. */
export async function isInFront(call: Call, pid: number) {
  return rows((await call("list_apps", {})).structuredContent?.apps).some(
    (row) =>
      Number(row.pid) === pid &&
      [row.active, row.is_active, row.frontmost].includes(true)
  )
}

/** The app's front window: the one the person last had open. */
export async function findWindow(call: Call, pid: number) {
  for (const onScreen of [true, false]) {
    const result = await call("list_windows", { pid, on_screen_only: onScreen })
    const windows = rows(result.structuredContent?.windows).flatMap((row) => {
      const frame = parseFrame(row.bounds)
      const id = Number(row.window_id)
      return Number(row.pid) === pid &&
        Number.isInteger(id) &&
        frame &&
        frame.w >= 240 &&
        frame.h >= 200 &&
        Number(row.layer ?? 0) === 0 &&
        // Set only on a popup or a screen sharing marker.
        !row.kind
        ? [{ id, frame, z: Number(row.z_index ?? 0) || 0 }]
        : []
    })
    // The sort is stable, so without an order the driver's own is kept.
    const [front] = windows.sort((a, b) => b.z - a.z)
    if (front) return front
  }
  return null
}

/**
 * The box of the chat that was picked by name, and not the one of a thread that
 * is open beside it. The chat's title is above its own box.
 */
function boxUnder(title: Frame, fields: Field[], window: Frame): Field | null {
  const x = (title.x - window.x) / window.w
  const under = fields
    .filter(takesMessages)
    .filter(({ at }) => at.x - 0.05 <= x && x <= at.x + at.w)
  return under.length === 1 ? under[0] : null
}

async function chooseField(
  appId: string,
  fields: Field[],
  options: OpenChatOptions
): Promise<Field | null> {
  if (fields.length === 1) return fields[0]
  // A conversation and a thread beside it: only the person knows which.
  const writable = fields.filter(takesMessages)
  if (writable.length > 1) return null
  const known = findKnown(fields, options.known[appId])
  if (known) return known
  const picked = await options.pickField(appId, fields.map(describeField))
  if (picked === null) return null
  if (picked !== undefined) return fields[picked] ?? null
  // Nobody to ask: only an obvious one will do.
  const areas = fields.filter((field) => field.role === "AXTextArea")
  return areas.length === 1 ? areas[0] : null
}
