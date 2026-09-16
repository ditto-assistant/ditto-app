#!/usr/bin/env bun
/**
 * Agent/chat browser regressions, also imported by the shell stability harness.
 * SIMULATOR_URL=http://127.0.0.1:3018 bun scripts/tests/simulator-agent-chats.ts
 * AGENT_CHAT_SCENARIOS=hierarchy,pagination,short-page,creation,reset,deep-link,error
 * AGENT_CHAT_VIEWPORTS=desktop,mobile
 */
import { chromium, type Page } from "playwright"
import { version } from "../../package.json"
import { handleMockChatSidebar } from "../../src/simulator/mockChatSidebar"
import { SIMULATOR_USER_ID } from "../../src/simulator/simulatorConfig"

const root = (page: Page) =>
  page.getByRole("region", { name: "Agents and chats", exact: true })
const rows = (page: Page) =>
  root(page).locator(
    ".v2-chat-contact-conversations button[data-chat-thread-id]"
  )
function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

async function waitForRows(page: Page, count: number) {
  await page.waitForFunction(
    (expected) =>
      document.querySelectorAll(
        ".v2-chat-contact-conversations button[data-chat-thread-id]"
      ).length === expected,
    count
  )
}

async function directory(page: Page) {
  // Selecting a chat replaces the mobile directory with its transcript. Return
  // through the same Chats navigation users use; never select a hidden row.
  if (!(await root(page).isVisible())) {
    const backToDirectory = page.locator(".v2-header-back")
    const chatsTab = page
      .locator(".v2-tab-bar button.v2-tab-button")
      .filter({ hasText: "Chats" })
    if (await backToDirectory.isVisible()) await backToDirectory.click()
    else if (await chatsTab.isVisible()) await chatsTab.click()
    else
      await page
        .getByRole("button", { name: "Chats", exact: true })
        .first()
        .click()
  }
  const back = root(page).getByRole("button", { name: "Back to chat contacts" })
  if (await back.isVisible()) await back.click()
  await root(page)
    .getByRole("button", { name: "Agents", exact: true })
    .waitFor({ state: "visible" })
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
  await root(page)
    .getByRole("button", { name: "Open Research agent details" })
    .waitFor({ state: "visible" })
  assert(
    (await root(page)
      .getByRole("button", { name: "Agents", exact: true })
      .getAttribute("aria-pressed")) === "true",
    "Agents must be the default view"
  )
  assert(
    (await root(page)
      .getByRole("button", { name: "Recents", exact: true })
      .getAttribute("aria-pressed")) === "false",
    "Recents must require an explicit selection"
  )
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
  await root(page).getByRole("button", { name: "Recents", exact: true }).click()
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
  await root(page).getByRole("button", { name: "Agents", exact: true }).click()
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

export async function runAgentChatPagination(page: Page) {
  await directory(page)
  const loadAgents = root(page).getByRole("button", {
    name: "Load older agents",
  })
  await loadAgents.waitFor({ state: "visible" })
  await loadAgents.click()
  await root(page)
    .getByRole("button", { name: "Open Archive assistant 01 details" })
    .waitFor({ state: "visible" })
  await root(page)
    .getByRole("button", { name: "Open Ops agent details" })
    .click()
  // The pinned main chat plus 30 normal chats form the first bounded page.
  await waitForRows(page, 31)
  await root(page)
    .getByRole("button", { name: "Load older Ops agent chats" })
    .click()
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
    .getByRole("searchbox", { name: "Search agents" })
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
  if (pageSize !== 2) {
    // Auto-fill is also a valid way to reach page two. Prove it continued from
    // the injected two-agent cursor, rather than accepting an unmocked page.
    assert(
      pageSize > 2 && (await advancedFromShortPage()),
      `Short page was neither visible nor paged: ${pageSize} agents`
    )
    return {
      firstPageAgents: 2,
      noScrollRequired: true,
      secondPageReached: "automatic",
    }
  }
  const geometry = await root(page)
    .locator(".v2-chat-contacts__directory")
    .evaluate((node) => ({
      height: node.clientHeight,
      scrollHeight: node.scrollHeight,
    }))
  assert(
    geometry.scrollHeight <= geometry.height + 2,
    `Short page is unexpectedly scrollable: ${JSON.stringify(geometry)}`
  )
  const more = root(page).getByRole("button", { name: "Load older agents" })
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

export async function runAgentChatCreation(page: Page) {
  await directory(page)
  const name = `Browser QA agent ${Date.now()}`
  await root(page)
    .getByRole("button", { name: "New agent", exact: true })
    .click()
  await page.getByTestId("v2-new-agent-name").fill(name)
  await page.getByTestId("v2-new-agent-submit").click()
  await page.getByTestId("v2-new-agent-submit").waitFor({ state: "detached" })
  const initial = await page.evaluate(() =>
    window.__dittoSimulator!.activeChat()
  )
  assert(
    initial.threadId && initial.agentId?.startsWith("sim-created-agent-"),
    `New agent did not open its own main chat: ${JSON.stringify(initial)}`
  )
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
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.fill("Keep these project notes in a separate chat.")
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
    name: lane === "directory" ? "Search agents" : "Search Ops agent",
  })
  await input.fill(" ")
  await page.evaluate((lane) => {
    const main = document.querySelector("#main-content")!
    const input = document.querySelector<HTMLInputElement>(
      lane === "directory"
        ? "#v2-chat-contacts-search"
        : '[aria-label="Search Ops agent"]'
    )!
    const section = document.querySelector<HTMLElement>(
      lane === "directory"
        ? ".v2-chat-contacts__directory"
        : ".v2-chat-contact-panel"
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
  await page.evaluate(() =>
    window.__dittoSimulator!.openThread("sim-agent-ops-t37")
  )
  await page.waitForFunction(
    () => window.__dittoSimulator!.activeChat().agentId === "sim-chat-agent-ops"
  )
  const journal = await requests(page)
  assert(
    journal.some(({ path }) =>
      path.includes("/chat-sidebar/items/sim-agent-ops-t37")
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

export const agentChatScenarios = {
  hierarchy: runAgentChatHierarchy,
  pagination: runAgentChatPagination,
  "short-page": runAgentChatShortPage,
  creation: runAgentChatCreation,
  reset: runAgentChatReset,
  "deep-link": runAgentChatDeepLink,
  error: runAgentChatError,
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
          viewport === "mobile"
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
        await root(page)
          .getByRole("button", { name: "Open Research agent details" })
          .waitFor({ state: "visible", timeout: 30_000 })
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
