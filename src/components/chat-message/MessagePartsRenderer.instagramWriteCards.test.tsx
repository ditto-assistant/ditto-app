/// <reference lib="dom" />
import { preloadFeedCards } from "./feedCards"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  render as renderWithoutClient,
  screen,
} from "@solidjs/testing-library"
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
import { setTestFlags } from "@/test/featureFlags"

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "instagram-write-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
  useActiveGraphKgID: () => () => "",
}))
vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: () => ({ isPending: true }),
  useConnectComposioApp: () => ({ mutate: vi.fn() }),
}))
vi.mock("./GenUIBillingControl", () => ({
  GenUIBillingControl: () => <button>Local billing consent controls</button>,
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useImageViewerHandler", () => ({
  useImageViewerHandler: () => ({ handleImageClick: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({
    isLoading: vi.fn(() => false),
    viewMemory: vi.fn(),
  }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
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
  useSetAutomationEnabled: () => ({ isPending: false, mutate: vi.fn() }),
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
  useCreateFeedbackReport: () => ({ isPending: false, mutate: vi.fn() }),
  useSubmitFeedbackDraft: () => ({ isPending: false, mutate: vi.fn() }),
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
  getPlatformInfo: () => ({
    isMobile: false,
    isTablet: false,
    isIOS: false,
    isAndroid: false,
    isMac: false,
    isPWA: false,
    safeAreaBottom: 0,
    modKey: "Ctrl+",
  }),
  isNativePlatform: () => false,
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
vi.mock("@/api/recipes", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/api/recipes")>()
  return {
    ...actual,
    getChatCardStatus: vi.fn(async () => ({
      ok: { status: "pending" },
      err: undefined,
    })),
    setChatCardStatus: vi.fn(async () => ({
      ok: { status: "applied" },
      err: undefined,
    })),
  }
})
vi.mock(
  "@/hooks/useFeatures",
  async () => (await import("@/test/featureFlags")).featuresMock
)

import MessagePartsRenderer from "./MessagePartsRenderer"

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

function instagramWriteParts(status: string): ContentV2[] {
  return [
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: "call-ig-1",
        name: "instagram_schedule_post",
        args: JSON.stringify({
          caption: "Launch day carousel",
          scheduled_for: "2099-05-01T15:00:00Z",
          media: [
            { path: "/Users/alice/slide1.jpg", mime_type: "image/jpeg" },
            { path: "/Users/alice/slide2.jpg", mime_type: "image/jpeg" },
          ],
        }),
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id: "call-ig-1",
        output: JSON.stringify({
          ok: true,
          kind: "instagram_write_proposal",
          status,
          executionTarget: "device_local",
          neverAutoPost: true,
          requiresExplicitApproval: true,
          message: "Instagram carousel schedule draft ready.",
          spec: {
            proposalId: "ig-prop-render-1",
            toolCallId: "call-ig-1",
            toolName: "instagram_schedule_post",
            action: "schedule_post",
            editable: true,
            caption: "Launch day carousel",
            maxCaptionLength: 2200,
            scheduledFor: "2099-05-01T15:00:00Z",
            timezone: "America/New_York",
            media: [
              { path: "/Users/alice/slide1.jpg", mimeType: "image/jpeg" },
              { path: "/Users/alice/slide2.jpg", mimeType: "image/jpeg" },
            ],
          },
        }),
      },
    },
  ]
}

// Loaded cards render synchronously, as every card after the first does.
beforeAll(async () => {
  await preloadFeedCards()
}, 60_000)

describe("MessagePartsRenderer Instagram write proposal rendering", () => {
  beforeEach(() => {
    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: true,
    })
  })

  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("renders InstagramWriteApprovalCard for awaiting_confirmation proposals", () => {
    render(() => (
      <MessagePartsRenderer
        parts={instagramWriteParts("awaiting_confirmation")}
        compactAssistant={true}
        keyPrefix="ig-awaiting"
      />
    ))
    expect(screen.getByTestId("instagram-write-approval-card")).toBeTruthy()
    expect(screen.getByTestId("instagram-write-approve-btn")).toBeTruthy()
  })

  it("does not render actionable Instagram approval controls for settled proposals", () => {
    for (const settledStatus of ["applied", "dismissed"]) {
      const view = render(() => (
        <MessagePartsRenderer
          parts={instagramWriteParts(settledStatus)}
          compactAssistant={true}
          keyPrefix={`ig-${settledStatus}`}
        />
      ))
      expect(screen.queryByTestId("instagram-write-approval-card")).toBeNull()
      expect(screen.queryByTestId("instagram-write-approve-btn")).toBeNull()
      view.unmount()
    }
  })

  it("hides InstagramWriteApprovalCard when either Instagram flag is off", () => {
    setTestFlags({
      instagram_local_auth: true,
      instagram_write_tools: false,
    })
    const view1 = render(() => (
      <MessagePartsRenderer
        parts={instagramWriteParts("awaiting_confirmation")}
        compactAssistant={true}
        keyPrefix="ig-write-flag-off"
      />
    ))
    expect(screen.queryByTestId("instagram-write-approval-card")).toBeNull()
    view1.unmount()

    setTestFlags({
      instagram_local_auth: false,
      instagram_write_tools: true,
    })
    render(() => (
      <MessagePartsRenderer
        parts={instagramWriteParts("awaiting_confirmation")}
        compactAssistant={true}
        keyPrefix="ig-auth-flag-off"
      />
    ))
    expect(screen.queryByTestId("instagram-write-approval-card")).toBeNull()
  })
})
