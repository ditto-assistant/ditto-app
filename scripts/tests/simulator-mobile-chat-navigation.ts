#!/usr/bin/env bun
/**
 * Bounded mobile navigation contract. Never sends a message or creates a row.
 * SIMULATOR_URL=<frozen-build-url> bun scripts/tests/simulator-mobile-chat-navigation.ts
 * MOBILE_CHAT_CASES=phone-320,phone-390,tablet
 */
import { chromium, type Locator, type Page } from "playwright"
import { version } from "../../package.json"
import {
  closeMobileAppMenu,
  openAgentChatDirectory,
} from "./simulator-agent-chats"

const menu = (page: Page) =>
  page.getByRole("dialog", { name: "App menu", exact: true })
const contacts = (page: Page) =>
  menu(page).getByRole("region", { name: "Dittos and chats", exact: true })
function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

async function focused(page: Page, locator: Locator) {
  const node = await locator.elementHandle()
  assert(node, "Expected focus target is missing")
  try {
    await page.waitForFunction(
      (node) => document.activeElement === node,
      node,
      { timeout: 3000 }
    )
  } finally {
    await node.dispose()
  }
}

async function assertSingleDirectory(page: Page) {
  assert(await contacts(page).isVisible(), "Drawer directory is not visible")
  assert(
    (await page.locator('[aria-label="Dittos and chats"]').count()) === 1 &&
      (await page
        .locator(".v2-shell-stage .v2-chat-contacts, .v2-mobile-chat-directory")
        .count()) === 0,
    "A second mobile directory is mounted behind the drawer"
  )
  const primary = menu(page).getByRole("navigation", {
    name: "Primary navigation",
    exact: true,
  })
  assert(
    (await primary.getByRole("button").count()) === 6 &&
      (await primary
        .getByRole("button", { name: "Chats", exact: true })
        .count()) === 0,
    "Footer navigation must contain six destinations without a Chats tile"
  )
  for (const name of [
    "Folders",
    "AI",
    "Connections",
    "Social",
    "Temporary",
    "Settings",
  ])
    await primary.getByRole("button", { name, exact: true }).waitFor()
  assert(
    (await menu(page)
      .locator(
        '.v2-mobile-app-menu__navigation [aria-label="Primary navigation"]'
      )
      .count()) === 1 &&
      (await menu(page)
        .locator('.v2-mobile-app-menu__body [aria-label="Primary navigation"]')
        .count()) === 0 &&
      (await menu(page)
        .locator(
          '.v2-mobile-app-menu__spaces, [aria-label="Spaces"], [aria-label^="Space:"]'
        )
        .count()) === 0,
    "Drawer must pin primary navigation below its directory without a Space switcher"
  )
}

