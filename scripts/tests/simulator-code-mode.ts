#!/usr/bin/env bun
/**
 * Ditto Code mode (`/code`) against the simulator:
 *   bun run build:simulator && node --experimental-strip-types scripts/tests/start-simulator-preview.ts
 *   SIMULATOR_URL=<url> bun scripts/tests/simulator-code-mode.ts
 *
 * Covers the onboarding gate's states, project grouping in the task panel,
 * the organize menu's one-list mode, starting a task from the chat composer in
 * a multi-repository workspace ("Where am I working?"), picking a project, and
 * renaming a project.
 */
import { strict as assert } from "node:assert"
import { chromium, type Page } from "playwright"

const BASE = process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001"
const browser = await chromium.launch({ headless: true })

// Each state gets a fresh context: the app persists its query cache, so a
// reload would otherwise rehydrate the previous state's GitHub answer.
async function openCode(query: string): Promise<Page> {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  })
  const page = await context.newPage()
  await page.goto(`${BASE}/code?${query}`, { timeout: 300_000 })
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 300_000,
  })
  await page.evaluate(() => window.__dittoSimulator!.openCode())
  await page.locator('[data-main-surface="code"]').waitFor({ timeout: 60_000 })
  return page
}

/** Organize → Group tasks → <choice>. Kobalte submenus re-mount while they
 * animate in, so open by click and retry a transient miss. */
async function chooseGrouping(page: Page, choice: string): Promise<void> {
  const panel = page.locator('nav[aria-label="Code tasks"]')
  for (let attempt = 1; ; attempt++) {
    try {
      await panel.getByRole("button", { name: "Organize code tasks" }).click()
      await page.getByText("Group tasks").click()
      const item = page.getByRole("menuitemradio", { name: choice })
      await item.waitFor({ timeout: 5_000 })
      await page.waitForTimeout(300)
      await item.click({ timeout: 5_000 })
      return
    } catch (error) {
      if (attempt >= 3) throw error
      await page.keyboard.press("Escape")
      await page.keyboard.press("Escape")
    }
  }
}

type LegacyFrame = {
  t: number
  dist: number
  top: number
  transcriptTop: number
  replies: number
  placeholder: string | null
  jump: boolean
  done: boolean
}

/**
 * A Ditto Code task on the legacy (non-Router) path, as production runs it
 * until the Router canary: pi, replayed in the simulator from a real run's
 * events (src/simulator/piJobFixture.ts). Sampled after every paint:
 * - the reply ends on pi's answer, with its `Assistant` and `Reasoning`
 *   fragments read as prose — never the raw session log pi's runner stores
 *   as the job's output, never "Reasoning — No result recorded" rows;
 * - a reader at the bottom follows the run; scrolled up they stay put, with a
 *   "Jump to latest"; back at the bottom they follow again;
 * - nothing shifts the transcript when the run completes ("View project in
 *   Files" and "Files produced" used to be inserted above it);
 * - the Steer bar stops saying "Agent is starting up…" once the agent's
 *   first reply is on screen;
 * - the Code panel's row leaves Running when the run ends;
 * - loading /code opens the new-task start view, not the last task.
 */
