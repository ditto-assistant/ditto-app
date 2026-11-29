#!/usr/bin/env bun
/**
 * Agent/chat browser regressions, also imported by the shell stability harness.
 * SIMULATOR_URL=http://127.0.0.1:3018 bun scripts/tests/simulator-agent-chats.ts
 * AGENT_CHAT_SCENARIOS=hierarchy,pagination,short-page,creation,reset,deep-link,error,lifecycle,new-user-creation,settings,space-main,inline-expansion
 * AGENT_CHAT_VIEWPORTS=desktop,mobile,narrow-mobile
 */
import { chromium, type Locator, type Page } from "playwright"
import { version } from "../../package.json"
import { handleMockChatSidebar } from "../../src/simulator/mockChatSidebar"
import { SIMULATOR_USER_ID } from "../../src/simulator/simulatorConfig"

const root = (page: Page) =>
  page
    .getByRole("region", { name: "Dittos and chats", exact: true })
    .filter({ visible: true })
const rows = (page: Page) =>
  root(page).locator(".chat-contact-conversations button[data-chat-thread-id]")
function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

async function waitForRows(page: Page, count: number) {
  // On narrow layouts an identity selection closes the App menu before its
  // details mount as the foreground surface. Do not capture the outgoing
  // drawer region: its close animation can leave us waiting on a detached
  // node while the real list is already visible underneath.
  const menu = page.getByRole("dialog", { name: "App menu", exact: true })
  if (await menu.count()) await menu.waitFor({ state: "detached" })
  const region = await root(page).elementHandle()
  assert(region, "Active chat directory is missing")
  try {
    await page.waitForFunction(
      ({ region, count }) =>
        region.querySelectorAll(
          ".chat-contact-conversations button[data-chat-thread-id]"
        ).length === count,
      { region, count }
    )
  } finally {
    await region.dispose()
  }
}

async function directory(page: Page) {
  await page.locator("#main-content").waitFor()
  // The narrow app menu hosts the directory in the legacy shell. Studio uses
  // its recent-chat navigation there, so directory-specific mobile coverage
  // is exercised by the scroll harness against that live list.
  if ((page.viewportSize()?.width ?? 1440) < 1024) await openMobileAppMenu(page)
  const backToContacts = root(page).getByRole("button", {
    name: "Back to chat contacts",
    exact: true,
  })
  await page.waitForFunction(
    () => {
      const contacts = document.querySelector<HTMLElement>(
        '[aria-label="Dittos and chats"]'
      )
      return !!contacts?.querySelector(
        'button[aria-label^="Filter chats:"], button[aria-label="Back to chat contacts"]'
      )
    },
    undefined,
    { timeout: 15_000 }
  )
  if (await backToContacts.isVisible()) await backToContacts.click()
  if ((page.viewportSize()?.width ?? 1440) >= 1024) {
    const directory = root(page)
    if (!(await directory.isVisible().catch(() => false))) {
      await page
        .getByRole("button", { name: "Chat navigation options", exact: true })
        .first()
        .click()
      await page
        .getByRole("menuitem", { name: "All chats", exact: true })
        .click()
    }
  }
  await root(page)
    .getByRole("button", { name: /^Filter chats: (Dittos|Recents)$/ })
    .waitFor({ state: "visible" })
}

export { directory as openAgentChatDirectory }

/** Exercise the visible compact filter, including its portaled radio choices. */
export async function selectChatFilter(
  page: Page,
  contacts: Locator,
  value: "Dittos" | "Recents"
) {
  await contacts
    .getByRole("button", { name: /^Filter chats: (Dittos|Recents)$/ })
    .click()
  const menu = page.getByRole("menu", { name: "Filter chats", exact: true })
  // The portaled menu enters with a scale animation. A pointer click can
  // chase the moving radio item until Kobalte removes that render; keyboard
  // activation exercises the same selection contract without that race.
  await menu
    .getByRole("menuitemradio", { name: value, exact: true })
    .press("Enter")
  await menu.waitFor({ state: "detached" })
  await contacts
    .getByRole("button", { name: `Filter chats: ${value}`, exact: true })
    .waitFor()
}

/** Every narrow surface, Home included, exposes one dedicated app-menu control. */
export async function openMobileAppMenu(page: Page) {
  const menu = page.getByRole("dialog", { name: "App menu", exact: true })
  // A closing drawer is briefly visible but no longer interactive. Wait for
  // its real close before reopening, rather than clicking its outgoing rows.
  if (await menu.isVisible()) {
    if (await page.locator(".product-shell.is-mobile-sidebar-open").count())
      return
    await menu.waitFor({ state: "detached" })
  }
  const navigation = page.locator(".header-navigation, .studio-header-leading")
  const trigger = navigation.getByRole("button", {
    name: /^(Open navigation|Open app menu)$/,
  })
  await trigger.waitFor({ state: "visible" })
  assert(
    (await trigger.count()) === 1,
    "Narrow header must expose one dedicated app-menu control"
  )
  await trigger.click()
  await menu.waitFor()
  await page.waitForFunction(() => {
    const drawer = document.querySelector<HTMLElement>("#mobile-sidebar")
    return !!drawer && drawer.getBoundingClientRect().left >= -0.1
  })
}

export async function navigateMobilePrimary(
  page: Page,
  destination: "Library" | "Friends" | "Temporary"
) {
  // There is no destination list in the drawer (DITTO-1753): every tool is
  // in the launcher beside Search.
  await openMobileAppMenu(page)
  const menu = page.getByRole("dialog", { name: "App menu", exact: true })
  await menu.getByRole("button", { name: /^Apps, code and tools/ }).click()
  await page
    .getByRole("menuitem", {
      name: destination === "Temporary" ? "Temporary chat" : destination,
      exact: true,
    })
    .click()
  await menu.waitFor({ state: "detached" })
}

/** Desktop keeps its direct action; mobile exposes the complete Create sheet. */
export async function openNewDittoSheet(page: Page) {
  await directory(page)
  if ((page.viewportSize()?.width ?? 1440) < 1024) {
    await root(page)
      .locator(".chat-contacts__toolbar")
      .getByRole("button", { name: "Create", exact: true })
      .click()
    await page
      .getByRole("dialog", {
        name: "What would you like to make?",
        exact: true,
      })
      .getByRole("button", { name: /^New Ditto\b/ })
      .click()
  } else {
    await root(page)
      .getByRole("button", { name: "New Ditto", exact: true })
      .click()
  }
  await page.getByRole("dialog", { name: "New Ditto", exact: true }).waitFor()
}

/** Themed section picker: selection, selected radio, dismissal and return focus. */
export async function selectMobileSettingsSection(
  page: Page,
  label: string,
  sectionLabel = "Settings section"
) {
  const trigger = page.getByRole("button", {
    name: sectionLabel,
    exact: true,
  })
  const menu = page.getByRole("menu", { name: sectionLabel, exact: true })
  const previousTrigger = await trigger.elementHandle()
  assert(previousTrigger, "Settings section trigger is missing")
  await trigger.click()
  const choice = menu.getByRole("menuitemradio", { name: label, exact: true })
  await menu.waitFor()
  const openedFocus = await menu.evaluate((node) => ({
    inside: node.contains(document.activeElement),
    active: document.activeElement?.outerHTML.slice(0, 400),
  }))
  await choice.click()
  await menu.waitFor({ state: "detached" })
  const node = await trigger.elementHandle()
  assert(node, "Settings section trigger disappeared")
  try {
    await page.waitForFunction(
      (node) => document.activeElement === node,
      node,
      { timeout: 3000 }
    )
  } catch (error) {
    const state = await node.evaluate((node) => ({
      sameTrigger: document.querySelector("#settings-mobile-section") === node,
      connected: node.isConnected,
      active: document.activeElement?.outerHTML.slice(0, 600),
      trigger: node.outerHTML.slice(0, 600),
      path: location.pathname,
    }))
    const previous = await previousTrigger.evaluate((node) => ({
      previousConnected: node.isConnected,
      previousIsCurrent:
        document.querySelector("#settings-mobile-section") === node,
    }))
    throw new Error(
      `Settings ${label} selection lost trigger focus: ${JSON.stringify({ openedFocus, ...state, ...previous })}; ${String(error)}`
    )
  } finally {
    await node.dispose()
    await previousTrigger.dispose()
  }
  await trigger.press("ArrowDown")
  await choice.waitFor()
  assert(
    (await choice.getAttribute("aria-checked")) === "true",
    "Settings section selection did not update " + label
  )
  // Kobalte mounts the collection before its deferred keyboard autofocus.
  // Escape while focus is still on the trigger reaches the app-level handler
  // instead of the popup. Require the menu to own keyboard input first, as
  // the Space picker contract does, without imperatively moving focus.
  const menuNode = await menu.elementHandle()
  assert(
    menuNode,
    "Settings section menu disappeared before keyboard dismissal"
  )
  try {
    await page.waitForFunction(
      (node) => node.contains(document.activeElement),
      menuNode,
      { timeout: 3000 }
    )
  } finally {
    await menuNode.dispose()
  }
  await page.keyboard.press("Escape")
  await menu.waitFor({ state: "detached" })
  const returnTarget = await trigger.elementHandle()
  assert(returnTarget, "Settings section trigger disappeared after Escape")
  try {
    await page.waitForFunction(
      (node) => document.activeElement === node,
      returnTarget,
      { timeout: 3000 }
    )
  } finally {
    await returnTarget.dispose()
  }
}

