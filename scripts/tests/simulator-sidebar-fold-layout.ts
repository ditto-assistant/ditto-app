import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Page } from "playwright"

/**
 * Folding the desktop sidebar panel reclaims its width and changes nothing
 * else: the icon rail keeps its exact geometry and stroke, and the page's
 * content keeps its vertical position (no strip is inserted above it).
 *
 * Regressions this pins: the legacy collapsed padding pushed the rail 6px
 * into its own track (with a horizontal scrollbar under it) and swapped its
 * divider for the stage edge; Settings and Customize inserted a section
 * picker above the page while folded, moving every row down 50-64px.
 */
export async function runSidebarFoldLayout(page: Page, viewport: string) {
  if (viewport !== "desktop") return { skipped: "desktop sidebar panel" }
  const toggle = page.locator(".v2-shell-sidebar-toggle")
  const rail = page.locator("nav.v2-studio-rail")
  const state = () =>
    page
      .locator(".v2-desktop-sidebar")
      .getAttribute("data-sidebar-state")
      .then((value) => value ?? "")
  const setState = async (target: "expanded" | "collapsed") => {
    if ((await state()) !== target) await toggle.click()
    await page.waitForFunction(
      (want) =>
        document.querySelector<HTMLElement>(".v2-desktop-sidebar")?.dataset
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
      const railNode =
        document.querySelector<HTMLElement>("nav.v2-studio-rail")!
      const style = getComputedStyle(railNode)
      const sidebar = railNode.closest<HTMLElement>(".v2-studio-sidebar")!
      // Content rows directly under the top bar: their vertical position is
      // what a user sees jump. Horizontal movement is the reclaimed width.
      // Surfaces stay mounted while hidden, so only a rendered pane counts.
      const visible = (selector: string) =>
        [...document.querySelectorAll(selector)].find(
          (element) => element.getClientRects().length > 0
        ) ?? null
      const content =
        visible("#studio-settings-content") ?? visible("#main-content")
      return {
        rail: box(railNode),
        railStroke: `${style.borderRightWidth} ${style.borderRightStyle}`,
        railButtons: [
          ...railNode.querySelectorAll(
            ":scope > a, :scope > button, :scope > .v2-studio-account"
          ),
        ].map(box),
        railScrollbar: sidebar.scrollWidth - sidebar.clientWidth,
        contentTop: box(content)?.[1] ?? null,
        headerHeight: box(document.querySelector(".v2-shell-header"))?.[3],
        inPagePicker: !!visible("#main-content .v2-studio-settings-picker"),
      }
    })
  // `ready` proves the destination actually rendered before measuring; a
  // measurement of the previous page would pass vacuously.
  const pages = [
    {
      name: "Chats",
      open: () => rail.getByRole("link", { name: "Chats" }),
      ready: ".v2-studio-panel-home:not([hidden]) .v2-studio-create",
    },
    {
      name: "Code",
      open: () => rail.getByRole("link", { name: "Code" }),
      ready: ".v2-studio-panel .v2-code-panel",
    },
    {
      name: "Library",
      open: () => rail.getByRole("link", { name: "Library" }),
      ready: ".v2-studio-panel-home:not([hidden]) .v2-studio-sidebar-scroll",
    },
    {
      name: "Customize",
      open: () => rail.getByRole("link", { name: "Customize" }),
      ready: "#studio-settings-content",
    },
    {
      name: "Settings",
      open: () => rail.getByRole("button", { name: "Settings", exact: true }),
      ready: "#studio-settings-content",
    },
  ]
  const results: Record<string, unknown>[] = []
  try {
    for (const entry of pages) {
      await setState("expanded")
      await entry.open().click()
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
        !same(expanded.rail, collapsed.rail) && "rail box moved",
        expanded.railStroke !== collapsed.railStroke && "rail stroke changed",
        !same(expanded.railButtons, collapsed.railButtons) &&
          "rail buttons moved",
        collapsed.railScrollbar > 0 && "rail overflows its track",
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