async function checkLegacyPiTask(viewport: { width: number; height: number }) {
  const label = `${viewport.width}x${viewport.height}`
  const desktop = viewport.width >= 1024
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  const query = "simGitHub=ready&simCodeTasks=1"
  await page.goto(`${BASE}/code?${query}`, { timeout: 300_000 })
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 300_000,
  })
  await page.evaluate(() => window.__dittoSimulator!.openCode())
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor({ timeout: 60_000 })
  await page.getByTestId("code-workspace-picker").click()
  await page.getByTestId("code-workspace-none").click()
  await composer.fill("Write four small Python scripts and run each one")
  await composer.press("Enter")
  const transcript = page.getByTestId("job-transcript")
  await transcript.waitFor({ timeout: 30_000 })
  await page.evaluate(() => {
    const view = document.querySelector<HTMLElement>(".v2-code-surface-main")!
    const frames: LegacyFrame[] = []
    ;(window as unknown as { __legacyFrames: LegacyFrame[] }).__legacyFrames =
      frames
    // After the frame's paint, skipping a frame whose DOM changed after it
    // began (that state was not painted yet).
    let changedSinceFrame = false
    new MutationObserver(() => {
      changedSinceFrame = true
    }).observe(view, {
      attributes: true,
      characterData: true,
      childList: true,
      subtree: true,
    })
    const channel = new MessageChannel()
    channel.port1.onmessage = () => {
      if (changedSinceFrame) return
      const tr = view.querySelector<HTMLElement>("[data-testid=job-transcript]")
      if (!tr) return
      const steer = view.querySelector<HTMLInputElement>(
        ".v2-code-task-view input[type=text]"
      )
      frames.push({
        t: performance.now(),
        dist: view.scrollHeight - view.clientHeight - view.scrollTop,
        top: view.scrollTop,
        transcriptTop:
          tr.getBoundingClientRect().top -
          view.getBoundingClientRect().top +
          view.scrollTop,
        replies: tr.querySelectorAll(".chat-message-row:not(.is-user)").length,
        placeholder: steer?.getAttribute("placeholder") ?? null,
        jump: !!view.querySelector("[data-testid=job-jump-to-latest]"),
        done: /View project in Files/.test(view.innerText),
      })
    }
    const loop = () => {
      if (frames.length > 40_000) return
      changedSinceFrame = false
      channel.port2.postMessage(0)
      requestAnimationFrame(loop)
    }
    requestAnimationFrame(loop)
  })
  const frames = () =>
    page.evaluate(
      () =>
        (window as unknown as { __legacyFrames: LegacyFrame[] }).__legacyFrames
    )
  const now = () => page.evaluate(() => performance.now())
  const scroller = page.locator(".v2-code-surface-main")
  const box = (await scroller.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3)

  // 1. The first reply: the Steer bar is ready with it.
  await transcript
    .locator(".chat-message-row:not(.is-user)")
    .first()
    .waitFor({ timeout: 30_000 })
  await page.waitForTimeout(500)
  const stale = (await frames()).filter(
    (frame) =>
      frame.replies > 0 && frame.placeholder === "Agent is starting up…"
  )
  assert.equal(
    stale.length,
    0,
    `[${label}] the Steer bar said "Agent is starting up…" under the agent's reply in ${stale.length} painted frame(s)`
  )

  // 2. At the bottom, the run is followed as it grows past the viewport. The
  // reader opens the run's Details to watch its tool calls; they stay open
  // as the run grows.
  const details = transcript
    .locator("[aria-expanded]")
    .filter({ hasText: /Details|Working/ })
    .first()
  await details.click()
  try {
    await page.waitForFunction(
      () => {
        const view = document.querySelector<HTMLElement>(
          ".v2-code-surface-main"
        )!
        return view.scrollHeight > view.clientHeight + 150
      },
      null,
      { timeout: 30_000 }
    )
  } catch {
    assert.fail(
      `[${label}] the run never grew past the viewport with its Details open (Details aria-expanded=${await details.getAttribute("aria-expanded")})`
    )
  }
  const tallSince = await now()
  await page.waitForTimeout(3_500)
  const followed = (await frames()).filter((frame) => frame.t >= tallSince)
  assert.equal(
    await transcript
      .locator("[aria-expanded]")
      .filter({ hasText: /Details|Working/ })
      .first()
      .getAttribute("aria-expanded"),
    "true",
    `[${label}] the run's Details closed again as the run grew`
  )
  const maxFollow = Math.max(...followed.map((frame) => frame.dist))
  assert.ok(
    maxFollow <= 40,
    `[${label}] a reader at the bottom was left ${Math.round(maxFollow)}px above the running task`
  )

  // 3. Scrolled up by hand, the reader stays put and can jump back.
  await page.mouse.wheel(0, -500)
  await page.waitForTimeout(500)
  const readerSince = await now()
  const readerTop = (await frames()).at(-1)!.top
  await page.waitForTimeout(4_000)
  const reading = (await frames()).filter((frame) => frame.t >= readerSince)
  const moved = reading.filter((frame) => Math.abs(frame.top - readerTop) > 2)
  assert.equal(
    moved.length,
    0,
    `[${label}] a reader who scrolled up was moved (${Math.round(readerTop)} -> ${Math.round(moved[0]?.top ?? 0)})`
  )
  assert.ok(
    reading.some((frame) => frame.jump),
    `[${label}] no "Jump to latest" while scrolled up in a running task`
  )

  // 4. Back at the bottom by hand, following resumes.
  await page.mouse.wheel(0, 100_000)
  await page.waitForTimeout(500)
  const resumedSince = await now()
  await page.waitForTimeout(3_500)
  const resumed = (await frames()).filter(
    (frame) => frame.t >= resumedSince && !frame.done
  )
  const maxResumed = Math.max(0, ...resumed.map((frame) => frame.dist))
  assert.ok(
    maxResumed <= 40,
    `[${label}] returning to the bottom did not resume following (${Math.round(maxResumed)}px)`
  )

  // 5. Completion adds the run's results without moving the transcript.
  await page.getByText("View project in Files").waitFor({ timeout: 40_000 })
  await page.waitForTimeout(2_000)
  const all = await frames()
  const tops = all.filter((frame) => frame.replies > 0)
  const shift =
    Math.max(...tops.map((frame) => frame.transcriptTop)) -
    Math.min(...tops.map((frame) => frame.transcriptTop))
  assert.ok(
    shift <= 2,
    `[${label}] the transcript moved ${Math.round(shift)}px while the run completed`
  )

  // 6. The reply ends on pi's answer; no raw session log, no empty rows.
  const replyText = await transcript
    .locator(".chat-message-row:not(.is-user)")
    .last()
    .innerText()
  assert.match(replyText, /All four ran successfully\.\s*$/)
  const transcriptText = await transcript.innerText()
  for (const raw of ["openai-completions", "stopReason", "toolCallId"]) {
    assert.ok(
      !transcriptText.includes(raw),
      `[${label}] the transcript shows pi's raw session log (${raw})`
    )
  }
  assert.ok(
    !/\b(Assistant|Reasoning)\b[^\n]*\n?[^\n]*No result recorded/.test(
      transcriptText
    ),
    `[${label}] pi's Assistant/Reasoning rendered as empty tool rows`
  )

  // 7. The Code panel's row leaves Running with the run.
  if (desktop) {
    const dot = page
      .locator(
        'nav[aria-label="Code tasks"] [data-code-task-id^="sim-created-"]'
      )
      .first()
      .locator(".v2-code-status-dot")
    try {
      await page.waitForFunction(
        () =>
          document
            .querySelector(
              'nav[aria-label="Code tasks"] [data-code-task-id^="sim-created-"] .v2-code-status-dot'
            )
            ?.getAttribute("data-status") === "completed",
        null,
        { timeout: 4_000 }
      )
    } catch {
      assert.fail(
        `[${label}] the Code panel row still says ${await dot.getAttribute("data-status")} after the run completed`
      )
    }
  }

  // 8. Loading /code is the new-task start view, not the last task.
  await page.goto(`${BASE}/code?${query}`, { timeout: 300_000 })
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 300_000,
  })
  await page.locator('[data-main-surface="code"]').waitFor({ timeout: 60_000 })
  try {
    await page
      .getByTestId("chat-composer-textarea")
      .waitFor({ timeout: 30_000 })
  } catch {
    assert.fail(
      `[${label}] /code showed no new-task composer (task view open: ${(await page.locator(".v2-code-task-view").count()) > 0})`
    )
  }
  assert.equal(
    await page.locator(".v2-code-task-view").count(),
    0,
    `[${label}] /code reopened the last task instead of the start view`
  )
  console.log(
    `PASS code mode (legacy pi) ${label}: pi's answer ends the reply as prose, the run is followed, completion shifts nothing (${Math.round(shift)}px), Steer is ready with the first reply, /code starts a new task (frames=${all.length}, maxFollow=${Math.round(maxFollow)})`
  )
  await context.close()
}

