import { preloadFeedCards } from "./feedCards"
import { createPRHandoff } from "../code/prHandoff"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { flush, Show } from "solid-js"
import { ContentV2Schema } from "@/api/memories"
import {
  cleanup,
  fireEvent,
  render as renderWithoutClient,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { setTestFlags, WORKFLOW_FLAGS_ON } from "@/test/featureFlags"
import type { ContentV2 } from "@/api/getMemories"
import type { ChatProgressState } from "@/lib/chatProgress"
import type { AudioMimeType } from "@/types/content"
import { ThinkingAgentNameContext } from "./thinkingAgentContext"
import {
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY,
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE,
} from "@/lib/androidModeration"

// The chat apps card has its own tests; here it shows what it was given.
vi.mock("@/components/onboarding/MessagingAppsCard", () => ({
  default: (props: { apps: readonly string[] }) => (
    <div data-testid="messaging-apps-stub">{props.apps.join(",")}</div>
  ),
}))
const mcpServersState = vi.hoisted(() => ({
  servers: [] as Array<{ id: string; oauth_status?: string }>,
}))
vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: () => ({
    get data() {
      return { servers: mcpServersState.servers }
    },
    isSuccess: true,
    isRefetchError: false,
    refetch: vi.fn(),
  }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => "romanee-thread" }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({ ready: true, canWrite: true, kgID: "" }),
}))
vi.mock("@/hooks/useChatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/hooks/useChatAgents")>()),
  useChatAgents: () => ({ isSuccess: true, data: { agents: [] } }),
  useArtifactOwnerAgents: () => ({ isSuccess: true, data: [] }),
}))
// Cards that navigate (a Home turn's "See it on Home") only need the
// commands to exist here; navigation has its own tests.
vi.mock("@/hooks/useSurfaceCoordinator", () => ({
  useSurfaceCoordinator: () => new Proxy({}, { get: () => vi.fn() }),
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

const wordDownloadMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/artifactFileDownload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/artifactFileDownload")>()),
  saveRemoteFile: wordDownloadMock,
}))

