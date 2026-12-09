import { render } from "@solidjs/testing-library"
import { afterEach, describe, expect, it, vi } from "vitest"

const mockState = vi.hoisted(() => ({
  streamingIds: [] as string[],
  tempStreaming: false,
  liveActive: false,
  liveState: "idle",
  drawerDialogOpen: false,
  popoverOpen: false,
}))

vi.mock("@/hooks/useThreadStreaming", () => ({
  useThreadStreaming: () => ({
    streamingThreadIds: () => mockState.streamingIds,
    isThreadStreaming: (id: string) => mockState.streamingIds.includes(id),
    threadAgentId: () => undefined,
  }),
}))

vi.mock("@/components/shell/temporaryChatComposer", () => ({
  temporaryChatStreaming: () => mockState.tempStreaming,
}))

vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => mockState.liveActive,
    state: () => mockState.liveState,
  }),
}))

vi.mock("@/lib/topDrawer", () => ({
  topDrawerDialogOpen: () => mockState.drawerDialogOpen,
}))

vi.mock("@/components/notifications/notificationList", () => ({
  notificationsPopoverOpen: () => mockState.popoverOpen,
}))

import AutoUpdateResumeGuard from "./AutoUpdateResumeGuard"
import { hasAutoUpdateBlocker } from "@/lib/updateAutoApplyRegistry"

describe("AutoUpdateResumeGuard", () => {
  afterEach(() => {
    mockState.streamingIds = []
    mockState.tempStreaming = false
    mockState.liveActive = false
    mockState.liveState = "idle"
    mockState.drawerDialogOpen = false
    mockState.popoverOpen = false
  })

  it("blocks silent auto-apply when streams, Live Mode, or drawers are active and cleans up on unmount", () => {
    const view = render(() => <AutoUpdateResumeGuard />)
    expect(hasAutoUpdateBlocker()).toBe(false)

    mockState.streamingIds = ["thread-1"]
    expect(hasAutoUpdateBlocker()).toBe(true)
    mockState.streamingIds = []
    expect(hasAutoUpdateBlocker()).toBe(false)

    mockState.tempStreaming = true
    expect(hasAutoUpdateBlocker()).toBe(true)
    mockState.tempStreaming = false

    mockState.liveActive = true
    expect(hasAutoUpdateBlocker()).toBe(true)
    mockState.liveActive = false

    mockState.liveState = "connecting"
    expect(hasAutoUpdateBlocker()).toBe(true)
    mockState.liveState = "idle"

    // Terminal resume_unavailable leaves isActive() true after teardown and
    // must not suppress silent auto-apply on later resumes.
    mockState.liveActive = true
    mockState.liveState = "resume_unavailable"
    expect(hasAutoUpdateBlocker()).toBe(false)
    mockState.liveActive = false
    mockState.liveState = "idle"

    mockState.drawerDialogOpen = true
    expect(hasAutoUpdateBlocker()).toBe(true)
    mockState.drawerDialogOpen = false

    mockState.popoverOpen = true
    expect(hasAutoUpdateBlocker()).toBe(true)

    view.unmount()
    expect(hasAutoUpdateBlocker()).toBe(false)
  })
})
