import type { Page } from "playwright"

/** Mobile Home covers the inert chat stage until a conversation is selected. */
export async function openMobileMainChat(page: Page) {
  const home = page.getByRole("dialog", { name: "App menu", exact: true })
  await home.locator('.home-pin[data-pin-index="0"]').click()
  await home.waitFor({ state: "detached" })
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
  if ((await trigger.count()) !== 1) {
    throw new Error("Narrow header must expose one dedicated app-menu control")
  }
  await trigger.click()
  await menu.waitFor()
  await page.waitForFunction(() => {
    const drawer = document.querySelector<HTMLElement>("#mobile-sidebar")
    return !!drawer && drawer.getBoundingClientRect().left >= -0.1
  })
}
