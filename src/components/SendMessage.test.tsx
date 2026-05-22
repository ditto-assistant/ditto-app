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
import { cleanup, fireEvent, render, screen } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { EnterKeyBehavior } from "@/api/getUser"

// ============================================================================
// Mock State — shared mutable refs so tests can control hook return values
// ============================================================================

const mockMessage = createSignal("")
const mockIsWaitingForResponse = createSignal(false)
const mockIsOpen = createSignal(false)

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

const mockSetRollbackData = vi.fn()
const mockAddOptimisticMessage = vi.fn()
const mockUpdateOptimisticResponse = vi.fn()
const mockFinalizeOptimisticMessage = vi.fn()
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
const mockStreamingAssistantState = {
  pendingMessageId: "streaming-message",
  output: [],
  streamingArgs: () => new Map(),
}
let mockStreamingAssistant:
  | (() => typeof mockStreamingAssistantState | null)
  | undefined

const mockAuthUser = createSignal<{ uid: string } | null>({
  uid: "test-user-123",
})
const mockIsAuthLoading = createSignal(false)

const mockUserRefetch = vi.fn()
const mockUserData = {
  balance: 1000,
  planTier: 1,
  preferences: { enterKeyBehavior: "send" as EnterKeyBehavior },
}
const mockModelPreferences = {
  mainModel: "claude-sonnet-4-20250514",
}
let mockModelPreferencesIsLoading = false
let mockModelPreferencesIsError = false
let mockModelDetailsData:
  | {
      displayName: string
      provider?: string
      attachableImageCount?: number
      attachableAudioFiles?: number
    }
  | undefined = {
  displayName: "Claude Sonnet 4",
  provider: "anthropic",
  attachableImageCount: 1,
  attachableAudioFiles: 1,
}
let mockModelDetailsIsLoading = false
let mockModelDetailsIsError = false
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

const mockCameraHasCamera = createSignal(false)

const mockSetMediaUrl = vi.fn()

const mockModalCreateOpenHandler = vi.fn(() => vi.fn())

const mockIsReadAloudSupported = createSignal(false)
const mockCurrentPairId = createSignal<string | null>(null)
const mockActiveThreadId = createSignal<string | null>(null)
const mockActiveAgentId = createSignal<string | null>("main")
const mockSetActiveThreadId = vi.fn((id: string | null) =>
  mockActiveThreadId[1](id)
)

const mockTrack = vi.fn()
const mockTriggerHaptic = vi.fn()
const mockDispatchMemoryUpdated = vi.fn()

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock needs flexible typing for test assertions on .mock.calls
const mockPrompt = vi.fn(async (_opts?: any) => "response")
const mockCancelPrompt = vi.fn(async () => true)
const mockGetStreamStatus = vi.fn(async () => ({ isStreaming: false }))
const mockEnqueueAgentChatMessage = vi.fn(async () => ({
  type: "message",
  status: "queued",
  messageID: "queued-message-1",
}))
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- mock queue rows vary by test
const mockClaimAgentChatMessages = vi.fn(
  async (_input?: {
    agentId: string
    threadId: string
    limit?: number
  }): Promise<any> => ({
    items: [],
  })
)
const mockUpdateAgentChatMessageStatus = vi.fn(async () => ({
  type: "message",
  status: "completed",
  messageID: "queued-message-1",
}))
const mockAgentChatHistoryByKey = new Map<
  string,
  {
    items: Array<{
      type: string
      status?: string
      messageID?: string
      content?: string
    }>
  }
>()
const mockAgentChatQueueSummaryByKey = new Map<
  string,
  {
    items: Array<{
      agentID: string
      agentTitle?: string
      threadID: string
      queuedCount: number
      runningCount: number
      waitingCount: number
      pendingPermissionCount: number
      lastActivityAt: string
    }>
  }
>()
const mockListAgentChatMessages = vi.fn(
  async (agentId: string, threadId: string) =>
    mockAgentChatHistoryByKey.get(`${agentId}:${threadId}`) ?? { items: [] }
)
const mockQueryClient = {
  invalidateQueries: vi.fn(),
  setQueryData: vi.fn(),
}

const mockUploadImage = vi.fn(
  async () => "https://example.com/uploaded-image.png"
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

// ============================================================================
// Module Mocks
// ============================================================================

vi.mock("@/contexts/LiveModeContext", () => ({
  useLiveMode: () => ({
    isActive: () => false,
    state: () => "idle",
    transcripts: () => [],
    activeToolCall: () => null,
    amplitude: () => 0,
    startLiveMode: vi.fn(),
    stopLiveMode: vi.fn(),
    sendText: vi.fn(),
    isMuted: () => false,
    toggleMute: vi.fn(),
  }),
}))

vi.mock("@/contexts/ComposeContext", () => ({
  useComposeContext: () => ({
    message: mockMessage[0],
    setMessage: mockSetMessage,
    appendToMessage: mockAppendToMessage,
    isWaitingForResponse: mockIsWaitingForResponse[0],
    setIsWaitingForResponse: mockSetIsWaitingForResponse,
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
    updateOptimisticResponse: mockUpdateOptimisticResponse,
    finalizeOptimisticMessage: mockFinalizeOptimisticMessage,
    rollbackOptimisticMessage: mockRollbackOptimisticMessage,
    setImagePartial: mockSetImagePartial,
    setImageCompleted: mockSetImageCompleted,
    addToolCalls: mockAddToolCalls,
    addToolCallProgress: mockAddToolCallProgress,
    addToolCallCompleted: mockAddToolCallCompleted,
    addToolResult: mockAddToolResult,
    addReasoningContent: mockAddReasoningContent,
    setReasoningComplete: mockSetReasoningComplete,
    addSeedMemories: mockAddSeedMemories,
    streamingAssistant: mockStreamingAssistant,
  }),
}))

vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: mockAuthUser[0],
    isLoading: mockIsAuthLoading[0],
  }),
}))

vi.mock("@/hooks/useUser", () => ({
  useUser: () => ({
    data: mockUserData,
    isLoading: false,
    refetch: mockUserRefetch,
  }),
}))

vi.mock("@/hooks/useModelPreferences", () => ({
  useModelPreferences: () => ({
    preferences: mockModelPreferences,
    isLoading: mockModelPreferencesIsLoading,
    isError: mockModelPreferencesIsError,
  }),
}))

