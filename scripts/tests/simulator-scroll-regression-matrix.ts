#!/usr/bin/env bun
/**
 * Unified Chat Scroll Regression Matrix (DITTO-3698 / DITTO-3699 / DITTO-3700).
 *
 * Single executable Playwright suite covering:
 *   - 4 positive controls (PC1-PC4) proving the detector catches real jumps,
 *     scrollIntoView moves, DOM detach/reattach + focus loss, and connector resets
 *   - Wave 1: 250-msg typing/streaming, new-chat lift, tool toggles, error/drop/slow,
 *     feedback/automation cards, history release (-18px), idle/refetch storms,
 *     switches/resizes/modals, mobile keyboard, connector surface, temporary chat,
 *     4x/6x CPU throttling + slow network, tab visibility/blur/focus
 *   - Wave 2: error no-click, offscreen dropdown Escape, card resetQueries,
 *     connector mid-history reset & modal inert, composer overflow + dictation,
 *     steered mid-stream send, mid-history modal & mobile KB, approval/activity/usage
 *   - Wave 3: populated GroupChatSurface (cold open, same-count switch, cached reopen,
 *     streaming, diff-count switch, send), standing approval radio keys, empty thread
 *   - Wave 4: AutomationApprovalCard Edit->Cancel (mid-history & near-top),
 *     FeedbackApprovalCard pending draft Review/Send, ChatSearchMedia reveal from
 *     bottom & mid-history, MessageActions inline Edit/Cancel
 *   - Wave 5: near-top shrink clamp (W5-1), typing while below-fold card collapses
 *     (W5-2), real streaming sim:tools while typing (W5-3)
 *   - Optional two-build PWA Service Worker update check (--pwa-a / --pwa-b)
 *
 * Usage:
 *   SIMULATOR_URL=http://127.0.0.1:3001/ bun scripts/tests/simulator-scroll-regression-matrix.ts
 *   bun scripts/tests/simulator-scroll-regression-matrix.ts --url http://127.0.0.1:3001/ \
 *     --engines chromium,webkit --concurrency 3 --strict --json /tmp/matrix.json
 */
import { spawn } from "node:child_process"
import { createHash } from "node:crypto"
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises"
import { createServer, type ServerResponse } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { dirname, extname, join, resolve, sep } from "node:path"
import {
  type Browser,
  type BrowserContext,
  type CDPSession,
  chromium,
  type Page,
  webkit,
} from "playwright"

type EngineName = "chromium" | "webkit"

interface ScrollWrite {
  t: number
  api: string
  target: string
  isChatScroller: boolean
  from: number
  to: number
  sh: number
  ch: number
  max: number
  stack: string[]
}

interface MutationRec {
  t: number
  kind: "removed" | "reattached-same" | "replaced"
  tag: string
  parent: string
}

interface FrameSample {
  f: number
  t: number
  scrollerSel: string
  isReverse: boolean
  raw: number
  sh: number
  ch: number
  max: number
  fromTop: number
  fromBot: number
  rowCount: number
  firstRow: string | null
  firstRowKey: string | null
  firstRowTopRel: number | null
  lastRow: string | null
  latestTopRel: number | null
  composerFocused: boolean
  activeEl: string
}

interface FlaggedEvent {
  kind:
    | "JUMP_TO_TOP"
    | "JUMP_UP_LARGE"
    | "COMPOSER_FOCUS_LOST"
    | "SURFACE_DETACH"
    | "ASSERTION"
  t: number
  frame: number
  detail: string
  recentWrites: ScrollWrite[]
  recentMutations: MutationRec[]
}

interface ProbeSnapshot {
  frames: number
  flagged: FlaggedEvent[]
  writes: ScrollWrite[]
  mutations: MutationRec[]
  chatScrollWriteCounts: Record<string, number>
  curr: FrameSample
}

interface MatrixRow {
  id: string
  engine: EngineName
  viewport: string
  throttle: number
  status: "PASS" | "FAIL" | "KNOWN_FAIL"
  knownIssue?: string
  durationMs: number
  frames: number
  jumps: number
  chatWrites: number
  detaches: number
  focusDrops: number
  detail: string
}

interface PositiveControlSummary {
  engine: EngineName
  pass: boolean
  pc1: boolean
  pc2: boolean
  pc3: boolean
  pc4: boolean
  details: Record<string, string>
}

interface MatrixReport {
  timestamp: string
  simUrl: string
  strict: boolean
  engines: EngineName[]
  positiveControls: PositiveControlSummary[]
  totalRuns: number
  passed: number
  knownFailed: number
  failed: number
  rows: MatrixRow[]
}

// Known open bugs cleared one PR at a time:
//   - PR 1 (DITTO-3698): fixes column-reverse shrink clamp + lifted shrink drift
//   - PR 2 (DITTO-3699): fixes in-chat search reveal (W4-3a / W4-3b now enforced)
//   - PR 3 (DITTO-3700): removes W1-s4c-* / W2-6a-* and deletes this map
const KNOWN_OPEN_ISSUES: Record<string, string> = {
  "W1-s4c-connector-desktop": "DITTO-3700",
  "W1-s4c-connector-mobile": "DITTO-3700",
  "W2-6a-connector-mid-reset": "DITTO-3700",
}

const LONG_SCRIPTED_REPLY = [
  "## Streaming scroll stability verification",
  "",
  ...Array.from(
    { length: 18 },
    (_, i) =>
      `### Section ${i + 1}\n\nParagraph ${i + 1} with realistic markdown content so the assistant response overflows multiple viewport heights while streaming cleanly.\n\n\`\`\`ts\nexport const step${i + 1} = (n: number) => n + ${i + 1}\n\`\`\``
  ),
].join("\n")

interface CliOptions {
  simUrl: string
  engines: EngineName[]
  concurrency: number
  strict: boolean
  only: Set<string>
  jsonOut: string
  pwaA: string
  pwaB: string
}

function parseCli(argv: string[]): CliOptions {
  const get = (flag: string, fallback = ""): string => {
    const idx = argv.indexOf(flag)
    return idx >= 0 && argv[idx + 1] ? argv[idx + 1] : fallback
  }
  const simUrl = get("--url", process.env.SIMULATOR_URL ?? "")
  const enginesRaw = get("--engines", process.env.MATRIX_ENGINES ?? "chromium")
  const engines = enginesRaw
    .split(",")
    .map((s) => s.trim())
    .filter((s): s is EngineName => s === "chromium" || s === "webkit")
  const concurrency = Math.max(1, Number(get("--concurrency", "1")) || 1)
  const strict = argv.includes("--strict") || process.env.MATRIX_STRICT === "1"
  const onlyRaw = get("--only", "")
  const only = new Set(
    onlyRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
  )
  const jsonOut = get("--json", "")
  const pwaA = get("--pwa-a", process.env.PWA_BUILD_A ?? "")
  const pwaB = get("--pwa-b", process.env.PWA_BUILD_B ?? "")
  return {
    simUrl,
    engines: engines.length > 0 ? engines : ["chromium"],
    concurrency,
    strict,
    only,
    jsonOut,
    pwaA,
    pwaB,
  }
}

async function readAppVersion(): Promise<string> {
  const pkgPath = resolve(import.meta.dir, "../../package.json")
  const parsed = JSON.parse(await readFile(pkgPath, "utf8")) as {
    version?: string
  }
  return parsed.version ?? "0.0.0"
}

/** Browser-side post-paint scroll, write, DOM-swap, and focus probe. */
function installMatrixProbe(appVersion: string): void {
  localStorage.setItem("ditto-simulator-email", "matrix4775@omniaura.ai")
  localStorage.setItem(
    "whats-new-dismissed-versions",
    JSON.stringify([appVersion, "9.0.0", "9.0.1"])
  )
  localStorage.setItem("ditto-simulator-real-ws", "1")
  localStorage.removeItem("ditto-simulator-endpoint-overrides")
  localStorage.removeItem("show-whats-new-version")

  interface ProbeWindow extends Window {
    __matrixProbe?: {
      reset: (opts?: { armed?: boolean; watchFocus?: boolean }) => void
      setWatchFocus: (on: boolean) => void
      allowScrollFor: (ms: number) => void
      sample: () => FrameSample
      snapshot: () => ProbeSnapshot
    }
    __dittoChatScrollWrites?: Record<string, number>
  }
  const w = window as unknown as ProbeWindow
  if (w.__matrixProbe) return

  const SCROLLER_SEL =
    ".messages-scroll-view, .connector-chat-scroll, .v2-connector-chat-scroll, .group-chat-messages"
  const COMPOSER_SEL =
    '[data-testid="chat-composer-textarea"], textarea.connector-composer-field, textarea.v2-connector-composer-field, [data-testid="group-chat-composer-input"]'

  const state = {
    armed: false,
    watchFocus: false,
    allowUntil: 0,
    lastUserScrollAt: -1e9,
    frameNo: 0,
    prev: null as FrameSample | null,
    writes: [] as ScrollWrite[],
    mutations: [] as MutationRec[],
    flagged: [] as FlaggedEvent[],
    seenRemoved: new WeakMap<Node, { t: number; tag: string }>(),
  }

  const stack = (): string[] =>
    (new Error().stack ?? "")
      .split("\n")
      .slice(2, 10)
      .map((line) => line.trim())

  const tagOf = (el: Element | null): string => {
    if (!el) return "none"
    const cls =
      typeof el.className === "string"
        ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2).join(".")
        : ""
    const tid = el.getAttribute("data-testid")
    return `${el.localName}${cls ? `.${cls}` : ""}${tid ? `[testid=${tid}]` : ""}`
  }

  const isChatScroller = (el: unknown): boolean =>
    el instanceof HTMLElement && el.matches(SCROLLER_SEL)

  const EP = Element.prototype
  const stDesc = Object.getOwnPropertyDescriptor(EP, "scrollTop")
  if (stDesc?.set && stDesc.configurable) {
    Object.defineProperty(EP, "scrollTop", {
      configurable: true,
      enumerable: stDesc.enumerable,
      get: stDesc.get,
      set(value: number) {
        if (this instanceof HTMLElement && isChatScroller(this)) {
          const from = stDesc.get ? Number(stDesc.get.call(this)) : 0
          const sh = this.scrollHeight
          const ch = this.clientHeight
          state.writes.push({
            t: Math.round(performance.now() * 10) / 10,
            api: "scrollTop",
            target: tagOf(this),
            isChatScroller: true,
            from: Math.round(from),
            to: Math.round(Number(value)),
            sh: Math.round(sh),
            ch: Math.round(ch),
            max: Math.max(0, Math.round(sh - ch)),
            stack: stack(),
          })
          if (state.writes.length > 400) state.writes.shift()
        }
        stDesc.set!.call(this, value)
      },
    })
  }

  for (const method of [
    "scrollTo",
    "scroll",
    "scrollBy",
    "scrollIntoView",
  ] as const) {
    const orig = (EP as unknown as Record<string, unknown>)[method]
    if (typeof orig !== "function") continue
    ;(EP as unknown as Record<string, unknown>)[method] = function (
      this: unknown,
      ...callArgs: unknown[]
    ) {
      if (this instanceof HTMLElement) {
        const direct = isChatScroller(this)
        const sc = direct
          ? this
          : (this.closest(SCROLLER_SEL) as HTMLElement | null)
        if (direct || sc) {
          state.writes.push({
            t: Math.round(performance.now() * 10) / 10,
            api: method,
            target: tagOf(this),
            isChatScroller: direct,
            from: sc ? Math.round(sc.scrollTop) : 0,
            to:
              callArgs[0] &&
              typeof callArgs[0] === "object" &&
              "top" in callArgs[0]
                ? Math.round(Number((callArgs[0] as { top: number }).top))
                : typeof callArgs[1] === "number"
                  ? Math.round(callArgs[1])
                  : 0,
            sh: sc ? Math.round(sc.scrollHeight) : 0,
            ch: sc ? Math.round(sc.clientHeight) : 0,
            max: sc
              ? Math.max(0, Math.round(sc.scrollHeight - sc.clientHeight))
              : 0,
            stack: stack(),
          })
          if (state.writes.length > 400) state.writes.shift()
        }
      }
      return (orig as (...a: unknown[]) => unknown).apply(this, callArgs)
    }
  }

  for (const ev of ["wheel", "touchmove"] as const) {
    document.addEventListener(
      ev,
      () => {
        state.lastUserScrollAt = performance.now()
      },
      { capture: true, passive: true }
    )
  }

  const mo = new MutationObserver((records) => {
    if (!state.armed) return
    const now = Math.round(performance.now() * 10) / 10
    const watchSel =
      ".messages-scroll-view, .messages-list, [data-testid='connector-chat'], .connector-chat-scroll, .v2-connector-chat-scroll, [data-testid='group-chat-surface']"
    for (const r of records) {
      const parent = tagOf(r.target instanceof Element ? r.target : null)
      for (const node of r.removedNodes) {
        if (node instanceof Element && node.matches(watchSel)) {
          const tag = tagOf(node)
          state.seenRemoved.set(node, { t: now, tag })
          state.mutations.push({ t: now, kind: "removed", tag, parent })
        }
      }
      for (const node of r.addedNodes) {
        if (node instanceof Element && node.matches(watchSel)) {
          const prev = state.seenRemoved.get(node)
          const tag = tagOf(node)
          state.mutations.push({
            t: now,
            kind: prev ? "reattached-same" : "replaced",
            tag,
            parent,
          })
        }
      }
    }
    if (state.mutations.length > 200) state.mutations.splice(0, 100)
  })
  const startMo = () => {
    if (document.body)
      mo.observe(document.body, { childList: true, subtree: true })
    else setTimeout(startMo, 20)
  }
  startMo()

  const activeScroller = (): HTMLElement | null => {
    const candidates = Array.from(
      document.querySelectorAll<HTMLElement>(SCROLLER_SEL)
    ).filter((el) => {
      const r = el.getBoundingClientRect()
      return r.width > 50 && r.height > 50
    })
    return candidates[0] ?? null
  }

  const sample = (): FrameSample => {
    const now = Math.round(performance.now() * 10) / 10
    const sc = activeScroller()
    const comp = document.querySelector<HTMLElement>(COMPOSER_SEL)
    const active = document.activeElement
    const composerFocused = !!comp && (active === comp || comp.contains(active))
    const activeEl = tagOf(active instanceof Element ? active : null)
    if (!sc) {
      return {
        f: state.frameNo,
        t: now,
        scrollerSel: "none",
        isReverse: false,
        raw: 0,
        sh: 0,
        ch: 0,
        max: 0,
        fromTop: 0,
        fromBot: 0,
        rowCount: 0,
        firstRow: null,
        firstRowKey: null,
        firstRowTopRel: null,
        lastRow: null,
        latestTopRel: null,
        composerFocused,
        activeEl,
      }
    }
    const isReverse = getComputedStyle(sc).flexDirection === "column-reverse"
    const raw = Math.round(sc.scrollTop)
    const sh = Math.round(sc.scrollHeight)
    const ch = Math.round(sc.clientHeight)
    const max = Math.max(0, sh - ch)
    const fromBot = isReverse
      ? Math.min(max, Math.max(0, -raw))
      : Math.max(0, max - Math.max(0, raw))
    const fromTop = Math.max(0, max - fromBot)
    const box = sc.getBoundingClientRect()
    const rows = sc.querySelectorAll<HTMLElement>("[data-message-id]")
    let firstRow: string | null = null
    let firstRowKey: string | null = null
    let firstRowTopRel: number | null = null
    let lastRow: string | null = null
    for (const row of rows) {
      const rr = row.getBoundingClientRect()
      if (rr.height > 0 && rr.bottom > box.top + 1 && rr.top < box.bottom - 1) {
        const id = row.getAttribute("data-message-id")
        if (!firstRow) {
          firstRow = id
          firstRowKey = row.getAttribute("data-turn-key") || id
          firstRowTopRel = Math.round(rr.top - box.top)
        }
        lastRow = id
      }
    }
    const latest = sc.querySelector<HTMLElement>(
      ".message-pair[data-latest-turn]"
    )
    const latestTopRel = latest
      ? Math.round(latest.getBoundingClientRect().top - box.top)
      : null
    return {
      f: state.frameNo,
      t: now,
      scrollerSel: tagOf(sc),
      isReverse,
      raw,
      sh,
      ch,
      max,
      fromTop,
      fromBot,
      rowCount: rows.length,
      firstRow,
      firstRowKey,
      firstRowTopRel,
      lastRow,
      latestTopRel,
      composerFocused,
      activeEl,
    }
  }

  const recentWrites = (t: number) =>
    state.writes.filter((wr) => t - wr.t >= -20 && t - wr.t <= 350)
  const recentMutations = (t: number) =>
    state.mutations.filter((m) => t - m.t >= -20 && t - m.t <= 350)

  const onPostPaint = () => {
    if (!state.armed) return
    state.frameNo += 1
    const curr = sample()
    const prev = state.prev
    state.prev = curr
    if (!prev) return
    const now = performance.now()
    const allowed =
      now <= state.allowUntil || now - state.lastUserScrollAt <= 500

    if (
      state.watchFocus &&
      prev.composerFocused &&
      !curr.composerFocused &&
      curr.scrollerSel !== "none"
    ) {
      state.flagged.push({
        kind: "COMPOSER_FOCUS_LOST",
        t: curr.t,
        frame: curr.f,
        detail: `composer blurred (${prev.activeEl} -> ${curr.activeEl})`,
        recentWrites: recentWrites(curr.t),
        recentMutations: recentMutations(curr.t),
      })
    }

    if (
      !allowed &&
      prev.scrollerSel === curr.scrollerSel &&
      curr.scrollerSel !== "none" &&
      prev.max > 150 &&
      curr.max > 150
    ) {
      const drop = prev.fromTop - curr.fromTop
      const viewportGrowth = Math.max(0, curr.ch - prev.ch)
      const pinnedAtBottom =
        curr.isReverse && prev.fromBot <= 24 && curr.fromBot <= 24
      const effectiveDrop = drop - viewportGrowth
      const visibleRowStationary =
        prev.firstRowKey !== null &&
        prev.firstRowKey === curr.firstRowKey &&
        prev.firstRowTopRel !== null &&
        curr.firstRowTopRel !== null &&
        Math.abs(curr.firstRowTopRel - prev.firstRowTopRel) <= 120
      const rw = recentWrites(curr.t)
      const isIntentionalLift =
        curr.isReverse &&
        curr.latestTopRel !== null &&
        Math.abs(curr.latestTopRel - 12) <= 28 &&
        rw.some((wr) =>
          wr.stack.some((s) => s.includes("holdLift") || s.includes("lift"))
        )
      if (
        !pinnedAtBottom &&
        !visibleRowStationary &&
        prev.fromTop > 150 &&
        curr.fromTop <= 80 &&
        !isIntentionalLift
      ) {
        state.flagged.push({
          kind: "JUMP_TO_TOP",
          t: curr.t,
          frame: curr.f,
          detail: `fromTop ${prev.fromTop} -> ${curr.fromTop} (raw ${prev.raw} -> ${curr.raw}, max ${prev.max} -> ${curr.max}, first ${prev.firstRow} -> ${curr.firstRow})`,
          recentWrites: rw,
          recentMutations: recentMutations(curr.t),
        })
      } else if (
        !pinnedAtBottom &&
        !visibleRowStationary &&
        effectiveDrop > 150 &&
        !isIntentionalLift
      ) {
        state.flagged.push({
          kind: "JUMP_UP_LARGE",
          t: curr.t,
          frame: curr.f,
          detail: `fromTop ${prev.fromTop} -> ${curr.fromTop} (-${drop}px, raw ${prev.raw} -> ${curr.raw}, max ${prev.max} -> ${curr.max})`,
          recentWrites: rw,
          recentMutations: recentMutations(curr.t),
        })
      }
    }
  }

  const ch = new MessageChannel()
  ch.port1.onmessage = () => {
    try {
      onPostPaint()
    } catch {
      // ignore transient teardown reads
    }
    requestAnimationFrame(() => ch.port2.postMessage(0))
  }
  requestAnimationFrame(() => ch.port2.postMessage(0))

  w.__matrixProbe = {
    reset: (opts = {}) => {
      state.writes.length = 0
      state.mutations.length = 0
      state.flagged.length = 0
      state.frameNo = 0
      state.prev = null
      state.allowUntil = 0
      state.lastUserScrollAt = -1e9
      state.armed = opts.armed ?? true
      state.watchFocus = opts.watchFocus ?? false
      w.__dittoChatScrollWrites = {}
    },
    setWatchFocus: (on: boolean) => {
      state.watchFocus = on
    },
    allowScrollFor: (ms: number) => {
      state.allowUntil = performance.now() + ms
    },
    sample,
    snapshot: () => ({
      frames: state.frameNo,
      flagged: state.flagged.slice(),
      writes: state.writes.slice(),
      mutations: state.mutations.slice(),
      chatScrollWriteCounts: { ...(w.__dittoChatScrollWrites ?? {}) },
      curr: sample(),
    }),
  }
}

