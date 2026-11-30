import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import FileRowMenu from "./FileRowMenu"

const mocks = vi.hoisted(() => ({
  canAdminister: false,
  download: vi.fn(),
  downloading: vi.fn(() => false),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    canAdminister: mocks.canAdminister,
    canWrite: mocks.canAdminister,
  }),
}))

vi.mock("@/components/files/FilesDirectory", () => ({
  useFilesDirectory: () => ({
    fileDownload: {
      download: mocks.download,
      downloading: mocks.downloading,
      downloadingId: () => null,
    },
  }),
}))

vi.mock("@/components/artifacts/ArtifactDetailsDialog", () => ({
  ArtifactDetailsDialog: () => null,
}))

const audioArtifact = {
  id: "art-audio-row-1",
  agentId: "main",
  title: "Lecture 1",
  path: "course/lecture-1.mp3",
  artifactType: "attachment",
  fileType: "mp3",
  contentType: "audio/mpeg",
  downloadURL: "https://storage.example.test/raw-presigned.mp3",
  fileURL: "https://storage.example.test/raw-file.mp3",
  createdAt: "2026-08-01T12:00:00Z",
  updatedAt: "2026-08-02T12:00:00Z",
} as AgentArtifact

async function openRowMenu() {
  const trigger = screen.getByRole("button", {
    name: /file actions for lecture 1/i,
  })
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  await waitFor(() =>
    expect(screen.getByRole("menuitem", { name: /^open$/i })).toBeVisible()
  )
}

describe("FileRowMenu audio download gating (DITTO-3138)", () => {
  beforeEach(() => {
    mocks.canAdminister = false
    mocks.download.mockReset()
    mocks.downloading.mockReturnValue(false)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it("hides Download for non-admin Space viewers on audio artifacts", async () => {
    mocks.canAdminister = false
    render(() => <FileRowMenu artifact={audioArtifact} onOpen={vi.fn()} />)

    await openRowMenu()

    expect(screen.queryByRole("menuitem", { name: /download/i })).toBeNull()
  })

  it("uses the authenticated download flow for owners and admins on audio artifacts without opening raw URLs", async () => {
    mocks.canAdminister = true
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    render(() => <FileRowMenu artifact={audioArtifact} onOpen={vi.fn()} />)

    await openRowMenu()

    const downloadItem = screen.getByRole("menuitem", { name: /download/i })
    await fireEvent.pointerDown(downloadItem, {
      pointerType: "mouse",
      button: 0,
    })
    await fireEvent.pointerUp(downloadItem, { pointerType: "mouse", button: 0 })
    await fireEvent.click(downloadItem)

    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(audioArtifact)
    expect(openSpy).not.toHaveBeenCalled()
  })
})