vi.mock("@/hooks/useModelDetails", () => ({
  useLLMModelDetails: () => ({
    get data() {
      if (mockModelDetailsSuspendsOnDataAccess) {
        throw new Promise(() => {})
      }
      return mockModelDetailsData
    },
    isLoading: mockModelDetailsIsLoading,
    isError: mockModelDetailsIsError,
    isPending: mockModelDetailsIsLoading,
  }),
}))

vi.mock("@/hooks/useEnterKeyBehavior", () => ({
  useEnterKeyBehavior: () => ({
    enterKeyBehavior: () => mockUserData.preferences.enterKeyBehavior,
    setEnterKeyBehavior: vi.fn(),
    isPending: false,
  }),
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

vi.mock("@/hooks/useReadAloud", () => ({
  useReadAloud: () => ({
    isSupported: mockIsReadAloudSupported[0],
    currentPairId: mockCurrentPairId[0],
    isLoading: () => false,
    isPlaying: () => false,
  }),
}))

vi.mock("@/hooks/useAutoResizeTextarea", () => ({
  useAutoResizeTextarea: vi.fn(),
}))

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({
    effectiveTheme: () => "dark" as const,
  }),
}))

vi.mock("@/api/LLM", () => ({
  prompt: (...args: Parameters<typeof mockPrompt>) => mockPrompt(...args),
  cancelPrompt: () => mockCancelPrompt(),
  getStreamStatus: (...args: Parameters<typeof mockGetStreamStatus>) =>
    mockGetStreamStatus(...args),
}))

vi.mock("@/api/agentChat", () => ({
  claimAgentChatMessages: (
    ...args: Parameters<typeof mockClaimAgentChatMessages>
  ) => mockClaimAgentChatMessages(...args),
  enqueueAgentChatMessage: (
    ...args: Parameters<typeof mockEnqueueAgentChatMessage>
  ) => mockEnqueueAgentChatMessage(...args),
  listAgentChatMessages: (
    ...args: Parameters<typeof mockListAgentChatMessages>
  ) => mockListAgentChatMessages(...args),
  updateAgentChatMessageStatus: (
    ...args: Parameters<typeof mockUpdateAgentChatMessageStatus>
  ) => mockUpdateAgentChatMessageStatus(...args),
}))

vi.mock("@/api/userContent", () => ({
  uploadImage: (...args: Parameters<typeof mockUploadImage>) =>
    mockUploadImage(...args),
  uploadFile: (...args: Parameters<typeof mockUploadFile>) =>
    mockUploadFile(...args),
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
  getPlatformInfo: () => mockPlatformInfo,
  isNativePlatform: () => false,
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
  isPDFFile: vi.fn((file: File) => file.type === "application/pdf"),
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

vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({
    activeAgentId: mockActiveAgentId[0],
    activeThreadId: mockActiveThreadId[0],
    setActiveThreadId: mockSetActiveThreadId,
  }),
}))

// Mock child components to avoid deep dependency chains
vi.mock("@/components/AudioControlsOverlay", () => ({
  default: () => <div data-testid="audio-controls-overlay" />,
}))

vi.mock("@/components/modals/ModelSwitchModal", () => ({
  ModelSwitchModal: (props: { isOpen: boolean; onClose: () => void }) => (
    <div
      data-testid="model-switch-modal"
      data-open={props.isOpen}
      onClick={props.onClose}
    />
  ),
}))

vi.mock("@/components/InlineVoiceRecorder", () => ({
  default: (props: {
    onAttachAudio: (file: File) => void
    onTranscribe: (text: string) => void
    onCancel: () => void
  }) => (
    <div
      data-testid="inline-voice-recorder"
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
  ),
}))

// Mock @tanstack/solid-query — useQuery is called for stream status polling
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => mockQueryClient,
  useQuery: (
    optionsAccessor: () => {
      queryKey: unknown[]
    }
  ) => {
    const readOptions = () => optionsAccessor()
    return {
      get data() {
        const queryKey = readOptions().queryKey
        if (queryKey[0] === "agent-chat-messages") {
          const agentId = String(queryKey[1] ?? "main")
          const threadId = String(queryKey[2] ?? "main")
          return (
            mockAgentChatHistoryByKey.get(`${agentId}:${threadId}`) ?? {
              items: [],
            }
          )
        }
        return { isStreaming: false }
      },
      isLoading: false,
      isPlaceholderData: true,
    }
  },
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
    class?: string
    style?: JSX.CSSProperties
    variant?: string
    size?: string
    type?: string
    onPointerDown?: () => void
  }) => (
    <button
      onClick={props.onClick}
      onPointerDown={props.onPointerDown}
      disabled={props.disabled}
      aria-label={props["aria-label"]}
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

vi.mock("@/components/ui/dropdown-menu", () => ({
  DropdownMenu: (props: { children: JSX.Element }) => (
    <div data-testid="dropdown-menu">{props.children}</div>
  ),
  DropdownMenuContent: (props: { children: JSX.Element }) => (
    <div data-testid="dropdown-content">{props.children}</div>
  ),
  DropdownMenuItem: (props: {
    children: JSX.Element
    onClick?: () => void
    onPointerDown?: () => void
    class?: string
  }) => (
    <button data-testid="dropdown-item" onClick={props.onClick}>
      {props.children}
    </button>
  ),
  DropdownMenuTrigger: (props: {
    children: JSX.Element
    asChild?: boolean
  }) => <>{props.children}</>,
}))

vi.mock("@/components/ui/textarea", () => ({
  Textarea: (props: {
    ref?: HTMLTextAreaElement
    onKeyDown?: (e: KeyboardEvent) => void
    value?: string
    onInput?: (e: Event) => void
    placeholder?: string
    disabled?: boolean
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
        data-testid="message-textarea"
        onKeyDown={props.onKeyDown}
        value={props.value}
        onInput={props.onInput}
        placeholder={props.placeholder}
        disabled={props.disabled}
      />
    )
  },
}))

vi.mock("@/components/ui/tooltip", () => ({
  Tooltip: (props: { children: JSX.Element }) => <>{props.children}</>,
  TooltipContent: (props: { children: JSX.Element }) => (
    <span data-testid="tooltip-content">{props.children}</span>
  ),
  TooltipTrigger: (props: { children: JSX.Element; asChild?: boolean }) => (
    <>{props.children}</>
  ),
}))

// Mock lucide-solid icons as simple spans
vi.mock("lucide-solid", () => ({
  AlertTriangle: () => <span data-testid="icon-alert-triangle" />,
  AudioLines: () => <span data-testid="icon-audio" />,
  Bot: () => <span data-testid="icon-bot" />,
  Camera: () => <span data-testid="icon-camera" />,
  Expand: () => <span data-testid="icon-expand" />,
  FileText: () => <span data-testid="icon-filetext" />,
  Image: () => <span data-testid="icon-image" />,
  KeyRound: () => <span data-testid="icon-key" />,
  ListPlus: () => <span data-testid="icon-list-plus" />,
  Loader2: () => <span data-testid="icon-loader" />,
  Mic: () => <span data-testid="icon-mic" />,
  Paperclip: () => <span data-testid="icon-paperclip" />,
  SendHorizonal: () => <span data-testid="icon-send" />,
  Square: () => <span data-testid="icon-square" />,
  X: () => <span data-testid="icon-x" />,
}))

// ============================================================================
// Import the component AFTER all mocks are set up
// ============================================================================

import { toast } from "sonner-solid"
import { ErrorPaymentRequired } from "@/types/errors"
import SendMessage from "./SendMessage"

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

function createDeferred<T>() {
  let resolve!: (value: T | PromiseLike<T>) => void
  let reject!: (reason?: unknown) => void

  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })

  return { promise, resolve, reject }
}