export async function closeMobileAppMenu(page: Page) {
  const close = page.getByRole("button", {
    name: "Close app menu",
    exact: true,
  })
  if (await close.isVisible()) {
    // A Settings action can already be closing the drawer. Its outgoing
    // controls remain visible during the transition but cannot receive clicks.
    if (await page.locator(".product-shell.is-mobile-sidebar-open").count())
      await close.click()
    await page
      .getByRole("dialog", { name: "App menu", exact: true })
      .waitFor({ state: "detached" })
  }
}

async function requests(page: Page) {
  return page.evaluate(() => window.__dittoSimulator!.sidebarRequests())
}

const globalChatRequest = (path: string) => {
  const url = new URL(path, "http://simulator.local")
  return (
    url.pathname.endsWith("/chat-sidebar") &&
    url.searchParams.get("view") !== "agents" &&
    !url.searchParams.get("agentId") &&
    !url.searchParams.get("provider") &&
    !url.searchParams.get("router")
  )
}

export async function runAgentChatHierarchy(page: Page) {
  await directory(page)
  await root(page)
    .getByRole("button", { name: "Open Research agent details" })
    .waitFor({ state: "visible" })
  await root(page)
    .getByRole("button", { name: "Filter chats: Dittos", exact: true })
    .click()
  const filter = page.getByRole("menu", { name: "Filter chats", exact: true })
  assert(
    (await filter
      .getByRole("menuitemradio", { name: "Dittos", exact: true })
      .getAttribute("aria-checked")) === "true",
    "Agents must be the default view"
  )
  assert(
    (await filter
      .getByRole("menuitemradio", { name: "Recents", exact: true })
      .getAttribute("aria-checked")) === "false",
    "Recents must require an explicit selection"
  )
  await page.keyboard.press("Escape")
  await filter.waitFor({ state: "detached" })
  const initial = await requests(page)
  assert(
    initial.some((request) => request.path.includes("view=agents")),
    "The agent directory did not request its own lane"
  )
  assert(
    !initial.some(
      (request) =>
        globalChatRequest(request.path) ||
        /\/chat-sidebar\/(counts|unread)/.test(request.path)
    ),
    `Default Agents eagerly fetched global chat data: ${JSON.stringify(initial)}`
  )
  assert(
    !(await root(page).innerText()).includes("External agents"),
    "External agent taxonomy leaked into the UI"
  )
  for (const name of ["Research agent", "Ops agent"]) {
    const toggle = root(page).getByRole("button", {
      name: `${name} chats`,
      exact: true,
    })
    assert(
      (await toggle.getAttribute("aria-expanded")) === "false",
      `${name} should start collapsed`
    )
    await toggle.click()
    assert(
      (await toggle.getAttribute("aria-expanded")) === "true",
      `${name} did not expand`
    )
    const list = page.locator(
      `[id="${await toggle.getAttribute("aria-controls")}"]`
    )
    await list
      .getByRole("button", { name: /^Main chat/ })
      .waitFor({ state: "visible" })
    await toggle.click()
    await list.waitFor({ state: "detached" })
  }
  await root(page)
    .getByRole("button", { name: "Open Planning agent details" })
    .click()
  await waitForRows(page, 1)
  assert(
    (await rows(page).innerText()).includes("Main chat"),
    "A single-chat agent must show its real main chat"
  )
  await directory(page)
  await root(page)
    .getByRole("button", { name: "Open Research agent details" })
    .click()
  await waitForRows(page, 4)
  const titles = await rows(page).allTextContents()
  assert(
    titles.some((title) => title.startsWith("Main chat")),
    "Research main chat is missing"
  )
  assert(
    titles.filter((title) => title.startsWith("Literature pass")).length === 3,
    "Research must own three additional chats"
  )
  assert(
    !titles.some((title) => /Incident|Launch|Sidebar Agent/.test(title)),
    "Another agent's chats leaked into Research"
  )
  await root(page)
    .getByRole("button", { name: /^Literature pass 2/ })
    .click()
  await page.waitForFunction(
    () =>
      window.__dittoSimulator!.activeChat().threadId === "sim-agent-research-t2"
  )
  await directory(page)
  assert(
    !(await requests(page)).some((request) => globalChatRequest(request.path)),
    "Selecting an agent enabled global Recents"
  )
  await selectChatFilter(page, root(page), "Recents")
  await page.waitForFunction(() =>
    window.__dittoSimulator!.sidebarRequests().some(({ path }) => {
      const url = new URL(path, location.origin)
      return (
        url.pathname.endsWith("/chat-sidebar") &&
        !url.searchParams.get("view") &&
        !url.searchParams.get("agentId")
      )
    })
  )
  await rows(page).first().waitFor({ state: "visible" })
  const recentCount = await rows(page).count()
  await selectChatFilter(page, root(page), "Dittos")
  await root(page)
    .getByRole("button", { name: "Open Research agent details" })
    .waitFor({ state: "visible" })
  await root(page)
    .getByRole("button", { name: "Open Coding agent details" })
    .click()
  await waitForRows(page, 4)
  assert(
    (
      await root(page)
        .getByRole("region", { name: "Coding agent details" })
        .innerText()
    ).includes("Claude Code"),
    "The connected agent must show its Claude Code connection name"
  )
  return {
    defaultAgents: true,
    exactResearchChats: titles.length,
    recentCount,
    connector: "Claude Code",
    requests: (await requests(page)).map(({ path }) => path),
  }
}

