#!/usr/bin/env bun
/**
 * Populated narrow directory/drawer regression, also enforced by stability CI.
 * SIMULATOR_URL=http://127.0.0.1:3026 bun scripts/tests/simulator-narrow-chat-layout.ts
 * NARROW_CHAT_CASES=phone-320-light,phone-390-dark,tablet-dark
 * NARROW_CHAT_ARTIFACT_DIR=/absolute/qa/screenshots saves simulator evidence.
 */
import { mkdir } from "node:fs/promises"
import { chromium, type Locator, type Page } from "playwright"
import { readComposerValue } from "./composerLocator"
import { version } from "../../package.json"
import {
  closeMobileAppMenu,
  navigateMobilePrimary,
  openAgentChatDirectory,
  openMobileAppMenu,
  selectChatFilter,
  selectMobileSettingsSection,
} from "./simulator-agent-chats"

const themedCases = [
  { name: "phone-320", viewport: { width: 320, height: 568 } },
  { name: "phone-390", viewport: { width: 390, height: 844 } },
  { name: "tablet", viewport: { width: 768, height: 1024 } },
].flatMap((size) =>
  (["light", "dark"] as const).map((theme) => ({
    ...size,
    theme,
    reducedMotion: false,
    id: `${size.name}-${theme}`,
  }))
)
export const narrowChatCases = [
  ...themedCases,
  {
    name: "phone-390",
    viewport: { width: 390, height: 844 },
    theme: "dark" as const,
    reducedMotion: true,
    id: "phone-390-dark-reduced-motion",
  },
]
export type NarrowChatCase = (typeof narrowChatCases)[number]

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

async function waitForControlFocus(
  page: Page,
  control: Locator,
  action: string
) {
  const target = await control.elementHandle()
  assert(target, "Modal return-focus target was removed")
  try {
    await page.waitForFunction(
      (node) => document.activeElement === node,
      target,
      { timeout: 3000 }
    )
  } catch (error) {
    const state = await target.evaluate((node) => ({
      target: node.outerHTML.slice(0, 300),
      connected: node.isConnected,
      rect: node.getBoundingClientRect().toJSON(),
      visibility: getComputedStyle(node).visibility,
      display: getComputedStyle(node).display,
      inertAncestor: node.closest("[inert]")?.outerHTML.slice(0, 180),
      active: document.activeElement?.outerHTML.slice(0, 400),
      dialogs: Array.from(document.querySelectorAll('[role="dialog"]')).map(
        (dialog) => ({
          label: dialog.getAttribute("aria-label"),
          labelledBy: dialog.getAttribute("aria-labelledby"),
          hidden: dialog.getAttribute("aria-hidden"),
        })
      ),
    }))
    throw new Error(
      `${action} return focus failed: ${JSON.stringify(state)}; ${String(error)}`
    )
  } finally {
    await target.dispose()
  }
}

/** The long directory scrolls; its bottom navigation and account footer do not. */
async function assertPinnedDrawerNavigation(page: Page, menu: Locator) {
  const primary = menu.getByRole("navigation", {
    name: "Primary navigation",
    exact: true,
  })
  const directory = menu.locator(".chat-contacts__directory")
  const read = () =>
    menu.evaluate((element) => {
      const body = element.querySelector<HTMLElement>(".mobile-app-menu__body")!
      const pinned = element.querySelector<HTMLElement>(
        ".mobile-app-menu__navigation"
      )!
      const footer = element.querySelector<HTMLElement>(
        ".mobile-app-menu__footer"
      )!
      const nav = pinned?.querySelector<HTMLElement>(
        '[aria-label="Primary navigation"]'
      )
      const directory = body.querySelector<HTMLElement>(
        ".chat-contacts__directory"
      )!
      const account = footer.querySelector<HTMLElement>(
        '[aria-label="Account settings"]'
      )!
      const settings = footer.querySelector<HTMLElement>(
        '[aria-label="Settings"]'
      )!
      if (!pinned || !nav || !directory || !account || !settings)
        throw new Error("Pinned drawer navigation is incomplete")
      return {
        siblingOrder:
          body.nextElementSibling === footer &&
          pinned.nextElementSibling === body &&
          !footer.contains(pinned),
        primaryInBody: body.querySelectorAll(
          '[aria-label="Primary navigation"]'
        ).length,
        body: body.getBoundingClientRect().toJSON(),
        pinned: pinned.getBoundingClientRect().toJSON(),
        footer: footer.getBoundingClientRect().toJSON(),
        account: account.getBoundingClientRect().toJSON(),
        settings: settings.getBoundingClientRect().toJSON(),
        directory: directory.getBoundingClientRect().toJSON(),
        directoryTop: directory.scrollTop,
        directoryMax: directory.scrollHeight - directory.clientHeight,
        outerScrollRange: body.scrollHeight - body.clientHeight,
        controls: [...nav.querySelectorAll<HTMLAnchorElement>("a")].map(
          (button) => {
            const rect = button.getBoundingClientRect()
            const hit = document.elementFromPoint(
              rect.x + rect.width / 2,
              rect.y + rect.height / 2
            )
            return {
              ...rect.toJSON(),
              label: button.getAttribute("aria-label"),
              reachable:
                button.getAttribute("aria-disabled") !== "true" &&
                button.tabIndex >= 0 &&
                !!hit &&
                button.contains(hit),
            }
          }
        ),
        viewport: { width: innerWidth, height: innerHeight },
      }
    })
  const before = await read()
  assert(
    before.siblingOrder &&
      before.primaryInBody === 0 &&
      before.outerScrollRange <= 1 &&
      Math.abs(before.body.bottom - before.footer.top) <= 1 &&
      Math.abs(before.directory.bottom - before.footer.top) <= 1 &&
      before.account.bottom <= before.footer.bottom + 1 &&
      before.pinned.bottom <= before.body.top + 1 &&
      before.settings.top >= before.footer.top - 1 &&
      before.footer.bottom <= before.viewport.height + 1,
    "All four destinations must precede the scrolling directory, with account and settings in the fixed footer: " +
      JSON.stringify(before)
  )
  assert(
    JSON.stringify(before.controls.map((control) => control.label)) ===
      JSON.stringify(["Chats", "Library", "Friends", "Temporary"]) &&
      before.controls.every(
        (control, index, controls) =>
          control.width >= 44 &&
          control.height >= 44 &&
          control.reachable &&
          control.left >= 0 &&
          control.right <= before.viewport.width + 1 &&
          control.top >= before.pinned.top - 1 &&
          control.bottom <= before.pinned.bottom + 1 &&
          Math.abs(control.top - controls[0]!.top) <= 1 &&
          (index === 0 || controls[index - 1]!.right <= control.left + 1)
      ),
    "Pinned navigation must be one reachable, non-overlapping row of 44px targets: " +
      JSON.stringify(before.controls)
  )
  assert(
    before.directoryMax > 20,
    "Pinned-navigation regression needs a genuinely long directory"
  )
  const lastRow = directory.locator(".chat-contact-row").last()
  await lastRow.scrollIntoViewIfNeeded()
  await lastRow.focus()
  await waitForControlFocus(page, lastRow, "Last directory row")
  const after = await read()
  const last = await lastRow.boundingBox()
  assert(
    last &&
      after.directoryTop > 20 &&
      last.y >= after.directory.top - 1 &&
      last.y + last.height <= after.directory.bottom + 1 &&
      last.y + last.height <= after.footer.top + 1 &&
      Math.abs(after.pinned.top - before.pinned.top) <= 1 &&
      Math.abs(after.footer.top - before.footer.top) <= 1 &&
      after.controls.every((control) => control.reachable),
    "Long-list scrolling hid a row or moved/covered the pinned navigation: " +
      JSON.stringify({ before, after, last })
  )
  const buttons = primary.getByRole("link")
  await buttons.nth(0).focus()
  await waitForControlFocus(page, buttons.nth(0), "Pinned Chats")
  for (const index of [1, 2, 3]) {
    await page.keyboard.press("Tab")
    await waitForControlFocus(
      page,
      buttons.nth(index),
      "Pinned primary Tab order"
    )
  }
  return {
    controls: after.controls,
    directoryTop: after.directoryTop,
    pinnedTop: after.pinned.top,
    footerTop: after.footer.top,
  }
}