const mockViewArtifact = vi.fn()
vi.mock("./GenUIBillingControl", () => ({
  GenUIBillingControl: () => <button>Local billing consent controls</button>,
}))
vi.mock("./AgentRosterCard", () => ({
  AgentRosterCard: (props: { card: { title: string } }) => (
    <div data-testid="agent-roster">{props.card.title}</div>
  ),
  AgentRosterUpdateMarker: (props: {
    update: { changes: { summary: string }[] }
  }) => (
    <div data-testid="agent-roster-update">
      {props.update.changes.map((c) => c.summary).join(" | ")}
    </div>
  ),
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
  useAutomationsList: () => ({ isSuccess: true, data: { automations: [] } }),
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
  useRecipe: () => ({
    isSuccess: false,
    isError: false,
    isFetching: false,
    error: null,
    data: undefined,
  }),
  useRecipesList: () => ({
    isSuccess: true,
    data: { recipes: [{ id: "r1", name: "Weekly report" }] },
  }),
  useDeleteRecipe: () => ({ isPending: false, mutate: vi.fn() }),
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

vi.mock("@/lib/platform", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/platform")>()),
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

import MessagePartsRenderer, {
  MAX_INLINE_TOOL_RESULT_CHARS,
} from "./MessagePartsRenderer"
import servedViews from "./served-views.json"
import { RecipeThreadSynthesisSchema } from "@/api/recipes"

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

const artifactResult = (
  id: string,
  artifact: Record<string, unknown>,
  operation?: string
): ContentV2 => ({
  type: "tool_result",
  content: "",
  toolCallResponse: {
    id,
    output: JSON.stringify(operation ? { operation, artifact } : { artifact }),
  },
})

const openActivity = () => {
  const activityToggle = screen.getByRole("button", {
    name: /Working|Details/i,
  })
  if (activityToggle.getAttribute("aria-expanded") === "false") {
    fireEvent.click(activityToggle)
    flush()
  }
  expect(activityToggle).toHaveAttribute("aria-expanded", "true")
  return activityToggle
}

// Loaded cards render synchronously, as every card after the first does.
beforeAll(async () => {
  await preloadFeedCards()
}, 60_000)

describe("MessagePartsRenderer activity grouping", () => {
  it.each([
    ["capability_walkthrough", false],
    ["capability_walkthrough", true],
    ["capability_discovery", false],
    ["capability_discovery", true],
  ] as const)(
    "keeps direct and Code Mode %s results collapsed with compactAssistant=%s",
    async (kind, compactAssistant) => {
      const discovery = {
        kind,
        capabilities: [
          {
            title: "Plans & pricing",
            summary: "Reference facts for choosing a plan",
            category: "about",
            kind: "concept",
            how_to: ["Plan reference details remain inspectable"],
            deep_link: "/settings/usage",
          },
        ],
      }
      const { container } = render(() => (
        <MessagePartsRenderer
          keyPrefix="discovery-details"
          compactAssistant={compactAssistant}
          parts={[
            {
              type: "tool_call",
              content: "",
              toolCall: {
                id: "discovery",
                name: "discover_capabilities",
                args: "{}",
              },
            },
            {
              type: "tool_result",
              content: "",
              toolCallResponse: {
                id: "discovery",
                output: JSON.stringify(discovery),
              },
            },
            {
              type: "tool_call",
              content: "",
              toolCall: {
                id: "code",
                name: "run_code",
                args: JSON.stringify({
                  code: "return mcp.discover_capabilities({query: 'plans'});",
                }),
              },
            },
            {
              type: "tool_result",
              content: "",
              toolCallResponse: {
                id: "code",
                output: JSON.stringify({
                  return: discovery,
                  tool_calls: 1,
                }),
              },
            },
            {
              type: "text",
              content: "My plan recommendation is in this answer.",
            },
          ]}
        />
      ))
      expect(
        screen.getByText("My plan recommendation is in this answer.")
      ).toBeVisible()
      expect(
        container.querySelector(
          '[data-generative-card-kind="capability_walkthrough"]'
        )
      ).toBeNull()
      expect(
        screen.queryByRole("tablist", { name: "Matching features" })
      ).toBeNull()
      const details = screen.getByRole("button", { name: /Details/i })
      expect(details).toHaveAttribute("aria-expanded", "false")
      expect(container).not.toHaveTextContent(
        "Plan reference details remain inspectable"
      )
      fireEvent.click(details)
      flush()
      const result = screen.getByRole("button", {
        name: /^Looked up Ditto features/i,
      })
      fireEvent.click(result)
      flush()
      expect(container).toHaveTextContent(
        "Plan reference details remain inspectable"
      )
      const ranCode = screen.getByRole("button", { name: /^Ran code/i })
      fireEvent.click(ranCode)
      flush()
      const output = screen.getByRole("button", { name: "Output" })
      expect(output).toHaveAttribute("aria-expanded", "false")
      fireEvent.click(output)
      flush()
      expect(container.querySelectorAll("pre").length).toBeGreaterThan(1)
      expect(
        container.querySelector(
          '[data-generative-card-kind="capability_walkthrough"]'
        )
      ).toBeNull()
    }
  )
  it.each([false, true])(
    "hides saved compaction parts with compactAssistant=%s",
    (compactAssistant) => {
      const part = (id: string, summary: string): ContentV2 => ({
        type: "compaction",
        content: JSON.stringify({
          id,
          createdAt: "2026-09-17T20:00:00Z",
          stage: "fold",
          turn: 4,
          foldedMessages: 8,
          charsBefore: 9000,
          charsAfter: 1000,
          summary,
        }),
      })
      const parts: ContentV2[] = [
        { type: "text", content: "Before the fold" },
        part("one", "First immutable summary"),
        { type: "text", content: "Continuing the work" },
        part("two", "Second immutable summary"),
        { type: "text", content: "Finished after both" },
        { type: "compaction", content: "invalid compaction payload" },
      ]
      render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="compaction-test"
          compactAssistant={compactAssistant}
        />
      ))
      expect(screen.queryByTestId("turn-compaction-part")).toBeNull()
      expect(
        screen.queryByText(/Working context compacted/)
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText("First immutable summary")
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText("Second immutable summary")
      ).not.toBeInTheDocument()
      expect(
        screen.queryByText("invalid compaction payload")
      ).not.toBeInTheDocument()
      expect(screen.getByText("Before the fold")).toBeVisible()
      expect(screen.getByText("Continuing the work")).toBeVisible()
      expect(screen.getByText("Finished after both")).toBeVisible()
    }
  )

  it("renders every Code Mode destructive proposal as its own approval card", () => {
    const parts: ContentV2[] = Array.from({ length: 10 }, (_, index) => ({
      type: "tool_result" as const,
      content: "",
      toolCallResponse: {
        id: `code:delete-batch:${index + 1}`,
        output: JSON.stringify({
          kind: "composio_action_proposal",
          proposalId: `proposal-${index + 1}`,
          status: "awaiting_confirmation",
          message: "Review request created.",
          spec: {
            proposalId: `proposal-${index + 1}`,
            appName: "Google Drive",
            toolkitSlug: "googledrive",
            actionName: `Delete file ${index + 1}`,
            toolSlug: "GOOGLEDRIVE_DELETE_FILE",
            arguments: { fileId: `file-${index + 1}` },
            expiresAt: "2026-09-03T12:00:00Z",
            ...(index === 0
              ? {
                  target: {
                    id: "file-1",
                    name: "Quarterly plan",
                    kind: "file",
                    mimeType: "application/vnd.google-apps.document",
                  },
                }
              : {}),
          },
        }),
      },
    }))

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="delete-batch" />
    ))

    expect(screen.getAllByText(/confirmation required/i)).toHaveLength(10)
    expect(screen.getAllByRole("button", { name: /^approve$/i })).toHaveLength(
      10
    )
    expect(screen.getAllByRole("button", { name: /^reject$/i })).toHaveLength(
      10
    )
    expect(
      document.querySelectorAll("[data-composio-action-proposal]")
    ).toHaveLength(10)
    expect(screen.getByText("Quarterly plan")).toBeInTheDocument()
  })

  it("shows text in angle brackets only where asked to (DITTO-5067)", async () => {
    const parts = [
      { type: "text", content: "**Title:** R&D <plan>" },
    ] as ContentV2[]
    const draw = (keepsLiteralTags?: boolean) =>
      render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="report"
          keepsLiteralTags={keepsLiteralTags}
        />
      )).container
    const report = draw(true)
    await waitFor(() => expect(report).toHaveTextContent("Title: R&D <plan>"))
    expect(report.querySelector("strong")).toHaveTextContent("Title:")
    const ordinary = draw()
    await waitFor(() => expect(ordinary).toHaveTextContent("Title: R&D"))
    expect(ordinary).not.toHaveTextContent("<plan>")
  })

  it("renders tool search results as a dedicated tool list", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-tool-search",
          name: "search_tools",
          args: JSON.stringify({ query: "calendar" }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-tool-search",
          output: [
            "2 tool(s). Call them from run_code, e.g. `const r = mcp.google_calendar.find_event(...)`.",
            "",
            "mcp.google_calendar.find_event({ query: string }): object",
            "  // Find a calendar event by title or attendee.",
            "mcp.google_calendar.create_event({ title: string, start: string }): object",
            "  // Create an event on the connected calendar.",
          ].join("\n"),
        },
      },
    ]

    render(() => <MessagePartsRenderer parts={parts} keyPrefix="tool-search" />)

    openActivity()

    expect(screen.getByTestId("tool-search-results")).toHaveTextContent(
      "2 tools found"
    )
    expect(screen.getByText("“calendar”")).toBeInTheDocument()
    const toggle = screen.getByRole("button", { name: /2 tools found/ })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByText("Create an event on the connected calendar.")
    ).not.toBeInTheDocument()
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText(
        "mcp.google_calendar.find_event({ query: string }): object"
      )
    ).toBeInTheDocument()
    expect(
      screen.getByText("Create an event on the connected calendar.")
    ).toBeInTheDocument()
    expect(screen.queryByText("Research results")).not.toBeInTheDocument()
  })

  it("renders an empty tool search state", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-empty-tool-search",
          name: "search_tools",
          args: JSON.stringify({ query: "teleport" }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-empty-tool-search",
          output:
            'No tools matched. Try broader keywords, or call search_tools("") for an overview.',
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="empty-tool-search" />
    ))

    openActivity()

    expect(screen.getByTestId("tool-search-results")).toHaveTextContent(
      "0 tools found"
    )
    expect(screen.queryByText("No matching tools")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: /0 tools found/ }))
    flush()
    expect(screen.getByText("No matching tools")).toBeInTheDocument()
    expect(screen.getByText("“teleport”")).toBeInTheDocument()
  })

  it("keeps validated Ditto UI actions inline", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-ui-action",
          name: "ui_action",
          args: JSON.stringify({
            action: "open_setting",
            target: "preferences.theme",
          }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-ui-action",
          output: JSON.stringify({
            kind: "ui_action",
            title: "Review theme",
            description: "Open the interface preferences.",
            action: {
              type: "open_setting",
              target: "preferences.theme",
            },
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="ui-action" genUIEnabled />
    ))

    expect(screen.getByRole("button", { name: /Details/i })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    expect(
      screen
        .getByRole("button", { name: /Details/i })
        .closest('[data-chat-card="activity"]')
    ).toBeInTheDocument()
    expect(screen.getByTestId("ui-action-card")).toBeInTheDocument()
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument()
  })

  it.each([true, false])(
    "requires backend-authored billing provenance even when the model declares manage_billing (%s)",
    async (trusted) => {
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "billing-call", name: "manage_billing", args: "{}" },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "billing-call",
            originToolName: trusted ? "manage_billing" : undefined,
            output: JSON.stringify({
              kind: "billing_control",
              version: "1",
              uiId: "billing-call",
              presentation: "status",
              state: "complete",
              eyebrow: "BILLING",
              title: "Account billing",
              summary: "Refresh your current account",
              sections: [
                {
                  type: "text",
                  title: "Usage",
                  body: "Current account",
                  items: [],
                },
              ],
              actions: [],
              billingControl: { kind: "billing", view: "overview" },
            }),
          },
        },
      ]
      const { container } = render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="billing-off"
          genUIEnabled={false}
        />
      ))
      // The billing control loads on demand (DITTO-2802): wait for it when
      // it belongs, and let the module settle before asserting it does not.
      if (trusted)
        await screen.findByRole("button", {
          name: "Local billing consent controls",
        })
      await import("./GenUIBillingControl")
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(
        !!screen.queryByRole("button", {
          name: "Local billing consent controls",
        })
      ).toBe(trusted)
      expect(
        !!container.querySelector(
          '[data-generative-card-kind="billing_control"]'
        )
      ).toBe(trusted)
      expect(container.querySelector(".gen-ui-minimized")).toBeNull()
    }
  )

  const savedImport = {
    kind: "skill_imported",
    status: "created",
    type: "skill",
    name: "weekly-report",
    source: "SKILL.md",
    kgId: "user_memories_user-1",
    agentId: "main",
    revision: 1,
    invocation: "/weekly-report",
    limitations: ["No scripts were installed.", "Text only."],
  }
  const importResult = (
    patch: Record<string, unknown> = {},
    originToolName = "import_skill"
  ): ContentV2 => ({
    type: "tool_result",
    content: "",
    toolCallResponse: {
      id: "import-1",
      originToolName,
      output: JSON.stringify({ ...savedImport, ...patch }),
    },
  })
  const skillFallback =
    "Skill saved. Type `/weekly-report` followed by your input to try it here.\n\nNo scripts were installed. Text only."

  it.each([
    ["skill", importResult(), skillFallback, "Copy command", "/weekly-report"],
    [
      "workflow",
      importResult({
        type: "workflow",
        name: "Weekly report",
        recipeId: "r1",
        invocation: "Run my Weekly report workflow",
        limitations: [],
      }),
      "Workflow saved. To start it here, say “Run my Weekly report workflow”.",
      "Run now",
      "Run my Weekly report workflow",
    ],
  ] as const)(
    "draws the %s import once while streaming and after reload",
    (_, result, content, action, invocation) => {
      const [parts, setParts] = createSignal<ContentV2[]>([result])
      const [streaming, setStreaming] = createSignal(true)
      const { container } = render(() => (
        <MessagePartsRenderer
          parts={parts()}
          isMessageStreaming={streaming()}
          keyPrefix="import-answer"
          compactAssistant
          hideToolDetails
          answerBubble
        />
      ))
      const button = screen.getByRole("button", { name: action })
      button.focus()
      setParts([result, { type: "text", content }])
      flush()
      expect(container.querySelector(".chat-answer-bubble")).toBeNull()
      expect(button).toHaveFocus()
      setStreaming(false)
      setParts(parts().map((part) => ContentV2Schema.parse(part)))
      flush()
      expect(container.querySelector(".chat-answer-bubble")).toBeNull()
      expect(container).toHaveTextContent(invocation)
      expect(screen.getByRole("button", { name: action })).toBe(button)
    }
  )

  it("draws a message sent mid-reply where it came in, before its answer", () => {
    const call = (id: string): ContentV2[] => [
      {
        type: "tool_call",
        content: "",
        toolCall: { id, name: "search_web", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id, output: "{}" },
      },
    ]
    const before: ContentV2[] = [
      { type: "text", content: "Looking it up." },
      ...call("a"),
      {
        type: "user_message",
        messageId: "turn-2",
        content: "Add the weather too",
      },
    ]
    const [parts, setParts] = createSignal(before)
    const [streaming, setStreaming] = createSignal(true)
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts()}
        isMessageStreaming={streaming()}
        keyPrefix="joined"
        compactAssistant
        hideToolDetails
        answerBubble
      />
    ))
    const follows = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)
    const bubble = screen.getByTestId("joined-user-message")
    expect(bubble).toHaveTextContent("Add the weather too")
    // Ditto works on it under it, not above it.
    expect(follows(bubble, screen.getByTestId("chat-typing-label"))).toBe(true)

    setParts([
      ...before,
      ...call("b"),
      { type: "text", content: "Both are ready." },
    ])
    setStreaming(false)
    flush()
    expect(screen.getByTestId("joined-user-message")).toBe(bubble)
    expect(screen.queryByTestId("chat-typing-label")).toBeNull()
    const answer = container.querySelector(".chat-answer-bubble")!
    expect(answer).toHaveTextContent("Both are ready.")
    expect(answer).not.toHaveTextContent("Add the weather too")
    expect(follows(bubble, answer)).toBe(true)
  })

  it.each([
    ["text alone", undefined, skillFallback, ""],
    ["missing revision", importResult({ revision: 0 }), skillFallback, ""],
    [
      "another owner",
      importResult({ kgId: "user_memories_other" }),
      skillFallback,
      "",
    ],
    ["failed tool", importResult({ error: "failed" }), skillFallback, ""],
    ["another graph", importResult(), skillFallback, "app_shared"],
    ["untrusted tool", importResult({}, "run_code"), skillFallback, ""],
    ["different limits", importResult({ limitations: [] }), skillFallback, ""],
    ["extra prose", importResult(), skillFallback + " Keep this note.", ""],
  ] as const)("keeps the import text for %s", (_, result, content, kgID) => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[...(result ? [result] : []), { type: "text", content }]}
        keyPrefix="import-text"
        kgID={kgID}
        compactAssistant
        hideToolDetails
        answerBubble
      />
    ))
    expect(container.querySelector(".chat-answer-bubble")).toHaveTextContent(
      "followed by your input"
    )
  })

  it.each([
    ["direct", "import_skill", "import-1", true],
    ["Code Mode", "import_skill", "code:run-import:1", true],
    ["generated payload", "run_code", "run-import", false],
    ["another tool", "read_file", "read-file", false],
  ] as const)(
    "renders a saved skill only with server provenance (%s)",
    (_, origin, id, trusted) => {
      const receipt = {
        ...savedImport,
        originToolName: "import_skill",
      }
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: id.startsWith("code:") ? "run-import" : id,
            name: id.startsWith("code:") ? "run_code" : origin,
            args: "{}",
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id,
            originToolName: origin,
            output: JSON.stringify(receipt),
          },
        },
      ]
      const { container } = render(() => (
        <MessagePartsRenderer
          parts={parts.map((part) => ContentV2Schema.parse(part))}
          keyPrefix="skill-import"
          compactAssistant
          hideToolDetails
        />
      ))
      const cards = container.querySelectorAll(
        '[data-generative-card-kind="skill_imported"]'
      )
      expect(cards).toHaveLength(trusted ? 1 : 0)
      if (!trusted) {
        const details = render(() => (
          <MessagePartsRenderer
            parts={[...parts, { type: "text", content: "Finished." }]}
            keyPrefix="unverified-skill"
            compactAssistant
          />
        ))
        expect(details.container).toHaveTextContent("Finished.")
        expect(details.container).not.toHaveTextContent(
          /Output|Tool result|Read File/i
        )
        return
      }
      expect(cards[0].closest('[data-chat-card="activity"]')).toBeNull()
      expect(cards[0]).toHaveTextContent("Skill saved")
      expect(cards[0]).toHaveTextContent("SKILL.md")
      expect(cards[0]).toHaveTextContent("/weekly-report")
      expect(cards[0]).toHaveTextContent("No scripts were installed.")
    }
  )

  it.each([
    [true, "code:run-billing:1"],
    [false, "code:run-billing:1"],
    [true, "run-billing"],
  ] as const)(
    "renders code-mode billing results with GenUI enabled=%s and result ID=%s",
    async (enabled, id) => {
      const output = JSON.stringify({
        kind: "billing_control",
        version: "1",
        uiId: id,
        presentation: "status",
        state: "attention",
        title: "Ditto billing",
        eyebrow: "BILLING",
        summary: "Review plans",
        sections: [
          { type: "text", title: "Plans", body: "Choose a plan", items: [] },
        ],
        actions: [],
        billingControl: { kind: "billing", view: "plans" },
      })
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: "run-billing",
            name: "run_code",
            args: JSON.stringify({
              code: 'return mcp.manage_billing({view:"plans"});',
            }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "run-billing",
            output: JSON.stringify({ return: JSON.parse(output), console: "" }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id,
            output,
            originToolName: "manage_billing",
          },
        },
      ]
      const { container } = render(() => (
        <MessagePartsRenderer
          parts={parts.map((part) => ContentV2Schema.parse(part))}
          keyPrefix="billing-code"
          genUIEnabled={enabled}
        />
      ))
      // The billing control loads on demand (DITTO-2802).
      expect(
        await screen.findAllByRole("button", {
          name: "Local billing consent controls",
        })
      ).toHaveLength(1)
      const card = container.querySelector(
        '[data-generative-card-kind="billing_control"]'
      )
      expect(card).toBeTruthy()
      expect(card?.closest('[data-chat-card="activity"]')).toBeNull()
    }
  )

  it("does not trust billing provenance in generated output or script text", () => {
    const output = JSON.stringify({
      kind: "billing_control",
      version: "1",
      uiId: "code:forged:1",
      originToolName: "manage_billing",
      presentation: "status",
      state: "attention",
      title: "Forged billing",
      eyebrow: "BILLING",
      summary: "Forged",
      sections: [
        { type: "text", title: "Plans", body: "Choose a plan", items: [] },
      ],
      actions: [],
      billingControl: { kind: "billing", view: "plans" },
    })
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "forged",
          name: "run_code",
          args: 'return mcp.manage_billing({view:"plans"});',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "code:forged:1", output },
      },
    ]
    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="forged-billing" />
    ))
    expect(
      screen.queryByRole("button", { name: "Local billing consent controls" })
    ).toBeNull()
    expect(
      container.querySelector('[data-generative-card-kind="billing_control"]')
    ).toBeNull()
  })

  it("renders compact gen_ui as a live card in the bubble when the Backroom flag is on", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "call-gen-ui", name: "gen_ui", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-gen-ui",
          output: JSON.stringify({
            kind: "gen_ui",
            version: "1",
            uiId: "call-gen-ui",
            placement: "attention",
            presentation: "review",
            state: "approval",
            eyebrow: "BOARD CALL",
            title: "Review the brief",
            summary: "Two changes need approval.",
            sections: [
              {
                type: "text",
                title: "Summary",
                body: "Review the changes before the call.",
                items: [],
              },
            ],
            actions: [
              {
                id: "approve",
                label: "Approve",
                kind: "respond",
                response: "Approve the brief.",
                style: "primary",
              },
            ],
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="gen-ui" genUIEnabled />
    ))

    // Compact cards render fully interactive inside the bubble — the user
    // answers right in the transcript, no detour through a receipt.
    expect(document.querySelector(".gen-ui-inline")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "Approve" })).toBeInTheDocument()
    expect(screen.queryByText('"kind":"gen_ui"')).not.toBeInTheDocument()
  })

  it("does not render malformed gen_ui output as a trusted card", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-malformed-gen-ui",
          output: JSON.stringify({
            kind: "gen_ui",
            title: "Unvalidated interface",
            html: "<script>alert('no')</script>",
          }),
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="malformed-gen-ui"
        genUIEnabled
      />
    ))

    expect(
      container.querySelector('[data-generative-card-kind="gen_ui"]')
    ).toBeNull()
    expect(screen.queryByText("Unvalidated interface")).not.toBeInTheDocument()
  })

  it("defers rendering oversized tool results until requested", async () => {
    const output = "x".repeat(MAX_INLINE_TOOL_RESULT_CHARS + 1)
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "tool_result",
            content: "",
            toolCallResponse: { id: "large-result", output },
          },
        ]}
        keyPrefix="oversized-result"
      />
    ))

    await fireEvent.click(screen.getByText("Details"))
    expect(screen.getByText(/Large tool result/)).toBeInTheDocument()
    expect(screen.queryByText(output)).not.toBeInTheDocument()
    await fireEvent.click(screen.getByText("Show full result"))
    expect(screen.getByText(output)).toBeInTheDocument()
  })

  it("collapses recalled memories, reasoning, and actions into one activity row", () => {
    const parts: ContentV2[] = [
      {
        type: "seed_memories",
        content: JSON.stringify({
          memories: [
            { pairID: "memory-1", preview: "First recalled memory" },
            { pairID: "memory-2", preview: "Second recalled memory" },
          ],
        }),
      },
      {
        type: "reasoning",
        content: "Checking recent memory and web context.",
        isStreaming: false,
      },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-search",
          name: "search_web",
          args: `{"query":"ditto"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-search",
          output: JSON.stringify({ results: [] }),
        },
      },
      {
        type: "text",
        content: "Answer stays visible.",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="activity-group" />
    ))

    const activityToggle = screen.getByRole("button", { name: /Details/i })
    expect(screen.getByText("Details")).toBeInTheDocument()
    expect(activityToggle).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.getByText("2 memories + reasoning + 1 action")
    ).toBeInTheDocument()
    expect(screen.getByText("Answer stays visible.")).toBeInTheDocument()

    fireEvent.click(activityToggle)
    flush()

    expect(activityToggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText("Recalled Memories (2)")).toBeInTheDocument()
    expect(screen.getByText("Thought process")).toBeInTheDocument()
    expect(screen.getAllByText("Searched the web").length).toBeGreaterThan(0)

    fireEvent.click(activityToggle)
    flush()

    expect(activityToggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByText("Thought process")).toBeInTheDocument()
  })

  it("counts a failed call as a tool issue only until a retry of that tool succeeds", () => {
    const call = (id: string): ContentV2 => ({
      type: "tool_call",
      content: "",
      toolCall: { id, name: "search_web", args: `{"query":"ditto"}` },
    })
    const result = (id: string, output: unknown): ContentV2 => ({
      type: "tool_result",
      content: "",
      toolCallResponse: { id, output: JSON.stringify(output) },
    })
    const failed = { error: "invalid schedule" }

    const view = render(() => (
      <MessagePartsRenderer
        parts={[
          call("try-1"),
          result("try-1", failed),
          call("try-2"),
          result("try-2", failed),
          call("try-3"),
          result("try-3", { results: [] }),
          { type: "text", content: "Here it is." },
        ]}
        keyPrefix="retried"
        compactAssistant
      />
    ))
    expect(
      screen.getByRole("button", { name: /Details/i })
    ).not.toHaveTextContent(/tool issues/)
    view.unmount()

    render(() => (
      <MessagePartsRenderer
        parts={[
          call("try-1"),
          result("try-1", { results: [] }),
          call("try-2"),
          result("try-2", failed),
          { type: "text", content: "That failed." },
        ]}
        keyPrefix="unresolved"
        compactAssistant
      />
    ))
    expect(screen.getByText("Details · 1 tool issues")).toBeInTheDocument()
  })

  it("opens pending activity and reveals arguments as they stream", () => {
    const [streamingArgs, setStreamingArgs] = createSignal(
      new Map([["call-search", `{"query":"dit`]])
    )
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-search",
          name: "search_web",
          args: `{"query":"ditto"}`,
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="working-activity"
        isMessageStreaming
        streamingArgs={streamingArgs}
      />
    ))

    const activityToggle = screen.getByRole("button", { name: /Working/i })
    expect(activityToggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getAllByText("Searching the web...").length).toBeGreaterThan(
      0
    )
    expect(screen.getByText("1 action")).toBeInTheDocument()
    expect(screen.getByText(`{"query":"dit`)).toBeInTheDocument()

    setStreamingArgs(new Map([["call-search", `{"query":"ditto"}`]]))
    flush()
    expect(screen.getByText(`{"query":"ditto"}`)).toBeInTheDocument()
  })

  it("keeps one activity disclosure through repeated tool-search rounds", () => {
    const call = (id: string): ContentV2 => ({
      type: "tool_call",
      content: "",
      toolCall: { id, name: "search_tools", args: '{"query":"calendar"}' },
    })
    const result = (id: string): ContentV2 => ({
      type: "tool_result",
      content: "",
      toolCallResponse: { id, output: "No tools matched." },
    })
    const [parts, setParts] = createSignal<ContentV2[]>([call("search-0")])
    const [streaming, setStreaming] = createSignal(true)
    render(() => (
      <MessagePartsRenderer
        parts={parts()}
        keyPrefix="search-rounds"
        isMessageStreaming={streaming()}
      />
    ))
    const toggle = screen.getByRole("button", { name: /Working/ })
    const contentId = toggle.getAttribute("aria-controls")!
    const content = document.getElementById(contentId)!
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    for (let i = 0; i < 3; i++) {
      setParts((previous) => [...previous, result(`search-${i}`)])
      flush()
      expect(screen.getByRole("button", { name: /Working|Details/ })).toBe(
        toggle
      )
      expect(toggle).toHaveAttribute("aria-expanded", "true")
      expect(document.getElementById(contentId)).toBe(content)
      expect(
        content.querySelector('[aria-label="Tool search results"]')
      ).not.toBeNull()
      setParts((previous) => [...previous, call(`search-${i + 1}`)])
      flush()
      expect(screen.getByRole("button", { name: /Working/ })).toBe(toggle)
    }
    fireEvent.click(toggle)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    setParts((previous) => [...previous, result("search-3"), call("search-4")])
    flush()
    expect(screen.getByRole("button", { name: /Working/ })).toBe(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(document.getElementById(contentId)).toBe(content)
    setStreaming(false)
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByRole("button", { name: /Details/ })).toBe(toggle)
  })

  // Reasoning is model-written like the reply, so its TeX keeps its
  // delimiters instead of losing the backslashes (DITTO-1496).
  it("shows a system notification's text and skips a card it does not know (DITTO-2784)", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "text",
            content:
              "No problem. You can set up memory encryption whenever you're ready.",
          },
          {
            type: "ditto_card" as ContentV2["type"],
            content: '{"kind":"a_card_this_app_does_not_know"}',
          },
        ]}
        keyPrefix="system-notification-card"
      />
    ))
    expect(
      screen.getByText(/set up memory encryption whenever you're ready/)
    ).toBeInTheDocument()
    expect(document.body.textContent).not.toContain(
      "a_card_this_app_does_not_know"
    )
  })

  it("draws inbox-first setup's chat apps card from a system notification (DITTO-2777)", async () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "text",
            content:
              "No problem. Do you chat on any of these? I can help with your messages there too.",
          },
          {
            type: "ditto_card",
            content:
              '{"data":{"apps":["telegram","whatsapp","slack","discord","groupme"]},"kind":"messaging_apps"}',
          },
        ]}
        keyPrefix="system-notification-messaging"
      />
    ))
    expect(screen.getByText(/Do you chat on any of these/)).toBeInTheDocument()
    expect(await screen.findByTestId("messaging-apps-stub")).toHaveTextContent(
      "telegram,whatsapp,slack,discord,groupme"
    )
    expect(document.body.textContent).not.toContain("messaging_apps")
  })

  it("draws a Home turn as its cards, not as its text (DITTO-3053)", async () => {
    const record = {
      plan: {
        message: "Two things need you today.",
        filter: null,
        panels: [
          {
            id: "brief",
            title: "Today's brief",
            layout: "brief",
            sourceIds: [],
            body: "Reply to Sam about the launch.",
          },
          {
            id: "calendar",
            title: "Your week",
            layout: "calendar",
            sourceIds: ["calendar:week"],
          },
        ],
      },
      requests: [],
      dataRecipes: [],
    }
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "text",
            content:
              "Two things need you today.\n\nToday's brief\nReply to Sam about the launch.\n\nYour week",
          },
          {
            type: "ditto_card",
            content: JSON.stringify({ kind: "home_panels", data: record }),
          },
        ]}
        keyPrefix="home-turn"
      />
    ))
    const cards = await screen.findByRole("region", {
      name: "Answered on Home",
    })
    expect(cards).toHaveTextContent("Two things need you today.")
    expect(cards).toHaveTextContent("Reply to Sam about the launch.")
    // Historical live-data cards explain their missing live body without
    // linking back to the removed Home dashboard.
    expect(
      screen.getByText("This card showed live data on Home")
    ).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "See it on Home" })).toBeNull()
    expect(document.querySelectorAll("[data-home-turn-card]").length).toBe(2)
    // The text part is the same answer for the agent; it is not drawn twice.
    expect(screen.getAllByText("Two things need you today.")).toHaveLength(1)
    expect(document.body.textContent).not.toContain("home_panels")
  })

  it("keeps other text beside a Home turn's cards", async () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          { type: "text", content: "A note added later." },
          { type: "text", content: "Done.\n\nBrief\nAll clear." },
          {
            type: "ditto_card",
            content: JSON.stringify({
              kind: "home_panels",
              data: {
                plan: {
                  message: "Done.",
                  filter: null,
                  panels: [
                    {
                      id: "b",
                      title: "Brief",
                      layout: "brief",
                      sourceIds: [],
                      body: "All clear.",
                    },
                  ],
                },
                requests: [],
                dataRecipes: [],
              },
            }),
          },
        ]}
        keyPrefix="home-turn-extra"
      />
    ))
    await screen.findByRole("region", { name: "Answered on Home" })
    expect(screen.getByText("A note added later.")).toBeInTheDocument()
    expect(screen.getAllByText("All clear.")).toHaveLength(1)
  })

  it("falls back to a Home turn's text when its cards are malformed", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          { type: "text", content: "Here is what I found." },
          {
            type: "ditto_card",
            content: '{"kind":"home_panels","data":{"plan":"nope"}}',
          },
        ]}
        keyPrefix="home-turn-bad"
      />
    ))
    expect(screen.getByText("Here is what I found.")).toBeInTheDocument()
    expect(
      screen.queryByRole("region", { name: "Answered on Home" })
    ).toBeNull()
  })

  it("renders math in reasoning", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "reasoning",
            content: "The area is \\(\\pi r^2\\).",
            isStreaming: true,
          },
        ]}
        keyPrefix="reasoning-math"
        isMessageStreaming
      />
    ))
    const math = document.querySelector<HTMLElement>(".math-tex")
    expect(math?.dataset.tex).toBe("\\(\\pi r^2\\)")
  })

  it("names the agent thinking while reasoning streams (DITTO-1996)", () => {
    const reasoning: ContentV2[] = [
      { type: "reasoning", content: "Weighing it up", isStreaming: true },
    ]
    render(() => (
      <ThinkingAgentNameContext value={() => "Research Bot"}>
        <MessagePartsRenderer
          parts={reasoning}
          keyPrefix="thinking-name"
          isMessageStreaming
          compactAssistant
        />
      </ThinkingAgentNameContext>
    ))
    const toggle = screen.getByRole("button", { name: /Working/ })
    expect(toggle).toHaveTextContent("Research Bot is thinking…")
    expect(toggle).not.toHaveTextContent("Thinking...")
  })

  it("falls back to Ditto outside a chat feed", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[{ type: "reasoning", content: "Hmm", isStreaming: true }]}
        keyPrefix="thinking-default"
        isMessageStreaming
      />
    ))
    expect(screen.getByRole("button", { name: /Working/ })).toHaveTextContent(
      "Ditto is thinking…"
    )
  })

  it("collapses automatic activity only when the response finishes", () => {
    const [streaming, setStreaming] = createSignal(true)
    const [parts, setParts] = createSignal<ContentV2[]>([
      {
        type: "reasoning",
        content: "Looking for the right tool",
        isStreaming: true,
      },
    ])
    render(() => (
      <MessagePartsRenderer
        parts={parts()}
        keyPrefix="reasoning-rounds"
        isMessageStreaming={streaming()}
      />
    ))
    const toggle = screen.getByRole("button", { name: /Working/ })
    setParts([
      {
        type: "reasoning",
        content: "Looking for the right tool",
        isStreaming: false,
      },
    ])
    flush()
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    setStreaming(false)
    flush()
    expect(screen.getByRole("button", { name: /Details/ })).toBe(toggle)
    expect(toggle).toHaveAttribute("aria-expanded", "false")
  })

  it.each([
    {
      name: "automation",
      toolName: "create_automation",
      buttonName: /^apply$/i,
      cardTitle: "Morning digest",
      proposal: {
        kind: "automation_proposal",
        status: "awaiting_confirmation",
        scheduleSummary: "Every day at 9am",
        implications: null,
        spec: {
          enabled: null,
          name: "Morning digest",
          description: "Review recent email",
          triggerType: "cron",
          cronExpr: "0 9 * * *",
          timezone: "America/Chicago",
          runAt: null,
          executionMode: "agentic",
          goal: "Review recent email",
          allowedTools: null,
          autoApproveTools: null,
          startAt: null,
          expiresAt: null,
        },
      },
    },
    {
      name: "recipe",
      toolName: "create_recipe",
      buttonName: /save workflow/i,
      cardTitle: "Email summary",
      proposal: {
        kind: "recipe_proposal",
        status: "awaiting_confirmation",
        stepSummary: ["Summarize recent email"],
        implications: null,
        spec: {
          enabled: null,
          name: "Email summary",
          steps: [
            {
              name: "Summarize",
              kind: "agentic",
              goal: "Summarize recent email",
              allowedTools: null,
              autoApproveTools: null,
            },
          ],
        },
      },
    },
    {
      name: "recipe run",
      toolName: "apply_recipe",
      buttonName: /run now/i,
      cardTitle: "Email summary",
      proposal: {
        kind: "recipe_run_proposal",
        status: "awaiting_confirmation",
        recipeId: "recipe-1",
        recipeName: "Email summary",
        stepSummary: ["Summarize recent email"],
      },
    },
    {
      name: "feedback",
      toolName: "file_feedback_for_team",
      buttonName: /send to team/i,
      cardTitle: "Missing proposal card",
      proposal: {
        kind: "feedback_proposal",
        status: "awaiting_confirmation",
        message: "Feedback drafted but not sent.",
        spec: {
          requestedFollowUp: null,
          category: "bug",
          title: "Missing proposal card",
          summary: "The proposal card is hidden.",
          userMessageQuote: "There is no Apply button.",
          reproductionSteps: null,
          conversationExcerpt: null,
          attachmentMetadata: null,
          metadata: null,
        },
      },
    },
  ])("moves a $name proposal out of generic activity chrome", (testCase) => {
    const toolCallId = `call-${testCase.name}`
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: toolCallId,
          name: testCase.toolName,
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: toolCallId,
          output: JSON.stringify(testCase.proposal),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix={`${testCase.name}-proposal`}
        genUIEnabled
      />
    ))

    expect(screen.getByRole("button", { name: /Details/i })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    expect(screen.getByText(testCase.cardTitle)).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: testCase.buttonName })
    ).toBeInTheDocument()
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument()
  })

  it.each([true, false])(
    "shows one primary viewer when background CI and diff arrive, explicit=%s",
    (explicit) => {
      const parts: ContentV2[] = []
      for (const [id, view] of [
        "checks",
        "diff",
        ...(explicit ? ["comments"] : []),
      ].entries()) {
        const name =
          view === "comments" ? "show_personal_pr" : "get_personal_pr_" + view
        parts.push(
          {
            type: "tool_call",
            content: "",
            toolCall: { name, id: String(id), args: "{}" },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: String(id),
              output: JSON.stringify({
                kind: "personal_pr_panel",
                threadId: "different",
                repository: "acme/demo",
                number: 2,
                baseSha: "a".repeat(40),
                automatic: view !== "comments",
                focus: { view, headSha: "b".repeat(40) },
              }),
            },
          }
        )
      }
      render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="background"
          genUIEnabled
          compactAssistant
        />
      ))
      expect(screen.getAllByText(/original PR conversation/)).toHaveLength(1)
    }
  )
  it("keeps an equivalent viewer mounted across the stream to history transition", () => {
    const result = (id: string, defer = false): ContentV2 => ({
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id,
        output: JSON.stringify({
          kind: "personal_pr_panel",
          threadId: "different",
          repository: "acme/demo",
          number: 2,
          baseSha: "a".repeat(40),
          automatic: true,
          defer,
          focus: { view: "diff", headSha: "b".repeat(40) },
          diff: { volatile: id },
        }),
      },
    })
    const [parts, setParts] = createSignal<ContentV2[]>([result("stream")])
    const [stream, setStream] = createSignal(true)
    render(() => (
      <MessagePartsRenderer
        parts={parts()}
        keyPrefix="stable-pr"
        genUIEnabled
        compactAssistant
        isMessageStreaming={stream()}
      />
    ))
    const node = screen.getByText(/original PR conversation/)
    setParts([{ type: "text", content: "Verdict" }, result("saved")])
    setStream(false)
    flush()
    expect(screen.getByText(/original PR conversation/)).toBe(node)
    setParts([result("later", true)])
    setStream(true)
    flush()
    expect(screen.queryByText(/original PR conversation/)).toBeNull()
    setStream(false)
    flush()
    expect(screen.getByText(/original PR conversation/)).toBeVisible()
  })
  it.each(["diff", "comments"])(
    "keeps the %s panel through an empty remote row before the saved pair",
    (view) => {
      const panel = (id: string): ContentV2 => ({
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id,
          output: JSON.stringify({
            kind: "personal_pr_panel",
            threadId: "different",
            repository: "acme/demo",
            number: 2,
            baseSha: "a".repeat(40),
            focus: { view, headSha: "b".repeat(40) },
            body: "private payload",
          }),
        },
      })
      const [live, setLive] = createSignal<ContentV2[] | undefined>([
        panel("stream"),
      ])
      const [row, setRow] = createSignal<{ id: string; output: ContentV2[] }>({
        id: "remote-1",
        output: [],
      })
      const [actor, setActor] = createSignal("a")
      const handoff = createPRHandoff(
        {
          get message() {
            return row()
          },
          get actorUID() {
            return actor()
          },
          sessionId: "different",
        },
        live,
        () => row().output,
        () => "different"
      )
      const parts = () => live() ?? handoff()?.panels ?? row().output
      render(() => (
        <Show when={!!handoff() || !!live() || row().output.length > 0}>
          <MessagePartsRenderer
            parts={parts()}
            keyPrefix="remote-pr"
            genUIEnabled
            compactAssistant
            isMessageStreaming={!!live()}
          />
        </Show>
      ))
      const node = screen.getByText(/original PR conversation/)
      setLive(undefined)
      flush()
      expect(screen.queryByText(/original PR conversation/)).toBe(node)
      expect(JSON.stringify(parts())).not.toContain("private payload")
      setRow({
        id: "saved",
        output: [{ type: "text", content: "Verdict" }, panel("saved")],
      })
      flush()
      expect(screen.getByText(/original PR conversation/)).toBe(node)
      setRow({ id: "saved", output: [] })
      flush()
      expect(screen.queryByText(/original PR conversation/)).toBeNull()
      setRow({ id: "remote-2", output: [] })
      setLive([panel("second")])
      flush()
      setLive(undefined)
      flush()
      expect(handoff()).toBeDefined()
      setActor("b")
      flush()
      expect(handoff()).toBeUndefined()
      expect(screen.queryByText(/original PR conversation/)).toBeNull()
    }
  )
  it("keeps Reviews mounted when a large streamed result becomes a saved locator", () => {
    const review = (id: string, comments?: string): ContentV2 => ({
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id,
        output: JSON.stringify({
          kind: "personal_pr_panel",
          threadId: "different",
          repository: "acme/demo",
          number: 2,
          baseSha: "a".repeat(40),
          focus: { view: "comments", headSha: "b".repeat(40) },
          comments,
        }),
      },
    })
    const [streaming, finish] = createSignal(true)
    const streamed = review("stream", "review".repeat(6000))
    const saved = review("saved")
    render(() => (
      <MessagePartsRenderer
        parts={
          streaming()
            ? [streamed]
            : [{ type: "text", content: "Verdict" }, saved]
        }
        keyPrefix="reviews-pr"
        genUIEnabled
        compactAssistant
        isMessageStreaming={streaming()}
      />
    ))
    const node = screen.getByText(/original PR conversation/)
    finish(false)
    flush()
    expect(screen.getByText(/original PR conversation/)).toBe(node)
    expect(screen.getByText("Verdict")).toBeVisible()
  })
  it("preserves one diff viewer when the agent focuses a hunk on the same page", () => {
    const panel = (id: string, line?: number, offset = 0): ContentV2 => ({
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id,
        output: JSON.stringify({
          kind: "personal_pr_panel",
          threadId: "different",
          repository: "acme/demo",
          number: 2,
          baseSha: "a".repeat(40),
          automatic: !line,
          focus: {
            view: "diff",
            headSha: "b".repeat(40),
            offset,
            ...(line ? { path: "src/foo.ts", line } : {}),
          },
        }),
      },
    })
    const [parts, setParts] = createSignal([panel("auto")])
    render(() => (
      <MessagePartsRenderer
        parts={parts()}
        keyPrefix="focus-pr"
        genUIEnabled
        compactAssistant
      />
    ))
    const first = screen.getByText(/original PR conversation/)
    setParts([panel("auto"), panel("explicit", 22)])
    flush()
    expect(screen.getByText(/original PR conversation/)).toBe(first)
    setParts([panel("saved", 22), panel("second", 38)])
    flush()
    expect(screen.getAllByText(/original PR conversation/)).toHaveLength(2)
    setParts([panel("next", 22, 10)])
    flush()
    expect(screen.getByText(/original PR conversation/)).not.toBe(first)
  })
  it("coalesces an explicit checks read and show call on one revision", () => {
    const parts: ContentV2[] = []
    for (const [id, name] of [
      "get_personal_pr_checks",
      "show_personal_pr",
    ].entries()) {
      parts.push(
        {
          type: "tool_call",
          content: "",
          toolCall: { name, id: String(id), args: "{}" },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: String(id),
            output: JSON.stringify({
              kind: "personal_pr_panel",
              threadId: "different",
              repository: "acme/demo",
              number: 2,
              baseSha: "a".repeat(40),
              automatic: id === 0 ? false : undefined,
              focus: { view: "checks", headSha: "b".repeat(40) },
            }),
          },
        }
      )
    }
    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="one-checks"
        genUIEnabled
        compactAssistant
      />
    ))
    expect(screen.getAllByText(/original PR conversation/)).toHaveLength(1)
  })
  it("promotes PR panels above collapsed tool activity and checks the thread", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: { name: "show_personal_pr", id: "panel", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "panel",
          output: JSON.stringify({
            kind: "personal_pr_panel",
            threadId: "different",
            repository: "acme/demo",
            number: 2,
            baseSha: "a".repeat(40),
            focus: { view: "diff", headSha: "b".repeat(40) },
          }),
        },
      },
    ]
    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="pr-panel" genUIEnabled />
    ))
    expect(screen.getByText(/original PR conversation/)).toBeVisible()
    expect(screen.queryByText(/personal_pr_panel/)).toBeNull()
  })

  it.each([
    {
      name: "double-encoded JSON",
      output: (proposal: Record<string, unknown>) =>
        JSON.stringify(JSON.stringify(proposal)),
    },
    {
      name: "a JSON code fence",
      output: (proposal: Record<string, unknown>) =>
        `Proposal ready:\n\`\`\`json\n${JSON.stringify(proposal)}\n\`\`\`\nClick Apply to save it.`,
    },
    {
      name: "a wrapped output field",
      output: (proposal: Record<string, unknown>) =>
        JSON.stringify({ output: JSON.stringify(proposal) }),
    },
    {
      name: "an MCP content block",
      output: (proposal: Record<string, unknown>) =>
        JSON.stringify({
          content: [{ type: "text", text: JSON.stringify(proposal) }],
        }),
    },
    {
      name: "an MCP structured content field",
      output: (proposal: Record<string, unknown>) =>
        JSON.stringify({ structuredContent: proposal }),
    },
    {
      name: "an already-decoded object",
      output: (proposal: Record<string, unknown>) =>
        proposal as unknown as string,
    },
  ])("renders an interactive automation card from $name", (testCase) => {
    const proposal = {
      kind: "automation_proposal",
      status: "awaiting_confirmation",
      scheduleSummary: "Every day at 9am",
      implications: null,
      spec: {
        enabled: null,
        name: "Morning digest",
        description: "Review recent email",
        triggerType: "cron",
        cronExpr: "0 9 * * *",
        timezone: "America/Chicago",
        runAt: null,
        executionMode: "agentic",
        goal: "Review recent email",
        allowedTools: null,
        autoApproveTools: null,
        startAt: null,
        expiresAt: null,
      },
    }
    const toolCallId = `call-automation-${testCase.name}`
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: toolCallId,
          name: "create_automation",
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: toolCallId,
          output: testCase.output(proposal),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix={`automation-${testCase.name}`}
        genUIEnabled
      />
    ))

    expect(screen.getByRole("button", { name: /Details/i })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
    expect(screen.getByRole("button", { name: /^apply$/i })).toBeInTheDocument()
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument()
  })

  it("renders the backend automation proposal when optional controls use zero values", () => {
    const proposal = {
      kind: "automation_proposal",
      status: "awaiting_confirmation",
      scheduleSummary: 'Runs on schedule "0 * * * *" (UTC)',
      implications: ["This automation will run save_artifact automatically."],
      spec: {
        enabled: null,
        name: "Hourly Market Prices Tracker",
        kgId: "",
        description: "Fetches current market prices every hour",
        status: "",
        triggerType: "cron",
        cronExpr: "0 * * * *",
        timezone: "UTC",
        runAt: null,
        executionMode: "agentic",
        goal: "Fetch market prices and append them to an artifact",
        script: "",
        model: "",
        recipeId: "",
        startAt: null,
        expiresAt: null,
        idempotencyKey: "",
        concurrencyPolicy: "",
        allowedTools: null,
        autoApproveTools: ["save_artifact"],
        maxCostMillicents: 0,
        budgetMillicents: 0,
        maxRuns: 0,
        disableOnFailureCount: 0,
        timeoutSeconds: 0,
        maxToolCalls: 0,
        maxTurns: 0,
      },
    }
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-automation-backend-zero-values",
          name: "create_automation",
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-automation-backend-zero-values",
          output: JSON.stringify(proposal),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="automation-backend-zero-values"
        genUIEnabled
      />
    ))

    expect(screen.getByText("Hourly Market Prices Tracker")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: /^apply$/i })).toBeInTheDocument()
    expect(
      screen.queryByText(/"kind": "automation_proposal"/i)
    ).not.toBeInTheDocument()
  })

  // DITTO-2468: prose that introduces a card stays above it while streaming
  // and after the message finalizes, so finishing does not pop text in above
  // a card that was already on screen.
  it("keeps prose that introduces a card in place when the turn finalizes", () => {
    const parts: ContentV2[] = [
      { type: "text", content: "Let me check your calendar." },
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "lookup", name: "search_web", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "lookup", output: '{"results":[]}' },
      },
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "card", name: "ui_action", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "card",
          output: JSON.stringify({
            kind: "ui_action",
            title: "Review theme",
            description: "Open the interface preferences.",
            action: { type: "open_setting", target: "preferences.theme" },
          }),
        },
      },
    ]
    const [streaming, setStreaming] = createSignal(true)
    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="card-intro"
        compactAssistant
        isMessageStreaming={streaming()}
      />
    ))
    const placement = () => {
      const text = screen.getByText("Let me check your calendar.")
      const card = screen.getByTestId("ui-action-card")
      const toggle = screen.getByRole("button", { name: /Working|Details/ })
      const details = document.getElementById(
        toggle.getAttribute("aria-controls")!
      )
      return {
        text,
        inDetails: !!details?.contains(text),
        aboveCard: !!(
          text.compareDocumentPosition(card) & Node.DOCUMENT_POSITION_FOLLOWING
        ),
      }
    }
    const live = placement()
    expect(live.inDetails).toBe(false)
    expect(live.aboveCard).toBe(true)
    setStreaming(false)
    flush()
    const done = placement()
    expect(done.inDetails).toBe(false)
    expect(done.aboveCard).toBe(true)
    expect(done.text).toBe(live.text)
  })

  describe("answer bubble (DITTO-2635)", () => {
    const uiActionCard = (id: string): ContentV2[] => [
      {
        type: "tool_call",
        content: "",
        toolCall: { id, name: "ui_action", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id,
          output: JSON.stringify({
            kind: "ui_action",
            title: "Review theme",
            description: "Open the interface preferences.",
            action: { type: "open_setting", target: "preferences.theme" },
          }),
        },
      },
    ]
    const searchStep: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "lookup", name: "search_web", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "lookup", output: '{"results":[]}' },
      },
    ]
    const bubbles = () =>
      Array.from(document.querySelectorAll(".chat-answer-bubble"))
    const follows = (a: Element, b: Element) =>
      !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

    it("frames only the final prose, below Details and every card", () => {
      const parts: ContentV2[] = [
        { type: "text", content: "Let me look that up." },
        ...searchStep,
        ...uiActionCard("card"),
        { type: "text", content: "Here is the theme setting." },
      ]
      render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="answer-bubble"
          compactAssistant
          answerBubble
          header={<div data-testid="reply-header">Recalled 3 memories</div>}
        />
      ))
      const [bubble, ...others] = bubbles()
      expect(others).toHaveLength(0)
      expect(bubble).toHaveTextContent("Here is the theme setting.")
      const card = screen.getByTestId("ui-action-card")
      const toggle = screen.getByRole("button", { name: /Details/ })
      const header = screen.getByTestId("reply-header")
      for (const above of [header, toggle, card]) {
        expect(bubble.contains(above)).toBe(false)
        expect(follows(above, bubble)).toBe(true)
      }
    })

    it("moves a settled answer written before its card below the card", () => {
      const parts: ContentV2[] = [
        { type: "text", content: "I've prepared the setting for you." },
        ...uiActionCard("card"),
      ]
      const [streaming, setStreaming] = createSignal(true)
      render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="answer-before-card"
          compactAssistant
          answerBubble
          isMessageStreaming={streaming()}
        />
      ))
      const text = () => screen.getByText("I've prepared the setting for you.")
      const card = () => screen.getByTestId("ui-action-card")
      // Still streaming, more prose may follow the card: leave it in place.
      expect(bubbles()).toHaveLength(0)
      expect(follows(text(), card())).toBe(true)
      setStreaming(false)
      flush()
      expect(bubbles()).toHaveLength(1)
      expect(bubbles()[0]).toHaveTextContent(
        "I've prepared the setting for you."
      )
      expect(follows(card(), bubbles()[0])).toBe(true)
    })

    it("frames nothing without answerBubble", () => {
      render(() => (
        <MessagePartsRenderer
          parts={[{ type: "text", content: "Plain reply." }]}
          keyPrefix="no-bubble"
          compactAssistant
        />
      ))
      expect(screen.getByText("Plain reply.")).toBeInTheDocument()
      expect(bubbles()).toHaveLength(0)
    })

    it("keeps sender label, memory card, progress indicator, and cards unbubbled in consumer chat", () => {
      const [streaming, setStreaming] = createSignal(true)
      const [parts, setParts] = createSignal<ContentV2[]>([
        { type: "text", content: "Checking your settings..." },
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "lookup-live", name: "search_web", args: "{}" },
        },
      ])
      render(() => (
        <MessagePartsRenderer
          parts={parts()}
          keyPrefix="consumer-bubble"
          compactAssistant
          hideToolDetails
          answerBubble
          isMessageStreaming={streaming()}
          liveProgress={{
            summary: "Searching the web",
            icons: [],
            phase: "tools",
            updateId: 1,
            at: Date.now(),
          }}
          header={
            <>
              <div class="chat-assistant-who" data-testid="sender-label">
                Ditto
              </div>
              <div class="chat-memory-card" data-testid="memory-card">
                Remembered
              </div>
            </>
          }
        />
      ))
      // While waiting on tools, progress indicator renders unbubbled.
      expect(bubbles()).toHaveLength(0)
      expect(screen.getByText("Searching the web")).toBeInTheDocument()

      setParts([
        { type: "text", content: "Checking your settings..." },
        ...searchStep,
        ...uiActionCard("consumer-card"),
        { type: "text", content: "All set — here is your answer." },
      ])
      setStreaming(false)
      flush()

      const [bubble, ...others] = bubbles()
      expect(others).toHaveLength(0)
      expect(bubble).toHaveTextContent("All set — here is your answer.")
      expect(bubble).not.toHaveTextContent("Checking your settings...")
      const sender = screen.getByTestId("sender-label")
      const memoryCard = screen.getByTestId("memory-card")
      const card = screen.getByTestId("ui-action-card")
      for (const above of [sender, memoryCard, card]) {
        expect(bubble.contains(above)).toBe(false)
        expect(follows(above, bubble)).toBe(true)
      }
    })
  })

  it("keeps existing cards inline when the Gen UI Backroom flag is off", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-inline-ui-action",
          output: JSON.stringify({
            kind: "ui_action",
            title: "Review theme",
            description: "Open the interface preferences.",
            action: { type: "open_setting", target: "preferences.theme" },
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="inline-ui-action" />
    ))

    expect(screen.getByTestId("ui-action-card")).toBeInTheDocument()
    expect(screen.queryByText("Needs you")).not.toBeInTheDocument()
  })

  it("hides historical gen_ui tool activity when the flag is off", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "call-hidden-gen-ui", name: "gen_ui", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-hidden-gen-ui",
          output: JSON.stringify({
            kind: "gen_ui",
            title: "Hidden generated interface",
          }),
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="hidden-gen-ui" />
    ))

    expect(container).not.toHaveTextContent("Hidden generated interface")
    expect(
      container.querySelector('[data-generative-card-kind="gen_ui"]')
    ).toBeNull()
  })

  it("keeps malformed proposal output in the collapsed generic result view", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-malformed-proposal",
          name: "create_automation",
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-malformed-proposal",
          output: "automation proposal unavailable",
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="malformed-proposal" />
    ))

    const activityToggle = screen.getByRole("button", { name: /Details/i })
    expect(activityToggle).toHaveAttribute("aria-expanded", "false")

    fireEvent.click(activityToggle)
    flush()

    // The unified row's accessible name includes its status label
    // (e.g. "Create Automation Completed"), so match on the prefix.
    const proposalButtons = screen.getAllByRole("button", {
      name: /^Create automation/i,
    })
    expect(
      proposalButtons.every((button) => button.hasAttribute("aria-expanded"))
    ).toBe(true)
    fireEvent.click(proposalButtons[proposalButtons.length - 1])
    flush()

    expect(
      screen.getByText("automation proposal unavailable")
    ).toBeInTheDocument()
  })

  it("uses document-specific metadata for DOCX generation", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-docx",
          name: "generate_docx",
          args: `{"prompt":"Create a decision memo"}`,
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="generate-docx"
        isMessageStreaming
      />
    ))

    openActivity()
    expect(
      screen.getAllByText("Generating Word document...").length
    ).toBeGreaterThan(0)
    expect(container.querySelector('[data-v2-icon="doc"]')).toBeInTheDocument()
    expect(
      container.querySelector('[data-v2-icon="bolt"]')
    ).not.toBeInTheDocument()
  })
})