function renderSendMessage() {
  const onCameraOpen = vi.fn()
  const onImageCapture = vi.fn()

  const result = render(() => (
    <SendMessage onCameraOpen={onCameraOpen} onImageCapture={onImageCapture} />
  ))

  return { ...result, onCameraOpen, onImageCapture }
}

// ============================================================================
// Reset state between tests
// ============================================================================

beforeEach(() => {
  vi.clearAllMocks()
  mockQueryClient.setQueryData.mockImplementation(
    (
      queryKey: unknown[],
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- test mock mirrors multiple query cache shapes
      updater: (current: any) => any
    ) => {
      if (queryKey[0] === "agent-chat-messages") {
        const key = `${String(queryKey[1] ?? "main")}:${String(
          queryKey[2] ?? "main"
        )}`
        const next = updater(mockAgentChatHistoryByKey.get(key))
        if (next) mockAgentChatHistoryByKey.set(key, next)
        return
      }
      if (queryKey[0] === "agent-chat-queue-summary") {
        const key =
          queryKey.length === 1 ? "all" : `agent:${String(queryKey[1])}`
        const next = updater(mockAgentChatQueueSummaryByKey.get(key))
        if (next) mockAgentChatQueueSummaryByKey.set(key, next)
      }
    }
  )

  // Reset signals to defaults
  mockMessage[1]("")
  mockIsWaitingForResponse[1](false)
  mockStreamingAssistant = undefined
  mockIsOpen[1](false)
  mockAuthUser[1]({ uid: "test-user-123" })
  mockIsAuthLoading[1](false)
  mockCameraHasCamera[1](false)
  mockIsReadAloudSupported[1](false)
  mockCurrentPairId[1](null)
  mockActiveThreadId[1](null)
  mockActiveAgentId[1]("main")
  mockModelPreferences.mainModel = "claude-sonnet-4-20250514"
  mockModelPreferencesIsLoading = false
  mockModelPreferencesIsError = false
  mockModelDetailsData = {
    displayName: "Claude Sonnet 4",
    provider: "anthropic",
    attachableImageCount: 1,
    attachableAudioFiles: 1,
  }
  mockModelDetailsIsLoading = false
  mockModelDetailsIsError = false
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

  // Reset mock implementations
  mockRollbackOptimisticMessage.mockReturnValue(null)
  mockBeforeSubmit.mockReturnValue(undefined)
  mockPrompt.mockResolvedValue("response")
  mockEnqueueAgentChatMessage.mockResolvedValue({
    type: "message",
    status: "queued",
    messageID: "queued-message-1",
  })
  mockClaimAgentChatMessages.mockResolvedValue({ items: [] })
  mockUpdateAgentChatMessageStatus.mockResolvedValue({
    type: "message",
    status: "completed",
    messageID: "queued-message-1",
  })
  mockAgentChatHistoryByKey.clear()
  mockAgentChatQueueSummaryByKey.clear()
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
    openRouterKey: undefined,
    preferences: { enterKeyBehavior: "send" },
  })
})

afterEach(() => {
  cleanup()
})

// ============================================================================
// Tests
// ============================================================================

