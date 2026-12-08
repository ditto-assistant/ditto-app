import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"

const recoveryMocks = vi.hoisted(() => ({
  fetchAgentArtifactContent: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", () => ({
  fetchAgentArtifactContent: recoveryMocks.fetchAgentArtifactContent,
  readAgentArtifact: vi.fn(),
}))

import { RecoverableArtifactImagePreview } from "./RecoverableArtifactImagePreview"

const makeArtifact = (
  overrides: Partial<AgentArtifact> = {}
): AgentArtifact => ({
  id: "art-1",
  userId: "user-1",
  agentId: "main",
  path: "images/photo.png",
  title: "Photo",
  artifactType: "image_generation",
  fileType: "png",
  contentType: "image/png",
  content: "",
  storageKey: "",
  fileID: "",
  originalFilename: "photo.png",
  sourcePairID: "",
  messageRole: "",
  sizeBytes: 1234,
  totalLines: 0,
  editable: false,
  revision: 1,
  createdAt: "2026-12-01T00:00:00Z",
  updatedAt: "2026-12-01T00:00:00Z",
  fileURL: "",
  previewURL: "https://storage.example.com/expired-preview.png",
  downloadURL: "https://storage.example.com/fallback-download.png",
  ...overrides,
})

afterEach(() => {
  cleanup()
  recoveryMocks.fetchAgentArtifactContent.mockReset()
  vi.restoreAllMocks()
})

describe("RecoverableArtifactImagePreview", () => {
  it("steps through fallback candidate URLs then recovers via authenticated content", async () => {
    const onOpenImage = vi.fn()
    recoveryMocks.fetchAgentArtifactContent.mockResolvedValue({
      blob: async () => new Blob(["png-bytes"], { type: "image/png" }),
    })
    const createURL = vi
      .spyOn(URL, "createObjectURL")
      .mockReturnValue("blob:recovered-preview")
    const revokeURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})

    render(() => (
      <RecoverableArtifactImagePreview
        artifact={makeArtifact()}
        kg="main"
        onOpenImage={onOpenImage}
      />
    ))

    const img = () => screen.getByRole("img") as HTMLImageElement
    expect(img().getAttribute("src")).toBe(
      "https://storage.example.com/expired-preview.png"
    )

    // First error steps to distinct downloadURL.
    fireEvent.error(img())
    await waitFor(() =>
      expect(img().getAttribute("src")).toBe(
        "https://storage.example.com/fallback-download.png"
      )
    )

    // Second error triggers authenticated /content blob recovery.
    fireEvent.error(img())
    await waitFor(() =>
      expect(img().getAttribute("src")).toBe("blob:recovered-preview")
    )
    expect(createURL).toHaveBeenCalledTimes(1)

    fireEvent.click(screen.getByRole("button", { name: "Open image viewer" }))
    expect(onOpenImage).toHaveBeenCalledWith("blob:recovered-preview")

    cleanup()
    expect(revokeURL).toHaveBeenCalledWith("blob:recovered-preview")
  })

  it("shows a retryable unavailable fallback when every recovery source fails", async () => {
    recoveryMocks.fetchAgentArtifactContent.mockRejectedValue(
      new Error("HTTP 404")
    )

    render(() => (
      <RecoverableArtifactImagePreview
        artifact={makeArtifact({ downloadURL: "" })}
        kg="main"
        onOpenImage={vi.fn()}
      />
    ))

    fireEvent.error(screen.getByRole("img"))
    await screen.findByTestId("artifact-image-preview-unavailable")
    expect(screen.queryByRole("img")).toBeNull()
    expect(screen.getByRole("button", { name: "Retry preview" })).toBeTruthy()
  })

  it("ignores stale recovery from a previous artifact after switching files", async () => {
    let resolveSlow!: (value: { blob: () => Promise<Blob> }) => void
    const slowPromise = new Promise<{ blob: () => Promise<Blob> }>(
      (resolve) => {
        resolveSlow = resolve
      }
    )
    recoveryMocks.fetchAgentArtifactContent.mockReturnValueOnce(slowPromise)
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:stale-file-a")
    const revokeURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})

    const [current, setCurrent] = createSignal(
      makeArtifact({
        id: "art-a",
        title: "File A",
        previewURL: "https://storage.example.com/a-broken.png",
        downloadURL: "",
      })
    )

    render(() => (
      <RecoverableArtifactImagePreview
        artifact={current()}
        kg="main"
        onOpenImage={vi.fn()}
      />
    ))

    fireEvent.error(screen.getByRole("img"))

    // Switch to File B before File A's authenticated recovery resolves.
    setCurrent(
      makeArtifact({
        id: "art-b",
        title: "File B",
        previewURL: "https://storage.example.com/b-healthy.png",
        downloadURL: "",
      })
    )

    await waitFor(() =>
      expect(screen.getByRole("img").getAttribute("src")).toBe(
        "https://storage.example.com/b-healthy.png"
      )
    )

    resolveSlow({
      blob: async () => new Blob(["file-a-bytes"], { type: "image/png" }),
    })
    await Promise.resolve()
    await Promise.resolve()

    expect(screen.getByRole("img").getAttribute("src")).toBe(
      "https://storage.example.com/b-healthy.png"
    )
    expect(revokeURL).not.toHaveBeenCalledWith("blob:file-b")
  })
})