describe("MessagePartsRenderer Android explicit content placeholder", () => {
  it("does not hide content on native Android when safety metadata is present and safe", () => {
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "Medical guidance discussing suicide prevention resources.",
        safety: {
          flagged: false,
          explicit: false,
          androidDisplayBlocked: false,
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="android-tagged-safe" />
    ))

    expect(
      screen.queryByTestId("android-explicit-message-placeholder")
    ).not.toBeInTheDocument()
    expect(
      screen.getByText(
        "Medical guidance discussing suicide prevention resources."
      )
    ).toBeInTheDocument()
  })

  it("keeps the reply's header when Android hides its content", () => {
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "text",
            content: "Unsafe stored response",
            safety: {
              flagged: true,
              explicit: true,
              androidDisplayBlocked: true,
              code: "moderation_blocked",
            },
          },
        ]}
        keyPrefix="android-explicit-header"
        compactAssistant
        header={<div data-testid="reply-header">GPT-6 Luna</div>}
      />
    ))
    expect(
      screen.getByTestId("android-explicit-message-placeholder")
    ).toBeInTheDocument()
    expect(screen.getByTestId("reply-header")).toBeInTheDocument()
  })

  it("hides backend-flagged stored content on native Android while preserving message actions", async () => {
    const onMore = vi.fn()
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "Unsafe stored response",
        safety: {
          flagged: true,
          explicit: true,
          androidDisplayBlocked: true,
          code: "moderation_blocked",
        },
      },
      {
        type: "image",
        content: "https://example.com/unsafe-image.png",
      },
    ]

    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="android-explicit"
        compactAssistant
        footer={<button onClick={onMore}>More options</button>}
      />
    ))

    expect(
      screen.getByTestId("android-explicit-message-placeholder")
    ).toBeInTheDocument()
    expect(
      screen.getByText(ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE)
    ).toBeInTheDocument()
    expect(
      screen.getByText(ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY)
    ).toBeInTheDocument()
    expect(screen.queryByText("Unsafe stored response")).not.toBeInTheDocument()
    const more = screen.getByRole("button", { name: "More options" })
    await fireEvent.click(more)
    expect(onMore).toHaveBeenCalledOnce()
    expect(
      screen.getAllByRole("button", { name: "More options" })
    ).toHaveLength(1)
    expect(screen.queryByRole("img")).not.toBeInTheDocument()
  })

  it("hides backend-flagged user prompt attachments on native Android", () => {
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "Unsafe prompt",
        safety: {
          flagged: true,
          explicit: true,
          androidDisplayBlocked: true,
          code: "moderation_blocked",
        },
      },
      {
        type: "application/pdf",
        content: "https://example.com/unsafe.pdf",
        originalFilename: "unsafe.pdf",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="android-explicit-input" />
    ))

    expect(
      screen.getByTestId("android-explicit-message-placeholder")
    ).toBeInTheDocument()
    expect(screen.queryByText("Unsafe prompt")).not.toBeInTheDocument()
    expect(screen.queryByText("unsafe.pdf")).not.toBeInTheDocument()
  })

  it("renders explicit-looking stored text on native Android without backend safety metadata", () => {
    platformMock.info.isAndroid = true
    platformMock.isNativePlatform = true
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "He made her come twice before he fucked her.",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="android-untagged" />
    ))

    expect(
      screen.queryByTestId("android-explicit-message-placeholder")
    ).not.toBeInTheDocument()
    expect(
      screen.getByText("He made her come twice before he fucked her.")
    ).toBeInTheDocument()
  })

  it("renders flagged stored content outside native Android", () => {
    const parts: ContentV2[] = [
      {
        type: "text",
        content: "Stored response",
        safety: {
          flagged: true,
          explicit: true,
          androidDisplayBlocked: true,
          code: "moderation_blocked",
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="non-android-explicit" />
    ))

    expect(screen.getByText("Stored response")).toBeInTheDocument()
    expect(
      screen.queryByTestId("android-explicit-message-placeholder")
    ).not.toBeInTheDocument()
  })
})