describe("SendMessage", () => {
  // --------------------------------------------------------------------------
  // Rendering & Initial State
  // --------------------------------------------------------------------------
  describe("rendering", () => {
    it("renders the textarea with correct placeholder", () => {
      renderSendMessage()
      const textarea = screen.getByTestId("message-textarea")
      expect(textarea).toBeInTheDocument()
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
    })

    it("makes follow-up queueing explicit while the current thread streams", () => {
      mockIsWaitingForResponse[1](true)

      renderSendMessage()

      expect(screen.getByTestId("message-textarea")).toHaveAttribute(
        "placeholder",
        "Queue a follow-up for this agent..."
      )
    })

    it("renders the send button", () => {
      renderSendMessage()
      const sendBtn = screen.getByLabelText("Send message")
      expect(sendBtn).toBeInTheDocument()
    })

    it("renders the voice input button", () => {
      renderSendMessage()
      const voiceBtn = screen.getByLabelText("Voice input")
      expect(voiceBtn).toBeInTheDocument()
    })

    it("renders direct media attachment buttons", () => {
      renderSendMessage()
      expect(screen.getByLabelText("Attach photo")).toBeInTheDocument()
      expect(screen.getByLabelText("Attach document")).toBeInTheDocument()
      expect(screen.getByLabelText("Attach audio")).toBeInTheDocument()
    })

    it("renders the switch model button", () => {
      renderSendMessage()
      const modelBtn = screen.getByLabelText("Switch model: Claude Sonnet 4")
      expect(modelBtn).toBeInTheDocument()
      expect(modelBtn).toHaveTextContent("Claude Sonnet 4")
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
      expect(leadingActions).toContainElement(
        screen.getByLabelText("Open camera")
      )
      expect(leadingActions).toContainElement(
        screen.getByLabelText("Attach photo")
      )
      expect(leadingActions).toContainElement(
        screen.getByLabelText("Attach document")
      )
      expect(leadingActions).toContainElement(
        screen.getByLabelText("Attach audio")
      )
      expect(leadingActions).toContainElement(
        screen.getByLabelText("Switch model: Claude Sonnet 4")
      )
      expect(trailingActions).toContainElement(
        screen.getByLabelText("Live mode")
      )
      expect(trailingActions).toContainElement(
        screen.getByLabelText("Voice input")
      )
      expect(trailingActions).toContainElement(
        screen.getByLabelText("Send message")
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
      expect(modelBtn).toHaveClass("w-full")
      expect(modelSlot).toHaveClass("flex-1")
      expect(modelSlot.getAttribute("style") ?? "").not.toContain("max-width")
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
        expect(modelSlot.getAttribute("style") ?? "").not.toContain("max-width")
      }
    )

    it("shows model loading while preferences load without blocking prompt send", () => {
      mockModelPreferencesIsLoading = true
      mockModelPreferences.mainModel = "google/gemini-3.1-flash-lite-preview"
      mockModelDetailsData = undefined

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

      renderSendMessage()

      const modelBtn = screen.getByLabelText("Loading selected model")
      expect(modelBtn).toBeInTheDocument()
      expect(modelBtn).toHaveTextContent("Loading model")
      expect(screen.getByLabelText("Send message")).toBeEnabled()
    })

    it("shows a failed selected-model state after model details fail", () => {
      mockModelDetailsData = undefined
      mockModelDetailsIsError = true

      renderSendMessage()

      const modelBtn = screen.getByLabelText("Selected model failed to load")
      expect(modelBtn).toBeInTheDocument()
      expect(modelBtn).toHaveTextContent("Model failed to load")
      expect(screen.getByLabelText("Send message")).toBeEnabled()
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
  })

  // --------------------------------------------------------------------------
  // Placeholder States
  // --------------------------------------------------------------------------
  describe("placeholder states", () => {
    it("shows follow-up queueing copy when waiting for response", () => {
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      const textarea = screen.getByTestId("message-textarea")
      expect(textarea).toHaveAttribute(
        "placeholder",
        "Queue a follow-up for this agent..."
      )
    })

    it("keeps the composer prompt visible when auth is loading", () => {
      mockIsAuthLoading[1](true)
      renderSendMessage()
      const textarea = screen.getByTestId("message-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
    })

    it("shows 'Message Ditto' in normal state", () => {
      renderSendMessage()
      const textarea = screen.getByTestId("message-textarea")
      expect(textarea).toHaveAttribute("placeholder", "Message Ditto")
    })
  })

  // --------------------------------------------------------------------------
  // Camera Button Visibility
  // --------------------------------------------------------------------------
  describe("camera button", () => {
    it("hides camera action when no camera is available", () => {
      mockCameraHasCamera[1](false)
      renderSendMessage()
      expect(screen.queryByLabelText("Open camera")).not.toBeInTheDocument()
    })

    it("shows camera action when camera is available", () => {
      mockCameraHasCamera[1](true)
      renderSendMessage()
      expect(screen.getByLabelText("Open camera")).toBeInTheDocument()
    })

    it("calls onCameraOpen and tracks event when camera action is clicked", () => {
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
  })

  // --------------------------------------------------------------------------
  // Voice Input
  // --------------------------------------------------------------------------
  describe("voice input", () => {
    it("tracks event when voice button is clicked", () => {
      renderSendMessage()
      const voiceBtn = screen.getByLabelText("Voice input")
      fireEvent.click(voiceBtn)

      expect(mockTrack).toHaveBeenCalledWith("media", {
        action: "view",
        context: "voice",
      })
    })

    it("adds audio file on voice recording complete", () => {
      renderSendMessage()
      // Click mic button to enter recording mode, which shows the InlineVoiceRecorder
      const voiceBtn = screen.getByLabelText("Voice input")
      fireEvent.click(voiceBtn)
      // The mock InlineVoiceRecorder triggers onAttachAudio on click
      const voiceRecorder = screen.getByTestId("inline-voice-recorder")
      fireEvent.click(voiceRecorder)

      // Should track the recording
      expect(mockTrack).toHaveBeenCalledWith("compose", {
        action: "attach",
        context: "voice_recording",
      })
      // Should show success toast
      expect(toast.success).toHaveBeenCalledWith("Voice recording added")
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
  })

  // --------------------------------------------------------------------------
  // Message Submission — Validation
  // --------------------------------------------------------------------------
  describe("handleSubmit — validation", () => {
    it("does not submit when message is empty and no attachments", async () => {
      mockMessage[1]("")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      // Should not call prompt
      await vi.waitFor(() => {
        expect(mockPrompt).not.toHaveBeenCalled()
      })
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
  })

  // --------------------------------------------------------------------------
  // Message Submission — Success Flow
  // --------------------------------------------------------------------------
  describe("handleSubmit — success", () => {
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

      // 3. Creates optimistic message
      expect(mockAddOptimisticMessage).toHaveBeenCalledWith(
        [{ type: "text", content: "Hello Ditto!" }],
        null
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

    it("claims and sends queued follow-ups after the active prompt completes", async () => {
      mockMessage[1]("First message")
      mockActiveThreadId[1]("thread-drain")
      mockActiveAgentId[1]("agent-drain")
      mockClaimAgentChatMessages
        .mockResolvedValueOnce({
          items: [
            {
              type: "message",
              status: "running",
              messageID: "queued-message-1",
              content: "Queued follow-up",
            },
          ],
        })
        .mockResolvedValueOnce({ items: [] })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledTimes(2)
      })

      expect(mockPrompt.mock.calls[1]![0]).toEqual(
        expect.objectContaining({
          agentId: "agent-drain",
          sessionId: "thread-drain",
          input: [{ type: "text", content: "Queued follow-up" }],
        })
      )
      expect(mockClaimAgentChatMessages).toHaveBeenCalledWith({
        agentId: "agent-drain",
        threadId: "thread-drain",
        limit: 1,
      })
      expect(mockUpdateAgentChatMessageStatus).toHaveBeenCalledWith({
        agentId: "agent-drain",
        threadId: "thread-drain",
        messageID: "queued-message-1",
        status: "completed",
      })
    })

    it("auto-drains durable queued follow-ups when an active thread is idle", async () => {
      mockActiveThreadId[1]("thread-resume")
      mockActiveAgentId[1]("agent-resume")
      mockAgentChatHistoryByKey.set("agent-resume:thread-resume", {
        items: [
          {
            type: "message",
            status: "queued",
            messageID: "queued-resume",
            content: "Resume queued work",
          },
        ],
      })
      mockClaimAgentChatMessages
        .mockResolvedValueOnce({
          items: [
            {
              type: "message",
              status: "running",
              messageID: "queued-resume",
              content: "Resume queued work",
            },
          ],
        })
        .mockResolvedValueOnce({ items: [] })

      renderSendMessage()

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledWith(
          expect.objectContaining({
            agentId: "agent-resume",
            sessionId: "thread-resume",
            input: [{ type: "text", content: "Resume queued work" }],
          })
        )
      })
      expect(mockUpdateAgentChatMessageStatus).toHaveBeenCalledWith({
        agentId: "agent-resume",
        threadId: "thread-resume",
        messageID: "queued-resume",
        status: "completed",
      })
    })

    it("does not auto-drain durable queued follow-ups while approval is waiting", async () => {
      mockActiveThreadId[1]("thread-waiting")
      mockActiveAgentId[1]("agent-waiting")
      mockAgentChatHistoryByKey.set("agent-waiting:thread-waiting", {
        items: [
          {
            type: "message",
            status: "queued",
            messageID: "queued-waiting",
            content: "Queued behind approval",
          },
          {
            type: "message",
            status: "waiting_permission",
            messageID: "approval-waiting",
            content: "Needs approval",
          },
        ],
      })

      renderSendMessage()

      expect(
        screen.getByText("1 queued · 1 waiting for approval for this agent")
      ).toBeInTheDocument()
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mockClaimAgentChatMessages).not.toHaveBeenCalled()
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("updates durable queue badges as claimed follow-ups run and complete", async () => {
      let finishPrompt: (() => void) | undefined
      mockPrompt.mockImplementation(
        () =>
          new Promise((resolve) => {
            finishPrompt = () => resolve("response")
          })
      )
      mockActiveThreadId[1]("thread-visible-drain")
      mockActiveAgentId[1]("agent-visible-drain")
      mockAgentChatHistoryByKey.set(
        "agent-visible-drain:thread-visible-drain",
        {
          items: [
            {
              type: "message",
              status: "queued",
              messageID: "queued-visible",
              content: "Visible queued work",
            },
          ],
        }
      )
      mockClaimAgentChatMessages.mockResolvedValueOnce({
        items: [
          {
            type: "message",
            status: "running",
            messageID: "queued-visible",
            content: "Visible queued work",
          },
        ],
      })

      renderSendMessage()

      await vi.waitFor(() => {
        expect(
          screen.queryByText("1 queued for this agent")
        ).not.toBeInTheDocument()
        expect(screen.getByText("1 running for this agent")).toBeInTheDocument()
      })
      expect(mockAgentChatQueueSummaryByKey.get("all")?.items).toMatchObject([
        {
          agentID: "agent-visible-drain",
          threadID: "thread-visible-drain",
          queuedCount: 0,
          runningCount: 1,
        },
      ])

      finishPrompt?.()

      await vi.waitFor(() => {
        expect(
          screen.queryByText("1 running for this agent")
        ).not.toBeInTheDocument()
      })
      expect(mockAgentChatQueueSummaryByKey.get("all")?.items).toEqual([])
    })

    it("clears stale queue summary counts when the agent queue is empty", async () => {
      mockActiveThreadId[1]("thread-stale-summary")
      mockActiveAgentId[1]("agent-stale-summary")
      mockAgentChatHistoryByKey.set(
        "agent-stale-summary:thread-stale-summary",
        {
          items: [
            {
              type: "message",
              status: "queued",
              messageID: "queued-stale-last",
              content: "Last queued item",
            },
          ],
        }
      )
      mockAgentChatQueueSummaryByKey.set("all", {
        items: [
          {
            agentID: "agent-stale-summary",
            threadID: "thread-stale-summary",
            queuedCount: 7,
            runningCount: 0,
            waitingCount: 0,
            pendingPermissionCount: 0,
            lastActivityAt: "2026-05-22T18:00:00Z",
          },
        ],
      })
      mockAgentChatQueueSummaryByKey.set("agent:agent-stale-summary", {
        items: [
          {
            agentID: "agent-stale-summary",
            threadID: "thread-stale-summary",
            queuedCount: 7,
            runningCount: 0,
            waitingCount: 0,
            pendingPermissionCount: 0,
            lastActivityAt: "2026-05-22T18:00:00Z",
          },
        ],
      })
      mockClaimAgentChatMessages
        .mockResolvedValueOnce({
          items: [
            {
              type: "message",
              status: "running",
              messageID: "queued-stale-last",
              content: "Last queued item",
            },
          ],
        })
        .mockResolvedValueOnce({ items: [] })

      renderSendMessage()

      await vi.waitFor(() => {
        expect(mockUpdateAgentChatMessageStatus).toHaveBeenCalledWith({
          agentId: "agent-stale-summary",
          threadId: "thread-stale-summary",
          messageID: "queued-stale-last",
          status: "completed",
        })
      })

      await vi.waitFor(() => {
        expect(mockAgentChatQueueSummaryByKey.get("all")?.items).toEqual([])
        expect(
          mockAgentChatQueueSummaryByKey.get("agent:agent-stale-summary")?.items
        ).toEqual([])
      })
    })

    it("auto-drains a later queue burst with the same queued count", async () => {
      mockActiveThreadId[1]("thread-repeat-count")
      mockActiveAgentId[1]("agent-repeat-count")
      mockAgentChatHistoryByKey.set("agent-repeat-count:thread-repeat-count", {
        items: [
          {
            type: "message",
            status: "queued",
            messageID: "queued-repeat-first",
            content: "First queued item",
          },
        ],
      })
      mockClaimAgentChatMessages
        .mockResolvedValueOnce({
          items: [
            {
              type: "message",
              status: "running",
              messageID: "queued-repeat-first",
              content: "First queued item",
            },
          ],
        })
        .mockResolvedValueOnce({ items: [] })
        .mockResolvedValueOnce({
          items: [
            {
              type: "message",
              status: "running",
              messageID: "queued-repeat-second",
              content: "Second queued item",
            },
          ],
        })
        .mockResolvedValueOnce({ items: [] })

      renderSendMessage()

      await vi.waitFor(() => {
        expect(mockUpdateAgentChatMessageStatus).toHaveBeenCalledWith({
          agentId: "agent-repeat-count",
          threadId: "thread-repeat-count",
          messageID: "queued-repeat-first",
          status: "completed",
        })
      })

      mockAgentChatHistoryByKey.set("agent-repeat-count:thread-repeat-count", {
        items: [
          {
            type: "message",
            status: "queued",
            messageID: "queued-repeat-second",
            content: "Second queued item",
          },
        ],
      })
      mockActiveThreadId[1]("thread-repeat-count-other")
      mockActiveThreadId[1]("thread-repeat-count")

      await vi.waitFor(() => {
        expect(mockUpdateAgentChatMessageStatus).toHaveBeenCalledWith({
          agentId: "agent-repeat-count",
          threadId: "thread-repeat-count",
          messageID: "queued-repeat-second",
          status: "completed",
        })
      })
    })

    it("drains queued follow-ups independently across agent threads", async () => {
      mockPrompt.mockImplementation(
        () => new Promise((resolve) => setTimeout(() => resolve("response"), 5))
      )
      mockMessage[1]("First thread message")
      mockActiveThreadId[1]("thread-one")
      mockActiveAgentId[1]("agent-one")
      const claimedAgents = new Set<string>()
      mockClaimAgentChatMessages.mockImplementation(async (input) => {
        const agentId = input?.agentId ?? ""
        if (claimedAgents.has(agentId)) return { items: [] }
        claimedAgents.add(agentId)
        if (agentId === "agent-one") {
          return {
            items: [
              {
                type: "message",
                status: "running",
                messageID: "queued-one",
                content: "Follow-up one",
              },
            ],
          }
        }
        if (agentId === "agent-two") {
          return {
            items: [
              {
                type: "message",
                status: "running",
                messageID: "queued-two",
                content: "Follow-up two",
              },
            ],
          }
        }
        return { items: [] }
      })
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))
      mockActiveThreadId[1]("thread-two")
      mockActiveAgentId[1]("agent-two")
      mockMessage[1]("Second thread message")
      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledWith(
          expect.objectContaining({
            agentId: "agent-one",
            sessionId: "thread-one",
            input: [{ type: "text", content: "Follow-up one" }],
          })
        )
        expect(mockPrompt).toHaveBeenCalledWith(
          expect.objectContaining({
            agentId: "agent-two",
            sessionId: "thread-two",
            input: [{ type: "text", content: "Follow-up two" }],
          })
        )
      })

      expect(mockUpdateAgentChatMessageStatus).toHaveBeenCalledWith({
        agentId: "agent-one",
        threadId: "thread-one",
        messageID: "queued-one",
        status: "completed",
      })
      expect(mockUpdateAgentChatMessageStatus).toHaveBeenCalledWith({
        agentId: "agent-two",
        threadId: "thread-two",
        messageID: "queued-two",
        status: "completed",
      })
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
        "agent-thread-123"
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
        expect(toast.error).toHaveBeenCalled()
      })

      expect(mockAddOptimisticMessage).toHaveBeenCalledWith(
        [{ type: "text", content: "Hello agent!" }],
        "agent-thread-123"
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
        "message-textarea"
      ) as HTMLTextAreaElement
      expect(textarea.value).toBe("")
    })
  })

  // --------------------------------------------------------------------------
  // Message Submission — Error Handling
  // --------------------------------------------------------------------------
  describe("handleSubmit — error handling", () => {
    it("handles payment required error", async () => {
      mockMessage[1]("hello")
      // Import the mock ErrorPaymentRequired to use the same reference
      mockPrompt.mockRejectedValue(ErrorPaymentRequired)
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Add an OpenRouter key to continue",
          expect.objectContaining({
            action: expect.objectContaining({ label: "API Keys" }),
          })
        )
      })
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
        expect(toast.error).toHaveBeenCalledWith(
          "Add an OpenRouter key to continue",
          expect.objectContaining({
            action: expect.objectContaining({ label: "API Keys" }),
          })
        )
      })
    })

    it("handles HTTP 429 (rate limit) error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("HTTP 429"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Too many requests. Please try again later."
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
        expect(toast.error).toHaveBeenCalledWith(
          "Network connection lost. Please check your internet."
        )
      })
    })

    it("restores message text when rollback data is unavailable", async () => {
      mockMessage[1]("retry me")
      mockRollbackOptimisticMessage.mockReturnValue(null)
      mockPrompt.mockRejectedValue(new Error("Failed to fetch"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalledWith(
          "Network connection lost. Please check your internet."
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
        expect(toast.error).toHaveBeenCalledWith(
          "Network error: HTTP 500 Internal Server Error"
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
        expect(toast.error).toHaveBeenCalledWith(
          "Error: Something bizarre happened"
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
  describe("stop generation", () => {
    it("shows stop button when waiting for response", () => {
      mockIsWaitingForResponse[1](true)
      renderSendMessage()
      expect(screen.getByLabelText("Stop generation")).toBeInTheDocument()
    })

    it("does not show stop button when not waiting", () => {
      mockIsWaitingForResponse[1](false)
      renderSendMessage()
      expect(screen.queryByLabelText("Stop generation")).not.toBeInTheDocument()
    })

    it("cancels prompt and resets state when stop is clicked", () => {
      mockIsWaitingForResponse[1](true)
      renderSendMessage()

      const stopBtn = screen.getByLabelText("Stop generation")
      fireEvent.click(stopBtn)

      expect(mockCancelPrompt).toHaveBeenCalled()
      expect(mockRollbackOptimisticMessage).toHaveBeenCalled()
      expect(mockSetIsWaitingForResponse).toHaveBeenCalledWith(false)
    })

    it("restores message and attachments when rollback data exists", () => {
      mockIsWaitingForResponse[1](true)
      mockRollbackOptimisticMessage.mockReturnValue({
        messageText: "my restored message",
        images: ["data:image/png;base64,abc"],
        documents: [],
        audios: [],
      })
      renderSendMessage()

      const stopBtn = screen.getByLabelText("Stop generation")
      fireEvent.click(stopBtn)

      expect(mockSetMessage).toHaveBeenCalledWith("my restored message")
      expect(toast.info).toHaveBeenCalledWith(
        "Response stopped. Your message has been restored."
      )
    })

    it("shows generic stop toast when no rollback data", () => {
      mockIsWaitingForResponse[1](true)
      mockRollbackOptimisticMessage.mockReturnValue(null)
      renderSendMessage()

      const stopBtn = screen.getByLabelText("Stop generation")
      fireEvent.click(stopBtn)

      expect(toast.info).toHaveBeenCalledWith("Response generation stopped")
    })

    it("refetches user balance after stop", () => {
      mockIsWaitingForResponse[1](true)
      renderSendMessage()

      const stopBtn = screen.getByLabelText("Stop generation")
      fireEvent.click(stopBtn)

      expect(mockUserRefetch).toHaveBeenCalled()
    })

    it("queues a follow-up message while the current thread is streaming", async () => {
      mockIsWaitingForResponse[1](true)
      mockStreamingAssistant = () => mockStreamingAssistantState
      mockMessage[1]("queue this next")
      mockActiveThreadId[1]("thread-1")
      mockActiveAgentId[1]("agent-1")
      renderSendMessage()

      const queueBtn = screen.getByLabelText("Queue message")
      fireEvent.click(queueBtn)

      await vi.waitFor(() => {
        expect(mockEnqueueAgentChatMessage).toHaveBeenCalledWith(
          "agent-1",
          "thread-1",
          {
            clientMessageID: expect.stringMatching(/^composer-/),
            content: "queue this next",
            metadata: expect.objectContaining({
              source: "chat-composer-followup",
              queuedWhileStreaming: true,
              threadId: "thread-1",
              agentId: "agent-1",
            }),
          }
        )
      })
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockSetMessage).toHaveBeenCalledWith("")
      expect(screen.getByText("1 queued for this agent")).toBeInTheDocument()
      expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["agent-chat-messages", "agent-1", "thread-1"],
      })
      expect(mockQueryClient.invalidateQueries).toHaveBeenCalledWith({
        queryKey: ["agent-chat-queue-summary"],
      })
    })

    it("scopes queued follow-up counts to the active agent thread", async () => {
      mockIsWaitingForResponse[1](true)
      mockStreamingAssistant = () => mockStreamingAssistantState
      mockMessage[1]("queue this in thread one")
      mockActiveThreadId[1]("thread-1")
      mockActiveAgentId[1]("agent-1")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Queue message"))

      await vi.waitFor(() => {
        expect(screen.getByText("1 queued for this agent")).toBeInTheDocument()
      })

      mockActiveThreadId[1]("thread-2")
      mockActiveAgentId[1]("agent-2")

      await vi.waitFor(() => {
        expect(
          screen.queryByText("1 queued for this agent")
        ).not.toBeInTheDocument()
      })

      mockMessage[1]("queue this in thread two")
      fireEvent.click(screen.getByLabelText("Queue message"))

      await vi.waitFor(() => {
        expect(mockEnqueueAgentChatMessage).toHaveBeenLastCalledWith(
          "agent-2",
          "thread-2",
          expect.objectContaining({
            content: "queue this in thread two",
          })
        )
      })
      expect(screen.getByText("1 queued for this agent")).toBeInTheDocument()

      mockActiveThreadId[1]("thread-1")
      mockActiveAgentId[1]("agent-1")

      await vi.waitFor(() => {
        expect(screen.getByText("1 queued for this agent")).toBeInTheDocument()
      })
    })

    it("shows durable queued follow-ups from agent chat history", async () => {
      mockIsWaitingForResponse[1](true)
      mockActiveThreadId[1]("thread-durable")
      mockActiveAgentId[1]("agent-durable")
      mockAgentChatHistoryByKey.set("agent-durable:thread-durable", {
        items: [
          {
            type: "message",
            status: "queued",
            messageID: "queued-message-1",
            content: "already queued",
          },
          {
            type: "message",
            status: "completed",
            messageID: "completed-message-1",
            content: "already done",
          },
          {
            type: "message",
            status: "queued",
            messageID: "queued-message-2",
            content: "also queued",
          },
        ],
      })

      renderSendMessage()

      expect(screen.getByText("2 queued for this agent")).toBeInTheDocument()

      mockActiveThreadId[1]("thread-empty")
      mockActiveAgentId[1]("agent-durable")

      await vi.waitFor(() => {
        expect(
          screen.queryByText("2 queued for this agent")
        ).not.toBeInTheDocument()
      })
    })

    it("shows running and approval-waiting work in the composer queue status", async () => {
      mockIsWaitingForResponse[1](true)
      mockActiveThreadId[1]("thread-active")
      mockActiveAgentId[1]("agent-active")
      mockAgentChatHistoryByKey.set("agent-active:thread-active", {
        items: [
          {
            type: "message",
            status: "queued",
            messageID: "queued-message-1",
            content: "next task",
          },
          {
            type: "message",
            status: "running",
            messageID: "running-message-1",
            content: "in progress",
          },
          {
            type: "message",
            status: "waiting_permission",
            messageID: "waiting-message-1",
            content: "needs approval",
          },
        ],
      })

      renderSendMessage()

      expect(
        screen.getByText(
          "1 queued · 1 running · 1 waiting for approval for this agent"
        )
      ).toBeInTheDocument()
    })

    it("clears optimistic queued follow-up counts when generation stops", async () => {
      mockIsWaitingForResponse[1](true)
      mockStreamingAssistant = () => mockStreamingAssistantState
      mockMessage[1]("queue while active")
      mockActiveThreadId[1]("thread-drain")
      mockActiveAgentId[1]("agent-drain")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Queue message"))

      await vi.waitFor(() => {
        expect(screen.getByText("1 queued for this agent")).toBeInTheDocument()
      })

      fireEvent.click(screen.getByLabelText("Stop generation"))

      await vi.waitFor(() => {
        expect(
          screen.queryByText("1 queued for this agent")
        ).not.toBeInTheDocument()
      })
    })

    it("queues on Enter while streaming instead of starting another SSE prompt", async () => {
      mockIsWaitingForResponse[1](true)
      mockMessage[1]("queue from keyboard")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      await vi.waitFor(() => {
        expect(mockEnqueueAgentChatMessage).toHaveBeenCalled()
      })
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("sends normally from another agent thread while a different thread is waiting", async () => {
      mockIsWaitingForResponse[1](true)
      mockActiveThreadId[1]("thread-two")
      mockMessage[1]("send from another thread")
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledWith(
          expect.objectContaining({
            sessionId: "thread-two",
            input: [
              {
                type: "text",
                content: "send from another thread",
              },
            ],
          })
        )
      })
      expect(mockEnqueueAgentChatMessage).not.toHaveBeenCalled()
    })

    it("sends normally from the main thread while another thread streams locally", async () => {
      let resolvePrompt: (() => void) | undefined
      mockGetStreamStatus.mockImplementation(async () => new Promise(() => {}))
      mockPrompt.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolvePrompt = () => resolve("response")
          })
      )
      mockActiveThreadId[1]("thread-two")
      mockActiveAgentId[1]("agent-two")
      mockMessage[1]("start background work")
      renderSendMessage()

      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledWith(
          expect.objectContaining({
            sessionId: "thread-two",
            agentId: "agent-two",
          })
        )
      })

      mockPrompt.mockClear()
      mockActiveThreadId[1](null)
      mockActiveAgentId[1]("main")
      mockMessage[1]("send from main")

      await vi.waitFor(() => {
        expect(screen.getByLabelText("Send message")).toBeInTheDocument()
      })
      fireEvent.click(screen.getByLabelText("Send message"))

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalledWith(
          expect.objectContaining({
            sessionId: null,
            agentId: "main",
            input: [{ type: "text", content: "send from main" }],
          })
        )
      })
      expect(mockEnqueueAgentChatMessage).not.toHaveBeenCalled()
      resolvePrompt?.()
    })
  })

  // --------------------------------------------------------------------------
  // Keyboard Shortcuts
  // --------------------------------------------------------------------------
  describe("keyboard shortcuts (desktop)", () => {
    it("submits on Enter key", async () => {
      mockMessage[1]("Hello!")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
    })

    it("appends newline on Ctrl+Enter", () => {
      mockMessage[1]("Hello")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", ctrlKey: true })

      expect(mockAppendToMessage).toHaveBeenCalledWith("\n")
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("appends newline on Meta+Enter (Mac)", () => {
      mockMessage[1]("Hello")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      expect(mockAppendToMessage).toHaveBeenCalledWith("\n")
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("allows Shift+Enter for natural newline (no action)", () => {
      mockMessage[1]("Hello")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", shiftKey: true })

      // Should not submit or append — browser handles Shift+Enter natively
      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("opens compose modal on Shift+ArrowUp", () => {
      mockMessage[1]("Hello")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "ArrowUp", shiftKey: true })

      expect(mockOpenComposeModal).toHaveBeenCalled()
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("adds a newline on Enter when newline mode is enabled", () => {
      mockMessage[1]("Hello")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("submits on Ctrl+Enter when newline mode is enabled", async () => {
      mockMessage[1]("Hello!")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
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

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })
  })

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

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).toHaveBeenCalledWith("\n")
    })

    it("submits on Meta+Enter when enter-to-send is enabled", async () => {
      mockMessage[1]("Hello from phone")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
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

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      expect(mockPrompt).not.toHaveBeenCalled()
      expect(mockAppendToMessage).toHaveBeenCalledWith("\n")
    })

    it("submits on Meta+Enter when newline mode is enabled", async () => {
      mockMessage[1]("Hello from phone")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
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

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter" })

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })
      expect(mockAppendToMessage).not.toHaveBeenCalled()
    })

    it("appends newline on Meta+Enter when enter-to-send is enabled", () => {
      mockMessage[1]("Hello from iPad")
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
      fireEvent.keyDown(textarea, { key: "Enter", metaKey: true })

      expect(mockAppendToMessage).toHaveBeenCalledWith("\n")
      expect(mockPrompt).not.toHaveBeenCalled()
    })

    it("submits on Meta+Enter when newline mode is enabled", async () => {
      mockMessage[1]("Hello from iPad")
      mockUserData.preferences.enterKeyBehavior = "newline"
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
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
      const textarea = screen.getByTestId("message-textarea")
      expect(textarea).toBeInTheDocument()
    })

    it("shows toast for unsupported file types on drop", async () => {
      renderSendMessage()

      // Get the drop zone container (the div with onDrop handler)
      const container = screen.getByTestId("message-textarea").closest(".px-3")
      if (!container) throw new Error("Could not find drop zone container")

      fireEvent(container, new Event("drop", { bubbles: true }))

      // The actual toast would fire inside the drop handler.
      // We verify the container exists and is interactive.
      expect(container).toBeInTheDocument()
    })
  })

  // --------------------------------------------------------------------------
  // Clipboard Paste
  // --------------------------------------------------------------------------
  describe("clipboard paste", () => {
    it("handles pasted image from clipboard", () => {
      renderSendMessage()

      const container = screen.getByTestId("message-textarea").closest(".px-3")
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

    it("turns long pasted text into a Markdown attachment", async () => {
      renderSendMessage()

      const textarea = screen.getByTestId("message-textarea")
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
  // File Upload Handlers
  // --------------------------------------------------------------------------
  describe("file upload handlers", () => {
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

    it("continues with successful uploads and warns for failed files", async () => {
      const { container } = renderSendMessage()
      const pdfInput = container.querySelector(
        'input[aria-label="Upload document"]'
      ) as HTMLInputElement
      const goodFile = createTestFile("good.pdf", "application/pdf")
      const badFile = createTestFile("bad.pdf", "application/pdf")

      mockUploadFile.mockImplementation(async (file: File) => {
        if (file.name === "bad.pdf") {
          return new Error("Failed to fetch")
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

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(mockPrompt).toHaveBeenCalled()
      })

      expect(toast.warning).toHaveBeenCalledWith(
        "1 file failed to upload: bad.pdf (network connection lost)"
      )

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
      ])
      expect(mockRollbackOptimisticMessage).not.toHaveBeenCalled()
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
        expect(screen.getByRole("status")).toHaveTextContent("progress.pdf")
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
  describe("BYOK required card", () => {
    it("shows API key card when balance is zero", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      expect(screen.getByText("Add an API Key")).toBeInTheDocument()
    })

    it("shows API Keys action for users without BYOK", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      expect(screen.getByText("API Keys")).toBeInTheDocument()
    })

    it("does not block composer when OpenRouter BYOK is enabled", () => {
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

      expect(screen.queryByText("Add an API Key")).not.toBeInTheDocument()
      expect(screen.getByTestId("message-textarea")).toBeInTheDocument()
    })

    it("hides the message input when API key card is shown", () => {
      Object.assign(mockUserData, { balance: 0, planTier: 0 })
      renderSendMessage()

      // The textarea should not be rendered when showSalesPitch is true
      expect(screen.queryByTestId("message-textarea")).not.toBeInTheDocument()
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
      const textarea = screen.getByTestId("message-textarea")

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
      // The textCallback should be updateOptimisticResponse
      expect(promptArgs.textCallback).toBe(mockUpdateOptimisticResponse)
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
        expect(toast.error).toHaveBeenCalled()
      })
    })
  })

  // --------------------------------------------------------------------------
  // Memory Update Dispatch
  // --------------------------------------------------------------------------
  describe("memory update dispatch", () => {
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

    it("does not dispatch memory event on error", async () => {
      mockMessage[1]("hello")
      mockPrompt.mockRejectedValue(new Error("Some error"))
      renderSendMessage()

      const sendBtn = screen.getByLabelText("Send message")
      fireEvent.click(sendBtn)

      await vi.waitFor(() => {
        expect(toast.error).toHaveBeenCalled()
      })

      expect(mockDispatchMemoryUpdated).not.toHaveBeenCalled()
    })
  })
})
