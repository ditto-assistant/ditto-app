/**
 * Regression coverage for ditto-app#2938 (feedback draft cards without an
 * accessible Send button) and the chat half of #3909 (several feedback cards
 * in one conversation, each needing its own card and a clear sent state).
 */
import { preloadFeedCards } from "./feedCards"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render as renderWithoutClient,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { For } from "solid-js"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import type { ContentV2 } from "@/api/getMemories"

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "romanee-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ isPending: true }),
  useConnectComposioApp: () => ({ mutate: vi.fn() }),
}))
const render: typeof renderWithoutClient = (ui, options) =>
  renderWithoutClient(ui, {
    ...options,
    wrapper: (props) => (
      <QueryClientProvider
        client={
          new QueryClient({ defaultOptions: { queries: { retry: false } } })
        }
      >
        {props.children}
      </QueryClientProvider>
    ),
  })

const mockViewArtifact = vi.fn()
const feedbackMock = vi.hoisted(() => ({ submit: vi.fn() }))
vi.mock("./GenUIBillingControl", () => ({
  GenUIBillingControl: () => <button>Local billing consent controls</button>,
}))
const mockHandleImageClick = vi.fn()
const platformMock = vi.hoisted(() => ({
  info: {
    isMobile: false,
    isTablet: false,
    isIOS: false,
    isAndroid: false,
    isMac: false,
    isPWA: false,
    safeAreaBottom: 0,
    modKey: "Ctrl+",
  },
  isNativePlatform: false,
}))

vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({
    viewArtifact: mockViewArtifact,
  }),
}))

vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({
    handleImageClick: mockHandleImageClick,
  }),
}))

vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    isLoading: vi.fn(() => false),
    viewMemory: vi.fn(),
  }),
}))

vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({
    viewSubjectById: vi.fn(),
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))

vi.mock("@/api/composio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/composio")>()
  return {
    ...actual,
    getComposioActionProposal: vi.fn(async () => ({
      ok: undefined,
      err: undefined,
    })),
    approveComposioActionProposal: vi.fn(),
    denyComposioActionProposal: vi.fn(),
  }
})

vi.mock("@/hooks/useAutomations", () => ({
  useAutomationByKey: () => ({ data: undefined, isPending: false }),
  useCreateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useDeleteAutomation: () => ({ isPending: false, mutate: vi.fn() }),
  useSetAutomationEnabled: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
}))

vi.mock("@/hooks/useRecipes", () => ({
  useCreateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useUpdateRecipe: () => ({ isPending: false, mutate: vi.fn() }),
  useRecipeByKey: () => ({ data: undefined, isPending: false }),
  useRunRecipeNow: () => ({ isPending: false, mutate: vi.fn() }),
  useDecideWorkflowAuthoring: () => vi.fn(),
  useRecordChatCardDecision: () => vi.fn(),
}))

vi.mock("@/hooks/useFeedbackReports", () => ({
  useCreateFeedbackReport: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
  useSubmitFeedbackDraft: () => ({
    isPending: false,
    mutate: feedbackMock.submit,
  }),
  useDeleteFeedbackDraft: () => ({ isPending: false, mutate: vi.fn() }),
  useFeedbackReport: () => ({
    data: undefined,
    isSuccess: false,
    isError: false,
    isPending: true,
  }),
  useFeedbackMessages: () => ({ data: [], isSuccess: true, isPending: false }),
  useSendFeedbackFollowUp: () => ({ isPending: false, mutate: vi.fn() }),
  useAddFeedbackAttachment: () => ({ isPending: false, mutate: vi.fn() }),
  useSetFeedbackAttachmentIncluded: () => ({
    isPending: false,
    mutate: vi.fn(),
  }),
  useFeedbackReportByToolCall: () => ({
    data: undefined,
    isSuccess: false,
    isPending: false,
  }),
}))

vi.mock("@/contexts/ComposeContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/contexts/ComposeContext")>()),
  useComposeContext: () => ({ setMessage: vi.fn(), focusMainInput: vi.fn() }),
}))

vi.mock("@/lib/platform", () => ({
  getPlatformInfo: () => platformMock.info,
  isNativePlatform: () => platformMock.isNativePlatform,
  isDesktopApp: () => false,
}))

