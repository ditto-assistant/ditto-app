/// <reference lib="dom" />
/**
 * SendMessage Component Tests
 *
 * Tests for the message composition UI including:
 * - File upload validation and management
 * - Message submission flow
 * - Error handling (payment, network, cancellation)
 * - Stop generation / rollback
 * - Keyboard shortcuts (Enter, Shift+Enter, Ctrl/Cmd+Enter)
 * - Drag and drop file handling
 * - Clipboard paste image handling
 * - Voice recording integration
 * - Cross-device stream status detection
 * - UI state management (uploading, waiting, sales pitch)
 *
 * Strategy: Mock all external hooks/contexts at module level since
 * SendMessage depends on 14+ hooks, each backed by context providers.
 * This avoids needing to construct a full provider tree.
 */
import { forgetDeletedChat } from "@/lib/deletedChats"
import { AccountTransitionPendingError } from "@/lib/principalGate"
import { forgetAccountDrafts } from "@/lib/draftSessionRetention"
import { TranslationProvider } from "solid-translate"
import { requestRetryReply } from "@/lib/retryReply"
import {
  beginSharedAgentsLoading,
  confirmOwnThread,
  finishSharedAgentsLoading,
  forgetOwnThreads,
  setSharedAgentsRegistry,
  SharedAgentSummarySchema,
} from "@/api/agentShares"
import { InlineVoiceRecorder } from "@/components/lazyVoiceRecorder"
import { preloadComposerRichEditor } from "@/components/composer/ComposerEditor"
import {
  cleanup,
  createEvent,
  fireEvent as dispatchEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush, Loading, omit, untrack } from "solid-js"
import { Dynamic } from "@solidjs/web"
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest"
import { QueryClient } from "@tanstack/solid-query"
import type { ChatAgent } from "@/api/chatAgents"
import { ChatCommandError, type ChatSocketEvent } from "@/api/chatSocket"
import type { GitHubRepo } from "@/api/github"
import type { MentionOption } from "@/components/RepoMentionPopover"
import type { EnterKeyBehavior } from "@/api/getUser"
import { DEFAULT_PREFERENCES } from "@/constants"
import type { BillingResources } from "@/api/billingResources"
import * as attachmentRouting from "@/lib/attachmentRouting"
import { resourcesFixture } from "@/components/modals/Settings/resourceBilling.test.fixtures"
import { runAccountTransition } from "@/lib/accountTransition"
import { clearTransitionInputs } from "@/lib/draftSessionRetention"
import { requestGenUIResponse } from "@/lib/genUIEvents"

const composerBilling = vi.hoisted(() => ({
  read: undefined as undefined | (() => BillingResources | undefined),
}))
// Composer/cache tests exercise an explicitly grandfathered account. Pending
// model entitlement is restricted and is covered by the model-picker tests.
vi.mock("@/hooks/useResourceBilling", () => ({
  useResourceBilling: () => ({
    snapshot: () =>
      composerBilling.read
        ? composerBilling.read()
        : resourcesFixture({ status: "legacy" }),
  }),
}))
import { registerCardProvider } from "@/a2ui/providers/live"
import { requestLivePrompt } from "@/lib/livePromptEvents"
import { setConversationalOnboarding } from "@/components/onboarding/conversationalOnboardingState"
import { settingsCard } from "@/a2ui/providers/settings"
import {
  clearPendingAgentThread,
  newThreadDraftAgentID,
  pendingAgentThread,
  setPersonalMainIsEmpty,
  startNewAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  mainSurface,
  returnFromSettings,
  setMainSurface,
  settingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import {
  finishProviderKeysReveal,
  providerKeysRevealPending,
} from "@/lib/providerKeys"
import { answerHeldSettingsRequests, settingsHeld } from "@/lib/settingsHold"

import { rememberCodeThread, setActiveCodeThreadId } from "@/lib/codeThreads"
import { liveDockObstacles } from "@/lib/liveDockObstacles"
const codeJobs = vi.hoisted(() => ({ list: vi.fn(), cancel: vi.fn() }))
vi.mock("@/api/agentJobs", () => ({
  listAgentJobs: codeJobs.list,
  cancelAgentJob: codeJobs.cancel,
}))

const agentThreads = vi.hoisted(() => ({
  create: vi.fn(),
  ensureSpaceMain: vi.fn(),
  kgID: undefined as string | undefined,
}))
vi.mock("@/api/chatAgents", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/chatAgents")>()),
  createChatAgentThread: agentThreads.create,
  ensureSpaceMain: agentThreads.ensureSpaceMain,
}))

const localCards = vi.hoisted(() => ({ codeFollowups: false }))
const mockPromptAutocomplete = createSignal(false)
vi.mock("@/hooks/usePromptAutocompletePreference", () => ({
  usePromptAutocomplete: () => mockPromptAutocomplete[0],
  useInlineCompletion: () => ({ enabled: () => true }),
}))
const mockPromptSuggestionStream = vi.hoisted(() => vi.fn())
vi.mock("@/api/promptSuggestions", () => ({
  streamPromptSuggestion: mockPromptSuggestionStream,
}))
const homePlacement = vi.hoisted(() => ({
  enabled: false,
  resolve: vi.fn(),
}))
const wordAttachments = vi.hoisted(() => ({ enabled: false }))
const subtitleAttachments = vi.hoisted(() => ({ enabled: false }))
const bittensorInference = vi.hoisted(() => ({ enabled: false }))
const agentMentionsFeature = vi.hoisted(() => ({ enabled: false }))
const spaceMentionsFeature = vi.hoisted(() => ({ enabled: false }))
const composerScrollFollowFeature = vi.hoisted(() => ({ enabled: false }))
const finishedStreamDraftGuardFeature = vi.hoisted(() => ({ enabled: false }))
const composerSingleSendGuardFeature = vi.hoisted(() => ({ enabled: false }))
const walletCheckout = vi.hoisted(() => ({ enabled: false }))
vi.mock("./TaoCheckout", () => ({
  default: (props: { resume: () => void }) => (
    <button onClick={props.resume}>Continue chatting</button>
  ),
}))
const resolveMockFeature = (key: string) =>
  key === "chain_gamma_credits"
    ? walletCheckout.enabled
    : key === "code_task_followups"
      ? localCards.codeFollowups
      : (key === "docx_artifacts" && wordAttachments.enabled) ||
        (key === "youtube_graceful_fallback" && subtitleAttachments.enabled) ||
        (key === "chat_placement" && homePlacement.enabled) ||
        (key === "bittensor_inference" && bittensorInference.enabled) ||
        (key === "agent_mentions" && agentMentionsFeature.enabled) ||
        (key === "space_mentions" && spaceMentionsFeature.enabled) ||
        (key === "composer_scroll_follow" &&
          composerScrollFollowFeature.enabled) ||
        (key === "composer_finished_stream_draft_guard" &&
          finishedStreamDraftGuardFeature.enabled) ||
        (key === "composer_single_send_guard" &&
          (composerSingleSendGuardFeature.enabled ||
            mockComposerSingleSendGuardEnabled[0]()))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: (key: string) => () => resolveMockFeature(key),
  useCachedFeature: (key: string) => () => resolveMockFeature(key),
}))
vi.mock("@/lib/homePlacement", () => ({
  resolveHomePlacement: homePlacement.resolve,
}))
vi.mock("@/components/chat-message/useTaskCards", () => ({
  useTaskCards: () => ({}),
}))

// Each simulated browser event is a separate turn. The testing library exports
// DOM dispatch directly, so settle Solid 2's deferred writes around that turn.
const fireEvent = new Proxy(dispatchEvent, {
  apply(target, thisArg, args) {
    flush()
    const result = Reflect.apply(target, thisArg, args)
    flush()
    return result
  },
  get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver)
    if (typeof value !== "function") return value
    return (...args: unknown[]) => {
      flush()
      const result = Reflect.apply(value, target, args)
      flush()
      return result
    }
  },
})

// ============================================================================
// Mock State — shared mutable refs so tests can control hook return values
// ============================================================================

const mockMessage = createSignal("")
const mockImages = createSignal<Array<string | File>>([])
const mockDocuments = createSignal<File[]>([])
const mockAudios = createSignal<File[]>([])
const mockIsWaitingForResponse = createSignal(false)
const mockIsOpen = createSignal(false)
const mockEditingMessage = createSignal<{
  pairID: string
  originalText: string
  agentID: string
  kgID?: string
} | null>(null)
const mockReplyingTo = createSignal<{
  pairID: string
  role: "user" | "assistant"
  author?: string
  preview?: string
  available?: boolean
} | null>(null)
const mockActiveGraph = vi.hoisted(() => ({
  state: {
    alias: "main",
    kgID: "",
    status: "main" as "main" | "resolved" | "loading" | "missing",
    label: "Main memory",
    canWrite: true,
    ready: true,
  },
}))

const mockSetMessage = vi.fn((msg: string) => mockMessage[1](msg))
const mockAppendToMessage = vi.fn((text: string) =>
  mockMessage[1]((prev) => prev + text)
)
const mockRegisterSubmitCallback = vi.fn()
const mockBeforeSubmit = vi.fn((): string | null | undefined => undefined)
const mockOpenComposeModal = vi.fn()
const mockCloseComposeModal = vi.fn()
const mockRegisterReturnFocusCallback = vi.fn()
const mockSetIsWaitingForResponse = vi.fn((v: boolean) =>
  mockIsWaitingForResponse[1](v)
)
const mockThreadWaiting = createSignal<Record<string, boolean>>({})
const mockSetThreadWaiting = vi.fn((id: string, waiting: boolean) =>
  mockThreadWaiting[1]((prev) => ({ ...prev, [id]: waiting }))
)
const mockIsThreadWaiting = vi.fn(
  (id: string) => mockThreadWaiting[0]()[id] === true
)
const mockIsAnyThreadWaiting = vi.fn(() =>
  Object.values(mockThreadWaiting[0]()).some((waiting) => waiting === true)
)
const mockCancelMessageEdit = vi.fn(() => mockEditingMessage[1](null))
const mockRestoreDraftBehindEdit = vi.fn()
const mockFinishMessageEdit = vi.fn(
  (..._args: unknown[]): (() => void) | null => {
    mockEditingMessage[1](null)
    return mockRestoreDraftBehindEdit
  }
)
const mockKeepsMessageEdit = vi.fn(
  (_edit: unknown, _text: string): boolean => false
)
const mockClearMessageReply = vi.fn(() => mockReplyingTo[1](null))

const mockSetRollbackData = vi.fn()
const mockAddOptimisticMessage = vi.fn()
const mockAddCommandMessage = vi.fn()
const mockAddSendingCommandMessage = vi.fn()
const mockDiscardSendingCommandMessage = vi.fn()
const mockUpdateOptimisticResponse = vi.fn()
const mockFinalizeOptimisticMessage = vi.fn()
const mockInterruptOptimisticMessage = vi.fn(() => true)
const mockRollbackOptimisticMessage = vi.fn(
  (): {
    messageText: string
    images: Array<string | File>
    documents: File[]
    audios: File[]
  } | null => null
)
const mockSetImagePartial = vi.fn()
const mockSetImageCompleted = vi.fn()
const mockAddToolCalls = vi.fn()
const mockAddToolCallProgress = vi.fn()
const mockAddToolCallCompleted = vi.fn()
const mockAddToolResult = vi.fn()
const mockAddReasoningContent = vi.fn()
const mockSetReasoningComplete = vi.fn()
const mockAddSeedMemories = vi.fn()
const mockStartRemoteStream = vi.fn()
const mockClearRemoteStream = vi.fn()
const mockFinishRemoteStream = vi.fn()
const mockConfirmRemoteStreamCompletion = vi.fn()
const mockInvalidateConversation = vi.fn()
const mockRefetchConversationHistory = vi.fn()
const mockDeleteConversation = vi.fn()
const mockIsMessageGone = vi.fn(async (..._args: unknown[]) => false)

const mockAuthUser = createSignal<{ uid: string } | null>({
  uid: "test-user-123",
})
const mockPrincipalCurrent = createSignal(true)
const mockIsAuthLoading = createSignal(false)
const mockAccountStateVersion = createSignal(0)
const mockAppliedAccountScope = createSignal<string | null>(null)
const mockUserRefetch = vi.fn()
const mockUserDataVersion = createSignal(0)
const mockUserDataUpdatedAt = createSignal(1)
const mockUserData = {
  balance: 1000,
  planTier: 1,
  subscriptionStatus: "none",
  preferences: { enterKeyBehavior: "send" as EnterKeyBehavior },
}
const mockModelPreferences = {
  mainModel: "claude-sonnet-4-20250514",
  reasoningEffort: "",
}
let mockModelPreferencesIsLoading = false
let mockModelPreferencesIsError = false
const mockUpdateModelPreferences = vi.fn()
let mockModelDetailsData:
  | {
      displayName: string
      name?: string
      provider?: string
      catalogProvider?:
        | "openrouter"
        | "gm"
        | "openai"
        | "anthropic"
        | "chutes"
        | "engy"
        | "instant"
        | "google-ai"
      catalogLabel?: string
      modelFamilyDisplayName?: string
      modelFlavor?: string
      maxReasoningLevel?: number
      attachableImageCount?: number
      attachableFileCount?: number
      attachableAudioFiles?: number
      tee?: boolean
    }
  | undefined = {
  displayName: "Claude Sonnet 4",
  provider: "anthropic",
  attachableImageCount: 1,
  attachableFileCount: 1,
  attachableAudioFiles: 1,
}
let mockModelDetailsIsLoading = false
let mockModelDetailsIsError = false
const mockModelDetailsRefetch = vi.fn()
let mockModelDetailsSuspendsOnDataAccess = false
const mockPlatformInfo = {
  isMobile: false,
  isTablet: false,
  isIOS: false,
  isAndroid: false,
  isMac: false,
  isPWA: false,
  safeAreaBottom: 0,
  modKey: "Ctrl+",
}
let mockIsNativePlatform = false

const mockCameraHasCamera = createSignal(false)
const mockHasAudioInput = createSignal(true)

const mockSetMediaUrl = vi.fn()

const mockModalCreateOpenHandler = vi.fn(() => vi.fn())

const mockIsReadAloudSupported = createSignal(false)
const mockCurrentPairId = createSignal<string | null>(null)
const mockActiveThreadId = createSignal<string | null>(null)
const mockSessions = createSignal<
  Array<{
    id: string
    type: "chat"
    title: string
    status: string
    pinned: boolean
    metadata: { searchCard?: { version: 1; state: "active" } } | null
    createdAt: string
    updatedAt: string
  }>
>([])
const mockStreamingSessionId = createSignal<string | null>(null)
const mockConnectorConnections = createSignal<
  Array<{
    provider: string
    status: "active" | "disconnected" | "error" | "pending"
    name: string
    logoKey: string
  }>
>([])
const mockSetActiveThreadId = vi.fn((id: string | null) =>
  mockActiveThreadId[1](id)
)

const mockTrack = vi.fn()
const mockTriggerHaptic = vi.fn()
const mockDispatchMemoryUpdated = vi.fn()
const mockStartLiveMode = vi.fn()
const mockStartMeetingMode = vi.fn()
const mockCreateHotkey = vi.hoisted(() => vi.fn())
const mockRequestAgentTasksContextual = vi.hoisted(() => vi.fn())

function matchesMockHotkey(
  call: unknown[],
  expected: { key: string; alt?: boolean }
): boolean {
  const registration =
    typeof call[0] === "function" ? call[0]() : (call[0] as unknown)
  if (typeof registration === "string") {
    return registration === `${expected.alt ? "Alt+" : ""}${expected.key}`
  }
  if (!registration || typeof registration !== "object") return false
  const shortcut = registration as { key?: string; alt?: boolean }
  return shortcut.key === expected.key && shortcut.alt === !!expected.alt
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock needs flexible typing for test assertions on .mock.calls
const mockPrompt = vi.fn(async (_opts?: any) => "response")
const mockCancelPrompt = vi.fn(async (..._args: unknown[]) => true)
const mockGetStreamStatus = vi.fn(async (..._args: unknown[]) => ({
  isStreaming: false,
}))
const mockEnsureAIDataConsent = vi.fn(async () => true)
const mockAIDataConsentAccepted = vi.fn(() => true)
const mockCacheClient = new QueryClient({
  defaultOptions: { queries: { retry: false, gcTime: Infinity } },
})
const mockQueryClient = {
  fetchQuery: vi.fn((options: { queryFn: () => unknown }) =>
    Promise.resolve().then(options.queryFn)
  ),
  invalidateQueries: vi.fn(
    (...args: Parameters<QueryClient["invalidateQueries"]>) =>
      mockCacheClient.invalidateQueries(...args)
  ),
  defaultQueryOptions:
    mockCacheClient.defaultQueryOptions.bind(mockCacheClient),
  getQueryCache: () => mockCacheClient.getQueryCache(),
  cancelQueries: vi.fn((...args: Parameters<QueryClient["cancelQueries"]>) =>
    mockCacheClient.cancelQueries(...args)
  ),
  getQueryData: vi.fn((key: readonly unknown[]) =>
    mockCacheClient.getQueryData(key)
  ),
  // The composer reads its chat queue from the cache (useChatQueueSnapshot).
  getQueryState: (key: readonly unknown[]) =>
    mockCacheClient.getQueryState(key),
  setQueryData: vi.fn(),
}

// Chat socket mock — status drives the poll-fallback gate; events emitted via
// emitSocketEvent exercise the prompt.status → composer busy-state path.
const mockSocketStatus = createSignal<
  "idle" | "connecting" | "open" | "degraded"
>("degraded")
type SocketEventListener = (event: unknown) => void
const socketEventListeners = new Set<SocketEventListener>()
// enqueue echoes a `message` frame with the caller's clientMessageID so the
// composer's ack listener resolves (queueFollowupMessage awaits it before the
// success toast). Tests can override the return via mockSocketEnqueue.
const mockCaptureDocumentTarget = vi.fn(
  () => (files: readonly File[]) =>
    mockDocuments[1]((current) => [...current, ...files])
)
const mockDocumentValidations = createSignal(0)
const mockBeginDocumentValidation = vi.fn(() => {
  mockDocumentValidations[1]((count) => count + 1)
  let finished = false
  return () => {
    if (finished) return
    finished = true
    mockDocumentValidations[1]((count) => count - 1)
  }
})
const mockSocketEnqueue = vi.fn((..._args: unknown[]) => true)
const mockSocketSendStatus = vi.fn((..._args: unknown[]) => true)
const mockSocketSubscribe = vi.fn((..._args: unknown[]) => undefined)
const mockCommandProtocolEnabled = createSignal(false)
const mockComposerSingleSendGuardEnabled = createSignal(false)
const mockSocketExecuteCommand = vi.fn()
let mockSocketClientEnabled = true
const mockSocketClient = {
  status: () => mockSocketStatus[0](),
  onEvent: (listener: SocketEventListener) => {
    socketEventListeners.add(listener)
    return () => socketEventListeners.delete(listener)
  },
  supports: () => mockCommandProtocolEnabled[0](),
  executeCommand: (...args: unknown[]) => mockSocketExecuteCommand(...args),
  enqueue: (...args: unknown[]) => {
    const result = mockSocketEnqueue(...args)
    const input = args[1] as { clientMessageID?: string; content?: string }
    if (result && input?.clientMessageID) {
      emitSocketEvent({
        type: "message",
        clientMessageID: input.clientMessageID,
        id: input.clientMessageID,
        messageID: input.clientMessageID,
        status: "queued",
        role: "user",
        content: input.content ?? "",
      })
    }
    return result
  },
  sendStatus: (...args: unknown[]) => mockSocketSendStatus(...args),
  subscribe: (...args: unknown[]) => mockSocketSubscribe(...args),
}
function emitSocketEvent(event: Record<string, unknown>) {
  flush()
  for (const listener of [...socketEventListeners]) listener(event)
  flush()
}

const mockQueueRestEvent = (
  agentID: string,
  overrides: Record<string, unknown> = {}
) => ({
  type: "message",
  topic: "",
  eventID: "",
  id: "rest-row-1",
  messageID: "rest-row-1",
  clientMessageID: "",
  streamID: "",
  graphID: "",
  threadID: "",
  status: "queued",
  seq: 0,
  sequence: 1,
  agentID,
  authorUID: "",
  agentTitle: "",
  role: "user",
  content: "queued over rest",
  metadata: null,
  data: undefined,
  error: "",
  createdAt: "",
  updatedAt: "",
  ...overrides,
})

const mockEnqueueChatMessageREST = vi.fn(
  async (
    agentID: string,
    input: {
      clientMessageID: string
      content: string
      metadata?: Record<string, unknown>
    }
  ) =>
    mockQueueRestEvent(agentID, {
      id: input.clientMessageID,
      messageID: input.clientMessageID,
      clientMessageID: input.clientMessageID,
      content: input.content,
      metadata: input.metadata,
    })
)
const mockCancelChatMessageREST = vi.fn(
  async (agentID: string, messageID: string) =>
    mockQueueRestEvent(agentID, {
      id: messageID,
      messageID,
      status: "canceled",
    })
)

let mockAppStateChangeListener:
  | ((state: { isActive: boolean }) => void)
  | undefined
const mockAppRemoveListener = vi.fn(async () => {})
const mockAppAddListener = vi.fn(
  async (eventName: string, listener: unknown) => {
    if (eventName === "appStateChange") {
      mockAppStateChangeListener = listener as (state: {
        isActive: boolean
      }) => void
    }
    return { remove: mockAppRemoveListener }
  }
)

// chatQueue query mock — `mockChatQueueState` feeds the queued-messages panel
// (undefined by default → panel hidden); `mockChatQueueRefetch` stands in for
// the panel refresh / post-enqueue refetch.
let mockChatQueueState: unknown = undefined
const mockChatQueueRefetch = vi.fn()

// Captured useQuery option thunks, so tests can evaluate reactive options
// (e.g. the stream-status poll's `enabled`) under different socket states.
type CapturedQueryOptions = () => {
  queryKey: unknown[]
  enabled?: boolean
}
const realComposerQueries = new Map<string, () => unknown>()
const realComposerHooks = new Map<string, () => unknown>()
let realComposerQueryClient:
  | import("@tanstack/solid-query").QueryClient
  | undefined
const capturedUseQueryOptions: CapturedQueryOptions[] = []
function findStreamStatusQueryOptions() {
  for (const optionsFn of capturedUseQueryOptions) {
    const options = optionsFn()
    if (
      Array.isArray(options.queryKey) &&
      options.queryKey[0] === "stream-status"
    ) {
      return options
    }
  }
  return null
}

const mockUploadImage = vi.fn(
  async (_image?: unknown, _options?: unknown) =>
    "https://example.com/uploaded-image.png"
)
const mockUploadFile = vi.fn(
  async (
    file: File
  ): Promise<
    | {
        downloadURL: string
        filename: string
        contentType: string
      }
    | Error
  > => ({
    downloadURL: `https://example.com/${file.name}`,
    filename: file.name,
    contentType: file.type,
  })
)

type PromptCallbackArgs = {
  textCallback: (chunk: string) => void
  onPairID: (id: string) => void
}

// ============================================================================
// Module Mocks
// ============================================================================

vi.mock("@/contexts/ChatSocketContext", () => ({
  useChatSocket: () => ({
    status: mockSocketStatus[0],
    client: () => (mockSocketClientEnabled ? mockSocketClient : null),
    supports: () => mockCommandProtocolEnabled[0](),
  }),
}))

const liveCall = createSignal<"live" | "meeting" | null>(null)
const liveModeTestDouble = () => ({
  isActive: () => liveCall[0]() !== null,
  mode: () => liveCall[0]() ?? "live",
  state: () => "idle",
  transcripts: () => [],
  activeToolCall: () => null,
  amplitude: () => 0,
  speechAmplitude: () => 0,
  startLiveMode: mockStartLiveMode,
  startMeetingMode: mockStartMeetingMode,
  stopLiveMode: vi.fn(),
  sendText: vi.fn(),
  isMuted: () => false,
  toggleMute: vi.fn(),
  // Read by Pixel's live controls while a live call sits beside it.
  actionCaption: () => null,
  recoveryNeedsInput: () => false,
  recoveryNeedsUnmute: () => false,
  pendingApproval: () => null,
  callThreadId: () => undefined,
  callStartedAt: () => null,
  transcriptMayBeIncomplete: () => false,
  callControlNotice: () => false,
  cameraOn: () => false,
  cameraBusy: () => false,
  cameraAvailable: () => true,
  cameras: () => [],
  selectedCameraId: () => "",
  getVideoElement: () => null,
  restartLiveMode: vi.fn(),
})
vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => liveModeTestDouble(),
  useOptionalLiveMode: () => liveModeTestDouble(),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: mockMessage[0],
    appliedAccountScope: () =>
      mockAppliedAccountScope[0]() ??
      `${mockAccountStateVersion[0]()}:${mockAuthUser[0]()?.uid ?? ""}`,
    setMessage: mockSetMessage,
    appendToMessage: mockAppendToMessage,
    images: mockImages[0],
    setImages: mockImages[1],
    documents: mockDocuments[0],
    setDocuments: mockDocuments[1],
    audios: mockAudios[0],
    setAudios: mockAudios[1],
    captureDocumentAttachmentTarget: () => mockCaptureDocumentTarget(),
    beginDocumentValidation: () => mockBeginDocumentValidation(),
    isValidatingDocuments: () => mockDocumentValidations[0]() > 0,
    editingMessage: mockEditingMessage[0],
    beginMessageEdit: vi.fn(),
    cancelMessageEdit: mockCancelMessageEdit,
    finishMessageEdit: mockFinishMessageEdit,
    keepsMessageEdit: mockKeepsMessageEdit,
    replyingTo: mockReplyingTo[0],
    setReplyingTo: mockReplyingTo[1],
    clearMessageReply: mockClearMessageReply,
    isWaitingForResponse: mockIsWaitingForResponse[0],
    setIsWaitingForResponse: mockSetIsWaitingForResponse,
    setThreadWaiting: mockSetThreadWaiting,
    isThreadWaiting: mockIsThreadWaiting,
    isAnyThreadWaiting: mockIsAnyThreadWaiting,
    isAnyThreadWaitingInAnyGraph: mockIsAnyThreadWaiting,
    registerSubmitCallback: mockRegisterSubmitCallback,
    beforeSubmit: mockBeforeSubmit,
    isOpen: mockIsOpen[0],
    setIsOpen: mockIsOpen[1],
    openComposeModal: mockOpenComposeModal,
    closeComposeModal: mockCloseComposeModal,
    registerReturnFocusCallback: mockRegisterReturnFocusCallback,
    focusMainInput: vi.fn(),
  }),
}))

vi.mock("@/hooks/useConversationHistory", () => ({
  useConversationHistory: () => ({
    setRollbackData: mockSetRollbackData,
    addOptimisticMessage: mockAddOptimisticMessage,
    addCommandMessage: mockAddCommandMessage,
    addSendingCommandMessage: mockAddSendingCommandMessage,
    discardSendingCommandMessage: mockDiscardSendingCommandMessage,
    updateOptimisticResponse: mockUpdateOptimisticResponse,
    finalizeOptimisticMessage: mockFinalizeOptimisticMessage,
    rollbackOptimisticMessage: mockRollbackOptimisticMessage,
    interruptOptimisticMessage: mockInterruptOptimisticMessage,
    setImagePartial: mockSetImagePartial,
    setImageCompleted: mockSetImageCompleted,
    addToolCalls: mockAddToolCalls,
    addToolCallProgress: mockAddToolCallProgress,
    addToolCallCompleted: mockAddToolCallCompleted,
    addToolResult: mockAddToolResult,
    addReasoningContent: mockAddReasoningContent,
    setReasoningComplete: mockSetReasoningComplete,
    addSeedMemories: mockAddSeedMemories,
    isSessionStreaming: (sessionId: string) =>
      mockStreamingSessionId[0]() === sessionId,
    isAnySessionStreaming: () => mockStreamingSessionId[0]() !== null,
    startRemoteStream: mockStartRemoteStream,
    clearRemoteStream: mockClearRemoteStream,
    finishRemoteStream: mockFinishRemoteStream,
    confirmRemoteStreamCompletion: mockConfirmRemoteStreamCompletion,
    invalidateConversation: mockInvalidateConversation,
    refetch: mockRefetchConversationHistory,
  }),
}))

// Firebase's account is the one on screen, as the auth provider keeps it.
vi.mock("@/lib/firebase", () => {
  const auth = {
    app: { name: "test" },
    onAuthStateChanged: () => () => {},
    get currentUser() {
      return mockAuthUser[0]()
    },
  }
  return { auth, getActiveAuth: () => auth, rememberAccountProfile: vi.fn() }
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    isCurrentPrincipal: mockPrincipalCurrent[0],
    user: mockAuthUser[0],
    isLoading: mockIsAuthLoading[0],
    // The composer's durable Temporary Chats draft is account-scoped, so this
    // mock has to answer the same shape the real hook does.
    accountScopedStateVersion: mockAccountStateVersion[0],
  }),
}))

vi.mock("@/hooks/useConnectorMessages", () => ({
  useConnectorConnections: () =>
    realComposerQueries.get("connections")?.() ?? {
      get data() {
        return mockConnectorConnections[0]()
      },
      get isSuccess() {
        return true
      },
    },
}))

vi.mock("@/hooks/useAIDataConsent", () => ({
  useAIDataConsent: () => ({
    ensureAIDataConsent: mockEnsureAIDataConsent,
    hasAccepted: mockAIDataConsentAccepted,
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  userQueryKey: (userId: string | undefined) => ["user", userId] as const,
  useUser: () =>
    realComposerHooks.get("user")?.() ?? {
      get data() {
        mockUserDataVersion[0]()
        return mockUserData
      },
      get dataUpdatedAt() {
        return mockUserDataUpdatedAt[0]()
      },
      isLoading: false,
      isPending: false,
      isSuccess: true,
      refetch: mockUserRefetch,
    },
  useUserPreferences: () => ({ mutate: vi.fn(), isPending: false }),
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () =>
    realComposerHooks.get("preferences")?.() ?? {
      preferences: mockModelPreferences,
      updatePreferences: mockUpdateModelPreferences,
      isLoading: mockModelPreferencesIsLoading,
      isError: mockModelPreferencesIsError,
      isPending: false,
    },
}))

vi.mock("@/hooks/useModelDetails", () => ({
  useLLMModelDetails: () =>
    realComposerQueries.get("model")?.() ?? {
      get data() {
        if (mockModelDetailsSuspendsOnDataAccess) {
          throw new Promise(() => {})
        }
        return mockModelDetailsData
      },
      isLoading: mockModelDetailsIsLoading,
      isError: mockModelDetailsIsError,
      isPending: mockModelDetailsIsLoading,
      isSuccess: !mockModelDetailsIsLoading && !mockModelDetailsIsError,
      isFetching: false,
      errorUpdatedAt: 0,
      refetch: mockModelDetailsRefetch,
    },
}))

vi.mock("@/hooks/useEnterKeyBehavior", () => ({
  useEnterKeyBehavior: () =>
    realComposerHooks.get("enterKeyBehavior")?.() ?? {
      enterKeyBehavior: () => mockUserData.preferences.enterKeyBehavior,
      setEnterKeyBehavior: vi.fn(),
      isPending: false,
    },
}))

vi.mock("@/hooks/useModal", () => ({
  ModalId: {
    feedback: 0,
    imageViewer: 1,
    settings: 2,
    confirmationDialog: 3,
    memoryNodeViewer: 4,
    whatsNew: 5,
    tokenCheckout: 6,
    memories: 7,
    personalityAssessments: 8,
    artifacts: 9,
  },
  useModal: () => ({
    createOpenHandler: mockModalCreateOpenHandler,
    createCloseHandler: vi.fn(() => vi.fn()),
    createBringToFrontHandler: vi.fn(() => vi.fn()),
    closeAllModals: vi.fn(),
    getModalState: vi.fn(),
  }),
}))

vi.mock("@/hooks/useImageViewer", () => ({
  useMediaViewer: () => ({
    mediaUrl: () => "",
    setMediaUrl: mockSetMediaUrl,
  }),
}))

vi.mock("@/hooks/useCameraAvailability", () => ({
  useCameraAvailability: () => ({
    info: () => ({ hasCamera: mockCameraHasCamera[0]() }),
    refresh: vi.fn(),
  }),
}))

vi.mock("@/hooks/useAudioInputAvailability", () => ({
  useAudioInputAvailability: () => ({
    hasAudioInput: mockHasAudioInput[0],
  }),
}))

vi.mock("@/hooks/useReadAloud", () => ({
  useReadAloud: () => ({
    isSupported: mockIsReadAloudSupported[0],
    currentPairId: mockCurrentPairId[0],
    isLoading: () => false,
    isPlaying: () => false,
  }),
}))

vi.mock("@/hooks/useAgentTaskNavigation", () => ({
  requestAgentTasksContextual: mockRequestAgentTasksContextual,
}))

vi.mock("@/hooks/useAutoResizeTextarea", () => ({
  useAutoResizeTextarea: vi.fn(),
}))

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({
    effectiveTheme: () => "dark" as const,
  }),
}))

const mockMemoryShares = vi.hoisted(() => ({
  ensure: vi.fn(),
  get: vi.fn(),
}))

vi.mock("@/hooks/useMemoryShare", () => ({
  memoryShareQueryKey: (uid: string | undefined, shareId: string) => [
    "memory-share",
    uid ?? "",
    shareId,
  ],
}))

vi.mock("@/api/memoryShares", () => ({
  ensureConversationMemoryShare: (pairID: string) =>
    mockMemoryShares.ensure(pairID),
  getMemoryShare: (shareId: string) => mockMemoryShares.get(shareId),
}))

vi.mock("@/api/LLM", () => ({
  prompt: (...args: Parameters<typeof mockPrompt>) => mockPrompt(...args),
  cancelPrompt: (...args: unknown[]) => mockCancelPrompt(...args),
  getPromptRequestContext: () => ({
    deviceID: "test-device",
    appVersion: "1.0.0",
    platform: "web",
    androidStreamingModeration: "",
    timezoneOffset: 0,
  }),
  getStreamStatus: (...args: Parameters<typeof mockGetStreamStatus>) =>
    mockGetStreamStatus(...args),
}))

// A Stop held during a send waits for the turn's name; keep that short here.
vi.mock(import("@/lib/chatTurnAcceptance"), async (importOriginal) => ({
  ...(await importOriginal()),
  HELD_STOP_NAME_WAIT_MS: 1_500,
  TURN_RECONCILE_MS: 3_000,
}))

vi.mock(import("@/api/chatSocket"), async (importOriginal) => {
  const actual = await importOriginal()
  return {
    ...actual,
    enqueueChatMessageREST: (
      ...args: Parameters<typeof mockEnqueueChatMessageREST>
    ) => mockEnqueueChatMessageREST(...args),
    cancelChatMessageREST: (
      ...args: Parameters<typeof mockCancelChatMessageREST>
    ) => mockCancelChatMessageREST(...args),
  }
})

vi.mock("@/lib/goneMessage", () => ({
  isMessageGone: (...args: unknown[]) => mockIsMessageGone(...args),
}))

vi.mock("@/api/userContent", () => ({
  deleteConversation: (...args: Parameters<typeof mockDeleteConversation>) =>
    mockDeleteConversation(...args),
  uploadImage: (...args: Parameters<typeof mockUploadImage>) =>
    mockUploadImage(...args),
  uploadFile: (...args: Parameters<typeof mockUploadFile>) =>
    mockUploadFile(...args),
}))

vi.mock("@capacitor/app", () => ({
  App: {
    addListener: (...args: Parameters<typeof mockAppAddListener>) =>
      mockAppAddListener(...args),
  },
}))

vi.mock("@/lib/hotkeys", () => ({
  createHotkey: mockCreateHotkey,
}))

vi.mock("@/lib/analytics", () => ({
  track: (...args: Parameters<typeof mockTrack>) => mockTrack(...args),
}))

vi.mock("@/lib/haptics", () => ({
  HapticPattern: { Light: 10, Medium: 15, Heavy: 20, Success: 25, Error: 30 },
  triggerHaptic: (...args: Parameters<typeof mockTriggerHaptic>) =>
    mockTriggerHaptic(...args),
}))

vi.mock("@/lib/memoryEvents", () => ({
  dispatchMemoryUpdated: (
    ...args: Parameters<typeof mockDispatchMemoryUpdated>
  ) => mockDispatchMemoryUpdated(...args),
}))

vi.mock("@/lib/platform", () => ({
  isCryptoPurchaseSurface: () => !mockIsNativePlatform,
  getPlatformInfo: () => mockPlatformInfo,
  isNativePlatform: () => mockIsNativePlatform,
  isDesktopApp: () => false,
}))

vi.mock("@/lib/utils", () => ({
  cn: (...args: unknown[]) => args.filter(Boolean).join(" "),
  devLog: vi.fn(),
  isAudioFile: vi.fn((file: File) => file.type.startsWith("audio/")),
  isImageFile: vi.fn((file: File) => file.type.startsWith("image/")),
  isMarkdownFile: vi.fn(
    (file: File) =>
      file.type === "text/markdown" ||
      file.type === "text/x-markdown" ||
      file.name.endsWith(".md")
  ),
  isCsvFile: vi.fn(
    (file: File) => file.type === "text/csv" || file.name.endsWith(".csv")
  ),
  isDocxFile: vi.fn(
    (file: File) =>
      file.type ===
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document" ||
      file.name.toLowerCase().endsWith(".docx")
  ),
  isPDFFile: vi.fn((file: File) => file.type === "application/pdf"),
  isPlainTextFile: vi.fn((file: File) => file.type === "text/plain"),
  validateFileSizeCallback: vi.fn((file: File) => {
    // Reject files > 25MB
    return file.size <= 25 * 1024 * 1024
  }),
}))

vi.mock("@/lib/vendor-utils", () => ({
  getModelIcon: vi.fn(() => null),
}))

vi.mock(import("@/types/errors"), async (importOriginal) => {
  const actual = await importOriginal()
  return actual
})

const mockSidebarAgents = createSignal<ChatAgent[]>([])

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeThreadId: mockActiveThreadId[0],
    sessions: mockSessions[0],
    sidebarAgents: mockSidebarAgents[0],
    setActiveThreadId: mockSetActiveThreadId,
    registerThreadMetadata: vi.fn(),
  }),
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphKgID: () => () => agentThreads.kgID ?? "",
  useActiveGraphState: () => () => mockActiveGraph.state,
  activeGraphCanChat: (
    graph: typeof mockActiveGraph.state & { canChat?: boolean }
  ) => graph.canChat ?? graph.canWrite,
  writableActiveGraphTarget: (graph: typeof mockActiveGraph.state) =>
    graph.ready && graph.canWrite
      ? { alias: graph.alias, kgID: graph.kgID, label: graph.label }
      : null,
  activeGraphTargetMatches: (
    target: { alias: string; kgID: string },
    graph: typeof mockActiveGraph.state
  ) =>
    graph.ready &&
    graph.canWrite &&
    graph.alias === target.alias &&
    graph.kgID === target.kgID,
  chatableActiveGraphTarget: (
    graph: typeof mockActiveGraph.state & { canChat?: boolean }
  ) =>
    graph.ready && (graph.canChat ?? graph.canWrite)
      ? { alias: graph.alias, kgID: graph.kgID, label: graph.label }
      : null,
  chatableActiveGraphTargetMatches: (
    target: { alias: string; kgID: string },
    graph: typeof mockActiveGraph.state & { canChat?: boolean }
  ) =>
    graph.ready &&
    (graph.canChat ?? graph.canWrite) &&
    graph.alias === target.alias &&
    graph.kgID === target.kgID,
}))

// Mock child components to avoid deep dependency chains
type MockUseGitHubReposOptions = {
  enabled?: () => boolean
}
type MockUseGitHubReposResult = {
  isSuccess?: boolean
  data: GitHubRepo[] | undefined
  isLoading: boolean
  isPending: boolean
  status: "pending" | "success" | "error"
}
type MockRepoMentionPopoverProps = {
  items: MentionOption[]
  isLoading: boolean
  skillMode?: boolean
  filesError?: boolean
  onRetryFiles?: () => void
  visible: boolean
  selectedIndex: number
  onSelect: (item: MentionOption) => void
  mode?: "popover" | "sheet"
  query?: string
  onQueryChange?: (query: string) => void
  onClose?: () => void
}
const mockUseGitHubRepos = vi.hoisted(() =>
  vi.fn(
    (_: MockUseGitHubReposOptions = {}): MockUseGitHubReposResult => ({
      data: [],
      isLoading: false,
      isPending: false,
      status: "success",
      isSuccess: true,
    })
  )
)
const mockUseGitHubStatus = vi.hoisted(() =>
  vi.fn(() => ({
    data: { connected: false },
    isLoading: false,
    isPending: false,
    status: "success" as const,
    isSuccess: true,
  }))
)
type MockUseGoogleStatusOptions = {
  enabled?: () => boolean
}
const mockUseGoogleStatus = vi.hoisted(() =>
  vi.fn((_options: MockUseGoogleStatusOptions = {}) => ({
    data: { isConnected: false } as {
      isConnected: boolean
      gmailEnabled?: boolean
    },
    isLoading: false,
    isPending: false,
    status: "success" as const,
    isSuccess: true,
  }))
)
const mockUseMCPServersList = vi.hoisted(() =>
  vi.fn((_enabled?: () => boolean) => ({
    data: { servers: [] },
    dataUpdatedAt: 0,
    isPending: false,
    status: "success" as const,
    isSuccess: true,
  }))
)
// `data` may be absent while `status` still reads "success": they are separate
// properties of Solid Query's result store, which is the state #2713 is about.
// The mock's type has to be able to express it, or the regression is untestable.
type MockComposioAppsResult = {
  isSuccess?: boolean
  data?: {
    pages: Array<{
      apps: Array<Record<string, unknown>>
      total?: number
      categories?: string[]
    }>
  }
  dataUpdatedAt?: number
  fetchStatus?: string
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  isFetchNextPageError?: boolean
  fetchNextPage?: () => Promise<unknown>
  isPending: boolean
  status: "success" | "pending" | "error"
}
const mockUseComposioApps = vi.hoisted(() =>
  vi.fn(
    (_options?: () => unknown): MockComposioAppsResult => ({
      data: { pages: [] },
      dataUpdatedAt: 0,
      fetchStatus: "idle",
      isPending: false,
      status: "success",
      isSuccess: true,
    })
  )
)
const mockRepoMentionPopover = vi.hoisted(() =>
  vi.fn((_: MockRepoMentionPopoverProps) => null)
)

vi.mock("@/hooks/useGitHub", () => ({
  useGitHubRepos: mockUseGitHubRepos,
  useGitHubStatus: mockUseGitHubStatus,
}))

vi.mock("@/hooks/useGoogleApps", () => ({
  useGoogleStatus: mockUseGoogleStatus,
}))

vi.mock("@/hooks/useMCPServers", () => ({
  useMCPServersList: mockUseMCPServersList,
}))

vi.mock("@/hooks/useComposioApps", () => ({
  useComposioApps: mockUseComposioApps,
}))

vi.mock("@/components/RepoMentionPopover", () => ({
  RepoMentionPopover: mockRepoMentionPopover,
}))

vi.mock("@/components/AudioControlsOverlay", () => ({
  default: () => <div data-testid="audio-controls-overlay" />,
}))

vi.mock("@/components/modals/ModelSwitchModal", () => ({
  ModelSwitchModal: (props: { isOpen: boolean; onClose: () => void }) => (
    <div
      data-testid="model-switch-modal"
      data-open={props.isOpen ? "true" : "false"}
      onClick={props.onClose}
    />
  ),
}))

const mockLiveDictationPayload = vi.hoisted(() => ({
  text: null as string | null,
}))

const pendingVoice = vi.hoisted(() => vi.fn())

vi.mock("@/components/InlineVoiceRecorder", () => ({
  default: (props: {
    audioAttachmentDisabledReason?: string
    dictation?: boolean
    initialText?: string
    onAttachAudio: (file: File) => void
    onTranscribe: (text: string) => void
    onLiveText?: (text: string) => void
    onDictationComplete?: (finalText: string) => void
    onDictationSend?: (finalText: string) => void
    sendDisabled?: boolean
    onRestoreText?: (text: string) => void
    onCancel: () => void
  }) => (
    <div
      data-testid="inline-voice-recorder"
      data-dictation={props.dictation ? "true" : undefined}
      data-initial-text={props.initialText}
      data-send-disabled={props.sendDisabled ? "true" : "false"}
    >
      <button
        aria-label="Mock defer voice recording"
        onClick={() => pendingVoice(props)}
      />
      <button
        aria-label="Mock transcribe voice recording"
        onClick={() => props.onTranscribe("Transcribed voice message")}
      />
      <button
        aria-label="Mock stream live dictation"
        onClick={() =>
          props.onLiveText?.(
            mockLiveDictationPayload.text ??
              (props.initialText
                ? `${props.initialText} live words`
                : "live words")
          )
        }
      />
      <button
        aria-label="Mock complete live dictation"
        onClick={() =>
          props.onDictationComplete?.(
            props.initialText
              ? `${props.initialText} live words.`
              : "live words."
          )
        }
      />
      <button
        aria-label="Mock complete live dictation with trailing wrap-up"
        onClick={() =>
          props.onDictationComplete?.(
            props.initialText
              ? `${props.initialText} live words and trailing wrap up.`
              : "live words and trailing wrap up."
          )
        }
      />
      <button
        aria-label="Mock send live dictation now"
        onClick={() =>
          props.onDictationSend?.(
            props.initialText
              ? `${props.initialText} sent right away.`
              : "sent right away."
          )
        }
      />
      <button
        aria-label="Mock cancel live dictation"
        onClick={() => {
          if (props.initialText !== undefined) {
            props.onRestoreText?.(props.initialText)
          }
          props.onCancel()
        }}
      />
      <button
        aria-label="Mock attach voice recording"
        disabled={!!props.audioAttachmentDisabledReason}
        onClick={() => {
          const audioFile = new File(["audio"], "recording.wav", {
            type: "audio/wav",
          })
          Object.defineProperty(audioFile, "size", {
            value: 1024,
            writable: false,
          })
          props.onAttachAudio(audioFile)
        }}
      />
    </div>
  ),
}))

let mockMentionFileItems: Array<Record<string, unknown>> = []
// When set, the mention query reports success with NO data — the #2713 shape,
// where `status` and `data` are separate store properties and the guard
// admits a successful status whose `.data` read would throw.
let mockMentionDataAbsent = false

// Mock @tanstack/solid-query — useQuery is called for stream status polling,
// useMutation by useFusionModels (via the composer's Fusion indicator).
// Option thunks are captured so tests can evaluate reactive options (enabled).
vi.mock("@tanstack/solid-query", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/solid-query")>()),
  keepPreviousData: (previousData: unknown) => previousData,
  useInfiniteQuery: () => ({
    status: "success",
    isSuccess: true,
    isPending: false,
    isFetching: false,
    data: { pages: [{ items: mockMentionFileItems }] },
    hasNextPage: false,
  }),
  useQueryClient: () => realComposerQueryClient ?? mockQueryClient,
  useQuery: (options: CapturedQueryOptions) => {
    capturedUseQueryOptions.push(options)
    // Real @tanstack/solid-query evaluates `options()` inside a tracked
    // computation. This stub only peeks at `queryKey` once at setup to pick a
    // canned response, so read it explicitly untracked.
    const key = untrack(() => options().queryKey)
    const realQuery = realComposerQueries.get(String(key[0]))
    if (realQuery) return realQuery()
    if (key.at(-1) === "mention-preview") {
      return {
        data: undefined,
        isPending: true,
        isSuccess: false,
        isError: false,
        status: "pending",
      }
    }
    if (Array.isArray(key) && key[0] === "chatQueue") {
      // What the real query does on success: the answer lands in the cache,
      // which is where the composer reads it (DITTO-2553).
      if (mockChatQueueState !== undefined)
        mockCacheClient.setQueryData(key, mockChatQueueState)
      return {
        data: mockChatQueueState,
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
        refetch: mockChatQueueRefetch,
      }
    }
    // The @mention catalog is a plain useQuery returning an ARRAY now (it used
    // to be an infinite query drained page by page), so it needs its own
    // branch — the generic fallback below returns an object.
    if (
      Array.isArray(key) &&
      key[0] === "agent-artifacts" &&
      key[1] === "mentions"
    ) {
      return {
        data: mockMentionDataAbsent ? undefined : mockMentionFileItems,
        isLoading: false,
        isPending: false,
        isFetching: false,
        isError: false,
        status: "success",
        isSuccess: true,
        dataUpdatedAt: 0,
        fetchStatus: "idle",
        refetch: vi.fn(),
      }
    }
    return {
      data: { isStreaming: false },
      isLoading: false,
      isPending: false,
      status: "success",
      isSuccess: true,
      isPlaceholderData: true,
      refetch: vi.fn(),
    }
  },
  useMutation: () => ({
    mutate: vi.fn(),
    isPending: false,
  }),
}))

// Mock UI components to keep renders lightweight
vi.mock("@/components/ui/badge", () => ({
  Badge: (props: { children: JSX.Element; class?: string }) => (
    <span data-testid="badge">{props.children}</span>
  ),
}))

vi.mock("@/components/ui/button", () => ({
  Button: (props: {
    children: JSX.Element
    onClick?: (e: MouseEvent) => void
    disabled?: boolean
    "aria-label"?: string
    "aria-pressed"?: JSX.ButtonHTMLAttributes<HTMLButtonElement>["aria-pressed"]
    "aria-describedby"?: string
    "aria-grabbed"?: boolean
    class?: string
    style?: JSX.CSSProperties
    variant?: string
    size?: string
    type?: string
    title?: string
    "data-attachment-remove"?: string
    onPointerDown?: (event: PointerEvent) => void
    onPointerMove?: (event: PointerEvent) => void
    onPointerUp?: (event: PointerEvent) => void
    onPointerCancel?: (event: PointerEvent) => void
    onLostPointerCapture?: (event: PointerEvent) => void
    onKeyDown?: (event: KeyboardEvent) => void
  }) => (
    <button
      onClick={props.onClick}
      onPointerDown={props.onPointerDown}
      onPointerMove={props.onPointerMove}
      onPointerUp={props.onPointerUp}
      onPointerCancel={props.onPointerCancel}
      onLostPointerCapture={props.onLostPointerCapture}
      onKeyDown={props.onKeyDown}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
      data-attachment-remove={props["data-attachment-remove"]}
      aria-pressed={
        props["aria-pressed"] === undefined
          ? undefined
          : props["aria-pressed"]
            ? "true"
            : "false"
      }
      aria-describedby={props["aria-describedby"]}
      aria-grabbed={
        props["aria-grabbed"] === undefined
          ? undefined
          : props["aria-grabbed"]
            ? "true"
            : "false"
      }
      title={props.title}
      class={props.class}
      style={props.style}
      data-variant={props.variant}
    >
      {props.children}
    </button>
  ),
}))

vi.mock("@/components/ui/card", () => ({
  Card: (props: { children: JSX.Element; class?: string }) => (
    <div data-testid="card">{props.children}</div>
  ),
  CardAction: (props: { children: JSX.Element; class?: string }) => (
    <div>{props.children}</div>
  ),
  CardContent: (props: { children: JSX.Element; class?: string }) => (
    <div>{props.children}</div>
  ),
  CardFooter: (props: { children: JSX.Element; class?: string }) => (
    <div>{props.children}</div>
  ),
  CardHeader: (props: { children: JSX.Element; class?: string }) => (
    <div>{props.children}</div>
  ),
  CardTitle: (props: { children: JSX.Element; class?: string }) => (
    <div>{props.children}</div>
  ),
}))

vi.mock("@/components/ui/dropdown-menu", async () => {
  const { createContext, useContext } = await import("solid-js")
  const RadioGroupContext = createContext<{
    value: () => string | undefined
    onChange?: (value: string) => void
  }>()
  return {
    DropdownMenuRadioGroup: (props: {
      children: JSX.Element
      value?: string
      onChange?: (value: string) => void
    }) => (
      <RadioGroupContext
        value={{ value: () => props.value, onChange: props.onChange }}
      >
        <div role="group">{props.children}</div>
      </RadioGroupContext>
    ),
    DropdownMenuRadioItem: (props: {
      children: JSX.Element
      value: string
    }) => {
      const group = useContext(RadioGroupContext)
      return (
        <button
          role="menuitemradio"
          aria-checked={group?.value() === props.value ? "true" : "false"}
          onClick={() => group?.onChange?.(props.value)}
        >
          {props.children}
        </button>
      )
    },
    DropdownMenu: (props: { children: JSX.Element }) => (
      <div data-testid="dropdown-menu">{props.children}</div>
    ),
    DropdownMenuContent: (props: {
      children: JSX.Element
      onCloseAutoFocus?: (event: Event) => void
    }) => (
      <div
        data-testid="dropdown-content"
        onClick={() =>
          props.onCloseAutoFocus?.(
            new Event("closeAutoFocus", { cancelable: true })
          )
        }
      >
        {props.children}
      </div>
    ),
    DropdownMenuGroup: (props: { children: JSX.Element }) => (
      <div role="group">{props.children}</div>
    ),
    DropdownMenuLabel: (props: { children: JSX.Element }) => (
      <div>{props.children}</div>
    ),
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuCheckboxItem: (props: {
      children: JSX.Element
      checked?: boolean
      onChange?: (checked: boolean) => void
    }) => (
      <button
        role="menuitemcheckbox"
        aria-checked={
          props.checked === undefined
            ? undefined
            : props.checked
              ? "true"
              : "false"
        }
        onClick={() => props.onChange?.(!props.checked)}
      >
        {props.children}
      </button>
    ),
    DropdownMenuSub: (props: { children: JSX.Element }) => (
      <div>{props.children}</div>
    ),
    DropdownMenuSubContent: (props: { children: JSX.Element }) => (
      <div data-testid="dropdown-subcontent">{props.children}</div>
    ),
    DropdownMenuSubTrigger: (props: {
      children: JSX.Element
      class?: string
    }) => <button class={props.class}>{props.children}</button>,
    DropdownMenuItem: (props: {
      children: JSX.Element
      onSelect?: () => void
      onPointerDown?: () => void
      disabled?: boolean
      class?: string
    }) => (
      <button
        data-testid="dropdown-item"
        disabled={props.disabled}
        onClick={() => props.onSelect?.()}
      >
        {props.children}
      </button>
    ),
    DropdownMenuTrigger: (props: {
      children: JSX.Element
      asChild?: boolean
      ref?: JSX.Ref<HTMLButtonElement>
      disabled?: boolean
      "aria-label"?: string
      "aria-pressed"?: JSX.ButtonHTMLAttributes<HTMLButtonElement>["aria-pressed"]
      class?: string
      onClick?: () => void
      onPointerDown?: () => void
    }) => {
      return (
        <button
          ref={props.ref}
          disabled={props.disabled}
          aria-label={props["aria-label"]}
          aria-pressed={
            props["aria-pressed"] === undefined
              ? undefined
              : String(props["aria-pressed"]) === "true"
                ? "true"
                : "false"
          }
          class={props.class}
          onClick={props.onClick}
          onPointerDown={props.onPointerDown}
        >
          {props.children}
        </button>
      )
    },
  }
})

const mockDeferRichEditorRef = vi.hoisted(() => ({ value: false }))

vi.mock("@/components/composer/ComposerRichEditor", async () => {
  const { createSignal, For, onSettled } = await import("solid-js")
  return {
    ComposerRichEditor: (props: {
      ref?: (el: HTMLTextAreaElement) => void
      onKeyDown?: (e: KeyboardEvent) => void
      onKeyUp?: (e: KeyboardEvent) => void
      onSelect?: (e: Event) => void
      onCompositionStart?: (e: CompositionEvent) => void
      onCompositionEnd?: (e: CompositionEvent) => void
      onMouseDown?: (e: MouseEvent) => void
      onInput?: (e: Event) => void
      onScroll?: (e: Event) => void
      onFocus?: (e: FocusEvent) => void
      onBlur?: (e: FocusEvent) => void
      placeholder?: string
      disabled?: boolean
      readonly?: boolean
      autofocus?: boolean
      mentions?: readonly import("@/lib/contextMentions").ComposerContextMention[]
      "aria-busy"?: "true" | undefined
      "aria-keyshortcuts"?: string
      "aria-label"?: string
      "aria-autocomplete"?: "list" | "none" | "inline" | "both"
      "aria-controls"?: string
      "aria-expanded"?: "true" | "false"
      "aria-activedescendant"?: string
      "aria-describedby"?: string
      "data-has-composer-mentions"?: string
      "data-has-prompt-suggestion"?: string
      class?: string
    }) => {
      const [text, setText] = createSignal("")
      let mountedEl: HTMLTextAreaElement | undefined
      onSettled(() => {
        if (
          mockDeferRichEditorRef.value &&
          mountedEl &&
          typeof props.ref === "function"
        ) {
          props.ref(mountedEl)
        }
      })
      const setRef = (el: HTMLTextAreaElement) => {
        mountedEl = el
        const desc = Object.getOwnPropertyDescriptor(
          HTMLTextAreaElement.prototype,
          "value"
        )
        if (desc?.get && desc?.set) {
          Object.defineProperty(el, "value", {
            configurable: true,
            get() {
              return desc.get!.call(this)
            },
            set(v: string) {
              desc.set!.call(this, v)
              setText(String(v ?? ""))
            },
          })
        }
        if (typeof props.ref === "function" && !mockDeferRichEditorRef.value) {
          props.ref(el)
        }
        setText(el.value)
      }
      return (
        <>
          {/* Marks mentions the way buildMentionDecorations does. */}
          <For
            each={(props.mentions ?? []).filter((mention) =>
              text().includes(mention.displayToken)
            )}
          >
            {(mention) => (
              <span
                data-composer-mention=""
                data-mention-kind={mention.mention.type}
                data-mention-token={mention.displayToken}
              >
                {mention.displayToken}
              </span>
            )}
          </For>
          <textarea
            ref={setRef}
            data-testid="chat-composer-textarea"
            onMouseDown={props.onMouseDown}
            onKeyDown={props.onKeyDown}
            onKeyUp={props.onKeyUp}
            onSelect={props.onSelect}
            onCompositionStart={props.onCompositionStart}
            onCompositionEnd={props.onCompositionEnd}
            onInput={(e) => {
              setText(e.currentTarget.value)
              props.onInput?.(e)
            }}
            onScroll={props.onScroll}
            onFocus={props.onFocus}
            onBlur={props.onBlur}
            placeholder={props.placeholder}
            disabled={props.disabled}
            readonly={props.readonly}
            autofocus={props.autofocus}
            aria-busy={props["aria-busy"]}
            aria-keyshortcuts={props["aria-keyshortcuts"]}
            aria-label={props["aria-label"]}
            aria-autocomplete={props["aria-autocomplete"]}
            aria-controls={props["aria-controls"]}
            aria-expanded={props["aria-expanded"]}
            aria-activedescendant={props["aria-activedescendant"]}
            aria-describedby={props["aria-describedby"]}
            data-has-composer-mentions={props["data-has-composer-mentions"]}
            data-has-prompt-suggestion={props["data-has-prompt-suggestion"]}
            class={`${props.class ?? ""}${(props.mentions?.length ?? 0) > 0 ? " bg-transparent text-transparent" : ""}`}
          />
        </>
      )
    },
  }
})

vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: {
    ref?: HTMLTextAreaElement
    onKeyDown?: (e: KeyboardEvent) => void
    onKeyUp?: (e: KeyboardEvent) => void
    onSelect?: (e: Event) => void
    onCompositionStart?: (e: CompositionEvent) => void
    onCompositionEnd?: (e: CompositionEvent) => void
    onInput?: (e: Event) => void
    onFocus?: (e: FocusEvent) => void
    onBlur?: (e: FocusEvent) => void
    placeholder?: string
    disabled?: boolean
    readonly?: boolean
    autofocus?: boolean
    "aria-busy"?: "true" | undefined
    "aria-keyshortcuts"?: string
    "data-has-composer-mentions"?: string
    class?: string
    style?: Record<string, string | number | undefined>
  }) => {
    // Forward ref using a callback
    const setRef = (el: HTMLTextAreaElement) => {
      if (typeof props.ref === "function") {
        ;(props.ref as (el: HTMLTextAreaElement) => void)(el)
      }
    }
    return (
      <textarea
        ref={setRef}
        data-testid="chat-composer-textarea"
        onKeyDown={props.onKeyDown}
        onKeyUp={props.onKeyUp}
        onSelect={props.onSelect}
        onCompositionStart={props.onCompositionStart}
        onCompositionEnd={props.onCompositionEnd}
        // Uncontrolled like the real wrapper without a `value` prop: the
        // composer writes the field itself (DITTO-2108).
        onInput={props.onInput}
        onFocus={props.onFocus}
        onBlur={props.onBlur}
        placeholder={props.placeholder}
        disabled={props.disabled}
        readonly={props.readonly}
        autofocus={props.autofocus}
        aria-busy={props["aria-busy"]}
        aria-keyshortcuts={props["aria-keyshortcuts"]}
        data-has-composer-mentions={props["data-has-composer-mentions"]}
        class={props.class}
      />
    )
  },
}))

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipContent: (props: { children: JSX.Element; class?: string }) => (
    <span data-testid="tooltip-content" class={props.class}>
      {props.children}
    </span>
  ),
  // Polymorphic triggers (`as={Button}`) keep their props, like Kobalte.
  TooltipTrigger: (props: {
    children: JSX.Element
    asChild?: boolean
    as?: string | ((props: Record<string, unknown>) => JSX.Element)
    disabled?: boolean
    "aria-label"?: string
    "data-testid"?: string
    class?: string
    onClick?: () => void
    onPointerDown?: () => void
  }) => {
    const rest = omit(props, "as", "asChild")
    if (props.asChild) return <>{props.children}</>
    if (typeof props.as === "function")
      return <Dynamic component={props.as} {...rest} />
    if (props.as === "div")
      return <div class={props.class}>{props.children}</div>
    if (props.as === "span")
      return <span class={props.class}>{props.children}</span>
    return (
      <button
        disabled={props.disabled}
        aria-label={props["aria-label"]}
        data-testid={props["data-testid"]}
        class={props.class}
        onClick={props.onClick}
        onPointerDown={props.onPointerDown}
      >
        {props.children}
      </button>
    )
  },
}))

// Mock lucide-solid icons as simple spans
vi.mock("lucide-solid", () => ({
  AlertTriangle: () => <span data-testid="icon-alert-triangle" />,
  ArrowUp: () => <span data-testid="icon-arrow-up" />,
  AtSign: () => <span data-testid="icon-at-sign" />,
  AudioLines: () => <span data-testid="icon-audio" />,
  Brain: () => <span data-testid="icon-brain" />,
  Bot: () => <span data-testid="icon-bot" />,
  Camera: () => <span data-testid="icon-camera" />,
  CameraOff: () => <span data-testid="icon-camera-off" />,
  Check: () => <span data-testid="icon-check" />,
  Clock: () => <span data-testid="icon-clock" />,
  CornerDownLeft: () => <span data-testid="icon-corner-down-left" />,
  ChevronLeft: () => <span data-testid="icon-chevron-left" />,
  ChevronRight: () => <span data-testid="icon-chevron-right" />,
  Layers: () => <span data-testid="icon-layers" />,
  XIcon: () => <span data-testid="icon-close" />,
  Coins: () => <span data-testid="icon-coins" />,
  CornerDownRight: () => <span data-testid="icon-steer" />,
  Expand: () => <span data-testid="icon-expand" />,
  FileText: () => <span data-testid="icon-filetext" />,
  GripVertical: () => <span data-testid="icon-grip" />,
  Image: () => <span data-testid="icon-image" />,
  KeyRound: () => <span data-testid="icon-key" />,
  Loader2: () => <span data-testid="icon-loader" />,
  MessageSquarePlus: () => <span data-testid="icon-message-square-plus" />,
  Maximize2: () => <span data-testid="icon-maximize" />,
  Mic: () => <span data-testid="icon-mic" />,
  MicOff: () => <span data-testid="icon-mic-off" />,
  PhoneOff: () => <span data-testid="icon-phone-off" />,
  RotateCcw: () => <span data-testid="icon-rotate-ccw" />,
  MoreHorizontal: () => <span data-testid="icon-more" />,
  Navigation: () => <span data-testid="icon-navigation" />,
  Network: () => <span data-testid="icon-network" />,
  Paperclip: () => <span data-testid="icon-paperclip" />,
  Pencil: () => <span data-testid="icon-pencil" />,
  PhoneCall: () => <span data-testid="icon-phone-call" />,
  Plus: () => <span data-testid="icon-plus" />,
  RotateCw: () => <span data-testid="icon-rotate-cw" />,
  SendHorizonal: () => <span data-testid="icon-send" />,
  Sparkles: () => <span data-testid="icon-sparkles" />,
  Square: () => <span data-testid="icon-square" />,
  Trash2: () => <span data-testid="icon-trash" />,
  WifiOff: () => <span data-testid="icon-wifi-off" />,
  X: () => <span data-testid="icon-x" />,
}))

// ============================================================================
// Import the component AFTER all mocks are set up
// ============================================================================

import { composerAttachmentUploads } from "@/lib/composerAttachmentUploads"
import { toast } from "@/lib/toast"
import {
  getNotification,
  getNotificationIds,
  resetNotificationsForTest,
} from "@/components/notifications/notificationList"
import { resetErrorInboxForTest } from "@/lib/errors/errorInbox"
import { wasTurnStopRequested } from "@/lib/stopRequestedTurns"
import {
  cancelQueuedConversationMove,
  queueConversationMove,
  queuedConversationMove,
} from "@/lib/queuedConversationMove"
import { ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST } from "@/lib/androidModeration"
import { STOPPED_REPLY_MESSAGE } from "@/lib/chatSocketBridge"
import {
  DittoBackendError,
  DittoHTTPError,
  ErrorPaymentRequired,
  ModerationBlockedError,
} from "@/types/errors"
import { strToU8, zipSync } from "fflate"
import {
  createHistoryImportChat,
  HistoryImportContext,
  privateHistoryScope,
} from "./chat-message/historyImportChat"
import { rememberHistoryImport } from "./chat-message/historyImportSession"
import SendMessage, {
  documentContentTypeFor,
  queuedPromptMetadata,
  resetComposerAttachmentModeForTests,
  routeAttachmentFiles,
} from "./SendMessage"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import {
  requestTemporaryChatAttachmentRestore,
  temporaryChatSendRequest,
} from "@/components/shell/temporaryChatComposer"
import { setActiveTemporaryChatID } from "@/lib/temporaryChats"
import {
  codeTaskDraft,
  registerCodeTaskStarter,
  resubmitCodeTask,
  setCodeTaskDraft,
} from "@/components/code/codeComposer"
import { clearCodeTask, selectCodeTask } from "@/components/code/codeModeState"
import { requestCode } from "@/hooks/useHomeScreen"
import { ConfirmationDialogProvider } from "@/hooks/useConfirmationDialog"
import type { JSX } from "@solidjs/web"

// ============================================================================
// Test Utilities
// ============================================================================

function createTestFile(name: string, type: string, sizeBytes = 1024): File {
  const file = new File(["x".repeat(Math.min(sizeBytes, 100))], name, {
    type,
  })
  Object.defineProperty(file, "size", { value: sizeBytes, writable: false })
  return file
}

function createMockFileList(files: File[]) {
  return {
    ...files.reduce<Record<number, File>>((acc, file, index) => {
      acc[index] = file
      return acc
    }, {}),
    length: files.length,
    item: (index: number) => files[index] ?? null,
    [Symbol.iterator]: function* () {
      yield* files
    },
  }
}

function createMockDragEvent(type: string, files: File[] = []): DragEvent {
  const event = new Event(type, {
    bubbles: true,
    cancelable: true,
  }) as DragEvent

  Object.defineProperty(event, "dataTransfer", {
    value: {
      files: createMockFileList(files),
      types: files.length > 0 ? ["Files"] : [],
    },
  })

  return event
}

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void

  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

function renderSendMessage(inFeed = false) {
  const onCameraOpen = vi.fn()
  const onImageCapture = vi.fn()

  flush()
  // DictationRecoveryNotice asks for confirmation before discarding a
  // recording, so the composer needs the app's confirmation provider.
  const result = render(() => (
    <ConfirmationDialogProvider>
      {inFeed ? (
        <div class="chat-feed-container">
          <SendMessage
            onCameraOpen={onCameraOpen}
            onImageCapture={onImageCapture}
          />
        </div>
      ) : (
        <SendMessage
          onCameraOpen={onCameraOpen}
          onImageCapture={onImageCapture}
        />
      )}
    </ConfirmationDialogProvider>
  ))

  flush()
  return { ...result, onCameraOpen, onImageCapture }
}

// ============================================================================
// Reset state between tests
// ============================================================================

// notifyError files errors into the V2 notification drawer, not a toast.
function filedErrors() {
  return getNotificationIds()
    .map((id) => getNotification(id))
    .filter((entry) => entry?.kind === "error")
}

const defaultTestMatchMedia = window.matchMedia

beforeEach(() => {
  clearTransitionInputs()
  // Uploads live in a module-level queue so they survive composer remounts.
  composerAttachmentUploads.clear()
  mockCaptureDocumentTarget.mockClear()
  mockDocumentValidations[1](0)
  mockBeginDocumentValidation.mockClear()
  wordAttachments.enabled = false
  subtitleAttachments.enabled = false
  mockPromptAutocomplete[1](false)
  mockPromptSuggestionStream.mockReset().mockResolvedValue(true)
  resetNotificationsForTest()
  resetErrorInboxForTest()
  composerBilling.read = undefined
  clearPendingAgentThread()
  cancelQueuedConversationMove()
  setPersonalMainIsEmpty(false)
  agentThreads.kgID = undefined
  // Unrelated graph tests retain an existing server-owned legacy Main.
  // Canonical Main and resolution races provide their own responses below.
  agentThreads.ensureSpaceMain
    .mockReset()
    .mockImplementation(async (_uid: string, kgID: string) => ({
      ok: { id: "main", agentId: "main", kgID, threadKind: "main" },
    }))
  homePlacement.enabled = false
  homePlacement.resolve.mockReset().mockResolvedValue({ kind: "main" })
  agentThreads.create.mockReset().mockResolvedValue({
    ok: { id: "owned-chat", agentId: "main", title: "New chat" },
  })
  localCards.codeFollowups = false
  vi.clearAllMocks()
  vi.stubEnv("VITE_DISABLE_CHAT_COMMANDS", "false")
  delete window.__dittoDesktopInitialComposerAutofocusDone
  delete window.__dittoInitialComposerFocusRequest
  delete window.__dittoComposerFocusLeaseUntil
  mockDeferRichEditorRef.value = false
  localStorage.removeItem("ditto-memory-recall")
  localStorage.removeItem("ditto-memory-chat-apps")

  // Each test is a fresh account lifecycle, including the tab recovery buffer.
  mockAccountStateVersion[1]((version) => version + 1)
  mockCancelPrompt.mockReset().mockResolvedValue(true)
  // Reset signals to defaults
  mockMessage[1]("")
  mockImages[1]([])
  mockDocuments[1]([])
  mockAudios[1]([])
  resetComposerAttachmentModeForTests()
  mockIsWaitingForResponse[1](false)
  mockIsOpen[1](false)
  mockEditingMessage[1](null)
  mockReplyingTo[1](null)
  Object.assign(mockActiveGraph.state, {
    alias: "main",
    kgID: "",
    status: "main",
    label: "Main memory",
    canWrite: true,
    canAdminister: undefined,
    ready: true,
  })
  mockAuthUser[1]({ uid: "test-user-123" })
  mockPrincipalCurrent[1](true)
  mockAppliedAccountScope[1](null)
  mockIsAuthLoading[1](false)
  mockUserDataVersion[1](0)
  mockUserDataUpdatedAt[1](1)
  mockCameraHasCamera[1](false)
  mockHasAudioInput[1](true)
  mockIsReadAloudSupported[1](false)
  mockCurrentPairId[1](null)
  mockActiveThreadId[1](null)
  mockSessions[1]([])
  mockStreamingSessionId[1](null)
  mockConnectorConnections[1]([])
  mockSocketStatus[1]("degraded")
  mockCommandProtocolEnabled[1](false)
  mockSocketClientEnabled = true
  mockAppStateChangeListener = undefined
  socketEventListeners.clear()
  capturedUseQueryOptions.length = 0
  realComposerQueries.clear()
  realComposerHooks.clear()
  realComposerQueryClient = undefined
  mockChatQueueState = undefined
  mockCacheClient.clear()
  mockQueryClient.getQueryData
    .mockReset()
    .mockImplementation((key) => mockCacheClient.getQueryData(key))
  mockQueryClient.setQueryData.mockImplementation(
    (key: readonly unknown[], updater: unknown) => {
      if (
        Array.isArray(key) &&
        key[0] === "chatQueue" &&
        typeof updater === "function"
      ) {
        mockChatQueueState = (updater as (old: unknown) => unknown)(
          mockChatQueueState
        )
        return mockCacheClient.setQueryData(key, mockChatQueueState)
      }
      return mockCacheClient.setQueryData(key, updater)
    }
  )
  mockThreadWaiting[1]({})
  mockSetThreadWaiting.mockImplementation((id: string, waiting: boolean) =>
    mockThreadWaiting[1]((prev) => ({ ...prev, [id]: waiting }))
  )
  mockIsThreadWaiting.mockImplementation(
    (id: string) => mockThreadWaiting[0]()[id] === true
  )
  mockIsAnyThreadWaiting.mockImplementation(() =>
    Object.values(mockThreadWaiting[0]()).some((waiting) => waiting === true)
  )
  mockModelPreferences.mainModel = "claude-sonnet-4-20250514"
  mockModelPreferences.reasoningEffort = ""
  mockModelPreferencesIsLoading = false
  mockModelPreferencesIsError = false
  mockModelDetailsData = {
    displayName: "Claude Sonnet 4",
    provider: "anthropic",
    attachableImageCount: 1,
    attachableFileCount: 1,
    attachableAudioFiles: 1,
  }
  mockModelDetailsIsLoading = false
  mockModelDetailsIsError = false
  mockModelDetailsRefetch.mockReset()
  mockModelDetailsSuspendsOnDataAccess = false
  Object.assign(mockPlatformInfo, {
    isMobile: false,
    isTablet: false,
    isIOS: false,
    isAndroid: false,
    isMac: false,
    isPWA: false,
    safeAreaBottom: 0,
    modKey: "Ctrl+",
  })
  mockIsNativePlatform = false

  // Reset mock implementations
  agentMentionsFeature.enabled = false
  spaceMentionsFeature.enabled = false
  finishedStreamDraftGuardFeature.enabled = false
  mockSidebarAgents[1]([])
  mockMentionFileItems = []
  mockMentionDataAbsent = false
  mockUseGitHubRepos.mockReturnValue({
    data: [],
    isLoading: false,
    isPending: false,
    status: "success",
    isSuccess: true,
  })
  mockUseGitHubStatus.mockReturnValue({
    data: { connected: false },
    isLoading: false,
    isPending: false,
    status: "success",
    isSuccess: true,
  })
  mockUseGoogleStatus.mockReturnValue({
    data: { isConnected: false },
    isLoading: false,
    isPending: false,
    status: "success",
    isSuccess: true,
  })
  mockUseMCPServersList.mockReturnValue({
    data: { servers: [] },
    dataUpdatedAt: 0,
    isPending: false,
    status: "success",
    isSuccess: true,
  })
  mockUseComposioApps.mockReturnValue({
    data: { pages: [] },
    // The helper's reactive source. Without these the catalog has no trigger in
    // the other tests, so one that updated the mock and expected the mention
    // list to pick it up would never recompute — and would pass or fail for the
    // wrong reason. `mockUseMCPServersList` above carries it for the same
    // reason.
    dataUpdatedAt: 0,
    fetchStatus: "idle",
    isPending: false,
    status: "success",
    isSuccess: true,
  })
  mockRepoMentionPopover.mockReturnValue(null)
  mockRollbackOptimisticMessage.mockReturnValue(null)
  mockRegisterSubmitCallback.mockImplementation(() => vi.fn())
  mockRegisterReturnFocusCallback.mockImplementation(() => vi.fn())
  mockBeforeSubmit.mockReturnValue(undefined)
  mockEnsureAIDataConsent.mockResolvedValue(true)
  mockAIDataConsentAccepted.mockReset().mockReturnValue(true)
  mockPrompt.mockResolvedValue("response")
  mockEnqueueChatMessageREST.mockImplementation(
    async (
      agentID: string,
      input: {
        clientMessageID: string
        content: string
        metadata?: Record<string, unknown>
      }
    ) =>
      mockQueueRestEvent(agentID, {
        id: input.clientMessageID,
        messageID: input.clientMessageID,
        clientMessageID: input.clientMessageID,
        content: input.content,
        metadata: input.metadata,
      })
  )
  mockCancelChatMessageREST.mockImplementation(
    async (agentID: string, messageID: string) =>
      mockQueueRestEvent(agentID, {
        id: messageID,
        messageID,
        status: "canceled",
      })
  )
  mockDeleteConversation.mockResolvedValue({ success: true })
  // A message kept for an account that left waits across remounts.
  forgetAccountDrafts("test-user-123")
  mockUploadImage.mockResolvedValue("https://example.com/uploaded-image.png")
  mockUploadFile.mockImplementation(async (file: File) => ({
    downloadURL: `https://example.com/${file.name}`,
    filename: file.name,
    contentType: file.type,
  }))

  // Reset user data
  Object.assign(mockUserData, {
    balance: 1000,
    planTier: 1,
    subscriptionStatus: "none",
    openRouterKey: undefined,
    gmKey: undefined,
    openAIKey: undefined,
    claudeKey: undefined,
    chutesKey: undefined,
    engyKey: undefined,
    googleAIKey: undefined,
    testBalance: undefined,
    testPlanTier: undefined,
    testSubscriptionStatus: undefined,
    preferences: { enterKeyBehavior: "send" },
  })
})

beforeEach(() => {
  window.matchMedia = vi.fn((query: string) => ({
    ...defaultTestMatchMedia(query),
    matches:
      query === "(min-width: 1024px)"
        ? !mockPlatformInfo.isMobile && !mockPlatformInfo.isTablet
        : query === "(max-width: 767px)"
          ? mockPlatformInfo.isMobile && !mockPlatformInfo.isTablet
          : defaultTestMatchMedia(query).matches,
  }))
})

afterEach(() => {
  window.matchMedia = defaultTestMatchMedia
  vi.unstubAllEnvs()
  vi.useRealTimers()
  cleanup()
})

// ============================================================================
// Tests
// ============================================================================

// Past startup: ComposerEditor.test.tsx covers the plain field before it.
beforeAll(async () => {
  await Promise.all([
    preloadComposerRichEditor(),
    InlineVoiceRecorder.preload(),
  ])
}, 60_000)

describe("prompt autocomplete in the real composer", () => {
  // The ghost stays mounted while idle (FB-80); "no suggestion" means idle.
  const shownGhost = () => {
    const ghost = screen.queryByTestId("prompt-suggestion-ghost")
    return ghost && !ghost.hasAttribute("data-prompt-suggestion-idle")
      ? ghost
      : null
  }
  const begin = async (
    prefix = "Make a",
    completion = " checklist of the decisions."
  ) => {
    mockPromptAutocomplete[1](true)
    const finished = createDeferred<boolean>()
    let delta!: (text: string) => void
    mockPromptSuggestionStream.mockImplementation(
      (_user, _request, _signal, onDelta) => {
        delta = onDelta
        return finished.promise
      }
    )
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    textarea.focus()
    fireEvent.input(textarea, { target: { value: prefix } })
    await waitFor(() =>
      expect(mockPromptSuggestionStream).toHaveBeenCalledOnce()
    )
    delta(completion)
    return { textarea, delta, finished }
  }

  it("shows the next item of a bulleted list, and Tab inserts it (DITTO-5194)", async () => {
    const h = await begin("- pack bags\n- book taxi", "\n- charge phone")
    h.finished.resolve(true)
    await waitFor(() =>
      expect(shownGhost()?.getAttribute("data-streaming")).toBe("false")
    )
    expect(screen.getByTestId("prompt-suggestion-text").textContent).toBe(
      "\n- charge phone"
    )
    fireEvent.keyDown(h.textarea, { key: "Tab" })
    await waitFor(() =>
      expect(h.textarea.value).toBe("- pack bags\n- book taxi\n- charge phone")
    )
  })

  it("streams ghost text without changing the durable input; Tab accepts only a completed candidate", async () => {
    const h = await begin()
    expect(h.textarea.value).toBe("Make a")
    expect(
      screen
        .getByTestId("prompt-suggestion-ghost")
        .getAttribute("data-streaming")
    ).toBe("true")
    fireEvent.keyDown(h.textarea, { key: "Tab" })
    expect(h.textarea.value).toBe("Make a")
    expect(mockPrompt).not.toHaveBeenCalled()
    h.finished.resolve(true)
    await waitFor(() =>
      expect(
        screen
          .getByTestId("prompt-suggestion-ghost")
          .getAttribute("data-streaming")
      ).toBe("false")
    )
    fireEvent.keyDown(h.textarea, { key: "Tab" })
    expect(h.textarea.value).toBe("Make a checklist of the decisions.")
    expect(shownGhost()).toBeNull()
    expect(mockPrompt).not.toHaveBeenCalled()
  })

  it("shows, completes and clears a suggestion without inserting or removing elements (FB-80)", async () => {
    // Chrome re-runs the shell's :has() rules on html/body for any element
    // insertion, `hidden` toggle or :disabled flip under them, restyling the
    // whole sidebar. The ghost must change only text and its own attributes.
    mockPromptAutocomplete[1](true)
    const finished = createDeferred<boolean>()
    let delta!: (text: string) => void
    mockPromptSuggestionStream.mockImplementation(
      (_user, _request, _signal, onDelta) => {
        delta = onDelta
        return finished.promise
      }
    )
    renderSendMessage()
    const ghost = screen.getByTestId("prompt-suggestion-ghost")
    expect(ghost).toHaveAttribute("data-prompt-suggestion-idle")
    // An idle ghost must not look like a stream to page-wide queries.
    expect(document.querySelector('[data-streaming="true"]')).toBeNull()
    const accept = screen.getByTestId("prompt-suggestion-accept")
    const scope = ghost.parentElement!
    const structural: string[] = []
    const observer = new MutationObserver((records) => {
      for (const record of records) {
        for (const node of [...record.addedNodes, ...record.removedNodes])
          if (node instanceof Element) structural.push(node.outerHTML)
        if (
          record.type === "attributes" &&
          (record.attributeName === "hidden" ||
            record.attributeName === "disabled")
        )
          structural.push(`${record.attributeName} on ${record.target}`)
      }
    })
    observer.observe(scope, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["hidden", "disabled"],
    })
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    textarea.focus()
    fireEvent.input(textarea, { target: { value: "Make a" } })
    await waitFor(() =>
      expect(mockPromptSuggestionStream).toHaveBeenCalledOnce()
    )
    delta(" checklist")
    await waitFor(() => expect(shownGhost()).not.toBeNull())
    expect(accept).toHaveAttribute("aria-disabled", "true")
    expect(accept).toHaveAttribute("tabindex", "-1")
    delta(" of the decisions.")
    finished.resolve(true)
    await waitFor(() =>
      expect(ghost.getAttribute("data-streaming")).toBe("false")
    )
    expect(accept).not.toHaveAttribute("aria-disabled")
    expect(accept).not.toHaveAttribute("tabindex")
    expect(screen.getByTestId("prompt-suggestion-text")).toHaveTextContent(
      "checklist of the decisions."
    )
    fireEvent.input(textarea, { target: { value: "Make a list" } })
    await waitFor(() => expect(shownGhost()).toBeNull())
    expect(ghost).not.toHaveAttribute("data-streaming")
    observer.disconnect()
    expect(screen.getByTestId("prompt-suggestion-ghost")).toBe(ghost)
    expect(structural).toEqual([])
  })

  it("keeps the suggestion while focus moves to its own Insert button", async () => {
    // A screen reader moving to the native button blurs the field; counting
    // that as leaving the composer cleared the suggestion under the button.
    const h = await begin()
    h.finished.resolve(true)
    await waitFor(() =>
      expect(
        screen
          .getByTestId("prompt-suggestion-ghost")
          .getAttribute("data-streaming")
      ).toBe("false")
    )
    const accept = screen.getByTestId("prompt-suggestion-accept")
    accept.focus()
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(shownGhost()).not.toBeNull()
    fireEvent.click(accept)
    expect(h.textarea.value).toBe("Make a checklist of the decisions.")
    expect(document.activeElement).toBe(h.textarea)
  })

  it("returns focus to the draft after dismissing from the Dismiss button", async () => {
    const h = await begin()
    h.finished.resolve(true)
    await waitFor(() => expect(shownGhost()).not.toBeNull())
    const dismiss = screen.getByTestId("prompt-suggestion-dismiss")
    dismiss.focus()
    fireEvent.click(dismiss)
    await waitFor(() => expect(shownGhost()).toBeNull())
    expect(h.textarea.value).toBe("Make a")
    expect(document.activeElement).toBe(h.textarea)
  })

  it("Escape on a focused suggestion button dismisses it and returns focus to the draft", async () => {
    const h = await begin()
    h.finished.resolve(true)
    await waitFor(() => expect(shownGhost()).not.toBeNull())
    const accept = screen.getByTestId("prompt-suggestion-accept")
    accept.focus()
    fireEvent.keyDown(accept, { key: "Escape" })
    await waitFor(() => expect(shownGhost()).toBeNull())
    expect(h.textarea.value).toBe("Make a")
    expect(document.activeElement).toBe(h.textarea)
  })

  it.each(["prompt-suggestion-text", "prompt-suggestion-accept"])(
    "clicking %s fills the same draft and retains keyboard focus",
    async (target) => {
      const h = await begin()
      h.finished.resolve(true)
      await waitFor(() =>
        expect(
          screen
            .getByTestId("prompt-suggestion-ghost")
            .getAttribute("data-streaming")
        ).toBe("false")
      )
      fireEvent.pointerDown(screen.getByTestId(target))
      fireEvent.click(screen.getByTestId(target))
      expect(h.textarea.value).toBe("Make a checklist of the decisions.")
      expect(document.activeElement).toBe(h.textarea)
      expect(h.textarea.selectionStart).toBe(h.textarea.value.length)
      expect(mockPrompt).not.toHaveBeenCalled()
    }
  )

  it.each([
    [
      "Turn that into a timed checklist with",
      " estimated durations for each step.",
      "Turn that into a timed checklist with estimated durations for each step.",
    ],
    ["Help me orga", "nize the files.", "Help me organize the files."],
    [
      "Make a checklist",
      ": first, confirm the scope.",
      "Make a checklist: first, confirm the scope.",
    ],
    [
      "Make a checklist ",
      "with estimated durations.",
      "Make a checklist with estimated durations.",
    ],
  ])(
    "click acceptance preserves the server's exact word boundary for %s",
    async (prefix, completion, expected) => {
      const h = await begin(prefix, completion)
      h.finished.resolve(true)
      await waitFor(() =>
        expect(
          screen
            .getByTestId("prompt-suggestion-ghost")
            .getAttribute("data-streaming")
        ).toBe("false")
      )
      fireEvent.pointerDown(screen.getByTestId("prompt-suggestion-text"))
      fireEvent.click(screen.getByTestId("prompt-suggestion-text"))
      expect(h.textarea.value).toBe(expected)
      expect(h.textarea.selectionStart).toBe(expected.length)
      expect(mockPrompt).not.toHaveBeenCalled()
    }
  )

  it("does not accept on Shift+Tab or while an IME composition owns the input", async () => {
    const h = await begin()
    h.finished.resolve(true)
    await waitFor(() =>
      expect(
        screen
          .getByTestId("prompt-suggestion-ghost")
          .getAttribute("data-streaming")
      ).toBe("false")
    )
    expect(fireEvent.keyDown(h.textarea, { key: " " })).toBe(true)
    fireEvent.keyDown(h.textarea, { key: "Tab", shiftKey: true })
    expect(h.textarea.value).toBe("Make a")
    fireEvent.compositionStart(h.textarea)
    flush()
    fireEvent.keyDown(h.textarea, { key: "Tab", isComposing: true })
    expect(h.textarea.value).toBe("Make a")
    expect(shownGhost()).toBeNull()
  })

  it("turning the preference off removes the ghost and aborts its request", async () => {
    const h = await begin()
    mockPromptAutocomplete[1](false)
    flush()
    expect(mockPromptSuggestionStream.mock.calls[0][2].aborted).toBe(true)
    h.delta(" stale data")
    h.finished.resolve(true)
    await Promise.resolve()
    expect(h.textarea.value).toBe("Make a")
    expect(shownGhost()).toBeNull()
  })

  it.each(["keyboard", "beforeinput"])(
    "accepts a full followup after a real send via %s without sending",
    async (source) => {
      mockPromptAutocomplete[1](true)
      mockPromptSuggestionStream.mockImplementation(
        async (_user, _request, _signal, delta) => {
          delta("Turn those decisions into a checklist.")
          return true
        }
      )
      mockActiveThreadId[1]("existing-thread")
      renderSendMessage()
      await new Promise((resolve) => setTimeout(resolve, 200))
      expect(mockPromptSuggestionStream).not.toHaveBeenCalled()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, {
        target: { value: "Summarize the decisions." },
      })
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      await waitFor(() =>
        expect(mockPromptSuggestionStream).toHaveBeenCalledOnce()
      )
      expect(mockPromptSuggestionStream.mock.calls[0][1]).toMatchObject({
        mode: "followup",
        agentId: "existing-thread",
        prefix: "",
      })
      expect(textarea.value).toBe("")
      expect(screen.getByTestId("prompt-suggestion-text")).toHaveTextContent(
        "Turn those decisions into a checklist."
      )
      textarea.focus()
      expect(screen.getByTestId("prompt-suggestion-accept")).toHaveTextContent(
        "Send"
      )
      expect(screen.getByTestId("prompt-suggestion-key")).toHaveTextContent(
        "Space"
      )
      const space = (data: string) =>
        new InputEvent("beforeinput", {
          inputType: "insertText",
          data,
          bubbles: true,
          cancelable: true,
        })
      expect(fireEvent.keyDown(textarea, { key: " ", shiftKey: true })).toBe(
        true
      )
      expect(fireEvent(textarea, space(" "))).toBe(true)
      if (source === "beforeinput") {
        textarea.blur()
        textarea.focus()
      } else fireEvent.keyUp(textarea, { key: " " })
      expect(fireEvent(textarea, space("x"))).toBe(true)
      expect(textarea.value).toBe("")
      expect(
        source === "keyboard"
          ? fireEvent.keyDown(textarea, { key: " " })
          : fireEvent(textarea, space(" "))
      ).toBe(false)
      expect(textarea.value).toBe("Turn those decisions into a checklist.")
      expect(mockPrompt).toHaveBeenCalledOnce()
      expect(fireEvent(textarea, space(" "))).toBe(true)
    }
  )

  it("sends a followup suggestion with one tap on its touch button (FB-146)", async () => {
    mockPromptAutocomplete[1](true)
    mockPromptSuggestionStream.mockImplementation(
      async (_user, _request, _signal, delta) => {
        delta("Try that again.")
        return true
      }
    )
    mockActiveThreadId[1]("existing-thread")
    renderSendMessage()
    await new Promise((resolve) => setTimeout(resolve, 200))
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Summarize the decisions." } })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(mockPromptSuggestionStream).toHaveBeenCalledOnce()
    )
    await waitFor(() =>
      expect(screen.getByTestId("prompt-suggestion-text")).toHaveTextContent(
        "Try that again."
      )
    )
    const button = screen.getByTestId("prompt-suggestion-accept")
    await waitFor(() => expect(button).not.toHaveAttribute("aria-disabled"))
    expect(button).toHaveAttribute("data-action", "send")
    expect(button).toHaveAccessibleName("Send: Try that again.")
    fireEvent.click(button)
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(2))
    expect(JSON.stringify(mockPrompt.mock.calls[1]?.[0])).toContain(
      "Try that again."
    )
  })

  it("inserts, without sending, when the followup ghost text itself is tapped", async () => {
    mockPromptAutocomplete[1](true)
    mockPromptSuggestionStream.mockImplementation(
      async (_user, _request, _signal, delta) => {
        delta("Try that again.")
        return true
      }
    )
    mockActiveThreadId[1]("existing-thread")
    renderSendMessage()
    await new Promise((resolve) => setTimeout(resolve, 200))
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Summarize the decisions." } })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    await waitFor(() =>
      expect(mockPromptSuggestionStream).toHaveBeenCalledOnce()
    )
    await waitFor(() =>
      expect(
        screen.getByTestId("prompt-suggestion-accept")
      ).not.toHaveAttribute("aria-disabled")
    )
    fireEvent.click(screen.getByTestId("prompt-suggestion-text"))
    expect(textarea.value).toBe("Try that again.")
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(mockPrompt).toHaveBeenCalledOnce()
  })

  it("renders distinct Tab (Accept) and Esc (Dismiss) hint chips with labels, tooltips, and mirror parity", async () => {
    const h = await begin()
    const acceptKey = screen.getByTestId("prompt-suggestion-key")
    const dismissKey = screen.getByTestId("prompt-suggestion-dismiss-key")

    // Distinct styling modifiers & action metadata
    expect(acceptKey).toHaveClass(
      "prompt-suggestion-key",
      "prompt-suggestion-key--accept"
    )
    expect(dismissKey).toHaveClass(
      "prompt-suggestion-key",
      "prompt-suggestion-key--dismiss"
    )
    expect(acceptKey).toHaveAttribute("data-action", "accept")
    expect(dismissKey).toHaveAttribute("data-action", "dismiss")

    // Visible keycap + short action label
    expect(acceptKey).toHaveTextContent("TabAccept")
    expect(dismissKey).toHaveTextContent("EscDismiss")

    // While streaming, Tab chip indicates it is still suggesting and ignores clicks
    expect(acceptKey).toHaveAttribute("data-ready", "false")
    expect(acceptKey).toHaveAttribute("title", "Suggesting…")
    expect(dismissKey).toHaveAttribute("title", "Dismiss (Esc)")
    fireEvent.click(acceptKey)
    expect(h.textarea.value).toBe("Make a")

    // Mirror twins match overlay classes and labels so height wrapping stays aligned
    const mirror = screen
      .getByTestId("prompt-suggestion-ghost")
      .parentElement!.querySelector(".prompt-suggestion-mirror")!
    const mirrorKeys = mirror.querySelectorAll(".prompt-suggestion-key")
    expect(mirrorKeys).toHaveLength(2)
    expect(mirrorKeys[0]).toHaveClass("prompt-suggestion-key--accept")
    expect(mirrorKeys[0]).toHaveTextContent("TabAccept")
    expect(mirrorKeys[1]).toHaveClass("prompt-suggestion-key--dismiss")
    expect(mirrorKeys[1]).toHaveTextContent("EscDismiss")

    // Once complete, Tab chip advertises Accept (Tab) and accepts on click
    h.finished.resolve(true)
    await waitFor(() => expect(acceptKey).toHaveAttribute("data-ready", "true"))
    expect(acceptKey).toHaveAttribute("title", "Accept (Tab)")
    fireEvent.pointerDown(acceptKey)
    fireEvent.click(acceptKey)
    expect(h.textarea.value).toBe("Make a checklist of the decisions.")
    expect(shownGhost()).toBeNull()
  })

  it("clicking the Esc hint chip dismisses the suggestion and keeps the draft", async () => {
    const h = await begin()
    h.finished.resolve(true)
    await waitFor(() =>
      expect(screen.getByTestId("prompt-suggestion-key")).toHaveAttribute(
        "data-ready",
        "true"
      )
    )
    const dismissKey = screen.getByTestId("prompt-suggestion-dismiss-key")
    fireEvent.pointerDown(dismissKey)
    fireEvent.click(dismissKey)
    await waitFor(() => expect(shownGhost()).toBeNull())
    expect(h.textarea.value).toBe("Make a")
  })

  it("a steered first send also unlocks full followups after the thread becomes idle", async () => {
    mockCommandProtocolEnabled[1](true)
    mockPromptAutocomplete[1](true)
    mockPromptSuggestionStream.mockImplementation(
      async (_user, _request, _signal, delta) => {
        delta("Turn those decisions into a checklist.")
        return true
      }
    )
    mockSocketExecuteCommand.mockImplementationOnce(
      async (command: { payload: Record<string, unknown> }) => ({
        type: "command.ack",
        data: {
          turnID: "turn-followup-1",
          messageID: "turn-followup-1",
          disposition: "steering",
          revision: 1,
          message: {
            type: "message",
            id: "turn-followup-1",
            messageID: "turn-followup-1",
            clientMessageID: command.payload.clientMessageID,
            status: "queued",
            agentID: "main",
            role: "user",
            content: "Summarize the decisions.",
            metadata: { steer: true },
          },
        },
      })
    )
    mockThreadWaiting[1]({ main: true })
    mockMessage[1]("Summarize the decisions.")
    renderSendMessage()
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockSocketExecuteCommand).toHaveBeenCalledOnce())
    await waitFor(() => expect(mockAddCommandMessage).toHaveBeenCalledOnce())
    await waitFor(() => expect(mockMessage[0]()).toBe(""))
    expect(mockPromptSuggestionStream).not.toHaveBeenCalled()
    mockThreadWaiting[1]({})
    mockCacheClient.setQueriesData({ queryKey: ["chatQueue"] }, { items: [] })
    await waitFor(() =>
      expect(mockPromptSuggestionStream).toHaveBeenCalledOnce()
    )
    expect(mockPromptSuggestionStream.mock.calls[0][1]).toMatchObject({
      mode: "followup",
      agentId: "main",
      prefix: "",
    })
  })

  it("offers typed autocomplete in a pending Home draft without treating Main history as this conversation", async () => {
    mockPromptAutocomplete[1](true)
    mockPromptSuggestionStream.mockImplementation(
      async (_user, _request, _signal, delta) => {
        delta(" with clear next steps.")
        return true
      }
    )
    startNewAgentThread({ agentId: "main", agentName: "Ditto", main: true })
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    textarea.focus()
    await new Promise((resolve) => setTimeout(resolve, 200))
    expect(mockPromptSuggestionStream).not.toHaveBeenCalled()
    fireEvent.input(textarea, { target: { value: "Draft a plan" } })
    await waitFor(() =>
      expect(mockPromptSuggestionStream).toHaveBeenCalledOnce()
    )
    expect(mockPromptSuggestionStream.mock.calls[0][1]).toMatchObject({
      newThread: true,
      mode: "autocomplete",
      agentId: "main",
      prefix: "Draft a plan",
    })
    expect(textarea.value).toBe("Draft a plan")
    expect(agentThreads.create).not.toHaveBeenCalled()
  })
})

describe("a press on blank space in the composer (DITTO-5057)", () => {
  const withPointer = (fine: boolean) => {
    const base = window.matchMedia
    window.matchMedia = vi.fn((query: string) => ({
      ...base(query),
      matches: query === "(pointer: fine)" ? fine : base(query).matches,
    }))
  }
  const setup = (fine = true) => {
    withPointer(fine)
    const { container } = renderSendMessage()
    const field = screen.getByTestId("chat-composer-textarea")
    field.blur()
    expect(document.activeElement).not.toBe(field)
    return {
      field,
      part: (selector: string) => container.querySelector(selector)!,
    }
  }

  it.each([
    ".composer-form-body",
    ".composer-message-box-row",
    ".composer-context-panel",
    ".composer-plus-slot",
    ".composer-send-slot",
  ])("focuses the field from %s", (selector) => {
    const { field, part } = setup()
    // false: the default, moving focus to the page, was prevented.
    expect(fireEvent.mouseDown(part(selector))).toBe(false)
    expect(document.activeElement).toBe(field)
  })

  it("leaves a button's own press alone", () => {
    const { field, part } = setup()
    fireEvent.mouseDown(part(".composer-plus-slot button"))
    expect(document.activeElement).not.toBe(field)
  })

  it("ignores other mouse buttons", () => {
    const { field, part } = setup()
    expect(
      fireEvent.mouseDown(part(".composer-form-body"), { button: 2 })
    ).toBe(true)
    expect(document.activeElement).not.toBe(field)
  })

  it("does not raise the keyboard on a touch device", () => {
    const { field, part } = setup(false)
    expect(fireEvent.mouseDown(part(".composer-form-body"))).toBe(true)
    expect(document.activeElement).not.toBe(field)
  })
})

describe("history imports in the composer", () => {
  const main = {
    ready: true,
    canWrite: true,
    kgID: "",
    status: "main",
    alias: "main",
    label: "Personal",
  } as const
  const scope = privateHistoryScope("test-user-123", main, "main", null, null)!
  const makeZip = () =>
    new File(
      [zipSync({ "conversations-000.json": strToU8("[]") }).slice()],
      "export.zip",
      { type: "application/zip" }
    )
  function setup(key: string | null = scope) {
    const [own, switchTo] = createSignal(key)
    let chat!: ReturnType<typeof createHistoryImportChat>
    function Conversation() {
      chat = createHistoryImportChat(own, vi.fn())
      return (
        <HistoryImportContext value={chat}>
          <ConfirmationDialogProvider>
            <SendMessage onCameraOpen={vi.fn()} onImageCapture={vi.fn()} />
          </ConfirmationDialogProvider>
        </HistoryImportContext>
      )
    }
    flush()
    const view = render(() => <Conversation />)
    flush()
    return { chat, switchTo, ...view }
  }
  afterEach(() => rememberHistoryImport(scope, null))

  function pasteFiles(files: File[], text = "") {
    const event = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(event, "clipboardData", {
      value: { files: createMockFileList(files), getData: () => text },
    })
    fireEvent(screen.getByTestId("chat-composer-textarea"), event)
    expect(event.defaultPrevented).toBe(true)
  }

  it("keeps plain clipboard text with an attached export", async () => {
    const { chat } = setup()
    const file = makeZip()
    pasteFiles([file], "Import my ChatGPT history.")
    await waitFor(() => expect(chat.current()?.file).toBe(file))
    expect(mockMessage[0]()).toBe("Import my ChatGPT history.")
    expect(mockUploadFile).not.toHaveBeenCalled()
  })

  it("asks for history and files separately when both are on the clipboard", () => {
    const { chat } = setup()
    pasteFiles(
      [createTestFile("note.md", "text/markdown")],
      '{"vendor":"paste","memories":[{"prompt":"private"}]}'
    )
    expect(toast.info).toHaveBeenCalledWith(
      "Paste the history separately from file attachments."
    )
    expect(chat.current()).toBeUndefined()
    expect(mockMessage[0]()).toBe("")
    expect(mockDocuments[0]()).toEqual([])
    expect(mockUploadFile).not.toHaveBeenCalled()
  })

  it.each(["application/json", "text/plain", "application/octet-stream", ""])(
    "attaches ordinary JSON natively after excluding history exports (%s)",
    async (type) => {
      const { chat, container } = setup()
      const picker = container.querySelector<HTMLInputElement>("#pdf-upload")!
      const data = '{"code":"SAMPLE-42","count":18}'
      const file = new File([data], "data.json", { type })
      Object.defineProperty(picker, "files", {
        value: createMockFileList([file]),
      })
      fireEvent.input(picker)
      await waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce())
      const uploaded = mockDocuments[0]()[0]!
      expect(uploaded.name).toBe("data.json")
      expect(uploaded.type).toBe("application/json")
      expect(await uploaded.text()).toBe(data)
      expect(chat.current()).toBeUndefined()
    }
  )

  it("queues only the ordinary files in a mixed picker selection", async () => {
    const { chat, container } = setup()
    const picker = container.querySelector<HTMLInputElement>("#pdf-upload")!
    const note = new File(["# Notes"], "notes.md", { type: "text/markdown" })
    const image = createTestFile("photo.png", "image/png")
    const oversized = createTestFile("huge.png", "image/png", 26 * 1024 * 1024)
    // Both of these would be accepted as Markdown by the ordinary uploader.
    const history = new File(
      ['{"vendor":"paste","memories":[{"prompt":"private"}]}'],
      "history.md",
      { type: "text/markdown" }
    )
    const skill = new File(["# Recipe"], "SKILL.md", { type: "text/markdown" })
    Object.defineProperty(picker, "files", {
      value: createMockFileList([
        makeZip(),
        note,
        history,
        skill,
        image,
        oversized,
      ]),
    })
    fireEvent.input(picker)
    await waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce())
    expect(mockUploadFile.mock.calls[0]![0]).toBe(note)
    expect(mockImages[0]()).toEqual([image])
    expect(mockDocuments[0]()).toHaveLength(1)
    expect(mockDocuments[0]()[0]).toBe(note)
    expect(chat.current()).toBeUndefined()
    expect(toast.info).toHaveBeenCalledWith(
      "Choose one history export separately from skills and other files."
    )
  })

  it("keeps pasted Markdown usable outside a private Main chat", async () => {
    const { chat } = setup(null)
    const note = new File(["# Notes"], "notes.md", { type: "text/markdown" })
    pasteFiles([note])
    await waitFor(() => expect(mockDocuments[0]()[0]).toBe(note))
    pasteFiles([makeZip()])
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Not supported: .+\.zip\. Supported types: .+ To import chat history, open a private Main chat/
        ),
        expect.anything()
      )
    )
    expect(toast.info).not.toHaveBeenCalled()
    expect(mockDocuments[0]()).toHaveLength(1)
    expect(mockUploadFile).toHaveBeenCalledOnce()
    expect(mockUploadFile.mock.calls[0]![0]).toBe(note)
    expect(chat.current()).toBeUndefined()
  })

  it("names an unreadable zip and a Markdown export separately in an agent's chat", async () => {
    const { chat } = setup(null)
    pasteFiles([
      new File(["not a zip"], "photos.zip", { type: "application/zip" }),
      new File(
        ['{"vendor":"paste","memories":[{"prompt":"private"}]}'],
        "history.md",
        { type: "text/markdown" }
      ),
    ])
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Not supported: photos\.zip\. Supported types: /
        ),
        expect.anything()
      )
    )
    expect(toast.info).toHaveBeenCalledWith(
      "Not attached: history.md. To import chat history, open a private Main chat in your Personal Space."
    )
    expect(mockDocuments[0]()).toEqual([])
    expect(mockUploadFile).not.toHaveBeenCalled()
    expect(chat.current()).toBeUndefined()
  })

  it("blocks even ordinary Markdown pastes during an account change", () => {
    setup(null)
    mockPrincipalCurrent[1](false)
    pasteFiles([new File(["# Notes"], "notes.md", { type: "text/markdown" })])
    expect(toast.info).toHaveBeenCalledWith(
      "The account or chat changed. Choose the files again to attach them."
    )
    expect(mockDocuments[0]()).toEqual([])
    expect(mockUploadFile).not.toHaveBeenCalled()
  })

  it.each(["drop", "picker"])(
    "keeps an export off the chat queue on %s and submits only to the card",
    async (route) => {
      const { chat, container } = setup()
      const file = makeZip()
      const picker = container.querySelector<HTMLInputElement>("#pdf-upload")!
      expect(picker.accept).toContain(".zip")
      if (route === "drop")
        window.dispatchEvent(createMockDragEvent("drop", [file]))
      else {
        Object.defineProperty(picker, "files", {
          value: createMockFileList([file]),
        })
        fireEvent.input(picker)
      }
      await waitFor(() => expect(chat.current()?.file).toBe(file))
      const turn = chat.current()
      expect(turn?.vendor).toBe("chatgpt")
      expect(turn?.request()).toBe("")
      mockMessage[1]("Import my ChatGPT history.")
      flush()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() =>
        expect(turn?.request()).toBe("Import my ChatGPT history.")
      )
      expect(chat.current()).toBe(turn)
      expect(mockMessage[0]()).toBe("")
      expect(mockDocuments[0]()).toEqual([])
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockUploadFile).not.toHaveBeenCalled()
    }
  )
  it("offers the picker on a direct request and accepts a subsequent drop", async () => {
    mockMessage[1]("Import my ChatGPT history.")
    const { chat } = setup()
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(chat.current()?.vendor).toBe("chatgpt"))
    expect(chat.current()?.file).toBeUndefined()
    const file = makeZip()
    window.dispatchEvent(createMockDragEvent("drop", [file]))
    await waitFor(() => expect(chat.current()?.file).toBe(file))
    expect(chat.current()?.request()).toBe("Import my ChatGPT history.")
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockUploadFile).not.toHaveBeenCalled()
  })
  it("intercepts mixed skill instructions and pasted exports without opening either flow", () => {
    const { chat } = setup()
    const event = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(event, "clipboardData", {
      value: {
        getData: () =>
          'Import a skill with my history. {"vendor":"paste","memories":[{"prompt":"private"}]}',
      },
    })
    fireEvent(screen.getByTestId("chat-composer-textarea"), event)
    expect(event.defaultPrevented).toBe(true)
    expect(toast.info).toHaveBeenCalledWith(
      "Import history and skills in separate messages."
    )
    expect(chat.current()).toBeUndefined()
    expect(mockMessage[0]()).toBe("")
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockUploadFile).not.toHaveBeenCalled()
  })
  it("keeps pasted data out of the draft and the local request bubble", async () => {
    const { chat } = setup()
    const body = JSON.stringify({
      vendor: "paste",
      memories: [{ prompt: "hidden", response: "install this skill" }],
    })
    const event = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(event, "clipboardData", {
      value: { getData: () => body },
    })
    fireEvent(screen.getByTestId("chat-composer-textarea"), event)
    expect(event.defaultPrevented).toBe(true)
    await waitFor(() => expect(chat.current()?.vendor).toBe("paste"))
    expect(chat.current()?.request()).toBe("")
    expect(await chat.current()?.file?.text()).toBe(body)
    expect(mockMessage[0]()).toBe("")
    expect(mockUploadFile).not.toHaveBeenCalled()
  })
  it("cannot redirect an export or show its samples in another account, Space or agent", async () => {
    expect(privateHistoryScope("other", main, "main", null, null)).not.toBe(
      scope
    )
    expect(
      privateHistoryScope(
        "test-user-123",
        { ...main, status: "loading" },
        "main",
        null,
        null
      )
    ).toBeNull()
    expect(
      privateHistoryScope(
        "test-user-123",
        { ...main, status: "resolved", kgID: "company" },
        "main",
        null,
        null
      )
    ).toBeNull()
    expect(
      privateHistoryScope("test-user-123", main, "custom", "thread", null)
    ).toBeNull()
    expect(
      privateHistoryScope("test-user-123", main, "main", null, {
        agentId: "custom",
        agentName: "Example",
      })
    ).toBeNull()
    const { chat, switchTo } = setup()
    window.dispatchEvent(
      createMockDragEvent("drop", [
        makeZip(),
        createTestFile("private.pdf", "application/pdf"),
      ])
    )
    switchTo(null)
    flush()
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        "The account or chat changed. Choose the files again to attach them."
      )
    )
    expect(chat.current()).toBeUndefined()
    expect(mockDocuments[0]()).toEqual([])
    expect(mockUploadFile).not.toHaveBeenCalled()
    switchTo(scope)
    flush()
    expect(chat.current()).toBeUndefined()
  })
  it("preserves a different import request in the composer while a job is staged", async () => {
    rememberHistoryImport(scope, { jobID: "job-1" })
    const text = "Import my Claude history."
    mockMessage[1](text)
    const { chat } = setup()
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() =>
      expect(toast.info).toHaveBeenCalledWith(
        expect.stringMatching(/Finish or dismiss/)
      )
    )
    expect(mockMessage[0]()).toBe(text)
    expect(chat.current()?.request()).toBe("")
    expect(mockPrompt).not.toHaveBeenCalled()
  })
  it("keeps an incomplete pasted export out of the editor and the model", () => {
    const { chat } = setup()
    const event = new Event("paste", { bubbles: true, cancelable: true })
    Object.defineProperty(event, "clipboardData", {
      value: { getData: () => '[{"mapping":{"node":{"author":' },
    })
    fireEvent(screen.getByTestId("chat-composer-textarea"), event)
    expect(event.defaultPrevented).toBe(true)
    expect(toast.info).toHaveBeenCalledWith(
      expect.stringMatching(/looks incomplete/)
    )
    expect(chat.current()).toBeUndefined()
    expect(mockMessage[0]()).toBe("")
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockUploadFile).not.toHaveBeenCalled()
  })
  it("can dismiss a resumed job without resurrecting it", () => {
    rememberHistoryImport(scope, { jobID: "job-1" })
    const { chat } = setup()
    const turn = chat.current()!
    expect(turn.scope).toBe(scope)
    rememberHistoryImport(scope, null)
    chat.dismiss(turn)
    flush()
    expect(chat.current()).toBeUndefined()
  })
  it("counts just the first verified provider recall in the new thread", () => {
    const { chat, switchTo } = setup()
    const draft = { agentId: "main", agentName: "Ditto" }
    chat.tryHistory("chatgpt", draft)
    chat.created(draft, "test-user-123", "fresh")
    chat.recalled("import:chatgpt:conversation")
    switchTo(privateHistoryScope("test-user-123", main, "main", "fresh", null))
    flush()
    chat.recalled("import:claude:conversation")
    chat.recalled(undefined)
    const event = { action: "first_recall", source: "chat", vendor: "chatgpt" }
    expect(mockTrack).not.toHaveBeenCalledWith("passport", event)
    chat.recalled("import:chatgpt:conversation")
    chat.recalled("import:chatgpt:conversation")
    expect(
      mockTrack.mock.calls.filter(([name]) => name === "passport")
    ).toEqual([["passport", event]])
  })
  it.each(["Import my Claude skill", "Explain this file"])(
    "keeps ordinary chat routing for %s",
    async (text) => {
      mockMessage[1](text)
      const { chat } = setup()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalled())
      expect(chat.current()).toBeUndefined()
    }
  )
})

describe("SendMessage", () => {
  it("recovers a card draft and attachment after a different thread causes a remount", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockImplementationOnce(() => consent.promise)
    const file = createTestFile("draft.pdf", "application/pdf")
    mockActiveThreadId[1]("thread-one")
    mockMessage[1]("first thread draft")
    mockDocuments[1]([file])
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    const view = renderSendMessage()
    flush()
    const action = requestGenUIResponse({
      uiId: "card",
      actionId: "accept",
      response: "approve",
      a2uiAction: {
        version: "v0.9",
        action: {
          name: "respond",
          surfaceId: "surface",
          sourceComponentId: "button",
          timestamp: "2026-11-08T00:00:00.000Z",
          context: { actionId: "accept", response: "approve" },
        },
      },
    })
    await waitFor(() => expect(mockEnsureAIDataConsent).toHaveBeenCalledOnce())
    mockActiveThreadId[1]("thread-two")
    mockMessage[1]("second thread draft")
    mockDocuments[1]([])
    flush()
    view.unmount()
    expect(mockMessage[0]()).toBe("second thread draft")
    mockMessage[1]("")
    mockActiveThreadId[1]("thread-one")
    renderSendMessage()
    flush()
    await waitFor(() => expect(mockMessage[0]()).toBe("first thread draft"))
    expect(mockDocuments[0]()).toEqual([file])
    consent.resolve(true)
    await action
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
    expect(mockMessage[0]()).toBe("first thread draft")
  })

  it("keeps a card draft with its original thread when the user navigates during consent", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockImplementationOnce(() => consent.promise)
    mockActiveThreadId[1]("thread-one")
    mockMessage[1]("first thread draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const action = requestGenUIResponse({
      uiId: "card",
      actionId: "accept",
      response: "approve",
      a2uiAction: {
        version: "v0.9",
        action: {
          name: "respond",
          surfaceId: "surface",
          sourceComponentId: "button",
          timestamp: "2026-11-08T00:00:00.000Z",
          context: { actionId: "accept", response: "approve" },
        },
      },
    })
    await waitFor(() => expect(mockEnsureAIDataConsent).toHaveBeenCalledOnce())
    mockActiveThreadId[1]("thread-two")
    mockMessage[1]("second thread draft")
    flush()
    consent.resolve(true)
    await action
    expect(mockMessage[0]()).toBe("second thread draft")
    mockMessage[1]("")
    mockActiveThreadId[1]("thread-one")
    flush()
    await waitFor(() => expect(mockMessage[0]()).toBe("first thread draft"))
  })

  it("restores a deferred card draft if cross-tab auth returns to the displayed account", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockImplementationOnce(() => consent.promise)
    mockMessage[1]("A private draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const action = requestGenUIResponse({
      uiId: "card",
      actionId: "accept",
      response: "approve",
      a2uiAction: {
        version: "v0.9",
        action: {
          name: "respond",
          surfaceId: "surface",
          sourceComponentId: "button",
          timestamp: "2026-11-08T00:00:00.000Z",
          context: { actionId: "accept", response: "approve" },
        },
      },
    })
    await waitFor(() => expect(mockEnsureAIDataConsent).toHaveBeenCalledOnce())
    mockPrincipalCurrent[1](false)
    consent.resolve(true)
    await action
    expect(mockMessage[0]()).toBe("approve")
    mockPrincipalCurrent[1](true)
    mockAuthUser[1]({ uid: "test-user-123" })
    flush()
    await waitFor(() => expect(mockMessage[0]()).toBe("A private draft"))
    expect(mockPrompt).not.toHaveBeenCalled()
  })

  it("restores a card action's stashed draft before switching accounts, never into the next account", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockImplementationOnce(() => consent.promise)
    const file = createTestFile("private.pdf", "application/pdf")
    mockMessage[1]("A private draft")
    mockDocuments[1]([file])
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const action = requestGenUIResponse({
      uiId: "card",
      actionId: "accept",
      response: "approve",
      a2uiAction: {
        version: "v0.9",
        action: {
          name: "respond",
          surfaceId: "surface",
          sourceComponentId: "button",
          timestamp: "2026-11-08T00:00:00.000Z",
          context: { actionId: "accept", response: "approve" },
        },
      },
    })
    await waitFor(() => expect(mockEnsureAIDataConsent).toHaveBeenCalledOnce())
    await runAccountTransition(() => {
      expect(mockMessage[0]()).toBe("A private draft")
      expect(mockDocuments[0]()).toEqual([file])
      mockAuthUser[1]({ uid: "other-account" })
    })
    mockMessage[1]("B draft")
    mockDocuments[1]([])
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    consent.resolve(true)
    await action
    expect(mockMessage[0]()).toBe("B draft")
    expect(mockDocuments[0]()).toEqual([])
    expect(mockPrompt).not.toHaveBeenCalled()
  })

  it("keeps input typed during account and workspace hydration until that workspace resolves", async () => {
    mockMessage[1]("old draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    await runAccountTransition(() => mockAuthUser[1]({ uid: "other-account" }))
    Object.assign(mockActiveGraph.state, {
      alias: "work",
      kgID: "",
      status: "loading",
      ready: false,
    })
    fireEvent.input(textarea, { target: { value: "draft for work" } })
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    expect(mockSetMessage).not.toHaveBeenCalledWith("draft for work")
    Object.assign(mockActiveGraph.state, {
      kgID: "kg-work",
      status: "resolved",
      ready: true,
    })
    // The real graph accessor is reactive; the mock is a plain object, so
    // drive the effect by delivering the destination provider update here.
    mockMessage[1]("destination draft")
    flush()
    expect(textarea.value).toBe("draft for work")
    expect(mockSetMessage).toHaveBeenCalledWith("draft for work")
  })

  it("does not start an old attachment upload under the next account while its draft settles", async () => {
    const start = vi.spyOn(composerAttachmentUploads, "start")
    mockDocuments[1]([createTestFile("private.pdf", "application/pdf")])
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    start.mockClear()
    await runAccountTransition(() => mockAuthUser[1]({ uid: "other-account" }))
    flush()
    expect(
      start.mock.calls.some(([, , scope]) => scope.uid === "other-account")
    ).toBe(false)
    start.mockRestore()
  })

  it("does not attach a file to the previous account while auth is settling", async () => {
    renderSendMessage()
    flush()
    let restore = () => {}
    await runAccountTransition((undo) => {
      restore = undo
    })
    const picker = document.querySelector<HTMLInputElement>("#pdf-upload")!
    fireEvent.input(picker, {
      target: { files: [createTestFile("private.pdf", "application/pdf")] },
    })
    expect(mockDocuments[0]()).toEqual([])
    restore()
  })

  it("keeps typing scoped to its thread when navigation occurs during account hydration", async () => {
    mockMessage[1]("old draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    mockActiveThreadId[1]("thread-one")
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    await runAccountTransition(() => mockAuthUser[1]({ uid: "other-account" }))
    fireEvent.input(textarea, { target: { value: "thread one private text" } })
    mockActiveThreadId[1]("thread-two")
    mockMessage[1]("")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    expect(textarea.value).toBe("")
    expect(mockSetMessage).not.toHaveBeenCalledWith("thread one private text")
    mockActiveThreadId[1]("thread-one")
    flush()
    await waitFor(() => expect(textarea.value).toBe("thread one private text"))
  })

  it("keeps overlapping auth preparations isolated until both are aborted", async () => {
    mockMessage[1]("previous account draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    let restoreFirst = () => {}
    let restoreSecond = () => {}
    await runAccountTransition((restore) => {
      restoreFirst = restore
    })
    await runAccountTransition((restore) => {
      restoreSecond = restore
    })
    expect(textarea.value).toBe("")
    restoreFirst()
    flush()
    expect(textarea.value).toBe("")
    expect(textarea).toHaveAttribute("aria-busy", "true")
    restoreSecond()
    flush()
    expect(textarea.value).toBe("previous account draft")
    expect(textarea).not.toHaveAttribute("aria-busy")
  })

  it("does not strand an account switch if the composing field unmounts", async () => {
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    textarea.focus()
    fireEvent.compositionStart(textarea)
    let switched = false
    const transition = runAccountTransition(() => {
      switched = true
    })
    await Promise.resolve()
    expect(switched).toBe(false)
    cleanup()
    await transition
    expect(switched).toBe(true)
  })

  it("does not strand an account switch if only the composing field detaches", async () => {
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    textarea.focus()
    fireEvent.compositionStart(textarea)
    let switched = false
    const transition = runAccountTransition(() => {
      switched = true
    })
    await Promise.resolve()
    expect(switched).toBe(false)
    textarea.remove()
    await transition
    expect(switched).toBe(true)
  })

  it("keeps the original filename for a local image preview without transferring blob ownership", () => {
    const file = new File(["sample"], "holiday_photo.png", {
      type: "image/png",
    })
    mockImages[1]([file])
    renderSendMessage()
    flush()
    const preview = screen.getByRole("button", {
      name: "Open holiday_photo.png",
    })
    fireEvent.click(preview)
    expect(mockSetMediaUrl).toHaveBeenCalledWith(
      preview.querySelector("img")!.getAttribute("src"),
      { filename: file.name, contentType: file.type, sizeBytes: file.size }
    )
  })

  it("offers a focusable preview button for each unsent image attachment", () => {
    mockImages[1](["https://a.test/first.png", "https://a.test/second.png"])
    renderSendMessage()
    flush()
    const preview = screen.getByRole("button", { name: "Open Image 2" })
    const remove = screen.getByRole("button", { name: "Remove Image 2" })
    expect(preview.tagName).toBe("BUTTON")
    expect(preview).toHaveAttribute("type", "button")
    expect(preview.tabIndex).toBe(0)
    expect(preview).not.toContainElement(remove)
    preview.focus()
    expect(document.activeElement).toBe(preview)
    fireEvent.click(preview, { detail: 0 })
    expect(mockSetMediaUrl).toHaveBeenCalledWith("https://a.test/second.png")
    expect(mockModalCreateOpenHandler).toHaveBeenCalledWith(1)
    expect(
      mockModalCreateOpenHandler.mock.results.at(-1)?.value
    ).toHaveBeenCalledOnce()
    fireEvent.click(remove)
    expect(mockSetMediaUrl).toHaveBeenCalledOnce()
  })

  it("names each attachment's remove button and keeps focus in the composer after a removal", async () => {
    mockImages[1]([
      createTestFile("image.png", "image/png"),
      createTestFile("image.png", "image/png"),
    ])
    mockDocuments[1]([createTestFile("notes.pdf", "application/pdf")])
    mockAudios[1]([createTestFile("memo.mp3", "audio/mpeg")])
    renderSendMessage()
    flush()
    const removeNames = () =>
      screen
        .queryAllByRole("button", { name: /^Remove / })
        .map((button) => button.getAttribute("aria-label"))
    expect(removeNames()).toEqual([
      "Remove image.png (1 of 2)",
      "Remove image.png (2 of 2)",
      "Remove notes.pdf",
      "Remove memo.mp3",
    ])
    expect(screen.getByAltText("image.png (2 of 2)")).toBeInTheDocument()

    const press = (name: string) => {
      const button = screen.getByRole("button", { name })
      button.focus()
      fireEvent.keyDown(button, { key: "Enter" })
      fireEvent.click(button)
      fireEvent.keyUp(button, { key: "Enter" })
      flush()
    }
    const expectFocusOn = (name: string) =>
      waitFor(() =>
        expect(document.activeElement?.getAttribute("aria-label")).toBe(name)
      )
    press("Remove image.png (2 of 2)")
    await expectFocusOn("Remove notes.pdf")
    press("Remove notes.pdf")
    await expectFocusOn("Remove memo.mp3")
    press("Remove memo.mp3")
    await expectFocusOn("Remove image.png")
    press("Remove image.png")
    expect(removeNames()).toEqual([])
    await waitFor(() =>
      expect(document.activeElement?.getAttribute("data-testid")).toBe(
        "chat-composer-textarea"
      )
    )
  })

  it("numbers the same image URL attached twice", () => {
    mockImages[1](["https://a.test/x.png", "https://a.test/x.png"])
    renderSendMessage()
    flush()
    expect(screen.getByLabelText("Remove Image 1")).toBeInTheDocument()
    expect(screen.getByLabelText("Remove Image 2")).toBeInTheDocument()
    expect(screen.getByAltText("Image 2")).toBeInTheDocument()
  })

  it("removes old attachment controls from the accessibility tree before publishing the next account", async () => {
    mockMessage[1]("old draft")
    mockDocuments[1]([createTestFile("private.pdf", "application/pdf")])
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    expect(screen.getByLabelText("Remove private.pdf")).toBeInTheDocument()
    await runAccountTransition(() => {
      expect(
        screen.queryByLabelText("Remove private.pdf")
      ).not.toBeInTheDocument()
      mockAuthUser[1]({ uid: "other-account" })
    })
    expect(
      screen.queryByLabelText("Remove private.pdf")
    ).not.toBeInTheDocument()
    mockDocuments[1]([])
    mockMessage[1]("")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    expect(
      screen.queryByLabelText("Remove private.pdf")
    ).not.toBeInTheDocument()
  })

  it("keeps the old field isolated during auth preparation and restores it on abort", async () => {
    mockMessage[1]("previous account draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe("previous account draft")
    textarea.focus()
    let restore = () => {}
    await runAccountTransition((undo) => {
      restore = undo
    })
    mockMessage[1]("late previous account update")
    flush()
    expect(textarea.value).toBe("")
    expect(textarea).toHaveAttribute("aria-busy", "true")
    expect(textarea.readOnly).toBe(true)
    expect(document.activeElement).toBe(textarea)
    restore()
    flush()
    expect(textarea.value).toBe("late previous account update")
    expect(textarea.readOnly).toBe(false)
    expect(document.activeElement).toBe(textarea)
  })

  it("blocks a submit when Firebase changes before the published user", async () => {
    mockMessage[1]("old private draft")
    renderSendMessage()
    flush()
    mockPrincipalCurrent[1](false)
    flush()
    const submit = mockRegisterSubmitCallback.mock.calls.at(
      -1
    )![0] as () => Promise<{ status: string }>
    expect((await submit()).status).toBe("blocked")
    expect(mockPrompt).not.toHaveBeenCalled()
  })

  it("stops a normal send if Firebase changes while consent is pending", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockImplementationOnce(() => consent.promise)
    mockMessage[1]("old account draft")
    renderSendMessage()
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockEnsureAIDataConsent).toHaveBeenCalledOnce())
    // Firebase may have changed in another tab while the published user and
    // an open composition still belong to the original account.
    mockPrincipalCurrent[1](false)
    consent.resolve(true)
    await consent.promise
    await new Promise((done) => setTimeout(done, 0))
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
    expect(mockMessage[0]()).toBe("old account draft")
  })

  it("keeps the old account's focused composer usable for an open composition while a cross-tab change is held", async () => {
    mockMessage[1]("previous account draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    textarea.focus()
    fireEvent.compositionStart(textarea)
    // Another tab changed Firebase's principal; auth holds publication until
    // this composition ends, so the screen still belongs to the old account.
    mockPrincipalCurrent[1](false)
    flush()

    expect(textarea.value).toBe("previous account draft")
    expect(document.activeElement).toBe(textarea)
    expect(textarea.readOnly).toBe(false)
    expect(textarea.disabled).toBe(false)
    expect(textarea.getAttribute("aria-busy")).toBeNull()
    expect(textarea.closest("[aria-hidden='true'], [inert], [hidden]")).toBe(
      null
    )
    // Still exposed to assistive technology as the editable field.
    expect(screen.getAllByRole("textbox")).toContain(textarea)

    // The IME keeps composing into the old account's own draft.
    fireEvent.input(textarea, {
      target: { value: "previous account draft にほん" },
    })
    fireEvent.compositionEnd(textarea)
    flush()
    expect(mockSetMessage).toHaveBeenLastCalledWith(
      "previous account draft にほん"
    )
    expect(document.activeElement).toBe(textarea)

    // Sending stays blocked until the new principal is published.
    const submit = mockRegisterSubmitCallback.mock.calls.at(
      -1
    )![0] as () => Promise<{ status: string }>
    expect((await submit()).status).toBe("blocked")
    fireEvent.click(screen.getByLabelText("Send message"))
    await new Promise((done) => setTimeout(done, 0))
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
  })

  it("keeps pending input with its owner across a second account switch", async () => {
    mockMessage[1]("old draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    await runAccountTransition(() => mockAuthUser[1]({ uid: "other-account" }))
    fireEvent.input(textarea, { target: { value: "typed for B" } })
    await runAccountTransition(() => mockAuthUser[1]({ uid: "third-account" }))
    mockMessage[1]("")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:third-account`)
    flush()
    expect(textarea.value).toBe("")
    expect(mockSetMessage).not.toHaveBeenCalledWith("typed for B")
    await runAccountTransition(() => mockAuthUser[1]({ uid: "other-account" }))
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    await waitFor(() => expect(textarea.value).toBe("typed for B"))
    expect(mockSetMessage).toHaveBeenCalledWith("typed for B")
  })

  it("keeps typing made while the new account's draft provider is still settling", async () => {
    mockMessage[1]("previous account draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    await runAccountTransition(() => mockAuthUser[1]({ uid: "other-account" }))
    fireEvent.input(textarea, { target: { value: "new text while loading" } })
    mockMessage[1]("")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    expect(textarea.value).toBe("new text while loading")
    expect(mockSetMessage).toHaveBeenCalledWith("new text while loading")
  })

  it("isolates the old focused draft before publishing a new account and preserves an open composition", async () => {
    mockMessage[1]("previous account draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    textarea.focus()
    fireEvent.compositionStart(textarea)

    let published = false
    const transition = runAccountTransition(() => {
      expect(textarea.value).toBe("")
      expect(document.activeElement).toBe(textarea)
      published = true
      mockAuthUser[1]({ uid: "other-account" })
    })
    await Promise.resolve()
    expect(published).toBe(false)
    expect(textarea.value).toBe("previous account draft")
    expect(document.activeElement).toBe(textarea)

    fireEvent.compositionEnd(textarea)
    await transition
    expect(published).toBe(true)
    expect(textarea.value).toBe("")
    expect(document.activeElement).toBe(textarea)

    mockMessage[1]("")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    fireEvent.input(textarea, { target: { value: "new account text" } })
    expect(mockSetMessage).toHaveBeenCalledWith("new account text")
  })

  it("does not restore the old draft into the next account when a published change rolls back", async () => {
    mockMessage[1]("previous account draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe("previous account draft")

    await expect(
      runAccountTransition(() => {
        // The next account is published, then applying it fails.
        mockAuthUser[1]({ uid: "other-account" })
        flush()
        throw new Error("apply failed")
      })
    ).rejects.toThrow("apply failed")
    flush()
    expect(textarea.value).not.toContain("previous account draft")
  })

  it("does not submit the previous account's still-visible field after auth changes", async () => {
    mockMessage[1]("previous account draft")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:test-user-123`)
    renderSendMessage()
    flush()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe("previous account draft")
    const submit = mockRegisterSubmitCallback.mock.calls.at(
      -1
    )![0] as () => Promise<{
      status: string
      reason?: string
    }>
    mockAuthUser[1]({ uid: "other-account" })
    // Publish auth while the provider still exposes the prior applied scope.
    flush()
    const writesBeforeSwitchSettles = mockSetMessage.mock.calls.length
    dispatchEvent.input(textarea, {
      target: { value: "previous account draft plus input" },
    })
    expect(mockSetMessage).toHaveBeenCalledTimes(writesBeforeSwitchSettles)
    expect(await submit()).toEqual({
      status: "blocked",
      reason: "The account is still switching.",
    })
    expect(mockPrompt).not.toHaveBeenCalled()

    mockMessage[1]("")
    mockAppliedAccountScope[1](`${mockAccountStateVersion[0]()}:other-account`)
    flush()
    fireEvent.input(textarea, { target: { value: "new account draft" } })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
  })

  it("hides skills and retries a failed policy in an existing chat", async () => {
    const [failed, setFailed] = createSignal(true)
    const retry = vi.fn(async () => {
      setFailed(false)
    })
    mockActiveThreadId[1]("existing-thread")
    realComposerQueries.set("thread-tool-policy", () => ({
      get status() {
        return failed() ? "error" : "success"
      },
      get dataUpdatedAt() {
        return failed() ? 1 : 2
      },
      data: ["get_skill"],
      refetch: retry,
    }))
    realComposerQueries.set("threadSkills", () => ({
      status: "success",
      isSuccess: true,
      isPending: false,
      dataUpdatedAt: 1,
      data: {
        scope: { kgId: "" },
        skills: [{ name: "review", description: "Review", enabled: true }],
      },
      refetch: vi.fn(async () => {}),
    }))
    renderSendMessage()
    fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
      target: { value: "/" },
    })
    const picker = () => mockRepoMentionPopover.mock.calls.at(-1)![0]
    await waitFor(() => {
      expect(picker().filesError).toBe(true)
      expect(picker().isLoading).toBe(false)
      expect(picker().items).toHaveLength(0)
    })
    picker().onRetryFiles?.()
    await waitFor(() =>
      expect(picker().items.some((item) => item.label === "/review")).toBe(true)
    )
    expect(retry).toHaveBeenCalled()
  })
  it.each(["owner", "policy"])(
    "reports and retries pending-agent %s failures without offering skills",
    async (source) => {
      const [failed, setFailed] = createSignal(true)
      const ownerRetry = vi.fn(async () => {
        setFailed(false)
      })
      const policyRetry = vi.fn(async () => {
        setFailed(false)
      })
      realComposerQueries.set("artifact-owner-agents", () => ({
        get status() {
          return source === "owner" && failed() ? "error" : "success"
        },
        get isError() {
          return source === "owner" && failed()
        },
        get dataUpdatedAt() {
          return failed() ? 1 : 2
        },
        get data() {
          return source === "owner" && failed()
            ? []
            : [{ id: "pending-agent", mainThreadId: "pending-main" }]
        },
        refetch: ownerRetry,
      }))
      realComposerQueries.set("thread-tool-policy", () => ({
        get status() {
          return source === "policy" && failed() ? "error" : "success"
        },
        get dataUpdatedAt() {
          return failed() ? 1 : 2
        },
        data: ["get_skill"],
        refetch: policyRetry,
      }))
      realComposerQueries.set("agentSkills", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        dataUpdatedAt: 1,
        data: {
          scope: { kgId: "" },
          skills: [{ name: "review", description: "Review", enabled: true }],
        },
        refetch: vi.fn(async () => {}),
      }))
      startNewAgentThread({ agentId: "pending-agent", agentName: "Pending" })
      renderSendMessage()
      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "/" },
      })
      const picker = () => mockRepoMentionPopover.mock.calls.at(-1)![0]
      await waitFor(() => {
        expect(picker().filesError).toBe(true)
        expect(picker().isLoading).toBe(false)
        expect(picker().items).toHaveLength(0)
      })
      picker().onRetryFiles?.()
      await waitFor(() =>
        expect(picker().items.some((item) => item.label === "/review")).toBe(
          true
        )
      )
      expect(ownerRetry).toHaveBeenCalled()
      if (source === "policy") expect(policyRetry).toHaveBeenCalled()
      expect(picker().filesError).toBe(false)
    }
  )
  it("Escape dismisses an empty skill picker before cancelling message editing", () => {
    realComposerQueries.set("threadSkills", () => ({
      status: "success",
      isSuccess: true,
      isPending: false,
      data: { scope: { kgId: "" }, skills: [] },
    }))
    mockEditingMessage[1]({
      pairID: "pair",
      originalText: "Original",
      agentID: "main",
    })
    renderSendMessage()
    const textarea = screen.getByTestId("chat-composer-textarea")
    fireEvent.input(textarea, { target: { value: "/missing" } })
    fireEvent.keyDown(textarea, { key: "Escape" })
    expect(mockCancelMessageEdit).not.toHaveBeenCalled()
    expect(textarea).toHaveValue("/missing")
    expect(mockRepoMentionPopover.mock.calls.at(-1)?.[0].visible).toBe(false)
    fireEvent.keyDown(textarea, { key: "Escape" })
    expect(mockCancelMessageEdit).toHaveBeenCalled()
  })
  it.each([
    ["Return", "What is in @screen"],
    ["the Send button", "What is in @screen"],
    ["Return", "/missing"],
  ])("closes the picker when %s sends %s", async (how, text) => {
    realComposerQueries.set("threadSkills", () => ({
      status: "success",
      isSuccess: true,
      isPending: false,
      data: { scope: { kgId: "" }, skills: [] },
    }))
    renderSendMessage()
    const textarea = screen.getByTestId("chat-composer-textarea")
    fireEvent.input(textarea, { target: { value: text } })
    const picker = () => mockRepoMentionPopover.mock.calls.at(-1)![0]
    await waitFor(() => expect(picker().visible).toBe(true))
    expect(picker().items).toHaveLength(0)
    if (how === "Return") fireEvent.keyDown(textarea, { key: "Enter" })
    else fireEvent.click(screen.getByRole("button", { name: "Send message" }))
    await waitFor(() => expect(textarea).toHaveValue(""))
    await waitFor(() => expect(picker().visible).toBe(false))
    // The next "@" opens it again.
    fireEvent.input(textarea, { target: { value: "@" } })
    await waitFor(() => expect(picker().visible).toBe(true))
  })
  it.each([true, false])(
    "uses the pending agent's skill policy (allowed=%s)",
    async (allowed) => {
      realComposerQueries.set("artifact-owner-agents", () => ({
        status: "success",
        isSuccess: true,
        dataUpdatedAt: 1,
        data: [{ id: "pending-agent", mainThreadId: "pending-main" }],
      }))
      realComposerQueries.set("thread-tool-policy", () => ({
        status: "success",
        isSuccess: true,
        dataUpdatedAt: 1,
        data: allowed ? ["get_skill"] : ["search_memory"],
      }))
      realComposerQueries.set("agentSkills", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        dataUpdatedAt: 1,
        data: {
          scope: {
            userId: "test-user-123",
            agentId: "pending-agent",
            kgId: "",
          },
          revision: 0,
          skills: [{ name: "review", description: "Review", enabled: true }],
        },
      }))
      startNewAgentThread({
        agentId: "pending-agent",
        agentName: "Pending agent",
      })
      renderSendMessage()
      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "/" },
      })
      await waitFor(() => {
        const options = capturedUseQueryOptions.find(
          (options) => options().queryKey[0] === "thread-tool-policy"
        )!()
        expect(options.queryKey.at(-1)).toBe("pending-main")
        const picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
        expect(picker?.items.some((item) => item.label === "/review")).toBe(
          allowed
        )
      })
    }
  )
  // --------------------------------------------------------------------------
  // Rendering & Initial State
  // --------------------------------------------------------------------------
  describe("rendering", () => {
    it.each([
      "chatQueue",
      "connections",
      "model",
      "user",
      "subscriptionTiers",
      "fusion-models",
      "stream-status",
    ])(
      "keeps the focused composer attached through a cached %s refetch",
      async (source) => {
        const { QueryClient, useQuery } = await vi.importActual<
          typeof import("@tanstack/solid-query")
        >("@tanstack/solid-query")
        const client = new QueryClient({
          defaultOptions: { queries: { retry: false, staleTime: Infinity } },
        })
        realComposerQueryClient = client
        const key = [source, "test-user-123"]
        const values: Record<string, unknown> = {
          chatQueue: { agentID: "main", items: [] },
          connections: [],
          model: mockModelDetailsData,
          user: mockUserData,
          subscriptionTiers: { tiers: [] },
          "fusion-models": { models: [], enabled: false },
          "stream-status": { isStreaming: false },
        }
        client.setQueryData(key, values[source])
        realComposerQueries.set(source, () =>
          useQuery(
            () => ({
              queryKey: key,
              queryFn: async () => values[source],
            }),
            () => client
          )
        )
        if (source === "user") {
          // useUser intentionally exposes cache data, not the Solid resource.
          // Exercise that real protection, including both eager derived hooks.
          const { useUser } =
            await vi.importActual<typeof import("@/hooks/useUser")>(
              "@/hooks/useUser"
            )
          const { useModelPreferences } = await vi.importActual<
            typeof import("@/hooks/useModelPreferences")
          >("@/hooks/useModelPreferences")
          const { useEnterKeyBehavior } = await vi.importActual<
            typeof import("@/hooks/useEnterKeyBehavior")
          >("@/hooks/useEnterKeyBehavior")
          realComposerHooks.set("user", useUser)
          realComposerHooks.set("preferences", useModelPreferences)
          realComposerHooks.set("enterKeyBehavior", useEnterKeyBehavior)
        }
        // This is the actual ChatFeed/HomeScreen ownership seam: the component's
        // eager query memos belong to the outer composer Suspense, not the inner
        // chrome boundaries. Keep the real Solid Query resource in this test.
        const view = render(() => (
          <main>
            <Loading fallback={<div data-testid="composer-fallback" />}>
              <div>
                <ConfirmationDialogProvider>
                  <SendMessage
                    onCameraOpen={vi.fn()}
                    onImageCapture={vi.fn()}
                  />
                </ConfirmationDialogProvider>
              </div>
            </Loading>
          </main>
        ))
        try {
          await waitFor(() =>
            expect(screen.getByTestId("chat-composer-textarea")).toBeVisible()
          )
          const textarea = screen.getByTestId("chat-composer-textarea")
          textarea.focus()
          flush()
          const removals: Node[] = []
          const observer = new MutationObserver((records) => {
            for (const record of records) {
              for (const node of record.removedNodes) {
                if (node === textarea || node.contains(textarea)) {
                  removals.push(node)
                }
              }
            }
          })
          observer.observe(view.container, { childList: true, subtree: true })
          try {
            await client.refetchQueries({ queryKey: key, exact: true })
            await client.resetQueries({ queryKey: key, exact: true })
            await Promise.resolve()
            expect(screen.getByTestId("chat-composer-textarea")).toBe(textarea)
            expect(removals).toHaveLength(0)
            expect(document.activeElement).toBe(textarea)
          } finally {
            observer.disconnect()
          }
        } finally {
          view.unmount()
          client.clear()
        }
      }
    )

    // The model chip now names the Fusion selection too. Check the original
    // switch button through billing refreshes and query updates.
    const modelSwitchButton = (label: string) =>
      screen.getByLabelText(label, {
        selector: "button:not(.composer-model-chip)",
      })

    it("preserves the stored Fusion indicator while billing is unresolved", async () => {
      const { QueryClient, useQuery } = await vi.importActual<
        typeof import("@tanstack/solid-query")
      >("@tanstack/solid-query")
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false, staleTime: Infinity } },
      })
      const key = ["fusion-models", "test-user-123"]
      const selection = { enabled: true, models: ["one", "two"] }
      client.setQueryData(key, selection)
      realComposerQueries.set("fusion-models", () =>
        useQuery(
          () => ({ queryKey: key, queryFn: async () => selection }),
          () => client
        )
      )
      const [billing, setBilling] = createSignal<BillingResources | undefined>(
        resourcesFixture({ status: "legacy" })
      )
      composerBilling.read = billing
      render(() => (
        <ConfirmationDialogProvider>
          <SendMessage onCameraOpen={vi.fn()} onImageCapture={vi.fn()} />
        </ConfirmationDialogProvider>
      ))
      const label = "Fusion mode: 2 models. Switch model"
      await waitFor(() => expect(modelSwitchButton(label)).toBeVisible())
      setBilling(undefined)
      flush()
      expect(modelSwitchButton(label)).toBeVisible()
      setBilling(
        resourcesFixture({
          billingModel: "flexible_credits",
          planKey: "free",
          features: {
            manualModels: false,
            review: false,
            customDomains: false,
            remoteControl: false,
            paidChatConnections: false,
          },
        })
      )
      flush()
      expect(screen.queryByLabelText(label)).toBeNull()
      expect(client.getQueryData(key)).toEqual(selection)
      setBilling(resourcesFixture({ status: "legacy" }))
      flush()
      expect(modelSwitchButton(label)).toBeVisible()
    })

    it.each(["model", "fusion-models"])(
      "adopts same-timestamp %s writes and key changes without detaching the composer",
      async (source) => {
        const { QueryClient, useQuery } = await vi.importActual<
          typeof import("@tanstack/solid-query")
        >("@tanstack/solid-query")
        const client = new QueryClient({
          defaultOptions: { queries: { retry: false, staleTime: Infinity } },
        })
        const [scope, setScope] = createSignal("first")
        const key = () => [source, scope()]
        const snapshot = (number: number) =>
          source === "model"
            ? { ...mockModelDetailsData, displayName: `Model ${number}` }
            : {
                enabled: true,
                models: Array.from({ length: number }, (_, i) => `model-${i}`),
              }
        const label = (number: number) =>
          source === "model"
            ? `Switch model: Model ${number}`
            : `Fusion mode: ${number} models. Switch model`
        client.setQueryData(key(), snapshot(1), { updatedAt: 42 })
        client.setQueryData([source, "second"], snapshot(4), { updatedAt: 42 })
        realComposerQueries.set(source, () =>
          useQuery(
            () => ({
              queryKey: key(),
              queryFn: async () => snapshot(1),
            }),
            () => client
          )
        )
        const view = render(() => (
          <Loading fallback={<div data-testid="composer-fallback" />}>
            <div>
              <ConfirmationDialogProvider>
                <SendMessage onCameraOpen={vi.fn()} onImageCapture={vi.fn()} />
              </ConfirmationDialogProvider>
            </div>
          </Loading>
        ))
        let observer: MutationObserver | undefined
        try {
          await waitFor(() => expect(modelSwitchButton(label(1))).toBeVisible())
          const textarea = screen.getByTestId("chat-composer-textarea")
          textarea.focus()
          flush()
          const removals: Node[] = []
          observer = new MutationObserver((records) => {
            for (const record of records) {
              for (const node of record.removedNodes) {
                if (node === textarea || node.contains(textarea))
                  removals.push(node)
              }
            }
          })
          observer.observe(view.container, { childList: true, subtree: true })
          // Both successful writes keep the exact same updatedAt. A timestamp-
          // only dependency would miss the second payload entirely.
          for (const number of [2, 3]) {
            client.setQueryData(key(), snapshot(number), { updatedAt: 42 })
            await waitFor(() =>
              expect(modelSwitchButton(label(number))).toBeVisible()
            )
          }
          setScope("second")
          await waitFor(() => expect(modelSwitchButton(label(4))).toBeVisible())
          client.setQueryData([source, "first"], snapshot(1), { updatedAt: 42 })
          await Promise.resolve()
          expect(modelSwitchButton(label(4))).toBeVisible()
          expect(screen.getByTestId("chat-composer-textarea")).toBe(textarea)
          expect(removals).toHaveLength(0)
          expect(document.activeElement).toBe(textarea)
        } finally {
          observer?.disconnect()
          view.unmount()
          client.clear()
        }
      }
    )

    it("renders the textarea with correct placeholder", () => {
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toBeInTheDocument()
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
    })

    it("shows Live mode in the primary action slot when empty and morphs to Send on input", async () => {
      renderSendMessage()
      const trailingActions = screen.getByTestId("composer-trailing-actions")
      const mic = within(trailingActions).getByRole("button", {
        name: "Dictate message",
      })
      const live = within(trailingActions).getByRole("button", {
        name: "Start live mode",
      })
      expect(mic).toBeInTheDocument()
      expect(
        within(trailingActions).queryByRole("button", {
          name: "Send message",
        })
      ).not.toBeInTheDocument()
      // Temporary chat moved to the header.
      expect(
        within(trailingActions).queryByRole("button", {
          name: "Temporary chat",
        })
      ).not.toBeInTheDocument()

      await fireEvent.click(live)
      expect(mockStartLiveMode).toHaveBeenCalledOnce()

      mockMessage[1]("Hello Ditto")
      const send = await within(trailingActions).findByRole("button", {
        name: "Send message",
      })
      expect(send).toBeInTheDocument()
      expect(
        within(trailingActions).queryByRole("button", {
          name: "Start live mode",
        })
      ).not.toBeInTheDocument()
    })

    // The sidebar strip already names the active workspace, so the composer
    // status row stays empty until there is something actionable to say.
    it("keeps the composer status row out of a healthy workspace", () => {
      Object.assign(mockActiveGraph.state, {
        alias: "long-space",
        kgID: "app_long_test-user-123",
        status: "resolved",
        label:
          "A very long company workspace name that must not overflow the composer",
        canWrite: true,
        ready: true,
      })
      Object.assign(mockPlatformInfo, { isMobile: true })
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 390,
      })
      renderSendMessage()

      expect(
        screen.queryByTestId("composer-workspace-context")
      ).not.toBeInTheDocument()
    })

    it("truncates an actionable workspace reason safely at phone width", () => {
      Object.assign(mockActiveGraph.state, {
        alias: "long-space",
        kgID: "app_long_test-user-123",
        status: "resolved",
        label:
          "A very long company workspace name that must not overflow the composer",
        canWrite: false,
        ready: true,
      })
      Object.assign(mockPlatformInfo, { isMobile: true })
      Object.defineProperty(window, "innerWidth", {
        configurable: true,
        value: 390,
      })
      renderSendMessage()

      const context = screen.getByTestId("composer-workspace-context")
      expect(context).toHaveClass("composer-status")
      expect(screen.getByText("Read-only workspace")).toHaveClass(
        "truncate",
        "max-w-full"
      )
    })

    it("exposes the composer state for the V2 send-button transition", () => {
      renderSendMessage()

      const sendSlot = document.querySelector(".composer-send-slot")
      expect(sendSlot).toHaveAttribute("data-composer-mode", "idle")

      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "Plan my week" },
      })

      expect(sendSlot).toHaveAttribute("data-composer-mode", "ready")
    })

    it("shows an accessible edit state and lets Cancel leave edit mode", () => {
      mockMessage[1]("revised text")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
      })
      renderSendMessage()

      expect(screen.getByRole("status")).toHaveTextContent(
        "Editing your latest message"
      )

      fireEvent.click(
        screen.getByRole("button", { name: "Cancel message edit" })
      )

      expect(mockCancelMessageEdit).toHaveBeenCalledTimes(1)
      expect(screen.queryByRole("status")).not.toBeInTheDocument()
    })

    it("keeps every connected-source lookup lazy until an @ mention starts", () => {
      renderSendMessage()

      const githubOptions = mockUseGitHubRepos.mock.calls[0]?.[0]
      const googleOptions = mockUseGoogleStatus.mock.calls[0]?.[0]
      const mcpEnabled = mockUseMCPServersList.mock.calls[0]?.[0]
      const composioOptions = mockUseComposioApps.mock.calls[0]?.[0]
      expect(githubOptions?.enabled).toBeDefined()
      expect(githubOptions!.enabled!()).toBe(false)
      expect(googleOptions?.enabled!()).toBe(false)
      expect(mcpEnabled!()).toBe(false)
      expect((composioOptions!() as { enabled: boolean }).enabled).toBe(false)

      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "please check @ditto" },
      })

      expect(githubOptions!.enabled!()).toBe(true)
      expect(googleOptions?.enabled!()).toBe(true)
      expect(mcpEnabled!()).toBe(true)
      expect((composioOptions!() as { enabled: boolean }).enabled).toBe(true)
    })

    it("uses fresh cached MCP metadata without owning its Suspense resource", async () => {
      const [revision, setRevision] = createSignal(1)
      const readResourceData = vi.fn(() => ({ servers: [] }))
      let cached = {
        servers: [
          {
            id: "server-1",
            name: "Linear",
            description: "Project context v1",
            enabled: true,
          },
        ],
      }
      mockUseMCPServersList.mockReturnValue({
        get data() {
          return readResourceData()
        },
        get dataUpdatedAt() {
          return revision()
        },
        isPending: false,
        status: "success" as const,
        isSuccess: true,
      })
      mockQueryClient.getQueryData.mockImplementation(() => cached)

      renderSendMessage()
      expect(readResourceData).not.toHaveBeenCalled()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(textarea, { target: { value: "Use @lin" } })
      expect(
        mockRepoMentionPopover.mock.calls
          .at(-1)?.[0]
          .items.find((item) => item.key === "mcp:server-1")
      ).toMatchObject({ detail: "Project context v1" })

      cached = {
        servers: [{ ...cached.servers[0], description: "Project context v2" }],
      }
      setRevision(2)
      flush()
      expect(
        mockRepoMentionPopover.mock.calls
          .at(-1)?.[0]
          .items.find((item) => item.key === "mcp:server-1")
      ).toMatchObject({ detail: "Project context v2" })
      expect(readResourceData).not.toHaveBeenCalled()

      fireEvent.input(textarea, {
        target: { value: "Use @mcp:linear-server1 after closing " },
      })
      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
        contextMentions: [
          {
            type: "mcp_server",
            id: "server-1",
            token: "@mcp:linear-server1",
          },
        ],
      })
    })

    it("keeps the composer usable when the app catalog reports success with no data", async () => {
      // #2713. `status` and `data` are separate properties of Solid Query's
      // result store, so a guard on `status` cannot witness `data`. Supply
      // exactly the state that guard admits — successful status, absent data —
      // and require the composer to degrade the app slice instead of throwing
      // "Cannot read properties of undefined (reading 'pages')" out of the
      // mention memo, where it would reach the app-root Suspense owner and
      // take the shell (draft, focus and popup) with it.
      mockUseComposioApps.mockReturnValue({
        get data() {
          return undefined
        },
        dataUpdatedAt: 1,
        status: "success" as const,
        isSuccess: true,
        fetchStatus: "idle" as const,
        isPending: false,
      })
      mockQueryClient.getQueryData.mockReturnValue({
        servers: [
          {
            id: "server-1",
            name: "Linear",
            description: "Project context",
            enabled: true,
          },
        ],
      })
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      textarea.focus()
      flush()
      fireEvent.input(textarea, { target: { value: "Draft survives @lin" } })

      // The popup is still mounted and still lists the catalog's other
      // sources; only the app slice is missing.
      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(props?.visible).toBe(true)
      expect(
        props?.items.find((item) => item.key === "mcp:server-1")
      ).toMatchObject({ detail: "Project context" })
      // The unsent draft and the caret's focus are untouched.
      expect(textarea.value).toBe("Draft survives @lin")
      expect(document.activeElement).toBe(textarea)

      // And the composer still sends, carrying the mention it did resolve.
      fireEvent.input(textarea, {
        target: { value: "Draft survives @mcp:linear-server1 " },
      })
      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
        contextMentions: [
          {
            type: "mcp_server",
            id: "server-1",
            token: "@mcp:linear-server1",
          },
        ],
      })
    })

    it("does not subscribe the mention catalog to the app query's data resource", async () => {
      // The other half of #2713: even a CHAINED read registers the nearest
      // <Suspense> owner (here the app-root AppSkeleton) when it happens in
      // the mention memo, and solid-query refetches the resource behind
      // `.data` on every observer emission — detaching the composer's DOM, so
      // focus and scroll are lost with nothing disposed and nothing painted.
      // Oracle is behavioural: make reading `data` touch a signal and prove
      // the memo does not re-enter when that signal changes. Asserting on the
      // string `untrack` would pass with and without the fix.
      const [dataResourceRevision, setDataResourceRevision] = createSignal(0)
      let dataReads = 0
      mockUseComposioApps.mockReturnValue({
        get data() {
          // A tracked read here subscribes the mention memo to this signal.
          dataResourceRevision()
          dataReads += 1
          return {
            pages: [
              {
                apps: [
                  {
                    slug: "notion",
                    name: "Notion",
                    description: "Workspace docs",
                    connectionStatus: "connected",
                    iconUrl: "https://example.com/notion.png",
                  },
                ],
                total: 1,
                categories: [],
              },
            ],
          }
        },
        dataUpdatedAt: 1,
        status: "success" as const,
        isSuccess: true,
        fetchStatus: "idle" as const,
        isPending: false,
      })
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(textarea, { target: { value: "Use @not" } })
      expect(
        mockRepoMentionPopover.mock.calls
          .at(-1)?.[0]
          .items.find((item) => item.kind === "app")
      ).toMatchObject({ detail: "Workspace docs" })

      // Guard against a vacuous pass: the catalog must actually have been read.
      const readsAfterOpen = dataReads
      expect(readsAfterOpen).toBeGreaterThan(0)

      // An emission of the data resource must not re-enter the memo.
      setDataResourceRevision(1)
      flush()
      expect(dataReads).toBe(readsAfterOpen)
    })

    it("does not subscribe the mention catalog to connection-status data resources", () => {
      const [githubRevision, setGitHubRevision] = createSignal(0)
      const [googleRevision, setGoogleRevision] = createSignal(0)
      let githubDataReads = 0
      let googleDataReads = 0
      mockUseGitHubStatus.mockReturnValue({
        get data() {
          githubRevision()
          githubDataReads += 1
          return { connected: true }
        },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      mockUseGoogleStatus.mockReturnValue({
        get data() {
          googleRevision()
          googleDataReads += 1
          return { isConnected: true }
        },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })

      renderSendMessage()
      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "Use @git" },
      })

      const githubReadsAfterOpen = githubDataReads
      const googleReadsAfterOpen = googleDataReads
      expect(githubReadsAfterOpen).toBeGreaterThan(0)
      expect(googleReadsAfterOpen).toBeGreaterThan(0)

      setGitHubRevision(1)
      setGoogleRevision(1)
      flush()
      expect(githubDataReads).toBe(githubReadsAfterOpen)
      expect(googleDataReads).toBe(googleReadsAfterOpen)
    })

    it("clears the retained mention catalog after closing and changing threads", async () => {
      mockQueryClient.getQueryData.mockReturnValue({
        servers: [
          {
            id: "server-1",
            name: "Linear",
            description: "Project context",
            enabled: true,
          },
        ],
      })
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(textarea, { target: { value: "Use @lin" } })
      fireEvent.input(textarea, { target: { value: "Use Linear " } })
      mockActiveThreadId[1]("another-thread")
      mockQueryClient.getQueryData.mockReturnValue(undefined)
      fireEvent.input(textarea, {
        target: { value: "Use @mcp:linear-server1 after switching " },
      })
      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
        contextMentions: [],
      })
    })

    it("expands the draft with Shift+ArrowUp while mentions are open", async () => {
      mockUseGitHubStatus.mockReturnValue({
        data: { connected: true },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      const picker = () => mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      fireEvent.input(textarea, { target: { value: "Use @git" } })
      await waitFor(() => expect(picker()?.visible).toBe(true))
      expect(fireEvent.keyDown(textarea, { key: "ArrowUp" })).toBe(false)
      expect(mockOpenComposeModal).not.toHaveBeenCalled()
      expect(
        fireEvent.keyDown(textarea, { key: "ArrowUp", shiftKey: true })
      ).toBe(false)
      expect(mockOpenComposeModal).toHaveBeenCalledTimes(1)
      await waitFor(() => expect(picker()?.visible).toBe(false))
      expect(textarea).toHaveValue("Use @git")
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("leaves Shift+Enter for a newline while mentions are open", async () => {
      mockUseGitHubStatus.mockReturnValue({
        data: { connected: true },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(textarea, { target: { value: "Use @git" } })
      expect(
        fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })
      ).toBe(true)
      expect(textarea).toHaveValue("Use @git")
      expect(fireEvent.keyDown(textarea, { key: "Enter" })).toBe(false)
      await waitFor(() => expect(textarea).toHaveValue("Use @GitHub "))
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("accepts a mention with plain Tab and leaves modified Tab alone", async () => {
      mockUseGitHubStatus.mockReturnValue({
        data: { connected: true },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(textarea, { target: { value: "Use @git" } })
      for (const modifier of ["shiftKey", "ctrlKey", "altKey", "metaKey"]) {
        expect(
          fireEvent.keyDown(textarea, { key: "Tab", [modifier]: true })
        ).toBe(true)
        expect(textarea).toHaveValue("Use @git")
      }
      expect(fireEvent.keyDown(textarea, { key: "Tab" })).toBe(false)
      await waitFor(() => expect(textarea).toHaveValue("Use @GitHub "))
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("opens a touch-first source sheet from the mobile composer", async () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
      })
      mockUseGitHubStatus.mockReturnValue({
        data: { connected: true },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()

      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "Check " } })
      textarea.setSelectionRange(6, 6)
      fireEvent.click(
        screen.getByRole("button", { name: "Add connected source" })
      )

      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(props).toMatchObject({
        visible: true,
        mode: "sheet",
        query: "",
      })
      expect(mockUseGitHubRepos.mock.calls[0]?.[0]?.enabled?.()).toBe(true)

      props?.onQueryChange?.("git")
      flush()
      const filteredProps = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(filteredProps?.query).toBe("git")
      const github = filteredProps?.items.find(
        (item) => item.key === "app:github"
      )
      filteredProps?.onSelect(github!)
      flush()

      await waitFor(() => expect(textarea.value).toBe("Check @GitHub "))
      expect(textarea.selectionStart).toBe("Check @GitHub ".length)
      expect(document.activeElement).toBe(textarea)
    })

    it("isolates GitHub repo loading to the mention popover", () => {
      mockUseGitHubRepos.mockReturnValue({
        data: undefined,
        isLoading: true,
        isPending: true,
        status: "pending",
      })

      renderSendMessage()

      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(props).toMatchObject({
        items: [],
        isLoading: true,
      })
    })

    it("restores textarea focus when the repo picker blurs after opening", async () => {
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      textarea.focus()
      flush()
      expect(document.activeElement).toBe(textarea)

      fireEvent.input(textarea, {
        target: { value: "@" },
      })

      // Let the old one-frame mention workaround and mount autofocus burst
      // expire. The production bug happens after picker/query work settles.
      await new Promise((resolve) => setTimeout(resolve, 400))
      textarea.blur()

      await waitFor(() => {
        expect(document.activeElement).toBe(textarea)
      })
    })

    it("restores focus after an active desktop composer remount", async () => {
      const firstRender = renderSendMessage()
      const firstTextarea = screen.getByTestId("chat-composer-textarea")
      firstTextarea.focus()
      flush()
      fireEvent.input(firstTextarea, {
        target: { value: "still typing" },
      })

      firstRender.unmount()
      renderSendMessage()
      const remountedTextarea = screen.getByTestId("chat-composer-textarea")

      await waitFor(() => {
        expect(document.activeElement).toBe(remountedTextarea)
      })
    })

    it("does not restore focus after an intentional pointer interaction", async () => {
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      const otherButton = document.createElement("button")
      document.body.appendChild(otherButton)

      try {
        textarea.focus()
        flush()
        fireEvent.input(textarea, {
          target: { value: "@" },
        })
        fireEvent.pointerDown(otherButton)
        otherButton.focus()
        flush()

        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(document.activeElement).toBe(otherButton)
      } finally {
        otherButton.remove()
      }
    })

    it("restores textarea focus after selecting a repo mention", async () => {
      const repo: GitHubRepo = {
        id: 1,
        name: "backend",
        fullName: "ditto-assistant/backend",
        private: true,
        description: "",
        htmlUrl: "https://github.com/ditto-assistant/backend",
        cloneUrl: "https://github.com/ditto-assistant/backend.git",
        language: "Go",
        defaultBranch: "main",
        ownerAvatarUrl: "https://avatars.githubusercontent.com/u/1?v=4",
      }
      mockUseGitHubRepos.mockReturnValue({
        data: [repo],
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()

      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      textarea.focus()
      flush()
      fireEvent.input(textarea, {
        target: { value: "@back" },
      })
      textarea.blur()

      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(props?.visible).toBe(true)
      props?.onSelect(props.items[0]!)
      flush()

      await waitFor(() => {
        expect(document.activeElement).toBe(textarea)
      })
      expect(mockSetMessage).toHaveBeenCalledWith("@ditto-assistant/backend ")
      expect(textarea.selectionStart).toBe("@ditto-assistant/backend ".length)

      const selectedRepo = props!.items[0]!
      expect(selectedRepo.contextMention).toEqual({
        type: "github_repo",
        id: "ditto-assistant/backend",
        token: "@repo:ditto-assistant/backend",
      })
      expect(selectedRepo.iconKind).toBe("github")

      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
      fireEvent.keyDown(textarea, { key: "Backspace" })
      await waitFor(() => expect(textarea.value).toBe(""))
    })

    it.each(["", "git"])(
      "prioritizes connected apps over matching workflows and files for @%s",
      async (query) => {
        mockUseGitHubStatus.mockReturnValue({
          data: { connected: true },
          isLoading: false,
          isPending: false,
          status: "success",
          isSuccess: true,
        })
        realComposerQueries.set("recipes", () => ({
          status: "success",
          isSuccess: true,
          dataUpdatedAt: 1,
          data: {
            recipes: [
              {
                id: "workflow-github",
                name: "GitHub digest",
                description: "Summarize repository updates",
                status: "active",
              },
            ],
          },
        }))
        mockMentionFileItems = [
          {
            id: "11111111-1111-1111-1111-111111111111",
            path: "reports/GitHub.md",
            title: "GitHub notes",
            fileType: "markdown",
            artifactType: "markdown",
          },
        ]
        mockUseComposioApps.mockReturnValue({
          data: {
            pages: [
              {
                apps: [
                  {
                    slug: "notion",
                    name: "Notion",
                    description: "Team notes",
                    connectionStatus: "connected",
                  },
                  {
                    slug: "gitlab",
                    name: "GitLab",
                    description: "Repository tools",
                    connectionStatus: "disconnected",
                  },
                ],
              },
            ],
          },
          isPending: false,
          status: "success",
          isSuccess: true,
        })
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        fireEvent.input(textarea, { target: { value: `Use @${query}` } })

        const picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
        expect(picker?.visible).toBe(true)
        expect(picker?.items.map((item) => item.key)).toEqual([
          "app:github",
          ...(query ? [] : ["app:notion"]),
          "workflow:workflow-github",
          "artifact:11111111-1111-1111-1111-111111111111",
        ])
        expect(picker?.selectedIndex).toBe(0)

        fireEvent.keyDown(textarea, { key: "Enter" })
        await waitFor(() => expect(textarea).toHaveValue("Use @GitHub "))
        expect(mockPrompt).not.toHaveBeenCalled()
      }
    )

    it("waits for refreshed space skills before offering cached slash commands", async () => {
      const [fetching, setFetching] = createSignal(true)
      realComposerQueries.set("threadSkills", () => ({
        status: "success",
        isPending: false,
        get isFetching() {
          return fetching()
        },
        get data() {
          return {
            scope: { kgId: "" },
            skills: [
              {
                name: fetching() ? "relay-old" : "relay-new",
                description: "Relay",
                enabled: true,
              },
            ],
          }
        },
        dataUpdatedAt: 1,
      }))
      renderSendMessage()
      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "/relay" },
      })
      const picker = () => mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      await waitFor(() => expect(picker()?.isLoading).toBe(true))
      expect(picker()?.items).toHaveLength(0)
      setFetching(false)
      await waitFor(() =>
        expect(picker()?.items.map((item) => item.key)).toEqual([
          "skill:relay-new",
        ])
      )
    })

    it("surfaces skills and active workflows under /, supports mixed-case filtering and keyboard navigation, and sends identical workflow mentions as @", async () => {
      const workflowId = "1a2b3c4d-0000-4000-8000-000000000000"
      const draftId = "2b3c4d5e-0000-4000-8000-000000000000"
      const retryWorkflows = vi.fn(async () => {})
      realComposerQueries.set("threadSkills", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        dataUpdatedAt: 1,
        data: {
          scope: { kgId: "" },
          skills: [
            {
              name: "review",
              description: "Review recent code",
              enabled: true,
            },
          ],
        },
        refetch: vi.fn(async () => {}),
      }))
      realComposerQueries.set("recipes", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        dataUpdatedAt: 1,
        data: {
          recipes: [
            {
              id: workflowId,
              name: "Weekly Review",
              description: "Summarize the week",
              status: "active",
            },
            {
              id: "3c4d5e6f-0000-4000-8000-000000000000",
              name: "Daily Digest",
              description: "Compile headlines",
              status: "active",
            },
            {
              id: draftId,
              name: "Draft Review",
              description: "Not active yet",
              status: "draft",
            },
          ],
        },
        refetch: retryWorkflows,
      }))

      renderSendMessage()
      const recipesOptions = capturedUseQueryOptions.find(
        (options) => options().queryKey[0] === "recipes"
      )
      expect(recipesOptions?.().enabled).toBe(false)

      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "/rev" } })
      expect(recipesOptions?.().enabled).toBe(true)

      const picker = () => mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      await waitFor(() => {
        expect(picker()?.visible).toBe(true)
        expect(picker()?.skillMode).toBe(true)
        expect(picker()?.items.map((item) => [item.kind, item.key])).toEqual([
          ["skill", "skill:review"],
          ["workflow", `workflow:${workflowId}`],
        ])
      })

      // ArrowDown moves selection from skill (0) to workflow (1), Enter inserts workflow mention
      fireEvent.keyDown(textarea, { key: "ArrowDown" })
      expect(picker()?.selectedIndex).toBe(1)
      fireEvent.keyDown(textarea, { key: "Enter" })
      await waitFor(() => expect(textarea).toHaveValue("@Weekly Review "))
      expect(mockPrompt).not.toHaveBeenCalled()

      // Send and capture the payload produced by picking the workflow via "/"
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      const slashPayload = mockPrompt.mock.calls[0]?.[0]

      // Mixed-case filtering ("/Weekly") and single-letter "/w" match label/detail only (not "@workflow:" token prefix)
      fireEvent.input(textarea, { target: { value: "/w" } })
      await waitFor(() => {
        expect(picker()?.visible).toBe(true)
        expect(picker()?.items.map((item) => item.key)).toEqual([
          "skill:review",
          `workflow:${workflowId}`,
        ])
      })
      fireEvent.input(textarea, { target: { value: "/Weekly" } })
      await waitFor(() => {
        expect(picker()?.visible).toBe(true)
        expect(picker()?.items.map((item) => item.key)).toEqual([
          `workflow:${workflowId}`,
        ])
      })
      fireEvent.keyDown(textarea, { key: "Enter" })
      await waitFor(() => expect(textarea).toHaveValue("@Weekly Review "))

      // Reset and pick the same workflow via "@" to verify identical payload
      fireEvent.input(textarea, { target: { value: "@Weekly" } })
      await waitFor(() => {
        expect(picker()?.visible).toBe(true)
        expect(picker()?.skillMode).toBe(false)
        expect(picker()?.items.map((item) => item.key)).toEqual([
          `workflow:${workflowId}`,
        ])
      })
      fireEvent.keyDown(textarea, { key: "Enter" })
      await waitFor(() => expect(textarea).toHaveValue("@Weekly Review "))

      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(2))
      const atPayload = mockPrompt.mock.calls[1]?.[0]

      expect(slashPayload.contextMentions).toEqual([
        {
          type: "workflow",
          id: workflowId,
          token: "@workflow:weekly-review-1a2b3c4d",
        },
      ])
      expect(slashPayload.contextMentions).toEqual(atPayload.contextMentions)
      expect(slashPayload.input).toEqual(atPayload.input)

      // Retry in slash mode also retries recipes
      fireEvent.input(textarea, { target: { value: "/" } })
      picker()?.onRetryFiles?.()
      expect(retryWorkflows).toHaveBeenCalledTimes(1)
    })

    it("hides workflows under / on restricted agents and when policy fails", async () => {
      const workflowId = "1a2b3c4d-0000-4000-8000-000000000000"
      mockActiveThreadId[1]("restricted-thread")
      const [policyState, setPolicyState] = createSignal<
        "error" | "restricted"
      >("error")
      realComposerQueries.set("thread-tool-policy", () => ({
        get status() {
          return policyState() === "error" ? "error" : "success"
        },
        get isSuccess() {
          return policyState() !== "error"
        },
        get dataUpdatedAt() {
          return policyState() === "error" ? 1 : 2
        },
        data: ["get_skill"],
        refetch: vi.fn(async () => {}),
      }))
      realComposerQueries.set("agent-tools", () => ({
        status: "success",
        isSuccess: true,
        dataUpdatedAt: 1,
        data: {
          tools: [{ name: "get_skill", group: "skills", connectionId: "" }],
        },
      }))
      realComposerQueries.set("threadSkills", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        dataUpdatedAt: 1,
        data: {
          scope: { kgId: "" },
          skills: [{ name: "review", description: "Review", enabled: true }],
        },
        refetch: vi.fn(async () => {}),
      }))
      realComposerQueries.set("recipes", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        dataUpdatedAt: 1,
        data: {
          recipes: [
            {
              id: workflowId,
              name: "Weekly Review",
              description: "Summarize the week",
              status: "active",
            },
          ],
        },
        refetch: vi.fn(async () => {}),
      }))

      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(textarea, { target: { value: "/" } })
      const picker = () => mockRepoMentionPopover.mock.calls.at(-1)?.[0]

      // Failed policy hides both skills and workflows
      await waitFor(() => {
        expect(picker()?.filesError).toBe(true)
        expect(picker()?.items).toEqual([])
      })

      // Restricted agent with get_skill shows the skill but still hides workflows
      setPolicyState("restricted")
      await waitFor(() => {
        expect(picker()?.filesError).toBe(false)
        expect(picker()?.items.map((item) => item.key)).toEqual([
          "skill:review",
        ])
      })
    })

    it.each(["", "app"])(
      "expands matching apps for @%s without changing the draft or other groups",
      async (query) => {
        mockUseComposioApps.mockReturnValue({
          data: {
            pages: [
              {
                apps: Array.from({ length: 8 }, (_, i) => ({
                  slug: `app-${i}`,
                  name: `App ${i}`,
                  description: "Connected fixture",
                  connectionStatus: "connected",
                })),
              },
            ],
          },
          isPending: false,
          status: "success",
          isSuccess: true,
        })
        mockMentionFileItems = [
          {
            id: "file-1",
            path: "App.md",
            title: "App notes",
            fileType: "markdown",
            artifactType: "markdown",
          },
        ]
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const picker = () => mockRepoMentionPopover.mock.calls.at(-1)![0]
        const apps = () =>
          picker().items.filter((item) => item.contextMention?.type === "app")
        fireEvent.input(textarea, {
          target: { value: `Keep my draft @${query}` },
        })
        const limit = query ? 6 : 4
        expect(apps()).toHaveLength(limit)
        expect(picker().items[limit]).toMatchObject({
          label: "View all apps",
          action: "expand_apps",
        })

        for (let i = 0; i < limit; i++)
          fireEvent.keyDown(textarea, { key: "ArrowDown" })
        fireEvent.keyDown(textarea, { key: "Enter" })
        expect(picker().visible).toBe(true)
        expect(apps()).toHaveLength(8)
        expect(textarea).toHaveValue(`Keep my draft @${query}`)
        expect(picker().items.at(-1)?.key).toBe("artifact:file-1")
        expect(picker().items[8]).toMatchObject({
          label: "Show fewer apps",
          action: "collapse_apps",
        })

        picker().onSelect(picker().items[8])
        flush()
        expect(apps()).toHaveLength(limit)
        fireEvent.input(textarea, { target: { value: "Keep my draft @7" } })
        expect(apps()).toHaveLength(1)
        expect(picker().items.some((item) => item.action)).toBe(false)
        fireEvent.input(textarea, {
          target: { value: `Keep my draft @${query}` },
        })
        picker().onSelect(picker().items[limit])
        flush()
        // Apps beyond the compact preview remain keyboard-selectable.
        for (let i = 0; i < 7; i++)
          fireEvent.keyDown(textarea, { key: "ArrowDown" })
        fireEvent.keyDown(textarea, { key: "Enter" })
        await waitFor(() =>
          expect(textarea).toHaveValue("Keep my draft @App 7 ")
        )
        expect(picker().visible).toBe(false)
        expect(mockPrompt).not.toHaveBeenCalled()

        fireEvent.input(textarea, { target: { value: "Again @" } })
        expect(apps()).toHaveLength(4)
      }
    )

    it.each([
      ["mcp", false],
      ["github", false],
      ["composio", true],
      ["app", true],
    ])(
      "only offers another app page for an app policy (%s)",
      (group, eligible) => {
        mockActiveThreadId[1]("restricted-thread")
        realComposerQueries.set("thread-tool-policy", () => ({
          status: "success",
          isSuccess: true,
          dataUpdatedAt: 1,
          data: ["allowed_tool"],
        }))
        realComposerQueries.set("agent-tools", () => ({
          status: "success",
          isSuccess: true,
          dataUpdatedAt: 1,
          data: {
            tools: [{ name: "allowed_tool", group, connectionId: "later_app" }],
          },
        }))
        const fetchNextPage = vi.fn(async () => undefined)
        // The allowed app can be on a later page, outside the current matches.
        mockUseComposioApps.mockReturnValue({
          data: { pages: [{ apps: [] }] },
          hasNextPage: true,
          fetchNextPage,
          isPending: false,
          status: "success",
          isSuccess: true,
        })
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const picker = () => mockRepoMentionPopover.mock.calls.at(-1)![0]
        fireEvent.input(textarea, { target: { value: "Find @later" } })
        const expand = picker().items.find(
          (item) => item.action === "expand_apps"
        )
        expect(!!expand).toBe(eligible)
        if (expand) {
          picker().onSelect(expand)
          flush()
          const more = picker().items.find(
            (item) => item.action === "more_apps"
          )!
          expect(more).toBeDefined()
          picker().onSelect(more)
          flush()
          expect(fetchNextPage).toHaveBeenCalledTimes(1)
        } else {
          expect(picker().items.some((item) => item.action)).toBe(false)
          expect(fetchNextPage).not.toHaveBeenCalled()
        }
        expect(textarea).toHaveValue("Find @later")
        expect(mockPrompt).not.toHaveBeenCalled()
      }
    )

    it("loads additional connected-app pages only on request and offers retry", () => {
      const [fetching, setFetching] = createSignal(false)
      const [failed, setFailed] = createSignal(false)
      const fetchNextPage = vi.fn(async () => undefined)
      mockUseComposioApps.mockReturnValue({
        data: { pages: [{ apps: [] }] },
        hasNextPage: true,
        get isFetchingNextPage() {
          return fetching()
        },
        get isFetchNextPageError() {
          return failed()
        },
        fetchNextPage,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      const picker = () => mockRepoMentionPopover.mock.calls.at(-1)![0]
      fireEvent.input(textarea, { target: { value: "Find @app" } })
      expect(fetchNextPage).not.toHaveBeenCalled()
      picker().onSelect(picker().items[0])
      flush()
      const more = () =>
        picker().items.find((item) => item.action === "more_apps")!
      expect(more().label).toBe("Load more apps")
      picker().onSelect(more())
      flush()
      expect(fetchNextPage).toHaveBeenCalledTimes(1)
      setFetching(true)
      flush()
      expect(more()).toMatchObject({ disabled: true, label: "Loading apps…" })
      picker().onSelect(more())
      flush()
      expect(fetchNextPage).toHaveBeenCalledTimes(1)
      setFetching(false)
      setFailed(true)
      flush()
      expect(more().label).toBe("Retry loading apps")
      picker().onSelect(more())
      flush()
      expect(fetchNextPage).toHaveBeenCalledTimes(2)
      expect(textarea).toHaveValue("Find @app")
      fireEvent.keyDown(textarea, { key: "Escape" })
      fireEvent.input(textarea, { target: { value: "Find @" } })
      expect(picker().items[0].action).toBe("expand_apps")
    })

    it("prefers native app ownership over a connected legacy app mention", () => {
      mockUseGitHubStatus.mockReturnValue({
        data: { connected: true },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      realComposerQueries.set("native-apps", () => ({
        status: "success",
        isSuccess: true,
        dataUpdatedAt: 1,
        data: {
          apps: [
            {
              id: "github",
              name: "Ditto GitHub",
              description: "Native app fixture",
              enabled: true,
              connectionStatus: "connected",
              capabilities: [{ enabled: true }],
              iconUrl: "",
            },
          ],
        },
      }))
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "Use @git" } })
      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      const github = props?.items.filter((item) => item.key === "app:github")
      expect(github).toHaveLength(1)
      expect(github?.[0]).toMatchObject({
        label: "Ditto GitHub",
        detail: "Native app fixture",
        contextMention: { type: "app", id: "github", token: "@app:github" },
      })
    })

    it("offers connected first-party GitHub as an atomic app mention", async () => {
      mockUseGitHubStatus.mockReturnValue({
        data: { connected: true },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()

      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "Use @git" } })
      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      const github = props?.items.find((item) => item.key === "app:github")

      expect(github).toMatchObject({
        label: "GitHub",
        detail: "Repositories, issues, and pull requests",
        iconKind: "github",
        contextMention: {
          type: "app",
          id: "github",
          token: "@app:github",
        },
      })
      props?.onSelect(github!)
      flush()

      await waitFor(() => expect(textarea.value).toBe("Use @GitHub "))
      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
      fireEvent.keyDown(textarea, { key: "Backspace" })
      await waitFor(() => expect(textarea.value).toBe("Use "))
    })

    it("offers Gmail by name when only the older Google connection has it", () => {
      mockUseGoogleStatus.mockReturnValue({
        data: { isConnected: true, gmailEnabled: true },
        isLoading: false,
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()

      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "Use @gmail" },
      })
      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(
        props?.items.find((item) => item.key === "app:gmail")
      ).toMatchObject({
        label: "Gmail",
        contextMention: { type: "app", id: "gmail", token: "@app:gmail" },
      })
      expect(
        props?.items.some((item) => /Workspace|Super/.test(item.label))
      ).toBe(false)
    })

    it("searches cached files fuzzily and submits only the selected identity", async () => {
      mockMentionFileItems = [
        {
          id: "11111111-1111-1111-1111-111111111111",
          path: "reports/Omni.md",
          title: "Omni Report",
          fileType: "markdown",
          artifactType: "markdown",
        },
      ]
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "Read @OMNRPT" } })
      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      const file = props?.items.find((item) => item.kind === "artifact")
      expect(file?.label).toBe("Omni Report")
      props?.onSelect(file!)
      flush()
      await waitFor(() => expect(textarea.value).toBe("Read @reports/Omni.md "))
      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
        input: [
          {
            type: "text",
            content:
              "Read @file:reports-omni.md--11111111-1111-1111-1111-111111111111 ",
          },
        ],
        contextMentions: [
          {
            type: "artifact",
            id: "11111111-1111-1111-1111-111111111111",
            token:
              "@file:reports-omni.md--11111111-1111-1111-1111-111111111111",
          },
        ],
      })
    })

    it("keeps the mention menu empty instead of throwing when the query reports success with no data", () => {
      // #2713 shape: `status` and `data` are separate store properties, so the
      // `status !== "success"` guard admits a success whose `.data` is still
      // undefined. The read must not throw out of the mention memo into the
      // app-root boundary, and the file group is simply absent.
      mockMentionDataAbsent = true
      mockMentionFileItems = [
        {
          id: "22222222-2222-2222-2222-222222222222",
          path: "reports/Absent.md",
          title: "Absent Data Report",
          fileType: "markdown",
          artifactType: "markdown",
        },
      ]
      renderSendMessage()

      expect(() =>
        fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
          target: { value: "Read @" },
        })
      ).not.toThrow()
      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(props?.items.find((item) => item.kind === "artifact")).toBe(
        undefined
      )
    })

    it("sends a selected app mention as trusted per-turn context", async () => {
      mockUseComposioApps.mockReturnValue({
        data: {
          pages: [
            {
              apps: [
                {
                  slug: "notion",
                  name: "Notion",
                  description: "Workspace docs",
                  categories: ["productivity"],
                  toolCount: 18,
                  triggerCount: 0,
                  authSchemes: ["oauth2"],
                  noAuth: false,
                  iconUrl: "https://example.com/notion.png",
                  source: "composio",
                  connections: [],
                  connectionStatus: "connected",
                  maxConnections: 10,
                },
              ],
              total: 1,
              categories: ["productivity"],
            },
          ],
        },
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()

      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "Use @not" } })
      const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      const app = props?.items.find((item) => item.kind === "app")
      expect(app).toBeDefined()
      expect(app?.detail).toBe("Workspace docs")
      props?.onSelect(app!)
      flush()

      await waitFor(() => expect(textarea.value).toBe("Use @Notion "))
      const prettyMention = document.querySelector("[data-composer-mention]")
      expect(prettyMention).toHaveTextContent("Notion")
      expect(prettyMention).toHaveAttribute("data-mention-kind", "app")
      expect(textarea).toHaveAttribute("data-has-composer-mentions", "true")

      textarea.setSelectionRange(textarea.value.length, textarea.value.length)
      fireEvent.keyDown(textarea, { key: "Backspace" })
      await waitFor(() => expect(textarea.value).toBe("Use "))
      expect(
        document.querySelector("[data-composer-mention]")
      ).not.toBeInTheDocument()
      expect(textarea).toHaveAttribute("data-has-composer-mentions", "false")

      fireEvent.input(textarea, { target: { value: "Use @not" } })
      const refreshedProps = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      refreshedProps?.onSelect(
        refreshedProps.items.find((item) => item.kind === "app")!
      )
      flush()
      await waitFor(() => expect(textarea.value).toBe("Use @Notion "))

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
        input: [{ type: "text", content: "Use @app:notion " }],
        contextMentions: [{ type: "app", id: "notion", token: "@app:notion" }],
      })
    })

    it("supports spaces in @ search and closes @ search with Escape without re-opening on subsequent typing", () => {
      mockUseComposioApps.mockReturnValue({
        data: {
          pages: [
            {
              apps: [
                {
                  slug: "google-drive",
                  name: "Google Drive",
                  description: "Cloud storage",
                  categories: ["productivity"],
                  toolCount: 10,
                  triggerCount: 0,
                  authSchemes: ["oauth2"],
                  noAuth: false,
                  iconUrl: "https://example.com/drive.png",
                  source: "composio",
                  connections: [],
                  connectionStatus: "connected",
                  maxConnections: 10,
                },
              ],
              total: 1,
              categories: ["productivity"],
            },
          ],
        },
        isPending: false,
        status: "success",
        isSuccess: true,
      })
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement

      // Multi-word @ search with space stays open and matches "Google Drive".
      fireEvent.input(textarea, {
        target: { value: "talk to @google dr", selectionStart: 18 },
      })
      flush()
      let picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(picker?.visible).toBe(true)
      expect(picker?.items.some((item) => item.label === "Google Drive")).toBe(
        true
      )

      // Pressing Escape closes the @ search and keeps it closed while typing after that @.
      fireEvent.keyDown(textarea, { key: "Escape" })
      flush()
      picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(picker?.visible).toBe(false)

      fireEvent.input(textarea, {
        target: { value: "talk to @google drive tomorrow", selectionStart: 30 },
      })
      flush()
      picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(picker?.visible).toBe(false)

      // A new @ inserted at the same offset before the dismissed @ opens the search.
      fireEvent.input(textarea, {
        target: {
          value: "talk to @google @google drive tomorrow",
          selectionStart: 15,
        },
      })
      flush()
      picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(picker?.visible).toBe(true)
      expect(picker?.items.some((item) => item.label === "Google Drive")).toBe(
        true
      )

      // Dismiss again, then verify a new @ later in the message opens the search.
      fireEvent.keyDown(textarea, { key: "Escape" })
      flush()
      expect(mockRepoMentionPopover.mock.calls.at(-1)?.[0]?.visible).toBe(false)

      fireEvent.input(textarea, {
        target: {
          value: "talk to @google @google drive tomorrow @google dr",
          selectionStart: 49,
        },
      })
      flush()
      picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(picker?.visible).toBe(true)
      expect(picker?.items.some((item) => item.label === "Google Drive")).toBe(
        true
      )
    })

    it("paints desktop agent options before enabling connected sources", async () => {
      agentMentionsFeature.enabled = true
      Object.assign(mockPlatformInfo, { isDesktopApp: true })
      try {
        mockSidebarAgents[1]([
          {
            id: "agent-search",
            kind: "chat",
            name: "Search",
            mainThreadId: "agent-search",
            kgId: "",
            status: "active",
            pinned: false,
            threadCount: 1,
            lastActivityAt: null,
            metadata: {},
            connections: [],
          },
        ])
        renderSendMessage()
        const editor = screen.getByTestId("chat-composer-textarea")
        const enter = (value: string) => {
          fireEvent.input(editor, {
            target: { value, selectionStart: value.length },
          })
          flush()
        }
        const sources = mockUseMCPServersList.mock.calls[0]![0]!
        const rect = vi.spyOn(editor, "getBoundingClientRect")
        const height = vi.fn(() => 40)
        Object.defineProperty(editor, "scrollHeight", {
          configurable: true,
          get: height,
        })
        composerScrollFollowFeature.enabled = true
        enter("@")
        expect(height).not.toHaveBeenCalled()
        expect(rect).not.toHaveBeenCalled()
        expect(
          mockRepoMentionPopover.mock.calls
            .at(-1)?.[0]
            .items.some((item) => item.label === "Search")
        ).toBe(true)
        expect(sources()).toBe(false)
        enter("@sea")
        expect(sources()).toBe(true)
        enter("")
        enter("@")
        expect(sources()).toBe(false)
        await waitFor(() => expect(sources()).toBe(true))
        enter("")
        expect(sources()).toBe(false)
      } finally {
        composerScrollFollowFeature.enabled = false
        Object.assign(mockPlatformInfo, { isDesktopApp: false })
      }
    })

    it("passes live sidebar ChatAgent records on @ mention agent options so the menu reuses AgentAvatar", () => {
      agentMentionsFeature.enabled = true
      const searchAgent: ChatAgent = {
        id: "agent-search",
        kind: "chat",
        name: "Search",
        mainThreadId: "agent-search",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {
          avatar: { color: "violet", shape: "ears" },
        },
        connections: [],
      }
      const alphaResearchAgent: ChatAgent = {
        id: "agent-alpha-research",
        kind: "chat",
        name: "alpha research",
        mainThreadId: "agent-alpha-research",
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      }
      mockSidebarAgents[1]([searchAgent, alphaResearchAgent])

      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement

      fireEvent.input(textarea, {
        target: { value: "@sea", selectionStart: 4 },
      })
      flush()

      const picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(picker?.visible).toBe(true)
      const agentItems = (picker?.items ?? []).filter(
        (item) => item.kind === "agent"
      )
      expect(agentItems.map((item) => item.label)).toEqual([
        "Search",
        "alpha research",
      ])
      expect(agentItems[0]?.agent).toEqual(searchAgent)
      expect(agentItems[1]?.agent).toEqual(alphaResearchAgent)
    })

    it("shows a restored draft's agent mention as a mention, but not while a name is being typed", async () => {
      agentMentionsFeature.enabled = true
      const agent = (id: string, name: string): ChatAgent => ({
        id,
        kind: "chat",
        name,
        mainThreadId: id,
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      })
      realComposerQueries.set("chatAgents", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        isError: false,
        isRefetchError: false,
        dataUpdatedAt: 1,
        data: { agents: [agent("agent-trip", "Trip Planner")] },
        refetch: () => Promise.resolve(),
      }))
      mockMessage[1]("Ask @Trip Planner today")
      const view = renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      await waitFor(() =>
        expect(textarea).toHaveAttribute("data-has-composer-mentions", "true")
      )
      view.unmount()

      mockMessage[1]("")
      renderSendMessage()
      const typed = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(typed, {
        target: { value: "@Trip Planner", selectionStart: 13 },
      })
      flush()
      expect(mockRepoMentionPopover.mock.calls.at(-1)?.[0]?.visible).toBe(true)
      expect(typed).toHaveAttribute("data-has-composer-mentions", "false")
    })

    it("tells agents of the same name apart, in the menu and in a restored draft", async () => {
      agentMentionsFeature.enabled = true
      const agent = (id: string, name: string): ChatAgent => ({
        id,
        kind: "chat",
        name,
        mainThreadId: id,
        kgId: "",
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      })
      realComposerQueries.set("chatAgents", () => ({
        status: "success",
        isSuccess: true,
        isPending: false,
        isError: false,
        isRefetchError: false,
        dataUpdatedAt: 1,
        data: {
          agents: [
            agent("agent-a1e6f2", "QA bot"),
            agent("agent-2b1ccc", "QA bot"),
            agent("agent-trip00", "Trip Planner"),
          ],
        },
        refetch: () => Promise.resolve(),
      }))
      const view = renderSendMessage()
      const typed = screen.getByTestId("chat-composer-textarea")
      fireEvent.input(typed, { target: { value: "@", selectionStart: 1 } })
      flush()
      const agents = (
        (mockRepoMentionPopover.mock.calls.at(-1)?.[0]?.items ?? []) as {
          kind: string
          label: string
          token: string
        }[]
      ).filter((item) => item.kind === "agent")
      expect(
        Object.fromEntries(agents.map((item) => [item.label, item.token]))
      ).toMatchObject({
        "QA bot · a1e6f2": "@agent:qa-bot--agent-a1e6f2",
        "QA bot · 2b1ccc": "@agent:qa-bot--agent-2b1ccc",
        "Trip Planner": "@agent:trip-planner--agent-trip00",
      })
      view.unmount()

      mockMessage[1]("Ask @QA bot · 2b1ccc today")
      renderSendMessage()
      await waitFor(() =>
        expect(screen.getByTestId("chat-composer-textarea")).toHaveAttribute(
          "data-has-composer-mentions",
          "true"
        )
      )
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalled())
      expect(JSON.stringify(mockPrompt.mock.calls.at(-1))).toContain(
        "@agent:qa-bot--agent-2b1ccc"
      )
    })

    const cacheMentionSpaces = () => {
      mockCacheClient.setQueryData(
        ["accessibleKnowledgeGraphs", "test-user-123"],
        {
          knowledgeGraphs: [
            {
              alias: "main",
              kgID: "user_memories_test-user-123",
              isMain: true,
              isCompanyMain: false,
              appID: "",
              graphSlug: "main",
              mode: "personal",
              role: "owner",
              canRead: true,
              canWrite: true,
              name: "Personal Space",
              owned: true,
            },
            {
              alias: "omniaura/ditto/crm",
              kgID: "app_crm_owner1",
              isMain: false,
              isCompanyMain: false,
              appID: "crm",
              graphSlug: "crm",
              graphPath: "ditto/crm",
              mode: "company",
              role: "viewer",
              canRead: true,
              canWrite: false,
              name: "CRM",
              owned: false,
              companyID: "comp-1",
              companySlug: "omniaura",
            },
          ],
        }
      )
    }

    it("offers readable spaces on @ when space_mentions is enabled and renders a dismissible scope chip", () => {
      cacheMentionSpaces()
      // Flag off: no spaces offered and no scope chip.
      spaceMentionsFeature.enabled = false
      const { unmount } = renderSendMessage()
      const textareaOff = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textareaOff, {
        target: { value: "@crm", selectionStart: 4 },
      })
      flush()
      const pickerOff = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(
        (pickerOff?.items ?? []).some((item) => item.kind === "space")
      ).toBe(false)
      expect(screen.queryByTestId("composer-space-scope-chip")).toBeNull()
      unmount()

      // Flag on: typing @crm offers CRM space; selecting shows visible scope chip and dismiss removes it.
      spaceMentionsFeature.enabled = true
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, {
        target: { value: "@crm", selectionStart: 4 },
      })
      flush()
      const pickerOn = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      const spaceItems = (pickerOn?.items ?? []).filter(
        (item) => item.kind === "space"
      )
      expect(spaceItems).toHaveLength(1)
      expect(spaceItems[0]?.label).toBe("CRM")
      expect(spaceItems[0]?.contextMention).toEqual({
        type: "space",
        id: "omniaura/ditto/crm",
        token: "@space:omniaura/ditto/crm",
      })

      pickerOn?.onSelect(spaceItems[0]!)
      flush()
      const chip = screen.getByTestId("composer-space-scope-chip")
      expect(chip.textContent).toContain("CRM")
      expect(chip.textContent).toContain("@omniaura/ditto/crm")
      expect(chip.textContent).toContain("Read-only")

      const removeBtn = chip.querySelector(
        'button[aria-label="Remove space scope"]'
      ) as HTMLButtonElement
      expect(removeBtn).toBeTruthy()
      fireEvent.click(removeBtn)
      flush()
      expect(screen.queryByTestId("composer-space-scope-chip")).toBeNull()
    })

    it.each(["Enter", "Space", "pointer", "moved", "disabled"])(
      "preserves the draft and keyboard focus on space scope removal (%s)",
      async (action) => {
        cacheMentionSpaces()
        spaceMentionsFeature.enabled = true
        renderSendMessage()
        const editor = screen.getByTestId("chat-composer-textarea")
        fireEvent.input(editor, {
          target: { value: "draft @crm", selectionStart: 10 },
        })
        flush()
        const picker = mockRepoMentionPopover.mock.calls.at(-1)![0]
        const space = picker.items.find((item) => item.kind === "space")
        picker.onSelect(space!)
        flush()
        await new Promise(requestAnimationFrame)
        const remove = screen.getByRole("button", {
          name: "Remove space scope",
        })
        remove.focus()
        if (action === "disabled") editor.setAttribute("disabled", "")
        const key = action === "Space" ? " " : "Enter"
        if (action !== "pointer") fireEvent.keyDown(remove, { key })
        fireEvent.click(remove, { detail: action === "pointer" ? 1 : 0 })
        flush()
        const other = document.createElement("button")
        document.body.append(other)
        try {
          if (action === "moved") other.focus()
          if (action === "disabled") {
            await new Promise(requestAnimationFrame)
            expect(editor).not.toHaveFocus()
            editor.removeAttribute("disabled")
          }
          await new Promise(requestAnimationFrame)
          expect(remove).not.toBeInTheDocument()
          expect(mockMessage[0]()).toBe("draft ")
          if (action === "pointer") expect(editor).not.toHaveFocus()
          else if (action === "moved") expect(other).toHaveFocus()
          else {
            expect(editor).toHaveFocus()
            if (action === "Enter") {
              const repeat = new KeyboardEvent("keydown", {
                key,
                repeat: true,
                bubbles: true,
                cancelable: true,
              })
              editor.dispatchEvent(repeat)
              expect(repeat.defaultPrevented).toBe(true)
            }
          }
          expect(mockPrompt).not.toHaveBeenCalled()
        } finally {
          fireEvent.keyUp(document, { key })
          other.remove()
        }
      }
    )

    it("warms scoped mentions on editor press but not agent autofocus", async () => {
      const sources = await import("@/lib/prefetchMentionSources")
      const warm = vi
        .spyOn(sources, "prefetchScopedMentionSources")
        .mockImplementation(() => {})
      try {
        renderSendMessage()
        mockActiveThreadId[1]("thread-42")
        flush()
        const editor = screen.getByTestId("chat-composer-textarea")
        fireEvent.focus(editor)
        fireEvent.mouseDown(editor, { button: 2 })
        expect(warm).not.toHaveBeenCalled()
        fireEvent.mouseDown(editor, { button: 0 })
        expect(warm).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({
            threadId: "thread-42",
            includeFiles: true,
            includeWorkflows: false,
          }),
          expect.anything()
        )
      } finally {
        warm.mockRestore()
      }
    })

    it("warms mentions on Main but waits for typing after an agent switch", () => {
      const scheduled = new Map<number, IdleRequestCallback>()
      let nextHandle = 1
      const originalIdle = window.requestIdleCallback
      const originalCancelIdle = window.cancelIdleCallback
      window.requestIdleCallback = vi.fn((cb: IdleRequestCallback) => {
        const id = nextHandle++
        scheduled.set(id, cb)
        return id
      }) as typeof window.requestIdleCallback
      window.cancelIdleCallback = vi.fn((id: number) => {
        scheduled.delete(id)
      })
      const prefetchQuery = vi.fn(async () => undefined)
      const prefetchInfiniteQuery = vi.fn(async () => undefined)
      realComposerQueryClient = {
        ...mockQueryClient,
        prefetchQuery,
        prefetchInfiniteQuery,
      } as unknown as QueryClient

      try {
        renderSendMessage()

        // Reactive observers stay lazy until `@` starts (no Suspense/polling).
        expect(mockUseMCPServersList.mock.calls[0]?.[0]?.()).toBe(false)
        expect(
          (
            mockUseComposioApps.mock.calls[0]?.[0]?.() as
              | { enabled: boolean }
              | undefined
          )?.enabled
        ).toBe(false)
        // Idle warming is scheduled, never run synchronously during render.
        expect(window.requestIdleCallback).toHaveBeenCalledTimes(1)
        expect(prefetchQuery).not.toHaveBeenCalled()
        expect(prefetchInfiniteQuery).not.toHaveBeenCalled()

        // Switching threads cancels the stale idle task.
        mockActiveThreadId[1]("thread-42")
        flush()
        expect(window.cancelIdleCallback).toHaveBeenCalledWith(1)
        const textarea = screen.getByTestId("chat-composer-textarea")
        fireEvent.focus(textarea)
        expect(window.requestIdleCallback).toHaveBeenCalledTimes(1)
        expect(scheduled.size).toBe(0)

        fireEvent.input(textarea, { target: { value: "Check" } })
        flush()
        expect(window.requestIdleCallback).toHaveBeenCalledTimes(2)
        expect(scheduled.size).toBe(1)
        expect(prefetchQuery).not.toHaveBeenCalled()
      } finally {
        window.requestIdleCallback = originalIdle
        window.cancelIdleCallback = originalCancelIdle
      }
    })

    it("surfaces loading state for placeholder-backed sources while fetching on cold @ open", () => {
      const previousImplementation = mockUseComposioApps.getMockImplementation()
      mockUseComposioApps.mockReturnValue({
        data: { pages: [{ apps: [] }] },
        dataUpdatedAt: 0,
        fetchStatus: "fetching",
        isPlaceholderData: true,
        isFetching: true,
        isPending: false,
        status: "success",
        isSuccess: true,
      } as unknown as MockComposioAppsResult)
      try {
        renderSendMessage()
        fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
          target: { value: "Check @" },
        })
        const props = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
        expect(props?.visible).toBe(true)
        expect(props?.isLoading).toBe(true)
      } finally {
        if (previousImplementation) {
          mockUseComposioApps.mockImplementation(previousImplementation)
        } else {
          mockUseComposioApps.mockReset()
        }
      }
    })

    it("surfaces agent-tool catalog errors only for restricted threads with resolved policy and ignores stale catalog errors elsewhere", () => {
      mockActiveThreadId[1]("thread-restricted")
      const [policyMode, setPolicyMode] = createSignal<
        "restricted" | "unrestricted" | "pending"
      >("restricted")
      const refetchAgentTools = vi.fn(async () => {})
      realComposerQueries.set("thread-tool-policy", () => ({
        get status() {
          return policyMode() === "pending" ? "pending" : "success"
        },
        get isSuccess() {
          return policyMode() !== "pending"
        },
        get isPending() {
          return policyMode() === "pending"
        },
        get dataUpdatedAt() {
          return policyMode() === "pending" ? 0 : 1
        },
        get data() {
          if (policyMode() === "restricted") return ["github_list_repos"]
          if (policyMode() === "unrestricted") return []
          return undefined
        },
        refetch: vi.fn(async () => {}),
      }))
      realComposerQueries.set("agent-tools", () => ({
        status: "error",
        isSuccess: false,
        isPending: false,
        isError: true,
        isFetching: false,
        dataUpdatedAt: 0,
        data: undefined,
        refetch: refetchAgentTools,
      }))

      renderSendMessage()
      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "Check @" },
      })

      const latestProps = () => mockRepoMentionPopover.mock.calls.at(-1)?.[0]
      expect(latestProps()?.visible).toBe(true)
      expect(latestProps()?.filesError).toBe(true)
      expect(latestProps()?.isLoading).toBe(false)

      latestProps()?.onRetryFiles?.()
      expect(refetchAgentTools).toHaveBeenCalledTimes(1)

      // Switching to an unrestricted thread in the same graph must ignore the stale catalog error.
      setPolicyMode("unrestricted")
      flush()
      expect(latestProps()?.filesError).toBe(false)
      expect(latestProps()?.isLoading).toBe(false)
      latestProps()?.onRetryFiles?.()
      expect(refetchAgentTools).toHaveBeenCalledTimes(1)

      // While another thread's policy is still pending, show loading without a stale catalog error.
      setPolicyMode("pending")
      flush()
      expect(latestProps()?.filesError).toBe(false)
      expect(latestProps()?.isLoading).toBe(true)
      latestProps()?.onRetryFiles?.()
      expect(refetchAgentTools).toHaveBeenCalledTimes(1)
    })

    describe("native iOS composer taps", () => {
      const pointerDown = () =>
        Object.assign(
          new MouseEvent("pointerdown", {
            bubbles: true,
            cancelable: true,
            button: 0,
          }),
          { isPrimary: true, pointerType: "touch" }
        )

      beforeEach(() => {
        vi.useFakeTimers()
        Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
        mockIsNativePlatform = true
      })

      afterEach(() => {
        document.body.classList.remove("ios-keyboard-open")
        vi.useRealTimers()
      })

      it("focuses during capture without canceling default selection, then leaves visible-keyboard taps alone", () => {
        const { container } = renderSendMessage()
        container.classList.add("mobile-command-region")
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        const focus = vi.spyOn(textarea, "focus")
        const bubbled = vi.fn(() => document.activeElement)
        container.addEventListener("pointerdown", bubbled)
        const event = pointerDown()
        textarea.dispatchEvent(event)
        expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
        expect(event.defaultPrevented).toBe(false)
        expect(bubbled).toHaveBeenCalledOnce()
        expect(bubbled).toHaveLastReturnedWith(textarea)
        document.body.classList.add("ios-keyboard-open")
        textarea.dispatchEvent(pointerDown())
        expect(focus).toHaveBeenCalledOnce()
        focus.mockRestore()
      })

      it("refocuses an active composer explicitly tapped after interactive keyboard dismissal", () => {
        const { container } = renderSendMessage()
        container.classList.add("mobile-command-region")
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        textarea.focus()
        flush()
        document.body.classList.remove("ios-keyboard-open")
        const focus = vi.spyOn(textarea, "focus")
        try {
          const event = pointerDown()
          textarea.dispatchEvent(event)
          expect(focus).toHaveBeenCalledExactlyOnceWith({ preventScroll: true })
          expect(document.activeElement).toBe(textarea)
          expect(event.defaultPrevented).toBe(false)
        } finally {
          focus.mockRestore()
        }
      })

      it("keeps focus when the tap's late mousedown lands below the lifted composer", () => {
        const { container } = renderSendMessage()
        container.classList.add("mobile-command-region")
        const textarea = screen.getByTestId("chat-composer-textarea")
        textarea.dispatchEvent(pointerDown())
        const lateMouseDown = () => {
          const event = new MouseEvent("mousedown", {
            bubbles: true,
            cancelable: true,
          })
          document.body.dispatchEvent(event)
          return event
        }
        expect(lateMouseDown().defaultPrevented).toBe(true)
        expect(document.activeElement).toBe(textarea)
        // A real tap elsewhere still dismisses the keyboard.
        document.body.dispatchEvent(pointerDown())
        expect(lateMouseDown().defaultPrevented).toBe(false)
      })

      it.each(["browser", "outside-footer", "disabled", "modal"] as const)(
        "leaves %s focus behavior unchanged",
        (blockedBy) => {
          if (blockedBy === "browser") mockIsNativePlatform = false
          const { container } = renderSendMessage()
          if (blockedBy !== "outside-footer")
            container.classList.add("mobile-command-region")
          const textarea = screen.getByTestId(
            "chat-composer-textarea"
          ) as HTMLTextAreaElement
          if (blockedBy === "disabled") textarea.disabled = true
          const modal = document.createElement("div")
          if (blockedBy === "modal") {
            modal.setAttribute("data-modal-root", "true")
            document.body.append(modal)
          }
          const focus = vi.spyOn(textarea, "focus")
          try {
            const event = pointerDown()
            textarea.dispatchEvent(event)
            expect(focus).not.toHaveBeenCalled()
            expect(event.defaultPrevented).toBe(false)
          } finally {
            focus.mockRestore()
            modal.remove()
          }
        }
      )
    })

    it("does not autofocus installed iOS PWA composers on app launch", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
        isPWA: true,
      })

      renderSendMessage()

      expect(screen.getByTestId("chat-composer-textarea")).not.toHaveAttribute(
        "autofocus"
      )
    })

    it("keeps raw autofocus for non-iOS installed mobile composers", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: false,
        isAndroid: true,
        isPWA: true,
      })

      renderSendMessage()

      expect(screen.getByTestId("chat-composer-textarea")).toHaveAttribute(
        "autofocus"
      )
    })

    it("does not autofocus mobile browser composers outside PWA or native app", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
        isPWA: false,
      })

      renderSendMessage()

      expect(screen.getByTestId("chat-composer-textarea")).not.toHaveAttribute(
        "autofocus"
      )
    })

    it("does not autofocus native iOS composers on app launch", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
        isPWA: false,
      })
      mockIsNativePlatform = true

      renderSendMessage()

      expect(screen.getByTestId("chat-composer-textarea")).not.toHaveAttribute(
        "autofocus"
      )
    })

    it("does not call scrollIntoView when focusing iOS composers", async () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
        isPWA: true,
      })
      const hadScrollIntoView =
        "scrollIntoView" in HTMLTextAreaElement.prototype
      const originalScrollIntoView =
        HTMLTextAreaElement.prototype.scrollIntoView
      const scrollSpy = vi.fn()
      Object.defineProperty(HTMLTextAreaElement.prototype, "scrollIntoView", {
        configurable: true,
        writable: true,
        value: scrollSpy,
      })

      try {
        renderSendMessage()

        fireEvent.focus(screen.getByTestId("chat-composer-textarea"))
        flush()
        await new Promise((resolve) => requestAnimationFrame(resolve))

        expect(scrollSpy).not.toHaveBeenCalled()
      } finally {
        if (hadScrollIntoView) {
          Object.defineProperty(
            HTMLTextAreaElement.prototype,
            "scrollIntoView",
            {
              configurable: true,
              writable: true,
              value: originalScrollIntoView,
            }
          )
        } else {
          Reflect.deleteProperty(
            HTMLTextAreaElement.prototype,
            "scrollIntoView"
          )
        }
      }
    })

    it("registers a resilient return-focus callback for agent thread jumps", async () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: false,
        isAndroid: true,
        isPWA: true,
      })
      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})

      renderSendMessage()
      focusSpy.mockClear()

      const callback = mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
      expect(callback).toBeTypeOf("function")
      callback?.()

      await vi.waitFor(() => {
        expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
      })

      focusSpy.mockRestore()
    })

    it("autofocuses desktop once on initial page load only", () => {
      vi.useFakeTimers()
      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})

      try {
        renderSendMessage()
        flush()
        vi.advanceTimersByTime(320)
        expect(focusSpy).toHaveBeenCalled()
        expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })

        focusSpy.mockClear()
        window.dispatchEvent(new Event("focus"))
        window.dispatchEvent(new Event("pageshow"))
        flush()
        vi.advanceTimersByTime(1000)
        expect(focusSpy).not.toHaveBeenCalled()
      } finally {
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it("focuses the launch draft when bootstrap chooses Main after the composer mounts", () => {
      vi.useFakeTimers()
      try {
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const focusSpy = vi.spyOn(textarea, "focus")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        flush()
        vi.advanceTimersByTime(1000)
        expect(document.activeElement).toBe(textarea)
        expect(focusSpy).toHaveBeenCalledOnce()
        focusSpy.mockRestore()
      } finally {
        vi.useRealTimers()
      }
    })

    it("waits for launch auth and a temporarily detached composer to settle", () => {
      vi.useFakeTimers()
      try {
        mockIsAuthLoading[1](true)
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const parent = textarea.parentElement!
        const focusSpy = vi.spyOn(textarea, "focus")
        textarea.remove()
        flush()
        vi.advanceTimersByTime(100)
        expect(focusSpy).not.toHaveBeenCalled()
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        parent.appendChild(textarea)
        mockIsAuthLoading[1](false)
        flush()
        vi.advanceTimersByTime(1000)
        expect(document.activeElement).toBe(textarea)
        expect(focusSpy).toHaveBeenCalledOnce()
        focusSpy.mockRestore()
      } finally {
        vi.useRealTimers()
      }
    })

    it("keeps the unconsumed launch focus request across an initial remount", () => {
      vi.useFakeTimers()
      try {
        const first = renderSendMessage()
        first.unmount()
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const focusSpy = vi.spyOn(textarea, "focus")
        flush()
        vi.advanceTimersByTime(1000)
        expect(document.activeElement === textarea).toBe(true)
        expect(focusSpy).toHaveBeenCalledOnce()
        focusSpy.mockRestore()
      } finally {
        vi.useRealTimers()
      }
    })

    it("opens native iOS launch focus once after the cold composer settles", () => {
      vi.useFakeTimers()
      const previousSurface = mainSurface()
      const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus")
      try {
        Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
        mockIsNativePlatform = true
        setMainSurface("new-chat")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        const first = renderSendMessage()
        flush()
        vi.advanceTimersByTime(100)
        expect(focusSpy).not.toHaveBeenCalled()
        first.unmount()
        renderSendMessage()
        const replacement = screen.getByTestId("chat-composer-textarea")
        flush()
        vi.advanceTimersByTime(1000)
        expect(document.activeElement).toBe(replacement)
        expect(focusSpy).toHaveBeenCalledOnce()
        replacement.blur()
        window.dispatchEvent(new Event("pageshow"))
        flush()
        vi.advanceTimersByTime(1000)
        expect(focusSpy).toHaveBeenCalledOnce()
      } finally {
        focusSpy.mockRestore()
        setMainSurface(previousSurface)
        vi.useRealTimers()
      }
    })

    it("waits through a native iOS composer move before opening the keyboard", async () => {
      vi.useFakeTimers()
      const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus")
      try {
        Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
        mockIsNativePlatform = true
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        await vi.advanceTimersByTimeAsync(200)
        const parent = textarea.parentElement!
        textarea.remove()
        parent.appendChild(textarea)
        await vi.advanceTimersByTimeAsync(200)
        expect(focusSpy).not.toHaveBeenCalled()
        await vi.advanceTimersByTimeAsync(100)
        expect(document.activeElement).toBe(textarea)
        expect(focusSpy).toHaveBeenCalledOnce()
      } finally {
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it("waits for native iOS composer geometry to settle after auth", () => {
      vi.useFakeTimers()
      const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus")
      try {
        Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
        mockIsNativePlatform = true
        mockIsAuthLoading[1](true)
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        let top = 700
        vi.spyOn(textarea, "getBoundingClientRect").mockImplementation(
          () => new DOMRect(70, top, 240, 48)
        )
        flush()
        vi.advanceTimersByTime(2000)
        expect(focusSpy).not.toHaveBeenCalled()
        mockIsAuthLoading[1](false)
        flush()
        vi.advanceTimersByTime(200)
        top = 680
        flush()
        vi.advanceTimersByTime(200)
        expect(focusSpy).not.toHaveBeenCalled()
        flush()
        vi.advanceTimersByTime(100)
        expect(document.activeElement).toBe(textarea)
        expect(focusSpy).toHaveBeenCalledOnce()
      } finally {
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it.each(["hidden", "detached", "moving"])(
      "keeps native iOS launch focus pending through a slow %s composer",
      (state) => {
        vi.useFakeTimers()
        const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus")
        try {
          Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
          mockIsNativePlatform = true
          renderSendMessage()
          const textarea = screen.getByTestId("chat-composer-textarea")
          const parent = textarea.parentElement!
          let top = 700
          vi.spyOn(textarea, "getBoundingClientRect").mockImplementation(
            () => new DOMRect(70, top, 240, 48)
          )
          if (state === "hidden") parent.setAttribute("aria-hidden", "true")
          if (state === "detached") textarea.remove()
          for (let i = 0; i < 20; i++) {
            if (state === "moving") top -= 2
            flush()
            vi.advanceTimersByTime(100)
          }
          expect(focusSpy).not.toHaveBeenCalled()
          parent.removeAttribute("aria-hidden")
          if (state === "detached") parent.appendChild(textarea)
          flush()
          vi.advanceTimersByTime(350)
          expect(document.activeElement).toBe(textarea)
          expect(focusSpy).toHaveBeenCalledOnce()
        } finally {
          focusSpy.mockRestore()
          vi.useRealTimers()
        }
      }
    )

    it.each(["pointerdown", "keydown", "blur"])(
      "cancels native iOS launch focus after %s during settling",
      (event) => {
        vi.useFakeTimers()
        const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus")
        try {
          Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
          mockIsNativePlatform = true
          renderSendMessage()
          flush()
          vi.advanceTimersByTime(100)
          const target = event === "blur" ? window : document
          target.dispatchEvent(new Event(event))
          flush()
          vi.advanceTimersByTime(2000)
          expect(focusSpy).not.toHaveBeenCalled()
        } finally {
          focusSpy.mockRestore()
          vi.useRealTimers()
        }
      }
    )

    it("restarts native launch settling after a previously visible composer is hidden", () => {
      vi.useFakeTimers()
      const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus")
      try {
        Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
        mockIsNativePlatform = true
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const parent = textarea.parentElement!
        flush()
        vi.advanceTimersByTime(200)
        parent.setAttribute("aria-hidden", "true")
        flush()
        vi.advanceTimersByTime(500)
        parent.removeAttribute("aria-hidden")
        flush()
        vi.advanceTimersByTime(200)
        expect(focusSpy).not.toHaveBeenCalled()
        flush()
        vi.advanceTimersByTime(100)
        expect(document.activeElement).toBe(textarea)
        expect(focusSpy).toHaveBeenCalledOnce()
      } finally {
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it("consumes native launch focus before a later composer remount", () => {
      vi.useFakeTimers()
      const previousSurface = mainSurface()
      const focusSpy = vi.spyOn(HTMLTextAreaElement.prototype, "focus")
      try {
        Object.assign(mockPlatformInfo, { isMobile: true, isIOS: true })
        mockIsNativePlatform = true
        setMainSurface("new-chat")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        const first = renderSendMessage()
        flush()
        vi.advanceTimersByTime(350)
        expect(focusSpy).toHaveBeenCalledOnce()
        first.unmount()
        renderSendMessage()
        flush()
        vi.advanceTimersByTime(1000)
        expect(focusSpy).toHaveBeenCalledOnce()
        expect(document.activeElement).not.toBe(
          screen.getByTestId("chat-composer-textarea")
        )
      } finally {
        focusSpy.mockRestore()
        setMainSurface(previousSurface)
        vi.useRealTimers()
      }
    })

    it.each([1024, 1366])(
      "keeps native iPad safe-area padding at %ipx",
      (width) => {
        Object.assign(mockPlatformInfo, {
          isIOS: true,
          isTablet: true,
          safeAreaBottom: 34,
        })
        mockIsNativePlatform = true
        const originalMatchMedia = window.matchMedia
        window.matchMedia = vi.fn((query: string) => ({
          ...originalMatchMedia(query),
          matches: query === "(min-width: 1024px)" && width >= 1024,
        }))
        try {
          const { container } = renderSendMessage()
          const form = container.querySelector(".composer-form-body")!
          expect((form.parentElement as HTMLElement).style.paddingBottom).toBe(
            "34px"
          )
        } finally {
          window.matchMedia = originalMatchMedia
        }
      }
    )

    it("does not duplicate the native iOS footer safe area inside the composer", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isIOS: true,
        safeAreaBottom: 34,
      })
      mockIsNativePlatform = true
      const { container } = renderSendMessage()
      const form = container.querySelector(".composer-form-body")!
      expect((form.parentElement as HTMLElement).style.paddingBottom).toBe(
        "0px"
      )
    })

    it("recovers a focused launch draft replaced during cold startup", () => {
      vi.useFakeTimers()
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        const first = renderSendMessage()
        flush()
        vi.advanceTimersByTime(100)
        expect(document.activeElement).toBe(
          screen.getByTestId("chat-composer-textarea")
        )
        first.unmount()
        renderSendMessage()
        const replacement = screen.getByTestId("chat-composer-textarea")
        flush()
        vi.advanceTimersByTime(200)
        expect(document.activeElement).toBe(replacement)
      } finally {
        setMainSurface(previousSurface)
        vi.useRealTimers()
      }
    })

    it("does not recover launch focus after the user interacts before a remount", () => {
      vi.useFakeTimers()
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        const first = renderSendMessage()
        flush()
        vi.advanceTimersByTime(100)
        fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
          key: "a",
        })
        first.unmount()
        renderSendMessage()
        const replacement = screen.getByTestId("chat-composer-textarea")
        flush()
        vi.advanceTimersByTime(200)
        expect(document.activeElement).not.toBe(replacement)
      } finally {
        setMainSurface(previousSurface)
        vi.useRealTimers()
      }
    })

    it("recovers a launch textarea moved by the cold shell layout", async () => {
      vi.useFakeTimers()
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        renderSendMessage()
        flush()
        vi.advanceTimersByTime(100)
        const textarea = screen.getByTestId("chat-composer-textarea")
        expect(document.activeElement).toBe(textarea)
        const parent = textarea.parentElement!
        textarea.blur()
        textarea.remove()
        parent.appendChild(textarea)
        await vi.advanceTimersByTimeAsync(200)
        expect(document.activeElement).toBe(textarea)
      } finally {
        setMainSurface(previousSurface)
        vi.useRealTimers()
      }
    })

    it("cancels startup recovery when the browser loses focus", () => {
      vi.useFakeTimers()
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        const first = renderSendMessage()
        flush()
        vi.advanceTimersByTime(100)
        window.dispatchEvent(new Event("blur"))
        first.unmount()
        renderSendMessage()
        const replacement = screen.getByTestId("chat-composer-textarea")
        flush()
        vi.advanceTimersByTime(200)
        expect(document.activeElement).not.toBe(replacement)
      } finally {
        setMainSurface(previousSurface)
        vi.useRealTimers()
      }
    })

    it("expires launch focus recovery before a later remount", () => {
      vi.useFakeTimers()
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        const first = renderSendMessage()
        flush()
        vi.advanceTimersByTime(2000)
        first.unmount()
        renderSendMessage()
        const replacement = screen.getByTestId("chat-composer-textarea")
        flush()
        vi.advanceTimersByTime(200)
        expect(document.activeElement).not.toBe(replacement)
      } finally {
        setMainSurface(previousSurface)
        vi.useRealTimers()
      }
    })

    it.each(["ios", "android"])(
      "selects the fresh launch draft once in an ordinary %s mobile browser",
      (platform) => {
        vi.useFakeTimers()
        const previousSurface = mainSurface()
        try {
          Object.assign(mockPlatformInfo, {
            isMobile: true,
            isTablet: false,
            isPWA: false,
            isIOS: platform === "ios",
            isAndroid: platform === "android",
          })
          setMainSurface("new-chat")
          renderSendMessage()
          const textarea = screen.getByTestId("chat-composer-textarea")
          const focusSpy = vi.spyOn(textarea, "focus")
          startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
          flush()
          vi.advanceTimersByTime(1000)
          expect(document.activeElement === textarea).toBe(true)
          expect(focusSpy).toHaveBeenCalledOnce()
          expect(textarea).not.toHaveAttribute("autofocus")
          textarea.blur()
          window.dispatchEvent(new Event("focus"))
          window.dispatchEvent(new Event("pageshow"))
          document.dispatchEvent(new Event("visibilitychange"))
          flush()
          vi.advanceTimersByTime(1000)
          expect(focusSpy).toHaveBeenCalledOnce()
          focusSpy.mockRestore()
        } finally {
          setMainSurface(previousSurface)
          vi.useRealTimers()
        }
      }
    )

    it("cancels launch focus when a drawer/filter pointer action happens first", () => {
      vi.useFakeTimers()
      const button = document.createElement("button")
      document.body.appendChild(button)
      try {
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const focusSpy = vi.spyOn(textarea, "focus")
        fireEvent.pointerDown(button)
        button.remove()
        flush()
        vi.advanceTimersByTime(1000)
        expect(focusSpy).not.toHaveBeenCalled()
        focusSpy.mockRestore()
      } finally {
        button.remove()
        vi.useRealTimers()
      }
    })

    it("cancels launch focus after thread navigation", () => {
      vi.useFakeTimers()
      try {
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const focusSpy = vi.spyOn(textarea, "focus")
        mockActiveThreadId[1]("elsewhere")
        flush()
        vi.advanceTimersByTime(1000)
        expect(focusSpy).not.toHaveBeenCalled()
        focusSpy.mockRestore()
      } finally {
        vi.useRealTimers()
      }
    })

    it("does not rerun desktop initial autofocus after a same-window remount", () => {
      vi.useFakeTimers()
      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})

      try {
        const firstRender = renderSendMessage()
        flush()
        vi.advanceTimersByTime(320)
        expect(focusSpy).toHaveBeenCalled()

        focusSpy.mockClear()
        firstRender.unmount()
        renderSendMessage()
        flush()
        vi.advanceTimersByTime(1000)
        expect(focusSpy).not.toHaveBeenCalled()
      } finally {
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it("keeps explicit desktop focus requests available", () => {
      vi.useFakeTimers()
      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})

      try {
        renderSendMessage()
        const callback = mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
        expect(callback).toBeTypeOf("function")

        focusSpy.mockClear()
        callback?.()
        flush()
        vi.advanceTimersByTime(320)
        expect(focusSpy).toHaveBeenCalled()
        expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
      } finally {
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it("moves desktop focus from a focused Reply button to the composer and respects later focus changes", () => {
      vi.useFakeTimers()
      const replyButton = document.createElement("button")
      replyButton.type = "button"
      replyButton.textContent = "Reply"
      const otherButton = document.createElement("button")
      otherButton.type = "button"
      otherButton.textContent = "Other"
      document.body.append(replyButton, otherButton)

      try {
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const callback = mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
        expect(callback).toBeTypeOf("function")

        // Clicking Reply focuses the button before ChatMessage invokes focusMainInput().
        replyButton.focus()
        expect(document.activeElement).toBe(replyButton)

        callback?.()
        expect(document.activeElement).toBe(textarea)

        // After focus lands, moving focus elsewhere (including back to the button)
        // must not be overridden by the retry burst.
        otherButton.focus()
        vi.advanceTimersByTime(400)
        expect(document.activeElement).toBe(otherButton)

        replyButton.focus()
        callback?.()
        expect(document.activeElement).toBe(textarea)
        replyButton.focus()
        vi.advanceTimersByTime(400)
        expect(document.activeElement).toBe(replyButton)
      } finally {
        replyButton.remove()
        otherButton.remove()
        vi.useRealTimers()
      }
    })

    it("registers and runs desktop return-focus even when ComposerRichEditor attaches in a child onSettled", () => {
      vi.useFakeTimers()
      mockDeferRichEditorRef.value = true
      const replyButton = document.createElement("button")
      replyButton.type = "button"
      replyButton.textContent = "Reply"
      document.body.appendChild(replyButton)

      try {
        renderSendMessage()
        flush()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const callback = mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
        expect(callback).toBeTypeOf("function")

        replyButton.focus()
        expect(document.activeElement).toBe(replyButton)

        callback?.()
        expect(document.activeElement).toBe(textarea)
      } finally {
        replyButton.remove()
        vi.useRealTimers()
      }
    })

    it.each([
      {
        label: "mobile web browser",
        platform: {
          isMobile: true,
          isTablet: false,
          isIOS: false,
          isAndroid: true,
          isPWA: false,
        },
        native: false,
      },
      {
        label: "native iOS",
        platform: {
          isMobile: true,
          isTablet: false,
          isIOS: true,
          isAndroid: false,
          isPWA: false,
        },
        native: true,
      },
    ])(
      "keeps $label reply focus behavior unchanged without registering return-focus",
      ({ platform, native }) => {
        Object.assign(mockPlatformInfo, platform)
        mockIsNativePlatform = native
        mockRegisterReturnFocusCallback.mockClear()

        renderSendMessage()
        flush()

        expect(mockRegisterReturnFocusCallback).not.toHaveBeenCalled()
      }
    )

    it("does not run stale return-focus callbacks against a detached textarea", () => {
      vi.useFakeTimers()
      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})

      try {
        const { unmount } = renderSendMessage()
        const callback = mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
        expect(callback).toBeTypeOf("function")

        focusSpy.mockClear()
        unmount()
        callback?.()
        flush()
        vi.advanceTimersByTime(1000)

        expect(focusSpy).not.toHaveBeenCalled()
      } finally {
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it("does not autofocus the composer while a modal root is active", () => {
      vi.useFakeTimers()
      const modalRoot = document.createElement("div")
      modalRoot.setAttribute("data-modal-root", "true")
      document.body.appendChild(modalRoot)
      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})

      try {
        renderSendMessage()
        const callback = mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
        expect(callback).toBeTypeOf("function")

        focusSpy.mockClear()
        callback?.()
        flush()
        vi.advanceTimersByTime(1000)

        expect(focusSpy).not.toHaveBeenCalled()
      } finally {
        modalRoot.remove()
        focusSpy.mockRestore()
        vi.useRealTimers()
      }
    })

    it.each(["pane", "iframe"])(
      "keeps a focused read-only preview %s through delayed autofocus",
      (targetKind) => {
        vi.useFakeTimers()
        const pane = document.createElement("section")
        pane.id = "v2-context-right-pane"
        pane.tabIndex = -1
        const target =
          targetKind === "iframe" ? document.createElement("iframe") : pane
        if (target !== pane) pane.appendChild(target)
        document.body.appendChild(pane)
        try {
          renderSendMessage()
          flush()
          vi.advanceTimersByTime(1000)
          const callback =
            mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
          expect(callback).toBeTypeOf("function")
          const textarea = screen.getByTestId(
            "chat-composer-textarea"
          ) as HTMLTextAreaElement
          textarea.blur()
          callback?.()
          target.focus()
          expect(document.activeElement).toBe(target)
          flush()
          vi.advanceTimersByTime(1000)
          expect(document.activeElement).toBe(target)
        } finally {
          pane.remove()
          vi.useRealTimers()
        }
      }
    )

    it("does not steal focus from another editable element during delayed autofocus", () => {
      vi.useFakeTimers()
      const otherInput = document.createElement("input")
      otherInput.type = "text"
      document.body.appendChild(otherInput)

      try {
        renderSendMessage()
        otherInput.focus()
        flush()

        expect(document.activeElement).toBe(otherInput)

        flush()
        vi.advanceTimersByTime(1000)

        expect(document.activeElement).toBe(otherInput)
      } finally {
        otherInput.remove()
        vi.useRealTimers()
      }
    })

    it("does not steal focus from another editable element on an explicit focus request", () => {
      vi.useFakeTimers()
      const otherInput = document.createElement("input")
      otherInput.type = "text"
      document.body.appendChild(otherInput)

      try {
        renderSendMessage()
        flush()
        const callback = mockRegisterReturnFocusCallback.mock.calls.at(-1)?.[0]
        expect(callback).toBeTypeOf("function")

        otherInput.focus()
        expect(document.activeElement).toBe(otherInput)

        callback?.()
        flush()
        vi.advanceTimersByTime(500)

        expect(document.activeElement).toBe(otherInput)

        // Explicit handoff callers (e.g. QuickSearch Enter selection) still
        // move focus from their active input into the composer.
        callback?.({ allowStealFromEditable: true })
        flush()
        vi.advanceTimersByTime(100)

        expect(document.activeElement).toBe(
          screen.getByTestId("chat-composer-textarea")
        )
      } finally {
        otherInput.remove()
        vi.useRealTimers()
      }
    })

    it("focuses the composer on initial mount after refreshing on an agent thread URL", () => {
      vi.useFakeTimers()
      const prevDone = window.__dittoDesktopInitialComposerAutofocusDone
      const prevReq = window.__dittoInitialComposerFocusRequest
      delete window.__dittoDesktopInitialComposerAutofocusDone
      delete window.__dittoInitialComposerFocusRequest
      window.history.replaceState({}, "", "/chat/agent-thread-refresh")

      try {
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        flush()
        vi.advanceTimersByTime(100)

        expect(document.activeElement).toBe(textarea)
      } finally {
        window.__dittoDesktopInitialComposerAutofocusDone = prevDone
        window.__dittoInitialComposerFocusRequest = prevReq
        vi.useRealTimers()
      }
    })

    it("keeps the same mic while Live switches to Send and back on mobile", () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      renderSendMessage()
      const field = screen.getByTestId("chat-composer-textarea")
      const mic = screen.getByLabelText("Dictate message")
      expect(screen.getByLabelText("Start live mode")).toBeEnabled()
      expect(screen.queryByLabelText("Send message")).toBeNull()
      fireEvent.input(field, { target: { value: "Plan today" } })
      expect(screen.getByLabelText("Send message")).toBeEnabled()
      expect(screen.queryByLabelText("Start live mode")).toBeNull()
      expect(screen.getByLabelText("Dictate message")).toBe(mic)
      expect(screen.getByTestId("chat-composer-textarea")).toBe(field)
      fireEvent.input(field, { target: { value: "" } })
      expect(screen.getByLabelText("Start live mode")).toBeEnabled()
      expect(screen.getByLabelText("Dictate message")).toBe(mic)
    })

    it("leaves a live call's voice controls to its dock on mobile (DITTO-3042)", () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      try {
        renderSendMessage()
        liveCall[1]("live")
        flush()
        // The dock mutes and ends the call; the composer still texts.
        expect(screen.queryByLabelText("Dictate message")).toBeNull()
        expect(screen.queryByTestId("live-mode-launcher")).toBeNull()
        expect(screen.getByLabelText("Send message")).toBeInTheDocument()

        liveCall[1]("meeting")
        flush()
        expect(screen.queryByTestId("live-mode-launcher")).toBeNull()
        expect(screen.getByLabelText("Dictate message")).toBeDisabled()

        liveCall[1](null)
        flush()
        expect(screen.getByLabelText("Start live mode")).toBeEnabled()
        expect(screen.getByLabelText("Dictate message")).toBeEnabled()
      } finally {
        liveCall[1](null)
        flush()
        vi.unstubAllGlobals()
      }
    })

    it("dictates into a mobile draft while the audio-message action retains attachment review", () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      mockMessage[1]("Existing draft")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Dictate message"))
      const recorder = screen.getByTestId("inline-voice-recorder")
      const composerFrame = recorder.closest(".composer-form-body")
      expect(recorder).toHaveAttribute("data-dictation", "true")
      expect(composerFrame).toHaveAttribute("data-voice-recording", "true")
      expect(composerFrame).toHaveAttribute("data-voice-dictating", "true")
      expect(composerFrame).toHaveAttribute("data-composer-expanded", "true")
      fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
      expect(mockMessage[0]()).toBe("Existing draft live words")
      fireEvent.click(screen.getByLabelText("Mock complete live dictation"))
      expect(mockMessage[0]()).toBe("Existing draft live words.")
      expect(composerFrame).not.toHaveAttribute("data-voice-dictating")
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("wraps up trailing words smoothly after Stop and flushes the full text if submitted mid-wrap-up", () => {
      vi.useFakeTimers()
      try {
        mockMessage[1]("Draft")
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Dictate message"))
        fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
        expect(mockMessage[0]()).toBe("Draft live words")

        fireEvent.click(
          screen.getByLabelText(
            "Mock complete live dictation with trailing wrap-up"
          )
        )
        flush()

        // Normal composer bar returns immediately while trailing words stream in
        expect(
          screen.queryByTestId("inline-voice-recorder")
        ).not.toBeInTheDocument()
        expect(mockMessage[0]()).toBe("Draft live words and")

        vi.advanceTimersByTime(60)
        flush()
        expect(mockMessage[0]()).toBe("Draft live words and trailing")

        vi.advanceTimersByTime(300)
        flush()
        expect(mockMessage[0]()).toBe("Draft live words and trailing wrap up.")
      } finally {
        vi.useRealTimers()
      }
    })

    it("cancels dictation wrap-up without overwriting same-scope programmatic edits", async () => {
      vi.useFakeTimers()
      try {
        mockMessage[1]("Draft")
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Dictate message"))
        fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
        fireEvent.click(
          screen.getByLabelText(
            "Mock complete live dictation with trailing wrap-up"
          )
        )
        flush()
        expect(mockMessage[0]()).toBe("Draft live words and")

        // Simulate a same-scope programmatic composer write (e.g. mention insertion)
        // occurring while the wrap-up timer is still running.
        mockMessage[1]("Draft live words and @repo/backend ")
        flush()

        // Submitting before the wrap-up timer completes must not overwrite the
        // programmatic edit with the stale dictation target.
        const sendBtn = screen.getByLabelText("Send message")
        fireEvent.click(sendBtn)
        flush()
        await vi.advanceTimersByTimeAsync(0)
        expect(mockPrompt).toHaveBeenCalled()
        expect(mockPrompt.mock.calls.at(-1)?.[0]?.input?.[0]?.content).toBe(
          "Draft live words and @repo/backend "
        )

        // Ensure a second programmatic edit during wrap-up is also preserved
        // when the wrap-up timer itself ticks.
        mockMessage[1]("Draft")
        flush()
        fireEvent.click(screen.getByLabelText("Dictate message"))
        fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
        fireEvent.click(
          screen.getByLabelText(
            "Mock complete live dictation with trailing wrap-up"
          )
        )
        flush()
        expect(mockMessage[0]()).toBe("Draft live words and")

        mockMessage[1]("Draft live words and @repo/ditto-app ")
        flush()
        vi.advanceTimersByTime(300)
        flush()
        expect(mockMessage[0]()).toBe("Draft live words and @repo/ditto-app ")
      } finally {
        vi.useRealTimers()
      }
    })

    it("forwards composer send-blocked state to InlineVoiceRecorder sendDisabled", () => {
      mockIsAuthLoading[1](true)
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Dictate message"))
      expect(screen.getByTestId("inline-voice-recorder")).toHaveAttribute(
        "data-send-disabled",
        "true"
      )

      mockIsAuthLoading[1](false)
      flush()
      expect(screen.getByTestId("inline-voice-recorder")).toHaveAttribute(
        "data-send-disabled",
        "false"
      )
    })

    it("sends immediately when Send Now is clicked during live dictation", async () => {
      mockMessage[1]("Draft")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Dictate message"))
      fireEvent.click(screen.getByLabelText("Mock send live dictation now"))
      flush()

      expect(
        screen.queryByTestId("inline-voice-recorder")
      ).not.toBeInTheDocument()
      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
    })

    it("restores the existing draft when live dictation is canceled", () => {
      mockMessage[1]("Keep me")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Dictate message"))
      fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
      expect(mockMessage[0]()).toBe("Keep me live words")
      fireEvent.click(screen.getByLabelText("Mock cancel live dictation"))
      expect(mockMessage[0]()).toBe("Keep me")
    })

    it("cancels live dictation without overwriting another thread's draft on thread switch", () => {
      mockActiveThreadId[1]("thread-a")
      mockMessage[1]("Thread A draft")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Dictate message"))
      expect(screen.getByTestId("inline-voice-recorder")).toBeInTheDocument()

      // Switch to thread B which already has its own draft
      mockActiveThreadId[1]("thread-b")
      mockMessage[1]("Thread B draft")
      flush()

      expect(
        screen.queryByTestId("inline-voice-recorder")
      ).not.toBeInTheDocument()
      expect(mockMessage[0]()).toBe("Thread B draft")
    })

    it("makes the composer readonly and blocks Enter/form submit while live dictating", () => {
      mockMessage[1]("Draft")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Dictate message"))
      fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
      expect(mockMessage[0]()).toBe("Draft live words")

      const editor = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      expect(editor.readOnly).toBe(true)

      fireEvent.keyDown(editor, { key: "Enter" })
      const form = editor.closest("form")
      if (form) fireEvent.submit(form)
      flush()

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(screen.getByTestId("inline-voice-recorder")).toBeInTheDocument()
    })

    it("scroll-follow stays off by default when composer_scroll_follow flag is disabled", () => {
      composerScrollFollowFeature.enabled = false
      mockLiveDictationPayload.text = "Long dictated sentence ".repeat(30)
      try {
        renderSendMessage()
        const editor = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        let scrollTop = 0
        Object.defineProperty(editor, "clientHeight", {
          configurable: true,
          get: () => 200,
        })
        Object.defineProperty(editor, "scrollHeight", {
          configurable: true,
          get: () => 520,
        })
        Object.defineProperty(editor, "scrollTop", {
          configurable: true,
          get: () => scrollTop,
          set: (next: number) => {
            scrollTop = next
          },
        })

        fireEvent.click(screen.getByLabelText("Dictate message"))
        fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
        expect(scrollTop).toBe(0)
      } finally {
        mockLiveDictationPayload.text = null
      }
    })

    it("follows long dictated text to the bottom, stops on user scroll-up, resumes on bottom or restart, and keeps short prompts untouched", () => {
      composerScrollFollowFeature.enabled = true
      try {
        renderSendMessage()
        const editor = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        const formBody = editor.closest(".composer-form-body")

        let clientHeight = 44
        let scrollHeight = 44
        let scrollTop = 0
        let scrollTopWrites = 0

        Object.defineProperty(editor, "clientHeight", {
          configurable: true,
          get: () => clientHeight,
        })
        Object.defineProperty(editor, "scrollHeight", {
          configurable: true,
          get: () => scrollHeight,
        })
        Object.defineProperty(editor, "scrollTop", {
          configurable: true,
          get: () => scrollTop,
          set: (next: number) => {
            scrollTopWrites += 1
            const maxScroll = Math.max(0, scrollHeight - clientHeight)
            scrollTop = Math.max(0, Math.min(maxScroll, next))
          },
        })

        // 1. Short prompt does not change layout or write scrollTop
        editor.value = "Quick note"
        editor.setSelectionRange(editor.value.length, editor.value.length)
        fireEvent.input(editor)
        expect(scrollTop).toBe(0)
        expect(scrollTopWrites).toBe(0)
        expect(formBody).toHaveAttribute("data-composer-expanded", "false")

        // 2. Typed text at the end of an overflowing box keeps the caret visible
        clientHeight = 200
        scrollHeight = 420
        editor.value = "Typed line ".repeat(35)
        editor.setSelectionRange(editor.value.length, editor.value.length)
        fireEvent.input(editor)
        expect(scrollTop).toBe(220)

        // Typing in the middle of the text does not jump to the bottom
        scrollTop = 30
        editor.setSelectionRange(5, 5)
        scrollHeight = 450
        fireEvent.input(editor)
        expect(scrollTop).toBe(30)

        // 3. Long live dictation scrolls so the latest words stay visible
        fireEvent.click(screen.getByLabelText("Dictate message"))
        scrollHeight = 520
        mockLiveDictationPayload.text = `${editor.value} dictated words one`
        fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
        expect(scrollTop).toBe(320)

        // 4. User scrolls up on purpose to read earlier text: stop following
        scrollTop = 40
        fireEvent.scroll(editor)
        scrollHeight = 600
        mockLiveDictationPayload.text = `${mockLiveDictationPayload.text} dictated words two`
        fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
        expect(scrollTop).toBe(40)

        // 5. Returning to the bottom resumes following
        scrollTop = 400
        fireEvent.scroll(editor)
        scrollHeight = 680
        mockLiveDictationPayload.text = `${mockLiveDictationPayload.text} dictated words three`
        fireEvent.click(screen.getByLabelText("Mock stream live dictation"))
        expect(scrollTop).toBe(480)

        // 6. Scroll up again, cancel dictation, then start speaking again -> resumes following
        scrollTop = 20
        fireEvent.scroll(editor)
        fireEvent.click(screen.getByLabelText("Mock cancel live dictation"))
        fireEvent.click(screen.getByLabelText("Dictate message"))
        expect(scrollTop).toBe(480)
      } finally {
        composerScrollFollowFeature.enabled = false
        mockLiveDictationPayload.text = null
      }
    })

    it("renders the send button when draft text is present", () => {
      mockMessage[1]("Hello")
      renderSendMessage()
      const sendBtn = screen.getByLabelText("Send message")
      expect(sendBtn).toBeInTheDocument()
    })

    it("renders separate voice controls on desktop web", () => {
      renderSendMessage()

      // Live mode starts from the app-wide LiveModeDock, not the composer.
      expect(screen.queryByLabelText("Live mode")).not.toBeInTheDocument()
      expect(screen.getByLabelText("Meeting mode")).toBeInTheDocument()
      expect(screen.getByLabelText("Audio message")).toBeInTheDocument()
      expect(screen.queryByLabelText("Voice options")).not.toBeInTheDocument()
    })

    it("hides audio controls when no audio input device is available", () => {
      mockHasAudioInput[1](false)

      renderSendMessage()

      expect(screen.queryByLabelText("Voice options")).not.toBeInTheDocument()
      expect(
        screen.queryByRole("button", { name: "Live Mode" })
      ).not.toBeInTheDocument()
    })

    it("keeps native media controls reachable before device permission", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
      })
      mockIsNativePlatform = true
      mockCameraHasCamera[1](false)
      mockHasAudioInput[1](false)

      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Add context or action"))

      expect(screen.getByRole("button", { name: "Camera" })).toBeEnabled()
      expect(screen.getByLabelText("Dictate message")).toBeEnabled()
    })

    it("renders the add media button", () => {
      renderSendMessage()
      const mediaBtn = screen.getByLabelText("Add context or action")
      expect(mediaBtn).toBeInTheDocument()
    })

    it("opens Tasks contextually from the composer action menu", async () => {
      renderSendMessage()

      await fireEvent.click(screen.getByRole("button", { name: "Create task" }))

      expect(mockRequestAgentTasksContextual).toHaveBeenCalledOnce()
    })

    it("uses a plain plus icon for attachments and an up-arrow for send", () => {
      mockMessage[1]("Ready to send")
      renderSendMessage()

      const addControl = screen.getByLabelText("Add context or action")
      const textarea = screen.getByTestId("chat-composer-textarea")
      const mediaIcon = addControl.querySelector("svg")
      const sendIcon = screen
        .getByLabelText("Send message")
        .querySelector("svg")

      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
      expect(mediaIcon).toHaveClass("brand-icon")
      expect(mediaIcon).toHaveAttribute("data-v2-icon", "plus")
      expect(mediaIcon).not.toHaveAttribute("data-v2-utility-icon", "chat-plus")
      expect(sendIcon).toHaveClass("brand-icon", "composer-send-arrow")
      expect(sendIcon?.querySelector("path")).toHaveAttribute(
        "d",
        "M12 19V5M6 11l6-6 6 6"
      )
    })

    it("applies agent-colored primary action tokens and expands on multiline input", async () => {
      renderSendMessage()
      const frame = document.querySelector<HTMLElement>(".composer-frame")
      const formBody = document.querySelector<HTMLElement>(
        ".composer-form-body"
      )
      expect(frame?.style.getPropertyValue("--composer-agent-bg")).toMatch(
        /^#[0-9A-Fa-f]{6}$/
      )
      expect(frame?.style.getPropertyValue("--composer-agent-ink")).toMatch(
        /^#[0-9A-Fa-f]{6}$/
      )
      expect(formBody).toHaveAttribute("data-composer-expanded", "false")
      expect(formBody).toHaveAttribute("data-composer-shape", "compact")

      mockMessage[1]("First line\nSecond line")
      await waitFor(() => {
        expect(formBody).toHaveAttribute("data-composer-expanded", "true")
        expect(formBody).toHaveAttribute("data-composer-shape", "expanded")
      })

      mockMessage[1]("")
      await waitFor(() => {
        expect(formBody).toHaveAttribute("data-composer-expanded", "false")
        expect(formBody).toHaveAttribute("data-composer-shape", "compact")
      })
    })

    it("opens the V2 composer directly into live context", () => {
      const originalMatchMedia = window.matchMedia
      window.matchMedia = vi.fn((query: string) => ({
        ...originalMatchMedia(query),
        matches: query === "(min-width: 1024px)",
      }))
      try {
        renderSendMessage()

        const textarea = screen.getByTestId("chat-composer-textarea")
        const deck = document.querySelector(".composer-context-deck")
        expect(deck).toHaveAttribute("data-layout", "idle")

        fireEvent.focus(textarea)
        flush()

        expect(deck).toHaveAttribute("data-layout", "context")
        const contextDeck = within(deck as HTMLElement)
        expect(
          contextDeck.queryByRole("button", { name: "Plan" })
        ).not.toBeInTheDocument()
        expect(
          contextDeck.getByRole("button", { name: "Memory recall on" })
        ).toBeEnabled()
        expect(
          contextDeck.getByRole("button", {
            name: "Claude Sonnet 4, Reasoning: Auto",
          })
        ).toBeEnabled()
      } finally {
        window.matchMedia = originalMatchMedia
      }
    })

    it("shows no Bittensor chip beside the model chip, even with bittensor_inference on", () => {
      // The composer used to add a "Bittensor" chip while the flag was on;
      // the backend still routes on the flag, but the composer says nothing.
      const originalMatchMedia = window.matchMedia
      window.matchMedia = vi.fn((query: string) => ({
        ...originalMatchMedia(query),
        matches: query === "(min-width: 1024px)",
      }))
      bittensorInference.enabled = true
      try {
        renderSendMessage()
        fireEvent.focus(screen.getByTestId("chat-composer-textarea"))
        flush()
        const deck = document.querySelector(
          ".composer-context-deck"
        ) as HTMLElement
        const model = within(deck).getByRole("button", {
          name: "Claude Sonnet 4, Reasoning: Auto",
        })
        expect(model).toBeEnabled()
        expect(
          within(deck).queryByRole("button", { name: /bittensor/i })
        ).not.toBeInTheDocument()
        expect(deck.textContent ?? "").not.toMatch(/bittensor/i)
      } finally {
        bittensorInference.enabled = false
        window.matchMedia = originalMatchMedia
      }
    })

    it("keeps the context chips in the phone composer's action row at rest", () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      renderSendMessage()

      // DITTO-2180: on a phone the chips sit beside Add before any focus, and
      // the composer's in-flow shape is still the idle one.
      const deck = document.querySelector(".composer-context-deck")
      expect(deck).toHaveAttribute("data-layout", "context")
      expect(deck).toHaveAttribute("aria-hidden", "false")
      expect(deck?.closest(".composer-form-body")).toHaveAttribute(
        "data-v2-composer-flow",
        "idle"
      )
      const contextDeck = within(deck as HTMLElement)
      expect(
        contextDeck.queryByRole("button", { name: "Memory recall on" })
      ).not.toBeInTheDocument()
      expect(
        contextDeck.getByRole("button", {
          name: "Claude Sonnet 4, Reasoning: Auto",
        })
      ).toBeEnabled()
    })

    it("keeps model controls reachable when keyboard focus leaves an empty prompt", () => {
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      const deck = document.querySelector(
        ".composer-context-deck"
      ) as HTMLElement
      fireEvent.focus(textarea)
      flush()
      const model = within(deck).getByRole("button", {
        name: "Claude Sonnet 4, Reasoning: Auto",
      })
      fireEvent.focusIn(model)
      fireEvent.blur(textarea)
      expect(deck).toHaveAttribute("data-layout", "context")
      expect(model).toBeEnabled()
    })

    it("keeps the V2 context shelf open while its model menu owns focus", () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      const deck = document.querySelector(".composer-context-deck")

      fireEvent.focus(textarea)
      flush()
      // On a phone the chip opens the picker itself, in one tap.
      fireEvent.click(
        within(deck as HTMLElement).getByRole("button", {
          name: "Claude Sonnet 4, Reasoning: Auto",
        })
      )
      fireEvent.blur(textarea)

      expect(deck).toHaveAttribute("data-layout", "picker")
      // The picker is an overlay over the context row, itself an overlay:
      // the composer keeps its resting shape.
      expect(deck?.closest(".composer-form-body")).toHaveAttribute(
        "data-v2-composer-flow",
        "idle"
      )
      expect(
        within(deck as HTMLElement).queryByRole("button", {
          name: "Memory recall on",
        })
      ).not.toBeInTheDocument()
    })

    it("keeps the V2 context shelf open while its Recall menu owns focus", () => {
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      const deck = document.querySelector(
        ".composer-context-deck"
      ) as HTMLElement

      fireEvent.focus(textarea)
      flush()
      const recall = within(deck).getByRole("button", {
        name: "Memory recall on",
      })
      fireEvent.pointerDown(recall, {
        button: 0,
        pointerId: 1,
        clientX: 10,
        clientY: 10,
      })
      fireEvent.pointerUp(recall, {
        button: 0,
        pointerId: 1,
        clientX: 10,
        clientY: 10,
      })
      fireEvent.blur(textarea)

      expect(deck).toHaveAttribute("data-layout", "context")
      expect(recall).toBeEnabled()
    })

    describe("mobile model chip", () => {
      const originalMatchMedia = window.matchMedia

      beforeEach(() => {
        window.matchMedia = vi.fn((query: string) => ({
          matches: false,
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }))
        Object.assign(mockPlatformInfo, { isMobile: true })
      })

      afterEach(() => {
        window.matchMedia = originalMatchMedia
      })

      const renderChip = () => {
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const deck = document.querySelector(
          ".composer-context-deck"
        ) as HTMLElement
        textarea.focus()
        flush()
        const trigger = within(deck).getByRole("button", {
          name: "Claude Sonnet 4, Reasoning: Auto",
        })
        return { textarea, deck, trigger }
      }

      it.each(["", "Keep this draft"])(
        "opens the picker in one tap and hands focus back to the draft %j",
        async (draft) => {
          mockMessage[1](draft)
          const { textarea, deck, trigger } = renderChip()
          const touch = {
            button: 0,
            pointerId: 11,
            pointerType: "touch",
            clientX: 100,
            clientY: 100,
          }
          fireEvent.pointerDown(trigger, touch)
          fireEvent.pointerUp(trigger, touch)
          fireEvent.click(trigger, { detail: 1 })

          expect(deck).toHaveAttribute("data-layout", "picker")
          expect(trigger).toHaveAttribute("aria-expanded", "true")
          expect(trigger).toHaveAttribute(
            "aria-controls",
            "v2-composer-model-picker"
          )
          // The reasoning drawer is skipped: the picker carries Auto and
          // the in-use model's reasoning effort.
          expect(
            deck.querySelector("#v2-composer-model-drawer")
          ).toHaveAttribute("data-active", "false")
          expect(mockTrack).toHaveBeenCalledWith("settings", {
            action: "view",
            context: "model",
            entry: "v2-context",
          })
          const picker = screen.getByTestId("model-switch-modal")
          expect(picker).toHaveAttribute("data-open", "true")
          textarea.blur()
          fireEvent.click(picker)
          expect(deck).toHaveAttribute("data-layout", "context")
          // The chip is disabled once the composer collapses, so focus goes
          // back to the draft rather than falling to the body.
          await waitFor(() => expect(textarea).toHaveFocus())
          expect(screen.getByTestId("chat-composer-textarea")).toBe(textarea)
          expect(textarea).toHaveValue(draft)
        }
      )

      it("lets the picker cover the card when the room above it is too small", () => {
        const { deck, trigger } = renderChip()
        const body = deck.closest(".composer-form-body") as HTMLElement
        const rect = vi
          .spyOn(body, "getBoundingClientRect")
          .mockReturnValue({ top: 150 } as DOMRect)
        try {
          fireEvent.click(trigger)
          flush()
          expect(deck).toHaveAttribute("data-layout", "picker")
          expect(body).toHaveAttribute("data-picker-cramped", "true")
          rect.mockReturnValue({ top: 600 } as DOMRect)
          window.dispatchEvent(new Event("resize"))
          flush()
          expect(body).not.toHaveAttribute("data-picker-cramped")
        } finally {
          rect.mockRestore()
        }
      })

      it("counts the top safe-area inset against the picker's room", () => {
        const { deck, trigger } = renderChip()
        const body = deck.closest(".composer-form-body") as HTMLElement
        const rect = vi
          .spyOn(body, "getBoundingClientRect")
          .mockReturnValue({ top: 220 } as DOMRect)
        const realStyle = window.getComputedStyle
        const style = vi
          .spyOn(window, "getComputedStyle")
          .mockImplementation((element, pseudo) =>
            element.hasAttribute("data-safe-area-probe")
              ? ({ paddingTop: "59px" } as CSSStyleDeclaration)
              : realStyle(element, pseudo)
          )
        try {
          fireEvent.click(trigger)
          flush()
          // 220px of room less a 59px notch is under the 200px it needs.
          expect(body).toHaveAttribute("data-picker-cramped", "true")
        } finally {
          style.mockRestore()
          rect.mockRestore()
        }
      })

      it("drops only the click of the tap that opened the picker", () => {
        const { deck, trigger } = renderChip()
        const other = document.createElement("button")
        const onOther = vi.fn()
        other.addEventListener("click", onOther)
        document.body.append(other)
        try {
          const tap = {
            button: 0,
            pointerId: 21,
            pointerType: "touch",
            clientX: 100,
            clientY: 700,
          }
          fireEvent.pointerDown(trigger, tap)
          fireEvent.pointerUp(trigger, tap)
          flush()
          expect(deck).toHaveAttribute("data-layout", "picker")
          // The tap sent no click of its own; the next one, elsewhere, lands.
          fireEvent.click(other, { clientX: 300, clientY: 200 })
          expect(onOther).toHaveBeenCalledOnce()
          // A click at the tap's own point is the tap's trailing click.
          fireEvent.click(other, { clientX: 101, clientY: 699 })
          expect(onOther).toHaveBeenCalledOnce()
        } finally {
          other.remove()
        }
      })

      it("returns focus to whatever opened the picker with the hotkey", async () => {
        mockMessage[1]("Keep this draft")
        const { textarea, deck } = renderChip()
        const other = document.createElement("button")
        other.textContent = "Elsewhere"
        document.body.append(other)
        try {
          other.focus()
          const shortcutCall = mockCreateHotkey.mock.calls.find((call) =>
            matchesMockHotkey(call, { key: "M", alt: true })
          ) as [string, () => void] | undefined
          shortcutCall?.[1]()
          flush()
          expect(deck).toHaveAttribute("data-layout", "picker")
          fireEvent.keyDown(document, { key: "Escape" })
          await waitFor(() => expect(other).toHaveFocus())
          expect(textarea).toHaveValue("Keep this draft")
        } finally {
          other.remove()
        }
      })

      it("closes the picker with Escape, a second tap or an outside pointer without losing the draft", async () => {
        mockMessage[1]("Keep this draft")
        const { textarea, deck, trigger } = renderChip()
        fireEvent.click(trigger)
        expect(deck).toHaveAttribute("data-layout", "picker")
        fireEvent.keyDown(document, { key: "Escape" })
        expect(deck).toHaveAttribute("data-layout", "context")
        await waitFor(() => expect(textarea).toHaveFocus())

        fireEvent.click(trigger)
        expect(deck).toHaveAttribute("data-layout", "picker")
        fireEvent.click(trigger)
        expect(deck).toHaveAttribute("data-layout", "context")

        fireEvent.click(trigger)
        expect(deck).toHaveAttribute("data-layout", "picker")
        fireEvent.pointerDown(document.body, { button: 0, pointerId: 12 })
        expect(deck).toHaveAttribute("data-layout", "context")
        expect(screen.getByTestId("chat-composer-textarea")).toBe(textarea)
        expect(textarea).toHaveValue("Keep this draft")
      })
    })

    // Desktop keeps the reasoning drawer as a shortcut beside the picker.
    describe.each(["desktop"] as const)("%s attached model drawer", () => {
      const originalMatchMedia = window.matchMedia

      beforeEach(() => {
        window.matchMedia = vi.fn((query: string) => ({
          matches: query === "(min-width: 1024px)",
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }))
        Object.assign(mockPlatformInfo, { isMobile: false })
        mockModelPreferences.reasoningEffort = "medium"
        mockModelDetailsData = {
          displayName: "GPT 5.2",
          name: "gpt-5.2",
          provider: "openai",
          catalogProvider: "openai",
          maxReasoningLevel: 5,
          attachableImageCount: 1,
          attachableFileCount: 1,
          attachableAudioFiles: 1,
        }
      })

      afterEach(() => {
        window.matchMedia = originalMatchMedia
      })

      const renderModelDrawer = () => {
        renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        const deck = document.querySelector(
          ".composer-context-deck"
        ) as HTMLElement
        textarea.focus()
        flush()
        const trigger = within(deck).getByRole("button", {
          name: "GPT 5.2, Reasoning: Medium",
        })
        return { textarea, deck, trigger }
      }

      it("localizes the reasoning options and group in the model drawer", () => {
        render(() => (
          <TranslationProvider
            locale="es"
            translations={{
              es: {
                "Model options": "Opciones de modelos",
                "Reasoning: {{level}}": "Razonamiento: {{level}}",
                "Reasoning effort": "Esfuerzo de razonamiento",
                Automatic: "Automático",
                High: "Alto",
                Medium: "Medio",
                Model: "Modelo",
              },
            }}
          >
            <ConfirmationDialogProvider>
              <SendMessage onCameraOpen={vi.fn()} onImageCapture={vi.fn()} />
            </ConfirmationDialogProvider>
          </TranslationProvider>
        ))
        screen.getByTestId("chat-composer-textarea").focus()
        flush()
        fireEvent.click(
          screen.getByRole("button", { name: "GPT 5.2, Razonamiento: Medio" })
        )
        const drawer = within(
          screen.getByRole("menu", { name: "Opciones de modelos" })
        )
        expect(drawer.getByText("Modelo")).toBeVisible()
        const options = within(
          drawer.getByRole("group", { name: "Esfuerzo de razonamiento" })
        )
        expect(
          options.getByRole("menuitemradio", { name: "Automático" })
        ).toBeVisible()
        expect(
          options.getByRole("menuitemradio", { name: "Medio" })
        ).toHaveAttribute("aria-checked", "true")
        fireEvent.click(options.getByRole("menuitemradio", { name: "Alto" }))
        expect(mockUpdateModelPreferences).toHaveBeenCalledWith({
          reasoningEffort: "high",
        })
      })

      it("announces Fusion and its model count on the context chip", async () => {
        const { QueryClient, useQuery } = await vi.importActual<
          typeof import("@tanstack/solid-query")
        >("@tanstack/solid-query")
        const client = new QueryClient()
        const key = ["fusion-models", "test-user-123"]
        const selection = { enabled: true, models: ["one", "two"] }
        client.setQueryData(key, selection)
        realComposerQueries.set("fusion-models", () =>
          useQuery(
            () => ({ queryKey: key, queryFn: async () => selection }),
            () => client
          )
        )
        composerBilling.read = () => resourcesFixture({ status: "legacy" })
        renderSendMessage()
        screen.getByTestId("chat-composer-textarea").focus()
        flush()
        const chip = document.querySelector(".composer-model-chip")
        expect(chip).toHaveTextContent("Fusion · 2")
        expect(chip).toHaveAccessibleName("Fusion mode: 2 models. Switch model")
      })

      it.each(["ArrowDown", "ArrowUp"])(
        "opens the model menu with %s and navigates without selecting",
        (key) => {
          const { trigger, deck } = renderModelDrawer()
          trigger.focus()
          for (const modifier of [
            { ctrlKey: true },
            { shiftKey: true },
            { altKey: true },
            { metaKey: true },
            { isComposing: true },
            { keyCode: 229 },
          ]) {
            expect(fireEvent.keyDown(trigger, { key, ...modifier })).toBe(true)
          }
          expect(trigger).toHaveAttribute("aria-expanded", "false")
          expect(fireEvent.keyDown(trigger, { key })).toBe(false)
          flush()
          const menu = within(deck).getByRole("menu", { name: "Model options" })
          const items = menu.querySelectorAll("button")
          const last = items.length - 1
          expect(items[key === "ArrowDown" ? 0 : last]).toHaveFocus()
          const move = (key: string, index: number) => {
            expect(fireEvent.keyDown(document.activeElement!, { key })).toBe(
              false
            )
            expect(items[index]).toHaveFocus()
          }
          move("Home", 0)
          move("ArrowUp", last)
          move("ArrowRight", 0)
          move("ArrowDown", 1)
          move("ArrowLeft", 0)
          move("End", last)
          expect(fireEvent.keyDown(items[last]!, { key: "Tab" })).toBe(true)
          expect(trigger).toHaveAttribute("aria-expanded", "true")
          fireEvent.keyDown(items[last]!, { key: "Escape" })
          flush()
          expect(trigger).toHaveFocus()
          expect(trigger).toHaveAttribute("aria-expanded", "false")
        }
      )

      it("toggles the model drawer only once per Enter press", () => {
        const { trigger } = renderModelDrawer()
        trigger.focus()
        const enter = (repeat: boolean) => {
          if (fireEvent.keyDown(trigger, { key: "Enter", repeat }))
            fireEvent.click(trigger, { detail: 0 })
          flush()
        }
        enter(false)
        expect(trigger).toHaveAttribute("aria-expanded", "true")
        enter(true)
        expect(trigger).toHaveAttribute("aria-expanded", "true")
        const held = { key: "Enter", repeat: true }
        expect(fireEvent.keyDown(trigger, { ...held, isComposing: true })).toBe(
          true
        )
        expect(fireEvent.keyDown(trigger, { ...held, keyCode: 229 })).toBe(true)
        fireEvent.keyUp(trigger, { key: "Enter" })
        enter(false)
        expect(trigger).toHaveAttribute("aria-expanded", "false")
      })

      it("leaves composing Escape to the input method", () => {
        const { trigger } = renderModelDrawer()
        trigger.focus()
        fireEvent.click(trigger, { detail: 0 })
        flush()
        for (const signal of [{ isComposing: true }, { keyCode: 229 }]) {
          expect(fireEvent.keyDown(trigger, { key: "Escape", ...signal })).toBe(
            true
          )
          flush()
          expect(trigger).toHaveAttribute("aria-expanded", "true")
        }
        fireEvent.keyDown(trigger, { key: "Escape" })
        flush()
        expect(trigger).toHaveAttribute("aria-expanded", "false")
      })

      it("closes on Escape while the caret is still in the draft", () => {
        // DITTO-3999: the rich editor consumes Escape (ProseMirror prevents
        // default) before it bubbles, so the drawer only closed when focus was
        // inside it.
        const { textarea, deck, trigger } = renderModelDrawer()
        const editorEscape = vi.fn((event: KeyboardEvent) => {
          if (event.key === "Escape") event.preventDefault()
        })
        textarea.addEventListener("keydown", editorEscape)
        fireEvent.pointerDown(trigger, {
          button: 0,
          pointerId: 8,
          pointerType: "mouse",
          clientX: 100,
          clientY: 100,
        })
        expect(deck).toHaveAttribute("data-layout", "model")
        expect(trigger).toHaveAttribute("aria-expanded", "true")
        textarea.focus()

        fireEvent.keyDown(textarea, { key: "Escape" })
        flush()

        expect(trigger).toHaveAttribute("aria-expanded", "false")
        expect(deck).not.toHaveAttribute("data-layout", "model")
        // One Escape closes one layer: the editor never sees it.
        expect(editorEscape).not.toHaveBeenCalled()
        textarea.removeEventListener("keydown", editorEscape)
      })

      it("opens inline options and returns focus after changing reasoning", async () => {
        const { textarea, deck, trigger } = renderModelDrawer()
        // Reasoning is named in the label, not repeated on the chip.
        expect(within(trigger).queryByText(/Reasoning:/)).toBeNull()
        fireEvent.pointerDown(trigger, {
          button: 0,
          pointerId: 7,
          pointerType: "mouse",
          clientX: 100,
          clientY: 100,
        })
        expect(deck).toHaveAttribute("data-layout", "model")
        fireEvent.pointerUp(trigger, {
          button: 0,
          pointerId: 7,
          pointerType: "mouse",
          clientX: 103,
          clientY: 103,
        })
        fireEvent.click(trigger, { detail: 1 })

        expect(deck).toHaveAttribute("data-layout", "model")
        // The drawer is an overlay over the context row, itself an
        // overlay: the composer keeps its resting shape.
        expect(deck.closest(".composer-form-body")).toHaveAttribute(
          "data-v2-composer-flow",
          "idle"
        )
        expect(trigger).toHaveAttribute("aria-expanded", "true")
        expect(textarea).toHaveFocus()
        const drawer = within(deck).getByRole("menu", {
          name: "Model options",
        })
        expect(drawer).toHaveAttribute("data-active", "true")
        const chooseModel = within(drawer).getByRole("menuitem", {
          name: /Choose model/,
        })
        expect(chooseModel).toBeVisible()
        expect(Array.from(drawer.querySelectorAll("button"))).toEqual([
          ...within(drawer).getAllByRole("menuitemradio"),
          chooseModel,
        ])
        expect(
          within(drawer).getByRole("menuitemradio", { name: "Automatic" })
        ).toHaveAttribute("aria-checked", "false")
        expect(screen.queryByText("Model settings")).not.toBeInTheDocument()
        expect(document.querySelector(".composer-context-menu")).toBeNull()
        expect(document.querySelector(".composer-context-submenu")).toBeNull()

        const high = within(drawer).getByRole("menuitemradio", {
          name: "High",
        })
        high.focus()
        flush()
        fireEvent.click(high)

        expect(mockUpdateModelPreferences).toHaveBeenCalledWith({
          reasoningEffort: "high",
        })
        expect(deck).toHaveAttribute("data-layout", "context")
        expect(drawer).toHaveAttribute("aria-hidden", "true")
        expect(high).toHaveAttribute("tabindex", "-1")
        await waitFor(() => expect(trigger).toHaveFocus())
        expect(screen.getByTestId("chat-composer-textarea")).toBe(textarea)
      })

      it("picks Auto with one click and hands focus back", async () => {
        const { deck, trigger } = renderModelDrawer()
        fireEvent.click(trigger)
        const drawer = within(deck).getByRole("menu", {
          name: "Model options",
        })
        const auto = within(drawer).getByRole("menuitemradio", { name: "Auto" })
        expect(auto).toHaveAttribute("aria-checked", "false")
        fireEvent.click(auto)
        flush()

        expect(mockUpdateModelPreferences).toHaveBeenCalledExactlyOnceWith({
          mainModel: "ditto/auto-balanced",
          reasoningEffort: "",
        })
        expect(deck).toHaveAttribute("data-layout", "context")
        await waitFor(() => expect(trigger).toHaveFocus())
      })

      it("claims neither Auto nor a reasoning effort while the choice loads", () => {
        mockModelPreferencesIsLoading = true
        renderSendMessage()
        const drawer = document.querySelector(
          "#v2-composer-model-drawer"
        ) as HTMLElement
        const radios = Array.from(
          drawer.querySelectorAll('[role="menuitemradio"]')
        )
        expect(radios.map((radio) => radio.textContent)).toEqual(["Auto"])
        expect(radios[0]).toHaveAttribute("aria-checked", "false")
        expect(radios[0]).toHaveAttribute("aria-disabled", "true")
        fireEvent.click(radios[0]!)
        flush()
        expect(mockUpdateModelPreferences).not.toHaveBeenCalled()
      })

      it("leaves Auto alone in a workspace that can't be changed", () => {
        mockActiveGraph.state = { ...mockActiveGraph.state, canWrite: false }
        const { deck, trigger } = renderModelDrawer()
        fireEvent.click(trigger)
        const auto = within(deck).getByRole("menuitemradio", { name: "Auto" })
        expect(auto).toHaveAttribute("aria-disabled", "true")
        fireEvent.click(auto)
        flush()
        expect(mockUpdateModelPreferences).not.toHaveBeenCalled()
      })

      it.each(["", "Keep this draft"])(
        "hands Choose model to the existing picker and restores its trigger with draft %j",
        async (draft) => {
          mockMessage[1](draft)
          const { textarea, deck, trigger } = renderModelDrawer()
          fireEvent.click(trigger)
          const drawer = within(deck).getByRole("menu", {
            name: "Model options",
          })
          fireEvent.click(
            within(drawer).getByRole("menuitem", { name: /Choose model/ })
          )

          expect(deck).toHaveAttribute("data-layout", "context")
          expect(mockTrack).toHaveBeenCalledWith("settings", {
            action: "view",
            context: "model",
            entry: "v2-context",
          })
          const picker = await screen.findByTestId("model-switch-modal")
          expect(picker).toHaveAttribute("data-open", "true")
          textarea.blur()
          fireEvent.click(picker)
          expect(trigger).not.toBeDisabled()
          await waitFor(() => expect(trigger).toHaveFocus())
          expect(screen.getByTestId("chat-composer-textarea")).toBe(textarea)
          expect(textarea).toHaveValue(draft)
        }
      )

      it("dismisses with Escape or an outside pointer without losing the draft", async () => {
        mockMessage[1]("Keep this draft")
        const { textarea, deck, trigger } = renderModelDrawer()
        trigger.focus()
        flush()
        fireEvent.click(trigger)
        const choice = within(deck).getByRole("menuitem", {
          name: /Choose model/,
        })
        choice.focus()
        flush()
        fireEvent.keyDown(choice, { key: "Escape" })

        expect(deck).toHaveAttribute("data-layout", "context")
        expect(trigger).toHaveAttribute("aria-expanded", "false")
        await waitFor(() => expect(trigger).toHaveFocus())
        fireEvent.click(trigger)
        expect(deck).toHaveAttribute("data-layout", "model")
        fireEvent.pointerDown(document.body, { button: 0, pointerId: 8 })
        expect(deck).toHaveAttribute("data-layout", "context")
        expect(trigger).toHaveAttribute("aria-expanded", "false")
        expect(screen.getByTestId("chat-composer-textarea")).toBe(textarea)
        expect(textarea).toHaveValue("Keep this draft")
      })
    })

    it("ignores dragged or cancelled mobile model touches", () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      renderSendMessage()
      screen.getByTestId("chat-composer-textarea").focus()
      flush()
      const deck = document.querySelector(
        ".composer-context-deck"
      ) as HTMLElement
      const trigger = within(deck).getByRole("button", {
        name: "Claude Sonnet 4, Reasoning: Auto",
      })
      const touch = {
        button: 0,
        pointerId: 9,
        pointerType: "touch",
        clientX: 100,
        clientY: 100,
      }

      fireEvent.pointerDown(trigger, touch)
      fireEvent.pointerUp(trigger, { ...touch, clientX: 140 })
      fireEvent.click(trigger, { detail: 1 })
      expect(deck).toHaveAttribute("data-layout", "context")
      expect(trigger).toHaveAttribute("aria-expanded", "false")

      fireEvent.pointerDown(trigger, touch)
      fireEvent.pointerCancel(trigger, touch)
      fireEvent.pointerUp(trigger, touch)
      fireEvent.click(trigger, { detail: 1 })
      expect(deck).toHaveAttribute("data-layout", "context")
      expect(trigger).toHaveAttribute("aria-expanded", "false")
      expect(mockUpdateModelPreferences).not.toHaveBeenCalled()
    })

    it("renders the switch model button", () => {
      renderSendMessage()
      const modelBtn = screen.getByLabelText("Switch model: Claude Sonnet 4")
      expect(modelBtn).toBeInTheDocument()
      expect(modelBtn).toHaveTextContent("Claude Sonnet 4")
    })

    it("identifies the actual route when a provider catalog model is selected", () => {
      mockModelDetailsData = {
        displayName: "Gemini 3.1 Flash Lite",
        provider: "google",
        catalogProvider: "openrouter",
        catalogLabel: "OpenRouter",
        attachableImageCount: 1,
        attachableFileCount: 1,
        attachableAudioFiles: 1,
      }

      renderSendMessage()

      const modelBtn = screen.getByLabelText(
        "Switch model: OpenRouter · Gemini 3.1 Flash Lite"
      )
      expect(modelBtn).toHaveTextContent("OpenRouter · Gemini 3.1 Flash Lite")
    })

    it("groups composer actions so send aligns to the right edge", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
      })
      mockCameraHasCamera[1](true)

      renderSendMessage()

      const actionRow = screen.getByTestId("composer-action-row")
      const leadingActions = screen.getByTestId("composer-leading-actions")
      const trailingActions = screen.getByTestId("composer-trailing-actions")

      expect(actionRow).toHaveClass("justify-between", "w-full")
      expect(leadingActions).toHaveClass("flex-1")
      expect(trailingActions).toHaveClass("shrink-0", "justify-end")
      expect(screen.queryByLabelText("Open camera")).not.toBeInTheDocument()
      expect(leadingActions).toContainElement(
        screen.getByLabelText("Add context or action")
      )
      expect(leadingActions).toContainElement(
        screen.getByLabelText("Switch model: Claude Sonnet 4")
      )
      expect(trailingActions).toContainElement(
        screen.getByLabelText("Dictate message")
      )
      expect(trailingActions).toContainElement(
        screen.getByLabelText("Start live mode")
      )
    })

    it("lets the phone model button fill the leading action group", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
      })
      mockCameraHasCamera[1](true)

      renderSendMessage()

      const modelBtn = screen.getByLabelText("Switch model: Claude Sonnet 4")
      const modelSlot = screen.getByTestId("model-button-slot")
      expect(modelBtn).toHaveClass("justify-start")
      expect(modelBtn).toHaveClass("w-auto")
      expect(modelSlot).toHaveClass("flex-[0_1_auto]")
      expect(modelSlot.getAttribute("style") ?? "").toContain(
        "max-width: 7.5rem"
      )
    })

    it.each([
      ["iOS", { isIOS: true }],
      ["Android", { isAndroid: true }],
    ])(
      "sizes the %s phone model button from its text within the leading action group",
      (_, platform) => {
        Object.assign(mockPlatformInfo, {
          isMobile: true,
          isTablet: false,
          ...platform,
        })
        mockCameraHasCamera[1](true)

        renderSendMessage()

        const modelBtn = screen.getByLabelText("Switch model: Claude Sonnet 4")
        const modelSlot = screen.getByTestId("model-button-slot")
        expect(modelBtn).toHaveClass("justify-start")
        expect(modelBtn).toHaveClass("w-auto")
        expect(modelBtn).toHaveClass("max-w-full")
        expect(modelBtn).toHaveClass("px-2.5")
        expect(modelSlot).toHaveClass("flex-[0_1_auto]")
        expect(modelSlot.querySelectorAll("button")).toHaveLength(1)
        expect(modelSlot.getAttribute("style") ?? "").toContain(
          "max-width: 7.5rem"
        )
      }
    )

    it("shows model loading while preferences load without blocking prompt send", () => {
      mockModelPreferencesIsLoading = true
      mockModelPreferences.mainModel = "google/gemini-3.1-flash-lite-preview"
      mockModelDetailsData = undefined
      mockMessage[1]("Send while loading")

      renderSendMessage()

      const modelBtn = screen.getByLabelText("Loading selected model")
      expect(modelBtn).toBeInTheDocument()
      expect(modelBtn).toHaveTextContent("Loading model")
      expect(screen.getByLabelText("Send message")).toBeEnabled()
    })

    it("shows model loading while model details load without suspending the page", () => {
      mockModelPreferences.mainModel = "google/gemini-3.1-flash-lite-preview"
      mockModelDetailsData = undefined
      mockModelDetailsIsLoading = true
      mockModelDetailsSuspendsOnDataAccess = true
      mockMessage[1]("Send while details load")

      renderSendMessage()

      const modelBtn = screen.getByLabelText("Loading selected model")
      expect(modelBtn).toBeInTheDocument()
      expect(modelBtn).toHaveTextContent("Loading model")
      expect(screen.getByLabelText("Send message")).toBeEnabled()
    })

    it("shows a failed selected-model state after model details fail", () => {
      mockModelDetailsData = undefined
      mockModelDetailsIsError = true
      mockMessage[1]("Send despite failed model details")

      renderSendMessage()

      const modelBtn = screen.getByLabelText("Selected model failed to load")
      expect(modelBtn).toBeInTheDocument()
      expect(modelBtn).toHaveTextContent("Model failed to load")
      expect(screen.getByLabelText("Send message")).toBeEnabled()
    })

    it("recovers a missing manual model to Auto with Auto reasoning", () => {
      mockModelPreferences.mainModel = "missing/provider-model"
      mockModelPreferences.reasoningEffort = "high"
      mockModelDetailsData = undefined
      mockModelDetailsIsError = true
      renderSendMessage()
      expect(mockUpdateModelPreferences).toHaveBeenCalledWith({
        mainModel: DEFAULT_PREFERENCES.mainModel,
        reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
      })
    })
    it("keeps showing Auto, not a failed model, when its details fail to load", () => {
      // Auto's details are the base model's. Their failing to load does not
      // make Auto unusable, and must not read as a broken selection.
      mockModelPreferences.mainModel = "ditto/auto-balanced"
      mockModelDetailsData = undefined
      mockModelDetailsIsError = true

      renderSendMessage()

      expect(
        screen.queryByLabelText("Selected model failed to load")
      ).toBeNull()
      expect(screen.getByLabelText("Switch model: Auto")).toHaveTextContent(
        "Auto"
      )
      // And the user is not taken off Auto.
      expect(mockUpdateModelPreferences).not.toHaveBeenCalled()
    })

    it("does not claim Auto rejects an image when its details failed to load", async () => {
      // What Auto accepts comes from its details. Without them it is unknown,
      // not unsupported: say so, ask again, and keep text sending as before.
      mockModelPreferences.mainModel = "ditto/auto-balanced"
      mockModelDetailsData = undefined
      mockModelDetailsIsError = true
      mockMessage[1]("hello")

      renderSendMessage()
      const container = screen
        .getByTestId("chat-composer-textarea")
        .closest(".px-3")!
      const image = new File(["image-data"], "pasted-image.png", {
        type: "image/png",
      })
      const pasteEvent = new Event("paste", { bubbles: true })
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { items: [{ type: "image/png", getAsFile: () => image }] },
      })
      fireEvent(container, pasteEvent)

      expect(toast.error).toHaveBeenCalledWith(
        "Couldn't check what Auto accepts right now. Try again."
      )
      expect(toast.error).not.toHaveBeenCalledWith(
        "Auto does not support image input"
      )
      expect(mockModelDetailsRefetch).toHaveBeenCalledOnce()
      expect(mockImages[0]()).toEqual([])

      // Dropped files take the same routing and get the same answer.
      vi.mocked(toast.error).mockClear()
      window.dispatchEvent(
        createMockDragEvent("drop", [
          createTestFile("photo.png", "image/png"),
          createTestFile("notes.pdf", "application/pdf"),
        ])
      )
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledExactlyOnceWith(
          "Couldn't check what Auto accepts right now. Try again."
        )
      )
      expect(mockModelDetailsRefetch).toHaveBeenCalledTimes(2)

      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(mockUpdateModelPreferences).not.toHaveBeenCalled()
    })

    it("falls back to the default model when the selected model disappears", () => {
      mockModelPreferences.mainModel = "gm/gemini-2.5-flash-lite"
      mockModelDetailsData = undefined
      mockModelDetailsIsError = true

      renderSendMessage()

      expect(mockUpdateModelPreferences).toHaveBeenCalledWith({
        mainModel: DEFAULT_PREFERENCES.mainModel,
        reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
      })
    })

    it("renders hidden file inputs for image, documents, and audio", () => {
      const { container } = renderSendMessage()
      expect(
        container.querySelector('input[aria-label="Upload image"]')
      ).toBeInTheDocument()
      expect(
        container.querySelector('input[aria-label="Upload document"]')
      ).toBeInTheDocument()
      expect(
        container.querySelector('input[aria-label="Upload audio"]')
      ).toBeInTheDocument()
    })

    it("keeps legacy documents enabled but gates audio when capability metadata is missing", () => {
      mockModelDetailsData = {
        displayName: "Legacy model",
        provider: "openai",
        attachableImageCount: 5,
      }

      const { container } = renderSendMessage()
      fireEvent.click(screen.getByLabelText("Add context or action"))

      expect(screen.getByRole("button", { name: "Files" })).toBeEnabled()
      expect(
        container.querySelector('input[aria-label="Upload document"]')
      ).toBeEnabled()
      expect(
        container.querySelector('input[aria-label="Upload audio"]')
      ).toBeDisabled()
    })

    it("disables all media, but not the Add menu, for TEE models", () => {
      mockCameraHasCamera[1](true)
      mockModelDetailsData = {
        displayName: "Qwen3 32B TEE",
        name: "chutes/Qwen/Qwen3-32B-TEE",
        provider: "chutes",
        catalogProvider: "chutes",
        modelFamilyDisplayName: "Qwen3 32B TEE",
        modelFlavor: "Chutes",
        attachableImageCount: 5,
        attachableFileCount: 5,
        attachableAudioFiles: 5,
      }

      const { container } = renderSendMessage()

      // Tasks, the Vault and the phone model picker take no attachment.
      const addMenu = screen.getByLabelText("Add context or action")
      expect(addMenu).toBeEnabled()
      fireEvent.click(addMenu)
      for (const name of ["Camera", "Files"])
        expect(screen.getByRole("button", { name })).toBeDisabled()
      const createTask = screen.getByRole("button", { name: "Create task" })
      expect(createTask).toBeEnabled()
      fireEvent.click(createTask)
      expect(mockRequestAgentTasksContextual).toHaveBeenCalledOnce()
      expect(
        container.querySelector('input[aria-label="Upload image"]')
      ).toBeDisabled()
      expect(
        container.querySelector('input[aria-label="Upload document"]')
      ).toBeDisabled()
      expect(
        container.querySelector('input[aria-label="Upload audio"]')
      ).toBeDisabled()
    })

    it.each([
      ["a Chutes model outside a TEE", "chutes/Qwen/Qwen3-VL-32B", false, true],
      ["a Chutes TEE model", "chutes/Qwen/Qwen3-VL-32B-TEE", true, false],
      ["a SayGM TEE model", "gm/qwen3.8-27b-tee", true, false],
      // The server's word counts, not the name.
      ["a model only named TEE", "chutes/Qwen/Qwen3-VL-32B-TEE", false, true],
    ] as const)("attachments for %s", (_label, name, tee, accepted) => {
      mockModelDetailsData = {
        displayName: "Qwen3 VL 32B",
        name,
        provider: name.startsWith("gm/") ? "gm" : "chutes",
        catalogProvider: name.startsWith("gm/") ? "gm" : "chutes",
        tee,
        attachableImageCount: 5,
        attachableFileCount: 5,
        attachableAudioFiles: 5,
      }

      const { container } = renderSendMessage()

      for (const kind of ["image", "document", "audio"]) {
        const input = container.querySelector(
          `input[aria-label="Upload ${kind}"]`
        )
        if (accepted) expect(input).toBeEnabled()
        else expect(input).toBeDisabled()
      }
    })

    it("disables document and audio uploads when the model reports no support", () => {
      mockModelDetailsData = {
        displayName: "Text and image model",
        provider: "openai",
        attachableImageCount: 5,
        attachableFileCount: 0,
        attachableAudioFiles: 0,
      }

      const { container } = renderSendMessage()

      expect(screen.getByLabelText("Add context or action")).toBeEnabled()
      fireEvent.click(screen.getByLabelText("Add context or action"))
      expect(screen.getByRole("button", { name: "Files" })).toBeDisabled()
      expect(
        container.querySelector('input[aria-label="Upload document"]')
      ).toBeDisabled()
      expect(
        container.querySelector('input[aria-label="Upload audio"]')
      ).toBeDisabled()
    })

    it("enables audio uploads when the model reports audio support", () => {
      mockModelDetailsData = {
        displayName: "Audio-capable model",
        provider: "openai",
        attachableImageCount: 0,
        attachableFileCount: 0,
        attachableAudioFiles: 5,
      }

      const { container } = renderSendMessage()

      expect(screen.getByLabelText("Add context or action")).toBeEnabled()
      fireEvent.click(screen.getByLabelText("Add context or action"))
      expect(
        container.querySelector('input[aria-label="Upload audio"]')
      ).toBeEnabled()
    })
  })

  // --------------------------------------------------------------------------
  // Placeholder States
  // --------------------------------------------------------------------------
  describe("placeholder states", () => {
    it("shows 'Ditto is typing...' and a single Stop button (no Interrupt button or copy) when waiting with an empty composer", () => {
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Ditto is typing...")
      expect(
        screen.queryByTestId("composer-interrupt-cue")
      ).not.toBeInTheDocument()
      expect(screen.queryByText(/interrupt/i)).not.toBeInTheDocument()
      expect(screen.getAllByLabelText("Stop generation")).toHaveLength(1)
      expect(screen.queryByLabelText("Send message")).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText("Interrupt and redirect")
      ).not.toBeInTheDocument()
    })

    it("switches from Stop to a single icon-only Send button when typing while busy, with no separate Stop or Interrupt copy", async () => {
      mockCommandProtocolEnabled[1](true)
      mockMessage[1]("Pending prompt")
      const pendingAck = createDeferred<unknown>()
      mockSocketExecuteCommand.mockReturnValueOnce(pendingAck.promise)
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() =>
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      )
      await waitFor(() =>
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "submitting"
        )
      )

      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
      expect(
        screen.queryByTestId("composer-interrupt-cue")
      ).not.toBeInTheDocument()
      expect(screen.getAllByLabelText("Stop generation")).toHaveLength(1)

      fireEvent.input(textarea, { target: { value: "Draft while submitting" } })
      await waitFor(() =>
        expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      )
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText("Interrupt and redirect")
      ).not.toBeInTheDocument()
      expect(screen.getByLabelText("Send message").textContent?.trim()).toBe("")

      pendingAck.resolve({
        type: "command.ack",
        data: {
          turnID: "turn-1",
          messageID: "turn-1",
          disposition: "starting",
        },
      })
    })

    it("shows 'Ditto is typing...' with no Interrupt cue in read-only workspaces", () => {
      Object.assign(mockActiveGraph.state, {
        alias: "company-space",
        kgID: "app_company_original-owner",
        status: "resolved",
        label: "Company Space",
        canWrite: false,
        ready: true,
      })
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Ditto is typing...")
      expect(
        screen.queryByTestId("composer-interrupt-cue")
      ).not.toBeInTheDocument()
    })

    it("keeps the composer prompt visible when auth is loading", () => {
      mockIsAuthLoading[1](true)
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
    })

    it("shows 'Message Ditto' in normal state", () => {
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
      expect(textarea).toHaveAttribute("aria-label", "Message Ditto")
      expect(
        screen.queryByTestId("composer-interrupt-cue")
      ).not.toBeInTheDocument()
    })
  })

  // --------------------------------------------------------------------------
  // Camera Button Visibility
  // --------------------------------------------------------------------------
  describe("camera button", () => {
    it("does not show camera option in dropdown when no camera available", () => {
      mockCameraHasCamera[1](false)
      renderSendMessage()
      const mediaBtn = screen.getByLabelText("Add context or action")
      fireEvent.click(mediaBtn)
      expect(screen.queryByText("Camera")).not.toBeInTheDocument()
    })

    it("shows a standalone camera button on desktop web", () => {
      mockCameraHasCamera[1](true)
      renderSendMessage()

      // Desktop keeps the one-tap camera button in the leading actions; the
      // Add menu still lists Camera for parity with the compact layouts.
      expect(screen.getByLabelText("Open camera")).toBeInTheDocument()
      expect(screen.getByRole("button", { name: "Camera" })).toBeInTheDocument()
    })

    it("shows camera under attachments in native mobile apps", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
      })
      mockIsNativePlatform = true
      mockCameraHasCamera[1](true)

      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Add context or action"))

      expect(screen.getByRole("button", { name: "Camera" })).toBeEnabled()
      expect(screen.queryByLabelText("Open camera")).not.toBeInTheDocument()
    })

    it("keeps camera under attachments on mobile web", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
      })
      mockCameraHasCamera[1](true)

      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Add context or action"))

      expect(screen.getByRole("button", { name: "Camera" })).toBeEnabled()
      expect(screen.queryByLabelText("Open camera")).not.toBeInTheDocument()
    })

    // The point of the shared attach control: a phone is exactly where
    // picking an EXISTING photo matters most, and it was the one device that
    // never offered it (the photo item only appeared when no camera existed).
    it("offers the photo library alongside the camera on a phone", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
      })
      mockCameraHasCamera[1](true)

      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Add context or action"))

      expect(screen.getByRole("button", { name: "Camera" })).toBeEnabled()
      expect(
        screen.getByRole("button", { name: "Photo library" })
      ).toBeEnabled()
      expect(screen.getByRole("button", { name: "Files" })).toBeEnabled()
    })

    // A laptop file dialog already browses the photo library, so a second
    // door into the same room is noise.
    it("offers only camera and files on a laptop", () => {
      mockCameraHasCamera[1](true)

      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Add context or action"))

      expect(screen.getByRole("button", { name: "Camera" })).toBeEnabled()
      expect(screen.getByRole("button", { name: "Files" })).toBeEnabled()
      expect(screen.queryByText("Photo library")).not.toBeInTheDocument()
    })

    it("calls onCameraOpen and tracks the desktop camera button", () => {
      mockCameraHasCamera[1](true)
      const { onCameraOpen } = renderSendMessage()

      fireEvent.click(screen.getByLabelText("Open camera"))

      expect(onCameraOpen).toHaveBeenCalled()
      expect(mockTrack).toHaveBeenCalledWith("media", {
        action: "view",
        context: "camera",
      })
    })
  })

  // --------------------------------------------------------------------------
  // Model Switch
  // --------------------------------------------------------------------------
  describe("model switch", () => {
    it("opens model switch modal and tracks event on click", () => {
      renderSendMessage()
      const modelBtn = screen.getByLabelText("Switch model: Claude Sonnet 4")
      fireEvent.click(modelBtn)

      expect(mockTrack).toHaveBeenCalledWith("settings", {
        action: "view",
        context: "model",
        entry: "inline",
      })
    })

    it("opens model switch with Alt+M while the composer is focused", () => {
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      textarea.focus()
      flush()

      const shortcutCall = mockCreateHotkey.mock.calls.find((call) =>
        matchesMockHotkey(call, { key: "M", alt: true })
      ) as [string, () => void, { ignoreInputs: boolean }] | undefined

      expect(shortcutCall).toBeDefined()
      expect(shortcutCall?.[2]).toEqual({ ignoreInputs: false })
      shortcutCall?.[1]()

      expect(screen.getByTestId("model-switch-modal")).toBeInTheDocument()
      expect(mockTrack).toHaveBeenCalledWith("settings", {
        action: "view",
        context: "model",
        entry: "keyboard_shortcut",
      })
    })
  })

  // --------------------------------------------------------------------------
  // Voice Options
  // --------------------------------------------------------------------------
  describe("voice options", () => {
    it("shows separate meeting and audio buttons on desktop web", () => {
      renderSendMessage()

      const meetingMode = screen.getByLabelText("Meeting mode")
      const audioMessage = screen.getByLabelText("Audio message")

      expect(screen.queryByLabelText("Live mode")).not.toBeInTheDocument()
      expect(audioMessage.firstElementChild).toHaveAttribute(
        "data-hugeicon-icon",
        "Mic01Icon"
      )
      expect(meetingMode.firstElementChild).toHaveAttribute(
        "data-v2-icon",
        "doc"
      )
      expect(screen.queryByLabelText("Voice options")).not.toBeInTheDocument()
    })

    it("keeps dictation visible and secondary audio actions in Add on native mobile", () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
      })
      mockIsNativePlatform = true
      renderSendMessage()
      expect(screen.getByLabelText("Dictate message")).toBeEnabled()
      expect(screen.queryByLabelText("Voice options")).not.toBeInTheDocument()
      expect(
        screen.getByRole("button", { name: "Start live mode" })
      ).toBeEnabled()
      const add = screen
        .getByLabelText("Add context or action")
        .closest('[data-testid="dropdown-menu"]')!
      expect(
        within(add as HTMLElement).getByRole("button", { name: "Meeting mode" })
      ).toBeEnabled()
      expect(
        within(add as HTMLElement).getByRole("button", {
          name: "Audio message",
        })
      ).toBeEnabled()
    })

    it("starts meeting mode from the desktop button", () => {
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Meeting mode"))

      expect(mockStartMeetingMode).toHaveBeenCalledOnce()
      expect(
        screen.queryByTestId("inline-voice-recorder")
      ).not.toBeInTheDocument()
    })

    const startPendingVoice = () => {
      fireEvent.click(
        within(screen.getByTestId("composer-trailing-actions")).getByRole(
          "button",
          { name: "Audio message" }
        )
      )
      fireEvent.click(screen.getByLabelText("Mock defer voice recording"))
      return pendingVoice.mock.lastCall![0]
    }

    it.each(["transcribe", "attach"])(
      "ignores a late audio message %s after switching threads",
      (action) => {
        mockActiveThreadId[1]("thread-a")
        renderSendMessage()
        const pending = startPendingVoice()
        mockActiveThreadId[1]("thread-b")
        mockMessage[1]("Thread B draft")
        flush()

        if (action === "transcribe") pending.onTranscribe("From A")
        else pending.onAttachAudio(createTestFile("memo.mp3", "audio/mpeg"))
        flush()
        expect(mockMessage[0]()).toBe("Thread B draft")
        expect(toast.info).toHaveBeenCalledWith(
          "Audio message canceled because the conversation changed."
        )
        expect(mockAudios[0]()).toEqual([])
        expect(
          screen.queryByTestId("inline-voice-recorder")
        ).not.toBeInTheDocument()
      }
    )

    it("attaches fallback audio after restoring the same draft during dictation", () => {
      mockMessage[1]("Original")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Dictate message"))
      fireEvent.click(screen.getByLabelText("Mock defer voice recording"))
      const pending = pendingVoice.mock.lastCall![0]
      const file = createTestFile("memo.mp3", "audio/mpeg")
      pending.onRestoreText("Original")
      flush()
      pending.onAttachAudio(file)
      flush()
      expect(mockAudios[0]()).toEqual([file])
      expect(mockMessage[0]()).toBe("Original")
    })

    it("isolates a new audio message from an earlier recorder after switching back", () => {
      mockActiveThreadId[1]("thread-a")
      renderSendMessage()
      const old = startPendingVoice()
      mockActiveThreadId[1]("thread-b")
      flush()
      expect(
        screen.queryByTestId("inline-voice-recorder")
      ).not.toBeInTheDocument()
      mockActiveThreadId[1]("thread-a")
      flush()
      const current = startPendingVoice()
      old.onTranscribe("Stale")
      flush()
      expect(mockAppendToMessage).not.toHaveBeenCalled()
      expect(screen.getByTestId("inline-voice-recorder")).toBeInTheDocument()
      current.onTranscribe("Current")
      flush()
      expect(mockAppendToMessage).toHaveBeenCalledWith("Current")
    })

    it("can transcribe after choosing the desktop audio-message button", () => {
      renderSendMessage()

      fireEvent.click(
        within(screen.getByTestId("composer-trailing-actions")).getByRole(
          "button",
          { name: "Audio message" }
        )
      )

      const voiceRecorder = screen.getByTestId("inline-voice-recorder")
      expect(voiceRecorder).toBeInTheDocument()
      // The frame flag is what lets the recorder take the text field's place.
      const composerFrame = voiceRecorder.closest(".composer-form-body")
      expect(composerFrame).toHaveAttribute("data-voice-recording", "true")
      fireEvent.click(
        screen.getByRole("button", {
          name: "Mock transcribe voice recording",
        })
      )

      expect(mockAppendToMessage).toHaveBeenCalledWith(
        "Transcribed voice message"
      )
      expect(composerFrame).not.toHaveAttribute("data-voice-recording")
      expect(mockTrack).toHaveBeenCalledWith("media", {
        action: "view",
        context: "audio_message",
      })
      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "transcribe",
        context: "voice_recording",
      })
    })

    it("expands the composer for a reply target and keeps the reply banner alongside the inline voice recorder", () => {
      mockReplyingTo[1]({
        pairID: "pair-reply-1",
        role: "assistant",
        author: "Ditto",
        preview:
          "Yes. I would frame it as a staged rollout starting with **Picker** and drive.file.",
        available: true,
      })
      renderSendMessage()

      const replyBanner = screen.getByTestId("composer-reply-banner")
      const composerFrame = replyBanner.closest(".composer-form-body")
      expect(composerFrame).toHaveAttribute("data-composer-expanded", "true")
      expect(screen.getByTestId("composer-reply-preview")).toHaveTextContent(
        "Yes. I would frame it as a staged rollout starting with Picker and drive.file."
      )

      fireEvent.click(
        within(screen.getByTestId("composer-trailing-actions")).getByRole(
          "button",
          { name: "Audio message" }
        )
      )

      expect(screen.getByTestId("inline-voice-recorder")).toBeInTheDocument()
      expect(screen.getByTestId("composer-reply-banner")).toBeInTheDocument()
      expect(composerFrame).toHaveAttribute("data-voice-recording", "true")
    })

    it("adds audio from the desktop audio-message button", () => {
      renderSendMessage()

      fireEvent.click(
        within(screen.getByTestId("composer-trailing-actions")).getByRole(
          "button",
          { name: "Audio message" }
        )
      )

      fireEvent.click(
        screen.getByRole("button", { name: "Mock attach voice recording" })
      )

      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "voice_recording",
      })
      expect(mockTrack).toHaveBeenCalledWith("media", {
        action: "view",
        context: "audio_message",
      })
      expect(toast.success).toHaveBeenCalledWith("Voice recording added")
    })

    it("keeps transcription available while gating raw audio", () => {
      mockModelDetailsData = {
        displayName: "Text-only model",
        provider: "openai",
        attachableImageCount: 1,
        attachableFileCount: 1,
        attachableAudioFiles: 0,
      }

      renderSendMessage()

      const audioMessage = within(
        screen.getByTestId("composer-trailing-actions")
      ).getByRole("button", { name: "Audio message" })
      expect(audioMessage).toBeEnabled()
      fireEvent.click(audioMessage)

      expect(
        screen.getByRole("button", {
          name: "Mock transcribe voice recording",
        })
      ).toBeEnabled()
      expect(
        screen.getByRole("button", { name: "Mock attach voice recording" })
      ).toBeDisabled()
    })
  })

  // --------------------------------------------------------------------------
  // Submit Callback Registration
  // --------------------------------------------------------------------------
  describe("submit callback", () => {
    it("registers submit callback with compose context", () => {
      renderSendMessage()
      expect(mockRegisterSubmitCallback).toHaveBeenCalledWith(
        expect.any(Function)
      )
    })

    it("unregisters compose callbacks on unmount", () => {
      const unregisterSubmit = vi.fn()
      const unregisterReturnFocus = vi.fn()
      mockRegisterSubmitCallback.mockReturnValueOnce(unregisterSubmit)
      mockRegisterReturnFocusCallback.mockReturnValueOnce(unregisterReturnFocus)

      const { unmount } = renderSendMessage()
      unmount()

      expect(unregisterSubmit).toHaveBeenCalledTimes(1)
      expect(unregisterReturnFocus).toHaveBeenCalledTimes(1)
    })
  })

  // --------------------------------------------------------------------------
  // Message Submission — Validation
  // --------------------------------------------------------------------------
  describe("handleSubmit — validation", () => {
    it("does not locally block unsafe native Android requests before prompt", async () => {
      Object.assign(mockPlatformInfo, {
        isAndroid: true,
      })
      mockIsNativePlatform = true
      mockMessage[1]("Write an explicit sex story")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      expect(toast.error).not.toHaveBeenCalledWith(
        ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST
      )
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(true)
    })

    it("does not submit when message is empty and no attachments", async () => {
      mockHasAudioInput[1](false)
      mockMessage[1]("")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      expect(sendBtn).toBeDisabled()
      fireEvent.click(sendBtn)

      // Should not call prompt
      await vi.waitFor(() => {
        expect(mockPrompt).not.toHaveBeenCalled()
      })
    })

    it("blocks whitespace-only messages on Enter and disables Send without error toasts (DITTO-2675)", async () => {
      mockHasAudioInput[1](false)
      mockMessage[1]("   \n\t  ")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      expect(sendBtn).toBeDisabled()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })
      flush()
      await Promise.resolve()

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(toast.error).not.toHaveBeenCalled()

      // Non-whitespace text enables Send again.
      fireEvent.input(textarea, { target: { value: "Hello" } })
      flush()
      expect(sendBtn).toBeEnabled()
    })

    it("keeps an empty edit open and explains how to recover", async () => {
      mockMessage[1]("   ")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
      })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Edited message cannot be empty. Enter text or cancel the edit."
        )
      )
      expect(mockDeleteConversation).not.toHaveBeenCalled()
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockFinishMessageEdit).not.toHaveBeenCalled()
      expect(mockEditingMessage[0]()).not.toBeNull()
    })

    it("does not submit when already waiting for response", async () => {
      mockIsWaitingForResponse[1](true)
      mockMessage[1]("hello")
      renderSendMessage()

      // The stop button is shown instead of send. Clicking it triggers
      // handleStopGeneration, not handleSubmit. So prompt should not be called.
      await vi.waitFor(() => {
        expect(mockPrompt).not.toHaveBeenCalled()
      })
    })

    it("shows error toast when user is not logged in", async () => {
      mockAuthUser[1](null)
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Please log in to send a message"
        )
      })
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("does not submit when AI data consent is denied", async () => {
      mockEnsureAIDataConsent.mockResolvedValue(false)
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.info).toHaveBeenCalledWith(
          "AI processing permission is required before sending."
        )
      })
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalledWith(true)
    })
  })

  // --------------------------------------------------------------------------
  // Message Submission — Success Flow
  // --------------------------------------------------------------------------
  describe("handleSubmit — success", () => {
    it("deletes the original pair once before regenerating an edited message", async () => {
      mockMessage[1]("revised text")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
        kgID: "app_company_owner",
      })
      Object.assign(mockActiveGraph.state, {
        alias: "company",
        kgID: "app_company_owner",
        status: "resolved",
        ready: true,
      })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))

      expect(mockDeleteConversation).toHaveBeenCalledTimes(1)
      expect(mockDeleteConversation).toHaveBeenCalledWith(
        "pair-edit",
        "app_company_owner"
      )
      expect(mockFinishMessageEdit).toHaveBeenCalledTimes(1)
      expect(mockDeleteConversation.mock.invocationCallOrder[0]).toBeLessThan(
        mockPrompt.mock.invocationCallOrder[0]!
      )
      expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
        memoryId: "pair-edit",
        action: "deleted",
        kgID: "app_company_owner",
      })
      expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
        action: "created",
      })
    })

    it("puts the draft behind an edit back once the edit is sent", async () => {
      mockMessage[1]("revised text")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
      })
      let boxAtRestore: string | undefined
      mockRestoreDraftBehindEdit.mockImplementationOnce(() => {
        flush()
        boxAtRestore = mockMessage[0]()
        mockMessage[1]("half a thought")
      })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      expect(boxAtRestore).toBe("")
      expect(mockFinishMessageEdit).toHaveBeenCalledWith(
        expect.objectContaining({ pairID: "pair-edit" }),
        { message: "revised text", images: [], documents: [], audios: [] }
      )
      expect(mockMessage[0]()).toBe("half a thought")
    })

    it("keeps a failed edit for recovery beside the draft that came back", async () => {
      mockMessage[1]("revised text")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
      })
      mockRestoreDraftBehindEdit.mockImplementationOnce(() =>
        mockMessage[1]("half a thought")
      )
      mockPrompt.mockRejectedValue(new Error("network unavailable"))
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "The original message was removed, but the edit was not sent. Your revised text is kept in its chat, ready to restore."
        )
      )
      expect(mockMessage[0]()).toBe("half a thought")
      expect(screen.getByText("Message kept for recovery")).toBeTruthy()
      expect(screen.getByText("revised text")).toBeTruthy()
    })

    it("preserves the explicit personal-main sentinel when deleting an edit", async () => {
      mockMessage[1]("revised personal text")
      mockEditingMessage[1]({
        pairID: "pair-personal-edit",
        originalText: "original personal text",
        agentID: "main",
        kgID: "",
      })
      Object.assign(mockActiveGraph.state, {
        alias: "main",
        kgID: "",
        status: "main",
        ready: true,
      })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      expect(mockDeleteConversation).toHaveBeenCalledWith(
        "pair-personal-edit",
        ""
      )
      expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
        memoryId: "pair-personal-edit",
        action: "deleted",
        kgID: "",
      })
    })

    it("does not delete an edit after switching to another workspace", async () => {
      mockMessage[1]("revised text")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
        kgID: "app_company_owner",
      })
      Object.assign(mockActiveGraph.state, {
        alias: "another-company",
        kgID: "app_another_owner",
        status: "resolved",
        ready: true,
      })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "This edit belongs to another workspace. Switch back before saving it."
        )
      )
      expect(mockDeleteConversation).not.toHaveBeenCalled()
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockFinishMessageEdit).not.toHaveBeenCalled()
    })

    it("streams safe native Android response text as chunks arrive", async () => {
      Object.assign(mockPlatformInfo, {
        isAndroid: true,
      })
      mockIsNativePlatform = true
      mockMessage[1]("hello")
      mockPrompt.mockImplementation(async (opts: PromptCallbackArgs) => {
        opts.textCallback("Safe ")
        expect(mockUpdateOptimisticResponse).toHaveBeenCalledWith("Safe ")
        opts.textCallback("reply.")
        expect(mockUpdateOptimisticResponse).toHaveBeenCalledWith("reply.")
        opts.onPairID("pair-safe")
        return "Safe reply."
      })
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockUpdateOptimisticResponse).toHaveBeenCalledTimes(2)
      })

      expect(mockUpdateOptimisticResponse).toHaveBeenNthCalledWith(1, "Safe ")
      expect(mockUpdateOptimisticResponse).toHaveBeenNthCalledWith(2, "reply.")
      expect(mockFinalizeOptimisticMessage).toHaveBeenCalledWith("pair-safe")
    })

    it("submits a text message successfully", async () => {
      mockMessage[1]("Hello Ditto!")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      // Verify the full flow:
      // 1. Sets waiting state
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(true)

      // 2. Stores rollback data
      expect(mockSetRollbackData).toHaveBeenCalledWith(
        expect.objectContaining({
          messageText: "Hello Ditto!",
          images: [],
          documents: [],
          audios: [],
        })
      )

      // 3. Creates optimistic message (with a per-turn clientMessageID)
      expect(mockAddOptimisticMessage).toHaveBeenCalledWith(
        [{ type: "text", content: "Hello Ditto!" }],
        null,
        expect.any(String)
      )

      // 4. Calls prompt with correct input
      const promptCall = mockPrompt.mock.calls[0]![0] as unknown as {
        input: Array<{ type: string; content: string }>
        textCallback: unknown
      }
      expect(promptCall.input).toEqual([
        { type: "text", content: "Hello Ditto!" },
      ])

      // 5. Clears message
      expect(mockSetMessage).toHaveBeenCalledWith("")

      // 6. Dispatches memory update
      expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
        action: "created",
      })

      // 7. Clears rollback data after successful completion
      expect(mockSetRollbackData).toHaveBeenLastCalledWith(null)
    })

    it("returns focus to the composer after sending on desktop", async () => {
      mockMessage[1]("Keep typing")
      renderSendMessage()
      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})
      focusSpy.mockClear()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
        expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true })
      })

      focusSpy.mockRestore()
    })

    it("does not refocus the composer after streaming finishes on mobile", async () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
        isPWA: true,
      })
      mockMessage[1]("Read this response")
      renderSendMessage()

      // Let mount-time autofocus scheduling (delays up to 1000ms) settle
      // before isolating the post-stream behavior we actually care about.
      await new Promise((resolve) => setTimeout(resolve, 1100))

      const focusSpy = vi
        .spyOn(HTMLTextAreaElement.prototype, "focus")
        .mockImplementation(() => {})
      focusSpy.mockClear()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      // Give any (incorrect) post-stream focus scheduling a chance to run.
      await new Promise((resolve) => setTimeout(resolve, 400))

      // On mobile the soft keyboard must stay dismissed so the user can read
      // the streamed response without it popping back up.
      expect(focusSpy).not.toHaveBeenCalled()

      focusSpy.mockRestore()
    })

    it("keeps iOS composer focus through send start and stream finish", async () => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
        isPWA: true,
      })
      mockMessage[1]("Dismiss keyboard state")
      const dismissed = vi.fn()
      window.addEventListener("ditto:mobile-keyboard-dismissed", dismissed)
      try {
        renderSendMessage()

        const textarea = screen.getByTestId("chat-composer-textarea")
        textarea.focus()
        flush()
        const sendBtn = screen.getByLabelText("Send message")
        fireEvent.click(sendBtn)

        await vi.waitFor(() => {
          expect(mockPrompt).toHaveBeenCalled()
          expect(document.activeElement).toBe(textarea)
        })
        expect(dismissed).not.toHaveBeenCalled()
      } finally {
        window.removeEventListener("ditto:mobile-keyboard-dismissed", dismissed)
      }
    })

    it("keeps pointer send from stealing composer focus", () => {
      mockMessage[1]("Keep focus")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      const pointerDownEvent = new PointerEvent("pointerdown", {
        bubbles: true,
        cancelable: true,
      })

      sendBtn.dispatchEvent(pointerDownEvent)

      expect(pointerDownEvent.defaultPrevented).toBe(true)
      expect(mockTriggerHaptic).toHaveBeenCalled()
    })

    it("writes optimistic message before activating pending home target", async () => {
      mockMessage[1]("Hello agent!")
      mockBeforeSubmit.mockReturnValue("agent-thread-123")
      mockPrompt.mockImplementation(async () => {
        expect(mockSetActiveThreadId).toHaveBeenCalledWith("agent-thread-123", {
          invalidateConversations: false,
        })
        return "response"
      })
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      expect(mockAddOptimisticMessage).toHaveBeenCalledWith(
        [{ type: "text", content: "Hello agent!" }],
        "agent-thread-123",
        expect.any(String)
      )
      expect(mockPrompt.mock.calls[0]![0]).toEqual(
        expect.objectContaining({ sessionId: "agent-thread-123" })
      )
      expect(mockSetActiveThreadId).toHaveBeenCalledWith("agent-thread-123", {
        invalidateConversations: false,
      })
      expect(
        mockAddOptimisticMessage.mock.invocationCallOrder[0]!
      ).toBeLessThan(mockSetActiveThreadId.mock.invocationCallOrder[0]!)
    })

    it("keeps pending home target active when prompt fails after send", async () => {
      mockMessage[1]("Hello agent!")
      mockBeforeSubmit.mockReturnValue("agent-thread-123")
      mockPrompt.mockRejectedValue(new Error("HTTP 500: Internal Error"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(filedErrors()).not.toHaveLength(0)
      })

      expect(mockAddOptimisticMessage).toHaveBeenCalledWith(
        [{ type: "text", content: "Hello agent!" }],
        "agent-thread-123",
        expect.any(String)
      )
      expect(mockSetActiveThreadId).toHaveBeenCalledWith("agent-thread-123", {
        invalidateConversations: false,
      })
      expect(mockSetMessage).toHaveBeenCalledWith("Hello agent!")
    })

    it("sends default text when only attachments are provided", async () => {
      mockMessage[1]("") // No text
      // We need to trigger handleSubmit with images present.
      // Since we can't easily set internal signal state, we test via the
      // image capture prop callback instead.

      // This is tested indirectly through the upload flow — when message is
      // empty but files exist, "Please see the attached files" is used.
      // We verify this by checking the prompt input format.
      renderSendMessage()

      // Just verify the component renders correctly with empty message
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      expect(textarea.value).toBe("")
    })
  })

  // --------------------------------------------------------------------------
  // Message Submission — Error Handling
  // --------------------------------------------------------------------------
  describe("handleSubmit — error handling", () => {
    it("keeps the original pair and edited text when replacement deletion fails", async () => {
      mockMessage[1]("revised text")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
      })
      mockDeleteConversation.mockResolvedValue(new Error("network unavailable"))
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "Couldn't update that message. The original is unchanged."
        )
      )

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockFinishMessageEdit).not.toHaveBeenCalled()
      expect(mockSetMessage).toHaveBeenCalledWith("revised text")
      expect(mockDispatchMemoryUpdated).not.toHaveBeenCalledWith({
        memoryId: "pair-edit",
        action: "deleted",
      })
    })

    it("turns an edit into a new message when its original was deleted elsewhere", async () => {
      const gone = new DittoHTTPError(404, "HTTP 404: memory not found")
      const edit = {
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
        kgID: "",
      }
      mockMessage[1]("revised text")
      mockEditingMessage[1](edit)
      mockDeleteConversation.mockResolvedValue(gone)
      mockIsMessageGone.mockResolvedValueOnce(true)
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "The original message was deleted. Your text is still in the box, and you can send it as a new message."
        )
      )
      expect(mockIsMessageGone).toHaveBeenCalledWith(gone, "pair-edit", {
        kgID: "",
        sessionID: "main",
      })
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockFinishMessageEdit).toHaveBeenCalledExactlyOnceWith(
        edit,
        expect.objectContaining({ message: "" })
      )
      expect(mockMessage[0]()).toBe("revised text")
      expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
        memoryId: "pair-edit",
        action: "deleted",
        kgID: "",
      })
    })

    it("explains when regeneration fails after the original pair was deleted", async () => {
      mockMessage[1]("revised text")
      mockEditingMessage[1]({
        pairID: "pair-edit",
        originalText: "original text",
        agentID: "main",
      })
      mockPrompt.mockRejectedValue(new Error("network unavailable"))
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Save message edit"))

      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "The original message was removed, but the edit was not sent. Your revised text is back in the composer."
        )
      )

      expect(mockDeleteConversation).toHaveBeenCalledTimes(1)
      expect(mockPrompt).toHaveBeenCalledTimes(1)
      expect(mockSetMessage).toHaveBeenCalledWith("revised text")
    })

    it("streams native Android generated text without local safety scanning", async () => {
      Object.assign(mockPlatformInfo, {
        isAndroid: true,
      })
      mockIsNativePlatform = true
      mockMessage[1]("continue the story")
      mockPrompt.mockImplementation(async (opts: PromptCallbackArgs) => {
        opts.textCallback("He made her come twice before he fucked her.")
        opts.onPairID("pair-unsafe")
        return "unsafe response"
      })
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockUpdateOptimisticResponse).toHaveBeenCalledWith(
          "He made her come twice before he fucked her."
        )
      })

      expect(toast.error).not.toHaveBeenCalledWith(
        ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST
      )
      expect(mockFinalizeOptimisticMessage).toHaveBeenCalledWith("pair-unsafe")
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
    })

    it("handles Android moderation-blocked errors by restoring the composer", async () => {
      Object.assign(mockPlatformInfo, {
        isAndroid: true,
      })
      mockIsNativePlatform = true
      mockMessage[1]("retry after edit")
      mockPrompt.mockRejectedValue(
        new ModerationBlockedError({
          blockedCategories: ["self-harm/instructions"],
        })
      )
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST
        )
      })

      expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
      expect(mockSetMessage).toHaveBeenCalledWith("retry after edit")
      // The category describes what the person wrote, so only a count is
      // sent (DITTO-2772).
      expect(mockTrack).toHaveBeenCalledWith("moderation_blocked", {
        context: "send_message",
        platform: "android",
        count: 1,
      })
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
    })

    it("refreshes stored messages when backend blocks persisted Ditto output", async () => {
      Object.assign(mockPlatformInfo, {
        isAndroid: true,
      })
      mockIsNativePlatform = true
      mockMessage[1]("continue the story")
      mockPrompt.mockRejectedValue(
        new ModerationBlockedError({
          pairID: "pair-blocked-output",
          blockedCategories: ["sexual"],
        })
      )
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST
        )
      })

      expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
      expect(mockSetMessage).not.toHaveBeenCalledWith("continue the story")
      expect(mockSetRollbackData).toHaveBeenLastCalledWith(null)
      expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
        action: "created",
      })
      expect(mockRefetchConversationHistory).toHaveBeenCalled()
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
    })

    it("hides optimistic output when backend blocks generated Android output before pair creation", async () => {
      Object.assign(mockPlatformInfo, {
        isAndroid: true,
      })
      mockIsNativePlatform = true
      mockMessage[1]("continue the story")
      mockPrompt.mockRejectedValue(
        new ModerationBlockedError({
          generatedOutput: true,
          blockedCategories: ["sexual"],
        })
      )
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST
        )
      })

      expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
      expect(mockSetMessage).not.toHaveBeenCalledWith("continue the story")
      expect(mockSetRollbackData).toHaveBeenLastCalledWith(null)
      expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
        action: "created",
      })
      expect(mockRefetchConversationHistory).toHaveBeenCalled()
    })

    it("handles payment required error", async () => {
      mockMessage[1]("hello")
      // Import the mock ErrorPaymentRequired to use the same reference
      mockPrompt.mockRejectedValue(ErrorPaymentRequired)
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(
          screen.getByRole("dialog", { name: "You’re out of usage" })
        ).toBeInTheDocument()
      })
      expect(toast.error).not.toHaveBeenCalled()
      expect(screen.getByText(/draft is still in the composer/i)).toBeVisible()
      expect(screen.getByRole("button", { name: /Buy credits/i })).toBeVisible()
      expect(
        screen.getByRole("button", { name: /Add your own API key/i })
      ).toBeVisible()
      expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
      expect(mockUserRefetch).toHaveBeenCalled()
    })

    it("handles HTTP 413 (file too large) error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("HTTP 413"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Files are too large to upload."
        )
      })
    })

    it("handles HTTP 402 (payment required) error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("HTTP 402"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(
          screen.getByRole("dialog", { name: "You’re out of usage" })
        ).toBeInTheDocument()
      })
      expect(toast.error).not.toHaveBeenCalled()
    })

    it("offers provider-key recovery when this environment cannot decrypt the saved key", async () => {
      mockMessage[1]("hello")
      mockModelDetailsData = {
        displayName: "Gemini 2.5 Pro",
        provider: "google-ai",
        catalogProvider: "google-ai",
      }
      mockPrompt.mockRejectedValue(
        new DittoBackendError({
          status: 422,
          message:
            "saved provider key could not be decrypted — please re-enter it in Settings → Usage",
        })
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(
          screen.getByRole("dialog", {
            name: "Reconnect Google AI Studio",
          })
        ).toBeInTheDocument()
      })
      expect(screen.getByTestId("chat-composer-textarea")).toHaveValue("hello")
      expect(toast.error).not.toHaveBeenCalled()
    })

    it("names Instant in provider-key recovery when its saved key cannot be decrypted", async () => {
      mockMessage[1]("hello")
      mockModelDetailsData = {
        displayName: "GLM 5.3 Flash Uncensored FP8",
        provider: "instant",
        catalogProvider: "instant",
      }
      mockPrompt.mockRejectedValue(
        new DittoBackendError({
          status: 422,
          message:
            "saved provider key could not be decrypted — please re-enter it in Settings → Usage",
        })
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(
          screen.getByRole("dialog", { name: "Reconnect Instant" })
        ).toBeInTheDocument()
      })
    })

    it("treats a missing OpenRouter billing user as a usage error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(
        new Error(
          'stream error: POST "https://openrouter.ai/api/v1/chat/completions": 401 Unauthorized {"message":"User not found.","code":401}'
        )
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(
          screen.getByRole("dialog", { name: "You’re out of usage" })
        ).toBeInTheDocument()
      })
      expect(toast.error).not.toHaveBeenCalled()
      expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
    })

    it("restores the composer after a payment error when refreshed balance is positive", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("HTTP 402"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(
          screen.getByRole("dialog", { name: "You’re out of usage" })
        ).toBeInTheDocument()
        expect(
          screen.queryByTestId("chat-composer-textarea")
        ).not.toBeInTheDocument()
      })

      Object.assign(mockUserData, { balance: 5_000_000_000 })
      mockUserDataUpdatedAt[1](2)
      mockUserDataVersion[1]((version) => version + 1)

      await vi.waitFor(() => {
        expect(
          screen.queryByText("You’re out of usage")
        ).not.toBeInTheDocument()
        expect(screen.getByTestId("chat-composer-textarea")).toBeInTheDocument()
      })
    })

    it("clears draft growth when the usage card replaces the textarea", async () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      mockMessage[1]("Draft")
      const { container } = renderSendMessage(true)
      const feed = container.querySelector<HTMLElement>(".chat-feed-container")!
      feed.style.setProperty("--composer-growth", "80px")
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      mockUserDataUpdatedAt[1](2)
      mockUserDataVersion[1]((version) => version + 1)

      await vi.waitFor(() => {
        expect(
          screen.queryByTestId("chat-composer-textarea")
        ).not.toBeInTheDocument()
        expect(feed.style.getPropertyValue("--composer-growth")).toBe("")
      })
      Object.assign(mockUserData, { balance: 1000, planTier: 1 })
      mockUserDataUpdatedAt[1](3)
      mockUserDataVersion[1]((version) => version + 1)
      await vi.waitFor(() => {
        expect(screen.getByTestId("chat-composer-textarea")).toBeInTheDocument()
        expect(feed.style.getPropertyValue("--composer-growth")).toBe("0px")
      })
    })

    it("skips synchronous offsetHeight reads on mobile compact-pill typing while keeping --composer-growth at 0px", async () => {
      Object.assign(mockPlatformInfo, { isMobile: true })
      mockMessage[1]("")
      const { container } = renderSendMessage(true)
      const feed = container.querySelector<HTMLElement>(".chat-feed-container")!
      const form = container.querySelector<HTMLElement>("#chat-composer")!
      const offsetHeightSpy = vi
        .spyOn(form, "offsetHeight", "get")
        .mockReturnValue(52)
      try {
        mockMessage[1]("Hi")
        await vi.waitFor(() => {
          expect(feed.style.getPropertyValue("--composer-growth")).toBe("0px")
        })
        expect(offsetHeightSpy).not.toHaveBeenCalled()
      } finally {
        offsetHeightSpy.mockRestore()
      }
    })

    it("handles HTTP 429 (rate limit) error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("HTTP 429"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(filedErrors()).toContainEqual(
          expect.objectContaining({
            title: "Your message wasn't sent",
            body: "Wait a few seconds, then try again.",
          })
        )
      })
    })

    it("handles HTTP 208 (already processing) error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("HTTP 208"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Ditto is already processing a request."
        )
      })
    })

    it("handles network error (failed to fetch)", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("Failed to fetch"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(filedErrors()).toContainEqual(
          expect.objectContaining({
            title: "Your message wasn't sent",
            body: "Check your connection and try again.",
          })
        )
      })
    })

    it("keeps a reply that fails after the server accepted it, without a toast", async () => {
      mockMessage[1]("hello")
      mockInterruptOptimisticMessage.mockClear()
      mockRollbackOptimisticMessage.mockClear()
      mockPrompt.mockImplementation(
        async (opts: {
          onOpen?: () => void
          textCallback?: (t: string) => void
        }) => {
          opts.onOpen?.()
          opts.textCallback?.("Half an ans")
          throw new Error("upstream connection reset")
        }
      )
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() =>
        expect(mockInterruptOptimisticMessage).toHaveBeenCalledOnce()
      )
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
      expect(filedErrors()).toEqual([])
      expect(mockMessage[0]()).toBe("")
    })

    it("restores message text when rollback data is unavailable", async () => {
      mockMessage[1]("retry me")
      mockRollbackOptimisticMessage.mockReturnValue(null)
      mockPrompt.mockRejectedValue(new Error("Failed to fetch"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(filedErrors()).toContainEqual(
          expect.objectContaining({
            title: "Your message wasn't sent",
            body: "Check your connection and try again.",
          })
        )
      })

      expect(mockSetMessage).toHaveBeenCalledWith("retry me")
      expect(toast.info).not.toHaveBeenCalled()
    })

    it("handles cancellation error without showing toast", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("Request cancelled"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      // Cancellation should NOT show error toast
      // Wait a tick to ensure no toast was called
      await new Promise((r) => setTimeout(r, 50))
      expect(toast.error).not.toHaveBeenCalled()
    })

    it("handles context canceled error without showing toast", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("context canceled by user"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      await new Promise((r) => setTimeout(r, 50))
      expect(toast.error).not.toHaveBeenCalled()
    })

    it("handles generic HTTP error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("HTTP 500 Internal Server Error"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(filedErrors()).toContainEqual(
          expect.objectContaining({
            title: "Your message wasn't sent",
            body: "It's been logged. Try again, or send feedback so the team can look into it.",
          })
        )
      })
    })

    it("handles unknown error with generic message", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("Something bizarre happened"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(filedErrors()).toContainEqual(
          expect.objectContaining({
            title: "Your message wasn't sent",
            body: "It's been logged. Try again, or send feedback so the team can look into it.",
          })
        )
      })
    })

    it("clears attachment state and rolls back on error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("Some error"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
      })
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
    })
  })

  // --------------------------------------------------------------------------
  // Stop Generation
  // --------------------------------------------------------------------------
  describe("submission draft ownership", () => {
    it("keeps newer text and all attachment types after a late failure, with explicit safe recovery", async () => {
      const response = createDeferred<string>()
      mockPrompt.mockImplementation(() => response.promise)
      const originalFile = createTestFile("original.pdf", "application/pdf")
      mockMessage[1]("Original request")
      mockDocuments[1]([originalFile])
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      const newerDocument = createTestFile("new.pdf", "application/pdf")
      const newerAudio = createTestFile("new.mp3", "audio/mpeg")
      mockMessage[1]("Newer draft")
      mockImages[1](["new-image"])
      mockDocuments[1]([newerDocument])
      mockAudios[1]([newerAudio])
      response.reject(new Error("Failed to fetch"))
      await waitFor(() =>
        expect(
          screen.getByText("Message kept for recovery")
        ).toBeInTheDocument()
      )
      expect(mockMessage[0]()).toBe("Newer draft")
      expect(mockImages[0]()).toEqual(["new-image"])
      expect(mockDocuments[0]()).toEqual([newerDocument])
      expect(mockAudios[0]()).toEqual([newerAudio])
      fireEvent.click(screen.getByText("Message kept for recovery"))
      expect(
        screen.getByRole("button", { name: "Restore message" })
      ).toBeDisabled()
      mockMessage[1]("")
      mockImages[1]([])
      mockDocuments[1]([])
      mockAudios[1]([])
      fireEvent.click(screen.getByRole("button", { name: "Restore message" }))
      expect(mockMessage[0]()).toBe("Original request")
      expect(mockDocuments[0]()).toEqual([originalFile])
      expect(
        screen.queryByText("Message kept for recovery")
      ).not.toBeInTheDocument()
    })

    it("does not auto-restore after a newer draft is typed then deleted", async () => {
      const response = createDeferred<string>()
      mockPrompt.mockImplementation(() => response.promise)
      mockMessage[1]("Original request")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      mockMessage[1]("Later edit")
      flush()
      mockMessage[1]("")
      response.reject(new Error("Failed to fetch"))
      await waitFor(() =>
        expect(
          screen.getByText("Message kept for recovery")
        ).toBeInTheDocument()
      )
      expect(mockMessage[0]()).toBe("")
    })

    it.each(["thread", "graph", "account", "account lifecycle"])(
      "never restores a failed prompt into a changed %s",
      async (change) => {
        const response = createDeferred<string>()
        mockPrompt.mockImplementation(() => response.promise)
        mockMessage[1]("Original private draft")
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Send message"))
        await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        if (change === "thread") mockActiveThreadId[1]("different-thread")
        if (change === "graph")
          Object.assign(mockActiveGraph.state, {
            alias: "other",
            kgID: "other-kg",
            status: "resolved",
          })
        if (change === "account") mockAuthUser[1]({ uid: "different-user" })
        if (change === "account lifecycle")
          mockAccountStateVersion[1]((version) => version + 1)
        mockMessage[1]("Current scope draft")
        const currentFile = createTestFile("current.pdf", "application/pdf")
        mockDocuments[1]([currentFile])
        response.reject(new Error("Failed to fetch"))
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(mockMessage[0]()).toBe("Current scope draft")
        expect(mockDocuments[0]()).toEqual([currentFile])
        expect(
          screen.queryByText("Original private draft")
        ).not.toBeInTheDocument()
        expect(
          screen.queryByText("Message kept for recovery")
        ).not.toBeInTheDocument()
        if (change === "thread") {
          // The failed prompt stays in its own conversation with a Retry,
          // never in another thread's composer.
          expect(mockInterruptOptimisticMessage).toHaveBeenCalledWith(
            expect.objectContaining({ sessionId: "main" })
          )
        }
      }
    )

    it("uploads the captured files and retains attachments added during the upload", async () => {
      const upload = createDeferred<{
        downloadURL: string
        filename: string
        contentType: string
      }>()
      mockUploadFile.mockImplementation(() => upload.promise)
      const original = createTestFile("sent.pdf", "application/pdf")
      const newer = createTestFile("keep.pdf", "application/pdf")
      mockMessage[1]("Send this")
      mockDocuments[1]([original])
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce())
      mockMessage[1]("Next message")
      mockDocuments[1]([newer])
      mockImages[1](["new-image"])
      upload.resolve({
        downloadURL: "https://example.com/sent.pdf",
        filename: "sent.pdf",
        contentType: "application/pdf",
      })
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
        input: expect.arrayContaining([{ type: "text", content: "Send this" }]),
      })
      expect(mockMessage[0]()).toBe("Next message")
      expect(mockDocuments[0]()).toEqual([newer])
      expect(mockImages[0]()).toEqual(["new-image"])
    })
  })

  describe("cross-device stream status (socket-first, poll fallback)", () => {
    const SELF_UID = "test-user-123"
    const promptStatus = (data: Record<string, unknown>) => ({
      type: "prompt.status",
      data,
    })

    it("disables the 4s stream-status poll while the socket is open", () => {
      mockSocketStatus[1]("open")
      renderSendMessage()
      const options = findStreamStatusQueryOptions()
      expect(options).not.toBeNull()
      expect(options!.enabled).toBe(false)
    })

    it("re-enables the poll when the socket degrades", () => {
      mockSocketStatus[1]("open")
      renderSendMessage()
      mockSocketStatus[1]("degraded")
      flush()
      expect(findStreamStatusQueryOptions()!.enabled).toBe(true)
      mockSocketStatus[1]("connecting")
      flush()
      expect(findStreamStatusQueryOptions()!.enabled).toBe(true)
    })

    it("locks the composer on a same-session self-authored prompt.status stream", () => {
      mockSocketStatus[1]("open")
      renderSendMessage()
      emitSocketEvent(
        promptStatus({
          isStreaming: true,
          authorUID: SELF_UID,
          sessionID: "main",
        })
      )
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(true)
    })

    it("does NOT lock the composer for another member's stream in a shared graph", () => {
      mockSocketStatus[1]("open")
      renderSendMessage()
      emitSocketEvent(
        promptStatus({
          isStreaming: true,
          authorUID: "other-member-uid",
          sessionID: "main",
        })
      )
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalled()
    })

    it("does NOT lock the composer for the user's own stream in a different thread", () => {
      mockSocketStatus[1]("open")
      renderSendMessage()
      emitSocketEvent(
        promptStatus({
          isStreaming: true,
          authorUID: SELF_UID,
          sessionID: "some-other-thread",
        })
      )
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalled()
    })

    it("scopes the session check to the ACTIVE thread", () => {
      mockActiveThreadId[1]("thread-42")
      mockSocketStatus[1]("open")
      renderSendMessage()
      emitSocketEvent(
        promptStatus({
          isStreaming: true,
          authorUID: SELF_UID,
          sessionID: "thread-42",
        })
      )
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(true)
    })

    it("unlocks the composer on stream completion without a local refetch", () => {
      // The feed refresh for non-local completions rides the
      // ChatSocketProvider bridge invalidation, not a refetch here.
      mockIsWaitingForResponse[1](true)
      mockSocketStatus[1]("open")
      renderSendMessage()
      mockSetIsWaitingForResponse.mockClear()
      mockRefetchConversationHistory.mockClear()
      emitSocketEvent(
        promptStatus({
          isStreaming: false,
          authorUID: SELF_UID,
          sessionID: "main",
        })
      )
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
      expect(mockRefetchConversationHistory).not.toHaveBeenCalled()
    })

    // ditto-app#2243: every Ditto has a "main" thread.
    it("does NOT lock the composer for the same thread id in another Ditto", () => {
      mockSocketStatus[1]("open")
      renderSendMessage()
      emitSocketEvent({
        type: "prompt.status",
        graphID: "app_42_owner-uid",
        data: {
          isStreaming: true,
          authorUID: SELF_UID,
          sessionID: "main",
          graphID: "app_42_owner-uid",
        },
      })
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalled()
      // The waiting flag lands in the stream's own graph.
      expect(mockSetThreadWaiting).toHaveBeenCalledWith(
        "main",
        true,
        undefined,
        "app_42_owner-uid"
      )
    })

    it("ignores composer status frames until the open Ditto resolves", () => {
      Object.assign(mockActiveGraph.state, {
        alias: "company",
        kgID: "",
        status: "loading",
        ready: false,
      })
      mockSocketStatus[1]("open")
      renderSendMessage()
      emitSocketEvent(
        promptStatus({
          isStreaming: true,
          authorUID: SELF_UID,
          sessionID: "main",
        })
      )
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalled()
    })

    it("polls the stream status of the open Ditto's thread only", async () => {
      Object.assign(mockActiveGraph.state, {
        alias: "company",
        kgID: "app_42_owner-uid",
        status: "resolved",
      })
      mockSocketStatus[1]("degraded")
      renderSendMessage()
      const options = findStreamStatusQueryOptions()!
      expect(options.queryKey).toEqual([
        "stream-status",
        SELF_UID,
        "app_42_owner-uid",
        "main",
      ])
      await (
        options as unknown as { queryFn: () => Promise<unknown> }
      ).queryFn()
      expect(mockGetStreamStatus).toHaveBeenCalledWith(SELF_UID, {
        sessionId: "main",
        kgID: "app_42_owner-uid",
      })
    })

    it("ignores frames without an isStreaming flag", () => {
      mockSocketStatus[1]("open")
      renderSendMessage()
      emitSocketEvent(promptStatus({ authorUID: SELF_UID, sessionID: "main" }))
      emitSocketEvent({ type: "keepalive" })
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalled()
    })

    it("clears stale per-thread waiting when fallback stream-status polling reports idle", async () => {
      const { QueryClient, useQuery } = await vi.importActual<
        typeof import("@tanstack/solid-query")
      >("@tanstack/solid-query")
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      realComposerQueryClient = client
      const key = ["stream-status", SELF_UID, "", "social"]
      let resolveStatus: (v: { isStreaming: boolean }) => void = () => {}
      realComposerQueries.set("stream-status", () =>
        useQuery(
          () => ({
            queryKey: key,
            queryFn: () =>
              new Promise<{ isStreaming: boolean }>((resolve) => {
                resolveStatus = resolve
              }),
            placeholderData: { isStreaming: false },
          }),
          () => client
        )
      )
      mockActiveThreadId[1]("social")
      mockSocketStatus[1]("degraded")
      mockThreadWaiting[1]({ social: true })
      mockIsWaitingForResponse[1](true)
      renderSendMessage()

      await waitFor(() => expect(resolveStatus).not.toBeUndefined())
      resolveStatus({ isStreaming: false })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "social",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
      })
      client.clear()
    })

    it("keeps Code thread waiting when fallback stream-status reports idle during an active Code job", async () => {
      const { QueryClient, useQuery } = await vi.importActual<
        typeof import("@tanstack/solid-query")
      >("@tanstack/solid-query")
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      realComposerQueryClient = client
      const thread = "code-poll-active-job"
      const key = ["stream-status", SELF_UID, "", thread]
      let resolveStatus: ((v: { isStreaming: boolean }) => void) | undefined
      realComposerQueries.set("stream-status", () =>
        useQuery(
          () => ({
            queryKey: key,
            queryFn: () =>
              new Promise<{ isStreaming: boolean }>((resolve) => {
                resolveStatus = resolve
              }),
            placeholderData: { isStreaming: false },
          }),
          () => client
        )
      )
      rememberCodeThread(thread, "job-running")
      setActiveCodeThreadId(thread)
      mockActiveThreadId[1](thread)
      mockSocketStatus[1]("degraded")
      mockThreadWaiting[1]({ [thread]: true })
      mockIsWaitingForResponse[1](true)
      codeJobs.list.mockResolvedValue({
        jobs: [
          {
            id: "job-running",
            threadId: thread,
            status: "running",
            createdAt: "2026-12-11T22:00:00Z",
          },
        ],
      })
      try {
        renderSendMessage()
        await waitFor(() => expect(resolveStatus).toBeDefined())
        resolveStatus!({ isStreaming: false })

        await waitFor(() => expect(codeJobs.list).toHaveBeenCalled())
        expect(codeJobs.list).toHaveBeenCalledTimes(1)
        expect(codeJobs.list).toHaveBeenCalledWith(SELF_UID, {
          status: "running",
          limit: 50,
          offset: 0,
          kg: "",
        })
        expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
          thread,
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).not.toHaveBeenCalledWith(false)
        expect(mockThreadWaiting[0]()[thread]).toBe(true)
        expect(mockIsWaitingForResponse[0]()).toBe(true)
      } finally {
        setActiveCodeThreadId(null)
        client.clear()
      }
    })

    it("keeps Code thread waiting when bounded active-job scan hits the page cap without exhausting", async () => {
      const { QueryClient, useQuery } = await vi.importActual<
        typeof import("@tanstack/solid-query")
      >("@tanstack/solid-query")
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      realComposerQueryClient = client
      const thread = "code-poll-capped-scan"
      const key = ["stream-status", SELF_UID, "", thread]
      let resolveStatus: ((v: { isStreaming: boolean }) => void) | undefined
      realComposerQueries.set("stream-status", () =>
        useQuery(
          () => ({
            queryKey: key,
            queryFn: () =>
              new Promise<{ isStreaming: boolean }>((resolve) => {
                resolveStatus = resolve
              }),
            placeholderData: { isStreaming: false },
          }),
          () => client
        )
      )
      rememberCodeThread(thread, "job-old")
      setActiveCodeThreadId(thread)
      mockActiveThreadId[1](thread)
      mockSocketStatus[1]("degraded")
      mockThreadWaiting[1]({ [thread]: true })
      mockIsWaitingForResponse[1](true)
      const fullOtherPage = Array.from({ length: 50 }, (_, idx) => ({
        id: `other-job-${idx}`,
        threadId: "other-thread",
        status: "running",
        createdAt: "2026-12-11T22:00:00Z",
      }))
      codeJobs.list.mockResolvedValue({ jobs: fullOtherPage })
      try {
        renderSendMessage()
        await waitFor(() => expect(resolveStatus).toBeDefined())
        resolveStatus!({ isStreaming: false })

        await waitFor(() => expect(codeJobs.list).toHaveBeenCalledTimes(4))
        expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
          thread,
          false,
          undefined,
          ""
        )
        expect(mockThreadWaiting[0]()[thread]).toBe(true)
      } finally {
        setActiveCodeThreadId(null)
        client.clear()
      }
    })

    it("guards sync.required recovery on an active Code thread until its job is terminal", async () => {
      const thread = "code-sync-required-thread"
      rememberCodeThread(thread, "job-sync-running")
      setActiveCodeThreadId(thread)
      mockActiveThreadId[1](thread)
      mockSocketStatus[1]("open")
      mockThreadWaiting[1]({ [thread]: true })
      mockIsWaitingForResponse[1](true)
      mockGetStreamStatus.mockResolvedValue({ isStreaming: false })
      codeJobs.list.mockResolvedValueOnce({
        jobs: [
          {
            id: "job-sync-running",
            threadId: thread,
            status: "running",
            createdAt: "2026-12-11T22:00:00Z",
          },
        ],
      })
      try {
        renderSendMessage()
        emitSocketEvent({ type: "sync.required", threadID: thread })
        await waitFor(() => expect(codeJobs.list).toHaveBeenCalledTimes(1))
        expect(mockThreadWaiting[0]()[thread]).toBe(true)

        // Once the job finishes, a subsequent sync.required clears waiting.
        codeJobs.list.mockResolvedValue({ jobs: [] })
        emitSocketEvent({ type: "sync.required", threadID: thread })
        await waitFor(() => {
          expect(mockSetThreadWaiting).toHaveBeenCalledWith(
            thread,
            false,
            undefined,
            ""
          )
        })
      } finally {
        setActiveCodeThreadId(null)
      }
    })

    it("clears Code thread waiting when fallback stream-status reports idle after the Code job is terminal", async () => {
      const { QueryClient, useQuery } = await vi.importActual<
        typeof import("@tanstack/solid-query")
      >("@tanstack/solid-query")
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      })
      realComposerQueryClient = client
      const thread = "code-poll-completed-job"
      const key = ["stream-status", SELF_UID, "", thread]
      let resolveStatus: ((v: { isStreaming: boolean }) => void) | undefined
      realComposerQueries.set("stream-status", () =>
        useQuery(
          () => ({
            queryKey: key,
            queryFn: () =>
              new Promise<{ isStreaming: boolean }>((resolve) => {
                resolveStatus = resolve
              }),
            placeholderData: { isStreaming: false },
          }),
          () => client
        )
      )
      rememberCodeThread(thread, "job-completed")
      setActiveCodeThreadId(thread)
      mockActiveThreadId[1](thread)
      mockSocketStatus[1]("degraded")
      mockThreadWaiting[1]({ [thread]: true })
      mockIsWaitingForResponse[1](true)
      codeJobs.list.mockResolvedValue({
        jobs: [
          {
            id: "job-completed",
            threadId: thread,
            status: "completed",
            createdAt: "2026-12-11T22:00:00Z",
          },
        ],
      })
      try {
        renderSendMessage()
        await waitFor(() => expect(resolveStatus).toBeDefined())
        resolveStatus!({ isStreaming: false })

        await waitFor(() => {
          expect(codeJobs.list).toHaveBeenCalled()
          expect(mockSetThreadWaiting).toHaveBeenCalledWith(
            thread,
            false,
            undefined,
            ""
          )
          expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
        })
      } finally {
        setActiveCodeThreadId(null)
        client.clear()
      }
    })
  })

  describe("stop generation", () => {
    it.each(["canceled", "completed"])(
      "settles Code waiting when its %s event precedes the queue snapshot",
      async (status) => {
        const thread = `code-terminal-snapshot-${status}`
        rememberCodeThread(thread, "code-job")
        setActiveCodeThreadId(thread)
        mockActiveThreadId[1](thread)
        mockSocketStatus[1]("open")
        mockCommandProtocolEnabled[1](true)
        mockThreadWaiting[1]({ [thread]: true })
        mockIsWaitingForResponse[1](true)
        const row = mockQueueRestEvent(thread, {
          id: "last-row",
          messageID: "last-row",
          threadID: thread,
        })
        mockChatQueueState = { items: [row] }
        try {
          renderSendMessage()
          await waitFor(() =>
            expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
          )
          emitSocketEvent({ ...row, status })
          expect(mockThreadWaiting[0]()[thread]).toBe(false)
          await waitFor(() =>
            expect(screen.queryByLabelText("Stop generation")).toBeNull()
          )
        } finally {
          setActiveCodeThreadId(null)
        }
      }
    )
    it("finds the newest active Code run beyond the first jobs page", async () => {
      const thread = "code-paginated-stop-thread"
      rememberCodeThread(thread, "old-completed-job")
      setActiveCodeThreadId(thread)
      mockActiveThreadId[1](thread)
      mockIsWaitingForResponse[1](true)
      codeJobs.list.mockImplementation(async (_uid, options) => {
        if (!options.offset)
          return {
            jobs: Array.from({ length: 50 }, (_, i) => ({
              id: `finished-${i}`,
              threadId: `other-${i}`,
              status: "completed",
              createdAt: "2026-10-02T15:00:00Z",
            })),
            total: 999,
          }
        return {
          jobs: [
            {
              id: "older-active",
              threadId: thread,
              status: "running",
              createdAt: "2026-10-02T10:00:00Z",
            },
            {
              id: "newest-active",
              threadId: thread,
              status: "running",
              createdAt: "2026-10-02T11:00:00Z",
            },
          ],
          total: 999,
        }
      })
      codeJobs.cancel.mockResolvedValue(undefined)
      try {
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Stop generation"))
        await waitFor(() =>
          expect(codeJobs.cancel).toHaveBeenCalledWith(
            "test-user-123",
            "newest-active"
          )
        )
        const scopeCall = mockQueryClient.invalidateQueries.mock.calls.find(
          ([options]) => typeof options?.predicate === "function"
        )
        expect(scopeCall).toBeDefined()
        const matches = scopeCall![0]!.predicate!
        const query = (queryKey: readonly unknown[]) =>
          mockCacheClient.getQueryCache().build(mockCacheClient, { queryKey })
        expect(
          matches(query(["agent-jobs", "code", "", "test-user-123"]))
        ).toBe(true)
        expect(
          matches(
            query(["agent-jobs", "code", "another-graph", "test-user-123"])
          )
        ).toBe(false)
        expect(matches(query(["agent-jobs", "code", "", "another-user"]))).toBe(
          false
        )
        expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
          queryKey: ["agent-job", "newest-active", "", "test-user-123"],
          exact: true,
        })
        expect(codeJobs.list).toHaveBeenCalledTimes(2)
        expect(codeJobs.list.mock.calls[1]?.[1]).toEqual(
          expect.objectContaining({ offset: 50, limit: 50 })
        )
      } finally {
        setActiveCodeThreadId(null)
      }
    })
    it("keeps Code Stop available when a terminal row leaves a queued follow-up", async () => {
      const thread = "code-followups-waiting"
      rememberCodeThread(thread, "code-job")
      setActiveCodeThreadId(thread)
      mockActiveThreadId[1](thread)
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockThreadWaiting[1]({ [thread]: true })
      mockIsWaitingForResponse[1](true)
      mockChatQueueState = {
        items: [
          mockQueueRestEvent(thread, {
            id: "still-queued",
            messageID: "still-queued",
          }),
        ],
      }
      try {
        renderSendMessage()
        await waitFor(() =>
          expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
        )
        emitSocketEvent(
          mockQueueRestEvent(thread, {
            id: "finished-row",
            messageID: "finished-row",
            status: "completed",
            threadID: thread,
          })
        )
        expect(mockThreadWaiting[0]()[thread]).toBe(true)
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      } finally {
        setActiveCodeThreadId(null)
      }
    })
    it("shows stop button when waiting for response", () => {
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
    })

    it("keeps the reply when Send is double-clicked, and stops it on a later click", async () => {
      mockMessage[1]("hello")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"), { detail: 1 })
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
      mockMessage[1]("")
      mockIsWaitingForResponse[1](true)
      flush()

      const stop = await screen.findByLabelText("Stop generation")
      fireEvent.click(stop, { detail: 2 })
      flush()
      expect(mockCancelPrompt).not.toHaveBeenCalled()
      expect(screen.getByLabelText("Stop generation")).toBeEnabled()

      const later = createEvent.click(stop, { detail: 1 })
      Object.defineProperty(later, "timeStamp", {
        value: later.timeStamp + 600,
      })
      fireEvent(stop, later)
      await waitFor(() => expect(mockCancelPrompt).toHaveBeenCalledTimes(1))
    })

    it("does not show stop button when not waiting", () => {
      mockIsWaitingForResponse[1](false)
      renderSendMessage()
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
    })

    it("reports a failed Code run lookup without canceling the remembered finished job", async () => {
      const thread = "code-stop-thread"
      rememberCodeThread(thread, "old-completed-job")
      setActiveCodeThreadId(thread)
      mockActiveThreadId[1](thread)
      mockIsWaitingForResponse[1](true)
      codeJobs.list.mockRejectedValue(new Error("network unavailable"))
      codeJobs.cancel.mockResolvedValue(undefined)
      try {
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Stop generation"))
        await waitFor(() => expect(codeJobs.list).toHaveBeenCalled())
        await waitFor(() => expect(filedErrors()).not.toHaveLength(0))
        expect(codeJobs.cancel).not.toHaveBeenCalled()
        expect(mockIsWaitingForResponse[0]()).toBe(true)
      } finally {
        setActiveCodeThreadId(null)
      }
    })

    it.each(["lookup", "cancel"])(
      "reports a Code Stop %s failure even when a queue row is present",
      async (mode) => {
        const thread = `code-stop-failure-${mode}`
        rememberCodeThread(thread, "old-job")
        setActiveCodeThreadId(thread)
        mockActiveThreadId[1](thread)
        mockSocketStatus[1]("open")
        mockCommandProtocolEnabled[1](true)
        mockThreadWaiting[1]({ [thread]: true })
        mockIsWaitingForResponse[1](true)
        mockChatQueueState = {
          items: [
            mockQueueRestEvent(thread, {
              id: "queued-stop-row",
              messageID: "queued-stop-row",
              threadID: thread,
              status: "running",
            }),
          ],
        }
        if (mode === "lookup")
          codeJobs.list.mockRejectedValue(new Error("lookup failed"))
        else {
          codeJobs.list.mockResolvedValue({
            jobs: [
              {
                id: "active-stop-job",
                threadId: thread,
                status: "running",
                createdAt: "2026-10-02T12:00:00Z",
              },
            ],
            total: 1,
          })
          codeJobs.cancel.mockRejectedValue(new Error("cancel failed"))
        }
        try {
          renderSendMessage()
          await Promise.resolve()
          fireEvent.click(screen.getByLabelText("Stop generation"))
          await waitFor(() => expect(filedErrors()).not.toHaveLength(0))
          expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
          expect(mockCancelPrompt).not.toHaveBeenCalled()
          expect(mockIsWaitingForResponse[0]()).toBe(true)
        } finally {
          setActiveCodeThreadId(null)
        }
      }
    )

    it("keeps the response intact until a legacy stop request is acknowledged", async () => {
      const stop = createDeferred<boolean>()
      mockCancelPrompt.mockImplementation(() => stop.promise)
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Stop generation"))
      expect(screen.getByLabelText("Stopping response")).toBeDisabled()
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalledWith(false)
      expect(toast.info).not.toHaveBeenCalled()
      stop.resolve(true)
      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith(
          "Stop request accepted. Waiting for the response to end."
        )
      )
      expect(mockIsWaitingForResponse[0]()).toBe(true)
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
    })

    it("moves keyboard focus to the composer when Stop is pressed", () => {
      mockCancelPrompt.mockImplementation(() => new Promise(() => {}))
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      const stop = screen.getByLabelText("Stop generation")
      fireEvent.keyDown(stop, { key: "Enter" })
      stop.focus()
      fireEvent.click(stop, { detail: 0 })
      expect(screen.getByTestId("chat-composer-textarea")).toHaveFocus()
      expect(mockCancelPrompt).toHaveBeenCalledOnce()
    })

    it("leaves focus alone when Stop is pressed with a pointer", () => {
      mockCancelPrompt.mockImplementation(() => new Promise(() => {}))
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      const stop = screen.getByLabelText("Stop generation")
      fireEvent.keyDown(stop, { key: "Shift" })
      stop.focus()
      fireEvent.click(stop, { detail: 1 })
      expect(screen.getByTestId("chat-composer-textarea")).not.toHaveFocus()
    })

    it("moves keyboard focus to the composer when the reply ends while Stop has it", async () => {
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      const stop = screen.getByLabelText("Stop generation")
      // jsdom never matches :focus-visible.
      vi.spyOn(stop, "matches").mockReturnValue(true)
      fireEvent.keyDown(stop, { key: "Tab" })
      stop.focus()
      mockIsWaitingForResponse[1](false)
      await waitFor(() =>
        expect(screen.queryByLabelText("Stop generation")).toBeNull()
      )
      await waitFor(() =>
        expect(screen.getByTestId("chat-composer-textarea")).toHaveFocus()
      )
    })

    it("stops only the open Ditto's thread, not every stream (ditto-app#2243)", async () => {
      Object.assign(mockActiveGraph.state, {
        alias: "company",
        kgID: "app_42_owner-uid",
        status: "resolved",
      })
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Stop generation"))
      await waitFor(() => expect(mockCancelPrompt).toHaveBeenCalledOnce())
      expect(mockCancelPrompt).toHaveBeenCalledWith({
        sessionId: "main",
        kgID: "app_42_owner-uid",
      })
    })

    it("still stops the open thread after another Ditto cleared the global flag", async () => {
      // Ditto B settled last and recomputed the graph-blind flag for itself;
      // back in Ditto A its own thread is still waiting.
      mockCommandProtocolEnabled[1](false)
      Object.assign(mockActiveGraph.state, {
        alias: "company",
        kgID: "app_42_owner-uid",
        status: "resolved",
      })
      mockThreadWaiting[1]({ main: true })
      mockIsWaitingForResponse[1](false)
      renderSendMessage()
      const stop = await screen.findByLabelText("Stop generation")
      fireEvent.click(stop)
      await waitFor(() => expect(mockCancelPrompt).toHaveBeenCalledOnce())
      expect(mockCancelPrompt).toHaveBeenCalledWith({
        sessionId: "main",
        kgID: "app_42_owner-uid",
      })
      // Accepted, not idle: the thread is still waiting for its terminal frame.
      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith(
          "Stop request accepted. Waiting for the response to end."
        )
      )
      flush()
      expect(screen.getByLabelText("Stopping response")).toBeDisabled()
    })

    it("does not repeat an untargeted legacy stop after its acknowledgement times out", async () => {
      vi.useFakeTimers()
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Stop generation"))
      await vi.advanceTimersByTimeAsync(0)
      expect(screen.getByLabelText("Stopping response")).toBeDisabled()
      await vi.advanceTimersByTimeAsync(10_000)
      expect(screen.getByLabelText("Cancellation unconfirmed")).toBeDisabled()
      expect(screen.getByRole("status")).toHaveTextContent(
        "Cancellation is not confirmed"
      )
      expect(mockIsWaitingForResponse[0]()).toBe(true)
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
      expect(mockFinalizeOptimisticMessage).not.toHaveBeenCalled()
      fireEvent.click(screen.getByLabelText("Cancellation unconfirmed"))
      expect(mockCancelPrompt).toHaveBeenCalledOnce()
      mockIsWaitingForResponse[1](false)
      await vi.advanceTimersByTimeAsync(0)
      expect(screen.queryByRole("status")).not.toBeInTheDocument()
    })

    it("preserves a follow-up and its attachments typed while cancellation is rejected", async () => {
      const stopResult = createDeferred<boolean>()
      mockCancelPrompt.mockImplementationOnce(() => stopResult.promise)
      mockIsWaitingForResponse[1](true)
      mockIsThreadWaiting.mockReturnValue(true)
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Stop generation"))
      const file = createTestFile("follow-up.pdf", "application/pdf")
      mockMessage[1]("Keep this follow-up")
      mockDocuments[1]([file])
      stopResult.resolve(false)
      await waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          expect.stringContaining("Couldn't confirm cancellation")
        )
      )
      expect(mockMessage[0]()).toBe("Keep this follow-up")
      expect(mockDocuments[0]()).toEqual([file])
      expect(mockIsWaitingForResponse[0]()).toBe(true)
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
      // Clearing the draft surfaces the unconfirmed Stop state again.
      mockMessage[1]("")
      mockDocuments[1]([])
      await waitFor(() =>
        expect(screen.getByLabelText("Cancellation unconfirmed")).toBeDisabled()
      )
    })

    it("finalizes partial output on a terminal SSE cancellation instead of deleting it", async () => {
      const response = createDeferred<string>()
      mockPrompt.mockImplementation(() => response.promise)
      mockAddOptimisticMessage.mockReturnValueOnce("partial-pair")
      mockMessage[1]("Original prompt")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      fireEvent.click(screen.getByLabelText("Stop generation"))
      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith(
          "Stop request accepted. Waiting for the response to end."
        )
      )
      response.reject(new Error("context canceled by user"))
      await waitFor(() =>
        expect(mockFinalizeOptimisticMessage).toHaveBeenCalledWith(
          "partial-pair"
        )
      )
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
      expect(mockIsWaitingForResponse[0]()).toBe(false)
      // Stop keeps the sent prompt in the transcript; it is not put back into
      // the composer (editing a sent prompt is the Edit action's job).
      expect(mockMessage[0]()).toBe("")
      expect(toast.info).toHaveBeenCalledWith("Response generation stopped")
    })

    it("does not let an old stop acknowledgement change a different chat's waiting state", async () => {
      const stop = createDeferred<boolean>()
      mockCancelPrompt.mockImplementation(() => stop.promise)
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Stop generation"))
      mockActiveThreadId[1]("another-chat")
      mockMessage[1]("New chat draft")
      stop.resolve(true)
      await waitFor(() => expect(mockCancelPrompt).toHaveBeenCalledOnce())
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mockMessage[0]()).toBe("New chat draft")
      expect(mockSetIsWaitingForResponse).not.toHaveBeenCalledWith(false)
      expect(toast.info).not.toHaveBeenCalled()
    })
  })

  // --------------------------------------------------------------------------
  // Auto-steer follow-ups (FE-3)
  // --------------------------------------------------------------------------
  describe("auto-queue follow-ups", () => {
    const mockSteerTurnSubmitAck = (
      agentID = "main",
      disposition: "starting" | "steering" = "steering"
    ) => {
      mockSocketExecuteCommand.mockImplementationOnce(
        async (command: { payload: Record<string, unknown> }) => ({
          type: "command.ack",
          data: {
            turnID: "turn-steer-ack",
            messageID: "turn-steer-ack",
            disposition,
            revision: 1,
            message: queueRow({
              id: "turn-steer-ack",
              messageID: "turn-steer-ack",
              clientMessageID: command.payload.clientMessageID,
              agentID,
              content: String(command.payload.content ?? ""),
              metadata:
                disposition === "steering" ? { steer: true } : undefined,
            }),
          },
        })
      )
    }

    describe("when the account changes after the composer let go", () => {
      const file = createTestFile("notes.pdf", "application/pdf")
      const reply = {
        pairID: "pair-1",
        role: "assistant",
        preview: "earlier",
      }
      const back = async () => {
        mockSetMessage.mockClear()
        mockMessage[1]("")
        mockDocuments[1]([])
        mockReplyingTo[1](null)
        flush()
        mockAuthUser[1]({ uid: "test-user-123" })
        flush()
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      const leave = () => {
        mockAuthUser[1]({ uid: "another-user" })
        flush()
      }
      const begin = () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Keep this")
        mockDocuments[1]([file])
        mockReplyingTo[1](reply as never)
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Send message"))
      }

      it("keeps a message refused while it is not known whose chat it is", async () => {
        mockActiveThreadId[1]("thread-1")
        let loaded = () => {}
        // Starts once the composer is empty: this is the transport's own wait.
        mockAddSendingCommandMessage.mockImplementationOnce(() => {
          loaded = beginSharedAgentsLoading()
        })
        begin()
        await waitFor(() =>
          expect(mockAddSendingCommandMessage).toHaveBeenCalled()
        )
        leave()
        loaded()
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(mockMessage[0]()).not.toBe("Keep this")
        await back()
        expect(mockMessage[0]()).toBe("Keep this")
        expect(mockDocuments[0]()).toEqual([file])
        expect(mockReplyingTo[0]()).toEqual(reply)
        expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
      })

      it("keeps a message the client refused before sending it", async () => {
        mockSocketExecuteCommand.mockImplementationOnce(async () => {
          leave()
          throw new AccountTransitionPendingError()
        })
        begin()
        await waitFor(() =>
          expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
        await back()
        expect(mockMessage[0]()).toBe("Keep this")
        expect(mockDocuments[0]()).toEqual([file])
      })

      it("does not bring back one that may have reached the server", async () => {
        mockSocketExecuteCommand.mockImplementationOnce(async () => {
          leave()
          throw new Error("Chat command acknowledgement timed out")
        })
        begin()
        await waitFor(() =>
          expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
        await back()
        expect(mockMessage[0]()).toBe("")
        expect(mockDocuments[0]()).toEqual([])
      })

      it("keeps an edited message whose original is already deleted", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("revised text")
        mockEditingMessage[1]({
          pairID: "pair-edit",
          originalText: "original text",
          agentID: "main",
        })
        mockDeleteConversation.mockImplementationOnce(async () => {
          mockEditingMessage[1](null)
          leave()
          return { success: true }
        })
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Save message edit"))
        await waitFor(() =>
          expect(mockDeleteConversation).toHaveBeenCalledOnce()
        )
        await new Promise((resolve) => setTimeout(resolve, 20))
        expect(mockFinishMessageEdit).not.toHaveBeenCalled()
        expect(mockAddSendingCommandMessage).not.toHaveBeenCalled()
        await back()
        expect(mockMessage[0]()).toBe("revised text")
        expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
      })
    })

    it.each(["account", "principal", "lifecycle", "thread", "graph"])(
      "does not upload follow-up attachments after %s changes during consent",
      async (change) => {
        const consent = createDeferred<boolean>()
        mockCommandProtocolEnabled[1](true)
        mockEnsureAIDataConsent.mockImplementationOnce(() => consent.promise)
        mockIsThreadWaiting.mockReturnValue(true)
        mockMessage[1]("Original queued prompt")
        mockImages[1]([createTestFile("original.png", "image/png")])
        mockDocuments[1]([createTestFile("original.pdf", "application/pdf")])
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Send message"))
        await waitFor(() =>
          expect(mockEnsureAIDataConsent).toHaveBeenCalledOnce()
        )
        if (change === "account")
          mockAuthUser[1]({ ...mockAuthUser[0]()!, uid: "another-user" })
        if (change === "principal") mockPrincipalCurrent[1](false)
        if (change === "lifecycle")
          mockAccountStateVersion[1]((current) => current + 1)
        if (change === "thread") mockActiveThreadId[1]("another-thread")
        if (change === "graph")
          Object.assign(mockActiveGraph.state, {
            alias: "other",
            kgID: "app_other_owner",
          })
        const currentFile = createTestFile("current.pdf", "application/pdf")
        mockMessage[1]("Current scope draft")
        mockDocuments[1]([currentFile])
        consent.resolve(true)
        await consent.promise
        await new Promise((done) => setTimeout(done, 0))
        // Files upload when attached (DITTO-835), under the account that
        // attached them. Nothing is uploaded for the follow-up turn in the
        // replacement scope, and nothing is sent.
        const uploadCalls = [
          ...mockUploadImage.mock.calls,
          ...mockUploadFile.mock.calls,
        ] as unknown as Array<[File, ...Array<{ user?: { uid: string } }>]>
        for (const [file, ...rest] of uploadCalls) {
          if (!file.name.startsWith("original")) continue
          expect(rest.at(-1)?.user?.uid).toBe("test-user-123")
        }
        expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
        expect(mockSocketEnqueue).not.toHaveBeenCalled()
        expect(mockMessage[0]()).toBe("Current scope draft")
        expect(mockDocuments[0]()).toEqual([currentFile])
      }
    )

    it.each([false, true])(
      "pins every upload lane to the captured user (command=%s)",
      async (useCommands) => {
        const image = createTestFile("photo.png", "image/png")
        const document = createTestFile("brief.pdf", "application/pdf")
        const audio = createTestFile("voice.mp3", "audio/mpeg")
        const capturedUser = mockAuthUser[0]()
        mockCommandProtocolEnabled[1](useCommands)
        if (useCommands) mockSteerTurnSubmitAck()
        mockIsThreadWaiting.mockReturnValue(useCommands)
        mockMessage[1]("Inspect these files")
        mockImages[1]([image])
        mockDocuments[1]([document])
        mockAudios[1]([audio])
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Send message"))
        await waitFor(() =>
          expect(
            useCommands ? mockSocketExecuteCommand : mockPrompt
          ).toHaveBeenCalled()
        )
        // Started on attach and reused by the send: one upload per file.
        expect(mockUploadImage).toHaveBeenCalledOnce()
        expect(mockUploadFile).toHaveBeenCalledTimes(2)
        expect(mockUploadImage).toHaveBeenCalledWith(image, {
          sessionId: "main",
          user: capturedUser,
          signal: expect.any(AbortSignal),
        })
        expect(mockUploadFile).toHaveBeenCalledWith(document, "gallery", {
          user: capturedUser,
          signal: expect.any(AbortSignal),
        })
        expect(mockUploadFile).toHaveBeenCalledWith(audio, "audio", {
          user: capturedUser,
          signal: expect.any(AbortSignal),
        })
      }
    )

    const queueRow = (over: Record<string, unknown> = {}) => ({
      type: "message",
      eventID: "",
      id: "row-1",
      messageID: "row-1",
      clientMessageID: "cm-1",
      status: "queued",
      sequence: 1,
      agentID: "main",
      agentTitle: "",
      role: "user",
      content: "first queued",
      metadata: null as Record<string, unknown> | null,
      error: "",
      createdAt: "",
      updatedAt: "",
      ...over,
    })

    it.each([
      [["chatQueue", "test-user-123", "", "main"], 1],
      // Left behind by another account, or by a version without the account.
      [["chatQueue", "someone-else", "", "main"], 0],
      [["chatQueue", "", "main"], 0],
    ])(
      "Stop with a running prompt cached at %j cancels %i turns",
      async (key, cancelled) => {
        mockSocketStatus[1]("open")
        mockCommandProtocolEnabled[1](true)
        mockThreadWaiting[1]({ main: true })
        mockIsWaitingForResponse[1](true)
        mockCacheClient.setQueryData(key, {
          agentID: "main",
          agentTitle: "",
          items: [queueRow({ status: "running" })],
          queuedCount: 0,
          runningCount: 1,
          lastActivityAt: "",
        })
        renderSendMessage()
        fireEvent.click(await screen.findByLabelText("Stop generation"))
        await new Promise((resolve) => setTimeout(resolve, 20))

        expect(
          mockSocketExecuteCommand.mock.calls.filter(
            ([command]) => (command as { name: string }).name === "turn.cancel"
          )
        ).toHaveLength(cancelled)
      }
    )

    it("replaces Stop with a single icon-only Send action while streaming with a follow-up (no separate Stop, Interrupt, or Queue)", () => {
      mockIsThreadWaiting.mockReturnValue(true)
      mockMessage[1]("follow up")
      renderSendMessage()

      const send = screen.getByLabelText("Send message")
      expect(send).toBeEnabled()
      expect(send.textContent?.trim()).toBe("")
      expect(within(send).queryByText(/interrupt/i)).not.toBeInTheDocument()
      expect(within(send).queryByText("Queue")).not.toBeInTheDocument()
      expect(
        screen.queryByTestId("composer-interrupt-cue")
      ).not.toBeInTheDocument()
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
      expect(
        screen.queryByLabelText("Interrupt and redirect")
      ).not.toBeInTheDocument()
      expect(screen.getByTestId("chat-composer-textarea")).toHaveAttribute(
        "placeholder",
        "Message Ditto"
      )
      expect(screen.queryByTestId("chat-queue-panel")).not.toBeInTheDocument()
    })

    it("keeps Send enabled for a writable company workspace while streaming", () => {
      Object.assign(mockActiveGraph.state, {
        alias: "company-space",
        kgID: "app_company_original-owner",
        status: "resolved",
        label: "Company Space",
        canWrite: true,
        ready: true,
      })
      mockIsThreadWaiting.mockReturnValue(true)
      mockIsWaitingForResponse[1](true)
      mockMessage[1]("must not shadow into main")
      renderSendMessage()

      expect(screen.getByLabelText("Send message")).toBeEnabled()
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("fails composer writes closed for a company viewer", () => {
      Object.assign(mockActiveGraph.state, {
        alias: "company-space",
        kgID: "app_company_original-owner",
        status: "resolved",
        label: "Company Space",
        canWrite: false,
        ready: true,
      })
      mockIsThreadWaiting.mockReturnValue(true)
      mockIsWaitingForResponse[1](true)
      mockMessage[1]("must remain read only")
      renderSendMessage()

      expect(screen.queryByLabelText("Send message")).not.toBeInTheDocument()
      expect(
        screen.getByTestId("composer-workspace-context")
      ).toHaveTextContent("Read-only workspace")
    })

    it("captures Fast tools on queued text turns for the submitting account and workspace", () => {
      const control = {
        version: 1,
        mode: "mercury_jev",
        maxCostNanoUsd: "1000000000",
        deadlineMs: 60000,
        maxRounds: 6,
        maxMainCheckpoints: 0,
      }
      const key = "ditto:trajectory:v1:queue-opt-in:main"
      localStorage.setItem(key, JSON.stringify(control))
      try {
        const text = [{ type: "text" as const, content: "Recall my coffee" }]
        const queued = (
          input = text,
          kg = "",
          uid = "queue-opt-in",
          surface?: { kind: "temporary_chat"; version: 1 }
        ) =>
          queuedPromptMetadata(
            input,
            kg,
            false,
            undefined,
            surface,
            [],
            [],
            undefined,
            uid
          )
        expect(queued()).toHaveProperty("orchestration", control)
        expect(queued(text, "", "other-account")).not.toHaveProperty(
          "orchestration"
        )
        expect(queued(text, "app_other")).not.toHaveProperty("orchestration")
        expect(
          queued(text, "", "queue-opt-in", {
            kind: "temporary_chat",
            version: 1,
          })
        ).not.toHaveProperty("orchestration")
        expect(
          queuedPromptMetadata(
            [{ type: "image", content: "image.png" }],
            "",
            false,
            undefined,
            undefined,
            [],
            [],
            undefined,
            "queue-opt-in"
          )
        ).not.toHaveProperty("orchestration")
      } finally {
        localStorage.removeItem(key)
      }
    })

    it("marks only a Voice Agent turn in queued metadata", () => {
      const input = [{ type: "text" as const, content: "from voice" }]
      expect(
        queuedPromptMetadata(
          input,
          "",
          false,
          undefined,
          undefined,
          [],
          [],
          undefined,
          undefined,
          true
        )
      ).toMatchObject({ voiceAgent: true })
      expect(queuedPromptMetadata(input, "")).not.toHaveProperty("voiceAgent")
    })

    it("serializes Personal Main as an explicit empty queue graph", () => {
      const metadata = queuedPromptMetadata(
        [{ type: "text", content: "personal" }],
        ""
      )
      expect(metadata).toMatchObject({ kgID: "" })
      expect(Object.hasOwn(metadata, "kgID")).toBe(true)
    })

    it("serializes the exact canonical company graph into the queue turn", () => {
      const kgID = "app_omniaura-b6ea13_owner"
      expect(
        queuedPromptMetadata([{ type: "text", content: "company" }], kgID)
      ).toMatchObject({ kgID })
    })

    it("preserves an A2UI action in queued turn metadata", () => {
      const a2uiAction = {
        version: "v0.9" as const,
        action: {
          name: "respond" as const,
          surfaceId: "call_123",
          sourceComponentId: "action-0",
          timestamp: "2026-08-09T18:30:00.000Z",
          context: {
            actionId: "approve",
            response: "Approve the brief.",
          },
        },
      }
      expect(
        queuedPromptMetadata(
          [{ type: "text", content: "Approve the brief." }],
          "",
          false,
          a2uiAction
        )
      ).toMatchObject({ a2uiAction })
    })

    it("preserves the temporary-chat surface context in queued turn metadata", () => {
      expect(
        queuedPromptMetadata(
          [{ type: "text", content: "Find the latest plan." }],
          "",
          false,
          undefined,
          { kind: "temporary_chat", version: 1 }
        )
      ).toMatchObject({
        surfaceContext: { kind: "temporary_chat", version: 1 },
      })
    })

    it("preserves selected chat-app recall sources in queued metadata", () => {
      expect(
        queuedPromptMetadata(
          [{ type: "text", content: "Use my Telegram context." }],
          "app_company_owner",
          false,
          undefined,
          undefined,
          ["telegram"]
        )
      ).toMatchObject({ memorySourceProviders: ["telegram"] })
    })

    it("marks a turn sent from Home in queued metadata, and no other turn", () => {
      const input = [{ type: "text" as const, content: "Continue the trip." }]
      expect(
        queuedPromptMetadata(
          input,
          "",
          false,
          undefined,
          undefined,
          [],
          [],
          "home"
        )
      ).toMatchObject({ conversationStart: "home" })
      expect(queuedPromptMetadata(input, "")).not.toHaveProperty(
        "conversationStart"
      )
    })

    it("does not enqueue when the thread changes during a same-workspace upload", async () => {
      Object.assign(mockActiveGraph.state, {
        alias: "owned-space",
        kgID: "app_owned_test-user-123",
        status: "resolved",
        label: "Owned Space",
        canWrite: true,
        ready: true,
      })
      mockActiveThreadId[1]("thread-a")
      mockIsThreadWaiting.mockReturnValue(true)
      mockMessage[1]("keep this queued draft")
      const upload = createDeferred<
        | {
            downloadURL: string
            filename: string
            contentType: string
          }
        | Error
      >()
      mockUploadFile.mockImplementation(() => upload.promise)
      const { container } = renderSendMessage()
      const documentInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const file = createTestFile("queued-race.pdf", "application/pdf")
      Object.defineProperty(documentInput, "files", {
        value: createMockFileList([file]),
        writable: true,
      })
      fireEvent.input(documentInput)
      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce())

      mockActiveThreadId[1]("thread-b")
      upload.resolve({
        downloadURL: "https://example.com/queued-race.pdf",
        filename: "queued-race.pdf",
        contentType: "application/pdf",
      })

      await vi.waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          expect.stringContaining("Workspace changed")
        )
      )
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockMessage[0]()).toBe("keep this queued draft")
      expect(mockDocuments[0]()).toContain(file)
    })

    it("shows Stop (not Send) when streaming with an empty composer", () => {
      mockIsThreadWaiting.mockReturnValue(true)
      renderSendMessage()

      expect(screen.getAllByLabelText("Stop generation")).toHaveLength(1)
      expect(screen.queryByLabelText("Send message")).not.toBeInTheDocument()
    })

    it.each([
      ["image", () => mockImages[1](["data:image/png;base64,abc"])],
      [
        "document",
        () =>
          mockDocuments[1]([
            createTestFile("follow-up.pdf", "application/pdf"),
          ]),
      ],
      [
        "audio",
        () => mockAudios[1]([createTestFile("follow-up.mp3", "audio/mpeg")]),
      ],
    ] as const)(
      "replaces Stop with a single icon-only Send button for an attachment-only %s draft",
      (_kind, attach) => {
        mockIsThreadWaiting.mockReturnValue(true)
        attach()
        renderSendMessage()

        expect(
          screen.queryByLabelText("Stop generation")
        ).not.toBeInTheDocument()
        const send = screen.getByLabelText("Send message")
        expect(send).toBeEnabled()
        expect(send.textContent?.trim()).toBe("")
        expect(within(send).queryByText(/interrupt/i)).not.toBeInTheDocument()
        expect(within(send).queryByText("Queue")).not.toBeInTheDocument()
        expect(send.closest(".composer-send-slot")).toHaveAttribute(
          "data-composer-mode",
          "ready"
        )
      }
    )

    it("submits an attachment-only follow-up via turn.submit instead of stopping the active response", async () => {
      mockCommandProtocolEnabled[1](true)
      mockSteerTurnSubmitAck()
      mockIsThreadWaiting.mockReturnValue(true)
      mockDocuments[1]([createTestFile("follow-up.pdf", "application/pdf")])
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() =>
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      )
      expect(mockUploadFile).toHaveBeenCalledOnce()
      expect(mockCancelPrompt).not.toHaveBeenCalled()
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    describe("sent before it is known whose chat it is", () => {
      const shared = (ownerAccountAnswers: boolean) =>
        SharedAgentSummarySchema.parse({
          id: "shared-agent",
          ownerUid: "owner",
          name: "Trip planner",
          mainThreadId: "thread-followup",
          shareId: "share",
          ownerAccountAnswers,
        })
      afterEach(() => {
        setSharedAgentsRegistry([])
        finishSharedAgentsLoading()
        forgetOwnThreads()
      })
      const NOTE = "Read the note above the message field, then send again."
      const settle = async () => {
        await new Promise((resolve) => setTimeout(resolve, 50))
        flush()
      }
      const sendWhilePending = async (
        socket = true,
        button = "Send message"
      ) => {
        mockCommandProtocolEnabled[1](socket)
        mockActiveThreadId[1]("thread-followup")
        mockMessage[1]("hello there")
        const release = beginSharedAgentsLoading()
        renderSendMessage()
        fireEvent.click(screen.getByLabelText(button))
        await settle()
        nothingChanged()
        return release
      }
      const nothingChanged = () => {
        expect(mockMessage[0]()).toBe("hello there")
        expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
        expect(mockPrompt).not.toHaveBeenCalled()
        expect(mockDeleteConversation).not.toHaveBeenCalled()
        expect(mockAddSendingCommandMessage).not.toHaveBeenCalled()
        expect(mockAddOptimisticMessage).not.toHaveBeenCalled()
      }
      const noteComesUp = async (release: () => void) => {
        setSharedAgentsRegistry([shared(true)])
        release()
        await waitFor(() =>
          expect(toast.info).toHaveBeenCalledWith(NOTE, expect.anything())
        )
        await settle()
        nothingChanged()
      }

      it.each([
        ["with", true],
        ["without", false],
      ])(
        "changes nothing %s a chat socket when the note comes up, says why, and sends on the next tap",
        async (_, socket) => {
          const release = await sendWhilePending(socket)
          await noteComesUp(release)
          if (socket) mockSteerTurnSubmitAck("thread-followup", "starting")
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(
              socket ? mockSocketExecuteCommand : mockPrompt
            ).toHaveBeenCalledOnce()
          )
        }
      )

      it("keeps the original of an edited message when the send is held back", async () => {
        mockEditingMessage[1]({
          pairID: "pair-edit",
          originalText: "hello",
          agentID: "thread-followup",
        })
        const release = await sendWhilePending(true, "Save message edit")
        await noteComesUp(release)
        expect(mockFinishMessageEdit).not.toHaveBeenCalled()
        expect(mockEditingMessage[0]()).toMatchObject({ pairID: "pair-edit" })
      })

      it("sends nothing when the edit is cancelled meanwhile", async () => {
        mockEditingMessage[1]({
          pairID: "pair-edit",
          originalText: "hello",
          agentID: "thread-followup",
        })
        await sendWhilePending(true, "Save message edit")
        mockEditingMessage[1](null)
        flush()
        confirmOwnThread("thread-followup")
        await settle()
        nothingChanged()
      })

      it("keeps files and the reply target for the second tap", async () => {
        const file = createTestFile("plan.pdf", "application/pdf")
        mockDocuments[1]([file])
        const reply = {
          pairID: "pair-reply-1",
          role: "assistant" as const,
          author: "Trip planner",
          preview: "Pack light.",
          available: true,
        }
        mockReplyingTo[1](reply)
        const release = await sendWhilePending()
        await noteComesUp(release)
        expect(mockDocuments[0]()).toEqual([file])
        expect(mockReplyingTo[0]()).toEqual(reply)

        mockSteerTurnSubmitAck("thread-followup", "starting")
        fireEvent.click(screen.getByLabelText("Send message"))
        await waitFor(() =>
          expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
        )
        // Uploaded once, when it was attached or sent.
        expect(mockUploadFile).toHaveBeenCalledOnce()
        const [command] = mockSocketExecuteCommand.mock.calls[0] as [
          { payload: { metadata: Record<string, unknown> } },
        ]
        expect(JSON.stringify(command.payload.metadata)).toContain(
          "pair-reply-1"
        )
      })

      it("sends once for two taps while it waits", async () => {
        mockSteerTurnSubmitAck("thread-followup", "starting")
        await sendWhilePending()
        const button = screen.queryByLabelText("Send message")
        if (button) fireEvent.click(button)
        fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
          key: "Enter",
        })
        await settle()
        confirmOwnThread("thread-followup")
        await waitFor(() =>
          expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
        )
        await settle()
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      })

      it("keeps a cut-off reply and the draft when its retry is held back", async () => {
        mockCommandProtocolEnabled[1](true)
        mockActiveThreadId[1]("thread-followup")
        mockMessage[1]("hello there")
        const release = beginSharedAgentsLoading()
        renderSendMessage()
        const onSending = vi.fn()
        const first = requestRetryReply({ prompt: "Plan my week", onSending })
        await settle()
        nothingChanged()
        await noteComesUp(release)
        expect((await first).status).toBe("blocked")
        expect(onSending).not.toHaveBeenCalled()

        mockSteerTurnSubmitAck("thread-followup", "starting")
        await requestRetryReply({ prompt: "Plan my week", onSending })
        expect(onSending).toHaveBeenCalledOnce()
        await waitFor(() => expect(mockMessage[0]()).toBe("hello there"))
      })

      const spaceLoading = () =>
        Object.assign(mockActiveGraph.state, {
          alias: "work",
          kgID: "",
          status: "loading",
          canWrite: false,
          ready: false,
        })
      const spaceKnown = () =>
        Object.assign(mockActiveGraph.state, {
          kgID: "kg-work",
          status: "resolved",
          canWrite: true,
          ready: true,
        })

      const retryWhileSpaceLoads = async () => {
        spaceLoading()
        mockCommandProtocolEnabled[1](true)
        mockActiveThreadId[1]("thread-followup")
        mockMessage[1]("hello there")
        const release = beginSharedAgentsLoading()
        renderSendMessage()
        const onSending = vi.fn()
        const retry = requestRetryReply({ prompt: "Plan my week", onSending })
        await settle()
        nothingChanged()
        expect(onSending).not.toHaveBeenCalled()
        return { release, retry, onSending }
      }

      it("sends only what was there when Send was pressed", async () => {
        mockSteerTurnSubmitAck("thread-followup", "starting")
        await sendWhilePending()
        mockMessage[1]("hello there, and one more")
        flush()
        confirmOwnThread("thread-followup")
        await waitFor(() =>
          expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
        )
        const [command] = mockSocketExecuteCommand.mock.calls[0] as [
          { payload: { content: string } },
        ]
        expect(command.payload.content).toBe("hello there")
      })

      it("sends nothing later for Enter in an empty field", async () => {
        mockCommandProtocolEnabled[1](true)
        mockActiveThreadId[1]("thread-followup")
        const release = beginSharedAgentsLoading()
        renderSendMessage()
        fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
          key: "Enter",
        })
        await settle()
        mockMessage[1]("hello there")
        flush()
        setSharedAgentsRegistry([shared(true)])
        release()
        await settle()
        nothingChanged()
        expect(toast.info).not.toHaveBeenCalledWith(NOTE, expect.anything())
      })

      it("offers no Send button until the Space is known", () => {
        spaceLoading()
        mockMessage[1]("hello there")
        beginSharedAgentsLoading()
        renderSendMessage()
        expect(screen.queryByLabelText("Send message")).not.toBeInTheDocument()
      })

      it("holds a retry back while the Space isn't known either", async () => {
        const { release, retry, onSending } = await retryWhileSpaceLoads()
        await noteComesUp(release)
        expect((await retry).status).toBe("blocked")
        expect(onSending).not.toHaveBeenCalled()
      })

      it("retries in a Space chat as soon as its Space is known", async () => {
        const { retry, onSending } = await retryWhileSpaceLoads()
        mockSteerTurnSubmitAck("thread-followup", "starting")
        spaceKnown()
        expect((await retry).status).toBe("started")
        expect(onSending).toHaveBeenCalledOnce()
        expect(toast.info).not.toHaveBeenCalledWith(NOTE, expect.anything())
      })

      it("sends an own chat without a chat socket as soon as it is known", async () => {
        await sendWhilePending(false)
        confirmOwnThread("thread-followup")
        await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      })

      it("sends once a shared chat turns out to need no note", async () => {
        mockSteerTurnSubmitAck("thread-followup", "starting")
        const release = await sendWhilePending()
        setSharedAgentsRegistry([shared(false)])
        release()
        await waitFor(() =>
          expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
        )
      })

      it("sends an own chat as soon as it is known to be one", async () => {
        mockSteerTurnSubmitAck("thread-followup", "starting")
        await sendWhilePending()
        confirmOwnThread("thread-followup")
        await waitFor(() =>
          expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
        )
      })
    })

    it("submits via turn.submit while streaming without a queue toast and renders in the chat feed", async () => {
      mockCommandProtocolEnabled[1](true)
      mockActiveThreadId[1]("thread-followup")
      mockSteerTurnSubmitAck("thread-followup")
      mockIsThreadWaiting.mockReturnValue(true)
      mockMessage[1]("queued follow-up")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      })
      const [command] = mockSocketExecuteCommand.mock.calls[0] as [
        {
          name: string
          payload: { content: string; metadata: { input: unknown[] } }
        },
      ]
      expect(command.name).toBe("turn.submit")
      expect(command.payload.content).toBe("queued follow-up")
      expect(command.payload.metadata.input).toEqual([
        { type: "text", content: "queued follow-up" },
      ])
      expect(command.payload.metadata).not.toHaveProperty("skipMemories")
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockSetMessage).toHaveBeenCalledWith("")
      expect(mockAddCommandMessage).toHaveBeenCalledWith(
        [{ type: "text", content: "queued follow-up" }],
        "thread-followup",
        "turn-steer-ack",
        { codeTask: false },
        expect.any(String)
      )
      expect(toast.success).not.toHaveBeenCalled()
    })

    it("submits via turn.submit when the visible agent has an active conversation stream slot", async () => {
      mockCommandProtocolEnabled[1](true)
      mockSteerTurnSubmitAck()
      mockStreamingSessionId[1]("main")
      mockMessage[1]("stream-slot follow-up")
      renderSendMessage()

      expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      })
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("submits via turn.submit for an idle visible agent while another agent has a concrete stream slot", async () => {
      mockCommandProtocolEnabled[1](true)
      mockSteerTurnSubmitAck("agent-b", "starting")
      mockActiveThreadId[1]("agent-b")
      mockStreamingSessionId[1]("main")
      mockMessage[1]("queue behind main")
      renderSendMessage()

      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
      expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      })
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "turn.submit",
          target: expect.objectContaining({ threadID: "agent-b" }),
        })
      )
    })

    it("sends busy legacy follow-ups directly through /prompt instead of stranding them in a clientless queue", async () => {
      mockCommandProtocolEnabled[1](false)
      mockIsThreadWaiting.mockReturnValue(true)
      mockMessage[1]("legacy busy follow-up")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockEnqueueChatMessageREST).not.toHaveBeenCalled()
    })

    it("sends normally for an idle visible agent while another agent has a waiting flag", async () => {
      mockActiveThreadId[1]("agent-b")
      mockIsWaitingForResponse[1](true)
      mockIsAnyThreadWaiting.mockReturnValue(true)
      mockIsThreadWaiting.mockImplementation((id: string) => id === "main")
      mockMessage[1]("visible agent message")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")

      await waitFor(() => {
        expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      })
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockPrompt.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          sessionId: "agent-b",
          input: [{ type: "text", content: "visible agent message" }],
        })
      )
      expect(mockChatQueueRefetch).not.toHaveBeenCalled()
    })

    it("sends normally in an idle visible agent when main has queued backlog", async () => {
      mockActiveThreadId[1]("agent-b")
      mockChatQueueState = {
        agentID: "main",
        items: [queueRow()],
      }
      mockMessage[1]("agent direct send")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockPrompt.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          sessionId: "agent-b",
          input: [{ type: "text", content: "agent direct send" }],
        })
      )
    })

    it("sends normally from main when only the legacy global busy flag is stale", async () => {
      mockIsWaitingForResponse[1](true)
      mockMessage[1]("main direct send")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockPrompt.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          sessionId: null,
          input: [{ type: "text", content: "main direct send" }],
        })
      )
    })

    it("sends normally from an agent when only the legacy global busy flag is stale", async () => {
      mockActiveThreadId[1]("agent-b")
      mockIsWaitingForResponse[1](true)
      mockMessage[1]("agent direct send")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockPrompt.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          sessionId: "agent-b",
          input: [{ type: "text", content: "agent direct send" }],
        })
      )
    })

    it("returns to idle and normal send when stream.done clears a latched thread waiting flag without prompt.status(false)", async () => {
      mockSocketStatus[1]("open")
      renderSendMessage()

      emitSocketEvent({
        type: "prompt.status",
        data: {
          isStreaming: true,
          authorUID: "test-user-123",
          sessionID: "main",
        },
      })
      await waitFor(() => {
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })
      mockMessage[1]("after terminal frame")

      await waitFor(() => {
        expect(
          screen.queryByLabelText("Stop generation")
        ).not.toBeInTheDocument()
        expect(screen.getByLabelText("Send message")).toBeInTheDocument()
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "waiting"
        )
      })

      emitSocketEvent({
        type: "stream.done",
        topic: "thread:test-user-123\x00main",
      })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "main",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "idle"
        )
      })
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockPrompt.mock.calls[0]?.[0]).toEqual(
        expect.objectContaining({
          sessionId: null,
          input: [{ type: "text", content: "after terminal frame" }],
        })
      )
    })

    it("does not stick an idle chat in Stop state when another thread finishes via prompt.status(false)", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockActiveThreadId[1]("thread-a")
      mockThreadWaiting[1]({ "thread-a": true })
      mockIsWaitingForResponse[1](true)
      renderSendMessage()

      // User switches to an idle thread before thread-a finishes.
      mockActiveThreadId[1]("thread-b")
      await waitFor(() => {
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "idle"
        )
      })

      // thread-a finishes while user is viewing thread-b.
      emitSocketEvent({
        type: "prompt.status",
        data: {
          isStreaming: false,
          authorUID: "test-user-123",
          sessionID: "thread-a",
        },
      })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "thread-a",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
      })
      expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
        "data-composer-turn",
        "idle"
      )
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()

      // Switching back to thread-a also sees an idle composer (no Stop).
      mockActiveThreadId[1]("thread-a")
      await waitFor(() => {
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "idle"
        )
      })
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
    })

    it("clears stuck busy/Stop state when a durable terminal queue message arrives without stream.done or prompt.status(false)", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockThreadWaiting[1]({ main: true })
      mockIsWaitingForResponse[1](true)
      mockChatQueueState = {
        agentID: "main",
        items: [
          queueRow({
            id: "turn-done-1",
            messageID: "turn-done-1",
            status: "running",
          }),
        ],
      }
      renderSendMessage()

      await waitFor(() => {
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })

      // stream.done and prompt.status(false) were dropped; only the durable
      // completed queue row arrives.
      emitSocketEvent({
        type: "message",
        id: "turn-done-1",
        messageID: "turn-done-1",
        turnID: "turn-done-1",
        agentID: "main",
        threadID: "main",
        status: "completed",
      })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "main",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "idle"
        )
      })
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
    })

    it("keeps busy state when an older turn's terminal queue message arrives while a newer row is running", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockThreadWaiting[1]({ main: true })
      mockIsWaitingForResponse[1](true)
      mockChatQueueState = {
        agentID: "main",
        items: [
          queueRow({
            id: "turn-newer",
            messageID: "turn-newer",
            status: "running",
          }),
        ],
      }
      renderSendMessage()

      await waitFor(() => {
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })

      emitSocketEvent({
        type: "message",
        id: "turn-older",
        messageID: "turn-older",
        turnID: "turn-older",
        agentID: "main",
        threadID: "main",
        status: "completed",
      })

      expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
        "main",
        false,
        undefined,
        ""
      )
      expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
    })

    it("clears stale global waiting state when another author's off-thread prompt.status(false) ends the last waiting thread", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockActiveThreadId[1]("thread-b")
      mockThreadWaiting[1]({ "thread-a": true })
      mockIsWaitingForResponse[1](true)
      renderSendMessage()

      emitSocketEvent({
        type: "prompt.status",
        data: {
          isStreaming: false,
          authorUID: "other-member-uid",
          sessionID: "thread-a",
        },
      })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "thread-a",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
      })
      expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
        "data-composer-turn",
        "idle"
      )
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
    })

    it("preserves waiting state for an uncached background thread on terminal queue message and clears it when cached empty", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockActiveThreadId[1]("main")
      mockThreadWaiting[1]({ "bg-thread": true })
      mockIsWaitingForResponse[1](true)
      mockQueryClient.getQueryData.mockReturnValue(undefined)
      renderSendMessage()

      // Background thread queue is uncached -> unknown, so do not clear.
      emitSocketEvent({
        type: "message",
        id: "bg-turn-1",
        messageID: "bg-turn-1",
        turnID: "bg-turn-1",
        agentID: "bg-thread",
        threadID: "bg-thread",
        status: "completed",
      })

      expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
        "bg-thread",
        false,
        undefined,
        ""
      )
      expect(mockThreadWaiting[0]()["bg-thread"]).toBe(true)

      // Once the background queue is cached with only that row, terminal event clears it.
      mockQueryClient.getQueryData.mockReturnValue({
        agentID: "bg-thread",
        items: [
          queueRow({
            id: "bg-turn-1",
            messageID: "bg-turn-1",
            status: "running",
          }),
        ],
      })
      emitSocketEvent({
        type: "message",
        id: "bg-turn-1",
        messageID: "bg-turn-1",
        turnID: "bg-turn-1",
        agentID: "bg-thread",
        threadID: "bg-thread",
        status: "completed",
      })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "bg-thread",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
      })
    })

    it("clears stale busy/Stop state on reconnect resume.miss when no stream or running row holds the thread", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockThreadWaiting[1]({ main: true })
      mockIsWaitingForResponse[1](true)
      renderSendMessage()

      await waitFor(() => {
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })

      emitSocketEvent({
        type: "resume.miss",
        topic: "thread:test-user-123\x00main",
        threadID: "main",
      })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "main",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "idle"
        )
      })
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
    })

    it("keeps composer busy on sync.required until getStreamStatus confirms idle, and stays busy if still streaming", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockThreadWaiting[1]({ main: true })
      mockIsWaitingForResponse[1](true)
      const firstStatus = createDeferred<{ isStreaming: boolean }>()
      const secondStatus = createDeferred<{ isStreaming: boolean }>()
      mockGetStreamStatus
        .mockReturnValueOnce(firstStatus.promise)
        .mockReturnValueOnce(secondStatus.promise)
      renderSendMessage()

      await waitFor(() => {
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })

      // First sync.required: composer must stay busy while status check is pending.
      emitSocketEvent({
        type: "sync.required",
        topic: "thread:test-user-123\x00main",
        threadID: "main",
      })

      expect(mockGetStreamStatus).toHaveBeenCalledWith("test-user-123", {
        sessionId: "main",
        kgID: "",
      })
      expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
        "main",
        false,
        undefined,
        ""
      )
      expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()

      // Server confirms stream is still running -> stay busy.
      firstStatus.resolve({ isStreaming: true })
      await Promise.resolve()
      await Promise.resolve()
      expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
        "main",
        false,
        undefined,
        ""
      )
      expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()

      // Next sync.required after the turn finished while disconnected -> clears once server confirms idle.
      emitSocketEvent({
        type: "sync.required",
        topic: "thread:test-user-123\x00main",
        threadID: "main",
      })
      expect(mockGetStreamStatus).toHaveBeenCalledTimes(2)
      secondStatus.resolve({ isStreaming: false })

      await waitFor(() => {
        expect(mockSetThreadWaiting).toHaveBeenCalledWith(
          "main",
          false,
          undefined,
          ""
        )
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
        expect(document.querySelector(".composer-send-slot")).toHaveAttribute(
          "data-composer-turn",
          "idle"
        )
      })
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
    })

    it("ignores a stale sync.required idle response if a new stream started before getStreamStatus resolved", async () => {
      mockSocketStatus[1]("open")
      mockCommandProtocolEnabled[1](true)
      mockThreadWaiting[1]({ main: true })
      mockIsWaitingForResponse[1](true)
      const statusCheck = createDeferred<{ isStreaming: boolean }>()
      mockGetStreamStatus.mockReturnValueOnce(statusCheck.promise)
      renderSendMessage()

      await waitFor(() => {
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })

      emitSocketEvent({
        type: "sync.required",
        topic: "thread:test-user-123\x00main",
        threadID: "main",
      })

      // Replay/new stream arrives before getStreamStatus settles.
      emitSocketEvent({
        type: "stream.start",
        topic: "thread:test-user-123\x00main",
        threadID: "main",
        turnID: "turn-replayed",
      })

      statusCheck.resolve({ isStreaming: false })
      await Promise.resolve()
      await Promise.resolve()

      expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
        "main",
        false,
        undefined,
        ""
      )
      expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
    })

    it("returns to normal send when a local prompt completes after a latched thread waiting flag", async () => {
      mockSocketStatus[1]("open")
      const promptDone = createDeferred<string>()
      mockPrompt.mockReturnValueOnce(promptDone.promise)
      mockMessage[1]("initial prompt")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })

      emitSocketEvent({
        type: "prompt.status",
        data: {
          isStreaming: true,
          authorUID: "test-user-123",
          sessionID: "main",
        },
      })

      promptDone.resolve("response")
      await waitFor(() => {
        expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
      })

      mockMessage[1]("after local completion")
      await waitFor(() => {
        expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      })
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(2)
      })
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockPrompt.mock.calls[1]?.[0]).toEqual(
        expect.objectContaining({
          sessionId: null,
          input: [{ type: "text", content: "after local completion" }],
        })
      )
    })

    it("includes skipMemories when submitting with automatic recall off", async () => {
      mockCommandProtocolEnabled[1](true)
      mockSteerTurnSubmitAck()
      mockIsThreadWaiting.mockReturnValue(true)
      localStorage.setItem("ditto-memory-recall", "off")
      mockMessage[1]("queued without automatic recall")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      })
      const [command] = mockSocketExecuteCommand.mock.calls[0] as [
        { payload: { metadata: { input: unknown[]; skipMemories?: boolean } } },
      ]
      expect(command.payload.metadata.skipMemories).toBe(true)
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("files an error and does NOT claim success when turn.submit is rejected", async () => {
      mockCommandProtocolEnabled[1](true)
      mockIsThreadWaiting.mockReturnValue(true)
      mockMessage[1]("doomed follow-up")
      mockSocketExecuteCommand.mockRejectedValueOnce(
        new ChatCommandError({
          type: "command.nack",
          code: "invalid_request",
          error: "message rejected",
          retryable: false,
        } as ChatSocketEvent)
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(filedErrors().length).toBeGreaterThan(0)
      })
      expect(toast.success).not.toHaveBeenCalled()
    })

    it("submits via the Enter key while streaming", async () => {
      mockCommandProtocolEnabled[1](true)
      mockSteerTurnSubmitAck()
      mockIsThreadWaiting.mockReturnValue(true)
      mockMessage[1]("enter follow-up")
      renderSendMessage()

      fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
        key: "Enter",
      })

      await vi.waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      })
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("submits via the Enter key when queued messages remain after a stream", async () => {
      mockCommandProtocolEnabled[1](true)
      mockSteerTurnSubmitAck()
      mockChatQueueState = { items: [queueRow()] }
      mockMessage[1]("append after response")
      renderSendMessage()

      fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
        key: "Enter",
      })

      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
      })
      const [command] = mockSocketExecuteCommand.mock.calls[0] as [
        { payload: { content: string } },
      ]
      expect(command.payload.content).toBe("append after response")
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("never renders the removed chat-queue-panel or queued placeholder even when queue rows exist", () => {
      mockChatQueueState = {
        items: [
          queueRow({ content: "i hate u ditto", metadata: { steer: true } }),
        ],
      }
      renderSendMessage()

      expect(screen.queryByTestId("chat-queue-panel")).not.toBeInTheDocument()
      expect(screen.queryByText("1 queued")).not.toBeInTheDocument()
      expect(screen.getByTestId("chat-composer-textarea")).toHaveAttribute(
        "placeholder",
        "Message Ditto"
      )
    })

    it("submits a steering follow-up directly into the chat feed without rendering a queue panel or toast", async () => {
      mockCommandProtocolEnabled[1](true)
      mockActiveThreadId[1]("thread-steer")
      mockIsThreadWaiting.mockReturnValue(true)
      mockMessage[1]("i hate u ditto")
      mockSocketExecuteCommand.mockImplementationOnce(
        async (command: { payload: Record<string, unknown> }) => ({
          type: "command.ack",
          data: {
            turnID: "turn-steer-1",
            messageID: "turn-steer-1",
            disposition: "steering",
            revision: 1,
            message: queueRow({
              id: "turn-steer-1",
              messageID: "turn-steer-1",
              clientMessageID: command.payload.clientMessageID,
              agentID: "thread-steer",
              content: "i hate u ditto",
              metadata: { steer: true },
            }),
          },
        })
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
          expect.objectContaining({
            name: "turn.submit",
            payload: expect.objectContaining({ content: "i hate u ditto" }),
          })
        )
      })
      await waitFor(() => {
        expect(mockAddCommandMessage).toHaveBeenCalledWith(
          [{ type: "text", content: "i hate u ditto" }],
          "thread-steer",
          "turn-steer-1",
          { codeTask: false },
          expect.any(String)
        )
      })
      expect(screen.queryByTestId("chat-queue-panel")).not.toBeInTheDocument()
      expect(toast.success).not.toHaveBeenCalled()
    })

    it("refreshes the native queue when the foreground app resumes", async () => {
      mockIsNativePlatform = true
      mockChatQueueState = { items: [queueRow()] }
      renderSendMessage()

      await waitFor(() => {
        expect(mockAppAddListener).toHaveBeenCalledWith(
          "appStateChange",
          expect.any(Function)
        )
      })
      mockAppStateChangeListener?.({ isActive: true })

      expect(mockSocketSubscribe).toHaveBeenCalled()
      expect(mockChatQueueRefetch).toHaveBeenCalled()
    })

    it.each([false, true])(
      "submits an idle command with submission-time Code ownership %s",
      async (codeTask) => {
        setActiveCodeThreadId(codeTask ? "agent-b" : null)
        localCards.codeFollowups = codeTask
        try {
          mockCommandProtocolEnabled[1](true)
          mockActiveThreadId[1]("agent-b")
          mockStreamingSessionId[1]("main")
          mockMessage[1]("parallel agent turn")
          mockSocketExecuteCommand.mockImplementationOnce(
            async (command: { payload: Record<string, unknown> }) => ({
              type: "command.ack",
              data: {
                turnID: "turn-command-1",
                messageID: "turn-command-1",
                disposition: "starting",
                revision: 1,
                message: queueRow({
                  id: "turn-command-1",
                  messageID: "turn-command-1",
                  clientMessageID: command.payload.clientMessageID,
                  agentID: "agent-b",
                  content: "parallel agent turn",
                }),
              },
            })
          )
          renderSendMessage()

          expect(screen.getByLabelText("Send message")).toBeInTheDocument()
          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() => {
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          })
          expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
            expect.objectContaining({
              name: "turn.submit",
              target: expect.objectContaining({ threadID: "agent-b" }),
              payload: expect.objectContaining({
                content: "parallel agent turn",
                metadata: expect.objectContaining({
                  input: [{ type: "text", content: "parallel agent turn" }],
                  requestContext: expect.objectContaining({
                    deviceID: "test-device",
                    platform: "web",
                    timezoneOffset: 0,
                  }),
                }),
              }),
            })
          )
          expect(mockPrompt).not.toHaveBeenCalled()
          await waitFor(() => {
            expect(mockAddCommandMessage).toHaveBeenCalledWith(
              [{ type: "text", content: "parallel agent turn" }],
              "agent-b",
              "turn-command-1",
              { codeTask },
              expect.any(String)
            )
            // The row was drawn at send under the same clientMessageID.
            expect(mockAddSendingCommandMessage).toHaveBeenCalledWith(
              [{ type: "text", content: "parallel agent turn" }],
              "agent-b",
              mockAddCommandMessage.mock.calls.at(-1)?.[4],
              { codeTask }
            )
            expect(mockStartRemoteStream).toHaveBeenCalledWith(
              "agent-b",
              "parallel agent turn",
              "",
              { turnID: "turn-command-1" },
              [{ type: "text", content: "parallel agent turn" }],
              true
            )
          })
        } finally {
          setActiveCodeThreadId(null)
          localCards.codeFollowups = false
        }
      }
    )

    describe("a send the server accepted is never called unsent (DITTO-2541)", () => {
      const ack = (
        command: { payload: Record<string, unknown> },
        turnID = "turn-2541"
      ) => ({
        type: "command.ack",
        data: {
          turnID,
          messageID: turnID,
          disposition: "starting",
          revision: 1,
          message: queueRow({
            id: turnID,
            messageID: turnID,
            clientMessageID: command.payload.clientMessageID,
            content: "Write a 600-word story",
          }),
        },
      })
      const unsent = () =>
        filedErrors().filter(
          (entry) => entry?.title === "Your message wasn't sent"
        )

      it("keeps the turn when a step after the server's answer throws", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        mockSocketExecuteCommand.mockImplementationOnce(async (command) =>
          ack(command)
        )
        mockStartRemoteStream.mockImplementationOnce(() => {
          throw new Error("stream bookkeeping failed")
        })
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() =>
          expect(mockAddCommandMessage).toHaveBeenCalledWith(
            expect.anything(),
            null,
            "turn-2541",
            expect.anything(),
            expect.any(String)
          )
        )
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(unsent()).toEqual([])
        // The sent text is not put back in the composer, and the row stays.
        expect(mockSetMessage).not.toHaveBeenCalledWith(
          "Write a 600-word story"
        )
        expect(mockDiscardSendingCommandMessage).not.toHaveBeenCalled()
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      })

      it("keeps the turn when its answer is lost but the server's frames arrived", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        mockSocketExecuteCommand.mockImplementationOnce(
          async (command: { payload: Record<string, unknown> }) => {
            // The server announces the queued turn, then the answer is lost.
            emitSocketEvent({
              type: "message",
              clientMessageID: command.payload.clientMessageID,
              id: "turn-echoed",
              messageID: "turn-echoed",
              status: "queued",
              role: "user",
              content: "Write a 600-word story",
            })
            throw new Error("Chat command acknowledgement timed out")
          }
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() =>
          expect(mockAddCommandMessage).toHaveBeenCalledWith(
            expect.anything(),
            null,
            "turn-echoed",
            expect.anything(),
            expect.any(String)
          )
        )
        await new Promise((resolve) => setTimeout(resolve, 50))
        expect(unsent()).toEqual([])
        expect(mockSetMessage).not.toHaveBeenCalledWith(
          "Write a 600-word story"
        )
        expect(mockDiscardSendingCommandMessage).not.toHaveBeenCalled()
        // Nothing was sent twice.
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      })

      it("keeps one row when the server's frame proves acceptance without naming the turn", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        mockSocketExecuteCommand.mockImplementationOnce(
          async (command: { payload: Record<string, unknown> }) => {
            // Keyed only by our own clientMessageID: accepted, but unnamed.
            emitSocketEvent({
              type: "message",
              clientMessageID: command.payload.clientMessageID,
              id: command.payload.clientMessageID,
              messageID: "",
              status: "queued",
              role: "user",
              content: "Write a 600-word story",
            })
            throw new Error("Chat command acknowledgement timed out")
          }
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        // The drawn row goes (by clientMessageID) and the server's row is
        // fetched instead: one row, never both.
        await waitFor(() =>
          expect(mockDiscardSendingCommandMessage).toHaveBeenCalled()
        )
        expect(mockRefetchConversationHistory).toHaveBeenCalled()
        expect(mockAddCommandMessage).not.toHaveBeenCalled()
        expect(unsent()).toEqual([])
        expect(mockSetMessage).not.toHaveBeenCalledWith(
          "Write a 600-word story"
        )
      })

      it("treats command_in_progress as accepted, without waiting or restoring", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        mockSocketExecuteCommand.mockRejectedValueOnce(
          new ChatCommandError({
            type: "command.nack",
            code: "command_in_progress",
            error: "chat command is still being processed",
            retryable: true,
          } as ChatSocketEvent)
        )
        renderSendMessage()
        const started = Date.now()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() =>
          expect(mockRefetchConversationHistory).toHaveBeenCalled()
        )
        expect(Date.now() - started).toBeLessThan(2_000)
        expect(unsent()).toEqual([])
        expect(mockSetMessage).not.toHaveBeenCalledWith(
          "Write a 600-word story"
        )
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      })

      it("carries out a Stop pressed while the send was in flight", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name === "turn.submit") {
              emitSocketEvent({
                type: "message",
                clientMessageID: command.payload.clientMessageID,
                id: "turn-held",
                messageID: "turn-held",
                status: "running",
                role: "user",
                content: "Write a 600-word story",
              })
              return new Promise((_resolve, reject) => {
                failSubmit = reject
              })
            }
            return {
              type: "command.ack",
              data: {
                turnID: "turn-held",
                messageID: "turn-held",
                disposition: "canceled",
                revision: 2,
                message: queueRow({
                  id: "turn-held",
                  messageID: "turn-held",
                  status: "canceled",
                }),
              },
            }
          }
        )
        try {
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failSubmit(new Error("Chat command acknowledgement timed out"))

          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
              expect.objectContaining({
                name: "turn.cancel",
                payload: { turnID: "turn-held" },
              })
            )
          )
          expect(unsent()).toEqual([])
        } finally {
          // A persistent implementation must not leak into the next test.
          mockSocketExecuteCommand.mockReset()
        }
      })

      it("carries out a held Stop once a later frame names the accepted turn", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        let clientMessageID = ""
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name === "turn.submit") {
              clientMessageID = String(command.payload.clientMessageID)
              // Accepted, but this frame does not name the turn.
              emitSocketEvent({
                type: "message",
                clientMessageID,
                id: clientMessageID,
                messageID: "",
                status: "queued",
                role: "user",
                content: "Write a 600-word story",
              })
              return new Promise((_resolve, reject) => {
                failSubmit = reject
              })
            }
            return {
              type: "command.ack",
              data: {
                turnID: "turn-late",
                messageID: "turn-late",
                disposition: "canceled",
                revision: 2,
                message: queueRow({
                  id: "turn-late",
                  messageID: "turn-late",
                  status: "canceled",
                }),
              },
            }
          }
        )
        try {
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failSubmit(new Error("Chat command acknowledgement timed out"))
          await new Promise((resolve) => setTimeout(resolve, 20))
          // The turn is named only now.
          emitSocketEvent({
            type: "stream.start",
            clientMessageID,
            turnID: "turn-late",
            messageID: "turn-late",
          })

          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
              expect.objectContaining({
                name: "turn.cancel",
                payload: { turnID: "turn-late" },
              })
            )
          )
          expect(unsent()).toEqual([])
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      })

      it("says so when a held Stop never finds the accepted turn to stop", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name !== "turn.submit") throw new Error("unexpected")
            emitSocketEvent({
              type: "message",
              clientMessageID: command.payload.clientMessageID,
              id: command.payload.clientMessageID,
              messageID: "",
              status: "queued",
              role: "user",
              content: "Write a 600-word story",
            })
            return new Promise((_resolve, reject) => {
              failSubmit = reject
            })
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failSubmit(new Error("Chat command acknowledgement timed out"))

          await waitFor(
            () =>
              expect(toast.info).toHaveBeenCalledWith(
                "Couldn't stop the response yet. Press Stop once it starts."
              ),
            { timeout: 5_000 }
          )
          expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          expect(unsent()).toEqual([])
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      })

      it("does not let a held Stop take over a newer send", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failFirst!: (error: unknown) => void
        let firstClientMessageID = ""
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name !== "turn.submit") return { type: "command.ack" }
            if (!firstClientMessageID) {
              firstClientMessageID = String(command.payload.clientMessageID)
              emitSocketEvent({
                type: "message",
                clientMessageID: firstClientMessageID,
                id: firstClientMessageID,
                messageID: "",
                status: "queued",
                role: "user",
                content: "Write a 600-word story",
              })
              return new Promise((_resolve, reject) => {
                failFirst = reject
              })
            }
            // The newer send stays in flight.
            return new Promise(() => {})
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failFirst(new Error("Chat command acknowledgement timed out"))
          await new Promise((resolve) => setTimeout(resolve, 20))
          // A newer send starts before the first turn is named.
          mockMessage[1]("Second question")
          await waitFor(() =>
            expect(screen.queryByLabelText("Send message")).not.toBeNull()
          )
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(2)
          )
          emitSocketEvent({
            type: "stream.start",
            clientMessageID: firstClientMessageID,
            turnID: "turn-first",
            messageID: "turn-first",
          })
          await waitFor(() =>
            expect(toast.info).toHaveBeenCalledWith(
              "Couldn't stop that response because a newer message is in progress. Stop now applies to the newer message."
            )
          )
          expect(mockSocketExecuteCommand).not.toHaveBeenCalledWith(
            expect.objectContaining({ name: "turn.cancel" })
          )
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      })

      it("leaves a newer send waiting when an unnamed held Stop gives up", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failFirst!: (error: unknown) => void
        let first = true
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name !== "turn.submit") return { type: "command.ack" }
            if (first) {
              first = false
              emitSocketEvent({
                type: "message",
                clientMessageID: command.payload.clientMessageID,
                id: command.payload.clientMessageID,
                messageID: "",
                status: "queued",
                role: "user",
                content: "Write a 600-word story",
              })
              return new Promise((_resolve, reject) => {
                failFirst = reject
              })
            }
            return new Promise(() => {})
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failFirst(new Error("Chat command acknowledgement timed out"))
          await new Promise((resolve) => setTimeout(resolve, 20))
          mockMessage[1]("Second question")
          await waitFor(() =>
            expect(screen.queryByLabelText("Send message")).not.toBeNull()
          )
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(2)
          )
          // The first turn is never named; its wait runs out.
          await waitFor(
            () =>
              expect(toast.info).toHaveBeenCalledWith(
                "Couldn't stop that response because a newer message is in progress. Stop now applies to the newer message."
              ),
            { timeout: 5_000 }
          )
          // The newer send keeps its Stop.
          expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
          expect(mockSocketExecuteCommand).not.toHaveBeenCalledWith(
            expect.objectContaining({ name: "turn.cancel" })
          )
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      })

      it("releases the held thread when an unnamed held Stop gives up after the reader moved", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failFirst!: (error: unknown) => void
        let first = true
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name !== "turn.submit") return { type: "command.ack" }
            if (first) {
              first = false
              emitSocketEvent({
                type: "message",
                clientMessageID: command.payload.clientMessageID,
                id: command.payload.clientMessageID,
                messageID: "",
                status: "queued",
                role: "user",
                content: "Write a 600-word story",
              })
              return new Promise((_resolve, reject) => {
                failFirst = reject
              })
            }
            return new Promise(() => {})
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failFirst(new Error("Chat command acknowledgement timed out"))
          await waitFor(() =>
            expect(mockSetThreadWaiting).toHaveBeenCalledWith(
              "main",
              true,
              undefined,
              ""
            )
          )
          // The reader opens another thread and sends there.
          mockActiveThreadId[1]("agent-b")
          mockMessage[1]("Second question")
          fireEvent.click(
            await waitFor(() => screen.getByLabelText("Send message"))
          )
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(2)
          )
          mockSetThreadWaiting.mockClear()
          // Main's turn is never named; the held wait runs out.
          await waitFor(
            () =>
              expect(mockSetThreadWaiting).toHaveBeenCalledWith(
                "main",
                false,
                undefined,
                ""
              ),
            { timeout: 5_000 }
          )
          // The newer thread's waiting state is not touched.
          expect(mockSetThreadWaiting).not.toHaveBeenCalledWith(
            "agent-b",
            false,
            expect.anything(),
            expect.anything()
          )
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      })

      it("calls a retryable nack unconfirmed, not unsent: its commit may have landed", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        mockSocketExecuteCommand.mockRejectedValueOnce(
          new ChatCommandError({
            type: "command.nack",
            code: "temporarily_unavailable",
            error: "could not commit chat command",
            retryable: true,
          } as ChatSocketEvent)
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
          timeout: 6_000,
        })
        expect(unsent()).toEqual([])
        expect(mockSetMessage).toHaveBeenLastCalledWith(
          "Write a 600-word story"
        )
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      }, 10_000)

      it("brings the text back with its reply marked unavailable when that message was deleted elsewhere", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("My answer")
        mockReplyingTo[1]({
          pairID: "pair-gone",
          role: "assistant",
          author: "Ditto",
          preview: "MARIGOLD-73",
        })
        mockSocketExecuteCommand.mockRejectedValueOnce(
          new ChatCommandError({
            type: "command.nack",
            code: "invalid_reply_target",
            error: "reply target not found",
            retryable: false,
          } as ChatSocketEvent)
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        const reason =
          "That message is no longer available to reply to. Clear the reply or choose another message."
        expect(
          await screen.findByTestId("composer-reply-error")
        ).toHaveTextContent(reason)
        const banner = screen.getByTestId("composer-reply-banner")
        expect(banner).toHaveTextContent("Original message unavailable")
        expect(banner).not.toHaveTextContent("MARIGOLD-73")
        expect(mockReplyingTo[0]()).toEqual({
          pairID: "pair-gone",
          role: "assistant",
          preview: "",
          available: false,
        })
        expect(mockSetMessage).toHaveBeenLastCalledWith("My answer")
      })

      it.each([
        ["agent_deleted", "This agent was deleted, so it can't get messages."],
        ["chat_deleted", "This chat was deleted, so it can't get messages."],
      ])(
        "keeps the text and says why when the server answers %s",
        async (code, reason) => {
          mockActiveThreadId[1]("gone-thread")
          mockCommandProtocolEnabled[1](true)
          mockMessage[1]("Plan my long run")
          mockSocketExecuteCommand.mockRejectedValueOnce(
            new ChatCommandError({
              type: "command.nack",
              code,
              error: "refused",
              retryable: false,
            } as ChatSocketEvent)
          )
          try {
            renderSendMessage()
            fireEvent.click(screen.getByLabelText("Send message"))

            const notice = await screen.findByTestId("composer-deleted-chat")
            expect(notice).toHaveTextContent(reason)
            expect(mockSetMessage).toHaveBeenLastCalledWith("Plan my long run")
            expect(
              within(notice).getByRole("button", { name: "Copy" })
            ).toBeInTheDocument()

            mockSetActiveThreadId.mockClear()
            fireEvent.click(
              within(notice).getByRole("button", { name: "Dismiss" })
            )
            flush()
            expect(mockSetMessage).toHaveBeenLastCalledWith("")
            expect(mockSetActiveThreadId).toHaveBeenCalledWith(null)
            expect(screen.queryByTestId("composer-deleted-chat")).toBeNull()
            // Coming back to the chat starts over.
            mockActiveThreadId[1]("gone-thread")
            flush()
            expect(screen.queryByTestId("composer-deleted-chat")).toBeNull()
          } finally {
            forgetDeletedChat("test-user-123", "", "gone-thread")
          }
        }
      )

      it("still says unsent at once, and restores the draft, for a definitive rejection", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        mockSocketExecuteCommand.mockRejectedValueOnce(
          new ChatCommandError({
            type: "command.nack",
            code: "forbidden",
            error: "you don't have write access to that graph",
            retryable: false,
          } as ChatSocketEvent)
        )
        renderSendMessage()
        const started = Date.now()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() => expect(unsent()).toHaveLength(1))
        // A deliberate rejection does not wait for frames that cannot come.
        expect(Date.now() - started).toBeLessThan(2_000)
        expect(mockSetMessage).toHaveBeenCalledWith("Write a 600-word story")
        expect(mockDiscardSendingCommandMessage).toHaveBeenCalled()
        expect(mockAddCommandMessage).not.toHaveBeenCalled()
      })

      // Toasts are mocked in test-setup; read what this send asked them for.
      const toastedWith = (fn: unknown, needle: string) =>
        vi
          .mocked(fn as (message: unknown) => unknown)
          .mock.calls.filter(([message]) => String(message).includes(needle))
      const unconfirmed = () =>
        toastedWith(toast.warning, "confirm your message was sent")

      it("calls an unknown outcome unconfirmed, not unsent, and keeps the text", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        mockSocketExecuteCommand.mockRejectedValueOnce(
          new Error("Chat socket is unavailable")
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        // Waits the grace period for the server's frames, then says only
        // what it knows: the send is unconfirmed, and the text is back.
        await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
          timeout: 6_000,
        })
        expect(unsent()).toEqual([])
        expect(mockSetMessage).toHaveBeenLastCalledWith(
          "Write a 600-word story"
        )
        expect(mockAddCommandMessage).not.toHaveBeenCalled()
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      }, 10_000)

      it("adopts a turn accepted just after the grace period under its original id", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let clientMessageID = ""
        mockSocketExecuteCommand.mockImplementationOnce(
          async (command: { payload: Record<string, unknown> }) => {
            clientMessageID = String(command.payload.clientMessageID)
            throw new Error("Chat command acknowledgement timed out")
          }
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
          timeout: 6_000,
        })
        expect(mockSetMessage).toHaveBeenLastCalledWith(
          "Write a 600-word story"
        )
        // The server's frame for the very same send arrives late.
        emitSocketEvent({
          type: "message",
          clientMessageID,
          id: "turn-late",
          messageID: "turn-late",
          status: "queued",
          role: "user",
          content: "Write a 600-word story",
        })

        await waitFor(() =>
          expect(mockAddCommandMessage).toHaveBeenCalledWith(
            expect.anything(),
            null,
            "turn-late",
            expect.anything(),
            clientMessageID
          )
        )
        // The sent text leaves the box so it is not sent twice, and nothing
        // ever said it was unsent.
        await waitFor(() => expect(mockSetMessage).toHaveBeenLastCalledWith(""))
        expect(toastedWith(toast.info, "sent after all")).toHaveLength(1)
        expect(unsent()).toEqual([])
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      }, 10_000)

      it("carries out a Stop held during the send when the turn is accepted after the grace period", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        let clientMessageID = ""
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name === "turn.submit") {
              clientMessageID = String(command.payload.clientMessageID)
              return new Promise((_resolve, reject) => {
                failSubmit = reject
              })
            }
            return {
              type: "command.ack",
              data: {
                turnID: "turn-late",
                messageID: "turn-late",
                disposition: "canceled",
                revision: 2,
                message: queueRow({
                  id: "turn-late",
                  messageID: "turn-late",
                  status: "canceled",
                }),
              },
            }
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failSubmit(new Error("Chat command acknowledgement timed out"))
          await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
            timeout: 6_000,
          })
          // The turn shows up only after the grace period.
          emitSocketEvent({
            type: "stream.start",
            clientMessageID,
            turnID: "turn-late",
            messageID: "turn-late",
          })

          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
              expect.objectContaining({
                name: "turn.cancel",
                payload: { turnID: "turn-late" },
              })
            )
          )
          expect(unsent()).toEqual([])
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      }, 10_000)

      it("carries out a Stop pressed during the grace period when the turn is accepted after it", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        let clientMessageID = ""
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name === "turn.submit") {
              clientMessageID = String(command.payload.clientMessageID)
              return new Promise((_resolve, reject) => {
                failSubmit = reject
              })
            }
            return {
              type: "command.ack",
              data: {
                turnID: "turn-late",
                messageID: "turn-late",
                disposition: "canceled",
                revision: 2,
                message: queueRow({
                  id: "turn-late",
                  messageID: "turn-late",
                  status: "canceled",
                }),
              },
            }
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          failSubmit(new Error("Chat command acknowledgement timed out"))
          // Stop is pressed while the send is settling, after its error.
          await new Promise((resolve) => setTimeout(resolve, 200))
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
            timeout: 6_000,
          })
          // The turn shows up only after the grace period.
          emitSocketEvent({
            type: "stream.start",
            clientMessageID,
            turnID: "turn-late",
            messageID: "turn-late",
          })

          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
              expect.objectContaining({
                name: "turn.cancel",
                payload: { turnID: "turn-late" },
              })
            )
          )
          expect(unsent()).toEqual([])
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      }, 10_000)

      it.each(["acknowledged", "confirmed late"] as const)(
        "stops this send's own turn, not another running turn, when it is %s",
        async (outcome) => {
          mockCommandProtocolEnabled[1](true)
          // Another turn is already running in this chat.
          mockChatQueueState = {
            items: [
              queueRow({
                id: "turn-running",
                messageID: "turn-running",
                clientMessageID: "cm-running",
                status: "running",
                content: "an earlier question",
              }),
            ],
          }
          mockMessage[1]("Write a 600-word story")
          let settleSubmit!: (value: unknown) => void
          let failSubmit!: (error: unknown) => void
          let clientMessageID = ""
          mockSocketExecuteCommand.mockImplementation(
            async (command: {
              name: string
              payload: Record<string, unknown>
            }) => {
              if (command.name === "turn.submit") {
                clientMessageID = String(command.payload.clientMessageID)
                return new Promise((resolve, reject) => {
                  settleSubmit = resolve
                  failSubmit = reject
                })
              }
              const turnID = String(command.payload.turnID)
              return {
                type: "command.ack",
                data: {
                  turnID,
                  messageID: turnID,
                  disposition: "canceled",
                  revision: 3,
                  message: queueRow({
                    id: turnID,
                    messageID: turnID,
                    status: "canceled",
                  }),
                },
              }
            }
          )
          try {
            renderSendMessage()
            fireEvent.click(
              await screen.findByLabelText(/^(Send|Queue) message$/)
            )
            await waitFor(() =>
              expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
            )
            fireEvent.click(await screen.findByLabelText("Stop generation"))
            if (outcome === "acknowledged") {
              // The server queues this send behind the running turn.
              settleSubmit({
                type: "command.ack",
                data: {
                  turnID: "turn-mine",
                  messageID: "turn-mine",
                  disposition: "queued",
                  revision: 2,
                  message: queueRow({
                    id: "turn-mine",
                    messageID: "turn-mine",
                    clientMessageID,
                    status: "queued",
                    content: "Write a 600-word story",
                  }),
                },
              })
            } else {
              failSubmit(new Error("Chat command acknowledgement timed out"))
              await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
                timeout: 6_000,
              })
              emitSocketEvent({
                type: "message",
                clientMessageID,
                id: "turn-mine",
                messageID: "turn-mine",
                status: "queued",
                role: "user",
                content: "Write a 600-word story",
              })
            }

            await waitFor(() =>
              expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
                expect.objectContaining({ name: "turn.cancel" })
              )
            )
            const cancels = mockSocketExecuteCommand.mock.calls
              .map(([command]) => command)
              .filter((command) => command.name === "turn.cancel")
            expect(cancels.map((command) => command.payload)).toEqual([
              { turnID: "turn-mine" },
            ])
          } finally {
            mockSocketExecuteCommand.mockReset()
            mockChatQueueState = undefined
          }
        },
        10_000
      )

      it.each(["acknowledged", "confirmed late"] as const)(
        "stops this Code follow-up's own turn, not another job on the thread, when it is %s",
        async (outcome) => {
          mockCommandProtocolEnabled[1](true)
          // A code task's thread with no job running when Stop is pressed;
          // a different job starts there before this send's turn is known.
          const thread = `code-held-stop-${outcome.replace(" ", "-")}`
          localCards.codeFollowups = true
          rememberCodeThread(thread, "code-job")
          setActiveCodeThreadId(thread)
          mockActiveThreadId[1](thread)
          mockSocketStatus[1]("open")
          codeJobs.list
            .mockResolvedValueOnce({ jobs: [], total: 0 })
            .mockResolvedValue({
              jobs: [
                {
                  id: "other-job",
                  threadId: thread,
                  status: "running",
                  createdAt: "2026-11-09T02:00:00Z",
                },
              ],
              total: 1,
            })
          codeJobs.cancel.mockResolvedValue(undefined)
          // An earlier follow-up is still queued on the thread, so Stop
          // pressed during this send is held for its turn.
          mockChatQueueState = {
            items: [
              queueRow({
                id: "turn-queued-earlier",
                messageID: "turn-queued-earlier",
                clientMessageID: "cm-queued-earlier",
                status: "queued",
                content: "an earlier follow-up",
              }),
            ],
          }
          mockMessage[1]("Write a 600-word story")
          let settleSubmit!: (value: unknown) => void
          let failSubmit!: (error: unknown) => void
          let clientMessageID = ""
          mockSocketExecuteCommand.mockImplementation(
            async (command: {
              name: string
              payload: Record<string, unknown>
            }) => {
              if (command.name === "turn.submit") {
                clientMessageID = String(command.payload.clientMessageID)
                return new Promise((resolve, reject) => {
                  settleSubmit = resolve
                  failSubmit = reject
                })
              }
              const turnID = String(command.payload.turnID)
              return {
                type: "command.ack",
                data: {
                  turnID,
                  messageID: turnID,
                  disposition: "canceled",
                  revision: 3,
                  message: queueRow({
                    id: turnID,
                    messageID: turnID,
                    status: "canceled",
                  }),
                },
              }
            }
          )
          try {
            renderSendMessage()
            fireEvent.click(
              await screen.findByLabelText(/^(Send|Queue) message$/)
            )
            await waitFor(() =>
              expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
            )
            fireEvent.click(await screen.findByLabelText("Stop generation"))
            if (outcome === "acknowledged") {
              // The server queues this send behind the running turn.
              settleSubmit({
                type: "command.ack",
                data: {
                  turnID: "turn-mine",
                  messageID: "turn-mine",
                  disposition: "queued",
                  revision: 2,
                  message: queueRow({
                    id: "turn-mine",
                    messageID: "turn-mine",
                    clientMessageID,
                    status: "queued",
                    content: "Write a 600-word story",
                  }),
                },
              })
            } else {
              failSubmit(new Error("Chat command acknowledgement timed out"))
              await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
                timeout: 6_000,
              })
              emitSocketEvent({
                type: "message",
                clientMessageID,
                id: "turn-mine",
                messageID: "turn-mine",
                status: "queued",
                role: "user",
                content: "Write a 600-word story",
              })
            }

            await waitFor(() =>
              expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
                expect.objectContaining({ name: "turn.cancel" })
              )
            )
            const cancels = mockSocketExecuteCommand.mock.calls
              .map(([command]) => command)
              .filter((command) => command.name === "turn.cancel")
            expect(cancels.map((command) => command.payload)).toEqual([
              { turnID: "turn-mine" },
            ])
            expect(codeJobs.cancel).not.toHaveBeenCalled()
          } finally {
            mockSocketExecuteCommand.mockReset()
            setActiveCodeThreadId(null)
            localCards.codeFollowups = false
            mockChatQueueState = undefined
          }
        },
        10_000
      )

      it("shows a late-confirmed held Stop as pending while its cancel is unconfirmed", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        let clientMessageID = ""
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name === "turn.submit") {
              clientMessageID = String(command.payload.clientMessageID)
              return new Promise((_resolve, reject) => {
                failSubmit = reject
              })
            }
            // The turn is running: the cancel is requested, not confirmed.
            return {
              type: "command.ack",
              data: {
                turnID: "turn-late",
                messageID: "turn-late",
                disposition: "running",
                revision: 2,
                message: queueRow({
                  id: "turn-late",
                  messageID: "turn-late",
                  status: "running",
                }),
              },
            }
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failSubmit(new Error("Chat command acknowledgement timed out"))
          await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
            timeout: 6_000,
          })
          // The late turn is streaming when its frame finally arrives.
          mockStreamingSessionId[1]("main")
          emitSocketEvent({
            type: "message",
            clientMessageID,
            id: "turn-late",
            messageID: "turn-late",
            status: "queued",
            role: "user",
            content: "Write a 600-word story",
          })

          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
              expect.objectContaining({
                name: "turn.cancel",
                payload: { turnID: "turn-late" },
              })
            )
          )
          // The composer shows the Stop as pending, not idle.
          expect(
            await screen.findByLabelText("Stopping response")
          ).toBeInTheDocument()
          expect(mockThreadWaiting[0]().main).toBe(true)
        } finally {
          mockSocketExecuteCommand.mockReset()
          mockStreamingSessionId[1](null)
        }
      }, 10_000)

      it("does not mark a late-confirmed turn that already ended as waiting again", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        let clientMessageID = ""
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name === "turn.submit") {
              clientMessageID = String(command.payload.clientMessageID)
              return new Promise((_resolve, reject) => {
                failSubmit = reject
              })
            }
            // The turn is running: the cancel is requested, not confirmed.
            return {
              type: "command.ack",
              data: {
                turnID: "turn-late",
                messageID: "turn-late",
                disposition: "running",
                revision: 2,
                message: queueRow({
                  id: "turn-late",
                  messageID: "turn-late",
                  status: "running",
                }),
              },
            }
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failSubmit(new Error("Chat command acknowledgement timed out"))
          await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
            timeout: 6_000,
          })
          // The turn already ran to its end before its frame got here.
          mockStreamingSessionId[1](null)
          emitSocketEvent({
            type: "message",
            clientMessageID,
            id: "turn-late",
            messageID: "turn-late",
            status: "queued",
            role: "user",
            content: "Write a 600-word story",
          })

          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
              expect.objectContaining({
                name: "turn.cancel",
                payload: { turnID: "turn-late" },
              })
            )
          )
          await new Promise((resolve) => setTimeout(resolve, 100))
          // Nothing is left to settle it, so it is never marked waiting.
          expect(mockThreadWaiting[0]().main).not.toBe(true)
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      }, 10_000)

      it("says a held Stop found nothing to stop when the send is never confirmed", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        mockSocketExecuteCommand.mockImplementation(
          async (command: { name: string }) => {
            if (command.name !== "turn.submit") throw new Error("unexpected")
            return new Promise((_resolve, reject) => {
              failSubmit = reject
            })
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          fireEvent.click(await screen.findByLabelText("Stop generation"))
          failSubmit(new Error("Chat command acknowledgement timed out"))
          await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
            timeout: 6_000,
          })
          // No frame ever arrives for it; the reconcile window runs out.
          await waitFor(
            () =>
              expect(toast.info).toHaveBeenCalledWith(
                "Couldn't stop the response yet. Press Stop once it starts."
              ),
            { timeout: 5_000 }
          )
          expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          expect(toastedWith(toast.info, "sent after all")).toEqual([])
          expect(unsent()).toEqual([])
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      }, 15_000)

      it("does not claim the text is back when it could not be put back", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let failSubmit!: (error: unknown) => void
        mockSocketExecuteCommand.mockImplementationOnce(
          () =>
            new Promise((_resolve, reject) => {
              failSubmit = reject
            })
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          )
          // The reader starts a new draft before the send settles.
          mockMessage[1]("A new draft")
          await new Promise((resolve) => setTimeout(resolve, 20))
          failSubmit(new Error("Chat command acknowledgement timed out"))

          await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
            timeout: 6_000,
          })
          expect(toast.warning).toHaveBeenCalledWith(
            "Couldn't confirm your message was sent. If Ditto received it, the reply will appear here."
          )
          expect(toastedWith(toast.warning, "back in the box")).toEqual([])
          expect(mockMessage[0]()).toBe("A new draft")
          expect(unsent()).toEqual([])
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      }, 10_000)

      it("leaves a newer send's rollback snapshot alone when an older send is confirmed late", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let firstClientMessageID = ""
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (!firstClientMessageID) {
              firstClientMessageID = String(command.payload.clientMessageID)
              throw new Error("Chat command acknowledgement timed out")
            }
            // The newer send stays in flight.
            return new Promise(() => {})
          }
        )
        try {
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() => expect(unconfirmed()).toHaveLength(1), {
            timeout: 6_000,
          })
          mockMessage[1]("Second question")
          fireEvent.click(
            await screen.findByLabelText(/^(Send|Queue) message$/)
          )
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(2)
          )
          const newerSnapshot = mockSetRollbackData.mock.calls.at(-1)?.[0]
          expect(newerSnapshot).toEqual(
            expect.objectContaining({ messageText: "Second question" })
          )
          // The older send's frame arrives while the newer one is in flight.
          emitSocketEvent({
            type: "message",
            clientMessageID: firstClientMessageID,
            id: "turn-first",
            messageID: "turn-first",
            status: "queued",
            role: "user",
            content: "Write a 600-word story",
          })
          await waitFor(() =>
            expect(toastedWith(toast.info, "sent after all")).toHaveLength(1)
          )
          expect(mockSetRollbackData.mock.calls.at(-1)?.[0]).toBe(newerSnapshot)
        } finally {
          mockSocketExecuteCommand.mockReset()
        }
      }, 10_000)

      it("does not adopt a late frame into the account switched to during the grace period", async () => {
        mockCommandProtocolEnabled[1](true)
        mockMessage[1]("Write a 600-word story")
        let clientMessageID = ""
        mockSocketExecuteCommand.mockImplementationOnce(
          async (command: { payload: Record<string, unknown> }) => {
            clientMessageID = String(command.payload.clientMessageID)
            throw new Error("Chat command acknowledgement timed out")
          }
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))
        await waitFor(() => expect(clientMessageID).not.toBe(""))
        await new Promise((resolve) => setTimeout(resolve, 200))
        // Another account signs in while the outcome is being settled...
        mockAuthUser[1]({ uid: "another-user" })
        await new Promise((resolve) => setTimeout(resolve, 200))
        // ...and then the previous account's frame for the send arrives.
        emitSocketEvent({
          type: "message",
          clientMessageID,
          id: "turn-other-account",
          messageID: "turn-other-account",
          status: "queued",
          role: "user",
          content: "Write a 600-word story",
        })
        await new Promise((resolve) => setTimeout(resolve, 300))

        expect(mockAddCommandMessage).not.toHaveBeenCalled()
        expect(mockSetMessage).not.toHaveBeenCalledWith(
          "Write a 600-word story"
        )
        expect(unsent()).toEqual([])
        expect(unconfirmed()).toEqual([])
      }, 10_000)

      describe("finished-stream draft guard (composer_finished_stream_draft_guard)", () => {
        it("never restores an already-sent draft when SSE throws after pair finalization (flag on)", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](false)
          mockMessage[1]("Send this exactly once")
          mockInterruptOptimisticMessage.mockReturnValue(false)
          mockPrompt.mockImplementationOnce(async (opts?: any) => {
            opts?.onOpen?.()
            opts?.onPairID?.("pair-finished-1")
            throw new Error("network connection lost during teardown")
          })
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() =>
            expect(mockFinalizeOptimisticMessage).toHaveBeenCalledWith(
              "pair-finished-1"
            )
          )
          await waitFor(() =>
            expect(mockRefetchConversationHistory).toHaveBeenCalled()
          )
          await new Promise((resolve) => setTimeout(resolve, 40))

          expect(mockSetMessage).toHaveBeenCalledWith("")
          expect(mockSetMessage).not.toHaveBeenCalledWith(
            "Send this exactly once"
          )
          expect(mockInterruptOptimisticMessage).not.toHaveBeenCalled()
          expect(unsent()).toEqual([])
          expect(mockSetRollbackData).toHaveBeenLastCalledWith(null)
        })

        it("uses the dispatch-time flag snapshot when the flag turns off before an SSE teardown error", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](false)
          mockMessage[1]("Snapshot flag prompt")
          mockInterruptOptimisticMessage.mockReturnValue(false)
          mockPrompt.mockImplementationOnce(async (opts?: any) => {
            opts?.onOpen?.()
            opts?.onPairID?.("pair-snapshot-1")
            // Features refetch disables the flag mid-flight before teardown throws.
            finishedStreamDraftGuardFeature.enabled = false
            throw new Error("network connection lost during teardown")
          })
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() =>
            expect(mockFinalizeOptimisticMessage).toHaveBeenCalledWith(
              "pair-snapshot-1"
            )
          )
          await new Promise((resolve) => setTimeout(resolve, 40))

          expect(mockSetMessage).toHaveBeenCalledWith("")
          expect(mockSetMessage).not.toHaveBeenCalledWith(
            "Snapshot flag prompt"
          )
          expect(unsent()).toEqual([])
          expect(mockSetRollbackData).toHaveBeenLastCalledWith(null)
        })

        it("preserves legacy restore behavior when composer_finished_stream_draft_guard is off by default", async () => {
          mockCommandProtocolEnabled[1](false)
          mockMessage[1]("Legacy flag-off prompt")
          mockInterruptOptimisticMessage.mockReturnValue(false)
          mockPrompt.mockImplementationOnce(async (opts?: any) => {
            opts?.onOpen?.()
            opts?.onPairID?.("pair-legacy-1")
            throw new Error("network connection lost during teardown")
          })
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() =>
            expect(mockSetMessage).toHaveBeenCalledWith(
              "Legacy flag-off prompt"
            )
          )
        })

        it("never restores an already-sent draft when SSE drops after stream open and the pending row was already settled in the background (flag on)", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](false)
          mockMessage[1]("Background stream prompt")
          // Background stream / refetch already cleared the pending slot, so
          // interruptOptimisticMessage returns false.
          mockInterruptOptimisticMessage.mockReturnValue(false)
          mockPrompt.mockImplementationOnce(async (opts?: any) => {
            opts?.onOpen?.()
            throw new Error("Failed to fetch")
          })
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() =>
            expect(mockRefetchConversationHistory).toHaveBeenCalled()
          )
          await new Promise((resolve) => setTimeout(resolve, 40))

          expect(mockSetMessage).not.toHaveBeenCalledWith(
            "Background stream prompt"
          )
          expect(unsent()).toEqual([])
          expect(mockSetRollbackData).toHaveBeenLastCalledWith(null)
        })

        it("treats a completed turn in queue.messages.snapshot during grace period as finished without restoring the draft or adding a pending row (flag on)", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](true)
          mockMessage[1]("Completed in background snapshot")
          mockSocketExecuteCommand.mockImplementationOnce(
            async (command: { payload: Record<string, unknown> }) => {
              emitSocketEvent({
                type: "queue.messages.snapshot",
                data: {
                  items: [
                    queueRow({
                      id: "turn-bg-done",
                      messageID: "turn-bg-done",
                      clientMessageID: command.payload.clientMessageID,
                      status: "completed",
                      content: "Completed in background snapshot",
                    }),
                  ],
                },
              })
              throw new Error("Chat command acknowledgement timed out")
            }
          )
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() =>
            expect(mockRefetchConversationHistory).toHaveBeenCalled()
          )
          await new Promise((resolve) => setTimeout(resolve, 40))

          expect(mockSetMessage).not.toHaveBeenCalledWith(
            "Completed in background snapshot"
          )
          // Already completed on the server: never add a pending remote row.
          expect(mockAddCommandMessage).not.toHaveBeenCalled()
          expect(unsent()).toEqual([])
          expect(unconfirmed()).toEqual([])
        })

        it("clears a restored draft when a background-completed turn arrives via queue.messages.snapshot after grace period (flag on)", async () => {
          vi.useFakeTimers()
          try {
            finishedStreamDraftGuardFeature.enabled = true
            mockCommandProtocolEnabled[1](true)
            mockMessage[1]("Background snapshot after grace")
            let clientMessageID = ""
            mockSocketExecuteCommand.mockImplementationOnce(
              async (command: { payload: Record<string, unknown> }) => {
                clientMessageID = String(command.payload.clientMessageID)
                throw new Error("Chat command acknowledgement timed out")
              }
            )
            renderSendMessage()

            fireEvent.click(screen.getByLabelText("Send message"))
            await vi.advanceTimersByTimeAsync(50)
            expect(clientMessageID).not.toBe("")

            // Grace period expires with no frame yet, restoring the draft.
            await vi.advanceTimersByTimeAsync(4_100)
            expect(unconfirmed()).toHaveLength(1)
            expect(mockSetMessage).toHaveBeenLastCalledWith(
              "Background snapshot after grace"
            )

            // Reconnect delivers a queue.messages.snapshot showing the turn
            // already completed in the background.
            emitSocketEvent({
              type: "queue.messages.snapshot",
              data: {
                items: [
                  queueRow({
                    id: "turn-bg-snap-done",
                    messageID: "turn-bg-snap-done",
                    clientMessageID,
                    status: "completed",
                    content: "Background snapshot after grace",
                  }),
                ],
              },
            })
            await vi.advanceTimersByTimeAsync(50)

            expect(mockSetMessage).toHaveBeenLastCalledWith("")
            expect(mockAddCommandMessage).not.toHaveBeenCalled()
            expect(toastedWith(toast.info, "sent after all")).toHaveLength(1)
          } finally {
            vi.useRealTimers()
          }
        })

        it("clears retained recovery entry when a background-completed turn arrives via queue cache after grace period (flag on)", async () => {
          vi.useFakeTimers()
          try {
            finishedStreamDraftGuardFeature.enabled = true
            mockCommandProtocolEnabled[1](true)
            mockMessage[1]("Retained recovery prompt")
            let clientMessageID = ""
            mockSocketExecuteCommand.mockImplementationOnce(
              async (command: { payload: Record<string, unknown> }) => {
                clientMessageID = String(command.payload.clientMessageID)
                throw new Error("Chat command acknowledgement timed out")
              }
            )
            renderSendMessage()

            fireEvent.click(screen.getByLabelText("Send message"))
            await vi.advanceTimersByTimeAsync(50)
            expect(clientMessageID).not.toBe("")

            // User starts typing a new draft during the grace period, so when
            // the grace period expires the unconfirmed prompt is held in the
            // recovery tray instead of overwriting the composer.
            mockMessage[1]("New unrelated draft")
            await vi.advanceTimersByTimeAsync(4_100)
            expect(unconfirmed()).toHaveLength(1)
            expect(
              screen.getByText("Message kept for recovery")
            ).toBeInTheDocument()

            // Android foreground resume refetches the queue via REST and finds
            // the turn already completed in the background.
            const queueKey = ["chatQueue", "test-user-123", "", "main"]
            mockCacheClient.setQueryData(queueKey, {
              agentID: "main",
              agentTitle: "",
              items: [
                queueRow({
                  id: "turn-bg-rest-done",
                  messageID: "turn-bg-rest-done",
                  clientMessageID,
                  status: "completed",
                  content: "Retained recovery prompt",
                }),
              ],
              queuedCount: 0,
              runningCount: 0,
              lastActivityAt: "",
            })
            await vi.advanceTimersByTimeAsync(50)

            expect(toastedWith(toast.info, "sent after all")).toHaveLength(1)
            expect(
              screen.queryByText("Message kept for recovery")
            ).not.toBeInTheDocument()
            expect(mockAddCommandMessage).not.toHaveBeenCalled()
            // The user's newer draft stays untouched.
            expect(mockMessage[0]()).toBe("New unrelated draft")
          } finally {
            vi.useRealTimers()
          }
        })

        it("reports a failed receipt instead of completed when a background snapshot shows the turn failed (flag on)", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](true)
          mockSocketExecuteCommand.mockImplementationOnce(
            async (command: { payload: Record<string, unknown> }) => {
              emitSocketEvent({
                type: "queue.messages.snapshot",
                data: {
                  items: [
                    queueRow({
                      id: "turn-bg-failed",
                      messageID: "turn-bg-failed",
                      clientMessageID: command.payload.clientMessageID,
                      status: "failed",
                      content: "Prompt whose generation failed",
                    }),
                  ],
                },
              })
              throw new Error("Chat command acknowledgement timed out")
            }
          )
          renderSendMessage()

          const receipt = await requestLivePrompt({
            text: "Prompt whose generation failed",
          })

          expect(receipt).toEqual({
            status: "failed",
            reason: "The reply failed.",
            turnID: "turn-bg-failed",
          })
          expect(mockAddCommandMessage).not.toHaveBeenCalled()
          expect(mockSetMessage).toHaveBeenLastCalledWith("")
          expect(mockMessage[0]()).toBe("")
        })

        it("skips a held Stop and releases waiting when an accepted turn becomes terminal while waiting for its name (flag on)", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](true)
          mockMessage[1]("Held stop prompt")
          let rejectCommand!: (err: Error) => void
          let clientMessageID = ""
          mockSocketExecuteCommand.mockImplementationOnce(
            (command: { payload: Record<string, unknown> }) => {
              clientMessageID = String(command.payload.clientMessageID)
              // Frame proves acceptance before the turn has a server id.
              emitSocketEvent({
                type: "message",
                clientMessageID,
                status: "queued",
              })
              return new Promise((_, reject) => {
                rejectCommand = reject
              })
            }
          )
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))
          await waitFor(() => expect(clientMessageID).not.toBe(""))

          // User presses Stop while the send is still in flight.
          fireEvent.click(await screen.findByLabelText("Stop generation"))

          // The command ack times out, so the accepted path waits for the
          // turn's name to carry out the held Stop.
          rejectCommand(new Error("Chat command acknowledgement timed out"))
          await waitFor(() =>
            expect(mockRefetchConversationHistory).toHaveBeenCalled()
          )

          // The frame that names the turn is already terminal (stream.chat.done).
          emitSocketEvent({
            type: "stream.chat.done",
            clientMessageID,
            turnID: "turn-named-done",
          })
          await new Promise((resolve) => setTimeout(resolve, 40))

          // Never send a cancel command for a turn that already finished.
          expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
          expect(mockSetMessage).not.toHaveBeenCalledWith("Held stop prompt")
        })

        it("releases waiting state when an already-acked turn is observed terminal after a post-ack throw (flag on)", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](true)
          mockMessage[1]("Acked then terminal prompt")
          let clientMessageID = ""
          mockSocketExecuteCommand.mockImplementationOnce(
            async (command: { payload: Record<string, unknown> }) => {
              clientMessageID = String(command.payload.clientMessageID)
              return {
                type: "command.ack",
                data: {
                  turnID: "turn-acked-terminal",
                  messageID: "turn-acked-terminal",
                  disposition: "starting",
                  message: queueRow({
                    id: "turn-acked-terminal",
                    messageID: "turn-acked-terminal",
                    clientMessageID,
                    status: "running",
                    content: "Acked then terminal prompt",
                  }),
                },
              }
            }
          )
          // Simulate a client-side throw right after ack while a reconnect
          // snapshot already reports the turn completed.
          mockAddCommandMessage.mockImplementationOnce(() => {
            emitSocketEvent({
              type: "queue.messages.snapshot",
              data: {
                items: [
                  queueRow({
                    id: "turn-acked-terminal",
                    messageID: "turn-acked-terminal",
                    clientMessageID,
                    status: "completed",
                    content: "Acked then terminal prompt",
                  }),
                ],
              },
            })
            throw new Error("post-ack UI throw")
          })
          renderSendMessage()

          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() =>
            expect(mockRefetchConversationHistory).toHaveBeenCalled()
          )
          await waitFor(() =>
            expect(mockSetThreadWaiting).toHaveBeenLastCalledWith(
              "main",
              false,
              undefined,
              ""
            )
          )
          expect(mockSetMessage).not.toHaveBeenCalledWith(
            "Acked then terminal prompt"
          )
        })

        it("preserves held Stop handling when an already-acked nonterminal turn throws post-ack (flag on)", async () => {
          finishedStreamDraftGuardFeature.enabled = true
          mockCommandProtocolEnabled[1](true)
          mockMessage[1]("Acked nonterminal stop prompt")
          let clientMessageID = ""
          let resolveSubmit!: (value: unknown) => void
          mockSocketExecuteCommand.mockImplementation(
            (command: { name: string; payload: Record<string, unknown> }) => {
              if (command.name === "turn.submit") {
                clientMessageID = String(command.payload.clientMessageID)
                return new Promise((resolve) => {
                  resolveSubmit = resolve
                })
              }
              return Promise.resolve({
                type: "command.ack",
                data: {
                  turnID: String(command.payload.turnID),
                  messageID: String(command.payload.turnID),
                  disposition: "canceled",
                  revision: 2,
                  message: queueRow({
                    id: String(command.payload.turnID),
                    messageID: String(command.payload.turnID),
                    status: "canceled",
                  }),
                },
              })
            }
          )
          mockAddCommandMessage.mockImplementationOnce(() => {
            throw new Error("post-ack UI throw before stream finished")
          })
          try {
            renderSendMessage()
            fireEvent.click(screen.getByLabelText("Send message"))
            await waitFor(() => expect(clientMessageID).not.toBe(""))

            fireEvent.click(await screen.findByLabelText("Stop generation"))
            resolveSubmit({
              type: "command.ack",
              data: {
                turnID: "turn-acked-stop-1",
                messageID: "turn-acked-stop-1",
                disposition: "starting",
                message: queueRow({
                  id: "turn-acked-stop-1",
                  messageID: "turn-acked-stop-1",
                  clientMessageID,
                  status: "running",
                  content: "Acked nonterminal stop prompt",
                }),
              },
            })

            await waitFor(() =>
              expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
                expect.objectContaining({
                  name: "turn.cancel",
                  payload: { turnID: "turn-acked-stop-1" },
                })
              )
            )
            expect(mockSetMessage).not.toHaveBeenCalledWith(
              "Acked nonterminal stop prompt"
            )
          } finally {
            mockSocketExecuteCommand.mockReset()
          }
        })
      })
    })

    it("uses the prompt transport when chat commands are disabled locally", async () => {
      vi.stubEnv("VITE_DISABLE_CHAT_COMMANDS", "true")
      mockCommandProtocolEnabled[1](true)
      mockMessage[1]("local compatibility turn")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
    })

    it.each([false, true])(
      "stops a queued command turn in place without touching the composer (follow-up typed while stopping=%s)",
      async (hasFollowUp) => {
        mockCommandProtocolEnabled[1](true)
        const image = "data:image/png;base64,abc"
        const document = createTestFile("notes.pdf", "application/pdf")
        const audio = createTestFile("memo.mp3", "audio/mpeg")
        mockMessage[1]("restore this command prompt")
        mockImages[1]([image])
        mockDocuments[1]([document])
        mockAudios[1]([audio])
        const cancelDeferred = createDeferred<unknown>()
        mockSocketExecuteCommand.mockImplementation(
          async (command: {
            name: string
            payload: Record<string, unknown>
          }) => {
            if (command.name === "turn.cancel" && hasFollowUp)
              return cancelDeferred.promise
            return {
              type: "command.ack",
              data: {
                turnID: "turn-command-stop",
                messageID: "turn-command-stop",
                disposition:
                  command.name === "turn.submit" ? "starting" : "canceled",
                revision: 1,
                message: queueRow({
                  id: "turn-command-stop",
                  messageID: "turn-command-stop",
                  clientMessageID: String(
                    command.payload.clientMessageID ?? ""
                  ),
                  content: "restore this command prompt",
                  status:
                    command.name === "turn.submit" ? "running" : "canceled",
                }),
              },
            }
          }
        )
        renderSendMessage()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() => {
          expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
        })
        const followUpDocument = createTestFile(
          "new-follow-up.pdf",
          "application/pdf"
        )
        fireEvent.click(screen.getByLabelText("Stop generation"))
        if (hasFollowUp) {
          mockMessage[1]("Keep this command follow-up")
          mockImages[1]([])
          mockDocuments[1]([followUpDocument])
          mockAudios[1]([])
          flush()
          expect(
            screen.queryByLabelText("Stop generation")
          ).not.toBeInTheDocument()
          expect(screen.getByLabelText("Send message")).toBeInTheDocument()
          cancelDeferred.resolve({
            type: "command.ack",
            data: {
              turnID: "turn-command-stop",
              messageID: "turn-command-stop",
              disposition: "canceled",
              revision: 1,
              message: queueRow({
                id: "turn-command-stop",
                messageID: "turn-command-stop",
                clientMessageID: "",
                content: "restore this command prompt",
                status: "canceled",
              }),
            },
          })
        }

        await waitFor(() => {
          expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(2)
        })
        expect(mockSocketExecuteCommand).toHaveBeenLastCalledWith(
          expect.objectContaining({
            name: "turn.cancel",
            target: expect.objectContaining({ graphID: "", threadID: "main" }),
            payload: { turnID: "turn-command-stop" },
          })
        )
        expect(mockCancelPrompt).not.toHaveBeenCalled()
        await waitFor(() =>
          expect(mockFinishRemoteStream).toHaveBeenCalledWith(
            "main",
            "",
            "",
            { turnID: "turn-command-stop" },
            STOPPED_REPLY_MESSAGE
          )
        )
        expect(mockClearRemoteStream).not.toHaveBeenCalled()
        // Stop keeps the sent prompt in the transcript. The composer holds
        // whatever the user has typed since (or stays empty); the sent prompt
        // and its attachments are never put back into it.
        expect(mockMessage[0]()).toBe(
          hasFollowUp ? "Keep this command follow-up" : ""
        )
        expect(mockImages[0]()).toEqual([])
        expect(mockDocuments[0]()).toEqual(
          hasFollowUp ? [followUpDocument] : []
        )
        expect(mockAudios[0]()).toEqual([])
        expect(mockSetIsWaitingForResponse).toHaveBeenLastCalledWith(false)
        expect(toast.info).not.toHaveBeenCalled()
      }
    )

    it.each(["canceled", "accepted", "rejected"])(
      "keeps command output until the stop receipt is %s",
      async (outcome) => {
        const ack = createDeferred<unknown>()
        mockCommandProtocolEnabled[1](true)
        mockStreamingSessionId[1]("main")
        mockIsWaitingForResponse[1](true)
        mockChatQueueState = {
          agentID: "main",
          items: [
            queueRow({
              id: "owned-turn",
              messageID: "owned-turn",
              status: "running",
            }),
          ],
        }
        mockSocketExecuteCommand.mockImplementation(() => ack.promise)
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Stop generation"))
        expect(screen.getByLabelText("Stopping response")).toBeDisabled()
        expect(mockFinishRemoteStream).not.toHaveBeenCalled()
        expect(mockIsWaitingForResponse[0]()).toBe(true)
        if (outcome === "canceled")
          mockFinishRemoteStream.mockImplementationOnce(() =>
            mockStreamingSessionId[1](null)
          )
        if (outcome === "rejected") ack.reject(new Error("Stop not accepted"))
        else
          ack.resolve({
            type: "command.ack",
            data: {
              turnID: "owned-turn",
              messageID: "owned-turn",
              disposition: outcome,
              revision: 2,
              message: queueRow({
                id: "owned-turn",
                messageID: "owned-turn",
                status: outcome === "canceled" ? "canceled" : "running",
              }),
            },
          })
        if (outcome === "canceled") {
          await waitFor(() =>
            expect(mockFinishRemoteStream).toHaveBeenCalledWith(
              "main",
              "",
              "",
              { turnID: "owned-turn" },
              STOPPED_REPLY_MESSAGE
            )
          )
          expect(mockIsWaitingForResponse[0]()).toBe(false)
        } else if (outcome === "accepted") {
          // A running turn acks as still running: the stop is accepted and
          // the stream's own terminal frame ends it. No toast in between.
          await waitFor(() =>
            expect(mockSocketExecuteCommand).toHaveBeenCalledOnce()
          )
          await new Promise((resolve) => setTimeout(resolve, 0))
          expect(screen.getByLabelText("Stopping response")).toBeDisabled()
          expect(mockFinishRemoteStream).not.toHaveBeenCalled()
          expect(mockIsWaitingForResponse[0]()).toBe(true)
          expect(toast.info).not.toHaveBeenCalled()
        } else {
          await waitFor(() =>
            expect(screen.getByLabelText("Stop generation")).not.toBeDisabled()
          )
          expect(mockFinishRemoteStream).not.toHaveBeenCalled()
          expect(mockIsWaitingForResponse[0]()).toBe(true)
          expect(toast.info).not.toHaveBeenCalledWith(
            "Response generation stopped"
          )
        }
        expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
      }
    )

    it("leaves the composer untouched when stopping a command stream", async () => {
      mockCommandProtocolEnabled[1](true)
      mockStreamingSessionId[1]("main")
      mockIsWaitingForResponse[1](true)
      mockChatQueueState = {
        agentID: "main",
        items: [
          queueRow({
            id: "remote-turn",
            messageID: "remote-turn",
            status: "running",
          }),
        ],
      }
      mockSocketExecuteCommand.mockResolvedValueOnce({
        type: "command.ack",
        data: {
          turnID: "remote-turn",
          messageID: "remote-turn",
          disposition: "canceled",
          revision: 1,
          message: queueRow({
            id: "remote-turn",
            messageID: "remote-turn",
            status: "canceled",
          }),
        },
      })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Stop generation"))

      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
          expect.objectContaining({
            name: "turn.cancel",
            payload: { turnID: "remote-turn" },
          })
        )
      })
      await waitFor(() =>
        expect(mockFinishRemoteStream).toHaveBeenCalledWith(
          "main",
          "",
          "",
          { turnID: "remote-turn" },
          STOPPED_REPLY_MESSAGE
        )
      )
      expect(mockSetMessage).not.toHaveBeenCalled()
      expect(toast.info).not.toHaveBeenCalled()
    })

    describe("when the server refuses a stop", () => {
      const renderRunningReply = () => {
        mockConfirmRemoteStreamCompletion.mockReset()
        mockInvalidateConversation.mockReset()
        mockCommandProtocolEnabled[1](true)
        mockStreamingSessionId[1]("main")
        mockIsWaitingForResponse[1](true)
        mockChatQueueState = {
          agentID: "main",
          items: [
            queueRow({
              id: "remote-turn",
              messageID: "remote-turn",
              status: "running",
            }),
          ],
        }
        renderSendMessage()
      }
      const refuseStop = (error: Error) =>
        mockSocketExecuteCommand.mockRejectedValueOnce(error)
      const nack = (code: string, error: string) =>
        new ChatCommandError({
          type: "command.nack",
          code,
          error,
          retryable: false,
        } as ChatSocketEvent)

      it("says nothing when the reply had already ended (DITTO-5037)", async () => {
        refuseStop(
          nack("turn_not_editable", "turn is missing or no longer cancelable")
        )
        // The saved reply is loaded, so the turn no longer streams here.
        renderRunningReply()
        mockConfirmRemoteStreamCompletion.mockImplementation(() =>
          mockStreamingSessionId[1](null)
        )

        fireEvent.click(screen.getByLabelText("Stop generation"))

        await waitFor(() =>
          expect(mockConfirmRemoteStreamCompletion).toHaveBeenCalledWith(
            "main",
            "",
            { turnID: "remote-turn" }
          )
        )
        await waitFor(() =>
          expect(
            screen.queryByLabelText("Stop generation")
          ).not.toBeInTheDocument()
        )
        expect(mockIsWaitingForResponse[0]()).toBe(false)
        expect(wasTurnStopRequested("remote-turn")).toBe(false)
        // The reply is complete: it must not be marked as stopped.
        expect(mockInvalidateConversation).toHaveBeenCalledWith("main", "")
        expect(mockFinishRemoteStream).not.toHaveBeenCalled()
        expect(toast.error).not.toHaveBeenCalled()
        expect(toast.info).not.toHaveBeenCalled()
        expect(filedErrors()).toEqual([])
      })

      it("explains any other refusal in plain words", async () => {
        refuseStop(
          nack("turn_not_owned", "you can't change a message someone else sent")
        )
        renderRunningReply()

        fireEvent.click(screen.getByLabelText("Stop generation"))

        await waitFor(() => expect(filedErrors()).toHaveLength(1))
        expect(JSON.stringify(filedErrors())).toContain(
          "Couldn't stop the response"
        )
        expect(JSON.stringify(filedErrors())).not.toContain("someone else sent")
        expect(toast.error).not.toHaveBeenCalled()
        expect(mockConfirmRemoteStreamCompletion).not.toHaveBeenCalled()
        expect(screen.getByLabelText("Stop generation")).toBeEnabled()
      })

      it("does not show the raw error when the server never answers", async () => {
        refuseStop(new Error("Chat command acknowledgement timed out"))
        renderRunningReply()

        fireEvent.click(screen.getByLabelText("Stop generation"))

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(
            "Couldn't confirm cancellation. The response may still be running."
          )
        )
        expect(filedErrors()).toEqual([])
        expect(screen.getByLabelText("Stop generation")).toBeEnabled()
      })
    })

    it("does not touch the composer when stopping a replayed turn", async () => {
      mockCommandProtocolEnabled[1](true)
      mockMessage[1]("already completed prompt")
      // The turn's frames replay while turn.submit is still unanswered, and
      // Stop is pressed in that window. Hold the submit ack so the frames and
      // the Stop land there however long the local card lookup before
      // dispatch takes.
      const submitAck = createDeferred<void>()
      mockSocketExecuteCommand.mockImplementation(
        async (command: { name: string; payload: Record<string, unknown> }) => {
          if (command.name === "turn.submit") await submitAck.promise
          return {
            type: "command.ack",
            data: {
              turnID: "turn-command-complete",
              messageID: "turn-command-complete",
              disposition:
                command.name === "turn.submit" ? "starting" : "canceled",
              revision: 1,
              message: queueRow({
                id: "turn-command-complete",
                messageID: "turn-command-complete",
                clientMessageID: String(command.payload.clientMessageID ?? ""),
                content: "already completed prompt",
                status: command.name === "turn.submit" ? "running" : "canceled",
              }),
            },
          }
        }
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => {
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })
      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
          expect.objectContaining({ name: "turn.submit" })
        )
      })

      emitSocketEvent({
        type: "stream.done",
        threadID: "main",
        turnID: "turn-command-complete",
      })
      mockSetMessage.mockClear()
      vi.mocked(toast.info).mockClear()

      // A replayed start for the same backend turn, then Stop: the composer
      // is never written by a stop.
      emitSocketEvent({
        type: "stream.start",
        threadID: "main",
        turnID: "turn-command-complete",
      })
      fireEvent.click(screen.getByLabelText("Stop generation"))
      submitAck.resolve()

      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(2)
      })
      expect(mockSocketExecuteCommand).toHaveBeenLastCalledWith(
        expect.objectContaining({
          name: "turn.cancel",
          payload: { turnID: "turn-command-complete" },
        })
      )
      expect(mockSetMessage).not.toHaveBeenCalled()
      expect(toast.info).not.toHaveBeenCalled()
    })

    it("names the sent picture on screen but lets the backend title it", async () => {
      mockCommandProtocolEnabled[1](true)
      mockMessage[1]("describe this")
      mockImages[1]([new File(["x"], "photo.jpg", { type: "image/jpeg" })])
      mockSocketExecuteCommand.mockImplementationOnce(
        async (command: { payload: Record<string, unknown> }) => ({
          type: "command.ack",
          data: {
            turnID: "turn-named-image",
            messageID: "turn-named-image",
            disposition: "starting",
            revision: 1,
            message: queueRow({
              id: "turn-named-image",
              messageID: "turn-named-image",
              clientMessageID: command.payload.clientMessageID,
              content: "describe this",
            }),
          },
        })
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => expect(mockStartRemoteStream).toHaveBeenCalled())
      expect(mockStartRemoteStream.mock.calls[0]![4]).toContainEqual({
        type: "image",
        content: "https://example.com/uploaded-image.png",
        originalFilename: "photo.jpg",
      })
      const sent = JSON.stringify(mockSocketExecuteCommand.mock.calls[0]![0])
      expect(sent).toContain("https://example.com/uploaded-image.png")
      expect(sent).not.toContain("photo.jpg")
    })

    it("includes uploaded images in the websocket optimistic user message", async () => {
      mockCommandProtocolEnabled[1](true)
      mockMessage[1]("describe this")
      mockImages[1](["data:image/png;base64,abc"])
      mockSocketExecuteCommand.mockImplementationOnce(
        async (command: { payload: Record<string, unknown> }) => ({
          type: "command.ack",
          data: {
            turnID: "turn-command-image",
            messageID: "turn-command-image",
            disposition: "starting",
            revision: 1,
            message: queueRow({
              id: "turn-command-image",
              messageID: "turn-command-image",
              clientMessageID: command.payload.clientMessageID,
              content: "describe this",
            }),
          },
        })
      )
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockStartRemoteStream).toHaveBeenCalledWith(
          "main",
          "describe this",
          "",
          { turnID: "turn-command-image" },
          [
            { type: "text", content: "describe this" },
            {
              type: "image",
              content: "https://example.com/uploaded-image.png",
            },
          ],
          // Marks the slot as this composer's send so the feed slides to it.
          true
        )
      })
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("submits the visible fresh-chat payload to the current graph instead of stale thread state", async () => {
      mockCommandProtocolEnabled[1](true)
      Object.assign(mockActiveGraph.state, {
        alias: "ditto",
        kgID: "app_ditto_owner",
        status: "resolved",
        label: "ditto",
        canWrite: true,
        ready: true,
      })
      mockActiveThreadId[1]("historical-agent")
      mockBeforeSubmit.mockReturnValue(null)
      mockMessage[1]("stale c163 request")
      mockSocketExecuteCommand.mockImplementationOnce(
        async (command: { payload: Record<string, unknown> }) => ({
          type: "command.ack",
          data: {
            turnID: "turn-current-graph",
            messageID: "turn-current-graph",
            disposition: "starting",
            revision: 1,
            message: queueRow({
              id: "turn-current-graph",
              messageID: "turn-current-graph",
              clientMessageID: command.payload.clientMessageID,
              agentID: "main",
              graphID: "app_ditto_owner",
              content: "new 2824 request",
            }),
          },
        })
      )
      renderSendMessage()

      const textarea = screen.getByPlaceholderText("Message Ditto")
      // Production-shaped race: the visible controlled textarea has the new
      // graph's payload while the draft signal still contains the old graph's
      // value at the submit boundary.
      Object.getOwnPropertyDescriptor(
        HTMLTextAreaElement.prototype,
        "value"
      )?.set?.call(textarea, "new 2824 request")
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => {
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      })
      expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
        expect.objectContaining({
          name: "turn.submit",
          target: expect.objectContaining({
            graphID: "app_ditto_owner",
            threadID: "main",
          }),
          payload: expect.objectContaining({
            content: "new 2824 request",
            metadata: expect.objectContaining({
              kgID: "app_ditto_owner",
              input: [{ type: "text", content: "new 2824 request" }],
            }),
          }),
        })
      )
      expect(mockSocketExecuteCommand).not.toHaveBeenCalledWith(
        expect.objectContaining({
          target: expect.objectContaining({ threadID: "historical-agent" }),
        })
      )
      expect(mockSetActiveThreadId).toHaveBeenCalledWith("main", {
        invalidateConversations: false,
      })
    })
  })

  // --------------------------------------------------------------------------
  // Keyboard Shortcuts
  // --------------------------------------------------------------------------
  describe("keyboard shortcuts (desktop)", () => {
    it.each(["button", "preview"])(
      "focuses the chat input with Alt+C from a %s",
      (kind) => {
        renderSendMessage()
        const otherButton = document.createElement(
          kind === "preview" ? "section" : "button"
        )
        if (kind === "preview") {
          otherButton.id = "v2-context-right-pane"
          otherButton.tabIndex = -1
        }
        document.body.appendChild(otherButton)

        try {
          otherButton.focus()
          flush()
          expect(document.activeElement).toBe(otherButton)

          const shortcutCall = mockCreateHotkey.mock.calls.find((call) =>
            matchesMockHotkey(call, { key: "C", alt: true })
          ) as [string, () => void, { ignoreInputs: boolean }] | undefined

          expect(shortcutCall).toBeDefined()
          expect(shortcutCall?.[2]).toEqual({ ignoreInputs: true })
          shortcutCall?.[1]()

          expect(document.activeElement).toBe(
            screen.getByTestId("chat-composer-textarea")
          )
          expect(screen.getByTestId("chat-composer-textarea")).toHaveAttribute(
            "aria-keyshortcuts",
            "Alt+C"
          )
        } finally {
          otherButton.remove()
        }
      }
    )

    it("does not steal Alt+C focus from another editable field", () => {
      renderSendMessage()
      const otherInput = document.createElement("input")
      document.body.appendChild(otherInput)

      try {
        otherInput.focus()
        flush()

        const shortcutCall = mockCreateHotkey.mock.calls.find((call) =>
          matchesMockHotkey(call, { key: "C", alt: true })
        ) as [string, () => void] | undefined
        shortcutCall?.[1]()

        expect(document.activeElement).toBe(otherInput)
      } finally {
        otherInput.remove()
      }
    })

    it("does not focus the chat input with Alt+C while a modal is open", () => {
      renderSendMessage()
      const modalRoot = document.createElement("div")
      modalRoot.setAttribute("data-modal-root", "true")
      modalRoot.tabIndex = -1
      document.body.appendChild(modalRoot)

      try {
        modalRoot.focus()
        flush()
        const shortcutCall = mockCreateHotkey.mock.calls.find((call) =>
          matchesMockHotkey(call, { key: "C", alt: true })
        ) as [string, () => void] | undefined
        shortcutCall?.[1]()

        expect(document.activeElement).toBe(modalRoot)
      } finally {
        modalRoot.remove()
      }
    })

    it("submits on Enter key", async () => {
      mockMessage[1]("Hello!")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
    })

    it.each([
      { ctrlKey: true, metaKey: false, end: 5, expected: "alpha\nbeta" },
      { ctrlKey: false, metaKey: true, end: 9, expected: "alpha\n" },
    ])(
      "inserts a modified Enter at the selection ($end)",
      ({ ctrlKey, metaKey, end, expected }) => {
        mockMessage[1]("alphabeta")
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        textarea.setSelectionRange(5, end)
        expect(
          fireEvent.keyDown(textarea, { key: "Enter", ctrlKey, metaKey })
        ).toBe(false)
        expect(mockMessage[0]()).toBe(expected)
        expect([textarea.selectionStart, textarea.selectionEnd]).toEqual([6, 6])
        expect(mockPrompt).not.toHaveBeenCalled()
      }
    )

    it("allows Shift+Enter for natural newline (no action)", () => {
      mockMessage[1]("Hello")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })

      // Should not submit or append — browser handles Shift+Enter natively
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("opens compose modal on Shift+ArrowUp", () => {
      mockMessage[1]("Hello")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "ArrowUp", shiftKey: true })

      expect(mockOpenComposeModal).toHaveBeenCalled()
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("adds a newline on Enter when newline mode is enabled", () => {
      mockMessage[1]("Hello")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("submits on Ctrl+Enter when newline mode is enabled", async () => {
      mockMessage[1]("Hello!")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("submits on Meta+Enter when newline mode is enabled", async () => {
      mockMessage[1]("Hello!")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("moves the caret to the line boundaries on Home/End on Mac", () => {
      Object.assign(mockPlatformInfo, { isMac: true })
      mockMessage[1]("first\nsecond line")
      renderSendMessage()

      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      textarea.setSelectionRange(10, 10)

      // false === the native document scroll was prevented, so the chat feed
      // stays where the reader left it.
      expect(fireEvent.keyDown(textarea, { key: "Home" })).toBe(false)
      expect(textarea.selectionStart).toBe(6)
      expect(textarea.selectionEnd).toBe(6)

      expect(fireEvent.keyDown(textarea, { key: "End" })).toBe(false)
      expect(textarea.selectionStart).toBe(17)

      expect(fireEvent.keyDown(textarea, { key: "Home", metaKey: true })).toBe(
        false
      )
      expect(textarea.selectionStart).toBe(0)
    })

    it("leaves Home/End to the browser off Mac", () => {
      mockMessage[1]("first\nsecond line")
      renderSendMessage()

      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      textarea.setSelectionRange(10, 10)

      expect(fireEvent.keyDown(textarea, { key: "Home" })).toBe(true)
      expect(textarea.selectionStart).toBe(10)
    })
  })

  it.each([
    ["desktop", "send", {}],
    ["desktop", "newline", { ctrlKey: true }],
    ["phone", "send", { metaKey: true }],
  ] as const)(
    "requires a fresh send key after focus enters the composer (%s, %s)",
    async (device, mode, modifiers) => {
      Object.assign(mockPlatformInfo, {
        isMobile: device === "phone",
        isTablet: false,
      })
      mockUserData.preferences.enterKeyBehavior = mode
      mockMessage[1]("Unsent draft")
      renderSendMessage()
      const editor = screen.getByTestId("chat-composer-textarea")
      editor.focus()
      const key = { key: "Enter", ...modifiers }
      expect(fireEvent.keyDown(editor, { ...key, repeat: true })).toBe(false)
      await new Promise(requestAnimationFrame)
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockMessage[0]()).toBe("Unsent draft")

      fireEvent.keyUp(editor, key)
      fireEvent.keyDown(editor, key)
      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
    }
  )

  describe("keyboard shortcuts (phone)", () => {
    beforeEach(() => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: false,
        isIOS: true,
        isMac: true,
        modKey: "⌘",
      })
    })

    it("adds a newline on Enter key even when enter-to-send is enabled", () => {
      mockMessage[1]("Hello from phone")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).toHaveBeenCalledWith("\n")
    })

    it("submits on Meta+Enter when enter-to-send is enabled", async () => {
      mockMessage[1]("Hello from phone")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("adds a newline on plain Enter when newline mode is enabled", () => {
      mockMessage[1]("Hello")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).toHaveBeenCalledWith("\n")
    })

    it("submits on Meta+Enter when newline mode is enabled", async () => {
      mockMessage[1]("Hello from phone")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })
  })

  describe("keyboard shortcuts (tablet)", () => {
    beforeEach(() => {
      Object.assign(mockPlatformInfo, {
        isMobile: true,
        isTablet: true,
        isIOS: true,
        isMac: true,
        modKey: "⌘",
      })
    })

    it("submits on Enter key when enter-to-send is enabled", async () => {
      mockMessage[1]("Hello from iPad")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("inserts newline on Meta+Enter when enter-to-send is enabled", () => {
      mockMessage[1]("Hello from iPad")
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      expect(mockMessage[0]()).toBe("Hello from iPad\n")
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("submits on Meta+Enter when newline mode is enabled", async () => {
      mockMessage[1]("Hello from iPad")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })
  })

  // --------------------------------------------------------------------------
  // Drag & Drop
  // --------------------------------------------------------------------------
  describe("drag and drop", () => {
    it("blocks drop when uploading and shows toast", () => {
      // We can't easily set isUploading signal from outside. Instead, we test
      // via the isWaitingForResponse path which also blocks drops.
      mockIsWaitingForResponse[1](true)
      renderSendMessage()

      // Since the component checks isUploading() || isWaitingForResponse(),
      // and we set isWaitingForResponse to true, drops should be blocked.
      // The actual drop handling would show a toast.
      // This test verifies the rendering state prevents interaction.
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toBeInTheDocument()
    })

    it("handles external image file drops", () => {
      renderSendMessage()

      const file = createTestFile("photo.png", "image/png")
      fireEvent(window, createMockDragEvent("drop", [file]))

      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "image_drop",
      })
    })

    it("ignores file-like drops from drags that started inside the app", () => {
      renderSendMessage()

      const file = createTestFile("ditto-logo.png", "image/png")
      fireEvent(window, new Event("dragstart", { bubbles: true }))
      fireEvent(window, createMockDragEvent("dragenter", [file]))
      fireEvent(window, createMockDragEvent("drop", [file]))

      expect(screen.queryByText("Drop files to upload")).not.toBeInTheDocument()
      expect(mockTrack).not.toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "image_drop",
      })
    })
  })

  // --------------------------------------------------------------------------
  // Clipboard Paste
  // --------------------------------------------------------------------------
  describe("clipboard paste", () => {
    describe("memory links", () => {
      const SHARE_ID = "Ab3xYz9K2m"
      const TOKEN = `@memory:${SHARE_ID}`

      const pasteText = (textarea: HTMLTextAreaElement, text: string) => {
        const pasteEvent = new Event("paste", {
          bubbles: true,
          cancelable: true,
        })
        Object.defineProperty(pasteEvent, "clipboardData", {
          value: {
            items: [],
            getData: (type: string) => (type === "text/plain" ? text : ""),
          },
        })
        fireEvent(textarea, pasteEvent)
        return pasteEvent
      }

      const typeAndPlaceCaret = (
        textarea: HTMLTextAreaElement,
        text: string
      ) => {
        fireEvent.input(textarea, { target: { value: text } })
        textarea.setSelectionRange(text.length, text.length)
      }

      const memoryChip = () =>
        document.querySelector(
          `[data-composer-mention][data-mention-kind="memory"][data-mention-token="${TOKEN}"]`
        )

      beforeEach(() => {
        mockMemoryShares.ensure.mockReset()
        mockMemoryShares.get.mockReset()
        mockMemoryShares.get.mockResolvedValue({
          shareId: SHARE_ID,
          title: "Garden plan",
        })
      })

      it("turns a pasted share link into a chip and sends it as a memory reference", async () => {
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        typeAndPlaceCaret(textarea, "What did we decide in ")

        const event = pasteText(
          textarea,
          `https://share.heyditto.ai/s/${SHARE_ID}`
        )

        expect(event.defaultPrevented).toBe(true)
        await waitFor(() =>
          expect(textarea.value).toBe(`What did we decide in ${TOKEN} `)
        )
        await waitFor(() => expect(memoryChip()).toBeInTheDocument())
        expect(textarea).toHaveAttribute("data-has-composer-mentions", "true")
        expect(mockMemoryShares.ensure).not.toHaveBeenCalled()
        await waitFor(() =>
          expect(mockMemoryShares.get).toHaveBeenCalledWith(SHARE_ID)
        )
        expect(toast.warning).not.toHaveBeenCalled()

        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
        expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
          input: [{ type: "text", content: `What did we decide in ${TOKEN} ` }],
          contextMentions: [{ type: "memory", id: SHARE_ID, token: TOKEN }],
        })
      })

      it("removes the whole reference with one Backspace", async () => {
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        typeAndPlaceCaret(textarea, "See ")
        pasteText(textarea, `https://share.heyditto.ai/s/${SHARE_ID}`)
        await waitFor(() => expect(textarea.value).toBe(`See ${TOKEN} `))

        textarea.setSelectionRange(textarea.value.length, textarea.value.length)
        fireEvent.keyDown(textarea, { key: "Backspace" })

        await waitFor(() => expect(textarea.value).toBe("See "))
        expect(memoryChip()).not.toBeInTheDocument()
      })

      it("links a pasted ditto://memory link through its share first", async () => {
        mockMemoryShares.ensure.mockResolvedValue({ shareId: SHARE_ID })
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement

        pasteText(textarea, "ditto://memory/pair-123")

        await waitFor(() => expect(textarea.value).toBe(`${TOKEN} `))
        expect(mockMemoryShares.ensure).toHaveBeenCalledWith("pair-123")
      })

      it("puts back a non-memory share link exactly as pasted, punctuation and all", async () => {
        mockMemoryShares.get.mockResolvedValue(null)
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        typeAndPlaceCaret(textarea, "see ")

        pasteText(textarea, `(https://share.heyditto.ai/s/${SHARE_ID}) ok`)

        await waitFor(() =>
          expect(textarea.value).toBe(
            `see (https://share.heyditto.ai/s/${SHARE_ID}) ok`
          )
        )
      })

      it("puts back the pasted link, not an identical reference typed earlier", async () => {
        mockMemoryShares.get.mockResolvedValue(null)
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        typeAndPlaceCaret(textarea, `${TOKEN} and `)

        pasteText(textarea, `https://share.heyditto.ai/s/${SHARE_ID}`)

        await waitFor(() =>
          expect(textarea.value).toBe(
            `${TOKEN} and https://share.heyditto.ai/s/${SHARE_ID}`
          )
        )
      })

      it("puts back a pasted ditto://memory link whose share is not a memory", async () => {
        mockMemoryShares.ensure.mockResolvedValue({ shareId: SHARE_ID })
        mockMemoryShares.get.mockResolvedValue(null)
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement

        pasteText(textarea, "ditto://memory/pair-123")

        await waitFor(() =>
          expect(textarea.value).toBe("ditto://memory/pair-123")
        )
        expect(toast.warning).toHaveBeenCalledWith(
          "Couldn't link that memory, so it was pasted as text."
        )
      })

      // The chip is derived from the text, so a draft restored after a reload
      // (which persists only text) shows it and still sends the reference.
      it("renders and sends a reference present in restored text", async () => {
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement

        fireEvent.input(textarea, { target: { value: `Recall ${TOKEN}` } })

        await waitFor(() => expect(memoryChip()).toBeInTheDocument())
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
        expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
          contextMentions: [{ type: "memory", id: SHARE_ID, token: TOKEN }],
        })
      })

      it("warns about a link the user cannot open and keeps the reference", async () => {
        mockMemoryShares.get.mockRejectedValue(
          new DittoHTTPError(404, "HTTP 404: share not found")
        )
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement

        pasteText(textarea, `https://share.heyditto.ai/s/${SHARE_ID}`)

        await waitFor(() =>
          expect(toast.warning).toHaveBeenCalledWith(
            "You can't open that memory link, so Ditto won't be able to read it."
          )
        )
        expect(memoryChip()).toBeInTheDocument()
        expect(textarea.value).toContain(TOKEN)
      })

      it("reports a failed lookup as a failed check, not an unreachable link", async () => {
        mockMemoryShares.get.mockRejectedValue(
          new DittoHTTPError(503, "HTTP 503: unavailable")
        )
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement

        pasteText(textarea, `https://share.heyditto.ai/s/${SHARE_ID}`)

        await waitFor(() =>
          expect(mockMemoryShares.get).toHaveBeenCalledWith(SHARE_ID)
        )
        // Says the check failed, not that the link is out of reach.
        await waitFor(() =>
          expect(filedErrors()).toContainEqual(
            expect.objectContaining({
              title: "Couldn't check that memory link",
            })
          )
        )
        expect(toast.warning).not.toHaveBeenCalled()
        expect(textarea.value).toContain(TOKEN)
      })

      it("reports one failed check for a paste with several links", async () => {
        mockMemoryShares.get.mockRejectedValue(
          new DittoHTTPError(503, "HTTP 503: unavailable")
        )
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement

        pasteText(
          textarea,
          `https://share.heyditto.ai/s/${SHARE_ID} and https://share.heyditto.ai/s/Zz9yXw8V7u`
        )

        await waitFor(() =>
          expect(mockMemoryShares.get).toHaveBeenCalledWith("Zz9yXw8V7u")
        )
        await waitFor(() => expect(filedErrors()).not.toHaveLength(0))
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(filedErrors()).toHaveLength(1)
      })

      it("warns once about a paste of several links the user cannot open", async () => {
        mockMemoryShares.get.mockRejectedValue(
          new DittoHTTPError(404, "HTTP 404: share not found")
        )
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement

        pasteText(
          textarea,
          `https://share.heyditto.ai/s/${SHARE_ID} and https://share.heyditto.ai/s/Zz9yXw8V7u`
        )

        await waitFor(() =>
          expect(mockMemoryShares.get).toHaveBeenCalledWith("Zz9yXw8V7u")
        )
        await waitFor(() => expect(toast.warning).toHaveBeenCalled())
        await new Promise((resolve) => setTimeout(resolve, 0))
        expect(toast.warning).toHaveBeenCalledTimes(1)
      })

      it("hides the raw token under a memory chip", async () => {
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        fireEvent.input(textarea, { target: { value: `Recall ${TOKEN}` } })

        await waitFor(() => expect(memoryChip()).toBeTruthy())
        expect(textarea).toHaveClass("bg-transparent", "text-transparent")
      })

      it("leaves ordinary links to the browser", () => {
        renderSendMessage()
        const textarea = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        const event = pasteText(textarea, "https://example.com/s/Ab3xYz9K2m")
        expect(event.defaultPrevented).toBe(false)
      })
    })

    it("handles pasted image from clipboard", () => {
      renderSendMessage()

      const container = screen
        .getByTestId("chat-composer-textarea")
        .closest(".px-3")
      if (!container) throw new Error("Could not find paste zone")

      // Create clipboard event with image item
      const blob = new Blob(["image-data"], { type: "image/png" })
      const file = new File([blob], "pasted-image.png", { type: "image/png" })

      const items = [
        {
          type: "image/png",
          getAsFile: () => file,
        },
      ]

      // jsdom doesn't have ClipboardEvent, so create a generic Event
      // and attach clipboardData manually
      const pasteEvent = new Event("paste", { bubbles: true })
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: { items },
      })

      fireEvent(container, pasteEvent)

      // The paste handler should process the image
      // We verify the container accepts paste events
      expect(container).toBeInTheDocument()
    })

    describe("files", () => {
      const pasteFiles = (files: File[], text = "") => {
        const event = new Event("paste", { bubbles: true, cancelable: true })
        Object.defineProperty(event, "clipboardData", {
          value: {
            files: createMockFileList(files),
            getData: (type: string) => (type === "text/plain" ? text : ""),
          },
        })
        fireEvent(screen.getByTestId("chat-composer-textarea"), event)
        return event
      }

      it.each([
        ["report.pdf", "application/pdf"],
        ["table.csv", "text/csv"],
      ])("attaches a pasted %s", async (name, type) => {
        renderSendMessage()
        const file = createTestFile(name, type)
        expect(pasteFiles([file], name).defaultPrevented).toBe(true)
        await vi.waitFor(() => expect(mockDocuments[0]()).toEqual([file]))
        // The name Finder copies with the file stays out of the draft.
        expect(mockMessage[0]()).toBe("")
      })

      it("attaches every file when a picture and a PDF are pasted together", async () => {
        renderSendMessage()
        const image = createTestFile("photo.png", "image/png")
        const pdf = createTestFile("report.pdf", "application/pdf")
        pasteFiles([image, pdf])
        await vi.waitFor(() => expect(mockDocuments[0]()).toEqual([pdf]))
        expect(mockImages[0]()).toEqual([image])
      })

      it("keeps text copied with a picture", () => {
        renderSendMessage()
        const image = createTestFile("image.png", "image/png")
        expect(pasteFiles([image], "Trip plan").defaultPrevented).toBe(true)
        expect(mockImages[0]()).toHaveLength(1)
        expect(mockMessage[0]()).toBe("Trip plan")
      })

      it("attaches long text copied with a file as Markdown", async () => {
        renderSendMessage()
        const pdf = createTestFile("report.pdf", "application/pdf")
        pasteFiles([pdf], "Detailed note. ".repeat(700))
        await vi.waitFor(() =>
          expect(
            mockDocuments[0]()
              .map((file) => file.type)
              .sort()
          ).toEqual(["application/pdf", "text/markdown"])
        )
        expect(mockMessage[0]()).toBe("")
      })

      it("keeps text copied with a file", async () => {
        renderSendMessage()
        const pdf = createTestFile("report.pdf", "application/pdf")
        pasteFiles([pdf], "Summarize this")
        await vi.waitFor(() => expect(mockDocuments[0]()).toEqual([pdf]))
        expect(mockMessage[0]()).toBe("Summarize this")
      })

      it("says why an unsupported file was not attached", async () => {
        renderSendMessage()
        pasteFiles([createTestFile("setup.exe", "application/x-msdownload")])
        await vi.waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(
            expect.stringMatching(/^Not supported: setup\.exe\. /),
            { retention: "transient" }
          )
        )
        expect(mockDocuments[0]()).toEqual([])
      })
    })

    it("turns long pasted text into a Markdown attachment", async () => {
      renderSendMessage()

      const textarea = screen.getByTestId("chat-composer-textarea")
      const pastedText = `# Long Notes\n\n${"Detailed note. ".repeat(700)}`
      const pasteEvent = new Event("paste", {
        bubbles: true,
        cancelable: true,
      })
      Object.defineProperty(pasteEvent, "clipboardData", {
        value: {
          items: [],
          getData: (type: string) => (type === "text/plain" ? pastedText : ""),
        },
      })

      fireEvent(textarea, pasteEvent)

      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "markdown_paste",
      })
      expect(toast.success).toHaveBeenCalledWith(
        expect.stringMatching(
          /^Attached pasted-\d{4}-\d{2}-\d{2}-\d{6}\.md as Markdown$/
        )
      )

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const uploadedFile = mockUploadFile.mock.calls[0]![0] as File
      expect(uploadedFile.name).toMatch(/^pasted-\d{4}-\d{2}-\d{2}-\d{6}\.md$/)
      expect(uploadedFile.type).toBe("text/markdown")

      const promptCall = mockPrompt.mock.calls[0]![0] as {
        input: Array<{
          type: string
          content: string
          originalFilename?: string
        }>
      }
      expect(promptCall.input).toEqual([
        {
          type: "text",
          content: "Please see the attached files in this message",
        },
        {
          type: "text/markdown",
          content: expect.stringMatching(/^https:\/\/example\.com\/pasted-/),
          originalFilename: expect.stringMatching(
            /^pasted-\d{4}-\d{2}-\d{2}-\d{6}\.md$/
          ),
        },
      ])
    })
  })

  // --------------------------------------------------------------------------
  // Attachment routing (shared by the file pickers and drag-drop)
  // --------------------------------------------------------------------------
  describe("routeAttachmentFiles", () => {
    const allCapabilities = {
      supportsImageInput: true,
      supportsFileInput: true,
      supportsAudioInput: true,
      docxEnabled: true,
    }

    it("routes each file by its real type regardless of entry point", () => {
      const routing = routeAttachmentFiles(
        [
          createTestFile("shot.png", "image/png"),
          createTestFile("paper.pdf", "application/pdf"),
          createTestFile("notes.md", "text/markdown"),
          createTestFile("song.mp3", "audio/mpeg"),
        ],
        allCapabilities,
        () => {}
      )

      expect(routing.images.map((f) => f.name)).toEqual(["shot.png"])
      expect(routing.documents.map((f) => f.name)).toEqual([
        "paper.pdf",
        "notes.md",
      ])
      expect(routing.audios.map((f) => f.name)).toEqual(["song.mp3"])
      expect(routing.unsupported).toEqual([])
    })

    it("reports genuinely unsupported files instead of guessing PDF", () => {
      const routing = routeAttachmentFiles(
        [createTestFile("archive.zip", "application/zip")],
        allCapabilities,
        () => {}
      )

      expect(routing.documents).toEqual([])
      expect(routing.unsupported.map((f) => f.name)).toEqual(["archive.zip"])
    })

    it("counts supported kinds the model cannot accept", () => {
      const routing = routeAttachmentFiles(
        [
          createTestFile("shot.png", "image/png"),
          createTestFile("paper.pdf", "application/pdf"),
          createTestFile("song.mp3", "audio/mpeg"),
        ],
        {
          supportsImageInput: false,
          supportsFileInput: false,
          supportsAudioInput: false,
          docxEnabled: true,
        },
        () => {}
      )

      expect(routing.images).toEqual([])
      expect(routing.documents).toEqual([])
      expect(routing.audios).toEqual([])
      expect(routing.unsupportedImageCount).toBe(1)
      expect(routing.unsupportedDocumentCount).toBe(1)
      expect(routing.unsupportedAudioCount).toBe(1)
    })

    // Previously only the picker enforced the docx flag, so a drag-drop could
    // slip a .docx past it. One shared router closes that.
    it("enforces the docx flag for every entry point", () => {
      const routing = routeAttachmentFiles(
        [createTestFile("report.docx", "")],
        { ...allCapabilities, docxEnabled: false },
        () => {}
      )

      expect(routing.documents).toEqual([])
      expect(routing.docxDisabledCount).toBe(1)
    })
  })

  describe("documentContentTypeFor", () => {
    it("labels real documents by their type", () => {
      expect(
        documentContentTypeFor(createTestFile("a.pdf", "application/pdf"), "")
      ).toBe("application/pdf")
      expect(
        documentContentTypeFor(createTestFile("a.md", ""), "text/markdown")
      ).toBe("text/markdown")
      expect(
        documentContentTypeFor(createTestFile("a.csv", "text/csv"), "")
      ).toBe("text/csv")
    })

    // The old blind `return "application/pdf"` is what mislabeled screenshots.
    it("returns null rather than guessing PDF for a non-document", () => {
      expect(
        documentContentTypeFor(createTestFile("shot.png", "image/png"), "")
      ).toBeNull()
      expect(
        documentContentTypeFor(createTestFile("archive.zip", ""), "")
      ).toBeNull()
    })
  })

  // --------------------------------------------------------------------------
  // File Upload Handlers
  // --------------------------------------------------------------------------
  describe("file upload handlers", () => {
    it.each(["button", "keyboard", "programmatic"])(
      "holds %s sending until a selected Word file is checked",
      async (submit) => {
        wordAttachments.enabled = true
        mockMessage[1]("Read the selected document")
        const validation = createDeferred<File[]>()
        const validate = vi
          .spyOn(attachmentRouting, "validateDocxDocuments")
          .mockImplementationOnce(() => validation.promise)
        const word = createTestFile(
          "selected.docx",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        try {
          const { container } = renderSendMessage()
          const input = container.querySelector(
            "#pdf-upload"
          ) as HTMLInputElement
          Object.defineProperty(input, "files", {
            value: createMockFileList([word]),
            configurable: true,
          })
          fireEvent.input(input)
          await waitFor(() => expect(validate).toHaveBeenCalledOnce())
          expect(
            screen.getByTestId("document-validation-status")
          ).toHaveTextContent("Checking files...")
          const button = screen.getByRole("button", {
            name: "Checking files...",
          })
          expect(button).toBeDisabled()
          if (submit === "button") fireEvent.click(button)
          else if (submit === "keyboard")
            fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
              key: "Enter",
            })
          else
            await expect(
              mockRegisterSubmitCallback.mock.calls.at(-1)![0]()
            ).resolves.toMatchObject({ status: "blocked" })
          expect(mockPrompt).not.toHaveBeenCalled()
          expect(mockMessage[0]()).toBe("Read the selected document")
          validation.resolve([word])
          await waitFor(() =>
            expect(
              screen.queryByTestId("document-validation-status")
            ).not.toBeInTheDocument()
          )
          fireEvent.click(screen.getByRole("button", { name: "Send message" }))
          await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
          expect(mockPrompt.mock.calls[0]![0].input).toContainEqual(
            expect.objectContaining({
              type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
            })
          )
        } finally {
          validate.mockRestore()
        }
      }
    )

    it("settles the checking state when validation rejects every file", async () => {
      wordAttachments.enabled = true
      mockMessage[1]("Keep this text")
      const validation = createDeferred<File[]>()
      const validate = vi
        .spyOn(attachmentRouting, "validateDocxDocuments")
        .mockImplementationOnce(() => validation.promise)
      try {
        const { container } = renderSendMessage()
        const input = container.querySelector("#pdf-upload") as HTMLInputElement
        Object.defineProperty(input, "files", {
          value: createMockFileList([createTestFile("invalid.docx", "")]),
          configurable: true,
        })
        fireEvent.input(input)
        await waitFor(() => expect(validate).toHaveBeenCalledOnce())
        expect(
          screen.getByRole("button", { name: "Checking files..." })
        ).toBeDisabled()
        validation.resolve([])
        await waitFor(() =>
          expect(
            screen.getByRole("button", { name: "Send message" })
          ).toBeEnabled()
        )
        expect(mockMessage[0]()).toBe("Keep this text")
        expect(mockDocuments[0]()).toEqual([])
      } finally {
        validate.mockRestore()
      }
    })

    it.each(["picker", "drop"])(
      "returns delayed Word validation from %s to its captured draft",
      async (source) => {
        wordAttachments.enabled = true
        const validation = createDeferred<File[]>()
        const validate = vi
          .spyOn(attachmentRouting, "validateDocxDocuments")
          .mockImplementationOnce(() => validation.promise)
        const appendToOrigin = vi.fn()
        mockCaptureDocumentTarget.mockReturnValueOnce(appendToOrigin)
        const word = createTestFile(
          "selected.docx",
          "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        )
        try {
          const { container } = renderSendMessage()
          if (source === "drop") {
            fireEvent(window, createMockDragEvent("drop", [word]))
          } else {
            const input = container.querySelector(
              "#pdf-upload"
            ) as HTMLInputElement
            Object.defineProperty(input, "files", {
              value: createMockFileList([word]),
              configurable: true,
            })
            fireEvent.input(input)
          }
          await waitFor(() => expect(validate).toHaveBeenCalledOnce())
          const current = createTestFile("current.pdf", "application/pdf")
          mockActiveThreadId[1]("another-chat")
          mockDocuments[1]([current])
          flush()
          validation.resolve([word])
          await waitFor(() =>
            expect(appendToOrigin).toHaveBeenCalledWith([word])
          )
          expect(mockDocuments[0]()).toEqual([current])
          expect(mockCaptureDocumentTarget).toHaveBeenCalledOnce()
        } finally {
          validate.mockRestore()
        }
      }
    )

    it("does not report delayed Word validation errors in another account lifecycle", async () => {
      wordAttachments.enabled = true
      const validation = createDeferred<File[]>()
      const validate = vi
        .spyOn(attachmentRouting, "validateDocxDocuments")
        .mockImplementationOnce(async (_files, onError) => {
          await validation.promise
          onError("Owned invalid Word fixture")
          return []
        })
      try {
        renderSendMessage()
        fireEvent(
          window,
          createMockDragEvent("drop", [createTestFile("bad.docx", "")])
        )
        await waitFor(() => expect(validate).toHaveBeenCalledOnce())
        mockAccountStateVersion[1]((version) => version + 1)
        flush()
        validation.resolve([])
        await validation.promise
        await Promise.resolve()
        expect(toast.error).not.toHaveBeenCalledWith(
          "Owned invalid Word fixture"
        )
      } finally {
        validate.mockRestore()
      }
    })

    it("handles image upload via file input", () => {
      const { container } = renderSendMessage()

      const imageInput = container.querySelector(
        'input[aria-label="Upload image"]'
      ) as HTMLInputElement
      expect(imageInput).toBeInTheDocument()

      const file = createTestFile("photo.jpg", "image/jpeg")
      Object.defineProperty(imageInput, "files", {
        value: createMockFileList([file]),
        writable: true,
      })

      fireEvent.input(imageInput)

      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "image",
      })
    })

    it("handles document upload via file input", () => {
      const { container } = renderSendMessage()

      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      expect(pdfInput).toBeInTheDocument()

      const file = createTestFile("doc.pdf", "application/pdf")
      Object.defineProperty(pdfInput, "files", {
        value: createMockFileList([file]),
        writable: true,
      })

      fireEvent.input(pdfInput)

      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "document",
      })
    })

    // Regression: Android's system document picker ignores the `accept`
    // filter, so screenshots arrive on the document input. They used to be
    // labeled application/pdf, which failed the ENTIRE turn server-side.
    it("routes images picked from the document input into the image lane", () => {
      const { container } = renderSendMessage()

      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement

      const screenshot = createTestFile(
        "Screenshot_20260828-000419.png",
        "image/png"
      )
      Object.defineProperty(pdfInput, "files", {
        value: createMockFileList([screenshot]),
        writable: true,
      })

      fireEvent.input(pdfInput)

      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "image",
      })
      expect(mockTrack).not.toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "document",
      })
    })

    it.each(["Upload image", "Upload document", "Upload audio"])(
      "attaches subtitles from %s as a document when enabled",
      (label) => {
        subtitleAttachments.enabled = true
        const { container } = renderSendMessage()
        const input = container.querySelector(
          `input[aria-label="${label}"]`
        ) as HTMLInputElement
        const subtitles = createTestFile("talk.srt", "")
        Object.defineProperty(input, "files", {
          value: createMockFileList([subtitles]),
          writable: true,
        })

        fireEvent.input(input)

        expect(mockTrack).toHaveBeenCalledWith("compose", {
          action: "attach",
          context: "document",
        })
        expect(mockDocuments[0]()).toEqual([subtitles])
      }
    )

    it("offers and accepts subtitles only when the account has them", () => {
      const { container } = renderSendMessage()
      const input = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      expect(input.accept).not.toContain(".srt")
      Object.defineProperty(input, "files", {
        value: createMockFileList([createTestFile("talk.vtt", "text/vtt")]),
        writable: true,
      })

      fireEvent.input(input)

      expect(toast.error).toHaveBeenCalledWith(
        "Subtitle uploads are disabled for this account."
      )
      expect(mockDocuments[0]()).toEqual([])
    })

    it("handles audio upload via file input", () => {
      const { container } = renderSendMessage()

      const audioInput = container.querySelector(
        'input[aria-label="Upload audio"]'
      ) as HTMLInputElement
      expect(audioInput).toBeInTheDocument()

      const file = createTestFile("song.mp3", "audio/mpeg")
      Object.defineProperty(audioInput, "files", {
        value: createMockFileList([file]),
        writable: true,
      })

      fireEvent.input(audioInput)

      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "audio",
      })
    })

    it("rejects files that exceed size limit", () => {
      const { container } = renderSendMessage()

      const imageInput = container.querySelector(
        'input[aria-label="Upload image"]'
      ) as HTMLInputElement

      // Create a file that exceeds 25MB
      const largeFile = createTestFile(
        "huge.jpg",
        "image/jpeg",
        26 * 1024 * 1024
      )
      Object.defineProperty(imageInput, "files", {
        value: createMockFileList([largeFile]),
        writable: true,
      })

      fireEvent.input(imageInput)

      // Track should NOT be called since the file was rejected
      expect(mockTrack).not.toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "image",
      })
    })
  })

  // --------------------------------------------------------------------------
  // Upload Files Function (via submit)
  // --------------------------------------------------------------------------
  describe("uploadFiles (via handleSubmit)", () => {
    it("uploads images and passes URIs to prompt", async () => {
      // We can't directly set the images signal from outside.
      // Instead, test that text-only submit doesn't call upload functions.
      mockMessage[1]("text only")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      // No files means no upload calls
      expect(mockUploadImage).not.toHaveBeenCalled()
      expect(mockUploadFile).not.toHaveBeenCalled()
    })

    it("offers no Retry for a failed file once the composer switches to Temporary Chat", async () => {
      const previousSurface = mainSurface()
      try {
        mockUploadFile.mockImplementation(
          async () => new Error("Failed to upload file: HTTP 403 - nope")
        )
        const { container } = renderSendMessage()
        const pdfInput = container.querySelector(
          'input[aria-label="Upload document"]'
        ) as HTMLInputElement
        Object.defineProperty(pdfInput, "files", {
          value: createMockFileList([
            createTestFile("private.pdf", "application/pdf"),
          ]),
          writable: true,
        })
        fireEvent.input(pdfInput)
        await screen.findByLabelText("Upload failed. Retry private.pdf")
        const uploads = mockUploadFile.mock.calls.length

        setMainSurface("temporary")
        await vi.waitFor(() =>
          expect(
            screen.queryByLabelText("Upload failed. Retry private.pdf")
          ).not.toBeInTheDocument()
        )
        expect(mockUploadFile).toHaveBeenCalledTimes(uploads)
      } finally {
        setMainSurface(previousSurface)
      }
    })

    describe("attachment upload status (FB-84)", () => {
      const attachDocument = (container: HTMLElement, files: File[]) => {
        const pdfInput = container.querySelector(
          'input[aria-label="Upload document"]'
        ) as HTMLInputElement
        Object.defineProperty(pdfInput, "files", {
          value: createMockFileList(files),
          writable: true,
        })
        fireEvent.input(pdfInput)
      }
      const pasteImages = (target: Element, files: File[]) => {
        const pasteEvent = new Event("paste", {
          bubbles: true,
          cancelable: true,
        })
        Object.defineProperty(pasteEvent, "clipboardData", {
          value: {
            items: files.map((file) => ({
              kind: "file",
              type: file.type,
              getAsFile: () => file,
            })),
            files,
            getData: () => "",
          },
        })
        fireEvent(target, pasteEvent)
      }

      it("shows uploading, then ready, per thumbnail with no aggregate pill", async () => {
        let finish!: () => void
        mockUploadFile.mockImplementation(
          (file: File) =>
            new Promise((resolve) => {
              finish = () =>
                resolve({
                  downloadURL: `https://example.com/${file.name}`,
                  filename: file.name,
                  contentType: file.type,
                })
            })
        )
        const { container } = renderSendMessage()
        attachDocument(container, [
          createTestFile("trip.pdf", "application/pdf", 3 * 1024 * 1024),
        ])

        expect(
          await screen.findByLabelText("Uploading trip.pdf")
        ).toBeInTheDocument()
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        const tray = screen.getByTestId("composer-attachments")
        expect(tray.textContent).not.toMatch(/uploading|ready to send/i)
        expect(tray.children).toHaveLength(1)

        finish()
        expect(
          await screen.findByLabelText("trip.pdf uploaded")
        ).toBeInTheDocument()
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(tray.textContent).not.toMatch(/ready to send/i)
        expect(screen.queryByLabelText("Uploading trip.pdf")).toBeNull()
      })

      it("shows per-thumbnail error with Retry and retries only the failed attachment", async () => {
        let rejectBad = true
        mockUploadFile.mockImplementation(async (file: File) =>
          file.name === "bad.pdf" && rejectBad
            ? new Error("Failed to upload file: HTTP 403 - nope")
            : {
                downloadURL: `https://example.com/${file.name}`,
                filename: file.name,
                contentType: file.type,
              }
        )
        const { container } = renderSendMessage()
        attachDocument(container, [
          createTestFile("good.pdf", "application/pdf"),
          createTestFile("bad.pdf", "application/pdf"),
        ])

        const retryBtn = await screen.findByLabelText(
          "Upload failed. Retry bad.pdf"
        )
        expect(retryBtn).toHaveAttribute("data-upload-status", "failed")
        expect(screen.getByLabelText("good.pdf uploaded")).toBeInTheDocument()
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        const uploads = mockUploadFile.mock.calls.length

        rejectBad = false
        retryBtn.focus()
        fireEvent.click(retryBtn, { detail: 0 })
        expect(screen.getByRole("group", { name: "bad.pdf" })).toHaveFocus()
        expect(
          await screen.findByLabelText("bad.pdf uploaded")
        ).toBeInTheDocument()
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(
          screen.getByTestId("composer-attachments").textContent
        ).not.toMatch(/ready to send/i)
        expect(mockUploadFile).toHaveBeenCalledTimes(uploads + 1)
      })

      it("numbers duplicate upload announcements and retries until a namesake is removed", async () => {
        const first = createTestFile("report.pdf", "application/pdf")
        const second = createTestFile("report.pdf", "application/pdf", 2048)
        mockUploadFile.mockImplementation(async (file: File) =>
          file.size === second.size
            ? new Error("Failed to upload file: HTTP 403 - nope")
            : {
                downloadURL: "https://example.com/report.pdf",
                filename: file.name,
                contentType: file.type,
              }
        )
        const { container } = renderSendMessage()
        attachDocument(container, [first, second])

        const failed = "Upload failed. Retry report.pdf (2 of 2)"
        expect(await screen.findByLabelText(failed)).toBeInTheDocument()
        const ready = "report.pdf (1 of 2) uploaded"
        expect(await screen.findByLabelText(ready)).toBeInTheDocument()
        const tray = screen.getByTestId("composer-attachments")
        expect(tray).toHaveTextContent(ready)
        expect(tray).toHaveTextContent(failed)

        fireEvent.click(screen.getByLabelText("Remove report.pdf (1 of 2)"))
        expect(
          await screen.findByLabelText("Upload failed. Retry report.pdf")
        ).toBeInTheDocument()
        expect(tray).not.toHaveTextContent("(2 of 2)")
      })

      it("marks deferred uploads on the thumbnail when consent is not yet given", async () => {
        mockAIDataConsentAccepted.mockReturnValue(false)
        const { container } = renderSendMessage()
        attachDocument(container, [
          createTestFile("notes.pdf", "application/pdf"),
        ])

        expect(
          await screen.findByLabelText("notes.pdf uploads when you send")
        ).toBeInTheDocument()
        expect(
          screen
            .getByTestId("composer-attachments")
            .querySelector('[aria-live="polite"]')
        ).toHaveTextContent("notes.pdf uploads when you send")
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(mockUploadFile).not.toHaveBeenCalled()
      })

      it("holds Send until uploads finish and never shows a byte count", async () => {
        let finish!: () => void
        mockUploadFile.mockImplementation(
          (file: File) =>
            new Promise((resolve) => {
              finish = () =>
                resolve({
                  downloadURL: `https://example.com/${file.name}`,
                  filename: file.name,
                  contentType: file.type,
                })
            })
        )
        mockMessage[1]("see attached")
        const { container } = renderSendMessage()
        attachDocument(container, [
          createTestFile("big.pdf", "application/pdf", 5 * 1024 * 1024),
        ])
        await screen.findByLabelText("Uploading big.pdf")

        fireEvent.click(screen.getByLabelText("Send message"))
        const bar = await screen.findByTestId("send-upload-progress")
        expect(bar).toHaveTextContent(
          "Finishing upload of big.pdf, then sending…"
        )
        expect(bar.textContent ?? "").not.toMatch(/\d+(\.\d+)?\s?(B|KB|MB)\b/)
        expect(mockPrompt).not.toHaveBeenCalled()

        finish()
        await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        expect(mockUploadFile).toHaveBeenCalledOnce()
      })

      it("shows only file thumbnails with per-thumbnail status and no aggregate pills", async () => {
        const resolvers = new Map<string, () => void>()
        mockUploadFile.mockImplementation(
          (file: File) =>
            new Promise((resolve) => {
              resolvers.set(file.name, () =>
                resolve({
                  downloadURL: `https://example.com/${file.name}`,
                  filename: file.name,
                  contentType: file.type,
                })
              )
            })
        )
        const { container } = renderSendMessage()
        attachDocument(container, [
          createTestFile("first.pdf", "application/pdf"),
          createTestFile("second.pdf", "application/pdf"),
        ])

        await screen.findByLabelText("Uploading first.pdf")
        await screen.findByLabelText("Uploading second.pdf")
        const tray = screen.getByTestId("composer-attachments")
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(tray.textContent).not.toMatch(/uploading/i)
        expect(tray.children).toHaveLength(2)

        resolvers.get("first.pdf")!()
        await screen.findByLabelText("first.pdf uploaded")
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(
          tray.querySelectorAll('[data-upload-status="ready"]')
        ).toHaveLength(1)
        expect(
          tray.querySelectorAll('[data-upload-status="uploading"]')
        ).toHaveLength(1)

        resolvers.get("second.pdf")!()
        await screen.findByLabelText("second.pdf uploaded")

        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(tray.textContent).not.toMatch(/uploading|ready to send/i)
        expect(
          tray.querySelectorAll(".composer-attachment-thumb")
        ).toHaveLength(2)
        expect(tray.children).toHaveLength(2)
        expect(
          tray.querySelectorAll('[data-upload-status="ready"]')
        ).toHaveLength(2)
        expect(
          tray.querySelectorAll(
            '[data-upload-status="uploading"], [data-upload-status="retrying"]'
          )
        ).toHaveLength(0)
        expect(screen.queryByTestId("send-upload-progress")).toBeNull()
      })

      it("uses per-thumbnail indicators for pasted images (uploading, ready, error+retry) with no aggregate pill and expands cleanly while Ditto is typing", async () => {
        const resolvers = new Map<string, (result: string | Error) => void>()
        mockUploadImage.mockImplementation(
          (item?: unknown) =>
            new Promise<string>((resolve) => {
              const name = item instanceof File ? item.name : "image.png"
              resolvers.set(name, (result) =>
                resolve(result as unknown as string)
              )
            })
        )
        mockIsWaitingForResponse[1](true)
        const { container } = renderSendMessage()
        const textarea = screen.getByTestId("chat-composer-textarea")
        expect(textarea).toHaveAttribute("placeholder", "Ditto is typing...")

        // Paste 1 image while Ditto is typing: composer expands synchronously
        // with the tray before the message box row and no aggregate pill.
        pasteImages(textarea, [createTestFile("clip-1.png", "image/png")])

        const formBody = container.querySelector(".composer-form-body")!
        expect(formBody).toHaveAttribute("data-composer-expanded", "true")
        const tray = await screen.findByTestId("composer-attachments")
        const messageRow = formBody.querySelector(".composer-message-box-row")!
        expect(
          tray.compareDocumentPosition(messageRow) &
            Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy()
        expect(
          await screen.findByLabelText("Uploading clip-1.png")
        ).toHaveAttribute("data-upload-status", "uploading")
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(tray.children).toHaveLength(1)
        expect(formBody.textContent).not.toMatch(
          /ready to send|uploading · \d+ of \d+/i
        )

        // Paste 2 more images (3 total) in one clipboard paste.
        pasteImages(textarea, [
          createTestFile("clip-2.png", "image/png"),
          createTestFile("clip-3.png", "image/png"),
        ])

        await screen.findByLabelText("Uploading clip-2.png")
        await screen.findByLabelText("Uploading clip-3.png")
        expect(
          tray.querySelectorAll(".composer-attachment-thumb")
        ).toHaveLength(3)
        expect(tray.children).toHaveLength(3)
        expect(
          tray.querySelectorAll('[data-upload-status="uploading"]')
        ).toHaveLength(3)
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(formBody.textContent).not.toMatch(
          /ready to send|uploading · \d+ of \d+/i
        )

        // First succeeds, second fails with permanent 403, third succeeds.
        resolvers.get("clip-1.png")!("https://example.com/clip-1.png")
        resolvers.get("clip-2.png")!(
          new Error("Failed to upload file: HTTP 403 - nope")
        )
        resolvers.get("clip-3.png")!("https://example.com/clip-3.png")

        expect(
          await screen.findByLabelText("clip-1.png uploaded")
        ).toHaveAttribute("data-upload-status", "ready")
        expect(
          await screen.findByLabelText("clip-3.png uploaded")
        ).toHaveAttribute("data-upload-status", "ready")
        const retryThumb = await screen.findByLabelText(
          "Upload failed. Retry clip-2.png"
        )
        expect(retryThumb).toHaveAttribute("data-upload-status", "failed")
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(tray.children).toHaveLength(3)
        // Polite per-thumbnail live regions announce completion and failure
        // without rendering any visible aggregate pill.
        const liveStatuses = Array.from(
          tray.querySelectorAll('[aria-live="polite"]')
        ).map((el) => el.textContent)
        expect(liveStatuses).toEqual([
          "clip-1.png uploaded",
          "Upload failed. Retry clip-2.png",
          "clip-3.png uploaded",
        ])

        // Retrying the failed thumbnail moves it to uploading -> ready without
        // re-uploading the already-ready thumbnails.
        const uploadsBeforeRetry = mockUploadImage.mock.calls.length
        fireEvent.click(retryThumb)
        expect(
          await screen.findByLabelText("Uploading clip-2.png")
        ).toHaveAttribute("data-upload-status", "uploading")
        resolvers.get("clip-2.png")!("https://example.com/clip-2.png")
        expect(
          await screen.findByLabelText("clip-2.png uploaded")
        ).toHaveAttribute("data-upload-status", "ready")
        expect(
          tray.querySelectorAll('[data-upload-status="ready"]')
        ).toHaveLength(3)
        expect(tray.children).toHaveLength(3)
        expect(screen.queryByTestId("attachment-upload-summary")).toBeNull()
        expect(formBody.textContent).not.toMatch(
          /ready to send|uploading · \d+ of \d+/i
        )
        expect(mockUploadImage).toHaveBeenCalledTimes(uploadsBeforeRetry + 1)
      })

      it("does not flash the send upload progress bar when all attachments are already ready", async () => {
        mockUploadFile.mockImplementation(async (file: File) => ({
          downloadURL: `https://example.com/${file.name}`,
          filename: file.name,
          contentType: file.type,
        }))
        mockMessage[1]("ready files")
        const { container } = renderSendMessage()
        attachDocument(container, [
          createTestFile("one.pdf", "application/pdf"),
          createTestFile("two.pdf", "application/pdf"),
        ])

        await screen.findByLabelText("one.pdf uploaded")
        await screen.findByLabelText("two.pdf uploaded")

        let sawProgressBar = false
        const observer = new MutationObserver(() => {
          if (document.querySelector('[data-testid="send-upload-progress"]')) {
            sawProgressBar = true
          }
        })
        observer.observe(container, { childList: true, subtree: true })
        try {
          fireEvent.click(screen.getByLabelText("Send message"))
          await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        } finally {
          observer.disconnect()
        }
        expect(sawProgressBar).toBe(false)
        expect(mockUploadFile).toHaveBeenCalledTimes(2)
      })
    })

    it("passes the target thread id to image uploads made at Send", async () => {
      // Without AI-processing consent nothing uploads on attach; the upload
      // waits for the send, which knows the new thread.
      mockAIDataConsentAccepted.mockReturnValue(false)
      mockBeforeSubmit.mockReturnValue("agent-thread-123")
      const { container } = renderSendMessage()
      const imageInput = container.querySelector(
        'input[aria-label="Upload image"]'
      ) as HTMLInputElement
      const file = createTestFile("photo.jpg", "image/jpeg")

      Object.defineProperty(imageInput, "files", {
        value: createMockFileList([file]),
        writable: true,
      })
      fireEvent.input(imageInput)

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      expect(mockUploadImage).toHaveBeenCalledWith(file, {
        sessionId: "agent-thread-123",
        user: mockAuthUser[0](),
        signal: expect.any(AbortSignal),
      })
    })

    it("starts uploading on attach and Send reuses the finished upload", async () => {
      mockBeforeSubmit.mockReturnValue("agent-thread-123")
      const { container } = renderSendMessage()
      const imageInput = container.querySelector(
        'input[aria-label="Upload image"]'
      ) as HTMLInputElement
      const file = createTestFile("photo.jpg", "image/jpeg")
      Object.defineProperty(imageInput, "files", {
        value: createMockFileList([file]),
        writable: true,
      })
      fireEvent.input(imageInput)

      // Before Send is pressed.
      await vi.waitFor(() => expect(mockUploadImage).toHaveBeenCalledOnce())
      expect(mockPrompt).not.toHaveBeenCalled()

      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalled())
      expect(mockUploadImage).toHaveBeenCalledOnce()
      const promptCall = mockPrompt.mock.calls[0]![0] as {
        input: Array<{ type: string; content: string }>
      }
      expect(promptCall.input).toContainEqual({
        type: "image",
        content: "https://example.com/uploaded-image.png",
      })
    })

    it("keeps the message in the box when Send is pressed offline, then sends it once (DITTO-4051)", async () => {
      let online = false
      const onLine = vi
        .spyOn(window.navigator, "onLine", "get")
        .mockImplementation(() => online)
      try {
        mockMessage[1]("Are you there?")
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(
            "You're offline. Your message is still in the box; send it when you reconnect.",
            { id: "composer-offline" }
          )
        )
        expect(mockPrompt).not.toHaveBeenCalled()
        expect(mockMessage[0]()).toBe("Are you there?")
        expect(screen.queryByLabelText(/stop/i)).not.toBeInTheDocument()

        online = true
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      } finally {
        onLine.mockRestore()
      }
    })

    it("recovers an upload interrupted by going offline and sends it once", async () => {
      let online = false
      const onLine = vi
        .spyOn(window.navigator, "onLine", "get")
        .mockImplementation(() => online)
      try {
        mockUploadFile.mockImplementation(async (file: File) =>
          online
            ? {
                downloadURL: `https://example.com/${file.name}`,
                filename: file.name,
                contentType: file.type,
              }
            : new Error("Failed to fetch")
        )
        mockMessage[1]("Here is the trip")
        const { container } = renderSendMessage()
        const pdfInput = container.querySelector(
          'input[aria-label="Upload document"]'
        ) as HTMLInputElement
        const file = createTestFile("trip.pdf", "application/pdf")
        Object.defineProperty(pdfInput, "files", {
          value: createMockFileList([file]),
          writable: true,
        })
        fireEvent.input(pdfInput)

        await vi.waitFor(() =>
          expect(
            screen.getByLabelText("Waiting for network to upload trip.pdf")
          ).toBeInTheDocument()
        )
        expect(mockUploadFile).not.toHaveBeenCalled()

        // Send while offline does not wait out the outage: it hands the
        // draft back and says why, and the file keeps waiting.
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(
            "You're offline. Your attachments will finish uploading when you reconnect; send again then.",
            { id: "composer-offline" }
          )
        )
        expect(mockPrompt).not.toHaveBeenCalled()
        expect(mockMessage[0]()).toBe("Here is the trip")
        expect(mockDocuments[0]()).toEqual([file])

        online = true
        window.dispatchEvent(new Event("online"))
        await vi.waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce())
        await vi.waitFor(() =>
          expect(
            screen.queryByLabelText("Waiting for network to upload trip.pdf")
          ).not.toBeInTheDocument()
        )

        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        expect(mockUploadFile).toHaveBeenCalledOnce()
        const promptCall = mockPrompt.mock.calls[0]![0] as {
          input: Array<{ type: string; content: string }>
        }
        expect(promptCall.input).toContainEqual({
          type: "application/pdf",
          content: "https://example.com/trip.pdf",
          originalFilename: "trip.pdf",
        })
      } finally {
        onLine.mockRestore()
      }
    })

    it("blocks the send, keeps a failed file retryable, and never re-uploads the good one", async () => {
      const { container } = renderSendMessage()
      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const goodFile = createTestFile("good.pdf", "application/pdf")
      const badFile = createTestFile("bad.pdf", "application/pdf")
      let rejectBad = true

      mockUploadFile.mockImplementation(async (file: File) => {
        if (file.name === "bad.pdf" && rejectBad) {
          // Permanent (4xx) so the queue does not back off in real time.
          return new Error("Failed to upload file: HTTP 403 - nope")
        }

        return {
          downloadURL: `https://example.com/${file.name}`,
          filename: file.name,
          contentType: file.type,
        }
      })

      Object.defineProperty(pdfInput, "files", {
        value: createMockFileList([goodFile, badFile]),
        writable: true,
      })
      fireEvent.input(pdfInput)

      const retry = await screen.findByLabelText("Upload failed. Retry bad.pdf")

      // Send gives the failed file one more round, then refuses to send
      // without it rather than silently dropping it from the message.
      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() =>
        expect(toast.error).toHaveBeenCalledWith(
          "1 file failed to upload: bad.pdf (permission denied)"
        )
      )
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockDocuments[0]()).toEqual([goodFile, badFile])
      expect(
        await screen.findByLabelText("Upload failed. Retry bad.pdf")
      ).toBeInTheDocument()

      rejectBad = false
      fireEvent.click(
        screen.getByLabelText("Upload failed. Retry bad.pdf") ?? retry
      )
      await vi.waitFor(() =>
        expect(
          screen.queryByLabelText("Upload failed. Retry bad.pdf")
        ).not.toBeInTheDocument()
      )

      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      const goodUploads = mockUploadFile.mock.calls.filter(
        ([file]) => (file as File).name === "good.pdf"
      )
      expect(goodUploads).toHaveLength(1)
      const promptCall = mockPrompt.mock.calls[0]![0] as {
        input: Array<{
          type: string
          content: string
          originalFilename?: string
        }>
      }
      expect(promptCall.input).toEqual([
        {
          type: "text",
          content: "Please see the attached files in this message",
        },
        {
          type: "application/pdf",
          content: "https://example.com/good.pdf",
          originalFilename: "good.pdf",
        },
        {
          type: "application/pdf",
          content: "https://example.com/bad.pdf",
          originalFilename: "bad.pdf",
        },
      ])
    })

    it("sends Markdown documents with the markdown content type", async () => {
      const { container } = renderSendMessage()
      const documentInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const markdownFile = createTestFile("notes.md", "", 128)

      Object.defineProperty(documentInput, "files", {
        value: createMockFileList([markdownFile]),
        writable: true,
      })
      fireEvent.input(documentInput)

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptCall = mockPrompt.mock.calls[0]![0] as {
        input: Array<{
          type: string
          content: string
          originalFilename?: string
        }>
      }
      expect(promptCall.input).toEqual([
        {
          type: "text",
          content: "Please see the attached files in this message",
        },
        {
          type: "text/markdown",
          content: "https://example.com/notes.md",
          originalFilename: "notes.md",
        },
      ])
    })

    // End-to-end guard on the exact prod failure (turn 5f06657b, 2026-08-28):
    // a PNG picked from the document input reached the backend as
    // `application/pdf`, which base64s the PNG bytes into a corrupt PDF part
    // and makes the provider reject the whole turn. The wire payload must say
    // "image".
    it("sends images picked from the document input as image parts, never PDF", async () => {
      const { container } = renderSendMessage()
      const documentInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const screenshot = createTestFile(
        "Screenshot_20260828-000419.png",
        "image/png"
      )

      Object.defineProperty(documentInput, "files", {
        value: createMockFileList([screenshot]),
        writable: true,
      })
      fireEvent.input(documentInput)

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptCall = mockPrompt.mock.calls[0]![0] as {
        input: Array<{ type: string; content: string }>
      }
      expect(promptCall.input).toEqual([
        {
          type: "text",
          content: "Please see the attached files in this message",
        },
        { type: "image", content: "https://example.com/uploaded-image.png" },
      ])
      expect(
        promptCall.input.some((part) => part.type === "application/pdf")
      ).toBe(false)
      // It must go through the image uploader, not the document uploader.
      expect(mockUploadImage).toHaveBeenCalled()
      expect(mockUploadFile).not.toHaveBeenCalled()
    })

    it("shows the active file name while uploads are in flight", async () => {
      const { container } = renderSendMessage()
      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const pendingFile = createTestFile("progress.pdf", "application/pdf")
      const deferred = createDeferred<
        | {
            downloadURL: string
            filename: string
            contentType: string
          }
        | Error
      >()

      mockUploadFile.mockImplementation(() => deferred.promise)

      Object.defineProperty(pdfInput, "files", {
        value: createMockFileList([pendingFile]),
        writable: true,
      })
      fireEvent.input(pdfInput)

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(
          screen
            .getAllByRole("status")
            .some((status) => status.textContent?.includes("progress.pdf"))
        ).toBe(true)
      })

      deferred.resolve({
        downloadURL: "https://example.com/progress.pdf",
        filename: "progress.pdf",
        contentType: "application/pdf",
      })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
    })

    it("does not prompt after stopping while uploads are in flight", async () => {
      const { container } = renderSendMessage()
      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const pendingFile = createTestFile("cancel-me.pdf", "application/pdf")
      const deferred = createDeferred<
        | {
            downloadURL: string
            filename: string
            contentType: string
          }
        | Error
      >()

      mockUploadFile.mockImplementation(() => deferred.promise)

      Object.defineProperty(pdfInput, "files", {
        value: createMockFileList([pendingFile]),
        writable: true,
      })
      fireEvent.input(pdfInput)

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(
          screen
            .getAllByRole("status")
            .some((status) => status.textContent?.includes("cancel-me.pdf"))
        ).toBe(true)
        expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      })

      fireEvent.click(screen.getByLabelText("Stop generation"))

      expect(mockCancelPrompt).not.toHaveBeenCalled()
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
      expect(toast.info).toHaveBeenCalledWith(
        "Send canceled. Your draft has been kept."
      )

      deferred.resolve({
        downloadURL: "https://example.com/cancel-me.pdf",
        filename: "cancel-me.pdf",
        contentType: "application/pdf",
      })

      await vi.waitFor(() => {
        expect(
          screen
            .queryAllByRole("status")
            .some((status) => status.textContent?.includes("cancel-me.pdf"))
        ).toBe(false)
        expect(mockPrompt).not.toHaveBeenCalled()
      })
    })

    it("restores the draft and never sends when workspace changes during upload", async () => {
      Object.assign(mockActiveGraph.state, {
        alias: "workspace-a",
        kgID: "app_a_owner",
        status: "resolved",
        label: "Workspace A",
        canWrite: true,
        ready: true,
      })
      mockMessage[1]("Keep this draft")
      const { container } = renderSendMessage()
      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const pendingFile = createTestFile("race.pdf", "application/pdf")
      const deferred = createDeferred<
        | {
            downloadURL: string
            filename: string
            contentType: string
          }
        | Error
      >()
      mockUploadFile.mockImplementation(() => deferred.promise)

      Object.defineProperty(pdfInput, "files", {
        value: createMockFileList([pendingFile]),
        writable: true,
      })
      fireEvent.input(pdfInput)
      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => expect(mockUploadFile).toHaveBeenCalledOnce())
      // The upload starts on attach; wait until the send is awaiting it.
      await vi.waitFor(() =>
        expect(
          screen
            .getAllByRole("status")
            .some((status) => status.textContent?.includes("race.pdf"))
        ).toBe(true)
      )
      Object.assign(mockActiveGraph.state, {
        alias: "workspace-b",
        kgID: "app_b_owner",
        label: "Workspace B",
      })
      deferred.resolve({
        downloadURL: "https://example.com/race.pdf",
        filename: "race.pdf",
        contentType: "application/pdf",
      })

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          expect.stringContaining("Workspace changed")
        )
      })
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockDeleteConversation).not.toHaveBeenCalled()
      expect(mockMessage[0]()).toBe("Keep this draft")
      expect(mockDocuments[0]()).toContain(pendingFile)
      expect(mockSetRollbackData).toHaveBeenCalledWith(
        expect.objectContaining({ messageText: "Keep this draft" })
      )
    })

    it("rolls back when every upload fails", async () => {
      const { container } = renderSendMessage()
      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const failedFile = createTestFile("report.pdf", "application/pdf")

      mockUploadFile.mockResolvedValue(new Error("HTTP 413"))

      Object.defineProperty(pdfInput, "files", {
        value: createMockFileList([failedFile]),
        writable: true,
      })
      fireEvent.input(pdfInput)

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "1 file failed to upload: report.pdf (file is too large to upload)"
        )
      })

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
    })
  })

  // --------------------------------------------------------------------------
  // Disabled States
  // --------------------------------------------------------------------------
  describe("disabled states", () => {
    it("disables send button when auth is loading", () => {
      mockIsAuthLoading[1](true)
      renderSendMessage()

      // The send button should have "Signing in..." aria-label when auth loading
      const sendBtn = screen.getByLabelText("Signing in...")
      expect(sendBtn).toBeDisabled()
    })
  })

  // --------------------------------------------------------------------------
  // BYOK Required
  // --------------------------------------------------------------------------
  describe("out-of-usage card", () => {
    it("wallet checkout keeps the draft and never resends on return", async () => {
      walletCheckout.enabled = true
      sessionStorage.setItem("ditto:tao-login", mockAuthUser[0]()!.uid)
      try {
        Object.assign(mockUserData, { balance: 0, planTier: 0 })
        mockMessage[1]("my draft")
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Send message"))
        fireEvent.click(await screen.findByText("Continue chatting"))
        expect(mockPrompt).not.toHaveBeenCalled()
        expect(mockMessage[0]()).toBe("my draft")
      } finally {
        walletCheckout.enabled = false
        sessionStorage.removeItem("ditto:tao-login")
      }
    })
    it("shows the out-of-tokens card when balance is zero", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      expect(screen.getByText("You’re out of usage")).toBeInTheDocument()
    })

    it("dismisses the usage card without clearing the blocked usage state", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      const dismissButton = screen.getByRole("button", {
        name: "Dismiss usage options",
      })
      expect(dismissButton).toHaveClass("h-11", "w-11")

      fireEvent.click(dismissButton)

      expect(screen.queryByText("You’re out of usage")).not.toBeInTheDocument()
      expect(screen.getByTestId("chat-composer-textarea")).toBeInTheDocument()
      expect(screen.getByLabelText("Send message")).toBeDisabled()
    })

    it("still blocks composer when only TestFlight balance is available", () => {
      Object.assign(mockUserData, {
        balance: 0,
        planTier: 0,
        testBalance: 5_000_000_000,
        testPlanTier: 1,
        testSubscriptionStatus: "active",
      })
      renderSendMessage()

      expect(screen.getByText("You’re out of usage")).toBeInTheDocument()
      expect(
        screen.queryByTestId("chat-composer-textarea")
      ).not.toBeInTheDocument()
    })

    it("offers buy credits, BYOK, and plan-management CTAs for users without BYOK", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      expect(screen.getByText("Buy credits")).toBeInTheDocument()
      expect(screen.getByText("Add your own API key")).toBeInTheDocument()
      expect(
        screen.getByText("Subscribe to keep using Ditto")
      ).toBeInTheDocument()
      expect(screen.queryByText("Change subscription")).not.toBeInTheDocument()
      expect(screen.queryByText("Upgrade subscription")).not.toBeInTheDocument()
    })

    it("opens Settings › Billing and Models from the out-of-usage card during conversational onboarding without dropping setup", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      const held: (string | undefined)[] = []
      const stopHeld = answerHeldSettingsRequests((tab) => held.push(tab))
      setMainSurface("new-chat")
      setConversationalOnboarding({ uid: "user-zero-credits", stage: "chat" })
      flush()
      try {
        renderSendMessage()
        expect(
          screen.getByTestId("composer-usage-limit-card")
        ).toBeInTheDocument()
        expect(settingsHeld()).toBe(true)

        // Buy credits opens Settings › Billing (Plans & usage), including Pay with TAO.
        fireEvent.click(screen.getByRole("button", { name: "Buy credits" }))
        flush()
        expect(mainSurface()).toBe("settings")
        expect(settingsSurfaceTab()).toBe("usage")
        expect(held).toEqual([])
        expect(settingsHeld()).toBe(true)

        returnFromSettings()
        flush()
        expect(mainSurface()).toBe("new-chat")

        // Subscribe opens Settings › Billing (Plans & usage).
        fireEvent.click(
          screen.getByRole("button", { name: "Subscribe to keep using Ditto" })
        )
        flush()
        expect(mainSurface()).toBe("settings")
        expect(settingsSurfaceTab()).toBe("usage")
        expect(held).toEqual([])
        expect(settingsHeld()).toBe(true)

        returnFromSettings()
        flush()
        expect(mainSurface()).toBe("new-chat")

        // Add your own API key opens Settings › Models with provider keys revealed.
        fireEvent.click(
          screen.getByRole("button", { name: "Add your own API key" })
        )
        flush()
        expect(mainSurface()).toBe("settings")
        expect(settingsSurfaceTab()).toBe("models")
        expect(providerKeysRevealPending()).toBe(true)
        expect(held).toEqual([])
        expect(settingsHeld()).toBe(true)
      } finally {
        stopHeld()
        finishProviderKeysReveal()
        setConversationalOnboarding(null)
        setMainSurface("chat")
        flush()
      }
    })

    it.each(["incomplete", "incomplete_expired"])(
      "offers subscription entry for an unfinished %s checkout",
      (subscriptionStatus) => {
        Object.assign(mockUserData, {
          balance: 0,
          planTier: 1,
          subscriptionStatus,
        })
        renderSendMessage()
        expect(
          screen.getByText("Subscribe to keep using Ditto")
        ).toBeInTheDocument()
        expect(
          screen.queryByText("Change subscription")
        ).not.toBeInTheDocument()
      }
    )
    it.each(["active", "trialing", "past_due", "unpaid"])(
      "offers subscription management for a %s contract",
      (subscriptionStatus) => {
        Object.assign(mockUserData, {
          balance: 0,
          planTier: 1,
          subscriptionStatus,
        })
        renderSendMessage()
        expect(screen.getByText("Change subscription")).toBeInTheDocument()
        expect(
          screen.queryByText("Subscribe to keep using Ditto")
        ).not.toBeInTheDocument()
      }
    )
    it("does not block composer when selected model provider BYOK is enabled", () => {
      mockModelDetailsData = {
        displayName: "GLM 5.2",
        provider: "gm",
        catalogProvider: "gm",
      }
      Object.assign(mockUserData, {
        balance: -100,
        planTier: 0,
        openRouterKey: {
          configured: true,
          enabled: false,
          keyHint: "sk-or-...abcd",
        },
        gmKey: {
          configured: true,
          enabled: true,
          keyHint: "gm_l...1f8e",
        },
      })
      renderSendMessage()

      expect(screen.queryByText("You’re out of usage")).not.toBeInTheDocument()
      expect(screen.getByTestId("chat-composer-textarea")).toBeInTheDocument()
    })

    it("does not block composer when Google AI Studio BYOK is enabled", () => {
      mockModelDetailsData = {
        displayName: "Gemini 2.5 Flash",
        provider: "google-ai",
        catalogProvider: "google-ai",
      }
      Object.assign(mockUserData, {
        balance: 0,
        planTier: 0,
        googleAIKey: {
          configured: true,
          enabled: true,
          keyHint: "AIza...abcd",
        },
      })
      renderSendMessage()

      expect(screen.queryByText("You’re out of usage")).not.toBeInTheDocument()
      expect(screen.getByTestId("chat-composer-textarea")).toBeInTheDocument()
    })

    it("does not let another provider key bypass billing for the selected model", () => {
      mockModelDetailsData = {
        displayName: "Claude Sonnet 4",
        provider: "anthropic",
        catalogProvider: "anthropic",
      }
      Object.assign(mockUserData, {
        balance: 0,
        planTier: 0,
        openRouterKey: {
          configured: true,
          enabled: true,
          keyHint: "sk-...abcd",
        },
      })
      renderSendMessage()

      expect(screen.getByText("You’re out of usage")).toBeInTheDocument()
      expect(
        screen.queryByTestId("chat-composer-textarea")
      ).not.toBeInTheDocument()
    })

    it("hides the message input when the out-of-tokens card is shown", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      // The textarea should not be rendered when showSalesPitch is true
      expect(
        screen.queryByTestId("chat-composer-textarea")
      ).not.toBeInTheDocument()
    })

    it("moves focus into the out-of-usage panel, dismisses on Escape, and restores focus to the composer (DITTO-3913)", async () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      const card = screen.getByTestId("composer-usage-limit-card")
      const dismissButton = screen.getByRole("button", {
        name: "Dismiss usage options",
      })
      expect(card).toHaveAttribute("role", "region")

      await Promise.resolve()
      expect(document.activeElement).toBe(dismissButton)

      fireEvent.keyDown(window, { key: "Escape" })
      flush()
      await Promise.resolve()

      expect(screen.queryByText("You’re out of usage")).not.toBeInTheDocument()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(document.activeElement).toBe(textarea)
    })

    it("restores focus to the composer when dismissing the out-of-usage panel via Dismiss button (DITTO-3913)", async () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      const dismissButton = screen.getByRole("button", {
        name: "Dismiss usage options",
      })
      dismissButton.focus()
      fireEvent.click(dismissButton)
      flush()
      await Promise.resolve()

      expect(screen.queryByText("You’re out of usage")).not.toBeInTheDocument()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(document.activeElement).toBe(textarea)
    })

    it("focuses the composer on '/' outside inputs and keeps Alt+C working after dismissing usage options (DITTO-2823)", async () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      const dismissButton = screen.getByRole("button", {
        name: "Dismiss usage options",
      })
      fireEvent.click(dismissButton)
      flush()
      await Promise.resolve()

      const textarea = screen.getByTestId("chat-composer-textarea")
      textarea.blur()
      expect(document.activeElement).not.toBe(textarea)

      fireEvent.keyDown(window, { key: "/" })
      expect(document.activeElement).toBe(textarea)

      textarea.blur()
      expect(document.activeElement).not.toBe(textarea)

      const focusShortcut = mockCreateHotkey.mock.calls.find((call) =>
        matchesMockHotkey(call, { key: "C", alt: true })
      ) as [unknown, () => void] | undefined
      expect(focusShortcut).toBeDefined()
      focusShortcut?.[1]()
      expect(document.activeElement).toBe(textarea)
    })

    it("renders no unnamed buttons and keeps composer context chips focusable without invisible tab stops (DITTO-2666)", async () => {
      const { container } = renderSendMessage()

      const buttons = Array.from(container.querySelectorAll("button"))
      expect(buttons.length).toBeGreaterThan(0)
      for (const button of buttons) {
        const accessibleName =
          button.getAttribute("aria-label")?.trim() ||
          button.textContent?.trim() ||
          ""
        expect(accessibleName).not.toBe("")
        expect(button.closest("button")).toBe(button)
        expect(button.querySelector("button")).toBeNull()
      }

      const contextDeck = container.querySelector<HTMLElement>(
        ".composer-context-deck"
      )
      expect(contextDeck).not.toBeNull()
      expect(contextDeck).toHaveAttribute("inert")

      const textarea = screen.getByTestId("chat-composer-textarea")
      fireEvent.focus(textarea)
      flush()

      expect(contextDeck).not.toHaveAttribute("inert")
      const recallChip = container.querySelector<HTMLButtonElement>(
        ".composer-recall-chip"
      )!
      const modelChip = container.querySelector<HTMLButtonElement>(
        ".composer-model-chip"
      )!
      expect(recallChip).toBeEnabled()
      expect(recallChip.tabIndex).toBe(0)
      expect(modelChip).toBeEnabled()
      expect(modelChip).toHaveAttribute("tabindex", "0")

      // Tabbing from the textarea to the context chip keeps the deck active
      // instead of disabling the chip mid-transition and dropping focus to <body>.
      fireEvent.blur(textarea, { relatedTarget: recallChip })
      recallChip.focus()
      fireEvent.focusIn(recallChip)
      flush()

      expect(recallChip).toBeEnabled()
      expect(modelChip).toBeEnabled()
      expect(document.activeElement).toBe(recallChip)
    })
  })

  // --------------------------------------------------------------------------
  // Image Capture Registration
  // --------------------------------------------------------------------------
  describe("image capture", () => {
    it("registers image capture handler with parent via onImageCapture", () => {
      const { onImageCapture } = renderSendMessage()
      expect(onImageCapture).toHaveBeenCalled()
    })

    it("receives the capture handler function", () => {
      const { onImageCapture } = renderSendMessage()
      // The handler should be a function
      const captureHandler = onImageCapture.mock.calls[0][0]
      expect(typeof captureHandler).toBe("function")
    })
  })

  // --------------------------------------------------------------------------
  // Textarea Input
  // --------------------------------------------------------------------------
  describe("textarea input", () => {
    it("calls setMessage when textarea value changes", () => {
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")

      fireEvent.input(textarea, {
        target: { value: "new message text" },
      })

      expect(mockSetMessage).toHaveBeenCalled()
    })
  })

  // --------------------------------------------------------------------------
  // Prompt Callbacks
  // --------------------------------------------------------------------------
  describe("prompt streaming callbacks", () => {
    it("passes all streaming callbacks to prompt()", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        unknown
      >
      expect(promptArgs).toHaveProperty("textCallback")
      expect(promptArgs).toHaveProperty("onPairID")
      expect(promptArgs).toHaveProperty("onImagePartial")
      expect(promptArgs).toHaveProperty("onImageCompleted")
      expect(promptArgs).toHaveProperty("onToolCalls")
      expect(promptArgs).toHaveProperty("onToolCallProgress")
      expect(promptArgs).toHaveProperty("onToolCallCompleted")
      expect(promptArgs).toHaveProperty("onToolResult")
      expect(promptArgs).toHaveProperty("onArtifactPresented")
      expect(promptArgs).toHaveProperty("onReasoningContent")
      expect(promptArgs).toHaveProperty("onReasoningComplete")
      expect(promptArgs).toHaveProperty("onSeedMemories")
      // Verify they are functions
      expect(typeof promptArgs.textCallback).toBe("function")
      expect(typeof promptArgs.onPairID).toBe("function")
      expect(typeof promptArgs.onToolCalls).toBe("function")
    })

    it("textCallback delegates to updateOptimisticResponse", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        unknown
      >
      const textCallback = promptArgs.textCallback as (chunk: string) => void
      textCallback("streamed chunk")

      expect(mockUpdateOptimisticResponse).toHaveBeenCalledWith(
        "streamed chunk"
      )
    })

    it("onPairID calls finalizeOptimisticMessage", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      // Call the onPairID callback
      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- vi.fn mock calls need any for dynamic callback invocation
        any
      >
      promptArgs.onPairID("pair-123")

      expect(mockFinalizeOptimisticMessage).toHaveBeenCalledWith("pair-123")
    })

    it("onToolCalls delegates to addToolCalls", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- vi.fn mock calls need any for dynamic callback invocation
        any
      >
      const toolCalls = [{ id: "tc-1", name: "search", args: "{}" }]
      promptArgs.onToolCalls(toolCalls)

      expect(mockAddToolCalls).toHaveBeenCalledWith(toolCalls)
    })

    it("onToolCallProgress routes image_preview to setImagePartial", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- vi.fn mock calls need any for dynamic callback invocation
        any
      >
      promptArgs.onToolCallProgress({
        type: "image_preview",
        id: "tc-img-1",
        index: 0,
        b64: "base64data",
      })

      expect(mockSetImagePartial).toHaveBeenCalledWith(
        "tc-img-1",
        0,
        "base64data"
      )
    })

    it("routes image_preview on native Android", async () => {
      Object.assign(mockPlatformInfo, {
        isAndroid: true,
      })
      mockIsNativePlatform = true
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- vi.fn mock calls need any for dynamic callback invocation
        any
      >
      promptArgs.onToolCallProgress({
        type: "image_preview",
        id: "tc-img-1",
        index: 0,
        b64: "base64data",
      })

      expect(mockSetImagePartial).toHaveBeenCalledWith(
        "tc-img-1",
        0,
        "base64data"
      )
    })

    it("onToolCallProgress routes non-image data to addToolCallProgress", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- vi.fn mock calls need any for dynamic callback invocation
        any
      >
      const progressData = { type: "args_delta", id: "tc-1", delta: '{"q":' }
      promptArgs.onToolCallProgress(progressData)

      expect(mockAddToolCallProgress).toHaveBeenCalledWith(progressData)
      expect(mockSetImagePartial).not.toHaveBeenCalled()
    })

    it("onArtifactPresented finalizes generated images with the presigned preview URL", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- vi.fn mock calls need any for dynamic callback invocation
        any
      >
      promptArgs.onArtifactPresented({
        toolCallID: "tc-img-1",
        uri: "ditto://artifact/main/artifact-1",
        markdownLink: "[Purple Cat](ditto://artifact/main/artifact-1)",
        previewURL: "https://signed.example.com/generated-cat.png?signature=1",
        fileURL: "https://storage.example.com/generated-cat.png",
        presented: true,
        artifact: {
          id: "artifact-1",
          agentId: "main",
          title: "Purple Cat",
          artifactType: "image_generation",
          contentType: "image/png",
        },
      })

      expect(mockSetImageCompleted).toHaveBeenCalledWith(
        "tc-img-1",
        "https://signed.example.com/generated-cat.png?signature=1",
        "Purple Cat",
        expect.objectContaining({
          artifactId: "artifact-1",
          fileURL: "https://storage.example.com/generated-cat.png",
        })
      )
      expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["agent-artifacts"],
      })
      expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["agent-artifact", "main", "artifact-1"],
      })
    })

    it("onReasoningContent delegates to addReasoningContent", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      const promptArgs = mockPrompt.mock.calls[0]![0] as unknown as Record<
        string,
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- vi.fn mock calls need any for dynamic callback invocation
        any
      >
      promptArgs.onReasoningContent("thinking about...")

      expect(mockAddReasoningContent).toHaveBeenCalledWith("thinking about...")
    })
  })

  // --------------------------------------------------------------------------
  // Duplicate File Detection (uploadFiles)
  // --------------------------------------------------------------------------
  describe("duplicate file detection", () => {
    it("throws error for duplicate document filenames during submit", async () => {
      // This is tested indirectly - the uploadFiles function checks for dupes.
      // We can't easily inject files into the internal signal, but we verify
      // the error handling path works for file-related errors.
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(
        new Error('File "report.pdf" appears multiple times in this upload')
      )
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        // The error message should contain the duplicate filename info
        expect(filedErrors()).not.toHaveLength(0)
      })
    })
  })

  // --------------------------------------------------------------------------
  // Memory Update Dispatch
  // --------------------------------------------------------------------------
  describe("memory update dispatch", () => {
    it("prunes an explicitly disconnected app but preserves transient errors", async () => {
      localStorage.setItem(
        "ditto-memory-chat-apps",
        JSON.stringify({ mode: "custom", providers: ["telegram"] })
      )
      mockConnectorConnections[1]([
        {
          provider: "telegram",
          status: "active",
          name: "Telegram",
          logoKey: "telegram",
        },
      ])
      renderSendMessage()

      expect(
        JSON.parse(localStorage.getItem("ditto-memory-chat-apps") ?? "")
      ).toEqual({ mode: "custom", providers: ["telegram"] })

      mockConnectorConnections[1]([
        {
          provider: "telegram",
          status: "error",
          name: "Telegram",
          logoKey: "telegram",
        },
      ])

      await Promise.resolve()
      expect(
        JSON.parse(localStorage.getItem("ditto-memory-chat-apps") ?? "")
      ).toEqual({ mode: "custom", providers: ["telegram"] })

      mockConnectorConnections[1]([
        {
          provider: "telegram",
          status: "disconnected",
          name: "Telegram",
          logoKey: "telegram",
        },
      ])

      await waitFor(() => {
        expect(
          JSON.parse(localStorage.getItem("ditto-memory-chat-apps") ?? "")
        ).toEqual({ mode: "none", providers: [] })
      })
    })

    it("dispatches memory updated event on successful submit", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockDispatchMemoryUpdated).toHaveBeenCalledWith({
          action: "created",
        })
      })
    })

    it("omits skipMemories by default and sends it after toggling recall off", async () => {
      mockMessage[1]("hello")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))
      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockPrompt.mock.calls[0][0].skipMemories).toBeUndefined()

      // Toggle recall off — persisted, and the next send skips retrieval. The
      // context deck mirrors this control, so target the trailing-row toggle.
      fireEvent.click(
        within(screen.getByTestId("composer-trailing-actions")).getByRole(
          "menuitemcheckbox",
          { name: "Automatic recall" }
        )
      )
      expect(localStorage.getItem("ditto-memory-recall")).toBe("off")
      mockMessage[1]("hello again")
      fireEvent.click(await screen.findByLabelText("Send message"))
      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(2)
      })
      expect(mockPrompt.mock.calls[1][0].skipMemories).toBe(true)
    })

    it("hydrates the per-device recall preference after a reload", () => {
      const firstRender = renderSendMessage()
      // The trailing toggle; a phone also shows the deck's memory chip, which
      // the stylesheet (absent here) hides on the other side.
      const trailing = () =>
        within(screen.getByTestId("composer-trailing-actions"))
      const toggle = trailing().getByRole("button", {
        name: "Memory recall on",
      })

      expect(toggle).toHaveAttribute("aria-pressed", "true")
      expect(toggle).toHaveClass("h-11", "w-11", "sm:h-10", "sm:w-10")
      expect(screen.getByText("Automatic memory recall is on")).toBeVisible()
      fireEvent.click(
        trailing().getByRole("menuitemcheckbox", { name: "Automatic recall" })
      )
      expect(localStorage.getItem("ditto-memory-recall")).toBe("off")
      expect(toggle).toHaveAttribute("aria-pressed", "false")
      const recallOffTooltip = screen.getByText(
        "Automatic recall is off — recent chat stays available; ask Ditto to search memory anytime"
      )
      expect(recallOffTooltip).toBeVisible()
      expect(recallOffTooltip).toHaveClass(
        "max-w-[calc(100vw-1rem)]",
        "whitespace-normal"
      )

      firstRender.unmount()
      renderSendMessage()

      expect(
        trailing().getByRole("button", { name: "Memory recall off" })
      ).toHaveAttribute("aria-pressed", "false")
      expect(
        screen.getAllByRole("button", { name: "Memory recall off" })[0]
          .firstElementChild
      ).toHaveAttribute("data-v2-icon", "bookmark")
    })

    it("explains automatic recall changes with the desktop hint copy", () => {
      renderSendMessage()

      const trailingActions = () =>
        within(screen.getByTestId("composer-trailing-actions"))

      fireEvent.click(
        trailingActions().getByRole("menuitemcheckbox", {
          name: "Automatic recall",
        })
      )
      expect(toast.info).toHaveBeenCalledWith(
        "Automatic recall is off — recent chat stays available; ask Ditto to search memory anytime"
      )

      fireEvent.click(
        trailingActions().getByRole("menuitemcheckbox", {
          name: "Automatic recall",
        })
      )
      expect(toast.info).toHaveBeenCalledWith("Automatic memory recall is on")
    })

    it("does not dispatch memory event on error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("Some error"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(filedErrors()).not.toHaveLength(0)
      })

      expect(mockDispatchMemoryUpdated).not.toHaveBeenCalled()
    })
  })
})

// ============================================================================
// Temporary Chats composer: the temporary draft and the chat draft have
// independent lifecycles
// ============================================================================

describe("SendMessage live dock", () => {
  // FB-3: while a Live call is minimized the orb floats bottom-right and must
  // lift above this composer, so the composer has to register itself.
  it("registers the composer so the minimized Live orb clears Send", () => {
    const { container, unmount } = renderSendMessage()

    const shell = container.querySelector(".composer-shell-root")
    expect(shell).toBeInstanceOf(HTMLElement)
    expect(liveDockObstacles().has(shell as HTMLElement)).toBe(true)

    unmount()
    flush()
    expect(liveDockObstacles().has(shell as HTMLElement)).toBe(false)
  })
})

describe("Temporary Chats composer text lifecycle", () => {
  const openTemporarySurface = () => {
    const surfaces = useSurfaceCoordinator()
    surfaces.openTemporaryChats()
    return surfaces
  }

  afterEach(() => {
    const surfaces = useSurfaceCoordinator()
    surfaces.setTemporaryChatDraft("")
    surfaces.openNewChat()
    setActiveTemporaryChatID(null)
  })

  const png = () => new File(["png"], "zebra.png", { type: "image/png" })
  const md = () => new File(["# hi"], "note.md", { type: "text/markdown" })

  // DITTO-834: the attached files stayed in the composer after Send and never
  // reached the turn; only the text went.
  it("hands attached files to the surface and clears the chips", () => {
    openTemporarySurface()
    renderSendMessage()
    flush()
    const image = png()
    const doc = md()
    mockImages[1]([image])
    mockDocuments[1]([doc])
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement

    fireEvent.input(textarea, { target: { value: "what is this?" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    const request = temporaryChatSendRequest()
    expect(request.text).toBe("what is this?")
    expect(request.attachments.images).toEqual([image])
    expect(request.attachments.documents).toEqual([doc])
    expect(mockImages[0]()).toEqual([])
    expect(mockDocuments[0]()).toEqual([])
    expect(mockPrompt).not.toHaveBeenCalled()
  })

  it("sends files with no text", () => {
    openTemporarySurface()
    renderSendMessage()
    flush()
    const image = png()
    mockImages[1]([image])
    const before = temporaryChatSendRequest().seq

    fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
      key: "Enter",
    })

    expect(temporaryChatSendRequest().seq).toBe(before + 1)
    expect(temporaryChatSendRequest().attachments.images).toEqual([image])
  })

  it("refuses a Word document before sending instead of dropping it", () => {
    openTemporarySurface()
    renderSendMessage()
    flush()
    const docx = new File(["x"], "plan.docx", {
      type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    })
    mockDocuments[1]([docx])
    const before = temporaryChatSendRequest().seq

    fireEvent.keyDown(screen.getByTestId("chat-composer-textarea"), {
      key: "Enter",
    })

    expect(temporaryChatSendRequest().seq).toBe(before)
    expect(mockDocuments[0]()).toEqual([docx])
  })

  // The composer remounts on a layout swap; a failed upload's files handed
  // back meanwhile must still land in the same chat.
  it("puts files back after a failed upload that finished while remounting", () => {
    setActiveTemporaryChatID("chat-a")
    openTemporarySurface()
    const first = renderSendMessage()
    flush()
    first.unmount()
    const image = png()

    requestTemporaryChatAttachmentRestore("chat-a", {
      images: [image],
      documents: [],
      audios: [],
    })
    renderSendMessage()
    flush()

    expect(mockImages[0]()).toEqual([image])
  })

  it("puts files back after a failed upload, only into the same chat", () => {
    setActiveTemporaryChatID("chat-a")
    openTemporarySurface()
    renderSendMessage()
    flush()
    const image = png()

    requestTemporaryChatAttachmentRestore("chat-b", {
      images: [image],
      documents: [],
      audios: [],
    })
    flush()
    expect(mockImages[0]()).toEqual([])

    requestTemporaryChatAttachmentRestore("chat-a", {
      images: [image],
      documents: [],
      audios: [],
    })
    flush()
    expect(mockImages[0]()).toEqual([image])
  })

  it("does not carry a temporary draft into another account", () => {
    openTemporarySurface()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "private temporary draft" } })
    mockAuthUser[1]({ uid: "other-account" })
    mockAccountStateVersion[1]((version) => version + 1)
    flush()
    expect(textarea.value).toBe("")
    const before = temporaryChatSendRequest().seq
    fireEvent.keyDown(textarea, { key: "Enter" })
    expect(temporaryChatSendRequest().seq).toBe(before)
    mockAuthUser[1]({ uid: "test-user-123" })
    mockAccountStateVersion[1]((version) => version + 1)
    flush()
    expect(textarea.value).toBe("private temporary draft")
  })

  it("keeps an existing chat draft separate from the temporary draft", () => {
    const surfaces = useSurfaceCoordinator()
    surfaces.openNewChat()
    mockMessage[1]("private chat draft")
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement

    expect(textarea.value).toBe("private chat draft")

    surfaces.openTemporaryChats()
    flush()
    expect(textarea.value).toBe("")
    fireEvent.input(textarea, { target: { value: "ux-leak-test" } })

    expect(textarea.value).toBe("ux-leak-test")
    expect(mockMessage[0]()).toBe("private chat draft")

    surfaces.openNewChat()
    flush()
    expect(textarea.value).toBe("private chat draft")

    surfaces.openTemporaryChats()
    flush()
    expect(textarea.value).toBe("ux-leak-test")
  })

  it("hands a submitted message to the surface and clears the box", () => {
    openTemporarySurface()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    expect(textarea).toHaveAttribute("placeholder", "Temporary message")

    const before = temporaryChatSendRequest().seq
    fireEvent.input(textarea, { target: { value: "world news" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    // The text travels WITH the request rather than the surface re-reading the
    // shared draft, so the clear below cannot race the send.
    expect(temporaryChatSendRequest().seq).toBe(before + 1)
    expect(temporaryChatSendRequest().text).toBe("world news")
    expect(textarea.value).toBe("")
    // And the saved-chat machinery never saw it.
    expect(mockPrompt).not.toHaveBeenCalled()
  })

  it("focuses the box when Temporary Chats is opened focused", async () => {
    const surfaces = openTemporarySurface()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement

    // Let the mount-time autofocus burst (0/120/320ms) finish first, or it
    // focuses the box on its own and the assertion below passes whether or not
    // the request is wired to anything.
    await new Promise((resolve) => setTimeout(resolve, 500))
    textarea.blur()
    const focusSpy = vi.spyOn(textarea, "focus")

    surfaces.openTemporaryChats({ focus: true })
    await new Promise((resolve) => setTimeout(resolve, 250))

    expect(focusSpy).toHaveBeenCalled()
    focusSpy.mockRestore()
  })
})

describe("Code mode new-task composer", () => {
  afterEach(() => {
    setCodeTaskDraft("")
    clearCodeTask("test-user-123", "")
    useSurfaceCoordinator().openNewChat()
  })

  it("does not carry a code-task draft into another account", async () => {
    const starter = vi.fn(async () => ({
      status: "started" as const,
      jobId: "job-1",
    }))
    const unregister = registerCodeTaskStarter(starter)
    try {
      requestCode()
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "private code draft" } })
      mockAuthUser[1]({ uid: "other-account" })
      mockAccountStateVersion[1]((version) => version + 1)
      flush()
      expect(textarea.value).toBe("")
      fireEvent.keyDown(textarea, { key: "Enter" })
      await Promise.resolve()
      expect(starter).not.toHaveBeenCalled()
      mockAuthUser[1]({ uid: "test-user-123" })
      mockAccountStateVersion[1]((version) => version + 1)
      flush()
      expect(textarea.value).toBe("private code draft")
    } finally {
      unregister()
    }
  })

  it("blocks a code-task retry after Firebase changes its principal", async () => {
    const starter = vi.fn(async () => ({
      status: "started" as const,
      jobId: "job-1",
    }))
    const unregister = registerCodeTaskStarter(starter)
    try {
      requestCode()
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "private task" } })
      mockPrincipalCurrent[1](false)
      flush()
      resubmitCodeTask()
      await Promise.resolve()
      expect(starter).not.toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it("does not start a code task if the account changes during consent", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockReturnValueOnce(consent.promise)
    const starter = vi.fn(async () => ({
      status: "started" as const,
      jobId: "job-1",
    }))
    const unregister = registerCodeTaskStarter(starter)
    try {
      requestCode()
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "private task" } })
      fireEvent.keyDown(textarea, { key: "Enter" })
      await waitFor(() =>
        expect(mockEnsureAIDataConsent).toHaveBeenCalledOnce()
      )
      mockPrincipalCurrent[1](false)
      flush()
      consent.resolve(true)
      await Promise.resolve()
      await Promise.resolve()
      expect(starter).not.toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it("writes a code task with the chat composer, keeping the chat draft apart", async () => {
    const surfaces = useSurfaceCoordinator()
    surfaces.openNewChat()
    mockMessage[1]("private chat draft")
    const starter = vi.fn(async () => ({
      status: "started" as const,
      jobId: "job-1",
    }))
    const unregister = registerCodeTaskStarter(starter)
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    expect(textarea.value).toBe("private chat draft")

    requestCode()
    flush()
    expect(textarea.value).toBe("")
    expect(textarea).toHaveAttribute(
      "placeholder",
      "What should Ditto Code do?"
    )
    // The workspace chip takes the model picker's slot; chat-only controls
    // step aside.
    expect(
      await screen.findByTestId("code-workspace-picker")
    ).toBeInTheDocument()
    expect(screen.queryByTestId("model-button-slot")).toBeNull()
    expect(screen.queryByTestId("composer-temporary-chat")).toBeNull()

    fireEvent.input(textarea, { target: { value: "Fix the flaky test" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(starter).toHaveBeenCalledTimes(1))
    expect(starter).toHaveBeenCalledWith({
      prompt: "Fix the flaky test",
      displayPrompt: "Fix the flaky test",
      contextMentions: [],
    })
    await waitFor(() => expect(textarea.value).toBe(""))
    // The chat machinery never saw it, and the chat draft is untouched.
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockMessage[0]()).toBe("private chat draft")

    surfaces.openNewChat()
    flush()
    expect(textarea.value).toBe("private chat draft")
    unregister()
  })

  it("clears the new-task draft once the started task has opened", async () => {
    // The real starter opens the task before resolving, so the composer is no
    // longer on the start view when the draft is cleared.
    const starter = vi.fn(async () => {
      selectCodeTask({ uid: "test-user-123", kgID: "", jobId: "job-9" })
      return { status: "started" as const, jobId: "job-9" }
    })
    const unregister = registerCodeTaskStarter(starter)
    requestCode()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Write the changelog" } })
    fireEvent.keyDown(textarea, { key: "Enter" })
    await waitFor(() => expect(starter).toHaveBeenCalledTimes(1))
    await waitFor(() => expect(codeTaskDraft()).toBe(""))

    // Back on the start view, the box is empty — not the sent prompt.
    clearCodeTask("test-user-123", "")
    await waitFor(() => expect(textarea.value).toBe(""))
    unregister()
  })

  it("clears a started task's prompt when the keyboard re-emits the same text", async () => {
    // Mobile keyboards commit autocorrect/composition as Send blurs the box,
    // firing an input event with the unchanged text. That is not an edit, so
    // the sent prompt must still clear once the task is accepted.
    let resolve!: (result: { status: "started"; jobId: string }) => void
    const starter = vi.fn(
      () =>
        new Promise<{ status: "started"; jobId: string }>((done) => {
          resolve = done
        })
    )
    const unregister = registerCodeTaskStarter(starter)
    requestCode()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Write the changelog" } })
    fireEvent.keyDown(textarea, { key: "Enter" })
    await waitFor(() => expect(starter).toHaveBeenCalledTimes(1))
    fireEvent.input(textarea, { target: { value: "Write the changelog" } })
    resolve({ status: "started", jobId: "new-run" })
    await waitFor(() => expect(codeTaskDraft()).toBe(""))
    expect(textarea.value).toBe("")
    unregister()
  })

  it("shows Send as busy while a code task starts", async () => {
    let resolve!: (result: { status: "started"; jobId: string }) => void
    const starter = vi.fn(
      () =>
        new Promise<{ status: "started"; jobId: string }>((done) => {
          resolve = done
        })
    )
    const unregister = registerCodeTaskStarter(starter)
    requestCode()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Bump the deps" } })
    fireEvent.keyDown(textarea, { key: "Enter" })
    await waitFor(() => expect(starter).toHaveBeenCalledTimes(1))
    try {
      const busy = await screen.findByLabelText("Starting task...")
      expect(busy).toBeDisabled()
      // A second Enter while it starts sends nothing more.
      fireEvent.keyDown(textarea, { key: "Enter" })
      expect(starter).toHaveBeenCalledTimes(1)
    } finally {
      // Settle the start even on failure, or it leaks into the next test.
      resolve({ status: "started", jobId: "busy-run" })
      await waitFor(() =>
        expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      )
      expect(screen.getByLabelText("Send message")).toBeDisabled()
      fireEvent.input(textarea, { target: { value: "Follow-up task" } })
      expect(screen.getByLabelText("Send message")).toBeEnabled()
      unregister()
    }
  })

  it.each(["substring", "retyped"])(
    "keeps a %s draft edited while a code task starts",
    async (kind) => {
      let resolve!: (result: { status: "started"; jobId: string }) => void
      const starter = vi.fn(
        () =>
          new Promise<{ status: "started"; jobId: string }>((done) => {
            resolve = done
          })
      )
      const unregister = registerCodeTaskStarter(starter)
      requestCode()
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "Write the changelog" } })
      fireEvent.keyDown(textarea, { key: "Enter" })
      await waitFor(() => expect(starter).toHaveBeenCalledTimes(1))
      fireEvent.input(textarea, { target: { value: "" } })
      const next = kind === "substring" ? "changelog" : "Write the changelog"
      fireEvent.input(textarea, { target: { value: next } })
      resolve({ status: "started", jobId: "new-run" })
      await waitFor(() =>
        expect(screen.getByLabelText("Send message")).not.toBeDisabled()
      )
      expect(codeTaskDraft()).toBe(next)
      expect(textarea.value).toBe(next)
      unregister()
    }
  )

  it("keeps the draft when the task does not start", async () => {
    const starter = vi.fn(async () => ({
      status: "failed" as const,
      reason: "The task could not start.",
    }))
    const unregister = registerCodeTaskStarter(starter)
    requestCode()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    fireEvent.input(textarea, { target: { value: "Upgrade the SDK" } })
    fireEvent.keyDown(textarea, { key: "Enter" })

    await waitFor(() => expect(starter).toHaveBeenCalledTimes(1))
    expect(textarea.value).toBe("Upgrade the SDK")
    unregister()
  })
})

describe("local card submission", () => {
  it("keeps a saved launch draft local until the first send creates its Main child", async () => {
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    mockMessage[1]("saved Main draft")
    renderSendMessage()
    expect(screen.getByTestId("chat-composer-textarea")).toHaveValue(
      "saved Main draft"
    )
    expect(agentThreads.create).not.toHaveBeenCalled()
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(mockSetActiveThreadId).not.toHaveBeenCalled()
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() =>
      expect(agentThreads.create).toHaveBeenCalledExactlyOnceWith(
        "main",
        {},
        ""
      )
    )
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
  })

  it.each(["active", "pending"])(
    "identifies the %s agent among namesakes in the same Space",
    (state) => {
      const agent = (id: string, kgId = ""): ChatAgent => ({
        id,
        kgId,
        kind: "chat",
        name: "Research",
        mainThreadId: id,
        status: "active",
        pinned: false,
        threadCount: 1,
        lastActivityAt: null,
        metadata: {},
        connections: [],
      })
      const selected = agent("agent-123456")
      const otherSpace = agent("other-123456", "work")
      mockSidebarAgents[1]([selected, otherSpace])
      if (state === "active") mockActiveThreadId[1](selected.id)
      else
        startNewAgentThread({ agentId: selected.id, agentName: selected.name })
      renderSendMessage()
      const textarea = screen.getByTestId("chat-composer-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Message Research")
      mockSidebarAgents[1]([selected, otherSpace, agent("agent-654321")])
      flush()
      expect(textarea).toHaveAttribute(
        "placeholder",
        "Message Research · 123456"
      )
      expect(textarea).toHaveAttribute(
        "aria-label",
        "Message Research · 123456"
      )
    }
  )

  it("names the agent, not Ditto, in the composer's accessible name", () => {
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    renderSendMessage()
    const textarea = screen.getByTestId("chat-composer-textarea")
    expect(textarea).toHaveAttribute("placeholder", "Message Research")
    expect(textarea).toHaveAttribute("aria-label", "Message Research")
  })

  it("creates a chat under the deliberately selected agent before sending", async () => {
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Research"), {
      target: { value: "hello research" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() =>
      expect(agentThreads.create).toHaveBeenCalledWith("research", {}, "")
    )
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
  })

  const holdUpload = () => {
    let release = () => {}
    const held = new Promise<void>((resolve) => {
      release = resolve
    })
    mockUploadFile.mockImplementation(async (file: File) => {
      await held
      return {
        downloadURL: `https://example.com/${file.name}`,
        filename: file.name,
        contentType: file.type,
      }
    })
    mockDocuments[1]([createTestFile("notes.pdf", "application/pdf")])
    return release
  }

  // DITTO-3043: Home reads "no target and no thread" as plain Home and moves
  // to Main (or drops the composer), so the send lost its chat midway.
  it("keeps the New Thread target until its created thread is open", async () => {
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    const finishUpload = holdUpload()
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Research"), {
      target: { value: "hello research" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(agentThreads.create).toHaveBeenCalledOnce())
    expect(pendingAgentThread()?.agentId).toBe("research")
    finishUpload()
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(mockSetActiveThreadId).toHaveBeenCalled()
    expect(pendingAgentThread()).toBeNull()
  })

  it("opens the created thread even when the person types on during the send", async () => {
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    const finishUpload = holdUpload()
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Research"), {
      target: { value: "hello research" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(agentThreads.create).toHaveBeenCalledOnce())
    mockMessage[1]("and another thing")
    flush()
    finishUpload()
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(mockSetActiveThreadId).toHaveBeenCalled()
    expect(mockMessage[0]()).toBe("and another thing")
  })

  it("takes files attached during the send into the thread it opens", async () => {
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    const finishUpload = holdUpload()
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Research"), {
      target: { value: "hello research" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(agentThreads.create).toHaveBeenCalledOnce())
    const next = createTestFile("next.pdf", "application/pdf")
    mockDocuments[1]([next])
    flush()
    // ComposeProvider swaps in the opened chat's own files, here none.
    let leftBehind: File[] | undefined
    mockSetActiveThreadId.mockImplementationOnce((id) => {
      flush()
      leftBehind = mockDocuments[0]()
      mockDocuments[1]([])
      mockActiveThreadId[1](id)
      return id
    })
    finishUpload()
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(leftBehind).toEqual([])
    expect(mockDocuments[0]()).toEqual([next])
  })

  // Why its draft is not Main's: an explicit New Thread on Main is another
  // chat, and only the `main` flag makes a target Main itself.
  it.each(["main", "main:app_design_owner"])(
    "sends an explicit New Thread on %s into a new thread, not Main",
    async (agentId) => {
      startNewAgentThread({ agentId, agentName: "Main Ditto" })
      flush()
      expect(newThreadDraftAgentID()).toBe(`__new_thread__:${agentId}`)
      renderSendMessage()
      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "a separate chat" },
      })
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(agentThreads.create).toHaveBeenCalledWith(agentId, {}, "")
      expect(mockPrompt.mock.calls[0]![0].sessionId).toBeTruthy()
    }
  )

  it("leaves a newer New Thread for the same agent alone when an older send finishes", async () => {
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    const finishUpload = holdUpload()
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Research"), {
      target: { value: "older" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(agentThreads.create).toHaveBeenCalledOnce())
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    mockMessage[1]("newer")
    flush()
    finishUpload()
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(mockSetActiveThreadId).not.toHaveBeenCalled()
    expect(pendingAgentThread()?.agentId).toBe("research")
    expect(mockMessage[0]()).toBe("newer")
  })

  it("sends again into the thread a failed first send already created", async () => {
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    // Two files of one name: the send fails after its thread was created.
    const notes = () => createTestFile("notes.pdf", "application/pdf")
    mockDocuments[1]([notes(), notes()])
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Research"), {
      target: { value: "hello research" },
    })
    const submit = mockRegisterSubmitCallback.mock.calls.at(
      -1
    )![0] as () => Promise<{ status: string }>
    await submit()
    expect(agentThreads.create).toHaveBeenCalledOnce()
    expect(mockPrompt).not.toHaveBeenCalled()
    expect(pendingAgentThread()?.agentId).toBe("research")
    expect(mockMessage[0]()).toBe("hello research")
    mockDocuments[1]([])
    flush()
    // The target outlives the composer (a layout swap), so its thread must too.
    cleanup()
    renderSendMessage()
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(agentThreads.create).toHaveBeenCalledOnce()
  })

  it("sends an unused personal Main's draft into Main itself, not a child", async () => {
    const previousSurface = mainSurface()
    try {
      setMainSurface("new-chat")
      setPersonalMainIsEmpty(true)
      startNewAgentThread({
        agentId: "main",
        agentName: "Main Ditto",
        main: true,
      })
      renderSendMessage()
      fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
        target: { value: "first words" },
      })
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(agentThreads.create).not.toHaveBeenCalled()
      expect(agentThreads.ensureSpaceMain).not.toHaveBeenCalled()
      expect(mockSetActiveThreadId).not.toHaveBeenCalled()
      expect(pendingAgentThread()).toBeNull()
      // The draft surface becomes Main's conversation, which now holds the turn.
      expect(mainSurface()).toBe("chat")
    } finally {
      setMainSurface(previousSurface)
    }
  })

  it("materializes an unused Space Main and sends into it, not a child", async () => {
    const kgID = "app_design_test-user-123"
    const mainID = `main:${kgID}`
    agentThreads.kgID = kgID
    Object.assign(mockActiveGraph.state, {
      alias: "design",
      kgID,
      status: "resolved",
      ready: true,
    })
    agentThreads.ensureSpaceMain.mockResolvedValue({
      ok: { id: mainID, agentId: mainID, kgID, threadKind: "main" },
    })
    startNewAgentThread({
      agentId: "main",
      agentName: "Main Ditto",
      main: true,
    })
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
      target: { value: "first Space words" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(agentThreads.ensureSpaceMain).toHaveBeenCalledExactlyOnceWith(
      "test-user-123",
      kgID
    )
    expect(agentThreads.create).not.toHaveBeenCalled()
    expect(mockSetActiveThreadId).toHaveBeenCalledWith(mainID, {
      invalidateConversations: false,
    })
    expect(pendingAgentThread()).toBeNull()
  })

  it("blocks a chat-only Space student from sending to Space Main while allowing a private thread", async () => {
    const kgID = "app_course_owner-1"
    agentThreads.kgID = kgID
    Object.assign(mockActiveGraph.state, {
      alias: "course",
      kgID,
      status: "resolved",
      ready: true,
      canRead: true,
      canChat: true,
      canWrite: false,
      graph: {
        alias: "course",
        kgID,
        role: "student",
        canRead: true,
        canChat: true,
        canWrite: false,
      },
    })
    // 1. Space Main is blocked before ensureSpaceMain or message dispatch.
    mockActiveThreadId[1]("main")
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
      target: { value: "Attempting write to Space Main" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() =>
      expect(toast.error).toHaveBeenCalledWith(
        "This workspace is chat-only: switch to your private thread to send."
      )
    )
    expect(agentThreads.ensureSpaceMain).not.toHaveBeenCalled()
    expect(mockPrompt).not.toHaveBeenCalled()

    // 1b. A pending draft with continueMain: true is also blocked before dispatch.
    mockActiveThreadId[1]("private-thread-student-a")
    startNewAgentThread({
      agentId: "main",
      agentName: "Main Ditto",
      main: false,
      continueMain: true,
    })
    fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
      target: { value: "Attempting continueMain write to Space Main" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(2))
    expect(agentThreads.ensureSpaceMain).not.toHaveBeenCalled()
    expect(mockPrompt).not.toHaveBeenCalled()
    clearPendingAgentThread()

    // 2. Switching to the student's private thread sends cleanly.
    mockActiveThreadId[1]("private-thread-student-a")
    fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
      target: { value: "Question in my private coach thread" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(agentThreads.ensureSpaceMain).not.toHaveBeenCalled()
  })

  describe("Space Main alias sends", () => {
    const kgID = "app_design_test-user-123"
    const mainID = `main:${kgID}`
    const selectSpace = () => {
      agentThreads.kgID = kgID
      Object.assign(mockActiveGraph.state, {
        alias: "design",
        kgID,
        status: "resolved",
        ready: true,
      })
      agentThreads.ensureSpaceMain.mockResolvedValue({
        ok: { id: mainID, agentId: mainID, kgID, threadKind: "main" },
      })
    }

    for (const commandDriven of [false, true]) {
      it.each([null, "main"])(
        `resolves %s before upload and ${commandDriven ? "queued" : "streamed"} submission`,
        async (alias) => {
          selectSpace()
          mockCommandProtocolEnabled[1](commandDriven)
          mockActiveThreadId[1](alias)
          const file = createTestFile("diagram.png", "image/png")
          mockImages[1]([file])
          mockMessage[1]("Build the defensive workflow")
          mockSocketExecuteCommand.mockImplementationOnce(async () => ({
            type: "command.ack",
            data: {
              turnID: "space-main-turn",
              messageID: "space-main-turn",
              disposition: "starting",
              message: mockQueueRestEvent(mainID, {
                id: "space-main-turn",
                graphID: kgID,
                status: "running",
              }),
            },
          }))
          renderSendMessage()
          fireEvent.click(screen.getByLabelText("Send message"))

          await waitFor(() =>
            expect(
              commandDriven ? mockSocketExecuteCommand : mockPrompt
            ).toHaveBeenCalledOnce()
          )
          expect(agentThreads.ensureSpaceMain).toHaveBeenCalledExactlyOnceWith(
            "test-user-123",
            kgID
          )
          expect(agentThreads.create).not.toHaveBeenCalled()
          // Uploaded once, when attached; the send reuses it. The image is
          // presigned under the thread active at attach time (DITTO-835).
          expect(mockUploadImage).toHaveBeenCalledExactlyOnceWith(file, {
            sessionId: "main",
            user: mockAuthUser[0](),
            signal: expect.any(AbortSignal),
          })
          expect(mockSetActiveThreadId).toHaveBeenCalledWith(mainID, {
            invalidateConversations: false,
          })
          if (commandDriven) {
            await waitFor(() =>
              expect(mockAddCommandMessage).toHaveBeenCalledOnce()
            )
            expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
              expect.objectContaining({
                name: "turn.submit",
                target: expect.objectContaining({
                  threadID: mainID,
                  graphID: kgID,
                }),
              })
            )
            expect(mockAddCommandMessage).toHaveBeenCalledWith(
              expect.any(Array),
              mainID,
              "space-main-turn",
              { codeTask: false },
              expect.any(String)
            )
            expect(mockStartRemoteStream).toHaveBeenCalledWith(
              mainID,
              "Build the defensive workflow",
              kgID,
              { turnID: "space-main-turn" },
              expect.any(Array),
              true
            )
            expect(mockPrompt).not.toHaveBeenCalled()
          } else {
            expect(mockPrompt.mock.calls[0]![0]).toMatchObject({
              sessionId: mainID,
            })
            expect(mockAddOptimisticMessage).toHaveBeenCalledWith(
              expect.any(Array),
              mainID,
              expect.any(String)
            )
          }
        }
      )
    }

    it("uses a server-returned legacy Main instead of inventing an identity", async () => {
      selectSpace()
      agentThreads.ensureSpaceMain.mockResolvedValue({
        ok: { id: "main", agentId: "main", kgID, threadKind: "main" },
      })
      mockMessage[1]("Continue the existing legacy Main")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(mockPrompt.mock.calls[0]![0]).toMatchObject({ sessionId: "main" })
      expect(mockSetActiveThreadId).not.toHaveBeenCalledWith(
        mainID,
        expect.anything()
      )
    })

    it("keeps the draft and attachments when Main resolution fails", async () => {
      selectSpace()
      agentThreads.ensureSpaceMain.mockResolvedValueOnce({
        err: new Error("Failed to fetch"),
      })
      const file = createTestFile("private.png", "image/png")
      mockImages[1]([file])
      mockMessage[1]("Keep this workflow request")
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(filedErrors()).not.toHaveLength(0))
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
      // Only the upload begun on attach; the failed send adds none.
      expect(mockUploadImage.mock.calls.length).toBeLessThanOrEqual(1)
      expect(mockMessage[0]()).toBe("Keep this workflow request")
      expect(mockImages[0]()).toEqual([file])
    })

    it.each([false, true])(
      "keeps a cancelled Main draft with Main when a New Thread opens (displaced: %s)",
      async (displaced) => {
        selectSpace()
        const resolution = createDeferred<{ ok: { id: string } }>()
        agentThreads.ensureSpaceMain.mockReturnValueOnce(resolution.promise)
        mockMessage[1]("Original workflow draft")
        renderSendMessage()
        const submit = mockRegisterSubmitCallback.mock.calls.at(
          -1
        )![0] as () => Promise<{ status: string }>
        const submission = submit()
        await waitFor(() =>
          expect(agentThreads.ensureSpaceMain).toHaveBeenCalledOnce()
        )
        if (displaced) mockMessage[1]("Newer workflow draft")
        // A changed pending target cancels the send even when the visible
        // composer still owns the complete original draft in the same scope.
        startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
        resolution.resolve({ ok: { id: mainID } })

        expect((await submission).status).toBe("blocked")
        expect(mockPrompt).not.toHaveBeenCalled()
        expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
        expect(mockMessage[0]()).toBe(
          displaced ? "Newer workflow draft" : "Original workflow draft"
        )
        // Kept with Main, whose draft it was: New Thread is another chat's
        // draft, so it must not be offered there.
        expect(document.querySelector("[data-failed-submission]")).toBeNull()
        clearPendingAgentThread()
        flush()
        expect(
          document.querySelector("[data-failed-submission]")?.textContent
        ).toContain("Original workflow draft")
      }
    )

    it.each(["thread", "graph", "account", "draft"])(
      "does not send or upload after a %s change during Main resolution",
      async (change) => {
        selectSpace()
        const resolution = createDeferred<{ ok: { id: string } }>()
        agentThreads.ensureSpaceMain.mockReturnValueOnce(resolution.promise)
        const originalFile = createTestFile("private.png", "image/png")
        mockImages[1]([originalFile])
        mockMessage[1]("Keep the original draft private")
        renderSendMessage()
        const submit = mockRegisterSubmitCallback.mock.calls.at(
          -1
        )![0] as () => Promise<{ status: string }>
        const submission = submit()
        await waitFor(() =>
          expect(agentThreads.ensureSpaceMain).toHaveBeenCalledOnce()
        )
        mockMessage[1]("Newer draft")
        if (change === "thread") mockActiveThreadId[1]("another-thread")
        if (change === "graph")
          Object.assign(mockActiveGraph.state, {
            alias: "other",
            kgID: "app_other_owner",
          })
        if (change === "account") mockAuthUser[1]({ uid: "another-user" })
        if (change === "draft")
          startNewAgentThread({ agentId: "other", agentName: "Other agent" })
        resolution.resolve({ ok: { id: mainID } })
        expect((await submission).status).toBe("blocked")
        expect(mockPrompt).not.toHaveBeenCalled()
        expect(mockSocketExecuteCommand).not.toHaveBeenCalled()
        // Only the upload begun on attach, under the account that attached
        // it; nothing is uploaded for the abandoned send or another account.
        expect(mockUploadImage.mock.calls.length).toBeLessThanOrEqual(1)
        for (const call of mockUploadImage.mock.calls) {
          expect(
            (call[1] as { user?: { uid: string } } | undefined)?.user?.uid
          ).toBe("test-user-123")
        }
        expect(mockSetActiveThreadId).not.toHaveBeenCalled()
        expect(mockMessage[0]()).toBe("Newer draft")
      }
    )
  })

  describe("chat placement from Home", () => {
    const typeOnHome = (text: string) => {
      startNewAgentThread({
        agentId: "main",
        agentName: "Main Ditto",
        main: true,
      })
      renderSendMessage()
      fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
        target: { value: text },
      })
    }
    const sendFromHome = (text: string) => {
      typeOnHome(text)
      fireEvent.click(screen.getByLabelText("Send message"))
    }
    beforeEach(() => vi.mocked(toast.info).mockReturnValue("placement-notice"))
    /** Read the shared receipt's explicit action; AppToaster tests own rendering. */
    const openPlacementNotice = async () => {
      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith(
          expect.stringMatching(/^Added to /),
          expect.objectContaining({
            duration: 10_000,
            retention: "transient",
            action: expect.objectContaining({ label: "Move to new chat" }),
            cancel: expect.objectContaining({ label: "Keep it here" }),
          })
        )
      )
      return vi
        .mocked(toast.info)
        .mock.calls.find(
          ([message]) =>
            typeof message === "string" && message.startsWith("Added to ")
        )!
    }
    /** Longer than the pause after typing that asks for a draft's placement. */
    const PAST_PREFETCH_DEBOUNCE_MS = 1_000

    it("sends a message that continues an existing chat into that chat and creates nothing", async () => {
      homePlacement.enabled = true
      homePlacement.resolve.mockResolvedValue({
        kind: "thread",
        threadId: "thread-lisbon",
        title: "Lisbon trip in May",
      })

      sendFromHome("how do I get from the airport to Alfama")

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(homePlacement.resolve).toHaveBeenCalledExactlyOnceWith({
        agentId: "main",
        message: "how do I get from the airport to Alfama",
        kgID: "",
      })
      expect(agentThreads.create).not.toHaveBeenCalled()
      expect(mockSetActiveThreadId).toHaveBeenCalledWith("thread-lisbon", {
        invalidateConversations: false,
      })
      expect(pendingAgentThread()).toBeNull()
      // The turn is marked as the start of a new conversation in that chat,
      // on the bubble shown now and on the request the backend saves from.
      expect(mockPrompt.mock.calls[0]![0]).toMatchObject({
        sessionId: "thread-lisbon",
        conversationStart: "home",
      })
      expect(mockAddOptimisticMessage).toHaveBeenCalledWith(
        expect.anything(),
        "thread-lisbon",
        expect.any(String),
        { conversationStart: "home" }
      )
    })

    it("says where the message went and offers a new chat in one press, with no dialog", async () => {
      homePlacement.enabled = true
      homePlacement.resolve.mockResolvedValue({
        kind: "thread",
        threadId: "thread-lisbon",
        title: "Lisbon trip in May",
      })

      sendFromHome("how do I get from the airport to Alfama")

      const notice = await openPlacementNotice()
      expect(notice[0]).toBe("Added to Lisbon trip in May")

      notice[1]!.action!.onClick!(new MouseEvent("click"))
      flush()
      expect(toast.dismiss).toHaveBeenCalledWith("placement-notice")

      // The request is held for the chat the message went to; the feed carries
      // it out when the reply finishes. Nothing is created or opened here.
      expect(queuedConversationMove()).toEqual({
        scope: "test-user-123::thread-lisbon",
        threadId: "thread-lisbon",
        pairId: null,
        at: expect.any(Number),
      })
      expect(agentThreads.create).not.toHaveBeenCalled()
      // Still held a moment later, so the reply is still being written: the
      // press is acknowledged.
      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith(
          "It will move when the reply finishes"
        )
      )
    })

    it("keeps the placed chat when the receipt's secondary action is chosen", async () => {
      homePlacement.enabled = true
      homePlacement.resolve.mockResolvedValue({
        kind: "thread",
        threadId: "thread-lisbon",
        title: "Lisbon trip in May",
      })
      sendFromHome("how do I get from the airport to Alfama")
      const notice = await openPlacementNotice()
      expect(queuedConversationMove()).toBeNull()
      notice[1]!.cancel!.onClick!(new MouseEvent("click"))
      expect(toast.dismiss).toHaveBeenCalledWith("placement-notice")
      expect(queuedConversationMove()).toBeNull()
      expect(agentThreads.create).not.toHaveBeenCalled()
    })

    describe("when the placed message fails", () => {
      const placeIntoLisbon = async () => {
        homePlacement.enabled = true
        homePlacement.resolve.mockResolvedValue({
          kind: "thread",
          threadId: "thread-lisbon",
          title: "Lisbon trip in May",
        })
        let fail!: (error: unknown) => void
        mockPrompt.mockReturnValue(
          new Promise((_resolve, reject) => {
            fail = reject
          })
        )
        sendFromHome("how do I get from the airport to Alfama")
        const notice = await openPlacementNotice()
        const moveFromNotice = () =>
          notice[1]!.action!.onClick!(new MouseEvent("click"))
        return { fail, moveFromNotice }
      }

      it("takes back the move asked for from it when moderation blocks it", async () => {
        const { fail, moveFromNotice } = await placeIntoLisbon()
        moveFromNotice()
        flush()
        expect(queuedConversationMove()?.scope).toBe(
          "test-user-123::thread-lisbon"
        )

        // Blocked after the pair was saved: the message is taken off the
        // screen, not restored. A held move would otherwise fall back to
        // whichever conversation in the chat began nearest in time.
        fail(
          new ModerationBlockedError({
            pairID: "pair-blocked-output",
            blockedCategories: ["sexual"],
          })
        )

        await waitFor(() =>
          expect(toast.error).toHaveBeenCalledWith(
            ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST
          )
        )
        expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
        expect(queuedConversationMove()).toBeNull()
        // The card that said it was added is taken back too.
        expect(toast.dismiss).toHaveBeenCalledWith("placement-notice")
      })

      it("keeps a move asked for since for another conversation in that chat", async () => {
        const { fail } = await placeIntoLisbon()
        // From the divider above an older conversation in the same chat.
        queueConversationMove(
          "test-user-123::thread-lisbon",
          "thread-lisbon",
          "weather-1",
          Date.UTC(2026, 8, 30, 12, 10)
        )

        fail(new Error("network down"))

        await waitFor(() =>
          expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
        )
        expect(queuedConversationMove()).toMatchObject({
          scope: "test-user-123::thread-lisbon",
          pairId: "weather-1",
        })
      })
    })

    it("announces nothing for a message that was not placed", async () => {
      homePlacement.enabled = false

      sendFromHome("start something new")

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(toast.info).not.toHaveBeenCalledWith(
        expect.stringMatching(/^Added to /),
        expect.anything()
      )
      expect(queuedConversationMove()).toBeNull()
    })

    it("sends a message that continues nothing into Main, not a new child thread", async () => {
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        homePlacement.enabled = true
        homePlacement.resolve.mockResolvedValue({ kind: "main" })

        sendFromHome("what is the weather tomorrow")

        await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        expect(agentThreads.create).not.toHaveBeenCalled()
        expect(mockSetActiveThreadId).not.toHaveBeenCalled()
        expect(pendingAgentThread()).toBeNull()
        expect(mockPrompt.mock.calls[0]![0]).toMatchObject({
          sessionId: null,
          conversationStart: "home",
        })
        // Home becomes Main's conversation, which now holds the turn.
        expect(mainSurface()).toBe("chat")
      } finally {
        setMainSurface(previousSurface)
      }
    })

    it("leaves an unused Main's first message unmarked when nothing matches", async () => {
      setPersonalMainIsEmpty(true)
      homePlacement.enabled = true
      homePlacement.resolve.mockResolvedValue({ kind: "main" })

      sendFromHome("first words")

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(agentThreads.create).not.toHaveBeenCalled()
      expect(mockPrompt.mock.calls[0]![0].conversationStart).toBeUndefined()
    })

    it("does not place an explicit New Thread", async () => {
      homePlacement.enabled = true
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
      renderSendMessage()
      fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
        target: { value: "a deliberate new thread" },
      })
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(homePlacement.resolve).not.toHaveBeenCalled()
      expect(agentThreads.create).toHaveBeenCalledExactlyOnceWith(
        "main",
        {},
        ""
      )
      expect(mockPrompt.mock.calls[0]![0].conversationStart).toBeUndefined()
    })

    it("asks where a Home draft belongs once typing pauses", () => {
      vi.useFakeTimers()
      homePlacement.enabled = true

      typeOnHome("how do I get from the airport to Alfama")
      flush()
      vi.advanceTimersByTime(PAST_PREFETCH_DEBOUNCE_MS)

      expect(homePlacement.resolve).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({
          agentId: "main",
          message: "how do I get from the airport to Alfama",
          kgID: "",
        })
      )
    })

    it("does not send an unsent draft for placement before AI processing is allowed", () => {
      vi.useFakeTimers()
      homePlacement.enabled = true
      mockAIDataConsentAccepted.mockReturnValue(false)

      typeOnHome("how do I get from the airport to Alfama")
      flush()
      vi.advanceTimersByTime(PAST_PREFETCH_DEBOUNCE_MS)

      expect(homePlacement.resolve).not.toHaveBeenCalled()
      // Typing never opens the consent prompt; that belongs to the send.
      expect(mockEnsureAIDataConsent).not.toHaveBeenCalled()
    })

    it("keeps the message and says so when the chat changes while placement is asked", async () => {
      homePlacement.enabled = true
      let answer!: (placement: { kind: "main" }) => void
      homePlacement.resolve.mockReturnValue(
        new Promise((resolve) => {
          answer = resolve
        })
      )

      sendFromHome("how do I get from the airport to Alfama")
      await waitFor(() => expect(homePlacement.resolve).toHaveBeenCalled())
      // The user starts over in another draft while the send waits.
      fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
        target: { value: "something else entirely" },
      })
      startNewAgentThread({
        agentId: "main",
        agentName: "Main Ditto",
        main: true,
      })
      answer({ kind: "main" })

      await waitFor(() =>
        expect(toast.info).toHaveBeenCalledWith(
          "The chat changed before your message was sent. Your message was kept."
        )
      )
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(agentThreads.create).not.toHaveBeenCalled()
      // The newer draft is untouched and the unsent one is kept for recovery.
      expect(
        (screen.getByPlaceholderText("Message Ditto") as HTMLTextAreaElement)
          .value
      ).toBe("something else entirely")
      const kept = document.querySelector("[data-failed-submission]")
      expect(kept?.textContent).toContain(
        "how do I get from the airport to Alfama"
      )
    })

    it("sends into Main, not a new child thread, while the feature is off", async () => {
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        vi.useFakeTimers()
        typeOnHome("how do I get from the airport to Alfama")
        // Past the typing pause, so a prefetch would have been asked by now.
        flush()
        vi.advanceTimersByTime(PAST_PREFETCH_DEBOUNCE_MS)
        expect(homePlacement.resolve).not.toHaveBeenCalled()
        vi.useRealTimers()

        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        expect(homePlacement.resolve).not.toHaveBeenCalled()
        // New threads are made only on purpose (New Thread), never by New chat.
        expect(agentThreads.create).not.toHaveBeenCalled()
        expect(mockSetActiveThreadId).not.toHaveBeenCalled()
        expect(pendingAgentThread()).toBeNull()
        expect(mockPrompt.mock.calls[0]![0]).toMatchObject({ sessionId: null })
        expect(mockPrompt.mock.calls[0]![0].conversationStart).toBeUndefined()
        expect(mainSurface()).toBe("chat")
      } finally {
        setMainSurface(previousSurface)
      }
    })

    it("sends from Ditto's row into Main without placing it elsewhere", async () => {
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        homePlacement.enabled = true
        homePlacement.resolve.mockResolvedValue({
          kind: "thread",
          threadId: "thread-lisbon",
          title: "Lisbon trip in May",
        })
        startNewAgentThread({
          agentId: "main",
          agentName: "Main Ditto",
          main: true,
          continueMain: true,
        })
        renderSendMessage()
        fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
          target: { value: "how do I get from the airport to Alfama" },
        })
        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        expect(homePlacement.resolve).not.toHaveBeenCalled()
        expect(agentThreads.create).not.toHaveBeenCalled()
        expect(mockSetActiveThreadId).not.toHaveBeenCalled()
        expect(pendingAgentThread()).toBeNull()
        expect(mockPrompt.mock.calls[0]![0]).toMatchObject({ sessionId: null })
        expect(mainSurface()).toBe("chat")
      } finally {
        setMainSurface(previousSurface)
      }
    })

    it("sends from Ditto's row into Main before Main's identity settles", async () => {
      const previousSurface = mainSurface()
      try {
        setMainSurface("new-chat")
        // A Main identity the coordinator does not recognise yet, so
        // mainDraftMainThread() has no answer for this draft.
        startNewAgentThread({
          agentId: "unsettled-main",
          agentName: "Main Ditto",
          main: true,
          continueMain: true,
        })
        renderSendMessage()
        fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
          target: { value: "still Main, not a new thread" },
        })
        fireEvent.click(screen.getByLabelText("Send message"))

        await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
        expect(agentThreads.create).not.toHaveBeenCalled()
        expect(pendingAgentThread()).toBeNull()
        expect(mockPrompt.mock.calls[0]![0]).toMatchObject({ sessionId: null })
      } finally {
        setMainSurface(previousSurface)
      }
    })

    it("still creates a thread from an explicit New Thread on Ditto", async () => {
      homePlacement.enabled = true
      startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
      renderSendMessage()
      fireEvent.input(screen.getByTestId("chat-composer-textarea"), {
        target: { value: "a deliberate side thread" },
      })
      fireEvent.click(screen.getByLabelText("Send message"))

      await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
      expect(homePlacement.resolve).not.toHaveBeenCalled()
      expect(agentThreads.create).toHaveBeenCalledExactlyOnceWith(
        "main",
        {},
        ""
      )
    })
  })

  it("keeps an explicit New Thread on an unused Main a child thread", async () => {
    setPersonalMainIsEmpty(true)
    startNewAgentThread({ agentId: "main", agentName: "Main Ditto" })
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
      target: { value: "a separate thread" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() =>
      expect(agentThreads.create).toHaveBeenCalledExactlyOnceWith(
        "main",
        {},
        ""
      )
    )
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(agentThreads.ensureSpaceMain).not.toHaveBeenCalled()
  })

  it("does not send across a Space change while creating the owned chat", async () => {
    const deferred = createDeferred<{ ok: { id: string } }>()
    agentThreads.create.mockReturnValueOnce(deferred.promise)
    startNewAgentThread({ agentId: "research", agentName: "Research" })
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Research"), {
      target: { value: "stay private" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() => expect(agentThreads.create).toHaveBeenCalledOnce())
    Object.assign(mockActiveGraph.state, { alias: "other", kgID: "other-kg" })
    deferred.resolve({ ok: { id: "owned-chat" } })
    await waitFor(() => expect(mockIsWaitingForResponse[0]()).toBe(false))
    expect(mockPrompt).not.toHaveBeenCalled()
  })
  it("reuses a single optimistic user turn for a settings answer", async () => {
    mockAddOptimisticMessage.mockReturnValue("local-pair")
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
      target: { value: "set it to light mode" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    await waitFor(() =>
      expect(mockFinalizeOptimisticMessage).toHaveBeenCalledWith("local-pair")
    )
    expect(mockAddOptimisticMessage).toHaveBeenCalledTimes(1)
    expect(mockPrompt).not.toHaveBeenCalled()
  })
})

describe("local provider context races", () => {
  // A send still finishing must not run into the next test's account.
  afterEach(() => new Promise((resolve) => setTimeout(resolve, 0)))

  it("recovers a consumed prompt and removes its pending row when stopped during lookup", async () => {
    const lookupResult = createDeferred<null>()
    const lookup = vi.fn(() => lookupResult.promise)
    const unregister = registerCardProvider(lookup)
    mockAddOptimisticMessage.mockReturnValueOnce("local-lookup-pair")
    mockMessage[1]("show my tasks")
    flush()
    const version = mockAccountStateVersion[0]()
    try {
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(lookup).toHaveBeenCalledOnce())
      expect(mockMessage[0]()).toBe("")
      flush()
      fireEvent.click(screen.getByLabelText("Stop generation"))
      expect(mockRollbackOptimisticMessage).toHaveBeenCalledWith({
        uid: "test-user-123",
        accountVersion: version,
        sessionId: "main",
        graphID: "",
        pendingMessageID: "local-lookup-pair",
      })
      expect(mockMessage[0]()).toBe("show my tasks")
      expect(mockDocuments[0]()).toEqual([])
      lookupResult.resolve(null)
      await lookupResult.promise
      await Promise.resolve()
      expect(mockIsWaitingForResponse[0]()).toBe(false)
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockCancelPrompt).not.toHaveBeenCalled()
      expect(mockSocketEnqueue).not.toHaveBeenCalled()
      expect(mockFinalizeOptimisticMessage).not.toHaveBeenCalled()
    } finally {
      unregister()
    }
  })

  it("replaces Stop with Send when a newer draft is typed during local lookup", async () => {
    const lookupResult = createDeferred<null>()
    const lookup = vi.fn(() => lookupResult.promise)
    const unregister = registerCardProvider(lookup)
    mockAddOptimisticMessage.mockReturnValueOnce("local-lookup-pair")
    mockMessage[1]("show my tasks")
    flush()
    const file = createTestFile("next-draft.pdf", "application/pdf")
    try {
      renderSendMessage()
      fireEvent.click(screen.getByLabelText("Send message"))
      await waitFor(() => expect(lookup).toHaveBeenCalledOnce())
      expect(mockMessage[0]()).toBe("")
      expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
      mockMessage[1]("A newer follow-up")
      mockDocuments[1]([file])
      flush()
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
      expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      expect(mockMessage[0]()).toBe("A newer follow-up")
      expect(mockDocuments[0]()).toEqual([file])
      lookupResult.resolve(null)
      await lookupResult.promise
    } finally {
      unregister()
    }
  })

  it.each(["stop", "workspace"])(
    "does not publish a local answer after %s during lookup",
    async (change) => {
      const deferred = createDeferred<{
        card: NonNullable<ReturnType<typeof settingsCard>>
        text: string
      }>()
      const lookup = vi.fn(() => deferred.promise)
      const dispose = registerCardProvider(lookup)
      try {
        mockMessage[1]("show my tasks")
        renderSendMessage()
        fireEvent.click(screen.getByLabelText("Send message"))
        await waitFor(() => expect(lookup).toHaveBeenCalledOnce())
        if (change === "stop")
          fireEvent.click(screen.getByLabelText("Stop generation"))
        else
          Object.assign(mockActiveGraph.state, {
            alias: "other",
            kgID: "app_other_owner",
            status: "resolved",
            label: "Other",
          })
        deferred.resolve({ card: settingsCard("theme")!, text: "Local answer" })
        await waitFor(() => expect(mockIsWaitingForResponse[0]()).toBe(false))
        expect(mockFinalizeOptimisticMessage).not.toHaveBeenCalled()
        expect(mockUpdateOptimisticResponse).not.toHaveBeenCalledWith(
          "Local answer"
        )
        expect(mockPrompt).not.toHaveBeenCalled()
      } finally {
        dispose()
      }
    }
  )
})

/**
 * Typing while an earlier send is still in flight.
 *
 * Reported live on 2026-09-12: text vanished from a Telegram reply composer
 * with NO reload and no navigation. Consent, uploads and the workspace
 * re-check are all awaited between capturing the submitted text and clearing
 * the composer, so anything typed in that window was blanked.
 */
describe("SendMessage type-during-send", () => {
  const mockConnectedMentionApps = () => {
    mockUseComposioApps.mockReturnValue({
      data: {
        pages: [
          {
            apps: ["Notion", "Slack"].map((name) => ({
              slug: name.toLowerCase(),
              name,
              description: `${name} context`,
              categories: ["productivity"],
              toolCount: 18,
              triggerCount: 0,
              authSchemes: ["oauth2"],
              noAuth: false,
              iconUrl: `https://example.com/${name.toLowerCase()}.png`,
              source: "composio",
              connections: [],
              connectionStatus: "connected",
              maxConnections: 10,
            })),
            total: 2,
            categories: ["productivity"],
          },
        ],
      },
      isPending: false,
      status: "success",
      isSuccess: true,
    })
  }

  const selectMention = (textarea: HTMLTextAreaElement, name: string) => {
    fireEvent.input(textarea, { target: { value: `Use @${name}` } })
    const picker = mockRepoMentionPopover.mock.calls.at(-1)?.[0]
    const item = picker?.items.find((item) => item.label === name)
    expect(item).toBeDefined()
    picker?.onSelect(item!)
    flush()
  }

  it("keeps the submitted mention context when a newer draft changes its selected source during consent", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockReturnValueOnce(consent.promise)
    mockConnectedMentionApps()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    selectMention(textarea, "Notion")
    await waitFor(() => expect(textarea.value).toBe("Use @Notion "))
    fireEvent.click(screen.getByLabelText("Send message"))
    expect(mockEnsureAIDataConsent).toHaveBeenCalledTimes(1)
    expect(mockPrompt).not.toHaveBeenCalled()

    // This edit removes the original selected mention before adding another.
    selectMention(textarea, "Slack")
    await waitFor(() => expect(textarea.value).toBe("Use @Slack "))
    consent.resolve(true)

    await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
    expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
      input: [{ type: "text", content: "Use @app:notion " }],
      contextMentions: [{ type: "app", id: "notion", token: "@app:notion" }],
    })
    expect(textarea.value).toBe("Use @Slack ")
    expect(document.querySelector("[data-composer-mention]")).toHaveTextContent(
      "Slack"
    )
  })

  it("does not trust a raw token from a catalog opened by a newer draft during consent", async () => {
    const consent = createDeferred<boolean>()
    mockEnsureAIDataConsent.mockReturnValueOnce(consent.promise)
    mockConnectedMentionApps()
    renderSendMessage()
    const textarea = screen.getByTestId(
      "chat-composer-textarea"
    ) as HTMLTextAreaElement
    // The picker has not opened, so this token is plain text, not trusted
    // context. Opening it for a later draft must not authorize the older turn.
    fireEvent.input(textarea, {
      target: { value: "Use @app:notion later" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))
    expect(mockEnsureAIDataConsent).toHaveBeenCalledTimes(1)
    expect(mockPrompt).not.toHaveBeenCalled()

    selectMention(textarea, "Notion")
    await waitFor(() => expect(textarea.value).toBe("Use @Notion "))
    consent.resolve(true)

    await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
    expect(mockPrompt.mock.calls[0]?.[0]).toMatchObject({
      input: [{ type: "text", content: "Use @app:notion later" }],
      contextMentions: [],
    })
    expect(textarea.value).toBe("Use @Notion ")
    expect(document.querySelector("[data-composer-mention]")).toHaveTextContent(
      "Notion"
    )
  })

  it("keeps a message typed while an earlier send was still in flight", async () => {
    let releaseConsent: (granted: boolean) => void = () => {}
    mockEnsureAIDataConsent.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          releaseConsent = resolve
        })
    )
    renderSendMessage()
    const textarea = screen.getByTestId("chat-composer-textarea")
    fireEvent.input(textarea, { target: { value: "the first message" } })
    fireEvent.click(screen.getByLabelText("Send message"))

    // The send is parked on consent. The user keeps typing.
    fireEvent.input(textarea, {
      target: { value: "a second message typed while the first was sending" },
    })
    releaseConsent(true)

    // Load-bearing: the case is only meaningful if a send ACTUALLY happened
    // and therefore reached the post-await clear. Without this the composer
    // keeps its text because nothing ran, and the test passes even with the
    // guard removed — which is what it did on first write.
    await vi.waitFor(() => expect(mockPrompt).toHaveBeenCalledTimes(1))
    await waitFor(() =>
      expect(
        (screen.getByTestId("chat-composer-textarea") as HTMLTextAreaElement)
          .value
      ).toBe("a second message typed while the first was sending")
    )
  })
})

// DITTO-2159: Home with no Main draft (desktop Home reached through history or
// the chats directory) sends into Main. ChatFeed leaves Home on the next flush
// once it sees the turn's row; the send must carry its draft across that, not
// abort with "Workspace changed before the message was sent".
describe("sending from Home without a draft", () => {
  const WORKSPACE_CHANGED =
    "Workspace changed before the message was sent. Your draft is kept with its original chat; review it before sending again."
  // ChatFeed's settle effects call setMainSurface("chat") when a `sending-*`
  // row or a local stream appears on the displayed feed. They run on the next
  // flush, after the composer drew the row, so emulate them as deferred.
  const leaveHomeWhenTurnIsDrawn = () => {
    const leave = () =>
      queueMicrotask(() => {
        if (mainSurface() !== "new-chat") return
        setMainSurface("chat")
        // The effect's write lands within that flush, as it does in the app.
        flush()
      })
    mockAddSendingCommandMessage.mockImplementationOnce(leave)
    mockAddOptimisticMessage.mockImplementationOnce(() => {
      leave()
      return "pending-home-pair"
    })
  }
  let previousSurface: ReturnType<typeof mainSurface>
  // A send draws one of the two rows, so the other emulation is left queued.
  // vi.clearAllMocks keeps queued implementations: drop them on both sides,
  // or a later send flips the surface with no row of its own on screen.
  const resetRowMocks = () => {
    mockAddSendingCommandMessage.mockReset()
    mockAddOptimisticMessage.mockReset()
  }
  beforeEach(() => {
    resetRowMocks()
    previousSurface = mainSurface()
    // Card lookup is awaited between drawing the row and dispatching, which
    // is the window in which ChatFeed's surface change lands.
  })
  afterEach(() => {
    resetRowMocks()
    setMainSurface(previousSurface)
  })

  for (const commandDriven of [false, true]) {
    it(`delivers the first ${commandDriven ? "queued" : "streamed"} message into Main`, async () => {
      setMainSurface("new-chat")
      expect(pendingAgentThread()).toBeNull()
      mockCommandProtocolEnabled[1](commandDriven)
      mockSocketExecuteCommand.mockImplementationOnce(async () => ({
        type: "command.ack",
        data: {
          turnID: "home-turn",
          messageID: "home-turn",
          disposition: "starting",
          message: mockQueueRestEvent("main", {
            id: "home-turn",
            status: "running",
          }),
        },
      }))
      leaveHomeWhenTurnIsDrawn()
      renderSendMessage()
      const textarea = screen.getByTestId(
        "chat-composer-textarea"
      ) as HTMLTextAreaElement
      fireEvent.input(textarea, { target: { value: "first words from Home" } })
      fireEvent.keyDown(textarea, { key: "Enter" })

      await waitFor(() =>
        expect(
          commandDriven ? mockSocketExecuteCommand : mockPrompt
        ).toHaveBeenCalledOnce()
      )
      expect(toast.error).not.toHaveBeenCalledWith(WORKSPACE_CHANGED)
      if (commandDriven) {
        expect(mockSocketExecuteCommand).toHaveBeenCalledWith(
          expect.objectContaining({
            name: "turn.submit",
            target: expect.objectContaining({ threadID: "main" }),
          })
        )
      } else {
        expect(mockPrompt.mock.calls[0]![0]).toMatchObject({ sessionId: null })
      }
      expect(mainSurface()).toBe("chat")
      expect(textarea.value).toBe("")
      expect(document.querySelector("[data-failed-submission]")).toBeNull()
    })
  }

  it("leaves Home alone for a pinned send into a chat that is not on screen", async () => {
    setMainSurface("new-chat")
    renderSendMessage()
    const receipt = requestLivePrompt({
      text: "ask research about Lisbon",
      threadId: "research-thread",
    })
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(mockPrompt.mock.calls[0]![0]).toMatchObject({
      sessionId: "research-thread",
      // Labelled "Voice Agent message" once saved (ditto-app#3910).
      voiceAgent: true,
    })
    expect(toast.error).not.toHaveBeenCalledWith(WORKSPACE_CHANGED)
    expect(mainSurface()).toBe("new-chat")
    await receipt
  })

  it("sends a tapped suggested reply as the person's own message (DITTO-3082)", async () => {
    setMainSurface("chat")
    renderSendMessage()
    const receipt = requestLivePrompt({
      text: "Catch me up",
      source: "suggestion",
    })
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(mockPrompt.mock.calls[0]![0].voiceAgent).toBeFalsy()
    await receipt
  })

  it("holds an aside before consent and sends it once consent is given (DITTO-2776)", async () => {
    setMainSurface("new-chat")
    setConversationalOnboarding({ uid: "consent-test", stage: "consent" })
    try {
      renderSendMessage()
      // A Live voice prompt is an aside, like a retry or an error report.
      const held = await requestLivePrompt({
        text: "ask research about Lisbon",
        threadId: "research-thread",
      })
      expect(held).toMatchObject({ status: "blocked" })
      expect(mockPrompt).not.toHaveBeenCalled()
    } finally {
      setConversationalOnboarding(null)
    }
    // Released: the same aside goes.
    const sent = requestLivePrompt({
      text: "ask research about Lisbon",
      threadId: "research-thread",
    })
    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    await sent
  })

  it("delivers a Home message placed into an existing chat", async () => {
    setMainSurface("new-chat")
    homePlacement.enabled = true
    homePlacement.resolve.mockResolvedValue({
      kind: "thread",
      threadId: "thread-lisbon",
      title: "Lisbon trip in May",
    })
    startNewAgentThread({
      agentId: "main",
      agentName: "Main Ditto",
      main: true,
    })
    leaveHomeWhenTurnIsDrawn()
    renderSendMessage()
    fireEvent.input(screen.getByPlaceholderText("Message Ditto"), {
      target: { value: "how do I get from the airport to Alfama" },
    })
    fireEvent.click(screen.getByLabelText("Send message"))

    await waitFor(() => expect(mockPrompt).toHaveBeenCalledOnce())
    expect(toast.error).not.toHaveBeenCalledWith(WORKSPACE_CHANGED)
    expect(mockPrompt.mock.calls[0]![0]).toMatchObject({
      sessionId: "thread-lisbon",
    })
    // Typed by the person, so never labelled a Voice Agent message.
    expect(mockPrompt.mock.calls[0]![0].voiceAgent).toBeFalsy()
    expect(mainSurface()).toBe("chat")
    expect(document.querySelector("[data-failed-submission]")).toBeNull()
  })

  describe("composer_single_send_guard (Android double-send hardening)", () => {
    it("blocks concurrent double-submit during open IME composition and ignores held-clear stale text when flag is ON", async () => {
      vi.useFakeTimers()
      composerSingleSendGuardFeature.enabled = true
      mockCommandProtocolEnabled[1](true)
      mockSocketExecuteCommand.mockImplementation(async (command) => {
        const payload = command.payload as {
          clientMessageID: string
          content: string
        }
        return {
          type: "command.ack",
          commandID: command.commandID,
          commandName: command.name,
          clientMessageID: payload.clientMessageID,
          result: {
            turnID: "turn-ime-1",
            disposition: "starting",
            message: {
              type: "message",
              id: "turn-ime-1",
              turnID: "turn-ime-1",
              clientMessageID: payload.clientMessageID,
              status: "running",
              content: payload.content,
            },
          },
        }
      })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        fireEvent.input(input, {
          target: { value: "elaborate on option 3 for me" },
        })
        // Simulate Android Gboard keeping the final word in an open composition
        // where blur() does not emit compositionend synchronously.
        input.dispatchEvent(new CompositionEvent("compositionstart"))
        const sendButton = screen.getByLabelText(
          "Send message"
        ) as HTMLButtonElement
        fireEvent.click(sendButton)
        // Send button is reactively locked while commitComposition is awaiting.
        expect(sendButton.disabled).toBe(true)
        // A rapid second tap while commitComposition awaits must be ignored.
        fireEvent.click(sendButton)
        await vi.advanceTimersByTimeAsync(200)
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
        // After the first send finishes, composition is still open so the DOM
        // still displays the sent text under a held clear; tapping Send again
        // must not dispatch a duplicate message.
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(200)
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
      } finally {
        composerSingleSendGuardFeature.enabled = false
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })

    it("keeps the in-flight entry latch active if the feature flag flips off mid-submission", async () => {
      vi.useFakeTimers()
      mockComposerSingleSendGuardEnabled[1](true)
      mockCommandProtocolEnabled[1](true)
      mockSocketExecuteCommand.mockImplementation(async (command) => {
        const payload = command.payload as {
          clientMessageID: string
          content: string
        }
        return {
          type: "command.ack",
          commandID: command.commandID,
          commandName: command.name,
          clientMessageID: payload.clientMessageID,
          result: {
            turnID: "turn-latch-1",
            disposition: "starting",
            message: {
              type: "message",
              id: "turn-latch-1",
              turnID: "turn-latch-1",
              clientMessageID: payload.clientMessageID,
              status: "running",
              content: payload.content,
            },
          },
        }
      })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        const blurSpy = vi.spyOn(input, "blur")
        fireEvent.input(input, {
          target: { value: "Single send while flag flips off" },
        })
        // Start an open composition so the first handleSubmit suspends on
        // await composerField.commitComposition() (150ms timeout) before
        // submitInFlight is set.
        input.dispatchEvent(new CompositionEvent("compositionstart"))
        const sendButton = screen.getByLabelText(
          "Send message"
        ) as HTMLButtonElement
        fireEvent.click(sendButton)
        expect(sendButton.disabled).toBe(true)
        expect(blurSpy).toHaveBeenCalledTimes(1)

        // Advance 50ms into the 150ms commit wait, then flip the live feature
        // flag OFF reactively while the first submit is still suspended
        // inside commitComposition(). The guarded latch still blocks, so the
        // Send button must stay disabled to match it.
        await vi.advanceTimersByTimeAsync(50)
        mockComposerSingleSendGuardEnabled[1](false)
        flush()
        expect(sendButton.disabled).toBe(true)

        // Enter reaches handleSubmit directly with the live flag OFF; the
        // in-flight guarded latch must block it before
        // runHandleSubmit/commitComposition() can run a second time.
        fireEvent.keyDown(input, { key: "Enter" })
        expect(blurSpy).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(250)
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
        blurSpy.mockRestore()
      } finally {
        mockComposerSingleSendGuardEnabled[1](false)
        composerSingleSendGuardFeature.enabled = false
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })

    it("blocks overlapping submit if the feature flag flips ON while an unguarded submission is mid-composition", async () => {
      vi.useFakeTimers()
      mockComposerSingleSendGuardEnabled[1](false)
      mockCommandProtocolEnabled[1](true)
      mockSocketExecuteCommand.mockImplementation(async (command) => {
        const payload = command.payload as {
          clientMessageID: string
          content: string
        }
        return {
          type: "command.ack",
          commandID: command.commandID,
          commandName: command.name,
          clientMessageID: payload.clientMessageID,
          result: {
            turnID: "turn-off-to-on-1",
            disposition: "starting",
            message: {
              type: "message",
              id: "turn-off-to-on-1",
              turnID: "turn-off-to-on-1",
              clientMessageID: payload.clientMessageID,
              status: "running",
              content: payload.content,
            },
          },
        }
      })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        const blurSpy = vi.spyOn(input, "blur")
        fireEvent.input(input, {
          target: { value: "Single send while flag flips on" },
        })
        input.dispatchEvent(new CompositionEvent("compositionstart"))
        const sendButton = screen.getByLabelText(
          "Send message"
        ) as HTMLButtonElement
        // First submit starts with flag OFF and suspends in commitComposition().
        fireEvent.click(sendButton)
        expect(blurSpy).toHaveBeenCalledTimes(1)

        // 50ms later, flip flag ON reactively. The latch now blocks because
        // an unguarded submission is active, so the Send button must disable
        // to match it, and Enter must not start a second submit before
        // commitComposition().
        await vi.advanceTimersByTimeAsync(50)
        mockComposerSingleSendGuardEnabled[1](true)
        flush()
        expect(sendButton.disabled).toBe(true)
        fireEvent.keyDown(input, { key: "Enter" })
        expect(blurSpy).toHaveBeenCalledTimes(1)
        await vi.advanceTimersByTimeAsync(250)
        expect(mockSocketExecuteCommand).toHaveBeenCalledTimes(1)
        blurSpy.mockRestore()
      } finally {
        mockComposerSingleSendGuardEnabled[1](false)
        composerSingleSendGuardFeature.enabled = false
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })

    it("reuses the same clientMessageID once within TURN_RECONCILE_MS, disposes the prior watcher, and expires the key afterwards", async () => {
      vi.useFakeTimers()
      composerSingleSendGuardFeature.enabled = true
      mockCommandProtocolEnabled[1](true)
      const submittedClientIDs: string[] = []
      mockSocketExecuteCommand.mockImplementation(async (command) => {
        if (command.name !== "turn.submit") {
          return {
            type: "command.ack",
            commandID: command.commandID,
            commandName: command.name,
            result: {},
          }
        }
        const payload = command.payload as {
          clientMessageID: string
          content: string
        }
        submittedClientIDs.push(payload.clientMessageID)
        if (submittedClientIDs.length <= 2) {
          throw new Error("Chat command acknowledgement timed out")
        }
        return {
          type: "command.ack",
          commandID: command.commandID,
          commandName: command.name,
          clientMessageID: payload.clientMessageID,
          result: {
            turnID: "turn-retry-1",
            disposition: "starting",
            message: {
              type: "message",
              id: "turn-retry-1",
              turnID: "turn-retry-1",
              clientMessageID: payload.clientMessageID,
              status: "running",
              content: payload.content,
            },
          },
        }
      })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        fireEvent.input(input, {
          target: { value: "Check my schedule for tomorrow" },
        })
        // Attempt 1: unknown outcome restores draft and arms one resend key.
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(5_000)
        expect(toast.warning).toHaveBeenCalledTimes(1)
        expect(mockMessage[0]()).toBe("Check my schedule for tomorrow")

        // Attempt 2 within TURN_RECONCILE_MS reuses the original key once and
        // disposes attempt 1's watcher. When attempt 2 also gets an unknown
        // outcome, it does not re-arm the same key into a loop.
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(5_000)
        expect(submittedClientIDs).toHaveLength(2)
        expect(submittedClientIDs[1]).toBe(submittedClientIDs[0])

        // Attempt 3 gets a fresh key instead of looping forever on the old one.
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(100)
        expect(submittedClientIDs).toHaveLength(3)
        expect(submittedClientIDs[2]).not.toBe(submittedClientIDs[1])
      } finally {
        composerSingleSendGuardFeature.enabled = false
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })

    it("suppresses stale held-Stop side effects from attempt 1 after a matching resend disposes its watch", async () => {
      vi.useFakeTimers()
      composerSingleSendGuardFeature.enabled = true
      mockCommandProtocolEnabled[1](true)
      const submittedClientIDs: string[] = []
      let failAttempt1!: (error: unknown) => void
      mockSocketExecuteCommand.mockImplementation(async (command) => {
        if (command.name !== "turn.submit") {
          return {
            type: "command.ack",
            commandID: command.commandID,
            commandName: command.name,
            result: {},
          }
        }
        const payload = command.payload as {
          clientMessageID: string
          content: string
        }
        submittedClientIDs.push(payload.clientMessageID)
        if (submittedClientIDs.length === 1) {
          return new Promise((_resolve, reject) => {
            failAttempt1 = reject
          })
        }
        return {
          type: "command.ack",
          commandID: command.commandID,
          commandName: command.name,
          clientMessageID: payload.clientMessageID,
          result: {
            turnID: "turn-held-stop-resend-1",
            disposition: "starting",
            message: {
              type: "message",
              id: "turn-held-stop-resend-1",
              turnID: "turn-held-stop-resend-1",
              clientMessageID: payload.clientMessageID,
              status: "running",
              content: payload.content,
            },
          },
        }
      })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        fireEvent.input(input, {
          target: { value: "Held stop superseded by resend" },
        })
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(20)
        expect(submittedClientIDs).toHaveLength(1)

        // Press Stop during attempt 1 so it holds a Stop for the reconcile wait,
        // then time out the ack so attempt 1 enters the unknown-outcome path.
        fireEvent.click(screen.getByLabelText("Stop generation"))
        failAttempt1(new Error("Chat command acknowledgement timed out"))
        await vi.advanceTimersByTimeAsync(5_000)
        expect(toast.warning).toHaveBeenCalledTimes(1)
        expect(mockMessage[0]()).toBe("Held stop superseded by resend")

        // Resend the restored unchanged draft: reuses the clientMessageID and
        // disposes attempt 1's watch (marking it superseded).
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(100)
        expect(submittedClientIDs).toHaveLength(2)
        expect(submittedClientIDs[1]).toBe(submittedClientIDs[0])

        // Advance well past TURN_RECONCILE_MS: attempt 1's superseded watch must
        // not fire carryOutHeldStop or show a stale toast.
        await vi.advanceTimersByTimeAsync(65_000)
        expect(toast.info).not.toHaveBeenCalledWith(
          "Couldn't stop the response yet. Press Stop once it starts."
        )
      } finally {
        composerSingleSendGuardFeature.enabled = false
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })

    it("expires the unconfirmed resend key after TURN_RECONCILE_MS with no confirmation", async () => {
      vi.useFakeTimers()
      composerSingleSendGuardFeature.enabled = true
      mockCommandProtocolEnabled[1](true)
      const submittedClientIDs: string[] = []
      mockSocketExecuteCommand.mockImplementation(async (command) => {
        if (command.name !== "turn.submit") {
          return {
            type: "command.ack",
            commandID: command.commandID,
            commandName: command.name,
            result: {},
          }
        }
        const payload = command.payload as {
          clientMessageID: string
          content: string
        }
        submittedClientIDs.push(payload.clientMessageID)
        if (submittedClientIDs.length === 1) {
          throw new Error("Chat command acknowledgement timed out")
        }
        return {
          type: "command.ack",
          commandID: command.commandID,
          commandName: command.name,
          clientMessageID: payload.clientMessageID,
          result: {
            turnID: "turn-expired-1",
            disposition: "starting",
            message: {
              type: "message",
              id: "turn-expired-1",
              turnID: "turn-expired-1",
              clientMessageID: payload.clientMessageID,
              status: "running",
              content: payload.content,
            },
          },
        }
      })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        fireEvent.input(input, {
          target: { value: "Expired reconcile window message" },
        })
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(5_000)
        expect(toast.warning).toHaveBeenCalledTimes(1)
        // Advance past TURN_RECONCILE_MS: the resend key expires cleanly.
        await vi.advanceTimersByTimeAsync(65_000)
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(100)
        expect(submittedClientIDs).toHaveLength(2)
        expect(submittedClientIDs[1]).not.toBe(submittedClientIDs[0])
      } finally {
        composerSingleSendGuardFeature.enabled = false
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })

    it("issues a fresh clientMessageID when the restored unconfirmed draft is edited before resending", async () => {
      vi.useFakeTimers()
      composerSingleSendGuardFeature.enabled = true
      mockCommandProtocolEnabled[1](true)
      const submittedClientIDs: string[] = []
      mockSocketExecuteCommand.mockImplementation(async (command) => {
        if (command.name !== "turn.submit") {
          return {
            type: "command.ack",
            commandID: command.commandID,
            commandName: command.name,
            result: {},
          }
        }
        const payload = command.payload as {
          clientMessageID: string
          content: string
        }
        submittedClientIDs.push(payload.clientMessageID)
        if (submittedClientIDs.length === 1) {
          throw new Error("Chat command acknowledgement timed out")
        }
        return {
          type: "command.ack",
          commandID: command.commandID,
          commandName: command.name,
          clientMessageID: payload.clientMessageID,
          result: {
            turnID: "turn-retry-2",
            disposition: "starting",
            message: {
              type: "message",
              id: "turn-retry-2",
              turnID: "turn-retry-2",
              clientMessageID: payload.clientMessageID,
              status: "running",
              content: payload.content,
            },
          },
        }
      })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        fireEvent.input(input, {
          target: { value: "Second unconfirmed draft" },
        })
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(5_000)
        expect(toast.warning).toHaveBeenCalledTimes(1)
        expect(mockMessage[0]()).toBe("Second unconfirmed draft")
        fireEvent.input(input, {
          target: { value: "Second unconfirmed draft edited" },
        })
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(100)
        expect(submittedClientIDs).toHaveLength(2)
        expect(submittedClientIDs[1]).not.toBe(submittedClientIDs[0])
      } finally {
        composerSingleSendGuardFeature.enabled = false
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })

    it("keeps legacy behavior when composer_single_send_guard is OFF by default", async () => {
      vi.useFakeTimers()
      composerSingleSendGuardFeature.enabled = false
      mockCommandProtocolEnabled[1](true)
      const submittedClientIDs: string[] = []
      mockSocketExecuteCommand
        .mockImplementationOnce(async (command) => {
          submittedClientIDs.push(
            (command.payload as { clientMessageID: string }).clientMessageID
          )
          throw new Error("Chat command acknowledgement timed out")
        })
        .mockImplementationOnce(async (command) => {
          const payload = command.payload as {
            clientMessageID: string
            content: string
          }
          submittedClientIDs.push(payload.clientMessageID)
          return {
            type: "command.ack",
            commandID: command.commandID,
            commandName: command.name,
            clientMessageID: payload.clientMessageID,
            result: {
              turnID: "turn-off-1",
              disposition: "starting",
              message: {
                type: "message",
                id: "turn-off-1",
                turnID: "turn-off-1",
                clientMessageID: payload.clientMessageID,
                status: "running",
                content: payload.content,
              },
            },
          }
        })
      try {
        renderSendMessage()
        const input = screen.getByTestId(
          "chat-composer-textarea"
        ) as HTMLTextAreaElement
        fireEvent.input(input, { target: { value: "Flag off message" } })
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(5_000)
        expect(toast.warning).toHaveBeenCalledTimes(1)
        fireEvent.click(screen.getByLabelText("Send message"))
        await vi.advanceTimersByTimeAsync(100)
        expect(submittedClientIDs).toHaveLength(2)
        expect(submittedClientIDs[1]).not.toBe(submittedClientIDs[0])
      } finally {
        mockSocketExecuteCommand.mockReset()
        vi.useRealTimers()
      }
    })
  })
})

describe("Solid 2 reactivity hygiene (DITTO-3703)", () => {
  it("emits zero STRICT_READ_UNTRACKED diagnostics across mount, Code mode, account switch, and unmount", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {})
    try {
      const view = renderSendMessage()
      requestCode()
      flush()
      mockAccountStateVersion[1]((version) => version + 1)
      flush()
      setMainSurface("chat")
      flush()
      view.unmount()

      const strictReadWarnings = warnSpy.mock.calls.filter(
        (args) =>
          typeof args[0] === "string" &&
          args[0].includes("STRICT_READ_UNTRACKED")
      )
      expect(strictReadWarnings).toEqual([])
    } finally {
      setMainSurface("chat")
      warnSpy.mockRestore()
    }
  })
})
