#!/usr/bin/env bun
/** Compare Account's mobile layout with the shared settings pages.
 * SIMULATOR_URL=http://127.0.0.1:3001 bun scripts/tests/simulator-account-settings-layout.ts
 * WebKit simulator coverage, not a substitute for physical iOS safe-area QA.
 */
import assert from "node:assert/strict"
import { type Page, webkit } from "playwright"
import { version } from "../../package.json"
import {
  openMobileAppMenu,
  selectMobileSettingsSection,
} from "./simulator-agent-chats"

async function introLayout(page: Page, title: string) {
  const heading = page.getByRole("heading", { name: title, exact: true })
  await heading.waitFor()
  return heading.evaluate((node) => {
    const picker = document.getElementById("settings-mobile-section")!
    const rect = node.getBoundingClientRect()
    return {
      left: rect.left,
      top: rect.top,
      afterPicker: rect.top - picker.getBoundingClientRect().bottom,
      fontSize: getComputedStyle(node).fontSize,
      overflow: document.documentElement.scrollWidth > window.innerWidth,
    }
  })
}

const browser = await webkit.launch({ headless: true })
try {
  for (const width of [320, 390, 768]) {
    for (const theme of ["light", "dark"] as const) {
      const page = await browser.newPage({
        viewport: { width, height: 844 },
        hasTouch: true,
      })
      page.setDefaultTimeout(20_000)
      try {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: "reduce" })
        await page.addInitScript(
          ({ theme, version }) => {
            localStorage.setItem("ditto-appearance", JSON.stringify({ theme }))
            localStorage.setItem(
              "whats-new-dismissed-versions",
              JSON.stringify([version])
            )
          },
          { theme, version }
        )
        await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3001", {
          waitUntil: "domcontentloaded",
        })
        await openMobileAppMenu(page)
        await page
          .getByRole("dialog", { name: "App menu", exact: true })
          .getByRole("button", { name: "Account settings", exact: true })
          .click()
        await page
          .getByRole("dialog", { name: "App menu", exact: true })
          .waitFor({ state: "detached" })
        await selectMobileSettingsSection(page, "Account")
        const account = await introLayout(page, "Account")
        assert.equal(
          await page
            .locator(
              ".v2-account-surface > .v2-depth-header, .v2-account-surface .v2-profile-cover"
            )
            .count(),
          0
        )
        assert(!account.overflow, "Account must not overflow horizontally")
        await page
          .getByRole("button", { name: /Switch account\. Current account:/ })
          .click()
        await page.getByRole("menu", { name: "Signed in accounts" }).waitFor()
        await page.keyboard.press("Escape")
        await page
          .getByRole("button", { name: "Edit profile", exact: true })
          .click()
        await page
          .getByRole("button", { name: "Back to Account", exact: true })
          .click()
        await page
          .getByRole("heading", { name: "Account", exact: true })
          .waitFor()
        await page.screenshot({
          path: `/private/tmp/account-settings-${width}-${theme}.png`,
        })
        await selectMobileSettingsSection(page, "Notifications")
        const notifications = await introLayout(page, "Notifications")
        assert(
          Math.abs(account.left - notifications.left) <= 1,
          "Account gutter must match Notifications"
        )
        assert(
          Math.abs(account.afterPicker - notifications.afterPicker) <= 1,
          `Account heading gap must match Notifications: ${JSON.stringify({ account, notifications })}`
        )
        assert.equal(account.fontSize, notifications.fontSize)
        await selectMobileSettingsSection(page, "Account")
        const scroll = page.locator(".v2-account-scroll")
        await scroll.evaluate((node) => {
          node.scrollTop = node.scrollHeight
        })
        const reachable = await page
          .getByRole("button", { name: "Log out", exact: true })
          .evaluate((node) => {
            const rect = node.getBoundingClientRect()
            return rect.top >= 0 && rect.bottom <= window.innerHeight
          })
        assert(reachable, "Account's last action must remain reachable")
        if (width === 768) {
          await page.setViewportSize({ width: 1440, height: 900 })
          await page.locator(".v2-account-surface > .v2-depth-header").waitFor()
          assert.equal(await page.locator(".v2-profile-cover").count(), 1)
          assert.equal(
            await page
              .getByRole("button", { name: "Settings section", exact: true })
              .count(),
            0
          )
          await scroll.evaluate((node) => {
            node.scrollTop = 0
          })
          await page.screenshot({
            path: `/private/tmp/account-settings-desktop-${theme}.png`,
          })
        }
        console.log(
          `PASS ${width} ${theme} ${JSON.stringify({ account, notifications })}`
        )
      } catch (error) {
        await page.screenshot({
          path: `/private/tmp/account-settings-failure-${width}-${theme}.png`,
        })
        throw error
      } finally {
        await page.close()
      }
    }
  }
} finally {
  await browser.close()
}