interface SimPair {
  id: string
  timestamp: string
  input: Array<{ type: string; content: string }>
  output: Array<Record<string, unknown>>
}

function buildRichLongFixture(count: number): SimPair[] {
  const now = Date.now()
  const items: SimPair[] = []
  for (let i = count; i >= 1; i -= 1) {
    const output: Array<Record<string, unknown>> = []
    if (i % 15 === 0) {
      output.push({
        type: "tool_call",
        content: "",
        toolCall: { id: `tc-${i}`, name: "search_web", args: "{}" },
      })
      output.push({
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: `tc-${i}`,
          output: JSON.stringify({ results: [`Result for #${i}`] }),
        },
      })
    }
    if (i === count - 4) {
      output.push({
        type: "tool_call",
        content: "",
        toolCall: { id: "tc-auto-rich", name: "create_automation", args: "{}" },
      })
      output.push({
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "tc-auto-rich",
          output: JSON.stringify({
            kind: "automation_proposal",
            status: "awaiting_confirmation",
            scheduleSummary: "Every day at 9:00 AM",
            spec: {
              name: "Daily Scroll Audit",
              description: "Verify scroll anchoring",
              triggerType: "cron",
              cronExpr: "0 9 * * *",
              timezone: "America/New_York",
              executionMode: "agentic",
              goal: "Audit scroll stability",
            },
          }),
        },
      })
    }
    output.push({
      type: "text",
      content: `Response #${i}: multi-sentence assistant reply spanning several lines to ensure realistic scroll height across the transcript.`,
    })
    items.push({
      id: `rich-pair-${i}`,
      timestamp: new Date(now - (count - i + 1) * 3_600_000).toISOString(),
      input: [
        { type: "text", content: `Prompt #${i}: testing scroll stability` },
      ],
      output,
    })
  }
  return items
}

function buildAutomationFixture(
  total: number,
  cardIdx: number,
  prefix: string
): SimPair[] {
  const now = Date.now()
  const items: SimPair[] = []
  for (let i = total; i >= 1; i -= 1) {
    const output: Array<Record<string, unknown>> = []
    if (i === cardIdx) {
      output.push({
        type: "tool_call",
        content: "",
        toolCall: {
          id: `tc-${prefix}-${cardIdx}`,
          name: "create_automation",
          args: "{}",
        },
      })
      output.push({
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: `tc-${prefix}-${cardIdx}`,
          output: JSON.stringify({
            kind: "automation_proposal",
            status: "awaiting_confirmation",
            scheduleSummary: "Every day at 9:00 AM",
            spec: {
              name: `${prefix} Audit #${cardIdx}`,
              description: "Repro test for column-reverse shrink clamp",
              triggerType: "cron",
              cronExpr: "0 9 * * *",
              timezone: "America/New_York",
              executionMode: "agentic",
              goal: "Keep reader anchor stationary across card collapse",
            },
          }),
        },
      })
    }
    output.push({
      type: "text",
      content: `Response #${i}: multi-sentence reply with realistic vertical height across the thread so rows span several viewports cleanly.`,
    })
    items.push({
      id: `${prefix}-pair-${i}`,
      timestamp: new Date(now - (total - i + 1) * 3_600_000).toISOString(),
      input: [{ type: "text", content: `Prompt #${i}` }],
      output,
    })
  }
  return items
}

function makeGroupChatFixtures() {
  const now = Date.now()
  const makeSummary = (id: string, title: string, lastText: string) => ({
    id,
    threadUserId: "sim-user-001",
    title,
    status: "active",
    kgId: "",
    creatorUid: "sim-user-001",
    canManageParticipants: true,
    turnPolicy: {
      mode: "addressed_or_lead",
      maxAgentHops: 2,
      maxRepliesPerTurn: 4,
      allowAgentToAgent: true,
    },
    participants: [
      {
        id: `${id}:human:sim-user-001`,
        participantType: "human",
        participantId: "sim-user-001",
        agentUserId: "",
        agentKgId: "",
        role: "creator",
        name: "Maya Rivera",
        username: "mayarivera",
        email: "matrix4775@omniaura.ai",
        addedByUid: "sim-user-001",
        createdAt: new Date(now - 86_400_000).toISOString(),
      },
      {
        id: `${id}:agent:main`,
        participantType: "agent",
        participantId: "main",
        agentUserId: "sim-user-001",
        agentKgId: "",
        role: "lead",
        name: "Ditto",
        username: "",
        email: "",
        addedByUid: "sim-user-001",
        createdAt: new Date(now - 86_400_000).toISOString(),
      },
    ],
    lastMessage: {
      id: `${id}-last`,
      threadId: id,
      threadUserId: "sim-user-001",
      authorType: "agent",
      authorUid: "",
      authorAgentId: "main",
      authorAgentKgId: "",
      authorName: "Ditto",
      authorUsername: "",
      content: lastText,
      replyToMessageId: "",
      turnRootMessageId: "",
      hop: 0,
      mentionedAgentIds: [],
      status: "sent",
      clientMessageId: "",
      createdAt: new Date(now - 60_000).toISOString(),
    },
    createdAt: new Date(now - 86_400_000).toISOString(),
    updatedAt: new Date(now - 60_000).toISOString(),
  })
  const makeMessages = (id: string, prefix: string, count: number) =>
    Array.from({ length: count }, (_, idx) => {
      const n = idx + 1
      const isHuman = n % 2 === 1
      return {
        id: `${id}-m-${n}`,
        threadId: id,
        threadUserId: "sim-user-001",
        authorType: isHuman ? "human" : "agent",
        authorUid: isHuman ? "sim-user-001" : "",
        authorAgentId: isHuman ? "" : "main",
        authorAgentKgId: "",
        authorName: isHuman ? "Maya Rivera" : "Ditto",
        authorUsername: isHuman ? "mayarivera" : "",
        content: `${prefix} msg #${n}/${count}: Group chat history message with multi-line height so the scroll container overflows multiple viewports clearly.`,
        replyToMessageId: "",
        turnRootMessageId: "",
        hop: 0,
        mentionedAgentIds: [],
        status: "sent",
        clientMessageId: "",
        createdAt: new Date(now - (count - idx) * 60_000).toISOString(),
      }
    })
  const alpha = makeSummary(
    "group:mx-alpha",
    "Group Alpha (30)",
    "Alpha msg #30/30"
  )
  const beta = makeSummary(
    "group:mx-beta",
    "Group Beta (30)",
    "Beta msg #30/30"
  )
  const gamma = makeSummary(
    "group:mx-gamma",
    "Group Gamma (40)",
    "Gamma msg #40/40"
  )
  return {
    list: { items: [alpha, beta, gamma], nextCursor: "" },
    byId: {
      "group:mx-alpha": alpha,
      "group:mx-beta": beta,
      "group:mx-gamma": gamma,
    },
    msgsById: {
      "group:mx-alpha": { items: makeMessages("group:mx-alpha", "Alpha", 30) },
      "group:mx-beta": { items: makeMessages("group:mx-beta", "Beta", 30) },
      "group:mx-gamma": { items: makeMessages("group:mx-gamma", "Gamma", 40) },
    } as Record<string, { items: ReturnType<typeof makeMessages> }>,
  }
}

async function bootPage(
  browser: Browser,
  simUrl: string,
  appVersion: string,
  engine: EngineName,
  viewport: { width: number; height: number } = { width: 1440, height: 900 }
): Promise<{ context: BrowserContext; page: Page; cdp: CDPSession | null }> {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  await page.addInitScript(installMatrixProbe, appVersion)
  const cdp = engine === "chromium" ? await context.newCDPSession(page) : null
  const url = new URL(simUrl)
  url.searchParams.set("simWs", "1")
  await page.goto(url.toString(), {
    waitUntil: "domcontentloaded",
    timeout: 30_000,
  })
  await page.waitForFunction(
    () =>
      !!(window as unknown as { __dittoSimulator?: unknown }).__dittoSimulator,
    undefined,
    { timeout: 60_000 }
  )
  await page.waitForTimeout(500)
  for (let i = 0; i < 4; i += 1) {
    if ((await page.locator('[data-slot="dialog-overlay"]').count()) === 0)
      break
    await page.keyboard.press("Escape")
    await page.waitForTimeout(180)
  }
  return { context, page, cdp }
}

async function waitMainReady(page: Page, minMax = 200): Promise<void> {
  await page.waitForFunction(
    (min) => {
      const el = document.querySelector<HTMLElement>(".messages-scroll-view")
      return (
        !!el &&
        el.clientHeight > 0 &&
        el.querySelectorAll(".message-pair[data-message-id]").length > 0 &&
        el.scrollHeight - el.clientHeight >= min
      )
    },
    minMax,
    { timeout: 25_000 }
  )
  await page.waitForTimeout(250)
}

async function resetProbe(
  page: Page,
  opts: { armed?: boolean; watchFocus?: boolean } = {}
): Promise<void> {
  await page.evaluate(
    (o) =>
      (
        window as unknown as {
          __matrixProbe: { reset: (x: typeof o) => void }
        }
      ).__matrixProbe.reset(o),
    opts
  )
}

async function readProbe(page: Page): Promise<ProbeSnapshot> {
  return page.evaluate(() =>
    (
      window as unknown as {
        __matrixProbe: { snapshot: () => ProbeSnapshot }
      }
    ).__matrixProbe.snapshot()
  )
}

async function readSample(page: Page): Promise<FrameSample> {
  return page.evaluate(() =>
    (
      window as unknown as {
        __matrixProbe: { sample: () => FrameSample }
      }
    ).__matrixProbe.sample()
  )
}

/** Wait until smooth wheel inertia and any triggered pagination settle. */
async function waitScrollSettled(page: Page, maxMs = 1500): Promise<void> {
  const deadline = Date.now() + maxMs
  let prevRaw: number | null = null
  let prevMax: number | null = null
  let stable = 0
  while (Date.now() < deadline) {
    const s = await readSample(page)
    if (s.raw === prevRaw && s.max === prevMax) {
      stable += 1
      if (stable >= 2) return
    } else {
      stable = 0
      prevRaw = s.raw
      prevMax = s.max
    }
    await page.waitForTimeout(150)
  }
}