/** Hold actual DOM references: reattaching a removed node is also a failure. */
async function retainUnderlyingChat(page: Page) {
  return page.evaluateHandle(() => {
    const main = document.querySelector("#main-content")!
    const stage = document.querySelector<HTMLElement>(".v2-shell-stage")!
    const composer = stage.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"], [data-testid="v2-connector-composer"] textarea'
    )!
    if (!main || !stage || !composer)
      throw new Error("Underlying chat probe is incomplete")
    const scroll = stage.querySelector<HTMLElement>(
      ".messages-scroll-view, .v2-connector-chat-scroll"
    )
    const targets = [main, stage, composer, ...(scroll ? [scroll] : [])]
    const before = {
      active: JSON.stringify(window.__dittoSimulator!.activeChat()),
      url: location.href,
      draft: composer.value,
      top: scroll?.scrollTop ?? 0,
    }
    let removals = 0
    const observer = new MutationObserver((records) => {
      for (const record of records)
        for (const node of record.removedNodes)
          if (
            targets.some((target) => node === target || node.contains(target))
          )
            removals++
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return {
      snapshot: () => ({
        before,
        connected: targets.every((target) => target.isConnected),
        sameMain: document.querySelector("#main-content") === main,
        sameComposer: stage.contains(composer),
        removals,
        active: JSON.stringify(window.__dittoSimulator!.activeChat()),
        url: location.href,
        draft: composer.value,
        top: scroll?.scrollTop ?? 0,
        isolated: stage.inert && stage.getAttribute("aria-hidden") === "true",
      }),
      dispose: () => observer.disconnect(),
    }
  })
}

async function backToOwner(page: Page, owner: string, threadId: string | null) {
  const navigation = page.locator(".v2-header-navigation")
  assert(
    (await navigation.getByRole("button").count()) === 1 &&
      (await navigation
        .getByRole("button", { name: "Back to chats", exact: true })
        .count()) === 1 &&
      (await navigation
        .getByRole("button", { name: "Open app menu", exact: true })
        .count()) === 0,
    `${owner} chat must expose only contextual Back in its header`
  )
  if (threadId) {
    // Measure retained reading position only after the opened transcript and
    // the just-filled composer finish their initial layout/bottom pinning.
    await page
      .locator(".messages-scroll-view, .v2-connector-chat-scroll")
      .evaluate(async (node) => {
        let previous = ""
        let stableSince = performance.now()
        const deadline = performance.now() + 3000
        while (performance.now() < deadline) {
          const geometry = `${node.scrollHeight}/${node.clientHeight}/${node.scrollTop}`
          if (geometry !== previous) {
            previous = geometry
            stableSince = performance.now()
          }
          if (performance.now() - stableSince > 250) return
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => resolve())
          )
        }
        throw new Error("Transcript did not settle before Back")
      })
  }
  if (owner === "Telegram") {
    // Fill can resize the connector composer while its bottom latch settles.
    // Park a real mid-history reader after geometry settles; then absolute
    // scroll must survive Back, rather than mistaking valid bottom pinning for
    // a jump. Fail if the fixture cannot exercise a nonzero reading position.
    await page.locator(".v2-connector-chat-scroll").evaluate(async (node) => {
      const max = node.scrollHeight - node.clientHeight
      if (max < 100)
        throw new Error("Connector Back requires a scrollable transcript")
      node.scrollTop = Math.floor(max * 0.45)
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
      if (node.scrollTop < 20 || node.scrollTop > max - 20)
        throw new Error("Could not park connector reader in history")
    })
  }
  const probe = await retainUnderlyingChat(page)
  const back = page.getByRole("button", { name: "Back to chats", exact: true })
  const check = async (isolated: boolean) => {
    const state = await probe.evaluate((probe) => probe.snapshot())
    assert(
      state.connected &&
        state.sameMain &&
        state.sameComposer &&
        state.removals === 0 &&
        state.draft === state.before.draft &&
        state.active === state.before.active &&
        state.url === state.before.url &&
        Math.abs(state.top - state.before.top) <= 2 &&
        state.isolated === isolated,
      `Back-to-${owner} changed the underlying chat: ${JSON.stringify(state)}`
    )
    return state
  }
  try {
    await back.click()
    await assertSingleDirectory(page)
    const detail = contacts(page).getByRole("region", {
      name: `${owner} details`,
      exact: true,
    })
    await detail.getByRole("heading", { name: owner, exact: true }).waitFor()
    assert(
      (await detail
        .locator("xpath=..")
        .getByRole("tab", { name: "Chats", exact: true })
        .getAttribute("aria-selected")) === "true",
      "Back did not restore the owner's Chats tab"
    )
    if (threadId) {
      const row = contacts(page).locator(`[data-chat-thread-id="${threadId}"]`)
      await row.waitFor()
      assert(
        (await row.getAttribute("class"))?.includes("is-active"),
        "Owner detail does not mark the current chat"
      )
    } else {
      assert(
        (await contacts(page)
          .locator("[data-chat-thread-id].is-active")
          .count()) === 0,
        "Pending draft selected an existing chat"
      )
    }
    await check(true)
    await page.keyboard.press("Escape")
    await menu(page).waitFor({ state: "detached" })
    await focused(page, back)
    return await check(false)
  } finally {
    await probe.evaluate((probe) => probe.dispose())
    await probe.dispose()
  }
}

