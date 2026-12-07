import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { fireEvent, render, waitFor } from "@solidjs/testing-library"
import type {
  DesktopVideoStudioJob,
  DesktopVideoStudioStatus,
} from "@/types/desktopCapabilities"
import VideoStudioPanel, { storyboardPrompt } from "./VideoStudioPanel"
import { createVideoStudioStatus } from "./videoStudioStatus"

const mocks = vi.hoisted(() => ({
  requestNewChat: vi.fn(),
  setMessage: vi.fn(),
  focusMainInput: vi.fn(),
  requestFilePreview: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "uid-1" }) }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({
  requestNewChat: mocks.requestNewChat,
}))
vi.mock("@/contexts/ComposeContext", () => ({
  useOptionalComposeContext: () => ({
    setMessage: mocks.setMessage,
    focusMainInput: mocks.focusMainInput,
  }),
}))
vi.mock("@/lib/filePreview", () => ({
  requestFilePreview: mocks.requestFilePreview,
}))
vi.mock("@/lib/toast", () => ({
  toast: {
    success: mocks.toastSuccess,
    error: mocks.toastError,
    info: vi.fn(),
  },
}))
vi.mock("@/lib/errors", () => ({ notifyError: mocks.notifyError }))

function job(patch: Partial<DesktopVideoStudioJob>): DesktopVideoStudioJob {
  return {
    jobId: "job_1",
    tool: "video_cut_build",
    repo: "example-org/ledgerly",
    slug: "bulk-invoicing",
    state: "running",
    progress: 0.4,
    startedAt: Date.now() - 1000,
    finishedAt: null,
    ...patch,
  }
}

function makeStatus(
  patch: Partial<DesktopVideoStudioStatus> = {}
): DesktopVideoStudioStatus {
  return {
    enabled: true,
    active: true,
    runningJobs: 0,
    sims: [],
    repos: [
      {
        key: "example-org/ledgerly",
        path: "/w/ledgerly",
        available: true,
        hasSimulator: true,
      },
      {
        key: "example-org/no-sim",
        path: "/w/no-sim",
        available: true,
        hasSimulator: false,
      },
    ],
    jobs: [],
    ...patch,
  }
}

function installBridge(status: DesktopVideoStudioStatus, extra = {}) {
  const bridge = {
    videoStudioStatus: vi.fn(async () => ({
      ok: true as const,
      value: status,
    })),
    videoStudioProjects: vi.fn(async () => ({
      ok: true as const,
      value: [
        {
          repo: "example-org/ledgerly",
          slug: "bulk-invoicing",
          sizeBytes: 9,
          updatedAt: 1,
          durationSec: 61.5,
          lufs: -16.1,
        },
      ],
    })),
    videoStudioReadCut: vi.fn(async () => ({
      ok: true as const,
      value: {
        mp4: new Uint8Array([1, 2, 3]),
        captions: "1\n00:00:00,000 --> 00:00:01,000\nHi\n",
      },
    })),
    videoStudioQa: vi.fn(async () => ({
      ok: true as const,
      value: {
        lufs: -16.1,
        overlaps: [],
        captionIssues: [],
        flagAudit: null,
        durationSec: 61.5,
      },
    })),
    videoStudioDeliver: vi.fn(async () => ({
      ok: true as const,
      value: {
        jobId: "job_d",
        state: "succeeded" as const,
        mp4ArtifactId: "art-mp4",
        srtArtifactId: "art-srt",
      },
    })),
    onEvent: () => () => {},
    ...extra,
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
    return <VideoStudioPanel studio={studio} />
  })
}

