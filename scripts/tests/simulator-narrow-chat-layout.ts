#!/usr/bin/env bun
/**
 * Populated narrow directory/drawer regression, also enforced by stability CI.
 * SIMULATOR_URL=http://127.0.0.1:3026 bun scripts/tests/simulator-narrow-chat-layout.ts
 * NARROW_CHAT_CASES=phone-320-light,phone-390-dark,tablet-dark
 * NARROW_CHAT_ARTIFACT_DIR=/absolute/qa/screenshots saves simulator evidence.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Locator, type Page } from "playwright"
import { version } from "../../package.json"

export const narrowChatCases = [
  { name: "phone-320", viewport: { width: 320, height: 568 } },
  { name: "phone-390", viewport: { width: 390, height: 844 } },
  { name: "tablet", viewport: { width: 768, height: 1024 } },
].flatMap((size) =>
  (["light", "dark"] as const).map((theme) => ({
    ...size,
    theme,
    id: `${size.name}-${theme}`,
  }))
)
export type NarrowChatCase = (typeof narrowChatCases)[number]

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

export async function prepareNarrowChatLayout(
  page: Page,
  testCase: NarrowChatCase
) {
  await page.emulateMedia({ colorScheme: testCase.theme })
  await page.addInitScript(
    ({ theme, dismissedVersion }) => {
      localStorage.setItem("ditto-appearance", JSON.stringify({ theme }))
      localStorage.setItem(
        "whats-new-dismissed-versions",
        JSON.stringify([dismissedVersion])
      )
    },
    { theme: testCase.theme, dismissedVersion: version }
  )
}

async function directoryLayout(directory: Locator) {
  return directory.evaluate((element) => {
    const rows = Array.from(
      element.querySelectorAll<HTMLElement>("[data-chat-row-id]")
    ).map((row) => {
      const mark = row.querySelector(".v2-chat-contact-mark")!
      const copy = row.querySelector(".v2-chat-contact-row__copy")!
      const rect = row.getBoundingClientRect()
      return {
        id: row.dataset.chatRowId,
        name: copy.querySelector("strong")?.textContent,
        section: row
          .closest("[data-chat-directory-section]")
          ?.getAttribute("data-chat-directory-section"),
        kind: row.dataset.chatContactKind,
        markX: mark.getBoundingClientRect().x,
        copyX: copy.getBoundingClientRect().x,
        width: rect.width,
        height: rect.height,
        subtitle: copy.querySelector("small")?.textContent ?? "",
      }
    })
    return {
      sections: Array.from(
        element.querySelectorAll("section[data-chat-directory-section]")
      ).map((section) => ({
        label: section.getAttribute("aria-label"),
        heading: section.querySelector("h3")?.textContent,
      })),
      rows,
      newAgents: Array.from(element.querySelectorAll("button")).filter(
        (button) => button.textContent?.trim() === "New agent"
      ).length,
      width: element.getBoundingClientRect().width,
      scrollWidth: element.scrollWidth,
    }
  })
}

function layoutIssues(
  layout: Awaited<ReturnType<typeof directoryLayout>>,
  surface: string
) {
  const issues: string[] = []
  const check = (value: unknown, message: string) => {
    if (!value) issues.push(`${surface}: ${message}`)
  }
  check(
    JSON.stringify(layout.sections) ===
      JSON.stringify([
        { label: "Agents", heading: "Agents" },
        { label: "Messaging apps", heading: "Messaging apps" },
      ]),
    `missing explicit ordered Agents/Messaging apps sections: ${JSON.stringify(layout.sections)}`
  )
  for (const name of ["Main Ditto", "Research agent", "Coding agent"])
    check(
      layout.rows.some((row) => row.name === name && row.section === "agents"),
      `${name} is not in Agents`
    )
  for (const name of ["Telegram", "Slack", "Discord"])
    check(
      layout.rows.some(
        (row) => row.name === name && row.section === "messaging"
      ),
      `${name} is not in Messaging apps`
    )
  check(layout.rows.length >= 10, "populated fixture unexpectedly empty")
  check(
    layout.rows.every((row) =>
      row.kind === "app"
        ? row.section === "messaging"
        : row.section === "agents"
    ),
    "agent and messaging-app taxonomies were interleaved"
  )
  const coding = layout.rows.find((row) => row.name === "Coding agent")
  check(coding?.subtitle.includes("Claude Code"), "connector identity missing")
  check(
    !layout.rows.some((row) => row.subtitle === "Ditto agent"),
    "redundant native-agent subtitle consumes narrow layout"
  )
  for (const key of ["markX", "copyX"] as const) {
    const positions = layout.rows.map((row) => row[key])
    check(
      positions.length > 0 &&
        Math.max(...positions) - Math.min(...positions) <= 1,
      `${key} columns differ across native/connected/provider rows: ${JSON.stringify(positions)}`
    )
  }
  check(
    layout.newAgents === 1,
    `expected one New agent, got ${layout.newAgents}`
  )
  check(
    layout.scrollWidth <= layout.width + 1,
    "directory overflows horizontally"
  )
  check(
    layout.rows.every((row) => row.height >= 44 && row.width >= 44),
    "a directory row has a touch target below 44px"
  )
  return issues
}

export async function runNarrowChatLayout(
  page: Page,
  testCase: NarrowChatCase,
  artifactDirectory?: string
) {
  const stage = page.locator(".v2-shell-stage")
  const home = stage.getByRole("region", {
    name: "Agents and chats",
    exact: true,
  })
  await home
    .getByRole("button", { name: "Open Research agent details" })
    .waitFor()
  assert(
    await page
      .locator("html")
      .evaluate(
        (element, theme) => element.classList.contains(theme),
        testCase.theme
      ),
    `requested ${testCase.theme} theme was not applied`
  )
  // Decorative fixture ONLY behind the shell. Never style the drawer, its
  // children, or the stage mask: the app must supply their actual opacity.
  await page.locator(".v2-product-shell").evaluate((element) => {
    ;(element as HTMLElement).style.backgroundImage =
      'url("/assets/v2-waitlist/wave-grid.webp")'
  })
  const initial = await directoryLayout(home)
  const issues = layoutIssues(initial, "home")
  if (artifactDirectory && testCase.id === "phone-320-light")
    await page.screenshot({
      path: `${artifactDirectory}/narrow-followup-${testCase.id}-directory.png`,
    })

  const scroller = home.locator(".v2-chat-contacts__directory")
  const box = await scroller.boundingBox()
  assert(box, "directory scroll container is missing")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 180)
  await page.waitForFunction(
    () =>
      (document.querySelector<HTMLElement>(
        ".v2-shell-stage .v2-chat-contacts__directory"
      )?.scrollTop ?? 0) > 20
  )
  const opener = page.getByRole("button", {
    name: "Open profile menu",
    exact: true,
  })
  // Observe exact existing nodes; a replacement with identical markup is not
  // stability. Drawer opening may add a second directory, never remove home.
  const probe = await page.evaluateHandle(() => {
    const main = document.querySelector("#main-content")!
    const stage = document.querySelector<HTMLElement>(".v2-shell-stage")!
    const directory = stage.querySelector<HTMLElement>(
      ".v2-chat-contacts__directory"
    )!
    const row = directory.querySelector("[data-chat-row-id]")!
    const opener = document.querySelector('[aria-label="Open profile menu"]')!
    const targets = [main, stage, directory, row, opener]
    const beforeTop = directory.scrollTop
    let removals = 0
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const removed of mutation.removedNodes)
          if (
            targets.some(
              (target) => removed === target || removed.contains(target)
            )
          )
            removals++
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return {
      snapshot: () => ({
        connected: targets.every((target) => target.isConnected),
        removals,
        beforeTop,
        top: directory.scrollTop,
        focused: document.activeElement === opener,
        inert: stage.inert,
        hidden: stage.getAttribute("aria-hidden"),
      }),
      dispose: () => observer.disconnect(),
    }
  })
  let closed
  let drawerLayout
  let chromeMetrics: Record<string, unknown> = {}
  try {
    await opener.click()
    const drawer = page.getByRole("dialog", {
      name: "Chats sidebar",
      exact: true,
    })
    await drawer.waitFor()
    await page.waitForTimeout(400) // complete the real drawer transition
    const directory = drawer.getByRole("region", {
      name: "Agents and chats",
      exact: true,
    })
    await directory
      .getByRole("button", { name: "Open Research agent details" })
      .waitFor()
    drawerLayout = await directoryLayout(directory)
    issues.push(...layoutIssues(drawerLayout, "drawer"))
    const chrome = await drawer.evaluate((element) => {
      const header = element.querySelector(".v2-mobile-utility-header")!
      const buttons = Array.from(header.querySelectorAll("button")).map(
        (button) => ({
          label:
            button.getAttribute("aria-label") || button.textContent?.trim(),
          ...button.getBoundingClientRect().toJSON(),
        })
      )
      const title = header.querySelector(".v2-mobile-utility-title")!
      const overlay = element.closest(".v2-sidebar-overlay")!
      const stage = document.querySelector<HTMLElement>(".v2-shell-stage")!
      const home = stage.querySelector(".v2-mobile-chat-directory")!
      const color = (value: string) => {
        const canvas = document.createElement("canvas")
        canvas.width = canvas.height = 1
        const context = canvas.getContext("2d")!
        context.fillStyle = value
        context.fillRect(0, 0, 1, 1)
        return Array.from(context.getImageData(0, 0, 1, 1).data)
      }
      const computed = getComputedStyle(element)
      const themeColor = document.createElement("span")
      themeColor.style.backgroundColor = "var(--v2-canvas)"
      element.append(themeColor)
      const expectedColor = color(getComputedStyle(themeColor).backgroundColor)
      themeColor.remove()
      return {
        buttons,
        title: title.getBoundingClientRect().toJSON(),
        header: header.getBoundingClientRect().toJSON(),
        drawer: element.getBoundingClientRect().toJSON(),
        background: color(computed.backgroundColor),
        expectedColor,
        overlayBackground: color(getComputedStyle(overlay).backgroundColor),
        waveCount: overlay.querySelectorAll(".v2-mobile-sidebar-wave").length,
        beforeImage: getComputedStyle(overlay, "::before").backgroundImage,
        homeVisibility: getComputedStyle(home).visibility,
        homeOpacity: getComputedStyle(home).opacity,
        stageHidden: stage.getAttribute("aria-hidden"),
        stageInert: stage.inert,
        focusedInDrawer: element.contains(document.activeElement),
        docWidth: document.documentElement.scrollWidth,
        viewportWidth: innerWidth,
      }
    })
    chromeMetrics = chrome
    const check = (value: unknown, message: string) => {
      if (!value) issues.push(message)
    }
    check(
      JSON.stringify(chrome.buttons.map((button) => button.label)) ===
        JSON.stringify([
          "Search everything",
          "Chats sidebar options",
          "Close sidebar",
        ]),
      `header has redundant controls: ${JSON.stringify(chrome.buttons)}`
    )
    check(
      chrome.buttons.every(
        (button) => button.width >= 44 && button.height >= 44
      ),
      "header control target below44px"
    )
    check(
      chrome.buttons.every(
        (button) => Math.abs(button.y - chrome.buttons[0]!.y) <= 1
      ),
      "header controls wrap onto multiple rows"
    )
    const headerRects = [chrome.title, ...chrome.buttons]
    check(
      headerRects.every(
        (rect) =>
          rect.x >= chrome.header.x - 1 && rect.right <= chrome.header.right + 1
      ),
      "header content extends outside drawer"
    )
    check(
      headerRects.every((rect, index) =>
        headerRects
          .slice(index + 1)
          .every(
            (other) =>
              Math.min(rect.right, other.right) <=
                Math.max(rect.x, other.x) + 1 ||
              Math.min(rect.bottom, other.bottom) <=
                Math.max(rect.y, other.y) + 1
          )
      ),
      "header controls overlap title or each other"
    )
    check(
      chrome.background[3] === 255 &&
        JSON.stringify(chrome.background) ===
          JSON.stringify(chrome.expectedColor),
      `drawer is not opaque themed canvas: ${JSON.stringify(chrome.background)}`
    )
    check(chrome.overlayBackground[3] === 255, "drawer overlay is translucent")
    check(
      chrome.waveCount === 0 && chrome.beforeImage === "none",
      "decorative wave remains inside navigation"
    )
    check(
      chrome.homeVisibility === "hidden" || chrome.homeOpacity === "0",
      "shifted stage still shows a second readable directory"
    )
    check(
      chrome.stageInert &&
        chrome.stageHidden === "true" &&
        chrome.focusedInDrawer,
      "drawer does not isolate focus/accessibility from stage"
    )
    check(
      chrome.docWidth <= chrome.viewportWidth + 1,
      "drawer causes page horizontal overflow"
    )
    const footer = drawer.locator(".v2-mobile-utility-footer")
    check(
      (await footer
        .getByRole("button", { name: "Create", exact: true })
        .count()) === 1,
      "generic Create missing from sidebar footer"
    )
    check(
      (await footer
        .getByRole("button", { name: "Settings", exact: true })
        .count()) === 1,
      "Settings missing from sidebar footer"
    )
    const footerTargets = await footer
      .locator("button")
      .evaluateAll((buttons) =>
        buttons.map((button) => button.getBoundingClientRect().toJSON())
      )
    check(
      footerTargets.length === 2 &&
        footerTargets.every(
          (rect) =>
            rect.width >= 44 &&
            rect.height >= 44 &&
            rect.x >= 0 &&
            rect.right <= chrome.drawer.right + 1 &&
            rect.bottom <= chrome.drawer.bottom + 1
        ),
      `footer controls are clipped or below 44px: ${JSON.stringify(footerTargets)}`
    )
    if (artifactDirectory && testCase.id === "phone-390-dark")
      await page.screenshot({
        path: `${artifactDirectory}/narrow-followup-${testCase.id}-drawer.png`,
      })
    // Reach providers in the same populated scroll container without fetching
    // every agent page. This also makes the distinct Messaging apps group
    // visible in the short simulator recording.
    const telegram = directory.getByRole("button", {
      name: "Open Telegram details",
      exact: true,
    })
    await telegram.scrollIntoViewIfNeeded()
    await telegram.waitFor({ state: "visible" })
    check(
      !(
        await page.evaluate(() => window.__dittoSimulator!.sidebarRequests())
      ).some(({ path }) =>
        new URL(path, "http://simulator.local").searchParams.has("agentCursor")
      ),
      "Reaching Messaging apps automatically enumerated the agent roster"
    )
    await drawer
      .getByRole("button", { name: "Close sidebar", exact: true })
      .click()
    await drawer.waitFor({ state: "detached" })
    await page.waitForTimeout(400)
    closed = await probe.evaluate((state) => state.snapshot())
    check(
      closed.connected && closed.removals === 0,
      `open/close removed the mounted home: ${JSON.stringify(closed)}`
    )
    check(
      closed.focused && !closed.inert && closed.hidden !== "true",
      `close did not restore accessible opener focus: ${JSON.stringify(closed)}`
    )
    check(
      Math.abs(closed.top - closed.beforeTop) <= 2,
      `drawer changed home directory scroll: ${JSON.stringify(closed)}`
    )
    check(await home.isVisible(), "directory stayed masked after closing")
    assert(issues.length === 0, issues.join("; "))
  } finally {
    await probe.evaluate((state) => state.dispose())
    await probe.dispose()
  }

  // Exercise the actual disclosure after layout checks. It must be reachable,
  // distinct from the details row, and retain the correct bounded agent lane.
  const toggle = home.getByRole("button", {
    name: "Research agent chats",
    exact: true,
  })
  await toggle.click()
  const group = home.locator(
    `[id="${await toggle.getAttribute("aria-controls")}"]`
  )
  await page.waitForFunction(
    (id) =>
      document.getElementById(id!)?.querySelectorAll("[data-chat-thread-id]")
        .length === 4,
    await toggle.getAttribute("aria-controls")
  )
  const childIds = await group
    .locator("[data-chat-thread-id]")
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("data-chat-thread-id")).sort()
    )
  assert(
    JSON.stringify(childIds) ===
      JSON.stringify(
        [
          "sim-agent-research-main",
          "sim-agent-research-t1",
          "sim-agent-research-t2",
          "sim-agent-research-t3",
        ].sort()
      ),
    `disclosure did not show Research's exact owned chats: ${JSON.stringify(childIds)}`
  )
  await toggle.click()
  await group.waitFor({ state: "detached" })
  assert(
    await toggle.evaluate((element) => element === document.activeElement),
    "collapsing lost disclosure focus"
  )
  const requests = await page.evaluate(() =>
    window.__dittoSimulator!.sidebarRequests()
  )
  assert(
    requests.some(({ path }) => {
      const params = new URL(path, "http://simulator.local").searchParams
      return (
        params.get("agentId") === "sim-chat-agent" &&
        params.get("limit") === "30" &&
        params.get("pinnedLimit") === "30"
      )
    }),
    "Research expansion did not request its bounded agent lane"
  )
  assert(
    !requests.some(({ path }) => {
      const url = new URL(path, "http://simulator.local")
      return (
        /\/chat-sidebar\/(counts|unread)/.test(url.pathname) ||
        (url.pathname.endsWith("/chat-sidebar") &&
          url.searchParams.get("view") !== "agents" &&
          !url.searchParams.get("agentId") &&
          !url.searchParams.get("provider"))
      )
    }),
    "default directory/drawer enabled global Recents"
  )
  return {
    case: testCase.id,
    homeRows: initial.rows.length,
    drawerRows: drawerLayout.rows.length,
    childIds,
    chrome: chromeMetrics,
    closed,
  }
}

if (import.meta.main) {
  const filter = process.env.NARROW_CHAT_CASES?.split(",")
  const cases = narrowChatCases.filter(
    (testCase) => !filter || filter.includes(testCase.id)
  )
  assert(cases.length > 0, "No narrow chat layout cases selected")
  const artifacts = process.env.NARROW_CHAT_ARTIFACT_DIR
  if (artifacts) await mkdir(artifacts, { recursive: true })
  const browser = await chromium.launch({ headless: true })
  let passed = 0
  try {
    for (const testCase of cases) {
      const context = await browser.newContext({
        viewport: testCase.viewport,
        hasTouch: true,
        ...(artifacts && testCase.id === "phone-390-dark"
          ? { recordVideo: { dir: artifacts, size: testCase.viewport } }
          : {}),
      })
      const page = await context.newPage()
      const issues: string[] = []
      page.on("pageerror", (error) => issues.push(error.message))
      page.on("request", (request) => {
        if (/^\/api\/v\d+\//.test(new URL(request.url()).pathname))
          issues.push(`Unmocked API request: ${request.url()}`)
      })
      try {
        await prepareNarrowChatLayout(page, testCase)
        await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3018", {
          waitUntil: "domcontentloaded",
        })
        const metrics = await runNarrowChatLayout(page, testCase, artifacts)
        assert(issues.length === 0, issues.join("; "))
        passed++
        console.log(`PASS ${testCase.id} ${JSON.stringify(metrics)}`)
      } catch (error) {
        console.error(`FAIL ${testCase.id}`, error, issues)
      } finally {
        await context.close()
        if (artifacts && page.video())
          await page
            .video()!
            .saveAs(
              `${artifacts}/narrow-followup-${testCase.id}-simulator.webm`
            )
      }
    }
  } finally {
    await browser.close()
  }
  console.log(`Narrow chat layout: ${passed}/${cases.length} passed`)
  if (passed !== cases.length) process.exitCode = 1
}
