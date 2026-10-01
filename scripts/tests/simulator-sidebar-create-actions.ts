import { expect } from "playwright/test"
import type { Page } from "playwright"
import { openMobileAppMenu } from "./simulator-agent-chats"

/** Only run against the simulator: sends one mocked message to establish a thread. */
export async function runSidebarCreateActions(page: Page) {
  const mobile = (page.viewportSize()?.width ?? 1600) < 1024
  const ditto = page.getByRole("region", { name: "Ditto", exact: true })
  const options = ditto.getByRole("button", {
    name: "Ditto options",
    exact: true,
  })
  const toggle = ditto.getByRole("button", {
    name: /^(Expand|Collapse) Ditto chats$/,
  })
  const openSidebar = async () => {
    if (mobile) await openMobileAppMenu(page)
    if ((await toggle.getAttribute("aria-expanded")) === "false")
      await toggle.click()
  }
  const owner = (name: string) =>
    ditto.getByRole("region", { name: `${name} threads`, exact: true })
  const actions = (name: string) =>
    ditto.getByRole("button", {
      name: `Ditto actions for ${name}`,
      exact: true,
    })
  const chooseAction = async (name: string, action: string) => {
    await openSidebar()
    await actions(name).click()
    await page.getByRole("menuitem", { name: action, exact: true }).click()
    await expect(page.getByRole("menu")).toHaveCount(0)
  }
  await openSidebar()
  for (const name of ["Main Ditto", "Research agent"]) {
    const chevronToggle = owner(name).getByRole("button", {
      name: new RegExp(`^(Expand|Collapse) ${name} threads$`),
    })
    for (const expanded of [false, true, false, true]) {
      if (
        (await chevronToggle.getAttribute("aria-expanded")) !== String(expanded)
      )
        await chevronToggle.click()
      const icon = chevronToggle.locator('[data-v2-icon="down"]')
      await expect
        .poll(() =>
          icon.evaluate((node) =>
            Math.round(
              new DOMMatrixReadOnly(getComputedStyle(node).transform).a
            )
          )
        )
        .toBe(expanded ? 1 : 0)
    }
  }
  if (mobile) {
    const box = await options.boundingBox()
    expect(Math.round(box!.width)).toBeGreaterThanOrEqual(44)
    expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44)
  }

  // Configure and New Ditto must open the same form, with fresh creation state.
  await chooseAction("Research agent", "Configure")
  const edit = page.getByRole("dialog", { name: "Edit agent", exact: true })
  await expect(
    edit.getByRole("textbox", { name: "Agent name", exact: true })
  ).toHaveValue("Research agent")
  await edit.getByRole("button", { name: "Cancel", exact: true }).click()
  const shell = await page.locator("#main-content").elementHandle()
  const openNewAgent = async () => {
    await openSidebar()
    await options.click()
    await page.getByRole("menuitem", { name: "New Ditto", exact: true }).click()
    await expect(page.getByRole("menu")).toHaveCount(0)
  }
  await openNewAgent()
  const dialog = page.getByRole("dialog", { name: "New agent", exact: true })
  const nameInput = dialog.getByRole("textbox", {
    name: "Agent name",
    exact: true,
  })
  await expect(nameInput).toHaveValue("")
  await nameInput.fill("Cancel this agent")
  await dialog.getByRole("button", { name: "Cancel", exact: true }).click()
  await expect(dialog).toHaveCount(0)
  expect(
    await shell!.evaluate(
      (node) => node === document.querySelector("#main-content")
    )
  ).toBe(true)
  await openNewAgent()
  await expect(nameInput).toHaveValue("")
  const name = `Sidebar agent ${mobile ? "mobile" : "desktop"}`
  await nameInput.fill(name)
  await dialog
    .getByRole("button", { name: "Create agent", exact: true })
    .click()
  await expect(dialog).toHaveCount(0)

  for (const agentName of [name, "Main Ditto"]) {
    await chooseAction(agentName, "New Thread")
    await expect(
      page.getByRole("heading", {
        name:
          agentName === "Main Ditto"
            ? "What can I help with?"
            : `Message ${agentName}`,
        exact: true,
      })
    ).toBeVisible()
    await openSidebar()
    const draft = owner(agentName).getByRole("button", {
      name: "New thread",
      exact: true,
    })
    await expect(draft).toBeVisible()
    await expect(draft).toHaveAttribute("aria-current", "page")
    expect(
      await draft
        .locator("em")
        .evaluate((node) => getComputedStyle(node).fontStyle)
    ).toBe("italic")
    await draft.click()
    if (mobile)
      await expect(
        page.getByRole("dialog", { name: "App menu", exact: true })
      ).toHaveCount(0)
    await openSidebar()
    // Selecting an existing thread abandons the temporary entry without a write.
    await owner("Main Ditto")
      .getByRole("button", { name: "Main chat", exact: true })
      .click()
    await openSidebar()
    await expect(ditto.locator("[data-pending-agent-thread]")).toHaveCount(0)
  }

  await chooseAction(name, "New Thread")
  await expect(
    page.getByRole("heading", { name: `Message ${name}`, exact: true })
  ).toBeVisible()
  if (mobile)
    await expect(
      page.getByRole("dialog", { name: "App menu", exact: true })
    ).toHaveCount(0)
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.fill("Plan the sidebar regression checks")
  await expect(composer).toHaveValue("Plan the sidebar regression checks")
  await page.getByRole("button", { name: "Send message", exact: true }).click()
  await page.waitForFunction(() => {
    const chat = window.__dittoSimulator!.activeChat()
    return !!chat.threadId && chat.threadId !== chat.agentId
  })
  const saved = await page.evaluate(() => window.__dittoSimulator!.activeChat())
  await openSidebar()
  const agentToggle = owner(name).getByRole("button", {
    name: new RegExp(`^(Expand|Collapse) ${name} threads$`),
  })
  if ((await agentToggle.getAttribute("aria-expanded")) === "false")
    await agentToggle.click()
  await expect(ditto.locator("[data-pending-agent-thread]")).toHaveCount(0)
  const savedRow = owner(name).locator(
    `button[data-chat-thread-id="${saved.threadId}"]`
  )
  await expect(savedRow).toBeVisible()
  await expect(savedRow.locator("em")).toHaveCount(0)
  await expect(savedRow).not.toHaveText(/^(New [Tt]hread|Untitled chat)$/)
  return {
    created: name,
    savedThread: saved.threadId,
    chevronsReactive: true,
    abandonedDraftRemoved: true,
  }
}