/** Each child owns a reachable menu; a menu must never rename its sibling. */
export async function runAgentChatLifecycle(page: Page) {
  await directory(page)
  await root(page)
    .getByRole("button", { name: "Open Research agent details", exact: true })
    .click()
  await waitForRows(page, 4)
  const childId = "sim-agent-research-t1"
  await rows(page)
    .and(page.locator(`[data-chat-thread-id="${childId}"]`))
    .click()
  await page
    .getByRole("heading", { name: "Literature pass 1", exact: true })
    .waitFor({ state: "visible" })
  await directory(page)
  const openResearch = root(page).getByRole("button", {
    name: "Open Research agent details",
    exact: true,
  })
  if (await openResearch.isVisible()) await openResearch.click()
  await waitForRows(page, 4)
  const titlesById = () =>
    rows(page).evaluateAll((elements) =>
      Object.fromEntries(
        elements
          .map((element) => [
            element.getAttribute("data-chat-thread-id")!,
            element.querySelector("strong")!.textContent,
          ])
          .sort(([a], [b]) => a!.localeCompare(b!))
      )
    )
  const before = await titlesById()
  assert(
    before[childId] === "Literature pass 1",
    "Research child fixture is missing"
  )
  const menus = []
  for (const title of [
    "Literature pass 1",
    "Literature pass 2",
    "Literature pass 3",
  ]) {
    const menu = root(page).getByRole("button", {
      name: `Chat actions for ${title}`,
      exact: true,
    })
    await menu.waitFor({ state: "visible" })
    menus.push(
      await menu.evaluate((element, title) => {
        const box = element.getBoundingClientRect()
        const hit = document.elementFromPoint(
          box.x + box.width / 2,
          box.y + box.height / 2
        )
        return {
          title,
          x: box.x,
          y: box.y,
          width: box.width,
          height: box.height,
          reachable: !!hit && (hit === element || element.contains(hit)),
        }
      }, title)
    )
  }
  assert(
    menus.every(
      (menu) => menu.reachable && menu.width >= 44 && menu.height >= 44
    ),
    `Child menus must have unobstructed 44px targets: ${JSON.stringify(menus)}`
  )
  const ordered = [...menus].sort((a, b) => a.y - b.y)
  assert(
    ordered.every(
      (menu, i) =>
        i === 0 || menu.y >= ordered[i - 1]!.y + ordered[i - 1]!.height
    ),
    `Child menus overlap instead of occupying their own rows: ${JSON.stringify(menus)}`
  )
  await root(page)
    .getByRole("button", {
      name: "Chat actions for Literature pass 1",
      exact: true,
    })
    .click()
  await page.getByRole("menuitem", { name: "Rename", exact: true }).click()
  await page.getByRole("heading", { name: "Edit chat", exact: true }).waitFor()
  assert(
    (await page
      .getByRole("textbox", { name: "Ditto name", exact: true })
      .count()) === 0 &&
      (await page
        .getByPlaceholder("Search subjects or memories...")
        .count()) === 0 &&
      (await page
        .getByPlaceholder("e.g. Focus on my work experience in SF...")
        .count()) === 0,
    "Child Rename exposed agent configuration instead of a title-only editor"
  )
  const input = page.getByRole("textbox", { name: "Chat name", exact: true })
  assert(
    (await input.inputValue()) === "Literature pass 1",
    "The first child's menu opened a different chat or agent editor"
  )
  await input.fill("QA chat")
  const beforeSaveRequests = (await requests(page)).length
  await page.getByRole("button", { name: "Save Changes", exact: true }).click()
  await input.waitFor({ state: "detached" })
  // Observe the successful mutation itself, without a forced refetch, Recents,
  // navigation or reload masking stale registered/scoped-list metadata.
  await rows(page)
    .filter({ has: page.locator("strong", { hasText: /^QA chat$/ }) })
    .waitFor({ state: "visible", timeout: 5000 })
  if ((page.viewportSize()?.width ?? 1440) >= 1280)
    await page.waitForFunction(
      () =>
        document.querySelector(".shell-header [data-header-page-title]")
          ?.textContent === "QA chat",
      undefined,
      { timeout: 5000 }
    )
  const expected = { ...before, [childId]: "QA chat" }
  const renamed = await titlesById()
  assert(
    JSON.stringify(renamed) === JSON.stringify(expected),
    `Rename changed the wrong chat/agent: ${JSON.stringify({ before, renamed })}`
  )
  assert(
    !(await requests(page))
      .slice(beforeSaveRequests)
      .some(({ path }) => globalChatRequest(path)),
    "Renaming an agent-scoped chat enabled global Recents"
  )
  // This mobile flow edits from the Chats page. Reopen the exact just-renamed
  // row; desktop retains its live transcript above.
  if ((page.viewportSize()?.width ?? 1440) < 1280)
    await rows(page)
      .and(page.locator(`[data-chat-thread-id="${childId}"]`))
      .click()
  await page
    .getByRole("heading", { name: "QA chat", exact: true })
    .waitFor({ state: "visible" })
  assert(
    (await page.evaluate(() => window.__dittoSimulator!.activeChat()))
      .threadId === childId,
    "Renamed title opened a different child transcript"
  )
  // Force a server-backed refetch after a real reload; a cached optimistic
  // title alone cannot satisfy the persistence assertion.
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await directory(page)
  await root(page)
    .getByRole("button", { name: "Open Research agent details", exact: true })
    .click()
  await waitForRows(page, 4)
  await page.evaluate(() => window.__dittoSimulator!.refetchChatSidebar())
  const reloaded = await titlesById()
  assert(
    JSON.stringify(reloaded) === JSON.stringify(expected),
    `The exact child rename did not persist: ${JSON.stringify({ expected, reloaded })}`
  )
  return {
    menus,
    renamedChildId: childId,
    renamed,
    immediateHeaderAndDirectory: true,
    noRecentsRequired: true,
    survivesReload: true,
  }
}

/** Configuration always belongs to the selected agent's canonical main chat. */
export async function runAgentSettings(page: Page) {
  const name = page.getByRole("textbox", { name: "Ditto name", exact: true })
  const details = page.getByRole("textbox", { name: "Details", exact: true })
  const save = page.getByRole("button", { name: "Save Changes", exact: true })
  const openSettings = async (agentName: string) => {
    await directory(page)
    await root(page)
      .getByRole("button", { name: `Open ${agentName} details`, exact: true })
      .click()
    await root(page)
      .getByRole("button", { name: "Configure", exact: true })
      .click()
    await page
      .getByRole("heading", { name: "Edit Ditto", exact: true })
      .waitFor()
    await name.waitFor({ state: "visible" })
  }
  const retryableSave = async () => {
    await save.click()
    await page.waitForFunction(() => {
      const button = [...document.querySelectorAll("button")].find(
        (element) => element.textContent?.trim() === "Save Changes"
      )
      return button && !button.disabled
    })
    assert(
      await name.isVisible(),
      "A failed configuration write closed the editor"
    )
  }
  const mobileTargetGeometry = async () => {
    if (
      !(await page.evaluate(
        () => matchMedia("(max-width: 639px), (pointer: coarse)").matches
      ))
    )
      return []
    const buttons = name.locator("xpath=ancestor::fieldset").getByRole("button")
    const measurements = []
    for (const button of await buttons.all()) {
      if (!(await button.isVisible())) continue
      await button.scrollIntoViewIfNeeded()
      const geometry = await button.evaluate((element) => {
        const box = element.getBoundingClientRect()
        return {
          label:
            element.getAttribute("aria-label") || element.textContent?.trim(),
          width: box.width,
          height: box.height,
          left: box.left,
          right: box.right,
          viewportWidth: window.innerWidth,
          documentWidth: document.documentElement.scrollWidth,
        }
      })
      assert(
        geometry.width >= 44 && geometry.height >= 44,
        `Mobile editor button is smaller than 44px: ${JSON.stringify(geometry)}`
      )
      assert(
        geometry.documentWidth <= geometry.viewportWidth &&
          geometry.left >= 0 &&
          geometry.right <= geometry.viewportWidth,
        `Mobile editor overflows horizontally: ${JSON.stringify(geometry)}`
      )
      measurements.push(geometry)
    }
    for (const label of ["Add", "Save Changes", "Cancel"])
      assert(
        measurements.some((button) => button.label === label),
        `Missing mobile editor target: ${label}`
      )
    return measurements
  }
  const proofs = []
  for (const agent of [
    {
      label: "Research agent",
      id: "sim-chat-agent",
      main: "sim-agent-research-main",
      child: "sim-agent-research-t2",
      renamed: "QA research agent",
      native: true,
    },
    {
      label: "Coding agent",
      id: "external:inference-sim-ep",
      main: "external:inference-sim-ep",
      child: "external:inference-sim-named",
      renamed: "QA coding agent",
      native: false,
    },
  ]) {
    // Make a child the active transcript first: Settings must still edit main.
    await directory(page)
    await root(page)
      .getByRole("button", { name: `Open ${agent.label} details`, exact: true })
      .click()
    const child = rows(page)
      .filter({ has: page.locator(`strong`) })
      .and(page.locator(`[data-chat-thread-id="${agent.child}"]`))
    await child.click()
    await page.waitForFunction(
      (id) => window.__dittoSimulator!.activeChat().threadId === id,
      agent.child
    )
    if (agent.native) {
      await page.evaluate(() =>
        window.__dittoSimulator!.setEndpointOverride("/thought-trains", {
          method: "GET",
          status: 503,
          times: 1,
          body: { error: "Context unavailable" },
        })
      )
    }
    await openSettings(agent.label)
    assert(
      (await name.inputValue()) !==
        (agent.native ? "Literature pass 2" : "Fix the login redirect loop"),
      "Settings opened the current child instead of the agent"
    )
    if (agent.native) {
      const retry = page.getByRole("button", {
        name: "Retry loading context",
        exact: true,
      })
      await retry.waitFor({ state: "visible" })
      assert(
        await save.isDisabled(),
        "Missing saved context allowed destructive overwrite"
      )
      await retry.click()
      await page
        .getByRole("button", {
          name: "Remove subject Market research",
          exact: true,
        })
        .waitFor()
      assert(
        (await details.inputValue()) ===
          "Synthesize research with primary-source evidence.",
        "Settings discarded saved Details"
      )
      await page
        .getByRole("button", {
          name: "Remove note Prefer primary sources",
          exact: true,
        })
        .click()
    }
    await name.fill(agent.renamed)
    const description = `${agent.renamed} configuration survives reload`
    const note = `${agent.renamed} saved note`
    await details.fill(description)
    await page
      .getByRole("button", { name: "Launch planning", exact: true })
      .click()
    await page
      .getByPlaceholder("e.g. Focus on my work experience in SF...")
      .fill(note)
    await page.getByRole("button", { name: "Add", exact: true }).click()
    const mobileTargets = await mobileTargetGeometry()
    if (agent.native) {
      await page.evaluate(() =>
        window.__dittoSimulator!.setEndpointOverride(
          /\/thought-trains\/71001\/items$/,
          {
            method: "POST",
            status: 503,
            times: 1,
            body: { error: "Item write unavailable" },
          }
        )
      )
      await retryableSave()
      assert(
        (await name.inputValue()) === agent.renamed &&
          (await details.inputValue()) === description,
        "Item failure lost configuration drafts"
      )
      // The next save successfully adds items, then fails its final session
      // write. Retrying must not duplicate those successfully persisted IDs.
      await page.evaluate(
        (mainId) =>
          window.__dittoSimulator!.setEndpointOverride(`/sessions/${mainId}`, {
            method: "PATCH",
            status: 503,
            times: 1,
            body: { error: "Configuration unavailable" },
          }),
        agent.main
      )
      await retryableSave()
    }
    await save.click()
    await name.waitFor({ state: "detached" })
    await page.evaluate(() => window.__dittoSimulator!.refetchChatSidebar())
    await directory(page)
    await root(page)
      .getByRole("button", {
        name: `Open ${agent.renamed} details`,
        exact: true,
      })
      .waitFor({ state: "visible" })
    const stored = await page.evaluate(({ main, child }) => {
      const metadata = JSON.parse(
        localStorage.getItem("ditto-simulator-session-metadata") ?? "{}"
      )
      const titles = JSON.parse(
        localStorage.getItem("ditto-simulator-session-titles") ?? "{}"
      )
      const trains = JSON.parse(
        localStorage.getItem("ditto-simulator-thought-trains") ?? "[]"
      )
      return {
        main: metadata[main],
        title: titles[main],
        childMetadata: metadata[child],
        childTitle: titles[child],
        train: trains.find(
          (train: { id: number }) =>
            train.id === metadata[main]?.thought_train_id
        ),
      }
    }, agent)
    assert(
      stored.title === agent.renamed && stored.main.description === description,
      "Saved configuration targeted the wrong main chat"
    )
    assert(
      stored.childMetadata === undefined && stored.childTitle === undefined,
      "Agent Settings changed its active child"
    )
    assert(
      stored.train?.items.length === (agent.native ? 3 : 2),
      `Retry duplicated or lost context items: ${JSON.stringify(stored)}`
    )
    assert(
      new Set(stored.train.items.map((item: { id: number }) => item.id))
        .size === stored.train.items.length,
      "Saved context item IDs are not distinct"
    )
    if (agent.native)
      assert(
        stored.main.researchProtocol === "preserve-this-unrelated-metadata" &&
          stored.main.allowed_tools[0] === "search_memory",
        "Settings erased unrelated metadata or the tool allowlist"
      )
    else
      assert(
        stored.main.inference?.endpointId === "sim-endpoint-2" &&
          stored.main.source === "inference:endpoint-2",
        "Settings erased connected-agent metadata"
      )
    await page.reload({ waitUntil: "domcontentloaded" })
    await page.waitForFunction(() => !!window.__dittoSimulator)
    await openSettings(agent.renamed)
    assert(
      (await name.inputValue()) === agent.renamed &&
        (await details.inputValue()) === description,
      "Name or Details did not survive a canonical read after reload"
    )
    await page
      .getByRole("button", {
        name: "Remove subject Launch planning",
        exact: true,
      })
      .waitFor()
    await page
      .getByRole("button", { name: `Remove note ${note}`, exact: true })
      .waitFor()
    if (agent.native) {
      await page
        .getByRole("button", {
          name: "Remove subject Market research",
          exact: true,
        })
        .waitFor()
      assert(
        (await page
          .getByRole("button", {
            name: "Remove note Prefer primary sources",
            exact: true,
          })
          .count()) === 0,
        "Deleted context returned after reload"
      )
    }
    await page.getByRole("button", { name: "Cancel", exact: true }).click()
    await name.waitFor({ state: "detached" })
    proofs.push({
      agentId: agent.id,
      mainId: agent.main,
      activeChildUnchanged: agent.child,
      persistedItems: stored.train.items.length,
      survivesReload: true,
      mobileTargets,
    })
  }
  return {
    agents: proofs,
    loadFailureBlocked: true,
    itemAndSessionRetryPreservedDrafts: true,
  }
}