describe("MessagePartsRenderer artifact tool labels", () => {
  it("uses artifact operation labels for completed create and present calls", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-create",
          name: "artifacts",
          args: `{"operation":"create","path":"test_artifact.md"}`,
        },
      },
      artifactResult("call-create", {
        id: "artifact-1",
        title: "test_artifact.md",
        path: "test_artifact.md",
        revision: 1,
      }),
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-present",
          name: "artifacts",
          args: `{"artifact_id":"artifact-1","operation":"present"}`,
        },
      },
      artifactResult("call-present", {
        id: "artifact-1",
        title: "test_artifact.md",
        path: "test_artifact.md",
        revision: 1,
      }),
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-tools" />
    ))

    expect(screen.getByText("artifact work")).toBeInTheDocument()
    expect(screen.queryByText(/tool calls|responses/)).not.toBeInTheDocument()

    openActivity()

    expect(screen.getByText("Created artifact")).toBeInTheDocument()
    expect(screen.getAllByText("Presented artifact").length).toBeGreaterThan(0)
    expect(screen.queryByText("Updated artifacts")).not.toBeInTheDocument()
  })

  it("preserves the browser entry point for Code Mode screenshot attachments", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="browser-code-image"
        parts={[
          {
            type: "tool_result_image",
            content: "https://images.example/browser.png",
            toolCallResponse: {
              id: "synthetic-browser-observe",
              output: JSON.stringify({
                id: "browser-session",
                viewUrl: "/api/v5/browser/sessions/browser-session/view/",
                page: { title: "Example Domain", url: "https://example.com" },
              }),
            },
          },
        ]}
      />
    ))
    expect(screen.getByText("Open browser")).toBeInTheDocument()
    expect(screen.getByAltText("Browser screenshot")).toHaveAttribute(
      "src",
      "https://images.example/browser.png"
    )
    expect(screen.queryByText("Image generated")).not.toBeInTheDocument()
  })

  it("opens artifact results that only return artifact_id", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-present",
          name: "artifacts",
          args: `{"artifact_id":"artifact-1","operation":"present"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-present",
          output: JSON.stringify({
            artifact_id: "artifact-1",
            operation: "present",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-present" />
    ))

    openActivity()

    expect(screen.getAllByText("Presented artifact").length).toBeGreaterThan(0)
    fireEvent.click(screen.getByText("Open"))
    flush()
    expect(mockViewArtifact).toHaveBeenCalledWith("artifact-1")
  })

  it("opens listed artifact results that only provide artifactURI", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-list",
          name: "artifacts",
          args: `{"operation":"list"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-list",
          output: JSON.stringify({
            artifacts: [
              {
                artifactURI: "ditto://artifact/agent-1/artifact-uri",
                title: "URI artifact",
                path: "docs/uri-artifact.md",
              },
            ],
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-list-uri" />
    ))

    openActivity()
    fireEvent.click(
      screen.getByRole("button", { name: "Toggle artifact result details" })
    )
    flush()

    const itemButton = screen
      .getByText("docs/uri-artifact.md")
      .closest("button")
    expect(itemButton).not.toBeNull()
    expect(itemButton).not.toBeDisabled()
    fireEvent.click(itemButton!)
    flush()

    expect(mockViewArtifact).toHaveBeenCalledWith("artifact-uri", "agent-1")
  })

  it("renders artifact tool errors as error results", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-error",
          name: "artifacts",
          args: `{"operation":"delete"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-error",
          output: JSON.stringify({
            error: 'unsupported artifacts operation "delete"',
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="artifact-error" />
    ))

    openActivity()

    expect(screen.getByText("Artifact error")).toBeInTheDocument()
    expect(
      screen.getAllByText('unsupported artifacts operation "delete"').length
    ).toBeGreaterThan(0)
    expect(screen.queryByText("Research results")).not.toBeInTheDocument()
  })
})

describe("MessagePartsRenderer tool call statuses", () => {
  const mcpCall = (id: string): ContentV2 => ({
    type: "tool_call",
    content: "",
    toolCall: {
      id,
      name: "github__pull_request_read",
      args: `{"pullNumber":42}`,
    },
  })

  it("shows the sibling message for boolean MCP error envelopes, never 'true'", () => {
    const parts: ContentV2[] = [
      mcpCall("call-mcp-err"),
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-mcp-err",
          output: JSON.stringify({ error: true, message: "rate limited" }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="mcp-bool-error" />
    ))
    openActivity()

    expect(
      screen.getByText("Github: Pull Request Read error")
    ).toBeInTheDocument()
    expect(screen.getAllByText("rate limited").length).toBeGreaterThan(0)
    expect(screen.queryByText("true")).not.toBeInTheDocument()
    expect(screen.getByText(/1 failed/)).toBeInTheDocument()
  })

  it("treats error:false payloads as successes, absorbed into the call row", () => {
    const parts: ContentV2[] = [
      mcpCall("call-mcp-ok"),
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-mcp-ok",
          output: JSON.stringify({ result: { error: false, state: "open" } }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="mcp-error-false" />
    ))
    openActivity()

    // One unified row plus the group summary label — no duplicate standalone
    // result card, and nothing rendered as an error.
    expect(screen.getAllByText("Github: Pull Request Read")).toHaveLength(2)
    expect(screen.getByLabelText("Completed")).toBeInTheDocument()
    expect(
      screen.queryByText("Github: Pull Request Read error")
    ).not.toBeInTheDocument()
    expect(screen.queryByText(/failed/)).not.toBeInTheDocument()
  })

  it("marks calls without results as 'no result' on finalized messages instead of running forever", () => {
    const parts: ContentV2[] = [mcpCall("call-orphan")]

    render(() => <MessagePartsRenderer parts={parts} keyPrefix="mcp-orphan" />)

    // Finalized message: summary reads Details, not Working.
    expect(screen.getByRole("button", { name: /Details/i })).toBeInTheDocument()
    openActivity()
    expect(screen.getByText("No result recorded")).toBeInTheDocument()
    expect(screen.getByLabelText("No result")).toBeInTheDocument()
  })

  it.each([
    ["personal_github_submit_review", "GitHub review"],
    ["personal_github_merge_pull_request", "Merge pull request"],
  ])("tells a finished %s from a prepared one", (name, label) => {
    const parts = (output: string): ContentV2[] => [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "call-pr", name, args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "call-pr", output },
      },
    ]
    render(() => (
      <MessagePartsRenderer
        parts={parts(JSON.stringify({ receipt: { state: "OK" }, done: true }))}
        keyPrefix="pr-done"
      />
    ))
    openActivity()
    expect(screen.getAllByText(label).length).toBeGreaterThan(0)
    expect(screen.getByLabelText("Completed")).toBeInTheDocument()
    expect(screen.queryByText("Draft prepared")).toBeNull()
    cleanup()

    render(() => (
      <MessagePartsRenderer
        parts={parts(JSON.stringify({ state: "waiting" }))}
        keyPrefix="pr-draft"
      />
    ))
    openActivity()
    expect(screen.getByText("Draft prepared")).toBeInTheDocument()
    expect(screen.queryByLabelText("Completed")).toBeNull()
  })

  it("registers completion for empty tool outputs", () => {
    const parts: ContentV2[] = [
      mcpCall("call-empty"),
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "call-empty", output: "" },
      },
    ]

    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="mcp-empty"
        isMessageStreaming
      />
    ))
    openActivity()

    expect(screen.getByLabelText("Completed")).toBeInTheDocument()
    expect(screen.queryByLabelText("Running")).not.toBeInTheDocument()
  })

  it("collapses failed standalone tool calls by default and expands to full error details", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "mc-fail-collapse",
          name: "github__pull_request_read",
          args: `{"pullNumber":99}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "mc-fail-collapse",
          output: JSON.stringify({
            error: {
              code: "rate_limited",
              message: "API rate limit exceeded for installation token",
              hint: "Wait 60 seconds and retry the request.",
            },
          }),
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="failed-standalone-collapse"
        compactAssistant
        hideToolDetails
      />
    ))

    const card = container.querySelector('[data-tool-status="error"]')
    expect(card).not.toBeNull()
    expect(card?.className).toContain("border-red-200")
    expect(card?.className).toContain("bg-red-50")

    const trigger = screen.getByRole("button", {
      name: /Github: Pull Request Read error/i,
    })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByLabelText("Failed")).toBeInTheDocument()

    const summary = container.querySelector("[data-tool-error-summary]")
    expect(summary).not.toBeNull()
    expect(summary?.className).toContain("truncate")
    expect(summary?.textContent).toBe(
      "rate_limited: API rate limit exceeded for installation token"
    )
    // Full error details (hint and Error body section) are hidden while collapsed.
    expect(
      screen.queryByText("Wait 60 seconds and retry the request.")
    ).not.toBeInTheDocument()

    fireEvent.click(trigger)
    flush()

    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText("API rate limit exceeded for installation token")
    ).toBeInTheDocument()
    expect(screen.getByText("rate_limited")).toBeInTheDocument()
    expect(
      screen.getByText("Wait 60 seconds and retry the request.")
    ).toBeInTheDocument()

    // Collapsing again hides the full error body.
    fireEvent.click(trigger)
    flush()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(
      screen.queryByText("Wait 60 seconds and retry the request.")
    ).not.toBeInTheDocument()
  })

  it("collapses orphan failed tool results with originToolName by default and expands cleanly", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "orphan-err-1",
          originToolName: "google_calendar__list_events",
          output: JSON.stringify({
            error: {
              code: "upstream_unavailable",
              message: "Calendar API returned 503 Service Unavailable",
            },
            hint: "Try again in a minute.",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="orphan-err-collapse" />
    ))
    openActivity()

    const trigger = screen.getByRole("button", {
      name: /Google Calendar: List Events error/i,
    })
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByLabelText("Failed")).toBeInTheDocument()
    expect(screen.queryByText("Try again in a minute.")).not.toBeInTheDocument()

    fireEvent.click(trigger)
    flush()

    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(
      screen.getByText("Calendar API returned 503 Service Unavailable")
    ).toBeInTheDocument()
    expect(screen.getByText("Try again in a minute.")).toBeInTheDocument()
  })

  it("keeps orphan run_code errors on the dedicated Output card so console logs are preserved", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "orphan-run-code-1",
          originToolName: "run_code",
          output: JSON.stringify({
            return: null,
            console: "step 1 ok before crash",
            error: "ReferenceError: missingVar is not defined",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="orphan-run-code-err" />
    ))
    openActivity()

    const outputToggle = screen.getByRole("button", { name: /^Output/i })
    expect(outputToggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByLabelText("Failed")).toBeInTheDocument()
    expect(screen.queryByText("Run Code error")).not.toBeInTheDocument()
    expect(screen.queryByText(/step 1 ok before crash/)).not.toBeInTheDocument()

    fireEvent.click(outputToggle)
    flush()

    expect(outputToggle).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText(/step 1 ok before crash/)).toBeInTheDocument()
    expect(
      screen.getAllByText(/ReferenceError: missingVar is not defined/).length
    ).toBeGreaterThan(0)
  })

  it("truncates long and multi-line error text in the collapsed row and reveals full text on expand", () => {
    const longSingleLine =
      "Upstream connector timed out while enumerating repository pull requests across all configured organizations after 30000ms without receiving response headers (request-tail-marker-991)"
    const multilineError = [
      "Database query failed: permission denied for schema analytics",
      "Detail: role readonly_agent lacks USAGE privilege",
      "Stack: at executeQuery (/srv/db.ts:142:9)",
    ].join("\n")

    const parts: ContentV2[] = [
      mcpCall("call-long-err"),
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-long-err",
          output: JSON.stringify({ error: longSingleLine }),
        },
      },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-multi-err",
          name: "search_web",
          args: `{"query":"status"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-multi-err",
          output: JSON.stringify({ error: multilineError }),
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="failed-long-truncate" />
    ))
    openActivity()

    const triggers = [
      screen.getByRole("button", { name: /Github: Pull Request Read error/i }),
      screen.getByRole("button", { name: /Search Web error/i }),
    ]
    for (const trigger of triggers) {
      expect(trigger).toHaveAttribute("aria-expanded", "false")
    }

    const summaries = container.querySelectorAll("[data-tool-error-summary]")
    expect(summaries).toHaveLength(2)
    expect(summaries[0]?.className).toContain("truncate")
    expect(summaries[0]?.textContent?.endsWith("…")).toBe(true)
    expect(summaries[0]?.textContent?.length).toBeLessThanOrEqual(120)
    expect(summaries[0]?.textContent).not.toContain("request-tail-marker-991")

    expect(summaries[1]?.className).toContain("truncate")
    expect(summaries[1]?.textContent).toBe(
      "Database query failed: permission denied for schema analytics…"
    )
    // Tail and subsequent lines are hidden until expanded.
    expect(
      screen.queryByText(/request-tail-marker-991/)
    ).not.toBeInTheDocument()
    expect(
      screen.queryByText(/at executeQuery \(\/srv\/db\.ts:142:9\)/)
    ).not.toBeInTheDocument()

    // Expand both cards and confirm full error text + input arguments are shown.
    fireEvent.click(triggers[0]!)
    fireEvent.click(triggers[1]!)
    flush()

    expect(triggers[0]).toHaveAttribute("aria-expanded", "true")
    expect(triggers[1]).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByText(longSingleLine)).toBeInTheDocument()
    expect(
      screen.getByText(/at executeQuery \(\/srv\/db\.ts:142:9\)/)
    ).toBeInTheDocument()
    expect(
      container.querySelector('[data-tool-call-arguments="call-long-err"]')
        ?.textContent
    ).toContain('"pullNumber":42')
  })

  it("keeps both code and error message visible in the collapsed summary when the error code is long", () => {
    const longCode = `ERR_UPSTREAM_CONNECTOR_${"VERY_LONG_SUBSYSTEM_SEGMENT_".repeat(5)}TIMEOUT`
    const message = "Permission denied for workspace repository"
    const parts: ContentV2[] = [
      mcpCall("call-long-code"),
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-long-code",
          output: JSON.stringify({
            error: {
              code: longCode,
              message,
            },
          }),
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="failed-long-code" />
    ))
    openActivity()

    const summary = container.querySelector("[data-tool-error-summary]")
    expect(summary).not.toBeNull()
    expect(summary?.textContent?.length).toBeLessThanOrEqual(120)
    expect(summary?.textContent).toContain("ERR_UPSTREAM_CONNECTOR_")
    expect(summary?.textContent).toContain(message)

    // Expanding still reveals the full untruncated code and message.
    const trigger = screen.getByRole("button", {
      name: /Github: Pull Request Read error/i,
    })
    fireEvent.click(trigger)
    flush()
    expect(screen.getByText(longCode)).toBeInTheDocument()
    expect(screen.getByText(message)).toBeInTheDocument()
  })

  it("keeps successful and failed tool call rows distinctly styled while both collapse by default", () => {
    const parts: ContentV2[] = [
      mcpCall("call-ok"),
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-ok",
          output: JSON.stringify({ result: { merged: true } }),
        },
      },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-bad",
          name: "search_web",
          args: `{"query":"outage"}`,
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-bad",
          output: JSON.stringify({ error: "Gateway timeout" }),
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="ok-vs-failed-styling" />
    ))
    openActivity()

    const doneCard = container.querySelector('[data-tool-status="done"]')
    const errorCard = container.querySelector('[data-tool-status="error"]')
    expect(doneCard).not.toBeNull()
    expect(errorCard).not.toBeNull()

    expect(doneCard?.className).toContain("bg-muted/30")
    expect(doneCard?.className).not.toContain("bg-red-50")
    expect(errorCard?.className).toContain("bg-red-50")
    expect(errorCard?.className).toContain("border-red-200")

    const okTrigger = within(doneCard as HTMLElement).getByRole("button")
    const errTrigger = within(errorCard as HTMLElement).getByRole("button")
    expect(okTrigger).toHaveAttribute("aria-expanded", "false")
    expect(errTrigger).toHaveAttribute("aria-expanded", "false")
    expect(
      within(doneCard as HTMLElement).getByLabelText("Completed")
    ).toBeInTheDocument()
    expect(
      within(errorCard as HTMLElement).getByLabelText("Failed")
    ).toBeInTheDocument()

    // Expanding the successful card still reveals its input and result unchanged.
    fireEvent.click(okTrigger)
    flush()
    expect(okTrigger).toHaveAttribute("aria-expanded", "true")
    expect(
      within(doneCard as HTMLElement).getByText(/"merged": true/)
    ).toBeInTheDocument()
  })
})

describe("MessagePartsRenderer attachments", () => {
  const wordPart: ContentV2 = {
    type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    content: "https://storage.example/word?signature=fixture",
    originalFilename: "Quarterly report.docx",
  }

  it("opens a saved Word attachment in the artifact viewer", () => {
    mockViewArtifact.mockClear()
    mockHandleImageClick.mockClear()
    render(() => (
      <MessagePartsRenderer
        parts={[{ ...wordPart, artifactId: "word-artifact" }]}
        keyPrefix="word-artifact"
      />
    ))
    fireEvent.click(
      screen.getByRole("button", {
        name: "Open Word document: Quarterly report.docx",
      })
    )
    expect(mockViewArtifact).toHaveBeenCalledWith("word-artifact")
    expect(mockHandleImageClick).not.toHaveBeenCalled()
  })

  it("downloads an unenriched Word attachment once while pending", async () => {
    let finish!: () => void
    wordDownloadMock.mockReset().mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )
    mockHandleImageClick.mockClear()
    render(() => (
      <MessagePartsRenderer parts={[wordPart]} keyPrefix="word-download" />
    ))
    const button = screen.getByRole("button", {
      name: "Download Word document: Quarterly report.docx",
    })
    fireEvent.click(button)
    fireEvent.click(button)
    flush()
    expect(button).toBeDisabled()
    await waitFor(() => expect(wordDownloadMock).toHaveBeenCalled())
    expect(wordDownloadMock).toHaveBeenCalledExactlyOnceWith(
      wordPart.content,
      wordPart.originalFilename
    )
    expect(mockHandleImageClick).not.toHaveBeenCalled()
    finish()
    await waitFor(() => expect(button).not.toBeDisabled())
  })

  it("reports a failed Word download and allows retry", async () => {
    const error = new TypeError("private transport detail")
    wordDownloadMock
      .mockReset()
      .mockRejectedValueOnce(error)
      .mockResolvedValue(undefined)
    saveAsWorkflowMock.notifyError.mockClear()
    render(() => (
      <MessagePartsRenderer
        parts={[{ ...wordPart, originalFilename: undefined }]}
        keyPrefix="word-retry"
      />
    ))
    const button = screen.getByRole("button", {
      name: "Download Word document: document.docx",
    })
    fireEvent.click(button)
    await waitFor(() =>
      expect(saveAsWorkflowMock.notifyError).toHaveBeenCalledWith(
        error,
        expect.any(Function),
        expect.objectContaining({
          operation: "Couldn't download the file",
          onRetry: expect.any(Function),
        })
      )
    )
    expect(screen.queryByText(error.message)).not.toBeInTheDocument()
    fireEvent.click(button)
    await waitFor(() => expect(wordDownloadMock).toHaveBeenCalledTimes(2))
    expect(wordDownloadMock).toHaveBeenLastCalledWith(
      wordPart.content,
      "document.docx"
    )
    await waitFor(() => expect(button).not.toBeDisabled())
  })

  it.each([
    ["text/markdown", "Markdown file", "pasted.md"],
    ["text/markdown", "Markdown file", "pasted text"],
    ["text/markdown", "Markdown file", "notes.markdown"],
    ["text/markdown", "Text file", "QA notes.TXT"],
    ["text/markdown", "Text file", "server.log"],
    ["text/markdown", "Text file", "settings.ini"],
    ["text/csv", "CSV file", "data.csv"],
    ["application/pdf", "PDF", "report.pdf"],
  ])(
    "preserves %s metadata when opening a URL-only attachment",
    (type, kind, filename) => {
      mockHandleImageClick.mockClear()
      render(() => (
        <MessagePartsRenderer
          parts={[
            {
              type: type as ContentV2["type"],
              content: "https://storage.example/download?id=123",
              originalFilename: filename,
            },
          ]}
          keyPrefix="url-attachment"
        />
      ))
      fireEvent.click(screen.getByLabelText("Open " + kind + ": " + filename))
      flush()
      expect(mockHandleImageClick).toHaveBeenCalledWith(
        "https://storage.example/download?id=123",
        { contentType: type, filename }
      )
    }
  )

  it("routes materialized PDF chat parts to viewArtifact only when artifact_link_refresh is enabled", () => {
    const parts: ContentV2[] = [
      {
        type: "application/pdf",
        content:
          "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Signature=expired",
        originalFilename: "report.pdf",
        artifactId: "art-pdf-42",
      },
    ]

    setTestFlags({})
    mockHandleImageClick.mockClear()
    mockViewArtifact.mockClear()

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="pdf-artifact-off" />
    ))
    fireEvent.click(screen.getByLabelText("Open PDF: report.pdf"))
    flush()
    expect(mockViewArtifact).not.toHaveBeenCalled()
    expect(mockHandleImageClick).toHaveBeenCalledWith(parts[0]!.content, {
      contentType: "application/pdf",
      filename: "report.pdf",
    })

    cleanup()
    setTestFlags({ artifact_link_refresh: true })
    mockHandleImageClick.mockClear()
    mockViewArtifact.mockClear()

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="pdf-artifact-on" />
    ))
    fireEvent.click(screen.getByLabelText("Open PDF: report.pdf"))
    flush()
    expect(mockViewArtifact).toHaveBeenCalledExactlyOnceWith("art-pdf-42")
    expect(mockHandleImageClick).not.toHaveBeenCalled()
    setTestFlags({})
  })

  describe("supported audio attachments", () => {
    const filenames: Record<AudioMimeType, string> = {
      "audio/aac": "voice.aac",
      "audio/flac": "recording.flac",
      "audio/m4a": "iphone-recording.m4a",
      "audio/mp3": "voice.mp3",
      "audio/mp4": "voice.mp4",
      "audio/mpeg": "voice.mpeg",
      "audio/mpga": "voice.mpga",
      "audio/ogg": "voice.ogg",
      "audio/opus": "voice.opus",
      "audio/pcm": "voice.pcm",
      "audio/wav": "voice.wav",
      "audio/webm": "voice.webm",
      "audio/x-aac": "legacy.aac",
      "audio/x-m4a": "legacy.m4a",
      "audio/x-wav": "legacy.wav",
    }

    it.each(Object.entries(filenames))(
      "keeps a stored %s attachment visible with its original filename and URL",
      (type, filename) => {
        const url = "https://storage.example/download?id=audio&signature=test"
        const part = ContentV2Schema.parse({
          type,
          content: url,
          originalFilename: filename,
        })
        const { container } = render(() => (
          <MessagePartsRenderer parts={[part]} keyPrefix="supported-audio" />
        ))
        expect(screen.getByText(filename)).toBeInTheDocument()
        const audio = container.querySelector("audio")
        expect(audio).toHaveAttribute("src", url)
        expect(audio).toHaveAttribute("preload", "metadata")
        expect(within(audio!.parentElement!).getByRole("button")).toBeEnabled()
      }
    )
  })

  it("renders Markdown attachments as documents", () => {
    const parts: ContentV2[] = [
      {
        type: "text/markdown",
        content: "https://example.com/notes.md",
        originalFilename: "notes.md",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="markdown-attachment" />
    ))

    expect(screen.getByText("Markdown file")).toBeInTheDocument()
    expect(screen.getByText("notes.md")).toBeInTheDocument()
    expect(
      screen.getByLabelText("Open Markdown file: notes.md")
    ).toBeInTheDocument()
  })

  it("opens a Markdown attachment with an artifactId as an editable artifact", () => {
    mockViewArtifact.mockClear()
    const parts: ContentV2[] = [
      {
        type: "text/markdown",
        content: "https://example.com/notes.md",
        originalFilename: "notes.md",
        artifactId: "art-123",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="markdown-editable" />
    ))

    fireEvent.click(screen.getByLabelText("Open Markdown file: notes.md"))
    flush()
    expect(mockViewArtifact).toHaveBeenCalledWith("art-123")
  })

  it("makes a plain single image focusable and preserves its lightbox action", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="single"
        parts={[{ type: "image", content: "/plain.png", alt: "Plain image" }]}
      />
    ))
    const opener = screen.getByRole("button", {
      name: "Open image: Plain image",
    })
    opener.focus()
    expect(opener).toHaveFocus()
    fireEvent.click(opener)
    expect(mockHandleImageClick).toHaveBeenCalledWith("/plain.png")
    expect(mockViewArtifact).not.toHaveBeenCalled()
  })

  it.each([
    [{ originalFilename: "green.png" }, "Open image: green.png", "green.png"],
    [{}, "Open image attachment", "Image"],
  ])("names a sent picture without alt text (%o)", (part, label, alt) => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="in"
        parts={[{ type: "image", content: "/sent.png", ...part }]}
      />
    ))
    expect(screen.getByRole("button", { name: label })).toBeInTheDocument()
    expect(screen.getByAltText(alt)).toBeInTheDocument()
  })

  it("keeps an artifact-backed single image on the file preview route", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="saved"
        parts={[
          {
            type: "image",
            content: "/saved.png",
            alt: "Saved image",
            artifactId: "saved-artifact",
          },
        ]}
      />
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Open image: Saved image" })
    )
    expect(mockViewArtifact).toHaveBeenCalledWith("saved-artifact")
    expect(mockHandleImageClick).not.toHaveBeenCalled()
  })

  it("reserves a fixed frame for single image attachments", () => {
    const parts: ContentV2[] = [
      {
        type: "image",
        content: "/assets/simulator/slow-portrait.svg",
        alt: "Portrait attachment",
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="single-image" />
    ))

    const image = screen.getByAltText("Portrait attachment")
    const frame = image.closest("[data-chat-image-frame]")

    expect(frame).toBeInTheDocument()
    expect(frame).toHaveClass("w-72", "sm:w-[28rem]")
    expect(frame?.getAttribute("style")).toContain("aspect-ratio: 4 / 3")
    expect(image).toHaveClass("h-full", "w-full", "object-contain")
  })

  it("reserves one fixed frame for mixed-dimension image galleries", () => {
    const parts: ContentV2[] = [
      {
        type: "image",
        content: "/assets/simulator/slow-wide.svg",
        alt: "Wide attachment",
      },
      {
        type: "image",
        content: "/assets/simulator/slow-portrait.svg",
        alt: "Portrait attachment",
      },
      {
        type: "image",
        content: "/assets/simulator/slow-square.svg",
        alt: "Square attachment",
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="gallery-image" />
    ))

    expect(
      screen.getByRole("region", { name: "Image carousel with 3 images" })
    ).toBeInTheDocument()
    const frames = container.querySelectorAll("[data-chat-image-frame]")
    expect(frames).toHaveLength(1)
    expect(frames[0]).toHaveClass("rounded-md", "border")
    expect(frames[0]?.getAttribute("style")).toContain("aspect-ratio: 4 / 3")
    for (const image of screen.getAllByRole("img")) {
      expect(image).toHaveClass("h-full", "w-full", "object-contain")
    }
  })
})

it("renders generated images unwrapped at their natural aspect ratio", () => {
  const { container } = render(() => (
    <MessagePartsRenderer
      keyPrefix="generated-image"
      parts={[
        {
          type: "tool_result_image",
          content: "https://images.example/montreal.png",
          toolCallResponse: {
            id: "create-image-1",
            output: JSON.stringify({
              title: "Montreal with a Giant Crescent Roll",
              artifactId: "artifact-1",
            }),
          },
        },
      ]}
    />
  ))

  const image = screen.getByAltText("Montreal with a Giant Crescent Roll")

  expect(container.querySelector("[data-chat-image-frame]")).toBeNull()
  expect(image).toHaveClass("block", "h-auto", "max-w-full")
  expect(image).toHaveClass("max-h-[min(70dvh,38rem)]")
})

it.each([
  ["data:image/png;base64,cGFydGlhbA==", "Generating image..."],
  ["https://images.example/complete.png", "Image generation completed"],
])(
  "includes generated-image status in the toggle name for %s",
  (content, status) => {
    const { container } = render(() => (
      <MessagePartsRenderer
        compactAssistant
        keyPrefix={`image-status-${status}`}
        parts={[
          {
            type: "tool_result_image",
            content,
            toolCallResponse: {
              id: `image-status-${status}`,
              output: JSON.stringify({ title: "Status image" }),
            },
          },
        ]}
      />
    ))

    const disclosure = container.querySelector(
      ".chat-generated-image-disclosure"
    )!
    const toggle = disclosure.querySelector(".chat-generated-image-toggle")
    expect(disclosure.querySelectorAll("button")).toHaveLength(1)
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle).toHaveAccessibleName(`Status image ${status}`)
  }
)

it("labels a presented PDF thumbnail and opens the original file", () => {
  const artifactId = "11111111-1111-4111-8111-111111111111"
  render(() => (
    <MessagePartsRenderer
      keyPrefix="presented-pdf"
      compactAssistant
      parts={[
        {
          type: "tool_result_image",
          content: "https://example.com/thumbnail.png",
          toolCallResponse: {
            id: "present-pdf",
            output: JSON.stringify({
              title: "Report",
              pdfPreview: true,
              artifactId,
              agentId: "main",
            }),
          },
        },
      ]}
    />
  ))
  expect(screen.getByRole("button", { name: "Report PDF" })).toBeVisible()
  expect(screen.queryByText("Image generation completed")).toBeNull()
  fireEvent.click(screen.getByRole("button", { name: "Report" }))
  flush()
  expect(mockViewArtifact).toHaveBeenCalledWith(artifactId, "main")
})

it("places generated-image artifact actions in the message utility row", () => {
  const artifactId = "11111111-1111-4111-8111-111111111111"
  const { container } = render(() => (
    <MessagePartsRenderer
      keyPrefix="generated-image-actions"
      compactAssistant
      parts={[
        {
          type: "tool_result_image",
          content: "https://images.example/montreal.png",
          toolCallResponse: {
            id: "create-image-2",
            output: JSON.stringify({
              title: "Montreal with a Giant Crescent Roll",
              artifactId,
            }),
          },
        },
      ]}
      footer={<button>Copy answer</button>}
    />
  ))

  const utilityRow = container.querySelector(".chat-response-utility-row")
  const openArtifact = screen.getByRole("button", {
    name: "Open artifact Montreal with a Giant Crescent Roll",
  })
  expect(utilityRow).toContainElement(
    screen.getByRole("button", { name: "Copy answer" })
  )
  expect(utilityRow).toContainElement(openArtifact)
  expect(openArtifact).toHaveClass("chat-image-result-open")
  expect(container.querySelector(".bg-green-50")).toBeNull()
  expect(container.querySelector("[data-chat-image-frame]")).toBeNull()

  fireEvent.click(openArtifact)
  flush()
  expect(mockViewArtifact).toHaveBeenCalledWith(artifactId)
})

it("uses metadata agent scope for generated-image navigation", () => {
  const artifactId = "11111111-1111-4111-8111-111111111111"
  render(() => (
    <MessagePartsRenderer
      keyPrefix="scoped-generated-image"
      compactAssistant
      parts={[
        {
          type: "tool_result_image",
          content: "https://images.example/scoped.png",
          toolCallResponse: {
            id: "scoped-image",
            output: JSON.stringify({
              title: "Scoped image",
              artifactId,
              agentId: "agent-42",
            }),
          },
        },
      ]}
    />
  ))
  fireEvent.click(
    screen.getByRole("button", { name: "Open artifact Scoped image" })
  )
  flush()
  expect(mockViewArtifact).toHaveBeenLastCalledWith(artifactId, "agent-42")
  fireEvent.click(screen.getByAltText("Scoped image"))
  flush()
  expect(mockViewArtifact).toHaveBeenLastCalledWith(artifactId, "agent-42")
})

it("keeps the ordinary footer layout when an image has no artifact action", () => {
  const { container } = render(() => (
    <MessagePartsRenderer
      keyPrefix="generated-image-without-artifact"
      compactAssistant
      parts={[
        {
          type: "tool_result_image",
          content: "https://images.example/standalone.png",
          toolCallResponse: {
            id: "standalone-image",
            output: JSON.stringify({ title: "Standalone image" }),
          },
        },
      ]}
      footer={<button>Copy answer</button>}
    />
  ))
  expect(screen.getByRole("button", { name: "Copy answer" })).toBeVisible()
  expect(container.querySelector(".chat-response-utility-row")).toBeNull()
})

it("keeps the generated-image footer mounted as artifact metadata arrives and disappears", () => {
  const artifactId = "11111111-1111-4111-8111-111111111111"
  const imagePart = (id?: string): ContentV2 => ({
    type: "tool_result_image",
    content: "https://images.example/streaming.png",
    toolCallResponse: {
      id: "streaming-image",
      output: JSON.stringify({ title: "Streaming image", artifactId: id }),
    },
  })
  const [parts, setParts] = createSignal<ContentV2[]>([imagePart()])
  const { container } = render(() => (
    <MessagePartsRenderer
      keyPrefix="streaming-image-footer"
      compactAssistant
      parts={parts()}
      footer={<button>Copy answer</button>}
    />
  ))

  const footer = screen.getByRole("button", { name: "Copy answer" })
  expect(container.querySelector(".chat-response-utility-row")).toBeNull()

  setParts([imagePart(artifactId)])
  flush()
  const utilityRow = container.querySelector(".chat-response-utility-row")
  expect(utilityRow).toContainElement(footer)
  expect(utilityRow).toContainElement(
    screen.getByRole("button", { name: "Open artifact Streaming image" })
  )
  expect(screen.getByRole("button", { name: "Copy answer" })).toBe(footer)

  setParts([imagePart()])
  flush()
  expect(container.querySelector(".chat-response-utility-row")).toBeNull()
  expect(screen.getByRole("button", { name: "Copy answer" })).toBe(footer)
  expect(
    screen.queryByRole("button", { name: "Open artifact Streaming image" })
  ).toBeNull()
})

it("keeps the keyboard-accessible artifact card outside compact assistant mode", () => {
  const artifactId = "11111111-1111-4111-8111-111111111111"
  render(() => (
    <MessagePartsRenderer
      keyPrefix="full-image-artifact"
      parts={[
        {
          type: "tool_result_image",
          content: "https://images.example/image.png",
          toolCallResponse: {
            id: "image",
            output: JSON.stringify({ title: "Generated image", artifactId }),
          },
        },
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: "present",
            name: "artifacts",
            args: JSON.stringify({
              artifact_id: artifactId,
              operation: "present",
            }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "present",
            output: JSON.stringify({
              artifact_id: artifactId,
              operation: "present",
            }),
          },
        },
      ]}
    />
  ))
  openActivity()
  fireEvent.click(screen.getByText("Open"))
  flush()
  expect(mockViewArtifact).toHaveBeenCalledWith(artifactId)
})

describe("MessagePartsRenderer run_code rendering", () => {
  it("shows the code with a Code label and a labeled Output/Result/Console", async () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-1",
          name: "run_code",
          args: JSON.stringify({ code: "return 6 * 7;" }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-1",
          output: JSON.stringify({
            return: 42,
            console: "hello from console",
            tool_calls: 0,
          }),
        },
      },
    ]

    render(() => <MessagePartsRenderer parts={parts} keyPrefix="run-code" />)

    // Expand the activity group, then the individual run_code call.
    openActivity()
    const ranCodeButtons = screen.getAllByRole("button", { name: /Ran code/i })
    // Click the inner run_code call toggle (not the outer activity row).
    fireEvent.click(ranCodeButtons[ranCodeButtons.length - 1])
    flush()

    // The call renders the JS source under a "Code" label (not raw JSON args).
    expect(await screen.findByText("Code")).toBeInTheDocument()
    const renderedCode = await screen.findByTestId("code-mode-source")
    expect(renderedCode.textContent).toContain("return 6 * 7;")

    const outputToggle = screen.getByRole("button", { name: "Output" })
    expect(outputToggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText("hello from console")).not.toBeInTheDocument()
    fireEvent.click(outputToggle)
    flush()
    expect(outputToggle).toHaveAttribute("aria-expanded", "true")
    // Opening the result distinguishes Output / Result / Console.
    expect(screen.getByText("Output")).toBeInTheDocument()
    expect(screen.getByText("Result")).toBeInTheDocument()
    expect(await screen.findByText("42")).toBeInTheDocument()
    expect(screen.getByText("Console")).toBeInTheDocument()
    expect(screen.getByText("hello from console")).toBeInTheDocument()
  })

  it("surfaces the live browser a Code Mode script opened", () => {
    const session = {
      id: "session-1",
      viewUrl: "/api/v5/browser/sessions/session-1/view/",
      page: { title: "Ditto", url: "https://heyditto.ai" },
    }
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-3",
          name: "run_code",
          args: JSON.stringify({
            code: 'return mcp.browser_navigate({action:"open"});',
          }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-3",
          output: JSON.stringify({ return: session, console: "" }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="run-code-browser" />
    ))

    // V2 places interactive results outside the activity disclosure, so the
    // browser card remains visible even when the tool-call log is collapsed.
    expect(
      screen
        .getByText("Remote browser ready")
        .closest("[data-chat-card=activity]")
    ).toBeNull()
    expect(screen.getByText("Remote browser ready")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open browser" })
    ).toBeInTheDocument()
    // The raw envelope stays available underneath.
    expect(screen.getByText("Output")).toBeInTheDocument()
  })

  it("surfaces the live browser when the script returned only a title", () => {
    // ditto-assistant/backend#2659 attaches the session as `browser` because a
    // script that replies with a page title leaves nothing in `return`.
    const session = {
      id: "session-2",
      viewUrl: "/api/v5/browser/sessions/session-2/view/",
      page: { title: "DittoBench", url: "https://heyditto.ai/dittobench" },
    }
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-4",
          name: "run_code",
          args: JSON.stringify({
            code: "const r = mcp.browser_navigate({}); return r.page.title;",
          }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-4",
          output: JSON.stringify({
            return: "DittoBench",
            console: "",
            browser: session,
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="run-code-envelope" />
    ))

    expect(screen.getByText("Remote browser ready")).toBeInTheDocument()
    expect(
      screen.getByRole("button", { name: "Open browser" })
    ).toBeInTheDocument()
    expect(screen.getAllByText("DittoBench")).toHaveLength(1)
    fireEvent.click(screen.getByRole("button", { name: "Output" }))
    flush()
    // Twice: the card names the page, and the envelope below still shows what
    // the script actually returned.
    expect(screen.getAllByText("DittoBench")).toHaveLength(2)
  })

  // FB-113: in a chat reply the browser card is the only thing a browser
  // script puts in the answer; its envelope (session id, view ticket,
  // console, /results paths) is tool detail the person never sees.
  for (const [hideToolDetails, consoleText] of [
    [true, "navigated to example.com"],
    [false, "navigated to example.com"],
    // A script at the 64 KiB output cap: console + return alone fill
    // MAX_INLINE_TOOL_RESULT_CHARS, so the envelope with its browser and
    // files fields is over it and used to fall to "Large tool result".
    [true, "navigated to example.com\n" + "x".repeat(64 * 1024)],
  ] as const) {
    it(`shows only the browser card for a Code Mode envelope in a chat reply (hideToolDetails=${hideToolDetails}, ${consoleText.length} chars)`, () => {
      const session = {
        id: "session-fb113",
        viewUrl: "/api/v5/browser/sessions/session-fb113/view/?ticket=secret-t",
        page: { title: "Example Domain", url: "https://example.com" },
      }
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: "rc-fb113",
            name: "run_code",
            args: JSON.stringify({
              code: "const r = mcp.browser_navigate({}); return r.page.title;",
            }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "rc-fb113",
            output: JSON.stringify({
              browser: session,
              console: consoleText,
              return: { files: ["/results/screenshot-1.png"] },
              files: [{ path: "/results/page.html", bytes: 90000 }],
              tool_calls: 2,
            }),
          },
        },
        { type: "text", content: "I opened the page for you." },
      ]

      const { container } = render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="run-code-fb113"
          compactAssistant
          hideToolDetails={hideToolDetails}
        />
      ))

      expect(screen.getByText("Remote browser ready")).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Open browser" })
      ).toBeInTheDocument()
      expect(screen.getByText("I opened the page for you.")).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Output" })
      ).not.toBeInTheDocument()
      expect(screen.queryByText(/Large tool result/)).not.toBeInTheDocument()
      expect(screen.queryByText("Show full result")).not.toBeInTheDocument()
      const text = container.textContent ?? ""
      expect(text).not.toContain("/results/")
      expect(text).not.toContain("navigated to example.com")
      expect(text).not.toContain("ticket=")
      expect(text).not.toContain("session-fb113")
    })
  }

  for (const [label, failure] of [
    ["string error", { error: "TypeError: element not found" }],
    [
      "MCP boolean error",
      { error: true, message: "TypeError: element not found" },
    ],
    [
      "object error",
      { error: { message: "TypeError: element not found", stack: "at x" } },
    ],
  ] as const) {
    it(`keeps a failed Code Mode browser run's error in a chat reply (${label})`, () => {
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: "rc-fb113-err",
            name: "run_code",
            args: JSON.stringify({ code: "mcp.browser_click({});" }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "rc-fb113-err",
            output: JSON.stringify({
              browser: {
                id: "session-fb113-err",
                viewUrl: "/api/v5/browser/sessions/session-fb113-err/view/",
                page: { title: "Example Domain", url: "https://example.com" },
              },
              console: "",
              return: null,
              ...failure,
            }),
          },
        },
        { type: "text", content: "The click failed." },
      ]

      render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="run-code-fb113-err"
          compactAssistant
          hideToolDetails
        />
      ))

      // The ordinary run_code path: the failure stays reachable, not just a
      // "browser ready" card.
      const outputToggle = screen.getByRole("button", { name: /^Output/i })
      expect(outputToggle).toHaveAttribute("aria-expanded", "false")
      fireEvent.click(outputToggle)
      flush()
      expect(outputToggle).toHaveAttribute("aria-expanded", "true")
      expect(
        screen.getAllByText("TypeError: element not found").length
      ).toBeGreaterThan(0)
    })
  }

  it("does not leak raw Return JSON or Console logs on a failed Code Mode browser run in consumer chat (FB-113)", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-fb113-err-leak",
          name: "run_code",
          args: JSON.stringify({ code: "mcp.computer_browser({});" }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-fb113-err-leak",
          output: JSON.stringify({
            browser: {
              id: "ditto-c-err1",
              viewUrl:
                "/api/v5/browser/sessions/ditto-c-err1/view/?ticket=secret-err-ticket",
              mode: "desktop",
              page: { title: "X", url: "https://x.com" },
            },
            console: "internal stdout /results/debug.log",
            return: { rendered: false, steps: [{ action: "click" }] },
            error: "TypeError: element not found",
          }),
        },
      },
      { type: "text", content: "I ran into an error clicking that button." },
    ]
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="run-code-fb113-err-leak"
        compactAssistant
        hideToolDetails
      />
    ))
    const outputToggle = screen.getByRole("button", { name: /^Output/i })
    expect(outputToggle).toHaveAttribute("aria-expanded", "false")
    fireEvent.click(outputToggle)
    flush()
    expect(
      screen.getAllByText("TypeError: element not found").length
    ).toBeGreaterThan(0)
    const text = container.textContent ?? ""
    expect(text).not.toContain("/results/debug.log")
    expect(text).not.toContain("secret-err-ticket")
    expect(text).not.toContain('"rendered": false')
  })

  it("suppresses raw Tool result and Output fallbacks in consumer chat (FB-113)", () => {
    // 1. Finished tool-only turn with generic JSON must not show raw "Tool result" in hideToolDetails.
    const toolOnlyParts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "mc-1",
          name: "custom_mcp__inspect",
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "mc-1",
          output: JSON.stringify({ internal: "secret-payload-1" }),
        },
      },
    ]
    const first = render(() => (
      <MessagePartsRenderer
        parts={toolOnlyParts}
        keyPrefix="fb113-tool-only"
        compactAssistant
        hideToolDetails
      />
    ))
    expect(screen.queryByText("Tool result")).not.toBeInTheDocument()
    expect(first.container.textContent ?? "").not.toContain("secret-payload-1")
    first.unmount()

    // 2. Streaming un-provenanced browser_login or malformed interactive payload must not leak green "Tool result".
    const streamingParts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "code:run-1:1",
          output: JSON.stringify({
            kind: "browser_login",
            status: "no_saved_login",
            host: "x.com",
            ticket: "secret-login-ticket",
          }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "code:run-1:2",
          output: JSON.stringify({
            kind: "browser_action_proposal",
            invalid: "secret-proposal-json",
          }),
        },
      },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "run-malformed",
          name: "run_code",
          args: '{"code":"return {}"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "run-malformed",
          output: JSON.stringify({
            return: {
              kind: "browser_action_proposal",
              broken: "secret-run-code-json",
            },
            console: "secret-console-line",
          }),
        },
      },
    ]
    const second = render(() => (
      <MessagePartsRenderer
        parts={streamingParts}
        keyPrefix="fb113-streaming-leak"
        compactAssistant
        hideToolDetails
        isMessageStreaming
      />
    ))
    expect(screen.queryByText("Tool result")).not.toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: "Output" })
    ).not.toBeInTheDocument()
    expect(second.container.textContent ?? "").not.toContain(
      "secret-login-ticket"
    )
    expect(second.container.textContent ?? "").not.toContain(
      "secret-proposal-json"
    )
    expect(second.container.textContent ?? "").not.toContain(
      "secret-run-code-json"
    )
    expect(second.container.textContent ?? "").not.toContain(
      "secret-console-line"
    )
    second.unmount()
  })

  it("suppresses cold-start about:blank computer cards when rendered: false or superseded in the message (FB-112)", () => {
    // Case A: standalone about:blank with rendered: false -> no card rendered.
    const unrenderedParts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-blank",
          name: "run_code",
          args: '{"code":"return mcp.computer_browser({action:\\"open\\"})"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-blank",
          output: JSON.stringify({
            return: { rendered: false, steps: [{ action: "open" }] },
            console: "",
            browser: {
              id: "ditto-c-blank-only",
              viewUrl:
                "/api/v5/browser/sessions/ditto-c-blank-only/view/?ticket=t0",
              mode: "desktop",
              page: { title: "", url: "about:blank" },
            },
          }),
        },
      },
      { type: "text", content: "Still loading the page." },
    ]
    const first = render(() => (
      <MessagePartsRenderer
        parts={unrenderedParts}
        keyPrefix="fb112-unrendered-blank"
        compactAssistant
        hideToolDetails
      />
    ))
    expect(screen.queryByText("Remote computer ready")).not.toBeInTheDocument()
    expect(screen.queryByText("about:blank")).not.toBeInTheDocument()
    expect(screen.getByText("Still loading the page.")).toBeInTheDocument()
    first.unmount()

    // Case B: about:blank followed by real navigation in the same message (even with different session ids).
    const navigatedParts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "cm-cold",
          originToolName: "computer_browser",
          output: JSON.stringify({
            id: "ditto-c-cold",
            viewUrl: "/api/v5/browser/sessions/ditto-c-cold/view/?ticket=t1",
            mode: "desktop",
            page: { title: "", url: "about:blank" },
          }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "cm-nav",
          originToolName: "computer_browser",
          output: JSON.stringify({
            id: "ditto-c-live",
            viewUrl: "/api/v5/browser/sessions/ditto-c-live/view/?ticket=t2",
            mode: "desktop",
            page: {
              title: "X - The Everything App / X",
              url: "https://x.com",
            },
          }),
        },
      },
      { type: "text", content: "X is open now." },
    ]
    const second = render(() => (
      <MessagePartsRenderer
        parts={navigatedParts}
        keyPrefix="fb112-blank-then-nav"
        compactAssistant
        hideToolDetails
      />
    ))
    expect(screen.getAllByText("Remote computer ready")).toHaveLength(1)
    expect(screen.getByText("X - The Everything App / X")).toBeInTheDocument()
    expect(screen.queryByText("about:blank")).not.toBeInTheDocument()
    second.unmount()
  })

  it("keeps failed textless non-code tool errors visible in consumer chat when hideToolDetails is true (FB-113)", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "mc-err-1",
          name: "custom_mcp__inspect",
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "mc-err-1",
          output: JSON.stringify({
            error: true,
            message: "Permission denied for workspace",
          }),
        },
      },
    ]
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="fb113-failed-tool-only"
        compactAssistant
        hideToolDetails
      />
    ))
    expect(screen.getByText("Custom Mcp: Inspect error")).toBeInTheDocument()
    expect(
      screen.getAllByText("Permission denied for workspace").length
    ).toBeGreaterThan(0)
    expect(screen.queryByText("Tool result")).not.toBeInTheDocument()
    expect(container.querySelector('[data-chat-card="activity"]')).toBeNull()
  })

  it("absorbs a suppressed cold-start about:blank result into its tool call row and keeps Details collapsed (FB-112)", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "cb-cold",
          name: "computer_browser",
          args: '{"action":"open"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "cb-cold",
          output: JSON.stringify({
            id: "ditto-c-cold",
            viewUrl: "/api/v5/browser/sessions/ditto-c-cold/view/?ticket=t1",
            mode: "desktop",
            page: { title: "", url: "about:blank" },
          }),
        },
      },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "cb-nav",
          name: "computer_browser",
          args: '{"action":"goto","url":"https://x.com"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "cb-nav",
          output: JSON.stringify({
            id: "ditto-c-live",
            viewUrl: "/api/v5/browser/sessions/ditto-c-live/view/?ticket=t2",
            mode: "desktop",
            page: { title: "X", url: "https://x.com" },
          }),
        },
      },
      { type: "text", content: "Opened X." },
    ]
    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="fb112-absorbed-blank" />
    ))
    // Activity group stays collapsed (not auto-opened as interactive by the suppressed blank result).
    const activityToggle = screen.getByRole("button", { name: /Details/i })
    expect(activityToggle).toHaveAttribute("aria-expanded", "false")
    // Only the navigated card is rendered.
    expect(screen.getAllByText("Remote computer ready")).toHaveLength(1)
    expect(screen.getByText("X")).toBeInTheDocument()
    // Opening Details shows the absorbed tool call row without a second standalone Tool result card.
    fireEvent.click(activityToggle)
    flush()
    expect(screen.queryByText("Research results")).not.toBeInTheDocument()
    expect(screen.queryByText("Tool result")).not.toBeInTheDocument()
  })

  it("omits an orphan suppressed about:blank result without falling through to raw JSON when hideToolDetails is false (FB-112)", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "cm-orphan-blank",
          originToolName: "computer_browser",
          output: JSON.stringify({
            rendered: false,
            id: "ditto-c-orphan-blank",
            viewUrl:
              "/api/v5/browser/sessions/ditto-c-orphan-blank/view/?ticket=secret-orphan-t",
            mode: "desktop",
            page: { title: "", url: "about:blank" },
          }),
        },
      },
    ]
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="fb112-orphan-blank"
        compactAssistant
      />
    ))
    expect(screen.queryByText("Remote computer ready")).not.toBeInTheDocument()
    expect(screen.queryByText("Tool result")).not.toBeInTheDocument()
    expect(container.textContent ?? "").not.toContain("secret-orphan-t")
  })

  it("does not promote a run_code login envelope with a browser session to a plain BrowserSessionCard (FB-113)", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-login-env",
          name: "run_code",
          args: '{"code":"return mcp.computer_browser({action:\\"login\\"})"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-login-env",
          output: JSON.stringify({
            return: {
              kind: "browser_login_unlock",
              status: "unlock_required",
              host: "x.com",
              login: "X_LOGIN",
            },
            browser: {
              id: "ditto-c-login-env",
              viewUrl:
                "/api/v5/browser/sessions/ditto-c-login-env/view/?ticket=secret-login-env",
              mode: "desktop",
              page: { title: "Sign in", url: "https://x.com/login" },
            },
          }),
        },
      },
      { type: "text", content: "Please sign in first." },
    ]
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="fb113-run-code-login-env"
        compactAssistant
        hideToolDetails
      />
    ))
    expect(screen.queryByText("Remote computer ready")).not.toBeInTheDocument()
    expect(screen.queryByTestId("browser-login-card")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Output" })
    ).not.toBeInTheDocument()
    expect(container.textContent ?? "").not.toContain("secret-login-env")
    expect(screen.getByText("Please sign in first.")).toBeInTheDocument()
  })

  it("does not promote a deeply nested Code Mode login payload (return.result) to a plain BrowserSessionCard (FB-113)", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-nested-login",
          name: "run_code",
          args: '{"code":"return { result: mcp.computer_browser({action:\\"login\\"}) }"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-nested-login",
          output: JSON.stringify({
            return: {
              result: {
                kind: "browser_login_unlock",
                status: "unlock_required",
                host: "x.com",
                login: "X_LOGIN",
              },
            },
            browser: {
              id: "ditto-c-nested-login",
              viewUrl:
                "/api/v5/browser/sessions/ditto-c-nested-login/view/?ticket=secret-nested-login",
              mode: "desktop",
              page: { title: "Sign in", url: "https://x.com/login" },
            },
          }),
        },
      },
      { type: "text", content: "Sign in to continue." },
    ]
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="fb113-nested-login-env"
        compactAssistant
        hideToolDetails
      />
    ))
    expect(screen.queryByText("Remote computer ready")).not.toBeInTheDocument()
    expect(screen.queryByTestId("browser-login-card")).toBeNull()
    expect(
      screen.queryByRole("button", { name: "Output" })
    ).not.toBeInTheDocument()
    expect(container.textContent ?? "").not.toContain("secret-nested-login")
    expect(screen.getByText("Sign in to continue.")).toBeInTheDocument()
  })

  it("does not serialize a run_code error object without a message", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: { id: "rc-obj-err", name: "run_code", args: "{}" },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-obj-err",
          output: JSON.stringify({
            console: "",
            return: null,
            error: { internal: "session sess-xyz ticket=abc" },
          }),
        },
      },
    ]
    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="run-code-obj-err" />
    ))
    openActivity()
    const output = screen.queryByRole("button", { name: /^Output/i })
    if (output) {
      fireEvent.click(output)
      flush()
    }
    expect(
      screen.getAllByText("The script failed without details.").length
    ).toBeGreaterThan(0)
    expect(container.textContent ?? "").not.toContain("ticket=abc")
  })

  it("surfaces run_code errors", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "rc-2",
          name: "run_code",
          args: JSON.stringify({ code: "while(true){}" }),
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "rc-2",
          output: JSON.stringify({
            return: null,
            console: "partial log before timeout",
            error: "code execution timed out",
          }),
        },
      },
    ]

    render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="run-code-err" />
    ))
    openActivity()

    expect(
      screen.queryByText(/partial log before timeout/)
    ).not.toBeInTheDocument()
    const outputToggle = screen.getByRole("button", { name: /^Output/i })
    expect(outputToggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByLabelText("Failed")).toBeInTheDocument()
    fireEvent.click(outputToggle)
    flush()
    expect(outputToggle).toHaveAttribute("aria-expanded", "true")
    // run_code owns its error rendering, so the console output of a failed run
    // is preserved (the generic error box would have dropped it).
    expect(
      screen.getAllByText(/code execution timed out/).length
    ).toBeGreaterThan(0)
    expect(screen.getByText("Console")).toBeInTheDocument()
    expect(screen.getByText(/partial log before timeout/)).toBeInTheDocument()
  })
})