vi.mock("@/lib/revenueCatPurchases", () => ({
  getRevenueCatEntitlementId: () => "ditto",
  hasRevenueCatCancelledRenewal: () => false,
  isRevenueCatPurchaseCancelled: () => false,
  loadRevenueCatCustomerInfo: vi.fn(),
  loadRevenueCatPlans: vi.fn(),
  purchaseRevenueCatPlan: vi.fn(),
  restoreRevenueCatPurchases: vi.fn(),
  syncRevenueCatCustomerInfo: vi.fn(),
}))

vi.mock("@revenuecat/purchases-capacitor", () => ({
  LOG_LEVEL: { DEBUG: "DEBUG" },
  PACKAGE_TYPE: {
    ANNUAL: "ANNUAL",
    CUSTOM: "CUSTOM",
    MONTHLY: "MONTHLY",
  },
  PURCHASES_ERROR_CODE: {
    LOG_OUT_ANONYMOUS_USER_ERROR: "22",
    PURCHASE_CANCELLED_ERROR: "1",
  },
  Purchases: {},
}))

const saveAsWorkflowMock = vi.hoisted(() => ({
  synthesize: vi.fn(),
  openTarget: vi.fn(),
  notifyError: vi.fn(),
}))

vi.mock("@/api/recipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/recipes")>()
  return {
    ...actual,
    synthesizeRecipeFromThread: saveAsWorkflowMock.synthesize,
  }
})
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

vi.mock("@/components/workflows/workflowNavigation", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@/components/workflows/workflowNavigation")
    >()
  return { ...actual, openWorkflowTarget: saveAsWorkflowMock.openTarget }
})

vi.mock("@/lib/errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errors")>()
  return { ...actual, notifyError: saveAsWorkflowMock.notifyError }
})

import MessagePartsRenderer from "./MessagePartsRenderer"

beforeEach(() => {
  Object.assign(platformMock.info, {
    isMobile: false,
    isTablet: false,
    isIOS: false,
    isAndroid: false,
    isMac: false,
    isPWA: false,
    safeAreaBottom: 0,
    modKey: "Ctrl+",
  })
  platformMock.isNativePlatform = false
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

// Shapes copied from stored production turns (Code Mode, Nov 2026): the
// run_code result wraps the proposal in {console, return, tool_calls}, and the
// backend adds a synthetic file_feedback_for_team result per sub-call.
const proposal = (n: number, callId: string) => ({
  kind: "feedback_proposal",
  status: "awaiting_confirmation",
  message: "Draft ready.",
  draftId: `draft-${n}`,
  draftRevision: 1,
  spec: {
    category: "bug",
    title: `Report number ${n}`,
    summary: `Summary ${n}`,
    userMessageQuote: "quote",
    requestedFollowUp: false,
    sessionID: "main",
    sourceToolCallId: `code:${callId}:${n}`,
    reproductionSteps: null,
  },
})

const codeModeTurn = (callId: string, ns: number[]): ContentV2[] => [
  {
    type: "tool_call",
    content: "",
    toolCall: { id: callId, name: "run_code", args: '{"code":"..."}' },
  },
  {
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: callId,
      output: JSON.stringify({
        console: "",
        return:
          ns.length === 1
            ? proposal(ns[0]!, callId)
            : ns.map((n) => proposal(n, callId)),
        tool_calls: ns.length,
      }),
    },
  },
  ...ns.map(
    (n): ContentV2 => ({
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id: `code:${callId}:${n}`,
        originToolName: "file_feedback_for_team",
        output: JSON.stringify(proposal(n, callId)),
      } as ContentV2["toolCallResponse"],
    })
  ),
  { type: "text", content: "Review the drafts and click Send." },
]

const sendButtons = () =>
  screen.queryAllByRole("button", { name: /send to team/i })

// Loaded cards render synchronously, as every card after the first does.
beforeAll(async () => {
  await preloadFeedCards()
}, 60_000)

