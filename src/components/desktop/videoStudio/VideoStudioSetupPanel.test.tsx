import { afterEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import type { DesktopVideoStudioStatus } from "@/types/desktopCapabilities"
import VideoStudioSetupPanel from "./VideoStudioSetupPanel"
import { createVideoStudioStatus } from "./videoStudioStatus"

const mocks = vi.hoisted(() => ({
  toastError: vi.fn(),
  notifyError: vi.fn(),
  copy: vi.fn(async (_text: string) => true),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "uid-1" }) }),
}))
vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: mocks.toastError, info: vi.fn() },
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: mocks.copy }))

function makeStatus(
  patch: Partial<DesktopVideoStudioStatus> = {}
): DesktopVideoStudioStatus {
  return {
    enabled: false,
    active: false,
    runningJobs: 0,
    sims: [],
    repos: [
      {
        key: "example-org/ledgerly",
        path: "/work/ledgerly",
        available: true,
        hasSimulator: true,
      },
      {
        key: "example-org/plain",
        path: "/work/plain",
        available: true,
        hasSimulator: false,
      },
    ],
    dependencies: [
      { name: "video-engine", installed: true, install: "x" },
      { name: "ffmpeg", installed: false, install: "brew install ffmpeg" },
    ],
    ...patch,
  }
}

function installBridge(overrides: Record<string, unknown> = {}) {
  let current = makeStatus()
  const bridge = {
    videoStudioStatus: vi.fn(async () => ({
      ok: true as const,
      value: current,
    })),
    videoStudioSetEnabled: vi.fn(async (_uid: string, enabled: boolean) => {
      current = { ...current, enabled, active: enabled }
      return { ok: true as const, value: current }
    }),
    videoStudioChooseRepo: vi.fn(async () => ({
      ok: true as const,
      value: null,
    })),
    videoStudioRemoveRepo: vi.fn(async (_uid: string, key: string) => {
      current = {
        ...current,
        repos: current.repos.filter((r) => r.key !== key),
      }
      return { ok: true as const, value: current }
    }),
    onEvent: () => () => {},
    ...overrides,
  }
  ;(window as unknown as Record<string, unknown>).dittoDesktop = {
    platform: "electron",
    capabilities: bridge,
  }
  return bridge
}

function renderPanel() {
  return render(() => {
    const studio = createVideoStudioStatus()
    return <VideoStudioSetupPanel studio={studio} />
  })
}

describe("VideoStudioSetupPanel", () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).dittoDesktop
    vi.clearAllMocks()
  })

  it("lists checkouts with their simulator state and the missing tools", async () => {
    installBridge()
    const view = renderPanel()
    const repos = await view.findAllByTestId("video-studio-repo")
    expect(repos.map((row) => row.textContent)).toEqual([
      expect.stringContaining("example-org/ledgerly"),
      expect.stringContaining("example-org/plain"),
    ])
    expect(repos[0].textContent).toContain("Simulator ready")
    expect(repos[1].textContent).toContain("No [simulator] table")

    const deps = view.getAllByTestId("video-studio-dependency")
    expect(deps[0].dataset.installed).toBe("true")
    expect(deps[1].textContent).toContain("brew install ffmpeg")
    fireEvent.click(
      view.getByRole("button", { name: "Copy the install command for ffmpeg" })
    )
    await waitFor(() =>
      expect(mocks.copy).toHaveBeenCalledWith("brew install ffmpeg")
    )
  })

  it("turns Video Studio on and removes a checkout through the bridge", async () => {
    const bridge = installBridge()
    const view = renderPanel()
    const toggle = await view.findByRole("switch", {
      name: "Make videos on this Mac",
    })
    await waitFor(() => expect(toggle.hasAttribute("disabled")).toBe(false))
    fireEvent.click(toggle)
    await waitFor(() =>
      expect(bridge.videoStudioSetEnabled).toHaveBeenCalledWith("uid-1", true)
    )
    await waitFor(() =>
      expect(toggle.getAttribute("aria-checked")).toBe("true")
    )

    fireEvent.click(
      view.getByRole("button", { name: "Remove example-org/plain" })
    )
    await waitFor(() =>
      expect(bridge.videoStudioRemoveRepo).toHaveBeenCalledWith(
        "uid-1",
        "example-org/plain"
      )
    )
    await waitFor(() =>
      expect(view.getAllByTestId("video-studio-repo")).toHaveLength(1)
    )
  })

  it("explains a folder that is not a checkout root without showing raw errors", async () => {
    installBridge({
      videoStudioChooseRepo: vi.fn(async () => ({
        ok: false as const,
        code: "video-repo-not-checkout",
      })),
    })
    const view = renderPanel()
    const add = await view.findByTestId("video-studio-add-repo")
    await waitFor(() => expect(add.hasAttribute("disabled")).toBe(false))
    fireEvent.click(add)
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Choose the top folder of a git checkout, the one that holds .git."
      )
    )
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })
})