describe("MessagePartsRenderer AskUserQuestion", () => {
  const askParts: ContentV2[] = [
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: "ask-1",
        name: "AskUserQuestion",
        args: JSON.stringify({
          questions: [
            {
              question: "Which backend should the preview point at?",
              header: "Backend target",
              multiSelect: false,
              options: [
                { label: "Shared QA staging lane (Recommended)" },
                { label: "Production, with guardrails" },
              ],
            },
          ],
        }),
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id: "ask-1",
        output:
          'Your questions have been answered: "Which backend should the preview point at?"="Shared QA staging lane (Recommended)". You can now continue with these answers in mind.',
      },
    },
  ]

  it("renders the exchange once, without the JSON arguments or the answer prose", () => {
    render(() => (
      <MessagePartsRenderer parts={askParts} keyPrefix="ask-user-question" />
    ))

    // An answered question opens its activity group instead of hiding under
    // "Details" — seeing what you answered is the point of the trace.
    expect(screen.getAllByTestId("ask-user-question")).toHaveLength(1)
    expect(screen.getByTestId("ask-user-answer").textContent).toContain(
      "Shared QA staging lane (Recommended)"
    )
    expect(screen.queryByText(/multiSelect/)).toBeNull()
    expect(screen.queryByText(/Your questions have been answered/)).toBeNull()
  })

  it("leaves other tools alone", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "read-1",
              name: "Read",
              args: '{"file_path":"src/auth/callback.ts"}',
            },
          },
        ]}
        keyPrefix="other-tool"
      />
    ))
    openActivity()
    expect(screen.queryByTestId("ask-user-question")).toBeNull()
    fireEvent.click(screen.getAllByText("Read").at(-1)!)
    flush()
    expect(
      screen.getByText('{"file_path":"src/auth/callback.ts"}')
    ).toBeInTheDocument()
  })
})

