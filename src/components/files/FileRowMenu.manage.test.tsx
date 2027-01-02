import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { For } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { queryData } from "@/lib/queryData"
import { DittoHTTPError } from "@/types/errors"
import FileRowMenu from "./FileRowMenu"

const mocks = vi.hoisted(() => ({
  graph: { ready: true, kgID: "", canWrite: true, canAdminister: true },
  rename: vi.fn(),
  remove: vi.fn(),
  trash: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  info: vi.fn(),
  copy: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  renameAgentArtifact: mocks.rename,
  deleteAgentArtifact: mocks.remove,
  copySpaceFile: mocks.copy,
  listAgentArtifactsPage: async () => ({ items: [] }),
}))
vi.mock("@/api/spaceRetention", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/spaceRetention")>()),
  changeRetainedFile: mocks.trash,
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: mocks.success, error: mocks.error, info: mocks.info },
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.graph,
  useActiveGraphKgID: () => () => mocks.graph.kgID,
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", () => {
  const spaces = ["", "app_2_owner"].map((kgID) => ({
    isMain: !kgID,
    kgID,
    alias: kgID && "team",
    canRead: true,
    canWrite: true,
  }))
  return {
    useAccessibleKnowledgeGraphs: () => ({ isPending: false, isError: false }),
    useCachedAccessibleKnowledgeGraphs: () => () => spaces,
  }
})
vi.mock("@/hooks/useFeatures", () => ({ useCachedFeature: () => () => false }))
vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    download: vi.fn(),
    downloading: () => false,
    downloadingId: () => null,
  }),
}))
vi.mock("@/components/artifacts/ArtifactDetailsDialog", () => ({
  ArtifactDetailsDialog: () => null,
}))
vi.mock("@/lib/analytics", () => ({ track: vi.fn() }))

const file = (id: string, over: Partial<AgentArtifact> = {}) =>
  ({
    id,
    agentId: "main",
    title: `${id}.txt`,
    path: `${id}.txt.md`,
    artifactType: "markdown",
    fileType: "markdown",
    contentType: "text/markdown",
    editable: true,
    revision: 3,
    ...over,
  }) as AgentArtifact

const image = (over: Partial<AgentArtifact> = {}) =>
  file("photo", {
    title: "photo.png",
    path: "images/photo.png",
    artifactType: "attachment",
    fileType: "png",
    contentType: "image/png",
    editable: false,
    ...over,
  })

const KEY = ["agent-artifacts", "main"]

/** A list that reads the real cache, so a deleted row really leaves it. */
function renderRows(files: AgentArtifact[]) {
  let server = files
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  const list = () => ({
    items: server,
    page: 1,
    pageSize: 20,
    total: server.length,
  })
  client.setQueryData(KEY, list())
  const Rows = () => {
    const query = useQuery(() => ({
      queryKey: KEY,
      queryFn: async () => list(),
      staleTime: Infinity,
    }))
    return (
      <ul>
        <For
          each={queryData(query)?.items ?? []}
          keyed={(item: AgentArtifact) => item.id}
        >
          {(item) => (
            <li data-layout-key={item().id}>
              <FileRowMenu artifact={item()} onOpen={vi.fn()} />
            </li>
          )}
        </For>
      </ul>
    )
  }
  render(() => (
    <QueryClientProvider client={client}>
      <Rows />
    </QueryClientProvider>
  ))
  return {
    update: (next: AgentArtifact) => {
      server = server.map((item) => (item.id === next.id ? next : item))
    },
    drop: (id: string) => {
      server = server.filter((item) => item.id !== id)
    },
  }
}

const rowMenu = (name: string) =>
  screen.queryByRole("button", {
    name: `File actions for ${name}`,
    hidden: true,
  })

async function openMenu(name: string) {
  const trigger = rowMenu(name)!
  trigger.focus()
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  await screen.findByRole("menuitem", { name: "Open" })
}

/**
 * jsdom runs no exit animation, so the closing menu can keep the dialog's
 * portal aria-hidden. A browser has removed the menu by then.
 */
const inDialog = (role: "dialog" | "textbox" | "button", name: string) =>
  screen.findByRole(role, { name, hidden: true })

async function choose(name: string, item: string) {
  await openMenu(name)
  await fireEvent.pointerUp(screen.getByRole("menuitem", { name: item }), {
    button: 0,
  })
}

