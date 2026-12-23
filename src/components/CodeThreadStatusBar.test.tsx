import { fireEvent, render, screen } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import CodeThreadStatusBar from "@/components/CodeThreadStatusBar"

const mocks = vi.hoisted(() => ({
  parityEnabled: false,
  stateData: undefined as
    | {
        threadId: string
        status: string
        settled: boolean
        settledAt: string | null
        activeJobId: string
        activeJobStatus: string
        latestJobId: string
        latestJobStatus: string
        pullRequests: Array<{
          repository: string
          number: number
          url: string
          title: string
          state: "open" | "draft" | "merged" | "closed" | "unknown"
          isDraft: boolean
          headSha: string
          reviewStatus: "approved" | "changes_requested" | "commented" | "none"
          ciStatus: "success" | "failure" | "pending" | "neutral" | "unknown"
          ciSummary: {
            total: number
            passed: number
            failed: number
            pending: number
            neutral: number
          }
          reviewSummary: {
            approved: number
            changesRequested: number
            commented: number
          }
          source: string
          syncError: string
        }>
      }
    | undefined,
  settleMutate: vi.fn(),
  refreshMutate: vi.fn(),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.parityEnabled,
}))

vi.mock("@/hooks/useCodeThreadState", () => ({
  useCodeThreadState: () => ({
    get isSuccess() {
      return mocks.stateData !== undefined
    },
    get data() {
      return mocks.stateData
    },
  }),
  useSettleCodeThread: () => ({
    isPending: false,
    mutate: mocks.settleMutate,
  }),
  useRefreshCodeThreadPRs: () => ({
    isPending: false,
    mutate: mocks.refreshMutate,
  }),
}))

describe("CodeThreadStatusBar", () => {
  beforeEach(() => {
    mocks.parityEnabled = false
    mocks.stateData = undefined
    mocks.settleMutate.mockReset()
    mocks.refreshMutate.mockReset()
  })

  it("renders nothing when ditto_code_t3_parity flag is OFF", () => {
    mocks.stateData = {
      threadId: "t-1",
      status: "active",
      settled: false,
      settledAt: null,
      activeJobId: "",
      activeJobStatus: "",
      latestJobId: "job-1",
      latestJobStatus: "completed",
      pullRequests: [],
    }
    const { container } = render(() => <CodeThreadStatusBar threadId="t-1" />)
    expect(container.textContent).toBe("")
  })

  it("renders settle toggle and live GitHub PR state badges when flag is ON", () => {
    mocks.parityEnabled = true
    mocks.stateData = {
      threadId: "t-1",
      status: "active",
      settled: true,
      settledAt: "2026-12-09T18:00:00Z",
      activeJobId: "",
      activeJobStatus: "",
      latestJobId: "job-1",
      latestJobStatus: "completed",
      pullRequests: [
        {
          repository: "ditto-assistant/backend",
          number: 5650,
          url: "https://github.com/ditto-assistant/backend/pull/5650",
          title: "GitHub PR tracking",
          state: "open",
          isDraft: false,
          headSha: "8123e8ed3fd66e90",
          reviewStatus: "approved",
          ciStatus: "success",
          ciSummary: { total: 2, passed: 2, failed: 0, pending: 0, neutral: 0 },
          reviewSummary: { approved: 1, changesRequested: 0, commented: 0 },
          source: "auto",
          syncError: "",
        },
      ],
    }

    render(() => <CodeThreadStatusBar threadId="t-1" />)
    expect(screen.getByTestId("code-thread-settled-badge")).toBeTruthy()
    const pill = screen.getByTestId("code-thread-pr-5650")
    expect(pill.textContent).toContain("ditto-assistant/backend#5650")
    expect(pill.textContent).toContain("Open")
    expect(pill.textContent).toContain("8123e8e")
    expect(pill.textContent).toContain("Approved")
    expect(pill.textContent).toContain("CI passing")

    fireEvent.click(screen.getByTestId("code-thread-settle-toggle"))
    expect(mocks.settleMutate).toHaveBeenCalledWith({
      threadId: "t-1",
      settle: false,
    })
  })
})
