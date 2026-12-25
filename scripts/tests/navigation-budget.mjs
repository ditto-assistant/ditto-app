import { appendFileSync } from "node:fs"
import assert from "node:assert/strict"
import { chromium } from "playwright"
import { preview } from "vite"

const server = await preview({
  configFile: false,
  build: { outDir: "build" },
  preview: { host: "127.0.0.1", port: 0 },
})
const origin = "http://127.0.0.1:" + server.httpServer.address().port
let browser
try {
  browser = await chromium.launch()
  const page = await browser.newPage({
    viewport: { width: 1320, height: 850 },
    serviceWorkers: "block",
  })
  await page.route("**/*", (route) =>
    new URL(route.request().url()).origin === origin
      ? route.continue()
      : route.abort()
  )
  await page.routeWebSocket(/.*/, (socket) => socket.close())
  const id = "sim-agent-ops-main"
  const button = '.bot-row__open[data-agent-thread="' + id + '"]'
  const paragraph =
    '.messages-list[data-agent-thread="' +
    id +
    '"] [data-message-id="bench-0"] [data-reply-role="assistant"] .markdown-content p'
  await page.goto(origin + "/?simPrefetch=1&simWire=1&simLatency=70")
  await page.waitForFunction(() => window.__dittoSimulator)
  await page.locator(button).waitFor()
  await page.waitForTimeout(1450)
  await page.evaluate((id) => {
    const sim = window.__dittoSimulator
    const time = Date.now()
    sim.appendFeedFixture(
      id,
      Array.from({ length: 160 }, (_, i) => ({
        id: "bench-" + i,
        input: [{ type: "text", content: "Question " + i }],
        output: [
          {
            type: "text",
            content: Array.from(
              { length: 16 },
              (_, j) =>
                "**Answer " +
                i +
                "** part " +
                j +
                " " +
                "A detailed reply with inline text. ".repeat(10)
            ).join("\n\n"),
          },
        ],
        timestamp: new Date(time - i * 60000).toISOString(),
        score: 1,
        vector_distance: 0,
        depth: 0,
      }))
    )
    sim.appendFeedFixture(
      id,
      [1, 2].map((i) => ({
        id: "save-" + i,
        input: [{ type: "text", content: "Scheduled digest " + i }],
        agentSaved: true,
        source: "notification",
        output: [],
        timestamp: new Date(time + i).toISOString(),
        score: 1,
        vector_distance: 0,
        depth: 0,
      }))
    )
  }, id)
  await page.locator(button).click()
  await page.locator(paragraph).first().waitFor({ timeout: 5000 })
  await page.locator(".bot-primary__card").click()
  await page.locator(paragraph).first().waitFor({ state: "detached" })
  await page.evaluate(() => window.__dittoSimulator.seedNavigationCache())
  // Let IndexedDB commit the fixture and let the one-second throttle expire.
  await page.waitForTimeout(2300)
  await page.reload()
  await page.locator(button).waitFor()
  await page.waitForTimeout(1450)
  await page.waitForFunction(() => window.__dittoSimulator)
  await page.evaluate(() => {
    const stringify = JSON.stringify
    window.writes = []
    window.restored = false
    JSON.stringify = function (value, ...args) {
      if (value?.clientState?.queries) {
        window.writes.push(performance.now())
        window.restored ||= value.clientState.queries.some(
          (q) =>
            q.queryKey[0] === "simulator-navigation-cache" &&
            q.state.data?.length === 24000
        )
      }
      return stringify(value, ...args)
    }
  })
  const results = []
  // Element Timing verifies destination text was painted. Selection, a skeleton,
  // a frame callback or an off-screen element cannot satisfy this probe.
  async function measure(name, source, destination) {
    await page.evaluate(
      ({ destination, name }) => {
        if (document.querySelector(destination))
          throw Error("Destination already mounted " + name)
        window.sample = null
        document.addEventListener(
          "click",
          (event) => {
            const start = event.timeStamp
            let frame = Infinity,
              ready
            requestAnimationFrame(() => {
              frame = performance.now()
            })
            const marker = "budget-" + name
            const mark = () => {
              for (const el of document.querySelectorAll(destination)) {
                if (!el.textContent.trim() || el.hasAttribute("elementtiming"))
                  continue
                if (
                  name.startsWith("agent") &&
                  !el.textContent.includes("Answer 0")
                )
                  continue
                ready ??= performance.now()
                el.setAttribute("elementtiming", marker)
              }
            }
            // Menu items can mount their destination on pointerup, before the
            // click listener. Tag those nodes before their first paint too.
            mark()
            const changes = new MutationObserver(mark)
            changes.observe(document.body, {
              childList: true,
              subtree: true,
              attributes: true,
              attributeFilter: ["data-settings-tab", "data-agent-thread"],
            })
            const paints = new PerformanceObserver((list) => {
              for (const entry of list.getEntries()) {
                const el = entry.element,
                  r = entry.intersectionRect
                if (
                  entry.identifier !== marker ||
                  entry.renderTime <= start ||
                  !el?.isConnected ||
                  !el.matches(destination) ||
                  !r.width ||
                  !r.height
                )
                  continue
                if (
                  !el.contains(
                    document.elementFromPoint(
                      r.x + r.width / 2,
                      r.y + r.height / 2
                    )
                  )
                )
                  continue
                window.sample = {
                  name,
                  ms: Math.round(entry.renderTime - start),
                  dom: Math.round(ready - start),
                  presentationGap: entry.paintTime
                    ? Math.round(entry.renderTime - entry.paintTime)
                    : null,
                  blocked: window.writes.some((t) => t >= start && t < frame),
                }
                paints.disconnect()
                changes.disconnect()
                break
              }
            })
            paints.observe({ type: "element" })
          },
          { once: true, capture: true }
        )
      },
      { name, destination }
    )
    const offset = await page.evaluate(() => window.__dittoSimRequests.length)
    await source.click()
    await page
      .waitForFunction(() => window.sample !== null, null, { timeout: 4000 })
      .catch(() => {
        throw Error("No visible destination " + name)
      })
    // Include requests kicked off after presentation without charging the
    // observation window to the interaction.
    await page.waitForTimeout(250)
    const result = await page.evaluate((from) => {
      const requests = window.__dittoSimRequests.slice(from)
      return {
        ...window.sample,
        requests: requests.length,
        bytes: requests.reduce((n, r) => n + (r.bodyBytes ?? 0), 0),
      }
    }, offset)
    console.log(JSON.stringify(result))
    results.push(result)
  }
  for (let i = 0; i < 6; i++) {
    if (i) await page.locator(".bot-primary__card").click()
    await page.locator(paragraph).first().waitFor({ state: "detached" })
    await page.waitForTimeout(1250)
    await measure("agent" + i, page.locator(button), paragraph)
  }
  await page.waitForTimeout(1200)
  const data = await page.evaluate(() => ({
    restored: window.restored,
    requests: window.__dittoSimRequests.map((r) => r.path),
  }))
  assert.ok(
    data.restored,
    "large persisted query missing after reload or no persistence exercised"
  )
  const history = data.requests
    .map((path) => new URL(path, origin))
    .filter((url) => url.pathname.endsWith("/conversations"))
  assert.ok(history.length, "no simulator history telemetry")
  assert.equal(
    history.filter((url) => url.searchParams.get("session_id") === id).length,
    0,
    "cached switch fetched history"
  )
  const tools = page.getByRole("button", { name: "Tools", exact: true })
  const entries = [
    ["Code", "code"],
    ["Library", "files"],
    ["Friends", "friends"],
    ["Temporary chat", "temporary"],
    ["Memories", "memories"],
    ["Archive", "archived"],
  ]
  for (const [label, name] of entries) {
    await tools.click()
    const pick = page
      .locator("#desktop-context-pane")
      .getByRole("group", { name: "Tools" })
      .getByRole("button", { name: label, exact: true })
    const root = '[data-main-surface="' + name + '"]'
    await measure(
      name,
      pick,
      name === "memories"
        ? ".memory-graph-header h1, [data-main-surface=memories] h1"
        : root + " :is(h1,h2,h3,p)"
    )
  }
  await page.keyboard.press("ControlOrMeta+,")
  await page
    .locator('[data-settings-tab="general"] :is(h1,h2,h3,p,label):visible')
    .first()
    .waitFor()
  const tabs = [
    "preferences",
    "usage",
    "passport",
    "security",
    "instructions",
    "skills",
    "models",
    "groups",
    "workflows",
    "apps",
    "consoles",
    "feedback",
    "general",
  ]
  const links = await page
    .locator(".studio-settings-link")
    .evaluateAll((els) => els.map((el) => el.id))
  assert.deepEqual(
    links.sort(),
    tabs.map((tab) => "studio-settings-tab-" + tab).sort(),
    "update coverage when adding a settings tab"
  )
  for (const tab of tabs) {
    const root = '[data-settings-tab="' + tab + '"]'
    await measure(
      tab,
      page.locator("#studio-settings-tab-" + tab),
      root + " :is(h1,h2,h3,p,label)"
    )
  }
  const misses = results.filter((sample) => sample.ms >= 100)
  const summary = [
    "## Offline navigation",
    results.length - misses.length + "/" + results.length + " under 100 ms",
    "",
    "| Action | Visible ms | DOM ms | Paint to presentation ms | Requests | Response bytes |",
    "|---|---:|---:|---:|---:|---:|",
    ...results.map(({ name, ms, dom, presentationGap, requests, bytes }) =>
      ["", name, ms, dom, presentationGap ?? "n/a", requests, bytes, ""].join(
        "|"
      )
    ),
    "",
  ].join("\n")
  if (process.env.GITHUB_STEP_SUMMARY)
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary)
  console.log(
    "At or over 100 ms",
    misses.map(({ name, ms }) => name + " " + ms + " ms")
  )

  // Shared Linux runners have variable scheduling overhead. Keep hard work
  // invariants alongside broad timing ceilings and log the user-facing targets.
  for (const [group, samples, medianLimit, peakLimit] of [
    ["agents", results.slice(0, 6), 180, 350],
    ["tools", results.slice(6, 6 + entries.length), 220, 500],
    ["settings", results.slice(6 + entries.length), 150, 400],
  ]) {
    const times = samples.map((r) => r.ms).sort((a, b) => a - b)
    const median =
      (times[Math.floor(times.length / 2)] +
        times[Math.floor((times.length - 1) / 2)]) /
      2
    const peak = times.at(-1)
    console.log({
      group,
      median,
      peak,
      under30: times.filter((t) => t < 30).length,
      under50: times.filter((t) => t < 50).length,
      under100: times.filter((t) => t < 100).length,
      total: times.length,
    })
    const requestLimit = group === "agents" ? 5 : 20
    const byteLimit =
      group === "agents" ? 24576 : group === "tools" ? 262144 : 131072
    for (const sample of samples) {
      assert.ok(
        sample.requests <= requestLimit && sample.bytes <= byteLimit,
        sample.name + " exceeded the simulator request or response budget"
      )
      assert.ok(
        sample.ms > 0 && sample.ms <= peakLimit,
        sample.name + " paint outside budget"
      )
      assert.ok(
        !sample.blocked,
        sample.name + " serialized persisted queries before the first frame"
      )
    }
    assert.ok(median <= medianLimit, group + " median paint outside budget")
  }

  // A reload can replay a remote turn after the Library restored a file.
  // Wait for the response indicator so a dropped frame cannot pass this check.
  await page.goto(origin)
  await page.waitForFunction(() => window.__dittoSimulator)
  await page.locator(".bot-primary__card").waitFor()
  await page.evaluate(() =>
    window.__dittoSimulator.openFilesPreview("sim-artifact-markdown", "main")
  )
  const memo = page.locator('[contenteditable="true"]').filter({
    hasText: "Ship workspace import in stages",
  })
  await memo.waitFor({ timeout: 5000 })
  const accepted = await page.evaluate(() =>
    window.__dittoSimulator.emitChatFrame({
      type: "stream.start",
      topic: "thread:sim-user-001\x00main",
      threadID: "main",
      agentID: "main",
      graphID: "",
      streamID: "remote-stream",
      turnID: "remote-turn",
      messageID: "remote-turn",
      content: "Remote request",
      seq: 1,
    })
  )
  assert.ok(accepted, "Simulator did not accept the remote turn")
  await page
    .getByText("Ditto is responding…", { exact: true })
    .first()
    .waitFor({ timeout: 5000 })
  assert.ok(await memo.isVisible(), "Remote reply displaced the open file")
} finally {
  await browser?.close()
  await server.close()
}