describe("compact assistant transcript", () => {
  const recall: ContentV2 = {
    type: "seed_memories",
    content: JSON.stringify({
      memories: [{ pairID: "memory-1", preview: "Source text" }],
    }),
  }
  // One finished agent step, so Details has something to hold: recalled
  // memories are not a step and stay out of it.
  const step: ContentV2[] = [
    {
      type: "tool_call",
      content: "",
      toolCall: { id: "step-1", name: "run_code", args: "{}" },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id: "step-1", output: "{}" },
    },
  ]
  const usage: ContentV2 = {
    type: "token_usage",
    content: JSON.stringify({
      inputTokens: 123,
      outputTokens: 12,
      model: "test-model",
      agentTurns: 1,
      costCredits: 0,
      billed: false,
      costAvailable: false,
    }),
  }

  it.each([true, false])(
    "keeps Code Mode output inside activity while streaming=%s",
    (isMessageStreaming) => {
      const parts: ContentV2[] = [
        ...[1, 2].flatMap((number): ContentV2[] => [
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: `code-${number}`,
              name: "run_code",
              args: JSON.stringify({ code: `return ${number};` }),
            },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: `code-${number}`,
              output: JSON.stringify({ return: number, console: "" }),
            },
          },
        ]),
        ...(isMessageStreaming
          ? [
              {
                type: "tool_call" as const,
                content: "",
                toolCall: {
                  id: "code-3",
                  name: "run_code",
                  args: JSON.stringify({ code: "return 3;" }),
                },
              },
            ]
          : []),
      ]
      render(() => (
        <MessagePartsRenderer
          parts={parts}
          keyPrefix="compact-code"
          compactAssistant
          isMessageStreaming={isMessageStreaming}
        />
      ))

      const details = screen.getByRole("button", {
        name: isMessageStreaming ? /^Working(?:\s|$)/ : /^Details(?:\s|$)/,
      })
      expect(details).toHaveAttribute("aria-expanded", "false")
      expect(screen.queryByRole("button", { name: "Output" })).toBeNull()
      fireEvent.click(details)
      flush()
      const outputs = screen.getAllByRole("button", { name: "Output" })
      expect(outputs).toHaveLength(2)
      for (const output of outputs) {
        expect(output.closest(".chat-response-details")).not.toBeNull()
      }
    }
  )

  it("puts closed execution Details before the answer and pricing after it", async () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[
          recall,
          ...step,
          { type: "text", content: "The useful answer." },
          usage,
        ]}
        keyPrefix="compact-answer"
        compactAssistant
      />
    ))
    const answer = screen.getByText("The useful answer.")
    const details = screen.getByRole("button", { name: /^Details(?:\s|$)/ })
    const pricing = screen.getByRole("button", {
      name: /No Ditto charge/i,
    })
    expect(
      answer.compareDocumentPosition(pricing) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      details.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(details.closest(".chat-response-billing-row")).toBeNull()
    expect(
      container.querySelector(".chat-token-usage-summary")
    ).not.toHaveClass("min-w-max")
    expect(
      container.querySelector(".chat-token-usage-summary")
    ).not.toHaveClass("shrink-0")
    expect(details).toHaveAttribute("aria-expanded", "false")
    expect(details).toHaveTextContent(/^Details$/)
    expect(screen.queryByText("1 recalled memory")).not.toBeInTheDocument()
    expect(container.querySelectorAll(".chat-token-usage")).toHaveLength(1)
    expect(pricing.closest(".chat-response-details")).toBeNull()
    expect(screen.queryByText("Worked")).not.toBeInTheDocument()
    await fireEvent.click(details)
    // A chat reply shows what it recalled at its head, not as a step.
    expect(screen.queryByText("Recalled Memories (1)")).toBeNull()
    expect(container.querySelectorAll(".chat-token-usage")).toHaveLength(1)
    expect(
      screen.getAllByRole("button", { name: /^Details(?:\s|$)/ })
    ).toHaveLength(1)
  })

  // DITTO-1510. The persisted shape of a Claude agent loop (backend
  // stream_claude.go appends each turn's text, then its tool_use blocks, then
  // the executor's results) and the simulator's `tools` stream: prose between
  // tool calls. Sonnet 5.5 narrates every step this way.
  const narratedTurn = (finalAnswer: boolean): ContentV2[] => [
    { type: "text", content: "I'll start with memory." },
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: "toolu_memory",
        name: "search_memories",
        args: '{"query":"hub planning"}',
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id: "toolu_memory", output: '{"results":[]}' },
    },
    { type: "text", content: "The skill text was cut off." },
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: "toolu_code",
        name: "run_code",
        args: '{"code":"return 1"}',
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id: "toolu_code", output: '{"result":1}' },
    },
    ...(finalAnswer
      ? [{ type: "text" as const, content: "Here is the plan." }]
      : []),
  ]
  const follows = (a: Node, b: Node) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING)

  it.each([false, true])(
    "keeps inter-tool prose in stream order inside Details (streaming=%s)",
    async (isMessageStreaming) => {
      render(() => (
        <MessagePartsRenderer
          parts={narratedTurn(true)}
          keyPrefix={`narrated-${isMessageStreaming}`}
          compactAssistant
          isMessageStreaming={isMessageStreaming}
        />
      ))
      await fireEvent.click(
        screen.getByRole("button", { name: /^(Details|Working)(?:\s|$)/ })
      )
      flush()
      const details = screen.getByTestId("details-scroll")
      const first = screen.getByText("I'll start with memory.")
      const memory = screen.getByText(/Searched memories|Searching memories/)
      const second = screen.getByText("The skill text was cut off.")
      const code = screen.getByText(/Ran code|Running code/)
      const answer = screen.getByText("Here is the plan.")
      for (const narration of [first, second, memory, code]) {
        expect(details.contains(narration)).toBe(true)
      }
      expect(follows(first, memory)).toBe(true)
      expect(follows(memory, second)).toBe(true)
      expect(follows(second, code)).toBe(true)
      // Only the prose after the last step is the answer, below Details.
      expect(details.contains(answer)).toBe(false)
      expect(follows(details, answer)).toBe(true)
    }
  )

  it.each([
    ["ended on a step", [] as ContentV2[]],
    ["ended on blank text", [{ type: "text", content: "  " }] as ContentV2[]],
  ])(
    "keeps a finished turn's last prose as the answer when it %s",
    (_, tail) => {
      render(() => (
        <MessagePartsRenderer
          parts={[...narratedTurn(false), ...tail]}
          keyPrefix="narrated-no-answer"
          compactAssistant
        />
      ))
      const kept = screen.getByText("The skill text was cut off.")
      expect(kept.closest(".chat-response-details")).toBeNull()
      expect(screen.queryByText("I'll start with memory.")).toBeNull()
    }
  )

  it("opens Details into a bounded box of its own", async () => {
    render(() => (
      <MessagePartsRenderer
        parts={[...step, { type: "text", content: "Answer" }]}
        keyPrefix="bounded"
        compactAssistant
      />
    ))
    await fireEvent.click(
      screen.getByRole("button", { name: /^Details(?:\s|$)/ })
    )
    expect(screen.getByTestId("details-scroll")).toHaveClass(
      "chat-details-scroll"
    )
    expect(screen.getByTestId("details-scroll")).toHaveAttribute(
      "tabindex",
      "0"
    )
    expect(screen.getByRole("region", { name: "Details" })).toBe(
      screen.getByTestId("details-scroll")
    )
  })

  it("follows the newest step while streaming, until the reader scrolls up", async () => {
    let resized: (() => void) | undefined
    const observed = new Set<Element>()
    const original = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      constructor(callback: () => void) {
        resized = callback
      }
      observe(target: Element) {
        observed.add(target)
      }
      disconnect() {}
      unobserve() {}
    } as unknown as typeof ResizeObserver
    try {
      const { container } = render(() => (
        <MessagePartsRenderer
          parts={[...step]}
          keyPrefix="follow"
          compactAssistant
          isMessageStreaming
        />
      ))
      await fireEvent.click(
        container.querySelector<HTMLElement>(".chat-activity-group-trigger")!
      )
      const box = screen.getByTestId("details-scroll")
      let height = 900
      let boxHeight = 300
      Object.defineProperty(box, "scrollHeight", { get: () => height })
      Object.defineProperty(box, "clientHeight", { get: () => boxHeight })
      resized?.()
      expect(box.scrollTop).toBe(box.scrollHeight - box.clientHeight)

      // The follower's own scroll event, delivered after more content landed,
      // does not stop following.
      height = 950
      await fireEvent.scroll(box)
      height = 1000
      resized?.()
      expect(box.scrollTop).toBe(700)

      // A reader scroll that lands before its scroll event still wins.
      box.scrollTop = 200
      height = 1000
      resized?.()
      expect(box.scrollTop).toBe(200)
      // Back at the tail, the box follows again.
      box.scrollTop = 700
      await fireEvent.scroll(box)
      height = 1100
      resized?.()
      expect(box.scrollTop).toBe(800)

      // The box itself shortens while the content stays put: it re-pins.
      expect(observed.has(box)).toBe(true)
      boxHeight = 200
      resized?.()
      expect(box.scrollTop).toBe(900)
      boxHeight = 300
      box.scrollTop = 800

      // A shrink clamps the box to its new tail; growth after it still follows.
      height = 500
      box.scrollTop = 200
      await fireEvent.scroll(box)
      height = 1300
      resized?.()
      expect(box.scrollTop).toBe(1000)

      // The reader scrolls up to an earlier step: new steps leave them there.
      box.scrollTop = 100
      await fireEvent.scroll(box)
      height = 1200
      resized?.()
      expect(box.scrollTop).toBe(100)

      // Once opened, Details stays mounted: closing and reopening it keeps
      // the same box, so the reader comes back to the step they were on.
      const trigger = container.querySelector<HTMLElement>(
        ".chat-activity-group-trigger"
      )!
      await fireEvent.click(trigger)
      await fireEvent.click(trigger)
      expect(screen.getByTestId("details-scroll")).toBe(box)
      height = 1500
      resized?.()
      expect(box.scrollTop).toBe(100)
    } finally {
      globalThis.ResizeObserver = original
    }
  })

  it("keeps recalled memories out of Details and the answer", async () => {
    render(() => (
      <MessagePartsRenderer
        parts={[recall, { type: "text", content: "Answer" }]}
        keyPrefix="recall-only"
        compactAssistant
      />
    ))
    expect(screen.getByText("Answer")).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Details(?:\s|$)/ })
    ).toBeNull()
    expect(screen.queryByText(/Recalled Memories/)).toBeNull()
  })

  it("draws its header above Details and the answer", () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[recall, ...step, { type: "text", content: "Answer" }]}
        keyPrefix="header-order"
        compactAssistant
        header={<div data-testid="reply-header">Auto</div>}
      />
    ))
    const header = screen.getByTestId("reply-header")
    const details = container.querySelector(".chat-response-details")!
    expect(details).not.toBeNull()
    expect(
      header.compareDocumentPosition(details) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      header.compareDocumentPosition(screen.getByText("Answer")) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
  })

  it.each([true, false])(
    "leaves pricing to the reply's menu while streaming=%s",
    (streaming) => {
      const { container } = render(() => (
        <MessagePartsRenderer
          parts={[recall, { type: "text", content: "Answer" }, usage]}
          keyPrefix="menu-owned-usage"
          compactAssistant
          usageInMenu
          isMessageStreaming={streaming}
          footer={streaming ? undefined : <button>Copy answer</button>}
        />
      ))
      expect(container.querySelector(".chat-response-billing-row")).toBeNull()
      expect(container.querySelector(".chat-token-usage")).toBeNull()
      expect(screen.getByText("Answer")).toBeVisible()
    }
  )

  it("keeps message actions after the answer and outside expanded Details", async () => {
    const onCopy = vi.fn()
    render(() => (
      <MessagePartsRenderer
        parts={[recall, ...step, { type: "text", content: "Answer" }, usage]}
        keyPrefix="utility-row"
        compactAssistant
        footer={<button onClick={onCopy}>Copy answer</button>}
      />
    ))
    const copy = screen.getByRole("button", { name: "Copy answer" })
    const details = screen.getByRole("button", { name: /^Details(?:\s|$)/ })
    const answer = screen.getByText("Answer")
    expect(details.closest(".chat-response-billing-row")).toBeNull()
    expect(copy.closest(".chat-response-billing-row")).toBeNull()
    expect(
      details.compareDocumentPosition(answer) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    expect(
      answer.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy()
    await fireEvent.click(details)
    expect(screen.getByRole("button", { name: "Copy answer" })).toBe(copy)
    expect(copy.closest('[data-slot="collapsible-content"]')).toBeNull()
    await fireEvent.click(copy)
    expect(onCopy).toHaveBeenCalledOnce()
    await fireEvent.click(details)
    expect(screen.getByRole("button", { name: "Copy answer" })).toBe(copy)
  })

  it.each(
    (["text", "image", "tool_result_image"] as const).flatMap((type) =>
      [true, false].map((streaming) => ({ type, streaming }))
    )
  )(
    "keeps execution details before $type output while streaming=$streaming",
    ({ type, streaming }) => {
      const output: ContentV2 = {
        type,
        content:
          type === "text"
            ? "Placement answer"
            : "https://images.example/placement.png",
        ...(type === "tool_result_image"
          ? {
              toolCallResponse: {
                id: "placement-image",
                output: JSON.stringify({ title: "Placement image" }),
              },
            }
          : {}),
      }
      const { container } = render(() => (
        <MessagePartsRenderer
          parts={[
            {
              type: "reasoning",
              content: "Inspecting the response",
              isStreaming: streaming,
            },
            output,
            ...(!streaming ? [usage] : []),
          ]}
          keyPrefix={`placement-${type}`}
          compactAssistant
          isMessageStreaming={streaming}
          footer={<button>Copy answer</button>}
        />
      ))
      const details = screen.getByRole("button", {
        name: /^(Working|Details)(?:\s|$)/,
      })
      const answer =
        type === "text"
          ? screen.getByText("Placement answer")
          : container.querySelector("img")
      expect(answer).not.toBeNull()
      expect(
        details.compareDocumentPosition(answer!) &
          Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      const copy = screen.getByRole("button", { name: "Copy answer" })
      expect(
        answer!.compareDocumentPosition(copy) & Node.DOCUMENT_POSITION_FOLLOWING
      ).toBeTruthy()
      expect(
        screen.getAllByRole("button", { name: /^(Working|Details)(?:\s|$)/ })
      ).toHaveLength(1)
      expect(details.closest(".chat-response-billing-row")).toBeNull()
      expect(copy.closest(".chat-response-details")).toBeNull()
    }
  )

  it("keeps actions available when a reply has no activity details", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[{ type: "text", content: "Answer" }]}
        keyPrefix="plain-footer"
        compactAssistant
        footer={<button>Copy answer</button>}
      />
    ))
    expect(
      screen.getByRole("button", { name: "Copy answer" })
    ).toBeInTheDocument()
    expect(
      screen.queryByRole("button", { name: /^Details(?:\s|$)/ })
    ).toBeNull()
  })

  it("keeps pending work concise without hiding the current activity label", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "working-1",
              name: "search_web",
              args: '{"query":"ditto"}',
            },
          },
        ]}
        keyPrefix="compact-working"
        compactAssistant
        isMessageStreaming
      />
    ))
    const activity = screen.getByRole("button", {
      name: /Working.*Searching the web/,
    })
    expect(activity).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByText('{"query":"ditto"}')).not.toBeInTheDocument()
  })

  it("keeps a textless artifact directly openable outside completed details", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "artifact-only-call",
              name: "artifacts",
              args: '{"operation":"create"}',
            },
          },
          artifactResult(
            "artifact-only-call",
            {
              artifact_id: "report-1",
              title: "Research report",
              path: "research.md",
            },
            "create"
          ),
          usage,
        ]}
        keyPrefix="compact-artifact"
        compactAssistant
      />
    ))
    const open = screen.getByRole("button", {
      name: "Open artifact Research report",
    })
    expect(open.closest(".chat-response-details")).toBeNull()
    fireEvent.click(open)
    flush()
    expect(mockViewArtifact).toHaveBeenCalledWith("report-1")
  })

  it("keeps a tool-only generic result visible outside Details", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          recall,
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "unpaired-result",
              output: "Found three useful records.",
            },
          },
          usage,
        ]}
        keyPrefix="tool-only-result"
        compactAssistant
      />
    ))
    const result = screen.getByText("Tool result")
    expect(result.closest(".chat-response-details")).toBeNull()
    fireEvent.click(result)
    flush()
    expect(screen.getByText("Found three useful records.")).toBeVisible()
  })

  it("keeps an unanswered question visible while streaming", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          recall,
          {
            type: "tool_call",
            content: "",
            toolCall: {
              id: "question-1",
              name: "AskUserQuestion",
              args: JSON.stringify({
                questions: [
                  {
                    question: "Which source?",
                    header: "Source",
                    options: [{ label: "Messages" }, { label: "Files" }],
                    multiSelect: false,
                  },
                ],
              }),
            },
          },
        ]}
        keyPrefix="compact-question"
        compactAssistant
        isMessageStreaming
      />
    ))
    const question = screen.getByTestId("ask-user-question")
    expect(question).toHaveTextContent("Which source?")
    expect(question.closest(".chat-response-details")).toBeNull()
  })

  it("does not remount a focused approval when later answer parts arrive", () => {
    const proposal: ContentV2 = {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id: "approval-1",
        output: JSON.stringify({
          kind: "composio_action_proposal",
          proposalId: "proposal-1",
          status: "awaiting_confirmation",
          message: "Review request created.",
          spec: {
            proposalId: "proposal-1",
            appName: "Google Drive",
            toolkitSlug: "googledrive",
            actionName: "Delete file",
            toolSlug: "GOOGLEDRIVE_DELETE_FILE",
            arguments: { fileId: "file-1" },
            expiresAt: "2099-09-03T12:00:00Z",
          },
        }),
      },
    }
    const [parts, setParts] = createSignal<ContentV2[]>([proposal, recall])
    render(() => (
      <MessagePartsRenderer
        parts={parts()}
        keyPrefix="compact-approval"
        compactAssistant
        isMessageStreaming
      />
    ))
    // Approve waits for the server's row, so another part of the card has it.
    const shown = screen.getByText(/"fileId": "file-1"/)
    shown.focus()
    setParts((current) => [
      ...current,
      { type: "text", content: "Please review the proposed action." },
    ])
    flush()
    expect(screen.getByText(/"fileId": "file-1"/)).toBe(shown)
    expect(document.activeElement).toBe(shown)
    expect(shown.closest(".chat-response-details")).toBeNull()
  })
})

describe("Save as workflow", () => {
  const call = (id: string): ContentV2 => ({
    type: "tool_call",
    content: "",
    toolCall: { id, name: "search_web", args: `{"query":"ditto"}` },
  })
  const result = (id: string): ContentV2 => ({
    type: "tool_result",
    content: "",
    toolCallResponse: { id, output: JSON.stringify({ results: [] }) },
  })
  const twoCalls: ContentV2[] = [
    call("c1"),
    result("c1"),
    call("c2"),
    result("c2"),
    { type: "text", content: "Done." },
  ]
  const source = { sessionId: "main", pairId: "pair-1" }
  const saveButton = () =>
    screen.queryByRole("button", { name: /Save as workflow/i })
  beforeEach(() => setTestFlags(WORKFLOW_FLAGS_ON))
  afterEach(() => setTestFlags({}))

  it("is not offered with workflow_from_chat off", () => {
    setTestFlags({ ...WORKFLOW_FLAGS_ON, workflow_from_chat: false })
    flush()
    render(() => (
      <MessagePartsRenderer
        parts={twoCalls}
        keyPrefix="save-wf-flag-off"
        compactAssistant
        saveAsWorkflow={source}
      />
    ))
    expect(saveButton()).not.toBeInTheDocument()
    // The Details row itself is untouched.
    expect(screen.getByRole("button", { name: /Details/i })).toBeInTheDocument()
  })

  it("is offered on a finished turn that used two or more tools", () => {
    render(() => (
      <MessagePartsRenderer
        parts={twoCalls}
        keyPrefix="save-wf"
        compactAssistant
        saveAsWorkflow={source}
      />
    ))
    expect(saveButton()).toBeInTheDocument()
    // Its own control, beside the Details disclosure rather than inside it.
    expect(
      screen.getByRole("button", { name: /Details/i })
    ).not.toContainElement(saveButton())
  })

  it("is not offered for one tool call, mid-stream, or without a saved turn", () => {
    const one = render(() => (
      <MessagePartsRenderer
        parts={[call("c1"), result("c1"), { type: "text", content: "Hi" }]}
        keyPrefix="save-wf-one"
        compactAssistant
        saveAsWorkflow={source}
      />
    ))
    expect(saveButton()).not.toBeInTheDocument()
    one.unmount()

    const streaming = render(() => (
      <MessagePartsRenderer
        parts={twoCalls}
        keyPrefix="save-wf-streaming"
        compactAssistant
        isMessageStreaming
        saveAsWorkflow={source}
      />
    ))
    expect(saveButton()).not.toBeInTheDocument()
    streaming.unmount()

    render(() => (
      <MessagePartsRenderer
        parts={twoCalls}
        keyPrefix="save-wf-unsaved"
        compactAssistant
      />
    ))
    expect(saveButton()).not.toBeInTheDocument()
  })

  it("drafts from this turn and opens the editor with the draft and its source", async () => {
    let finish!: (value: unknown) => void
    saveAsWorkflowMock.synthesize.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve
      })
    )
    const draft = {
      ok: RecipeThreadSynthesisSchema.parse({
        name: "Weekly PR digest",
        steps: [{ name: "Gather", kind: "agentic", goal: "Gather PRs" }],
        issues: null,
        source: { sessionId: "main", pairIds: ["pair-0", "pair-1"] },
        toolsNotInTrace: ["notify_me"],
      }),
    }
    render(() => (
      <MessagePartsRenderer
        parts={twoCalls}
        keyPrefix="save-wf-click"
        compactAssistant
        saveAsWorkflow={source}
      />
    ))
    fireEvent.click(saveButton()!)
    flush()
    expect(
      await screen.findByRole("button", { name: /Drafting/i })
    ).toHaveAttribute("aria-busy", "true")
    finish(draft)
    await vi.waitFor(() =>
      expect(saveAsWorkflowMock.openTarget).toHaveBeenCalledOnce()
    )
    expect(saveAsWorkflowMock.synthesize.mock.calls[0].slice(0, 2)).toEqual([
      "user-1",
      { sessionId: "main", anchorPairId: "pair-1", entry: "details_row" },
    ])
    const target = saveAsWorkflowMock.openTarget.mock.calls[0][0]
    expect(target.draft.origin).toEqual({ entry: "details_row" })
    expect(target.draft.draft.name).toBe("Weekly PR digest")
    expect(target.draft.draft.needsGraph).toBe(false)
    expect(target.draft.source).toEqual({
      sessionId: "main",
      pairIds: ["pair-0", "pair-1"],
    })
    expect(target.draft.toolsNotInTrace).toEqual(["notify_me"])
    expect(
      await screen.findByRole("button", { name: /Save as workflow/i })
    ).not.toBeDisabled()
  })

  it("shows a failure through the shared error toast, never its text", async () => {
    const err = new Error("pq: relation chat_pairs does not exist")
    saveAsWorkflowMock.synthesize.mockResolvedValue({ err })
    render(() => (
      <MessagePartsRenderer
        parts={twoCalls}
        keyPrefix="save-wf-error"
        compactAssistant
        saveAsWorkflow={source}
      />
    ))
    fireEvent.click(saveButton()!)
    flush()
    await vi.waitFor(() =>
      expect(saveAsWorkflowMock.notifyError).toHaveBeenCalledOnce()
    )
    expect(saveAsWorkflowMock.notifyError.mock.calls[0][0]).toBe(err)
    expect(saveAsWorkflowMock.notifyError.mock.calls[0][2]).toMatchObject({
      operation: "Couldn't draft a workflow from this chat",
    })
    expect(saveAsWorkflowMock.openTarget).not.toHaveBeenCalled()
    expect(screen.queryByText(/relation chat_pairs/)).not.toBeInTheDocument()
  })
})

describe("MessagePartsRenderer view rows", () => {
  const viewParts = (output: unknown): ContentV2[] => [
    {
      type: "tool_call",
      content: "",
      toolCall: { id: "view-1", name: "show_table", args: "{}" },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id: "view-1", output: JSON.stringify(output) },
    },
  ]

  it("hides the call row of a view it draws", () => {
    render(() => (
      <MessagePartsRenderer
        parts={viewParts(servedViews[1])}
        keyPrefix="view-shown"
      />
    ))

    expect(screen.getByTestId("view-card")).toBeInTheDocument()
    expect(screen.queryByText("Laid out a table")).not.toBeInTheDocument()
  })

  it("drops a closing ellipsis under a shown view", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          ...viewParts(servedViews[1]),
          { type: "text", content: "…" },
          { type: "text", content: "..." },
        ]}
        keyPrefix="view-ellipsis"
      />
    ))

    expect(screen.getByTestId("view-card")).toBeInTheDocument()
    expect(screen.queryByText("…")).not.toBeInTheDocument()
    expect(screen.queryByText("...")).not.toBeInTheDocument()
  })

  it("keeps dots written before the card", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[{ type: "text", content: "..." }, ...viewParts(servedViews[1])]}
        keyPrefix="view-dots-before"
      />
    ))

    expect(screen.getByText("...")).toBeInTheDocument()
  })

  it("keeps the call row of a view it cannot draw", () => {
    render(() => (
      <MessagePartsRenderer
        parts={viewParts({
          kind: "view",
          version: 1,
          type: "table",
          table: { columns: "Flight" },
        })}
        keyPrefix="view-invalid"
      />
    ))

    expect(screen.queryByTestId("view-card")).not.toBeInTheDocument()
    openActivity()
    expect(
      screen.getAllByText("Couldn't show this as a card").length
    ).toBeGreaterThan(0)
    expect(screen.queryByText("Laid out a table")).not.toBeInTheDocument()
  })

  // DITTO-1229: the backend's refusal, with the turn's error reference.
  const refusal = {
    error:
      "show_table was not shown: a table needs at least one column. Fix it and call show_table again, or answer in prose.",
    ref: "d4f1refused0000000000",
  }

  it("gives a reply that ends on a refused view a fallback with its reference", () => {
    render(() => (
      <MessagePartsRenderer
        parts={viewParts(refusal)}
        keyPrefix="view-refused"
        compactAssistant
      />
    ))

    const fallback = screen.getByTestId("view-refused-fallback")
    expect(fallback).toHaveTextContent(
      "Ditto couldn't show this answer as a card"
    )
    expect(fallback).toHaveTextContent("Reference: d4f1refused0000000000")
    // The model-facing repair text is not the user's copy: the refused call
    // stays in the collapsed Details log instead of standing as the reply.
    expect(fallback).not.toHaveTextContent("call show_table again")
    expect(screen.queryByText(/call show_table again/)).not.toBeInTheDocument()
    expect(screen.queryByText("Laid out a table")).not.toBeInTheDocument()
  })

  it("sends feedback carrying the refused view's reference", () => {
    const prompts: string[] = []
    const listener = (event: Event) => {
      const detail = (
        event as CustomEvent<{ prompt: string; handled: boolean }>
      ).detail
      detail.handled = true
      prompts.push(detail.prompt)
    }
    window.addEventListener("ditto:error-feedback", listener)
    try {
      render(() => (
        <MessagePartsRenderer
          parts={viewParts(refusal)}
          keyPrefix="view-refused-feedback"
          compactAssistant
        />
      ))
      fireEvent.click(
        within(screen.getByTestId("view-refused-fallback")).getByRole(
          "button",
          { name: "Send feedback" }
        )
      )
    } finally {
      window.removeEventListener("ditto:error-feedback", listener)
    }
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toContain("Reference: d4f1refused0000000000")
  })

  it("needs no fallback when the model answered in prose after the refusal", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          ...viewParts(refusal),
          { type: "text", content: "Here are the flights in prose." },
        ]}
        keyPrefix="view-refused-prose"
        compactAssistant
      />
    ))

    expect(
      screen.getByText("Here are the flights in prose.")
    ).toBeInTheDocument()
    expect(
      screen.queryByTestId("view-refused-fallback")
    ).not.toBeInTheDocument()
  })

  it("needs no fallback when the model repaired the card", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          ...viewParts(refusal),
          {
            type: "tool_call",
            content: "",
            toolCall: { id: "view-2", name: "show_table", args: "{}" },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "view-2",
              output: JSON.stringify(servedViews[1]),
            },
          },
        ]}
        keyPrefix="view-refused-repaired"
        compactAssistant
      />
    ))

    expect(screen.getByTestId("view-card")).toBeInTheDocument()
    expect(
      screen.queryByTestId("view-refused-fallback")
    ).not.toBeInTheDocument()
  })

  it("waits for the turn to finish before falling back", () => {
    render(() => (
      <MessagePartsRenderer
        parts={viewParts(refusal)}
        keyPrefix="view-refused-streaming"
        compactAssistant
        isMessageStreaming
      />
    ))

    expect(
      screen.queryByTestId("view-refused-fallback")
    ).not.toBeInTheDocument()
  })
})

