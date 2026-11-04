#!/usr/bin/env bun
/**
 * Composer stability across chat transitions (DITTO-1241).
 *
 * SIMULATOR_URL=http://127.0.0.1:4173 bun scripts/tests/simulator-composer-transitions.ts
 * COMPOSER_TRANSITIONS=send,new-chat-send,new-conversation,switch-thread,refetch,reset
 *   (`move` is opt-in: the simulator never marks a conversation start, so the
 *   "Move to new chat" divider it presses only exists against a real backend)
 * SIM_LATENCY=250   (ms per mocked API round trip; see simulatorLatency.ts)
 * COMPOSER_VIEWPORTS=desktop,mobile
 *
 * Every frame is sampled AFTER paint (rAF → MessageChannel task), so a frame
 * counted here is one the user could have seen. A MutationObserver on the
 * document records every removal/addition of a subtree that holds the
 * composer textarea. Per transition it reports:
 *   - hiddenFrames: painted frames with no visible composer textarea
 *   - skeletonFrames: painted frames showing the composer's loading skeleton
 *   - textareaIdentities: distinct textarea nodes seen (1 = stayed mounted)
 *   - removals / additions: composer-bearing subtree mutations
 *   - focus and draft before/after
 * A transition fails when the composer was not continuously mounted and
 * painted, or when it lost focus/draft where the transition must keep them.
 */
import { chromium, type Page } from "playwright"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:4173"
const SELECTED = (
  process.env.COMPOSER_TRANSITIONS ??
  "send,new-chat-send,new-conversation,switch-thread,refetch,reset"
)
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
const VIEWPORTS = (process.env.COMPOSER_VIEWPORTS ?? "desktop,mobile")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean)
const SIZES: Record<string, { width: number; height: number }> = {
  desktop: { width: 1440, height: 900 },
  mobile: { width: 390, height: 844 },
}
const COMPOSER = "textarea[data-testid='chat-composer-textarea']"
const LATENCY = process.env.SIM_LATENCY ?? "0"
// A deck shown for less than this before the previous one returns is a flash:
// too short to read or act on, long enough to see.
const FLASH_MS = 150

interface Frame {
  t: number
  id: number
  visible: boolean
  focused: boolean
  value: string | null
  skeleton: boolean
  disabled: boolean
  placeholder: string | null
  /** The composer shell's painted box, rounded to whole pixels. */
  box: string
  opacity: number
  /** data-v2-composer-layout: which deck the composer shows. */
  layout: string
}
interface Mutation {
  t: number
  kind: "removed" | "added"
  parent: string
}
interface Recording {
  frames: Frame[]
  mutations: Mutation[]
  pulse: unknown[]
}

declare global {
  interface Window {
    __composerProbe?: {
      start: () => void
      stop: () => Recording
    }
  }
}

async function installProbe(page: Page) {
  await page.evaluate((selector) => {
    const ids = new WeakMap<Element, number>()
    let next = 1
    let frames: Frame[] = []
    let mutations: Mutation[] = []
    let running = false
    let pulseSince = 0
    const idOf = (el: Element) => {
      if (!ids.has(el)) ids.set(el, next++)
      return ids.get(el)!
    }
    const describe = (node: Node) => {
      const el = node as Element
      if (!el.tagName) return node.nodeName
      const cls =
        typeof el.className === "string"
          ? el.className.split(/\s+/).filter(Boolean).slice(0, 3).join(".")
          : ""
      return `${el.tagName.toLowerCase()}${cls ? `.${cls}` : ""}`
    }
    const holdsComposer = (node: Node) =>
      node.nodeType === Node.ELEMENT_NODE &&
      ((node as Element).matches(selector) ||
        !!(node as Element).querySelector(selector))
    const sample = () => {
      const ta = document.querySelector<HTMLTextAreaElement>(selector)
      const rect = ta?.getBoundingClientRect()
      const visible =
        !!ta &&
        ta.isConnected &&
        !!rect &&
        rect.width > 0 &&
        rect.height > 0 &&
        ta.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })
      const skeleton = !!document.querySelector(
        ".primary-compose-shell > .animate-pulse"
      )
      const shell = document.querySelector(".primary-compose-shell")
      const shellRect = shell?.getBoundingClientRect()
      let opacity = 1
      for (let el: Element | null = ta ?? null; el; el = el.parentElement)
        opacity *= Number(getComputedStyle(el).opacity)
      frames.push({
        t: performance.now(),
        id: ta ? idOf(ta) : 0,
        visible,
        focused: !!ta && document.activeElement === ta,
        value: ta ? ta.value : null,
        skeleton,
        disabled:
          !!ta?.disabled || ta?.getAttribute("aria-disabled") === "true",
        placeholder: ta?.getAttribute("placeholder") ?? null,
        box: shellRect
          ? [shellRect.top, shellRect.height, shellRect.width]
              .map(Math.round)
              .join(",")
          : "none",
        opacity: Math.round(opacity * 100) / 100,
        layout:
          document
            .querySelector(".primary-compose-shell .composer-form-body")
            ?.getAttribute("data-v2-composer-layout") ?? "none",
      })
    }
    const channel = new MessageChannel()
    channel.port1.onmessage = sample
    const loop = () => {
      if (!running) return
      channel.port2.postMessage(0)
      requestAnimationFrame(loop)
    }
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of record.removedNodes)
          if (holdsComposer(node))
            mutations.push({
              t: performance.now(),
              kind: "removed",
              parent: describe(record.target),
            })
        for (const node of record.addedNodes)
          if (holdsComposer(node))
            mutations.push({
              t: performance.now(),
              kind: "added",
              parent: describe(record.target),
            })
      }
    })
    const pulse = () =>
      (
        window as unknown as {
          __SOLID_PULSE__?: {
            run: (cmd: string, args: unknown) => unknown
          }
        }
      ).__SOLID_PULSE__
    window.__composerProbe = {
      start() {
        frames = []
        mutations = []
        const events = pulse()?.run("events.list", { limit: 1 }) as
          | { events?: Array<{ seq: number }> }
          | undefined
        pulseSince = events?.events?.at(-1)?.seq ?? 0
        running = true
        observer.observe(document.body, { childList: true, subtree: true })
        // Seed one sample synchronously so the "before" state is recorded.
        sample()
        requestAnimationFrame(loop)
      },
      stop() {
        running = false
        observer.disconnect()
        const events = pulse()?.run("events.list", {
          since: pulseSince,
          kinds: "dom.detach,dom.reattach,focus.lost",
          limit: 50,
        }) as { events?: unknown[] } | undefined
        return { frames, mutations, pulse: events?.events ?? [] }
      },
    }
  }, COMPOSER)
}

