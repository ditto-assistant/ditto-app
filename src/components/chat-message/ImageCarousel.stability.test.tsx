import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FLAG_ANDROID_RENDERING_STABILITY } from "@/api/features"
import type { ContentV2 } from "@/api/getMemories"
import { setTestFlags } from "@/test/featureFlags"

vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

const apiMocks = vi.hoisted(() => ({
  fetchAgentArtifactContent: vi.fn(),
  readAgentArtifact: vi.fn(),
}))

vi.mock("@/api/agentArtifacts", () => ({
  fetchAgentArtifactContent: apiMocks.fetchAgentArtifactContent,
  readAgentArtifact: apiMocks.readAgentArtifact,
}))

import { ImageCarousel } from "./ImageCarousel"

beforeEach(() => {
  setTestFlags({})
})

afterEach(() => {
  cleanup()
  setTestFlags({})
  apiMocks.fetchAgentArtifactContent.mockReset()
  apiMocks.readAgentArtifact.mockReset()
})

describe("ImageCarousel Android rendering stability", () => {
  it("ignores scroll events while container width is 0 and recovers broken slide previews", async () => {
    setTestFlags({ [FLAG_ANDROID_RENDERING_STABILITY]: true })
    apiMocks.readAgentArtifact.mockResolvedValue({
      artifact: { previewURL: "https://storage.example.com/slide-1-fresh.png" },
    })

    const images: ContentV2[] = [
      {
        type: "image",
        content: "https://storage.example.com/slide-1-expired.png",
        artifactId: "art-slide-1",
      },
      {
        type: "image",
        content: "https://storage.example.com/slide-2.png",
      },
    ]

    const { container } = render(() => (
      <ImageCarousel
        images={images}
        keyPrefix="out"
        kgID="main"
        agentId="main"
        onImageClick={vi.fn()}
      />
    ))

    const frame = container.querySelector<HTMLElement>(
      "[data-chat-image-frame]"
    )!
    Object.defineProperty(frame, "offsetWidth", {
      configurable: true,
      value: 0,
    })
    Object.defineProperty(frame, "scrollLeft", {
      configurable: true,
      value: 0,
    })
    fireEvent.scroll(frame)
    expect(screen.getByText("1 / 2")).toBeTruthy()

    const firstImg = screen.getAllByRole("img")[0]!
    fireEvent.error(firstImg)

    await waitFor(() =>
      expect(screen.getAllByRole("img")[0]?.getAttribute("src")).toBe(
        "https://storage.example.com/slide-1-fresh.png"
      )
    )
  })
})
