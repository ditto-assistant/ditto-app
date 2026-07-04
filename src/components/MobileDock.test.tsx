/// <reference lib="dom" />
import { fireEvent, render, screen } from "@solidjs/testing-library"
import type { JSX } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import MobileDock from "@/components/MobileDock"
import {
  mainSurface,
  requestFiles,
  requestNewChat,
  setMainSurface,
} from "@/hooks/useHomeScreen"

const mocks = vi.hoisted(() => ({
  activeThreadId: null as string | null,
  drawerOpen: false,
  setMobileDrawerOpen: vi.fn((open: boolean) => {
    mocks.drawerOpen = open
  }),
}))

vi.mock("lucide-solid", () => {
  const Icon = (props: JSX.SvgSVGAttributes<SVGSVGElement>) => (
    <svg {...props} />
  )

  return {
    Briefcase: Icon,
    MessageSquare: Icon,
    Sparkles: Icon,
  }
})

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    streamingAssistant: () => null,
  }),
}))

vi.mock("@/hooks/useSettingsSidebar", () => ({
  useSettingsSidebar: () => ({
    mobileDrawerOpen: () => mocks.drawerOpen,
    setMobileDrawerOpen: mocks.setMobileDrawerOpen,
  }),
}))

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: () => mocks.activeThreadId,
  }),
}))

describe("MobileDock", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.activeThreadId = null
    mocks.drawerOpen = false
    requestNewChat()
  })

  it("returns from Files to the previous chat surface when Chats is tapped", () => {
    requestFiles()
    render(() => <MobileDock />)

    fireEvent.click(screen.getByRole("button", { name: "Chats" }))

    expect(mainSurface()).toBe("new-chat")
    expect(mocks.setMobileDrawerOpen).toHaveBeenCalledWith(false)
  })

  it("opens the chat surface from For You when Chats is tapped", () => {
    mocks.activeThreadId = "thread-1"
    setMainSurface("memories")
    render(() => <MobileDock />)

    fireEvent.click(screen.getByRole("button", { name: "Chats" }))

    expect(mainSurface()).toBe("chat")
    expect(mocks.setMobileDrawerOpen).toHaveBeenCalledWith(false)
  })
})