async function freshPage(viewport: string) {
  const page = await context.newPage()
  await page.setViewportSize(SIZES[viewport])
  await page.goto(`${BASE}/?pulseFeatures=dom&simLatency=${LATENCY}`, {
    waitUntil: "load",
  })
  await page.locator("#main-content").waitFor({ timeout: 30_000 })
  await page.waitForFunction(() => !!window.__dittoSimulator, undefined, {
    timeout: 30_000,
  })
  await page.evaluate(() => window.__dittoSimulator?.clearComposerDrafts?.())
  await installProbe(page)
  return page
}

async function composerReady(page: Page, draft: string) {
  const textarea = page.locator(COMPOSER)
  await textarea.waitFor({ state: "visible", timeout: 30_000 })
  await textarea.fill("")
  await textarea.focus()
  if (draft) await textarea.pressSequentially(draft, { delay: 15 })
  // pulse polls activeElement every 200 ms; let it see the focus.
  await page.waitForTimeout(400)
}

async function record(
  page: Page,
  action: () => Promise<void>,
  settleMs: number
): Promise<Recording> {
  await page.evaluate(() => window.__composerProbe!.start())
  await action()
  await page.waitForTimeout(settleMs)
  return await page.evaluate(() => window.__composerProbe!.stop())
}

async function waitForIdleReply(page: Page) {
  // The stop button replaces send while a reply streams. A reply still
  // streaming after the timeout fails the transition rather than measuring it.
  await page.waitForFunction(
    () =>
      !document.querySelector(
        "[aria-label='Stop generation'], [aria-label='Stopping response']"
      ),
    undefined,
    { timeout: 20_000 }
  )
  await page.waitForTimeout(500)
}

// Two active simulator chats with ordinary transcripts (mockChatState.ts).
async function threadIds(_page: Page): Promise<string[]> {
  return ["sim-history-long", "sim-agent-message-origin"]
}

interface Expect {
  focusAfter: boolean
  draftAfter: string | null
}

interface Result {
  viewport: string
  transition: string
  frames: number
  hiddenFrames: number
  skeletonFrames: number
  textareaIdentities: number
  removals: number
  additions: number
  focusBefore: boolean
  focusAfter: boolean
  focusLostFrames: number
  draftBefore: string | null
  draftAfter: string | null
  pulse: number
  disabledFrames: number
  translucentFrames: number
  /** Distinct composer-shell boxes, in order of first appearance. */
  boxes: string[]
  placeholders: string[]
  /** Layout segments that appeared and reverted within FLASH_MS. */
  layoutFlashes: number
  layouts: string
  failures: string[]
}

