import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import SpaceFileDialog from "./SpaceFileDialog"
import SpaceRecovery from "./SpaceRecovery"
const mocks = vi.hoisted(() => ({ request: vi.fn(), admin: false }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (
    url: string | (() => string),
    schema: { parse: (v: unknown) => unknown },
    opts: unknown
  ) =>
    mocks
      .request(typeof url === "string" ? url : url(), opts)
      .then((v: unknown) => schema.parse(v)),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    kgID: "kg1",
    ready: true,
    label: "Team",
    canWrite: true,
    canAdminister: mocks.admin,
  }),
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => ({
  useAccessibleKnowledgeGraphs: () => ({
    isSuccess: true,
    data: {
      knowledgeGraphs: [
        { kgID: "kg1", alias: "team", canWrite: true, canRead: true },
        { kgID: "kg3", alias: "", canWrite: true, canRead: true },
        { kgID: "kg2", alias: "viewer", canWrite: false, canRead: true },
        { isMain: true, alias: "", canWrite: true, canRead: true },
      ],
    },
  }),
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const file = {
  id: "report",
  agentId: "main",
  revision: 7,
  path: "report.md",
  title: "Report",
  kgId: "kg1",
} as AgentArtifact
const retained = {
  ...file,
  revision: 3,
  updatedAt: "2026-12-01T12:00:00Z",
  expiresAt: "2026-12-31T12:00:00Z",
}
const mount = (view: "versions" | "trash" | "copy") =>
  render(() => (
    <QueryClientProvider client={new QueryClient()}>
      {view === "copy" ? (
        <SpaceFileDialog action="copy" file={file} onClose={vi.fn()} />
      ) : (
        <SpaceRecovery
          file={view === "versions" ? file : undefined}
          onClose={vi.fn()}
        />
      )}
    </QueryClientProvider>
  ))
const click = async (name: string) =>
  fireEvent.click(await screen.findByRole("button", { name }))
afterEach(cleanup)
beforeEach(() => {
  vi.resetAllMocks()
  mocks.admin = false
  mocks.request
    .mockResolvedValueOnce({ items: [retained], canPurge: true })
    .mockResolvedValueOnce({ id: file.id, revision: 8 })
    .mockResolvedValue({ items: [] })
})
describe("Space Library actions", () => {
  it("restores the chosen version only after confirmation against the active revision", async () => {
    mount("versions")
    await click("Restore")
    expect(mocks.request).toHaveBeenCalledTimes(1)
    await click("Confirm restore")
    await waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith(
        "/api/v5/agents/main/artifacts/report/versions/3/restore?kg=kg1",
        { expectedUserID: "u1", method: "POST", body: { baseRevision: 7 } }
      )
    )
  })
  it("never exposes permanent deletion to an editor", async () => {
    mount("trash")
    await screen.findByRole("button", { name: "Restore" })
    expect(screen.queryByRole("button", { name: "Delete forever" })).toBeNull()
  })
  it("requires a second admin confirmation before purge and refreshes Trash", async () => {
    mocks.admin = true
    mount("trash")
    await click("Delete forever")
    await click("Cancel")
    expect(mocks.request).toHaveBeenCalledTimes(1)
    await click("Delete forever")
    await click("Permanently delete")
    await screen.findByText("Trash is empty.")
    expect(mocks.request).toHaveBeenCalledWith(
      "/api/v5/agents/main/artifacts/report/purge?kg=kg1",
      { expectedUserID: "u1", method: "POST", body: { baseRevision: 3 } }
    )
  })
  it("excludes read-only destinations and acknowledges a personal copy", async () => {
    mocks.request.mockReset().mockResolvedValueOnce({
      id: "new",
      agentId: "main",
      revision: 1,
      path: file.path,
    })
    mount("copy")
    const select = await screen.findByRole("combobox")
    expect(screen.queryByRole("option", { name: "viewer" })).toBeNull()
    expect(screen.getAllByRole("option")).toHaveLength(2)
    await fireEvent.change(select, { target: { value: "" } })
    await click("Create copy")
    expect(await screen.findByText("Saved in Personal Space")).toBeVisible()
    expect(mocks.request).toHaveBeenCalledWith(
      "/api/v5/agents/main/artifacts/report/copy",
      {
        expectedUserID: "u1",
        method: "POST",
        body: {
          source: "kg1",
          destination: "main",
          revision: 7,
          path: file.path,
          title: "Report",
        },
      }
    )
  })
  it("names a copy in the same Space after the name in the dialog", async () => {
    mocks.request.mockReset().mockResolvedValueOnce({
      id: "new",
      agentId: "main",
      revision: 1,
      path: "report copy.md",
    })
    mount("copy")
    expect(await screen.findByRole("textbox")).toHaveValue("Report copy")
    await click("Create copy")
    expect(await screen.findByText("Report copy")).toBeVisible()
    expect(mocks.request).toHaveBeenCalledWith(
      "/api/v5/agents/main/artifacts/report/copy",
      expect.objectContaining({
        body: expect.objectContaining({
          path: "report copy.md",
          title: "Report copy",
        }),
      })
    )
  })
  it("says why a copy can't take the original's own name", async () => {
    mount("copy")
    const field = await screen.findByRole("textbox")
    await fireEvent.input(field, { target: { value: "Report" } })
    expect(field).toHaveAccessibleDescription(
      "The original already has this name. Choose a different name or folder."
    )
    expect(field).toBeInvalid()
    expect(screen.getByRole("button", { name: "Create copy" })).toBeDisabled()
    // Another folder is enough.
    await fireEvent.input(field, { target: { value: "Docs/Report" } })
    expect(field).toBeValid()
    expect(screen.getByRole("button", { name: "Create copy" })).toBeEnabled()
  })
})