async function allowScroll(page: Page, ms = 400): Promise<void> {
  await page.evaluate(
    (duration) =>
      (
        window as unknown as {
          __matrixProbe: { allowScrollFor: (n: number) => void }
        }
      ).__matrixProbe.allowScrollFor(duration),
    ms
  )
}

async function setWatchFocus(page: Page, on: boolean): Promise<void> {
  await page.evaluate(
    (flag) =>
      (
        window as unknown as {
          __matrixProbe: { setWatchFocus: (v: boolean) => void }
        }
      ).__matrixProbe.setWatchFocus(flag),
    on
  )
}

async function clickButtonInViewport(
  page: Page,
  textPattern: string,
  opts: { scrollerSel?: string; last?: boolean; exact?: boolean } = {}
): Promise<boolean> {
  const pos = await page.evaluate(
    ({ pattern, scrollerSel, last, exact }) => {
      const sc = document.querySelector<HTMLElement>(scrollerSel)
      if (!sc) return null
      const sr = sc.getBoundingClientRect()
      const rx = new RegExp(pattern, "i")
      const buttons = Array.from(sc.querySelectorAll<HTMLElement>("button"))
      const list = last ? buttons.reverse() : buttons
      const target = list.find((b) => {
        const text = (b.textContent ?? "").trim()
        const match = exact
          ? text.toLowerCase() === pattern.toLowerCase()
          : rx.test(text)
        if (!match) return false
        const r = b.getBoundingClientRect()
        return (
          r.width > 0 &&
          r.height > 0 &&
          r.top >= sr.top + 8 &&
          r.bottom <= sr.bottom - 8
        )
      })
      if (!target) return null
      const r = target.getBoundingClientRect()
      return {
        cx: Math.round(r.left + r.width / 2),
        cy: Math.round(r.top + r.height / 2),
      }
    },
    {
      pattern: textPattern,
      scrollerSel: opts.scrollerSel ?? ".messages-scroll-view",
      last: opts.last ?? false,
      exact: opts.exact ?? false,
    }
  )
  if (!pos) return false
  await page.mouse.click(pos.cx, pos.cy)
  return true
}

/** Wheel `.messages-scroll-view` until `fromTop` sits inside [minFromTop, maxFromTop]. */
async function wheelToFromTopBand(
  page: Page,
  minFromTop: number,
  maxFromTop: number,
  maxSteps = 60
): Promise<FrameSample> {
  const box = await page.locator(".messages-scroll-view").boundingBox()
  if (!box) throw new Error("missing .messages-scroll-view")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  for (let i = 0; i < maxSteps; i += 1) {
    const s = await readSample(page)
    if (s.fromTop >= minFromTop && s.fromTop <= maxFromTop) return s
    const delta = s.fromTop > maxFromTop ? -100 : 80
    await page.mouse.wheel(0, delta)
    await page.waitForTimeout(55)
  }
  const finalSample = await readSample(page)
  if (finalSample.fromTop >= minFromTop && finalSample.fromTop <= maxFromTop) {
    return finalSample
  }
  throw new Error(
    `wheelToFromTopBand did not reach [${minFromTop}, ${maxFromTop}] after ${maxSteps} steps (fromTop=${finalSample.fromTop}, max=${finalSample.max})`
  )
}

/** Wheel until an exact button is in viewport while `fromTop <= maxFromTop`. */
async function wheelButtonInViewNearTop(
  page: Page,
  buttonText: string,
  maxFromTop = 650,
  maxSteps = 90
): Promise<{ cx: number; cy: number; fromTop: number } | null> {
  const box = await page.locator(".messages-scroll-view").boundingBox()
  if (!box) return null
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const measure = () =>
    page.evaluate((text) => {
      const el = document.querySelector<HTMLElement>(".messages-scroll-view")
      if (!el)
        return {
          fromTop: 9999,
          found: false,
          inView: false,
          above: false,
          below: false,
          cx: 0,
          cy: 0,
        }
      const max = Math.max(0, el.scrollHeight - el.clientHeight)
      const fromTop = Math.round(
        max - Math.min(max, Math.max(0, -el.scrollTop))
      )
      const btn = Array.from(el.querySelectorAll<HTMLElement>("button")).find(
        (b) => (b.textContent ?? "").trim() === text
      )
      const br = btn?.getBoundingClientRect()
      const sr = el.getBoundingClientRect()
      const found = !!br && br.width > 0 && br.height > 0
      const above = found && br!.top < sr.top + 16
      const below = found && br!.bottom > sr.bottom - 16
      const inView = found && !above && !below
      return {
        fromTop,
        found,
        inView,
        above,
        below,
        cx: br ? Math.round(br.left + br.width / 2) : 0,
        cy: br ? Math.round(br.top + br.height / 2) : 0,
      }
    }, buttonText)

  for (let i = 0; i < maxSteps; i += 1) {
    const pos = await measure()
    if (pos.inView && pos.fromTop <= maxFromTop) {
      await waitScrollSettled(page)
      const settled = await measure()
      if (settled.inView && settled.fromTop <= maxFromTop) return settled
      continue
    }
    if (!pos.found || pos.above) {
      if (pos.fromTop <= 0) break
      await page.mouse.wheel(0, -50)
    } else if (pos.below) {
      await page.mouse.wheel(0, 50)
    } else if (pos.fromTop > maxFromTop) {
      await page.mouse.wheel(0, -35)
    }
    await page.waitForTimeout(55)
  }
  return null
}

async function wheelButtonIntoView(
  page: Page,
  buttonText: string,
  opts: { last?: boolean; maxSteps?: number } = {}
): Promise<{ cx: number; cy: number } | null> {
  const box = await page.locator(".messages-scroll-view").boundingBox()
  if (!box) return null
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  const steps = opts.maxSteps ?? 35
  const measure = () =>
    page.evaluate(
      ({ text, last }) => {
        const sc = document.querySelector<HTMLElement>(".messages-scroll-view")
        if (!sc) return { found: false, inView: false, dy: 0, cx: 0, cy: 0 }
        const sr = sc.getBoundingClientRect()
        const btns = Array.from(sc.querySelectorAll<HTMLElement>("button"))
        const list = last ? btns.reverse() : btns
        const btn = list.find((b) => (b.textContent ?? "").trim() === text)
        if (!btn) return { found: false, inView: false, dy: -320, cx: 0, cy: 0 }
        const r = btn.getBoundingClientRect()
        const inView =
          r.width > 0 &&
          r.height > 0 &&
          r.top >= sr.top + 16 &&
          r.bottom <= sr.bottom - 16
        const dy =
          r.top < sr.top + 16
            ? r.top - (sr.top + 100)
            : r.bottom > sr.bottom - 16
              ? r.bottom - (sr.bottom - 100)
              : 0
        return {
          found: true,
          inView,
          dy,
          cx: Math.round(r.left + r.width / 2),
          cy: Math.round(r.top + r.height / 2),
        }
      },
      { text: buttonText, last: opts.last ?? false }
    )

  for (let i = 0; i < steps; i += 1) {
    const pos = await measure()
    if (pos.inView) {
      await waitScrollSettled(page)
      const settled = await measure()
      if (settled.inView) return { cx: settled.cx, cy: settled.cy }
      continue
    }
    await page.mouse.wheel(0, Math.max(-360, Math.min(360, pos.dy || -220)))
    await page.waitForTimeout(75)
  }
  return null
}

async function runPositiveControls(
  browser: Browser,
  simUrl: string,
  appVersion: string,
  engine: EngineName
): Promise<PositiveControlSummary> {
  const { context, page } = await bootPage(browser, simUrl, appVersion, engine)
  try {
    await page.evaluate(() =>
      (
        window as unknown as {
          __dittoSimulator: { openThread: (id: string) => void }
        }
      ).__dittoSimulator.openThread("sim-history-long")
    )
    await waitMainReady(page)

    // PC1: Programmatic scrollTop = -max on column-reverse main scroller
    await resetProbe(page, { armed: true, watchFocus: false })
    await page.waitForTimeout(100)
    await page.evaluate(function injectMainScrollTopToTop() {
      const el = document.querySelector<HTMLElement>(".messages-scroll-view")!
      el.scrollTop = -(el.scrollHeight - el.clientHeight)
    })
    await page.waitForTimeout(160)
    const s1 = await readProbe(page)
    const j1 = s1.flagged.find((f) => f.kind === "JUMP_TO_TOP")
    const pc1 =
      !!j1 &&
      j1.recentWrites.some((w) =>
        w.stack.some((line) => line.includes("injectMainScrollTopToTop"))
      )

    await allowScroll(page, 300)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>(".messages-scroll-view")!.scrollTop =
        0
    })
    await page.waitForTimeout(320)

    // PC2: scrollIntoView on oldest message row
    await resetProbe(page, { armed: true, watchFocus: false })
    await page.waitForTimeout(100)
    await page.evaluate(function injectOldestScrollIntoView() {
      const oldest = document.querySelector<HTMLElement>(
        ".messages-scroll-view .message-pair[data-message-id]"
      )!
      oldest.scrollIntoView({ block: "start" })
    })
    await page.waitForTimeout(160)
    const s2 = await readProbe(page)
    const j2 = s2.flagged.find((f) => f.kind === "JUMP_TO_TOP")
    const pc2 =
      !!j2 &&
      j2.recentWrites.some(
        (w) =>
          w.api === "scrollIntoView" &&
          w.stack.some((line) => line.includes("injectOldestScrollIntoView"))
      )

    await allowScroll(page, 300)
    await page.evaluate(() => {
      document.querySelector<HTMLElement>(".messages-scroll-view")!.scrollTop =
        0
    })
    await page.waitForTimeout(320)

    // PC3: DOM detach + reattach same node + composer focus loss
    const pc3Composer = page.getByTestId("chat-composer-textarea")
    await pc3Composer.click()
    await pc3Composer.focus()
    await page.waitForFunction(
      () =>
        document.activeElement?.matches(
          '[data-testid="chat-composer-textarea"]'
        ) ?? false,
      undefined,
      { timeout: 3000 }
    )
    await resetProbe(page, { armed: true, watchFocus: true })
    await page.waitForTimeout(100)
    await page.evaluate(function injectDetachAndBlur() {
      const list = document.querySelector<HTMLElement>(".messages-list")!
      const parent = list.parentElement!
      parent.removeChild(list)
      queueMicrotask(() => parent.appendChild(list))
      ;(document.activeElement as HTMLElement | null)?.blur?.()
    })
    await page.waitForTimeout(160)
    const s3 = await readProbe(page)
    const pc3 =
      s3.mutations.some(
        (m) => m.kind === "removed" && m.tag.includes("messages-list")
      ) &&
      s3.mutations.some(
        (m) => m.kind === "reattached-same" && m.tag.includes("messages-list")
      ) &&
      s3.flagged.some((f) => f.kind === "COMPOSER_FOCUS_LOST")

    // PC4: Connector normal-flow scroller write + painted near-top jump
    await page.evaluate(async () => {
      const sim = (
        window as unknown as {
          __dittoSimulator: {
            seedConnectorThread: (id: string, n: number) => Promise<void>
            openThread: (id: string) => void
          }
        }
      ).__dittoSimulator
      await sim.seedConnectorThread("external:telegram-sim-1", 120)
      sim.openThread("external:telegram-sim-1")
    })
    await page.waitForFunction(
      () => {
        const el = document.querySelector<HTMLElement>(
          ".connector-chat-scroll, .v2-connector-chat-scroll"
        )
        return (
          !!el && el.scrollHeight - el.clientHeight > 300 && el.scrollTop > 100
        )
      },
      undefined,
      { timeout: 20_000 }
    )
    await page.waitForTimeout(250)
    await resetProbe(page, { armed: true, watchFocus: false })
    await page.waitForTimeout(100)
    await page.evaluate(function injectConnectorZero() {
      const el = document.querySelector<HTMLElement>(
        ".connector-chat-scroll, .v2-connector-chat-scroll"
      )!
      el.scrollTop = 0
    })
    await page.waitForTimeout(140)
    const s4a = await readProbe(page)
    const pc4a = s4a.writes.some(
      (w) =>
        w.isChatScroller &&
        w.to === 0 &&
        w.stack.some((line) => line.includes("injectConnectorZero"))
    )

    await resetProbe(page, { armed: true, watchFocus: false })
    await page.waitForTimeout(100)
    await page.evaluate(function injectConnectorNearTop() {
      const el = document.querySelector<HTMLElement>(
        ".connector-chat-scroll, .v2-connector-chat-scroll"
      )!
      el.scrollTop = 12
    })
    await page.waitForTimeout(160)
    const s4b = await readProbe(page)
    const j4 = s4b.flagged.find((f) => f.kind === "JUMP_TO_TOP")
    const pc4b =
      !!j4 &&
      j4.recentWrites.some((w) =>
        w.stack.some((line) => line.includes("injectConnectorNearTop"))
      )
    const pc4 = pc4a && pc4b

    return {
      engine,
      pass: pc1 && pc2 && pc3 && pc4,
      pc1,
      pc2,
      pc3,
      pc4,
      details: {
        pc1:
          j1?.detail ??
          `MISSED(frames=${s1.frames},curr=${JSON.stringify(s1.curr)},writes=${s1.writes.length},flagged=${JSON.stringify(s1.flagged.map((f) => f.kind))})`,
        pc2:
          j2?.detail ??
          `MISSED(frames=${s2.frames},curr=${JSON.stringify(s2.curr)},writes=${s2.writes.length},flagged=${JSON.stringify(s2.flagged.map((f) => f.kind))})`,
        pc3: `removed=${s3.mutations.filter((m) => m.kind === "removed").length} focus=${s3.flagged.some((f) => f.kind === "COMPOSER_FOCUS_LOST")}`,
        pc4: `zeroWrite=${pc4a} jump=${j4?.detail ?? "MISSED"}`,
      },
    }
  } finally {
    await context.close()
  }
}

interface ScenarioDef {
  id: string
  viewport: string
  throttle?: number
  chromiumOnly?: boolean
  serial?: boolean
  run: (ctx: {
    browser: Browser
    simUrl: string
    appVersion: string
    engine: EngineName
  }) => Promise<{
    frames: number
    jumps: number
    chatWrites: number
    detaches: number
    focusDrops: number
    failures: string[]
  }>
}

function summarizeProbe(
  snap: ProbeSnapshot,
  extraFailures: string[] = []
): {
  frames: number
  jumps: number
  chatWrites: number
  detaches: number
  focusDrops: number
  failures: string[]
} {
  const jumps = snap.flagged.filter(
    (f) => f.kind === "JUMP_TO_TOP" || f.kind === "JUMP_UP_LARGE"
  )
  const focusDrops = snap.flagged.filter(
    (f) => f.kind === "COMPOSER_FOCUS_LOST"
  )
  const detaches = snap.mutations.filter(
    (m) => m.kind === "removed" || m.kind === "reattached-same"
  )
  const chatWrites = Object.values(snap.chatScrollWriteCounts).reduce(
    (acc, n) => acc + n,
    0
  )
  const failures = [
    ...jumps.map((j) => `${j.kind}: ${j.detail}`),
    ...focusDrops.map((f) => `${f.kind}: ${f.detail}`),
    ...extraFailures,
  ]
  return {
    frames: snap.frames,
    jumps: jumps.length,
    chatWrites,
    detaches: detaches.length,
    focusDrops: focusDrops.length,
    failures,
  }
}