export async function runAgentChatPagination(page: Page) {
  await directory(page)
  const loadAgents = root(page).getByRole("button", {
    name: "Load older Dittos",
  })
  await loadAgents.waitFor({ state: "visible" })
  const archiveAgents = root(page).getByRole("button", {
    name: /^Open Archive assistant \d+ details$/,
  })
  const initialArchives = await archiveAgents.count()
  assert(
    initialArchives > 0 && initialArchives < 55,
    "Directory eagerly loaded every archive agent"
  )
  const beforePaging = (await requests(page)).length
  // Messaging apps come first and agent paging remains explicit, so browsing
  // either section never eagerly enumerates the whole agent roster.
  // Scroll the real long list, prove it did not auto-page, then click its pager.
  const scroller = root(page).locator(".chat-contacts__directory")
  await scroller.hover()
  await page.mouse.wheel(
    0,
    await scroller.evaluate((element) => element.scrollHeight)
  )
  await loadAgents.scrollIntoViewIfNeeded()
  assert(
    (await archiveAgents.count()) === initialArchives &&
      !(await requests(page)).slice(beforePaging).some(({ path }) => {
        const params = new URL(path, "http://simulator.local").searchParams
        return params.get("view") === "agents" && !!params.get("agentCursor")
      }),
    "Scrolling the directory eagerly paged the agent roster"
  )
  await loadAgents.click()
  await root(page)
    .getByRole("button", { name: "Open Archive assistant 01 details" })
    .waitFor({ state: "visible" })
  const archiveNames = await archiveAgents.allTextContents()
  assert(
    archiveNames.length === 55 && new Set(archiveNames).size === 55,
    "Directory paging lost or duplicated archive agents"
  )
  assert(
    (await requests(page)).slice(beforePaging).some(({ path }) => {
      const params = new URL(path, "http://simulator.local").searchParams
      return params.get("view") === "agents" && !!params.get("agentCursor")
    }),
    "Explicit paging did not request the next directory cursor"
  )
  await root(page)
    .getByRole("button", { name: "Open Ops agent details" })
    .click()
  // The pinned main chat plus 30 normal chats form the first bounded page.
  await waitForRows(page, 31)
  await root(page)
    .getByRole("button", { name: "Load older Ops agent chats" })
    .press("Enter")
  await waitForRows(page, 38)
  const names = await rows(page).allTextContents()
  assert(new Set(names).size === names.length, "Paging duplicated a chat row")
  await root(page)
    .getByRole("searchbox", { name: "Search Ops agent" })
    .fill("Incident 01")
  await waitForRows(page, 1)
  assert(
    (await rows(page).innerText()).includes("Incident 01"),
    "Per-agent search did not reach older chats"
  )
  return {
    directorySecondPage: true,
    explicitPagedDirectory: true,
    archiveAgents: archiveNames.length,
    opsChats: names.length,
    exactSearchResult: true,
  }
}