type FollowUpFrame = {
  t: number
  ids: string[]
  copies: Record<string, number>
  lastTrace: boolean
  lastTools: number
  streaming: number
  dist: number
}

/**
 * Follow-ups on a Router code task over the real agent-chat socket
 * (`?simWs=1`): the composer sends `turn.submit`, the in-page server starts
 * the continuation's Ditto Router turn (src/simulator/scenarios/agentChat.ts),
 * which records the harness prompt wrapping what was typed and streams under
 * its own ids. Sampled after every paint:
 * - the typed follow-up is on screen once — the recorded turn replaces its
 *   optimistic bubble (both used to stay until a reload), for a follow-up
 *   that starts at once and for one queued behind a running turn;
 * - a finished turn keeps its trace and tool rows through `stream.done`
 *   (here the queue row's completion refetches at once and can hide a lost
 *   trace; the scroll-harness scenario router-stream-follows-tail-keeps-trace
 *   is the check that fails when it is lost);
 * - a reader at the bottom follows each run from the send on: no lifted
 *   prompt while the follow-up waits for its run (a continuation job takes
 *   seconds to reach its first model request — stretched here with
 *   `__dittoSimRouterStartMs`), and no jump up when the run's turn takes over;
 * - sending never swaps the message list for its Suspense skeleton (a row's
 *   actions used to read the refetching graph-access query tracked).
 */
