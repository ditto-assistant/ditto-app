import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Page } from "playwright"

/**
 * Folding the desktop pane reclaims all of its width and changes nothing
 * else: the top-bar sidebar toggle keeps its exact geometry, New chat and the
 * launcher stay beside it, and the page's content keeps its vertical
 * position (no strip is inserted above it). There is no icon rail
 * (DITTO-1753); pages are reached through the launcher.
 *
 * Regressions this pins: folding left a strip or a horizontal scrollbar
 * where the pane was; Settings and Customize inserted a section picker above
 * the page while folded, moving every row down 50-64px; the folded launcher
 * covered the chat title.
 */
export async function runSidebarFoldLayout(page: Page, viewport: string) {
  if (viewport !== "desktop") return { skipped: "desktop sidebar panel" }
  const toggle = page.locator(".shell-sidebar-toggle")
  const launch = async (item: string) => {
    await page.locator(".studio-panel-head .launcher__trigger").click()
    await page.getByRole("menuitem", { name: item, exact: true }).click()
  }
  const backToAgents = async () => {
    const back = page
      .getByRole("button", { name: "Back to agents", exact: true })
      .filter({ visible: true })
    if (await back.count()) await back.first().click()
    const exit = page.getByRole("button", { name: "Exit settings" })
    if (await exit.isVisible()) await exit.click()
  }
  const state = () =>
    page
      .locator(".desktop-sidebar")
      .getAttribute("data-sidebar-state")
      .then((value) => value ?? "")
  const setState = async (target: "expanded" | "collapsed") => {
    if ((await state()) !== target) await toggle.click()
    await page.waitForFunction(
      (want) =>
        document.querySelector<HTMLElement>(".desktop-sidebar")?.dataset
          .sidebarState === want,
      target
    )
    await page.waitForTimeout(250)
  }
  const measure = () =>
    page.evaluate(() => {
      const box = (element: Element | null) => {
        if (!element) return null
        const rect = element.getBoundingClientRect()
        return [rect.x, rect.y, rect.width, rect.height].map(
          (value) => Math.round(value * 10) / 10
        )
      }
      const sidebar = document.querySelector<HTMLElement>(".desktop-sidebar")!
      const controls = [
        ...document.querySelectorAll(".shell-sidebar-controls > *"),
      ]
      const header = document.querySelector<HTMLElement>(
        ".shell-header[data-device]"
      )
      const title = document.querySelector(".studio-header-leading")
      // Content rows directly under the top bar: their vertical position is
      // what a user sees jump. Horizontal movement is the reclaimed width.
      // Surfaces stay mounted while hidden, so only a rendered pane counts.
      const visible = (selector: string) =>
        [...document.querySelectorAll(selector)].find(
          (element) => element.getClientRects().length > 0
        ) ?? null
      const content =
        visible("#studio-settings-content") ?? visible("#main-content")
      const lastControl = controls.at(-1)?.getBoundingClientRect().right ?? 0
      return {
        toggle: box(controls[0] ?? null),
        controls: controls.length,
        sidebarWidth: box(sidebar)?.[2] ?? null,
        pageScrollbar:
          document.documentElement.scrollWidth -
          document.documentElement.clientWidth,
        titleCovered:
          !!title &&
          title.getClientRects().length > 0 &&
          lastControl > title.getBoundingClientRect().x + 1,
        headerPad: header ? getComputedStyle(header).paddingLeft : null,
        contentTop: box(content)?.[1] ?? null,
        headerHeight: box(document.querySelector(".shell-header"))?.[3],
        inPagePicker: !!visible("#main-content .studio-settings-picker"),
      }
    })
  // `ready` proves the destination actually rendered before measuring; a
  // measurement of the previous page would pass vacuously.
  const pages = [
    {
      name: "Agents",
      open: backToAgents,
      ready: ".studio-panel-home:not([hidden]) .studio-sidebar-scroll",
    },
    {
      name: "Code",
      open: () => launch("Ditto Code"),
      ready: ".studio-panel .code-panel",
    },
    {
      name: "Library",
      open: () => launch("Library"),
      ready: ".studio-panel .studio-sidebar-scroll",
    },
    {
      name: "Settings",
      open: () =>
        page.getByRole("button", { name: "Settings", exact: true }).click(),
      ready: "#studio-settings-content",
    },
    {
      // A former Customize page, which is a Settings page now (DITTO-2472).
      // Opened last: the footer's Settings button is not offered while
      // Settings is already open.
      name: "Settings: Models",
      open: () =>
        page.evaluate(() => window.__dittoSimulator!.openSettingsTab("models")),
      // The shared Settings container is already visible from the step
      // above; wait for the Models page itself so a tab switch that never
      // happens cannot pass by measuring the previous page.
      ready: '.settings-surface-scroll[data-settings-tab="models"]',
    },
  ]
  const results: Record<string, unknown>[] = []
  try {
    for (const entry of pages) {
      await setState("expanded")
      await entry.open()
      await page
        .locator(entry.ready)
        .filter({ visible: true })
        .first()
        .waitFor({ state: "visible" })
      await page.waitForTimeout(600)
      const expanded = await measure()
      await setState("collapsed")
      const collapsed = await measure()
      await setState("expanded")
      const restored = await measure()
      const same = (left: unknown, right: unknown) =>
        JSON.stringify(left) === JSON.stringify(right)
      const failures = [
        !same(expanded.toggle, collapsed.toggle) && "sidebar toggle moved",
        collapsed.controls < 3 && "folded controls lost New chat or launcher",
        collapsed.sidebarWidth !== 0 && "folded pane kept a strip",
        collapsed.pageScrollbar > 0 && "folding added a horizontal scrollbar",
        collapsed.titleCovered && "folded controls cover the chat title",
        expanded.contentTop !== collapsed.contentTop && "content moved down",
        expanded.headerHeight !== collapsed.headerHeight &&
          "top bar changed height",
        collapsed.inPagePicker && "folding inserted a section picker",
        !same(expanded, restored) && "expanding did not restore the layout",
      ].filter(Boolean)
      if (failures.length)
        throw new Error(
          `${entry.name}: ${failures.join(", ")} ${JSON.stringify({ expanded, collapsed, restored })}`
        )
      results.push({ page: entry.name, contentTop: expanded.contentTop })
    }
  } catch (error) {
    await page.screenshot({
      path: join(tmpdir(), "ditto-sidebar-fold-layout-failure.png"),
    })
    throw error
  } finally {
    await setState("expanded").catch(() => {})
  }
  return { results }
}