/** A cursor must stay reachable when a first page does not fill the viewport. */
export async function runAgentChatShortPage(page: Page) {
  await directory(page)
  const firstPage = handleMockChatSidebar(
    `/api/v3/users/${SIMULATOR_USER_ID}/chat-sidebar?view=agents&q=archive&agentLimit=2`
  )!.body
  await page.evaluate((body) => {
    window.__dittoSimulator!.setEndpointOverride(
      /\/chat-sidebar\?(?=[^#]*view=agents)(?=[^#]*q=archive)(?![^#]*agentCursor=)/,
      {
        method: "GET",
        status: 200,
        body,
        times: 1,
      }
    )
  }, firstPage)
  await root(page)
    .getByRole("searchbox", { name: "Search Dittos" })
    .fill("archive")
  await page.waitForFunction(() =>
    window
      .__dittoSimulator!.queryStates()
      .some(
        (query) =>
          query.queryKey.includes("agent-directory") &&
          query.queryKey.includes("archive") &&
          query.status === "success"
      )
  )
  await root(page)
    .getByRole("button", { name: "Open Archive assistant 55 details" })
    .waitFor({ state: "visible" })
  const pageSize = await root(page)
    .getByRole("button", { name: /^Open Archive assistant \d+ details$/ })
    .count()
  const cursor = (firstPage as { agentNextCursor: string }).agentNextCursor
  const advancedFromShortPage = async () =>
    (await requests(page)).some(
      ({ path }) =>
        new URL(path, "http://simulator.local").searchParams.get(
          "agentCursor"
        ) === cursor
    )
  assert(
    pageSize === 2 && !(await advancedFromShortPage()),
    `Short directory page advanced without an explicit click: ${pageSize} agents`
  )
  const geometry = await root(page)
    .locator(".chat-contacts__directory")
    .evaluate((node) => ({
      height: node.clientHeight,
      scrollHeight: node.scrollHeight,
    }))
  assert(
    geometry.scrollHeight <= geometry.height + 2,
    `Short page is unexpectedly scrollable: ${JSON.stringify(geometry)}`
  )
  const more = root(page).getByRole("button", { name: "Load older Dittos" })
  await more.waitFor({ state: "visible" })
  await more.click()
  await root(page)
    .getByRole("button", { name: "Open Archive assistant 53 details" })
    .waitFor({ state: "visible" })
  assert(
    await advancedFromShortPage(),
    "Load more did not continue the short page cursor"
  )
  return {
    firstPageAgents: pageSize,
    noScrollRequired: true,
    secondPageReached: true,
  }
}

/**
 * A fresh account lands on `/onboarding` first. Chat-surface scenarios skip
 * setup the way a person would, then measure the app itself.
 */
export async function leaveOnboardingIfShown(page: Page) {
  await page.waitForFunction(
    () =>
      !!document.querySelector("#main-content") ||
      !!document.querySelector("[data-onboarding-step]")
  )
  if ((await page.locator("[data-onboarding-step]").count()) === 0) return
  const skip = page.getByTestId("onboarding-skip-setup")
  await skip.waitFor({ state: "visible", timeout: 30_000 })
  await skip.click()
  await page.waitForFunction(
    () =>
      !!window.__dittoSimulator &&
      !!document.querySelector("#main-content") &&
      !document.querySelector("[data-onboarding-step]")
  )
}

/**
 * First-run setup must never consume an agent-targeted draft on a fresh
 * account. Setup is its own route now, so the check is that nothing pulls the
 * account back into it once skipped, and that personal Main stays empty.
 */
export async function runNewUserAgentChatCreation(page: Page) {
  assert(
    await page.evaluate(
      () => sessionStorage.getItem("ditto.simulator.scenario") === "new-user"
    ),
    "This scenario requires an isolated, cold new-user context"
  )
  await leaveOnboardingIfShown(page)
  const openDirectory = async () => {
    // Fresh mobile Main retains onboarding underneath the sole drawer directory.
    await directory(page)
  }
  const openEmptyPersonalMain = async () => {
    if ((page.viewportSize()?.width ?? 1440) < 1024) {
      // Clearing a pending draft while the narrow home adapter is mounted
      // correctly starts another fresh draft. Leave that surface first so
      // this fixture control can explicitly open empty personal Main and its
      // onboarding projection, rather than racing the fresh-home contract.
      await navigateMobilePrimary(page, "Library")
      await page.locator('[data-main-surface="files"]').waitFor()
    }
    await page.evaluate(() => window.__dittoSimulator!.openMainThread())
    await page.locator(".messages-scroll-view").waitFor({ state: "attached" })
  }
  const createdChats = []
  for (const agent of [
    {
      name: "Research agent",
      id: "sim-chat-agent",
      main: "sim-agent-research-main",
      count: 4,
    },
    {
      name: "Planning agent",
      id: "sim-chat-agent-planning",
      main: "sim-agent-planning-main",
      count: 1,
    },
  ]) {
    // Open empty personal Main first, then leave it for the agent's draft.
    await openEmptyPersonalMain()
    if ((page.viewportSize()?.width ?? 1440) < 1280) {
      await page
        .getByRole("button", {
          name: "Back to Main Ditto chats",
          exact: true,
        })
        .click()
      await root(page)
        .getByRole("region", { name: "Main Ditto details", exact: true })
        .waitFor({ state: "visible" })
      // A transient directory paint is not a pass if the empty account is
      // immediately redirected back into Main or into setup.
      await page.waitForTimeout(400)
      assert(
        await root(page).isVisible(),
        "Back to Main Ditto chats redirected an empty account to Main"
      )
      assert(
        (await page.locator("[data-onboarding-step]").count()) === 0,
        "A skipped setup pulled the empty account back into onboarding"
      )
    }
    await openDirectory()
    const toggle = root(page).getByRole("button", {
      name: `${agent.name} chats`,
      exact: true,
    })
    if ((await toggle.getAttribute("aria-expanded")) !== "true")
      await toggle.click()
    await root(page)
      .getByRole("button", { name: `New chat in ${agent.name}`, exact: true })
      .click()
    const heading = page.getByRole("heading", {
      name: `New chat in ${agent.name}`,
      exact: true,
    })
    await heading.waitFor({ state: "visible" })
    const composer = page.getByTestId("chat-composer-textarea")
    const draft = `Keep these new-user ${agent.name} notes out of personal Main.`
    await page.waitForFunction(
      () =>
        !window
          .__dittoSimulator!.queryStates()
          .some(
            (query) =>
              query.observerCount > 0 && query.fetchStatus === "fetching"
          )
    )
    await page.waitForTimeout(400)
    assert(
      await heading.isVisible(),
      "Something replaced the agent-targeted new-chat surface"
    )
    await composer.fill(draft)
    await page.waitForTimeout(250)
    assert(await heading.isVisible(), "Typing changed the scoped chat target")
    assert(
      (await composer.inputValue()) === draft,
      "Scoped draft disappeared while its target settled"
    )
    assert(
      (await page.locator("[data-onboarding-step]").count()) === 0,
      "Onboarding took over the scoped composer"
    )
    assert(
      (await page.evaluate(() => window.__dittoSimulator!.activeChat()))
        .threadId === null,
      "Opening the scoped composer reused an existing main thread"
    )
    await page
      .getByRole("button", { name: "Send message", exact: true })
      .click()
    await page.waitForFunction((agentId) => {
      const active = window.__dittoSimulator!.activeChat()
      return !!active.threadId && active.agentId === agentId
    }, agent.id)
    const created = await page.evaluate(() =>
      window.__dittoSimulator!.activeChat()
    )
    assert(
      created.threadId !== "main" && created.threadId !== agent.main,
      "Send reused personal Main or the agent's existing main chat"
    )
    await openDirectory()
    await root(page)
      .getByRole("button", { name: `Open ${agent.name} details`, exact: true })
      .click()
    await waitForRows(page, agent.count + 1)
    assert(
      await rows(page).evaluateAll(
        (elements, id) =>
          elements.some(
            (element) => element.getAttribute("data-chat-thread-id") === id
          ),
        created.threadId
      ),
      "Created chat is absent from its owning agent's lane"
    )
    await closeMobileAppMenu(page)
    await openEmptyPersonalMain()
    assert(
      !(await page.locator(".messages-scroll-view").innerText()).includes(
        draft
      ),
      "Scoped message was sent to personal Main"
    )
    createdChats.push({
      ...created,
      existingMainThreadId: agent.main,
      pendingHeadingPreserved: true,
    })
  }
  return { createdChats, skippedSetupStayedSkipped: true }
}

export async function runAgentChatCreation(page: Page) {
  await directory(page)
  const name = `Browser QA agent ${Date.now()}`
  await openNewDittoSheet(page)
  await page.getByTestId("v2-new-agent-name").fill(name)
  await page.getByTestId("v2-new-agent-submit").click()
  await page.getByTestId("v2-new-agent-submit").waitFor({ state: "detached" })
  const initial = await page.evaluate(() =>
    window.__dittoSimulator!.activeChat()
  )
  assert(
    initial.threadId && initial.agentId?.startsWith("sim-created-agent-"),
    `New Ditto did not open its own main chat: ${JSON.stringify(initial)}`
  )
  await directory(page)
  const expand = root(page).getByRole("button", {
    name: `${name} chats`,
    exact: true,
  })
  await expand.waitFor({ state: "visible" })
  const mobile = (page.viewportSize()?.width ?? 1440) < 1280
  if (mobile && (await expand.getAttribute("aria-expanded")) !== "true")
    await expand.click()
  assert(
    (await expand.getAttribute("aria-expanded")) === "true",
    mobile
      ? "The named agent did not expand on Chats"
      : "The current named agent did not auto-expand"
  )
  await root(page)
    .getByRole("button", { name: `New chat in ${name}`, exact: true })
    .click()
  await page
    .getByRole("heading", { name: `New chat in ${name}`, exact: true })
    .waitFor({ state: "visible" })
  const composer = page.getByTestId("chat-composer-textarea")
  const draft = "Keep these project notes in a separate chat."
  await composer.fill(draft)
  if (mobile) {
    const probe = await page.evaluateHandle(() => {
      const main = document.querySelector("#main-content")!
      const composer = document.querySelector<HTMLTextAreaElement>(
        '[data-testid="chat-composer-textarea"]'
      )!
      const stage = document.querySelector<HTMLElement>(".shell-stage")!
      const targets = [main, composer, stage]
      let removals = 0
      const observer = new MutationObserver((mutations) => {
        for (const mutation of mutations)
          for (const node of mutation.removedNodes)
            if (
              targets.some((target) => node === target || node.contains(target))
            )
              removals++
      })
      observer.observe(document.body, { childList: true, subtree: true })
      return {
        snapshot: () => ({
          connected: targets.every((target) => target.isConnected),
          removals,
          inert: stage.inert,
          hidden: stage.getAttribute("aria-hidden"),
          draft: composer.value,
        }),
        dispose: () => observer.disconnect(),
      }
    })
    try {
      // Header Back first opens the owner; this check intentionally inspects
      // the mixed directory, reached through its own Back to Dittos action.
      await directory(page)
      const menu = page.getByRole("dialog", { name: "App menu", exact: true })
      const contacts = menu.getByRole("region", {
        name: "Dittos and chats",
        exact: true,
      })
      await contacts
        .getByRole("button", { name: `Open ${name} details`, exact: true })
        .waitFor()
      assert(
        (await contacts
          .getByRole("button", { name: `${name} chats`, exact: true })
          .getAttribute("aria-expanded")) === "true" &&
          (await contacts
            .getByRole("button", { name: `Open ${name} details`, exact: true })
            .getAttribute("aria-current")) === "page" &&
          (await contacts
            .getByRole("button", { name: "Main Ditto chats", exact: true })
            .getAttribute("aria-expanded")) === "false" &&
          (await contacts
            .locator("[data-chat-thread-id].is-active")
            .count()) === 0,
        "Mixed drawer lost the pending agent selection or selected an existing chat"
      )
      const opened = await probe.evaluate((state) => state.snapshot())
      assert(
        opened.connected &&
          opened.removals === 0 &&
          opened.inert &&
          opened.hidden === "true" &&
          opened.draft === draft,
        `App menu removed or changed the pending composer: ${JSON.stringify(opened)}`
      )
      await closeMobileAppMenu(page)
      assert(
        await page
          .getByRole("button", { name: "Open app menu", exact: true })
          .evaluate((node) => node === document.activeElement),
        "Closing pending-draft drawer lost app-menu trigger focus"
      )
      const closed = await probe.evaluate((state) => state.snapshot())
      assert(
        closed.connected &&
          closed.removals === 0 &&
          !closed.inert &&
          closed.hidden !== "true" &&
          closed.draft === draft,
        `App menu did not restore the pending composer: ${JSON.stringify(closed)}`
      )
      await page
        .getByRole("heading", { name: `New chat in ${name}`, exact: true })
        .waitFor()
      assert(
        (await page.evaluate(() => window.__dittoSimulator!.activeChat()))
          .threadId === null,
        "App menu materialized an empty chat before first send"
      )
    } finally {
      await probe.evaluate((state) => state.dispose())
      await probe.dispose()
    }
  } else {
    assert(
      (await expand.getAttribute("aria-expanded")) === "true",
      "Starting a scoped draft collapsed its owning agent"
    )
    assert(
      (await root(page)
        .getByRole("button", { name: "Main Ditto chats", exact: true })
        .getAttribute("aria-expanded")) === "false",
      "A named-agent draft auto-expanded Main"
    )
    assert(
      (await root(page)
        .getByRole("button", { name: `Open ${name} details`, exact: true })
        .getAttribute("aria-current")) === "page",
      "The scoped draft did not retain its agent selection"
    )
    assert(
      (await root(page).locator("[data-chat-thread-id].is-active").count()) ===
        0,
      "A pending draft marked an existing chat active"
    )
  }
  assert(
    (await composer.inputValue()) === draft,
    "Pending agent draft was lost before send"
  )
  await page.getByRole("button", { name: "Send message", exact: true }).click()
  await page.waitForFunction((id) => {
    const active = window.__dittoSimulator!.activeChat()
    return (
      !!active.threadId &&
      active.threadId !== id &&
      active.agentId?.startsWith("sim-created-agent-")
    )
  }, initial.threadId)
  const created = await page.evaluate(() =>
    window.__dittoSimulator!.activeChat()
  )
  assert(
    created.agentId === initial.agentId,
    "The new chat silently moved to Main Ditto"
  )
  await directory(page)
  await root(page)
    .getByRole("button", { name: `Open ${name} details`, exact: true })
    .click()
  await waitForRows(page, 2)
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await directory(page)
  await root(page)
    .getByRole("button", { name: `Open ${name} details`, exact: true })
    .click()
  await waitForRows(page, 2)
  return {
    agentId: initial.agentId,
    mainChatId: initial.threadId,
    secondChatId: created.threadId,
    pendingAgentRemainedSelected: true,
    survivesReload: true,
  }
}

type ResetProbe = {
  snapshot: () => {
    removals: number
    focused: boolean
    value: string
    top: number
  }
  dispose: () => void
}

declare global {
  interface Window {
    __agentChatReset?: ResetProbe
  }
}

async function resetChatLane(page: Page, lane: "directory" | "agent") {
  await directory(page)
  if (lane === "agent") {
    await root(page)
      .getByRole("button", { name: "Open Ops agent details" })
      .click()
    await page.waitForFunction(() =>
      window
        .__dittoSimulator!.queryStates()
        .some(
          (query) =>
            query.queryKey.includes("agent:sim-chat-agent-ops") &&
            query.status === "success"
        )
    )
  }
  const input = root(page).getByRole("searchbox", {
    name: lane === "directory" ? "Search Dittos" : "Search Ops agent",
  })
  await input.fill(" ")
  await page.evaluate((lane) => {
    const main = document.querySelector("#main-content")!
    const input = document.querySelector<HTMLInputElement>(
      lane === "directory"
        ? "[data-v2-agent-search]"
        : '[aria-label="Search Ops agent"]'
    )!
    const section = document.querySelector<HTMLElement>(
      lane === "directory" ? ".chat-contacts__directory" : ".chat-contact-panel"
    )!
    input.focus({ preventScroll: true })
    section.scrollTop = 120
    let removals = 0
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes) {
          if (
            [main, input, section].some(
              (target) => node === target || node.contains(target)
            )
          )
            removals++
        }
    })
    observer.observe(document.body, { childList: true, subtree: true })
    ;(window as Window & { __agentChatReset?: ResetProbe }).__agentChatReset = {
      snapshot: () => ({
        removals,
        focused: document.activeElement === input,
        value: input.value,
        top: section.scrollTop,
      }),
      dispose: () => observer.disconnect(),
    }
  }, lane)
  const snapshot = () =>
    page.evaluate(() =>
      (
        window as Window & { __agentChatReset: ResetProbe }
      ).__agentChatReset.snapshot()
    )
  const before = await snapshot()
  assert(before.top > 0, `${lane} fixture did not produce a scrollable list`)
  const reset = page.evaluate(
    (lane) =>
      window.__dittoSimulator!.resetChatSidebarLane(
        lane,
        "sim-chat-agent-ops",
        700
      ),
    lane
  )
  await page.waitForTimeout(120)
  const pending = await snapshot()
  await reset
  const settled = await snapshot()
  for (const [phase, value] of [
    ["pending", pending],
    ["settled", settled],
  ] as const) {
    assert(
      value.removals === 0 &&
        value.focused &&
        value.value === " " &&
        Math.abs(value.top - before.top) <= 2,
      `Directory reset lost focus, draft or scroll during ${phase}: ${JSON.stringify({ before, value })}`
    )
  }
  await page.evaluate(() =>
    (
      window as Window & { __agentChatReset: ResetProbe }
    ).__agentChatReset.dispose()
  )
  return { before, pending, settled }
}

