import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { createStore } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { createTopDrawerDialogSlot } from "@/lib/topDrawer"
import type { AgentSkillsView } from "@/api/agentSkills"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"

const mocks = vi.hoisted(() => ({
  save: vi.fn(),
  imported: vi.fn(),
  closed: vi.fn(),
  refetch: vi.fn(),
  user: () => ({ uid: "user-a" }),
  graph: () => "",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.user(),
    accountScopedStateVersion: () => 0,
  }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => mocks.graph(),
}))
const initial: AgentSkillsView = {
  scope: { userId: "user-a", agentId: "main", kgId: "" },
  revision: 7,
  skills: [
    {
      name: "meeting-prep",
      description: "Prepare a meeting",
      markdown: "Read notes",
      requiredApps: ["jira"],
      enabled: true,
    },
  ],
}
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    isSuccess: true,
    isPending: false,
    isError: false,
    data: createStore(structuredClone(initial))[0],
    refetch: mocks.refetch,
  }),
}))
vi.mock("@/api/agentSkills", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentSkills")>()),
  saveAgentSkills: (...args: unknown[]) => mocks.save(...args),
  importAgentSkill: (...args: unknown[]) => mocks.imported(...args),
}))
import { AgentSkillsDialog } from "./AgentSkillsDialog"

