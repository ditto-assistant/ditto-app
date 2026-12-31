import { expect } from "playwright/test"
import type { Page } from "playwright"
import { readComposerValue } from "./composerLocator"
import { openMobileAppMenu } from "./simulator-agent-chats"

/** The agent row ··· button's name: "Actions for <name>" on the main agent, "Agent actions for <name>" otherwise. */
const agentActionsName = (name: string) =>
  new RegExp(
    `^(?:Agent actions|Actions) for ${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`
  )

/**
 * Agents-only pane (DITTO-1753): configure an agent from its history, create
 * one from the list heading, start a chat with it and find that chat under
 * the agent once it is saved. Only run against the simulator: sends one mocked message.
 */
export async function runSidebarCreateActions(page: Page) {
  const mobile = (page.viewportSize()?.width ?? 1600) < 1024
  const bots = page.getByRole("list", { name: "Agents", exact: true })
  const openSidebar = async () => {
    if (mobile) await openMobileAppMenu(page)
    const back = page.getByRole("button", {
      name: "Back to agents",
      exact: true,
    })
    if (await back.isVisible()) await back.click()
    await expect(bots).toBeVisible()
  }
  const drillInto = async (name: string) => {
    await openSidebar()
    // An agent's history is "All chats" in its menu: the ··· button on
    // desktop, a long press (a context menu here) on narrow screens.
    if (mobile) {
      await bots
        .getByRole("listitem")
        .filter({
          has: page.locator(".bot-row__name").getByText(name, { exact: true }),
        })
        .getByRole("button")
        .first()
        .click({ button: "right" })
    } else {
      await bots.getByRole("button", { name: agentActionsName(name) }).click()
    }
    await page.getByRole("menuitem", { name: "All chats", exact: true }).click()
    const lane = page.getByRole("region", { name, exact: true })
    await expect(lane).toBeVisible()
    return lane
  }

  // Configure opens the agent form for that agent.
  const research = await drillInto("Research agent")
  await research
    .getByRole("button", {
      name: "Agent actions for Research agent",
      exact: true,
    })
    .click()
  await page.getByRole("menuitem", { name: "Edit agent", exact: true }).click()
  const edit = page.getByRole("dialog", { name: "Edit agent", exact: true })
  await expect(
    edit.getByRole("textbox", { name: "Agent name", exact: true })
  ).toHaveValue("Research agent")
  await edit.getByRole("button", { name: "Cancel", exact: true }).click()

  // New agent opens the same form with fresh state, and cancelling keeps the page.
  const shell = await page.locator("#main-content").elementHandle()
  const openNewAgent = async () => {
    await openSidebar()
    const newAgent = page.getByRole("button", {
      name: "New agent",
      exact: true,
    })
    if (mobile) {
      const box = await newAgent.boundingBox()
      expect(Math.round(box!.height)).toBeGreaterThanOrEqual(44)
    }
    await newAgent.click()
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
  // A typed name is unsaved work, so leaving it takes a second answer.
  await page
    .getByRole("button", { name: "Discard changes", exact: true })
    .click()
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

  // Creating an agent opens its own chat, addressed to it rather than Main.
  await page.waitForFunction(() => {
    const chat = window.__dittoSimulator!.activeChat()
    return !!chat.threadId && chat.threadId !== "main" && !!chat.agentId
  })
  if (mobile)
    await expect(
      page.getByRole("dialog", { name: "App menu", exact: true })
    ).toHaveCount(0)
  const composer = page.getByTestId("chat-composer-textarea")
  await composer.fill("Plan the sidebar regression checks")
  await expect
    .poll(() => readComposerValue(composer))
    .toBe("Plan the sidebar regression checks")
  await page.getByRole("button", { name: "Send message", exact: true }).click()
  await expect.poll(() => readComposerValue(composer)).toBe("")
  const saved = await page.evaluate(() => window.__dittoSimulator!.activeChat())

  // The chat is listed under the agent.
  const lane = await drillInto(name)
  const savedRow = lane.locator(
    `button[data-chat-thread-id="${saved.threadId}"]`
  )
  await expect(savedRow).toBeVisible()
  // On narrow screens the list covers the chat, so no row is "current".
  if (mobile) await expect(savedRow).not.toHaveAttribute("aria-current")
  else await expect(savedRow).toHaveAttribute("aria-current", "page")
  return { created: name, savedThread: saved.threadId }
}