export async function runAgentChatReset(page: Page) {
  return {
    directory: await resetChatLane(page, "directory"),
    agent: await resetChatLane(page, "agent"),
  }
}

export async function runAgentChatDeepLink(page: Page) {
  await closeMobileAppMenu(page)
  const before = await requests(page)
  // Studio preloads 50 recent chats, so the newest Ops chat is already in its
  // directory. Use the oldest fixture to exercise a genuine by-id cold read.
  const threadId = "sim-agent-ops-t1"
  await page.evaluate((id) => window.__dittoSimulator!.openThread(id), threadId)
  await page.waitForFunction(
    () => window.__dittoSimulator!.activeChat().agentId === "sim-chat-agent-ops"
  )
  const journal = (await requests(page)).slice(before.length)
  assert(
    journal.some(({ path }) =>
      path.includes(`/chat-sidebar/items/${threadId}`)
    ),
    "A chat outside the directory did not hydrate its metadata by id"
  )
  assert(
    !journal.some(({ path }) => globalChatRequest(path)),
    "Opening a deep-linked chat fetched global Recents"
  )
  await page.getByTestId("chat-composer-textarea").waitFor({ state: "visible" })
  return {
    active: await page.evaluate(() => window.__dittoSimulator!.activeChat()),
    byIdHydration: true,
  }
}