export async function prepareNarrowChatLayout(
  page: Page,
  testCase: NarrowChatCase
) {
  await page.emulateMedia({
    colorScheme: testCase.theme,
    reducedMotion: testCase.reducedMotion ? "reduce" : "no-preference",
  })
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
      const mark = row.querySelector(".chat-contact-mark")!
      const copy = row.querySelector(".chat-contact-row__copy")!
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
    const toolbar = element.querySelector<HTMLElement>(
      ".chat-contacts__toolbar"
    )!
    const search = toolbar.querySelector<HTMLElement>(".chat-contacts__search")!
    const filter = toolbar.querySelector<HTMLElement>(
      '[aria-label^="Filter chats:"]'
    )!
    const create = toolbar.querySelector<HTMLElement>(
      'button[aria-label="Create"]'
    )!
    const rect = (node: HTMLElement) => {
      const box = node.getBoundingClientRect()
      return {
        x: box.x,
        y: box.y,
        right: box.right,
        width: box.width,
        height: box.height,
      }
    }
    return {
      toolbar: {
        ...rect(toolbar),
        search: rect(search),
        filter: rect(filter),
        create: rect(create),
      },
      sections: Array.from(
        element.querySelectorAll("section[data-chat-directory-section]")
      ).map((section) => ({
        label: section.getAttribute("aria-label"),
        heading: section.querySelector("h3")?.textContent,
      })),
      rows,
      createCount: toolbar.querySelectorAll('button[aria-label="Create"]')
        .length,
      directNewDittos: Array.from(element.querySelectorAll("button")).filter(
        (button) => button.textContent?.trim() === "New Ditto"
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
        { label: "Messaging apps", heading: "Messaging apps" },
        { label: "Dittos", heading: "Dittos" },
      ]),
    `Messaging apps must precede Agents: ${JSON.stringify(layout.sections)}`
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
    layout.createCount === 1 && layout.directNewDittos === 0,
    "Directory must expose one full Create action, not a direct New Ditto"
  )
  const { toolbar } = layout
  check(
    toolbar.height <= 48 &&
      [toolbar.search, toolbar.filter, toolbar.create].every(
        (control) =>
          Math.abs(control.y - toolbar.y) <= 2 && control.height >= 44
      ) &&
      toolbar.search.width > 0 &&
      toolbar.search.right <= toolbar.filter.x &&
      toolbar.filter.right <= toolbar.create.x &&
      toolbar.create.right <= toolbar.right + 1 &&
      toolbar.filter.width === 44 &&
      toolbar.create.width === 44,
    `search/filter/Create must occupy one row with 44px actions: ${JSON.stringify(toolbar)}`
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
  // Branch on the shell only once it has mounted: right after
  // domcontentloaded neither shell exists and the legacy path would run.
  await page.locator("#main-content").waitFor({ timeout: 60_000 })
  // Home now opens by default and retains a hidden chat composer. Exercise
  // the chat drawer after opening Main, as the queue and navigation probes do.
  await page.waitForFunction(() => !!window.__dittoSimulator)
  await page.evaluate(() => window.__dittoSimulator!.openMainThread())
  if (await page.locator(".studio-shell").count()) {
    const composer = page.getByTestId("chat-composer-textarea")
    await composer.waitFor({ state: "visible" })
    const draft = `Retained narrow draft ${testCase.id}`
    await composer.fill(draft)
    const menuButton = page.getByRole("button", {
      name: "Open app menu",
      exact: true,
    })
    await menuButton.waitFor({ state: "visible" })
    assert(
      (await page.getByRole("button", { name: /Back to .* chats/ }).count()) ===
        0,
      "A fresh Main draft has a redundant Back control"
    )
    const originalComposer = await composer.elementHandle()
    assert(originalComposer, "Studio narrow composer is missing")
    try {
      await openMobileAppMenu(page)
      const menu = page.getByRole("dialog", { name: "App menu", exact: true })
      // No destination rail (DITTO-1753): the drawer is the agents pane, and
      // every destination is a launcher item. The launcher trigger and its
      // items are the narrow navigation targets now.
      await menu.getByRole("list", { name: "Agents", exact: true }).waitFor()
      const launcher = menu.getByRole("button", {
        name: /^Apps, code and tools/,
      })
      assert(
        (await launcher.count()) === 1 &&
          (await page
            .locator(".v2-studio-rail, .studio-primary-nav")
            .count()) === 0,
        "Studio narrow drawer must expose one launcher and no rail"
      )
      const trigger = await launcher.boundingBox()
      await launcher.click()
      const items = page.getByRole("menuitem")
      await page
        .getByRole("menuitem", { name: "Library", exact: true })
        .waitFor()
      const itemBoxes = (
        await Promise.all((await items.all()).map((item) => item.boundingBox()))
      ).filter((box) => !!box)
      const box = await menu.boundingBox()
      const layout = {
        left: box?.x ?? -999,
        right: (box?.x ?? 0) + (box?.width ?? 0),
        width: box?.width ?? 0,
        trigger,
        links: itemBoxes.length,
        clippedItems: itemBoxes.filter(
          (item) => item.x < -1 || item.x + item.width > testCase.viewport.width
        ).length,
        smallTargets: itemBoxes.filter(
          (item) => item.width < 44 || item.height < 44
        ).length,
      }
      await page.keyboard.press("Escape")
      await page
        .getByRole("menuitem", { name: "Library", exact: true })
        .waitFor({ state: "detached" })
      assert(
        layout.left >= -1 &&
          layout.right <= testCase.viewport.width &&
          layout.width > 0 &&
          layout.links >= 4 &&
          layout.clippedItems === 0 &&
          layout.smallTargets === 0,
        `Studio mobile navigation is clipped: ${JSON.stringify(layout)}`
      )
      assert(
        !!trigger && trigger.width >= 44 && trigger.height >= 44,
        `Studio launcher touch target is below 44px: ${JSON.stringify(trigger)}`
      )
      await closeMobileAppMenu(page)
      assert(
        (await readComposerValue(composer)) === draft &&
          (await originalComposer.evaluate((node) => node.isConnected)),
        "Studio mobile navigation lost the narrow draft"
      )
      return { ...layout, draftPreserved: true }
    } finally {
      await originalComposer.dispose()
    }
  }
  await closeMobileAppMenu(page)
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.waitFor({ state: "visible" })
  // Debug overlays obscure screenshots and can intercept the very controls
  // this harness is exercising. Disable visuals only in this isolated page.
  await page.evaluate(async () => {
    const pulse = window.__SOLID_PULSE__
    if (!pulse) return
    await pulse.run("features.set", { name: "flash", on: false })
    await pulse.run("features.set", { name: "queryOverlay", on: false })
  })
  const underlyingDraft = `Retained narrow draft ${testCase.id}`
  await composer.fill(underlyingDraft)
  const navigation = page.locator(".header-navigation")
  assert(
    (await navigation.getByRole("button").count()) === 1 &&
      (await navigation
        .getByRole("button", { name: "Open app menu", exact: true })
        .count()) === 1 &&
      (await navigation
        .getByRole("button", { name: "Back to chats" })
        .count()) === 0,
    "A fresh Main draft must expose app navigation without a redundant Back control"
  )
  const probe = await page.evaluateHandle(() => {
    const main = document.querySelector("#main-content")!
    const stage = document.querySelector<HTMLElement>(".shell-stage")!
    const composer = document.querySelector<HTMLTextAreaElement>(
      '[data-testid="chat-composer-textarea"]'
    )!
    const opener = document.querySelector(
      '.header-navigation [aria-label="Open app menu"]'
    )!
    const targets = [main, stage, composer, opener]
    const beforeTop = main.scrollTop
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
        beforeTop,
        top: main.scrollTop,
        draft: composer.value,
        focused: document.activeElement === opener,
        inert: stage.inert,
        hidden: stage.getAttribute("aria-hidden"),
      }),
      dispose: () => observer.disconnect(),
    }
  })
  await openAgentChatDirectory(page)
  const menu = page.getByRole("dialog", { name: "App menu", exact: true })
  const home = menu.getByRole("region", {
    name: "Dittos and chats",
    exact: true,
  })
  await home
    .getByRole("button", { name: "Open Research agent details", exact: true })
    .waitFor()
  assert(
    await page
      .locator("html")
      .evaluate(
        (node, theme) => node.classList.contains(theme),
        testCase.theme
      ),
    "Requested theme was not applied"
  )
  const layout = await directoryLayout(home)
  const issues = layoutIssues(layout, "Chats")
  assert(issues.length === 0, issues.join("; "))
  if (artifactDirectory && testCase.id === "phone-320-light")
    await page.screenshot({
      path: artifactDirectory + "/unified-nav-phone-320-light-chats.png",
    })

  const scroller = home.locator(".chat-contacts__directory")
  const box = await scroller.boundingBox()
  assert(box, "Chats scroll container is missing")
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.wheel(0, 180)
  await page.waitForFunction(
    () =>
      (document.querySelector<HTMLElement>(
        "#mobile-sidebar .chat-contacts__directory"
      )?.scrollTop ?? 0) > 20
  )
  let closed
  let chromeMetrics: Record<string, unknown> = {}
  try {
    await openMobileAppMenu(page)
    await page.waitForTimeout(400)
    assert(
      (await menu.getAttribute("data-sidebar-state")) === "app-menu",
      "Wrong mobile menu state"
    )
    const primary = menu.getByRole("navigation", {
      name: "Primary navigation",
      exact: true,
    })
    for (const label of ["Chats", "Library", "Friends", "Temporary"])
      await primary.getByRole("link", { name: label, exact: true }).waitFor()
    assert(
      (await primary.getByRole("link").count()) === 4 &&
        (await primary
          .getByRole("link", { name: "Chats", exact: true })
          .count()) === 1,
      "Primary navigation must contain five destination links including Chats"
    )
    assert(
      (await page
        .getByRole("navigation", {
          name: "Primary tabs",
          exact: true,
          includeHidden: true,
        })
        .count()) === 0 && (await page.locator(".tab-bar").count()) === 0,
      "Mobile primary navigation remains duplicated at the bottom"
    )
    const drawerContacts = menu
      .getByRole("region", { name: "Chats", exact: true })
      .getByRole("region", { name: "Dittos and chats", exact: true })
    await drawerContacts
      .getByRole("button", { name: "Open Research agent details", exact: true })
      .waitFor()
    const drawerIssues = layoutIssues(
      await directoryLayout(drawerContacts),
      "Drawer Chats"
    )
    assert(drawerIssues.length === 0, drawerIssues.join("; "))
    assert(
      (await menu
        .getByRole("button", { name: "Create", exact: true })
        .count()) === 1 &&
        (await menu
          .locator(".mobile-app-menu__footer")
          .getByRole("button", { name: "Create", exact: true })
          .count()) === 0,
      "Drawer must expose only its toolbar Create control, never footer Create"
    )
    assert(
      (await menu.locator(".mobile-settings-directory").count()) === 0,
      "App menu repeats a Settings subsection directory"
    )
    // The Space switcher heads the agents in this menu; it left the bar.
    assert(
      (await menu.locator('[aria-label^="Memory:"]').count()) === 1 &&
        (await menu
          .locator('.mobile-app-menu__spaces, [aria-label="Memories"]')
          .count()) === 0,
      "App menu must carry exactly one Space switcher"
    )
    const account = menu.getByRole("button", {
      name: "Account settings",
      exact: true,
    })
    assert(
      (await account.locator("strong").innerText()).trim().length > 0 &&
        (await account.locator("small").innerText()).trim().length > 0,
      "App menu does not display real account identity"
    )
    await menu
      .locator(".mobile-app-menu__footer")
      .getByRole("button", { name: "Settings", exact: true })
      .waitFor()
    await menu
      .locator(".chat-contacts__toolbar")
      .getByRole("button", { name: "Create", exact: true })
      .waitFor()
    const chrome = await menu.evaluate((element) => {
      const header = element.querySelector(".mobile-app-menu__header")!
      const title = header.querySelector(".mobile-app-menu__title")!
      const buttons = Array.from(header.querySelectorAll("button")).map(
        (button) => ({
          label: button.getAttribute("aria-label"),
          ...button.getBoundingClientRect().toJSON(),
        })
      )
      const stage = document.querySelector<HTMLElement>(".shell-stage")!
      return {
        buttons,
        title: title.getBoundingClientRect().toJSON(),
        header: header.getBoundingClientRect().toJSON(),
        box: element.getBoundingClientRect().toJSON(),
        inert: stage.inert,
        hidden: stage.getAttribute("aria-hidden"),
        focusedInside: element.contains(document.activeElement),
        stageDirectories: stage.querySelectorAll(
          ".chat-contacts, .mobile-chat-directory"
        ).length,
        directoryCount: document.querySelectorAll(
          '[aria-label="Dittos and chats"]'
        ).length,
        docWidth: document.documentElement.scrollWidth,
        viewport: innerWidth,
      }
    })
    chromeMetrics = chrome
    chromeMetrics.pinnedNavigation = await assertPinnedDrawerNavigation(
      page,
      menu
    )
    assert(
      JSON.stringify(chrome.buttons.map((button) => button.label)) ===
        JSON.stringify(["Search Ditto", "Close app menu"]),
      "App menu header contains redundant controls"
    )
    const rects = [chrome.title, ...chrome.buttons]
    assert(
      chrome.buttons.every(
        (button) =>
          button.width >= 44 &&
          button.height >= 44 &&
          Math.abs(button.y - chrome.buttons[0]!.y) <= 1
      ),
      "Header controls wrap or fall below 44px"
    )
    assert(
      rects.every(
        (rect) =>
          rect.x >= chrome.header.x - 1 && rect.right <= chrome.header.right + 1
      ),
      "Header overflows"
    )
    assert(
      rects.every((rect, index) =>
        rects
          .slice(index + 1)
          .every(
            (other) =>
              Math.min(rect.right, other.right) <=
                Math.max(rect.x, other.x) + 1 ||
              Math.min(rect.bottom, other.bottom) <=
                Math.max(rect.y, other.y) + 1
          )
      ),
      "Header controls overlap"
    )
    assert(
      chrome.inert && chrome.hidden === "true" && chrome.focusedInside,
      "App menu does not isolate stage focus/accessibility"
    )
    assert(
      chrome.stageDirectories === 0 && chrome.directoryCount === 1,
      "Mobile has a second directory behind the drawer"
    )
    assert(chrome.docWidth <= chrome.viewport + 1, "App menu widens the page")
    const appearance = await menu.evaluate((element) => {
      // Resolve CSS Color 4 tokens through the browser, not a fragile rgb regex.
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 1
      const context = canvas.getContext("2d")!
      const rgba = (value: string) => {
        context.clearRect(0, 0, 1, 1)
        context.fillStyle = value
        context.fillRect(0, 0, 1, 1)
        return Array.from(context.getImageData(0, 0, 1, 1).data)
      }
      const base = rgba(getComputedStyle(element).backgroundColor)
      const layers = ["header", "body", "footer"].map((part) => {
        const layer = element.querySelector(`.mobile-app-menu__${part}`)!
        return { part, rgba: rgba(getComputedStyle(layer).backgroundColor) }
      })
      const luminance = (color: number[]) => {
        const linear = color.slice(0, 3).map((channel) => {
          const s = channel / 255
          return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
        })
        return linear[0]! * 0.2126 + linear[1]! * 0.7152 + linear[2]! * 0.0722
      }
      const title = element.querySelector(".mobile-app-menu__title h2")!
      const foreground = rgba(getComputedStyle(title).color)
      const header = layers[0]!.rgba
      const background = base.map((channel, index) =>
        index < 3
          ? (header[index]! * header[3]!) / 255 +
            channel * (1 - header[3]! / 255)
          : 255
      )
      const a = luminance(foreground)
      const b = luminance(background)
      return {
        base,
        layers,
        titleContrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
      }
    })
    assert(
      appearance.base[3] === 255,
      "App menu base is transparent to the busy page behind it"
    )
    assert(
      appearance.layers.every(
        ({ part, rgba }) => rgba[3]! >= (part === "body" ? 0.6 : 0.9) * 255
      ),
      "Restored decorative wave has no text contrast layer: " +
        JSON.stringify(appearance)
    )
    assert(
      appearance.titleContrast >= 4.5,
      "App menu title lacks readable theme contrast: " +
        JSON.stringify(appearance)
    )
    chromeMetrics.appearance = appearance
    // Check app-level controls separately from the contact rows already
    // measured above. A long roster must not obscure footer/global actions.
    const controls = menu
      .locator("button, a")
      .filter({ hasNot: page.locator(".chat-contact-mark") })
    for (const control of await controls.all()) {
      if (await control.evaluate((node) => !!node.closest(".chat-contacts")))
        continue
      await control.scrollIntoViewIfNeeded()
      const rect = await control.boundingBox()
      assert(
        rect &&
          rect.width >= 44 &&
          rect.height >= 44 &&
          rect.x >= 0 &&
          rect.x + rect.width <= chrome.box.right + 1,
        "App-menu control is clipped or below 44px: " +
          (await control.innerText())
      )
    }
    const wave = menu.locator(".mobile-sidebar-wave")
    if (testCase.reducedMotion) {
      assert(
        (await wave.count()) === 1 &&
          Number(await wave.getAttribute("data-frame")) > 0,
        "Reduced motion must render a static sidebar poster"
      )
      const frame = await wave
        .locator("canvas")
        .evaluate(async (node: HTMLCanvasElement) => {
          const before = node.toDataURL()
          await new Promise((resolve) => setTimeout(resolve, 150))
          return before === node.toDataURL()
        })
      assert(frame, "Reduced-motion sidebar poster animated")
    } else {
      await wave.waitFor({ state: "visible" })
      assert(
        (await wave.getAttribute("aria-hidden")) === "true" &&
          (await wave.evaluate(
            (node) => getComputedStyle(node).pointerEvents === "none"
          )),
        "Decorative wave is exposed to accessibility or intercepts input"
      )
      const animated = await wave
        .locator("canvas")
        .evaluate(async (node: HTMLCanvasElement) => {
          const first = node.toDataURL()
          await new Promise((resolve) => setTimeout(resolve, 150))
          return first !== node.toDataURL()
        })
      assert(
        animated,
        "Normal motion preference did not animate the restored wave"
      )
    }
    if (
      artifactDirectory &&
      ["phone-390-dark", "tablet-dark"].includes(testCase.id)
    )
      await page.screenshot({
        path: artifactDirectory + `/unified-nav-${testCase.id}-drawer.png`,
      })
    await closeMobileAppMenu(page)
    await page.waitForTimeout(400)
    closed = await probe.evaluate((state) => state.snapshot())
    assert(
      closed.connected &&
        closed.removals === 0 &&
        closed.focused &&
        closed.draft === underlyingDraft &&
        !closed.inert &&
        closed.hidden !== "true" &&
        Math.abs(closed.top - closed.beforeTop) <= 2,
      "App menu lost original main/composer nodes, draft, focus or scroll: " +
        JSON.stringify(closed)
    )
    assert(
      await composer.isVisible(),
      "Closing the drawer left the underlying draft inaccessible"
    )
  } finally {
    await probe.evaluate((state) => state.dispose())
    await probe.dispose()
  }

  await openAgentChatDirectory(page)
  const toggle = home.getByRole("button", {
    name: "Research agent chats",
    exact: true,
  })
  await toggle.click()
  const groupId = await toggle.getAttribute("aria-controls")
  await page.waitForFunction(
    (id) =>
      document.getElementById(id!)?.querySelectorAll("[data-chat-thread-id]")
        .length === 4,
    groupId
  )
  const children = await home
    .locator('[id="' + groupId + '"] [data-chat-thread-id]')
    .evaluateAll((buttons) =>
      buttons.map((button) => button.getAttribute("data-chat-thread-id")).sort()
    )
  assert(
    JSON.stringify(children) ===
      JSON.stringify(
        [
          "sim-agent-research-main",
          "sim-agent-research-t1",
          "sim-agent-research-t2",
          "sim-agent-research-t3",
        ].sort()
      ),
    "Research displayed another agent's chats"
  )
  await toggle.click()
  assert(
    await toggle.evaluate((node) => node === document.activeElement),
    "Disclosure collapse lost focus"
  )
  const journal = await page.evaluate(() =>
    window.__dittoSimulator!.sidebarRequests()
  )
  assert(
    journal.some(({ path }) => {
      const p = new URL(path, "http://simulator.local").searchParams
      return (
        p.get("agentId") === "sim-chat-agent" &&
        p.get("limit") === "30" &&
        p.get("pinnedLimit") === "30"
      )
    }),
    "Research did not use its bounded lane"
  )
  assert(
    !journal.some(({ path }) => {
      const u = new URL(path, "http://simulator.local")
      return (
        /\/chat-sidebar\/(counts|unread)/.test(u.pathname) ||
        (u.pathname.endsWith("/chat-sidebar") &&
          u.searchParams.get("view") !== "agents" &&
          !u.searchParams.get("agentId") &&
          !u.searchParams.get("provider"))
      )
    }),
    "Default Chats/menu enabled global Recents"
  )

  // Navigation intentionally changes the surface content. Only #main-content
  // is invariant across Space/account/Settings/search transitions.
  const mainProbe = await page.evaluateHandle(() => {
    const main = document.querySelector("#main-content")!
    let removals = 0
    const observer = new MutationObserver((mutations) => {
      for (const mutation of mutations)
        for (const node of mutation.removedNodes)
          if (node === main || node.contains(main)) removals++
    })
    observer.observe(document.body, { childList: true, subtree: true })
    return {
      snapshot: () => ({
        connected: main.isConnected,
        same: document.querySelector("#main-content") === main,
        removals,
      }),
      dispose: () => observer.disconnect(),
    }
  })
  try {
    // After the default-lane assertions above, explicitly select Recents in
    // the drawer and verify the same preference survives a drawer remount.
    await openAgentChatDirectory(page)
    const drawer = menu.getByRole("region", {
      name: "Dittos and chats",
      exact: true,
    })
    const filterTrigger = drawer.getByRole("button", {
      name: "Filter chats: Dittos",
      exact: true,
    })
    const filterMenu = page.getByRole("menu", {
      name: "Filter chats",
      exact: true,
    })
    await filterTrigger.focus()
    await filterTrigger.press("ArrowDown")
    await filterMenu.waitFor()
    const agents = filterMenu.getByRole("menuitemradio", {
      name: "Dittos",
      exact: true,
    })
    await waitForControlFocus(page, agents, "Filter keyboard open")
    assert(
      (await agents.getAttribute("aria-checked")) === "true",
      "Default Agents radio is not selected"
    )
    const overlay = await filterMenu.evaluate((node) => ({
      shared: !!node.closest('[data-modal-interactive-overlay-root="true"]'),
      inert: !!node.closest("[inert]"),
      hidden: !!node.closest('[aria-hidden="true"]'),
    }))
    assert(
      overlay.shared && !overlay.inert && !overlay.hidden,
      `Filter portal is unavailable above drawer: ${JSON.stringify(overlay)}`
    )
    await page.keyboard.press("Escape")
    await filterMenu.waitFor({ state: "detached" })
    assert(await menu.isVisible(), "Filter Escape also dismissed the drawer")
    await waitForControlFocus(page, filterTrigger, "Filter Escape")
    await filterTrigger.click()
    await filterMenu.waitFor()
    const directorySearch = drawer.getByRole("searchbox", {
      name: "Search Dittos",
      exact: true,
    })
    await directorySearch.click()
    await filterMenu.waitFor({ state: "detached" })
    assert(await menu.isVisible(), "Outside filter dismissal closed the drawer")
    await waitForControlFocus(page, directorySearch, "Filter outside dismissal")
    await filterTrigger.focus()
    await filterTrigger.press("ArrowDown")
    await waitForControlFocus(page, agents, "Filter reopen")
    await page.keyboard.press("ArrowDown")
    const recents = filterMenu.getByRole("menuitemradio", {
      name: "Recents",
      exact: true,
    })
    await waitForControlFocus(page, recents, "Filter keyboard next")
    await page.keyboard.press("Enter")
    await filterMenu.waitFor({ state: "detached" })
    assert(await menu.isVisible(), "Filter selection dismissed the drawer")
    const recentTrigger = drawer.getByRole("button", {
      name: "Filter chats: Recents",
      exact: true,
    })
    await waitForControlFocus(page, recentTrigger, "Filter selection")
    assert(
      (await recentTrigger.locator(".chat-contacts__filter-dot").count()) === 1,
      "Explicit Recents has no visible indicator"
    )
    await page.keyboard.press("Escape")
    await menu.waitFor({ state: "detached" })
    await openAgentChatDirectory(page)
    await home
      .getByRole("button", { name: "Filter chats: Recents", exact: true })
      .waitFor()
    await selectChatFilter(page, home, "Dittos")
    assert(
      (await home.locator(".chat-contacts__filter-dot").count()) === 0,
      "Default Agents retains the nondefault indicator"
    )

    // Choose an owned chat through the drawer itself, then exercise each
    // primary destination through its real navigation (not simulator controls).
    await openMobileAppMenu(page)
    const contacts = menu.getByRole("region", {
      name: "Dittos and chats",
      exact: true,
    })
    await contacts
      .getByRole("button", { name: "Filter chats: Dittos", exact: true })
      .waitFor()
    await contacts
      .getByRole("button", { name: "Open Research agent details", exact: true })
      .click()
    await menu.waitFor({ state: "detached" })
    const contactSurface = page.locator('[data-main-surface="chat-contact"]')
    await contactSurface
      .locator('[data-chat-thread-id="sim-agent-research-t1"]')
      .click()
    await contactSurface.waitFor({ state: "detached" })
    await page
      .getByRole("heading", { name: "Literature pass 1", exact: true })
      .waitFor()
    await page
      .getByRole("button", {
        name: "Back to Research agent chats",
        exact: true,
      })
      .waitFor()
    assert(
      (await navigation.getByRole("button").count()) === 2,
      "Owned chat must keep separate app-menu and Back-to-agent controls"
    )
    await openMobileAppMenu(page)
    assert(
      await page
        .locator(".messages-scroll-view")
        .evaluate((node) => getComputedStyle(node).visibility !== "hidden"),
      "The directory-only peek mask also hid an active conversation"
    )
    await closeMobileAppMenu(page)
    for (const destination of ["Library", "Friends", "Temporary"] as const) {
      await navigateMobilePrimary(page, destination)
      await page
        .getByRole("button", { name: "Open app menu", exact: true })
        .waitFor()
      assert(
        (await navigation.getByRole("button").count()) === 1 &&
          (await navigation
            .getByRole("button", {
              name: /^Back to .+ chats$/,
            })
            .count()) === 0,
        `${destination} must retain only Open app menu navigation`
      )
    }
    // The Space switcher heads the agents in the app menu (it left the bar).
    // Its choices are a portaled menu of radio items, driven by the keyboard.
    for (const label of ["Writing", "Personal Space"]) {
      await openMobileAppMenu(page)
      assert(
        (await page
          .locator(".shell-header")
          .locator('[aria-label^="Memory:"]')
          .count()) === 0,
        "The bar must not carry a Space switcher"
      )
      const trigger = menu.getByRole("button", {
        name: /^Memory: .*Activate to switch memories\.$/,
      })
      await trigger.click({ trial: true })
      const box = await trigger.boundingBox()
      assert(
        box &&
          box.width >= 44 &&
          box.height >= 44 &&
          box.x >= 0 &&
          box.x + box.width <= testCase.viewport.width + 1,
        "App-menu Space control is clipped or below 44px"
      )
      await trigger.focus()
      await trigger.press("Enter")
      const picker = page.locator(".workspace-menu")
      await picker.waitFor()
      assert(
        (await picker
          .locator('[role="menuitemradio"][aria-checked="true"]')
          .count()) === 1,
        "Space menu must check exactly the current Space"
      )
      await page.waitForFunction(
        () => !!document.activeElement?.closest(".workspace-menu"),
        undefined,
        { timeout: 3000 }
      )
      const originalURL = page.url()
      await page.keyboard.press("Escape")
      await picker.waitFor({ state: "hidden" })
      await waitForControlFocus(page, trigger, "App-menu Space Escape")
      assert(
        page.url() === originalURL && (await menu.isVisible()),
        "Space Escape changed scope or closed the app menu"
      )
      await trigger.press("Enter")
      await picker.waitFor()
      const item = picker.getByRole("menuitemradio", {
        name: new RegExp("^" + label),
      })
      // Menus move between items with arrow keys (Tab leaves the menu).
      await page.keyboard.press("Home")
      const choices = await picker.getByRole("menuitemradio").count()
      for (let index = 0; index < choices; index++) {
        if (await item.evaluate((node) => node === document.activeElement))
          break
        await page.keyboard.press("ArrowDown")
      }
      assert(
        await item.evaluate((node) => node === document.activeElement),
        "App-menu Space choice is not reachable by keyboard"
      )
      await page.keyboard.press("Enter")
      await picker.waitFor({ state: "hidden" })
      await menu
        .getByRole("button", {
          name: "Memory: " + label + ". Activate to switch memories.",
          exact: true,
        })
        .waitFor()
      await page.waitForURL((url) =>
        label === "Writing"
          ? url.searchParams.get("graph") === "writing"
          : !url.searchParams.has("graph")
      )
      await closeMobileAppMenu(page)
    }
    await openMobileAppMenu(page)
    await menu
      .getByRole("button", { name: "Account settings", exact: true })
      .click()
    await menu.waitFor({ state: "detached" })
    await page.locator('[data-main-surface="account"]').waitFor()
    await openMobileAppMenu(page)
    await menu
      .locator(".mobile-app-menu__footer")
      .getByRole("button", { name: "Settings", exact: true })
      .click()
    await menu.waitFor({ state: "detached" })
    await page
      .locator('[data-main-surface="account"], [data-main-surface="settings"]')
      .first()
      .waitFor()
    const sections = page.getByRole("button", {
      name: "Settings section",
      exact: true,
    })
    await selectMobileSettingsSection(page, "Personalization")
    await page
      .locator('.settings-surface-scroll[data-settings-tab="preferences"]')
      .waitFor()
    assert(
      (await sections.innerText()).includes("Personalization"),
      "Actual Settings section navigation did not work"
    )
    await openMobileAppMenu(page)
    await menu
      .getByRole("button", { name: "Account settings", exact: true })
      .click()
    await menu.waitFor({ state: "detached" })
    await page.locator('[data-main-surface="account"]').waitFor()
    assert(
      (await sections.innerText()).includes("Account"),
      "Account did not leave the previous Settings tab"
    )

    await openMobileAppMenu(page)
    await menu
      .getByRole("button", { name: "Search Ditto", exact: true })
      .click()
    await menu.waitFor({ state: "detached" })
    const search = page.getByRole("search", {
      name: "Search Ditto",
      exact: true,
    })
    const input = search.getByRole("textbox", {
      name: "Search Ditto",
      exact: true,
    })
    await input.fill("Models")
    assert(
      await input.evaluate((node) => node === document.activeElement),
      "Search input lost focus after app menu closed"
    )
    await search
      .locator('[data-quick-search-result="true"]')
      .filter({ hasText: /^Models/ })
      .first()
      .click()
    await search.waitFor({ state: "detached" })
    await page
      .locator('.settings-surface-scroll[data-settings-tab="models"]')
      .waitFor()

    // Global creation must dismiss its drawer only when it actually navigates.
    await openAgentChatDirectory(page)
    await menu
      .locator(".chat-contacts__toolbar")
      .getByRole("button", { name: "Create", exact: true })
      .click()
    const createSheet = page.getByRole("dialog", {
      name: "What would you like to make?",
      exact: true,
    })
    await createSheet.waitFor({ state: "visible" })
    await page.keyboard.press("Escape")
    await createSheet.waitFor({ state: "detached", timeout: 5000 })
    assert(
      await menu.isVisible(),
      "Escape from Create also dismissed its drawer"
    )
    const createTrigger = menu
      .locator(".chat-contacts__toolbar")
      .getByRole("button", {
        name: "Create",
        exact: true,
      })
    await waitForControlFocus(page, createTrigger, "Create Escape")
    await createTrigger.click()
    await createSheet.getByRole("button", { name: /^New chat/ }).click()
    await menu.waitFor({ state: "detached" })
    await createSheet.waitFor({ state: "detached" })
    const composer = page.getByTestId("chat-composer-textarea")
    await composer.waitFor({ state: "visible" })
    assert(
      !(await page
        .locator(".shell-stage")
        .evaluate((node) => (node as HTMLElement).inert)),
      "Create → New chat left the destination inert behind the drawer"
    )

    await openMobileAppMenu(page)
    const drawerContacts = menu.getByRole("region", {
      name: "Dittos and chats",
      exact: true,
    })
    const back = drawerContacts.getByRole("button", {
      name: "Back to chat contacts",
      exact: true,
    })
    if (await back.isVisible()) await back.click()
    const newAgent = drawerContacts
      .locator(".chat-contacts__toolbar")
      .getByRole("button", {
        name: "Create",
        exact: true,
      })
    await newAgent.click()
    await createSheet.getByRole("button", { name: /^New Ditto\b/ }).click()
    const agentSheet = page.getByRole("dialog", {
      name: "New Ditto",
      exact: true,
    })
    await agentSheet
      .getByTestId("v2-new-agent-name")
      .fill("Escaped drawer agent")
    await page.keyboard.press("Escape")
    await agentSheet.waitFor({ state: "detached", timeout: 5000 })
    assert(
      await menu.isVisible(),
      "Escape from New Ditto also dismissed its drawer"
    )
    await waitForControlFocus(page, newAgent, "Direct New Ditto Escape")
    await newAgent.click()
    await createSheet.getByRole("button", { name: /^New Ditto\b/ }).click()
    await agentSheet
      .getByTestId("v2-new-agent-name")
      .fill("Cancelled drawer agent")
    await agentSheet
      .getByRole("button", { name: "Cancel", exact: true })
      .click()
    await agentSheet.waitFor({ state: "detached" })
    assert(
      await menu.isVisible(),
      "Cancelling New Ditto incorrectly closed the drawer"
    )
    // Modal teardown restores focus after releasing the nested isolation lock.
    // Wait for that exact trigger, without steering focus or accepting a fallback.
    await waitForControlFocus(page, newAgent, "Direct New Ditto Cancel")
    await newAgent.click()
    await createSheet.getByRole("button", { name: /^New Ditto\b/ }).click()
    const createdName = `Drawer QA ${testCase.id}`
    await agentSheet.getByTestId("v2-new-agent-name").fill(createdName)
    await agentSheet.getByTestId("v2-new-agent-submit").click()
    await agentSheet.waitFor({ state: "detached" })
    await menu.waitFor({ state: "detached" })
    await page
      .getByRole("heading", { name: "Main chat", exact: true })
      .waitFor()
    const created = await page.evaluate(() =>
      window.__dittoSimulator!.activeChat()
    )
    assert(
      created.agentId?.startsWith("sim-created-agent-") && !!created.threadId,
      "New Ditto did not open its own real main chat: " +
        JSON.stringify(created)
    )
    assert(
      !(await page
        .locator(".shell-stage")
        .evaluate((node) => (node as HTMLElement).inert)) &&
        (await composer.isVisible()),
      "New Ditto success left its composer isolated behind the drawer"
    )
    await openMobileAppMenu(page)
    await menu
      .getByRole("button", {
        name: `Open ${createdName} details`,
        exact: true,
      })
      .click()
    await menu.waitFor({ state: "detached" })
    const createdSurface = page.locator('[data-main-surface="chat-contact"]')
    await createdSurface
      .getByRole("region", { name: `${createdName} details`, exact: true })
      .getByRole("heading", { name: createdName, exact: true })
      .waitFor()
    const ownedMain = createdSurface.locator(
      `[data-chat-thread-id="${created.threadId}"]`
    )
    await ownedMain.waitFor({ state: "visible" })
    assert(
      (await createdSurface.locator("[data-chat-thread-id]").count()) === 1,
      "New Ditto surface contains another agent's chats"
    )
    const state = await mainProbe.evaluate((probe) => probe.snapshot())
    assert(
      state.connected && state.same && state.removals === 0,
      "Menu navigation remounted main: " + JSON.stringify(state)
    )
  } finally {
    await mainProbe.evaluate((probe) => probe.dispose())
    await mainProbe.dispose()
  }
  return {
    case: testCase.id,
    chatsRows: layout.rows.length,
    drawerContainsRealContacts: true,
    children,
    chrome: chromeMetrics,
    closed,
    headerSpaceKeyboardAndEscape: true,
    drawerSpacesAbsent: true,
    compactFilterKeyboardOutsideDismissalAndNestedEscape: true,
    filterSurvivesDrawerRemount: true,
    accountAndSettingsNavigation: true,
    searchNavigatedModels: true,
    globalCreateDismissedDrawer: true,
    createAndNewAgentEscapeRetainedDrawerAndFocus: true,
    newAgentCancelRetainedDrawerAndFocus: true,
    newAgentSuccessDismissedDrawer: true,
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
              `${artifacts}/unified-nav-${testCase.id}-regression-simulator.webm`
            )
      }
    }
  } finally {
    await browser.close()
  }
  console.log(`Narrow chat layout: ${passed}/${cases.length} passed`)
  if (passed !== cases.length) process.exitCode = 1
}