describe("Rename and Delete in the file row menu (DITTO-4292)", () => {
  beforeEach(() => {
    mocks.graph = {
      ready: true,
      kgID: "",
      canWrite: true,
      canAdminister: true,
    }
    for (const mock of [
      mocks.rename,
      mocks.remove,
      mocks.trash,
      mocks.success,
      mocks.error,
      mocks.info,
      mocks.copy,
    ])
      mock.mockReset()
    vi.spyOn(console, "error").mockImplementation(() => {})
  })
  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  const offered = async (artifact: AgentArtifact) => {
    renderRows([artifact])
    await openMenu(artifact.title)
    return ["Rename", "Delete"].filter((name) =>
      screen.queryByRole("menuitem", { name })
    )
  }

  it("offers both for documents and images", async () => {
    expect(await offered(file("notes"))).toEqual(["Rename", "Delete"])
    cleanup()
    expect(await offered(image())).toEqual(["Rename", "Delete"])
  })

  it("offers neither without write access or for a stored project file", async () => {
    mocks.graph.canWrite = false
    expect(await offered(file("notes"))).toEqual([])
    cleanup()
    mocks.graph.canWrite = true
    expect(await offered(image({ metadata: { projectDir: "site" } }))).toEqual(
      []
    )
  })

  it("leaves deleting a Space recording to its admins", async () => {
    mocks.graph.kgID = "app_1_owner"
    mocks.graph.canAdminister = false
    const recording = image({
      title: "call.mp3",
      path: "call.mp3",
      fileType: "mp3",
      contentType: "audio/mpeg",
      kgId: "app_1_owner",
    })
    expect(await offered(recording)).toEqual(["Rename"])
  })

  it("renames the file and closes the dialog", async () => {
    mocks.rename.mockImplementation(async (input) =>
      file("notes", { title: input.title, path: input.path, revision: 4 })
    )
    renderRows([file("notes")])
    await choose("notes.txt", "Rename")
    const field = await inDialog("textbox", "File name")
    expect(field).toHaveValue("notes.txt")
    await fireEvent.input(field, { target: { value: "ideas.txt" } })
    await fireEvent.click(await inDialog("button", "Rename"))

    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { hidden: true })
      ).not.toBeInTheDocument()
    )
    expect(mocks.rename).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        artifactId: "notes",
        kg: "",
        path: "ideas.txt.md",
        title: "ideas.txt",
        baseRevision: 3,
      })
    )
    expect(mocks.success).toHaveBeenCalledWith("File renamed")
  })

  it("moves focus to the next row when a renamed file leaves the list", async () => {
    const rows = renderRows([file("a"), file("b"), file("c")])
    mocks.rename.mockImplementation(async () => {
      rows.drop("b")
      return file("b", { title: "ideas.txt", revision: 4 })
    })
    await choose("b.txt", "Rename")
    const field = await inDialog("textbox", "File name")
    await fireEvent.input(field, { target: { value: "ideas.txt" } })
    await fireEvent.click(await inDialog("button", "Rename"))
    await waitFor(() => expect(mocks.success).toHaveBeenCalledOnce())
    await waitFor(() => expect(rowMenu("ideas.txt")).toBeNull())
    await waitFor(() => expect(rowMenu("c.txt")).toHaveFocus())
  })

  it("keeps the typed name and says why a rename failed", async () => {
    mocks.rename.mockRejectedValue(new DittoHTTPError(409, "taken"))
    renderRows([file("notes")])
    await choose("notes.txt", "Rename")
    const field = await inDialog("textbox", "File name")
    await fireEvent.input(field, { target: { value: "ideas.txt" } })
    await fireEvent.click(await inDialog("button", "Rename"))

    expect(
      await screen.findByRole("alert", { hidden: true })
    ).toHaveTextContent(/path is already taken/)
    expect(field).toHaveValue("ideas.txt")
    expect(mocks.error).not.toHaveBeenCalled()
  })

  it("says only that the name is taken (DITTO-5345)", async () => {
    mocks.rename.mockRejectedValue(
      new DittoHTTPError(409, "taken", {
        cause: { code: "artifact_path_taken" },
      })
    )
    renderRows([file("notes")])
    await choose("notes.txt", "Rename")
    const field = await inDialog("textbox", "File name")
    await fireEvent.input(field, { target: { value: "ideas.txt" } })
    await fireEvent.click(await inDialog("button", "Rename"))

    expect(
      (await screen.findByRole("alert", { hidden: true })).textContent
    ).toBe(
      "A file with this name already exists. Choose another name and try again."
    )
  })

  describe("without a connection (DITTO-5306)", () => {
    // Offline, a mutation waits for the connection unless told otherwise.
    beforeEach(() => onlineManager.setOnline(false))
    afterEach(() => onlineManager.setOnline(true))

    it("says at once that a rename needs a connection", async () => {
      mocks.rename.mockRejectedValue(new TypeError("Failed to fetch"))
      renderRows([file("notes")])
      await choose("notes.txt", "Rename")
      const field = await inDialog("textbox", "File name")
      await fireEvent.input(field, { target: { value: "ideas.txt" } })
      await fireEvent.click(await inDialog("button", "Rename"))

      expect(
        await screen.findByRole("alert", { hidden: true })
      ).toHaveTextContent(
        "Couldn't rename the file. Check your connection and try again."
      )
      expect(field).toHaveValue("ideas.txt")
      expect(await inDialog("button", "Rename")).toBeEnabled()
    })

    it("says at once that a delete needs a connection and brings the row back", async () => {
      mocks.remove.mockRejectedValue(new TypeError("Failed to fetch"))
      renderRows([file("a"), file("b")])
      await choose("b.txt", "Delete")
      await inDialog("dialog", "Delete this file?")
      await fireEvent.click(await inDialog("button", "Delete"))

      await waitFor(() =>
        expect(mocks.error).toHaveBeenCalledWith(
          "Couldn't delete the file. Check your connection and try again."
        )
      )
      await waitFor(() => expect(rowMenu("b.txt")).toBeInTheDocument())
    })
  })

  it("deletes after confirming and moves focus to the next row", async () => {
    const rows = renderRows([file("a"), file("b"), file("c")])
    mocks.remove.mockImplementation(async () => rows.drop("b"))
    await choose("b.txt", "Delete")
    await inDialog("dialog", "Delete this file?")
    expect(mocks.remove).not.toHaveBeenCalled()
    await fireEvent.click(await inDialog("button", "Delete"))

    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledWith("File deleted")
    )
    expect(mocks.remove).toHaveBeenCalledExactlyOnceWith("main", "b", "")
    expect(rowMenu("b.txt")).toBeNull()
    await waitFor(() => expect(rowMenu("c.txt")).toHaveFocus())
  })

  it("brings the row back and says so when deleting fails", async () => {
    mocks.remove.mockRejectedValue(new DittoHTTPError(500, "nope"))
    renderRows([file("a"), file("b")])
    await choose("b.txt", "Delete")
    await inDialog("dialog", "Delete this file?")
    await fireEvent.click(await inDialog("button", "Delete"))

    await waitFor(() =>
      expect(mocks.error).toHaveBeenCalledWith("Failed to delete file")
    )
    await waitFor(() => expect(rowMenu("b.txt")).toBeInTheDocument())
  })

  it("moves a Space file to the Trash at the revision shown", async () => {
    mocks.graph.kgID = "app_1_owner"
    mocks.trash.mockResolvedValue({ id: "a", revision: 4 })
    renderRows([file("a", { kgId: "app_1_owner" })])
    await choose("a.txt", "Delete")
    await inDialog("dialog", "Move to Space Trash?")
    await fireEvent.click(await inDialog("button", "Move to trash"))

    await waitFor(() =>
      expect(mocks.trash).toHaveBeenCalledExactlyOnceWith(
        { kg: "app_1_owner", uid: "user-1" },
        { agentId: "main", id: "a", revision: 3 },
        "trash"
      )
    )
    expect(mocks.remove).not.toHaveBeenCalled()
  })

  const move = async (name: string, value: string) => {
    await choose(name, "Move to folder…")
    const field = await inDialog("textbox", "Folder and file name")
    expect(field).toHaveValue(name)
    await fireEvent.input(field, { target: { value } })
    await fireEvent.click(await inDialog("button", "Move file"))
  }

  describe("for a file that was deleted elsewhere (DITTO-5435)", () => {
    const GONE = "This file was deleted, or you no longer have access to it."
    const gone = () =>
      new DittoHTTPError(404, "gone", {
        cause: { code: "artifact_not_found" },
      })
    /** Three files, of which the server no longer has b. */
    const rowsWithoutB = (over: Partial<AgentArtifact> = {}) =>
      renderRows(["a", "b", "c"].map((id) => file(id, over))).drop("b")
    const expectRowGone = async () => {
      await waitFor(() => expect(rowMenu("b.txt")).toBeNull())
      expect(screen.queryByRole("dialog", { hidden: true })).toBeNull()
      await waitFor(() => expect(rowMenu("c.txt")).toHaveFocus())
    }

    it("deletes it without an error", async () => {
      rowsWithoutB()
      mocks.remove.mockRejectedValue(gone())
      await choose("b.txt", "Delete")
      await fireEvent.click(await inDialog("button", "Delete"))
      await waitFor(() =>
        expect(mocks.success).toHaveBeenCalledExactlyOnceWith("File deleted")
      )
      expect(mocks.error).not.toHaveBeenCalled()
      await expectRowGone()
    })

    it("doesn't claim that a Space file went to the Trash", async () => {
      mocks.graph.kgID = "app_1_owner"
      rowsWithoutB({ kgId: "app_1_owner" })
      mocks.trash.mockRejectedValue(gone())
      await choose("b.txt", "Delete")
      await fireEvent.click(await inDialog("button", "Move to trash"))
      await waitFor(() =>
        expect(mocks.info).toHaveBeenCalledExactlyOnceWith(GONE)
      )
      expect(mocks.success).not.toHaveBeenCalled()
      expect(mocks.error).not.toHaveBeenCalled()
      await expectRowGone()
    })

    it("says so when renaming it, and its row goes", async () => {
      rowsWithoutB()
      mocks.rename.mockRejectedValue(gone())
      await choose("b.txt", "Rename")
      const field = await inDialog("textbox", "File name")
      await fireEvent.input(field, { target: { value: "ideas.txt" } })
      await fireEvent.click(await inDialog("button", "Rename"))
      await expectRowGone()
      expect(mocks.error).toHaveBeenCalledExactlyOnceWith(GONE)
    })

    it("says so when moving it, and its row goes", async () => {
      rowsWithoutB()
      mocks.rename.mockRejectedValue(gone())
      await move("b.txt", "Other/b.txt")
      await expectRowGone()
      expect(mocks.error).toHaveBeenCalledExactlyOnceWith(GONE)
    })

    it.each([
      ["", GONE],
      [
        "app_2_owner",
        "This file was deleted, or you no longer have access to it or to the chosen Space.",
      ],
    ])("says so when copying it to %j, and its row goes", async (to, text) => {
      rowsWithoutB({ sizeBytes: 10 })
      mocks.copy.mockRejectedValue(gone())
      await choose("b.txt", "Make a copy…")
      const space = await screen.findByRole("combobox", { hidden: true })
      await fireEvent.change(space, { target: { value: to } })
      await fireEvent.click(await inDialog("button", "Create copy"))
      await expectRowGone()
      expect(mocks.error).toHaveBeenCalledExactlyOnceWith(text)
    })

    it("still reports a 404 that isn't about the file", async () => {
      renderRows([file("a"), file("b")])
      mocks.remove.mockRejectedValue(new DittoHTTPError(404, "no route"))
      await choose("b.txt", "Delete")
      await fireEvent.click(await inDialog("button", "Delete"))
      await waitFor(() =>
        expect(mocks.error).toHaveBeenCalledWith("Failed to delete file")
      )
      await waitFor(() => expect(rowMenu("b.txt")).toBeInTheDocument())
    })
  })

  it("lists a moved file under its new name and keeps focus on its row", async () => {
    const rows = renderRows([file("a"), file("b")])
    mocks.rename.mockImplementation(async (input) => {
      const next = file("a", { title: input.title, path: input.path })
      rows.update(next)
      return next
    })
    await move("a.txt", "Other/renamed.txt")

    await waitFor(() => expect(rowMenu("renamed.txt")).toHaveFocus())
    expect(mocks.rename).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        path: "Other/renamed.txt.md",
        title: "renamed.txt",
      }),
      "user-1"
    )
    expect(mocks.success).toHaveBeenCalledExactlyOnceWith("File moved")
  })

  it("says renamed when the folder stays the same", async () => {
    mocks.rename.mockImplementation(async () => file("a"))
    renderRows([file("a")])
    await move("a.txt", "renamed.txt")
    await waitFor(() =>
      expect(mocks.success).toHaveBeenCalledExactlyOnceWith("File renamed")
    )
  })

  it("moves focus to the next row when a moved file leaves the list", async () => {
    const rows = renderRows([file("a"), file("b"), file("c")])
    mocks.rename.mockImplementation(async () => {
      rows.drop("b")
      return file("b", { path: "Other/b.txt.md" })
    })
    await move("b.txt", "Other/b.txt")
    await waitFor(() => expect(rowMenu("b.txt")).toBeNull())
    await waitFor(() => expect(rowMenu("c.txt")).toHaveFocus())
  })
})
