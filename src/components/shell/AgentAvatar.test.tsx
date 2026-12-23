import { render } from "@solidjs/testing-library"
import { flush } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { ChatAgent } from "@/api/chatAgents"
import AgentAvatar from "./AgentAvatar"

vi.mock("@/components/connectors/ConnectorLogo", () => ({
  default: () => null,
}))

const agent = (extra: Partial<ChatAgent>): ChatAgent => ({
  id: "a",
  kind: "chat",
  name: "a",
  mainThreadId: "a-main",
  kgId: "",
  status: "active",
  pinned: false,
  threadCount: 1,
  lastActivityAt: null,
  metadata: {},
  connections: [],
  ...extra,
})

describe("AgentAvatar", () => {
  afterEach(() => vi.unstubAllGlobals())

  it("pauses a working connector mark while it is off screen", () => {
    let report: (entries: { isIntersecting: boolean }[]) => void = () => {}
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(callback: typeof report) {
          report = callback
        }
        observe() {}
        disconnect() {}
      }
    )
    const { container } = render(() => (
      <AgentAvatar
        agent={agent({ id: "ext", metadata: { logoKey: "claude-code" } })}
        size={40}
        working
      />
    ))
    const root = container.querySelector(".agent-avatar")!
    expect(root.getAttribute("data-motion")).toBe("running")
    report([{ isIntersecting: false }])
    flush()
    expect(root.getAttribute("data-motion")).toBe("paused")
    report([{ isIntersecting: true }])
    flush()
    expect(root.getAttribute("data-motion")).toBe("running")
  })

  it("renders Main Ditto and custom agents as holographic Pixel avatars with sway group", () => {
    for (const size of [24, 28, 32, 36, 40, 56]) {
      const { container, unmount } = render(() => (
        <AgentAvatar agent={agent({ id: "main", kind: "main" })} size={size} />
      ))
      const pixel = container.querySelector(".pixel-avatar")!
      expect(pixel).not.toBeNull()
      expect(pixel.getAttribute("data-pixel-color")).toBe("tide")
      expect(pixel.getAttribute("data-pixel-shape")).toBe("round")
      expect(pixel.getAttribute("data-pixel-prop")).toBe("none")
      expect(pixel.querySelector("svg g[data-sway]")).not.toBeNull()
      unmount()
    }
  })

  it("delegates motion state to PixelAvatar and omits it on idle connector marks", () => {
    const pixel = render(() => (
      <AgentAvatar agent={agent({})} size={36} working />
    )).container
    expect(
      pixel.querySelector(".agent-avatar")!.hasAttribute("data-motion")
    ).toBe(false)
    expect(
      pixel.querySelector(".pixel-avatar--working")!.getAttribute("data-motion")
    ).toBe("running")
    const idleMain = render(() => (
      <AgentAvatar agent={agent({ id: "main", kind: "main" })} size={40} />
    )).container
    expect(
      idleMain.querySelector(".agent-avatar")!.hasAttribute("data-motion")
    ).toBe(false)
  })
})
