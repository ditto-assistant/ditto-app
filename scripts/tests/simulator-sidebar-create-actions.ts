import { expect } from "playwright/test"
import type { Page } from "playwright"
import { openMobileAppMenu } from "./simulator-agent-chats"

/** Exercise the actual shared Chats rail, without sending any messages. */
export async function runSidebarCreateActions(page: Page) {
  const mobile = (page.viewportSize()?.width ?? 1600) < 1024
  if (mobile) await openMobileAppMenu(page)
  const ditto = page.getByRole("region", { name: "Ditto", exact: true })
  const options = ditto.getByRole("button", {
    name: "Ditto options",
    exact: true,
  })
  const toggle = ditto.getByRole("button", {
    name: /^(Expand|Collapse) Ditto chats$/,
  })
  const shell = await page.locator("#main-content").elementHandle()
  const beforeExpanded = await toggle.getAttribute("aria-expanded")
  const buttonBox = await options.boundingBox()
  const toggleBox = await toggle.boundingBox()
  expect(buttonBox).not.toBeNull()
  expect(toggleBox).not.toBeNull()
  expect(Math.abs(buttonBox!.y - toggleBox!.y)).toBeLessThanOrEqual(6)
  if (mobile) {
    expect(Math.round(buttonBox!.width)).toBeGreaterThanOrEqual(44)
    expect(Math.round(buttonBox!.height)).toBeGreaterThanOrEqual(44)
  }

  await options.click()
  await page.getByRole("menuitem", { name: "New Ditto", exact: true }).click()
  const sheet = page.getByRole("dialog", { name: "New Ditto", exact: true })
  const nameInput = sheet.getByRole("textbox", {
    name: "Ditto name",
    exact: true,
  })
  await expect(nameInput).toBeFocused()
  await expect(page.getByRole("menu")).toHaveCount(0)
  await nameInput.fill("Cancel this Ditto")
  await page.keyboard.press("Escape")
  await expect(sheet).toHaveCount(0)
  await expect(options).toBeFocused()
  await expect(toggle).toHaveAttribute("aria-expanded", beforeExpanded!)
  expect(
    await shell!.evaluate(
      (node) => node === document.querySelector("#main-content")
    )
  ).toBe(true)

  await options.click()
  await page.getByRole("menuitem", { name: "New Ditto", exact: true }).click()
  const name = `Sidebar Ditto ${mobile ? "mobile" : "desktop"}`
  await nameInput.fill(name)
  await sheet.getByRole("button", { name: "Create Ditto", exact: true }).click()
  await expect(sheet).toHaveCount(0)
  if (mobile) {
    await expect(
      page.getByRole("dialog", { name: "App menu", exact: true })
    ).toHaveCount(0)
    await openMobileAppMenu(page)
  }
  for (const agentName of [name, "Main Ditto"]) {
    if (mobile) await openMobileAppMenu(page)
    if ((await toggle.getAttribute("aria-expanded")) === "false")
      await toggle.click()
    const actions = ditto.getByRole("button", {
      name: `Ditto actions for ${agentName}`,
      exact: true,
    })
    await actions.scrollIntoViewIfNeeded()
    if (mobile) {
      const box = await actions.boundingBox()
      expect(Math.round(box!.width)).toBeGreaterThanOrEqual(44)
      expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44)
    }
    await actions.click()
    await page
      .getByRole("menuitem", { name: "New Thread", exact: true })
      .click()
    await expect(page.getByRole("menu")).toHaveCount(0)
    await expect(
      page.getByRole("heading", {
        name:
          agentName === "Main Ditto"
            ? "What can I help with?"
            : `Message ${agentName}`,
        exact: true,
      })
    ).toBeVisible()
    if (mobile)
      await expect(
        page.getByRole("dialog", { name: "App menu", exact: true })
      ).toHaveCount(0)
  }
  return {
    created: name,
    scopedThreads: [name, "Main Ditto"],
    cancelRestoresFocus: true,
  }
}