export const mobileChatNavigationCases = [
  { id: "phone-320", viewport: { width: 320, height: 568 }, path: "/" },
  { id: "phone-390", viewport: { width: 390, height: 844 }, path: "/chat" },
  { id: "tablet", viewport: { width: 768, height: 1024 }, path: "/" },
]

export async function runMobileChatNavigation(page: Page) {
  const composer = page.getByTestId("chat-composer-textarea")
  await page
    .getByRole("heading", { name: "New chat in Main Ditto", exact: true })
    .waitFor()
  await composer.waitFor({ state: "visible" })
  assert(
    (await page
      .locator('.v2-mobile-chat-directory, [aria-label="Dittos and chats"]')
      .count()) === 0,
    "Fresh launch mounted a page directory"
  )
  assert(
    (await page.evaluate(
      () => window.__dittoSimulator!.activeChat().threadId
    )) === null,
    "Fresh launch selected an existing chat"
  )
  await composer.fill("Keep the unsent Main draft")
  const mainDraft = await backToOwner(page, "Main Ditto", null)

  await openAgentChatDirectory(page)
  const researchToggle = contacts(page).getByRole("button", {
    name: "Research agent chats",
    exact: true,
  })
  if ((await researchToggle.getAttribute("aria-expanded")) !== "true")
    await researchToggle.click()
  await contacts(page)
    .getByRole("button", { name: "New chat in Research agent", exact: true })
    .click()
  await menu(page).waitFor({ state: "detached" })
  await page
    .getByRole("heading", { name: "New chat in Research agent", exact: true })
    .waitFor()
  await composer.fill("Keep the unsent Research draft")
  const researchDraft = await backToOwner(page, "Research agent", null)

  await openAgentChatDirectory(page)
  await contacts(page)
    .getByRole("button", { name: "Open Research agent details", exact: true })
    .click()
  await contacts(page)
    .locator('[data-chat-thread-id="sim-agent-research-t1"]')
    .click()
  await menu(page).waitFor({ state: "detached" })
  await page
    .getByRole("heading", { name: "Literature pass 1", exact: true })
    .waitFor()
  await page.waitForFunction(
    () => window.__dittoSimulator!.activeChat().agentId === "sim-chat-agent"
  )
  await composer.fill("Retain this existing chat draft")
  const ownedChat = await backToOwner(
    page,
    "Research agent",
    "sim-agent-research-t1"
  )

  // The search shortcut is a drawer action, not navigation to a new chat.
  const searchProbe = await retainUnderlyingChat(page)
  try {
    await page
      .getByRole("button", { name: "Back to chats", exact: true })
      .focus()
    await page.keyboard.press("ControlOrMeta+Shift+f")
    const search = contacts(page).getByRole("searchbox", {
      name: "Search Dittos",
      exact: true,
    })
    await search.waitFor()
    await focused(page, search)
    await assertSingleDirectory(page)
    await search.fill("Research")
    await contacts(page)
      .getByRole("button", { name: "Open Research agent details", exact: true })
      .waitFor()
    await closeMobileAppMenu(page)
    const state = await searchProbe.evaluate((probe) => probe.snapshot())
    assert(
      state.connected &&
        state.removals === 0 &&
        state.draft === state.before.draft &&
        state.active === state.before.active &&
        state.url === state.before.url,
      `Search shortcut reset chat/draft: ${JSON.stringify(state)}`
    )
  } finally {
    await searchProbe.evaluate((probe) => probe.dispose())
    await searchProbe.dispose()
  }

  await openAgentChatDirectory(page)
  await contacts(page)
    .getByRole("searchbox", { name: "Search Dittos", exact: true })
    .fill("")
  const createProbe = await retainUnderlyingChat(page)
  const directoryScroll = contacts(page).locator(".v2-chat-contacts__directory")
  const createActions = [
    "New chat",
    "New Ditto",
    "New file",
    "Upload",
    "Invite friend",
    "Connection",
  ]
  try {
    assert(
      (await menu(page)
        .getByRole("button", { name: "Create", exact: true })
        .count()) === 1 &&
        (await menu(page)
          .locator(".v2-mobile-app-menu__footer")
          .getByRole("button", { name: "Create", exact: true })
          .count()) === 0,
      "Drawer must have one top Create control and no footer Create"
    )
    const trigger = menu(page)
      .locator(".v2-chat-contacts__toolbar")
      .getByRole("button", { name: "Create", exact: true })
    assert(
      (await trigger.count()) === 1,
      "Directory toolbar must own the only Create control"
    )
    await trigger.scrollIntoViewIfNeeded()
    const beforeTop = await directoryScroll.evaluate((node) => node.scrollTop)
    const directoryNode = await directoryScroll.elementHandle()
    assert(directoryNode, "Create lost its owning directory")
    try {
      const box = await trigger.boundingBox()
      assert(
        box && box.width >= 44 && box.height >= 44,
        "Create touch target is below 44px"
      )
      assert(
        (await trigger
          .locator('[data-v2-icon="sidebar-create"][aria-hidden="true"]')
          .count()) === 1,
        "Create does not reuse the decorative canonical icon"
      )
      assert(
        (await trigger.getAttribute("aria-haspopup")) === "dialog",
        "Create is not announced as opening a dialog"
      )
      await trigger.focus()
      await trigger.press("Enter")
      const sheet = page.getByRole("dialog", {
        name: "What would you like to make?",
        exact: true,
      })
      await sheet.waitFor()
      const menuBox = await menu(page).boundingBox()
      const sheetBox = await sheet.boundingBox()
      assert(menuBox && sheetBox, "Create or its owning App menu has no bounds")
      assert(
        (["x", "y", "width", "height"] as const).every(
          (key) => Math.abs(sheetBox[key] - menuBox[key]) <= 1
        ),
        `Create must fill its App menu card: ${JSON.stringify({ menuBox, sheetBox })}`
      )
      assert(
        (await trigger.getAttribute("aria-expanded")) === "true",
        "Create trigger did not announce its open state"
      )
      assert(
        (await sheet.locator(".v2-create-actions button").count()) ===
          createActions.length,
        "Create sheet action set changed"
      )
      for (const name of createActions) {
        const action = sheet.getByRole("button", {
          name: new RegExp(`^${name}\\b`),
        })
        await action.scrollIntoViewIfNeeded()
        const actionBox = await action.boundingBox()
        assert(
          actionBox &&
            actionBox.x >= sheetBox.x - 1 &&
            actionBox.y >= sheetBox.y - 1 &&
            actionBox.x + actionBox.width <= sheetBox.x + sheetBox.width + 1 &&
            actionBox.y + actionBox.height <= sheetBox.y + sheetBox.height + 1,
          `Create action ${name} is clipped: ${JSON.stringify({ sheetBox, actionBox })}`
        )
        // Trial verifies the visible hit target without creating anything.
        await action.click({ trial: true })
      }
      const close = sheet.getByRole("button", { name: "Close", exact: true })
      assert(
        await close.evaluate((button) => {
          const rect = button.getBoundingClientRect()
          const target = document.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2
          )
          return target !== null && button.contains(target)
        }),
        "Create header Close must remain accessible while browsing its actions"
      )
      await sheet.evaluate((node) => {
        if (
          !node.contains(document.activeElement) ||
          node.closest('[inert], [aria-hidden="true"]')
        )
          throw new Error("Create sheet did not own accessible focus")
      })
      await page.keyboard.press("Escape")
      await sheet.waitFor({ state: "detached" })
      await focused(page, trigger)
      assert(
        await menu(page).isVisible(),
        "Create Escape also dismissed the directory"
      )
      assert(
        (await trigger.getAttribute("aria-expanded")) === "false",
        "Create trigger remained expanded"
      )
      assert(
        await directoryNode.evaluate(
          (node, top) =>
            node.isConnected && Math.abs(node.scrollTop - top) <= 2,
          beforeTop
        ),
        "Create rebuilt or scrolled its directory"
      )
    } finally {
      await directoryNode.dispose()
    }
    const state = await createProbe.evaluate((probe) => probe.snapshot())
    assert(
      state.connected &&
        state.removals === 0 &&
        state.draft === state.before.draft &&
        state.active === state.before.active &&
        state.url === state.before.url,
      `Create dismissal reset underlying draft: ${JSON.stringify(state)}`
    )
  } finally {
    await createProbe.evaluate((probe) => probe.dispose())
    await createProbe.dispose()
  }

  await contacts(page)
    .getByRole("button", { name: "Open Telegram details", exact: true })
    .click()
  const connector = contacts(page)
    .locator("button[data-chat-thread-id]")
    .filter({ hasText: "Aurora Launch Crew" })
  const connectorId = await connector.getAttribute("data-chat-thread-id")
  assert(connectorId, "Connector fixture is missing")
  await connector.click()
  await menu(page).waitFor({ state: "detached" })
  const connectorComposer = page.locator(
    '[data-testid="v2-connector-composer"] textarea'
  )
  await connectorComposer.waitFor()
  await connectorComposer.fill("Unsent connector draft — do not send")
  const connectorChat = await backToOwner(page, "Telegram", connectorId)
  const journal = await page.evaluate(() => ({
    requests: window.__dittoSimulator!.sidebarRequests(),
    created: localStorage.getItem("ditto-simulator-created-agents-and-chats"),
  }))
  assert(
    journal.created === null,
    "Navigation/Create dismissal eagerly created empty chats"
  )
  assert(
    !journal.requests.some(({ path }) => {
      const url = new URL(path, "http://simulator.local")
      return (
        /\/chat-sidebar\/(counts|unread)/.test(url.pathname) ||
        (url.pathname.endsWith("/chat-sidebar") &&
          url.searchParams.get("view") !== "agents" &&
          !url.searchParams.get("agentId") &&
          !url.searchParams.get("provider") &&
          !url.searchParams.get("router"))
      )
    }),
    "Back/search/Create enabled unrequested global chat lanes"
  )
  return {
    mainDraft,
    researchDraft,
    ownedChat,
    connectorChat,
    singleDirectory: true,
    singleHeaderNavigation: true,
    topCreateControls: 1,
    footerCreateControls: 0,
    fullCreateActions: createActions,
    noEmptyRows: true,
  }
}

