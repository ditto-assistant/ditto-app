import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createStore } from "solid-js/store"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import InstructionExtensionsSection from "./InstructionExtensionsSection"

const mocks = vi.hoisted(() => ({ save: vi.fn(), data: null as any }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "u" }),
    accountScopedStateVersion: () => 1,
  }),
}))
vi.mock("@/hooks/useChatAgents", () => ({
  useChatAgents: () => ({ isPending: false, data: { agents: [] } }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({
    get data() {
      return mocks.data
    },
    isPending: false,
    isError: false,
    dataUpdatedAt: 1,
    status: "success",
    refetch: vi.fn(),
  }),
}))
vi.mock("@/api/instructionExtensions", async (original) => ({
  ...(await original<object>()),
  saveInstructionExtensions: (...args: unknown[]) => mocks.save(...args),
}))
const initial = () => ({
  scope: { userId: "u" },
  revision: 1,
  eligible: true,
  status: "pending",
  nextSyncAt: new Date().toISOString(),
  effective: [],
  effectivePrompt: "",
  settings: {
    enabled: true,
    syncEnabled: true,
    cadence: "weekly",
    extensions: [
      {
        key: "custom.test",
        title: "Style",
        text: "Keep it clear",
        enabled: true,
        origin: "user",
        updatedAt: new Date().toISOString(),
        evidence: [],
      },
    ],
  },
})
const mount = () =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      <InstructionExtensionsSection />
    </QueryClientProvider>
  ))
beforeEach(() => {
  localStorage.clear()
  mocks.save.mockReset()
  const [data] = createStore(initial())
  mocks.data = data
})
afterEach(cleanup)
it("hydrates proxied query data and restores unsaved edits after remount", async () => {
  const view = mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  expect(input).toHaveValue("Keep it clear")
  fireEvent.input(input, { target: { value: "Keep this unsaved draft" } })
  expect(
    JSON.parse(localStorage.getItem("ditto:instruction-draft:u:")!).settings
      .extensions[0].text
  ).toBe("Keep this unsaved draft")
  view.unmount()
  mount()
  expect(await screen.findByRole("textbox", { name: "Style" })).toHaveValue(
    "Keep this unsaved draft"
  )
})
it("keeps edits made while save is in flight and advances their revision", async () => {
  let finish!: (value: any) => void
  mocks.save.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount()
  const input = await screen.findByRole("textbox", { name: "Style" })
  fireEvent.input(input, { target: { value: "First edit" } })
  fireEvent.click(screen.getByRole("button", { name: "Save instructions" }))
  await waitFor(() => expect(mocks.save).toHaveBeenCalledOnce())
  fireEvent.input(input, { target: { value: "Newer edit" } })
  const saved = initial()
  saved.revision = 2
  saved.settings.extensions[0].text = "First edit"
  finish({ ok: saved })
  await screen.findByText("Saved. You have newer unsaved changes.")
  expect(input).toHaveValue("Newer edit")
  const draft = JSON.parse(localStorage.getItem("ditto:instruction-draft:u:")!)
  expect(draft.revision).toBe(2)
  expect(draft.settings.extensions[0].text).toBe("Newer edit")
})