function summarize(
  viewport: string,
  transition: string,
  rec: Recording,
  expect: Expect
): Result {
  const frames = rec.frames
  const first = frames[0]
  const last = frames.at(-1)
  const identities = new Set(frames.map((f) => f.id).filter((id) => id > 0))
  const hiddenFrames = frames.filter((f) => !f.visible).length
  const skeletonFrames = frames.filter((f) => f.skeleton).length
  const focusLostFrames = frames.filter((f) => !f.focused).length
  const disabledFrames = frames.filter((f) => f.disabled).length
  const translucentFrames = frames.filter((f) => f.opacity < 1).length
  const boxes = [...new Set(frames.map((f) => f.box))]
  const placeholders = [...new Set(frames.map((f) => f.placeholder ?? ""))]
  // Runs of one layout, in painted order: A B A with a short B is a flash.
  const runs: Array<{ layout: string; start: number; end: number }> = []
  for (const f of frames) {
    const run = runs.at(-1)
    if (run && run.layout === f.layout) run.end = f.t
    else runs.push({ layout: f.layout, start: f.t, end: f.t })
  }
  let layoutFlashes = 0
  for (let i = 1; i + 1 < runs.length; i++) {
    const next = runs[i + 1]
    if (
      runs[i - 1].layout === next.layout &&
      next.start - runs[i].start < FLASH_MS
    )
      layoutFlashes += 1
  }
  const layouts = runs
    .map((r) => `${r.layout}:${Math.round(r.end - r.start)}`)
    .join(">")
  const removals = rec.mutations.filter((m) => m.kind === "removed").length
  const additions = rec.mutations.filter((m) => m.kind === "added").length
  const failures: string[] = []
  if (frames.length < 10)
    failures.push(`coverage: only ${frames.length} frames`)
  if (!first?.visible) failures.push("precondition: composer not visible")
  if (expect.focusAfter && !first?.focused)
    failures.push("precondition: composer not focused")
  if (hiddenFrames > 0)
    failures.push(`flash: ${hiddenFrames} painted frame(s) without a composer`)
  if (skeletonFrames > 0)
    failures.push(`flash: ${skeletonFrames} painted skeleton frame(s)`)
  if (identities.size !== 1)
    failures.push(`remount: ${identities.size} textarea identities`)
  if (removals > 0) failures.push(`remount: ${removals} composer removal(s)`)
  if (layoutFlashes > 0)
    failures.push(
      `flash: composer deck flipped and reverted ${layoutFlashes} time(s) (${layouts})`
    )
  if (expect.focusAfter && focusLostFrames > 0)
    failures.push(`focus: lost on ${focusLostFrames} frame(s)`)
  if (expect.draftAfter !== null && last?.value !== expect.draftAfter)
    failures.push(
      `draft: expected ${JSON.stringify(expect.draftAfter)}, got ${JSON.stringify(last?.value)}`
    )
  return {
    viewport,
    transition,
    frames: frames.length,
    hiddenFrames,
    skeletonFrames,
    textareaIdentities: identities.size,
    removals,
    additions,
    focusBefore: !!first?.focused,
    focusAfter: !!last?.focused,
    focusLostFrames,
    draftBefore: first?.value ?? null,
    draftAfter: last?.value ?? null,
    pulse: rec.pulse.length,
    disabledFrames,
    translucentFrames,
    boxes,
    placeholders,
    layoutFlashes,
    layouts,
    failures,
  }
}

type Transition = (
  page: Page,
  viewport: string
) => Promise<{ rec: Recording; expect: Expect } | null>