it.each(["Enter", " "])(
  "opens a standalone generated artifact image with keyboard %s",
  (key) => {
    const artifactId = "11111111-1111-4111-8111-111111111111"
    const { container } = render(() => (
      <MessagePartsRenderer
        keyPrefix="standalone-keyboard"
        parts={[
          {
            type: "tool_result_image",
            content: "https://images.example/image.png",
            toolCallResponse: {
              id: "image",
              output: JSON.stringify({ title: "Keyboard image", artifactId }),
            },
          },
        ]}
      />
    ))
    const image = container.querySelector<HTMLElement>('img[role="button"]')!
    expect(image).toHaveAttribute("aria-label", "Keyboard image")
    expect(image).toHaveAttribute("tabindex", "0")
    image.focus()
    expect(image).toHaveFocus()
    fireEvent.keyDown(image, { key })
    flush()
    expect(mockViewArtifact).toHaveBeenCalledWith(artifactId, undefined)
  }
)

it.each([false, true])(
  "suppresses generated-only artifact cards but preserves mixed lists=%s",
  (mixed) => {
    const imageId = "11111111-1111-4111-8111-111111111111"
    const otherId = "22222222-2222-4222-8222-222222222222"
    const image = {
      id: imageId,
      title: "Generated image",
      path: "images/a.png",
    }
    const listed = mixed
      ? [image, { id: otherId, title: "Other document", path: "docs/b.md" }]
      : [image]
    render(() => (
      <MessagePartsRenderer
        compactAssistant
        keyPrefix="mixed-image-list"
        parts={[
          {
            type: "tool_result_image",
            content: "https://images.example/a.png",
            toolCallResponse: {
              id: "generated",
              output: JSON.stringify({
                artifactId: imageId,
                title: "Generated image",
              }),
            },
          },
          {
            type: "tool_call",
            content: "",
            toolCall: { id: "list-artifacts", name: "artifacts", args: "{}" },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "list-artifacts",
              output: JSON.stringify({ artifact: image, artifacts: listed }),
            },
          },
        ]}
      />
    ))
    const activity = screen.getByRole("button", {
      name: /^(Working|Details)$/i,
    })
    if (activity.getAttribute("aria-expanded") === "false")
      fireEvent.click(activity)
    flush()
    expect(activity).toHaveAttribute("aria-expanded", "true")
    const expand = screen.queryByRole("button", {
      name: "Toggle artifact result details",
    })
    if (!mixed) {
      expect(expand).toBeNull()
      expect(
        screen.getByRole("button", { name: "Open artifact Generated image" })
      ).toBeVisible()
    } else {
      expect(expand).not.toBeNull()
      fireEvent.click(expand!)
      flush()
      fireEvent.click(screen.getByRole("button", { name: /Other document/ }))
      flush()
      expect(mockViewArtifact).toHaveBeenCalledWith(otherId)
    }
  }
)

describe("chat app connection actions", () => {
  const offer = {
    slug: "outlook",
    name: "Outlook",
    source: "composio",
    connectionStatus: "available",
    connectUrl: "/connections/apps?connect=outlook&connectSource=composio",
  }
  const result = (app = offer) => ({
    kind: "chat_discovery",
    showConnectActions: true,
    apps: [app],
  })
  const parts = (
    tool = "search_tools",
    output: unknown = result()
  ): ContentV2[] => [
    {
      type: "tool_call",
      content: "",
      toolCall: { id: "discovery", name: tool, args: '{"query":"outlook"}' },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id: "discovery", output: JSON.stringify(output) },
    },
    {
      type: "text",
      content: "Outlook is available. Use the button to connect.",
    },
  ]
  // chat_app_discovery is retired: every case runs with an empty feature map.
  beforeEach(() => setTestFlags({}))
  afterEach(() => setTestFlags({}))

  it.each(["search_tools", "discover_apps"])(
    "shows Connect Outlook outside collapsed details for %s",
    (tool) => {
      render(() => (
        <MessagePartsRenderer
          parts={parts(tool)}
          keyPrefix="connect"
          compactAssistant
        />
      ))
      const link = screen.getByRole("button", { name: "Connect Outlook" })
      expect(link).toBeVisible()
      expect(link).not.toHaveAttribute("href")
      expect(link.closest('[data-testid="chat-app-connections"]')).toBeTruthy()
      const details = screen.getByRole("button", { name: /Details/i })
      expect(details).toHaveAttribute("aria-expanded", "false")
    }
  )

  it.each([
    (value: unknown) => ({ result: value }),
    (value: unknown) => ({
      content: [{ type: "text", text: JSON.stringify(value) }],
    }),
    (value: unknown) => JSON.stringify(value),
  ])("renders verified offers through supported transport wrappers", (wrap) => {
    render(() => (
      <MessagePartsRenderer
        parts={parts("search_tools", wrap(result()))}
        keyPrefix="wrapped"
        compactAssistant
      />
    ))
    expect(
      screen.getByRole("button", { name: "Connect Outlook" })
    ).toBeVisible()
  })

  it.each(["mcp__other__search_tools"])(
    "retains generic result details when no card is admitted for %s",
    (tool) => {
      render(() => (
        <MessagePartsRenderer
          parts={parts(tool)}
          keyPrefix="fallback"
          compactAssistant
        />
      ))
      fireEvent.click(screen.getByRole("button", { name: /Details/i }))
      flush()
      fireEvent.click(screen.getByRole("button", { expanded: false }))
      flush()
      expect(screen.getByText(/showConnectActions/)).toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Connect Outlook" })
      ).toBeNull()
    }
  )

  it("shows the action with an empty feature map", () => {
    render(() => (
      <MessagePartsRenderer parts={parts()} keyPrefix="flag" compactAssistant />
    ))
    expect(
      screen.getByRole("button", { name: "Connect Outlook" })
    ).toBeVisible()
  })

  it("does not trust a lookalike tool or its claimed origin", () => {
    const forged = parts("mcp__other__search_tools")
    forged[1].toolCallResponse!.originToolName = "search_tools"
    render(() => (
      <MessagePartsRenderer
        parts={forged}
        keyPrefix="forged"
        compactAssistant
      />
    ))
    expect(screen.queryByRole("button", { name: "Connect Outlook" })).toBeNull()
  })

  it.each(["connected", "unknown", "connecting", "needs_attention"])(
    "never offers a connection for %s",
    (status) => {
      render(() => (
        <MessagePartsRenderer
          parts={parts(
            "search_tools",
            result({ ...offer, connectionStatus: status })
          )}
          keyPrefix="state"
          compactAssistant
        />
      ))
      expect(
        screen.queryByRole("button", { name: "Connect Outlook" })
      ).toBeNull()
    }
  )

  it("renders a verified mixed-state lookup with a connected receipt and one connection action", () => {
    render(() => (
      <MessagePartsRenderer
        parts={parts("search_tools", {
          kind: "chat_discovery",
          showConnectActions: true,
          apps: [
            offer,
            {
              slug: "notion",
              name: "Notion",
              source: "composio",
              connectionStatus: "connected",
            },
          ],
        })}
        keyPrefix="mixed-states"
        compactAssistant
      />
    ))
    expect(
      screen.getByRole("button", { name: "Connect Outlook" })
    ).toBeVisible()
    const connected = screen.getByRole("group", { name: "Notion, connected" })
    expect(connected).toBeVisible()
    expect(
      connected.closest('[data-testid="chat-app-connections"]')
    ).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Connect Notion" })).toBeNull()
    expect(screen.getByRole("button", { name: /Details/i })).toHaveAttribute(
      "aria-expanded",
      "false"
    )
  })

  const notion = {
    slug: "notion",
    name: "Notion",
    source: "composio",
    connectionStatus: "connected",
  }
  const lookup = (
    id: string,
    apps: unknown[],
    tool = "search_tools",
    show = true
  ): ContentV2[] => [
    {
      type: "tool_call",
      content: "",
      toolCall: { id, name: tool, args: "{}" },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id,
        output: JSON.stringify({
          kind:
            tool === "present_connector_panel"
              ? "connector_panel"
              : "chat_discovery",
          showConnectActions: show,
          apps,
        }),
      },
    },
  ]

  it("combines overlapping lookups into one heading and one tile per app", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="dedupe"
        compactAssistant
        parts={[
          ...lookup("first", [notion, offer]),
          ...lookup("second", [notion]),
          ...lookup("third", [offer, offer], "discover_apps"),
          {
            type: "text",
            content: "Notion is connected; Outlook can be connected.",
          },
        ]}
      />
    ))
    expect(screen.getAllByTestId("chat-app-connections")).toHaveLength(1)
    expect(screen.getAllByText("Apps for this request")).toHaveLength(1)
    expect(
      screen.getAllByRole("group", { name: "Notion, connected" })
    ).toHaveLength(1)
    expect(
      screen.getAllByRole("button", { name: "Connect Outlook" })
    ).toHaveLength(1)
  })

  it("keeps new lookups silent and presents only the agent's selected apps", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="explicit"
        compactAssistant
        parts={[
          ...lookup("lookup", [notion, offer], "search_tools", false),
          ...lookup("panel", [offer], "present_connector_panel"),
        ]}
      />
    ))
    expect(screen.getAllByTestId("chat-app-connections")).toHaveLength(1)
    expect(
      screen.getByRole("button", { name: "Connect Outlook" })
    ).toBeVisible()
    expect(
      screen.queryByRole("group", { name: "Notion, connected" })
    ).toBeNull()
  })

  it("does not draw a panel merely because a lookup finds an unconnected app", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="silent"
        compactAssistant
        parts={lookup("lookup", [offer], "search_tools", false)}
      />
    ))
    expect(screen.queryByTestId("chat-app-connections")).toBeNull()
  })

  // DITTO-2471: "add another Slack account" / "reconnect my work Slack".
  const accountAction = (
    id: string,
    tool: string,
    action: "add_account" | "reconnect"
  ): ContentV2[] => [
    {
      type: "tool_call",
      content: "",
      toolCall: { id, name: tool, args: "{}" },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id,
        output: JSON.stringify({
          kind: "connector_account_action",
          action,
          app: { source: "composio", slug: "slack", name: "Slack" },
          ...(action === "reconnect"
            ? {
                account: {
                  accountId: "composio:slack:ca_work",
                  connectionId: "ca_work",
                  name: "Work",
                  email: "p@omniaura.ai",
                },
              }
            : {}),
        }),
      },
    },
  ]

  it("draws the agent's add-account and reconnect cards with a sign-in button", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="account-actions"
        compactAssistant
        parts={[
          ...accountAction("add", "offer_account_connection", "add_account"),
          ...accountAction("fix", "offer_account_connection", "reconnect"),
        ]}
      />
    ))
    const cards = screen.getAllByTestId("chat-account-connection")
    expect(cards).toHaveLength(2)
    expect(cards[0]).toHaveAttribute("data-account-action", "add_account")
    expect(screen.getByText("Add another Slack account")).toBeVisible()
    expect(screen.getByRole("button", { name: "Connect Slack" })).toBeVisible()
    expect(screen.getByText("Reconnect Work (p@omniaura.ai)")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Reconnect Slack" })
    ).toBeVisible()
    // Label in Name: what a voice-control user sees is what they can say.
    expect(
      screen.getByRole("button", { name: "Connect Slack" })
    ).toHaveTextContent("Connect Slack")
    expect(
      screen.getByRole("button", { name: "Reconnect Slack" })
    ).toHaveTextContent("Reconnect Slack")
  })

  // DITTO-2575: the shared Descript card becomes this person's own sign-in.
  const mcpConnectParts = (id: string, tool: string): ContentV2[] => [
    {
      type: "tool_call",
      content: "",
      toolCall: { id, name: tool, args: "{}" },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: {
        id,
        output: JSON.stringify({
          kind: "connector_account_action",
          action: "connect",
          app: { source: "mcp", slug: "srv-own-1", name: "Descript" },
          mcp: {
            serverId: "srv-own-1",
            url: "https://api.descript.com/v2/mcp",
          },
        }),
      },
    },
  ]

  it("draws the MCP connect card with the user's own sign-in button", () => {
    mcpServersState.servers = [
      { id: "srv-own-1", oauth_status: "not_connected" },
    ]
    render(() => (
      <MessagePartsRenderer
        keyPrefix="mcp-connect"
        compactAssistant
        parts={mcpConnectParts("mcp-1", "connect_mcp_server")}
      />
    ))
    const card = screen.getByTestId("chat-account-connection")
    expect(card).toHaveAttribute("data-account-action", "connect")
    expect(
      screen.getByRole("heading", { name: "Connect Descript" })
    ).toBeVisible()
    expect(screen.getByText("https://api.descript.com/v2/mcp")).toBeVisible()
    expect(
      screen.getByRole("button", { name: "Connect Descript" })
    ).toHaveTextContent("Connect Descript")
  })

  it("shows the MCP card as connected once the server is", () => {
    mcpServersState.servers = [{ id: "srv-own-1", oauth_status: "connected" }]
    render(() => (
      <MessagePartsRenderer
        keyPrefix="mcp-connected"
        compactAssistant
        parts={mcpConnectParts("mcp-2", "connect_mcp_server")}
      />
    ))
    expect(screen.getByTestId("chat-mcp-connected")).toHaveTextContent(
      "Descript is connected"
    )
    expect(
      screen.queryByRole("button", { name: "Connect Descript" })
    ).toBeNull()
  })

  // An add_account card points at the new account's own row, never the one
  // already connected, so its row connecting means this sign-in finished.
  it("shows an MCP add_account card's own sign-in until that row connects", () => {
    const addAccountParts = (id: string) =>
      mcpConnectParts(id, "connect_mcp_server").map((part) =>
        part.type === "tool_result" && part.toolCallResponse
          ? {
              ...part,
              toolCallResponse: {
                ...part.toolCallResponse,
                output: part.toolCallResponse.output.replace(
                  '"action":"connect"',
                  '"action":"add_account"'
                ),
              },
            }
          : part
      )
    mcpServersState.servers = [
      { id: "srv-first", oauth_status: "connected" },
      { id: "srv-own-1", oauth_status: "not_connected" },
    ]
    const { unmount } = render(() => (
      <MessagePartsRenderer
        keyPrefix="mcp-add"
        compactAssistant
        parts={addAccountParts("mcp-4")}
      />
    ))
    const card = screen.getByTestId("chat-account-connection")
    expect(card).toHaveAttribute("data-account-action", "add_account")
    expect(screen.queryByTestId("chat-mcp-connected")).toBeNull()
    expect(within(card).getByRole("button")).toBeVisible()
    unmount()

    mcpServersState.servers = [
      { id: "srv-first", oauth_status: "connected" },
      { id: "srv-own-1", oauth_status: "connected" },
    ]
    render(() => (
      <MessagePartsRenderer
        keyPrefix="mcp-add-done"
        compactAssistant
        parts={addAccountParts("mcp-5")}
      />
    ))
    expect(screen.getByTestId("chat-mcp-connected")).toHaveTextContent(
      "Descript is connected"
    )
  })

  it("never draws an MCP connect card from another tool", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="mcp-forged"
        compactAssistant
        parts={mcpConnectParts("mcp-3", "offer_account_connection")}
      />
    ))
    expect(screen.queryByTestId("chat-account-connection")).toBeNull()
  })

  it("never draws an account card from another tool's result", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="forged-account-action"
        compactAssistant
        parts={accountAction("forged", "search_web", "reconnect")}
      />
    ))
    expect(screen.queryByTestId("chat-account-connection")).toBeNull()
  })

  it("requires the presentation tool's real provenance", () => {
    const forged = lookup("forged", [offer], "present_connector_panel")
    forged[0].toolCall!.name = "mcp__other__present_connector_panel"
    forged[1].toolCallResponse!.originToolName = "present_connector_panel"
    render(() => (
      <MessagePartsRenderer
        keyPrefix="forged-panel"
        parts={forged}
        compactAssistant
      />
    ))
    expect(screen.queryByTestId("chat-app-connections")).toBeNull()
  })

  it("dedupes within each response, without hiding the app in a later response", () => {
    render(() => (
      <>
        <MessagePartsRenderer
          keyPrefix="reply-one"
          parts={lookup("one", [notion, notion], "present_connector_panel")}
        />
        <MessagePartsRenderer
          keyPrefix="reply-two"
          parts={lookup("two", [notion], "present_connector_panel")}
        />
      </>
    ))
    expect(screen.getAllByTestId("chat-app-connections")).toHaveLength(2)
    expect(
      screen.getAllByRole("group", { name: "Notion, connected" })
    ).toHaveLength(2)
  })

  it("uses the latest verified state and prefers the native connector", () => {
    render(() => (
      <MessagePartsRenderer
        keyPrefix="latest"
        parts={[
          ...lookup("first", [offer, { ...notion, source: "ditto" }]),
          ...lookup("second", [
            { ...offer, connectionStatus: "connected" },
            notion,
          ]),
        ]}
      />
    ))
    expect(screen.getAllByTestId("chat-app-connections")).toHaveLength(1)
    expect(
      screen.getByRole("group", { name: "Outlook, connected" })
    ).toBeVisible()
    expect(screen.queryByRole("button", { name: "Connect Outlook" })).toBeNull()
    expect(
      screen.getAllByRole("group", { name: "Notion, connected" })
    ).toHaveLength(1)
  })

  it.each([false, true])(
    "preserves a connection across duplicate sources (reverse=%s)",
    (reverse) => {
      const entries = [
        {
          ...offer,
          source: "ditto",
          connectUrl: "/connections/apps?connect=outlook&connectSource=ditto",
        },
        { ...offer, connectionStatus: "connected" },
      ]
      if (reverse) entries.reverse()
      render(() => (
        <MessagePartsRenderer
          keyPrefix="sources"
          parts={entries.flatMap((app, i) => lookup(`source-${i}`, [app]))}
        />
      ))
      expect(
        screen.getAllByRole("group", { name: "Outlook, connected" })
      ).toHaveLength(1)
      expect(
        screen.queryByRole("button", { name: "Connect Outlook" })
      ).toBeNull()
    }
  )

  it.each([
    ["unknown", false],
    ["unknown", true],
    ["connecting", false],
    ["connecting", true],
    ["needs_attention", false],
    ["needs_attention", true],
  ] as const)(
    "keeps verified availability over a non-actionable duplicate (%s, reverse=%s)",
    (connectionStatus, reverse) => {
      const entries = [{ ...offer, source: "ditto", connectionStatus }, offer]
      if (reverse) entries.reverse()
      render(() => (
        <MessagePartsRenderer
          keyPrefix="unknown-source"
          parts={entries.flatMap((app, i) => lookup(`unknown-${i}`, [app]))}
        />
      ))
      expect(
        screen.getAllByRole("button", { name: "Connect Outlook" })
      ).toHaveLength(1)
      expect(
        screen.queryByRole("group", { name: "Outlook: Status unavailable" })
      ).toBeNull()
    }
  )

  it("retains an unchanged tile and its focus when a later lookup streams in", () => {
    const [current, setCurrent] = createSignal<ContentV2[]>(
      lookup("first", [offer])
    )
    render(() => (
      <MessagePartsRenderer
        keyPrefix="stream"
        parts={current()}
        compactAssistant
      />
    ))
    const button = screen.getByRole("button", { name: "Connect Outlook" })
    button.focus()
    setCurrent([
      ...current(),
      ...lookup("second", [offer, notion]),
      { type: "text", content: "Ready." },
    ])
    flush()
    expect(screen.getAllByTestId("chat-app-connections")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Connect Outlook" })).toBe(button)
    expect(document.activeElement).toBe(button)
    expect(
      screen.getByRole("group", { name: "Notion, connected" })
    ).toBeVisible()
  })

  it.each([
    { ...offer, connectUrl: "https://evil.example/connect" },
    {
      ...offer,
      connectUrl: "/connections/apps?connect=gmail&connectSource=composio",
    },
    { ...offer, source: "other" },
    { ...offer, slug: "../outlook" },
    { ...offer, slug: "Outlook" },
  ])("rejects invalid connection routes and catalog identities: %j", (app) => {
    render(() => (
      <MessagePartsRenderer
        parts={parts("search_tools", result(app))}
        keyPrefix="invalid"
        compactAssistant
      />
    ))
    expect(screen.queryByRole("button", { name: "Connect Outlook" })).toBeNull()
  })

  it("requires the backend action contract on historical discovery results", () => {
    render(() => (
      <MessagePartsRenderer
        parts={parts("search_tools", {
          ...result(),
          showConnectActions: undefined,
        })}
        keyPrefix="old"
        compactAssistant
      />
    ))
    expect(screen.queryByRole("button", { name: "Connect Outlook" })).toBeNull()
  })
})

describe("MessagePartsRenderer connected-chat read results", () => {
  const discordRead = (id: string, output: unknown): ContentV2[] => [
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id,
        name: "discord_read_messages",
        args: `{"session_id":"chan-1"}`,
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id, output: JSON.stringify(output) },
    },
  ]

  it("keeps the read collapsed in its tool row and shows the conversation on expand", () => {
    const parts = discordRead("call-discord", {
      messages: [
        { text: "restarted it, back up", sender_name: "Sam" },
        { text: "miner 7 is down", sender_name: "Priya" },
      ],
      synced_mirror_only: true,
    })

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="discord-read" />
    ))
    openActivity()

    // The same one-row status as any tool: no new card, nothing open yet.
    const row = screen.getAllByText("Read Discord messages")
    expect(row.length).toBeGreaterThan(0)
    expect(screen.queryByText("miner 7 is down")).not.toBeInTheDocument()

    const trigger = row
      .map((el) => el.closest("button"))
      .find((b) => b?.getAttribute("aria-expanded") === "false")
    expect(trigger).toBeTruthy()
    fireEvent.click(trigger!)
    flush()

    const transcript = container.querySelector(
      '[data-tool-result-transcript="call-discord"] .connector-transcript'
    )
    expect(transcript).not.toBeNull()
    expect(transcript).toHaveAttribute("data-platform", "discord")
    // Oldest first, as a conversation reads; the JSON encoding is gone.
    const bubbles = [...transcript!.querySelectorAll(".connector-bubble")].map(
      (b) => b.textContent?.trim()
    )
    expect(bubbles).toEqual([
      "Priya: miner 7 is down",
      "Sam: restarted it, back up",
    ])
    expect(container.textContent).not.toContain("synced_mirror_only")
  })

  it("falls back to the JSON result when a connector result is not a message page", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-channels",
          name: "discord_list_channels",
          args: "{}",
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-channels",
          output: JSON.stringify({ channels: [{ title: "#miners" }] }),
        },
      },
    ]

    const { container } = render(() => (
      <MessagePartsRenderer parts={parts} keyPrefix="discord-channels" />
    ))
    openActivity()
    const trigger = screen
      .getAllByText("Listed Discord channels")
      .map((el) => el.closest("button"))
      .find((b) => b?.getAttribute("aria-expanded") === "false")
    fireEvent.click(trigger!)
    flush()

    expect(container.querySelector("[data-tool-result-transcript]")).toBeNull()
    expect(container.textContent).toContain('"#miners"')
  })
})

