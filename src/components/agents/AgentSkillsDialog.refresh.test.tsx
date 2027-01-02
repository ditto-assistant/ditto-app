import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { AgentSkillsView } from "@/api/agentSkills"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

// The real query, so the list saved in the browser and the server's answer
// arrive in the same order as in the app.
const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/hooks/useAuth", () => {
  const user = { uid: "user-a" }
  return {
    useAuth: () => ({
      user: () => user,
      accountScopedStateVersion: () => 0,
    }),
  }
})
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/lib/fetchDittoAPI", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/fetchDittoAPI")>()),
  fetchDittoAPIOrThrow: (...args: unknown[]) => mocks.fetch(...args),
}))
import { AgentSkillsDialog } from "./AgentSkillsDialog"

const catalog = (revision: number, ...names: string[]): AgentSkillsView => ({
  scope: { userId: "user-a", agentId: "f", kgId: "" },
  revision,
  skills: names.map((name) => ({
    name,
    description: "",
    markdown: `About ${name}`,
    requiredApps: [],
    enabled: true,
  })),
})
const key = ["agentSkills", "f", "", "user-a"]
const saved = catalog(1, "skill-f")
const merged = catalog(2, "skill-f", "skill-e")

let client: QueryClient
const show = () =>
  render(() => (
    <QueryClientProvider client={client}>
      <ConfirmationDialogProvider>
        <AgentSkillsDialog agentId="f" onClose={() => {}} />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))

beforeEach(() => {
  mocks.fetch.mockReset()
  client = new QueryClient()
  client.setQueryData(key, saved)
})
afterEach(() => {
  cleanup()
  client.clear()
  onlineManager.setOnline(true)
})

it("waits for the server's list instead of opening with the saved one", async () => {
  const answer = Promise.withResolvers<AgentSkillsView>()
  mocks.fetch.mockReturnValue(answer.promise)
  show()
  expect(await screen.findByText("Loading skills…")).toBeVisible()
  expect(screen.queryByRole("button", { name: "skill-f" })).toBeNull()

  answer.resolve(merged)
  expect(await screen.findByRole("button", { name: "skill-e" })).toBeVisible()
  expect(screen.getByRole("button", { name: "skill-f" })).toBeVisible()
  expect(screen.queryByText("Loading skills…")).toBeNull()
})

it("offers Retry instead of an old list when loading fails", async () => {
  mocks.fetch.mockRejectedValueOnce(new Error("offline"))
  mocks.fetch.mockResolvedValue(merged)
  show()
  const retry = await screen.findByRole("button", { name: "Retry" })
  expect(screen.queryByRole("button", { name: "skill-f" })).toBeNull()
  expect(
    screen.queryByRole("button", { name: "Reload saved skills" })
  ).toBeNull()
  await fireEvent.click(retry)
  expect(await screen.findByRole("button", { name: "skill-e" })).toBeVisible()
  expect(
    screen.getByRole("button", { name: "Reload saved skills" })
  ).toBeVisible()
  expect(screen.queryByText("Couldn't load skills.")).toBeNull()
})

it("says loading failed while offline and loads after reconnecting", async () => {
  onlineManager.setOnline(false)
  mocks.fetch.mockResolvedValue(merged)
  show()
  expect(await screen.findByText("Couldn't load skills.")).toBeVisible()
  expect(mocks.fetch).not.toHaveBeenCalled()
  onlineManager.setOnline(true)
  expect(await screen.findByRole("button", { name: "skill-e" })).toBeVisible()
})

it("keeps started edits when a newer list arrives", async () => {
  mocks.fetch.mockResolvedValueOnce(saved)
  show()
  const text = await screen.findByLabelText("Markdown instructions")
  await fireEvent.input(text, { target: { value: "My edit" } })
  mocks.fetch.mockResolvedValue(merged)
  await client.invalidateQueries({ queryKey: ["agentSkills"] })
  await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2))
  expect(screen.getByLabelText("Markdown instructions")).toHaveValue("My edit")
  expect(screen.queryByRole("button", { name: "skill-e" })).toBeNull()
})

it("starts focus on the window and keeps it there when the skills load", async () => {
  const answer = Promise.withResolvers<AgentSkillsView>()
  mocks.fetch.mockReturnValue(answer.promise)
  show()
  const dialog = await screen.findByTestId("agent-skills-dialog")
  await waitFor(() => expect(dialog).toHaveFocus())
  answer.resolve(merged)
  await screen.findByRole("button", { name: "skill-e" })
  expect(dialog).toHaveFocus()
})
