import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Page } from "playwright"

/** The app sidebar owns desktop Settings navigation; content never duplicates it. */
export async function runDesktopSettingsSidebar(page: Page, viewport: string) {
  if (viewport !== "desktop") return { skipped: "desktop Settings sidebar" }
  const original = page.viewportSize()!
  const results: Record<string, unknown>[] = []
  const main = await page.locator("#main-content").elementHandle()
  const sidebar = page.locator(".v2-desktop-sidebar .v2-studio-sidebar")
  try {
    for (const size of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
    ]) {
      await page.setViewportSize(size)
      await sidebar
        .getByRole("button", { name: "Settings", exact: true })
        .click()
      const nav = page.getByRole("tablist", {
        name: "Settings sections",
        exact: true,
      })
      await nav.waitFor({ state: "visible" })
      const pane = await page
        .locator("#studio-settings-content")
        .elementHandle()
      if (!pane) throw new Error("Settings content pane is missing")
      const measure = async (collapsed: boolean) => {
        await page.waitForTimeout(250)
        const geometry = await sidebar.evaluate((node) => {
          const nav = node.querySelector<HTMLElement>('[role="tablist"]')!
          const tabs = [...nav.querySelectorAll<HTMLElement>('[role="tab"]')]
          const footer = node.querySelector<HTMLElement>(
            ".v2-studio-sidebar-footer"
          )!
          const frame = node.getBoundingClientRect()
          const navBox = nav.getBoundingClientRect()
          const footerBox = footer.getBoundingClientRect()
          const inside = (el: Element, top: number, bottom: number) => {
            const box = el.getBoundingClientRect()
            const hit = document.elementFromPoint(
              box.left + box.width / 2,
              box.top + box.height / 2
            )
            return (
              box.top >= top - 1 &&
              box.bottom <= bottom + 1 &&
              box.left >= frame.left - 1 &&
              box.right <= frame.right + 1 &&
              (el === hit || el.contains(hit))
            )
          }
          return {
            count: tabs.length,
            tabNames: tabs.map(
              (tab) => tab.getAttribute("aria-label") || tab.textContent?.trim()
            ),
            owned:
              document.querySelectorAll(
                '[role="tablist"][aria-label="Settings sections"]'
              ).length === 1 &&
              nav.closest(".v2-desktop-sidebar") !== null &&
              !document.querySelector(
                '#studio-settings-content [role="tablist"]'
              ),
            navOverflow: nav.scrollHeight - nav.clientHeight,
            outerOverflow: node.scrollHeight - node.clientHeight,
            documentOverflow: document.documentElement.scrollWidth - innerWidth,
            allTabsVisible: tabs.every((tab) =>
              inside(tab, navBox.top, Math.min(navBox.bottom, footerBox.top))
            ),
            footerVisible: [...footer.querySelectorAll("button")].every(
              (button) =>
                inside(button, frame.top, Math.min(frame.bottom, innerHeight))
            ),
            footerActions: [...footer.querySelectorAll("button")].map(
              (button) => button.getAttribute("aria-label")
            ),
            collapsed: node.classList.contains("is-collapsed"),
          }
        })
        if (
          !geometry.owned ||
          geometry.count !== 15 ||
          geometry.tabNames.some((name) => !name) ||
          geometry.navOverflow > 1 ||
          geometry.outerOverflow > 1 ||
          geometry.documentOverflow > 1 ||
          !geometry.allTabsVisible ||
          !geometry.footerVisible ||
          geometry.collapsed !== collapsed ||
          !geometry.footerActions.includes("Exit settings") ||
          !geometry.footerActions.some((name) =>
            name?.startsWith("Switch to ")
          ) ||
          !geometry.footerActions.some((name) => name?.startsWith("Open "))
        )
          throw new Error(
            `Settings sidebar at ${size.width}x${size.height}: ${JSON.stringify(geometry)}`
          )
        return geometry
      }
      const expanded = await measure(false)
      await sidebar
        .getByRole("button", { name: "Collapse sidebar", exact: true })
        .click()
      const collapsed = await measure(true)
      await sidebar
        .getByRole("button", { name: "Expand sidebar", exact: true })
        .click()
      await measure(false)
      const ids = await nav
        .getByRole("tab")
        .evaluateAll((tabs) => tabs.map((tab) => tab.id))
      await nav.getByRole("tab", { name: "Appearance", exact: true }).click()
      const appearanceIndex = ids.indexOf("studio-settings-tab-preferences")
      for (const [key, expectedId] of [
        ["ArrowDown", ids[appearanceIndex + 1]],
        ["Home", ids[0]],
        ["End", ids[ids.length - 1]],
      ]) {
        await page.keyboard.press(key)
        await page.waitForFunction((id) => {
          const tab = document.getElementById(id)
          const section = id.replace("studio-settings-tab-", "")
          return (
            document.activeElement === tab &&
            tab?.getAttribute("aria-selected") === "true" &&
            !!document.querySelector(
              section === "general"
                ? ".v2-account-scroll input[name=handle]"
                : `.settings-surface-scroll[data-settings-tab="${section}"]`
            ) &&
            !!document.getElementById(tab.getAttribute("aria-controls")!)
          )
        }, expectedId)
      }
      const stablePane = await page.evaluate(
        (node) => document.getElementById("studio-settings-content") === node,
        pane
      )
      if (!stablePane)
        throw new Error("Section keyboard navigation replaced its content pane")
      await sidebar
        .getByRole("button", { name: "Exit settings", exact: true })
        .click()
      await page
        .locator('[data-message-id="sim-long-40"]')
        .waitFor({ state: "attached" })
      const stableMain = await page.evaluate(
        (node) => document.getElementById("main-content") === node,
        main
      )
      if (!stableMain || (await nav.count()))
        throw new Error(
          "Exiting Settings failed to restore the same chat shell"
        )
      results.push({
        ...size,
        expanded,
        collapsed,
        stablePane,
        stableMain,
        keyboardNavigation: true,
      })
    }
  } catch (error) {
    await page.screenshot({
      path: join(tmpdir(), "ditto-desktop-settings-sidebar-failure.png"),
    })
    throw error
  } finally {
    await page.setViewportSize(original)
  }
  return { results }
}