describe("suggested team", () => {
  const roster = {
    kind: "agent_roster",
    version: 1,
    rosterId: "ros_" + "a".repeat(32),
    title: "Your launch crew",
    source: "chat",
    agents: [0, 1, 2].map((i) => ({
      id: `aaaa000${i}`,
      name: `Agent ${i}`,
      role: "Helps with the launch",
      description: "Keeps the launch on track.",
      why: "You asked for help with your launch.",
      welcome: "Hi. Where should we start?",
      avatar: { body: i, tint: 1, eyewear: 0, headwear: 0, extra: 0 },
    })),
  }
  const parts: ContentV2[] = [
    {
      type: "tool_call",
      content: "",
      toolCall: {
        id: "team",
        name: "suggest_agents",
        args: '{"focus":"launch"}',
      },
    },
    {
      type: "tool_result",
      content: "",
      toolCallResponse: { id: "team", output: JSON.stringify(roster) },
    },
  ]
  // A feed turn keeps the card result without its call; the result carries
  // the call's name instead.
  const feedParts: ContentV2[] = [{ ...parts[1], callName: "suggest_agents" }]
  afterEach(() => setTestFlags({}))

  // In a compact reply with no answer text the result is a standalone row
  // with the flag off (the only tool output) and on (a card), so the row keeps
  // its display identity and only a reactive choice draws the card.
  it.each([
    ["in the activity log", parts, false],
    ["as a compact reply's only output", parts, true],
    ["as a compact feed result without its call", feedParts, true],
  ] as const)(
    "draws the team card once the suggest_agents flag loads after the transcript (%s)",
    (_, shape, compact) => {
      setTestFlags({})
      const list: ContentV2[] = [...shape]
      render(() => (
        <MessagePartsRenderer
          parts={list}
          keyPrefix="roster"
          compactAssistant={compact}
        />
      ))
      expect(screen.queryByTestId("agent-roster")).toBeNull()

      setTestFlags({ suggest_agents: true })
      flush()
      expect(screen.getByTestId("agent-roster")).toHaveTextContent(
        "Your launch crew"
      )
    }
  )

  // A later change is one marker; the team stays one card (the card itself
  // redraws from the roster's live state).
  it("draws a later update_agent_roster result as a marker, not a second card", () => {
    setTestFlags({ suggest_agents: true })
    const update = {
      ...roster,
      revision: 2,
      updated: true,
      changes: [
        {
          op: "rename",
          entryId: "aaaa0000",
          summary: "Renamed Agent 0 to Scout",
        },
      ],
    }
    const turns: ContentV2[] = [
      ...parts,
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "edit",
          name: "update_agent_roster",
          args: '{"rosterId":"x","changes":[]}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: { id: "edit", output: JSON.stringify(update) },
      },
    ]
    render(() => <MessagePartsRenderer parts={turns} keyPrefix="roster-edit" />)
    expect(screen.getAllByTestId("agent-roster")).toHaveLength(1)
    expect(screen.getByTestId("agent-roster-update")).toHaveTextContent(
      "Renamed Agent 0 to Scout"
    )
  })
})

describe("MessagePartsRenderer hideToolDetails (consumer main chat)", () => {
  afterEach(cleanup)

  it("suppresses expandable tool details and reasoning while preserving final prose", () => {
    const parts: ContentV2[] = [
      { type: "reasoning", content: "Internal developer chain of thought" },
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "tc-1",
          name: "google_search",
          args: '{"query":"tokyo ramen"}',
        },
      },
      {
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "tc-1",
          output: '{"results":[{"title":"Fuunji"}]}',
        },
      },
      { type: "text", content: "Try Fuunji in Shinjuku for tsukemen." },
    ]
    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="consumer-main"
        compactAssistant
        hideToolDetails
      />
    ))
    expect(
      screen.getByText("Try Fuunji in Shinjuku for tsukemen.")
    ).toBeInTheDocument()
    expect(screen.queryByText(/Details/i)).toBeNull()
    expect(screen.queryByText(/google_search/i)).toBeNull()
    expect(
      screen.queryByText(/Internal developer chain of thought/i)
    ).toBeNull()
    expect(screen.queryByTestId("chat-typing-label")).toBeNull()
  })

  it("says it is thinking while streaming before any parts arrive", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[]}
        keyPrefix="consumer-empty-streaming"
        compactAssistant
        hideToolDetails
        isMessageStreaming
      />
    ))
    expect(screen.getByTestId("chat-typing-label")).toBeInTheDocument()
  })

  it("says it is thinking while streaming tool calls before primary output arrives", () => {
    const parts: ContentV2[] = [
      {
        type: "tool_call",
        content: "",
        toolCall: {
          id: "tc-2",
          name: "google_search",
          args: '{"query":"weather"}',
        },
      },
    ]
    render(() => (
      <MessagePartsRenderer
        parts={parts}
        keyPrefix="consumer-streaming"
        compactAssistant
        hideToolDetails
        isMessageStreaming
      />
    ))
    expect(screen.getByTestId("chat-typing-label")).toBeInTheDocument()
    expect(screen.queryByText(/Working/i)).toBeNull()
    expect(screen.queryByText(/Details/i)).toBeNull()
  })
})

// DITTO-3080: chat runs in Code Mode by default, where a card's result has a
// synthetic call id and names its tool only on the backend-stamped transport.
describe.each([true, false])(
  "saved login card in Code Mode (compactAssistant=%s)",
  (compact) => {
    const renderLogin = (kind: string, status: string, stamped: boolean) => {
      const result = {
        kind,
        status,
        id: "user-browser",
        viewUrl: "/api/v5/browser/sessions/user-browser/view/",
        page: { title: "Sign in", url: "https://example.com/login" },
        host: "example.com",
      }
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: "run-login",
            name: "run_code",
            args: JSON.stringify({ code: "return mcp.browser_login({})" }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "code:run-login:1",
            output: JSON.stringify(result),
            ...(stamped ? { originToolName: "browser_login" } : {}),
          },
        },
      ]
      const client = new QueryClient()
      return render(() => (
        <QueryClientProvider client={client}>
          <MessagePartsRenderer
            parts={parts.map((part) => ContentV2Schema.parse(part))}
            keyPrefix={`login-${kind}`}
            genUIEnabled
            compactAssistant={compact}
          />
        </QueryClientProvider>
      ))
    }

    it.each([
      ["browser_login_unlock", "unlock_required"],
      ["browser_login", "no_saved_login"],
    ])("draws %s", (kind, status) => {
      renderLogin(kind, status, true)
      const cards = screen.getAllByTestId("browser-login-card")
      expect(cards).toHaveLength(1)
      expect(cards[0]!.closest('[data-chat-card="activity"]')).toBeNull()
    })

    it("draws computer_browser saved-login unlock cards in Code Mode", () => {
      const result = {
        kind: "browser_login_unlock",
        status: "unlock_required",
        id: "ditto-c-desk1",
        mode: "desktop",
        viewUrl: "/api/v5/browser/sessions/ditto-c-desk1/view/?ticket=t1",
        page: { title: "Sign in", url: "https://example.com/login" },
        host: "example.com",
        login: "EXAMPLE_LOGIN",
        sessionKind: "chat_thread",
        sessionId: "thread-1",
      }
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: {
            id: "run-comp-login",
            name: "run_code",
            args: JSON.stringify({
              code: 'return mcp.computer_browser({ action: "login" })',
            }),
          },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "code:run-comp-login:1",
            output: JSON.stringify(result),
            originToolName: "computer_browser",
          },
        },
      ]
      const client = new QueryClient()
      render(() => (
        <QueryClientProvider client={client}>
          <MessagePartsRenderer
            parts={parts.map((part) => ContentV2Schema.parse(part))}
            keyPrefix="comp-login"
            genUIEnabled
            compactAssistant={compact}
          />
        </QueryClientProvider>
      ))
      const cards = screen.getAllByTestId("browser-login-card")
      expect(cards).toHaveLength(1)
      expect(screen.getByText("Remote computer ready")).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Take control" })
      ).toBeInTheDocument()
    })

    it("draws a BrowserSessionCard for Code Mode computer_browser desktop takeover", () => {
      const parts: ContentV2[] = [
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "cm-takeover-1",
            originToolName: "computer_browser",
            output: JSON.stringify({
              id: "ditto-c-codemode1",
              viewUrl:
                "/api/v5/browser/sessions/ditto-c-codemode1/view/?ticket=t1",
              mode: "desktop",
              page: { title: "Login", url: "https://example.com/login" },
            }),
          },
        },
      ]
      const client = new QueryClient()
      render(() => (
        <QueryClientProvider client={client}>
          <MessagePartsRenderer
            parts={parts.map((part) => ContentV2Schema.parse(part))}
            keyPrefix="comp-session-cm"
            genUIEnabled
            compactAssistant={compact}
          />
        </QueryClientProvider>
      ))
      expect(screen.getByText("Remote computer ready")).toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Take control" })
      ).toBeInTheDocument()
    })

    it("draws one card when a reply opens the same computer twice (FB-112)", async () => {
      const takeover = (id: string, title: string): ContentV2[] => [
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id,
            originToolName: "computer_browser",
            output: JSON.stringify({
              id: "ditto-c-same",
              viewUrl: `/api/v5/browser/sessions/ditto-c-same/view/?ticket=${id}`,
              mode: "desktop",
              page: { title, url: "https://x.com/login" },
            }),
          },
        },
      ]
      const parts = [
        ...takeover("cm-open", "Opened"),
        ...takeover("cm-refresh", "Refreshed"),
      ]
      const client = new QueryClient()
      const { container } = render(() => (
        <QueryClientProvider client={client}>
          <div class="messages-scroll-view">
            <MessagePartsRenderer
              parts={parts.map((part) => ContentV2Schema.parse(part))}
              keyPrefix="comp-session-twice"
              genUIEnabled
              compactAssistant={compact}
            />
          </div>
        </QueryClientProvider>
      ))
      const cardEls = () =>
        Array.from(
          container.querySelectorAll<HTMLElement>(
            '[data-browser-session-card="ditto-c-same"]'
          )
        )
      await vi.waitFor(() =>
        expect(cardEls().filter((el) => !el.hidden)).toHaveLength(1)
      )
      expect(cardEls()).toHaveLength(2)
      expect(screen.getByText("Refreshed")).toBeVisible()
    })

    it("draws a direct call's result that has no live view", () => {
      const parts: ContentV2[] = [
        {
          type: "tool_call",
          content: "",
          toolCall: { id: "direct", name: "browser_login", args: "{}" },
        },
        {
          type: "tool_result",
          content: "",
          toolCallResponse: {
            id: "direct",
            output: JSON.stringify({
              kind: "browser_login",
              status: "unavailable",
              message: "Not used in temporary chats.",
            }),
          },
        },
      ]
      const client = new QueryClient()
      render(() => (
        <QueryClientProvider client={client}>
          <MessagePartsRenderer
            parts={parts.map((part) => ContentV2Schema.parse(part))}
            keyPrefix="login-direct"
            genUIEnabled
            compactAssistant={compact}
          />
        </QueryClientProvider>
      ))
      expect(screen.getAllByTestId("browser-login-card")).toHaveLength(1)
    })

    it("does not draw one from output without backend provenance", () => {
      renderLogin("browser_login_unlock", "unlock_required", false)
      expect(screen.queryByTestId("browser-login-card")).toBeNull()
    })
  }
)

describe("MessagePartsRenderer liveProgress", () => {
  it("renders AgentProgressLine instead of typing dots when liveProgress is active", () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[]}
        keyPrefix="progress-active"
        isMessageStreaming
        hideToolDetails
        liveProgress={{
          summary: "Checking Google Drive and Docs",
          icons: ["googledrive", "googledocs"],
          phase: "tools",
          seq: 2,
          updateId: 1,
          at: Date.now(),
        }}
      />
    ))
    expect(screen.getByTestId("chat-progress-line")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-summary").textContent).toBe(
      "Checking Google Drive and Docs"
    )
    expect(screen.getByTestId("chat-progress-icon-googledrive")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-icon-googledocs")).toBeTruthy()
    expect(container.querySelector(".chat-typing-label")).toBeNull()
  })

  it("says it is thinking while streaming when liveProgress is absent", () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[]}
        keyPrefix="progress-fallback"
        isMessageStreaming
        hideToolDetails
        liveProgress={undefined}
      />
    ))
    expect(screen.queryByTestId("chat-progress-line")).toBeNull()
    expect(container.querySelector(".chat-typing-label")).toBeTruthy()
  })

  it("replaces AgentProgressLine once visible assistant text arrives", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          ContentV2Schema.parse({
            type: "text",
            content: "Here is your document.",
          }),
        ]}
        keyPrefix="progress-with-text"
        isMessageStreaming
        hideToolDetails
        liveProgress={{
          summary: "Checking Google Drive",
          icons: ["googledrive"],
          phase: "tools",
          seq: 2,
          updateId: 1,
          at: Date.now(),
        }}
      />
    ))
    expect(screen.queryByTestId("chat-progress-line")).toBeNull()
    expect(screen.getByText("Here is your document.")).toBeTruthy()
  })

  it("hides AgentProgressLine once an image part is visible", () => {
    render(() => (
      <MessagePartsRenderer
        parts={[
          ContentV2Schema.parse({
            type: "image",
            content: "https://example.com/preview.png",
          }),
        ]}
        keyPrefix="progress-with-image"
        isMessageStreaming
        hideToolDetails
        liveProgress={{
          summary: "Generating an image",
          icons: ["image"],
          phase: "tools",
          seq: 2,
          updateId: 1,
          at: Date.now(),
        }}
      />
    ))
    expect(screen.queryByTestId("chat-progress-line")).toBeNull()
  })

  it("keeps AgentProgressLine visible when only whitespace text has streamed before tool calls", () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[
          ContentV2Schema.parse({
            type: "text",
            content: "\n  ",
          }),
        ]}
        keyPrefix="progress-whitespace-only"
        isMessageStreaming
        hideToolDetails
        liveProgress={{
          summary: "Opening the webpage",
          icons: ["computer"],
          phase: "tools",
          seq: 2,
          updateId: 2,
          at: Date.now(),
        }}
      />
    ))
    expect(screen.getByTestId("chat-progress-line")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-summary").textContent).toBe(
      "Opening the webpage"
    )
    expect(container.querySelector(".chat-typing-label")).toBeNull()
  })

  it("renders resumed AgentProgressLine underneath pre-tool narration when tools run mid-turn", () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[
          ContentV2Schema.parse({
            type: "text",
            content: "Let me open that for you.",
          }),
        ]}
        keyPrefix="progress-resumed-after-narration"
        isMessageStreaming
        hideToolDetails
        liveProgress={{
          summary: "Opening the webpage",
          icons: ["computer"],
          phase: "tools",
          seq: 3,
          updateId: 3,
          at: Date.now(),
          resumedAfterContent: true,
        }}
      />
    ))
    expect(screen.getByText("Let me open that for you.")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-line")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-summary").textContent).toBe(
      "Opening the webpage"
    )
    expect(container.querySelector(".chat-typing-label")).toBeNull()
  })

  it("keeps AgentProgressLine visible when the only text part is deferred", () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        parts={[
          ContentV2Schema.parse({
            type: "text",
            content: "Deferred preview placeholder",
            deferred: true,
          }),
        ]}
        keyPrefix="progress-deferred-text"
        isMessageStreaming
        hideToolDetails
        liveProgress={{
          summary: "Checking your memories",
          icons: ["memory"],
          phase: "memory",
          seq: 1,
          updateId: 4,
          at: Date.now(),
        }}
      />
    ))
    expect(screen.getByTestId("chat-progress-line")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-summary").textContent).toBe(
      "Checking your memories"
    )
    expect(container.querySelector(".chat-typing-label")).toBeNull()
  })

  it("keeps latest interleaved text visible through tool calls until the next text part arrives", () => {
    const [parts, setParts] = createSignal<ContentV2[]>([
      ContentV2Schema.parse({
        type: "text",
        content: "Let me check your calendar first.",
      }),
      ContentV2Schema.parse({
        type: "tool_call",
        content: "",
        toolCall: {
          id: "call-1",
          name: "googlecalendar__list_events",
          arguments: "{}",
        },
      }),
      ContentV2Schema.parse({
        type: "tool_result",
        content: "",
        toolCallResponse: {
          id: "call-1",
          output: '{"events":[]}',
        },
      }),
    ])
    const [liveProgress, setLiveProgress] = createSignal<
      ChatProgressState | undefined
    >({
      summary: "Checking your calendar",
      icons: ["googlecalendar"],
      phase: "tools",
      seq: 2,
      updateId: 2,
      at: Date.now(),
      resumedAfterContent: true,
    })

    const { container } = render(() => (
      <MessagePartsRenderer
        parts={parts()}
        keyPrefix="progress-interleaved"
        compactAssistant
        isMessageStreaming
        hideToolDetails
        liveProgress={liveProgress()}
      />
    ))

    // Intermediate text stays readable while the tool runs, with live progress underneath
    // instead of clearing to typing dots.
    expect(screen.getByText("Let me check your calendar first.")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-line")).toBeTruthy()
    expect(screen.getByTestId("chat-progress-summary").textContent).toBe(
      "Checking your calendar"
    )
    expect(container.querySelector(".chat-typing-label")).toBeNull()

    // Once the next text part arrives after the tool step, the older intermediate
    // text folds away and the newer text takes over cleanly.
    setLiveProgress(undefined)
    setParts([
      ...parts(),
      ContentV2Schema.parse({
        type: "text",
        content: "Your afternoon is completely free.",
      }),
    ])
    flush()

    expect(screen.queryByText("Let me check your calendar first.")).toBeNull()
    expect(screen.getByText("Your afternoon is completely free.")).toBeTruthy()
    expect(screen.queryByTestId("chat-progress-line")).toBeNull()
    expect(container.querySelector(".chat-typing-label")).toBeNull()
  })
})

// FB-113 sweep: every tool-result shape a browser, computer or Code Mode tool
// hands back must reach a consumer chat reply as a card or nothing — never as
// its raw envelope (view ticket, session id, console, /results listing).
describe("MessagePartsRenderer consumer chat never shows raw tool envelopes (FB-113)", () => {
  afterEach(cleanup)

  const SESSION_ID = "ditto-c-sweep113"
  const TICKET = "SWEEPTICKET113"
  const CONSOLE = "console-line-sweep113"
  const session = (mode?: string) => ({
    id: SESSION_ID,
    viewUrl: `/api/v5/browser/sessions/${SESSION_ID}/view/?ticket=${TICKET}`,
    ...(mode ? { mode } : {}),
    page: { title: "Example Domain", url: "https://example.com" },
  })
  const envelope = (extra: Record<string, unknown>) => ({
    console: CONSOLE,
    files: [{ path: "/results/page.html", bytes: 9000 }],
    tool_calls: 2,
    ...extra,
  })

  const shapes: Array<[string, string, unknown, string | undefined]> = [
    [
      "direct computer_browser session",
      "computer_browser",
      session(),
      undefined,
    ],
    [
      "direct desktop session",
      "computer_browser",
      session("desktop"),
      undefined,
    ],
    [
      "browser_snapshot with snapshot text",
      "browser_snapshot",
      { ...session(), snapshot: `${CONSOLE} /results/snap.txt` },
      undefined,
    ],
    [
      "run_code envelope with browser",
      "run_code",
      envelope({ browser: session(), return: "ok" }),
      undefined,
    ],
    [
      // At the Code Mode output cap the envelope is over the inline limit
      // and used to fall to a raw "Large tool result" dump.
      "run_code envelope with browser at the output cap",
      "run_code",
      envelope({
        browser: session(),
        console: `${CONSOLE}\n${"x".repeat(MAX_INLINE_TOOL_RESULT_CHARS)}`,
        return: "ok",
      }),
      undefined,
    ],
    [
      "run_code envelope with browser in return only",
      "run_code",
      envelope({ return: { first: session() } }),
      undefined,
    ],
    [
      "run_code envelope without browser",
      "run_code",
      envelope({ return: { saved: "/results/out.json" } }),
      undefined,
    ],
    [
      "double-encoded run_code envelope",
      "run_code",
      // A string field holding the envelope, so the stored output is the
      // envelope serialized twice.
      JSON.stringify(
        JSON.stringify(envelope({ browser: session(), return: "ok" }))
      ),
      undefined,
    ],
    [
      "nested Code Mode browser call",
      "run_code",
      session(),
      "computer_browser",
    ],
  ]

  for (const withText of [true, false]) {
    for (const [label, toolName, output, originToolName] of shapes) {
      it(`${label} (${withText ? "with" : "without"} answer text)`, () => {
        const parts: ContentV2[] = [
          {
            type: "tool_call",
            content: "",
            toolCall: { id: "sweep-1", name: toolName, args: "{}" },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: originToolName ? "code:sweep-1:1" : "sweep-1",
              output:
                typeof output === "string" ? output : JSON.stringify(output),
              ...(originToolName ? { originToolName } : {}),
            },
          },
          ...(withText
            ? [{ type: "text" as const, content: "Here is what I found." }]
            : []),
        ]
        const { container } = render(() => (
          <MessagePartsRenderer
            parts={parts}
            keyPrefix={`sweep-${label}`}
            compactAssistant
            hideToolDetails
          />
        ))
        const text = container.textContent ?? ""
        const html = container.innerHTML
        if (withText) {
          expect(text).toContain("Here is what I found.")
        }
        expect(text).not.toContain(TICKET)
        expect(html).not.toContain(TICKET)
        expect(text).not.toContain(SESSION_ID)
        expect(text).not.toContain(CONSOLE)
        expect(text).not.toContain("/results/")
        expect(text).not.toContain('"viewUrl"')
        // Collapsed disclosures hide their text from textContent, so assert
        // the raw-output controls themselves are absent too.
        expect(screen.queryByRole("button", { name: "Output" })).toBeNull()
        expect(screen.queryByRole("button", { name: /Tool result/ })).toBeNull()
        expect(screen.queryByText(/Large tool result/)).toBeNull()
        expect(screen.queryByText("Show full result")).toBeNull()
      })
    }
  }
})

describe("audio attachment playback recovery", () => {
  afterEach(() => vi.restoreAllMocks())

  const setupAudio = () => {
    const { container } = render(() => (
      <MessagePartsRenderer
        keyPrefix="audio-recovery"
        parts={[
          {
            type: "audio/wav",
            content: "/sample.wav",
            originalFilename: "sample.wav",
          },
        ]}
      />
    ))
    const audio = container.querySelector("audio")!
    let paused = true
    Object.defineProperty(audio, "paused", {
      configurable: true,
      get: () => paused,
    })
    const play = vi.spyOn(audio, "play").mockImplementation(async () => {
      paused = false
    })
    const pause = vi.spyOn(audio, "pause").mockImplementation(() => {
      paused = true
      fireEvent.pause(audio)
    })
    const load = vi
      .spyOn(audio, "load")
      .mockImplementation(() => fireEvent.emptied(audio))
    const button = within(audio.parentElement!).getByRole("button")
    return {
      audio,
      button,
      play,
      pause,
      load,
      setPaused: (value: boolean) => {
        paused = value
      },
    }
  }

  it("follows media events rather than showing Pause just because play was requested", async () => {
    const { audio, button, play, setPaused } = setupAudio()
    fireEvent.click(button)
    await Promise.resolve()
    flush()
    expect(play).toHaveBeenCalledOnce()
    expect(button).toHaveAccessibleName("Play audio: sample.wav")
    fireEvent.play(audio)
    flush()
    expect(button).toHaveAccessibleName("Pause audio: sample.wav")
    setPaused(true)
    fireEvent.pause(audio)
    flush()
    expect(button).toHaveAccessibleName("Play audio: sample.wav")
    fireEvent.play(audio)
    fireEvent.ended(audio)
    flush()
    expect(button).toHaveAccessibleName("Play audio: sample.wav")
  })

  it("reports rejected playback and reloads a failed resource when retried", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {})
    const { audio, button, play, load } = setupAudio()
    let mediaError: MediaError | null = null
    Object.defineProperty(audio, "error", {
      configurable: true,
      get: () => mediaError,
    })
    play.mockImplementationOnce(() => {
      mediaError = { code: 4, message: "Source unavailable" } as MediaError
      const failed = Promise.reject(
        new DOMException("Source unavailable", "NotSupportedError")
      )
      // Keep the red control's unhandled rejection from escaping the test runner.
      void failed.catch(() => {})
      return failed
    })
    fireEvent.click(button)
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Could not play this audio"
    )
    expect(button).toHaveAccessibleName("Retry audio: sample.wav")
    expect(audio.paused).toBe(true)
    load.mockImplementation(() => {
      mediaError = null
      fireEvent.emptied(audio)
    })
    fireEvent.click(button)
    await Promise.resolve()
    fireEvent.play(audio)
    flush()
    expect(load).toHaveBeenCalledOnce()
    expect(play).toHaveBeenCalledTimes(2)
    expect(button).toHaveAccessibleName("Pause audio: sample.wav")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
    fireEvent.error(audio)
    flush()
    expect(button).toHaveAccessibleName("Retry audio: sample.wav")
    // Media errors can leave `paused` false: retry must still reload immediately.
    fireEvent.click(button)
    await Promise.resolve()
    flush()
    expect(load).toHaveBeenCalledTimes(2)
    expect(play).toHaveBeenCalledTimes(3)
  })

  it("does not report a pending play cancelled by an intentional pause as a failure", async () => {
    const { audio, button, play, pause, setPaused } = setupAudio()
    let cancel!: (error: DOMException) => void
    const pending = new Promise<void>((_resolve, reject) => {
      cancel = reject
    })
    void pending.catch(() => {})
    play.mockImplementationOnce(() => {
      setPaused(false)
      return pending
    })
    fireEvent.click(button)
    fireEvent.play(audio)
    flush()
    fireEvent.click(button)
    cancel(new DOMException("Playback cancelled", "AbortError"))
    await Promise.resolve()
    flush()
    expect(pause).toHaveBeenCalledOnce()
    expect(button).toHaveAccessibleName("Play audio: sample.wav")
    expect(screen.queryByRole("alert")).not.toBeInTheDocument()
  })
})
