import assert from "node:assert/strict"
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { createHash } from "node:crypto"
import { join, relative, resolve } from "node:path"
import { chromium } from "playwright"
import { preview } from "vite"
import { cacheSnapshot, init, instrument } from "./mobile-sidebar-performance"
const buildDir = resolve(process.env.BUILD_DIR ?? "build")
const manifest = JSON.parse(
  await readFile(join(buildDir, "sidebar-build-proof.json"), "utf8")
)
assert.match(manifest.sha, /^[a-f0-9]{40}$/)
assert.match(process.env.EXPECTED_SOURCE_SHA ?? "", /^[a-f0-9]{40}$/)
assert.equal(
  manifest.sha,
  process.env.EXPECTED_SOURCE_SHA,
  "unexpected source build"
)
async function buildDigest() {
  const files = (
    await readdir(buildDir, { recursive: true, withFileTypes: true })
  )
    .filter(
      (entry) => entry.isFile() && entry.name !== "sidebar-build-proof.json"
    )
    .map((entry) => join(entry.parentPath, entry.name))
    .sort()
  assert(files.length > 0)
  const hash = createHash("sha256")
  for (const file of files) {
    hash.update(relative(buildDir, file))
    hash.update(await readFile(file))
  }
  return hash.digest("hex")
}
assert.equal(
  await buildDigest(),
  manifest.digest,
  "frozen build must match its manifest"
)
const provenance = { ...manifest, buildDir }
const baseline = process.env.BASELINE === "1"
const output = process.env.OUTPUT ?? "../evidence/v2-mobile-proof.json"
await mkdir("../evidence", { recursive: true })
const server = await preview({
  configFile: false,
  build: { outDir: buildDir },
  preview: { host: "127.0.0.1", port: 0 },
})
const address = server.httpServer.address() as { port: number }
const browser = await chromium.launch({ headless: true })
const context = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
})
const page = await context.newPage()
const cdp = await context.newCDPSession(page)
await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 })
const errors: string[] = []
page.on("pageerror", (e) => errors.push(e.message))
await instrument(page)
await init(page)
try {
  await page.goto(`http://127.0.0.1:${address.port}/?shell=v2`)
  await page.waitForFunction(
    () =>
      !!(window as any).__dittoSimulator &&
      !!document.querySelector("#main-content")
  )
  await page.locator("button.v2-profile-menu-trigger").click()
  const drawer = page.getByRole("dialog", {
    name: "Chats sidebar",
    exact: true,
  })
  await drawer.waitFor({ state: "visible" })
  await page.waitForTimeout(1000)
  const initial = await cacheSnapshot(page)
  await page.screenshot({ path: "../evidence/v2-mobile-sidebar-initial.png" })
  const requests = await page.evaluate(
    () => (window as any).__mobileProbe.requests
  )
  if (!baseline) {
    assert(requests.some((r: any) => r.path.includes("/chat-sidebar")))
    assert(!requests.some((r: any) => r.path.includes("/sessions?")))
    assert(!requests.some((r: any) => r.poisonOccurrences > 0))
  } else {
    assert(
      requests.some((r: any) => r.path.includes("/sessions?")),
      "unfixed control must exercise old list"
    )
  }
  await drawer.locator("button[data-chat-contact-kind=ditto]").first().click()
  await drawer.getByText("Router Agent 001", { exact: true }).first().click()
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor({ state: "visible" })
  await composer.click()
  const durationMs = 12000
  await page.evaluate(() => (window as any).__mobilePhase("event+typing"))
  await page.evaluate(
    ({ durationMs }) => {
      const w = window as any,
        p = w.__mobileProbe,
        start = performance.now()
      let seq = 0,
        terminal = 0
      const emit = (type: string, n: number, content = "") => {
        const id = `router-agent-${n}`
        const frame = {
          type,
          eventID: `mobile-${seq++}`,
          topic: `user:sim-user-001`,
          graphID: "",
          threadID: id,
          agentID: id,
          chatAgentID: id,
          streamID: `stream-${n}`,
          turnID: `turn-${n}`,
          content,
          data: { content },
          createdAt: new Date().toISOString(),
        }
        p.emitted.push({
          t: performance.now(),
          type,
          accepted: w.__dittoSimulator.emitChatFrame(frame),
        })
      }
      for (let n = 1; n <= 80; n++) emit("stream.start", n, `Router task ${n}`)
      const timer = setInterval(() => {
        const elapsed = performance.now() - start
        if (elapsed >= durationMs) {
          clearInterval(timer)
          p.deliveryEnd = performance.now()
          return
        }
        // Ten deltas each 100ms: 100/s target, report actual elapsed delivery rate.
        for (let j = 0; j < 10; j++)
          emit("chat.content", (seq % 80) + 1, `token-${seq} `)
        if (Math.floor(elapsed / 500) > terminal) {
          terminal = Math.floor(elapsed / 500)
          const n = (terminal % 80) + 1
          const row = w.__mobileFixture.sessions.find(
            (s: any) => s.id === "router-agent-" + n
          )
          row.unreadCount += 1
          row.updatedAt = new Date(
            Date.UTC(2026, 8, 13, 18) + terminal * 1000
          ).toISOString()
          emit("stream.done", n)
          emit("stream.start", n, `Next Router task ${n}`)
        }
      }, 100)
      p.deliveryStart = start
    },
    { durationMs }
  )
  const typingStart = Date.now()
  let sent = 0
  while (Date.now() - typingStart < durationMs) {
    await page.keyboard.type("mobile latency sample ", { delay: 55 })
    sent += 22
  }
  await page.waitForFunction(
    () => (window as any).__mobileProbe.deliveryEnd,
    undefined,
    { timeout: 20000 }
  )
  await page.waitForTimeout(500)

  const typed = await composer.inputValue()
  assert(typed.includes("mobile latency sample"))
  if (baseline) {
    const probe = await page.evaluate(() => (window as any).__mobileProbe)
    assert.equal(
      await buildDigest(),
      manifest.digest,
      "build changed during measurement"
    )
    await writeFile(
      output,
      JSON.stringify(
        {
          provenance,
          initial,
          requests,
          probe,
          typedLength: typed.length,
          sentCharacters: sent,
          errors,
          baseline: true,
        },
        null,
        2
      )
    )
    console.log(
      JSON.stringify({
        baseline: true,
        requests: requests.length,
        cache: initial.length,
        errors,
      })
    )
  } else {
    await page.evaluate(() => (window as any).__mobilePhase("old-search/open"))
    await page
      .getByRole("button", { name: "Back to chats", exact: true })
      .click()
    await page.locator("button.v2-profile-menu-trigger").click()
    await drawer.waitFor({ state: "visible" })
    await drawer
      .getByRole("button", { name: "Load older chats", exact: true })
      .click()
    await drawer
      .getByRole("button", { name: "Load older pinned chats", exact: true })
      .click()
    const search = drawer.getByRole("searchbox", {
      name: "Search chats",
      exact: true,
    })
    await search.fill("Archive Specialist 104")
    await drawer
      .getByRole("button", {
        name: "Open Archive Specialist 104 details",
        exact: true,
      })
      .waitFor({ state: "visible" })
    assert(
      !(await page.evaluate(() => (window as any).__mobileProbe.requests)).some(
        (r: any) =>
          r.path.includes("archive-thread-104") &&
          r.path.includes("conversations")
      ),
      "agent name search fetched content"
    )
    await search.fill("aaliyah_legacy_handle")
    await drawer
      .locator("button[data-chat-contact-kind=app]")
      .filter({ hasText: "Telegram" })
      .click()
    const old = drawer
      .getByText("Aaliyah Ledger Old Telegram", { exact: true })
      .first()
    await old.waitFor({ state: "visible" })
    const beforeOpen = await page.evaluate(
      () => (window as any).__mobileProbe.requests
    )
    assert(!beforeOpen.some((r: any) => r.poisonOccurrences > 0))
    assert(
      beforeOpen.some(
        (r: any) => r.path.includes("/chat-sidebar?") && r.path.includes("q=")
      )
    )
    await old.click()
    await page.waitForFunction(() =>
      (window as any).__mobileProbe.requests.some(
        (r: any) => r.poisonOccurrences > 0
      )
    )
    const afterOpen = await page.evaluate(() =>
      (window as any).__mobileProbe.requests.slice()
    )
    const bodies = afterOpen
      .slice(beforeOpen.length)
      .filter((r: any) => r.poisonOccurrences > 0)
    assert.equal(bodies.length, 1, "only selected old body request")
    assert.equal(bodies[0].messageRecords, 5, "bounded first page")
    assert.equal(
      new URL(bodies[0].path, "https://fixture.test").searchParams.get("limit"),
      "5"
    )
    assert.equal(errors.length, 0)
    await page
      .getByRole("button", { name: "Back to chats", exact: true })
      .click()
    await page.locator("button.v2-profile-menu-trigger").click()
    await drawer.waitFor({ state: "visible" })
    await page.evaluate(() =>
      (window as any).__dittoSimulator.selectDittosGraph("omniaura")
    )
    await page.waitForFunction(() =>
      (window as any).__mobileQueryClient
        .getQueryCache()
        .getAll()
        .some(
          (q: any) =>
            q.queryKey[1] === "app_omniaura_simulator" &&
            q.queryKey[3] === "counts" &&
            q.state.data?.total === 67
        )
    )
    const orgCache = await cacheSnapshot(page)
    assert(
      orgCache.some(
        (q: any) =>
          q.queryKey[1] === "app_omniaura_simulator" &&
          q.queryKey[3] === "recent" &&
          q.ids.length > 0 &&
          q.ids.every((id: string) => id.startsWith("org-"))
      )
    )
    assert.equal(
      await drawer
        .getByText("Aaliyah Ledger Old Telegram", { exact: true })
        .count(),
      0
    )
    await page.evaluate(() =>
      (window as any).__dittoSimulator.selectDittosGraph("main")
    )
    await page.waitForFunction(() =>
      (window as any).__mobileQueryClient
        .getQueryCache()
        .getAll()
        .some(
          (q: any) =>
            q.queryKey[1] === "" &&
            q.queryKey[3] === "counts" &&
            q.state.data?.total === 791 &&
            q.getObserversCount() > 0
        )
    )
    const probe = await page.evaluate(() => (window as any).__mobileProbe)
    await page.screenshot({ path: "../evidence/v2-mobile-sidebar-contact.png" })
    assert.equal(
      await buildDigest(),
      manifest.digest,
      "build changed during measurement"
    )
    await writeFile(
      output,
      JSON.stringify(
        {
          provenance,
          initial,
          requests,
          beforeOpen,
          afterOpen,
          probe,
          typedLength: typed.length,
          sentCharacters: sent,
          checks: 13,
          errors,
          body: await page.locator("body").innerText(),
        },
        null,
        2
      )
    )
    console.log(
      JSON.stringify({
        requests: requests.length,
        cache: initial.length,
        errors,
      })
    )
  }
} catch (error) {
  await page.screenshot({ path: "../evidence/v2-mobile-sidebar-failure.png" })
  await writeFile(
    output + ".failure.json",
    JSON.stringify(
      {
        error: String(error),
        errors,
        body: await page.locator("body").innerText(),
      },
      null,
      2
    )
  )
  throw error
} finally {
  await browser.close()
  await server.close()
}