describe.each([true, false])(
  "feedback draft cards (compactAssistant=%s)",
  (compact) => {
    const renderTurns = (turns: ContentV2[][]) =>
      render(() => (
        <For each={turns}>
          {(parts, i) => (
            <MessagePartsRenderer
              parts={parts}
              keyPrefix={`turn-${i()}`}
              genUIEnabled
              compactAssistant={compact}
            />
          )}
        </For>
      ))

    it("renders one card with its own Send button per draft in a Code Mode script", () => {
      renderTurns([codeModeTurn("call_b", [1, 2, 3])])
      expect(
        screen.getAllByText(/Report number/).map((e) => e.textContent)
      ).toEqual(["Report number 1", "Report number 2", "Report number 3"])
      expect(sendButtons()).toHaveLength(3)
      for (const button of sendButtons()) {
        expect(button).toBeVisible()
        expect(button).toBeEnabled()
        button.focus()
        expect(document.activeElement).toBe(button)
      }
    })

    it("renders every card when drafts arrive in separate turns", () => {
      renderTurns([
        codeModeTurn("call_a", [1]),
        codeModeTurn("call_c", [2]),
        codeModeTurn("call_d", [3]),
      ])
      expect(screen.getAllByText(/Report number/)).toHaveLength(3)
      expect(sendButtons()).toHaveLength(3)
    })

    it("confirms the sent card and leaves the other drafts sendable", async () => {
      feedbackMock.submit.mockResolvedValue({
        id: "draft-2",
        userId: "user-1",
        category: "bug",
        status: "new",
        title: "Report number 2",
        summary: "Summary 2",
        createdAt: "2026-11-06T12:00:00.000Z",
        ticketNumber: 902,
        reproductionSteps: [],
        attachments: [],
      })
      renderTurns([codeModeTurn("call_b", [1, 2, 3])])
      fireEvent.click(sendButtons()[1]!)
      await waitFor(() =>
        expect(screen.getByText("Sent to the Ditto team")).toBeInTheDocument()
      )
      expect(feedbackMock.submit).toHaveBeenCalledTimes(1)
      expect(feedbackMock.submit).toHaveBeenCalledWith({
        reportId: "draft-2",
        toolCallId: "code:call_b:2",
      })
      // The confirmation sits in the card's polite live region.
      expect(
        screen.getByText("Sent to the Ditto team").closest("[aria-live]")
      ).toHaveAttribute("aria-live", "polite")
      expect(sendButtons()).toHaveLength(2)
    })

    it("explains a failed send without the raw error and keeps Send", async () => {
      feedbackMock.submit.mockRejectedValue(
        new Error("pq: duplicate key value violates unique constraint")
      )
      renderTurns([codeModeTurn("call_a", [1])])
      fireEvent.click(sendButtons()[0]!)
      const alert = await screen.findByRole("alert")
      expect(alert).toHaveTextContent("Couldn't send feedback")
      expect(alert).not.toHaveTextContent(/pq:|duplicate key/)
      expect(screen.queryByText("Sent to the Ditto team")).toBeNull()
      expect(sendButtons()).toHaveLength(1)
      expect(sendButtons()[0]).toBeEnabled()
    })

    it("explains a failed send inside the Review dialog", async () => {
      feedbackMock.submit.mockRejectedValue(new Error("pq: connection reset"))
      renderTurns([codeModeTurn("call_a", [1])])
      fireEvent.click(screen.getByRole("button", { name: "Review" }))
      const dialog = await screen.findByRole("dialog")
      fireEvent.click(
        within(dialog).getByRole("button", { name: /send to team/i })
      )
      const alert = await within(dialog).findByRole("alert")
      expect(alert).toHaveTextContent("Couldn't send feedback")
      expect(alert).not.toHaveTextContent(/pq:/)
      expect(
        within(dialog).getByRole("button", { name: /send to team/i })
      ).toBeEnabled()
    })

    it("offers Send inside the Review dialog too", async () => {
      renderTurns([codeModeTurn("call_a", [1])])
      fireEvent.click(screen.getByRole("button", { name: "Review" }))
      const dialog = await screen.findByRole("dialog")
      const inDialog = within(dialog).getByRole("button", {
        name: /send to team/i,
      })
      expect(inDialog).toBeEnabled()
    })
  }
)