describe("VideoStudioPanel", () => {
  beforeEach(() => {
    URL.createObjectURL = vi.fn(() => "blob:cut")
    URL.revokeObjectURL = vi.fn()
  })
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).dittoDesktop
    vi.clearAllMocks()
  })

  it("hands the brief to a new chat for the agent to storyboard", async () => {
    installBridge(makeStatus())
    const view = renderPanel()
    const brief = await view.findByTestId("video-studio-brief")
    fireEvent.input(brief, {
      target: { value: "60 seconds of bulk invoicing for LinkedIn" },
    })
    const draft = view.getByTestId("video-studio-draft")
    await waitFor(() => expect(draft.hasAttribute("disabled")).toBe(false))
    fireEvent.click(draft)
    expect(mocks.requestNewChat).toHaveBeenCalledTimes(1)
    expect(mocks.setMessage).toHaveBeenCalledWith(
      storyboardPrompt(
        "example-org/ledgerly",
        "60 seconds of bulk invoicing for LinkedIn"
      )
    )
    expect(mocks.focusMainInput).toHaveBeenCalled()
    const prompt = mocks.setMessage.mock.calls[0][0] as string
    expect(prompt).toContain("wait for my approval before you record")
  })

  it("shows live job progress and the install command for a missing tool", async () => {
    installBridge(
      makeStatus({
        runningJobs: 1,
        jobs: [
          job({
            jobId: "job_2",
            tool: "video_voice_render",
            state: "failed",
            progress: null,
            finishedAt: Date.now() - 500,
            error: {
              code: "video_dependency_missing",
              install: "brew install uv",
            },
          }),
          job({}),
        ],
      })
    )
    const view = renderPanel()
    const rows = await view.findAllByTestId("video-studio-job")
    expect(rows[0].textContent).toContain("Building the cut")
    expect(rows[0].textContent).toContain("40%")
    expect(view.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
      "40"
    )
    expect(rows[1].textContent).toContain("Rendering narration")
    expect(rows[1].textContent).toContain("Failed")
    expect(rows[1].textContent).toContain("brew install uv")
  })

  it("reviews a finished cut with QA numbers and delivers it to the Library", async () => {
    const bridge = installBridge(makeStatus())
    const view = renderPanel()
    await view.findByTestId("video-studio-project")
    fireEvent.click(view.getByRole("button", { name: "Review" }))
    const review = await view.findByTestId("video-studio-review")
    await waitFor(() =>
      expect(bridge.videoStudioReadCut).toHaveBeenCalledWith(
        "uid-1",
        "example-org/ledgerly",
        "bulk-invoicing"
      )
    )
    await waitFor(() => expect(review.querySelector("video")).not.toBeNull())
    expect(review.querySelector("track")?.getAttribute("kind")).toBe("captions")
    const qa = view.getByTestId("video-studio-qa")
    await waitFor(() => expect(qa.textContent).toContain("-16.1 LUFS"))
    expect(qa.textContent).toContain("On target")
    expect(qa.textContent).toContain("1:02")
    expect(qa.textContent).toContain("Caption overlaps0")

    const title = view.getByTestId("video-studio-title") as HTMLInputElement
    expect(title.value).toBe("Bulk invoicing")
    fireEvent.click(view.getByTestId("video-studio-deliver"))
    await waitFor(() =>
      expect(bridge.videoStudioDeliver).toHaveBeenCalledWith(
        "uid-1",
        "example-org/ledgerly",
        "bulk-invoicing",
        "Bulk invoicing"
      )
    )
    fireEvent.click(await view.findByTestId("video-studio-open-library"))
    expect(mocks.requestFilePreview).toHaveBeenCalledWith("art-mp4", "main")
  })

  it("explains a local STOP instead of showing the raw error", async () => {
    installBridge(makeStatus(), {
      videoStudioQa: vi.fn(async () => ({
        ok: false as const,
        code: "local_stopped",
      })),
    })
    const view = renderPanel()
    await view.findByTestId("video-studio-project")
    fireEvent.click(view.getByRole("button", { name: "Review" }))
    await waitFor(() =>
      expect(mocks.toastError).toHaveBeenCalledWith(
        "Local STOP is on, so Video Studio is paused. Resume it in Safety to continue."
      )
    )
    expect(mocks.notifyError).not.toHaveBeenCalled()
  })
})
