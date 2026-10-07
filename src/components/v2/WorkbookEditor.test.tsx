/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { IDBFactory } from "fake-indexeddb"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import WorkbookEditor from "./WorkbookEditor"

const mocks = vi.hoisted(() => ({
  upload: vi.fn(),
  update: vi.fn(),
  create: vi.fn(),
  request: vi.fn(),
  graph: vi.fn<() => { ready: boolean; canWrite: boolean; kgID: string }>(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "qa-user" }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => mocks.graph,
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useCreateAgentArtifact: () => ({
    isPending: false,
    mutateAsync: mocks.create,
  }),
  useUpdateAgentArtifactContent: () => ({
    isPending: false,
    mutateAsync: mocks.update,
  }),
}))
vi.mock("@/api/userContent", () => ({ uploadFile: mocks.upload }))
vi.mock("@/api/documentAssistant", () => ({
  requestDocumentAssistant: mocks.request,
}))
vi.mock("@tanstack/solid-query", () => ({
  createMutation: (
    options: () => { mutationFn: (input: unknown) => unknown }
  ) => ({
    isPending: false,
    mutateAsync: (input: unknown) => options().mutationFn(input),
  }),
}))
function mount(canSave = true) {
  render(() => (
    <WorkbookEditor
      onBack={() => {}}
      artifactId="qa-workbook"
      artifactRevision={3}
      canSave={canSave}
    />
  ))
  return screen.getByRole("button", { name: "Save workbook to Library" })
}
describe("Workbook editor persistence and permissions", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.stubGlobal("indexedDB", new IDBFactory())
    mocks.graph.mockReturnValue({ ready: true, canWrite: true, kgID: "" })
    mocks.upload.mockResolvedValue({
      fileURL: "https://example.com/qa.xlsx",
      fileID: "qa-file",
    })
    mocks.update.mockResolvedValue({ revision: 4 })
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
  })
  it("blocks Library writes for a read-only file", async () => {
    const save = mount(false)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Download Excel workbook" })
      ).toBeEnabled()
    )
    expect(save).toBeDisabled()
    await fireEvent.click(save)
    expect(mocks.upload).not.toHaveBeenCalled()
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it("keeps upload failures retryable without writing the Library entry", async () => {
    mocks.upload.mockRejectedValueOnce(new Error("QA disconnected"))
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(save)
    await waitFor(() =>
      expect(screen.getByText("QA disconnected")).toBeVisible()
    )
    expect(mocks.update).not.toHaveBeenCalled()
    expect(save).toBeEnabled()
    await fireEvent.click(save)
    await waitFor(() => expect(mocks.update).toHaveBeenCalledTimes(1))
    expect(mocks.update).toHaveBeenCalledWith(
      expect.objectContaining({ artifactId: "qa-workbook", baseRevision: 3 })
    )
  })
  it("does not write after access is revoked during an upload", async () => {
    const [graph, setGraph] = createSignal({
      ready: true,
      canWrite: true,
      kgID: "",
    })
    mocks.graph.mockImplementation(graph)
    let finish!: (value: { fileURL: string; fileID: string }) => void
    mocks.upload.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(save)
    await waitFor(() => expect(mocks.upload).toHaveBeenCalledTimes(1))
    setGraph({ ready: true, canWrite: false, kgID: "" })
    finish({ fileURL: "https://example.com/qa.xlsx", fileID: "qa-file" })
    await waitFor(() =>
      expect(screen.getByText(/write access changed/i)).toBeVisible()
    )
    expect(mocks.update).not.toHaveBeenCalled()
  })
  it("does not offer AI editing for a read-only file", async () => {
    mount(false)
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Download Excel workbook" })
      ).toBeEnabled()
    )
    expect(
      screen.getByRole("button", { name: "Edit with Ditto" })
    ).toBeDisabled()
  })
  it("rejects AI results after cells changed during the request", async () => {
    let finish!: (value: string) => void
    mocks.request.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      screen.getByRole("button", { name: "Edit with Ditto" })
    )
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: "Set A1 to 99" } }
    )
    await fireEvent.click(
      screen.getByRole("button", { name: "Send editing request" })
    )
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    const input = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
      hidden: true,
    })
    await fireEvent.input(input, { target: { value: "7" } })
    await fireEvent.keyDown(input, { key: "Enter" })
    finish(
      JSON.stringify({
        type: "proposal",
        title: "QA",
        message: "Change A1",
        edits: [{ sheet: "Sheet1", address: "A1", value: 99 }],
      })
    )
    await waitFor(() =>
      expect(
        screen.getAllByText(/workbook changed while Ditto was working/i).length
      ).toBeGreaterThan(0)
    )
    expect(screen.queryByRole("button", { name: "Apply changes" })).toBeNull()
  })
  it("keeps cells after a failed Library save and component reopen", async () => {
    mocks.update.mockRejectedValueOnce(new Error("QA save failed"))
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    const input = screen.getByRole("textbox", {
      name: "Selected cell value or formula",
    })
    await fireEvent.input(input, { target: { value: "42" } })
    await fireEvent.keyDown(input, { key: "Enter" })
    await waitFor(() => expect(screen.getByText("Saved locally")).toBeVisible())
    await fireEvent.click(save)
    await waitFor(() =>
      expect(screen.getByText("QA save failed")).toBeVisible()
    )
    cleanup()
    const nextSave = mount()
    await waitFor(() => expect(nextSave).toBeEnabled())
    expect(screen.getByRole("button", { name: "A1: 42" })).toBeVisible()
  })
  it("prevents new AI requests when write access is revoked", async () => {
    const [graph, setGraph] = createSignal({
      ready: true,
      canWrite: true,
      kgID: "",
    })
    mocks.graph.mockImplementation(graph)
    const save = mount()
    await waitFor(() => expect(save).toBeEnabled())
    await fireEvent.click(
      screen.getByRole("button", { name: "Edit with Ditto" })
    )
    await fireEvent.input(
      screen.getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: "Set A1 to 99" } }
    )
    expect(
      screen.getByRole("button", { name: "Send editing request" })
    ).toBeEnabled()
    setGraph({ ready: true, canWrite: false, kgID: "" })
    await waitFor(() =>
      expect(
        screen.queryByRole("dialog", { name: "Edit with Ditto" })
      ).toBeNull()
    )
    expect(
      screen.getByRole("button", { name: "Edit with Ditto" })
    ).toBeDisabled()
    expect(mocks.request).not.toHaveBeenCalled()
  })
})