async function checkRouterFollowUps(viewport: {
  width: number
  height: number
}) {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  await page.goto(
    `${BASE}/code?simGitHub=ready&simCodeTasks=1&simCodeRouter=1&simCodeFollowups=1&simWs=1`,
    { timeout: 300_000 }
  )
  await page.waitForFunction(() => !!window.__dittoSimulator, null, {
    timeout: 300_000,
  })
  await page.evaluate(() => window.__dittoSimulator!.openCode())
  await page.locator('[data-main-surface="code"]').waitFor({ timeout: 60_000 })
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.fill("Add a smoke test for the router")
  await composer.press("Enter")
  await page.getByTestId("code-task-bar").waitFor({ timeout: 30_000 })
  const feed = page.locator(".messages-scroll-view")
  await feed.getByText(/opened a pull request/).waitFor({ timeout: 30_000 })
  await page.waitForTimeout(800)

  const first = "Now make greet print the line in uppercase"
  const second = "Then add a docstring to greet"
  await page.evaluate(
    (prompts) => {
      ;(
        window as unknown as { __dittoSimRouterStartMs: number }
      ).__dittoSimRouterStartMs = 3_000
      const view = document.querySelector<HTMLElement>(".messages-scroll-view")!
      const frames: FollowUpFrame[] = []
      ;(
        window as unknown as { __followUpFrames: FollowUpFrame[] }
      ).__followUpFrames = frames
      // The conversation's <Suspense> swaps `div.messages-list` for its
      // skeleton and back within one task: count the list's detachments.
      const listSwaps: string[] = []
      ;(
        window as unknown as { __followUpListSwaps: string[] }
      ).__followUpListSwaps = listSwaps
      new MutationObserver((mutations) => {
        for (const mutation of mutations)
          for (const node of mutation.removedNodes)
            if (node instanceof HTMLElement)
              listSwaps.push(`removed ${node.className}`)
      }).observe(view, { childList: true })
      const TOOL_ROWS =
        "[data-testid=trace-activity-row], .rounded-md.border > [aria-expanded]"
      // Sample after the frame's paint (rAF, then a task), skipping a sample
      // when the DOM changed after the frame began: a socket frame handled in
      // between would be measured before the rendering step lays it out.
      let changedSinceFrame = false
      new MutationObserver(() => {
        changedSinceFrame = true
      }).observe(view, {
        attributes: true,
        characterData: true,
        childList: true,
        subtree: true,
      })
      const channel = new MessageChannel()
      channel.port1.onmessage = () => {
        if (changedSinceFrame) return
        const rows = [...view.querySelectorAll<HTMLElement>(".message-pair")]
        const last = rows[rows.length - 1]
        const copies: Record<string, number> = {}
        for (const prompt of prompts) {
          copies[prompt] = rows.reduce(
            (count, row) =>
              count + ((row.textContent ?? "").split(prompt).length - 1),
            0
          )
        }
        frames.push({
          t: performance.now(),
          ids: rows.map((row) => row.getAttribute("data-message-id") ?? ""),
          copies,
          lastTrace: !!last?.querySelector(
            "[data-testid=inference-trace-turn]"
          ),
          lastTools: last?.querySelectorAll(TOOL_ROWS).length ?? 0,
          streaming: view.querySelectorAll('[data-streaming="true"]').length,
          dist: view.scrollHeight - view.clientHeight - view.scrollTop,
        })
      }
      const loop = () => {
        if (frames.length > 40_000) return
        changedSinceFrame = false
        channel.port2.postMessage(0)
        requestAnimationFrame(loop)
      }
      requestAnimationFrame(loop)
    },
    [first, second]
  )

  // One follow-up that starts at once, and one sent while it runs (queued).
  await composer.fill(first)
  await composer.press("Enter")
  await feed
    .locator('[data-message-id^="remote-router-stream"]')
    .waitFor({ timeout: 30_000 })
  // Mid-run the feed refetches (a chat socket reconnect did it live), which
  // loads the pair the gateway has recorded for the running turn so far: it
  // must not show as a second copy of the turn beside the live row.
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        '[data-message-id^="remote-router-stream"] [data-testid=trace-activity-row], [data-message-id^="remote-router-stream"] .rounded-md.border > [aria-expanded]'
      ).length >= 2,
    null,
    { timeout: 30_000 }
  )
  await page.waitForTimeout(100)
  await page.evaluate(() => window.__dittoSimulator!.refetchConversations())
  await composer.fill(second)
  await composer.press("Enter")
  await page.waitForFunction(
    () =>
      document.querySelectorAll(
        '.messages-scroll-view [data-message-id^="router-pair"]'
      ).length >= 2 &&
      document.querySelectorAll('.messages-scroll-view [data-streaming="true"]')
        .length === 0,
    null,
    { timeout: 60_000 }
  )
  await page.waitForTimeout(2_000)
  const { frames, listSwaps } = await page.evaluate(() => {
    const w = window as unknown as {
      __followUpFrames: FollowUpFrame[]
      __followUpListSwaps: string[]
    }
    return { frames: w.__followUpFrames, listSwaps: w.__followUpListSwaps }
  })
  const label = `${viewport.width}x${viewport.height}`
  assert.deepEqual(
    listSwaps,
    [],
    `[${label}] sending a follow-up swapped the message list for its Suspense skeleton`
  )
  for (const prompt of [first, second]) {
    const repeated = frames.filter((frame) => frame.copies[prompt] > 1)
    assert.equal(
      repeated.length,
      0,
      `[${label}] "${prompt}" was on screen twice in ${repeated.length} painted frame(s) (ids ${repeated[0]?.ids.join(",")})`
    )
    assert.equal(
      frames[frames.length - 1].copies[prompt],
      1,
      `[${label}] "${prompt}" is not on screen exactly once after its run`
    )
  }
  const leftover = frames[frames.length - 1].ids.filter((id) =>
    id.startsWith("remote-")
  )
  assert.deepEqual(leftover, [], `[${label}] optimistic rows left behind`)
  // A finished run keeps its trace and tool rows through stream.done: the
  // same last row (or its swap from the live id to the recorded pair id),
  // once nothing streams, never renders less than the frame before.
  const dropped = frames.filter((frame, index) => {
    const previous = frames[index - 1]
    if (!previous || frame.streaming > 0) return false
    const lastID = frame.ids[frame.ids.length - 1] ?? ""
    const previousID = previous.ids[previous.ids.length - 1] ?? ""
    const sameTurn =
      lastID === previousID ||
      (previousID.startsWith("remote-router-stream") &&
        lastID.startsWith("router-pair") &&
        frame.ids.length === previous.ids.length)
    return (
      sameTurn &&
      /^(remote-router-stream|router-pair)/.test(lastID) &&
      previous.lastTrace &&
      previous.lastTools > 0 &&
      (!frame.lastTrace || frame.lastTools < previous.lastTools)
    )
  })
  assert.equal(
    dropped.length,
    0,
    `[${label}] a finished run lost its trace or tool rows in ${dropped.length} painted frame(s)`
  )
  // A reader who never scrolled follows each run from its send: the waiting
  // follow-up (its placeholder row) and the run that takes it over.
  const live = frames.filter((frame) => frame.streaming > 0)
  assert.ok(
    frames.some((frame) =>
      (frame.ids[frame.ids.length - 1] ?? "").startsWith("remote-router-stream")
    ),
    `[${label}] no live Router turn was painted`
  )
  assert.ok(
    frames.some((frame) =>
      (frame.ids[frame.ids.length - 1] ?? "").startsWith("remote-msg")
    ),
    `[${label}] no waiting follow-up was painted`
  )
  const maxDist = Math.max(...live.map((frame) => frame.dist))
  assert.ok(
    maxDist <= 40,
    `[${label}] a reader at the bottom was left ${Math.round(maxDist)}px above a live run`
  )
  console.log(
    `PASS code mode (Router) ${label}: follow-ups replace their bubbles, finished runs keep their trace, the run is followed (frames=${frames.length}, live=${live.length}, maxDist=${Math.round(maxDist)})`
  )

  // The composer settles once the run is over — a finished follow-up, one
  // stopped from the composer mid-run, and one stopped before its run
  // streamed — the way the task bar's Stop does (it used to stay on "Ditto is
  // typing…" and Stop: no prompt.status ever ends a continuation job).
  const submit = page.locator(".v2-composer-submit-button")
  const composerSettled = async (what: string) => {
    try {
      await page.waitForFunction(
        () => {
          const button = document.querySelector(".v2-composer-submit-button")
          const field = document.querySelector<HTMLTextAreaElement>(
            '[data-testid="chat-composer-textarea"]'
          )
          return (
            !!button &&
            button.getAttribute("aria-label") !== "Stop generation" &&
            !(field?.placeholder ?? "").includes("typing")
          )
        },
        null,
        { timeout: 6_000 }
      )
    } catch {
      assert.fail(
        `[${label}] the composer stayed busy after ${what}: button=${await submit.getAttribute("aria-label")} placeholder=${await composer.getAttribute("placeholder")}`
      )
    }
  }
  await composerSettled("its follow-ups finished")
  const stopMidRun = async () => {
    await composer.fill("Stop this one while it runs")
    await composer.press("Enter")
    await feed
      .locator('[data-message-id^="remote-router-stream"]')
      .waitFor({ timeout: 30_000 })
    await page.waitForTimeout(300)
    await page.getByRole("button", { name: "Stop generation" }).first().click()
    await composerSettled("a follow-up was stopped mid-run")
  }
  await stopMidRun()
  await page.evaluate(() => {
    ;(
      window as unknown as { __dittoSimRouterStartMs: number }
    ).__dittoSimRouterStartMs = 20_000
  })
  await composer.fill("Stop this one before it runs")
  await composer.press("Enter")
  await page
    .getByRole("button", { name: "Stop generation" })
    .first()
    .waitFor({ timeout: 10_000 })
  await page.waitForTimeout(500)
  await page.getByRole("button", { name: "Stop generation" }).first().click()
  await composerSettled("a follow-up was stopped before its run streamed")
  // Nothing was recorded for a follow-up that never ran, so nothing of it may
  // stay in the thread either: its optimistic bubble goes with the stop.
  await page.waitForTimeout(1_500)
  const strays = await feed
    .locator('.message-pair[data-message-id^="remote-"]')
    .filter({ hasText: "Stop this one before it runs" })
    .count()
  assert.equal(
    strays,
    0,
    `[${label}] the stopped follow-up's optimistic row stayed in the thread`
  )
  console.log(
    `PASS code mode (Router) ${label}: the composer settles after a finished follow-up and after Stop mid-run and before the run streams`
  )
  await context.close()
}