function show(drawerPriority = false) {
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <ConfirmationDialogProvider>
        <AgentSkillsDialog
          drawerPriority={drawerPriority}
          agentId="main"
          agentName="Main Ditto"
          onClose={mocks.closed}
        />
      </ConfirmationDialogProvider>
    </QueryClientProvider>
  ))
}
beforeEach(() => {
  vi.clearAllMocks()
  mocks.user = () => ({ uid: "user-a" })
  mocks.graph = () => ""
  mocks.refetch.mockResolvedValue({ data: structuredClone(initial) })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe("AgentSkillsDialog", () => {
  it("keeps unsaved edits when closing or reloading is cancelled", async () => {
    show()
    const textarea = await screen.findByLabelText("Markdown instructions")
    await fireEvent.input(textarea, { target: { value: "Unsaved work" } })
    await fireEvent.click(screen.getByRole("button", { name: /^Close$/ }))
    await fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard skill changes?" })
      ).toBeNull()
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    await fireEvent.click(
      screen.getByRole("button", { name: "Reload saved skills" })
    )
    await fireEvent.click(
      await screen.findByRole("button", { name: "Keep editing" })
    )
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Discard skill changes?" })
      ).toBeNull()
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.closed).not.toHaveBeenCalled()
    expect(mocks.refetch).not.toHaveBeenCalled()
    expect(textarea).toHaveValue("Unsaved work")
    await fireEvent.click(
      screen.getByRole("button", { name: "Reload saved skills" })
    )
    await fireEvent.click(
      await screen.findByRole("button", { name: "Discard changes" })
    )
    await waitFor(() => expect(textarea).toHaveValue("Read notes"))
    await fireEvent.click(screen.getByRole("button", { name: /^Close$/ }))
    await waitFor(() => expect(mocks.closed).toHaveBeenCalledTimes(1))
  })
  it("enables saving required apps before blur and rejects duplicate names", async () => {
    show()
    await fireEvent.input(
      await screen.findByLabelText("Required apps (comma separated)"),
      { target: { value: "gmail" } }
    )
    expect(screen.getByRole("button", { name: "Save skills" })).toBeEnabled()
    await fireEvent.click(screen.getByRole("button", { name: "New skill" }))
    await fireEvent.input(screen.getByLabelText("Name"), {
      target: { value: "meeting-prep" },
    })
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await screen.findByText(
      "Each skill must have a unique name. Rename the duplicate before saving."
    )
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("retains comma separators while typing and saves both required apps", async () => {
    mocks.save.mockImplementation((_agent, _kg, view) => Promise.resolve(view))
    show()
    const input = await screen.findByLabelText(
      "Required apps (comma separated)"
    )
    await fireEvent.input(input, { target: { value: "jira," } })
    expect(input).toHaveValue("jira,")
    await fireEvent.input(input, { target: { value: "jira, gmail" } })
    expect(input).toHaveValue("jira, gmail")
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        "main",
        "",
        expect.objectContaining({
          skills: [
            expect.objectContaining({ requiredApps: ["jira", "gmail"] }),
          ],
        }),
        { uid: "user-a" }
      )
    )
  })
  it("reports reload failures and preserves the loaded draft", async () => {
    mocks.refetch.mockResolvedValue({ data: initial, isError: true })
    show()
    await fireEvent.click(
      await screen.findByRole("button", { name: "Reload saved skills" })
    )
    await screen.findByText("Couldn't load the saved skills. Try again.")
    expect(screen.getByLabelText("Markdown instructions")).toHaveValue(
      "Read notes"
    )
  })
  it("saves edited Markdown with the loaded revision and immutable principal", async () => {
    mocks.save.mockImplementation((_agent, _kg, view) =>
      Promise.resolve({ ...view, revision: 8 })
    )
    show()
    const textarea = await screen.findByLabelText("Markdown instructions")
    await fireEvent.input(textarea, {
      target: { value: "Read Jira issues and meeting notes." },
    })
    expect(textarea).toHaveValue("Read Jira issues and meeting notes.")
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await waitFor(() =>
      expect(mocks.save).toHaveBeenCalledWith(
        "main",
        "",
        expect.objectContaining({
          revision: 7,
          skills: [
            expect.objectContaining({
              markdown: "Read Jira issues and meeting notes.",
            }),
          ],
        }),
        { uid: "user-a" }
      )
    )
    await screen.findByText("Saved. Available to this Ditto in all its chats.")
  })
  it("keeps the edited draft when another writer has changed the revision", async () => {
    mocks.save.mockRejectedValue(
      new Error("Skills changed; reload before saving")
    )
    show()
    await fireEvent.input(
      await screen.findByLabelText("Markdown instructions"),
      {
        target: { value: "My unsaved instructions" },
      }
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await screen.findByText("Skills changed; reload before saving")
    expect(screen.getByLabelText("Markdown instructions")).toHaveValue(
      "My unsaved instructions"
    )
  })
  it("imports an editable draft without saving it", async () => {
    mocks.imported.mockResolvedValue({
      name: "weekly-review",
      description: "Review the week",
      markdown: "Review notes",
      requiredApps: [],
      enabled: true,
    })
    show()
    await fireEvent.input(await screen.findByLabelText("Or paste a skill"), {
      target: { value: "# Weekly review\nReview notes" },
    })
    await fireEvent.click(
      screen.getByRole("button", { name: "Import as draft" })
    )
    await screen.findByText(
      "Imported as a draft. Review it and save to add it to this Ditto."
    )
    expect(screen.getByLabelText("Name")).toHaveValue("weekly-review")
    expect(mocks.save).not.toHaveBeenCalled()
  })
  it("closes on account changes and ignores a save completing for the old account", async () => {
    const [user, setUser] = createSignal({ uid: "user-a" })
    mocks.user = user
    let complete: (view: AgentSkillsView) => void = () => {}
    mocks.save.mockImplementation(
      () =>
        new Promise<AgentSkillsView>((resolve) => {
          complete = resolve
        })
    )
    show()
    await fireEvent.input(
      await screen.findByLabelText("Markdown instructions"),
      {
        target: { value: "Pending" },
      }
    )
    await fireEvent.click(screen.getByRole("button", { name: "Save skills" }))
    await waitFor(() => expect(mocks.save).toHaveBeenCalled())
    setUser({ uid: "user-b" })
    await waitFor(() => expect(mocks.closed).toHaveBeenCalled())
    complete({ ...initial, revision: 8 })
    await Promise.resolve()
    expect(
      screen.queryByText("Saved. Available to this Ditto in all its chats.")
    ).not.toBeInTheDocument()
  })
})

it("opens Skills above the active agent editor and returns its drawer slot", async () => {
  const parent = createTopDrawerDialogSlot()
  parent.request()
  try {
    show(true)
    expect(await screen.findByRole("dialog", { name: /Skills/ })).toBeVisible()
    expect(parent.isActive()).toBe(false)
    cleanup()
    await waitFor(() => expect(parent.isActive()).toBe(true))
  } finally {
    parent.release()
  }
})
