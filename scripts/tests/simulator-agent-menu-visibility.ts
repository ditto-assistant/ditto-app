#!/usr/bin/env bun
/** Run against `bun run simulator --host 127.0.0.1 --port 3018`. */
import { chromium, type Locator } from "playwright"

function assert(value: unknown, message: string): asserts value {
  if (!value) throw new Error(message)
}

async function rendered(menu: Locator, label: string) {
  await menu.waitFor({ state: "attached" })
  await menu
    .page()
    .waitForFunction(
      (selector) => {
        const element = document.querySelector<HTMLElement>(selector)
        if (!element) return false
        const box = element.getBoundingClientRect()
        for (
          let node: HTMLElement | null = element;
          node;
          node = node.parentElement
        ) {
          const style = getComputedStyle(node)
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            Number(style.opacity) < 0.99
          )
            return false
        }
        return box.width > 0 && box.height > 0
      },
      await menu.evaluate((element) => `#${CSS.escape(element.id)}`),
      { timeout: 5000 }
    )
    .catch(() => {
      throw new Error(`${label} was not rendered`)
    })
}

const browser = await chromium.launch({ headless: true })
try {
  for (const mode of ["desktop", "touch"] as const) {
    const context = await browser.newContext({
      viewport:
        mode === "desktop"
          ? { width: 1440, height: 900 }
          : { width: 390, height: 844 },
      hasTouch: mode === "touch",
      isMobile: mode === "touch",
    })
    try {
      const page = await context.newPage()
      await page.goto(process.env.SIMULATOR_URL ?? "http://127.0.0.1:3018/")
      if (mode === "touch")
        await page.getByRole("button", { name: "Open app menu" }).click()
      const scope =
        mode === "touch"
          ? page.locator("#mobile-sidebar")
          : page.locator("#desktop-context-pane")
      const main = scope.getByRole("button", {
        name: "Ditto actions for Ditto",
      })
      // Unstyled markup must not masquerade as the expected negative control.
      await page.waitForFunction(
        ({ selector, width }) => {
          const menu = document.querySelector<HTMLElement>(selector)
          return !!menu && menu.getBoundingClientRect().width === width
        },
        {
          selector:
            mode === "touch"
              ? "#mobile-sidebar .bot-primary__line .agent-row-menu"
              : "#desktop-context-pane .bot-primary__line .agent-row-menu",
          width: mode === "touch" ? 44 : 36,
        }
      )
      await rendered(main, `${mode} main agent menu`)
      const row = scope
        .locator(".bot-row__line")
        .filter({ hasText: "Ops agent" })
      assert((await row.count()) === 1, `${mode}: expected one Ops agent row`)
      const menu = row.getByRole("button", {
        name: "Ditto actions for Ops agent",
      })
      if (mode === "desktop") await row.hover()
      await rendered(menu, `${mode} agent menu`)
      const geometry = await row.evaluate((element) => {
        const name = element
          .querySelector(".bot-row__name")!
          .getBoundingClientRect()
        const menu = element
          .querySelector(".agent-row-menu")!
          .getBoundingClientRect()
        const row = element.getBoundingClientRect()
        return {
          nameRight: name.right,
          menuLeft: menu.left,
          menuRight: menu.right,
          rowRight: row.right,
          width: menu.width,
          height: menu.height,
        }
      })
      assert(
        geometry.nameRight <= geometry.menuLeft &&
          geometry.menuRight <= geometry.rowRight &&
          geometry.width >= (mode === "touch" ? 44 : 36) &&
          geometry.height >= (mode === "touch" ? 44 : 36),
        `${mode}: bad geometry ${JSON.stringify(geometry)}`
      )
      if (mode === "desktop") {
        await page.mouse.move(1000, 500)
        await row
          .getByRole("button", { name: "New thread with Ops agent" })
          .focus()
        await page.keyboard.press("Tab")
        assert(
          await menu.evaluate((element) => element === document.activeElement),
          "keyboard did not focus agent menu"
        )
        await rendered(menu, "keyboard-focused agent menu")
        await page.keyboard.press("Enter")
      } else await menu.click()
      await page
        .getByRole("menuitem", { name: "All chats", exact: true })
        .click()
      const historyMenu = scope.locator(".bot-threads__head .agent-row-menu")
      await rendered(historyMenu, `${mode} history menu`)
      console.log(
        `PASS ${mode}: main, row, focus/open, history; ${JSON.stringify(geometry)}`
      )
    } finally {
      await context.close()
    }
  }
} finally {
  await browser.close()
}
