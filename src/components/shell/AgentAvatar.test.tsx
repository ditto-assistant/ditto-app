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

  it("pauses a working mark while it is off screen", () => {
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
        agent={agent({ id: "main", kind: "main" })}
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

  it("centres Ditto's mark on whole pixels and groups it for the sway", () => {
    for (const size of [24, 28, 32, 36, 40, 56]) {
      const { container, unmount } = render(() => (
        <AgentAvatar agent={agent({ id: "main", kind: "main" })} size={size} />
      ))
      const mark = container.querySelector("svg.app-mark")!
      const side = Number(mark.getAttribute("width"))
      expect((size - side) % 2, `${size}px avatar, ${side}px mark`).toBe(0)
      expect(mark.querySelector(":scope > g[data-sway]")).not.toBeNull()
      unmount()
    }
  })

  it("leaves motion state to the paper face and to idle avatars", () => {
    const paper = render(() => (
      <AgentAvatar agent={agent({})} size={36} working />
    )).container
    expect(
      paper.querySelector(".agent-avatar")!.hasAttribute("data-motion")
    ).toBe(false)
    const idle = render(() => (
      <AgentAvatar agent={agent({ id: "main", kind: "main" })} size={40} />
    )).container
    expect(
      idle.querySelector(".agent-avatar")!.hasAttribute("data-motion")
    ).toBe(false)
  })
})
