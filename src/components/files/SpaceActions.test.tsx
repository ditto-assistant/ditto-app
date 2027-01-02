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
const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  admin: false,
  /** Answers "is this path taken?" for the copy dialog's suggested name. */
  isTaken: vi.fn<(path: string, kg: string | null) => unknown>(),
}))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (
    url: string | (() => string),
    schema: { parse: (v: unknown) => unknown },
    opts: unknown
  ) => {
    const target = new URL(typeof url === "string" ? url : url(), "http://x")
    const path = target.searchParams.get("path")
    const answer = path
      ? Promise.resolve(
          mocks.isTaken(path, target.searchParams.get("kg"))
        ).then((taken) => ({
          items: taken ? [takenFile] : [],
          page: 1,
          pageSize: 1,
          total: taken ? 1 : 0,
        }))
      : mocks.request(typeof url === "string" ? url : url(), opts)
    return answer.then((v: unknown) => schema.parse(v))
  },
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
  useAccessibleKnowledgeGraphs: () => ({ isSuccess: true }),
  useCachedAccessibleKnowledgeGraphs: () => () => [
    { kgID: "kg1", alias: "team", canWrite: true, canRead: true },
    { kgID: "kg3", alias: "", canWrite: true, canRead: true },
    { kgID: "kg2", alias: "viewer", canWrite: false, canRead: true },
    { isMain: true, alias: "", canWrite: true, canRead: true },
  ],
}))
vi.mock("@/lib/toast", () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
const file = {
  id: "report",
  agentId: "main",
  revision: 7,
  path: "report.md",
  editable: true,
  title: "Report",
  kgId: "kg1",
} as AgentArtifact
const takenFile = {
  ...file,
  artifactType: "markdown",
  fileType: "markdown",
  contentType: "text/markdown",
  sizeBytes: 1,
  totalLines: 1,
}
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
  it("clears a copy conflict but keeps the typed path when switching Spaces", async () => {
    mocks.request
      .mockReset()
      .mockRejectedValueOnce(new Error("Conflict", { cause: { status: 409 } }))
    mount("copy")
    const field = await screen.findByRole("textbox")
    await fireEvent.input(field, { target: { value: "Notes/Plan" } })
    await click("Create copy")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "that path is already taken"
    )
    await fireEvent.change(screen.getByRole("combobox"), {
      target: { value: "" },
    })
    expect(screen.queryByRole("alert")).toBeNull()
    expect(field).toHaveValue("Notes/Plan")
    expect(mocks.request).toHaveBeenCalledTimes(1)
  })
  it("blames the path only when the connection is not the problem (DITTO-5306)", async () => {
    mocks.request
      .mockReset()
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new Error("Denied", { cause: { status: 403 } }))
    mount("copy")
    await click("Create copy")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Couldn't copy the file. Check your connection and try again."
    )
    await click("Create copy")
    await waitFor(() =>
      expect(screen.getByRole("alert")).toHaveTextContent(
        "Check the path and your Space access"
      )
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
  describe("when the suggested copy name is taken (DITTO-5345)", () => {
    const copied = () =>
      mocks.request.mockReset().mockResolvedValue({
        id: "new",
        agentId: "main",
        revision: 1,
        path: "report copy 2.md",
      })

    it("suggests the next free name", async () => {
      copied()
      mocks.isTaken.mockImplementation((path) => path === "report copy.md")
      mount("copy")
      const field = await screen.findByRole("textbox")
      await waitFor(() => expect(field).toHaveValue("Report copy 2"))
      await click("Create copy")
      expect(await screen.findByText("Report copy 2")).toBeVisible()
      expect(mocks.request).toHaveBeenCalledWith(
        "/api/v5/agents/main/artifacts/report/copy",
        expect.objectContaining({
          body: expect.objectContaining({
            path: "report copy 2.md",
            title: "Report copy 2",
          }),
        })
      )
    })

    it("waits for the free name when Create copy is pressed first", async () => {
      copied()
      const check = Promise.withResolvers<boolean>()
      mocks.isTaken.mockImplementation((path) =>
        path === "report copy.md" ? check.promise : false
      )
      mount("copy")
      await click("Create copy")
      expect(mocks.request).not.toHaveBeenCalled()
      check.resolve(true)
      expect(await screen.findByText("Report copy 2")).toBeVisible()
    })

    it("keeps a typed name when the check finishes later", async () => {
      copied()
      const check = Promise.withResolvers<boolean>()
      mocks.isTaken.mockImplementation((path) =>
        path === "report copy.md" ? check.promise : false
      )
      mount("copy")
      const field = await screen.findByRole("textbox")
      await fireEvent.input(field, { target: { value: "Plan" } })
      check.resolve(true)
      await waitFor(() =>
        expect(mocks.isTaken).toHaveBeenCalledWith("report copy 2.md", "kg1")
      )
      await click("Create copy")
      await screen.findByText("Plan")
      expect(mocks.request).toHaveBeenCalledWith(
        "/api/v5/agents/main/artifacts/report/copy",
        expect.objectContaining({
          body: expect.objectContaining({ path: "Plan.md", title: "Plan" }),
        })
      )
    })

    it("checks the names in the chosen Space", async () => {
      mocks.isTaken.mockImplementation(
        (path, kg) => !kg && path === "report.md"
      )
      mount("copy")
      const field = await screen.findByRole("textbox")
      expect(field).toHaveValue("Report copy")
      await fireEvent.change(screen.getByRole("combobox"), {
        target: { value: "" },
      })
      await waitFor(() => expect(field).toHaveValue("Report copy"))
      expect(mocks.isTaken).toHaveBeenCalledWith("report.md", null)
    })

    it("says only that the name is taken when the server refuses it", async () => {
      mocks.request.mockReset().mockRejectedValue(
        new Error("Conflict", {
          cause: { status: 409, code: "artifact_path_taken" },
        })
      )
      mount("copy")
      await fireEvent.input(await screen.findByRole("textbox"), {
        target: { value: "Plan" },
      })
      await click("Create copy")
      expect((await screen.findByRole("alert")).textContent).toBe(
        "A file with this name already exists. Choose another name and try again."
      )
    })
  })
  describe("moving to a folder (DITTO-5053)", () => {
    const mountMove = (path = "Notes/report.md") => {
      mocks.request.mockReset().mockResolvedValue({ ...file, revision: 8 })
      render(() => (
        <QueryClientProvider client={new QueryClient()}>
          <SpaceFileDialog
            action="move"
            file={{ ...file, path }}
            folders={["", "Notes", "Work/2026"]}
            onClose={vi.fn()}
          />
        </QueryClientProvider>
      ))
    }
    const optionNames = () =>
      screen.getAllByRole("option").map((option) => option.textContent)

    it("moves the file to a folder picked from the list", async () => {
      mountMove()
      const picker = await screen.findByRole("combobox", { name: "Folder" })
      expect(optionNames()).toEqual(["Top level", "Notes", "Work/2026"])
      expect(picker).toHaveValue("Notes")
      await fireEvent.change(picker, { target: { value: "Work/2026" } })
      expect(screen.getByRole("textbox")).toHaveValue("Work/2026/Report")
      await click("Move file")
      await waitFor(() =>
        expect(mocks.request).toHaveBeenCalledWith(
          expect.any(String),
          expect.objectContaining({
            body: expect.objectContaining({ path: "Work/2026/report.md" }),
          })
        )
      )
    })

    it("says that a move needs a connection (DITTO-5306)", async () => {
      mountMove()
      mocks.request
        .mockReset()
        .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      await fireEvent.change(
        await screen.findByRole("combobox", { name: "Folder" }),
        { target: { value: "Work/2026" } }
      )
      await click("Move file")
      expect(await screen.findByRole("alert")).toHaveTextContent(
        "Couldn't move the file. Check your connection and try again."
      )
    })

    it("moves a file back to the top level", async () => {
      mountMove()
      const picker = await screen.findByRole("combobox", { name: "Folder" })
      await fireEvent.change(picker, { target: { value: "" } })
      expect(screen.getByRole("textbox")).toHaveValue("Report")
      expect(screen.getByRole("button", { name: "Move file" })).toBeEnabled()
    })

    it.each([
      ["", "Enter a file name."],
      ["Trips/Report/", "Remove the last /, or add a file name after it."],
      ["Trips//Report", "Remove the extra /. Every folder needs a name."],
      ["Report.html", "End the name with .md, or leave the ending out."],
    ])("says what is wrong with %j", async (typed, hint) => {
      mountMove()
      const field = await screen.findByRole("textbox")
      await fireEvent.input(field, { target: { value: typed } })
      expect(field).toBeInvalid()
      expect(field).toHaveAccessibleDescription(hint)
      expect(screen.getByRole("button", { name: "Move file" })).toBeDisabled()
      expect(screen.getByRole("dialog")).not.toHaveTextContent("Revision")
    })

    it("follows a typed folder and keeps a typed name", async () => {
      mountMove()
      const picker = await screen.findByRole("combobox", { name: "Folder" })
      const field = screen.getByRole("textbox")
      await fireEvent.input(field, { target: { value: "Trips/Plan" } })
      expect(picker).toHaveDisplayValue("New folder: Trips")
      await fireEvent.change(picker, { target: { value: "Notes" } })
      expect(field).toHaveValue("Notes/Plan")
      expect(optionNames()).toEqual(["Top level", "Notes", "Work/2026"])
    })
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
