import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import SpaceFileDialog from "./SpaceFileDialog"

const mocks = vi.hoisted(() => ({ request: vi.fn() }))

const spaces = {
  knowledgeGraphs: [
    { isMain: true, kgID: "", alias: "", canWrite: true, canRead: true },
  ],
}
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: async () => ({ ok: spaces }),
  fetchDittoAPIOrThrow: mocks.request,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "",
    ready: true,
    canWrite: true,
  }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))

const file = {
  id: "report",
  agentId: "main",
  revision: 7,
  path: "report.md",
  title: "Report",
  editable: true,
} as AgentArtifact

// Uses the real list of Spaces, whose refetch waits for the connection.
describe("copying a file while offline (DITTO-5306)", () => {
  afterEach(() => {
    cleanup()
    onlineManager.setOnline(true)
  })

  it("keeps the Space and the button, so the copy can be tried again", async () => {
    mocks.request.mockImplementation(async (url: string | (() => string)) => {
      const path = typeof url === "string" ? url : url()
      if (path.endsWith("/copy")) throw new TypeError("Failed to fetch")
      return spaces
    })
    const copies = () =>
      mocks.request.mock.calls.filter(
        ([url]) => typeof url === "function" && url().endsWith("/copy")
      ).length
    const client = new QueryClient()
    render(() => (
      <QueryClientProvider client={client}>
        <SpaceFileDialog action="copy" file={file} onClose={vi.fn()} />
      </QueryClientProvider>
    ))
    const space = await screen.findByRole("combobox")
    await waitFor(() => expect(space).toHaveDisplayValue("Personal Space"))

    onlineManager.setOnline(false)
    void client.invalidateQueries({ queryKey: ["accessibleKnowledgeGraphs"] })
    const button = screen.getByRole("button", { name: "Create copy" })
    for (const attempt of [1, 2]) {
      await waitFor(() => expect(button).toBeEnabled())
      await fireEvent.click(button)
      await waitFor(() => expect(copies()).toBe(attempt))
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't copy the file. Check your connection and try again."
      )
      expect(space).toHaveDisplayValue("Personal Space")
    }
  })
})