function buildScenarios(): ScenarioDef[] {
  const scenarios: ScenarioDef[] = []

  // ---- WAVE 1: s1 (5 configs) ----
  const s1Configs = [
    {
      id: "W1-s1-desktop",
      vp: { width: 1440, height: 900 },
      follow: false,
      offset: 0,
    },
    {
      id: "W1-s1-desktop-follow",
      vp: { width: 1440, height: 900 },
      follow: true,
      offset: 0,
    },
    {
      id: "W1-s1-desktop-off15",
      vp: { width: 1440, height: 900 },
      follow: false,
      offset: 15,
    },
    {
      id: "W1-s1-mobile",
      vp: { width: 390, height: 844 },
      follow: false,
      offset: 0,
    },
    {
      id: "W1-s1-mobile-follow",
      vp: { width: 390, height: 844 },
      follow: true,
      offset: 12,
    },
  ]
  for (const cfg of s1Configs) {
    scenarios.push({
      id: cfg.id,
      viewport: `${cfg.vp.width}x${cfg.vp.height}`,
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine,
          cfg.vp
        )
        try {
          const items = buildRichLongFixture(250)
          await page.evaluate(
            async ({ fixture, follow, replyMd }) => {
              const sim = (window as unknown as Record<string, any>)
                .__dittoSimulator
              if (follow) await sim.setFlags({ composer_scroll_follow: true })
              ;(
                window as unknown as Record<string, unknown>
              ).__dittoSimReplyMarkdown = replyMd
              const tid = sim.seedFeedFixture(
                "Rich 250-msg scroll test",
                fixture
              )
              sim.openThread(tid)
            },
            { fixture: items, follow: cfg.follow, replyMd: LONG_SCRIPTED_REPLY }
          )
          await waitMainReady(page)
          if (cfg.offset > 0) {
            await allowScroll(page, 300)
            await page.evaluate((px) => {
              document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )!.scrollTop = -px
            }, cfg.offset)
            await page.waitForTimeout(200)
          }
          const comp = page.getByTestId("chat-composer-textarea")
          await comp.click()
          await resetProbe(page, { armed: true, watchFocus: true })
          for (let line = 1; line <= 6; line += 1) {
            await page.keyboard.type(
              `Line ${line}: typing in 250-msg thread.`,
              { delay: 4 }
            )
            await page.keyboard.press("Shift+Enter")
          }
          await page.keyboard.type("@", { delay: 10 })
          await page.waitForTimeout(150)
          await page.keyboard.press("Backspace")
          await setWatchFocus(page, false)
          await page.keyboard.press("Enter")
          await page.waitForTimeout(150)
          await comp.click().catch(() => undefined)
          await setWatchFocus(page, true)
          for (let b = 1; b <= 6; b += 1) {
            await page.keyboard.type(` stream draft ${b}`, { delay: 8 })
            await page.waitForTimeout(80)
          }
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 20_000 })
            .catch(() => undefined)
          await page.waitForTimeout(450)
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s2a (new chat first msg x3 — TARGET OF DITTO-3698) ----
  for (const cfg of [
    { id: "W1-s2a-newchat-desktop-1", vp: { width: 1440, height: 900 } },
    { id: "W1-s2a-newchat-desktop-2", vp: { width: 1440, height: 900 } },
    { id: "W1-s2a-newchat-mobile", vp: { width: 390, height: 844 } },
  ]) {
    scenarios.push({
      id: cfg.id,
      viewport: `${cfg.vp.width}x${cfg.vp.height}`,
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine,
          cfg.vp
        )
        try {
          await page.evaluate((replyMd) => {
            ;(
              window as unknown as Record<string, unknown>
            ).__dittoSimReplyMarkdown = replyMd
            ;(
              window as unknown as Record<string, any>
            ).__dittoSimulator.openNewChat()
          }, LONG_SCRIPTED_REPLY)
          await page.waitForTimeout(400)
          await resetProbe(page, { armed: true, watchFocus: false })
          const comp = page.getByTestId("chat-composer-textarea")
          await comp.click()
          await page.keyboard.type("First prompt on brand new chat sim:tools", {
            delay: 8,
          })
          await page.keyboard.press("Enter")
          await page.waitForTimeout(200)
          await comp.click().catch(() => undefined)
          await page.keyboard.type("typing during first message stream", {
            delay: 10,
          })
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 25_000 })
            .catch(() => undefined)
          await page.waitForTimeout(550)
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s2b (tools toggle x3, strict viewport coord clicks) ----
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    scenarios.push({
      id: `W1-s2b-tools-toggle-${attempt}`,
      viewport: "1440x900",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine
        )
        try {
          await page.evaluate((replyMd) => {
            ;(
              window as unknown as Record<string, unknown>
            ).__dittoSimReplyMarkdown = replyMd
            ;(
              window as unknown as Record<string, any>
            ).__dittoSimulator.openThread("sim-history-long")
          }, LONG_SCRIPTED_REPLY)
          await waitMainReady(page)
          await resetProbe(page, { armed: true, watchFocus: false })
          const comp = page.getByTestId("chat-composer-textarea")
          await comp.click()
          await page.keyboard.type(`sim:tools expand collapse #${attempt}`, {
            delay: 8,
          })
          await page.keyboard.press("Enter")
          for (let tick = 0; tick < 6; tick += 1) {
            await page.waitForTimeout(220)
            // Click only if button is strictly inside viewport (no Playwright auto-scroll)
            const pos = await page.evaluate(() => {
              const sc = document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )
              const btn = document.querySelector<HTMLElement>(
                ".message-pair[data-latest-turn] button[aria-expanded]"
              )
              if (!sc || !btn) return null
              const sr = sc.getBoundingClientRect()
              const br = btn.getBoundingClientRect()
              if (
                br.height <= 0 ||
                br.top < sr.top + 8 ||
                br.bottom > sr.bottom - 8
              )
                return null
              return {
                cx: Math.round(br.left + br.width / 2),
                cy: Math.round(br.top + br.height / 2),
              }
            })
            if (pos) await page.mouse.click(pos.cx, pos.cy)
          }
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 25_000 })
            .catch(() => undefined)
          await page.waitForTimeout(550)
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s2c (error / drop / slow, strict viewport coord clicks) ----
  for (const scenName of [
    "agent-chat-error",
    "agent-chat-drop",
    "agent-chat-slow",
  ] as const) {
    scenarios.push({
      id: `W1-s2c-${scenName}`,
      viewport: "1440x900",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine
        )
        try {
          await page.evaluate((name) => {
            ;(window as unknown as Record<string, any>).__SOLID_PULSE__?.run?.(
              "scenario.select",
              { name }
            )
            ;(
              window as unknown as Record<string, any>
            ).__dittoSimulator.openThread("sim-history-long")
          }, scenName)
          await waitMainReady(page)
          await resetProbe(page, { armed: true, watchFocus: false })
          const comp = page.getByTestId("chat-composer-textarea")
          await comp.click()
          await page.keyboard.type(`Testing ${scenName} prompt`, { delay: 8 })
          await page.keyboard.press("Enter")
          await page.waitForTimeout(1400)
          if (scenName === "agent-chat-error") {
            const clicked = await clickButtonInViewport(page, "Retry", {
              last: true,
            })
            if (clicked) await page.waitForTimeout(1500)
          }
          if (scenName === "agent-chat-slow") {
            await comp.click().catch(() => undefined)
            await page.keyboard.type("typing during slow stream", { delay: 10 })
            await page.waitForTimeout(900)
            const stop = page
              .locator(
                'button[aria-label*="Stop"], button[data-testid="stop-button"]'
              )
              .first()
            if (await stop.isVisible().catch(() => false)) {
              await stop.click()
              await page.waitForTimeout(450)
            }
          }
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 20_000 })
            .catch(() => undefined)
          await page.waitForTimeout(500)
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s2f (cards x2, viewport coord clicks) ----
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    scenarios.push({
      id: `W1-s2f-cards-${attempt}`,
      viewport: "1440x900",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine
        )
        try {
          const items = buildRichLongFixture(120)
          await page.evaluate((fixture) => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            const draft = {
              id: "mx-fb-draft",
              userId: "sim-user-001",
              category: "bug",
              status: "draft",
              title: "Scroll test feedback",
              summary: "Verifying feedback card stability",
              createdAt: new Date().toISOString(),
              userMessageQuote: "test",
              expectedBehavior: "No jump",
              actualBehavior: "Checking",
              impact: "medium",
              requestedFollowUp: false,
              reproductionSteps: ["Send"],
              attachments: [],
              engineering: null,
              draftRevision: 1,
              ticketNumber: null,
            }
            sim.setEndpointOverride(
              /^\/api\/v4\/users\/[^/]+\/feedback-reports\/mx-fb-draft(\?.*)?$/,
              { method: "GET", status: 200, body: draft }
            )
            sim.setEndpointOverride(
              /^\/api\/v4\/users\/[^/]+\/feedback-reports\/mx-fb-draft\/submit(\?.*)?$/,
              {
                method: "POST",
                status: 200,
                body: { ...draft, status: "submitted", ticketNumber: 4775 },
              }
            )
            const tid = sim.seedFeedFixture("S2F Cards", fixture)
            sim.openThread(tid)
          }, items)
          await waitMainReady(page)
          await resetProbe(page, { armed: true, watchFocus: false })
          await page.evaluate(() => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            const tid = sim.activeChat().threadId
            sim.appendFeedFixture(tid, [
              {
                id: "live-fb-pair",
                timestamp: new Date().toISOString(),
                input: [{ type: "text", content: "File feedback" }],
                output: [
                  {
                    type: "tool_call",
                    content: "",
                    toolCall: {
                      id: "tc-fb",
                      name: "file_feedback_for_team",
                      args: "{}",
                    },
                  },
                  {
                    type: "tool_result",
                    content: "",
                    toolCallResponse: {
                      id: "tc-fb",
                      output: JSON.stringify({
                        kind: "feedback_proposal",
                        status: "draft",
                        message: "Draft ready",
                        draftId: "mx-fb-draft",
                        draftRevision: 1,
                        attachments: [],
                        spec: {
                          category: "bug",
                          title: "Scroll test feedback",
                          summary: "Checking",
                          sourceToolCallId: "tc-fb",
                        },
                      }),
                    },
                  },
                  { type: "text", content: "Draft ready below." },
                ],
              },
            ])
            return sim.invalidateConversations()
          })
          await page.waitForTimeout(700)
          if (
            await clickButtonInViewport(page, "Review", {
              last: true,
              exact: true,
            })
          ) {
            await page.waitForTimeout(400)
            await page.keyboard.press("Escape")
            await page.waitForTimeout(400)
          }
          if (
            await clickButtonInViewport(page, "Send to team", { last: true })
          ) {
            await page.waitForTimeout(700)
          }
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s2h (history pagination + releaseScrolledHistory at -18px x2) ----
  for (let attempt = 1; attempt <= 2; attempt += 1) {
    scenarios.push({
      id: `W1-s2h-history-release-${attempt}`,
      viewport: "1440x900",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine
        )
        try {
          await page.evaluate(() =>
            (
              window as unknown as Record<string, any>
            ).__dittoSimulator.openThread("sim-history-long")
          )
          await waitMainReady(page)
          const box = await page.locator(".messages-scroll-view").boundingBox()
          if (box) {
            await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
            for (let i = 0; i < 12; i += 1) {
              await page.mouse.wheel(0, -1800)
              await page.waitForTimeout(160)
            }
          }
          await allowScroll(page, 300)
          await page.evaluate(() => {
            const el = document.querySelector<HTMLElement>(
              ".messages-scroll-view"
            )!
            el.scrollTop = -18
            el.dispatchEvent(new Event("scroll", { bubbles: true }))
          })
          await page.waitForTimeout(200)
          await page.getByTestId("chat-composer-textarea").click()
          await resetProbe(page, { armed: true, watchFocus: true })
          for (let i = 0; i < 12; i += 1) {
            await page.keyboard.type(`c${i} `, { delay: 12 })
            await page.waitForTimeout(160)
          }
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s3a / s3b / s3c (idle churn, image mutation, lifted idle) ----
  scenarios.push({
    id: "W1-s3a-idle-churn",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildRichLongFixture(180)
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("Idle Churn", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page)
        const comp = page.getByTestId("chat-composer-textarea")
        await comp.click()
        await page.keyboard.type("draft sitting idle", { delay: 8 })
        await resetProbe(page, { armed: true, watchFocus: true })
        for (let r = 1; r <= 5; r += 1) {
          await page.evaluate(async (round) => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            const tid = sim.activeChat().threadId || "main"
            await sim.invalidateConversations()
            await sim.refetchChatSidebar()
            await sim.refetchFeatures()
            await sim.refetchAccount()
            await sim.refetchAgentTasks()
            sim.emitChatFrame({
              type: "notification",
              topic: "user:sim-user-001",
              data: {
                notificationId: `notif-${round}`,
                type: "turn_completed",
                kind: "turn_completed",
                kgId: "",
                agentId: "sim-history-long",
                title: `Run #${round}`,
                body: "Done",
                severity: "info",
              },
            })
            sim.emitChatFrame({
              type: "compaction.status",
              topic: `thread:sim-user-001\u0000${tid}`,
              threadID: tid,
              data: { status: round % 2 === 0 ? "completed" : "running" },
            })
            if (round === 3) {
              await sim.resetAccountQuery("user", 100).catch(() => undefined)
              await sim
                .resetAccountQuery("features", 100)
                .catch(() => undefined)
            }
            if (round === 5) {
              await sim.resetConversations().catch(() => undefined)
            }
          }, r)
          await page.waitForTimeout(800)
        }
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W1-s3b-pure-idle-image-mut",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildRichLongFixture(180)
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("Idle Image Mut", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.evaluate(async () => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.activeChat().threadId
          await sim.mutateImageInConversation({
            threadId: tid,
            messageId: "rich-pair-176",
            newImageUrl: `data:image/svg+xml;utf8,${encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg" width="600" height="480"><rect width="600" height="480" fill="#523"/></svg>'
            )}`,
          })
        })
        await page.waitForTimeout(8000)
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W1-s3c-lifted-idle-churn",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildRichLongFixture(120)
        await page.evaluate(
          ({ fixture, replyMd }) => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            ;(
              window as unknown as Record<string, unknown>
            ).__dittoSimReplyMarkdown = replyMd
            const tid = sim.seedFeedFixture("Lifted Idle", fixture)
            sim.openThread(tid)
          },
          { fixture: items, replyMd: LONG_SCRIPTED_REPLY }
        )
        await waitMainReady(page)
        const comp = page.getByTestId("chat-composer-textarea")
        await comp.click()
        await page.keyboard.type("Trigger liftLatest then sit idle", {
          delay: 8,
        })
        await page.keyboard.press("Enter")
        await page
          .locator('[data-streaming="true"]')
          .waitFor({ state: "hidden", timeout: 20_000 })
          .catch(() => undefined)
        await page.waitForTimeout(300)
        await resetProbe(page, { armed: true, watchFocus: false })
        for (let r = 0; r < 4; r += 1) {
          await page.evaluate(async () => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            await sim.invalidateConversations()
            await sim.refetchConversations()
          })
          await page.waitForTimeout(450)
        }
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  // ---- WAVE 1: s4a / s4b / s4c / s4e ----
  scenarios.push({
    id: "W1-s4a-switches-resize-modals",
    viewport: "multi",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildRichLongFixture(150)
        const richTid = await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("Switch Target", fixture)
          sim.openThread(tid)
          return tid as string
        }, items)
        await waitMainReady(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        const failures: string[] = []
        for (const tid of [
          "sim-history-long",
          "sim-images-gallery",
          "main",
          richTid,
        ]) {
          await allowScroll(page, 500)
          await page.evaluate(
            (id) =>
              (
                window as unknown as Record<string, any>
              ).__dittoSimulator.openThread(id),
            tid
          )
          await waitMainReady(page, tid === "main" ? 0 : 200)
          const s = await readSample(page)
          if (s.max > 150 && s.fromTop < 80 && s.fromBot > 150) {
            failures.push(
              `thread switch ${tid} landed near top: fromTop=${s.fromTop}`
            )
          }
        }
        for (const fn of [
          "openFilesSurfacePreservingThread",
          "openSettingsTab",
          "openMemoriesSurface",
        ] as const) {
          await allowScroll(page, 400)
          await page.evaluate((name) => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            if (name === "openSettingsTab") sim.openSettingsTab("account")
            else sim[name]()
          }, fn)
          await page.waitForTimeout(350)
          await allowScroll(page, 500)
          await page.evaluate(
            (id) =>
              (
                window as unknown as Record<string, any>
              ).__dittoSimulator.openThread(id),
            richTid
          )
          await waitMainReady(page)
        }
        for (const sz of [
          { width: 1024, height: 768 },
          { width: 390, height: 844 },
          { width: 390, height: 520 },
          { width: 390, height: 844 },
          { width: 1440, height: 900 },
        ]) {
          await page.setViewportSize(sz)
          await page.waitForTimeout(300)
        }
        await page.keyboard.press("Control+k")
        await page.waitForTimeout(300)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(300)
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  for (const androidFlag of [false, true]) {
    scenarios.push({
      id: `W1-s4b-mobile-kb-android-${androidFlag ? "on" : "off"}`,
      viewport: "390x844",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine,
          { width: 390, height: 844 }
        )
        try {
          await page.evaluate(async (flag) => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            if (flag) await sim.setFlags({ android_rendering_stability: true })
            sim.openThread("sim-history-long")
          }, androidFlag)
          await waitMainReady(page)
          await page.getByTestId("chat-composer-textarea").click()
          await resetProbe(page, { armed: true, watchFocus: false })
          for (let c = 1; c <= 3; c += 1) {
            await page.evaluate(() => document.body.classList.add("kb-open"))
            await page.setViewportSize({ width: 390, height: 510 })
            await page.waitForTimeout(200)
            await page.keyboard.type(`Mobile cycle ${c}. `, { delay: 10 })
            if (c === 2) {
              await page.keyboard.press("Enter")
              await page.waitForTimeout(600)
            }
            await page.setViewportSize({ width: 390, height: 844 })
            await page.evaluate(() => document.body.classList.remove("kb-open"))
            await page.waitForTimeout(280)
          }
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 20_000 })
            .catch(() => undefined)
          await page.waitForTimeout(400)
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s4c (Connector resetConnectorMessages — TARGET OF DITTO-3700) ----
  for (const cfg of [
    { id: "W1-s4c-connector-desktop", vp: { width: 1440, height: 900 } },
    { id: "W1-s4c-connector-mobile", vp: { width: 390, height: 844 } },
  ]) {
    scenarios.push({
      id: cfg.id,
      viewport: `${cfg.vp.width}x${cfg.vp.height}`,
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine,
          cfg.vp
        )
        try {
          await page.evaluate(async () => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            await sim.seedConnectorThread("external:telegram-sim-1", 200)
            sim.openThread("external:telegram-sim-1")
          })
          await page.waitForFunction(
            () => {
              const el = document.querySelector<HTMLElement>(
                ".connector-chat-scroll, .v2-connector-chat-scroll"
              )
              return !!el && el.scrollHeight - el.clientHeight > 400
            },
            undefined,
            { timeout: 20_000 }
          )
          await page.waitForTimeout(300)
          const connComp = page
            .locator(
              "textarea.connector-composer-field, textarea.v2-connector-composer-field, .connector-composer textarea"
            )
            .first()
          await connComp.click()
          await resetProbe(page, { armed: true, watchFocus: true })
          await page.keyboard.type("Typing during connector polling + reset", {
            delay: 10,
          })
          await page.evaluate(async () => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            await sim.refetchConnectorMessages("external:telegram-sim-1")
            await sim.invalidateConversations()
            sim.connectorTyping({
              sessionId: "external:telegram-sim-1",
              senderName: "Maya",
              action: "typing",
            })
            sim.refreshConnectorProjection()
          })
          await page.waitForTimeout(450)
          await page.evaluate(async () => {
            await (
              window as unknown as Record<string, any>
            ).__dittoSimulator.resetConnectorMessages("external:telegram-sim-1")
          })
          await page.waitForTimeout(800)
          const snap = await readProbe(page)
          const failures: string[] = []
          const surfaceRemovals = snap.mutations.filter(
            (m) => m.kind === "removed" && m.tag.includes("connector-chat")
          )
          if (surfaceRemovals.length > 0) {
            failures.push(
              `ConnectorChatSurface remounted (${surfaceRemovals.length} removals)`
            )
          }
          if (!snap.curr.composerFocused) {
            failures.push(
              `composer focus lost after reset (active=${snap.curr.activeEl})`
            )
          }
          return summarizeProbe(snap, failures)
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 1: s4e (Temporary chat) ----
  scenarios.push({
    id: "W1-s4e-temporary-chat",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const launcher = page
          .locator(
            'button[aria-label*="Launcher" i], button[aria-label*="Apps" i], [data-testid="launcher-trigger"]'
          )
          .first()
        if (await launcher.isVisible().catch(() => false)) {
          await launcher.click()
          await page.waitForTimeout(250)
        }
        const tempItem = page.locator("text=/Temporary/i").first()
        if (await tempItem.isVisible().catch(() => false)) {
          await tempItem.click()
          await page.waitForTimeout(450)
        }
        await page.evaluate((md) => {
          ;(
            window as unknown as Record<string, unknown>
          ).__dittoSimReplyMarkdown = md
        }, LONG_SCRIPTED_REPLY)
        await resetProbe(page, { armed: true, watchFocus: false })
        for (let turn = 1; turn <= 3; turn += 1) {
          const comp = page.getByTestId("chat-composer-textarea")
          await comp.click()
          await page.keyboard.type(`Temporary chat turn ${turn}`, { delay: 8 })
          await page.keyboard.press("Enter")
          await page.waitForTimeout(300)
          await page
            .locator('[data-streaming="true"]')
            .waitFor({ state: "hidden", timeout: 20_000 })
            .catch(() => undefined)
          await page.waitForTimeout(350)
        }
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  // ---- WAVE 1: s5 (CPU throttling 4x & 6x, desktop & mobile, Chromium-only) ----
  for (const rate of [4, 6]) {
    for (const vp of [
      { width: 1440, height: 900, name: "desktop" },
      { width: 390, height: 844, name: "mobile" },
    ]) {
      scenarios.push({
        id: `W1-s5-throttle-${rate}x-${vp.name}`,
        viewport: `${vp.width}x${vp.height}`,
        throttle: rate,
        chromiumOnly: true,
        serial: true,
        run: async ({ browser, simUrl, appVersion, engine }) => {
          const { context, page, cdp } = await bootPage(
            browser,
            simUrl,
            appVersion,
            engine,
            { width: vp.width, height: vp.height }
          )
          try {
            const items = buildRichLongFixture(200)
            await page.evaluate(
              ({ fixture, replyMd }) => {
                const sim = (window as unknown as Record<string, any>)
                  .__dittoSimulator
                ;(
                  window as unknown as Record<string, unknown>
                ).__dittoSimReplyMarkdown = replyMd
                ;(
                  window as unknown as Record<string, unknown>
                ).__dittoSimCommandAckMs = 350
                const tid = sim.seedFeedFixture("Throttled 200", fixture)
                sim.openThread(tid)
              },
              { fixture: items, replyMd: LONG_SCRIPTED_REPLY }
            )
            await waitMainReady(page)
            await cdp!.send("Emulation.setCPUThrottlingRate", { rate })
            await cdp!.send("Network.enable")
            await cdp!.send("Network.emulateNetworkConditions", {
              offline: false,
              latency: 350,
              downloadThroughput: (750 * 1024) / 8,
              uploadThroughput: (250 * 1024) / 8,
            })
            await page.evaluate(() => {
              ;(
                window as unknown as Record<string, any>
              ).__dittoSimulator.setEndpointOverride(/\/conversations/, {
                delayMs: 400,
              })
            })
            const comp = page.getByTestId("chat-composer-textarea")
            await comp.click()
            await resetProbe(page, { armed: true, watchFocus: true })
            await page.keyboard.type(
              "Typing under CPU throttle and slow net.",
              { delay: 14 }
            )
            await page.evaluate(() => {
              const sim = (window as unknown as Record<string, any>)
                .__dittoSimulator
              void sim.invalidateConversations()
              void sim.refetchChatSidebar()
            })
            await page.waitForTimeout(350)
            await setWatchFocus(page, false)
            await page.keyboard.press("Enter")
            await page.waitForTimeout(250)
            await comp.click().catch(() => undefined)
            await setWatchFocus(page, true)
            await page.keyboard.type("Still typing under CPU load!", {
              delay: 16,
            })
            await page
              .locator('[data-streaming="true"]')
              .waitFor({ state: "hidden", timeout: 35_000 })
              .catch(() => undefined)
            await page.waitForTimeout(600)
            await cdp!.send("Emulation.setCPUThrottlingRate", { rate: 1 })
            return summarizeProbe(await readProbe(page))
          } finally {
            await context.close()
          }
        },
      })
    }
  }

  // ---- WAVE 1: s6 (visibility / blur / focus / 2nd tab) ----
  scenarios.push({
    id: "W1-s6-visibility-blur-focus",
    viewport: "1440x900",
    serial: true,
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page, cdp } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildRichLongFixture(180)
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("Visibility", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page)
        await page.getByTestId("chat-composer-textarea").click()
        await page.keyboard.type("Draft before tab switch", { delay: 8 })
        await resetProbe(page, { armed: true, watchFocus: false })
        for (let c = 1; c <= 3; c += 1) {
          if (cdp)
            await cdp
              .send("Emulation.setFocusEmulationEnabled", { enabled: false })
              .catch(() => undefined)
          await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", {
              configurable: true,
              get: () => "hidden",
            })
            Object.defineProperty(document, "hidden", {
              configurable: true,
              get: () => true,
            })
            document.dispatchEvent(new Event("visibilitychange"))
            window.dispatchEvent(new Event("blur"))
            window.dispatchEvent(
              new PageTransitionEvent("pagehide", { persisted: true })
            )
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            void sim.invalidateConversations()
            void sim.refetchFeatures()
          })
          await page.waitForTimeout(450)
          await page.evaluate(() => {
            Object.defineProperty(document, "visibilityState", {
              configurable: true,
              get: () => "visible",
            })
            Object.defineProperty(document, "hidden", {
              configurable: true,
              get: () => false,
            })
            document.dispatchEvent(new Event("visibilitychange"))
            window.dispatchEvent(
              new PageTransitionEvent("pageshow", { persisted: true })
            )
            window.dispatchEvent(new Event("focus"))
          })
          if (cdp)
            await cdp
              .send("Emulation.setFocusEmulationEnabled", { enabled: true })
              .catch(() => undefined)
          await page.waitForTimeout(450)
        }
        const page2 = await context.newPage()
        await page2.goto("about:blank")
        await page2.bringToFront()
        await page.waitForTimeout(500)
        await page.evaluate(
          () =>
            void (
              window as unknown as Record<string, any>
            ).__dittoSimulator.invalidateConversations()
        )
        await page.waitForTimeout(400)
        await page.bringToFront()
        await page.waitForTimeout(500)
        await page2.close()
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  // ---- WAVE 2: Forensic edge cases ----
  scenarios.push({
    id: "W2-1-error-noclick",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(() => {
          ;(window as unknown as Record<string, any>).__SOLID_PULSE__?.run?.(
            "scenario.select",
            { name: "agent-chat-error" }
          )
          ;(
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-history-long")
        })
        await waitMainReady(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.getByTestId("chat-composer-textarea").click()
        await page.keyboard.type("Testing error with zero clicks", { delay: 8 })
        await page.keyboard.press("Enter")
        await page.waitForTimeout(2600)
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W2-2-dropdown-offscreen-escape",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(() =>
          (
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-history-long")
        )
        await waitMainReady(page)
        const latest = page.locator(
          '.message-pair[data-message-id="sim-long-40"]'
        )
        await latest.hover()
        await page.waitForTimeout(150)
        const morePos = await page.evaluate(() => {
          const btn = document.querySelector<HTMLElement>(
            '.message-pair[data-message-id="sim-long-40"] button[aria-expanded]'
          )
          if (!btn) return null
          const r = btn.getBoundingClientRect()
          return r.height > 0
            ? {
                cx: Math.round(r.left + r.width / 2),
                cy: Math.round(r.top + r.height / 2),
              }
            : null
        })
        if (morePos) await page.mouse.click(morePos.cx, morePos.cy)
        await page.waitForTimeout(200)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.evaluate(() => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          sim.appendFeedFixture(
            "sim-history-long",
            Array.from({ length: 6 }, (_, i) => ({
              id: `push-off-${i}`,
              timestamp: new Date().toISOString(),
              input: [{ type: "text", content: `Incoming ${i}` }],
              output: [
                {
                  type: "text",
                  content: "Tall response pushing trigger offscreen. ".repeat(
                    14
                  ),
                },
              ],
            }))
          )
          return sim.invalidateConversations()
        })
        await page.waitForTimeout(500)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(400)
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W2-3-cards-reset-queries",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildAutomationFixture(100, 95, "w2")
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("W2 Cards Reset", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.evaluate(async () => {
          const qc = (window as unknown as Record<string, any>)
            .__dittoQueryClient
          if (qc) {
            await qc.resetQueries({
              predicate: (q: { queryKey: unknown }) => {
                const k = JSON.stringify(q.queryKey)
                return k.includes("feedback") || k.includes("automation")
              },
            })
          }
        })
        await page.waitForTimeout(500)
        const resetSnap = await readProbe(page)
        const resetResult = summarizeProbe(resetSnap)
        const extraFailures = resetResult.failures.map(
          (f) => `resetQueries: ${f}`
        )
        const editPos = await wheelButtonIntoView(page, "Edit", { last: true })
        await waitScrollSettled(page)
        if (!editPos) {
          return summarizeProbe(resetSnap, [
            ...extraFailures,
            "Edit/Cancel flow never ran (Edit button not found or not clickable in viewport)",
          ])
        }
        const settledEdit = await wheelButtonIntoView(page, "Edit", {
          last: true,
        })
        if (!settledEdit) {
          return summarizeProbe(resetSnap, [
            ...extraFailures,
            "Edit/Cancel flow never ran (Edit button left viewport after scroll settle)",
          ])
        }
        await page.mouse.click(settledEdit.cx, settledEdit.cy)
        await page.waitForTimeout(700)
        const cancelPos = await wheelButtonIntoView(page, "Cancel")
        await waitScrollSettled(page)
        if (!cancelPos) {
          return summarizeProbe(resetSnap, [
            ...extraFailures,
            "Edit/Cancel flow never ran (Cancel button not found after clicking Edit)",
          ])
        }
        const settledCancel = await wheelButtonIntoView(page, "Cancel")
        if (!settledCancel) {
          return summarizeProbe(resetSnap, [
            ...extraFailures,
            "Edit/Cancel flow never ran (Cancel button left viewport after scroll settle)",
          ])
        }
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.mouse.click(settledCancel.cx, settledCancel.cy)
        await page.waitForTimeout(500)
        return summarizeProbe(await readProbe(page), extraFailures)
      } finally {
        await context.close()
      }
    },
  })

  // ---- WAVE 2: W2-6a (Connector mid-history reset + focus — TARGET OF DITTO-3700) ----
  scenarios.push({
    id: "W2-6a-connector-mid-reset",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(async () => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          await sim.seedConnectorThread("external:telegram-sim-1", 200)
          sim.openThread("external:telegram-sim-1")
        })
        await page.waitForFunction(
          () => {
            const el = document.querySelector<HTMLElement>(
              ".connector-chat-scroll, .v2-connector-chat-scroll"
            )
            return (
              !!el &&
              el.scrollHeight - el.clientHeight > 400 &&
              el.scrollTop > 100
            )
          },
          undefined,
          { timeout: 20_000 }
        )
        await page.waitForTimeout(250)
        const box = await page
          .locator(".connector-chat-scroll, .v2-connector-chat-scroll")
          .first()
          .boundingBox()
        if (box) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
          for (let i = 0; i < 8; i += 1) {
            await page.mouse.wheel(0, -300)
            await page.waitForTimeout(70)
          }
        }
        await waitScrollSettled(page)
        const connComp = page
          .locator(
            "textarea.connector-composer-field, textarea.v2-connector-composer-field, .connector-composer textarea"
          )
          .first()
        await connComp.click()
        const before = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: true })
        await page.evaluate(async () => {
          await (
            window as unknown as Record<string, any>
          ).__dittoSimulator.resetConnectorMessages("external:telegram-sim-1")
        })
        await page.waitForTimeout(850)
        const after = await readSample(page)
        const snap = await readProbe(page)
        const failures: string[] = []
        if (Math.abs(after.raw - before.raw) > 80) {
          failures.push(
            `mid-history position drifted: ${before.raw} -> ${after.raw}`
          )
        }
        const removals = snap.mutations.filter(
          (m) => m.kind === "removed" && m.tag.includes("connector-chat")
        )
        if (removals.length > 0) {
          failures.push(
            `ConnectorChatSurface unmounted (${removals.length} removals)`
          )
        }
        if (!after.composerFocused) {
          failures.push(`composer lost focus (active=${after.activeEl})`)
        }
        return summarizeProbe(snap, failures)
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W2-6b-connector-mid-modal",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(async () => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          await sim.seedConnectorThread("external:telegram-sim-1", 200)
          sim.openThread("external:telegram-sim-1")
        })
        await page.waitForFunction(
          () => {
            const el = document.querySelector<HTMLElement>(
              ".connector-chat-scroll, .v2-connector-chat-scroll"
            )
            return (
              !!el &&
              el.scrollHeight - el.clientHeight > 400 &&
              el.scrollTop > 100
            )
          },
          undefined,
          { timeout: 20_000 }
        )
        const box = await page
          .locator(".connector-chat-scroll, .v2-connector-chat-scroll")
          .first()
          .boundingBox()
        if (box) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
          for (let i = 0; i < 8; i += 1) {
            await page.mouse.wheel(0, -300)
            await page.waitForTimeout(70)
          }
        }
        await waitScrollSettled(page)
        const before = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.keyboard.press("Control+k")
        await page.waitForTimeout(350)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(350)
        const after = await readSample(page)
        const failures: string[] = []
        if (Math.abs(after.raw - before.raw) > 40) {
          failures.push(
            `modal inert drifted connector scroll: ${before.raw} -> ${after.raw}`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  for (const follow of [false, true]) {
    scenarios.push({
      id: `W2-7a-composer-overflow-follow-${follow ? "on" : "off"}`,
      viewport: "1440x900",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine
        )
        try {
          await page.evaluate(async (f) => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            if (f) await sim.setFlags({ composer_scroll_follow: true })
            sim.openThread("sim-history-long")
          }, follow)
          await waitMainReady(page)
          await page.getByTestId("chat-composer-textarea").click()
          await resetProbe(page, { armed: true, watchFocus: true })
          for (let i = 1; i <= 14; i += 1) {
            await page.keyboard.type(`Paragraph ${i}: overflowing composer.`, {
              delay: 2,
            })
            await page.keyboard.press("Shift+Enter")
          }
          await page.evaluate(() => {
            for (let k = 0; k < 4; k += 1) {
              document.execCommand(
                "insertText",
                false,
                `\nDictated phrase ${k}: verifying composer scroll stability.`
              )
            }
          })
          await page.waitForTimeout(250)
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  scenarios.push({
    id: "W2-7b-steered-midstream",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate((md) => {
          ;(
            window as unknown as Record<string, unknown>
          ).__dittoSimReplyMarkdown = md
          ;(
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-history-long")
        }, LONG_SCRIPTED_REPLY)
        await waitMainReady(page)
        const comp = page.getByTestId("chat-composer-textarea")
        await comp.click()
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.keyboard.type("First prompt for steered follow-up", {
          delay: 6,
        })
        await page.keyboard.press("Enter")
        await page.waitForTimeout(500)
        await comp.click()
        await page.keyboard.type("Second steered prompt mid-stream", {
          delay: 6,
        })
        await page.keyboard.press("Enter")
        await page.waitForTimeout(250)
        await comp.click()
        await page.keyboard.type("Third draft while queued runs", { delay: 8 })
        await page
          .locator('[data-streaming="true"]')
          .waitFor({ state: "hidden", timeout: 25_000 })
          .catch(() => undefined)
        await page.waitForTimeout(500)
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W2-7c-feed-mid-modal",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(() =>
          (
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-history-long")
        )
        await waitMainReady(page)
        const box = await page.locator(".messages-scroll-view").boundingBox()
        if (box) {
          await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
          for (let i = 0; i < 6; i += 1) {
            await page.mouse.wheel(0, -240)
            await page.waitForTimeout(70)
          }
        }
        await waitScrollSettled(page)
        const before = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.keyboard.press("Control+k")
        await page.waitForTimeout(350)
        await page.keyboard.press("Escape")
        await page.waitForTimeout(350)
        const after = await readSample(page)
        const failures: string[] = []
        if (Math.abs(after.raw - before.raw) > 40) {
          failures.push(
            `modal inert drifted feed scroll: ${before.raw} -> ${after.raw}`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W2-7d-mobile-kb-midhistory",
    viewport: "390x844",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine,
        { width: 390, height: 844 }
      )
      try {
        await page.evaluate(() =>
          (
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-history-long")
        )
        await waitMainReady(page)
        await allowScroll(page, 300)
        await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>(
            ".messages-scroll-view"
          )!
          el.scrollTop = -500
          el.dispatchEvent(new Event("scroll", { bubbles: true }))
        })
        await page.waitForTimeout(200)
        const before = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.evaluate(() => document.body.classList.add("kb-open"))
        await page.setViewportSize({ width: 390, height: 510 })
        await page.waitForTimeout(300)
        await page.setViewportSize({ width: 390, height: 844 })
        await page.evaluate(() => document.body.classList.remove("kb-open"))
        await page.waitForTimeout(300)
        const after = await readSample(page)
        const failures: string[] = []
        if (Math.abs(after.raw - before.raw) > 60) {
          failures.push(
            `mobile KB mid-history drifted: ${before.raw} -> ${after.raw}`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  for (const tid of [
    "sim-long-approval-card",
    "sim-agent-activity-run",
    "sim-usage-footer-race",
  ]) {
    scenarios.push({
      id: `W2-7e-${tid}`,
      viewport: "1440x900",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine
        )
        try {
          await page.evaluate(
            (id) =>
              (
                window as unknown as Record<string, any>
              ).__dittoSimulator.openThread(id),
            tid
          )
          await page.waitForTimeout(600)
          await resetProbe(page, { armed: true, watchFocus: false })
          const comp = page.getByTestId("chat-composer-textarea")
          if (await comp.isVisible().catch(() => false)) {
            await comp.click()
            await page.keyboard.type(`Typing on ${tid}`, { delay: 10 })
            await page.waitForTimeout(350)
          }
          return summarizeProbe(await readProbe(page))
        } finally {
          await context.close()
        }
      },
    })
  }

  // ---- WAVE 3: Live populated GroupChatSurface + approvals + empty thread ----
  scenarios.push({
    id: "W3-1-groupchat-suite",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const fx = makeGroupChatFixtures()
        await page.evaluate(async (fixtures) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          sim.setEndpointOverride(/^\/api\/v5\/group-chats(\?.*)?$/, {
            status: 200,
            body: fixtures.list,
          })
          for (const [id, gc] of Object.entries(fixtures.byId)) {
            const esc = encodeURIComponent(id).replace(
              /[.*+?^${}()|[\]\\]/g,
              "\\$&"
            )
            sim.setEndpointOverride(
              new RegExp(`^/api/v5/group-chats/${esc}(\\?.*)?$`),
              {
                status: 200,
                body: gc,
              }
            )
            sim.setEndpointOverride(
              new RegExp(`^/api/v5/group-chats/${esc}/messages(\\?.*)?$`),
              { status: 200, body: fixtures.msgsById[id] }
            )
          }
          await sim.setFlags({ agent_group_chats: true })
        }, fx)
        await page.waitForTimeout(800)
        const failures: string[] = []
        const alphaBtn = page.locator('[data-group-chat-id="group:mx-alpha"]')
        const betaBtn = page.locator('[data-group-chat-id="group:mx-beta"]')
        const gammaBtn = page.locator('[data-group-chat-id="group:mx-gamma"]')

        // Cold open Alpha (30 msgs)
        await resetProbe(page, { armed: true, watchFocus: false })
        await alphaBtn.click()
        await page
          .locator('[data-testid="group-chat-surface"]')
          .waitFor({ state: "visible", timeout: 10_000 })
        await page.waitForTimeout(600)
        const s1a = await readSample(page)
        if (s1a.max > 150 && s1a.fromBot > 120) {
          failures.push(`cold open Alpha not at bottom: fromBot=${s1a.fromBot}`)
        }

        // Same-count switch Alpha(30) -> Beta(30)
        await allowScroll(page, 600)
        await betaBtn.click()
        await page.waitForTimeout(600)
        const s1b = await readSample(page)
        if (s1b.max > 150 && s1b.fromBot > 120) {
          failures.push(
            `same-count Alpha->Beta not at bottom: fromBot=${s1b.fromBot}`
          )
        }

        // Beta at top -> switch to cached Alpha(30)
        await allowScroll(page, 700)
        await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>(".group-chat-messages")
          if (el) el.scrollTop = 0
        })
        await page.waitForTimeout(200)
        await alphaBtn.click()
        await page.waitForTimeout(600)
        const s1b2 = await readSample(page)
        if (s1b2.max > 150 && s1b2.fromBot > 120) {
          failures.push(
            `Beta(top)->Alpha(cached) not at bottom: fromBot=${s1b2.fromBot}`
          )
        }

        // Unmount & cached reopen Alpha
        await allowScroll(page, 700)
        await page.evaluate(() =>
          (
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-history-long")
        )
        await waitMainReady(page)
        await allowScroll(page, 700)
        await alphaBtn.click()
        await page
          .locator('[data-testid="group-chat-surface"]')
          .waitFor({ state: "visible", timeout: 10_000 })
        await page.waitForTimeout(600)
        const s1c = await readSample(page)
        if (s1c.max > 150 && s1c.fromBot > 120) {
          failures.push(
            `cached reopen Alpha not at bottom: fromBot=${s1c.fromBot}`
          )
        }

        // Typing + group streaming in Alpha
        const gcInput = page.getByTestId("group-chat-composer-input")
        await gcInput.click()
        await resetProbe(page, { armed: true, watchFocus: true })
        await page.keyboard.type("Typing while group streams", { delay: 10 })
        await page.evaluate(() => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          sim.emitChatFrame({
            type: "group.stream.start",
            threadID: "group:mx-alpha",
            streamID: "gs-mx",
            chatAgentID: "main",
            agentTitle: "Ditto",
          })
          for (let k = 1; k <= 8; k += 1) {
            setTimeout(() => {
              sim.emitChatFrame({
                type: "group.stream.delta",
                threadID: "group:mx-alpha",
                streamID: "gs-mx",
                chatAgentID: "main",
                agentTitle: "Ditto",
                content: `Group chunk ${k}. `.repeat(5),
              })
            }, k * 60)
          }
          setTimeout(() => {
            sim.emitChatFrame({
              type: "group.stream.done",
              threadID: "group:mx-alpha",
              streamID: "gs-mx",
              chatAgentID: "main",
            })
          }, 600)
        })
        await page.waitForTimeout(950)

        // Diff-count switch Alpha(30) -> Gamma(40) + send
        await setWatchFocus(page, false)
        await allowScroll(page, 700)
        await gammaBtn.click()
        await page.waitForTimeout(600)
        const s1e = await readSample(page)
        if (s1e.max > 150 && s1e.fromBot > 120) {
          failures.push(
            `diff-count Alpha->Gamma not at bottom: fromBot=${s1e.fromBot}`
          )
        }
        await page.evaluate(() => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const esc = encodeURIComponent("group:mx-gamma").replace(
            /[.*+?^${}()|[\]\\]/g,
            "\\$&"
          )
          sim.setEndpointOverride(
            new RegExp(`^/api/v5/group-chats/${esc}/messages$`),
            {
              method: "POST",
              status: 201,
              body: {
                id: "group:mx-gamma-m-41",
                threadId: "group:mx-gamma",
                threadUserId: "sim-user-001",
                authorType: "human",
                authorUid: "sim-user-001",
                authorAgentId: "",
                authorAgentKgId: "",
                authorName: "Maya Rivera",
                authorUsername: "mayarivera",
                content: "New msg #41",
                replyToMessageId: "",
                turnRootMessageId: "",
                hop: 0,
                mentionedAgentIds: [],
                status: "sent",
                clientMessageId: "",
                createdAt: new Date().toISOString(),
              },
            }
          )
        })
        await gcInput.click()
        await page.keyboard.type("New msg #41", { delay: 8 })
        await page.keyboard.press("Enter")
        await page.waitForTimeout(600)
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W3-4b-standing-approval-radio",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(() =>
          (
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-long-approval-card")
        )
        await page.waitForTimeout(600)
        const pos = await page.evaluate(() => {
          const el = document.querySelector<HTMLElement>(
            ".messages-scroll-view [role='radio']"
          )
          const sc = document.querySelector<HTMLElement>(
            ".messages-scroll-view"
          )
          if (!el || !sc) return null
          const r = el.getBoundingClientRect()
          const sr = sc.getBoundingClientRect()
          return r.top >= sr.top + 8 && r.bottom <= sr.bottom - 8
            ? {
                cx: Math.round(r.left + r.width / 2),
                cy: Math.round(r.top + r.height / 2),
              }
            : null
        })
        if (pos) {
          await page.mouse.click(pos.cx, pos.cy)
          await page.waitForTimeout(120)
          await resetProbe(page, { armed: true, watchFocus: false })
          await page.keyboard.press("ArrowDown")
          await page.waitForTimeout(150)
          await page.keyboard.press("ArrowUp")
          await page.waitForTimeout(150)
        }
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W3-4c-empty-thread-simtools",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate((md) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          ;(
            window as unknown as Record<string, unknown>
          ).__dittoSimReplyMarkdown = md
          const tid = sim.seedFeedFixture("Empty Thread", [])
          sim.openThread(tid)
        }, LONG_SCRIPTED_REPLY)
        await page.waitForTimeout(400)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.getByTestId("chat-composer-textarea").click()
        await page.keyboard.type("sim:tools first message on empty thread", {
          delay: 8,
        })
        await page.keyboard.press("Enter")
        await page
          .locator('[data-streaming="true"]')
          .waitFor({ state: "hidden", timeout: 25_000 })
          .catch(() => undefined)
        await page.waitForTimeout(550)
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  // ---- WAVE 4: Card Edit->Cancel mid & near-top, Feedback draft, Search reveal, Message Edit ----
  scenarios.push({
    id: "W4-1a-auto-mid-120-card118",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildAutomationFixture(120, 118, "w4m")
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("W4 Mid Card", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page)
        const editPos = await wheelButtonIntoView(page, "Edit", { last: true })
        if (!editPos)
          return {
            frames: 0,
            jumps: 0,
            chatWrites: 0,
            detaches: 0,
            focusDrops: 0,
            failures: ["Edit button not found"],
          }
        await page.mouse.click(editPos.cx, editPos.cy)
        await page.waitForTimeout(750)
        const cancelPos = await wheelButtonIntoView(page, "Cancel")
        if (!cancelPos)
          return {
            frames: 0,
            jumps: 0,
            chatWrites: 0,
            detaches: 0,
            focusDrops: 0,
            failures: ["Cancel button not found"],
          }
        const beforeCancel = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.mouse.click(cancelPos.cx, cancelPos.cy)
        await page.waitForTimeout(550)
        const afterCancel = await readSample(page)
        const failures: string[] = []
        if (Math.abs(afterCancel.fromTop - beforeCancel.fromTop) > 40) {
          failures.push(
            `mid-history cancel drifted fromTop: ${beforeCancel.fromTop} -> ${afterCancel.fromTop}`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  // TARGET OF DITTO-3698
  scenarios.push({
    id: "W4-1b-auto-neartop-10-card5",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildAutomationFixture(10, 5, "w4t")
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("W4 NearTop Card", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page, 500)
        const editPos = await wheelButtonInViewNearTop(page, "Edit", 650)
        if (!editPos) {
          return {
            frames: 0,
            jumps: 0,
            chatWrites: 0,
            detaches: 0,
            focusDrops: 0,
            failures: ["Edit button not in viewport at fromTop band"],
          }
        }
        await page.waitForTimeout(200)
        await page.mouse.click(editPos.cx, editPos.cy)
        await page.waitForTimeout(800)
        const beforeCancel = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        const cancelClicked = await clickButtonInViewport(page, "Cancel", {
          exact: true,
        })
        if (!cancelClicked) {
          return {
            frames: 0,
            jumps: 0,
            chatWrites: 0,
            detaches: 0,
            focusDrops: 0,
            failures: ["Cancel button not in viewport"],
          }
        }
        await page.waitForTimeout(550)
        const afterCancel = await readSample(page)
        const failures: string[] = []
        if (
          afterCancel.fromTop <= 40 ||
          Math.abs(afterCancel.fromTop - beforeCancel.fromTop) > 40
        ) {
          failures.push(
            `near-top shrink jumped: fromTop ${beforeCancel.fromTop} -> ${afterCancel.fromTop}, firstRow ${beforeCancel.firstRow} -> ${afterCancel.firstRow}`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W4-2-feedback-pending-review-send",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(() => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const draft = {
            id: "w4-fb-draft-mx",
            userId: "sim-user-001",
            category: "bug",
            status: "draft",
            title: "Chat scroll jumps to top",
            summary: "Pending draft review and submit test",
            createdAt: new Date().toISOString(),
            userMessageQuote: "jumped",
            expectedBehavior: "Stay at latest",
            actualBehavior: "Checking",
            impact: "medium",
            requestedFollowUp: true,
            reproductionSteps: ["Send feedback"],
            attachments: [],
            engineering: null,
            draftRevision: 1,
            ticketNumber: null,
          }
          sim.setEndpointOverride(
            /^\/api\/v4\/users\/[^/]+\/feedback-reports\/w4-fb-draft-mx(\?.*)?$/,
            { method: "GET", status: 200, body: draft }
          )
          sim.setEndpointOverride(
            /^\/api\/v4\/users\/[^/]+\/feedback-reports\/w4-fb-draft-mx\/submit(\?.*)?$/,
            {
              method: "POST",
              status: 200,
              body: { ...draft, status: "submitted", ticketNumber: 4775 },
            }
          )
          sim.openThread("sim-history-long")
        })
        await waitMainReady(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.evaluate(() => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          sim.appendFeedFixture("sim-history-long", [
            {
              id: "w4-fb-pair",
              timestamp: new Date().toISOString(),
              input: [{ type: "text", content: "File a bug report" }],
              output: [
                {
                  type: "tool_call",
                  content: "",
                  toolCall: {
                    id: "tc-w4-fb",
                    name: "file_feedback_for_team",
                    args: "{}",
                  },
                },
                {
                  type: "tool_result",
                  content: "",
                  toolCallResponse: {
                    id: "tc-w4-fb",
                    output: JSON.stringify({
                      kind: "feedback_proposal",
                      status: "draft",
                      message: "Draft ready",
                      draftId: "w4-fb-draft-mx",
                      draftRevision: 1,
                      attachments: [],
                      spec: {
                        category: "bug",
                        title: "Chat scroll jumps to top",
                        summary: "Checking",
                        sourceToolCallId: "tc-w4-fb",
                      },
                    }),
                  },
                },
                { type: "text", content: "Drafted below." },
              ],
            },
          ])
          return sim.invalidateConversations()
        })
        await page.waitForTimeout(700)
        const revOk = await clickButtonInViewport(page, "Review", {
          last: true,
          exact: true,
        })
        if (revOk) {
          await page.waitForTimeout(400)
          await page.keyboard.press("Escape")
          await page.waitForTimeout(400)
        }
        const sendOk = await clickButtonInViewport(page, "Send to team", {
          last: true,
        })
        if (sendOk) await page.waitForTimeout(700)
        const failures: string[] = []
        if (!revOk || !sendOk) {
          failures.push(
            `feedback buttons missing in viewport (rev=${revOk}, send=${sendOk})`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  // TARGET OF DITTO-3699 (from bottom AND from mid-history, works identically on Chromium & WebKit!)
  for (const mode of ["bottom", "mid"] as const) {
    scenarios.push({
      id: `W4-3${mode === "bottom" ? "a" : "b"}-search-reveal-${mode}`,
      viewport: "1440x900",
      run: async ({ browser, simUrl, appVersion, engine }) => {
        const { context, page } = await bootPage(
          browser,
          simUrl,
          appVersion,
          engine
        )
        try {
          await page.evaluate(() =>
            (
              window as unknown as Record<string, any>
            ).__dittoSimulator.openThread("sim-history-long")
          )
          await waitMainReady(page)
          // Open Chat Details pane directly (cross-platform, works on Chromium & WebKit)
          const pill = page.getByTestId("header-details-trigger")
          await pill.click()
          const searchInput = page
            .locator('[data-testid="chat-search-media"] input[type="search"]')
            .first()
          await searchInput.waitFor({ state: "visible", timeout: 10_000 })
          await searchInput.fill("Follow-up 36")
          const hit = page
            .locator('[data-testid="chat-search-media"] button')
            .filter({ hasText: "Follow-up 36" })
            .first()
          await hit.waitFor({ state: "visible", timeout: 10_000 })

          if (mode === "mid") {
            await allowScroll(page, 300)
            await page.evaluate(() => {
              const el = document.querySelector<HTMLElement>(
                ".messages-scroll-view"
              )!
              el.scrollTop = -500
              el.dispatchEvent(new Event("scroll", { bubbles: true }))
            })
            await page.waitForTimeout(250)
          }
          await resetProbe(page, { armed: true, watchFocus: false })
          // Reveal is an intentional scroll to the matched row: allow probe jump detector, assert target row lands in view!
          await allowScroll(page, 600)
          await hit.click()
          await page.waitForTimeout(450)
          const check = await page.evaluate(() => {
            const sc = document.querySelector<HTMLElement>(
              ".messages-scroll-view"
            )
            const target = sc?.querySelector<HTMLElement>(
              '[data-message-id="sim-long-36"]'
            )
            if (!sc || !target)
              return { inView: false, raw: 0, rowTop: 0, scTop: 0, scBot: 0 }
            const sr = sc.getBoundingClientRect()
            const rr = target.getBoundingClientRect()
            return {
              inView: rr.bottom > sr.top + 8 && rr.top < sr.bottom - 8,
              raw: Math.round(sc.scrollTop),
              rowTop: Math.round(rr.top),
              scTop: Math.round(sr.top),
              scBot: Math.round(sr.bottom),
            }
          })
          const failures: string[] = []
          if (!check.inView) {
            failures.push(
              `search hit sim-long-36 not in view after click (raw=${check.raw}, rowTop=${check.rowTop}, viewport=[${check.scTop},${check.scBot}])`
            )
          }
          return summarizeProbe(await readProbe(page), failures)
        } finally {
          await context.close()
        }
      },
    })
  }

  scenarios.push({
    id: "W4-4-message-edit-cancel",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        await page.evaluate(() =>
          (
            window as unknown as Record<string, any>
          ).__dittoSimulator.openThread("sim-history-long")
        )
        await waitMainReady(page)
        const latest = page.locator(
          '.message-pair[data-message-id="sim-long-40"]'
        )
        await latest.hover()
        await page.waitForTimeout(180)
        const more = latest.locator("button[aria-expanded]").first()
        await resetProbe(page, { armed: true, watchFocus: false })
        if (await more.isVisible().catch(() => false)) {
          await more.click()
          await page.waitForTimeout(220)
          const editItem = page
            .locator('[role="menuitem"]:has-text("Edit")')
            .first()
          if (await editItem.isVisible().catch(() => false)) {
            await editItem.click()
            await page.waitForTimeout(300)
            await page.keyboard.type(" edited inline", { delay: 8 })
            await page.keyboard.press("Escape")
            await page.waitForTimeout(300)
          }
        }
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  // ---- WAVE 5: Exact shrink-clamp & below-fold collapse while typing & real stream ----
  // TARGET OF DITTO-3698
  scenarios.push({
    id: "W5-1-neartop-shrink-clamp",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildAutomationFixture(10, 5, "w5")
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("W5-1 Shrink Clamp", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page, 500)
        const editPos = await wheelButtonInViewNearTop(page, "Edit", 650)
        if (!editPos) {
          return {
            frames: 0,
            jumps: 0,
            chatWrites: 0,
            detaches: 0,
            focusDrops: 0,
            failures: ["Edit button not in viewport"],
          }
        }
        await page.waitForTimeout(200)
        const beforeEdit = await readSample(page)
        await page.mouse.click(editPos.cx, editPos.cy)
        await page.waitForTimeout(800)
        const whileEditing = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: false })
        const cancelOk = await clickButtonInViewport(page, "Cancel", {
          exact: true,
        })
        if (!cancelOk) {
          return {
            frames: 0,
            jumps: 0,
            chatWrites: 0,
            detaches: 0,
            focusDrops: 0,
            failures: ["Cancel button not in viewport"],
          }
        }
        await page.waitForTimeout(550)
        const afterCancel = await readSample(page)
        const failures: string[] = []
        if (
          afterCancel.fromTop <= 40 ||
          Math.abs(afterCancel.fromTop - beforeEdit.fromTop) > 40 ||
          afterCancel.firstRow !== beforeEdit.firstRow
        ) {
          failures.push(
            `W5-1 jumped on shrink clamp: fromTop ${beforeEdit.fromTop}->${whileEditing.fromTop}->${afterCancel.fromTop}, firstRow ${beforeEdit.firstRow}->${afterCancel.firstRow}`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  // TARGET OF DITTO-3698
  scenarios.push({
    id: "W5-2-typing-below-fold-collapse",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildAutomationFixture(10, 9, "w5b")
        await page.evaluate((fixture) => {
          const sim = (window as unknown as Record<string, any>)
            .__dittoSimulator
          const tid = sim.seedFeedFixture("W5-2 Below Fold Collapse", fixture)
          sim.openThread(tid)
        }, items)
        await waitMainReady(page, 500)
        // Expand card near bottom (pair-9)
        const editBtn = page
          .locator(".messages-scroll-view")
          .getByRole("button", { name: /^Edit$/i })
          .last()
        await editBtn.click()
        await page.waitForTimeout(750)
        // Scroll up to fromTop band [320, 520] (pair-9 is offscreen below, ΔH ~ 847 > fromTop!)
        await wheelToFromTopBand(page, 320, 520)
        await page.waitForTimeout(250)
        const comp = page.getByTestId("chat-composer-textarea")
        await comp.click()
        await page.waitForTimeout(150)
        const beforeCollapse = await readSample(page)
        await resetProbe(page, { armed: true, watchFocus: true })
        await page.keyboard.type(
          "User typing while card below fold collapses... ",
          { delay: 10 }
        )
        await page.evaluate(() => {
          const btn = Array.from(
            document.querySelectorAll<HTMLButtonElement>(
              ".messages-scroll-view button"
            )
          ).find((b) => b.textContent?.trim() === "Cancel")
          btn?.click()
        })
        await page.waitForTimeout(150)
        await page.keyboard.type("still typing after below-fold shrink!", {
          delay: 10,
        })
        await page.waitForTimeout(450)
        const afterCollapse = await readSample(page)
        const failures: string[] = []
        if (
          afterCollapse.fromTop <= 40 ||
          Math.abs(afterCollapse.fromTop - beforeCollapse.fromTop) > 45 ||
          afterCollapse.firstRow === "w5b-pair-1"
        ) {
          failures.push(
            `W5-2 jumped on below-fold shrink: fromTop ${beforeCollapse.fromTop}->${afterCollapse.fromTop}, firstRow ${beforeCollapse.firstRow}->${afterCollapse.firstRow}`
          )
        }
        return summarizeProbe(await readProbe(page), failures)
      } finally {
        await context.close()
      }
    },
  })

  scenarios.push({
    id: "W5-3-real-simtools-typing",
    viewport: "1440x900",
    run: async ({ browser, simUrl, appVersion, engine }) => {
      const { context, page } = await bootPage(
        browser,
        simUrl,
        appVersion,
        engine
      )
      try {
        const items = buildAutomationFixture(10, 99, "w5s").slice(0, 4)
        await page.evaluate(
          ({ fixture, md }) => {
            const sim = (window as unknown as Record<string, any>)
              .__dittoSimulator
            ;(
              window as unknown as Record<string, unknown>
            ).__dittoSimReplyMarkdown = md
            const tid = sim.seedFeedFixture("W5-3 Real Stream", fixture)
            sim.openThread(tid)
          },
          { fixture: items, md: LONG_SCRIPTED_REPLY }
        )
        await page.waitForFunction(
          () =>
            document.querySelectorAll(
              ".messages-scroll-view .message-pair[data-message-id]"
            ).length >= 4,
          undefined,
          { timeout: 20_000 }
        )
        await page.waitForTimeout(250)
        const comp = page.getByTestId("chat-composer-textarea")
        await comp.click()
        await resetProbe(page, { armed: true, watchFocus: false })
        await page.keyboard.type(
          "sim:tools run four tools and stream a very long reply",
          { delay: 8 }
        )
        await page.keyboard.press("Enter")
        await page.waitForTimeout(200)
        await comp.click().catch(() => undefined)
        for (let k = 0; k < 8; k += 1) {
          await page.keyboard.type(`draft chunk ${k} `, { delay: 10 })
          await page.waitForTimeout(140)
        }
        await page
          .locator('[data-streaming="true"]')
          .waitFor({ state: "hidden", timeout: 25_000 })
          .catch(() => undefined)
        await page.waitForTimeout(600)
        return summarizeProbe(await readProbe(page))
      } finally {
        await context.close()
      }
    },
  })

  return scenarios
}

async function runPwaSwUpdateCheck(
  buildA: string,
  buildB: string,
  appVersion: string
): Promise<MatrixRow> {
  const started = Date.now()
  const rootA = resolve(buildA)
  const rootB = resolve(buildB)
  const hashA = createHash("sha256")
    .update(await readFile(join(rootA, "sw.js")))
    .digest("hex")
    .slice(0, 12)
  const hashB = createHash("sha256")
    .update(await readFile(join(rootB, "sw.js")))
    .digest("hex")
    .slice(0, 12)
  if (hashA === hashB) {
    throw new Error("PWA Build A and Build B sw.js hashes are identical")
  }

  let current = rootA
  const mime: Record<string, string> = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".mjs": "text/javascript; charset=utf-8",
    ".css": "text/css; charset=utf-8",
    ".json": "application/json",
    ".webmanifest": "application/manifest+json",
    ".svg": "image/svg+xml",
    ".png": "image/png",
    ".ico": "image/x-icon",
    ".woff2": "font/woff2",
  }
  const send = async (res: ServerResponse, root: string, reqPath: string) => {
    const file = resolve(root, `.${reqPath}`)
    if (!file.startsWith(root + sep)) {
      res.writeHead(403).end()
      return
    }
    const info = await stat(file).catch(() => undefined)
    if (!info?.isFile()) {
      if (reqPath.startsWith("/assets/") || reqPath === "/index.html") {
        res.writeHead(404).end()
        return
      }
      return send(res, root, "/index.html")
    }
    const noStore =
      reqPath === "/sw.js" ||
      reqPath === "/index.html" ||
      reqPath.endsWith(".webmanifest")
    res.writeHead(200, {
      "content-type": mime[extname(file)] ?? "application/octet-stream",
      "cache-control": noStore ? "no-cache" : "public, max-age=31536000",
    })
    res.end(await readFile(file))
  }
  const server = createServer((req, res) => {
    const u = new URL(req.url ?? "/", "http://harness.local")
    send(res, current, u.pathname === "/" ? "/index.html" : u.pathname).catch(
      () => {
        if (res.headersSent) res.destroy()
        else res.writeHead(500).end()
      }
    )
  })
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done))
  const port = (server.address() as AddressInfo).port
  const origin = `http://127.0.0.1:${port}`

  const browser = await chromium.launch({ headless: true })
  try {
    const { context, page } = await bootPage(
      browser,
      `${origin}/`,
      appVersion,
      "chromium"
    )
    try {
      // Simulator builds mock `virtual:pwa-register` as a no-op, so register
      // the generated `/sw.js` directly when the page has not registered one.
      await withTimeout(
        page.evaluate(async () => {
          const existing = await navigator.serviceWorker.getRegistration()
          if (!existing) await navigator.serviceWorker.register("/sw.js")
          await navigator.serviceWorker.ready
        }),
        20_000,
        "SW-1 serviceWorker.ready"
      )
      if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
        await page.reload({ waitUntil: "domcontentloaded" })
        await page.waitForFunction(
          () =>
            !!(window as unknown as Record<string, unknown>).__dittoSimulator,
          undefined,
          { timeout: 60_000 }
        )
      }
      await page.evaluate(() =>
        (window as unknown as Record<string, any>).__dittoSimulator.openThread(
          "sim-history-long"
        )
      )
      await waitMainReady(page)
      const comp = page.getByTestId("chat-composer-textarea")
      await comp.click()
      await page.keyboard.type("Unsent draft while SW updates", { delay: 10 })

      let reloaded = false
      page.on("framenavigated", (frame) => {
        if (frame === page.mainFrame()) reloaded = true
      })
      await resetProbe(page, { armed: true, watchFocus: true })

      current = rootB
      await page.evaluate(async () => {
        const reg = await navigator.serviceWorker.getRegistration()
        await reg?.update()
      })
      let waitingState: string | null = null
      const deadline = Date.now() + 30_000
      while (Date.now() < deadline) {
        waitingState = await page.evaluate(async () => {
          const reg = await navigator.serviceWorker.getRegistration()
          return reg?.waiting?.state ?? null
        })
        if (waitingState === "installed") break
        await page.waitForTimeout(150)
      }
      await page.keyboard.type(" — still typing while waiting SW sits idle!", {
        delay: 10,
      })
      await page.waitForTimeout(1500)
      const snap = await readProbe(page)
      const failures: string[] = []
      if (waitingState !== "installed") {
        failures.push(`waiting worker did not install (state=${waitingState})`)
      }
      if (reloaded) failures.push("unconsented page reload during SW update")
      const sum = summarizeProbe(snap, failures)
      return {
        id: "SW-1-waiting-worker-typing",
        engine: "chromium",
        viewport: "1440x900",
        throttle: 1,
        status: sum.failures.length === 0 ? "PASS" : "FAIL",
        durationMs: Date.now() - started,
        frames: sum.frames,
        jumps: sum.jumps,
        chatWrites: sum.chatWrites,
        detaches: sum.detaches,
        focusDrops: sum.focusDrops,
        detail:
          sum.failures.length === 0
            ? `CLEAN (sw ${hashA}->${hashB}, waiting=installed)`
            : sum.failures.join(" | "),
      }
    } finally {
      await context.close()
    }
  } finally {
    await browser.close()
    server.close()
  }
}

async function withTimeout<T>(
  promise: Promise<T>,
  ms: number,
  label: string
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`timeout after ${ms}ms in ${label}`)),
          ms
        )
      }),
    ])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

async function main(): Promise<number> {
  const opts = parseCli(process.argv.slice(2))
  if (!opts.simUrl) {
    console.error("error: --url or SIMULATOR_URL is required")
    return 2
  }
  const appVersion = await readAppVersion()
  const allScenarios = buildScenarios()
  const positiveControls: PositiveControlSummary[] = []
  const rows: MatrixRow[] = []

  const runEngine = async (engine: EngineName) => {
    const browserType = engine === "webkit" ? webkit : chromium
    const closeBrowser = async (b: Browser) => {
      await Promise.race([
        b.close().catch(() => undefined),
        new Promise((done) => setTimeout(done, 5_000)),
      ])
    }
    console.log(`[engine:${engine}] launching headless browser...`)
    const primaryBrowser = await browserType.launch({ headless: true })
    try {
      const pc = await withTimeout(
        runPositiveControls(primaryBrowser, opts.simUrl, appVersion, engine),
        75_000,
        `positive controls (${engine})`
      )
      positiveControls.push(pc)
      console.log(
        `[PC ${engine}] pass=${pc.pass} (PC1=${pc.pc1} PC2=${pc.pc2} PC3=${pc.pc3} PC4=${pc.pc4})`
      )

      const applicable = allScenarios.filter(
        (s) =>
          (!s.chromiumOnly || engine === "chromium") &&
          (opts.only.size === 0 || opts.only.has(s.id))
      )
      const parallelBatch = applicable.filter((s) => !s.serial)
      const serialBatch = applicable.filter((s) => s.serial)

      const execOne = async (
        browser: Browser,
        s: ScenarioDef
      ): Promise<MatrixRow> => {
        const started = Date.now()
        try {
          const out = await withTimeout(
            s.run({
              browser,
              simUrl: opts.simUrl,
              appVersion,
              engine,
            }),
            90_000,
            `${s.id} (${engine})`
          )
          const knownIssue = !opts.strict ? KNOWN_OPEN_ISSUES[s.id] : undefined
          const status: MatrixRow["status"] =
            out.failures.length === 0
              ? "PASS"
              : knownIssue
                ? "KNOWN_FAIL"
                : "FAIL"
          const row: MatrixRow = {
            id: s.id,
            engine,
            viewport: s.viewport,
            throttle: s.throttle ?? 1,
            status,
            ...(knownIssue ? { knownIssue } : {}),
            durationMs: Date.now() - started,
            frames: out.frames,
            jumps: out.jumps,
            chatWrites: out.chatWrites,
            detaches: out.detaches,
            focusDrops: out.focusDrops,
            detail:
              out.failures.length === 0 ? "CLEAN" : out.failures.join(" | "),
          }
          console.log(
            `[${row.status}] ${row.id} (${engine}, ${row.viewport}) frames=${row.frames} jumps=${row.jumps} writes=${row.chatWrites} detaches=${row.detaches} focusDrops=${row.focusDrops} :: ${row.detail.slice(0, 140)}`
          )
          return row
        } catch (err) {
          const row: MatrixRow = {
            id: s.id,
            engine,
            viewport: s.viewport,
            throttle: s.throttle ?? 1,
            status: "FAIL",
            durationMs: Date.now() - started,
            frames: 0,
            jumps: 0,
            chatWrites: 0,
            detaches: 0,
            focusDrops: 0,
            detail: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
          }
          console.log(`[FAIL] ${row.id} (${engine}) :: ${row.detail}`)
          return row
        }
      }

      // Linux Playwright WebKit deadlocks when two contexts share one WebKit
      // browser process, so each WebKit worker gets its own browser process.
      const workerCount = Math.min(
        opts.concurrency,
        Math.max(1, parallelBatch.length)
      )
      const parRows: MatrixRow[] = new Array(parallelBatch.length)
      let nextIdx = 0
      const extraBrowsers: Browser[] = []
      try {
        const workerBrowsers: Browser[] = [primaryBrowser]
        if (engine === "webkit") {
          for (let w = 1; w < workerCount; w += 1) {
            const extra = await browserType.launch({ headless: true })
            extraBrowsers.push(extra)
            workerBrowsers.push(extra)
          }
        }
        await Promise.all(
          Array.from({ length: workerCount }, async (_, workerId) => {
            const browser =
              engine === "webkit" ? workerBrowsers[workerId] : primaryBrowser
            while (true) {
              const idx = nextIdx
              nextIdx += 1
              if (idx >= parallelBatch.length) return
              parRows[idx] = await execOne(browser, parallelBatch[idx])
            }
          })
        )
      } finally {
        await Promise.all(extraBrowsers.map(closeBrowser))
      }

      const serRows: MatrixRow[] = []
      for (const s of serialBatch) {
        serRows.push(await execOne(primaryBrowser, s))
      }
      return [...parRows, ...serRows]
    } finally {
      await closeBrowser(primaryBrowser)
    }
  }

  const runEngineSubprocess = async (
    engine: EngineName
  ): Promise<{
    positiveControls: PositiveControlSummary[]
    rows: MatrixRow[]
  }> => {
    const tmpOut = join(
      tmpdir(),
      `ditto-matrix-${engine}-${process.pid}-${Date.now()}.json`
    )
    const childArgs = [
      process.argv[1],
      "--url",
      opts.simUrl,
      "--engines",
      engine,
      "--concurrency",
      String(opts.concurrency),
      "--json",
      tmpOut,
    ]
    if (opts.strict) childArgs.push("--strict")
    if (opts.only.size > 0)
      childArgs.push("--only", Array.from(opts.only).join(","))
    try {
      await new Promise<void>((resolveChild, rejectChild) => {
        const child = spawn(process.execPath, childArgs, {
          stdio: "inherit",
          // Parent owns the single SW-1 check; strip PWA env vars so engine
          // subprocesses never duplicate it.
          env: { ...process.env, PWA_BUILD_A: "", PWA_BUILD_B: "" },
        })
        child.once("error", rejectChild)
        child.once("close", (code) => {
          if (code === 0 || code === 1) resolveChild()
          else rejectChild(new Error(`${engine} worker exited with ${code}`))
        })
      })
      const parsed = JSON.parse(await readFile(tmpOut, "utf8")) as MatrixReport
      return {
        positiveControls: parsed.positiveControls,
        rows: parsed.rows,
      }
    } finally {
      await rm(tmpOut, { force: true }).catch(() => undefined)
    }
  }

  // Playwright under Bun hangs WebKit page.goto when Chromium and WebKit launch
  // sequentially inside the same process, so multi-engine runs isolate each
  // engine in its own subprocess and merge into one unified report.
  if (opts.engines.length > 1) {
    for (const engine of opts.engines) {
      const sub = await runEngineSubprocess(engine)
      positiveControls.push(...sub.positiveControls)
      rows.push(...sub.rows)
    }
  } else {
    for (const engine of opts.engines) {
      const batch = await runEngine(engine)
      rows.push(...batch)
    }
  }

  if (
    opts.pwaA &&
    opts.pwaB &&
    (opts.only.size === 0 || opts.only.has("SW-1-waiting-worker-typing"))
  ) {
    let swRow: MatrixRow
    try {
      swRow = await withTimeout(
        runPwaSwUpdateCheck(opts.pwaA, opts.pwaB, appVersion),
        90_000,
        "SW-1-waiting-worker-typing"
      )
    } catch (err) {
      swRow = {
        id: "SW-1-waiting-worker-typing",
        engine: "chromium",
        viewport: "1440x900",
        throttle: 1,
        status: "FAIL",
        durationMs: 0,
        frames: 0,
        jumps: 0,
        chatWrites: 0,
        detaches: 0,
        focusDrops: 0,
        detail: `ERROR: ${err instanceof Error ? err.message : String(err)}`,
      }
    }
    console.log(
      `[${swRow.status}] ${swRow.id} (chromium) frames=${swRow.frames} jumps=${swRow.jumps} writes=${swRow.chatWrites} focusDrops=${swRow.focusDrops} :: ${swRow.detail}`
    )
    rows.push(swRow)
  }

  const pcFailed = positiveControls.filter((pc) => !pc.pass).length
  const passed = rows.filter((r) => r.status === "PASS").length
  const knownFailed = rows.filter((r) => r.status === "KNOWN_FAIL").length
  const failed = rows.filter((r) => r.status === "FAIL").length
  const report: MatrixReport = {
    timestamp: new Date().toISOString(),
    simUrl: opts.simUrl,
    strict: opts.strict,
    engines: opts.engines,
    positiveControls,
    totalRuns: rows.length + positiveControls.length * 4,
    passed,
    knownFailed,
    failed,
    rows,
  }

  if (opts.jsonOut) {
    await mkdir(dirname(resolve(opts.jsonOut)), { recursive: true })
    await writeFile(
      resolve(opts.jsonOut),
      JSON.stringify(report, null, 2),
      "utf8"
    )
  }

  console.log(
    `\nMatrix summary: totalRuns=${report.totalRuns} scenarios=${rows.length} passed=${passed} knownFailed=${knownFailed} failed=${failed} pcPassed=${positiveControls.every((p) => p.pass)}`
  )
  return failed > 0 || pcFailed > 0 ? 1 : 0
}

if (import.meta.main) {
  main()
    .then((code) => process.exit(code))
    .catch((err) => {
      console.error(err)
      process.exit(1)
    })
}
