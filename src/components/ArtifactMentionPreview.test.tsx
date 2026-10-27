import { fireEvent, render, screen } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
const state = vi.hoisted(() => ({
  query: {} as Record<string, unknown>,
  open: vi.fn(),
}))
vi.mock("@/hooks/useAgentArtifacts", () => ({
  useAgentArtifactPreview: () => state.query,
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "agent-test" }),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: state.open }),
}))
import { ArtifactMentionPreview } from "./ArtifactMentionPreview"
const image = {
  artifact: {
    originalFilename: "diagram.png",
    contentType: "image/png",
    fileType: "png",
    previewURL: "https://example.com/image.png",
  },
}
describe("ArtifactMentionPreview", () => {
  beforeEach(() => {
    state.query = { isSuccess: true, data: image }
    state.open.mockClear()
  })
  it("shows an image and opens the attachment in its agent", () => {
    render(() => <ArtifactMentionPreview id="file-id" />)
    expect(screen.getByRole("img", { name: "diagram.png" })).toHaveAttribute(
      "src",
      "https://example.com/image.png"
    )
    fireEvent.click(
      screen.getByRole("button", { name: "Open attachment: diagram.png" })
    )
    expect(state.open).toHaveBeenCalledWith("file-id", "agent-test")
  })
  it("uses parsed attachment metadata for uploaded images", () => {
    state.query = {
      isSuccess: true,
      data: {
        artifact: {
          title: "Upload",
          path: "upload",
          fileType: "",
          contentType: "application/octet-stream",
        },
        attachment: {
          contentType: "image/jpeg",
          fileType: "jpeg",
          previewURL: "https://example.com/upload.jpg",
        },
      },
    }
    render(() => <ArtifactMentionPreview id="file-id" />)
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "https://example.com/upload.jpg"
    )
  })
  it.each([
    ["application/octet-stream", "file"],
    ["image", "jpeg"],
  ])(
    "shows a compact pasted-image thumbnail for %s / %s metadata",
    (contentType, fileType) => {
      state.query = {
        isSuccess: true,
        data: {
          artifact: {
            title: "pasted-image-20260905-012627-523697.png",
            path: "messages/dfda0847-c34/input-1/pasted-image-20260905-012627-523697.png",
            contentType,
            fileType,
            downloadURL: "https://example.com/pasted.png",
          },
        },
      }
      render(() => <ArtifactMentionPreview id="file-id" showFile />)
      const thumbnail = screen.getByRole("img")
      expect(thumbnail).toHaveAttribute("src", "https://example.com/pasted.png")
      expect(thumbnail).toHaveAttribute("width", "44")
      expect(thumbnail).toHaveAttribute("height", "44")
    }
  )
  it("uses the browser URL when the durable file reference is not renderable", () => {
    state.query = {
      isSuccess: true,
      data: {
        artifact: {
          ...image.artifact,
          previewURL: "",
          fileURL: "hippius://bucket/image.png",
          downloadURL: "https://example.com/image.png",
        },
      },
    }
    render(() => <ArtifactMentionPreview id="file-id" showFile />)
    expect(screen.getByRole("img")).toHaveAttribute(
      "src",
      "https://example.com/image.png"
    )
  })
  it("does not read pending query data or suspend the composer", () => {
    state.query = {
      isSuccess: false,
      get data() {
        throw new Error("must not suspend")
      },
    }
    render(() => (
      <ArtifactMentionPreview id="file-id" label="Plan.md" showFile />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Open attachment: Plan.md" })
    )
    expect(state.open).toHaveBeenCalledWith("file-id", "agent-test")
  })
  it("keeps the file openable if its image fails", () => {
    render(() => <ArtifactMentionPreview id="file-id" />)
    fireEvent.error(screen.getByRole("img"))
    flush()
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open attachment: diagram.png" })
    ).toBeInTheDocument()
    expect(screen.getByText(/Preview unavailable/)).toBeInTheDocument()
  })
  it("does not treat document download URLs as images", () => {
    state.query = {
      isSuccess: true,
      data: {
        artifact: {
          title: "Plan.pdf",
          fileType: "pdf",
          contentType: "application/pdf",
          fileURL: "https://example.com/plan.pdf",
        },
      },
    }
    render(() => <ArtifactMentionPreview id="file-id" showFile />)
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open attachment: Plan.pdf" })
    ).toBeInTheDocument()
  })
})

it("shows only the clickable thumbnail in message history, retaining its accessible title", () => {
  state.query = { isSuccess: true, data: image }
  const { container } = render(() => (
    <ArtifactMentionPreview id="file-id" thumbnailOnly />
  ))
  const button = screen.getByRole("button", {
    name: "Open attachment: diagram.png",
  })
  expect(button.textContent).toBe("")
  expect(screen.getByRole("img")).toBeInTheDocument()
  fireEvent.click(button)
  expect(state.open).toHaveBeenCalledWith("file-id", "agent-test")
  expect(container.querySelector("span.truncate")).toBeNull()
})
