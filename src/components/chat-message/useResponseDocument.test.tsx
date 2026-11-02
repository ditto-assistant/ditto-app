import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  responseDocumentInput,
  type ResponseDocumentSource,
  responseDocumentTitle,
  useResponseDocument,
} from "./useResponseDocument"

const mocks = vi.hoisted(() => ({
  uid: vi.fn(() => "reader-a"),
  graph: vi.fn(() => ({ ready: true, canWrite: true, kgID: "app_team_owner" })),
  create: vi.fn(),
  view: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: mocks.uid() }) }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => mocks.graph,
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useCreateAgentArtifact: () => ({ mutate: mocks.create }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: mocks.view }),
}))

const source: ResponseDocumentSource = {
  pairID: "saved-pair-123",
  kgID: "app_team_owner",
  markdown: "# Research summary\n\nThe actual **answer**.\n\n- A useful point",
}
const artifact = { id: "file-1", agentId: "main" }

function Harness(props: { source?: ResponseDocumentSource }) {
  const document = useResponseDocument(() => props.source ?? source)
  return (
    <>
      <button
        disabled={!document.canSave() || document.pending()}
        onClick={() => void document.save()}
      >
        Save
      </button>
      <button disabled={!document.saved()} onClick={document.open}>
        Open
      </button>
      <p>
        {document.pending()
          ? "Saving"
          : document.saved()
            ? "Saved"
            : document.error()
              ? "Save failed"
              : "Ready"}
      </p>
    </>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.uid.mockReturnValue("reader-a")
  mocks.graph.mockReturnValue({
    ready: true,
    canWrite: true,
    kgID: "app_team_owner",
  })
  mocks.create.mockResolvedValue(artifact)
})
afterEach(cleanup)

describe("response documents", () => {
  it("creates unique Markdown documents with only the response and truthful pair/graph metadata", async () => {
    render(() => <Harness />)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    flush()
    await screen.findByText("Saved")
    const input = mocks.create.mock.calls[0][0]
    expect(input).toMatchObject({
      agentId: "main",
      kg: source.kgID,
      content: source.markdown,
      title: "Research summary",
      artifactType: "markdown",
      fileType: "md",
      contentType: "text/markdown",
      metadata: {
        origin: "chat-response",
        originPairID: source.pairID,
        sourceKgID: source.kgID,
      },
    })
    expect(input.path).toMatch(/^response-[0-9a-f-]+\.md$/)
    expect(input).not.toHaveProperty("conversationId")
    expect(input).not.toHaveProperty("sourcePairID")
    fireEvent.click(screen.getByRole("button", { name: "Open" }))
    flush()
    expect(mocks.view).toHaveBeenCalledWith("file-1", "main")
  })

  it("keeps the empty-string main graph explicit", () => {
    const input = responseDocumentInput(
      { ...source, kgID: "", markdown: source.markdown! },
      "unique-one"
    )
    expect(input.kg).toBe("")
    expect(input.metadata?.sourceKgID).toBe("")
    expect(input.path).not.toBe(
      responseDocumentInput(
        { ...source, kgID: "", markdown: source.markdown! },
        "unique-two"
      ).path
    )
  })

  it.each([
    { ...source, markdown: "" },
    { ...source, isOptimistic: true },
    { ...source, pairID: "pending-123" },
    { ...source, pairID: "remote-turn-123" },
    { ...source, pairID: "local-card-123" },
    { ...source, kgID: undefined },
    { ...source, kgID: "another-graph" },
  ])(
    "does not save absent, pending, unsaved, or mismatched source %#",
    (current) => {
      render(() => <Harness source={current} />)
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
      fireEvent.click(screen.getByRole("button", { name: "Save" }))
      flush()
      expect(mocks.create).not.toHaveBeenCalled()
    }
  )

  it.each([
    { ready: false, canWrite: true },
    { ready: true, canWrite: false },
  ])(
    "does not offer a save into an unresolved or read-only graph %#",
    (state) => {
      mocks.graph.mockReturnValue({ ...state, kgID: source.kgID! })
      render(() => <Harness />)
      expect(screen.getByRole("button", { name: "Save" })).toBeDisabled()
    }
  )

  it("blocks repeat saves while pending and after success", async () => {
    let finish!: (value: typeof artifact) => void
    mocks.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    render(() => <Harness />)
    const save = screen.getByRole("button", { name: "Save" })
    fireEvent.click(save)
    flush()
    fireEvent.click(save)
    flush()
    expect(mocks.create).toHaveBeenCalledOnce()
    expect(save).toBeDisabled()
    finish(artifact)
    await screen.findByText("Saved")
    fireEvent.click(save)
    flush()
    expect(mocks.create).toHaveBeenCalledOnce()
  })

  it("does not open or acknowledge a save in another account or graph", async () => {
    let finish!: (value: typeof artifact) => void
    mocks.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    render(() => <Harness />)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    flush()
    mocks.uid.mockReturnValue("reader-b")
    mocks.graph.mockReturnValue({
      ready: true,
      canWrite: true,
      kgID: "another-graph",
    })
    finish(artifact)
    await waitFor(() =>
      expect(screen.queryByText("Saving")).not.toBeInTheDocument()
    )
    expect(screen.queryByText("Saved")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Open" }))
    flush()
    expect(mocks.view).not.toHaveBeenCalled()
    expect(mocks.create.mock.calls[0][0].kg).toBe(source.kgID)
  })

  it("retains the same source on a failed save and supports retry", async () => {
    mocks.create.mockRejectedValueOnce(new Error("offline"))
    render(() => <Harness />)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    flush()
    await screen.findByText("Save failed")
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    flush()
    await screen.findByText("Saved")
    expect(mocks.create).toHaveBeenCalledTimes(2)
    expect(mocks.create.mock.calls[0][0].path).not.toBe(
      mocks.create.mock.calls[1][0].path
    )
  })

  it("keeps the dispatched response body when later props change", async () => {
    let finish!: (value: typeof artifact) => void
    mocks.create.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const [current, setCurrent] = createSignal(source)
    render(() => <Harness source={current()} />)
    fireEvent.click(screen.getByRole("button", { name: "Save" }))
    flush()
    setCurrent({
      ...source,
      markdown: "different response",
      pairID: "another-pair",
    })
    flush()
    finish(artifact)
    await waitFor(() =>
      expect(screen.queryByText("Saving")).not.toBeInTheDocument()
    )
    expect(mocks.create.mock.calls[0][0].content).toBe(source.markdown)
    expect(screen.queryByText("Saved")).not.toBeInTheDocument()
  })

  it("derives a useful plain title and never claims a temporary pair as durable origin", () => {
    expect(
      responseDocumentTitle(
        "# **Plan** for [Ditto](https://example.com)\n\nBody"
      )
    ).toBe("Plan for Ditto")
    expect(responseDocumentTitle("\n\n")).toBe("Saved response")
    const input = responseDocumentInput(
      {
        ...source,
        markdown: source.markdown!,
        kgID: source.kgID!,
        pairID: "pending-1",
      },
      "id"
    )
    expect(input.metadata).not.toHaveProperty("originPairID")
  })
})