const transitions: Record<string, Transition> = {
  // Send in an existing chat: the composer clears and keeps focus.
  async send(page) {
    await page.evaluate(() => window.__dittoSimulator!.openMainThread())
    await composerReady(page, "probe send in chat")
    // Long enough to cover the reply finishing and its buffer collapsing.
    const rec = await record(page, () => page.keyboard.press("Enter"), 4_500)
    return { rec, expect: { focusAfter: true, draftAfter: "" } }
  },
  // First send from New chat: the chat is created and opened under the
  // composer the user just typed into.
  async "new-chat-send"(page) {
    await page.evaluate(() => window.__dittoSimulator!.openNewChat())
    await composerReady(page, "probe first message")
    const rec = await record(page, () => page.keyboard.press("Enter"), 4_500)
    return { rec, expect: { focusAfter: true, draftAfter: "" } }
  },
  // Switch from one chat to another.
  async "switch-thread"(page, viewport) {
    // The phone's chat list lives in the closed app menu.
    if (viewport !== "desktop") return null
    const ids = await threadIds(page)
    await page.evaluate((id) => window.__dittoSimulator!.openThread(id), ids[0])
    await composerReady(page, "probe draft in first chat")
    const rec = await record(
      page,
      () =>
        page.evaluate((id) => window.__dittoSimulator!.openThread(id), ids[1]),
      2_000
    )
    return { rec, expect: { focusAfter: false, draftAfter: null } }
  },
  // Start a new conversation from an open chat. Drafts are per chat, so the
  // new chat's composer is empty; it must not unmount or flash.
  async "new-conversation"(page, viewport) {
    // On a phone New chat is the directory and hides the composer by design.
    if (viewport !== "desktop") return null
    const ids = await threadIds(page)
    await page.evaluate((id) => window.__dittoSimulator!.openThread(id), ids[0])
    await composerReady(page, "probe thread draft")
    const rec = await record(
      page,
      () => page.evaluate(() => window.__dittoSimulator!.openNewChat()),
      2_000
    )
    return { rec, expect: { focusAfter: false, draftAfter: "" } }
  },
  // Move the latest conversation into a chat of its own.
  async move(page) {
    await page.evaluate(() => window.__dittoSimulator!.openMainThread())
    await composerReady(page, "probe conversation to move")
    await page.keyboard.press("Enter")
    await waitForIdleReply(page)
    const button = page.getByTestId("conversation-start-move").last()
    await button.waitFor({ state: "visible", timeout: 15_000 })
    await button.scrollIntoViewIfNeeded()
    await composerReady(page, "probe draft during move")
    const rec = await record(
      page,
      // Dispatch the press without moving focus off the composer, so the
      // focus column measures the move rather than the click.
      () => button.dispatchEvent("click"),
      3_500
    )
    return { rec, expect: { focusAfter: false, draftAfter: null } }
  },
  // Background refetch of every active query while typing.
  async refetch(page) {
    await page.evaluate(() => window.__dittoSimulator!.openMainThread())
    await composerReady(page, "probe draft during refetch")
    const rec = await record(
      page,
      () =>
        page.evaluate(async () => {
          const sim = window.__dittoSimulator!
          await Promise.all([
            sim.refetchConversations(),
            sim.refetchChatSidebar(),
            sim.refetchAccount?.(),
          ])
        }),
      1_500
    )
    return {
      rec,
      expect: { focusAfter: true, draftAfter: "probe draft during refetch" },
    }
  },
  // Cache reset of the open chat's conversation.
  async reset(page) {
    await page.evaluate(() => window.__dittoSimulator!.openMainThread())
    await composerReady(page, "probe draft during reset")
    const rec = await record(
      page,
      () => page.evaluate(() => window.__dittoSimulator!.resetConversations()),
      2_000
    )
    return {
      rec,
      expect: { focusAfter: true, draftAfter: "probe draft during reset" },
    }
  },
}

const browser = await chromium.launch()
const context = await browser.newContext()
const results: Result[] = []
let errors = 0
let skipped = 0
for (const viewport of VIEWPORTS) {
  for (const name of SELECTED) {
    const run = transitions[name]
    if (!run) throw new Error(`Unknown transition ${name}`)
    const page = await freshPage(viewport)
    try {
      const outcome = await run(page, viewport)
      if (!outcome) {
        skipped += 1
        continue
      }
      const result = summarize(viewport, name, outcome.rec, outcome.expect)
      results.push(result)
      if (result.failures.length) {
        await page.screenshot({
          path: `${process.env.TMPDIR ?? "/tmp"}/composer-${viewport}-${name}.png`,
        })
        if (process.env.COMPOSER_VERBOSE)
          console.error(JSON.stringify(outcome.rec.mutations))
      }
    } catch (error) {
      errors += 1
      console.error(`${viewport}/${name}: ${(error as Error).message}`)
      await page
        .screenshot({
          path: `${process.env.TMPDIR ?? "/tmp"}/composer-${viewport}-${name}-error.png`,
        })
        .catch(() => {})
    } finally {
      await page.close()
    }
  }
}
await browser.close()

console.log(
  "viewport\ttransition\tframes\thidden\tskeleton\tids\tremoved\tadded\tfocus(b→a)\tfocusLost\tdraft(b→a)\tpulse\tdisabled\ttranslucent\tboxes\tdeckFlashes\tplaceholders\tverdict"
)
for (const r of results) {
  console.log(
    [
      r.viewport,
      r.transition,
      r.frames,
      r.hiddenFrames,
      r.skeletonFrames,
      r.textareaIdentities,
      r.removals,
      r.additions,
      `${r.focusBefore}→${r.focusAfter}`,
      r.focusLostFrames,
      `${JSON.stringify(r.draftBefore)}→${JSON.stringify(r.draftAfter)}`,
      r.pulse,
      r.disabledFrames,
      r.translucentFrames,
      r.boxes.length,
      r.layoutFlashes,
      r.placeholders.join(" | "),
      r.failures.length ? `FAIL ${r.failures.join("; ")}` : "PASS",
    ].join("\t")
  )
}
const failed = results.filter((r) => r.failures.length).length
console.log(
  `inspected=${results.length} failed=${failed} errors=${errors} skipped=${skipped} expected=${VIEWPORTS.length * SELECTED.length}`
)
process.exit(failed || errors || results.length === 0 ? 1 : 0)
