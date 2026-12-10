import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ContentV2 } from "@/api/getMemories"

const apiMocks = vi.hoisted(() => ({
  fetchAgentArtifactContent: vi.fn(),
  readAgentArtifact: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", () => ({
  fetchAgentArtifactContent: apiMocks.fetchAgentArtifactContent,
  readAgentArtifact: apiMocks.readAgentArtifact,
}))

import { ChatImageSlot } from "./ChatImageSlot"

afterEach(() => {
  cleanup()
  apiMocks.fetchAgentArtifactContent.mockReset()
  apiMocks.readAgentArtifact.mockReset()
  vi.restoreAllMocks()
})

describe("ChatImageSlot", () => {
  it("recovers an expired artifact-backed chat image URL and opens with the fresh URL", async () => {
    apiMocks.readAgentArtifact.mockResolvedValue({
      artifact: { previewURL: "https://storage.example.com/fresh.png" },
    })
    const onImageClick = vi.fn()
    const image: ContentV2 = {
      type: "image",
      content: "https://storage.example.com/expired.png",
      artifactId: "art-chat-1",
      alt: "Chart",
    }

    render(() => (
      <ChatImageSlot
        image={image}
        alt="Chart"
        kgID="main"
        agentId="main"
        onImageClick={onImageClick}
      />
    ))

    fireEvent.error(screen.getByRole("img"))

    await waitFor(() =>
      expect(screen.getByRole("img").getAttribute("src")).toBe(
        "https://storage.example.com/fresh.png"
      )
    )

    fireEvent.click(screen.getByRole("img"))
    expect(onImageClick).toHaveBeenCalledWith({
      ...image,
      content: "https://storage.example.com/fresh.png",
    })
  })

  it("renders a clickable unavailable fallback when a non-artifact image breaks", async () => {
    const onImageClick = vi.fn()
    const image: ContentV2 = {
      type: "image",
      content: "https://storage.example.com/dead.png",
    }

    render(() => (
      <ChatImageSlot
        image={image}
        alt="Broken photo"
        onImageClick={onImageClick}
      />
    ))

    fireEvent.error(screen.getByRole("img"))
    const fallback = await screen.findByTestId("chat-image-unavailable")
    expect(screen.queryByRole("img")).toBeNull()

    fireEvent.click(fallback)
    expect(onImageClick).toHaveBeenCalledWith(image)
  })

  it("resets error state when the slot receives a new image URL", async () => {
    const [image, setImage] = createSignal<ContentV2>({
      type: "image",
      content: "https://storage.example.com/broken-1.png",
    })

    render(() => (
      <ChatImageSlot image={image()} alt="Slot" onImageClick={vi.fn()} />
    ))

    fireEvent.error(screen.getByRole("img"))
    await screen.findByTestId("chat-image-unavailable")

    setImage({
      type: "image",
      content: "https://storage.example.com/working-2.png",
    })
    await waitFor(() =>
      expect(screen.getByRole("img").getAttribute("src")).toBe(
        "https://storage.example.com/working-2.png"
      )
    )
  })

  it("revokes the recovered blob URL immediately if decoding the blob image fails", async () => {
    apiMocks.readAgentArtifact.mockRejectedValueOnce(new Error("gone"))
    apiMocks.fetchAgentArtifactContent.mockResolvedValueOnce({
      blob: async () => new Blob(["corrupt-png"], { type: "image/png" }),
    })
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:bad-chat-image")
    const revokeURL = vi
      .spyOn(URL, "revokeObjectURL")
      .mockImplementation(() => {})

    render(() => (
      <ChatImageSlot
        image={{
          type: "image",
          content: "https://storage.example.com/expired.png",
          artifactId: "art-corrupt",
        }}
        alt="Corrupt"
        agentId="main"
        onImageClick={vi.fn()}
      />
    ))

    fireEvent.error(screen.getByRole("img"))

    await waitFor(() =>
      expect(screen.getByRole("img").getAttribute("src")).toBe(
        "blob:bad-chat-image"
      )
    )

    fireEvent.error(screen.getByRole("img"))
    await screen.findByTestId("chat-image-unavailable")
    expect(revokeURL).toHaveBeenCalledWith("blob:bad-chat-image")
  })

  it("keeps the image keyboard-activatable via button semantics and clickable while recovery is pending", async () => {
    apiMocks.readAgentArtifact.mockReturnValueOnce(new Promise(() => {}))
    const onImageClick = vi.fn()
    const image: ContentV2 = {
      type: "image",
      content: "https://storage.example.com/slow.png",
      artifactId: "art-slow",
    }

    render(() => (
      <ChatImageSlot
        image={image}
        alt="Slow chart"
        agentId="main"
        onImageClick={onImageClick}
      />
    ))

    const readyButton = screen.getByRole("button", { name: "Slow chart" })
    fireEvent.click(readyButton)
    expect(onImageClick).toHaveBeenCalledWith(image)

    fireEvent.error(screen.getByRole("img"))
    const recoveringButton = await screen.findByTestId("chat-image-recovering")
    fireEvent.click(recoveringButton)
    expect(onImageClick).toHaveBeenCalledTimes(2)
  })

  it("skips artifact recovery and shows clickable fallback when owning agentId is unknown", async () => {
    const onImageClick = vi.fn()
    const image: ContentV2 = {
      type: "image",
      content: "https://storage.example.com/expired-unscoped.png",
      artifactId: "art-unscoped",
    }

    render(() => (
      <ChatImageSlot
        image={image}
        alt="Unscoped chart"
        onImageClick={onImageClick}
      />
    ))

    fireEvent.error(screen.getByRole("img"))
    const fallback = await screen.findByTestId("chat-image-unavailable")
    expect(apiMocks.readAgentArtifact).not.toHaveBeenCalled()
    expect(apiMocks.fetchAgentArtifactContent).not.toHaveBeenCalled()

    fireEvent.click(fallback)
    expect(onImageClick).toHaveBeenCalledWith(image)
  })
})