export async function runAgentChatError(page: Page) {
  await directory(page)
  await page.evaluate(() =>
    window.__dittoSimulator!.setEndpointOverride(
      /\/chat-sidebar\?.*agentId=sim-chat-agent(?:&|$)/,
      {
        method: "GET",
        status: 503,
        body: { error: "Chats temporarily unavailable" },
      }
    )
  )
  await root(page)
    .getByRole("button", { name: "Open Research agent details" })
    .click()
  const retry = root(page).getByRole("button", { name: "Retry chats" })
  await retry.waitFor({ state: "visible" })
  assert(
    await root(page)
      .getByRole("searchbox", { name: "Search Research agent" })
      .isVisible(),
    "Failed chat request tore down the detail panel"
  )
  await page.evaluate(() => window.__dittoSimulator!.clearEndpointOverrides())
  await retry.click()
  await waitForRows(page, 4)
  return { visibleFailure: true, recoveredChats: 4 }
}

/** A fresh personal Space resolves Main once, then keeps its canonical owner. */
export async function runSpaceMainAgentChat(page: Page) {
  const kg = "app_sim_writing"
  const mainId = `main:${kg}`
  const name = "Writing partner"
  const description = "Keep drafts concise and preserve the author's voice."
  const chooseSpace = async (label: string) => {
    // The space switcher heads the agents: the desktop pane, or the phone's
    // app menu. Its choices open in a portaled menu of radio items.
    const mobile = (page.viewportSize()?.width ?? 1440) < 1024
    if (mobile) await openMobileAppMenu(page)
    const scope = page.locator(
      mobile ? "#mobile-sidebar" : ".studio-panel-head"
    )
    const trigger = scope.getByRole("button", {
      name: /^Memory: .*Activate to switch memories\.$/,
    })
    if (
      (await trigger.getAttribute("aria-label"))?.includes(`Memory: ${label}.`)
    ) {
      if (mobile) await closeMobileAppMenu(page)
      return
    }
    await trigger.click()
    const choice = page.locator(".workspace-menu").getByRole("menuitemradio", {
      name: new RegExp(`^${label}`),
    })
    // The menu enters with a scale animation; keyboard activation selects
    // without chasing the moving item (as the chat filter above does).
    await choice.press("Enter")
    try {
      await scope
        .getByRole("button", {
          name: `Memory: ${label}. Activate to switch memories.`,
          exact: true,
        })
        .waitFor({ timeout: 5000 })
      await page.waitForURL((url) =>
        label === "Personal Space"
          ? !url.searchParams.has("graph")
          : url.searchParams.get("graph") === "writing"
      )
      if (mobile) await closeMobileAppMenu(page)
    } catch (error) {
      const state = await page.evaluate(() => ({
        url: location.href,
        triggers: [...document.querySelectorAll('[aria-label^="Memory:"]')].map(
          (node) => ({
            label: node.getAttribute("aria-label"),
            visible: !!node.getClientRects().length,
          })
        ),
        menu: [...document.querySelectorAll('[role="menu"]')].map(
          (node) => node.textContent
        ),
      }))
      throw new Error(
        `Choosing Space ${label} failed: ${JSON.stringify(state)}; ${String(error)}`
      )
    }
  }
  const openSettings = async (agentName: string) => {
    await directory(page)
    await root(page)
      .getByRole("button", { name: `Open ${agentName} details`, exact: true })
      .click()
    await root(page)
      .getByRole("button", { name: "Configure", exact: true })
      .click()
    await page
      .getByRole("heading", { name: "Edit Ditto", exact: true })
      .waitFor()
    await page
      .getByRole("textbox", { name: "Ditto name", exact: true })
      .waitFor()
  }
  await chooseSpace("Writing")
  await openSettings("Main Ditto")
  const agentName = page.getByRole("textbox", {
    name: "Ditto name",
    exact: true,
  })
  const details = page.getByRole("textbox", { name: "Details", exact: true })
  assert(
    (await agentName.inputValue()) === "Main Ditto",
    "Virtual Space Main has the wrong name"
  )
  assert(
    (await details.inputValue()) === "",
    "Personal Main configuration leaked into a fresh Space"
  )
  const virtualReadCreatedRow = await page.evaluate((id) => {
    const stored = JSON.parse(
      localStorage.getItem("ditto-simulator-created-agents-and-chats") ?? "{}"
    )
    return (
      stored.sessions?.some((session: { id: string }) => session.id === id) ??
      false
    )
  }, mainId)
  assert(
    !virtualReadCreatedRow,
    "Reading virtual Main unexpectedly materialized a durable session"
  )
  await agentName.fill(name)
  await details.fill(description)
  await page.getByRole("button", { name: "Save Changes", exact: true }).click()
  await agentName.waitFor({ state: "detached" })
  await directory(page)
  const owner = root(page).getByRole("button", {
    name: `Open ${name} details`,
    exact: true,
  })
  await owner.waitFor()
  assert(
    (await root(page)
      .getByRole("button", { name: /^Open .* details$/ })
      .count()) === 1,
    "Canonical Space Main appeared as a duplicate or exposed another graph's agents"
  )
  await owner.click()
  await rows(page)
    .filter({ has: page.locator("strong", { hasText: /^Main chat$/ }) })
    .click()
  await page.waitForFunction((id) => {
    const active = window.__dittoSimulator!.activeChat()
    return active.threadId === id && active.agentId === id
  }, mainId)
  await directory(page)
  const expand = root(page).getByRole("button", {
    name: `${name} chats`,
    exact: true,
  })
  if ((await expand.getAttribute("aria-expanded")) !== "true")
    await expand.click()
  await root(page)
    .getByRole("button", { name: `New chat in ${name}`, exact: true })
    .click()
  await page
    .getByRole("heading", { name: `New chat in ${name}`, exact: true })
    .waitFor()
  const draft = "Prepare a separate writing outline"
  await page.getByTestId("chat-composer-textarea").fill(draft)
  await page.getByRole("button", { name: "Send message", exact: true }).click()
  await page.waitForFunction((id) => {
    const active = window.__dittoSimulator!.activeChat()
    return !!active.threadId && active.threadId !== id && active.agentId === id
  }, mainId)
  const child = await page.evaluate(() => window.__dittoSimulator!.activeChat())
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await chooseSpace("Writing")
  await openSettings(name)
  assert(
    (await agentName.inputValue()) === name &&
      (await details.inputValue()) === description,
    "Canonical Space Main name/details did not survive reload"
  )
  await page.getByRole("button", { name: "Cancel", exact: true }).click()
  await agentName.waitFor({ state: "detached" })
  await directory(page)
  await root(page)
    .getByRole("button", { name: `Open ${name} details`, exact: true })
    .click()
  await waitForRows(page, 2)
  const ids = await rows(page).evaluateAll((elements) =>
    elements.map((element) => element.getAttribute("data-chat-thread-id"))
  )
  assert(
    ids.includes(mainId) && ids.includes(child.threadId),
    "Reload lost the canonical main or its separately owned chat"
  )
  // Return the shared stability-harness page to its original graph. This also
  // proves the saved Space name and child never overwrite personal Main.
  await chooseSpace("Personal Space")
  await directory(page)
  await root(page)
    .getByRole("button", { name: "Open Main Ditto details", exact: true })
    .waitFor()
  assert(
    (await root(page)
      .getByRole("button", { name: `Open ${name} details`, exact: true })
      .count()) === 0,
    "Space Main leaked into the personal Main directory"
  )
  return {
    kg,
    mainId,
    childId: child.threadId,
    virtualReadNoWrite: true,
    singleMainGroup: true,
    configAndChildSurviveReload: true,
    personalMainUntouched: true,
  }
}