if (import.meta.main) {
  const base = process.env.SIMULATOR_URL
  assert(
    base,
    "Set SIMULATOR_URL to the parent's frozen new build; no stale-port default"
  )
  const cases = mobileChatNavigationCases.filter(
    ({ id }) =>
      !process.env.MOBILE_CHAT_CASES ||
      process.env.MOBILE_CHAT_CASES.split(",").includes(id)
  )
  assert(cases.length, "No mobile navigation cases selected")
  const browser = await chromium.launch({ headless: true })
  let failed = false
  try {
    for (const testCase of cases) {
      const context = await browser.newContext({
        viewport: testCase.viewport,
        hasTouch: true,
      })
      const page = await context.newPage()
      page.setDefaultTimeout(15_000)
      page.setDefaultNavigationTimeout(30_000)
      const issues: string[] = []
      page.on("pageerror", (error) => issues.push(error.message))
      page.on("console", (message) => {
        if (message.text().includes("[REGRESSION] #main-content remounted"))
          issues.push(message.text())
      })
      page.on("request", (request) => {
        if (/^\/api\/v\d+\//.test(new URL(request.url()).pathname))
          issues.push(`Unmocked API: ${request.method()} ${request.url()}`)
      })
      try {
        await page.addInitScript(
          (v) =>
            localStorage.setItem(
              "whats-new-dismissed-versions",
              JSON.stringify([v])
            ),
          version
        )
        const url = new URL(base)
        url.pathname = testCase.path
        await page.goto(url.href, { waitUntil: "domcontentloaded" })
        const result = await runMobileChatNavigation(page)
        assert(issues.length === 0, issues.join("; "))
        console.log(`PASS ${testCase.id} ${JSON.stringify(result)}`)
      } catch (error) {
        failed = true
        console.error(`FAIL ${testCase.id}`, error, issues)
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  if (failed) process.exitCode = 1
}