try {
  // Gate: disconnected → Connect; uninstalled → Install; ready → no card.
  const disconnected = await openCode("simGitHub=disconnected&simCodeTasks=1")
  await disconnected.getByTestId("code-gate-connect").waitFor()
  // The chat composer is the new-task composer, even before GitHub: a
  // scratch task needs no repository.
  await disconnected.getByTestId("code-workspace-picker").waitFor()
  await disconnected.context().close()
  const uninstalled = await openCode("simGitHub=uninstalled&simCodeTasks=1")
  await uninstalled.getByTestId("code-gate-install").waitFor()
  await uninstalled.context().close()
  const page = await openCode("simGitHub=ready&simCodeTasks=1")
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor()
  assert.equal(
    await composer.getAttribute("placeholder"),
    "What should Ditto Code do?"
  )
  assert.equal(
    await page.getByTestId("model-button-slot").count(),
    0,
    "the workspace chip replaces the model picker in Code"
  )
  assert.equal(await page.getByTestId("code-gate-install").count(), 0)

  // Panel: tasks grouped by project (a project per repository set), the
  // no-repo bucket last; a project with no tasks yet still shows.
  const panel = page.locator('nav[aria-label="Code tasks"]')
  const repoKeys = await panel
    .locator("[data-repo-key]")
    .evaluateAll((nodes) =>
      nodes.map((node) => node.getAttribute("data-repo-key"))
    )
  assert.deepEqual(repoKeys.slice(0, 4), [
    "project:sim-project-app",
    "project:sim-project-backend",
    "project:sim-project-infra",
    "project:sim-project-stack",
  ])
  assert.equal(repoKeys.at(-1), "__no-repo__")
  const appRows = panel.locator(
    '[data-repo-key="project:sim-project-app"] [data-code-task-id]'
  )
  assert.equal(
    await appRows.count(),
    3,
    "both spellings of ditto-app group together"
  )

  // Organize → One list flattens the groups; restore By repository.
  await chooseGrouping(page, "One list")
  await panel.locator('section[aria-label="All code tasks"]').waitFor()
  assert.equal(await panel.locator("[data-repo-key]").count(), 0)
  await chooseGrouping(page, "By project")
  await panel.locator('[data-repo-key="project:sim-project-backend"]').waitFor()

  // Open a task, then go back.
  await appRows.first().click()
  await page.getByText("Add Code mode to the V2 shell").first().waitFor()
  await page.getByRole("button", { name: "Back to tasks", exact: true }).click()
  await composer.waitFor()

  // Where am I working? Pick two repositories; each row toggles, so the
  // popover stays open for the second pick.
  const picker = page.getByTestId("code-workspace-picker")
  await picker.click()
  await page.getByTestId("code-workspace-none").click()
  await picker.click()
  await page
    .locator(
      '[data-testid="code-workspace-option"][data-repo="omniaura/infra"]'
    )
    .click()
  await page
    .locator(
      '[data-testid="code-workspace-option"][data-repo="omniaura/backend"]'
    )
    .click()
  await page.keyboard.press("Escape")
  assert.equal(await picker.getAttribute("data-repo-count"), "2")
  assert.match((await picker.textContent()) ?? "", /infra \+ 1 more/)

  // Start from the chat composer: Enter sends, the task opens and lands in
  // the project for exactly those two repositories (created on demand).
  await composer.fill("Add a smoke test for Caddy")
  await composer.press("Enter")
  await panel
    .locator(
      '[data-repo-key^="project:sim-project-created-"] [data-code-task-id^="sim-created-"]'
    )
    .waitFor({ timeout: 30_000 })
  assert.match(
    (await panel
      .locator('[data-repo-key^="project:sim-project-created-"]')
      .getAttribute("aria-label")) ?? "",
    /backend \+ infra/
  )
  // The task opens in place of the start view. The simulator answers fetch
  // in-page (Playwright's request events never see it), so assert what the
  // launch carried through what the task shows: both repositories reach the
  // runner, via the prompt line older backends read.
  // The run reads as a conversation: the prompt is the first message.
  const taskView = page.locator(".v2-code-task-view")
  await taskView.getByTestId("job-transcript").waitFor({ timeout: 10_000 })
  for (const repo of ["omniaura/infra", "omniaura/backend"]) {
    await taskView
      .locator(`a[href="https://github.com/${repo}"]`)
      .first()
      .waitFor({ timeout: 10_000 })
  }
  await page
    .getByTestId("chat-composer-textarea")
    .waitFor({ state: "detached", timeout: 10_000 })

  // Pick a project: its repositories come with it and the chip names it.
  await page.getByRole("button", { name: "Back to tasks", exact: true }).click()
  await composer.waitFor()
  await picker.click()
  await page
    .locator(
      '[data-testid="code-workspace-project"][data-project-id="sim-project-stack"]'
    )
    .click()
  assert.equal(
    await picker.getAttribute("data-project-id"),
    "sim-project-stack"
  )
  assert.equal(await picker.getAttribute("data-repo-count"), "2")
  assert.match((await picker.textContent()) ?? "", /backend \+ ditto-app/)

  // Edit project… renames it; the panel follows.
  const stack = panel.locator('[data-repo-key="project:sim-project-stack"]')
  await stack.hover()
  await stack.getByRole("button", { name: /^Options for / }).click()
  await page.getByTestId("code-project-edit").click()
  const editor = page.getByTestId("code-project-editor")
  await editor.getByLabel("Name").fill("Ditto platform")
  await page.getByTestId("code-project-save").click()
  await editor.waitFor({ state: "detached" })
  await panel
    .locator(
      '[data-repo-key="project:sim-project-stack"][aria-label="Ditto platform"]'
    )
    .waitFor({ timeout: 10_000 })
  console.log(
    "PASS code mode: gate, project grouping, organize, open, multi-repo start, pick and rename a project"
  )
  await page.context().close()

  // Router code tasks (?simCodeRouter=1): a started task IS a chat thread. It
  // opens on the chat surface — ChatFeed with the recorded run, the chat
  // composer — framed as Code: the rail's Code panel and the task bar.
  const routed = await openCode(
    "simGitHub=ready&simCodeTasks=1&simCodeRouter=1"
  )
  const routedComposer = routed.getByTestId("chat-composer-textarea")
  await routedComposer.fill("Add a smoke test for the router")
  await routedComposer.press("Enter")
  await routed.getByTestId("code-task-bar").waitFor({ timeout: 30_000 })
  await routed
    .locator(".messages-scroll-view")
    .getByText("I'll look at the repository layout first.")
    .waitFor({ timeout: 30_000 })
  await routed
    .locator(".messages-scroll-view")
    .getByText(/opened a pull request/)
    .waitFor()
  assert.equal(
    (await routed.locator('nav[aria-label="Code tasks"]').count()) > 0,
    true,
    "the rail keeps the Code panel while the task's thread is open"
  )
  // Follow-ups are held until the backend runs them on the task's VM.
  await routed
    .getByText("Follow-ups to code tasks are not available yet.")
    .waitFor()
  // Chats in the rail leaves the task for the chat directory (the task's
  // thread belongs to Code: before, the rail stayed on Code). Whether the
  // thread is listed among chats is covered by v2ChatContacts.test.ts — here
  // it would sit inside a collapsed Router contact, so a row-text check could
  // not tell.
  await routed
    .locator('nav[aria-label="Primary navigation"]')
    .getByRole("link", { name: "Chats", exact: true })
    .first()
    .click()
  await routed
    .locator('nav[aria-label="Code tasks"]')
    .waitFor({ state: "detached", timeout: 15_000 })
  assert.equal(await routed.getByTestId("code-task-bar").count(), 0)
  console.log(
    "PASS code mode (Router): task opens as its chat thread, framed as Code"
  )
  await routed.context().close()

  await checkLegacyPiTask({ width: 1440, height: 900 })
  await checkLegacyPiTask({ width: 390, height: 844 })
  await checkRouterFollowUps({ width: 1440, height: 900 })
  await checkRouterFollowUps({ width: 390, height: 844 })
} finally {
  await browser.close()
}