/** Fresh contexts are required: cached detail rows can hide missing inline fetches. */
export async function runAgentChatInlineExpansion(page: Page) {
  await directory(page)
  await page.waitForFunction(() =>
    window
      .__dittoSimulator!.queryStates()
      .filter(
        (query) => query.queryKey[0] === "sessions" && query.observerCount > 0
      )
      .every((query) => query.fetchStatus !== "fetching")
  )
  const initialRequests = await requests(page)
  assert(
    !initialRequests.some(
      ({ path }) =>
        new URL(path, "http://simulator.local").searchParams.get("agentId") ===
        "sim-chat-agent"
    ),
    "Inline expansion did not start cold: Research chats were already fetched"
  )
  assert(
    await page.evaluate(
      () =>
        !window
          .__dittoSimulator!.queryStates()
          .some(
            (query) =>
              query.queryKey.includes("agent:sim-chat-agent") && query.hasData
          )
    ),
    "Inline expansion reused a persisted Research lane"
  )
  const toggle = root(page).getByRole("button", {
    name: "Research agent chats",
    exact: true,
  })
  assert(
    (await toggle.getAttribute("aria-expanded")) === "false",
    "Research starts unexpectedly expanded"
  )
  const groupId = await toggle.getAttribute("aria-controls")
  assert(groupId, "Research toggle has no controlled chat group")
  await toggle.click()
  const group = page.locator(`[id=${JSON.stringify(groupId)}]`)
  const children = group.locator("button[data-chat-thread-id]")
  await page.waitForFunction(
    (id) =>
      document
        .getElementById(id)
        ?.querySelectorAll("button[data-chat-thread-id]").length === 4,
    groupId,
    { timeout: 5000 }
  )
  const expectedIds = [
    "sim-agent-research-main",
    "sim-agent-research-t1",
    "sim-agent-research-t2",
    "sim-agent-research-t3",
  ].sort()
  const childIds = async () =>
    (
      await children.evaluateAll((elements) =>
        elements.map((element) => element.getAttribute("data-chat-thread-id"))
      )
    ).sort()
  assert(
    JSON.stringify(await childIds()) === JSON.stringify(expectedIds),
    "Inline expansion returned missing, duplicate, or foreign chats"
  )
  assert(
    await root(page)
      .getByRole("searchbox", { name: "Search Dittos", exact: true })
      .isVisible(),
    "Expanding an agent navigated away from the directory"
  )
  assert(
    (await root(page)
      .getByRole("button", { name: "Back to chat contacts", exact: true })
      .count()) === 0,
    "Inline expansion opened Details"
  )
  const laneRequests = (await requests(page))
    .slice(initialRequests.length)
    .map(({ path }) => new URL(path, "http://simulator.local"))
    .filter((url) => url.searchParams.has("agentId"))
  assert(
    laneRequests.length > 0 &&
      laneRequests.every(
        (url) =>
          url.searchParams.get("agentId") === "sim-chat-agent" &&
          url.searchParams.get("limit") === "30" &&
          url.searchParams.get("pinnedLimit") === "30"
      ),
    `Expansion did not use only the bounded Research lane: ${laneRequests.map(String).join(", ")}`
  )
  const probe = await page.evaluateHandle(() => {
    const toggle = document.querySelector<HTMLButtonElement>(
      '[aria-label="Research agent chats"]'
    )!
    const main = document.querySelector("#main-content")!
    const search = document.querySelector("[data-v2-agent-search]")!
    const scroller = document.querySelector<HTMLElement>(
      ".chat-contacts__directory"
    )!
    const targets = [toggle, main, search, scroller]
    let removals = 0
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          if (
            targets.some((target) => node === target || node.contains(target))
          )
            removals++
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return {
      snapshot: () => ({
        removals,
        focused: document.activeElement === toggle,
        expanded: toggle.getAttribute("aria-expanded"),
        top: scroller.scrollTop,
        connected: targets.every((node) => node.isConnected),
      }),
      dispose: () => observer.disconnect(),
    }
  })
  let collapsed
  let reopened
  try {
    const before = await probe.evaluate((state) => state.snapshot())
    await toggle.click()
    await group.waitFor({ state: "detached" })
    await page.evaluate(() => window.dispatchEvent(new Event("focus")))
    await page.waitForTimeout(250)
    collapsed = await probe.evaluate((state) => state.snapshot())
    assert(
      collapsed.expanded === "false" &&
        collapsed.focused &&
        collapsed.connected &&
        collapsed.removals === 0 &&
        Math.abs(collapsed.top - before.top) <= 2,
      `Collapse/refocus replaced the directory or lost focus/scroll: ${JSON.stringify({ before, collapsed })}`
    )
    await toggle.press("Enter")
    await group.waitFor({ state: "visible" })
    assert(
      JSON.stringify(await childIds()) === JSON.stringify(expectedIds),
      "Reopening lost the agent's owned chats"
    )
    reopened = await probe.evaluate((state) => state.snapshot())
    assert(
      reopened.expanded === "true" &&
        reopened.focused &&
        reopened.connected &&
        reopened.removals === 0,
      `Reopening remounted the directory or stole focus: ${JSON.stringify(reopened)}`
    )
  } finally {
    await probe.evaluate((state) => state.dispose())
    await probe.dispose()
  }
  assert(
    !(await requests(page)).some(
      ({ path }) =>
        globalChatRequest(path) ||
        /\/chat-sidebar\/(counts|unread)(?:\?|$)/.test(path)
    ),
    "Inline expansion enabled global Recents/counts/unread requests"
  )
  return {
    coldInline: true,
    exactOwnedIds: expectedIds,
    scopedRequests: laneRequests.length,
    noDetailsOrRecents: true,
    collapsed,
    reopened,
  }
}

export const agentChatScenarios = {
  hierarchy: runAgentChatHierarchy,
  pagination: runAgentChatPagination,
  "short-page": runAgentChatShortPage,
  creation: runAgentChatCreation,
  reset: runAgentChatReset,
  "deep-link": runAgentChatDeepLink,
  error: runAgentChatError,
  lifecycle: runAgentChatLifecycle,
  "new-user-creation": runNewUserAgentChatCreation,
  settings: runAgentSettings,
  "space-main": runSpaceMainAgentChat,
  "inline-expansion": runAgentChatInlineExpansion,
}

if (import.meta.main) {
  const selected = process.env.AGENT_CHAT_SCENARIOS?.split(",")
  const viewports = process.env.AGENT_CHAT_VIEWPORTS?.split(",") ?? [
    "desktop",
    "mobile",
  ]
  const browser = await chromium.launch({ headless: true })
  let failed = false
  for (const viewport of viewports)
    for (const [id, scenario] of Object.entries(agentChatScenarios)) {
      if (selected && !selected.includes(id)) continue
      const context = await browser.newContext({
        viewport:
          viewport === "narrow-mobile"
            ? { width: 320, height: 568 }
            : viewport === "mobile"
              ? { width: 390, height: 844 }
              : { width: 1440, height: 900 },
      })
      const page = await context.newPage()
      const issues: string[] = []
      page.on("pageerror", (error) => issues.push(error.message))
      // A mocked API call should never reach a network host at all. This check
      // catches successful fallthroughs as well as refused local backends.
      page.on("request", (request) => {
        if (/^\/api\/v\d+\//.test(new URL(request.url()).pathname))
          issues.push(
            `Unmocked API request: ${request.method()} ${request.url()}`
          )
      })
      page.on("console", (message) => {
        if (message.text().includes("[REGRESSION] #main-content remounted"))
          issues.push(message.text())
      })
      try {
        if (id === "new-user-creation")
          await page.addInitScript(() =>
            sessionStorage.setItem("ditto.simulator.scenario", "new-user")
          )
        await page.addInitScript(
          (v) =>
            localStorage.setItem(
              "whats-new-dismissed-versions",
              JSON.stringify([v])
            ),
          version
        )
        await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3018/", {
          waitUntil: "domcontentloaded",
        })
        if (id === "new-user-creation") {
          await leaveOnboardingIfShown(page)
          if ((page.viewportSize()?.width ?? 1440) < 1024) {
            // The handle is asked inside onboarding now; no modal can sit
            // over the narrow startup draft.
            await page
              .getByRole("heading", {
                name: "New chat in Main Ditto",
                exact: true,
              })
              .waitFor()
          }
        } else {
          await directory(page)
          await root(page)
            .getByRole("button", { name: "Open Research agent details" })
            .waitFor({ state: "visible", timeout: 30_000 })
        }
        const metrics = await scenario(page)
        assert(issues.length === 0, issues.join("; "))
        console.log(`PASS ${viewport}/${id} ${JSON.stringify(metrics)}`)
      } catch (error) {
        failed = true
        console.error(`FAIL ${viewport}/${id}`, error, issues)
      } finally {
        await context.close()
      }
    }
  await browser.close()
  if (failed) process.exitCode = 1
}
