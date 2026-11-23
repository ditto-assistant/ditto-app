import { queryData } from "@/lib/queryData"
import { scopeSurfaceDraft } from "@/lib/surfaceDraftSession"
import { useChatQueueSnapshot } from "@/lib/chatQueueSnapshot"
import { registerComposerLiveEntry } from "@/lib/liveDockObstacles"
import {
  queuedTrajectoryControl,
  readTrajectoryControl,
} from "@/lib/trajectoryControl"
import { compactionEntryKey } from "@/api/threadCompaction"
import {
  CompactionDrawerEntry,
  CompactionSummaryDialog,
} from "@/components/chat/ThreadCompactionGhost"
import { useThreadCompactions } from "@/hooks/useThreadCompaction"
import { AgentSkillsSchema, agentSkillsUrl } from "@/api/agentSkills"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { createHotkey } from "@/lib/hotkeys"
import {
  AWAY_DIGEST_MAX_WAIT_MS,
  awayDigestHoldsFocus,
  awayDigestMessage,
  awayDigestPending,
} from "@/lib/awayDigest"
import { useQuery, useQueryClient } from "@tanstack/solid-query"
import { App } from "@capacitor/app"
import {
  activeGraphTargetMatches,
  useActiveGraphKgID,
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import {
  missingSpaceReason,
  useActiveArchivedSpaceLookup,
} from "@/hooks/useSpaceArchive"
import {
  AlertTriangle,
  AtSign,
  AudioLines,
  Bot,
  Brain,
  Camera,
  ChevronDown,
  Coins,
  CornerDownRight,
  FileText,
  GripVertical,
  KeyRound,
  Layers,
  Loader2,
  Mic,
  MoreHorizontal,
  Navigation,
  Paperclip,
  Pencil,
  Sparkles,
  Square,
  Trash2,
  X,
} from "@/components/shell/AppIcons"
import {
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  flush,
  For,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
  untrack,
} from "solid-js"
import { createStore } from "solid-js"
import { announceStrongestModel } from "@/lib/strongestModelNotice"
import { toast } from "@/lib/toast"
import { notePromptSent } from "@/lib/promptSent"
import { rememberMessageRenderKey } from "@/lib/messageRenderKeys"
import {
  composerModeFor,
  draftStateFor,
  removeAttachment,
  sendControlFor,
  turnIsBusy,
  turnStateFor,
} from "@/lib/chat/composerMachines"
import { createComposerField } from "@/lib/chat/composerField"
import { registerAccountTransitionParticipant } from "@/lib/accountTransition"
import {
  actionDraftRecoveryRevision,
  rememberActionDraftRecovery,
  takeActionDraftRecoveries,
} from "@/lib/actionDraftRecovery"
import {
  rememberTransitionInput,
  retainPendingSessionDraft,
  takeTransitionInput,
  type TransitionInputScope,
} from "@/lib/draftSessionRetention"
import { AgentArtifactSchema } from "@/api/agentArtifacts"
import {
  FLAG_CHAT_PLACEMENT,
  FLAG_CODE_TASK_FOLLOWUPS,
  FLAG_DOCX_ARTIFACTS,
  FLAG_GEN_UI,
} from "@/api/features"
import {
  type ConversationSurfaceContext,
  TEMPORARY_CHAT_SURFACE_CONTEXT,
} from "@/api/sessions"
import {
  CHAT_COMMAND_CAPABILITY,
  CHAT_QUEUE_REORDER_CAPABILITY,
  CHAT_QUEUE_STEER_CAPABILITY,
  type ChatSocketClient,
  type ChatSocketEvent,
  chatSocketRoutesAvailable,
  isCommandInProgress,
  isDefinitiveCommandRejection,
  isUnknownCommandOutcome,
  listChatMessagesREST,
  newClientMessageID,
} from "@/api/chatSocket"
import {
  HELD_STOP_NAME_WAIT_MS,
  TURN_ACCEPTANCE_GRACE_MS,
  TURN_RECONCILE_MS,
  type TurnAcceptanceWatch,
  watchTurnAcceptance,
} from "@/lib/chatTurnAcceptance"
import {
  type ArtifactPresentedEventData,
  cancelPrompt,
  getPromptRequestContext,
  getStreamStatus,
  prompt,
  type PromptContextMention,
  type PromptV2Content,
} from "@/api/LLM"
import { getSubscriptionTiers } from "@/api/subscriptions"
import { deleteConversation } from "@/api/userContent"
import {
  loadPendingDeletesForAccount,
  type PendingDeleteScope,
  setPendingDeleteHost,
} from "@/lib/pendingMessageDeletes"
import { AttachmentUploadOfflineError } from "@/lib/attachmentUploads"
import {
  composerAttachmentUploads,
  subscribeComposerAttachmentUploads,
  UnsupportedDocumentTypeError,
  type UploadedAudio,
  type UploadedDocument,
} from "@/lib/composerAttachmentUploads"
import { chatHeldForConsent } from "@/components/onboarding/conversationalOnboardingState"
import AudioControlsOverlay from "@/components/AudioControlsOverlay"
import { ComposerMentionOverlay } from "@/components/ComposerMentionOverlay"
import { ArtifactMentionPreview } from "@/components/ArtifactMentionPreview"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import AgentMessageLabel from "@/components/chat-message/AgentMessageLabel"
import { ContextMentionText } from "@/components/ContextMentionText"
import { ModelSwitchModal } from "@/components/modals/ModelSwitchModal"
import InlineVoiceRecorder from "@/components/InlineVoiceRecorder"
import { ProviderKeyRecoveryDialog } from "@/components/ProviderKeyRecoveryDialog"
import { UsageLimitDialog } from "@/components/UsageLimitDialog"
import { useTheme } from "@/components/theme-provider"
import { BrandIcon } from "@/components/shell/Brand"
import ComposerFrame from "@/components/shell/ComposerFrame"
import {} from "@/components/files/cardSurfaceState"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Card,
  CardAction,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Textarea } from "@/components/ui/textarea"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import {
  type ComposeSubmitReceipt,
  useComposeContext,
} from "@/contexts/ComposeContext"
import { msg, T, useT, Var } from "@/i18n"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { liveDockObstacleRef } from "@/lib/liveDockObstacles"
import { LiveModeButton } from "@/components/live/LiveModeDock"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useAudioInputAvailability } from "@/hooks/useAudioInputAvailability"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useFeature } from "@/hooks/useFeatures"
import { BittensorInferenceIndicator } from "@/components/chat/BittensorInferenceIndicator"
import { PixelCompanion } from "@/components/chat/PixelCompanion"
import { storedPaperLook } from "@/components/shell/PaperAvatar"
import { PIXEL_PALETTES, pixelLookFor } from "@/components/shell/PixelAvatar"
import { applyChatEmoteEvent } from "@/lib/chatEmote"
import { pixelStageKeyFor } from "@/lib/pixelStage"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useThreads } from "@/hooks/useThreads"
import { useCameraAvailability } from "@/hooks/useCameraAvailability"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import {
  type RollbackData,
  useConversationHistory,
} from "@/hooks/useConversationHistory"
import { useEnterKeyBehavior } from "@/hooks/useEnterKeyBehavior"
import { useMediaViewer } from "@/hooks/useImageViewer"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { ModalId, useModal } from "@/hooks/useModal"
import {
  mainSurface,
  requestMainAgent,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { requestAgentTasksContextual } from "@/hooks/useAgentTaskNavigation"
import {
  clearPendingAgentThread,
  pendingAgentThread,
} from "@/hooks/usePendingAgentThread"
import { createChatAgentThread, ensureSpaceMain } from "@/api/chatAgents"
import {
  CONVERSATION_START_HOME,
  type ConversationStart,
} from "@/lib/conversationStart"
import { isAutoModel } from "@/lib/autoModel"
import { createHomePlacementPrefetch } from "@/lib/homePlacementPrefetch"
import { mainAgentDisplayName } from "@/lib/mainAgentIdentity"
import {
  cancelQueuedConversationMoveIf,
  conversationMoveScope,
  queueConversationMove,
  queuedConversationMove,
} from "@/lib/queuedConversationMove"
import { generateThreadTitle } from "@/api/threadTitles"
import {
  markThreadTitlePending,
  resolveThreadTitlePending,
} from "@/hooks/useThreadTitlePending"
import { useLLMModelDetails } from "@/hooks/useModelDetails"
import { useResourceBilling } from "@/hooks/useResourceBilling"
import { manualModelAccess } from "@/api/billingResources"
import { useSavedKeys } from "@/hooks/useKeyStorage"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useReadAloud } from "@/hooks/useReadAloud"
import { useUser } from "@/hooks/useUser"
import {
  agentArtifactKeys,
  useAgentMentionArtifacts,
} from "@/hooks/useAgentArtifacts"
import { track } from "@/lib/analytics"
import { ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST } from "@/lib/androidModeration"
import { isArtifactAssistantStreamActive } from "@/lib/artifactAssistantStream"
import {
  activeThreadChatTopicForGraph,
  applyQueueMessageEvent,
  chatHistoryToQueueState,
  chatQueueKey,
  type ChatQueueState,
  isTerminalQueueMessage,
  MAIN_SESSION_ID,
  planQueueMessage,
  promptStatusComposerIntent,
  promptStatusThreadWaiting,
  STOPPED_REPLY_MESSAGE,
} from "@/lib/chatSocketBridge"
import {
  clearTurnStopRequested,
  markTurnStopRequested,
} from "@/lib/stopRequestedTurns"
import {
  beginChatQueueEdit,
  cancelChatQueueMessage,
  type ChatQueueSocketAck,
  claimChatQueueMessage,
  editChatQueueMessage,
  enqueueChatQueueMessage,
  pauseChatQueue,
  releaseChatQueueEdit,
  renewChatQueueEdit,
  reorderChatQueueMessage,
  steerChatQueueMessage,
  steerInlineChatQueueMessage,
} from "@/lib/chatQueueTransport"
import { parseDittoLink } from "@/lib/ditto-links"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { handleLineBoundaryKeyDown } from "@/lib/lineBoundaryKeys"
import { mcpServerMentionOptions } from "@/lib/mcpServerMentionOption"
import {
  mentionAllowedByPolicy,
  mentionPolicyTarget,
  mentionToolPolicy,
  mergeAppMentionOptions,
} from "@/lib/mentionToolPolicy"
import { dispatchMemoryUpdated } from "@/lib/memoryEvents"
import {
  chatAppProviderIsSelected,
  type ChatAppRecallPreference,
  pruneChatAppRecallPreference,
  readChatAppRecallPreference,
  selectedChatAppProviders,
  toggleChatAppProvider,
  writeChatAppRecallPreference,
} from "@/lib/memorySourcePreferences"
import { onGenUIResponse } from "@/lib/genUIEvents"
import {
  type LivePromptControl,
  onLivePromptRequest,
} from "@/lib/livePromptEvents"
import {
  createAsideQueue,
  restoreAsideList,
  restoreAsideText,
  runAside,
} from "@/lib/composerAside"
import { notifyError, onErrorFeedbackRequest } from "@/lib/errors"
import { onRetryReplyRequest } from "@/lib/retryReply"
import { activeBotFor } from "@/components/shell/activeBot"
import { registerGenUIAnswer } from "@/lib/genUIAnswers"
import {
  type GenUIProvenance,
  recordGenUIProvenance,
} from "@/lib/genUIProvenance"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { usePromptAutocomplete } from "@/hooks/usePromptAutocompletePreference"
import { usePromptSuggestions } from "@/hooks/usePromptSuggestions"
import { PromptSuggestionGhost } from "@/components/composer/PromptSuggestionGhost"
import {
  CODE_NEW_TASK_DRAFT_AGENT,
  codeTaskDraft,
  codeTaskStarting,
  registerCodeTaskResubmit,
  setCodeTaskDraft,
  setCodeTaskStarting,
  startCodeTaskFromComposer,
} from "@/components/code/codeComposer"
import { codeStartViewActive } from "@/components/code/codeModeState"
import { CodeComposerWorkspace } from "@/components/code/CodeComposerWorkspace"
import { activeCodeThreadId, rememberCodeThread } from "@/lib/codeThreads"
import { cancelAgentJob, listAgentJobs } from "@/api/agentJobs"
import {
  cancellationWasConfirmed,
  type ComposerRevision,
  createComposerRevisionTracker,
} from "@/lib/composerSubmissionRecovery"
import { TEMPORARY_CHAT_DRAFT_AGENT_ID } from "@/lib/composerDrafts"
import {
  requestTemporaryChatSend,
  requestTemporaryChatStop,
  temporaryChatAttachmentRestore,
  type TemporaryChatAttachments,
  temporaryChatStreaming,
} from "@/components/shell/temporaryChatComposer"
import { activeTemporaryChatID } from "@/lib/temporaryChats"
import {
  type A2UIClientAction,
  A2UIClientActionSchema,
} from "@/components/chat-message/genUIProtocol"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import {
  keyboardShortcut,
  registerableKeyboardShortcut,
  shortcutAriaKeyShortcuts,
} from "@/lib/keyboardShortcuts"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { reasoningLevelsForModel } from "@/lib/model-reasoning"
import { cn, isDocxFile, validateFileSizeCallback } from "@/lib/utils"
import {
  AttachmentUploadStatus,
  AttachmentUploadSummaryLine,
} from "@/components/composer/AttachmentUploadStatus"
import { summarizeAttachmentUploads } from "@/lib/attachmentUploadSummary"
import { ComposerAttachMenu } from "@/components/composer/ComposerAttachMenu"
import {
  type AttachmentRouting,
  type AttachmentRoutingCapabilities,
  documentContentTypeFor,
  needsDocxValidation,
  routeAttachmentFiles,
  validateDocxDocuments,
} from "@/lib/attachmentRouting"
import { getModelIcon } from "@/lib/vendor-utils"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { createQueryProjection } from "@/lib/createQueryProjection"
import {
  type MentionOption,
  RepoMentionPopover,
} from "@/components/RepoMentionPopover"
import { useAgentTools } from "@/hooks/useAgentTools"
import { useThreadToolPolicy } from "@/hooks/useThreadToolPolicy"
import { useArtifactOwnerAgents } from "@/hooks/useChatAgents"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useRecipesList } from "@/hooks/useRecipes"
import { useGitHubRepos, useGitHubStatus } from "@/hooks/useGitHub"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { useNativeApps } from "@/hooks/useNativeApps"
import type { MCPServer } from "@/api/mcpServers"
import {
  activeComposerContextMentions,
  activeContextMentions,
  addComposerMention,
  appMentionToken,
  artifactMentionToken,
  type ComposerContextMention,
  composerMentionDisplayToken,
  fuzzyFileScore,
  githubRepoMentionToken,
  removeComposerMentionBeforeCaret,
  serializeComposerMentions,
  workflowMentionToken,
} from "@/lib/contextMentions"
import {
  findMemoryLinks,
  memoryComposerMentions,
  memoryMentionToken,
  type PastedMemoryLink,
  type PastedSegment,
  pasteMemoryLinks,
  revertPastedMemoryLink,
} from "@/lib/memoryLinks"
import {
  ensureConversationMemoryShare,
  getMemoryShare,
} from "@/api/memoryShares"
import { memoryShareQueryKey } from "@/hooks/useMemoryShare"
import { provideCard } from "@/a2ui/providers/live"
import { useTaskCards } from "@/components/chat-message/useTaskCards"
import { useSimulatorGate } from "@/simulator/useSimulatorGate"
import type { AudioMimeType } from "@/types/content"
import {
  getErrorStatus,
  getModerationBlockedCategories,
  getModerationBlockedPairID,
  isGeneratedOutputModerationBlock,
  isModerationBlockedError,
  isProviderKeyUndecryptableError,
  isUsageAccessError,
} from "@/types/errors"
import type { Model, Vendor } from "@/types/llm"
import type { ReasoningEffort } from "@/api/userPreferences"

declare global {
  interface Window {
    __dittoDesktopInitialComposerAutofocusDone?: boolean
    __dittoInitialComposerFocusRequest?: {
      surface: ReturnType<typeof mainSurface>
      threadId: string | null
      kgID: string | undefined
      expiresAt: number | null
      focusedTextarea?: HTMLTextAreaElement
      detached?: boolean
    }
    __dittoComposerFocusLeaseUntil?: number
  }
}

interface FailedComposerSubmission {
  id: number
  uid: string
  accountVersion: number
  scope: string
  data: RollbackData
  mentions: ComposerContextMention[]
}
// Keep File objects and failed attempts through a composer remount in this tab.
// This is deliberately separate from the current editable/server draft.
const [failedComposerSubmissions, setFailedComposerSubmissions] = createSignal<
  FailedComposerSubmission[]
>([])
let failedComposerSubmissionID = 0

const COMPOSER_FOCUS_LEASE_MS = 5_000

// Treat a recently typed desktop composer as the focus owner long enough for
// lazy picker/query work or a transient remount to finish. Intentional focus
// moves cancel the lease in the pointer/blur handlers below.
const renewComposerFocusLease = () => {
  window.__dittoComposerFocusLeaseUntil = Date.now() + COMPOSER_FOCUS_LEASE_MS
}

const clearComposerFocusLease = () => {
  delete window.__dittoComposerFocusLeaseUntil
}

const hasComposerFocusLease = () =>
  (window.__dittoComposerFocusLeaseUntil ?? 0) > Date.now()

const QUEUE_AUTO_RUN_DELAY_MS = 1000
const QUEUE_REORDER_COOLDOWN_MS = 3000
const QUEUE_REORDER_HEARTBEAT_MS = 1000
const QUEUE_DRAG_HOLD_DELAY_MS = 180
const QUEUE_DRAG_MOVE_THRESHOLD_PX = 4
const QUEUE_DRAG_SETTLE_MS = 200

interface QueueDragRowLayout {
  height: number
  top: number
}

interface QueueDragLayout {
  gap: number
  rows: Record<string, QueueDragRowLayout>
  sourceOrder: string[]
}

interface QueuePauseRequest {
  messageID: string
  promise: Promise<boolean>
}

export const queuedPromptMetadata = (
  input: PromptV2Content[],
  kgID: string,
  skipMemories = false,
  a2uiAction?: A2UIClientAction,
  surfaceContext?: ConversationSurfaceContext,
  memorySourceProviders: string[] = [],
  contextMentions: PromptContextMention[] = [],
  conversationStart?: ConversationStart,
  orchestrationUserID?: string,
  voiceAgent = false
) => ({
  input,
  // Explicitly persist the active workspace, including the empty Personal Main
  // sentinel. Omitting main lets a reused queue shell inherit a stale company
  // graph when the background worker reconstructs the prompt.
  kgID,
  requestContext: getPromptRequestContext(),
  ...(skipMemories ? { skipMemories: true } : {}),
  ...(memorySourceProviders.length > 0 ? { memorySourceProviders } : {}),
  ...(contextMentions.length > 0 ? { contextMentions } : {}),
  ...(a2uiAction ? { a2uiAction } : {}),
  ...(surfaceContext ? { surfaceContext } : {}),
  // Where the user began this turn when that was not inside its thread. The
  // worker carries it onto the saved pair, which is what draws the feed's
  // "new conversation" divider after a reload.
  ...(conversationStart ? { conversationStart } : {}),
  // Live Mode's Voice Agent sent this turn (@/lib/voiceAgentMessage); the
  // worker records it on the saved pair so the feed can label it.
  ...(voiceAgent ? { voiceAgent: true } : {}),
  ...(orchestrationUserID &&
  !a2uiAction &&
  !surfaceContext &&
  input.every((part) => part.type === "text") &&
  readTrajectoryControl(orchestrationUserID, kgID)
    ? { orchestration: readTrajectoryControl(orchestrationUserID, kgID) }
    : {}),
})

type UploadProgressState = {
  current: number
  total: number
  currentFile: string
}

type UploadFailure = {
  label: string
  message: string
}

class MessageEditDeletionError extends Error {
  constructor(
    message = "Couldn't update that message. The original is unchanged."
  ) {
    super(message)
    this.name = "MessageEditDeletionError"
  }
}

class WorkspaceChangedDuringSubmitError extends Error {
  constructor() {
    super(
      "Workspace changed before the message was sent. Your draft is kept with its original chat; review it before sending again."
    )
    this.name = "WorkspaceChangedDuringSubmitError"
  }
}

type ModelButtonState = "loading" | "error" | "ready"

const LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS = 8_000
function formatMarkdownPasteFilename(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `pasted-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.md`
}

function nextTextareaValueLength(
  currentValue: string,
  pastedText: string,
  target: EventTarget | null
): number {
  if (
    typeof HTMLTextAreaElement === "undefined" ||
    !(target instanceof HTMLTextAreaElement)
  ) {
    return currentValue.length + pastedText.length
  }
  const start = target.selectionStart ?? currentValue.length
  const end = target.selectionEnd ?? currentValue.length
  return currentValue.length - Math.max(end - start, 0) + pastedText.length
}

class UploadFailureError extends Error {
  constructor(
    public readonly failures: UploadFailure[],
    message = buildUploadFailureToast(failures)
  ) {
    super(message)
    this.name = "UploadFailureError"
  }
}

function getUploadLabel(item: string | File, fallbackLabel: string): string {
  return item instanceof File && item.name ? item.name : fallbackLabel
}

function normalizeUploadFailureReason(reason: unknown): string {
  const rawMessage = reason instanceof Error ? reason.message : String(reason)
  const message = rawMessage.replace(/^Failed to upload file:\s*/i, "").trim()
  const lowerMessage = message.toLowerCase()
  const status = getErrorStatus(reason)

  if (
    lowerMessage.includes("file size exceeds") ||
    status === 413 ||
    (status === 400 && lowerMessage.includes("file size exceeds"))
  ) {
    return "file is too large to upload"
  }
  if (status === 402 || lowerMessage.includes("http 402")) {
    return "payment required"
  }
  if (
    status === 401 ||
    lowerMessage.includes("http 401") ||
    lowerMessage.includes("user not logged in")
  ) {
    return "please sign in again"
  }
  if (
    status === 403 ||
    lowerMessage.includes("http 403") ||
    lowerMessage.includes("permission denied")
  ) {
    return "permission denied"
  }
  if (status === 429 || lowerMessage.includes("http 429")) {
    return "too many requests"
  }
  if (lowerMessage.includes("failed to fetch")) {
    return "network connection lost"
  }
  if (lowerMessage.includes("timed out") || lowerMessage.includes("timeout")) {
    return "upload timed out"
  }
  if (lowerMessage.includes("quota")) {
    return "storage quota exceeded"
  }
  return message
}

function summarizeSettledUploads<T>(
  results: PromiseSettledResult<T>[],
  items: Array<string | File>,
  label: string
): {
  successes: T[]
  failures: UploadFailure[]
} {
  const successes: T[] = []
  const failures: UploadFailure[] = []

  results.forEach((result, index) => {
    if (result.status === "fulfilled") {
      successes.push(result.value)
      return
    }

    failures.push({
      label: getUploadLabel(items[index]!, `${label} ${index + 1}`),
      message: normalizeUploadFailureReason(result.reason),
    })
  })

  return { successes, failures }
}

function buildUploadFailureToast(failures: UploadFailure[]): string {
  if (failures.length === 0) return ""
  if (failures.length === 1) {
    return `1 file failed to upload: ${failures[0]!.label} (${failures[0]!.message})`
  }

  const preview = failures
    .slice(0, 2)
    .map(({ label, message }) => `${label} (${message})`)
    .join(", ")
  const remainingCount = failures.length - 2

  return remainingCount > 0
    ? `${failures.length} files failed to upload: ${preview}, +${remainingCount} more`
    : `${failures.length} files failed to upload: ${preview}`
}

function isInvalidAgentChatRequestError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error)
  return message.toLowerCase().includes("invalid agent chat request")
}

/** Max time to wait for the server to ack an enqueue before treating it failed. */
const ENQUEUE_ACK_TIMEOUT_MS = 10_000

const MEMORY_RECALL_STORAGE_KEY = "ditto-memory-recall"
const MEMORY_RECALL_ON_MESSAGE = msg("Automatic memory recall is on")
const MEMORY_RECALL_OFF_MESSAGE = msg(
  "Automatic recall is off — recent chat stays available; ask Ditto to search memory anytime"
)

function readMemoryRecallPreference(): boolean {
  try {
    return localStorage.getItem(MEMORY_RECALL_STORAGE_KEY) !== "off"
  } catch {
    return true
  }
}

function writeMemoryRecallPreference(enabled: boolean): void {
  try {
    localStorage.setItem(MEMORY_RECALL_STORAGE_KEY, enabled ? "on" : "off")
  } catch {
    // The current page can still honor the preference when storage is blocked.
  }
}

/**
 * Resolve when the server ACKS an enqueue for `clientMessageID` (its `message`
 * echo arrives), reject on a matching `error` frame or after a timeout. The
 * socket's `enqueue` only reports that the frame was written locally — it never
 * reflects a server-side rejection — so the composer waits on this before
 * claiming success. Registered BEFORE the enqueue is sent so a fast echo isn't
 * missed.
 */
function waitForEnqueueAck(
  client: ChatSocketClient,
  clientMessageID: string,
  timeoutMs = ENQUEUE_ACK_TIMEOUT_MS
): ChatQueueSocketAck {
  let settled = false
  let dispose: (() => void) | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  const promise = new Promise<void>((resolve, reject) => {
    const finish = (run: () => void) => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      dispose?.()
      run()
    }
    timer = setTimeout(
      () =>
        finish(() =>
          reject(new Error("Timed out waiting for the server to confirm."))
        ),
      timeoutMs
    )
    dispose = client.onEvent((event) => {
      if (event.clientMessageID !== clientMessageID) return
      if (event.type === "error") {
        finish(() =>
          reject(new Error(event.error || "The server rejected your message."))
        )
        return
      }
      if (event.type === "message") finish(resolve)
    })
  })

  return {
    promise,
    cancel: () => {
      if (settled) return
      settled = true
      if (timer) clearTimeout(timer)
      dispose?.()
    },
  }
}

interface SendMessageProps {
  onCameraOpen: () => void
  onImageCapture: (handler: (imageDataURL: string) => void) => void
}

/** How long typing must pause on Home before the draft's placement is asked. */
const HOME_PLACEMENT_PREFETCH_DEBOUNCE_MS = 400

/** How long an accepted stop may wait for its terminal frame before Stop is
 * offered again. */
const STOP_TERMINAL_GRACE_MS = 10_000

/** How long a send the server accepted into the queue may hold the turn at
 * Submitting without any frame for it (start, finish, error). After that the
 * composer stops claiming a turn it cannot see. */
const SUBMIT_HANDOFF_GRACE_MS = 15_000

/** How long a lone queued row, with nothing running or waiting beside it, is
 * read as a turn the server is about to start rather than a wait. A preview
 * showed queued -> running within a few hundred ms. */
const ABOUT_TO_START_GRACE_MS = 2_000
// Which mode the composer's attachments belong to, and the saved chat's
// attachments set aside while Temporary mode borrows the composer. Module
// level so a composer remount (the mobile/desktop layout swap) neither loses
// the set-aside attachments nor mistakes the remount for entering a mode.
let composerAttachmentMode: {
  temporary: boolean
  chatID: string | null
} | null = null
let savedChatAttachments: TemporaryChatAttachments | null = null
// The newest restore a composer has seen, applied or not. Module level so a
// restore published while the composer was unmounted (a layout swap) still
// lands on remount, and one already seen never lands twice.
let seenAttachmentRestoreSeq = 0

/** Test hook: forget the composer's attachment mode between tests. */
export function resetComposerAttachmentModeForTests(): void {
  composerAttachmentMode = null
  savedChatAttachments = null
  seenAttachmentRestoreSeq = temporaryChatAttachmentRestore().seq
}

export default function SendMessage(props: SendMessageProps) {
  const t = useT()
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const genUIEnabled = useFeature(FLAG_GEN_UI)
  const chatPlacementEnabled = useFeature(FLAG_CHAT_PLACEMENT)
  useTaskCards()
  const queryClient = useQueryClient()
  const activeGraph = useActiveGraphState()
  const resolvedActiveKgID = useActiveGraphKgID()
  const archivedLookup = useActiveArchivedSpaceLookup()
  const activeKgID = () => activeGraph().kgID
  const composerWriteBlockedReason = () => {
    const graph = activeGraph()
    if (graph.status === "loading") return t(msg("Workspace is still loading"))
    if (graph.status === "missing") {
      // Only a settled non-match is "unavailable": an archived Space says so,
      // and a lookup still running or failed is not reported as gone.
      switch (missingSpaceReason(archivedLookup)) {
        case "archived":
          return t(msg("This Space is archived and read-only"))
        case "checking":
          return t(msg("Workspace is still loading"))
        case "unknown":
          return t(msg("Couldn't check this workspace"))
        default:
          return t(msg("Workspace is unavailable"))
      }
    }
    if (!graph.canWrite) return t(msg("Read-only workspace"))
    return null
  }
  // images/documents/audios are provided by ComposeContext (not local signals)
  // so a composer remount — e.g. LayoutSelector swapping Mobile/Desktop layouts
  // on a viewport/scroll change — no longer discards pending attachments.
  const [isUploading, setIsUploading] = createSignal(false)
  // Store for upload progress - wrapped in { value: T | null } since stores can't be null at top level
  const [uploadProgressStore, setUploadProgressStore] = createStore<{
    value: UploadProgressState | null
  }>({ value: null })
  const uploadProgress = () => uploadProgressStore.value
  // Per-attachment upload state (DITTO-835). Uploads start on attach and live
  // in a module-level queue so a remount keeps them; this revision only tells
  // the chips to re-read it.
  const [attachmentUploadRevision, setAttachmentUploadRevision] = createSignal(
    0,
    { ownedWrite: true }
  )
  onCleanup(
    subscribeComposerAttachmentUploads(() =>
      setAttachmentUploadRevision((revision) => revision + 1)
    )
  )
  const attachmentUploadState = (item: string | File) => {
    attachmentUploadRevision()
    return composerAttachmentUploads.snapshot(item)
  }
  const [isModelSwitchOpen, setIsModelSwitchOpen] = createSignal(false)
  const [isContextMenuOpen, setIsContextMenuOpen] = createSignal(false)
  const [openCompactionKey, setOpenCompactionKey] = createSignal<string | null>(
    null
  )
  const [isRecallMenuOpen, setIsRecallMenuOpen] = createSignal(false)
  const [isContextFocused, setIsContextFocused] = createSignal(false)
  const [memoryRecallEnabled, setMemoryRecallEnabled] = createSignal(
    readMemoryRecallPreference()
  )
  const connections = useConnectorConnections()
  const chatApps = createQueryProjection(() => {
    const seen = new Set<string>()
    return (queryData(connections) ?? [])
      .filter(
        (connection) =>
          connection.status === "active" && !seen.has(connection.provider)
      )
      .map((connection) => {
        seen.add(connection.provider)
        return {
          provider: connection.provider,
          label:
            connection.name ||
            connection.provider.charAt(0).toUpperCase() +
              connection.provider.slice(1),
          logoKey: connection.logoKey || connection.provider,
        }
      })
  })
  const [chatAppRecall, setChatAppRecall] =
    createSignal<ChatAppRecallPreference>(readChatAppRecallPreference())
  const setRecallEnabled = (next: boolean) => {
    setMemoryRecallEnabled(next)
    writeMemoryRecallPreference(next)
    toast.info(t(next ? MEMORY_RECALL_ON_MESSAGE : MEMORY_RECALL_OFF_MESSAGE))
  }
  const setChatAppRecallPreference = (next: ChatAppRecallPreference) => {
    setChatAppRecall(next)
    writeChatAppRecallPreference(next)
  }
  createEffect(
    () => [connections.isSuccess, queryData(connections), chatAppRecall()],
    () => {
      if (!connections.isSuccess) return
      const preference = chatAppRecall()
      const disconnectedProviders = new Set(
        (queryData(connections) ?? [])
          .filter((connection) => connection.status === "disconnected")
          .map((connection) => connection.provider)
      )
      const next = pruneChatAppRecallPreference(
        preference,
        preference.providers.filter(
          (provider) => !disconnectedProviders.has(provider)
        )
      )
      if (next !== preference) setChatAppRecallPreference(next)
    }
  )
  const memorySourceProviders = (): string[] =>
    memoryRecallEnabled() ? selectedChatAppProviders(chatAppRecall()) : []
  const toggleChatAppRecall = (provider: string, enabled: boolean): void => {
    setChatAppRecallPreference(
      toggleChatAppProvider(
        chatAppRecall(),
        provider,
        enabled,
        chatApps().map((app) => app.provider)
      )
    )
  }
  const recallMenuItems = () => (
    <>
      <DropdownMenuCheckboxItem
        class="min-h-11"
        checked={memoryRecallEnabled()}
        onChange={setRecallEnabled}
      >
        <T>Automatic recall</T>
      </DropdownMenuCheckboxItem>
      <DropdownMenuSeparator />
      <DropdownMenuGroup>
        <DropdownMenuLabel>
          <T>Chats in other Spaces</T>
        </DropdownMenuLabel>
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() =>
            setChatAppRecallPreference({ mode: "all", providers: [] })
          }
        >
          <T>Use all connected chats</T>
        </DropdownMenuItem>
        <DropdownMenuItem
          class="min-h-11"
          onSelect={() =>
            setChatAppRecallPreference({ mode: "none", providers: [] })
          }
        >
          <T>Don't use chats elsewhere</T>
        </DropdownMenuItem>
        <Show
          when={chatApps().length > 0}
          fallback={
            <DropdownMenuItem class="min-h-11" disabled>
              <T>No chats connected</T>
            </DropdownMenuItem>
          }
        >
          <DropdownMenuSeparator />
          <For each={chatApps()}>
            {(app) => (
              <DropdownMenuCheckboxItem
                class="min-h-11"
                checked={chatAppProviderIsSelected(
                  chatAppRecall(),
                  app.provider
                )}
                onChange={(enabled) =>
                  toggleChatAppRecall(app.provider, enabled)
                }
              >
                <ConnectorLogo logoKey={app.logoKey} size={16} />
                <span>{app.label}</span>
              </DropdownMenuCheckboxItem>
            )}
          </For>
        </Show>
      </DropdownMenuGroup>
    </>
  )
  const [modelSwitchReturnFocusTo, setModelSwitchReturnFocusTo] =
    createSignal<HTMLElement | null>(null)
  // The drawer, picker and summary are overlays above the composer, so opening
  // one never resizes the feed and nothing here touches its scroll position.
  // The flush lands the panel's DOM before any focus move that follows.
  const updateModelDrawerLayout = (action: () => void): void => {
    action()
    flush()
  }
  const openModelSwitch = (
    entry: "inline" | "keyboard_shortcut",
    returnFocusTo: HTMLElement | null
  ) => {
    track("settings", {
      action: "view",
      context: "model",
      entry,
    })
    updateModelDrawerLayout(() => {
      setOpenCompactionKey(null)
      setModelSwitchReturnFocusTo(returnFocusTo)
      setIsModelSwitchOpen(true)
    })
  }
  const closeModelSwitch = () => {
    const target = modelSwitchReturnFocusTo()
    updateModelDrawerLayout(() => {
      if (target === modelContextTriggerRef) setIsContextFocused(true)
      if (isMobileModelPickerOpen()) target?.focus({ preventScroll: true })
      setIsModelSwitchOpen(false)
    })
    requestAnimationFrame(() => {
      if (target?.isConnected) target.focus({ preventScroll: true })
      setModelSwitchReturnFocusTo(null)
    })
  }
  createHotkey(
    () => registerableKeyboardShortcut("switch-model"),
    () => {
      if (isUploading() || isModelSwitchOpen()) return

      const activeElement = document.activeElement
      openModelSwitch(
        "keyboard_shortcut",
        activeElement instanceof HTMLElement ? activeElement : null
      )
    },
    { ignoreInputs: false }
  )
  const [isDragOver, setIsDragOver] = createSignal(false)
  const [isInternalDragActive, setIsInternalDragActive] = createSignal(false)
  const [isVoiceRecording, setIsVoiceRecording] = createSignal(false)
  const [voiceRecordingIntent, setVoiceRecordingIntent] = createSignal<
    "audio" | "dictation"
  >("audio")
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textAreaRef!: HTMLTextAreaElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let modelContextTriggerRef!: HTMLButtonElement
  const toggleModelDrawer = (): void => {
    if (isMobileModelPickerOpen()) {
      closeModelSwitch()
      return
    }
    updateModelDrawerLayout(() => {
      setOpenCompactionKey(null)
      const opening = !isContextMenuOpen()
      if (opening) setIsRecallMenuOpen(false)
      setIsContextMenuOpen(opening)
    })
  }
  const closeModelDrawer = (): void => {
    updateModelDrawerLayout(() => {
      setIsContextFocused(true)
      modelContextTriggerRef?.focus({ preventScroll: true })
      setIsContextMenuOpen(false)
    })
  }
  const openComposerModelSwitch = (): void => {
    track("settings", {
      action: "view",
      context: "model",
      entry: "v2-context",
    })
    updateModelDrawerLayout(() => {
      setIsContextMenuOpen(false)
      setModelSwitchReturnFocusTo(modelContextTriggerRef)
      setIsModelSwitchOpen(true)
    })
  }
  let blobUrlsRef: Map<File, string> = new Map()
  let submitInFlight = false
  let submitCancelled = false
  let pendingGenUIAction: A2UIClientAction | undefined
  let pendingGenUIMeta: GenUIProvenance | undefined
  const restoreComposerData = (data: RollbackData | null): boolean => {
    if (!data) return false
    setMessage(data.messageText)
    setImages(data.images)
    setDocuments(data.documents)
    setAudios(data.audios)
    return true
  }

  // Temporary Chats borrow the composer's DOM, not the chat draft behind it.
  // Routing reads and writes at this boundary keeps a temporary draft out of
  // the per-agent draft store while preserving the ordinary chat draft
  // verbatim.
  const composerSurfaces = useSurfaceCoordinator()
  const temporaryComposerActive = (): boolean => mainSurface() === "temporary"
  // Code mode's start view borrows this composer to write a new code task:
  // same mentions, drafts and keyboard as Chats, but submit hands the prompt
  // to the Code surface instead of sending a chat turn (codeComposer.ts).
  const codeComposerAuth = useAuth()
  // Consent first (DITTO-2776): no send path leaves before the person agrees
  // to the current Terms, including before the onboarding gate has decided.
  // Every way this composer sends checks this one boundary: typed submits,
  // asides (Live voice prompts, retries, error feedback), generated-UI card
  // responses and Code tasks.
  const consentHold = (): ComposeSubmitReceipt | null =>
    chatHeldForConsent(codeComposerAuth.user()?.uid)
      ? { status: "blocked", reason: "Agree to the Terms to start chatting." }
      : null
  const surfaceAccountScope = () =>
    `${codeComposerAuth.accountScopedStateVersion()}:${codeComposerAuth.user()?.uid ?? ""}`
  const [appliedCodeSurfaceScope, setAppliedCodeSurfaceScope] = createSignal<
    string | null
  >(null)
  const [appliedTemporarySurfaceScope, setAppliedTemporarySurfaceScope] =
    createSignal<string | null>(null)
  const codeComposerActive = (): boolean =>
    codeStartViewActive(codeComposerAuth.user()?.uid ?? "", activeGraph().kgID)
  // A code task's own thread: the chat composer continues the task through
  // the chat queue (follow-ups, queue, steer), so only the chat-only chrome —
  // model, memory recall, temporary chat, media doors — steps aside.
  const codeThreadComposerActive = (): boolean => {
    const id = activeCodeThreadId()
    return !!id && id === activeThreadId()
  }
  const codeChromeActive = (): boolean =>
    codeComposerActive() || codeThreadComposerActive()
  const codeFollowupsEnabled = useFeature(FLAG_CODE_TASK_FOLLOWUPS)
  // Until the backend runs follow-ups on the task's VM, a message here would
  // reach the ordinary chat agent instead — so hold it, with the reason.
  const codeThreadReplyBlockedReason = (): string | null =>
    codeThreadComposerActive() && !codeFollowupsEnabled()
      ? t(msg("Follow-ups to code tasks are not available yet."))
      : null
  // Memory links become @memory:<shareId> references only where a chat turn
  // resolves them; a code task and a temporary chat send plain text.
  const memoryReferencesEnabled = (): boolean =>
    !temporaryComposerActive() && !codeChromeActive()
  // Like the temporary draft: local-only (a new task has no server thread),
  // account-scoped, re-seeded on hydration without overwriting typed text.
  const codeDraft = useComposerDraft({
    agentID: () => CODE_NEW_TASK_DRAFT_AGENT,
    kgID: () => activeGraph().kgID,
    localOnly: true,
  })
  let lastAppliedCodeDraft: string | null = null
  createEffect(
    () =>
      [
        surfaceAccountScope(),
        codeComposerAuth.user()?.uid ?? "",
        codeDraft.scopeKey(),
        codeDraft.hydration(),
      ] as const,
    ([accountScope, uid, scopeKey, resolved]) => {
      const next = scopeSurfaceDraft("code", uid, untrack(codeTaskDraft))
      if (next.changed) {
        setCodeTaskDraft(next.text)
        lastAppliedCodeDraft = null
      }
      setAppliedCodeSurfaceScope(accountScope)
      if (!scopeKey || !resolved) return
      const identity = `${scopeKey}\u0000${resolved.updatedAt}\u0000${resolved.prompt}`
      if (identity === lastAppliedCodeDraft) return
      lastAppliedCodeDraft = identity
      untrack(() => {
        const current = next.changed ? next.text : codeTaskDraft()
        if (current !== "" && current !== resolved.prompt) return
        setCodeTaskDraft(resolved.prompt)
      })
    }
  )
  /**
   * The Temporary Chats draft, made durable.
   *
   * `localOnly`: a temporary chat has no server thread — the backend writes
   * nothing for it by design, and the drafts endpoint keys on a real thread —
   * so this draft lives in the local mirror of the same store the other
   * composers use. That is enough for what was broken: the draft used to be a
   * bare module signal, so a reload lost it, and because the signal outlives a
   * sign-out it could also carry one account's half-typed message into the
   * next. The mirror is account-scoped, and hydration below re-seeds the
   * signal per account.
   */
  const temporaryDraft = useComposerDraft({
    agentID: () => TEMPORARY_CHAT_DRAFT_AGENT_ID,
    kgID: () => "",
    localOnly: true,
  })
  let lastAppliedTemporaryDraft: string | null = null
  createEffect(
    () =>
      [
        surfaceAccountScope(),
        codeComposerAuth.user()?.uid ?? "",
        temporaryDraft.scopeKey(),
        temporaryDraft.hydration(),
      ] as const,
    ([accountScope, uid, scopeKey, resolved]) => {
      const next = scopeSurfaceDraft(
        "temporary",
        uid,
        untrack(composerSurfaces.temporaryChatDraft)
      )
      if (next.changed) {
        composerSurfaces.setTemporaryChatDraft(next.text)
        lastAppliedTemporaryDraft = null
      }
      setAppliedTemporarySurfaceScope(accountScope)
      if (!scopeKey || !resolved) return
      const identity = `${scopeKey}\u0000${resolved.updatedAt}\u0000${resolved.prompt}`
      if (identity === lastAppliedTemporaryDraft) return
      lastAppliedTemporaryDraft = identity
      untrack(() => {
        // Never over text typed since: the signal already holding something
        // different is newer than anything being restored.
        const current = next.changed
          ? next.text
          : composerSurfaces.temporaryChatDraft()
        if (current !== "" && current !== resolved.prompt) return
        composerSurfaces.setTemporaryChatDraft(resolved.prompt)
      })
    }
  )
  const composerText = (): string =>
    temporaryComposerActive()
      ? composerSurfaces.temporaryChatDraft()
      : codeComposerActive()
        ? codeTaskDraft()
        : message()
  let codeDraftRevision = 0
  const setComposerText = (value: string): void => {
    if (codeComposerActive()) {
      // Only a real change is an edit. Mobile keyboards re-emit the same text
      // (an autocorrect or composition commit as Send blurs the box); counting
      // that as an edit kept a started task's prompt in the composer.
      if (value !== codeTaskDraft()) codeDraftRevision += 1
      setCodeTaskDraft(value)
      if (value === "") codeDraft.discard()
      else codeDraft.save(value)
      return
    }
    if (temporaryComposerActive()) {
      composerSurfaces.setTemporaryChatDraft(value)
      if (value === "") temporaryDraft.discard()
      else temporaryDraft.save(value)
      return
    }
    setMessage(value)
  }
  const appendToComposerText = (text: string): void => {
    if (temporaryComposerActive() || codeComposerActive()) {
      setComposerText(composerText() + text)
      return
    }
    appendToMessage(text)
  }

  // Submission is a DOM event boundary. Capture the value the user can see at
  // that boundary instead of trusting a draft signal that may still reflect a
  // prior graph while Solid finishes a graph/new-chat transition.
  const currentComposerMessage = () =>
    textAreaRef?.isConnected ? textAreaRef.value : composerText()
  // The draft machine's third state: an IME composition is open on the field
  // (Gboard keeps the word being typed open until it is committed).
  const [promptComposing, setPromptComposing] = createSignal(false)
  const compositionWaiters = new Set<() => void>()
  // The field is uncontrolled and has one writer. What the user types stays
  // in the DOM; the draft is written into it only when the two disagree, and
  // never while a composition is open (see composerField).
  const composerField = createComposerField({
    onComposingChange: (composing) => {
      setPromptComposing(composing)
      if (!composing) {
        for (const resolve of compositionWaiters) resolve()
        compositionWaiters.clear()
      }
    },
  })
  // The uncontrolled field can still display the previous account's text
  // after auth changes and before the draft writer runs.
  let composerFieldAccountScope: string | null = null
  let composerFieldInputKey: string | null = null
  const [accountTransitionMasked, setAccountTransitionMasked] =
    createSignal(false)
  let transitionSourceScope: string | null = null
  const [transitionInputRevision, setTransitionInputRevision] = createSignal(0)
  let accountIsolation: {
    scope: string
    owners: number
    field: HTMLTextAreaElement | undefined
    value: string
    wasMasked: boolean
    previousSourceScope: string | null
  } | null = null
  let composerDisposed = false
  const accountDraftRestores = new Map<
    () => void,
    {
      scope: string
      identity: string
      deferred: boolean
      release: () => void
      orphan: () => void
    }
  >()
  const [deferredRestoreRevision, setDeferredRestoreRevision] = createSignal(0)
  const registerAccountDraftRestore = (
    restore: () => void,
    hasDraft: boolean,
    orphan: () => void
  ) => {
    if (!hasDraft) return () => {}
    accountDraftRestores.set(restore, {
      scope: activeComposerAccountScope(),
      identity: actionDraftIdentity(),
      deferred: false,
      orphan,
      release: retainPendingSessionDraft(authUser()?.uid, () => {
        accountDraftRestores.delete(restore)
      }),
    })
    return () => {
      const record = accountDraftRestores.get(restore)
      if (!record) return
      accountDraftRestores.delete(restore)
      record.release()
    }
  }
  const deferAccountDraftRestore = (restore: () => void) => {
    const record = accountDraftRestores.get(restore)
    if (!record) return
    record.deferred = true
    setDeferredRestoreRevision((value) => value + 1)
  }
  // Set by the textarea's ref. Tracked so a field the user has not typed in
  // yet is brought back to the draft if anything (the Textarea wrapper's own
  // initial value) wrote over it after the ref ran.
  const [composerFieldElement, setComposerFieldElement] = createSignal<
    HTMLTextAreaElement | undefined
  >(undefined)
  // (The effect that writes the draft into the field runs after
  // useComposeContext below: its compute reads `message` immediately.)
  const liveMode = useLiveMode()
  const modelBilling = useResourceBilling(() => activeGraph().companyID)
  const savedKeys = useSavedKeys()
  // Plans without manual models still run a model their own key serves.
  const modelAccess = () =>
    manualModelAccess(modelBilling.snapshot(), savedKeys())
  const preferences = useModelPreferences(
    () => (activeGraph().companyID ? activeGraph().kgID : undefined),
    () => modelAccess() === "auto"
  )
  const storedFusion = useFusionModels(
    () => (activeGraph().companyID ? activeGraph().kgID : undefined),
    // Fail closed until billing resolves: no snapshot means no mutation access.
    () => modelBilling.snapshot() !== undefined && modelAccess() === "all"
  )
  const fusion = {
    ...storedFusion,
    get isPending() {
      return storedFusion.isPending
    },
    // Display the retained selection during a billing refresh. Mutation access
    // remains fail closed in useFusionModels above; execution is server-gated.
    enabled: () =>
      (modelBilling.snapshot() === undefined || modelAccess() === "all") &&
      storedFusion.enabled(),
  }
  const { enterKeyBehavior } = useEnterKeyBehavior()
  // Reactive model name — keep as primitive for proper SolidJS reactivity
  const currentModelName = () => {
    if (preferences.isLoading || preferences.isError) return undefined
    return preferences.preferences?.mainModel
  }
  const currentModelQuery = useLLMModelDetails(
    () => currentModelName() as Model | undefined
  )
  const isCurrentModelLoading = createMemo(() => currentModelQuery.isPending)
  const currentModelDetails = createQueryProjection(() => {
    if (currentModelQuery.isPending || currentModelQuery.isError)
      return undefined
    return queryData(currentModelQuery)
  })
  let lastMissingModelFallback = ""
  createEffect(
    () => [
      currentModelName(),
      currentModelQuery.isError,
      preferences.isPending,
    ],
    () => {
      const modelName = currentModelName()
      if (
        !modelName ||
        !currentModelQuery.isError ||
        preferences.isPending ||
        modelName === DEFAULT_PREFERENCES.mainModel ||
        // Auto is not a catalog model. A failure to load its details is the
        // base model's catalog failing, not a reason to take the user off Auto.
        isAutoModel(modelName) ||
        lastMissingModelFallback === modelName
      ) {
        return
      }
      lastMissingModelFallback = modelName
      preferences.updatePreferences({
        mainModel: DEFAULT_PREFERENCES.mainModel,
        reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
      })
    }
  )
  const currentModelButtonState = createMemo<ModelButtonState>(() => {
    if (preferences.isLoading) return "loading"
    if (preferences.isError || !currentModelName()) return "error"
    // Auto's details are the base model's. If those fail to load, Auto is
    // still selected and still works, so it is not shown as a failed model.
    if (currentModelQuery.isError)
      return isAutoModel(currentModelName()) ? "ready" : "error"
    if (isCurrentModelLoading()) return "loading"
    if (!currentModelDetails()) return "loading"
    return "ready"
  })
  const currentModelLabel = createMemo(() => {
    const state = currentModelButtonState()
    if (state === "loading") return t(msg("Loading model"))
    if (state === "error") return t(msg("Model failed to load"))
    const model = currentModelDetails()
    if (!model)
      return isAutoModel(currentModelName()) ? t(msg("Auto")) : t(msg("Model"))
    const route = model.catalogLabel?.trim()
    return route ? `${route} · ${model.displayName}` : model.displayName
  })
  // The prompt needs the model name; provider routing stays in its menu.
  const currentModelDisplayName = createMemo(() =>
    currentModelButtonState() === "ready"
      ? (currentModelDetails()?.displayName ?? currentModelLabel())
      : currentModelLabel()
  )
  const availableReasoningLevels = createMemo(() => {
    const model = currentModelDetails()
    return model ? reasoningLevelsForModel(model) : []
  })
  const currentReasoningEffort = createMemo(
    () => preferences.preferences?.reasoningEffort ?? ""
  )
  const currentReasoningLabel = createMemo(() => {
    const effort = currentReasoningEffort()
    if (!effort) return "Auto"
    return (
      availableReasoningLevels().find((level) => level.value === effort)
        ?.label ?? effort
    )
  })
  const updateReasoningEffort = (effort: ReasoningEffort) => {
    preferences.updatePreferences({ reasoningEffort: effort })
    toast.info(
      effort
        ? `Reasoning set to ${effort === "xhigh" ? "X-High" : effort}`
        : "Reasoning set to automatic"
    )
  }
  const currentModelAriaLabel = createMemo(() => {
    if (fusion.enabled() && fusion.count() > 0) {
      return t(msg("Fusion mode: {{count}} models. Switch model"), {
        count: fusion.count(),
      })
    }
    const state = currentModelButtonState()
    if (state === "loading") return t(msg("Loading selected model"))
    if (state === "error") return t(msg("Selected model failed to load"))
    return t(msg("Switch model: {{model}}"), { model: currentModelLabel() })
  })
  const currentModelTooltip = createMemo(() => {
    if (fusion.enabled() && fusion.count() > 0) {
      return t(msg("Fusing {{count}} models"), { count: fusion.count() })
    }
    const state = currentModelButtonState()
    if (state === "loading") return t(msg("Loading selected model"))
    if (state === "error")
      return t(msg("Model failed to load. Click to choose one"))
    return t(msg("Switch model"))
  })
  // Fusion mode takes over the model button label when active with a selection.
  const fusionActive = createMemo(() => fusion.enabled() && fusion.count() > 0)
  const selectedModelIsTEE = createMemo(() => {
    const model = currentModelDetails()
    if (!model) return false
    return (
      model.catalogProvider === "chutes" ||
      (model.catalogProvider === "gm" &&
        model.modelFlavor === "Confidential") ||
      /\bTEE\b/i.test(
        [
          model.name,
          model.displayName,
          model.modelFamilyDisplayName,
          model.modelFlavor,
        ].join(" ")
      )
    )
  })
  const supportsImageInput = createMemo(
    () =>
      !selectedModelIsTEE() &&
      (currentModelDetails()?.attachableImageCount ?? 0) > 0
  )
  // Older model payloads omit this optional count. Only an explicit zero means
  // unsupported; absence preserves the legacy document attachment behavior.
  const supportsFileInput = createMemo(() => {
    const model = currentModelDetails()
    return (
      !!model &&
      !selectedModelIsTEE() &&
      (model.attachableFileCount === undefined || model.attachableFileCount > 0)
    )
  })
  const supportsAudioInput = createMemo(
    () =>
      !selectedModelIsTEE() &&
      (currentModelDetails()?.attachableAudioFiles ?? 0) > 0
  )
  const teeAttachmentDisabledReason = createMemo(() =>
    selectedModelIsTEE()
      ? t(msg("{{model}} runs in a TEE and only supports text input"), {
          model: currentModelLabel(),
        })
      : ""
  )
  // Auto stays selected and keeps sending text when its details fail to load
  // (see currentModelButtonState), but what it accepts comes from those
  // details. Without them nothing is known either way, so attachments wait
  // and say so honestly instead of claiming Auto does not support them.
  const autoCapabilitiesUnknown = createMemo(
    () => isAutoModel(currentModelName()) && currentModelQuery.isError
  )
  const autoCapabilitiesUnknownReason = createMemo(() =>
    autoCapabilitiesUnknown()
      ? t(msg("Couldn't check what Auto accepts right now. Try again."))
      : ""
  )
  const recheckAutoCapabilities = () => {
    if (autoCapabilitiesUnknown() && !currentModelQuery.isFetching)
      void currentModelQuery.refetch()
  }
  // Ask again while they are missing, so "Try again" can work even where the
  // attachment buttons are disabled. Each failed attempt re-arms the timer.
  createEffect(
    () => [autoCapabilitiesUnknown(), currentModelQuery.errorUpdatedAt],
    () => {
      if (!autoCapabilitiesUnknown()) return
      void currentModelQuery.errorUpdatedAt
      const recheck = setTimeout(recheckAutoCapabilities, 30_000)
      return () => clearTimeout(recheck)
    }
  )
  const imageInputDisabledReason = createMemo(() => {
    if (accountTransitionMasked() || !codeComposerAuth.isCurrentPrincipal())
      return t(msg("Wait for account switching to finish"))
    if (isUploading()) return t(msg("Uploading files..."))
    if (isCurrentModelLoading()) return t(msg("Loading selected model"))
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (autoCapabilitiesUnknown()) return autoCapabilitiesUnknownReason()
    if (!supportsImageInput()) {
      return t(msg("{{model}} does not support image input"), {
        model: currentModelLabel(),
      })
    }
    return ""
  })
  const fileInputDisabledReason = createMemo(() => {
    if (accountTransitionMasked() || !codeComposerAuth.isCurrentPrincipal())
      return t(msg("Wait for account switching to finish"))
    if (isUploading()) return t(msg("Uploading files..."))
    if (isCurrentModelLoading()) return t(msg("Loading selected model"))
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (autoCapabilitiesUnknown()) return autoCapabilitiesUnknownReason()
    if (!supportsFileInput()) {
      return t(msg("{{model}} does not support file input"), {
        model: currentModelLabel(),
      })
    }
    return ""
  })
  const audioInputDisabledReason = createMemo(() => {
    if (accountTransitionMasked() || !codeComposerAuth.isCurrentPrincipal())
      return t(msg("Wait for account switching to finish"))
    if (isUploading()) return t(msg("Uploading files..."))
    if (isCurrentModelLoading()) return t(msg("Loading selected model"))
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (autoCapabilitiesUnknown()) return autoCapabilitiesUnknownReason()
    if (!supportsAudioInput()) {
      return t(msg("{{model}} does not support audio input"), {
        model: currentModelLabel(),
      })
    }
    return ""
  })
  const mediaInputDisabledReason = createMemo(() => {
    if (isUploading()) return t(msg("Uploading files..."))
    if (isCurrentModelLoading()) return t(msg("Loading selected model"))
    if (teeAttachmentDisabledReason()) return teeAttachmentDisabledReason()
    if (autoCapabilitiesUnknown()) return autoCapabilitiesUnknownReason()
    if (
      !supportsImageInput() &&
      !supportsFileInput() &&
      !supportsAudioInput()
    ) {
      return t(msg("{{model}} does not support attachments"), {
        model: currentModelLabel(),
      })
    }
    return ""
  })
  const rejectUnsupportedImageInput = () => {
    const reason = imageInputDisabledReason()
    if (!reason) return false
    toast.error(reason)
    recheckAutoCapabilities()
    return true
  }
  const rejectUnsupportedAudioInput = () => {
    const reason = audioInputDisabledReason()
    if (!reason) return false
    toast.error(reason)
    recheckAutoCapabilities()
    return true
  }
  const { setMediaUrl } = useMediaViewer()
  const { effectiveTheme } = useTheme()
  const { isMobile, isTablet, isIOS, isAndroid, isMac, isPWA, safeAreaBottom } =
    getPlatformInfo()
  const {
    messages: conversationMessages,
    setRollbackData,
    addOptimisticMessage,
    addCommandMessage,
    addSendingCommandMessage,
    discardSendingCommandMessage,
    updateOptimisticResponse,
    addPendingModerationResponse,
    approvePendingModerationResponse,
    revealPendingModerationResponse,
    flagOptimisticInputForAndroidModeration,
    setAutoDecision,
    finalizeOptimisticMessage,
    rollbackOptimisticMessage,
    interruptOptimisticMessage,
    setImagePartial,
    setImageCompleted,
    addToolCalls,
    addToolCallProgress,
    addToolCallCompleted,
    addToolResult,
    addReasoningContent,
    setReasoningComplete,
    addSeedMemories,
    setTokenUsage,
    isSessionStreaming,
    isAnySessionStreaming,
    startRemoteStream,
    clearRemoteStream,
    finishRemoteStream,
    settleUnstartedRemoteStream,
    refetch: refetchConversationHistory,
  } = useConversationHistory()
  const {
    activeThreadId,
    setActiveThreadId,
    registerThreadMetadata,
    applyThreadTitle,
    sessions: threadSessions,
    sidebarAgents,
  } = useThreads()

  /**
   * Asks the backend to name a brand-new thread from its opening prompt and
   * publishes the result onto the sidebar row.
   *
   * Never awaited by the send path: a title is cosmetic and the message must go
   * out regardless. Every exit clears the row's pending state, so a failure
   * ends the shimmer instead of leaving it spinning forever — the row then
   * shows the local stand-in from the prompt, and the post-turn title job still
   * gets its chance to write a better name.
   */
  const nameNewThread = async (
    threadID: string,
    agentID: string,
    prompt: string,
    kgID: string
  ) => {
    try {
      const res = await generateThreadTitle(agentID, threadID, prompt, kgID)
      const title = res.ok?.title?.trim() ?? ""
      if (res.ok?.status === "renamed" && title !== "") {
        applyThreadTitle(threadID, title)
        resolveThreadTitlePending(threadID, true)
        return
      }
      // "skipped" with no title: already named, renamed meanwhile, or the
      // model gave nothing. Either way nothing is still coming from here.
      resolveThreadTitlePending(threadID, false)
    } catch {
      resolveThreadTitlePending(threadID, false)
    }
  }
  const { viewArtifact } = useArtifactViewer()
  const {
    message,
    setMessage,
    openComposeModal,
    registerReturnFocusCallback,
    isWaitingForResponse,
    setIsWaitingForResponse,
    registerSubmitCallback,
    beforeSubmit,
    appliedAccountScope,
    appendToMessage,
    images,
    setImages,
    documents,
    setDocuments,
    audios,
    setAudios,
    editingMessage,
    cancelMessageEdit,
    finishMessageEdit,
    setThreadWaiting,
    isThreadWaiting,
    isAnyThreadWaiting,
    isAnyThreadWaitingInAnyGraph,
    setDepartingPrompt,
  } = useComposeContext()
  // Temporary Chat attachments belong to one temporary chat (DITTO-834,
  // DITTO-2661). The attachment lists live in ComposeContext, shared by every
  // surface, so a chip picked in a temporary chat used to stay after Send and
  // follow the person into the next temporary chat, or into a saved chat's
  // composer. Entering Temporary mode sets the saved chat's attachments
  // aside and leaving gives them back; leaving a temporary chat (New, another
  // chat) drops its unsent ones, which were never uploaded.
  const takeComposerAttachments = (): TemporaryChatAttachments => {
    const taken = {
      images: [...images()],
      documents: [...documents()],
      audios: [...audios()],
    }
    setImages([])
    setDocuments([])
    setAudios([])
    return taken
  }
  createEffect(
    () => ({
      temporary: temporaryComposerActive(),
      chatID: activeTemporaryChatID(),
    }),
    (current) => {
      const previous = composerAttachmentMode
      composerAttachmentMode = current
      const wasTemporary = previous?.temporary ?? false
      if (current.temporary && !wasTemporary) {
        savedChatAttachments = takeComposerAttachments()
        return
      }
      if (!current.temporary && wasTemporary) {
        takeComposerAttachments()
        const saved = savedChatAttachments
        savedChatAttachments = null
        if (saved) {
          setImages([...saved.images])
          setDocuments([...saved.documents])
          setAudios([...saved.audios])
        }
        return
      }
      // Any change of temporary chat drops unsent chips: New, another chat,
      // or opening a chat from the empty state. A send from the empty state
      // creates its chat after the composer already cleared.
      if (
        current.temporary &&
        previous?.temporary &&
        previous.chatID !== current.chatID
      ) {
        takeComposerAttachments()
      }
    }
  )
  // A temporary turn that could not upload hands its files back, in front of
  // anything attached since — only into the chat it came from.
  createEffect(temporaryChatAttachmentRestore, (restore) => {
    if (restore.seq <= seenAttachmentRestoreSeq) return
    seenAttachmentRestoreSeq = restore.seq
    if (!temporaryComposerActive()) return
    if (activeTemporaryChatID() !== restore.chatID) return
    setImages((current) => [...restore.attachments.images, ...current])
    setDocuments((current) => [...restore.attachments.documents, ...current])
    setAudios((current) => [...restore.attachments.audios, ...current])
  })
  const modal = useModal()
  const openUsageTab = () => {
    setSettingsSurfaceTab("usage")
    requestSettings()
  }
  const {
    user: authUser,
    isLoading: isAuthLoading,
    accountScopedStateVersion,
    isCurrentPrincipal,
  } = useAuth()
  const activeComposerAccountScope = () =>
    `${accountScopedStateVersion()}:${authUser()?.uid ?? ""}`
  const transitionInputScope = (): TransitionInputScope => ({
    uid: authUser()?.uid ?? "",
    kgID: activeKgID(),
    graphAlias: activeGraph().alias,
    graphReady: activeGraph().ready,
    agentID: activeThreadId() ?? MAIN_SESSION_ID,
    surface: temporaryComposerActive()
      ? "temporary"
      : codeComposerActive()
        ? "code"
        : "chat",
  })
  // The alias stays stable while a workspace's kgID is resolving. The user,
  // workspace, thread and composer surface must all match before restoring.
  const actionDraftIdentity = () => {
    const { uid, graphAlias, agentID, surface } = transitionInputScope()
    return JSON.stringify([uid, graphAlias, agentID, surface])
  }
  const actionDraftScope = () =>
    JSON.stringify([activeComposerAccountScope(), actionDraftIdentity()])
  const composerSurfaceBelongsToActiveAccount = () =>
    temporaryComposerActive()
      ? appliedTemporarySurfaceScope() === activeComposerAccountScope()
      : codeComposerActive()
        ? appliedCodeSurfaceScope() === activeComposerAccountScope()
        : true
  const composerFieldBelongsToActiveAccount = () =>
    !accountTransitionMasked() &&
    appliedAccountScope() === activeComposerAccountScope() &&
    composerSurfaceBelongsToActiveAccount() &&
    composerFieldAccountScope === activeComposerAccountScope()
  onCleanup(() => {
    composerDisposed = true
    const scope = activeComposerAccountScope()
    for (const [restore, record] of accountDraftRestores) {
      if (
        isCurrentPrincipal() &&
        record.scope === scope &&
        record.identity === actionDraftIdentity() &&
        appliedAccountScope() === scope
      )
        restore()
      else {
        record.orphan()
      }
    }
  })
  // A cross-tab Firebase change can return to this account while an IME was
  // still open, without publishing an intervening user. Restore only actions
  // that finished and explicitly deferred their draft in that window.
  createEffect(
    () =>
      [
        authUser(),
        accountScopedStateVersion(),
        isCurrentPrincipal(),
        appliedAccountScope(),
        promptComposing(),
        accountTransitionMasked(),
        transitionInputScope(),
        composerSurfaceBelongsToActiveAccount(),
        deferredRestoreRevision(),
        actionDraftRecoveryRevision(),
      ] as const,
    () => {
      const scope = activeComposerAccountScope()
      if (
        !isCurrentPrincipal() ||
        promptComposing() ||
        accountTransitionMasked() ||
        !transitionInputScope().graphReady ||
        !composerSurfaceBelongsToActiveAccount() ||
        appliedAccountScope() !== scope
      )
        return
      for (const [restore, record] of accountDraftRestores) {
        if (record.deferred && record.identity === actionDraftIdentity())
          restore()
      }
      for (const snapshot of takeActionDraftRecoveries(actionDraftIdentity())) {
        setMessage(restoreAsideText(snapshot.draft, snapshot.placed, message()))
        setComposerMentions(
          restoreAsideList(snapshot.mentions, composerMentions())
        )
        setImages(restoreAsideList(snapshot.images, images()))
        setDocuments(restoreAsideList(snapshot.documents, documents()))
        setAudios(restoreAsideList(snapshot.audios, audios()))
      }
    }
  )
  // Only assign ownership once the provider has applied that account and
  // its text has reached the field. Composition can postpone that write.
  createEffect(
    () =>
      [
        composerFieldElement(),
        composerText(),
        appliedAccountScope(),
        promptComposing(),
        activeComposerAccountScope(),
        composerSurfaceBelongsToActiveAccount(),
        accountTransitionMasked(),
        transitionInputScope(),
        transitionInputRevision(),
      ] as const,
    ([
      element,
      text,
      scope,
      composing,
      activeScope,
      surfaceReady,
      masked,
      inputScope,
    ]) => {
      if (!element || !scope || scope !== activeScope || !surfaceReady) return
      if (masked && scope === transitionSourceScope) return
      if (masked && !inputScope.graphReady) return
      const pending = inputScope.uid
        ? takeTransitionInput(inputScope)
        : undefined
      const nextText = pending ?? text
      if (pending !== undefined) setComposerText(pending)
      const inputKey = JSON.stringify(inputScope)
      composerField.write(nextText, {
        replace:
          (composerFieldAccountScope !== null &&
            composerFieldAccountScope !== scope) ||
          (composerFieldInputKey !== null &&
            composerFieldInputKey !== inputKey),
      })
      if (!composing && element.value === nextText) {
        composerFieldAccountScope = scope
        composerFieldInputKey = inputKey
        if (scope !== transitionSourceScope) {
          accountIsolation = null
          setAccountTransitionMasked(false)
        }
      }
    }
  )
  const canUseThreadQueue = () => {
    const uid = authUser()?.uid
    const graph = activeGraph()
    return !!uid && graph.ready && graph.canWrite
  }
  const queueUnavailableReason = () => {
    const uid = authUser()?.uid
    const graph = activeGraph()
    if (!uid || !graph.ready || graph.canWrite) {
      return null
    }
    return t(msg("Queue controls require edit access to this workspace"))
  }
  const requireQueueWriteTarget = () => {
    if (canUseThreadQueue()) return true
    toast.error(t(msg("Queue controls require edit access to this workspace.")))
    return false
  }
  const user = useUser()
  const [paymentError, setPaymentError] = createSignal(false)
  const [usageLimitCardDismissed, setUsageLimitCardDismissed] =
    createSignal(false)
  const [usageLimitDialogOpen, setUsageLimitDialogOpen] = createSignal(false)
  const [providerKeyRecoveryDialogOpen, setProviderKeyRecoveryDialogOpen] =
    createSignal(false)
  const [paymentErrorDataUpdatedAt, setPaymentErrorDataUpdatedAt] =
    createSignal<number | null>(null)
  const { gate, isSimulator } = useSimulatorGate()
  const isNativeApp = isNativePlatform()
  const isCompactViewport = useMediaQuery("(max-width: 767px)")
  const isDesktopViewport = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const isMobileModelPickerOpen = () =>
    isModelSwitchOpen() && !isDesktopViewport()
  const [isMobileModelPickerMounted, setIsMobileModelPickerMounted] =
    createSignal(false)
  const [composerDrawerViewportHeight, setComposerDrawerViewportHeight] =
    createSignal<number | undefined>()
  let mobileModelPickerRef: HTMLDivElement | undefined
  createEffect(
    () => [isMobileModelPickerOpen(), isDesktopViewport(), openCompactionKey()],
    () => {
      if (
        !isMobileModelPickerOpen() &&
        (isDesktopViewport() || openCompactionKey() === null)
      )
        return
      // Every expanded bottom drawer uses the visible viewport. Read afresh on
      // open so a keyboard transition or previous picker cannot leave stale room.
      const updateViewport = () =>
        updateModelDrawerLayout(() =>
          setComposerDrawerViewportHeight(
            window.visualViewport?.height ?? window.innerHeight
          )
        )
      updateViewport()
      window.visualViewport?.addEventListener("resize", updateViewport)
      window.addEventListener("resize", updateViewport)
      return () => {
        window.visualViewport?.removeEventListener("resize", updateViewport)
        window.removeEventListener("resize", updateViewport)
      }
    }
  )
  createEffect(
    () => isMobileModelPickerOpen(),
    () => {
      if (isMobileModelPickerOpen()) {
        setIsMobileModelPickerMounted(true)
        const frame = requestAnimationFrame(() =>
          mobileModelPickerRef?.focus({ preventScroll: true })
        )
        return () => cancelAnimationFrame(frame)
      }
      // Keep the outgoing content mounted until the shared card has retracted.
      const timer = setTimeout(() => setIsMobileModelPickerMounted(false), 320)
      return () => clearTimeout(timer)
    }
  )
  // Chat placement is asked while a Home draft is still being typed, a short
  // pause after the last keystroke, so the answer is normally ready by the time
  // the message is sent and the send does not wait on it. A draft that changes
  // afterwards is simply asked about again at send time.
  //
  // Asking sends the unsent draft to the backend, which passes it to a model,
  // so it is only done once the user has already allowed AI processing. The
  // consent prompt belongs to the send; typing never opens it, and without
  // consent the send asks at send time, after the user has agreed.
  const { ensureAIDataConsent, hasAccepted: aiDataConsentAccepted } =
    useAIDataConsent()
  // Without AI-processing consent nothing uploads before Send (the send asks
  // for consent first); the chips say so rather than showing no state (FB-84).
  const attachmentUploadsDeferred = () =>
    !aiDataConsentAccepted() &&
    !temporaryComposerActive() &&
    !codeComposerActive()
  const attachmentUploadSummary = createMemo(() =>
    summarizeAttachmentUploads(
      [...images(), ...documents(), ...audios()].map(attachmentUploadState),
      { deferred: attachmentUploadsDeferred() }
    )
  )
  const homePlacementPrefetch = createHomePlacementPrefetch()
  onCleanup(() => homePlacementPrefetch.clear())
  // Upload attachments while the user keeps composing (DITTO-835) instead of
  // at Send. Send reuses finished uploads (see uploadFiles). Removed files are
  // cancelled here. Uploading waits for AI-processing consent, like the send
  // it serves, and Temporary Chats and code tasks never upload composer files.
  createEffect(
    () => ({
      images: images(),
      documents: documents(),
      audios: audios(),
      user: authUser(),
      sessionId: activeThreadId() ?? "main",
      ownershipReady:
        !accountTransitionMasked() &&
        appliedAccountScope() === activeComposerAccountScope() &&
        isCurrentPrincipal(),
      eligible:
        aiDataConsentAccepted() &&
        !temporaryComposerActive() &&
        !codeComposerActive(),
    }),
    ({
      images,
      documents,
      audios,
      user,
      sessionId,
      ownershipReady,
      eligible,
    }) => {
      // Do not start an old attachment for a new principal. Leave already
      // captured uploads alone until the provider has applied the new scope;
      // cancelling them here can break a send that already awaits its upload.
      if (!ownershipReady) return
      // An ineligible composer (no consent, Temporary Chat, code task) holds
      // no upload state, so a failed chip there offers no Retry to upload
      // with. A send already awaiting an upload is unaffected (pinned).
      if (!user || !eligible) {
        composerAttachmentUploads.retain([])
        return
      }
      composerAttachmentUploads.retain([...images, ...documents, ...audios])
      const scope = { uid: user.uid, sessionId, user }
      for (const image of images) {
        composerAttachmentUploads.start(image, "image", scope)
      }
      for (const doc of documents) {
        composerAttachmentUploads.start(doc, "document", scope)
      }
      for (const audio of audios) {
        composerAttachmentUploads.start(audio, "audio", scope)
      }
    }
  )
  createEffect(
    () => [
      pendingAgentThread(),
      composerText(),
      activeKgID(),
      activeThreadId(),
      chatPlacementEnabled(),
      aiDataConsentAccepted(),
      temporaryComposerActive(),
      codeComposerActive(),
    ],
    () => {
      const pending = pendingAgentThread()
      const draft = composerText()
      const kgID = activeKgID()
      if (
        !pending?.main ||
        pending.continueMain ||
        activeThreadId() ||
        !chatPlacementEnabled() ||
        !aiDataConsentAccepted() ||
        temporaryComposerActive() ||
        codeComposerActive()
      ) {
        return
      }
      const timer = setTimeout(
        () =>
          homePlacementPrefetch.warm({
            agentId: pending.agentId,
            message: draft,
            kgID,
          }),
        HOME_PLACEMENT_PREFETCH_DEBOUNCE_MS
      )
      return () => clearTimeout(timer)
    }
  )
  const [composerWidth, setComposerWidth] = createSignal<number | null>(null)
  const isCompactComposer = createMemo(
    () =>
      isCompactViewport() || (composerWidth() ?? Number.POSITIVE_INFINITY) < 470
  )
  const { info: cameraInfo } = useCameraAvailability()
  const hasCamera = () => isNativeApp || cameraInfo().hasCamera
  const { hasAudioInput: hasDetectedAudioInput } = useAudioInputAvailability()
  const hasAudioInput = () => isNativeApp || hasDetectedAudioInput()
  // V2 narrows on composer width too, so this stays an accessor.
  const shouldUseCompactMediaControls = () =>
    isNativeApp || isMobile || isTablet || isCompactComposer()
  const isPhoneComposer = createMemo(() => isMobile && !isTablet)
  const shouldAdaptPhoneModelButton = createMemo(
    () => isCompactComposer() || (isPhoneComposer() && (isIOS || isAndroid))
  )
  const modelButtonMaxWidth = createMemo(() => {
    if (isCompactComposer()) return "7.5rem"
    if (!isPhoneComposer()) return "14rem"
    return undefined
  })
  const { isSupported: isReadAloudSupported, currentPairId } = useReadAloud()
  const showAudioControls = () => isReadAloudSupported() && currentPairId()
  const currentModelProvider = createMemo(() =>
    (
      currentModelDetails()?.catalogProvider ??
      currentModelDetails()?.provider ??
      ""
    ).toLowerCase()
  )
  const providerKeyRecoveryName = createMemo(() => {
    switch (currentModelProvider()) {
      case "google-ai":
        return "Google AI Studio"
      case "openai":
        return "OpenAI"
      case "anthropic":
        return "Anthropic"
      case "chutes":
        return "Chutes"
      case "engy":
        return "Engy"
      case "instant":
        return "Instant"
      case "gm":
        return "GM"
      case "openrouter":
        return "OpenRouter"
      default:
        return "provider"
    }
  })
  const selectedModelBYOKEnabled = createMemo(() => {
    if (user.isPending) return false
    switch (currentModelProvider()) {
      case "openrouter":
        return !!queryData(user)?.openRouterKey?.enabled
      case "gm":
        return !!queryData(user)?.gmKey?.enabled
      case "openai":
        return !!queryData(user)?.openAIKey?.enabled
      case "anthropic":
        return !!queryData(user)?.claudeKey?.enabled
      case "chutes":
        return !!queryData(user)?.chutesKey?.enabled
      case "engy":
        return !!queryData(user)?.engyKey?.enabled
      case "instant":
        return !!queryData(user)?.instantKey?.enabled
      case "google-ai":
        return !!queryData(user)?.googleAIKey?.enabled
      default:
        return false
    }
  })
  const userBalance = createMemo(() =>
    user.isPending ? undefined : queryData(user)?.balance
  )
  createEffect(
    () => [
      paymentError(),
      user.dataUpdatedAt,
      paymentErrorDataUpdatedAt(),
      userBalance(),
    ],
    () => {
      if (!paymentError()) return

      const dataUpdatedAt = user.dataUpdatedAt ?? 0
      const paymentErrorAt = paymentErrorDataUpdatedAt()
      if (
        paymentErrorAt !== null &&
        dataUpdatedAt > paymentErrorAt &&
        (userBalance() ?? 0) > 0
      ) {
        setPaymentError(false)
        setPaymentErrorDataUpdatedAt(null)
        setUsageLimitDialogOpen(false)
      }
    }
  )

  const showSalesPitch = createMemo(() => {
    if (selectedModelBYOKEnabled()) return false
    return paymentError() || (userBalance() ?? 1_000_000_000) <= 0
  })
  const showUsageLimitCard = createMemo(
    () => showSalesPitch() && !usageLimitCardDismissed()
  )

  createEffect(
    () => showSalesPitch(),
    () => {
      if (!showSalesPitch()) setUsageLimitCardDismissed(false)
    }
  )

  // Subscription tiers — only needed to know whether plan management is useful.
  // The depleted-balance recovery path should lead with credits, not a forced
  // subscription upgrade. Public endpoint; gate the fetch on the sales pitch
  // actually being visible.
  const tiersQuery = useQuery(() => ({
    queryKey: ["subscriptionTiers"],
    queryFn: getSubscriptionTiers,
    initialData: { tiers: [] },
    initialDataUpdatedAt: 0,
    placeholderData: { tiers: [] },
    staleTime: 5 * 60 * 1000,
    enabled: showSalesPitch(),
  }))
  // Highest available paid tier. Defaults to Infinity while loading/unknown so
  // the upgrade CTA shows by default rather than being hidden prematurely.
  const maxPlanTier = createQueryProjection(() => {
    // `enabled: showSalesPitch()` keeps this query in status:"pending" /
    // fetchStatus:"idle" whenever the sales pitch is hidden (isLoading is FALSE
    // but .data is undefined). This memo is eager, so it runs during the
    // composer's setup on every New Chat mount; an isLoading-only guard let the
    // idle-pending `.data` read suspend the app-root <Suspense> and remount the
    // whole shell (incl. the composer/textarea). Guard with isPending. (#1845)
    if (tiersQuery.isPending || tiersQuery.status !== "success")
      return Number.POSITIVE_INFINITY
    const tiers = queryData(tiersQuery)?.tiers ?? []
    if (tiers.length === 0) return Number.POSITIVE_INFINITY
    return Math.max(...tiers.map((tier) => tier.planTier))
  })
  const currentPlanTier = createMemo(() =>
    user.isPending ? 0 : effectivePlanTier(queryData(user))
  )
  const hasRecurringSubscription = createMemo(
    () =>
      !user.isPending &&
      currentPlanTier() > 0 &&
      ![
        "free",
        "none",
        "canceled",
        "incomplete",
        "incomplete_expired",
      ].includes(queryData(user)?.subscriptionStatus ?? "none")
  )
  // Hide plan changes once the user is already on the highest tier.
  const showUpgradeCta = createMemo(() => currentPlanTier() < maxPlanTier())

  const handleChangeSubscription = () => {
    setUsageLimitDialogOpen(false)
    track("usage_limit_action", { action: "manage_subscription" })
    openUsageTab()
  }
  const handleAddApiKey = () => {
    setUsageLimitDialogOpen(false)
    track("usage_limit_action", { action: "add_api_key" })
    openUsageTab()
  }
  const handleReconnectProviderKey = () => {
    setProviderKeyRecoveryDialogOpen(false)
    track("provider_key_recovery", {
      action: "open_usage",
      provider: currentModelProvider(),
    })
    openUsageTab()
  }
  const handleBuyTokens = () => {
    // Credit purchases route through Usage so web users can choose an amount and
    // native builds can stay on the platform billing surface.
    setUsageLimitDialogOpen(false)
    track("usage_limit_action", { action: "buy_credits" })
    openUsageTab()
  }
  const handleDismissUsageCard = () => {
    setUsageLimitCardDismissed(true)
    track("usage_limit_action", { action: "dismiss" })
  }

  const pendingFocusTimeouts = new Set<number>()
  let initialFocusFrame: number | null = null
  let initialFocusObserver: MutationObserver | null = null
  let pendingMentionFocusFrame: number | null = null
  const [isTextareaFocused, setIsTextareaFocused] = createSignal(false)

  const scheduleMentionTextareaFocus = (
    options: { force?: boolean; caretPosition?: number } = {}
  ) => {
    const shouldRestoreFocus =
      options.force || document.activeElement === textAreaRef
    if (!shouldRestoreFocus || document.visibilityState === "hidden") return

    if (pendingMentionFocusFrame !== null) {
      cancelAnimationFrame(pendingMentionFocusFrame)
    }

    pendingMentionFocusFrame = requestAnimationFrame(() => {
      pendingMentionFocusFrame = null
      const textarea = textAreaRef
      if (!canFocusTextareaNode(textarea)) return

      if (document.activeElement !== textarea) {
        textarea.focus({ preventScroll: true })
      }

      if (
        typeof options.caretPosition === "number" &&
        document.activeElement === textarea
      ) {
        textarea.setSelectionRange(options.caretPosition, options.caretPosition)
      }
    })
  }

  // Unified @ mention popover state. Every source query stays lazy until the
  // user starts a mention, so the always-mounted composer never pays for app,
  // MCP, or GitHub discovery during ordinary typing.
  const [mentionActive, setMentionActive] = createSignal(false)
  const [skillPickerActive, setSkillPickerActive] = createSignal(false)
  const contextPickerActive = () => mentionActive() && !skillPickerActive()
  const skillTarget = () =>
    pendingAgentThread()?.agentId ?? activeThreadId() ?? MAIN_SESSION_ID
  const skillCatalog = useDittoQuery({
    queryKey: () => [
      pendingAgentThread() ? "agentSkills" : "threadSkills",
      skillTarget(),
      activeKgID(),
    ],
    url: () =>
      pendingAgentThread()
        ? agentSkillsUrl(skillTarget(), activeKgID() ?? "")
        : `/api/v5/chat-threads/${encodeURIComponent(skillTarget())}/skills?kg=${encodeURIComponent(activeKgID() ?? "")}`,
    schema: AgentSkillsSchema,
    enabled: () =>
      mentionActive() &&
      skillPickerActive() &&
      activeGraph().ready &&
      !codeChromeActive() &&
      !temporaryComposerActive(),
    staleTime: 0,
    retry: false,
  })
  const [mentionQuery, setMentionQuery] = createSignal("")
  const [mentionIndex, setMentionIndex] = createSignal(0)
  const [mentionStartPos, setMentionStartPos] = createSignal(0)
  const [mentionOpenedFromMenu, setMentionOpenedFromMenu] = createSignal(false)
  const [mentionAppsExpanded, setMentionAppsExpanded] = createSignal(false)
  createEffect(
    () => [
      contextPickerActive(),
      mentionQuery(),
      authUser()?.uid,
      accountScopedStateVersion(),
      activeThreadId(),
      activeKgID(),
    ],
    (_value) => {
      setMentionAppsExpanded(false)
    }
  )
  const [composerMentions, setComposerMentions] = createSignal<
    ComposerContextMention[]
  >([])
  onSettled(() => {
    const compositionOpenOnAttachedField = () =>
      !!textAreaRef?.isConnected && composerField.composing()
    const unregister = registerAccountTransitionParticipant({
      ready: () => !compositionOpenOnAttachedField(),
      waitUntilReady: async () => {
        if (compositionOpenOnAttachedField()) {
          const field = textAreaRef
          await new Promise<void>((resolve) => {
            const observer = new MutationObserver(() => {
              if (!field.isConnected) done()
            })
            const done = () => {
              observer.disconnect()
              compositionWaiters.delete(done)
              resolve()
            }
            compositionWaiters.add(done)
            observer.observe(document.documentElement, {
              childList: true,
              subtree: true,
            })
            if (!field.isConnected || !composerField.composing()) done()
          })
        }
      },
      isolate: () => {
        // Asides temporarily put their own text in the shared composer. Put
        // the owner's draft back before changing the account so an eventual
        // async completion cannot restore that draft into the next account.
        if (accountDraftRestores.size) {
          for (const [restore, record] of accountDraftRestores) {
            if (record.identity === actionDraftIdentity()) restore()
            else record.deferred = true
          }
          flush()
        }
        const scope = activeComposerAccountScope()
        if (accountIsolation?.scope === scope && accountTransitionMasked()) {
          const isolation = accountIsolation
          isolation.owners++
          return () => releaseIsolation(isolation)
        }
        const field = textAreaRef
        const previous = field?.value ?? ""
        const previouslyMasked = accountTransitionMasked()
        const previousSourceScope = transitionSourceScope
        transitionSourceScope = scope
        // Some IMEs deliver their final input after compositionend. Save the
        // DOM's committed value while it still belongs to the old account.
        if (
          field?.isConnected &&
          composerFieldBelongsToActiveAccount() &&
          previous !== composerText()
        )
          setComposerText(previous)
        const isolation = {
          scope,
          owners: 1,
          field,
          value: previous,
          wasMasked: previouslyMasked,
          previousSourceScope,
        }
        accountIsolation = isolation
        const restore = () => releaseIsolation(isolation)
        try {
          setAccountTransitionMasked(true)
          composerField.write("", { replace: true })
          flush()
        } catch (error) {
          restore()
          throw error
        }
        return restore
      },
    })
    return () => {
      unregister()
      for (const resolve of compositionWaiters) resolve()
      compositionWaiters.clear()
    }
  })
  function releaseIsolation(isolation: NonNullable<typeof accountIsolation>) {
    if (accountIsolation !== isolation || --isolation.owners > 0) return
    accountIsolation = null
    // A failed change can roll back after the next account was published;
    // the stashed draft goes back only to the scope it was taken from.
    if (
      isolation.field?.isConnected &&
      isolation.scope === activeComposerAccountScope() &&
      isCurrentPrincipal()
    )
      composerField.write(isolation.value, { replace: true })
    setAccountTransitionMasked(isolation.wasMasked)
    transitionSourceScope = isolation.previousSourceScope
    flush()
  }
  const [composerScrollTop, setComposerScrollTop] = createSignal(0)
  createEffect(
    () =>
      `${authUser()?.uid ?? ""}\0${accountScopedStateVersion()}\0${activeKgID()}\0${skillTarget()}`,
    (_value, previous) => {
      if (previous === undefined) return
      setMentionActive(false)
      setSkillPickerActive(false)
    }
  )
  // The mention catalog is ONE narrow request, not the agent's whole corpus
  // paged to exhaustion. Bookmarks/memories are excluded server-side.
  const mentionFiles = useAgentMentionArtifacts(
    () => activeThreadId() ?? MAIN_SESSION_ID,
    {
      enabled: () => contextPickerActive() && !pendingAgentThread(),
      // The typed term goes to the server, so a file older than the newest
      // page is still findable. The client-side fuzzy rank still runs over
      // whatever comes back, which is what keeps typing responsive.
      query: () => mentionQuery(),
    }
  )
  // No paging effect: the mention catalog is a single bounded request now,
  // so there is nothing to drain.
  const savedWorkflows = useRecipesList({ enabled: contextPickerActive })
  const githubRepos = useGitHubRepos({ enabled: contextPickerActive })
  const githubStatus = useGitHubStatus({ enabled: contextPickerActive })
  const googleStatus = useGoogleStatus({ enabled: contextPickerActive })
  const mcpServers = useMCPServersList(contextPickerActive)
  const ownedApps = useNativeApps(contextPickerActive)
  const composioApps = useComposioApps(() => ({
    enabled: contextPickerActive(),
    status: "connected",
    limit: 100,
  }))
  // The agent's tool allow-list decides which apps, MCP servers and repos a
  // mention may offer (see mentionToolPolicy). Only a restricted agent needs
  // the tool catalog, and only while a mention is open.
  // The sidebar's copy of a thread carries no allow-list, so a thread's own
  // policy is read from the thread while a mention is open (the main agent
  // keeps every authorized tool).
  const pendingSkillAgent = useArtifactOwnerAgents(
    () => (pendingAgentThread() ? [pendingAgentThread()!.agentId] : []),
    {
      enabled: () => mentionActive() && skillPickerActive(),
      rejectLookupErrors: true,
    }
  )
  const policyThreadId = () => {
    const pending = pendingAgentThread()
    if (!pending || !skillPickerActive()) return activeThreadId() ?? null
    void pendingSkillAgent.dataUpdatedAt
    const agents = untrackedQueryData(pendingSkillAgent)
    return Array.isArray(agents)
      ? agents.find((agent) => agent.id === pending.agentId)?.mainThreadId ||
          null
      : null
  }
  const threadToolPolicy = useThreadToolPolicy(
    policyThreadId,
    () => mentionActive() && !!policyThreadId()
  )
  const activeAllowedTools = createMemo(() => {
    const id = activeThreadId() ?? MAIN_SESSION_ID
    const fromThread = threadToolPolicy()
    if (fromThread.status === "known") return fromThread.tools ?? undefined
    if (pendingAgentThread() && skillPickerActive()) return undefined
    return threadSessions().find((session) => session.id === id)?.metadata
      ?.allowed_tools
  })
  // An open thread's policy that is still loading offers no tool-backed
  // targets yet: failing closed is the only answer that cannot be wrong.
  const threadPolicyPending = () =>
    mentionActive() &&
    (pendingAgentThread() && skillPickerActive()
      ? !policyThreadId() || threadToolPolicy().status !== "known"
      : !!activeThreadId() && threadToolPolicy().status === "pending")
  const skillPolicyError = () =>
    skillPickerActive() &&
    ((!!pendingAgentThread() && pendingSkillAgent.isError) ||
      (!!policyThreadId() && threadToolPolicy().status === "failed"))
  const agentToolCatalog = useAgentTools(
    () => mentionActive() && (activeAllowedTools()?.length ?? 0) > 0
  )
  const mentionPolicy = createMemo(() =>
    threadPolicyPending()
      ? ({ kind: "pending" } as const)
      : mentionToolPolicy(
          activeAllowedTools(),
          agentToolCatalog.status === "success"
            ? untrackedQueryData(agentToolCatalog)?.tools
            : undefined
        )
  )
  // `enabled: mentionActive` keeps this query in status:"pending" /
  // fetchStatus:"idle" until the user types "@" (isLoading FALSE, .data
  // undefined). This memo is eager and runs during the composer's setup on
  // every New Chat mount, so an isLoading-only guard let the idle-pending
  // `.data` read suspend the app-root <Suspense> and remount the shell. Guard
  // with isPending. (#1845)
  let retainedMentionScope = ""
  let retainedMentionItems: MentionOption[] = []
  const mentionItems = createMemo<MentionOption[]>(() => {
    const scope = `${authUser()?.uid ?? ""}\0${activeGraph().kgID}\0${
      activeThreadId() ?? MAIN_SESSION_ID
    }`
    // `mentionFiles`'s query key embeds the typed term; with the `.data` read
    // untracked below, THIS read is what makes each keystroke re-rank the
    // mention list. Tracked here in the same scope, per the helper's contract.
    void mentionQuery()
    if (!mentionActive()) {
      if (retainedMentionScope !== scope) {
        retainedMentionScope = scope
        retainedMentionItems = []
      }
      return retainedMentionItems
    }

    const nativeGitHubConnected =
      githubStatus.status === "success" &&
      !!untrackedQueryData(githubStatus)?.connected
    // Read THIS query without owning its Solid Query data resource, and
    // without treating `status` as a witness that `data` is present: they are
    // separate properties of the result store, so the guard below admits a
    // successful status with absent data, and `.data.pages` would throw out of
    // this memo into the app-root boundary. `AppCatalog` reads the same query
    // from a `createEffect`, which cannot register either. (#2713)
    //
    // Scope, so the next reader does not over-trust this: the composio read
    // above is one of THREE queries this memo touches, and none of the three
    // sets `placeholderData`, so each registers this boundary on the first
    // mention-open while its fetch is in flight — the #2665 regressions
    // ([tablet] v2-files-chat-stream-keeps-shell-mounted and
    // settings-workflows-reset-preserves-rows-focus-scroll, measured on
    // #2716). All three `.data` reads therefore go through the helper. The
    // guard still checks `status` as before, but `status` is NOT a witness
    // that `data` is present, so the reads also carry `?? []` (#2713 shape).
    //
    // Key tracking per the helper's contract: `mentionFiles`'s key embeds the
    // typed `mentionQuery()`, `agentId`, `uid`, `kg` and thread (the last
    // four via `scope` above); `githubRepos`'s key embeds `uid` only. Both
    // are tracked in this scope, so a keystroke or an account/thread switch
    // re-runs the memo and re-reads the (possibly new) entry.
    const connectedApps =
      composioApps.status !== "success"
        ? []
        : (untrackedQueryData(composioApps)?.pages ?? [])
            .flatMap((page) => page.apps)
            .filter((app) => app.connectionStatus === "connected")
            .filter(
              (app) =>
                app.slug.toLowerCase() !== "github" || !nativeGitHubConnected
            )
            .map((app) => {
              const token = appMentionToken(app.slug)
              return {
                key: `app:${app.slug}`,
                kind: "app" as const,
                label: app.name,
                detail: app.description.trim() || "Connected app",
                token,
                iconUrl: app.iconUrl,
                contextMention: {
                  type: "app" as const,
                  id: app.slug,
                  token,
                },
              }
            })
    const githubApp: MentionOption[] = nativeGitHubConnected
      ? [
          {
            key: "app:github",
            kind: "app",
            label: "GitHub",
            detail: "Repositories, issues, and pull requests",
            token: appMentionToken("github"),
            iconKind: "github",
            contextMention: {
              type: "app",
              id: "github",
              token: appMentionToken("github"),
            },
          },
        ]
      : []
    const googleWorkspaceConnected =
      googleStatus.status === "success" &&
      !!untrackedQueryData(googleStatus)?.isConnected
    const googleWorkspaceApp: MentionOption[] = googleWorkspaceConnected
      ? [
          {
            key: "app:google-workspace",
            kind: "app",
            label: "Google Workspace",
            detail:
              "Legacy Gmail, Drive, Calendar, Docs, and Sheets connection",
            token: appMentionToken("google-workspace"),
            iconKind: "google",
            contextMention: {
              type: "app",
              id: "google-workspace",
              token: appMentionToken("google-workspace"),
            },
          },
        ]
      : []
    void ownedApps.dataUpdatedAt
    const nativeOwnedApps: MentionOption[] = (
      untrackedQueryData(ownedApps)?.apps ?? []
    )
      .filter(
        (app) =>
          app.enabled &&
          app.connectionStatus === "connected" &&
          app.capabilities.some((tool) => tool.enabled)
      )
      .map((app) => ({
        key: `app:${app.id}`,
        kind: "app",
        label: app.name,
        detail: app.description,
        token: appMentionToken(app.id),
        iconUrl: app.iconUrl,
        contextMention: {
          type: "app",
          id: app.id,
          token: appMentionToken(app.id),
        },
      }))
    const apps = mergeAppMentionOptions(
      nativeOwnedApps,
      [...githubApp, ...googleWorkspaceApp],
      connectedApps
    )
    // React to successful cache revisions without reading Solid Query's data
    // resource under the app-root Suspense owner.
    void mcpServers.dataUpdatedAt
    const cachedMCPServers =
      mcpServers.status !== "success"
        ? []
        : (queryClient.getQueryData<{ servers: MCPServer[] }>([
            "mcpServers",
            authUser()?.uid,
          ])?.servers ?? [])
    // A branded connector's server is offered as its app (under Apps, with
    // its logo); a custom server under MCP servers.
    const servers = mcpServerMentionOptions(
      cachedMCPServers.filter((server) => server.enabled),
      t
    )
    const repos =
      githubRepos.isPending || githubRepos.status !== "success"
        ? []
        : (queryData(githubRepos) ?? []).map((repo) => {
            const token = githubRepoMentionToken(repo.fullName)
            return {
              key: `repo:${repo.id}`,
              kind: "repository" as const,
              label: repo.name,
              displayLabel: repo.fullName,
              detail:
                repo.description.trim() ||
                repo.fullName.split("/")[0] ||
                "GitHub repository",
              token,
              iconUrl: repo.ownerAvatarUrl,
              iconKind: "github" as const,
              private: repo.private,
              trailing: repo.language || undefined,
              contextMention: {
                type: "github_repo" as const,
                id: repo.fullName,
                token,
              },
            }
          })
    const files: MentionOption[] =
      mentionFiles.status !== "success" || pendingAgentThread()
        ? []
        : (untrackedQueryData(mentionFiles) ?? []).map((file) => {
            const token = artifactMentionToken(file.path, file.id)
            return {
              key: `artifact:${file.id}`,
              kind: "artifact",
              label: file.title || file.path,
              displayLabel: file.path,
              detail: file.path,
              token,
              trailing: file.fileType,
              contextMention: { type: "artifact", id: file.id, token },
            }
          })
    const policy = mentionPolicy()
    retainedMentionScope = scope
    // Saved workflows that can be started by hand right now. Picking one and
    // sending starts it in this chat. Not in Code mode or a temporary chat:
    // a prompt there goes to a code task, or is sent as plain text with no
    // mentions, and neither runs a workflow.
    const workflows: MentionOption[] =
      savedWorkflows.status !== "success" ||
      codeChromeActive() ||
      temporaryComposerActive()
        ? []
        : (untrackedQueryData(savedWorkflows)?.recipes ?? [])
            .filter((recipe) => recipe.status === "active")
            .map((recipe) => {
              const token = workflowMentionToken(recipe.name, recipe.id)
              return {
                key: `workflow:${recipe.id}`,
                kind: "workflow" as const,
                label: recipe.name,
                detail: recipe.description || "",
                token,
                contextMention: {
                  type: "workflow" as const,
                  id: recipe.id,
                  token,
                },
              }
            })
    retainedMentionItems = [
      ...workflows,
      ...files,
      ...apps,
      ...servers,
      ...repos,
    ].filter((item) =>
      mentionAllowedByPolicy(mentionPolicyTarget(item), policy)
    )
    return retainedMentionItems
  })

  const mentionFiltered = createMemo(() => {
    if (skillPickerActive()) {
      if (
        skillCatalog.status !== "success" ||
        threadPolicyPending() ||
        skillPolicyError()
      )
        return []
      const allowed = activeAllowedTools()
      if (allowed?.length && !allowed.includes("get_skill")) return []
      const view = untrackedQueryData(skillCatalog)
      // Personal Main uses an empty request alias; the server returns its
      // concrete graph ID. Query keys already bind results to the account,
      // requested graph and owning target. Compare concrete IDs only.
      const requestedKg = activeKgID() ?? ""
      if (!view || (requestedKg && view.scope.kgId !== requestedKg)) return []
      const q = mentionQuery().toLowerCase()
      return view.skills
        .filter(
          (skill) =>
            skill.enabled &&
            (!q ||
              skill.name.toLowerCase().includes(q) ||
              skill.description.toLowerCase().includes(q))
        )
        .map(
          (skill): MentionOption => ({
            key: `skill:${skill.name}`,
            kind: "artifact",
            label: `/${skill.name}`,
            detail: skill.description,
            token: `/${skill.name} `,
          })
        )
    }
    const q = mentionQuery().trim().toLowerCase()
    const matches = (item: MentionOption) =>
      !q ||
      item.label.toLowerCase().includes(q) ||
      item.detail.toLowerCase().includes(q) ||
      item.token.slice(1).toLowerCase().includes(q)
    const maxPerGroup = q ? 6 : 4
    const kinds: MentionOption["kind"][] = [
      // Connected apps come first, including when files or workflows also match.
      "app",
      "workflow",
      "artifact",
      "mcp_server",
      "repository",
    ]
    return kinds.flatMap((kind) => {
      const matching = mentionItems()
        .filter(
          (item) =>
            item.kind === kind &&
            (kind === "artifact"
              ? Number.isFinite(
                  fuzzyFileScore(q, `${item.label} ${item.detail}`)
                )
              : matches(item))
        )
        .sort((a, b) =>
          kind === "artifact"
            ? fuzzyFileScore(q, `${a.label} ${a.detail}`) -
              fuzzyFileScore(q, `${b.label} ${b.detail}`)
            : 0
        )
      if (kind !== "app") return matching.slice(0, maxPerGroup)
      const expanded = mentionAppsExpanded()
      const apps = expanded ? matching : matching.slice(0, maxPerGroup)
      // A next page may contain eligible matches even when this page has none.
      // Only connected-app tools grant discovery of additional app pages;
      // generic MCP/native connection IDs do not imply vendor app access.
      const policy = mentionPolicy()
      const appTools =
        agentToolCatalog.status === "success"
          ? untrackedQueryData(agentToolCatalog)?.tools
          : undefined
      const morePages =
        composioApps.hasNextPage &&
        (policy.kind === "unrestricted" ||
          (policy.kind === "restricted" &&
            appTools?.some(
              (tool) =>
                (tool.group === "composio" || tool.group === "app") &&
                policy.connections.has(tool.connectionId)
            )))
      if (expanded && morePages) {
        apps.push({
          key: "app-action:more",
          kind: "app",
          action: "more_apps",
          label: composioApps.isFetchingNextPage
            ? t(msg("Loading apps…"))
            : composioApps.isFetchNextPageError
              ? t(msg("Retry loading apps"))
              : t(msg("Load more apps")),
          detail: "",
          token: "",
          disabled: composioApps.isFetchingNextPage,
        })
      }
      if (matching.length > maxPerGroup || morePages || expanded) {
        apps.push({
          key: expanded ? "app-action:collapse" : "app-action:expand",
          kind: "app",
          action: expanded ? "collapse_apps" : "expand_apps",
          label: expanded ? t(msg("Show fewer apps")) : t(msg("View all apps")),
          detail: "",
          token: "",
        })
      }
      return apps
    })
  })

  const contextMentionsForMessage = (
    value: string,
    selectedMentions = composerMentions(),
    catalog = mentionItems()
  ) => {
    const selected = activeComposerContextMentions(value, selectedMentions).map(
      ({ mention }) => mention
    )
    const raw = activeContextMentions(
      value,
      catalog.flatMap((item) =>
        item.contextMention ? [item.contextMention] : []
      )
    )
    // Memory references live in the text itself (see lib/memoryLinks), so a
    // restored draft or an edited queue row carries them without extra state.
    // Only Chats resolve them; a code task or temporary chat sends plain text.
    const memory = memoryReferencesEnabled()
      ? memoryComposerMentions(value).map(({ mention }) => mention)
      : []
    const seen = new Set<string>()
    return [...selected, ...raw, ...memory].filter((mention) => {
      const key = `${mention.type}\0${mention.id}`
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  /** Mentions the composer shows as chips, including text-derived memory refs. */
  const visibleComposerMentions = (value: string) => [
    ...activeComposerContextMentions(value, composerMentions()),
    ...(memoryReferencesEnabled() ? memoryComposerMentions(value) : []),
  ]
  // The chips in the field right now. Read on every keystroke by the overlay,
  // the textarea's styling and prompt suggestions, so it is parsed once.
  const visibleMentions = createMemo(() =>
    visibleComposerMentions(composerText())
  )

  const transportMessage = (value: string) =>
    serializeComposerMentions(value, composerMentions())

  const handleMentionSelect = (item: MentionOption) => {
    if (item.action) {
      if (item.disabled) return
      if (item.action === "more_apps") {
        if (!composioApps.isFetchingNextPage) {
          void composioApps.fetchNextPage()
        }
      } else {
        setMentionIndex(0)
        setMentionAppsExpanded(item.action === "expand_apps")
      }
      // Touch sheets keep their search field focused; desktop keeps typing in
      // the composer. These controls never insert a token or close the picker.
      if (!isPhoneComposer()) scheduleMentionTextareaFocus({ force: true })
      return
    }
    const msg = composerText()
    const start = mentionStartPos()
    const before = msg.slice(0, start)
    const replacementLength = mentionOpenedFromMenu()
      ? 0
      : skillPickerActive()
        ? (msg.slice(start).match(/^\/[a-z0-9-]*/)?.[0].length ?? 1)
        : mentionQuery().length + 1 // +1 for @
    const after = msg.slice(start + replacementLength)
    const insertedToken = item.contextMention
      ? composerMentionDisplayToken(item.displayLabel ?? item.label)
      : item.token
    const trailingSpace = item.contextMention && !/^\s/.test(after) ? " " : ""
    const nextMessage = before + insertedToken + trailingSpace + after
    const caretPosition =
      before.length + insertedToken.length + trailingSpace.length
    if (item.contextMention) {
      setComposerMentions((current) =>
        addComposerMention(current, {
          mention: item.contextMention!,
          displayToken: insertedToken,
          iconUrl: item.iconUrl,
          iconKind: item.iconKind,
        })
      )
    }
    setComposerText(nextMessage)
    // Apply the controlled value before placing the caret during a touch gesture.
    flush()
    setMentionActive(false)
    setMentionQuery("")
    setMentionOpenedFromMenu(false)
    if (isPhoneComposer()) {
      // Keep the keyboard open through the touch selection gesture. Waiting for
      // a frame loses the user activation needed to focus on iOS WebKit.
      const textarea = textAreaRef
      if (canFocusTextareaNode(textarea)) {
        textarea.focus({ preventScroll: true })
        textarea.setSelectionRange(caretPosition, caretPosition)
      }
    } else {
      scheduleMentionTextareaFocus({ force: true, caretPosition })
    }
  }

  const openMobileMentionMenu = () => {
    setSkillPickerActive(false)
    const caretPosition = textAreaRef?.selectionStart ?? composerText().length
    clearComposerFocusLease()
    setMentionStartPos(caretPosition)
    setMentionQuery("")
    setMentionIndex(0)
    setMentionOpenedFromMenu(true)
    setMentionActive(true)
    textAreaRef?.blur()
  }

  const closeMobileMentionMenu = () => {
    setMentionActive(false)
    setMentionQuery("")
    setMentionIndex(0)
    setMentionOpenedFromMenu(false)
  }

  const handleArtifactPresented = (data: ArtifactPresentedEventData) => {
    const rawArtifact =
      data.artifact && typeof data.artifact === "object"
        ? (data.artifact as Record<string, unknown>)
        : null
    const parsedArtifact = AgentArtifactSchema.safeParse(data.artifact)
    const artifact = parsedArtifact.success ? parsedArtifact.data : null
    const parsedUri = parseDittoLink(
      typeof data.uri === "string" ? data.uri : ""
    )
    const artifactId =
      artifact?.id ||
      (typeof rawArtifact?.id === "string" ? rawArtifact.id : "") ||
      (parsedUri?.kind === "artifact" ? parsedUri.id : "")

    if (!artifactId) return

    const agentId =
      artifact?.agentId ||
      (typeof rawArtifact?.agentId === "string" ? rawArtifact.agentId : "") ||
      (parsedUri?.kind === "artifact" ? parsedUri.agentId : undefined) ||
      activeThreadId() ||
      "main"

    const toolCallId =
      typeof data.toolCallID === "string"
        ? data.toolCallID
        : typeof data.toolCallId === "string"
          ? data.toolCallId
          : ""
    const imagePreviewURL =
      (typeof data.previewURL === "string" ? data.previewURL : "") ||
      artifact?.previewURL ||
      (typeof rawArtifact?.previewURL === "string"
        ? rawArtifact.previewURL
        : "")
    const stableFileURL =
      (typeof data.fileURL === "string" ? data.fileURL : "") ||
      artifact?.fileURL ||
      (typeof rawArtifact?.fileURL === "string" ? rawArtifact.fileURL : "")
    const isImageArtifact =
      artifact?.artifactType === "image_generation" ||
      artifact?.contentType.startsWith("image/") ||
      (typeof rawArtifact?.artifactType === "string" &&
        rawArtifact.artifactType === "image_generation") ||
      (typeof rawArtifact?.contentType === "string" &&
        rawArtifact.contentType.startsWith("image/"))

    if (toolCallId && imagePreviewURL && isImageArtifact) {
      setImageCompleted(
        toolCallId,
        imagePreviewURL,
        artifact?.title ||
          (typeof rawArtifact?.title === "string" ? rawArtifact.title : ""),
        {
          displayed: true,
          presented: data.presented ?? true,
          artifactId,
          agentId,
          fileURL: stableFileURL || undefined,
          artifactURI: typeof data.uri === "string" ? data.uri : undefined,
          markdownLink:
            typeof data.markdownLink === "string"
              ? data.markdownLink
              : undefined,
          instruction:
            typeof data.message === "string" ? data.message : undefined,
        }
      )
    }

    queryClient.invalidateQueries({ queryKey: ["agent-artifacts"] })
    queryClient.invalidateQueries({
      queryKey: agentArtifactKeys.detail(agentId, artifactId),
    })
    viewArtifact(artifactId, agentId)
  }

  // Track if THIS device has an active SSE stream
  // Different from isWaitingForResponse which is UI state (loading indicator)
  // (distinct-boolean-states doctrine: local SSE ownership vs UI busy state)
  // Query polling should continue when !isLocalStreamActive (other device may be streaming)
  const [isLocalStreamActive, setIsLocalStreamActive] = createSignal(false)
  const [localStreamAgentID, setLocalStreamAgentID] = createSignal<
    string | null
  >(null)
  // The graph the local stream runs in: the user can switch Dittos while it
  // streams, and its waiting flag belongs to the graph it was sent from.
  const [localStreamGraphID, setLocalStreamGraphID] = createSignal<
    string | undefined
  >(undefined)
  const startLocalPromptStream = (agentID: string, graphID: string) => {
    setLocalStreamGraphID(graphID)
    setLocalStreamAgentID(agentID)
    setIsLocalStreamActive(true)
  }
  const clearLocalPromptStream = () => {
    const agentID = localStreamAgentID()
    if (agentID)
      setThreadWaiting(agentID, false, undefined, localStreamGraphID())
    setLocalStreamGraphID(undefined)
    setIsLocalStreamActive(false)
    setLocalStreamAgentID(null)
  }

  // Realtime channel for cross-device prompt status. While the socket is OPEN
  // the server pushes prompt.status frames and the 4s poll below stays
  // disabled; on degraded/connecting/idle sockets the poll is the fallback.
  const chatSocket = useChatSocket()
  const socketHealthy = () => chatSocket.status() === "open"
  // Local compatibility escape hatch: keep production capability negotiation
  // intact while allowing a dev checkout to use the established SSE prompt
  // path when a backend advertises chat commands but cannot execute turns.
  const usesBackendQueueScheduler = () =>
    import.meta.env.VITE_DISABLE_CHAT_COMMANDS !== "true" &&
    chatSocket.supports(CHAT_COMMAND_CAPABILITY)
  const supportsInlineSteer = () =>
    usesBackendQueueScheduler() &&
    chatSocket.supports(CHAT_QUEUE_STEER_CAPABILITY)

  // The active thread == the active "agent" for queue purposes. The chatQueue
  // cache and the thread topic are both keyed by this id ("main" for default).
  const activeAgentId = createMemo(() => activeThreadId() ?? MAIN_SESSION_ID)
  // Uses the same guarded query/cache as ChatFeed. Mobile compaction belongs
  // to this attached drawer so it cannot change the timeline's row geometry.
  const threadCompaction = useThreadCompactions(activeAgentId)
  const hasDrawerCompaction = () =>
    !isDesktopViewport() &&
    !temporaryComposerActive() &&
    !pendingAgentThread() &&
    (threadCompaction.latest() !== null ||
      (threadCompaction.live() !== null &&
        threadCompaction.live()?.status !== "skipped"))
  const closeSummaryDrawer = () => {
    const focusWasInDrawer = composerBodyRef
      ?.querySelector("#v2-composer-summary-drawer")
      ?.contains(document.activeElement)
    updateModelDrawerLayout(() => {
      setOpenCompactionKey(null)
      if (focusWasInDrawer) setIsContextFocused(true)
    })
    if (focusWasInDrawer)
      requestAnimationFrame(() => {
        // A deliberate outside click may already have focused another control.
        // Restore only when removing this drawer left focus on the document.
        if (
          document.activeElement !== document.body &&
          document.activeElement?.isConnected
        )
          return
        const trigger = composerBodyRef?.querySelector<HTMLButtonElement>(
          '[data-testid="compaction-drawer-trigger"]:not([disabled])'
        )
        if (trigger) trigger.focus({ preventScroll: true })
        else textAreaRef?.focus({ preventScroll: true })
      })
  }
  const toggleSummaryDrawer = (key: string) =>
    updateModelDrawerLayout(() => {
      setIsContextMenuOpen(false)
      setIsRecallMenuOpen(false)
      setIsModelSwitchOpen(false)
      setOpenCompactionKey((current) => (current === null ? key : null))
    })
  const summaryEntry = (
    compact: boolean,
    layout: "context" | "summary-preview"
  ) => (
    <Show when={hasDrawerCompaction()}>
      <CompactionDrawerEntry
        latest={threadCompaction.latest()}
        live={threadCompaction.live()}
        compact={compact}
        enabled={
          layout === "context"
            ? isContextPanelVisible()
            : isSummaryPreviewVisible()
        }
        active={openCompactionKey() !== null}
        onOpen={toggleSummaryDrawer}
        onClick={(event) => {
          if (event.detail === 0) {
            const latest = threadCompaction.latest()
            if (latest) toggleSummaryDrawer(compactionEntryKey(latest))
          } else {
            event.preventDefault()
            event.stopPropagation()
          }
        }}
        onPointerDown={(event) => {
          event.stopPropagation()
          preserveComposerContextFocus(event)
        }}
        onPointerUp={(event) => {
          event.stopPropagation()
          if (completeComposerContextTap(event)) {
            const latest = threadCompaction.latest()
            if (latest) toggleSummaryDrawer(compactionEntryKey(latest))
          }
        }}
        onPointerCancel={(event) => {
          event.stopPropagation()
          cancelComposerContextTap(event)
        }}
      />
    </Show>
  )
  const composerScopeKey = (): string =>
    JSON.stringify([
      authUser()?.uid ?? "",
      accountScopedStateVersion(),
      activeKgID(),
      activeAgentId(),
      mainSurface(),
    ])
  createEffect(composerScopeKey, (_value) => {
    setOpenCompactionKey(null)
  })
  createEffect(
    () => [openCompactionKey(), hasDrawerCompaction()],
    () => {
      if (openCompactionKey() !== null && !hasDrawerCompaction())
        setOpenCompactionKey(null)
    }
  )
  const composerRevisions = createComposerRevisionTracker()
  const observeComposerRevision = (): ComposerRevision =>
    composerRevisions.observe(composerScopeKey(), {
      messageText: message(),
      images: images(),
      documents: documents(),
      audios: audios(),
      mentions: composerMentions(),
    })
  // Observe each rendered draft revision before paint. Event handlers also
  // snapshot directly so an earlier send never consumes a newer draft.
  createRenderEffect(
    () => ({
      scope: composerScopeKey(),
      data: {
        messageText: message(),
        images: images(),
        documents: documents(),
        audios: audios(),
        mentions: composerMentions(),
      },
    }),
    ({ scope, data }) => {
      composerRevisions.observe(scope, data)
    }
  )
  createEffect(
    () => [authUser()?.uid, accountScopedStateVersion()] as const,
    ([uid, version]) => {
      setFailedComposerSubmissions((items) =>
        items.filter(
          (item) => item.uid === uid && item.accountVersion === version
        )
      )
    }
  )
  const failedSubmissionsHere = () =>
    failedComposerSubmissions().filter(
      (item) => item.scope === composerScopeKey()
    )
  const retainFailedSubmission = (
    revision: ComposerRevision,
    data: RollbackData,
    mentions: ComposerContextMention[]
  ): void => {
    const [uid, accountVersion] = JSON.parse(revision.scope) as [string, number]
    if (
      uid !== authUser()?.uid ||
      accountVersion !== accountScopedStateVersion()
    )
      return
    setFailedComposerSubmissions((items) => [
      ...items,
      {
        id: ++failedComposerSubmissionID,
        uid,
        accountVersion,
        scope: revision.scope,
        data,
        mentions,
      },
    ])
  }
  const recoverSubmission = (
    revision: ComposerRevision,
    data: RollbackData,
    mentions: ComposerContextMention[]
  ): boolean => {
    if (composerRevisions.owns(revision, observeComposerRevision())) {
      {
        restoreComposerData(data)
        setComposerMentions(mentions)
      }
      return true
    }
    retainFailedSubmission(revision, data, mentions)
    return false
  }
  type ActiveSubmission = {
    revision: ComposerRevision
    data: RollbackData
    mentions: ComposerContextMention[]
    dispatched: boolean
    /** The server accepted the prompt (its reply stream opened). */
    streamOpened?: boolean
    consumed: boolean
    cancelBeforeDispatch?: () => boolean
    pairID: string
    /** The server answered turn.submit (its turn id is known). */
    acked?: boolean
    /** That turn id, once known. */
    ackedTurnID?: string
    /** The thread (graph + id) this send went to, once resolved. */
    targetKey?: string
    /** Stop was pressed between turn.submit and its answer. */
    stopOnAck?: boolean
    /** The composer scope that Stop was pressed in. */
    stopScope?: string
  }
  let activeSubmission: ActiveSubmission | null = null
  const [stopRequest, setStopRequest] = createSignal<{
    scope: string
    state: "requesting" | "accepted" | "unconfirmed"
    retryable: boolean
    submission: ActiveSubmission | null
  } | null>(null)
  const stopRequestHere = () =>
    stopRequest()?.scope === composerScopeKey() ? stopRequest() : null
  const stoppingHere = () => {
    const request = stopRequestHere()
    // The legacy endpoint targets the user, not an identifiable turn. Never
    // repeat that global cancellation while its outcome is still unknown.
    return !!request && (request.state !== "unconfirmed" || !request.retryable)
  }
  const stopButtonLabel = () =>
    stopRequestHere()?.state === "unconfirmed" && stoppingHere()
      ? t(msg("Cancellation unconfirmed"))
      : stoppingHere()
        ? t(msg("Stopping response"))
        : t(msg("Stop generation"))
  // This device's own stream is in the visible thread of the visible Ditto.
  // Thread ids repeat across graphs, so the graph is compared too.
  // An unresolved graph reads kgID "" like Main, so nothing matches until it
  // resolves.
  const isLocalStreamOnActiveAgent = () =>
    activeGraph().ready &&
    isLocalStreamActive() &&
    localStreamAgentID() === activeAgentId() &&
    localStreamGraphID() === activeKgID()

  // Whether the legacy (unqueued) Stop has something to stop in the open
  // thread. The graph-blind flag is recomputed for whichever Ditto settles
  // last, so the open thread's own per-graph signals count too.
  const isLegacyStopTargetBusy = () =>
    isWaitingForResponse() ||
    isThreadWaiting(activeAgentId()) ||
    isLocalStreamOnActiveAgent()

  createEffect(
    () => [stopRequest(), isLegacyStopTargetBusy()],
    () => {
      const request = stopRequest()
      if (!request || request.state === "requesting") return
      if (!isLegacyStopTargetBusy()) {
        setStopRequest(null)
        return
      }
      if (request.state !== "accepted") return
      const timeout = setTimeout(() => {
        if (stopRequest() === request)
          setStopRequest({ ...request, state: "unconfirmed" })
      }, 10_000)
      return () => clearTimeout(timeout)
    }
  )

  // Visible-agent streaming drives the composer queue decision. Keep this
  // scoped to the active agent: stale/background waiting flags must not turn an
  // idle visible composer into Queue mode.
  const isActiveAgentStreamingForQueueing = createMemo(
    () =>
      canUseThreadQueue() &&
      (isThreadWaiting(activeAgentId()) ||
        isLocalStreamOnActiveAgent() ||
        isSessionStreaming(activeAgentId()))
  )
  // Visible-agent streaming drives only visible affordances: Stop, the typing
  // placeholder, and whether THIS visible queue may auto-run. A different agent
  // can be busy without making the current composer look like it is typing.
  const isVisibleAgentStreaming = createMemo(
    () =>
      // The new-task composer has no running turn of its own; a chat that is
      // still streaming elsewhere must not turn its Send into Stop.
      !codeComposerActive() &&
      // A temporary chat streams outside the conversation store; the surface
      // reports it here so Stop shows in the composer as it does for a thread.
      ((temporaryComposerActive() && temporaryChatStreaming()) ||
        isActiveAgentStreamingForQueueing() ||
        // The legacy flag is not graph-scoped: it is only a fallback while NO
        // thread in ANY Ditto holds a waiting flag, or another Ditto's stream
        // shows Stop here (ditto-app#2243).
        (isWaitingForResponse() &&
          !isAnyThreadWaitingInAnyGraph() &&
          localStreamAgentID() === null))
  )
  // Queue routing is app-wide: a concrete local/remote stream in any agent
  // serializes new sends into the visible agent's queue. Do not use the legacy
  // global waiting flags here; those event-latched values can outlive a stream
  // and previously left idle composers stuck in Queue mode.
  const isAnyPromptBusyForQueueing = createMemo(
    () =>
      canUseThreadQueue() &&
      (isActiveAgentStreamingForQueueing() ||
        isLocalStreamActive() ||
        isAnySessionStreaming())
  )
  const composerHasText = () => composerText().trim().length > 0
  const composerHasContent = () =>
    composerHasText() ||
    (!temporaryComposerActive() &&
      !codeComposerActive() &&
      (images().length > 0 || documents().length > 0 || audios().length > 0))

  // ---- The turn machine's Submitting state (DITTO-2108) ----
  //
  // This composer's own share of the turn: from the moment a send consumes
  // the draft until something from the server holds the turn (a waiting or
  // streaming signal for the chat, or a terminal frame for the turn). It is
  // its own signal, not folded into isWaitingForResponse: that one is set by
  // server events, polling and other devices, and has its own lifecycle.
  //
  // `submitting` is the synchronous copy (signal writes are deferred);
  // `submittingTurn` is what the UI reads.
  type SubmittingTurn = {
    token: number
    /** The chat the turn runs in. */
    agentID: string
    /** The chat on screen when the send consumed the draft. A send from a
     * new-thread draft creates its thread, so the two can differ until the
     * new thread is activated. */
    originAgentID: string
    /** Set once the server accepted the turn into its queue. */
    turnID: string
    handedOff: boolean
  }
  const TEMPORARY_SUBMIT_AGENT = "\u0000temporary"
  const [submittingTurn, setSubmittingTurn] =
    createSignal<SubmittingTurn | null>(null)
  let submitting: SubmittingTurn | null = null
  let submittingTokenSeq = 0
  let submitHandoffTimer: ReturnType<typeof setTimeout> | undefined
  const writeSubmitting = (next: SubmittingTurn | null) => {
    submitting = next
    setSubmittingTurn(next)
  }
  const beginSubmittingTurn = (
    agentID: string,
    originAgentID: string
  ): number => {
    if (submitHandoffTimer !== undefined) clearTimeout(submitHandoffTimer)
    submitHandoffTimer = undefined
    submittingTokenSeq += 1
    writeSubmitting({
      token: submittingTokenSeq,
      agentID,
      originAgentID,
      turnID: "",
      handedOff: false,
    })
    return submittingTokenSeq
  }
  const releaseSubmittingTurn = (token: number) => {
    if (submitting?.token !== token) return
    if (submitHandoffTimer !== undefined) clearTimeout(submitHandoffTimer)
    submitHandoffTimer = undefined
    writeSubmitting(null)
  }
  /** The server holds the turn but has not started it: keep Submitting until
   * a frame for it arrives, bounded by SUBMIT_HANDOFF_GRACE_MS. */
  const handOffSubmittingTurn = (token: number, turnID: string) => {
    if (submitting?.token !== token) return
    writeSubmitting({ ...submitting, turnID, handedOff: true })
    if (submitHandoffTimer !== undefined) clearTimeout(submitHandoffTimer)
    submitHandoffTimer = setTimeout(() => {
      submitHandoffTimer = undefined
      releaseSubmittingTurn(token)
    }, SUBMIT_HANDOFF_GRACE_MS)
  }
  onCleanup(() => {
    if (submitHandoffTimer !== undefined) clearTimeout(submitHandoffTimer)
  })
  const serverHoldsTurn = (agentID: string): boolean =>
    agentID === TEMPORARY_SUBMIT_AGENT
      ? temporaryChatStreaming()
      : isThreadWaiting(agentID) || isSessionStreaming(agentID)
  // A handed-off turn is the server's once a waiting or streaming signal for
  // its chat says so. Released only after that signal is up, so the turn
  // goes from Submitting to Waiting or Streaming and never reads Idle.
  createEffect(
    () => {
      const turn = submittingTurn()
      if (!turn?.handedOff) return null
      return serverHoldsTurn(turn.agentID) ? turn.token : null
    },
    (token) => {
      if (token !== null) releaseSubmittingTurn(token)
    }
  )
  const isSubmittingVisible = createMemo((): boolean => {
    const turn = submittingTurn()
    if (!turn || codeComposerActive()) return false
    if (temporaryComposerActive())
      return turn.agentID === TEMPORARY_SUBMIT_AGENT
    const visible = activeAgentId()
    return turn.agentID === visible || turn.originAgentID === visible
  })

  // ---- The two machines and the send button as their function ----
  const composerDraftState = createMemo(() =>
    draftStateFor({
      hasContent: composerHasContent(),
      composing: promptComposing(),
    })
  )
  const composerTurnState = createMemo(() =>
    turnStateFor({
      submitting: isSubmittingVisible(),
      waiting: isVisibleAgentStreaming(),
      streaming:
        (temporaryComposerActive() && temporaryChatStreaming()) ||
        (!temporaryComposerActive() &&
          !codeComposerActive() &&
          isSessionStreaming(activeAgentId())),
    })
  )
  // "blocked" is the out-of-usage state: the composer's controls are swapped
  // for a card. The other layouts size rows of one-line controls, so the card
  // needs its own layout or it inherits a cell it cannot fit in.
  // Which panel the deck shows at rest: the context chips while the
  // composer is in use, the summary chip when there is a compaction, else
  // nothing.
  const composerDeckPanel = createMemo<
    "idle" | "context" | "summary-preview" | "blocked"
  >(() => {
    if (showUsageLimitCard()) return "blocked"
    // Where a code task works is part of the task, not an option behind a
    // focus: the workspace chip stays on the deck in Code mode.
    if (codeComposerActive()) return "context"
    // On a phone the context chips are the composer's own action row, beside
    // Add (DITTO-2180), so they are always there. Their panel carries the
    // summary chip too, which is why a phone never shows the summary preview.
    if (!isDesktopViewport()) return "context"
    return composerHasText() ||
      isTextareaFocused() ||
      isContextFocused() ||
      isContextMenuOpen() ||
      isRecallMenuOpen() ||
      isModelSwitchOpen() ||
      isMobileModelPickerOpen()
      ? "context"
      : hasDrawerCompaction()
        ? "summary-preview"
        : "idle"
  })
  // The composer's in-flow shape. Only this decides the composer's height,
  // and nothing a focus does changes it (DITTO-2108): the context chips a
  // focus reveals are an overlay over the bottom of the feed on a phone, as
  // the model drawer, the model picker and the summary are. A row is in flow
  // only when it is there regardless of focus: a code task's workspace chip,
  // or a chat's resting summary chip (whose row then carries the context
  // chips while the composer is in use).
  const composerFlowLayout = createMemo<
    "idle" | "context" | "summary-preview" | "blocked"
  >(() => {
    if (showUsageLimitCard()) return "blocked"
    if (codeComposerActive()) return "context"
    return hasDrawerCompaction() ? "summary-preview" : "idle"
  })
  // The flow shape plus the overlay that is open, if any. The device capture
  // and the stylesheet read these values from data-v2-composer-layout.
  const composerLayout = createMemo<
    | "idle"
    | "context"
    | "model"
    | "picker"
    | "summary-preview"
    | "summary"
    | "blocked"
  >(() => {
    if (showUsageLimitCard()) return "blocked"
    if (hasDrawerCompaction() && openCompactionKey() !== null) return "summary"
    if (isMobileModelPickerOpen()) return "picker"
    if (isContextMenuOpen()) return "model"
    return composerDeckPanel()
  })
  // The context chips are the handle of every overlay opened from them, so
  // they stay on the deck while the drawer, picker or summary is open.
  const isContextPanelVisible = () => composerDeckPanel() === "context"
  const isSummaryPreviewVisible = () =>
    composerDeckPanel() === "summary-preview"

  // Latches true once we know the active agent has a queue, so the fetch gate
  // can keep the panel alive between turns even if the socket briefly degrades.
  // Updated from the query data below (kept as a signal to avoid a TDZ cycle
  // with chatQueueQuery's own enable gate).
  const [hasKnownQueue, setHasKnownQueue] = createSignal(false)

  // Per-agent queued/running messages, seeded from the REST chat-messages GET
  // and then patched in place by the ChatSocketProvider queue reducers (both
  // write chatQueueKey(graphID, agentID)). Enable is RELAXED from the streaming-only gate
  // (#1845 starved the cache): a backlog can outlive the running turn, so keep
  // it visible BETWEEN turns. Fetch whenever the socket is healthy, while the
  // any prompt is busy, or once a queue is already known — so the visible
  // agent's panel can receive follow-ups while another agent is responding and
  // doesn't vanish the moment a turn finishes.
  const chatQueueQuery = useQuery(() => ({
    queryKey: chatQueueKey(activeGraph().kgID, activeAgentId()),
    queryFn: () =>
      listChatMessagesREST(activeAgentId(), activeGraph().kgID).then(
        (history) => chatHistoryToQueueState(activeAgentId(), history)
      ),
    enabled:
      !!authUser()?.uid &&
      activeGraph().ready &&
      chatSocketRoutesAvailable() &&
      (usesBackendQueueScheduler() ||
        socketHealthy() ||
        isAnyPromptBusyForQueueing() ||
        hasKnownQueue()),
    refetchOnWindowFocus: false,
    retry: false,
  }))
  const [activeQueueState, setActiveQueueState] = createSignal<ChatQueueState>()
  // Read from the cache, not `chatQueueQuery.data` (DITTO-2553): the query's
  // async data node for a newly opened agent held the whole thread switch until
  // this request answered, and a `.data` read in a tracked scope also evicted
  // the composer into its Suspense fallback on refetch. The snapshot is
  // undefined until the entry has successful data, as the old gate was.
  const chatQueueState = useChatQueueSnapshot(() =>
    chatQueueKey(activeGraph().kgID, activeAgentId())
  )
  createEffect(
    () => [chatQueueState(), activeAgentId()] as const,
    ([state, agentID]) => {
      // Never let another agent's queue drive this visible composer's
      // Queue/Send decision.
      // A fresh object per revision, so a patched queue always notifies.
      setActiveQueueState(
        state?.agentID && state.agentID !== agentID
          ? undefined
          : state && { ...state }
      )
    }
  )
  const queueRowIDs = (row: ChatSocketEvent): string[] =>
    [row.id, row.messageID, row.clientMessageID].filter(
      (id): id is string => typeof id === "string" && id.length > 0
    )
  const queueRowID = (row: ChatSocketEvent) => queueRowIDs(row)[0] ?? ""
  const queueRowMatchesID = (row: ChatSocketEvent, id: string) =>
    !!id && queueRowIDs(row).includes(id)
  const queueRowsMatch = (a: ChatSocketEvent, b: ChatSocketEvent) => {
    const aIDs = queueRowIDs(a)
    if (aIDs.length === 0) return false
    return aIDs.some((id) => queueRowMatchesID(b, id))
  }
  const queueRowHasTrackedID = (
    row: ChatSocketEvent,
    trackedIDs: readonly string[]
  ) => {
    const rowIDs = queueRowIDs(row)
    return rowIDs.some((id) => trackedIDs.includes(id))
  }
  const queueRowSequence = (row: ChatSocketEvent) => {
    const sequence = row.sequence || row.seq
    return Number.isFinite(sequence) && sequence > 0
      ? sequence
      : Number.POSITIVE_INFINITY
  }
  const queueRowTimestamp = (value: string) => {
    const timestamp = Date.parse(value)
    return Number.isFinite(timestamp) ? timestamp : Number.POSITIVE_INFINITY
  }
  const compareQueueOrderValue = (a: number, b: number) =>
    a === b ? 0 : a < b ? -1 : 1
  const compareQueueRows = (a: ChatSocketEvent, b: ChatSocketEvent) => {
    const sequenceDelta = compareQueueOrderValue(
      queueRowSequence(a),
      queueRowSequence(b)
    )
    if (sequenceDelta !== 0) return sequenceDelta

    const createdDelta = compareQueueOrderValue(
      queueRowTimestamp(a.createdAt),
      queueRowTimestamp(b.createdAt)
    )
    if (createdDelta !== 0) return createdDelta

    return compareQueueOrderValue(
      queueRowTimestamp(a.updatedAt),
      queueRowTimestamp(b.updatedAt)
    )
  }
  type QueueMessageRef = { agentID: string; id: string }
  const [locallyRunningQueueMessageRefs, setLocallyRunningQueueMessageRefs] =
    createSignal<QueueMessageRef[]>([])
  const [
    locallyCompletedQueueMessageRefs,
    setLocallyCompletedQueueMessageRefs,
  ] = createSignal<QueueMessageRef[]>([])
  const [
    autoRunAttemptedQueueMessageRefs,
    setAutoRunAttemptedQueueMessageRefs,
  ] = createSignal<QueueMessageRef[]>([])
  const [queueAutoRunArmed, setQueueAutoRunArmed] = createSignal(false)
  let queueAutoRunTimer: ReturnType<typeof setTimeout> | null = null
  const queueRefIDsForAgent = (
    refs: readonly QueueMessageRef[],
    agentID: string
  ) => refs.filter((ref) => ref.agentID === agentID).map((ref) => ref.id)
  const addQueueRefs = (
    setRefs: typeof setLocallyRunningQueueMessageRefs,
    agentID: string,
    nextIDs: readonly string[]
  ) => {
    if (nextIDs.length === 0) return
    setRefs((refs) => {
      const merged = [...refs]
      let changed = false
      for (const id of nextIDs) {
        if (merged.some((ref) => ref.agentID === agentID && ref.id === id)) {
          continue
        }
        merged.push({ agentID, id })
        changed = true
      }
      return changed ? merged : refs
    })
  }
  const removeQueueRefs = (
    setRefs: typeof setLocallyRunningQueueMessageRefs,
    agentID: string,
    removeIDs: readonly string[]
  ) => {
    if (removeIDs.length === 0) return
    setRefs((refs) =>
      refs.some((ref) => ref.agentID === agentID && removeIDs.includes(ref.id))
        ? refs.filter(
            (ref) => ref.agentID !== agentID || !removeIDs.includes(ref.id)
          )
        : refs
    )
  }
  const queueRowAgentID = (row: ChatSocketEvent, fallback = activeAgentId()) =>
    row.agentID || fallback
  const markQueueRowLocallyRunning = (
    row: ChatSocketEvent,
    agentID = queueRowAgentID(row)
  ) => {
    addQueueRefs(setLocallyRunningQueueMessageRefs, agentID, queueRowIDs(row))
  }
  const unmarkQueueRowLocallyRunning = (
    row: ChatSocketEvent,
    agentID = queueRowAgentID(row)
  ) => {
    removeQueueRefs(
      setLocallyRunningQueueMessageRefs,
      agentID,
      queueRowIDs(row)
    )
  }
  const markQueueRowLocallyCompleted = (
    row: ChatSocketEvent,
    agentID = queueRowAgentID(row)
  ) => {
    addQueueRefs(setLocallyCompletedQueueMessageRefs, agentID, queueRowIDs(row))
  }
  const markQueueRowAutoRunAttempted = (
    row: ChatSocketEvent,
    agentID = queueRowAgentID(row)
  ) => {
    addQueueRefs(setAutoRunAttemptedQueueMessageRefs, agentID, queueRowIDs(row))
  }
  // A send this composer expects to start at once, because nothing in its chat
  // was running or queued. The server still inserts the turn as `queued`,
  // publishes that row and returns it in the turn.submit result before its
  // scheduler claims the turn, so for a moment the cache holds one queued row
  // that is about to run, and the queue panel flashed in the composer for it
  // on most sends. Keyed by the clientMessageID the
  // row echoes, and dropped once the turn ends, when the server answers that
  // it queued the turn after all, or after SUBMIT_HANDOFF_GRACE_MS, so a turn
  // that really waits is never hidden.
  // Keyed by clientMessageID. Each mark owns its timer, so an expired timer
  // can never clear a newer mark for the same id. `ids` gains the turn id once
  // the server names it, which is what the turn's stream frames carry.
  type StartingMark = {
    agentID: string
    ids: string[]
    seen: boolean
    timer: ReturnType<typeof setTimeout>
  }
  const startingMarks = new Map<string, StartingMark>()
  const [startingQueueMessageRefs, setStartingQueueMessageRefs] = createSignal<
    QueueMessageRef[]
  >([])
  const publishStartingMarks = () =>
    setStartingQueueMessageRefs(
      [...startingMarks.values()].flatMap((mark) =>
        mark.ids.map((id) => ({ agentID: mark.agentID, id }))
      )
    )
  const forgetQueueMessageStart = (clientMessageID: string) => {
    const mark = startingMarks.get(clientMessageID)
    if (!mark) return
    clearTimeout(mark.timer)
    startingMarks.delete(clientMessageID)
    publishStartingMarks()
  }
  const expectQueueMessageToStart = (
    agentID: string,
    clientMessageID: string
  ) => {
    forgetQueueMessageStart(clientMessageID)
    const mark: StartingMark = {
      agentID,
      ids: [clientMessageID],
      seen: false,
      timer: setTimeout(() => {
        if (startingMarks.get(clientMessageID) === mark)
          forgetQueueMessageStart(clientMessageID)
      }, SUBMIT_HANDOFF_GRACE_MS),
    }
    startingMarks.set(clientMessageID, mark)
    publishStartingMarks()
  }
  // Turns whose end arrived recently. A short turn can end before its
  // turn.submit answer names it, and that answer must not mark a finished turn.
  const endedQueueTurnIDs = new Set<string>()
  const ENDED_QUEUE_TURN_IDS_KEPT = 64
  // The server answered `starting`: mark the send if dispatch did not (a turn
  // ahead of it ended in the meantime), then key the mark by the turn id the
  // stream frames carry.
  const linkQueueMessageStart = (
    agentID: string,
    clientMessageID: string,
    turnID: string
  ) => {
    if (!turnID) return
    if (endedQueueTurnIDs.has(turnID)) {
      forgetQueueMessageStart(clientMessageID)
      return
    }
    if (!startingMarks.has(clientMessageID))
      expectQueueMessageToStart(agentID, clientMessageID)
    const mark = startingMarks.get(clientMessageID)
    if (!mark || mark.ids.includes(turnID)) return
    mark.ids.push(turnID)
    publishStartingMarks()
  }
  // A turn that ended, in any thread (the composer may be showing another).
  const forgetEndedQueueMessageStart = (event: ChatSocketEvent) => {
    if (
      event.type !== "stream.done" &&
      event.type !== "stream.error" &&
      !isTerminalQueueMessage(event)
    )
      return
    const ids = [
      event.turnID,
      event.messageID,
      event.id,
      event.clientMessageID,
    ].filter((id): id is string => typeof id === "string" && id.length > 0)
    // Only turn ids are remembered (a late answer looks up its turn id), so
    // other ids never crowd one out. As in the listener below, a frame
    // without turnID names its turn by messageID; a queue row shares its id.
    const endedTurnID =
      event.turnID ||
      event.messageID ||
      (event.type === "message" ? event.id : "")
    if (endedTurnID) {
      endedQueueTurnIDs.delete(endedTurnID)
      endedQueueTurnIDs.add(endedTurnID)
    }
    while (endedQueueTurnIDs.size > ENDED_QUEUE_TURN_IDS_KEPT) {
      const oldest = endedQueueTurnIDs.values().next().value
      if (oldest === undefined) break
      endedQueueTurnIDs.delete(oldest)
    }
    for (const [clientMessageID, mark] of startingMarks) {
      if (mark.ids.some((id) => ids.includes(id)))
        forgetQueueMessageStart(clientMessageID)
    }
  }
  onCleanup(() => {
    for (const mark of startingMarks.values()) clearTimeout(mark.timer)
    startingMarks.clear()
  })
  const isQueueRowAutoRunAttempted = (row: ChatSocketEvent) =>
    queueRowHasTrackedID(
      row,
      queueRefIDsForAgent(
        autoRunAttemptedQueueMessageRefs(),
        queueRowAgentID(row)
      )
    )
  const clearQueueAutoRunTimer = () => {
    if (queueAutoRunTimer === null) return
    clearTimeout(queueAutoRunTimer)
    queueAutoRunTimer = null
  }
  const activeLocallyRunningQueueMessageIDs = createMemo(() =>
    queueRefIDsForAgent(locallyRunningQueueMessageRefs(), activeAgentId())
  )
  const activeLocallyCompletedQueueMessageIDs = createMemo(() =>
    queueRefIDsForAgent(locallyCompletedQueueMessageRefs(), activeAgentId())
  )
  const activeStartingQueueMessageIDs = createMemo(() =>
    queueRefIDsForAgent(startingQueueMessageRefs(), activeAgentId())
  )
  // Every device open on a chat sees a new turn arrive `queued` and turn
  // `running` a moment later: the server starts a turn at once when nothing
  // else is running or waiting in its chat, and says so in a later frame.
  // Only the device that sent it can mark it starting, so on every other
  // device a lone queued row is read as about to start for
  // ABOUT_TO_START_GRACE_MS. One still queued after that is a real wait, and
  // rows already waiting when a chat's queue loads show at once.
  const queuedRowFirstSeen = new Map<string, number>()
  let queuedRowSeenAgentID: string | null = null
  const [queuedRowGraceVersion, setQueuedRowGraceVersion] = createSignal(0)
  let queuedRowGraceTimer: ReturnType<typeof setTimeout> | null = null
  // Query data is reconciled in place, so a new row does not change the
  // state's identity: track the queued row ids themselves.
  createEffect(
    () => {
      const state = activeQueueState()
      return [
        state === undefined,
        activeAgentId(),
        (state?.items ?? [])
          .filter((row) => row.status === "queued")
          .map(queueRowID)
          .filter((key) => key.length > 0),
      ] as const
    },
    ([missing, agentID, queuedKeys]) => {
      if (missing) {
        queuedRowSeenAgentID = null
        return
      }
      const loaded = queuedRowSeenAgentID === agentID
      queuedRowSeenAgentID = agentID
      // 0 = known before this chat's queue loaded: never about to start.
      const now = loaded ? Date.now() : 0
      const present = new Set(queuedKeys)
      for (const key of present)
        if (!queuedRowFirstSeen.has(key)) queuedRowFirstSeen.set(key, now)
      for (const key of queuedRowFirstSeen.keys())
        if (!present.has(key)) queuedRowFirstSeen.delete(key)
      if (queuedRowGraceTimer !== null) clearTimeout(queuedRowGraceTimer)
      queuedRowGraceTimer = null
      // Wake when the earliest row still in its grace runs out of it, so a
      // later queue change never pushes back a reveal that is already due.
      const nowMs = Date.now()
      let nextReveal = Infinity
      for (const seen of queuedRowFirstSeen.values()) {
        const reveal = seen + ABOUT_TO_START_GRACE_MS
        if (reveal > nowMs && reveal < nextReveal) nextReveal = reveal
      }
      if (nextReveal === Infinity) return
      queuedRowGraceTimer = setTimeout(() => {
        queuedRowGraceTimer = null
        setQueuedRowGraceVersion((version) => version + 1)
      }, nextReveal - nowMs)
    }
  )
  onCleanup(() => {
    if (queuedRowGraceTimer !== null) clearTimeout(queuedRowGraceTimer)
  })
  const isLoneRowAboutToStart = (
    items: readonly ChatSocketEvent[],
    row: ChatSocketEvent
  ) => {
    if (isThreadWaiting(activeAgentId())) return false
    const othersActive = items.some(
      (item) =>
        item !== row && (item.status === "queued" || item.status === "running")
    )
    if (othersActive) return false
    // A row not recorded yet is new only once this chat's queue has loaded;
    // before that it was already waiting when the queue arrived.
    // A row with no id cannot be timed, so it is never held back.
    const key = queueRowID(row)
    if (!key) return false
    const seen =
      queuedRowFirstSeen.get(key) ??
      (queuedRowSeenAgentID === activeAgentId() ? Date.now() : 0)
    return Date.now() - seen < ABOUT_TO_START_GRACE_MS
  }
  const activeQueuedMessages = createMemo(() => {
    queuedRowGraceVersion()
    const locallyRunningIDs = activeLocallyRunningQueueMessageIDs()
    const locallyCompletedIDs = activeLocallyCompletedQueueMessageIDs()
    const startingIDs = activeStartingQueueMessageIDs()
    const items = activeQueueState()?.items ?? []
    return items
      .filter(
        (item) =>
          item.status === "queued" &&
          !queueRowHasTrackedID(item, locallyRunningIDs) &&
          !queueRowHasTrackedID(item, locallyCompletedIDs) &&
          !queueRowHasTrackedID(item, startingIDs) &&
          !isLoneRowAboutToStart(items, item)
      )
      .slice()
      .sort(compareQueueRows)
  })
  const activeQueuedCount = createMemo(() => activeQueuedMessages().length)
  const [queueDragOrder, setQueueDragOrder] = createSignal<string[]>([])
  const [queueDragSourceOrder, setQueueDragSourceOrder] = createSignal<
    string[]
  >([])
  const [queueDragLayout, setQueueDragLayout] =
    createSignal<QueueDragLayout | null>(null)
  const [queueDragMessageID, setQueueDragMessageID] = createSignal("")
  const [queueDragPendingMessageID, setQueueDragPendingMessageID] =
    createSignal("")
  const [queueDragPointerID, setQueueDragPointerID] = createSignal<
    number | null
  >(null)
  const [queueDragStartPoint, setQueueDragStartPoint] = createSignal<{
    x: number
    y: number
  } | null>(null)
  const [queueDragLatestY, setQueueDragLatestY] = createSignal(0)
  const [queueDragOffsetY, setQueueDragOffsetY] = createSignal(0)
  const [queueDragSettling, setQueueDragSettling] = createSignal(false)
  const [queueDragPauseConfirmed, setQueueDragPauseConfirmed] =
    createSignal(false)
  const [queuePauseRequest, setQueuePauseRequest] =
    createSignal<QueuePauseRequest | null>(null)
  const queuePauseRequestPending = () => queuePauseRequest() !== null
  const [queueReorderPendingMessageID, setQueueReorderPendingMessageID] =
    createSignal("")
  const [queueResumeAt, setQueueResumeAt] = createSignal(0)
  const [queueReorderAnnouncement, setQueueReorderAnnouncement] =
    createSignal("")
  const queueReorderSupported = () =>
    chatSocket.supports(CHAT_QUEUE_REORDER_CAPABILITY)
  const queueReorderInteractionActive = () =>
    queuePauseRequestPending() ||
    !!queueDragPendingMessageID() ||
    !!queueDragMessageID() ||
    !!queueReorderPendingMessageID()
  const queueIngestionPaused = () =>
    queueReorderInteractionActive() || queueResumeAt() > 0
  const displayedQueuedMessages = createMemo(() => {
    const rows = activeQueuedMessages()
    // Pointer sorting keeps the DOM in its source order and moves rows with
    // transforms. Physically reordering the <For> source while a pointer is
    // captured makes the held row jump out from under the user's hand.
    const orderedIDs =
      queueDragSourceOrder().length > 0
        ? queueDragSourceOrder()
        : queueDragOrder()
    if (orderedIDs.length === 0) return rows
    const rowsByID = new Map(rows.map((row) => [queueRowID(row), row]))
    const orderedRows = orderedIDs.flatMap((id) => {
      const row = rowsByID.get(id)
      if (!row) return []
      rowsByID.delete(id)
      return [row]
    })
    return [
      ...orderedRows,
      ...rows.filter((row) => rowsByID.has(queueRowID(row))),
    ]
  })
  const queueDragRowOffsets = createMemo<Record<string, number>>(() => {
    const layout = queueDragLayout()
    if (!layout) return {}
    const orderedIDs = queueDragOrder()
    if (orderedIDs.length !== layout.sourceOrder.length) return {}

    const firstRow = layout.rows[layout.sourceOrder[0] ?? ""]
    if (!firstRow) return {}
    let nextTop = firstRow.top
    const offsets: Record<string, number> = {}
    for (const id of orderedIDs) {
      const row = layout.rows[id]
      if (!row) continue
      offsets[id] = nextTop - row.top
      nextTop += row.height + layout.gap
    }
    return offsets
  })
  const queueDragRowTransform = (messageID: string) => {
    if (!queueDragLayout()) return undefined
    if (queueDragMessageID() === messageID) {
      const translateY = queueDragSettling()
        ? (queueDragRowOffsets()[messageID] ?? 0)
        : queueDragOffsetY()
      return `translate3d(0, ${translateY}px, 0) scale(1.025)`
    }
    const translateY = queueDragRowOffsets()[messageID] ?? 0
    return `translate3d(0, ${translateY}px, 0)`
  }
  const activeRunningMessages = createMemo(() =>
    (activeQueueState()?.items ?? []).filter(
      (item) => item.status === "running"
    )
  )
  const activeQueueItemCount = createMemo(
    () => activeQueueState()?.items.length ?? 0
  )
  const hasQueuedSubmitTarget = createMemo(
    () =>
      activeQueuedCount() > 0 ||
      activeRunningMessages().length > 0 ||
      activeLocallyRunningQueueMessageIDs().length > 0
  )
  const isPromptBusyForQueueing = createMemo(() => {
    if (usesBackendQueueScheduler()) {
      return (
        isActiveAgentStreamingForQueueing() ||
        activeRunningMessages().length > 0
      )
    }
    return (
      isAnyPromptBusyForQueueing() ||
      (isWaitingForResponse() && hasQueuedSubmitTarget())
    )
  })
  const shouldQueueSubmit = createMemo(
    () =>
      !codeComposerActive() &&
      canUseThreadQueue() &&
      (isPromptBusyForQueueing() || hasQueuedSubmitTarget())
  )
  // Whether a send now joins the chat's queue. Submitting counts as busy for
  // a queue-capable chat: the server will queue a second message behind it.
  const queuesNextSend = createMemo(
    () =>
      shouldQueueSubmit() ||
      (composerTurnState() === "submitting" &&
        !codeComposerActive() &&
        canUseThreadQueue())
  )
  const composerSendControl = createMemo(() =>
    sendControlFor(composerDraftState(), composerTurnState(), {
      queues: queuesNextSend(),
    })
  )
  const showStopInSendSlot = () => composerSendControl().action === "stop"
  const showSeparateStop = () =>
    turnIsBusy(composerTurnState()) && composerDraftState() !== "empty"
  // What the device capture and the stylesheet read: a projection of the
  // two machines, with the values they had before the machines existed.
  const composerVisualMode = () => composerModeFor(composerSendControl())
  let compactAttachAction: (() => void) | undefined
  const compactMobileComposer = () =>
    !isDesktopViewport() && !codeChromeActive()
  // A draft (including attachments or edits) always owns Send. While busy,
  // keep the existing Stop/queue machine in charge rather than offering Live.
  const showCompactLiveAction = () =>
    compactMobileComposer() &&
    hasAudioInput() &&
    composerDraftState() === "empty" &&
    composerTurnState() === "idle" &&
    !editingMessage()
  // Keep ownership in the composer when its Live button becomes Send. The
  // header otherwise mistakes the unmounted button for a missing composer
  // and adds another Live control while the user is typing.
  registerComposerLiveEntry(
    () =>
      compactMobileComposer() &&
      hasAudioInput() &&
      !showUsageLimitCard() &&
      ["chat", "new-chat", "temporary"].includes(mainSurface())
  )
  const activePixelAgent = createMemo(() => {
    const pending = pendingAgentThread()
    const list = sidebarAgents?.() ?? []
    const pendingIsMain =
      pending?.agentId === "main" ||
      list.some(
        (agent) => agent.id === pending?.agentId && agent.kind === "main"
      )
    if (pending && !pending.main && !pendingIsMain && !activeThreadId()) {
      return list.find((agent) => agent.id === pending.agentId)
    }
    return activeBotFor(activeThreadId(), threadSessions(), list)
  })
  const activePixelStage = createMemo(() => {
    const bot = activePixelAgent()
    if (
      !bot ||
      bot.kind === "main" ||
      (typeof bot.metadata.logoKey === "string" &&
        bot.metadata.logoKey.length > 0)
    ) {
      return {
        agentKey: "main",
        shape: "round" as const,
        tint: PIXEL_PALETTES.tide.accent,
        rimColor: "#B9F6F8",
        coreColor: PIXEL_PALETTES.tide.core,
      }
    }
    const look = pixelLookFor({
      id: bot.id,
      kind: bot.kind,
      name: bot.name,
      description:
        typeof bot.metadata.description === "string"
          ? bot.metadata.description
          : "",
      paperLook: storedPaperLook(bot.metadata.avatar),
    })
    const palette = PIXEL_PALETTES[look.color]
    return {
      agentKey: pixelStageKeyFor(bot),
      shape: look.shape,
      tint: palette.accent,
      rimColor: palette.rim,
      coreColor: palette.core,
    }
  })

  // The bot this composer talks to, by name, when it is not Main Ditto:
  // "Message Ditto" in another bot's chat misdirects the reader.
  const activeBotName = createMemo((): string => {
    // A new thread started from an agent's + has no thread yet: name the
    // agent it is addressed to, not Ditto.
    const pending = pendingAgentThread()
    const pendingIsMain =
      pending?.agentId === "main" ||
      (sidebarAgents?.() ?? []).some(
        (agent) => agent.id === pending?.agentId && agent.kind === "main"
      )
    if (pending && !pending.main && !pendingIsMain && !activeThreadId())
      return pending.agentName?.trim() ?? ""
    return (
      activeBotFor(
        activeThreadId(),
        threadSessions(),
        sidebarAgents?.() ?? []
      )?.name.trim() ?? ""
    )
  })
  const typingPlaceholder = (): string =>
    activeBotName()
      ? t(msg("{{name}} is typing..."), { name: activeBotName() })
      : t(msg("Ditto is typing..."))
  const defaultComposerPlaceholder = (): string =>
    codeComposerActive()
      ? t(msg("What should Ditto Code do?"))
      : codeThreadComposerActive()
        ? t(msg("Follow up on this task"))
        : temporaryComposerActive()
          ? "Temporary message"
          : activeBotName()
            ? t(msg("Message {{name}}"), { name: activeBotName() })
            : "Message Ditto"
  // Keep the local "running" override until the authoritative row disappears.
  // That protects native run-now from stale REST/socket snapshots that replay
  // the row as queued even after prompt.status has already moved the composer
  // into a streaming state.
  createEffect(
    () =>
      [
        activeQueueState(),
        activeAgentId(),
        locallyRunningQueueMessageRefs(),
        locallyCompletedQueueMessageRefs(),
      ] as const,
    // Use the values the compute read: re-reading the queue query here, in
    // the callback, threw PENDING_ASYNC_UNTRACKED_READ while it was pending
    // (a remote stream starting on a thread whose queue had not loaded) and
    // the feed's error boundary replaced the conversation.
    ([state, agentID, runningRefs, completedRefs]) => {
      const stateAgentID = state?.agentID ?? agentID
      const localIDs = queueRefIDsForAgent(runningRefs, stateAgentID)
      const completedIDs = queueRefIDsForAgent(completedRefs, stateAgentID)
      if (!state || (localIDs.length === 0 && completedIDs.length === 0)) return
      const existingIDs = new Set(state.items.flatMap(queueRowIDs))
      const removeIDs = localIDs.filter((id) => !existingIDs.has(id))
      if (removeIDs.length > 0) {
        removeQueueRefs(
          setLocallyRunningQueueMessageRefs,
          stateAgentID,
          removeIDs
        )
      }
      const removeCompletedIDs = completedIDs.filter(
        (id) => !existingIDs.has(id)
      )
      if (removeCompletedIDs.length > 0) {
        removeQueueRefs(
          setLocallyCompletedQueueMessageRefs,
          stateAgentID,
          removeCompletedIDs
        )
      }
    }
  )
  // Keep the mark while the turn runs: a duplicate of the inserted row (the
  // thread-topic copy, or a command answer that lands after `running`) can
  // still write `queued` over it. Drop it once the turn ends or leaves the
  // queue, so a later re-queue of the same row (a retry) is a real wait and
  // shows. A thread out of view is covered by the stream frames instead.
  createEffect(
    () =>
      [
        activeQueueState(),
        activeAgentId(),
        startingQueueMessageRefs(),
      ] as const,
    ([state, agentID]) => {
      if (!state) return
      const stateAgentID = state.agentID || agentID
      for (const [clientMessageID, mark] of startingMarks) {
        if (mark.agentID !== stateAgentID) continue
        const row = state.items.find((item) =>
          mark.ids.some((id) => queueRowMatchesID(item, id))
        )
        if (!row) {
          if (mark.seen) forgetQueueMessageStart(clientMessageID)
          continue
        }
        mark.seen = true
        if (row.status !== "queued" && row.status !== "running")
          forgetQueueMessageStart(clientMessageID)
      }
    }
  )
  onCleanup(clearQueueAutoRunTimer)
  // Feed the enable-gate latch: once a queue row is known, keep fetching it.
  createEffect(
    () =>
      activeQueueItemCount() > 0 ||
      activeLocallyRunningQueueMessageIDs().length > 0,
    (known) => {
      setHasKnownQueue(known)
    }
  )
  const [editingQueueMessageID, setEditingQueueMessageID] = createSignal("")
  const [editingQueueMessageText, setEditingQueueMessageText] = createSignal("")
  interface QueueEditLease {
    agentID: string
    graphID: string
    leaseID: string
    messageID: string
    revision: number
    topic: string
  }
  const [queueEditLease, setQueueEditLease] =
    createSignal<QueueEditLease | null>(null)
  const [activeCommandTurnID, setActiveCommandTurnID] = createSignal("")
  let queueEditRenewTimer: ReturnType<typeof setInterval> | null = null

  const clearQueueEditRenewTimer = () => {
    if (queueEditRenewTimer === null) return
    clearInterval(queueEditRenewTimer)
    queueEditRenewTimer = null
  }

  const clearQueueEditState = () => {
    clearQueueEditRenewTimer()
    setQueueEditLease(null)
    setEditingQueueMessageID("")
    setEditingQueueMessageText("")
  }

  const activeThreadTopic = () =>
    activeThreadChatTopicForGraph(
      activeGraph(),
      authUser()?.uid ?? "",
      activeThreadId()
    )
  const applyQueueCommandEvent = (event: ChatSocketEvent | null) => {
    const patches = event ? planQueueMessage(event) : null
    if (!patches) return
    for (const patch of patches) {
      queryClient.setQueryData<ChatQueueState>(
        chatQueueKey(patch.graphID, patch.agentID),
        (old) => patch.apply(old)
      )
    }
  }
  const applyQueueCommandMessages = (result: {
    event: ChatSocketEvent | null
    command: { messages: ChatSocketEvent[] } | null
  }) => {
    const messages = result.command?.messages ?? []
    if (messages.length > 0) {
      for (const message of messages) applyQueueCommandEvent(message)
      return
    }
    applyQueueCommandEvent(result.event)
  }

  let queueDragHoldTimer: ReturnType<typeof setTimeout> | null = null
  let queueDragHeartbeatTimer: ReturnType<typeof setInterval> | null = null
  let queueResumeTimer: ReturnType<typeof setTimeout> | null = null
  let queueAnnouncementTimer: ReturnType<typeof setTimeout> | null = null

  const clearQueueDragHoldTimer = () => {
    if (queueDragHoldTimer === null) return
    clearTimeout(queueDragHoldTimer)
    queueDragHoldTimer = null
  }
  const clearQueueDragHeartbeat = () => {
    if (queueDragHeartbeatTimer === null) return
    clearInterval(queueDragHeartbeatTimer)
    queueDragHeartbeatTimer = null
  }
  const markQueuePausedLocally = () => {
    const resumeAt = Date.now() + QUEUE_REORDER_COOLDOWN_MS
    setQueueResumeAt(resumeAt)
    if (queueResumeTimer !== null) clearTimeout(queueResumeTimer)
    queueResumeTimer = setTimeout(() => {
      queueResumeTimer = null
      if (queueResumeAt() <= resumeAt) setQueueResumeAt(0)
    }, QUEUE_REORDER_COOLDOWN_MS)
  }
  const announceQueueReorder = (message: string) => {
    setQueueReorderAnnouncement(message)
    if (queueAnnouncementTimer !== null) {
      clearTimeout(queueAnnouncementTimer)
    }
    queueAnnouncementTimer = setTimeout(() => {
      queueAnnouncementTimer = null
      setQueueReorderAnnouncement("")
    }, 2000)
  }
  const resetQueueDragInteraction = (clearOrder = true) => {
    clearQueueDragHoldTimer()
    clearQueueDragHeartbeat()
    setQueueDragPointerID(null)
    setQueueDragStartPoint(null)
    setQueueDragLatestY(0)
    setQueueDragOffsetY(0)
    setQueueDragSettling(false)
    setQueueDragPauseConfirmed(false)
    setQueueDragLayout(null)
    setQueueDragSourceOrder([])
    setQueueDragPendingMessageID("")
    setQueueDragMessageID("")
    if (clearOrder) setQueueDragOrder([])
  }
  const requestQueueReorderPause = (
    messageID: string,
    reportError: boolean
  ): Promise<boolean> => {
    const existingRequest = queuePauseRequest()
    if (existingRequest) {
      return existingRequest.messageID === messageID
        ? existingRequest.promise
        : Promise.resolve(false)
    }
    const client = chatSocket.client()
    const topic = activeThreadTopic()
    const agentID = activeAgentId()
    const graphID = activeKgID()
    if (!client || !topic || !messageID) return Promise.resolve(false)

    markQueuePausedLocally()
    const pausePromise = Promise.resolve()
      .then(() =>
        pauseChatQueue({
          client,
          topic,
          agentID,
          graphID,
          messageID,
          allowRestFallback: isNativeApp,
        })
      )
      .then(() => true)
      .catch((error: unknown) => {
        if (reportError) {
          toast.error(
            error instanceof Error && error.message
              ? error.message
              : t(msg("Couldn't pause the queue for reordering."))
          )
        }
        return false
      })
      .finally(() => {
        if (queuePauseRequest()?.promise === pausePromise) {
          setQueuePauseRequest(null)
        }
      })
    setQueuePauseRequest({ messageID, promise: pausePromise })
    return pausePromise
  }
  const previewQueueDragAt = (messageID: string, clientY: number) => {
    const layout = queueDragLayout()
    const start = queueDragStartPoint()
    if (!layout || !start || !layout.rows[messageID]) return

    const pointerOffsetY = clientY - start.y
    setQueueDragOffsetY(pointerOffsetY)
    const currentIDs = queueDragOrder()
    const remainingIDs = currentIDs.filter((id) => id !== messageID)
    const draggedRow = layout.rows[messageID]
    const draggedCenter =
      draggedRow.top + draggedRow.height / 2 + pointerOffsetY
    const currentOffsets = queueDragRowOffsets()
    let targetIndex = remainingIDs.length
    for (let index = 0; index < remainingIDs.length; index += 1) {
      const id = remainingIDs[index]
      const row = layout.rows[id]
      if (!row) continue
      const rowCenter = row.top + (currentOffsets[id] ?? 0) + row.height / 2
      if (draggedCenter < rowCenter) {
        targetIndex = index
        break
      }
    }
    const nextIDs = [...remainingIDs]
    nextIDs.splice(targetIndex, 0, messageID)
    if (nextIDs.every((id, index) => currentIDs[index] === id)) return
    setQueueDragOrder(nextIDs)
  }
  const startQueueDragHeartbeat = () => {
    clearQueueDragHeartbeat()
    queueDragHeartbeatTimer = setInterval(() => {
      const messageID = queueDragMessageID()
      if (!messageID) return
      void requestQueueReorderPause(messageID, false).then((paused) => {
        if (paused || queueDragMessageID() !== messageID) return
        resetQueueDragInteraction()
        toast.error(
          t(msg("Queue reordering stopped because chat disconnected."))
        )
      })
    }, QUEUE_REORDER_HEARTBEAT_MS)
  }
  const activateQueuePointerDrag = (messageID: string) => {
    if (
      queueDragPendingMessageID() !== messageID ||
      queueDragPointerID() === null ||
      queueDragMessageID()
    ) {
      return
    }
    clearQueueDragHoldTimer()
    const sourceOrder = activeQueuedMessages().map(queueRowID)
    const rowElements = Array.from(
      document.querySelectorAll<HTMLElement>("[data-queue-row-id]")
    )
    const rows: Record<string, QueueDragRowLayout> = {}
    for (const id of sourceOrder) {
      const element = rowElements.find(
        (candidate) => candidate.dataset.queueRowId === id
      )
      if (!element) continue
      const bounds = element.getBoundingClientRect()
      rows[id] = {
        height: Math.max(bounds.height, element.offsetHeight, 1),
        top: bounds.top,
      }
    }
    if (!rows[messageID] || Object.keys(rows).length !== sourceOrder.length) {
      resetQueueDragInteraction()
      return
    }

    let gap = 0
    if (sourceOrder.length > 1) {
      const first = rows[sourceOrder[0]]
      const second = rows[sourceOrder[1]]
      gap = Math.max(0, second.top - first.top - first.height)
    }
    setQueueDragLayout({ gap, rows, sourceOrder })
    setQueueDragSourceOrder(sourceOrder)
    setQueueDragOrder(sourceOrder)
    setQueueDragMessageID(messageID)
    setQueueDragPendingMessageID("")
    setQueueDragSettling(false)
    // The first preview consumes the new drag geometry in this pointer event.
    flush()
    triggerHaptic(HapticPattern.Light)
    startQueueDragHeartbeat()
    previewQueueDragAt(messageID, queueDragLatestY())
    void requestQueueReorderPause(messageID, true).then((paused) => {
      if (queueDragMessageID() !== messageID) return
      if (paused) {
        setQueueDragPauseConfirmed(true)
        return
      }
      resetQueueDragInteraction()
    })
  }
  const commitQueueReorder = async (
    messageID: string,
    orderedIDs: string[],
    pauseFirst: boolean
  ) => {
    const queuePosition = orderedIDs.indexOf(messageID)
    if (queuePosition < 0 || queueReorderPendingMessageID()) return
    const client = chatSocket.client()
    const topic = activeThreadTopic()
    const agentID = activeAgentId()
    const graphID = activeKgID()
    if (!client || !topic) {
      resetQueueDragInteraction()
      return
    }

    setQueueDragOrder(orderedIDs)
    setQueueReorderPendingMessageID(messageID)
    markQueuePausedLocally()
    const settlePromise =
      queueDragSourceOrder().length > 0
        ? new Promise<void>((resolve) =>
            setTimeout(resolve, QUEUE_DRAG_SETTLE_MS)
          )
        : Promise.resolve()
    try {
      if (
        pauseFirst ||
        !queueDragPauseConfirmed() ||
        queuePauseRequestPending()
      ) {
        const paused = await requestQueueReorderPause(messageID, true)
        if (!paused) return
      }
      const result = await reorderChatQueueMessage({
        client,
        topic,
        agentID,
        graphID,
        messageID,
        queuePosition,
        allowRestFallback: isNativeApp,
      })
      await settlePromise
      applyQueueCommandMessages(result)
      announceQueueReorder(
        t(msg("Moved queued message to position {{position}}."), {
          position: queuePosition + 1,
        })
      )
    } catch (error) {
      await settlePromise
      void chatQueueQuery.refetch?.()
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Couldn't reorder the queued message."))
      )
    } finally {
      setQueueReorderPendingMessageID("")
      resetQueueDragInteraction()
    }
  }
  const handleQueueDragPointerDown = (
    row: ChatSocketEvent,
    event: PointerEvent & { currentTarget: HTMLButtonElement }
  ) => {
    const messageID = queueRowID(row)
    if (
      event.button !== 0 ||
      !messageID ||
      !queueReorderSupported() ||
      activeQueuedCount() < 2 ||
      editingQueueMessageID() ||
      queueReorderPendingMessageID()
    ) {
      return
    }
    event.preventDefault()
    event.currentTarget.setPointerCapture?.(event.pointerId)
    clearQueueDragHoldTimer()
    setQueueDragPointerID(event.pointerId)
    setQueueDragStartPoint({ x: event.clientX, y: event.clientY })
    setQueueDragLatestY(event.clientY)
    setQueueDragPendingMessageID(messageID)
    queueDragHoldTimer = setTimeout(() => {
      queueDragHoldTimer = null
      activateQueuePointerDrag(messageID)
    }, QUEUE_DRAG_HOLD_DELAY_MS)
  }
  const handleQueueDragPointerMove = (
    row: ChatSocketEvent,
    event: PointerEvent
  ) => {
    if (queueDragPointerID() !== event.pointerId) return
    event.preventDefault()
    const messageID = queueRowID(row)
    setQueueDragLatestY(event.clientY)
    if (queueDragMessageID() === messageID) {
      previewQueueDragAt(messageID, event.clientY)
      return
    }
    const start = queueDragStartPoint()
    if (
      start &&
      Math.hypot(event.clientX - start.x, event.clientY - start.y) >=
        QUEUE_DRAG_MOVE_THRESHOLD_PX
    ) {
      activateQueuePointerDrag(messageID)
    }
  }
  const finishQueuePointerDrag = (
    row: ChatSocketEvent,
    event: PointerEvent & { currentTarget: HTMLButtonElement }
  ) => {
    if (queueDragPointerID() !== event.pointerId) return
    event.preventDefault()
    const messageID = queueRowID(row)
    const wasDragging = queueDragMessageID() === messageID
    const orderedIDs = queueDragOrder()
    clearQueueDragHoldTimer()
    clearQueueDragHeartbeat()
    // Retire this pointer before releasing capture. Browsers synchronously fire
    // lostpointercapture from releasePointerCapture(); leaving the pointer active
    // until afterward lets the cancellation handler erase orderedIDs before the
    // drop can commit, which looks like the row snapping back into place.
    setQueueDragPointerID(null)
    setQueueDragStartPoint(null)
    setQueueDragPendingMessageID("")
    flush()
    if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    if (!wasDragging) {
      resetQueueDragInteraction()
      return
    }
    setQueueDragSettling(true)
    void commitQueueReorder(messageID, orderedIDs, false)
  }
  const cancelQueuePointerDrag = (event: PointerEvent) => {
    if (queueDragPointerID() !== event.pointerId) return
    resetQueueDragInteraction()
  }
  const moveQueuedMessageWithKeyboard = (
    row: ChatSocketEvent,
    direction: -1 | 1
  ) => {
    if (!queueReorderSupported() || queueReorderInteractionActive()) return
    const messageID = queueRowID(row)
    const orderedIDs = activeQueuedMessages().map(queueRowID)
    const currentIndex = orderedIDs.indexOf(messageID)
    const nextIndex = currentIndex + direction
    if (currentIndex < 0 || nextIndex < 0 || nextIndex >= orderedIDs.length) {
      return
    }
    orderedIDs.splice(currentIndex, 1)
    orderedIDs.splice(nextIndex, 0, messageID)
    void commitQueueReorder(messageID, orderedIDs, true)
  }

  createEffect(activeAgentId, (_value, previous) => {
    if (previous === undefined) return
    resetQueueDragInteraction()
    setQueueReorderPendingMessageID("")
    setQueueResumeAt(0)
    if (queueResumeTimer !== null) {
      clearTimeout(queueResumeTimer)
      queueResumeTimer = null
    }
  })
  onCleanup(() => {
    resetQueueDragInteraction()
    if (queueResumeTimer !== null) clearTimeout(queueResumeTimer)
    if (queueAnnouncementTimer !== null) clearTimeout(queueAnnouncementTimer)
  })
  const completeQueueRowLocally = (row: ChatSocketEvent, agentID: string) => {
    unmarkQueueRowLocallyRunning(row, agentID)
    markQueueRowLocallyCompleted(row, agentID)
    queryClient.setQueryData<ChatQueueState>(
      chatQueueKey(row.graphID, agentID),
      (old) =>
        applyQueueMessageEvent(old, agentID, { ...row, status: "completed" })
    )
  }

  // Drive isWaitingForResponse from pushed prompt.status frames. Scoping is
  // pure logic in chatSocketBridge: only SAME-SESSION SELF-AUTHORED streams
  // block — another member's stream in a shared graph must NOT lock this
  // composer, and neither must the user's own stream in a different thread.
  createEffect(
    () => chatSocket.client(),
    (client) => {
      if (!client) return
      const dispose = client.onEvent((event) => {
        // Socket callbacks run outside any reactive scope; these signal reads
        // are point-in-time snapshots, not subscriptions.
        forgetEndedQueueMessageStart(event)

        // Per-thread ("agent") waiting: reflect ANY author's stream on the frame's
        // own session so background threads light up their "Streaming" pill even
        // while the user views a different thread. Independent of the local
        // composer lock below (which filters to same-session self-authored).
        const threadWaiting = promptStatusThreadWaiting(event)
        if (threadWaiting) {
          setThreadWaiting(
            threadWaiting.sessionId,
            threadWaiting.waiting,
            threadWaiting.agentId,
            threadWaiting.graphID
          )
          flush()
        }

        const eventSessionID = event.threadID || event.agentID
        const eventTurnID = event.turnID || event.messageID
        if (
          usesBackendQueueScheduler() &&
          event.type === "stream.start" &&
          eventSessionID === activeAgentId() &&
          eventTurnID
        ) {
          setActiveCommandTurnID(eventTurnID)
        }
        if (
          (event.type === "stream.done" || event.type === "stream.error") &&
          eventTurnID
        ) {
          if (eventTurnID === activeCommandTurnID()) {
            setActiveCommandTurnID("")
          }
        }
        // A queued send's turn ended before any waiting or streaming signal
        // showed it (an error, a cancel, a reply between two frames).
        if (
          submitting?.handedOff &&
          eventTurnID &&
          eventTurnID === submitting.turnID &&
          (event.type === "stream.done" ||
            event.type === "stream.error" ||
            isTerminalQueueMessage(event))
        ) {
          releaseSubmittingTurn(submitting.token)
        }

        // A Ditto Code task's follow-up runs as a continuation job, not a
        // PromptV2 stream, so no prompt.status frame ever unlocks the waiting
        // state its send set: the composer stayed on "Ditto is typing…" and Stop
        // after the run finished or was stopped. The turn is over once its
        // queue row is terminal and nothing of this thread streams, whichever of
        // the two frames (the row's, the stream's terminal) arrives last.
        const rowEnded = isTerminalQueueMessage(event)
        const streamEnded =
          event.type === "stream.done" || event.type === "stream.error"
        if (
          codeThreadComposerActive() &&
          (rowEnded || streamEnded) &&
          eventSessionID === activeAgentId() &&
          !isSessionStreaming(activeAgentId()) &&
          !isLocalStreamActive() &&
          (rowEnded || activeRunningMessages().length === 0) &&
          // The terminal frame can precede the queue observer's update. Ignore
          // its exact row in that stale snapshot, but keep other follow-ups busy.
          activeQueuedMessages().every(
            (row) => rowEnded && queueRowsMatch(row, event)
          )
        ) {
          setThreadWaiting(activeAgentId(), false)
          flush()
          if (activeCommandTurnID() === eventTurnID) setActiveCommandTurnID("")
          if (isWaitingForResponse())
            setIsWaitingForResponse(isAnyThreadWaiting())
          return
        }

        // Until the open Ditto resolves, no frame can be matched to it; a
        // frame latched now could never be unlatched by its own graph's end.
        if (!activeGraph().ready) return
        const intent = promptStatusComposerIntent(event, {
          selfUid: authUser()?.uid ?? "",
          sessionId: activeThreadId() ?? MAIN_SESSION_ID,
          // Another Ditto's "main" thread is not this one (ditto-app#2243).
          kgID: activeKgID(),
        })
        if (intent === null) return
        if (isArtifactAssistantStreamActive()) return
        if (intent) {
          // Same-session self-authored stream running (this or another device).
          if (!isWaitingForResponse()) setIsWaitingForResponse(true)
          return
        }
        // Stream finished. Unlock only when no LOCAL stream owns the state —
        // the local SSE finalize path resets it (and refreshes the feed)
        // itself. The feed refresh for NON-local completions rides the
        // ChatSocketProvider bridge invalidation of this same event, so no
        // explicit refetch here (the poll path below keeps its own refetch
        // because no bridge event accompanies a poll transition).
        if (isWaitingForResponse() && !isLocalStreamActive()) {
          setIsWaitingForResponse(false)
        }
      })
      return dispose
    }
  )

  // FALLBACK poll — check stream status using query with placeholder data
  // (non-blocking). Enabled only when the socket can't deliver prompt.status
  // pushes (degraded/connecting/idle) AND this device isn't streaming (local
  // SSE owns the state then; other devices' streams still need detection).
  // Scoped to the open (graph, thread), the same scope the socket path uses
  // for the composer: an unscoped poll answered for ANY of the user's streams,
  // so another Ditto's reply showed Stop here (ditto-app#2243).
  const streamStatusScope = () => ({
    sessionId: activeAgentId(),
    kgID: activeKgID(),
  })
  const streamStatusQuery = useQuery(() => ({
    queryKey: [
      "stream-status",
      authUser()?.uid,
      streamStatusScope().kgID,
      streamStatusScope().sessionId,
    ],
    queryFn: () => getStreamStatus(authUser()!.uid, streamStatusScope()),
    enabled:
      !!authUser()?.uid &&
      activeGraph().ready &&
      !isLocalStreamActive() &&
      !socketHealthy(),
    placeholderData: { isStreaming: false }, // Non-blocking fallback
    refetchInterval: 4000, // Poll for cross-device stream detection
    refetchIntervalInBackground: false, // Don't poll when tab is hidden
  }))

  // Sync stream status from backend polling
  // - Detects streams started on other devices
  // - Handles completion for streams detected via polling
  createEffect(
    () => !streamStatusQuery.isPending && queryData(streamStatusQuery),
    (status, previous) => {
      if (previous === undefined) return
      if (!status) return
      // Skip placeholder data - only react to real backend responses
      if (streamStatusQuery.isPlaceholderData) return
      if (isArtifactAssistantStreamActive()) return
      // Detect active stream (started on this or another device)
      if (status.isStreaming && !isWaitingForResponse()) {
        setIsWaitingForResponse(true)
      }
      // Reset state when stream completes (for streams detected via polling)
      // Local streams handle completion via SSE callback, but this also fires
      // which is fine - idempotent state reset
      if (
        !status.isStreaming &&
        isWaitingForResponse() &&
        !isLocalStreamActive()
      ) {
        setIsWaitingForResponse(false)
        // This branch is a NON-local completion (the stream ran on another
        // device, or a local SSE that never delivered its finalize). The new
        // message is therefore NOT in this device's cache, so we DO need to
        // refresh — otherwise the feed is stale until a reopen/other device
        // (the long-standing "missing my latest message" bug). This is safe
        // for scroll now: ChatFeed keys rows by stable message id, so a
        // refetch reuses existing DOM nodes and only adds the new message
        // rather than recreating the whole list.
        void refetchConversationHistory()
      }
    }
  )

  /** Resolve the run that is active now; a remembered job can already be finished. */
  const activeCodeThreadRun = async (
    uid: string,
    threadId: string
  ): Promise<string | undefined> => {
    if (!threadId) return undefined
    const jobs: Awaited<ReturnType<typeof listAgentJobs>>["jobs"] = []
    const kg = activeKgID()
    for (let offset = 0; ; offset += 50) {
      const page = await listAgentJobs(uid, { limit: 50, offset, kg })
      jobs.push(...page.jobs)
      // A count can change while a task starts or finishes. An exhausted
      // page, rather than that count, closes the current lookup.
      if (page.jobs.length < 50) break
    }
    const active = jobs
      .filter(
        (job) =>
          job.threadId === threadId &&
          (job.status === "pending" || job.status === "running")
      )
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0]
    if (!active) return undefined
    rememberCodeThread(threadId, active.id, active.createdAt)
    return active.id
  }

  // A message deleted while still saving (ditto-app#4064): cancel its turn
  // without the composer's Stop UI. A turn that already finished nacks; its
  // saved pair is then deleted when it lands (pendingMessageDeletes).
  const cancelTurnForDelete = async (
    turnID: string,
    scope: PendingDeleteScope
  ) => {
    const uid = authUser()?.uid
    const version = accountScopedStateVersion()
    const agentID = scope.agentID || activeAgentId()
    const graphID = scope.graphID ?? activeKgID()
    // The turn's own chat: the active topic only when both its thread and
    // graph are the ones on screen, else the tombstone's graph and thread.
    const topic =
      agentID === activeAgentId() && graphID === activeKgID()
        ? activeThreadTopic()
        : activeThreadChatTopicForGraph(
            { kgID: graphID, ready: true },
            uid ?? "",
            agentID === MAIN_SESSION_ID ? null : agentID
          )
    // Without a topic the legacy transport would address no turn; fail so
    // the pending delete's caller logs it rather than claiming a cancel.
    if (!topic) throw new Error("The deleted turn is not addressable yet.")
    markTurnStopRequested(turnID)
    let result: Awaited<ReturnType<typeof cancelChatQueueMessage>>
    try {
      result = await cancelChatQueueMessage({
        client: chatSocket.client(),
        topic,
        agentID,
        graphID,
        messageID: turnID,
        allowRestFallback: true,
      })
    } catch (error) {
      clearTurnStopRequested(turnID)
      throw error
    }
    if (uid !== authUser()?.uid || version !== accountScopedStateVersion())
      return
    applyQueueCommandEvent(result.event)
    if (!cancellationWasConfirmed(result)) return
    // Still queued, so it never ran: settle its stream and the composer's
    // waiting state as Stop does. The row itself stays hidden.
    finishRemoteStream(agentID, "", graphID, { turnID }, STOPPED_REPLY_MESSAGE)
    flush()
    setThreadWaiting(
      agentID,
      isSessionStreaming(agentID, graphID),
      undefined,
      graphID
    )
    if (submitting?.turnID === turnID) releaseSubmittingTurn(submitting.token)
    flush()
    if (activeCommandTurnID() === turnID) setActiveCommandTurnID("")
    setIsWaitingForResponse(isAnyThreadWaiting())
  }
  createEffect(
    () => authUser()?.uid ?? "",
    (uid) => {
      loadPendingDeletesForAccount(uid)
      return setPendingDeleteHost({
        currentScope: () => ({
          agentID: activeAgentId(),
          graphID: activeKgID(),
        }),
        cancelTurn: cancelTurnForDelete,
        onDeleteFailed: () =>
          toast.error(
            t(
              msg(
                "Couldn't finish deleting a message. Ditto will try again the next time it opens."
              )
            ),
            // Several failed deletes coalesce into one notice.
            { id: "pending-message-delete-failed" }
          ),
      })
    }
  )

  // `heldTurnID` names the exact turn a Stop held during its send applies
  // to. Without it, Stop acts on what this composer shows as running; with
  // it, Stop never picks another running turn in its place.
  const stopGeneration = async (heldTurnID?: string) => {
    // A held Stop names its turn: cancel exactly that turn below. In a code
    // task's thread the dispatcher cancels the job of a row it has started,
    // so the exact turn.cancel covers it; looking up "the active run" here
    // could pick a different job that began on the thread meanwhile.
    if (!heldTurnID && temporaryComposerActive()) {
      // A Stop before the temporary stream starts would otherwise hold
      // Submitting until the handoff grace timer runs out.
      if (submitting?.agentID === TEMPORARY_SUBMIT_AGENT)
        releaseSubmittingTurn(submitting.token)
      requestTemporaryChatStop()
      return
    }
    // In a code task's thread, Stop stops the task's run: cancelling the job
    // closes its live turn and settles the follow-up's queue row (the backend
    // publishes both), exactly like the task bar's Stop. A turn.cancel on top
    // would race that settle and never be confirmed.
    //
    // The run to stop is the one active NOW, asked of the server: the
    // recorded run (`codeThreadJobId`) is only the newest one this tab has
    // listed, and a follow-up's continuation job starts after the send, so
    // until the task list refetches it names the previous, finished run —
    // and cancelling that is a successful no-op that leaves the new run going.
    // With no active run the follow-up has not started one yet (its row is
    // queued, or claimed but not handed to a job): turn.cancel stops the row,
    // and the dispatcher cancels the job of a row it has already started.
    if (!heldTurnID && codeThreadComposerActive()) {
      const threadId = activeCodeThreadId() ?? ""
      const uid = authUser()?.uid
      const queueTurn = () =>
        activeRunningMessages().length > 0 ||
        activeQueuedMessages().length > 0 ||
        activeCommandTurnID() !== ""
      let jobId: string | undefined
      try {
        jobId = uid ? await activeCodeThreadRun(uid, threadId) : undefined
      } catch (error) {
        if (!codeThreadComposerActive() || activeCodeThreadId() !== threadId)
          return
        notifyError(error, t, { operation: t(msg("Couldn't stop the task")) })
        return
      }
      if (!codeThreadComposerActive() || activeCodeThreadId() !== threadId)
        return
      if (jobId && uid) {
        try {
          const kgID = activeKgID()
          await cancelAgentJob(uid, jobId)
          void queryClient.invalidateQueries({
            predicate: ({ queryKey }) =>
              queryKey[0] === "agent-jobs" &&
              queryKey[2] === kgID &&
              queryKey[queryKey.length - 1] === uid,
          })
          void queryClient.invalidateQueries({
            queryKey: ["agent-job", jobId, kgID, uid],
            exact: true,
          })
          return
        } catch (error) {
          notifyError(error, t, {
            operation: t(msg("Couldn't stop the task")),
          })
          return
        }
      } else if (!queueTurn()) {
        // Nothing is running and nothing is waiting to: whatever still says
        // busy is stale, so Stop settles the composer rather than doing
        // nothing.
        const agentID = activeAgentId()
        if (!isSessionStreaming(agentID)) {
          setThreadWaiting(agentID, false)
          flush()
          setIsWaitingForResponse(isAnyThreadWaiting())
        }
        return
      }
    }
    if (isArtifactAssistantStreamActive() || stoppingHere()) return
    const scope = composerScopeKey()
    const stopRevision = observeComposerRevision()
    const uid = authUser()?.uid
    const version = accountScopedStateVersion()
    const sameAccount = () =>
      uid === authUser()?.uid && version === accountScopedStateVersion()
    const submission = activeSubmission
    const stillVisible = () =>
      sameAccount() &&
      (!submission || activeSubmission === submission) &&
      composerRevisions.sameScope(stopRevision, observeComposerRevision())

    // No prompt has been dispatched yet. Stop the local consent/upload path;
    // calling the global stop endpoint here could cancel unrelated remote work.
    if (
      !heldTurnID &&
      submitInFlight &&
      submission &&
      !submission.dispatched &&
      composerRevisions.sameScope(submission.revision, stopRevision)
    ) {
      submitCancelled = true
      if (submission.consumed) {
        const restored = submission.cancelBeforeDispatch?.() ?? false
        toast.info(
          t(
            restored
              ? msg("Send canceled. Your draft has been restored.")
              : msg(
                  "Send canceled. The original message is saved for recovery."
                )
          )
        )
      } else if (
        composerRevisions.owns(submission.revision, observeComposerRevision())
      ) {
        // The input was not consumed yet; there is nothing to put back.
        toast.info(t(msg("Send canceled. Your draft has been kept.")))
      } else {
        retainFailedSubmission(
          submission.revision,
          submission.data,
          submission.mentions
        )
        toast.info(
          t(msg("Send canceled. The original message is saved for recovery."))
        )
      }
      if (!submission.consumed) submission.cancelBeforeDispatch?.()
      return
    }

    // Submitting, sent, not yet answered: the turn has no id to cancel yet.
    // Hold the stop and send it the moment the answer names the turn.
    if (
      !heldTurnID &&
      usesBackendQueueScheduler() &&
      submitInFlight &&
      submission?.dispatched &&
      !submission.acked &&
      isSubmittingVisible()
    ) {
      submission.stopOnAck = true
      submission.stopScope = scope
      setStopRequest({
        scope,
        retryable: true,
        submission,
        state: "requesting",
      })
      return
    }

    const retryable = usesBackendQueueScheduler()
    if (!retryable && stopRequest() && !stopRequest()!.retryable) return
    const request = {
      scope,
      retryable,
      submission,
      state: "requesting" as const,
    }
    setStopRequest(request)
    try {
      if (
        usesBackendQueueScheduler() &&
        (!!heldTurnID ||
          isSessionStreaming(activeAgentId()) ||
          isWaitingForResponse() ||
          isSubmittingVisible())
      ) {
        const runningRow = activeRunningMessages()[0]
        const turnID =
          heldTurnID ||
          (runningRow && queueRowID(runningRow)) ||
          activeCommandTurnID() ||
          // Only a submitting turn in this chat: the cancel goes to this
          // chat's topic and agent, not the chat the turn was sent to.
          (isSubmittingVisible() && submitting?.agentID === activeAgentId()
            ? (submitting?.turnID ?? "")
            : "")
        const topic = activeThreadTopic()
        if (!turnID || !topic)
          throw new Error("The running response is not available to stop yet.")
        const agentID = activeAgentId()
        const graphID = activeKgID()
        // Mark before sending: the worker can close the stream before the
        // cancel ack arrives, and that terminal must read as a stop.
        markTurnStopRequested(turnID)
        let result: Awaited<ReturnType<typeof cancelChatQueueMessage>>
        try {
          result = await cancelChatQueueMessage({
            client: chatSocket.client(),
            topic,
            agentID,
            graphID,
            messageID: turnID,
            allowRestFallback: true,
          })
        } catch (error) {
          clearTurnStopRequested(turnID)
          throw error
        }
        if (!sameAccount()) return
        applyQueueCommandEvent(result.event)
        // Stop halts the reply where it is, like Claude Code and Codex: the
        // prompt and any partial answer stay in the transcript, and the
        // composer is left alone. Editing a sent prompt is the Edit action's
        // job.
        if (!cancellationWasConfirmed(result)) {
          // A running turn acks as still `running`: cancellation is requested
          // and the stream ends with its terminal frame. A turn that can no
          // longer be stopped is nacked instead and throws above.
          if (stillVisible()) {
            const accepted = { ...request, state: "accepted" as const }
            setStopRequest(accepted)
            // The terminal frame clears this. If it is lost, let Stop be
            // pressed again rather than leaving the button stuck.
            window.setTimeout(() => {
              if (stopRequest() === accepted)
                setStopRequest({ ...accepted, state: "unconfirmed" })
            }, STOP_TERMINAL_GRACE_MS)
          }
          return
        }
        // The turn was still queued and never ran; finalize its row here. A
        // code task's follow-up that never ran leaves nothing in the thread,
        // so its bubble goes too rather than outliving a reload.
        if (codeThreadComposerActive())
          settleUnstartedRemoteStream(agentID, graphID, turnID, {
            canceled: true,
          })
        else
          finishRemoteStream(
            agentID,
            "",
            graphID,
            { turnID },
            STOPPED_REPLY_MESSAGE
          )
        flush()
        setThreadWaiting(
          agentID,
          isSessionStreaming(agentID, graphID),
          undefined,
          graphID
        )
        if (submitting?.turnID === turnID)
          releaseSubmittingTurn(submitting.token)
        flush()
        if (stillVisible()) {
          if (activeCommandTurnID() === turnID) setActiveCommandTurnID("")
          setIsWaitingForResponse(isAnyThreadWaiting())
        }
        return
      }
      if (!isLegacyStopTargetBusy()) return
      // Stop only this Ditto's thread; the unscoped endpoint stops every
      // stream the user has, in every graph (ditto-app#2243).
      const accepted = await cancelPrompt({
        sessionId: activeAgentId(),
        kgID: activeKgID(),
      })
      if (!sameAccount()) return
      if (!accepted)
        throw new Error(
          "Couldn't confirm cancellation. The response may still be running."
        )
      if (stillVisible() && isLegacyStopTargetBusy()) {
        // This endpoint acknowledges the request, not a terminal turn. Keep
        // partial output and real stream/waiting state until the terminal event.
        setStopRequest({ ...request, state: "accepted" })
        toast.info(
          t(msg("Stop request accepted. Waiting for the response to end."))
        )
      }
    } catch (error) {
      if (stillVisible()) {
        setStopRequest({ ...request, state: "unconfirmed" })
        toast.error(
          error instanceof Error
            ? error.message
            : t(
                msg(
                  "Couldn't confirm cancellation. The response may still be running."
                )
              )
        )
      }
    } finally {
      // Receipt writes are deferred; settle them before checking whether this
      // request is still untouched, or we'd erase an accepted/unconfirmed stop.
      flush()
      if (stopRequest() === request) setStopRequest(null)
    }
  }
  const handleStopGeneration = () => stopGeneration()

  const uploadFiles = async (fileArrays: {
    images: Array<string | File>
    documents: File[]
    audios: File[]
    sessionId?: string | null
    user: NonNullable<ReturnType<typeof authUser>>
  }) => {
    const totalFiles =
      fileArrays.images.length +
      fileArrays.documents.length +
      fileArrays.audios.length
    if (totalFiles === 0) {
      return {
        uploadedImageURIs: [] as string[],
        uploadedDocURIs: [] as UploadedDocument[],
        uploadedAudioURIs: [] as {
          url: string
          originalFilename: string
          contentType: string
        }[],
      }
    }

    // Check for duplicate filenames upfront (before any uploads)
    const seen = new Set<string>()
    for (const doc of fileArrays.documents) {
      if (seen.has(doc.name)) {
        throw new Error(
          `File "${doc.name}" appears multiple times in this upload`
        )
      }
      seen.add(doc.name)
    }
    for (const audio of fileArrays.audios) {
      if (seen.has(audio.name)) {
        throw new Error(
          `File "${audio.name}" appears multiple times in this upload`
        )
      }
      seen.add(audio.name)
    }

    let settledCount = 0
    setUploadProgressStore((store) => {
      store.value = {
        current: 0,
        total: totalFiles,
        currentFile: "",
      }
    })

    setIsUploading(true)
    try {
      const updateUploadProgress = (currentFile: string) => {
        setUploadProgressStore((store) => {
          store.value = {
            current: settledCount,
            total: totalFiles,
            currentFile,
          }
        })
      }

      const runTrackedUpload = async <T,>(
        item: string | File,
        label: string,
        upload: () => Promise<T | Error>
      ): Promise<T> => {
        const currentFile = getUploadLabel(item, label)
        updateUploadProgress(currentFile)
        try {
          const result = await upload()
          if (result instanceof Error) throw result
          return result
        } finally {
          settledCount += 1
          updateUploadProgress(currentFile)
        }
      }

      // Join or reuse each attachment's own upload. Most finished while the
      // user was composing; a failed one gets one more round here.
      const uploadScope = {
        uid: fileArrays.user.uid,
        sessionId: fileArrays.sessionId ?? "main",
        user: fileArrays.user,
      }
      const imagePromises = fileArrays.images.map((img, index) =>
        runTrackedUpload(img, t(msg("Image {{n}}"), { n: index + 1 }), () =>
          composerAttachmentUploads.resultFor(img, "image", uploadScope, {
            failWhenOffline: true,
          })
        ).then((result) => result as string)
      )

      const docPromises = fileArrays.documents.map((doc, index) =>
        runTrackedUpload(
          doc,
          t(msg("Document {{n}}"), { n: index + 1 }),
          async () => {
            try {
              return (await composerAttachmentUploads.resultFor(
                doc,
                "document",
                uploadScope,
                { failWhenOffline: true }
              )) as UploadedDocument
            } catch (error) {
              if (error instanceof UnsupportedDocumentTypeError) {
                return new Error(
                  t(msg('"{{name}}" is not a supported document type.'), {
                    name: doc.name,
                  })
                )
              }
              throw error
            }
          }
        )
      )

      const audioPromises = fileArrays.audios.map((audio, index) =>
        runTrackedUpload(audio, t(msg("Audio {{n}}"), { n: index + 1 }), () =>
          composerAttachmentUploads.resultFor(audio, "audio", uploadScope, {
            failWhenOffline: true,
          })
        ).then((result) => result as UploadedAudio)
      )

      // Use Promise.allSettled so partial failures don't discard
      // successfully uploaded files (#869)
      const [imageResults, docResults, audioResults] = await Promise.all([
        Promise.allSettled(imagePromises),
        Promise.allSettled(docPromises),
        Promise.allSettled(audioPromises),
      ])

      const imageSummary = summarizeSettledUploads(
        imageResults,
        fileArrays.images,
        "Image"
      )
      const docSummary = summarizeSettledUploads<UploadedDocument>(
        docResults,
        fileArrays.documents,
        "Document"
      )
      const audioSummary = summarizeSettledUploads<UploadedAudio>(
        audioResults,
        fileArrays.audios,
        "Audio"
      )

      const failures = [
        ...imageSummary.failures,
        ...docSummary.failures,
        ...audioSummary.failures,
      ]

      const uploadedImageURIs = imageSummary.successes
      const uploadedDocURIs = docSummary.successes
      const uploadedAudioURIs = audioSummary.successes

      // Any failure blocks the send and hands the draft back. Sending the
      // successes alone used to drop the failed files from the message without
      // a way to retry them (DITTO-835). The finished uploads are kept by the
      // queue, so the next Send only redoes the failed ones.
      if (failures.length > 0) {
        // A send never waits out an outage (the composer's scope refetches on
        // reconnect); the uploads do, and the next Send reuses them.
        const offline = [...imageResults, ...docResults, ...audioResults].some(
          (result) =>
            result.status === "rejected" &&
            result.reason instanceof AttachmentUploadOfflineError
        )
        throw new UploadFailureError(
          failures,
          offline
            ? t(
                msg(
                  "You're offline. Your attachments will finish uploading when you reconnect; send again then."
                )
              )
            : undefined
        )
      }

      return { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs }
    } finally {
      setIsUploading(false)
      setUploadProgressStore((store) => {
        store.value = null
      })
    }
  }

  // Auto-queue a follow-up while the active agent is streaming. Mirrors the
  // normal send's consent + upload preflight, then hands the message to the
  // queue transport instead of the /prompt path. The transport is socket-first
  // on web and REST-backed for native foreground reconnect/resume gaps. Content
  // rides as text; the full input array (incl. attachments) travels in metadata
  // so the queued turn replays exactly like a direct send.
  const queueFollowupMessage = async (
    messageText: string,
    a2uiAction?: A2UIClientAction,
    pinnedThreadID?: string
  ): Promise<ComposeSubmitReceipt> => {
    const serializedMessageText = transportMessage(messageText)
    const contextMentions = contextMentionsForMessage(messageText)
    const queuedUser = authUser()
    const userID = queuedUser?.uid
    if (!userID) {
      toast.error(t(msg("Please log in to send a message")))
      return { status: "blocked", reason: "Please log in to send a message." }
    }
    if (
      messageText === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    )
      return { status: "blocked", reason: "There is no message to queue." }
    // main's workspace-target validation, reported through V2's receipt.
    const target = writableActiveGraphTarget(activeGraph())
    if (!target) {
      toast.error(
        t(
          msg(
            "This workspace isn't writable yet. Switch workspaces or wait for it to finish loading."
          )
        )
      )
      return {
        status: "blocked",
        reason: "This workspace isn't writable yet.",
      }
    }
    const targetThreadID = pinnedThreadID ?? activeThreadId()
    const targetAgentID = targetThreadID ?? MAIN_SESSION_ID
    const targetTopic = activeThreadChatTopicForGraph(
      activeGraph(),
      userID,
      targetThreadID
    )
    const surfaceContext: ConversationSurfaceContext | undefined = undefined
    if (!targetTopic) {
      toast.info(t(msg("Loading your workspace — try again in a moment.")))
      return {
        status: "blocked",
        reason: "The active workspace is still loading.",
      }
    }
    const queueRevision = observeComposerRevision()
    const queuedDraft: RollbackData = {
      messageText,
      images: [...images()],
      documents: [...documents()],
      audios: [...audios()],
    }
    const queuedMentions = [...composerMentions()]
    const queueAccountVersion = accountScopedStateVersion()
    const sameQueueAccount = () =>
      !composerDisposed &&
      isCurrentPrincipal() &&
      authUser()?.uid === userID &&
      accountScopedStateVersion() === queueAccountVersion
    const queueContextChanged = () =>
      !sameQueueAccount() ||
      !composerRevisions.sameScope(queueRevision, observeComposerRevision()) ||
      !activeGraphTargetMatches(target, activeGraph()) ||
      (!pinnedThreadID &&
        (activeAgentId() !== targetAgentID ||
          activeThreadId() !== targetThreadID ||
          activeThreadTopic() !== targetTopic))
    try {
      const consentGranted = await ensureAIDataConsent("chat_send")
      if (!consentGranted) {
        toast.info(
          t(msg("AI processing permission is required before sending."))
        )
        return {
          status: "blocked",
          reason: "AI processing permission is required before sending.",
        }
      }
      // Consent may resolve after a user, graph or chat switch. Do not start
      // uploading the original account's files in the replacement scope.
      if (queueContextChanged()) throw new WorkspaceChangedDuringSubmitError()
      const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
        await uploadFiles({
          user: queuedUser!,
          images: queuedDraft.images,
          documents: queuedDraft.documents,
          audios: queuedDraft.audios,
          sessionId: targetThreadID ?? MAIN_SESSION_ID,
        })
      const hasAttachments =
        uploadedImageURIs.length > 0 ||
        uploadedDocURIs.length > 0 ||
        uploadedAudioURIs.length > 0
      const defaultText = "Please see the attached files in this message"
      const input: PromptV2Content[] = []
      if (messageText.trim().length > 0) {
        input.push({ type: "text", content: serializedMessageText })
      } else if (hasAttachments) {
        input.push({ type: "text", content: defaultText })
      }
      input.push(
        ...uploadedImageURIs.map((u) => ({
          type: "image" as const,
          content: u,
        })),
        ...uploadedDocURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType,
          content: url,
          originalFilename,
        })),
        ...uploadedAudioURIs.map(({ url, originalFilename, contentType }) => ({
          type: contentType as AudioMimeType,
          content: url,
          originalFilename,
        }))
      )
      const content =
        input.find((item) => item.type === "text")?.content ??
        serializedMessageText
      if (queueContextChanged()) {
        throw new WorkspaceChangedDuringSubmitError()
      }
      const clientMessageID = newClientMessageID()
      const result = await enqueueChatQueueMessage({
        client: chatSocket.client(),
        topic: targetTopic,
        agentID: targetAgentID,
        graphID: target.kgID,
        allowRestFallback: isNativeApp,
        waitForSocketAck: waitForEnqueueAck,
        input: {
          clientMessageID,
          content,
          metadata: queuedPromptMetadata(
            input,
            target.kgID,
            !memoryRecallEnabled(),
            a2uiAction,
            surfaceContext,
            memorySourceProviders(),
            contextMentions,
            undefined,
            userID
          ),
        },
      })
      // Same rule as the main send path: consent, uploads and the enqueue
      // above are awaited, so only clear while the composer still holds the
      // text that was queued.
      const currentRevision = observeComposerRevision()
      if (sameQueueAccount()) {
        {
          if (
            composerRevisions.ownsField(
              queueRevision,
              currentRevision,
              "messageText"
            )
          )
            setMessage("")
          if (
            composerRevisions.ownsField(
              queueRevision,
              currentRevision,
              "mentions"
            )
          )
            setComposerMentions([])
          if (
            composerRevisions.ownsField(
              queueRevision,
              currentRevision,
              "images"
            )
          )
            setImages([])
          if (
            composerRevisions.ownsField(
              queueRevision,
              currentRevision,
              "documents"
            )
          )
            setDocuments([])
          if (
            composerRevisions.ownsField(
              queueRevision,
              currentRevision,
              "audios"
            )
          )
            setAudios([])
        }
      }
      if (!sameQueueAccount())
        return { status: "queued", turnID: result.command?.turnID }
      applyQueueCommandEvent(result.event)
      if (!a2uiAction && !codeChromeActive() && !codeThreadComposerActive())
        promptSuggestions.markSent(targetAgentID, target.kgID, messageText)
      toast.success(t(msg("Queued for this agent")))
      return {
        status: "queued",
        turnID:
          result.command?.turnID ??
          result.event?.messageID ??
          result.event?.id ??
          clientMessageID,
      }
    } catch (error) {
      if (!sameQueueAccount())
        return {
          status: "failed",
          reason: "The account changed before queueing finished.",
        }
      if (!composerRevisions.owns(queueRevision, observeComposerRevision()))
        retainFailedSubmission(queueRevision, queuedDraft, queuedMentions)
      console.error("Failed to queue follow-up message:", error)
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Failed to queue message"))
      )
      return {
        status: "failed",
        reason:
          error instanceof Error && error.message
            ? error.message
            : "Failed to queue message.",
      }
    }
  }

  // Preserve any non-text attachments in a queued message's metadata.input while
  // swapping in the edited text (the inline editor is text-only).
  const queueEditMetadata = (
    row: ChatSocketEvent | undefined,
    content: string
  ): Record<string, unknown> => {
    const base =
      row?.metadata && typeof row.metadata === "object"
        ? { ...(row.metadata as Record<string, unknown>) }
        : {}
    const input = Array.isArray(base.input) ? base.input : []
    let replaced = false
    const nextInput = input.map((item) => {
      if (
        replaced ||
        !item ||
        typeof item !== "object" ||
        (item as { type?: unknown }).type !== "text"
      ) {
        return item
      }
      replaced = true
      return { ...(item as Record<string, unknown>), content }
    })
    base.input = replaced ? nextInput : [{ type: "text", content }, ...input]
    return base
  }

  const queuedPromptInput = (row: ChatSocketEvent): PromptV2Content[] => {
    const metadata = queueEditMetadata(row, row.content)
    const input = Array.isArray(metadata.input) ? metadata.input : []
    const promptInput = input.filter((item): item is PromptV2Content => {
      if (!item || typeof item !== "object") return false
      const part = item as { type?: unknown; content?: unknown }
      return typeof part.type === "string" && typeof part.content === "string"
    })
    return promptInput.length > 0
      ? promptInput
      : [{ type: "text", content: row.content }]
  }

  const queuedPromptRequestOptions = (
    row: ChatSocketEvent,
    targetKgID: string
  ) => {
    const metadata = queueEditMetadata(row, row.content)
    const parsedAction = A2UIClientActionSchema.safeParse(metadata.a2uiAction)
    const rawSurface = metadata.surfaceContext
    const memorySourceProviders = Array.isArray(metadata.memorySourceProviders)
      ? metadata.memorySourceProviders.filter(
          (provider): provider is string => typeof provider === "string"
        )
      : []
    const rawMentions = Array.isArray(metadata.contextMentions)
      ? metadata.contextMentions
      : []
    const contextMentions = activeContextMentions(
      row.content,
      rawMentions.filter(
        (mention): mention is PromptContextMention =>
          !!mention &&
          typeof mention === "object" &&
          ((mention as { type?: unknown }).type === "app" ||
            (mention as { type?: unknown }).type === "mcp_server" ||
            (mention as { type?: unknown }).type === "github_repo" ||
            (mention as { type?: unknown }).type === "artifact" ||
            (mention as { type?: unknown }).type === "memory" ||
            (mention as { type?: unknown }).type === "workflow") &&
          typeof (mention as { id?: unknown }).id === "string" &&
          typeof (mention as { token?: unknown }).token === "string"
      )
    )
    const surfaceContext: ConversationSurfaceContext | undefined =
      rawSurface &&
      typeof rawSurface === "object" &&
      (rawSurface as { kind?: unknown }).kind === "temporary_chat" &&
      (rawSurface as { version?: unknown }).version === 1
        ? TEMPORARY_CHAT_SURFACE_CONTEXT
        : undefined
    return {
      skipMemories: metadata.skipMemories === true ? true : undefined,
      orchestration: queuedTrajectoryControl(
        metadata.orchestration,
        metadata.kgID,
        targetKgID
      ),
      memorySourceProviders,
      contextMentions,
      a2uiAction: parsedAction.success ? parsedAction.data : undefined,
      surfaceContext,
    }
  }

  const releaseQueueEditLease = async (lease: QueueEditLease) => {
    try {
      const result = await releaseChatQueueEdit({
        client: chatSocket.client(),
        topic: lease.topic,
        agentID: lease.agentID,
        graphID: lease.graphID,
        messageID: lease.messageID,
        leaseID: lease.leaseID,
        allowRestFallback: true,
      })
      applyQueueCommandEvent(result.event)
    } catch (error) {
      // The server expires abandoned leases after 30 seconds. A failed release
      // should not trap the local editor or prevent navigation.
      console.warn("Failed to release queued message edit lease:", error)
    }
  }

  const cancelQueueEdit = () => {
    const lease = queueEditLease()
    clearQueueEditState()
    if (lease) void releaseQueueEditLease(lease)
  }

  const startQueueEditRenewal = (lease: QueueEditLease) => {
    clearQueueEditRenewTimer()
    queueEditRenewTimer = setInterval(() => {
      const current = queueEditLease()
      if (!current || current.leaseID !== lease.leaseID) {
        clearQueueEditRenewTimer()
        return
      }
      void renewChatQueueEdit({
        client: chatSocket.client(),
        topic: current.topic,
        agentID: current.agentID,
        graphID: current.graphID,
        messageID: current.messageID,
        leaseID: current.leaseID,
        allowRestFallback: true,
      })
        .then((result) => applyQueueCommandEvent(result.event))
        .catch((error) => {
          if (queueEditLease()?.leaseID !== current.leaseID) return
          clearQueueEditState()
          toast.error(
            error instanceof Error && error.message
              ? error.message
              : t(msg("This queued message can no longer be edited"))
          )
        })
    }, 10_000)
  }

  const startEditQueuedMessage = async (row: ChatSocketEvent) => {
    const messageID = queueRowID(row)
    if (!messageID) return
    if (!usesBackendQueueScheduler()) {
      setEditingQueueMessageID(messageID)
      setEditingQueueMessageText(row.content)
      return
    }
    const topic = activeThreadTopic()
    if (!topic) return
    const leaseID = newClientMessageID()
    const lease: QueueEditLease = {
      agentID: activeAgentId(),
      graphID: activeKgID(),
      leaseID,
      messageID,
      revision: row.revision ?? 0,
      topic,
    }
    try {
      const result = await beginChatQueueEdit({
        client: chatSocket.client(),
        topic,
        agentID: lease.agentID,
        graphID: lease.graphID,
        messageID,
        leaseID,
        allowRestFallback: true,
      })
      if (!result.command) {
        throw new Error("The server did not confirm the edit lease.")
      }
      lease.revision = result.command.revision
      applyQueueCommandEvent(result.event)
      setQueueEditLease(lease)
      setEditingQueueMessageID(messageID)
      setEditingQueueMessageText(row.content)
      startQueueEditRenewal(lease)
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("This queued message can no longer be edited"))
      )
    }
  }

  onCleanup(() => {
    const lease = queueEditLease()
    clearQueueEditState()
    if (lease) void releaseQueueEditLease(lease)
  })

  createEffect(
    () => [queueEditLease(), activeAgentId()],
    () => {
      const lease = queueEditLease()
      if (lease && lease.agentID !== activeAgentId()) cancelQueueEdit()
    }
  )

  const saveQueuedMessageEdit = async (row: ChatSocketEvent) => {
    if (!requireQueueWriteTarget()) return
    const content = editingQueueMessageText().trim()
    if (!content) {
      toast.error(t(msg("Queued message can't be empty")))
      return
    }
    const topic = activeThreadTopic()
    if (!topic) return
    const messageID = queueRowID(row)
    if (!messageID) return
    const lease = queueEditLease()
    try {
      const result = await editChatQueueMessage({
        client: chatSocket.client(),
        topic,
        agentID: activeAgentId(),
        graphID: activeKgID(),
        messageID,
        leaseID: lease?.leaseID,
        expectedRevision: lease?.revision,
        allowRestFallback: isNativeApp,
        input: {
          content,
          metadata: queueEditMetadata(row, content),
        },
      })
      applyQueueCommandEvent(result.event)
      clearQueueEditState()
      void chatQueueQuery.refetch?.()
    } catch (error) {
      console.error("Failed to update queued message:", error)
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Failed to update queued message"))
      )
    }
  }

  const cancelQueuedMessage = async (row: ChatSocketEvent) => {
    if (!requireQueueWriteTarget()) return
    const topic = activeThreadTopic()
    if (!topic) return
    const messageID = queueRowID(row)
    if (!messageID) return
    try {
      const result = await cancelChatQueueMessage({
        client: chatSocket.client(),
        topic,
        agentID: activeAgentId(),
        graphID: activeKgID(),
        messageID,
        allowRestFallback: isNativeApp,
      })
      applyQueueCommandEvent(result.event)
      if (queueRowMatchesID(row, editingQueueMessageID())) clearQueueEditState()
      void chatQueueQuery.refetch?.()
    } catch (error) {
      console.error("Failed to cancel queued message:", error)
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Failed to cancel queued message"))
      )
    }
  }

  // Interrupt the running turn and run THIS queued message now (the `steer`
  // verb). Only valid on a queued row; the running turn is preempted server-side.
  const promoteQueuedMessage = async (row: ChatSocketEvent) => {
    if (!requireQueueWriteTarget()) return
    const topic = activeThreadTopic()
    const messageID = queueRowID(row)
    if (!topic || !messageID) return
    if (queueRowMatchesID(row, editingQueueMessageID())) cancelQueueEdit()
    try {
      const result = await steerChatQueueMessage({
        client: chatSocket.client(),
        topic,
        agentID: activeAgentId(),
        graphID: activeKgID(),
        messageID,
        allowRestFallback: true,
      })
      applyQueueCommandEvent(result.event)
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Failed to run queued message"))
      )
    }
  }

  // Steer = run THIS queued message right after the running turn's next tool
  // call. The server ends that turn cleanly at the boundary (everything it
  // produced is kept) and the steered row runs next; if the turn ends first,
  // the row is simply next in line.
  const steerQueuedMessageInline = async (row: ChatSocketEvent) => {
    if (!requireQueueWriteTarget()) return
    const topic = activeThreadTopic()
    const messageID = queueRowID(row)
    if (!topic || !messageID) return
    if (queueRowMatchesID(row, editingQueueMessageID())) cancelQueueEdit()
    try {
      const result = await steerInlineChatQueueMessage({
        client: chatSocket.client(),
        topic,
        agentID: activeAgentId(),
        graphID: activeKgID(),
        messageID,
        allowRestFallback: true,
      })
      applyQueueCommandEvent(result.event)
    } catch (error) {
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Failed to steer message"))
      )
    }
  }

  // In a shared thread the backend answers turn_not_owned when a member
  // touches a turn a teammate sent (DITTO-944): its text belongs to the sender
  // alone, and moving or cancelling it to the sender or a graph admin. Rows
  // with no authorUID predate attribution and are the viewer's own.
  const isOwnQueueRow = (row: ChatSocketEvent) =>
    !row.authorUID || row.authorUID === authUser()?.uid
  const canManageQueueRow = (row: ChatSocketEvent) =>
    isOwnQueueRow(row) || activeGraph().canAdminister === true

  // Inline steer only helps while a turn is running here; otherwise the
  // message just runs next and "Run now" already covers it.
  const canSteerQueuedRow = (row: ChatSocketEvent) =>
    canManageQueueRow(row) &&
    row.status === "queued" &&
    supportsInlineSteer() &&
    isActiveAgentStreamingForQueueing()

  const isQueueRowSteering = (row: ChatSocketEvent) =>
    row.status === "queued" && row.metadata?.steer === true

  const steerQueuedMessage = async (row: ChatSocketEvent) => {
    if (!requireQueueWriteTarget()) return
    const topic = activeThreadTopic()
    if (!topic) return
    const agentID = activeAgentId()
    const messageID = queueRowID(row)
    if (!messageID) return
    const content = row.content
    const shouldRestoreWaitingOnFailure = !isWaitingForResponse()
    if (shouldRestoreWaitingOnFailure) setIsWaitingForResponse(true)
    markQueueRowLocallyRunning(row, agentID)
    startRemoteStream(agentID, content, activeKgID(), { turnID: messageID })
    if (queueRowMatchesID(row, editingQueueMessageID())) cancelQueueEdit()
    try {
      const result = await steerChatQueueMessage({
        client: chatSocket.client(),
        topic,
        agentID,
        graphID: activeKgID(),
        messageID,
        allowRestFallback: isNativeApp,
      })
      applyQueueCommandEvent(result.event)
    } catch (error) {
      if (isInvalidAgentChatRequestError(error)) {
        console.warn(
          "Native run-now command returned after stream start:",
          error
        )
        return
      }
      unmarkQueueRowLocallyRunning(row, agentID)
      clearRemoteStream(agentID)
      if (shouldRestoreWaitingOnFailure) setIsWaitingForResponse(false)
      console.error("Failed to run queued message:", error)
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Failed to run queued message"))
      )
    }
  }

  const nextAutoRunnableQueuedMessage = () =>
    activeQueuedMessages().find((item) => !isQueueRowAutoRunAttempted(item))

  const isTopQueuedMessage = (row: ChatSocketEvent) => {
    const topRow = activeQueuedMessages()[0]
    return !!topRow && queueRowsMatch(topRow, row)
  }

  const mergeClaimedQueueRow = (
    queuedRow: ChatSocketEvent,
    claimedRow: ChatSocketEvent
  ): ChatSocketEvent => ({
    ...queuedRow,
    ...claimedRow,
    id: claimedRow.id || queuedRow.id,
    messageID: claimedRow.messageID || queuedRow.messageID,
    clientMessageID: claimedRow.clientMessageID || queuedRow.clientMessageID,
    content: claimedRow.content || queuedRow.content,
    metadata: claimedRow.metadata ?? queuedRow.metadata,
  })

  const runQueuedMessageAsPrompt = async (row: ChatSocketEvent) => {
    const queuedByUID = authUser()?.uid
    if (!requireQueueWriteTarget()) return
    const target = writableActiveGraphTarget(activeGraph())
    if (!target) return
    const topic = activeThreadTopic()
    if (!topic || submitInFlight || isPromptBusyForQueueing()) return
    const agentID = activeAgentId()
    const messageID = queueRowID(row)
    if (!messageID) return

    submitInFlight = true
    submitCancelled = false
    markQueueRowLocallyRunning(row, agentID)
    let claimedPromptRow = row
    try {
      const result = await claimChatQueueMessage({
        client: chatSocket.client(),
        topic,
        agentID,
        graphID: target.kgID,
        // Force the authoritative REST path here. Claiming the top row marks
        // exactly one queued message as running server-side, preventing the
        // backend worker from draining later queued rows while this device
        // replays the claimed row through the normal prompt path.
        allowRestFallback: true,
      })
      applyQueueCommandEvent(result.event)
      if (result.event) {
        claimedPromptRow = mergeClaimedQueueRow(row, result.event)
        markQueueRowLocallyRunning(claimedPromptRow, agentID)
        markQueueRowAutoRunAttempted(claimedPromptRow, agentID)
      }

      if (submitCancelled) return
      if (!activeGraphTargetMatches(target, activeGraph())) {
        throw new WorkspaceChangedDuringSubmitError()
      }

      const input = queuedPromptInput(claimedPromptRow)
      const queuedOptions = queuedPromptRequestOptions(
        claimedPromptRow,
        target.kgID
      )
      const messageText =
        input.find((part) => part.type === "text")?.content ??
        claimedPromptRow.content
      const targetThreadId = agentID === MAIN_SESSION_ID ? null : agentID
      const clientMessageID =
        claimedPromptRow.clientMessageID ||
        row.clientMessageID ||
        newClientMessageID()

      setIsWaitingForResponse(true)
      startLocalPromptStream(agentID, target.kgID)
      if (!isMobile) {
        scheduleTextareaFocusBurst()
      }
      setRollbackData({
        messageText,
        images: [],
        documents: [],
        audios: [],
      })
      addOptimisticMessage(input, targetThreadId, clientMessageID)

      await prompt({
        input,
        sessionId: targetThreadId,
        kgID: target.kgID,
        clientMessageID,
        skipMemories: queuedOptions.skipMemories,
        orchestration: queuedOptions.orchestration,
        memorySourceProviders: queuedOptions.memorySourceProviders,
        contextMentions: queuedOptions.contextMentions,
        a2uiAction: queuedOptions.a2uiAction,
        surfaceContext: queuedOptions.surfaceContext,
        textCallback: (chunk) => {
          updateOptimisticResponse(chunk)
        },
        pendingTextCallback: (chunk) => {
          addPendingModerationResponse(chunk)
        },
        approvedTextCallback: (chunk) => {
          approvePendingModerationResponse(chunk)
        },
        revealTextCallback: (text) => {
          revealPendingModerationResponse(text)
        },
        inputModerationCallback: (payload) => {
          flagOptimisticInputForAndroidModeration(payload)
        },
        onModelRouting: (routing) => {
          // The stream can outlive an account switch; the notice is for the
          // account that sent the message.
          if (authUser()?.uid !== queuedByUID) return
          setAutoDecision(routing)
          announceStrongestModel(routing, t)
        },
        onChatEmote: (emote) => {
          if (authUser()?.uid !== queuedByUID) return
          applyChatEmoteEvent(targetThreadId, target.kgID, emote)
        },
        onPairID: (id) => {
          finalizeOptimisticMessage(id)
        },
        onImagePartial: (toolCallId, index, b64) => {
          setImagePartial(toolCallId, index, b64)
        },
        onImageCompleted: (toolCallId, url, title) => {
          setImageCompleted(toolCallId, url, title)
        },
        onToolCalls: addToolCalls,
        onToolCallProgress: (toolCallData) => {
          if (toolCallData.type === "image_preview") {
            const tcId = String(toolCallData.id || "")
            const index = Number(toolCallData.index ?? 0)
            const b64 = String(toolCallData.b64 || "")
            if (!Number.isNaN(index) && b64) {
              setImagePartial(tcId, index, b64)
            }
          } else {
            addToolCallProgress(toolCallData)
          }
        },
        onToolCallCompleted: (id, name) => {
          addToolCallCompleted(id, name)
        },
        onToolResult: (toolResult) => {
          addToolResult(toolResult)
        },
        onArtifactPresented: handleArtifactPresented,
        onReasoningContent: (content) => {
          addReasoningContent(content)
        },
        onReasoningComplete: () => {
          setReasoningComplete()
        },
        onSeedMemories: (seedMemories) => {
          addSeedMemories(seedMemories)
        },
      })

      completeQueueRowLocally(claimedPromptRow, agentID)
      if (claimedPromptRow !== row) {
        completeQueueRowLocally(row, agentID)
      }
      setRollbackData(null)
      dispatchMemoryUpdated({ action: "created" })
      if (!user.isLoading) {
        user.refetch()
      }
    } catch (error) {
      unmarkQueueRowLocallyRunning(row, agentID)
      if (claimedPromptRow !== row) {
        unmarkQueueRowLocallyRunning(claimedPromptRow, agentID)
      }
      rollbackOptimisticMessage()
      setRollbackData(null)
      console.error("Failed to send queued message as prompt:", error)
      toast.error(
        error instanceof Error && error.message
          ? error.message
          : t(msg("Failed to send queued message"))
      )
    } finally {
      clearLocalPromptStream()
      setIsWaitingForResponse(false)
      submitInFlight = false
      submitCancelled = false
      if (!isMobile) {
        scheduleTextareaFocusBurst()
      }
    }
  }

  const runQueuedMessageFromPanel = (row: ChatSocketEvent) => {
    if (usesBackendQueueScheduler()) {
      void promoteQueuedMessage(row)
      return
    }
    if (!isPromptBusyForQueueing() && isTopQueuedMessage(row)) {
      void runQueuedMessageAsPrompt(row)
      return
    }
    void steerQueuedMessage(row)
  }

  const scheduleQueueAutoRun = () => {
    if (queueAutoRunTimer !== null) return
    queueAutoRunTimer = setTimeout(() => {
      queueAutoRunTimer = null
      if (
        isPromptBusyForQueueing() ||
        editingQueueMessageID() ||
        queueIngestionPaused()
      )
        return

      const row = nextAutoRunnableQueuedMessage()
      if (!row) return
      if (!queueRowID(row)) return

      markQueueRowAutoRunAttempted(row)
      setQueueAutoRunArmed(false)
      void runQueuedMessageAsPrompt(row)
    }, QUEUE_AUTO_RUN_DELAY_MS)
  }

  createEffect(
    () => [
      usesBackendQueueScheduler(),
      isPromptBusyForQueueing(),
      activeQueuedCount(),
      queueAutoRunArmed(),
      editingQueueMessageID(),
      queueIngestionPaused(),
      nextAutoRunnableQueuedMessage(),
    ],
    () => {
      if (usesBackendQueueScheduler()) {
        clearQueueAutoRunTimer()
        if (queueAutoRunArmed()) setQueueAutoRunArmed(false)
        return
      }
      if (isPromptBusyForQueueing()) {
        clearQueueAutoRunTimer()
        if (activeQueuedCount() > 0) setQueueAutoRunArmed(true)
        return
      }
      if (activeQueuedCount() === 0) {
        clearQueueAutoRunTimer()
        if (queueAutoRunArmed()) setQueueAutoRunArmed(false)
        return
      }
      if (!queueAutoRunArmed()) return
      if (editingQueueMessageID() || queueIngestionPaused()) {
        clearQueueAutoRunTimer()
        return
      }
      const row = nextAutoRunnableQueuedMessage()
      if (!row) return
      const messageID = queueRowID(row)
      if (!messageID) return
      scheduleQueueAutoRun()
    }
  )

  const refreshQueue = () => {
    if (!requireQueueWriteTarget()) return
    const client = chatSocket.client()
    // Re-subscribe nudges the server to re-emit a fresh queue snapshot; the
    // refetch pulls the authoritative REST state in parallel.
    const topic = activeThreadTopic()
    if (!topic) return
    client?.subscribe(topic)
    void chatQueueQuery.refetch?.()
  }

  onSettled(() => {
    if (!isNativeApp) return

    let disposed = false
    let removeListener: (() => Promise<void> | void) | undefined
    void App.addListener("appStateChange", (state) => {
      if (!state.isActive) return
      refreshQueue()
    }).then((handle) => {
      if (disposed) {
        void handle.remove()
        return
      }
      removeListener = () => handle.remove()
    })

    return () => {
      disposed = true
      void removeListener?.()
    }
  })

  // The composer can become phone-width inside the desktop split pane while
  // the browser remains wide. Measure the actual presentation seam so media,
  // model, voice, memory, and send controls compact before they overlap.
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let composerBodyRef: HTMLDivElement | undefined
  createEffect(
    () => [isContextMenuOpen(), isMobileModelPickerOpen(), openCompactionKey()],
    () => {
      if (
        !isContextMenuOpen() &&
        !isMobileModelPickerOpen() &&
        openCompactionKey() === null
      )
        return

      const closeFromOutside = (event: PointerEvent): void => {
        if (
          !(event.target instanceof Node) ||
          composerBodyRef?.contains(event.target)
        )
          return
        if (isMobileModelPickerOpen()) {
          if (hasActiveModalRoot()) return
          closeModelSwitch()
        } else if (openCompactionKey() !== null) closeSummaryDrawer()
        else updateModelDrawerLayout(() => setIsContextMenuOpen(false))
      }
      const closeFromKeyboard = (event: KeyboardEvent): void => {
        if (event.key !== "Escape" || event.defaultPrevented) return
        if (isMobileModelPickerOpen() && hasActiveModalRoot()) return
        event.preventDefault()
        if (isMobileModelPickerOpen()) closeModelSwitch()
        else if (openCompactionKey() !== null) closeSummaryDrawer()
        else closeModelDrawer()
      }

      document.addEventListener("pointerdown", closeFromOutside)
      document.addEventListener("keydown", closeFromKeyboard)
      return () => {
        document.removeEventListener("pointerdown", closeFromOutside)
        document.removeEventListener("keydown", closeFromKeyboard)
      }
    }
  )
  onSettled(() => {
    if (!composerBodyRef || typeof ResizeObserver === "undefined") return
    const updateComposerWidth = () =>
      setComposerWidth(composerBodyRef?.getBoundingClientRect().width ?? null)
    const observer = new ResizeObserver(updateComposerWidth)
    observer.observe(composerBodyRef)
    updateComposerWidth()
    return () => observer.disconnect()
  })
  // A growing draft rises over the bottom of the feed instead of shrinking it
  // (DITTO-2180): the phone stylesheet lifts the command region by this much
  // and adds it to the feed's bottom reserve, so .messages-scroll-view keeps
  // its clientHeight and the latest row still ends above the composer. The
  // observer only fires when the field changes height (a new line), never
  // per keystroke.
  const publishComposerGrowth = (textarea: HTMLTextAreaElement) => {
    const feed = textarea.closest<HTMLElement>(".chat-feed-container")
    if (!feed) return
    const rest = Number.parseFloat(getComputedStyle(textarea).minHeight) || 0
    const growth = `${Math.max(0, Math.round(textarea.offsetHeight - rest))}px`
    if (feed.style.getPropertyValue("--composer-growth") !== growth)
      feed.style.setProperty("--composer-growth", growth)
  }
  // The usage card replaces the textarea without unmounting SendMessage.
  createEffect(showUsageLimitCard, (blocked) => {
    if (blocked) setComposerFieldElement(undefined)
  })
  createEffect(
    () => [composerFieldElement(), showUsageLimitCard()] as const,
    ([textarea, blocked]) => {
      const feed = textarea?.closest<HTMLElement>(".chat-feed-container")
      if (!textarea || !feed || blocked) return
      const observer =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(() => {
              if (!isDesktopViewport()) publishComposerGrowth(textarea)
            })
      observer?.observe(textarea)
      return () => {
        observer?.disconnect()
        feed.style.removeProperty("--composer-growth")
      }
    }
  )
  // The observer alone is a frame late for the feed: the scroll controller's
  // own observer sees the shrunken feed first and re-anchors a held turn
  // (27px on a Pixel). Publishing as the draft changes, before that frame's
  // layout, means the feed never changes size at all. Only a phone lifts the
  // region, so a desktop skips the forced layout.
  createEffect(
    () =>
      [composerFieldElement(), composerText(), showUsageLimitCard()] as const,
    ([textarea, , blocked]) => {
      if (textarea && !blocked && !isDesktopViewport())
        publishComposerGrowth(textarea)
    }
  )

  // Code mode's start view: the prompt starts a code task in the picked
  // workspace instead of a chat turn. Mentions travel as structured context,
  // exactly as they do for a chat message, and the draft clears only once the
  // task was accepted.
  const submitCodeTask = async (): Promise<ComposeSubmitReceipt> => {
    const consentHeld = consentHold()
    if (consentHeld) return consentHeld
    if (
      !isCurrentPrincipal() ||
      appliedAccountScope() !== activeComposerAccountScope() ||
      (textAreaRef?.isConnected && !composerFieldBelongsToActiveAccount())
    )
      return { status: "blocked", reason: "The account is still switching." }
    if (codeTaskStarting()) {
      return { status: "blocked", reason: "A task is already starting." }
    }
    const text = currentComposerMessage()
    if (!text.trim()) {
      return { status: "blocked", reason: "There is no message to send." }
    }
    const mentions = [...composerMentions()]
    const catalog = [...mentionItems()]
    const submittedDraft = codeTaskDraft()
    const submittedRevision = codeDraftRevision
    const submittedUID = authUser()?.uid
    setCodeTaskStarting(true)
    try {
      const consentGranted = await ensureAIDataConsent("chat_send")
      if (!consentGranted) {
        toast.info(
          t(msg("AI processing permission is required before sending."))
        )
        return {
          status: "blocked",
          reason: "AI processing permission is required before sending.",
        }
      }
      if (
        submittedUID !== authUser()?.uid ||
        !isCurrentPrincipal() ||
        appliedAccountScope() !== activeComposerAccountScope() ||
        (textAreaRef?.isConnected && !composerFieldBelongsToActiveAccount())
      )
        return { status: "blocked", reason: "The account is still switching." }
      const result = await startCodeTaskFromComposer({
        prompt: serializeComposerMentions(text, mentions).trim(),
        displayPrompt: text.trim(),
        contextMentions: contextMentionsForMessage(text, mentions, catalog),
      })
      if (result.status !== "started") return result
      // Clear only what was sent: text typed while the task was starting
      // stays as the next draft. The task has usually opened by now, so this
      // is no longer the start view; clear the new-task draft itself rather
      // than whatever the composer shows.
      // An initially partial draft still belongs to this submission. A user
      // edit during startup invalidates it, even if the same text is retyped.
      if (
        codeTaskDraft() === submittedDraft &&
        codeDraftRevision === submittedRevision
      ) {
        setCodeTaskDraft("")
        codeDraft.discard()
        setComposerMentions([])
      }
      return { status: "started" }
    } finally {
      setCodeTaskStarting(false)
    }
  }
  // "Try again" on the start view's failure notice sends the kept draft again.
  onCleanup(
    registerCodeTaskResubmit(() => {
      if (codeComposerActive()) void submitCodeTask()
    })
  )
  const codeTaskStartPending = (): boolean =>
    codeComposerActive() && codeTaskStarting()

  const handleSubmit = async (
    event?: Event,
    options: { targetThreadID?: string; voiceAgent?: boolean } = {}
  ): Promise<ComposeSubmitReceipt> => {
    if (event) event.preventDefault()
    if (
      !isCurrentPrincipal() ||
      appliedAccountScope() !== activeComposerAccountScope() ||
      (textAreaRef?.isConnected && !composerFieldBelongsToActiveAccount())
    )
      return { status: "blocked", reason: "The account is still switching." }
    // Consent first (consentHold): the chat's own composer is replaced while
    // the card waits; this holds for every other composer too.
    const consentHeld = consentHold()
    if (consentHeld) return consentHeld
    // Composing + Send: commit the open word first, so it is part of what is
    // sent and the keyboard no longer holds a copy of it to type back later.
    if (composerField.composing()) await composerField.commitComposition()
    if (
      !isCurrentPrincipal() ||
      appliedAccountScope() !== activeComposerAccountScope() ||
      (textAreaRef?.isConnected && !composerFieldBelongsToActiveAccount())
    )
      return { status: "blocked", reason: "The account is still switching." }
    if (codeComposerActive()) return submitCodeTask()
    const codeReplyBlocked = codeThreadReplyBlockedReason()
    if (codeReplyBlocked) {
      toast.info(codeReplyBlocked)
      return { status: "blocked", reason: codeReplyBlocked }
    }
    // On Temporary Chats, submitting sends into the local temporary chat
    // rather than starting a saved turn. The surface owns the turn (see
    // useTemporaryChatTurn); handing the text over keeps this composer's
    // state machine — and the conversation store — out of it entirely.
    if (temporaryComposerActive()) {
      const text = currentComposerMessage().trim()
      const attachments: TemporaryChatAttachments = {
        images: [...images()],
        documents: [...documents()],
        audios: [...audios()],
      }
      const hasAttachments =
        attachments.images.length > 0 ||
        attachments.documents.length > 0 ||
        attachments.audios.length > 0
      if (!text && !hasAttachments) {
        return { status: "blocked", reason: "There is no message to send." }
      }
      // Say why before sending rather than let a file silently drop out of
      // the turn (DITTO-834).
      if (attachments.images.length > 0 && rejectUnsupportedImageInput()) {
        return { status: "blocked", reason: imageInputDisabledReason() }
      }
      if (attachments.documents.some(isDocxFile)) {
        const reason = t(
          msg(
            "Word documents can't be sent in a temporary chat. Remove them to send."
          )
        )
        toast.info(reason)
        return { status: "blocked", reason }
      }
      if (attachments.documents.length > 0 && fileInputDisabledReason()) {
        const reason = fileInputDisabledReason()
        toast.error(reason)
        recheckAutoCapabilities()
        return { status: "blocked", reason }
      }
      if (attachments.audios.length > 0 && rejectUnsupportedAudioInput()) {
        return { status: "blocked", reason: audioInputDisabledReason() }
      }
      requestTemporaryChatSend(text, attachments)
      // The chips go with the turn: they no longer sit in the composer after
      // Send (DITTO-834). A failed upload hands them back.
      setImages([])
      setDocuments([])
      setAudios([])
      // One transition: the draft empties as the turn becomes Submitting,
      // which holds until the temporary surface reports its stream.
      handOffSubmittingTurn(
        beginSubmittingTurn(TEMPORARY_SUBMIT_AGENT, TEMPORARY_SUBMIT_AGENT),
        ""
      )
      setComposerText("")
      if (!isMobile) scheduleTextareaFocusBurst()
      return { status: "started" }
    }
    const submittedMessageText = currentComposerMessage()
    const submittedCodeThreadID = codeThreadComposerActive()
      ? activeCodeThreadId()
      : null
    const submittedGenUIAction = pendingGenUIAction
    const submittedGenUIMeta = pendingGenUIMeta
    // A card action carries its explicit owner thread even if the person
    // switches surfaces during consent or an upload. Normal composer turns
    // retain the existing navigation guards.
    const pinnedTargetThreadID = options.targetThreadID
    const messageEdit = editingMessage()
    let messageEditDeleted = false
    // While the active agent is streaming OR has queued backlog, Send becomes
    // Queue: enqueue the follow-up instead of letting a new /prompt jump ahead
    // of the existing stack.
    if (!usesBackendQueueScheduler() && shouldQueueSubmit()) {
      if (messageEdit) {
        toast.info(
          t(
            msg(
              "Wait for the current response to finish before saving the edit."
            )
          )
        )
        return {
          status: "blocked",
          reason: "Wait for the current response before saving this edit.",
        }
      }
      return queueFollowupMessage(
        submittedMessageText,
        submittedGenUIAction,
        pinnedTargetThreadID ?? undefined
      )
    }
    if (submitInFlight) {
      return { status: "blocked", reason: "A message is already being sent." }
    }
    if (!canUseThreadQueue() && isWaitingForResponse()) {
      return { status: "blocked", reason: "Ditto is already responding." }
    }
    if (
      messageEdit &&
      submittedMessageText.trim() === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    ) {
      toast.error(
        t(msg("Edited message cannot be empty. Enter text or cancel the edit."))
      )
      return { status: "blocked", reason: "Edited message cannot be empty." }
    }
    if (
      submittedMessageText === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    ) {
      return { status: "blocked", reason: "There is no message to send." }
    }
    const submittedUser = authUser()
    const userID = submittedUser?.uid
    if (!userID) {
      toast.error(t(msg("Please log in to send a message")))
      return { status: "blocked", reason: "Please log in to send a message." }
    }
    if (!preferences.preferences) {
      toast.error(t(msg("Please set your model preferences")))
      return {
        status: "blocked",
        reason: "Set model preferences before sending.",
      }
    }
    if (messageEdit && messageEdit.agentID !== activeAgentId()) {
      toast.error(
        t(msg("This edit belongs to another thread. Reopen it and try again."))
      )
      return {
        status: "blocked",
        reason: "This edit belongs to another thread.",
      }
    }
    // Active-graph readiness guard: never send while a non-main graph alias is
    // still resolving (kgID unknown) or unresolvable. "" is the main-KG sentinel,
    // so sending during that window would silently save this turn into the user's
    // MAIN graph instead of the company/dedicated graph they're viewing. Block
    // until the kgID is authoritative. (See useActiveGraph.ts tri-state note.)
    const graph = activeGraph()
    const target = writableActiveGraphTarget(graph)
    if (!target) {
      if (graph.status === "loading") {
        toast.info(t(msg("Loading your workspace — try again in a moment.")))
      } else if (graph.ready && !graph.canWrite) {
        toast.error(
          t(msg("This workspace is read-only. Switch workspaces to send."))
        )
      } else {
        toast.error(
          t(
            msg(
              "That workspace isn't available right now. Switch workspaces and try again."
            )
          )
        )
      }
      return {
        status: "blocked",
        reason:
          graph.status === "loading"
            ? "The active graph is still loading."
            : "The active graph is unavailable.",
      }
    }
    if (messageEdit?.kgID !== undefined && messageEdit.kgID !== graph.kgID) {
      toast.error(
        t(
          msg(
            "This edit belongs to another workspace. Switch back before saving it."
          )
        )
      )
      return {
        status: "blocked",
        reason: "This edit belongs to another workspace.",
      }
    }

    let submissionRevision = observeComposerRevision()
    const submittedDraft: RollbackData = {
      messageText: submittedMessageText,
      images: [...images()],
      documents: [...documents()],
      audios: [...audios()],
    }
    const submittedMentions = [...composerMentions()]
    const submittedMentionCatalog = [...mentionItems()]
    // Consent can stay open while the user edits another draft. Resolve this
    // turn's display tokens and trusted context from its original snapshot.
    const submittedSerializedMessageText = serializeComposerMentions(
      submittedMessageText,
      submittedMentions
    )
    const submittedContextMentions = contextMentionsForMessage(
      submittedMessageText,
      submittedMentions,
      submittedMentionCatalog
    )
    const submissionAccountVersion = accountScopedStateVersion()
    const sameSubmissionAccount = () =>
      !composerDisposed &&
      isCurrentPrincipal() &&
      authUser()?.uid === userID &&
      accountScopedStateVersion() === submissionAccountVersion
    const sameSubmissionScope = () =>
      sameSubmissionAccount() &&
      composerRevisions.sameScope(submissionRevision, observeComposerRevision())
    const ownedSubmission: ActiveSubmission = {
      revision: submissionRevision,
      data: submittedDraft,
      mentions: submittedMentions,
      dispatched: false,
      consumed: false,
      pairID: "",
    }
    activeSubmission = ownedSubmission
    submitInFlight = true
    // This send's Submitting state, once it consumes the draft. Released in
    // `finally` unless the server took the turn into its queue.
    let submittingToken = 0
    // The `sending-*` row a command send drew before its acknowledgement;
    // cleared once the acknowledgement renames it (or a local card takes it).
    let sendingRow: {
      sessionId: string | null
      graphID: string
      clientMessageID: string
    } | null = null
    // Frames the server sends about this turn, which prove it accepted the
    // turn even when the command's answer is lost or a later step throws
    // (DITTO-2541). Set at dispatch; disposed in `finally`.
    let turnAcceptance: TurnAcceptanceWatch | null = null
    // Kept past `finally` only while a held Stop waits for the turn's name.
    let keepAcceptanceWatch = false
    // Renames the row drawn at send into the server's turn: the same step the
    // acknowledgement takes, also used when the turn is known only from its
    // frames.
    let adoptAcceptedTurn: ((turnID: string) => void) | null = null
    // A Stop pressed while this send was in flight, carried out once the
    // server's turn is known (or reported when it cannot be). Shared by every
    // path that learns of the accepted turn after the send settled.
    const carryOutHeldStop = (
      turnID: string | null,
      heldScope: string | undefined,
      // Runs only once the Stop is really being carried out, just before it.
      beforeStop?: () => void
    ) => {
      if (heldScope !== undefined && composerScopeKey() !== heldScope) return
      // Stop acts on the composer's current turn; a newer send now owns it,
      // so this Stop must not take it over.
      const newerSend =
        submitInFlight ||
        (activeSubmission !== null && activeSubmission !== ownedSubmission)
      if (!turnID || newerSend) {
        // The Stop cannot be carried out on this turn: say so rather than
        // drop it, or the turn runs on as if Stop were ignored.
        toast.info(
          newerSend
            ? t(
                msg(
                  "Couldn't stop that response because a newer message is in progress. Stop now applies to the newer message."
                )
              )
            : t(
                msg(
                  "Couldn't stop the response yet. Press Stop once it starts."
                )
              )
        )
        return
      }
      beforeStop?.()
      setActiveCommandTurnID(turnID)
      flush()
      // The accepted turn itself, never whichever turn is running.
      void stopGeneration(turnID)
    }
    submitCancelled = false
    let receipt: ComposeSubmitReceipt = {
      status: "failed",
      reason: "The message did not complete.",
    }
    try {
      const consentGranted = await ensureAIDataConsent("chat_send")
      if (!consentGranted) {
        toast.info(
          t(msg("AI processing permission is required before sending."))
        )
        return {
          status: "blocked",
          reason: "AI processing permission is required before sending.",
        }
      }

      if (!sameSubmissionScope()) {
        retainFailedSubmission(
          submissionRevision,
          submittedDraft,
          submittedMentions
        )
        return {
          status: "blocked",
          reason:
            "The chat changed before the message was sent. Your original draft is kept for recovery.",
        }
      }
      // main captures the submitted text up front so a later composer edit
      // cannot change what is sent; V2 renders that same text optimistically.
      const messageText = submittedMessageText
      // Home may spend a moment placing the message and creating its chat;
      // show it leaving the composer instead of an empty feed meanwhile.
      if (
        pendingAgentThread()?.main &&
        pinnedTargetThreadID == null &&
        messageText.trim()
      ) {
        setDepartingPrompt?.(messageText)
      }
      const serializedMessageText = submittedSerializedMessageText
      const contextMentions = submittedContextMentions
      const draftOwnedBeforeNavigation = composerRevisions.owns(
        submissionRevision,
        observeComposerRevision()
      )
      const pendingThreadId = pinnedTargetThreadID ?? beforeSubmit()
      flush()
      if (draftOwnedBeforeNavigation) {
        // beforeSubmit may synchronously activate the just-created chat.
        submissionRevision = observeComposerRevision()
        ownedSubmission.revision = submissionRevision
      }
      let targetThreadId =
        pendingThreadId === undefined ? activeThreadId() : pendingThreadId
      // A thread started from an agent's write icon is created only now, on
      // the first message, so abandoned composers never leave empty threads.
      const pendingAgent = pendingAgentThread()
      // A Main draft whose Main has nothing in it writes Main itself: one
      // conversation, not a child beside an empty Main.
      const draftWritesMain =
        !!pendingAgent &&
        !targetThreadId &&
        composerSurfaces.mainDraftWritesMain()
      // Chat placement: a Main draft is Home, and a message typed there goes
      // into the existing chat it continues, or Main when none fits. Asked
      // before any thread is created, so a placed message creates nothing. An
      // explicit New Thread is never placed: the user already chose.
      let homePlacement: "thread" | "main" | null = null
      let placedChatName = ""
      if (
        pendingAgent?.main &&
        !pendingAgent.continueMain &&
        !targetThreadId &&
        chatPlacementEnabled() &&
        messageText.trim().length > 0
      ) {
        const placement = await homePlacementPrefetch.take({
          agentId: pendingAgent.agentId,
          message: messageText,
          kgID: target.kgID,
        })
        if (
          !sameSubmissionAccount() ||
          !activeGraphTargetMatches(target, activeGraph()) ||
          pendingAgentThread() !== pendingAgent
        ) {
          // Nothing was sent. The draft is still in the composer unless the
          // user moved on while placement was asked; then it is kept for
          // recovery with its original chat, as when the chat changes above.
          if (
            !composerRevisions.owns(
              submissionRevision,
              observeComposerRevision()
            )
          ) {
            retainFailedSubmission(
              submissionRevision,
              submittedDraft,
              submittedMentions
            )
          }
          toast.info(
            t(
              msg(
                "The chat changed before your message was sent. Your message was kept."
              )
            )
          )
          return {
            status: "blocked",
            reason:
              "The chat target changed before the message was sent. Your original draft is kept for recovery.",
          }
        }
        if (placement.kind === "thread") {
          homePlacement = "thread"
          placedChatName = placement.title.trim()
          targetThreadId = placement.threadId
          clearPendingAgentThread()
          queryClient.invalidateQueries({ queryKey: ["sessions"] })
        } else if (!draftWritesMain) {
          // Main already has a conversation. Its thread is known unless Main
          // has no row yet, and then the branches below keep their behavior.
          const mainThread = composerSurfaces.mainDraftMainThread()
          if (mainThread !== undefined) {
            homePlacement = "main"
            placedChatName = mainAgentDisplayName(pendingAgent.agentName)
            targetThreadId = mainThread
            clearPendingAgentThread()
          }
        }
      }
      // A Main draft that was not placed (Ditto's row, the feature off, or
      // nothing to place) continues Main's one conversation. Threads are made
      // only on purpose, from New Thread; a Main draft never makes one.
      let continuesMain = false
      if (
        pendingAgent?.main &&
        !targetThreadId &&
        !homePlacement &&
        !draftWritesMain
      ) {
        const mainThread = composerSurfaces.mainDraftMainThread()
        // Picked from Ditto's row, the send is Main's even before Main's
        // identity has settled: the `main` alias resolves below.
        if (mainThread !== undefined || pendingAgent.continueMain) {
          continuesMain = true
          targetThreadId = mainThread ?? null
          clearPendingAgentThread()
          // Through the alias the send may create Main's directory row.
          if (!mainThread) {
            queryClient.invalidateQueries({ queryKey: ["sessions"] })
            queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
          }
        }
      }
      // Home and old /chat/main links can address a Space's Main before its
      // directory metadata has loaded. Resolve that alias before uploads,
      // optimistic rows and stream subscriptions capture a different chat ID.
      if (
        target.kgID &&
        (targetThreadId === MAIN_SESSION_ID ||
          (!targetThreadId &&
            (!pendingAgent ||
              draftWritesMain ||
              continuesMain ||
              homePlacement === "main")))
      ) {
        const resolvingThread = activeThreadId()
        const resolvingDraft = pendingAgentThread()
        const ensured = await ensureSpaceMain(userID, target.kgID)
        if (
          !sameSubmissionAccount() ||
          !activeGraphTargetMatches(target, activeGraph()) ||
          activeThreadId() !== resolvingThread ||
          pendingAgentThread() !== resolvingDraft
        ) {
          if (
            !composerRevisions.owns(
              submissionRevision,
              observeComposerRevision()
            )
          ) {
            retainFailedSubmission(
              submissionRevision,
              submittedDraft,
              submittedMentions
            )
          }
          return {
            status: "blocked",
            reason:
              "The chat target changed before the message was sent. Your original draft is kept for recovery.",
          }
        }
        if (ensured.err || !ensured.ok) {
          notifyError(ensured.err, t, {
            operation: t(msg("Couldn't start the chat")),
            where: "Chat composer",
          })
          return { status: "blocked", reason: "Couldn't start the chat." }
        }
        targetThreadId = ensured.ok.id
        registerThreadMetadata(ensured.ok)
      }
      // The turn starts a new conversation in a thread that already holds one,
      // so the feed marks where it begins.
      const conversationStart: ConversationStart | undefined = homePlacement
        ? CONVERSATION_START_HOME
        : undefined
      // Passed only when set, so an ordinary turn's optimistic row is built
      // exactly as before.
      const voiceAgent = options.voiceAgent === true
      const conversationStartOptions:
        | []
        | [{ conversationStart?: ConversationStart; voiceAgent?: true }] =
        conversationStart || voiceAgent
          ? [
              {
                ...(conversationStart ? { conversationStart } : {}),
                ...(voiceAgent ? { voiceAgent: true as const } : {}),
              },
            ]
          : []
      // Say where a Home message went, with the way out beside it: one press
      // moves the conversation into a chat of its own. No dialog; the chat is
      // created for them. Shown once the message is on screen, so a send that
      // never started announces nothing.
      const placedThreadId = targetThreadId
      const placementScope = conversationMoveScope(
        userID,
        target.kgID,
        placedThreadId
      )
      let placementAnnounced = false
      let placementNotice: string | number | undefined
      let placementSentAt = Number.NaN
      // Every id this message's row carries on its way to being saved: the
      // optimistic one, the queued turn's, and the saved pair's. A move asked
      // for from the divider names one of them.
      const placementPairIds = new Set<string>()
      // The message never made it: take back the notice that says it was
      // added, and any move that was asked for from it. Only that move: one
      // asked for since, for another conversation in the chat, still stands.
      const retractHomePlacement = (): void => {
        if (!placementAnnounced) return
        if (placementNotice !== undefined) toast.dismiss(placementNotice)
        cancelQueuedConversationMoveIf(
          (queued) =>
            queued.scope === placementScope &&
            (queued.pairId === null
              ? queued.at === placementSentAt
              : placementPairIds.has(queued.pairId))
        )
      }
      const announceHomePlacement = (): void => {
        if (!homePlacement || placementAnnounced) return
        placementAnnounced = true
        const scope = placementScope
        const sentAt = Date.now()
        placementSentAt = sentAt
        const message = placedChatName
          ? t(msg("Added to {{chat}}"), { chat: placedChatName })
          : t(msg("Added to an existing chat"))
        const moveToNewChat = (): void => {
          // Personal Main is "" in one place and undefined in another;
          // they are the same memory.
          if (
            !sameSubmissionAccount() ||
            (activeKgID() ?? "") !== (target.kgID ?? "")
          )
            return
          // The move happens in the chat the message went to. If the
          // reader has gone elsewhere, take them back to it first.
          if ((activeThreadId() ?? null) !== (placedThreadId ?? null)) {
            if (placedThreadId) composerSurfaces.openThread(placedThreadId)
            else composerSurfaces.openMainAgent()
          }
          queueConversationMove(scope, placedThreadId ?? null, null, sentAt)
          // The feed carries the request out at once when the reply
          // has already finished. If it is still held a moment later,
          // the reply is still being written: say the press was heard.
          queueMicrotask(() => {
            if (queuedConversationMove()?.scope === scope) {
              toast.info(t(msg("It will move when the reply finishes")))
            }
          })
        }
        // The placement receipt shares notification scope, expiry, and actions.
        const dismissPlacementNotice = (): void => {
          if (placementNotice !== undefined) toast.dismiss(placementNotice)
        }
        placementNotice = toast.info(message, {
          duration: 10_000,
          retention: "transient",
          action: {
            label: t(msg("Move to new chat")),
            onClick: () => {
              moveToNewChat()
              dismissPlacementNotice()
            },
          },
          cancel: {
            label: t(msg("Keep it here")),
            onClick: dismissPlacementNotice,
          },
        })
      }
      if (homePlacement || continuesMain) {
        // Placed: the target is an existing thread, so nothing is created.
      } else if (pendingAgent && draftWritesMain) {
        // Personal Main stays the `main` alias; that send creates its row.
        clearPendingAgentThread()
        queryClient.invalidateQueries({ queryKey: ["sessions"] })
        queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
      } else if (pendingAgent && !targetThreadId) {
        const created = await createChatAgentThread(
          pendingAgent.agentId,
          {},
          target.kgID
        )
        if (created.err || !created.ok) {
          toast.error(
            created.err?.message || t(msg("Couldn't start a new thread."))
          )
          return { status: "blocked", reason: "Couldn't start a new thread." }
        }
        if (
          !sameSubmissionAccount() ||
          !activeGraphTargetMatches(target, activeGraph()) ||
          pendingAgentThread() !== pendingAgent
        ) {
          return {
            status: "blocked",
            reason: "The chat target changed before the message was sent.",
          }
        }
        targetThreadId = created.ok.id
        registerThreadMetadata(created.ok)
        // Name the thread from this first message, in parallel with sending it.
        // The post-turn title job only runs once the reply has streamed and
        // been recorded, so without this the new sidebar row shows its writer
        // default ("New Thread") for the length of the whole turn. Marking it
        // pending FIRST means the row shimmers rather than ever rendering that
        // default, even if the request below is slow or fails.
        markThreadTitlePending(created.ok.id, messageText)
        void nameNewThread(
          created.ok.id,
          pendingAgent.agentId,
          messageText,
          target.kgID
        )
        clearPendingAgentThread()
        queryClient.invalidateQueries({ queryKey: ["sessions"] })
        queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
        queryClient.invalidateQueries({
          queryKey: ["chatAgentThreads", pendingAgent.agentId],
        })
      }
      const targetAgentID = targetThreadId ?? MAIN_SESSION_ID
      ownedSubmission.targetKey = JSON.stringify([target.kgID, targetAgentID])
      const finishSubmissionWaiting = () => {
        if (!sameSubmissionAccount()) return
        if (localStreamAgentID() === targetAgentID) clearLocalPromptStream()
        setThreadWaiting(targetAgentID, false, undefined, target.kgID)
        flush()
        setIsWaitingForResponse(isAnyThreadWaiting())
      }
      const surfaceContext: ConversationSurfaceContext | undefined = undefined
      const shouldActivateTargetThread =
        !pinnedTargetThreadID && targetThreadId !== activeThreadId()
      const commandDrivenSubmit = usesBackendQueueScheduler()

      // The turn lands in the feed on screen. Show that chat before the turn
      // is drawn: ChatFeed leaves Home the moment a `sending-*` row or a local
      // stream appears on the displayed feed, and a surface change the draft
      // did not carry reads as the chat having changed under it. That covers
      // a Main draft and also Home with no draft at all (desktop Home reached
      // through history or the chats directory, DITTO-2159), whose send went
      // to Main and then aborted as "Workspace changed" once ChatFeed moved.
      // A send that opens another chat leaves Home with that activation below.
      // A pinned send (Live Mode, an aside) writes a chat that is not on
      // screen and deliberately stays put, so it leaves nothing.
      if (
        ((draftWritesMain || continuesMain || homePlacement === "main") &&
          !targetThreadId &&
          mainSurface() !== "chat") ||
        (mainSurface() === "new-chat" &&
          !pinnedTargetThreadID &&
          !shouldActivateTargetThread)
      ) {
        const mayTransferDraft = composerRevisions.owns(
          submissionRevision,
          observeComposerRevision()
        )
        requestMainAgent()
        flush()
        if (mayTransferDraft) {
          submissionRevision = observeComposerRevision()
          ownedSubmission.revision = submissionRevision
        }
      }

      if (!commandDrivenSubmit) {
        setIsWaitingForResponse(true)
        startLocalPromptStream(targetAgentID, target.kgID)
      }
      // Re-assert focus on desktop so the user can immediately type/queue their
      // next message. Native keeps the existing textarea focus as well; sending
      // must not dismiss the keyboard or drop an in-progress follow-up.
      if (!isMobile) {
        scheduleTextareaFocusBurst()
      }
      const restoreInputAfterError = (): "full" | "none" => {
        if (!sameSubmissionAccount()) return "none"
        // The store rollback is transcript bookkeeping only. Recovery uses this
        // attempt's immutable snapshot, never another submission's global slot.
        retractHomePlacement()
        rollbackOptimisticMessage({
          uid: userID,
          accountVersion: submissionAccountVersion,
          sessionId: targetAgentID,
          graphID: target.kgID,
          pendingMessageID: ownedSubmission.pairID,
        })
        return recoverSubmission(
          submissionRevision,
          submittedDraft,
          submittedMentions
        )
          ? "full"
          : "none"
      }
      ownedSubmission.cancelBeforeDispatch = () => {
        const restored =
          ownedSubmission.consumed && restoreInputAfterError() === "full"
        finishSubmissionWaiting()
        return restored
      }
      const rollbackData = submittedDraft
      setRollbackData(rollbackData)

      try {
        if (
          !sameSubmissionScope() ||
          !activeGraphTargetMatches(target, activeGraph())
        )
          throw new WorkspaceChangedDuringSubmitError()
        const { uploadedImageURIs, uploadedDocURIs, uploadedAudioURIs } =
          await uploadFiles({
            user: submittedUser!,
            images: submittedDraft.images,
            documents: submittedDraft.documents,
            audios: submittedDraft.audios,
            sessionId: targetThreadId ?? "main",
          })

        if (submitCancelled) {
          finishSubmissionWaiting()
          return { status: "cancelled", reason: "The send was cancelled." }
        }

        // Consent and uploads may take seconds. Never consult the live kgID for
        // the eventual write: either the captured target is still active, or
        // abort before deleting an edited pair / clearing the draft / sending.
        if (
          !sameSubmissionScope() ||
          !activeGraphTargetMatches(target, activeGraph())
        ) {
          throw new WorkspaceChangedDuringSubmitError()
        }

        if (messageEdit) {
          let result
          try {
            result =
              messageEdit.kgID !== undefined
                ? await deleteConversation(messageEdit.pairID, messageEdit.kgID)
                : await deleteConversation(messageEdit.pairID)
          } catch {
            throw new MessageEditDeletionError()
          }
          if (result instanceof Error || !result.success) {
            throw new MessageEditDeletionError(
              result instanceof Error && result.message
                ? `Couldn't update that message: ${result.message}. The original is unchanged.`
                : undefined
            )
          }

          // The destructive half happens only after consent and uploads have
          // succeeded. Finish the edit before clearing the composer so the
          // normal draft is cleared exactly like an ordinary successful send.
          finishMessageEdit()
          dispatchMemoryUpdated({
            memoryId: messageEdit.pairID,
            action: "deleted",
            ...(messageEdit.kgID !== undefined
              ? { kgID: messageEdit.kgID }
              : {}),
          })
          messageEditDeleted = true
        }

        // Clear the composer ONLY while it still holds what we sent.
        //
        // Consent, uploads and the workspace re-check above are all awaited,
        // so the user may have typed a NEW message in the meantime. Blanking
        // it here loses that text with no reload and no navigation — reported
        // live on 2026-09-12 as "lost typing, no refresh feeling". The sent
        // message is already on its way; the newer text is the only copy of
        // something the user still intends to send.
        const consumeRevision = observeComposerRevision()
        const wholeDraftOwned = composerRevisions.owns(
          submissionRevision,
          consumeRevision
        )
        // Send is ONE transition of both machines: the turn becomes
        // Submitting in the same synchronous step that empties the draft, so
        // no frame shows an empty, idle composer (the Live button) before
        // the server answers. Before this the field cleared here and waiting
        // turned on only when the server said the turn was starting.
        submittingToken = beginSubmittingTurn(targetAgentID, activeAgentId())
        {
          if (
            composerRevisions.ownsField(
              submissionRevision,
              consumeRevision,
              "messageText"
            )
          )
            setMessage("")
          if (
            composerRevisions.ownsField(
              submissionRevision,
              consumeRevision,
              "mentions"
            )
          )
            setComposerMentions([])
          if (
            composerRevisions.ownsField(
              submissionRevision,
              consumeRevision,
              "images"
            )
          )
            setImages([])
          if (
            composerRevisions.ownsField(
              submissionRevision,
              consumeRevision,
              "documents"
            )
          )
            setDocuments([])
          if (
            composerRevisions.ownsField(
              submissionRevision,
              consumeRevision,
              "audios"
            )
          )
            setAudios([])
        }
        // The recovery lease must describe the cleared draft, not the sent one.
        flush()
        ownedSubmission.consumed = true
        // Auto-restoration is allowed only if no newer draft ever intervened.
        if (wholeDraftOwned) {
          submissionRevision = observeComposerRevision()
          ownedSubmission.revision = submissionRevision
        }

        // Construct complete input array for optimistic display
        const optimisticInput: PromptV2Content[] = []
        const hasAttachments =
          uploadedImageURIs.length > 0 ||
          uploadedDocURIs.length > 0 ||
          uploadedAudioURIs.length > 0
        const defaultText = "Please see the attached files in this message"

        if (messageText.trim().length > 0) {
          optimisticInput.push({
            type: "text",
            content: serializedMessageText,
          })
        } else if (hasAttachments) {
          // Add default text when user sends only attachments
          optimisticInput.push({ type: "text", content: defaultText })
        }
        // Add all uploaded content (images, documents, audio files, etc.)
        optimisticInput.push(
          ...uploadedImageURIs.map((u) => ({
            type: "image" as const,
            content: u,
          })),
          ...uploadedDocURIs.map(({ url, originalFilename, contentType }) => ({
            type: contentType,
            content: url,
            originalFilename,
          })),
          ...uploadedAudioURIs.map(
            ({ url, originalFilename, contentType }) => ({
              type: contentType as AudioMimeType,
              content: url,
              originalFilename,
            })
          )
        )

        // Per-turn id for this interactive turn: recorded on the optimistic slot
        // AND sent to the backend so THIS turn's WS echo frames carry it and the
        // socket bridge suppresses only them. Without it, a rapidly-queued
        // second send's frames could be suppressed under the old per-session
        // check and its message would stall on an empty skeleton (dropped).
        const interactiveClientMessageID = newClientMessageID()
        let optimisticPairID = ""
        if (commandDrivenSubmit) {
          // Draw the turn now, in the frame the composer clears and turns
          // Submitting, keyed by the clientMessageID the server will echo. The
          // acknowledgement renames this row to `remote-<turnID>` in place;
          // waiting for it drew the row (and lifted it) a round trip late.
          sendingRow = {
            sessionId: targetThreadId,
            graphID: target.kgID,
            clientMessageID: interactiveClientMessageID,
          }
          addSendingCommandMessage(
            optimisticInput,
            targetThreadId,
            interactiveClientMessageID,
            {
              ...conversationStartOptions[0],
              codeTask: submittedCodeThreadID === targetThreadId,
            }
          )
          setDepartingPrompt?.(null)
        } else {
          optimisticPairID = addOptimisticMessage(
            optimisticInput,
            targetThreadId,
            interactiveClientMessageID,
            ...conversationStartOptions
          )
          placementPairIds.add(optimisticPairID)
          announceHomePlacement()
          // The real bubble now exists in the chat this send opens.
          setDepartingPrompt?.(null)
          // The bubble may keep its optimistic id for a while (or, in the
          // simulator, indefinitely) — the provenance chip must not wait for
          // the pair id to land.
          if (submittedGenUIMeta) {
            recordGenUIProvenance([optimisticPairID], submittedGenUIMeta)
          }
        }

        ownedSubmission.pairID = optimisticPairID
        if (
          shouldActivateTargetThread &&
          composerRevisions.owns(submissionRevision, observeComposerRevision())
        ) {
          const beforeActivation = observeComposerRevision()
          const mayTransferDraft = composerRevisions.owns(
            submissionRevision,
            beforeActivation
          )
          setActiveThreadId(targetThreadId, { invalidateConversations: false })
          // Opened from Home (a placed message, a new agent thread): leave Home
          // in the same step, or ChatFeed does it on the next flush when it
          // sees this turn's row, after the lease was taken (DITTO-2159).
          if (mainSurface() === "new-chat") requestMainAgent()
          flush()
          if (mayTransferDraft) {
            submissionRevision = observeComposerRevision()
            ownedSubmission.revision = submissionRevision
          }
        }
        // Build input array per backend types.Content
        const input: PromptV2Content[] = []
        if (messageText.trim().length > 0) {
          input.push({ type: "text", content: serializedMessageText })
        } else if (hasAttachments) {
          // Add default text when user sends only attachments
          input.push({ type: "text", content: defaultText })
        }
        // Add all uploaded content (images, documents, audio files, etc.)
        input.push(
          ...uploadedImageURIs.map((u) => ({
            type: "image" as const,
            content: u,
          })),
          ...uploadedDocURIs.map(({ url, originalFilename, contentType }) => ({
            type: contentType,
            content: url,
            originalFilename,
          })),
          ...uploadedAudioURIs.map(
            ({ url, originalFilename, contentType }) => ({
              type: contentType as AudioMimeType,
              content: url,
              originalFilename,
            })
          )
        )

        // A card provider answers here, BEFORE either dispatch path.
        //
        // This check first lived in `LLM.prompt()`, which only the simulator
        // reaches: the real app takes the command/turn path above and returns
        // before `prompt()` is ever called. So "set it to light mode" went to
        // the model, which cannot operate a control, and answered with prose
        // and a 20K-token bill.
        //
        // Answering locally costs no tokens and no round-trip. It is ephemeral
        // by nature — the backend never saw the turn, so the card is not in
        // history after a reload.
        const providedCard =
          genUIEnabled() &&
          !submittedGenUIAction &&
          input.every((part) => part.type === "text")
            ? await provideCard(messageText)
            : null
        if (submitCancelled) {
          finishSubmissionWaiting()
          return { status: "cancelled", reason: "The send was cancelled." }
        }
        if (
          !sameSubmissionScope() ||
          !activeGraphTargetMatches(target, activeGraph())
        ) {
          throw new WorkspaceChangedDuringSubmitError()
        }
        if (providedCard) {
          if (commandDrivenSubmit) {
            optimisticPairID = addOptimisticMessage(
              optimisticInput,
              targetThreadId,
              interactiveClientMessageID,
              ...conversationStartOptions
            )
            // The card answers here, never the server: the row drawn at send
            // becomes this local pair, keeping the element it was drawn as.
            if (sendingRow) {
              rememberMessageRenderKey(
                optimisticPairID,
                `sending-${sendingRow.clientMessageID}`
              )
              discardSendingCommandMessage(
                sendingRow.sessionId,
                sendingRow.graphID,
                sendingRow.clientMessageID
              )
              sendingRow = null
            }
            placementPairIds.add(optimisticPairID)
            announceHomePlacement()
          }
          addToolResult({
            id: `${providedCard.card.uiId}-call`,
            output: JSON.stringify(providedCard.card),
          })
          updateOptimisticResponse(providedCard.text)
          finalizeOptimisticMessage(optimisticPairID)
          setRollbackData(null)
          // The waiting state and local stream were started above for the
          // normal dispatch. Nothing is streaming here — the answer is already
          // rendered — so tear both down, or the composer sits on "Ditto is
          // typing…" forever and the stream-status poll stays disabled.
          setIsWaitingForResponse(false)
          clearLocalPromptStream()
          return { status: "completed" as const }
        }

        if (commandDrivenSubmit) {
          const targetTopic = activeThreadChatTopicForGraph(
            activeGraph(),
            userID,
            targetThreadId
          )
          if (!targetTopic) {
            throw new Error("The target chat thread is not ready.")
          }
          const content =
            input.find((part) => part.type === "text")?.content ??
            serializedMessageText
          ownedSubmission.dispatched = true
          // Decided now, after any card or upload wait, from what this send
          // has not touched: its own row already reads as streaming. A turn
          // the server answers `queued` after all is shown on that answer.
          const targetQueue = queryClient.getQueryData<ChatQueueState>(
            chatQueueKey(target.kgID, targetAgentID)
          )
          const targetBusy =
            isThreadWaiting(targetAgentID) ||
            (targetQueue?.items ?? []).some(
              (row) =>
                (row.status === "queued" || row.status === "running") &&
                !queueRowMatchesID(row, interactiveClientMessageID)
            )
          if (!targetBusy)
            expectQueueMessageToStart(targetAgentID, interactiveClientMessageID)
          turnAcceptance = watchTurnAcceptance(
            chatSocket.client(),
            interactiveClientMessageID
          )
          adoptAcceptedTurn = (turnID: string) => {
            placementPairIds.add(
              addCommandMessage(
                optimisticInput,
                targetThreadId,
                turnID,
                {
                  ...conversationStartOptions[0],
                  codeTask: submittedCodeThreadID === targetThreadId,
                },
                // Renames the row drawn at send rather than adding another.
                interactiveClientMessageID
              )
            )
            sendingRow = null
            announceHomePlacement()
          }
          const result = await enqueueChatQueueMessage({
            client: chatSocket.client(),
            topic: targetTopic,
            agentID: targetAgentID,
            graphID: target.kgID,
            allowRestFallback: true,
            waitForSocketAck: waitForEnqueueAck,
            input: {
              clientMessageID: interactiveClientMessageID,
              content,
              metadata: queuedPromptMetadata(
                input,
                target.kgID,
                !memoryRecallEnabled(),
                submittedGenUIAction,
                surfaceContext,
                memorySourceProviders(),
                contextMentions,
                conversationStart,
                userID,
                voiceAgent
              ),
            },
          })
          if (!sameSubmissionAccount())
            return { status: "started", turnID: result.command?.turnID }
          if (!result.command) {
            throw new Error("The server did not confirm the chat turn.")
          }
          ownedSubmission.acked = true
          ownedSubmission.ackedTurnID = result.command.turnID
          // The server has the turn: a first message finishes
          // conversational onboarding (ConversationalOnboardingController).
          notePromptSent()
          adoptAcceptedTurn(result.command.turnID)
          // The server queued it behind another turn after all: show it.
          if (result.command.disposition === "starting")
            linkQueueMessageStart(
              targetAgentID,
              interactiveClientMessageID,
              result.command.turnID
            )
          else forgetQueueMessageStart(interactiveClientMessageID)
          applyQueueCommandEvent(result.event)
          if (result.command.disposition !== "starting") {
            // Queued: the turn is the server's but has not started. Stay at
            // Submitting until a frame for it arrives, rather than reading
            // idle between this ack and the turn's stream.start.
            handOffSubmittingTurn(submittingToken, result.command.turnID)
          }
          if (result.command.disposition === "starting") {
            setActiveCommandTurnID(result.command.turnID)
            setThreadWaiting(targetAgentID, true, undefined, target.kgID)
            setIsWaitingForResponse(true)
            startRemoteStream(
              targetAgentID,
              content,
              target.kgID,
              {
                turnID: result.command.turnID,
              },
              optimisticInput,
              // This composer sent the turn: the feed slides it into view.
              true
            )
          } else {
            toast.success(t(msg("Queued for this agent")))
          }
          setRollbackData(null)
          dispatchMemoryUpdated({ action: "created" })
          if (!user.isLoading) user.refetch()
          if (!submittedGenUIAction && !messageEdit && !submittedCodeThreadID)
            promptSuggestions.markSent(targetAgentID, target.kgID, messageText)
          if (ownedSubmission.stopOnAck) {
            // Stop was pressed while turn.submit was in flight. Its held
            // request is cleared by `finally`; stop the now-named turn after
            // that, from the state this answer just set.
            // Only in the scope Stop was pressed in: by now the user may be
            // on another chat or the temporary composer.
            const heldScope = ownedSubmission.stopScope
            const heldTurnID = result.command.turnID
            queueMicrotask(() => {
              if (!sameSubmissionAccount()) return
              if (heldScope !== undefined && composerScopeKey() !== heldScope)
                return
              flush()
              // This send's turn, even when another turn is running ahead of
              // it (the server queued this one).
              void stopGeneration(heldTurnID)
            })
          }
          return {
            status:
              result.command.disposition === "starting" ? "started" : "queued",
            turnID: result.command.turnID,
          }
        }

        ownedSubmission.dispatched = true
        ownedSubmission.pairID = optimisticPairID
        await prompt({
          user: submittedUser ?? undefined,
          input,
          sessionId: targetThreadId,
          kgID: target.kgID,
          clientMessageID: interactiveClientMessageID,
          skipMemories: memoryRecallEnabled() ? undefined : true,
          memorySourceProviders: memorySourceProviders(),
          contextMentions,
          a2uiAction: submittedGenUIAction,
          surfaceContext,
          conversationStart,
          voiceAgent,
          onOpen: () => {
            ownedSubmission.streamOpened = true
            // The server has the turn: a first message finishes
            // conversational onboarding (ConversationalOnboardingController).
            if (sameSubmissionAccount()) notePromptSent()
          },
          textCallback: (chunk) => {
            if (!sameSubmissionAccount()) return
            updateOptimisticResponse(chunk)
          },
          pendingTextCallback: (chunk) => {
            if (!sameSubmissionAccount()) return
            addPendingModerationResponse(chunk)
          },
          approvedTextCallback: (chunk) => {
            if (!sameSubmissionAccount()) return
            approvePendingModerationResponse(chunk)
          },
          revealTextCallback: (text) => {
            if (!sameSubmissionAccount()) return
            revealPendingModerationResponse(text)
          },
          inputModerationCallback: (payload) => {
            if (!sameSubmissionAccount()) return
            flagOptimisticInputForAndroidModeration(payload)
          },
          onModelRouting: (routing) => {
            if (!sameSubmissionAccount()) return
            setAutoDecision(routing)
            announceStrongestModel(routing, t)
          },
          onChatEmote: (emote) => {
            if (!sameSubmissionAccount()) return
            applyChatEmoteEvent(targetThreadId, target.kgID, emote)
          },
          onPairID: (id) => {
            if (!sameSubmissionAccount()) return
            placementPairIds.add(id)
            finalizeOptimisticMessage(id)
            // Legacy sends have no queue receipt to name the turn; record
            // under the real pair id (the optimistic id is already covered).
            if (submittedGenUIMeta) {
              recordGenUIProvenance([id, optimisticPairID], submittedGenUIMeta)
            }
          },
          onImagePartial: (toolCallId, index, b64) => {
            if (!sameSubmissionAccount()) return
            setImagePartial(toolCallId, index, b64)
          },
          onImageCompleted: (toolCallId, url, title) => {
            if (!sameSubmissionAccount()) return
            setImageCompleted(toolCallId, url, title)
          },
          onToolCalls: (calls) => {
            if (sameSubmissionAccount()) addToolCalls(calls)
          },
          onToolCallProgress: (toolCallData) => {
            if (!sameSubmissionAccount()) return
            // Handle image previews from tool call progress
            if (toolCallData.type === "image_preview") {
              const tcId = String(toolCallData.id || "")
              const index = Number(toolCallData.index ?? 0)
              const b64 = String(toolCallData.b64 || "")
              if (!Number.isNaN(index) && b64) {
                setImagePartial(tcId, index, b64)
              }
            } else {
              // Handle regular tool call argument streaming
              addToolCallProgress(toolCallData)
            }
          },
          onToolCallCompleted: (id, name) => {
            if (!sameSubmissionAccount()) return
            addToolCallCompleted(id, name)
          },
          onToolResult: (toolResult) => {
            if (!sameSubmissionAccount()) return
            addToolResult(toolResult)
          },
          onArtifactPresented: (artifact) => {
            if (sameSubmissionAccount()) handleArtifactPresented(artifact)
          },
          onReasoningContent: (content) => {
            if (!sameSubmissionAccount()) return
            addReasoningContent(content)
          },
          onReasoningComplete: () => {
            if (!sameSubmissionAccount()) return
            setReasoningComplete()
          },
          onSeedMemories: (seedMemories) => {
            if (!sameSubmissionAccount()) return
            addSeedMemories(seedMemories)
          },
          onUsage: (usage) => {
            if (!sameSubmissionAccount()) return
            setTokenUsage(usage)
          },
        })
        if (!sameSubmissionAccount()) return { status: "completed" }
        // Immediately reset waiting state when prompt completes
        finishSubmissionWaiting()
        // Refocus the textarea on desktop so the user can type their next
        // message without re-clicking. Native retains the focus it already had.
        if (!isMobile) {
          scheduleTextareaFocusBurst()
        }
        setRollbackData(null)

        // Refetch user to update balance display after token spend
        if (!user.isLoading) {
          user.refetch()
        }
        // Invalidate conversation count so frontend stays in sync
        dispatchMemoryUpdated({ action: "created" })
        if (!submittedGenUIAction && !messageEdit && !submittedCodeThreadID)
          promptSuggestions.markSent(targetAgentID, target.kgID, messageText)
        receipt = { status: "completed" }
      } catch (error) {
        if (!sameSubmissionAccount())
          return {
            status: "failed",
            reason: "The account changed before the request finished.",
          }
        if (submitCancelled) {
          finishSubmissionWaiting()
          return { status: "cancelled", reason: "The send was cancelled." }
        }

        if (error instanceof WorkspaceChangedDuringSubmitError) {
          toast.error(error.message)
          restoreInputAfterError()
          finishSubmissionWaiting()
        } else if (error instanceof MessageEditDeletionError) {
          toast.error(error.message)
          restoreInputAfterError()
          finishSubmissionWaiting()
          receipt = { status: "failed", reason: error.message }
        } else if (isModerationBlockedError(error)) {
          const moderationPayload =
            error instanceof Error && "payload" in error
              ? (error as { payload?: unknown }).payload
              : error
          const blockedCategories =
            getModerationBlockedCategories(moderationPayload)
          const blockedPairID = getModerationBlockedPairID(moderationPayload)
          const generatedOutputBlocked =
            isGeneratedOutputModerationBlock(moderationPayload)
          track("moderation_blocked", {
            context: "send_message",
            platform: getPlatformInfo().isAndroid
              ? isNativePlatform()
                ? "android"
                : "android_web"
              : "other",
            count: blockedCategories.length,
          })
          toast.error(ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST)
          if (blockedPairID || generatedOutputBlocked) {
            // The message is taken off the screen here rather than restored to
            // the composer. The notice that it was added, and a move asked for
            // from it, go with it, as for any other failed send.
            retractHomePlacement()
            rollbackOptimisticMessage({
              uid: userID,
              accountVersion: submissionAccountVersion,
              sessionId: targetAgentID,
              graphID: target.kgID,
              pendingMessageID: ownedSubmission.pairID,
            })
            setRollbackData(null)
            dispatchMemoryUpdated({ action: "created" })
            void refetchConversationHistory()
            if (!blockedPairID) {
              window.setTimeout(() => {
                void refetchConversationHistory()
              }, 2500)
            }
          } else {
            restoreInputAfterError()
          }
          finishSubmissionWaiting()
          if (!user.isLoading) {
            user.refetch()
          }
          receipt = {
            status: "blocked",
            reason: ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST,
          }
        } else if (isUsageAccessError(error)) {
          track("payment_required", { context: "send_message" })
          setPaymentErrorDataUpdatedAt(user.dataUpdatedAt ?? 0)
          setPaymentError(true)
          restoreInputAfterError()
          finishSubmissionWaiting()
          setUsageLimitDialogOpen(true)
          if (!user.isLoading) {
            user.refetch()
          }
          receipt = {
            status: "blocked",
            reason: "Buy credits or add an API key to continue.",
          }
        } else if (isProviderKeyUndecryptableError(error)) {
          restoreInputAfterError()
          finishSubmissionWaiting()
          setProviderKeyRecoveryDialogOpen(true)
          receipt = {
            status: "blocked",
            reason: "Re-enter the selected provider key to continue.",
          }
        } else if (
          error instanceof Error &&
          (error.message === "Request cancelled" ||
            error.message.includes("context canceled"))
        ) {
          const stopWasRequested = stopRequest()?.submission === ownedSubmission
          // SSE termination, unlike the stop request receipt, is terminal.
          // Stop keeps the prompt and partial answer where they are; the
          // composer is not touched (editing a sent prompt is the Edit action).
          if (sameSubmissionAccount()) {
            if (ownedSubmission.pairID)
              finalizeOptimisticMessage(ownedSubmission.pairID)
            if (sameSubmissionScope()) {
              finishSubmissionWaiting()
              if (stopWasRequested)
                toast.info(t(msg("Response generation stopped")))
            }
            setStopRequest(null)
          }
          receipt = { status: "cancelled", reason: "The send was cancelled." }
        } else if (
          ownedSubmission.dispatched &&
          // Accepted by the server, or the composer it came from is gone (a
          // Home send that moved into its chat). A send with attachments keeps
          // the explicit Restore instead: Retry resends text only.
          (ownedSubmission.streamOpened ||
            (!composerRevisions.sameScope(
              submissionRevision,
              observeComposerRevision()
            ) &&
              !submittedDraft.images.length &&
              !submittedDraft.documents.length &&
              !submittedDraft.audios.length)) &&
          !messageEditDeleted &&
          sameSubmissionAccount() &&
          interruptOptimisticMessage({
            uid: userID,
            accountVersion: submissionAccountVersion,
            sessionId: targetAgentID,
            graphID: target.kgID,
            pendingMessageID: ownedSubmission.pairID,
          })
        ) {
          // Keep the prompt and whatever streamed, with an inline Retry,
          // instead of deleting both: the reader saw them land, and pushing
          // the text back into a composer only works if it is still there.
          console.error("❌ [SendMessage] Reply interrupted:", error)
          finishSubmissionWaiting()
          receipt = { status: "failed", reason: "The reply was interrupted." }
        } else if (
          ownedSubmission.dispatched &&
          !messageEditDeleted &&
          sameSubmissionAccount() &&
          (ownedSubmission.acked ||
            // The server is still executing this very command: it has it.
            isCommandInProgress(error) ||
            (await turnAcceptance?.wait(
              isDefinitiveCommandRejection(error) ? 0 : TURN_ACCEPTANCE_GRACE_MS
            )) != null) &&
          // Waiting above can outlast the account the send came from. A frame
          // that arrived meanwhile belongs to that account; adopting it would
          // put its content in the active account's history.
          sameSubmissionAccount()
        ) {
          // The server has this turn (it answered, said it is executing it, or
          // its own frames for the turn arrived): whatever failed here was on
          // our side or in the transport, after the fact. Saying "wasn't sent"
          // now invites a duplicate send, and restoring the draft puts
          // already-sent text back in the composer (DITTO-2541). Keep the turn
          // and let its frames drive the feed; the server reports a genuine
          // generation failure for the turn on its own.
          console.error(
            "❌ [SendMessage] Failed after the server accepted the turn:",
            error
          )
          const acceptedTurnID =
            ownedSubmission.ackedTurnID ??
            turnAcceptance?.accepted()?.turnID ??
            null
          // A Stop pressed while the send was in flight is carried out on the
          // accepted turn below, which needs the turn to read as running here.
          // When no frame has named the turn yet, the Stop waits for one.
          const holdStop = !!ownedSubmission.stopOnAck
          if (!ownedSubmission.acked) {
            // A named turn takes over the row drawn at send. Without a name the
            // row cannot be renamed, so `finally` discards it by its
            // clientMessageID and the refetch below shows the server's row:
            // one row either way, never both.
            if (acceptedTurnID && adoptAcceptedTurn)
              adoptAcceptedTurn(acceptedTurnID)
            // The server has the turn here too: a first message finishes
            // conversational onboarding, as on the ack and stream-open paths.
            if (!ownedSubmission.streamOpened) notePromptSent()
            if (holdStop) {
              if (acceptedTurnID) setActiveCommandTurnID(acceptedTurnID)
              setThreadWaiting(targetAgentID, true, undefined, target.kgID)
              setIsWaitingForResponse(true)
            } else if (sameSubmissionScope()) {
              // Nothing this send set up is waiting on the turn; its frames
              // own the feed's state from here.
              finishSubmissionWaiting()
            }
          }
          setRollbackData(null)
          void refetchConversationHistory()
          if (holdStop) {
            // Stop was pressed while the send was in flight; carry it out on
            // the turn the server accepted, as the acknowledgement path does.
            // Without a name yet, keep listening for the frame that names it.
            const heldScope = ownedSubmission.stopScope
            const watch = turnAcceptance
            if (!acceptedTurnID && watch) keepAcceptanceWatch = true
            void (async () => {
              // After `finally`, which clears this send's held stop request.
              await Promise.resolve()
              const turnID =
                acceptedTurnID ??
                (await watch?.named(HELD_STOP_NAME_WAIT_MS)) ??
                null
              if (keepAcceptanceWatch) watch?.dispose()
              if (!sameSubmissionAccount()) return
              if (!turnID) {
                // This send marked its own thread waiting for the Stop. With no
                // turn to stop, release that thread, wherever the reader went,
                // unless a newer send now owns the same thread's waiting state.
                const sameTargetOwner =
                  activeSubmission !== null &&
                  activeSubmission !== ownedSubmission &&
                  activeSubmission.targetKey === ownedSubmission.targetKey
                if (!sameTargetOwner) {
                  setThreadWaiting(targetAgentID, false, undefined, target.kgID)
                  flush()
                  setIsWaitingForResponse(isAnyThreadWaiting())
                }
              }
              // This thread's waiting state was released above; a newer
              // send's is its own.
              carryOutHeldStop(turnID, heldScope)
            })()
          }
          receipt = {
            status: "started",
            ...(acceptedTurnID ? { turnID: acceptedTurnID } : {}),
          }
        } else if (
          ownedSubmission.dispatched &&
          !messageEditDeleted &&
          !sameSubmissionAccount()
        ) {
          // The account changed while this send's outcome was being settled.
          // Nothing of it reaches the active account: no row, no draft, no
          // toast. `finally` discards the row it drew at send.
          console.error(
            "❌ [SendMessage] Account changed before the send was confirmed:",
            error
          )
          receipt = {
            status: "failed",
            reason: "The account changed before the send was confirmed.",
          }
        } else if (
          ownedSubmission.dispatched &&
          !messageEditDeleted &&
          turnAcceptance !== null &&
          isUnknownCommandOutcome(error)
        ) {
          // The send left this device and nothing says whether the server has
          // it: neither an answer nor a frame for it arrived in the grace
          // period, and no rejection came either. Saying "wasn't sent" may be
          // false (DITTO-2541). Keep the text so nothing is lost, say only
          // that it is unconfirmed, and keep listening under the original
          // clientMessageID: a late frame adopts the turn and takes the text
          // back out of the box, so it is not sent twice.
          console.error("❌ [SendMessage] Send outcome unknown:", error)
          const restored = restoreInputAfterError() === "full"
          flush()
          const restoredRevision = restored ? observeComposerRevision() : null
          finishSubmissionWaiting()
          // Only say where the text is when it really went back in the box.
          const unconfirmed = restored
            ? t(
                msg(
                  "Couldn't confirm your message was sent. It's back in the box; if Ditto received it, the reply will appear here."
                )
              )
            : t(
                msg(
                  "Couldn't confirm your message was sent. If Ditto received it, the reply will appear here."
                )
              )
          toast.warning(unconfirmed)
          // A Stop pressed during the send applies to the turn if it turns up.
          const holdStop = !!ownedSubmission.stopOnAck
          const heldScope = ownedSubmission.stopScope
          const watch = turnAcceptance
          if (watch) {
            keepAcceptanceWatch = true
            void (async () => {
              const late = await watch.wait(TURN_RECONCILE_MS)
              const lateTurnID =
                late && holdStop && !late.turnID
                  ? await watch.named(HELD_STOP_NAME_WAIT_MS)
                  : (late?.turnID ?? null)
              watch.dispose()
              if (!sameSubmissionAccount()) return
              if (!late) {
                // Never confirmed: a Stop held for it says it found nothing
                // to stop, rather than vanishing.
                if (holdStop) carryOutHeldStop(null, heldScope)
                return
              }
              if (lateTurnID && adoptAcceptedTurn) adoptAcceptedTurn(lateTurnID)
              if (holdStop)
                carryOutHeldStop(lateTurnID, heldScope, () => {
                  // Waiting was released while the outcome was unknown. A
                  // turn still streaming shows as running while the Stop is
                  // pending, as on the accepted path; its terminal frame
                  // settles it. A turn that already ended has no terminal
                  // frame left to come, so it is not marked waiting again.
                  if (!isSessionStreaming(targetAgentID, target.kgID)) return
                  setThreadWaiting(targetAgentID, true, undefined, target.kgID)
                  setIsWaitingForResponse(true)
                })
              if (
                restoredRevision &&
                composerRevisions.owns(
                  restoredRevision,
                  observeComposerRevision()
                )
              ) {
                // Untouched since it was put back: it is the sent text.
                setMessage("")
                setComposerMentions([])
                setImages([])
                setDocuments([])
                setAudios([])
                flush()
              }
              // The rollback slot is global: a newer send's snapshot is its own.
              if (
                !submitInFlight &&
                (activeSubmission === null ||
                  activeSubmission === ownedSubmission)
              )
                setRollbackData(null)
              void refetchConversationHistory()
              toast.info(t(msg("Your message was sent after all.")))
            })()
          }
          receipt = { status: "failed", reason: unconfirmed }
        } else {
          console.error("❌ [SendMessage] Error in prompt:", error)
          // Provide a more specific error message to the user
          let errorMessage = t(
            msg("An error occurred while sending your message.")
          )

          if (messageEditDeleted) {
            errorMessage = t(
              msg(
                "The original message was removed, but the edit was not sent. Your revised text is back in the composer."
              )
            )
          } else if (error instanceof Error) {
            const status = getErrorStatus(error)

            // Upload failures are thrown by our own uploadFiles with copy
            // written for the user; everything else goes through the shared
            // classifier so backend and provider text never reach the toast.
            if (error instanceof UploadFailureError) {
              errorMessage = error.message
            } else if (error.message.includes("already been uploaded")) {
              errorMessage = error.message
            } else if (error.message.includes("File size exceeds")) {
              errorMessage = error.message
            } else if (
              status === 413 ||
              (status === 400 &&
                error.message.toLowerCase().includes("file size exceeds"))
            ) {
              errorMessage = t(msg("Files are too large to upload."))
            } else if (status === 208) {
              errorMessage = t(msg("Ditto is already processing a request."))
            } else {
              errorMessage = ""
            }
          }

          if (errorMessage) {
            toast.error(errorMessage)
          } else {
            errorMessage = notifyError(error, t, {
              operation: t(msg("Your message wasn't sent")),
              where: "Chat composer",
            }).message
          }

          // Rollback optimistic message and restore the user's input
          restoreInputAfterError()
          finishSubmissionWaiting()
          if (!user.isLoading) {
            user.refetch()
          }
          receipt = { status: "failed", reason: errorMessage }
        }
      }
    } finally {
      if (!keepAcceptanceWatch) turnAcceptance?.dispose()
      // A send that never reached the server (rejected, cancelled, failed or
      // moved to another account) takes the row it drew at send with it.
      if (sendingRow) {
        discardSendingCommandMessage(
          sendingRow.sessionId,
          sendingRow.graphID,
          sendingRow.clientMessageID
        )
        sendingRow = null
      }
      setDepartingPrompt?.(null)
      if (stopRequest()?.submission === ownedSubmission) setStopRequest(null)
      if (activeSubmission === ownedSubmission) activeSubmission = null
      submitInFlight = false
      submitCancelled = false
      // Started (waiting/streaming now hold the turn), finished, failed or
      // cancelled: this send no longer holds it. A queued handoff keeps it.
      if (submittingToken && !submitting?.handedOff)
        releaseSubmittingTurn(submittingToken)
    }
    return receipt
  }

  // Cleanup blob URLs when component unmounts
  onCleanup(() => {
    blobUrlsRef.forEach((url) => {
      URL.revokeObjectURL(url)
    })
    blobUrlsRef.clear()
  })

  // Manage blob URLs for File objects
  const imageUrls = createMemo(() => {
    // Revoke URLs for files that are no longer in the images array
    const currentFiles = new Set(
      images().filter((img): img is File => img instanceof File)
    )
    blobUrlsRef.forEach((url, file) => {
      if (!currentFiles.has(file)) {
        URL.revokeObjectURL(url)
        blobUrlsRef.delete(file)
      }
    })

    // Create URLs for new File objects
    return images().map((img) => {
      if (typeof img === "string") {
        // Base64 data URL from camera capture - return as-is
        return img
      }
      // Type guard: ensure img is a File or Blob
      const file = img as File | Blob
      if (!(file instanceof File) && !(file instanceof Blob)) {
        console.warn("Unexpected image type:", typeof img, img)
        return ""
      }
      // Check if we already have a URL for this file
      if (blobUrlsRef.has(file as File)) {
        return blobUrlsRef.get(file as File)!
      }
      // Create new URL and store it
      const url = URL.createObjectURL(file)
      blobUrlsRef.set(file as File, url)
      return url
    })
  })

  // Register image capture handler with parent
  onSettled(() => {
    const handleImageCapture = (imageDataURL: string) => {
      if (rejectUnsupportedImageInput()) return
      setImages((prev) => {
        // Check if this image is already in the array to prevent duplicates
        const isAlreadyAdded = prev.some(
          (img) => typeof img === "string" && img === imageDataURL
        )
        if (isAlreadyAdded) {
          return prev
        }
        // Append the new captured image to existing attachments
        return [...prev, imageDataURL]
      })
    }
    // Register handler - safe to call synchronously since it sets a ref, not state
    props.onImageCapture(handleImageCapture)
    // Cleanup: unregister handler when component unmounts
    return () => {
      props.onImageCapture(() => {})
    }
  })

  onSettled(() => {
    const unregisterSubmitCallback = registerSubmitCallback(() =>
      handleSubmit()
    )
    return unregisterSubmitCallback
  })

  // Generated UI actions travel through the same composer submit boundary as
  // typed messages. This preserves auth, graph targeting, consent, queueing,
  // optimistic rows, idempotency, and stream behavior instead of inventing a
  // second action transport for cards.
  onSettled(() => {
    const stopListening = onGenUIResponse(
      async ({
        response,
        a2uiAction,
        sessionId,
        uiId,
        cardTitle,
        actionLabel,
      }) => {
        const accountScope = activeComposerAccountScope()
        const draftScope = actionDraftScope()
        const draftIdentity = actionDraftIdentity()
        const draftUID = authUser()?.uid ?? ""
        if (
          composerDisposed ||
          !isCurrentPrincipal() ||
          appliedAccountScope() !== accountScope ||
          (textAreaRef?.isConnected && !composerFieldBelongsToActiveAccount())
        )
          return {
            status: "blocked",
            reason: "The account is still switching.",
          }
        // Before the draft is set aside for the card's response.
        const consentHeld = consentHold()
        if (consentHeld) return consentHeld
        pendingGenUIAction = a2uiAction
        pendingGenUIMeta = cardTitle
          ? { uiId, cardTitle, actionLabel: actionLabel ?? "" }
          : undefined
        // The composer is shared with the person using it. Pressing a card
        // button must send only that card's response — not whatever they had
        // half-typed or attached — and must not consume it either: a successful
        // submit clears the composer, so without this the draft and any pending
        // images/documents/audio would be swallowed by a button they pressed for
        // an unrelated reason, and the attachments would be uploaded and sent
        // alongside the card response.
        const draft = message()
        const pendingImages = images()
        const pendingDocuments = documents()
        const pendingAudios = audios()
        const pendingMentions = composerMentions()
        let restored = false
        let unregister = () => {}
        const restore = () => {
          if (restored) return
          restored = true
          unregister()
          if (pendingGenUIAction === a2uiAction) {
            pendingGenUIAction = undefined
            pendingGenUIMeta = undefined
          }
          setMessage(restoreAsideText(draft, response, message()))
          setComposerMentions(
            restoreAsideList(pendingMentions, composerMentions())
          )
          setImages(restoreAsideList(pendingImages, images()))
          setDocuments(restoreAsideList(pendingDocuments, documents()))
          setAudios(restoreAsideList(pendingAudios, audios()))
        }
        const orphan = () => {
          if (restored) return
          restored = true
          unregister()
          rememberActionDraftRecovery({
            identity: draftIdentity,
            uid: draftUID,
            draft,
            placed: response,
            mentions: [...pendingMentions],
            images: [...pendingImages],
            documents: [...pendingDocuments],
            audios: [...pendingAudios],
          })
        }
        unregister = registerAccountDraftRestore(
          restore,
          !!draft ||
            pendingMentions.length > 0 ||
            pendingImages.length > 0 ||
            pendingDocuments.length > 0 ||
            pendingAudios.length > 0,
          orphan
        )
        try {
          setImages([])
          setDocuments([])
          setAudios([])
          setComposerMentions([])
          setMessage(response)
          await Promise.resolve()
          if (
            composerDisposed ||
            !isCurrentPrincipal() ||
            actionDraftScope() !== draftScope
          )
            return {
              status: "blocked",
              reason: "The account is still switching.",
            }
          const receipt = await handleSubmit(
            undefined,
            sessionId ? { targetThreadID: sessionId } : undefined
          )
          // The sent bubble wears a chip back to its card. Queue paths name
          // the turn in the receipt; the legacy path records via onPairID.
          if (cardTitle && receipt.turnID) {
            recordGenUIProvenance([receipt.turnID], {
              uiId,
              cardTitle,
              actionLabel: actionLabel ?? "",
            })
          }
          if (
            receipt.status === "started" ||
            receipt.status === "queued" ||
            receipt.status === "completed"
          ) {
            // The card's "You answered" footer shows immediately, without
            // waiting for the refetched pair's a2ui echo.
            registerGenUIAnswer(uiId, {
              label: actionLabel ?? "",
              response,
            })
          }
          return receipt
        } finally {
          if (pendingGenUIAction === a2uiAction) {
            pendingGenUIAction = undefined
            pendingGenUIMeta = undefined
          }
          if (
            !composerDisposed &&
            isCurrentPrincipal() &&
            actionDraftScope() === draftScope
          )
            restore()
          else deferAccountDraftRestore(restore)
        }
      }
    )
    return stopListening
  })

  // "Send feedback" on an error toast/card sends the agent one message asking
  // it to draft a report (file_feedback_for_team). Same out-of-band submit as
  // card responses above: the person's draft and attachments are set aside
  // and restored, never sent or consumed.
  // One aside at a time, each once the composer is free: a second request, or
  // one arriving mid-reply, would otherwise hit handleSubmit's busy guards
  // and be dropped. The draft is swapped only when it is this aside's turn.
  // An open message edit also holds asides back: submitting during it would
  // take the edit path and replace the message being edited.
  const enqueueAside = createAsideQueue({
    isBusy: () =>
      submitInFlight ||
      !!editingMessage() ||
      (!canUseThreadQueue() && isWaitingForResponse()),
  })
  const asideComposer = {
    message,
    setMessage,
    mentions: composerMentions,
    setMentions: (value: ComposerContextMention[]) =>
      setComposerMentions(value),
    images,
    setImages,
    documents,
    setDocuments,
    audios,
    setAudios,
    isEditing: () => !!editingMessage(),
    registerAccountRestore: registerAccountDraftRestore,
    deferAccountRestore: deferAccountDraftRestore,
    accountScope: actionDraftScope,
    canRestoreAccountScope: (scope: string) =>
      !composerDisposed && isCurrentPrincipal() && actionDraftScope() === scope,
    orphanAccountDraft: (
      scope: string,
      snapshot: {
        draft: string
        placed: string
        mentions: ComposerContextMention[]
        images: Array<string | File>
        documents: File[]
        audios: File[]
      }
    ) => {
      const [, identity] = JSON.parse(scope) as [string, string]
      const [uid] = JSON.parse(identity) as [string]
      rememberActionDraftRecovery({ identity, uid, ...snapshot })
    },
    submit: (options?: { targetThreadID?: string; voiceAgent?: boolean }) =>
      handleSubmit(undefined, options),
  }
  const submitAside = (
    text: string,
    options?: { targetThreadID?: string; voiceAgent?: boolean },
    control?: LivePromptControl
  ): Promise<ComposeSubmitReceipt> => {
    const scope = actionDraftScope()
    // Before the queue: a held aside never swaps the person's draft out.
    const heldBefore = consentHold()
    if (heldBefore) return Promise.resolve(heldBefore)
    return enqueueAside(() => {
      if (
        composerDisposed ||
        !isCurrentPrincipal() ||
        actionDraftScope() !== scope
      )
        return Promise.resolve({
          status: "blocked" as const,
          reason: "The account is still switching.",
        })
      const heldNow = consentHold()
      if (heldNow) return Promise.resolve(heldNow)
      return runAside(asideComposer, text, options, control)
    })
  }
  onSettled(() => {
    const stopListening = onErrorFeedbackRequest(({ prompt }) =>
      submitAside(prompt)
    )
    return stopListening
  })
  onSettled(() => {
    const stopListening = onRetryReplyRequest(({ prompt }) =>
      submitAside(prompt)
    )
    return stopListening
  })

  // Live Mode prompting an agent by voice: the same out-of-band submit, so the
  // message appears in the feed as the user's own and the draft survives.
  onSettled(() => {
    // Labelled "Voice Agent message" in the feed: it is the user's message,
    // but they did not type it (ditto-app#3910).
    const stopListening = onLivePromptRequest(({ text, threadId }, control) =>
      submitAside(
        text,
        { ...(threadId ? { targetThreadID: threadId } : {}), voiceAgent: true },
        control
      )
    )
    return stopListening
  })

  const handleImageUpload = (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      event.currentTarget.value = ""
      return
    }
    if (rejectUnsupportedImageInput()) {
      event.currentTarget.value = ""
      return
    }
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Validate file sizes before adding
    const validFiles = Array.from(files).filter(validateFileSizeCallback)
    if (validFiles.length > 0) {
      track("compose", { action: "attach", context: "image" })
      setImages((prev) => [...prev, ...validFiles])
    }
  }

  const attachmentCapabilities = (): AttachmentRoutingCapabilities => ({
    supportsImageInput: supportsImageInput(),
    supportsFileInput: supportsFileInput(),
    supportsAudioInput: supportsAudioInput(),
    docxEnabled: !!docxEnabled(),
  })

  /**
   * Applies a routing to the compose state and reports what was rejected.
   *
   * Stays synchronous unless a .docx needs deep validation — the `await` below
   * is evaluated only on that branch, so ordinary attachments still land in the
   * same tick the user picked or dropped them.
   */
  const commitAttachmentRouting = async (
    routing: AttachmentRouting,
    source: "picker" | "drop"
  ) => {
    if (accountTransitionMasked() || !isCurrentPrincipal()) return
    const owner = authUser()?.uid
    const suffix = source === "drop" ? "_drop" : ""
    if (routing.images.length > 0) {
      track("compose", { action: "attach", context: `image${suffix}` })
      setImages((prev) => [...prev, ...routing.images])
    }
    if (routing.audios.length > 0) {
      track("compose", { action: "attach", context: `audio${suffix}` })
      setAudios((prev) => [...prev, ...routing.audios])
    }
    reportAttachmentRoutingRejections(routing)

    const documents = needsDocxValidation(routing.documents)
      ? await validateDocxDocuments(routing.documents, (message) =>
          toast.error(message)
        )
      : routing.documents
    if (
      accountTransitionMasked() ||
      !isCurrentPrincipal() ||
      owner !== authUser()?.uid
    )
      return
    if (documents.length > 0) {
      track("compose", { action: "attach", context: `document${suffix}` })
      setDocuments((prev) => [...prev, ...documents])
    }
  }

  /** One toast per rejection category, shared by every attachment entry point. */
  const reportAttachmentRoutingRejections = (routing: AttachmentRouting) => {
    const unsupportedByModel =
      routing.unsupportedImageCount +
      routing.unsupportedAudioCount +
      routing.unsupportedDocumentCount
    if (unsupportedByModel > 0 && autoCapabilitiesUnknown()) {
      // Not known to be unsupported: Auto's details did not load.
      toast.error(autoCapabilitiesUnknownReason())
      recheckAutoCapabilities()
    } else {
      if (routing.unsupportedImageCount > 0) {
        toast.error(
          t(msg("{{model}} does not support image input"), {
            model: currentModelLabel(),
          })
        )
      }
      if (routing.unsupportedAudioCount > 0) {
        toast.error(
          t(msg("{{model}} does not support audio input"), {
            model: currentModelLabel(),
          })
        )
      }
      if (routing.unsupportedDocumentCount > 0) {
        toast.error(
          t(msg("{{model}} does not support file input"), {
            model: currentModelLabel(),
          })
        )
      }
    }
    if (routing.docxDisabledCount > 0) {
      toast.error(
        t(msg("Word document support is not enabled for this account yet."))
      )
    }
    if (routing.unsupported.length > 0) {
      toast.error(
        t(
          msg(
            "{{count}} file(s) not supported. Supported types: images, PDFs, Markdown files, and audio files."
          ),
          { count: routing.unsupported.length }
        )
      )
    }
  }

  const handleDocumentUpload = async (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      event.currentTarget.value = ""
      return
    }
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Route by real file type, NOT by the fact that this is the document
    // picker. Android's system picker ignores our `accept` filter, so users
    // routinely pick screenshots here; those belong in the image lane.
    const routing = routeAttachmentFiles(
      Array.from(files),
      attachmentCapabilities(),
      (message) => toast.error(message)
    )
    await commitAttachmentRouting(routing, "picker")
  }

  const handleAudioUpload = (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      event.currentTarget.value = ""
      return
    }
    if (rejectUnsupportedAudioInput()) {
      event.currentTarget.value = ""
      return
    }
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Validate file sizes before adding
    const validFiles = Array.from(files).filter(validateFileSizeCallback)
    if (validFiles.length > 0) {
      track("compose", { action: "attach", context: "audio" })
      setAudios((prev) => [...prev, ...validFiles])
    }
  }

  // Helper to reset file input value (enables re-attaching the same file)
  const resetFileInput = (inputId: string) => {
    const input = document.getElementById(inputId) as HTMLInputElement
    if (input) input.value = ""
  }

  // Keyed by the attachment itself, never by a position captured at render.
  const handleClearImage = (image: string | File) => {
    setImages((prev) => removeAttachment(prev, image))
    // Revoke blob URL if it's a File object
    if (image instanceof File && blobUrlsRef.has(image)) {
      const url = blobUrlsRef.get(image)!
      URL.revokeObjectURL(url)
      blobUrlsRef.delete(image)
    }
    // Reset input to allow re-attaching the same file
    resetFileInput("image-upload")
  }

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.isComposing || promptComposing()) return
    if (
      !mentionActive() &&
      e.key === "Tab" &&
      !e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey &&
      acceptPromptSuggestion()
    ) {
      e.preventDefault()
      return
    }
    if (
      !mentionActive() &&
      e.key === "Escape" &&
      promptSuggestions.suggestion()
    ) {
      e.preventDefault()
      promptSuggestions.dismiss()
      return
    }
    // Escape also dismisses an empty or loading skill picker.
    if (mentionActive() && e.key === "Escape") {
      e.preventDefault()
      closeMobileMentionMenu()
      return
    }
    // Intercept keys when the composer picker is active
    if (mentionActive() && mentionFiltered().length > 0) {
      if (e.key === "ArrowDown") {
        e.preventDefault()
        setMentionIndex((i) => Math.min(i + 1, mentionFiltered().length - 1))
        return
      }
      if (e.key === "ArrowUp") {
        e.preventDefault()
        setMentionIndex((i) => Math.max(i - 1, 0))
        return
      }
      if (e.key === "Enter" || e.key === "Tab") {
        e.preventDefault()
        const item = mentionFiltered()[mentionIndex()]
        if (item) handleMentionSelect(item)
        return
      }
      if (e.key === "Escape") {
        e.preventDefault()
        closeMobileMentionMenu()
        return
      }
    }

    // Home/End must edit text, not scroll: on Apple platforms the native
    // binding scrolls to the top/bottom of the document, which chains out of
    // the composer and pages the chat feed instead of moving the caret.
    if (handleLineBoundaryKeyDown(e)) return

    if (
      e.key === "Backspace" &&
      e.currentTarget instanceof HTMLTextAreaElement &&
      e.currentTarget.selectionStart === e.currentTarget.selectionEnd
    ) {
      const removal = removeComposerMentionBeforeCaret(
        e.currentTarget.value,
        e.currentTarget.selectionStart,
        visibleComposerMentions(e.currentTarget.value)
      )
      if (removal) {
        e.preventDefault()
        setComposerText(removal.message)
        scheduleMentionTextareaFocus({
          force: true,
          caretPosition: removal.caret,
        })
        return
      }
    }

    if (e.key === "Escape" && editingMessage()) {
      e.preventDefault()
      cancelMessageEdit()
      scheduleTextareaFocusBurst()
      return
    }

    if (isMobile && !isTablet) {
      if (e.key === "Enter") {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault()
          handleSubmit()
        } else {
          e.preventDefault()
          appendToComposerText("\n")
        }
      }
    } else {
      if (
        e.key === "ArrowUp" &&
        e.shiftKey &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        e.preventDefault()
        track("compose", { action: "view", entry: "keyboard_shortcut" })
        openComposeModal()
        return
      }

      if (e.key === "Enter") {
        const wantsNewLine = enterKeyBehavior() === "newline"

        if (wantsNewLine && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          handleSubmit()
        } else if (!wantsNewLine && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          appendToComposerText("\n")
        } else if (e.shiftKey) {
          // Allow shift+enter for newlines
        } else if (wantsNewLine) {
          // Allow plain Enter for newlines when newline mode is enabled
        } else {
          e.preventDefault()
          handleSubmit()
        }
      }
    }
  }

  const handleTextareaChange = (
    e: Event & { currentTarget: HTMLTextAreaElement }
  ) => {
    if (!composerFieldBelongsToActiveAccount()) {
      const uid = authUser()?.uid
      if (
        accountTransitionMasked() &&
        uid &&
        activeComposerAccountScope() !== transitionSourceScope
      ) {
        rememberTransitionInput(transitionInputScope(), e.currentTarget.value)
        setTransitionInputRevision((value) => value + 1)
      }
      return
    }
    if (shouldAutoFocusTextarea()) {
      renewComposerFocusLease()
    }
    const val = e.currentTarget.value
    setComposerText(val)
    updatePromptSelection(e.currentTarget)
    // Keep the same list while every mention is still in the text: a new
    // array on each keystroke re-notifies everything that reads mentions.
    setComposerMentions((current) => {
      const active = activeComposerContextMentions(val, current)
      return active.length === current.length ? current : active
    })

    // A temporary chat sends plain text. Typing "@" here must not open the
    // chat-only repository mention palette or mutate chat draft state.
    if (temporaryComposerActive()) {
      setMentionActive(false)
      return
    }

    // A skill command starts the message. Arguments remain plain user text.
    const cursor = e.currentTarget.selectionStart ?? val.length
    const command = val.slice(0, cursor).match(/^\s*\/([a-z0-9-]*)$/)
    if (command && !codeChromeActive()) {
      setSkillPickerActive(true)
      setMentionActive(true)
      setMentionQuery(command[1])
      setMentionStartPos(val.indexOf("/"))
      setMentionIndex(0)
      setMentionOpenedFromMenu(false)
      return
    }
    setSkillPickerActive(false)
    // Detect @ mention
    const cursorPos = e.currentTarget.selectionStart ?? val.length
    const textBeforeCursor = val.slice(0, cursorPos)
    const lastAtIndex = textBeforeCursor.lastIndexOf("@")
    if (lastAtIndex >= 0) {
      const charBefore =
        lastAtIndex > 0 ? textBeforeCursor[lastAtIndex - 1] : " "
      if (charBefore === " " || charBefore === "\n" || lastAtIndex === 0) {
        const query = textBeforeCursor.slice(lastAtIndex + 1)
        if (!query.includes(" ") && !query.includes("\n")) {
          setMentionActive(true)
          setMentionQuery(query)
          setMentionStartPos(lastAtIndex)
          setMentionIndex(0)
          setMentionOpenedFromMenu(false)
          return
        }
      }
    }
    setMentionActive(false)
    setMentionOpenedFromMenu(false)
  }

  /**
   * Replace pasted memory links with `@memory:<shareId>` references, which the
   * composer shows as chips. A `ditto://memory/<pairId>` link is first turned
   * into the turn's (owner-only) share; one that cannot be stays as text.
   */
  const pasteMemoryReferences = async (
    textarea: HTMLTextAreaElement,
    pasted: string,
    links: PastedMemoryLink[]
  ) => {
    const before = composerText()
    const start = textarea.selectionStart ?? before.length
    const end = textarea.selectionEnd ?? start
    const shareIds = await Promise.all(
      links.map(async (link) => {
        if (link.kind === "share") return link.shareId
        try {
          return (
            (await ensureConversationMemoryShare(link.pairId)).shareId || null
          )
        } catch (error) {
          console.error("Failed to create a memory link:", error)
          return null
        }
      })
    )
    if (shareIds.includes(null)) {
      toast.error(
        t(msg("Couldn't link that memory, so it was pasted as text."))
      )
    }
    // Resolving a ditto:// link awaits the network; if the user kept typing,
    // paste where the caret is now rather than where it was.
    const current = composerText()
    const moved = current !== before
    const at = moved ? (textarea.selectionStart ?? current.length) : start
    const result = pasteMemoryLinks({
      value: current,
      start: at,
      end: moved ? (textarea.selectionEnd ?? at) : end,
      pasted,
      links,
      shareIds,
    })
    setComposerText(result.message)
    scheduleMentionTextareaFocus({ force: true, caretPosition: result.caret })
    track("compose", { action: "attach", context: "memory_link" })
    void checkPastedMemoryReferences(
      links.map((link) => pasted.slice(link.start, link.end)),
      shareIds,
      result.inserted
    )
  }

  /**
   * Tell the user at paste time about a link Ditto won't be able to read, and
   * put a link that turns out not to be a memory (a shared document) back as
   * the plain URL it was.
   */
  const checkPastedMemoryReferences = async (
    originals: readonly string[],
    shareIds: readonly (string | null)[],
    inserted: readonly (PastedSegment | null)[]
  ) => {
    const uid = authUser()?.uid
    // One warning of each kind per paste, however many links it held.
    let warnedUnreachable = false
    let reportedLookupFailure = false
    await Promise.all(
      originals.map(async (original, index) => {
        const shareId = shareIds[index]
        if (!shareId) return
        try {
          const share = await queryClient.fetchQuery({
            queryKey: memoryShareQueryKey(uid, shareId),
            queryFn: () => getMemoryShare(shareId),
            staleTime: 60_000,
          })
          if (share === null) {
            // Visible, but not a memory: put back exactly what was pasted,
            // dropping the separator spaces added around the token.
            const segment = inserted[index]
            if (segment) {
              setComposerText(
                revertPastedMemoryLink(
                  composerText(),
                  segment,
                  memoryMentionToken(shareId),
                  original
                )
              )
            }
            if (original.startsWith("ditto://")) {
              toast.warning(
                t(msg("Couldn't link that memory, so it was pasted as text."))
              )
            }
          }
        } catch (error) {
          // Only a refusal says the link is out of reach; a network or server
          // failure says nothing about the link itself.
          const status = getErrorStatus(error)
          if (status === 401 || status === 403 || status === 404) {
            if (warnedUnreachable) return
            warnedUnreachable = true
            toast.warning(
              t(
                msg(
                  "You can't open that memory link, so Ditto won't be able to read it."
                )
              )
            )
          } else if (!reportedLookupFailure) {
            reportedLookupFailure = true
            notifyError(error, t, {
              operation: t(msg("Couldn't check that memory link")),
              where: "Chat composer",
            })
          }
        }
      })
    )
  }

  const handlePaste = (event: ClipboardEvent) => {
    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      if (
        Array.from(event.clipboardData?.items ?? []).some((item) =>
          item.type.startsWith("image/")
        )
      ) {
        event.preventDefault()
        toast.error(t(msg("Wait for account switching to finish")))
      }
      return
    }
    const items = event.clipboardData?.items
    if (items) {
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.indexOf("image") === -1) continue
        const blob = items[i].getAsFile()
        if (blob) {
          event.preventDefault()
          if (rejectUnsupportedImageInput()) return
          // Create a File object with a default name for validation
          const file = new File([blob], "pasted-image.png", {
            type: blob.type,
          })
          if (validateFileSizeCallback(file)) {
            setImages((prev) => [...prev, file])
          }
          return
        }
      }
    }

    if (
      memoryReferencesEnabled() &&
      event.target instanceof HTMLTextAreaElement
    ) {
      const pasted = event.clipboardData?.getData("text/plain") ?? ""
      const links = findMemoryLinks(pasted)
      if (links.length > 0) {
        event.preventDefault()
        void pasteMemoryReferences(event.target, pasted, links)
        return
      }
    }

    if (isUploading() || isWaitingForResponse()) return
    const pastedText = event.clipboardData?.getData("text/plain") ?? ""
    if (!pastedText.trim()) return
    const nextLength = nextTextareaValueLength(
      composerText(),
      pastedText,
      event.target
    )
    if (
      pastedText.length < LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS &&
      nextLength < LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS
    ) {
      return
    }

    event.preventDefault()
    const file = new File([pastedText], formatMarkdownPasteFilename(), {
      type: "text/markdown",
      lastModified: Date.now(),
    })
    if (!validateFileSizeCallback(file)) return

    track("compose", { action: "attach", context: "markdown_paste" })
    setDocuments((prev) => [...prev, file])
    toast.success(t(msg("Attached {{name}} as Markdown"), { name: file.name }))
  }

  const isFileDragEvent = (event: DragEvent) =>
    Array.from(event.dataTransfer?.types ?? []).includes("Files")

  const shouldHandleFileDragEvent = (event: DragEvent) =>
    !isInternalDragActive() && isFileDragEvent(event)

  const handleDragStart = () => {
    setIsInternalDragActive(true)
    setIsDragOver(false)
  }

  const resetInternalDragState = () => {
    setIsInternalDragActive(false)
  }

  const showFileDropTarget = (event: DragEvent) => {
    if (!shouldHandleFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (!isUploading() && !isWaitingForResponse()) {
      setIsDragOver(true)
    }
  }

  const handleDragEnter = (event: DragEvent) => {
    showFileDropTarget(event)
  }

  const handleDragOver = (event: DragEvent) => {
    if (!shouldHandleFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    if (!isUploading() && !isWaitingForResponse()) {
      setIsDragOver(true)
    }
  }

  const handleDragLeave = (event: DragEvent) => {
    if (!shouldHandleFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    const nextTarget = event.relatedTarget
    if (nextTarget instanceof Node && event.currentTarget instanceof Node) {
      if (event.currentTarget.contains(nextTarget)) return
    }
    setIsDragOver(false)
  }

  const handleDrop = async (event: DragEvent) => {
    if (isInternalDragActive()) {
      event.preventDefault()
      event.stopPropagation()
      setIsDragOver(false)
      resetInternalDragState()
      return
    }

    if (!isFileDragEvent(event)) return
    event.preventDefault()
    event.stopPropagation()
    setIsDragOver(false)
    resetInternalDragState()

    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      toast.error(t(msg("Wait for account switching to finish")))
      return
    }

    if (isUploading() || isWaitingForResponse()) {
      toast.error(t(msg("Please wait for the current operation to complete")))
      return
    }

    const files = event.dataTransfer?.files
    if (!files || files.length === 0) return

    // Same routing as the file pickers — one implementation so the two entry
    // points can never disagree about what a file is.
    const routing = routeAttachmentFiles(
      Array.from(files),
      attachmentCapabilities(),
      (message) => toast.error(message)
    )
    await commitAttachmentRouting(routing, "drop")
  }

  /** `accept` for the shared menu's files lane: exactly what this composer
   *  can take, so the picker does not offer what routing would reject. */
  const documentPickerAccept = () =>
    docxEnabled()
      ? "image/*,application/pdf,text/markdown,text/x-markdown,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,.md,.markdown,.mdown,.csv,.docx,audio/*"
      : "image/*,application/pdf,text/markdown,text/x-markdown,text/csv,.pdf,.md,.markdown,.mdown,.csv,audio/*"

  /**
   * Everything the shared attach menu picks — camera roll, photo library, or
   * files — lands here and goes through the SAME routing as drag-drop, so a
   * screenshot picked from the "Files" door is still an image.
   */
  const attachPickedFiles = async (picked: File[]) => {
    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      toast.error(t(msg("Wait for account switching to finish")))
      return
    }
    if (picked.length === 0) return
    if (isSimulator) {
      gate()
      return
    }
    const routing = routeAttachmentFiles(
      picked,
      attachmentCapabilities(),
      (message) => toast.error(message)
    )
    await commitAttachmentRouting(routing, "picker")
  }

  const startVoiceRecording = () => {
    if (isSimulator) return gate()
    track("media", {
      action: "view",
      context: "audio_message",
    })
    setVoiceRecordingIntent("audio")
    setIsVoiceRecording(true)
  }

  const startDictation = () => {
    if (isSimulator) return gate()
    track("media", { action: "view", context: "dictation" })
    setVoiceRecordingIntent("dictation")
    setIsVoiceRecording(true)
  }

  const startMeetingMode = () => {
    if (isSimulator) return gate()
    liveMode.startMeetingMode()
  }

  const handleVoiceAttachAudio = (audioFile: File) => {
    setIsVoiceRecording(false)
    if (rejectUnsupportedAudioInput()) return
    if (!validateFileSizeCallback(audioFile)) return
    track("compose", { action: "attach", context: "voice_recording" })
    setAudios((prev) => [...prev, audioFile])
    toast.success(t(msg("Voice recording added")))
  }

  const handleVoiceTranscribe = (text: string) => {
    setIsVoiceRecording(false)
    track("compose", { action: "transcribe", context: "voice_recording" })
    appendToComposerText(text)
  }

  const handleImagePreviewClick = (imageUrl: string) => {
    setMediaUrl(imageUrl)
    track("media", { action: "view", context: "image" })
    modal.createOpenHandler(ModalId.imageViewer)()
  }

  const createImageClearHandler = (image: string | File) => (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    handleClearImage(image)
  }

  const handleSendPointerDown = (event: PointerEvent) => {
    event.preventDefault()
    vibrateLight()
  }

  // Memoize expensive class computation
  const promptAutocompleteEnabled = usePromptAutocomplete()
  const [promptSelection, setPromptSelection] = createSignal<
    readonly [number, number]
  >([0, 0])
  const [promptGhostHeight, setPromptGhostHeight] = createSignal(0)
  const updatePromptSelection = (textarea: HTMLTextAreaElement) => {
    const start = textarea.selectionStart ?? 0
    const end = textarea.selectionEnd ?? start
    setPromptSelection((previous) =>
      previous[0] === start && previous[1] === end ? previous : [start, end]
    )
  }
  const promptSuggestions = usePromptSuggestions({
    user: authUser,
    accountVersion: accountScopedStateVersion,
    agentId: () => pendingAgentThread()?.agentId ?? activeAgentId(),
    kgId: activeKgID,
    enabled: promptAutocompleteEnabled,
    blocked: () =>
      !aiDataConsentAccepted() ||
      !!composerWriteBlockedReason() ||
      temporaryComposerActive() ||
      codeChromeActive() ||
      codeThreadComposerActive() ||
      !!editingMessage() ||
      mentionActive() ||
      isVoiceRecording() ||
      images().length > 0 ||
      documents().length > 0 ||
      audios().length > 0 ||
      visibleMentions().length > 0,
    busy: () =>
      isUploading() ||
      (!pendingAgentThread() &&
        (isVisibleAgentStreaming() ||
          isThreadWaiting(activeAgentId()) ||
          activeQueuedCount() > 0)),
    focused: isTextareaFocused,
    text: composerText,
    selection: promptSelection,
    composing: promptComposing,
    newThread: () => !!pendingAgentThread(),
    skipMemories: () => !memoryRecallEnabled(),
    memorySourceProviders,
  })
  const acceptPromptSuggestion = () => {
    const accepted = promptSuggestions.accept()
    if (accepted === null) return false
    setComposerText(accepted)
    const textarea = textAreaRef
    if (canFocusTextareaNode(textarea)) {
      textarea.focus({ preventScroll: true })
      textarea.setSelectionRange(accepted.length, accepted.length)
      updatePromptSelection(textarea)
    }
    return true
  }
  const textareaClass = createMemo(() =>
    cn(
      "resize-none w-full px-3 py-2.5 pr-12 rounded-lg transition-all", // Added pr-12 for button space
      "min-h-[64px] max-h-[200px]", // grow from ~4 lines up to 200px
      "overflow-y-auto", // Always allow scrolling - simpler than toggling
      "focus-visible:ring-1 focus-visible:ring-primary"
    )
  )

  // Auto-resize when message changes (debounced)
  // The stylesheet's max-height is the cap (200px on desktop, a third of the
  // viewport on a phone), so the hook writes the content height uncapped.
  useAutoResizeTextarea(() => textAreaRef, {
    value: composerText,
    maxHeight: Number.POSITIVE_INFINITY,
    debounceMs: 100,
    onResize: (textarea) => {
      if (!isDesktopViewport()) publishComposerGrowth(textarea)
    },
  })

  const shouldAutoFocusTextarea = () =>
    !isMobile || (!isIOS && (isPWA || isNativeApp))
  const shouldUseMobileAutofocus = () =>
    (isMobile || isTablet) && !isIOS && (isPWA || isNativeApp)

  // There is no "scroll the composer into view" nudge. The platform keeps the
  // focused field visible: Android Chrome shrinks the layout viewport for the
  // keyboard (interactive-widget=resizes-content) and the shell follows it,
  // and on iOS the ViewportModel moves the shell with the visual viewport.
  // The old nudge chased every visual-viewport resize and scroll with a
  // scrollIntoView on the textarea, a second writer competing with both
  // (DITTO-2108).

  const isEditableElement = (
    element: Element | null
  ): element is HTMLElement => {
    if (!(element instanceof HTMLElement)) return false
    if (element.isContentEditable) return true
    if (element instanceof HTMLTextAreaElement) return true
    if (element instanceof HTMLSelectElement) return true
    if (!(element instanceof HTMLInputElement)) return false
    if (element.disabled || element.readOnly) return false

    const type = element.type.toLowerCase()
    return (
      !type ||
      [
        "date",
        "datetime-local",
        "email",
        "month",
        "number",
        "password",
        "search",
        "tel",
        "text",
        "time",
        "url",
        "week",
      ].includes(type)
    )
  }

  // Any element the user might be intentionally interacting with — not just
  // editable fields. We must never yank focus away from these when the window
  // refocuses or visibility changes.
  const isInteractiveElement = (element: Element | null): boolean => {
    // Check editability first: isEditableElement is an `element is HTMLElement`
    // type guard, so calling it AFTER an `instanceof HTMLElement` narrow would
    // collapse the else-branch to `never` (and break `.closest` below).
    if (isEditableElement(element)) return true
    if (!(element instanceof HTMLElement)) return false
    return !!element.closest(
      "button, a[href], select, [role=button], [role=link], [role=menuitem], [role=tab], [role=switch], [role=checkbox], [contenteditable=true], [contenteditable=''], [tabindex]:not([tabindex='-1'])"
    )
  }

  const canFocusTextareaNode = (
    textarea: HTMLTextAreaElement | undefined
  ): textarea is HTMLTextAreaElement => {
    if (!textarea || !textarea.isConnected || textarea.disabled) return false
    if (textarea.closest("[inert], [hidden], [aria-hidden='true']"))
      return false
    if (document.visibilityState === "hidden") return false
    if (hasActiveModalRoot()) return false
    return true
  }

  const focusTextarea = () => {
    if (!shouldAutoFocusTextarea() || isUploading() || showSalesPitch()) return
    const textarea = textAreaRef
    if (!canFocusTextareaNode(textarea)) return
    const activeElement = document.activeElement
    // Already focused — skip re-calling focus(). It's a harmless no-op on desktop,
    // but on mobile re-focusing an already-focused textarea re-summons the soft
    // keyboard, and the focus is scheduled as a burst (0/120/320/650/1000ms) AND
    // re-armed on focus/pageshow/visibilitychange, so the redundant calls flap the
    // keyboard. We DON'T cancel the pending burst here — if a genuine blur occurs
    // (e.g. a transient remount during a surface transition) a later attempt must
    // still restore focus.
    if (activeElement === textarea) return
    if (activeElement && activeElement !== textarea) {
      if (isInteractiveElement(activeElement)) {
        clearPendingFocusTimeouts()
        return
      }
    }
    textarea.focus({ preventScroll: true })
  }

  const focusNativeComposerOnPointerDown = (
    event: PointerEvent & { currentTarget: HTMLTextAreaElement }
  ) => {
    const textarea = event.currentTarget
    if (
      !isNativeApp ||
      !isIOS ||
      isDesktopViewport() ||
      event.defaultPrevented ||
      event.button !== 0 ||
      event.isPrimary === false ||
      !textarea.closest(".mobile-command-region") ||
      (document.activeElement === textarea &&
        document.body.classList.contains("ios-keyboard-open")) ||
      !canFocusTextareaNode(textarea)
    )
      return
    // WKWebView's default tap focus pans the whole viewport to reveal the
    // input. Focus first with preventScroll while retaining the native tap's
    // default caret placement and text-selection behavior. Interactive keyboard
    // dismissal retains DOM focus, so an explicit tap must also pass these
    // options when reopening the keyboard on that still-active textarea.
    textarea.focus({ preventScroll: true })
  }

  const clearPendingFocusTimeouts = () => {
    for (const timeoutId of pendingFocusTimeouts) {
      window.clearTimeout(timeoutId)
    }
    pendingFocusTimeouts.clear()
  }

  const scheduleTextareaFocusBurst = () => {
    if (!shouldAutoFocusTextarea() || !textAreaRef) return

    requestAnimationFrame(focusTextarea)
    for (const delay of [0, 120, 320]) {
      const timeoutId = window.setTimeout(() => {
        pendingFocusTimeouts.delete(timeoutId)
        focusTextarea()
      }, delay)
      pendingFocusTimeouts.add(timeoutId)
    }
  }

  const scheduleMobileTextareaFocusAfterSurfaceReturn = () => {
    if (!shouldAutoFocusTextarea() || !shouldUseMobileAutofocus()) return
    if (textAreaRef && document.activeElement === textAreaRef) return

    scheduleTextareaFocusBurst()
    for (const delay of [650, 1000]) {
      const timeoutId = window.setTimeout(() => {
        pendingFocusTimeouts.delete(timeoutId)
        focusTextarea()
      }, delay)
      pendingFocusTimeouts.add(timeoutId)
    }
  }

  // Coming back to the app re-focuses the composer on some mobile builds. The
  // away-digest controller marks its open on the same visibility event, so
  // decide on the next task, after every listener has run: when Ditto is about
  // to speak first, or just did, the keyboard stays closed (DITTO-2887).
  let surfaceReturnFocusTimer: number | undefined
  const scheduleSurfaceReturnFocus = () => {
    if (surfaceReturnFocusTimer !== undefined)
      window.clearTimeout(surfaceReturnFocusTimer)
    const startedAt = Date.now()
    const decide = () => {
      surfaceReturnFocusTimer = undefined
      const uid = authUser()?.uid
      // Wait (bounded) for an open in flight, then focus only if Ditto said
      // nothing: a quiet return still gets its keyboard.
      if (
        awayDigestPending(uid) &&
        Date.now() - startedAt < AWAY_DIGEST_MAX_WAIT_MS
      ) {
        surfaceReturnFocusTimer = window.setTimeout(decide, 100)
        return
      }
      if (awayDigestMessage(uid) && awayDigestHoldsFocus(uid)) return
      scheduleMobileTextareaFocusAfterSurfaceReturn()
    }
    surfaceReturnFocusTimer = window.setTimeout(decide, 0)
  }

  const scheduleTextareaFocusForExplicitRequest = () => {
    if (!shouldAutoFocusTextarea()) return
    if (textAreaRef && document.activeElement === textAreaRef) return

    if (shouldUseMobileAutofocus()) {
      scheduleMobileTextareaFocusAfterSurfaceReturn()
      return
    }

    scheduleTextareaFocusBurst()
  }

  createHotkey(
    () => registerableKeyboardShortcut("focus-chat-input"),
    () => {
      const activeElement = document.activeElement
      if (isEditableElement(activeElement)) return

      const textarea = textAreaRef
      if (
        isUploading() ||
        showSalesPitch() ||
        !canFocusTextareaNode(textarea)
      ) {
        return
      }

      textarea.focus({ preventScroll: true })
    },
    { ignoreInputs: true }
  )

  /**
   * Put the caret in the box when something asks Temporary Chats to open
   * focused — the composer's Temporary button, "New temporary chat", or a
   * starter chip.
   *
   * Retried briefly rather than focused once, because opening the surface remounts
   * the chrome around this input: a single focus() on the current frame can
   * land on a node that is about to be replaced. Bails as soon as the box has
   * focus, so this never re-summons a mobile keyboard that is already up.
   */
  createEffect(
    composerSurfaces.temporaryChatFocusRequest,
    (count, previous) => {
      if (previous === undefined) return
      if (count === 0) return
      for (const delay of [0, 60, 160, 320]) {
        const timeoutId = window.setTimeout(() => {
          pendingFocusTimeouts.delete(timeoutId)
          if (!temporaryComposerActive()) return
          const textarea = textAreaRef
          if (!canFocusTextareaNode(textarea)) return
          if (document.activeElement === textarea) return
          textarea.focus({ preventScroll: true })
        }, delay)
        pendingFocusTimeouts.add(timeoutId)
      }
    }
  )

  const scheduleInitialTextareaFocus = () => {
    if (window.__dittoDesktopInitialComposerAutofocusDone) return
    let awayDigestWaitSince: number | undefined
    const nativeIOSLaunch = isNativeApp && isIOS
    // Opening the software keyboard before the cold shell has placed its
    // composer starts an animation that a DOM move immediately interrupts.
    // Wait for a short run of stable geometry, then consume the request once.
    let stableSince = Date.now()
    let stableTextarea: HTMLTextAreaElement | undefined
    let stableRect: DOMRect | undefined
    // Keep the request across a startup remount, but never grant a fresh one
    // on later navigation. Pending-agent assignment is bootstrap state, not a
    // scope change; it can legitimately land after this composer mounts.
    const request: NonNullable<Window["__dittoInitialComposerFocusRequest"]> =
      (window.__dittoInitialComposerFocusRequest ??= {
        surface: mainSurface(),
        threadId: activeThreadId(),
        kgID: activeGraph().kgID,
        expiresAt: null,
      })
    const finish = () => {
      window.__dittoDesktopInitialComposerAutofocusDone = true
      delete request.focusedTextarea
      initialFocusObserver?.disconnect()
      initialFocusObserver = null
    }
    // A cold shell can move the same DOM node or replace the composer after
    // its first paint. Recover only that startup loss, not a deliberate blur.
    initialFocusObserver = new MutationObserver((records) => {
      const settling = stableTextarea
      if (nativeIOSLaunch && settling) {
        for (const record of records) {
          for (const removed of record.removedNodes) {
            if (removed === settling || removed.contains(settling)) {
              stableTextarea = undefined
              stableRect = undefined
              stableSince = Date.now()
              break
            }
          }
        }
      }
      const focused = request.focusedTextarea
      if (!focused) return
      for (const record of records) {
        for (const removed of record.removedNodes) {
          if (removed === focused || removed.contains(focused)) {
            request.detached = true
          }
        }
      }
    })
    initialFocusObserver.observe(document.body, {
      childList: true,
      subtree: true,
    })
    const attempt = () => {
      initialFocusFrame = null
      if (window.__dittoDesktopInitialComposerAutofocusDone) return
      // Ditto speaks first after time away (DITTO-2887): while that open is
      // in flight, wait; once Ditto has spoken, the launch focus is spent so
      // the keyboard does not cover the message.
      if (awayDigestMessage(authUser()?.uid)) {
        finish()
        return
      }
      if (awayDigestPending(authUser()?.uid)) {
        awayDigestWaitSince ??= Date.now()
        if (Date.now() - awayDigestWaitSince < AWAY_DIGEST_MAX_WAIT_MS) {
          initialFocusFrame = requestAnimationFrame(attempt)
          return
        }
      }
      if (
        mainSurface() !== request.surface ||
        activeThreadId() !== request.threadId ||
        (request.kgID !== undefined && activeGraph().kgID !== request.kgID)
      ) {
        finish()
        return
      }
      if (!isAuthLoading()) {
        // Native launch must survive slow model/workspace loading and shell
        // placement. The recovery deadline is for desktop/browser focus only;
        // native is bounded by readiness, navigation and user cancellation.
        if (!nativeIOSLaunch) {
          request.expiresAt ??= Date.now() + 1500
          if (Date.now() >= request.expiresAt) {
            finish()
            return
          }
        }
        const textarea = textAreaRef
        const launchDraft =
          mainSurface() === "new-chat" && !!pendingAgentThread()
        if (
          (shouldAutoFocusTextarea() || launchDraft || nativeIOSLaunch) &&
          !isUploading() &&
          !showSalesPitch() &&
          canFocusTextareaNode(textarea)
        ) {
          const active = document.activeElement
          if (
            active !== textarea &&
            (isInteractiveElement(active) ||
              (request.focusedTextarea === textarea && !request.detached))
          ) {
            finish()
            return
          }
          if (nativeIOSLaunch && active !== textarea) {
            const rect = textarea.getBoundingClientRect()
            if (
              textarea !== stableTextarea ||
              !stableRect ||
              Math.abs(rect.x - stableRect.x) > 0.5 ||
              Math.abs(rect.y - stableRect.y) > 0.5 ||
              Math.abs(rect.width - stableRect.width) > 0.5 ||
              Math.abs(rect.height - stableRect.height) > 0.5
            ) {
              stableSince = Date.now()
              stableTextarea = textarea
              stableRect = rect
            }
            if (Date.now() - stableSince < 250) {
              initialFocusFrame = requestAnimationFrame(attempt)
              return
            }
          }
          if (active !== textarea) {
            // DOM selection does not guarantee an iOS software keyboard.
            textarea.focus({ preventScroll: true })
          }
          if (nativeIOSLaunch || !launchDraft) {
            finish()
            return
          }
          request.focusedTextarea = textarea
          request.detached = false
        } else if (nativeIOSLaunch) {
          // Time spent hidden, detached or behind a modal is not stable time.
          stableTextarea = undefined
          stableRect = undefined
        }
      }
      initialFocusFrame = requestAnimationFrame(attempt)
    }
    initialFocusFrame = requestAnimationFrame(attempt)
  }

  // Initial selection is distinct from the recurring mobile keyboard policy.
  // A pointer/key action wins even if its drawer/filter is gone by next frame.
  onSettled(() => {
    scheduleInitialTextareaFocus()
    const cancelInitialFocus = () => {
      window.__dittoDesktopInitialComposerAutofocusDone = true
      delete window.__dittoInitialComposerFocusRequest?.focusedTextarea
      initialFocusObserver?.disconnect()
      initialFocusObserver = null
      if (initialFocusFrame !== null) cancelAnimationFrame(initialFocusFrame)
      initialFocusFrame = null
    }
    document.addEventListener("pointerdown", cancelInitialFocus, true)
    document.addEventListener("keydown", cancelInitialFocus, true)
    window.addEventListener("blur", cancelInitialFocus)
    return () => {
      document.removeEventListener("pointerdown", cancelInitialFocus, true)
      document.removeEventListener("keydown", cancelInitialFocus, true)
      window.removeEventListener("blur", cancelInitialFocus)
      if (initialFocusFrame !== null) cancelAnimationFrame(initialFocusFrame)
      initialFocusFrame = null
      initialFocusObserver?.disconnect()
      initialFocusObserver = null
    }
  })

  // Explicit return-focus requests and installed Android lifecycle restoration
  // keep their existing policy, independently of the once-only launch request.
  onSettled(() => {
    if (!shouldAutoFocusTextarea() || !textAreaRef) return

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        scheduleSurfaceReturnFocus()
      }
    }

    const unregisterReturnFocusCallback = registerReturnFocusCallback(() => {
      scheduleTextareaFocusForExplicitRequest()
    })

    const handlePointerDown = (event: PointerEvent) => {
      if (!hasComposerFocusLease()) return
      if (!(event.target instanceof Element)) {
        clearComposerFocusLease()
        return
      }
      if (
        event.target === textAreaRef ||
        event.target.closest("[data-repo-mention-popover]")
      ) {
        return
      }
      clearComposerFocusLease()
    }

    if (hasComposerFocusLease()) {
      scheduleTextareaFocusBurst()
    }
    document.addEventListener("pointerdown", handlePointerDown, true)
    window.addEventListener("blur", clearComposerFocusLease)
    document.addEventListener("visibilitychange", onVisible)
    window.addEventListener("focus", scheduleSurfaceReturnFocus)
    window.addEventListener("pageshow", scheduleSurfaceReturnFocus)

    return () => {
      document.removeEventListener("visibilitychange", onVisible)
      document.removeEventListener("pointerdown", handlePointerDown, true)
      window.removeEventListener("blur", clearComposerFocusLease)
      window.removeEventListener("focus", scheduleSurfaceReturnFocus)
      window.removeEventListener("pageshow", scheduleSurfaceReturnFocus)
      if (surfaceReturnFocusTimer !== undefined)
        window.clearTimeout(surfaceReturnFocusTimer)
      unregisterReturnFocusCallback()
      clearPendingFocusTimeouts()
    }
  })

  createEffect(
    () => activeThreadId(),
    (_id, prevId) => {
      if (prevId === undefined || _id === prevId) return
      scheduleMobileTextareaFocusAfterSurfaceReturn()
    }
  )

  onCleanup(() => {
    clearPendingFocusTimeouts()
    if (pendingMentionFocusFrame !== null) {
      cancelAnimationFrame(pendingMentionFocusFrame)
    }
  })

  onSettled(() => {
    window.addEventListener("dragstart", handleDragStart)
    window.addEventListener("dragend", resetInternalDragState)
    window.addEventListener("dragenter", handleDragEnter)
    window.addEventListener("dragover", handleDragOver)
    window.addEventListener("dragleave", handleDragLeave)
    window.addEventListener("drop", handleDrop)

    return () => {
      window.removeEventListener("dragstart", handleDragStart)
      window.removeEventListener("dragend", resetInternalDragState)
      window.removeEventListener("dragenter", handleDragEnter)
      window.removeEventListener("dragover", handleDragOver)
      window.removeEventListener("dragleave", handleDragLeave)
      window.removeEventListener("drop", handleDrop)
    }
  })

  // Capture listeners attach in the ref callback, so an element that mounts
  // late (behind a Loading boundary) or remounts (composer mode switches)
  // gets one too. Each listener lives and dies with its element.
  function captureEvent<T extends HTMLElement, E extends Event>(
    type: string,
    handler: (event: E & { currentTarget: T }) => void
  ) {
    return (element: T) => {
      element.addEventListener(
        type,
        (event) => handler(event as E & { currentTarget: T }),
        true
      )
    }
  }

  const attachTextarea = (textarea: HTMLTextAreaElement) => {
    textAreaRef = textarea
    composerFieldAccountScope = null
    composerFieldInputKey = null
    composerField.attach(textarea, untrack(composerText))
    setComposerFieldElement(textarea)
    textarea.addEventListener(
      "pointerdown",
      (event) => {
        if (event.currentTarget instanceof HTMLTextAreaElement) {
          focusNativeComposerOnPointerDown(
            event as PointerEvent & { currentTarget: HTMLTextAreaElement }
          )
        }
      },
      true
    )
  }

  const vibrateLight = () => triggerHaptic(HapticPattern.Light)
  const contextPointerStarts = new Map<
    number,
    { clientX: number; clientY: number }
  >()
  const preserveComposerContextFocus = (
    event: PointerEvent & { currentTarget: HTMLButtonElement }
  ): void => {
    if (event.button !== 0) return

    // These controls live in a shelf whose visibility follows textarea focus.
    // Moving focus on pointer-down collapses and disables the shelf before the
    // pointer-up click can land. Keep an already-focused composer focused;
    // keyboard navigation still gives the controls normal focus semantics.
    if (document.activeElement === textAreaRef) event.preventDefault()
    contextPointerStarts.set(event.pointerId, {
      clientX: event.clientX,
      clientY: event.clientY,
    })
    event.currentTarget.setPointerCapture?.(event.pointerId)
    vibrateLight()
  }
  const completeComposerContextTap = (event: PointerEvent): boolean => {
    const start = contextPointerStarts.get(event.pointerId)
    contextPointerStarts.delete(event.pointerId)
    if (!start) return false

    return (
      Math.hypot(
        event.clientX - start.clientX,
        event.clientY - start.clientY
      ) <= 12
    )
  }
  const cancelComposerContextTap = (event: PointerEvent): void => {
    contextPointerStarts.delete(event.pointerId)
  }

  // A factory: call it here, under the composer's owner, so the floating Live
  // orb measures this composer and lifts above Send (DITTO-1356, FB-3).
  const dockObstacleRef = liveDockObstacleRef()

  return (
    <div
      ref={dockObstacleRef}
      class="composer-shell-root relative w-full z-200 border-t border-border"
      style={{
        background: "var(--footer-background)",
      }}
      onPaste={handlePaste}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      <UsageLimitDialog
        open={usageLimitDialogOpen()}
        modelName={currentModelLabel()}
        showPlanOption={showUpgradeCta()}
        hasSubscription={hasRecurringSubscription()}
        onOpenChange={setUsageLimitDialogOpen}
        onBuyCredits={handleBuyTokens}
        onAddApiKey={handleAddApiKey}
        onManagePlan={handleChangeSubscription}
      />
      <ProviderKeyRecoveryDialog
        open={providerKeyRecoveryDialogOpen()}
        providerName={providerKeyRecoveryName()}
        onOpenChange={setProviderKeyRecoveryDialogOpen}
        onReconnect={handleReconnectProviderKey}
      />
      {/* The mobile native region owns its inset; wide iPads use this wrapper. */}
      <div
        style={{
          "padding-bottom":
            isNativeApp && isIOS && !isDesktopViewport()
              ? "0px"
              : isPWA || isIOS
                ? `${safeAreaBottom}px`
                : "env(safe-area-inset-bottom)",
        }}
      >
        {/* Audio controls - attached above SendMessage form */}
        <Show when={!accountTransitionMasked() && showAudioControls()}>
          <AudioControlsOverlay />
        </Show>

        <ComposerFrame
          ref={composerBodyRef}
          class="composer-form-body px-3 py-2 relative w-full"
          data-compact-mobile={compactMobileComposer() ? "true" : undefined}
          data-composer-mode={composerVisualMode()}
          data-v2-composer-layout={composerLayout()}
          data-v2-composer-flow={composerFlowLayout()}
          data-voice-recording={isVoiceRecording() ? "true" : undefined}
          style={{
            "--app-picker-viewport-height": composerDrawerViewportHeight()
              ? `${composerDrawerViewportHeight()}px`
              : undefined,
          }}
        >
          <Show
            when={
              !accountTransitionMasked() &&
              !codeChromeActive() &&
              resolvedActiveKgID() !== undefined
            }
          >
            <PixelCompanion
              graphId={resolvedActiveKgID()!}
              sessionId={activeThreadId() ?? MAIN_SESSION_ID}
              agentKey={activePixelStage().agentKey}
              shape={activePixelStage().shape}
              tint={activePixelStage().tint}
              rimColor={activePixelStage().rimColor}
              coreColor={activePixelStage().coreColor}
              composerFocused={isTextareaFocused()}
              draftText={composerText()}
              isStreaming={isSessionStreaming(
                activeThreadId() ?? MAIN_SESSION_ID,
                resolvedActiveKgID()!
              )}
              hasMessages={(conversationMessages()?.length ?? 0) > 0}
            />
          </Show>
          <Show when={stopRequestHere()}>
            <p
              class="col-span-full px-2 py-1 text-sm text-muted-foreground"
              role="status"
            >
              {stopRequestHere()?.state === "requesting"
                ? t(msg("Requesting stop…"))
                : stopRequestHere()?.state === "accepted"
                  ? t(msg("Stop requested. Waiting for the response to end."))
                  : stopRequestHere()?.retryable
                    ? t(
                        msg(
                          "Cancellation is not confirmed. The response may still be running; you can try Stop again."
                        )
                      )
                    : t(
                        msg(
                          "Cancellation is not confirmed. The response may still be running. Waiting for its status to update."
                        )
                      )}
            </p>
          </Show>
          <For each={accountTransitionMasked() ? [] : failedSubmissionsHere()}>
            {(failed) => (
              <details
                class="mb-2 rounded-xl border border-border bg-card px-3 py-2 text-sm"
                data-failed-submission={failed.id}
              >
                <summary class="cursor-pointer font-medium">
                  <T>Message kept for recovery</T>
                </summary>
                <p class="mt-2 whitespace-pre-wrap break-words">
                  {failed.data.messageText}
                </p>
                <p class="text-xs text-muted-foreground">
                  <T>
                    Kept in this tab with its original chat. Your current draft
                    is unchanged.
                  </T>
                </p>
                <Show
                  when={
                    failed.data.images.length +
                      failed.data.documents.length +
                      failed.data.audios.length >
                    0
                  }
                >
                  <p class="text-xs text-muted-foreground">
                    {failed.data.images.length +
                      failed.data.documents.length +
                      failed.data.audios.length}{" "}
                    <T>attachments kept</T>
                  </p>
                </Show>
                <div class="mt-2 flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    class="min-h-11"
                    disabled={composerHasContent()}
                    onClick={() => {
                      if (
                        composerHasContent() ||
                        failed.scope !== composerScopeKey()
                      )
                        return
                      {
                        restoreComposerData(failed.data)
                        setComposerMentions(failed.mentions)
                      }
                      setFailedComposerSubmissions((items) =>
                        items.filter((item) => item.id !== failed.id)
                      )
                    }}
                  >
                    <T>Restore message</T>
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    class="min-h-11"
                    onClick={() =>
                      setFailedComposerSubmissions((items) =>
                        items.filter((item) => item.id !== failed.id)
                      )
                    }
                  >
                    <T>Discard saved message</T>
                  </Button>
                  <Show when={composerHasContent()}>
                    <span class="text-xs text-muted-foreground">
                      <T>Send or clear your current draft before restoring.</T>
                    </span>
                  </Show>
                </div>
              </details>
            )}
          </For>
          <Show when={isDragOver()}>
            <div class="pointer-events-none absolute inset-2 z-20 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-primary/10">
              <div class="flex flex-col items-center gap-2 text-primary">
                <Paperclip class="h-8 w-8" />
                <span class="text-sm font-medium">
                  <T>Drop files to upload</T>
                </span>
              </div>
            </div>
          </Show>
          <Show
            when={!showUsageLimitCard()}
            fallback={
              <Card class="w-full border-none shadow-none bg-transparent">
                <CardHeader class="p-3 pb-1">
                  <CardTitle class="text-base font-semibold">
                    <T>You’re out of usage</T>
                  </CardTitle>
                  <CardAction>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="-mr-1 -mt-1 h-11 w-11 rounded-full text-muted-foreground hover:text-foreground"
                      aria-label={t(msg("Dismiss usage options"))}
                      onClick={handleDismissUsageCard}
                    >
                      <X class="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </CardAction>
                </CardHeader>
                <CardContent class="p-3 pt-1 pb-2 text-sm">
                  <T>
                    Keep using{" "}
                    <Badge variant="outline" class="font-medium ml-1">
                      {preferences.preferences?.mainModel || ""}
                    </Badge>{" "}
                    with one of the options below.
                  </T>
                </CardContent>
                <CardFooter class="flex-col items-stretch gap-2 p-3 pt-0">
                  <Button
                    type="button"
                    variant="default"
                    size="sm"
                    class="w-full justify-start"
                    onClick={handleBuyTokens}
                  >
                    <Coins class="mr-2 h-4 w-4" />
                    <T>Buy credits</T>
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    class="w-full justify-start"
                    onClick={handleAddApiKey}
                  >
                    <KeyRound class="mr-2 h-4 w-4" />
                    <T>Add your own API key</T>
                  </Button>
                  <Show when={showUpgradeCta()}>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      class="w-full justify-start"
                      onClick={handleChangeSubscription}
                    >
                      <Sparkles class="mr-2 h-4 w-4" />
                      <Show
                        when={hasRecurringSubscription()}
                        fallback={<T>Subscribe to keep using Ditto</T>}
                      >
                        <T>Change subscription</T>
                      </Show>
                    </Button>
                  </Show>
                </CardFooter>
              </Card>
            }
          >
            <>
              {/* Send is held until every attachment has uploaded (FB-84).
                  Say so in words; byte totals meant nothing to people. */}
              <Show when={!accountTransitionMasked() && uploadProgress()}>
                {(progress) => (
                  <div
                    class="col-span-full mb-2 w-full px-1"
                    role="status"
                    aria-live="polite"
                    data-testid="send-upload-progress"
                  >
                    <div class="flex items-center gap-2 text-xs text-muted-foreground mb-1 min-w-0">
                      <Loader2
                        class="h-3 w-3 animate-spin shrink-0"
                        aria-hidden="true"
                      />
                      <span class="truncate">
                        {progress().total === 1
                          ? progress().currentFile
                            ? t(
                                msg(
                                  "Finishing upload of {{name}}, then sending…"
                                ),
                                { name: progress().currentFile }
                              )
                            : t(msg("Finishing upload, then sending…"))
                          : t(
                              msg(
                                "Finishing uploads, then sending… {{done}} of {{total}} ready"
                              ),
                              {
                                done: progress().current,
                                total: progress().total,
                              }
                            )}
                      </span>
                    </div>
                    <div class="h-1 w-full bg-muted rounded-full overflow-hidden">
                      <div
                        class="h-full bg-primary transition-all duration-300 ease-out"
                        style={{
                          width: `${Math.round((progress().current / progress().total) * 100)}%`,
                        }}
                      />
                    </div>
                  </div>
                )}
              </Show>

              {/* Queued follow-ups for the active agent (auto-queue UX).
                  Model/queue-dependent chrome — wrapped in its OWN inner
                  <Suspense> so a cold/idle-pending queue-query read can only
                  suspend HERE (contained), never bubbling to the composer's
                  ChatFeed boundary where it would tear down and remount the
                  textarea sibling below (dropping focus + keystrokes mid-type). */}
              <Loading fallback={null}>
                <Show
                  when={
                    !accountTransitionMasked() &&
                    !codeComposerActive() &&
                    canUseThreadQueue() &&
                    activeQueuedCount() > 0
                  }
                >
                  <div
                    data-testid="chat-queue-panel"
                    class="col-span-full mb-2 w-full rounded-md border border-border bg-card/80 px-3 py-2 shadow-sm"
                  >
                    <div class="mb-2 flex items-center justify-between gap-2">
                      <div class="flex min-w-0 items-center gap-2">
                        <span class="text-xs font-medium text-muted-foreground">
                          <T>
                            <Var>{activeQueuedCount()}</Var> queued
                          </T>
                        </span>
                        <Show when={queueIngestionPaused()}>
                          <span
                            class="truncate text-[11px] font-medium text-primary"
                            role="status"
                            aria-live="polite"
                          >
                            {queueReorderInteractionActive() ? (
                              <T>Paused while arranging</T>
                            ) : (
                              <T>Resuming shortly</T>
                            )}
                          </span>
                        </Show>
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        class="h-7 px-2 text-xs"
                        onClick={refreshQueue}
                        aria-label={t(msg("Refresh queue"))}
                      >
                        <T>Refresh</T>
                      </Button>
                    </div>
                    <p id="queue-reorder-instructions" class="sr-only">
                      <T>
                        Hold and drag to change this message's position. With
                        the handle focused, use the up and down arrow keys to
                        move it.
                      </T>
                    </p>
                    <span class="sr-only" role="status" aria-live="polite">
                      {queueReorderAnnouncement()}
                    </span>
                    <div class="-mx-1 -my-1 flex max-h-36 flex-col gap-1 overflow-y-auto px-1 py-1">
                      <For each={displayedQueuedMessages()}>
                        {(row, index) => (
                          <div
                            data-queue-row-id={queueRowID(row)}
                            data-dragging={
                              queueDragMessageID() === queueRowID(row)
                                ? "true"
                                : undefined
                            }
                            style={{
                              transform: queueDragRowTransform(queueRowID(row)),
                            }}
                            class={cn(
                              "group flex origin-center items-center gap-1 rounded-md border border-border/70 bg-background/70 px-1.5 py-1 transition-[transform,border-radius,border-color,background-color,box-shadow,opacity] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none",
                              queueDragMessageID() === queueRowID(row) &&
                                "relative z-20 cursor-grabbing rounded-xl border-primary/50 bg-card shadow-lg ring-1 ring-primary/20 will-change-transform",
                              queueDragMessageID() === queueRowID(row) &&
                                !queueDragSettling() &&
                                "duration-0",
                              queueDragMessageID() &&
                                queueDragMessageID() !== queueRowID(row) &&
                                "opacity-70"
                            )}
                          >
                            <Show
                              when={
                                queueRowMatchesID(
                                  row,
                                  editingQueueMessageID()
                                ) && row.status === "queued"
                              }
                              fallback={
                                <>
                                  <Show
                                    when={
                                      queueReorderSupported() &&
                                      activeQueuedCount() > 1 &&
                                      canManageQueueRow(row)
                                    }
                                  >
                                    <Button
                                      type="button"
                                      variant="ghost"
                                      size="icon"
                                      class="-my-1 -ml-1 h-11 w-11 shrink-0 cursor-grab touch-none text-muted-foreground active:cursor-grabbing"
                                      disabled={
                                        !!editingQueueMessageID() ||
                                        (!!queueReorderInteractionActive() &&
                                          queueDragMessageID() !==
                                            queueRowID(row) &&
                                          queueDragPendingMessageID() !==
                                            queueRowID(row))
                                      }
                                      aria-label={t(
                                        msg("Reorder queued message {{n}}"),
                                        { n: index() + 1 }
                                      )}
                                      aria-describedby="queue-reorder-instructions"
                                      aria-grabbed={
                                        queueDragMessageID() === queueRowID(row)
                                          ? "true"
                                          : "false"
                                      }
                                      title={t(msg("Hold and drag to reorder"))}
                                      onPointerDown={(event) =>
                                        handleQueueDragPointerDown(row, event)
                                      }
                                      onPointerMove={(event) =>
                                        handleQueueDragPointerMove(row, event)
                                      }
                                      onPointerUp={(event) =>
                                        finishQueuePointerDrag(row, event)
                                      }
                                      onPointerCancel={cancelQueuePointerDrag}
                                      onLostPointerCapture={(event) =>
                                        cancelQueuePointerDrag(
                                          event as PointerEvent
                                        )
                                      }
                                      onKeyDown={(event) => {
                                        if (event.key === "ArrowUp") {
                                          event.preventDefault()
                                          moveQueuedMessageWithKeyboard(row, -1)
                                        } else if (event.key === "ArrowDown") {
                                          event.preventDefault()
                                          moveQueuedMessageWithKeyboard(row, 1)
                                        }
                                      }}
                                    >
                                      <GripVertical
                                        class="h-4 w-4"
                                        aria-hidden="true"
                                      />
                                    </Button>
                                  </Show>
                                  <div class="min-w-0 flex-1">
                                    <Show when={row.messageOrigin === "mcp"}>
                                      <AgentMessageLabel
                                        compact
                                        messageContext={row.messageContext}
                                      />
                                    </Show>
                                    <ContextMentionText
                                      text={row.content}
                                      class="line-clamp-2 text-sm"
                                    />
                                    <div class="flex items-center gap-1 text-[11px] text-muted-foreground">
                                      <Show when={row.status === "running"}>
                                        <Loader2 class="h-3 w-3 shrink-0 animate-spin" />
                                      </Show>
                                      <Show
                                        when={isQueueRowSteering(row)}
                                        fallback={row.status}
                                      >
                                        <T>
                                          steering · after the next tool call
                                        </T>
                                      </Show>
                                    </div>
                                  </div>
                                  {/* A running row is executing — no actions.
                                    Queued rows expose steer/edit/trash. They must
                                    be discoverable on TOUCH (no hover), so they are
                                    always at least partly visible; desktop dims them
                                    to opacity-60 at rest and reveals full on hover /
                                    keyboard focus, while pointer/hover-less devices
                                    (mobile) keep them fully visible. */}
                                  {/* Phones collapse every action into one
                                    three-dots menu (Steer first) so the
                                    message text keeps its width. */}
                                  <Show
                                    when={
                                      row.status === "queued" &&
                                      isPhoneComposer() &&
                                      canManageQueueRow(row)
                                    }
                                  >
                                    <DropdownMenu>
                                      <DropdownMenuTrigger
                                        as={Button}
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        class="h-9 w-9 shrink-0"
                                        disabled={queueReorderInteractionActive()}
                                        aria-label={t(
                                          msg("Queued message actions")
                                        )}
                                      >
                                        <MoreHorizontal class="h-4 w-4" />
                                      </DropdownMenuTrigger>
                                      <DropdownMenuContent align="end">
                                        <Show when={canSteerQueuedRow(row)}>
                                          <DropdownMenuItem
                                            class="gap-2"
                                            disabled={isQueueRowSteering(row)}
                                            onClick={() =>
                                              void steerQueuedMessageInline(row)
                                            }
                                          >
                                            <Navigation class="h-4 w-4" />
                                            <div class="flex flex-col items-start text-left">
                                              <T>Steer</T>
                                              <span class="text-xs text-muted-foreground">
                                                <T>
                                                  Send after the next tool call
                                                </T>
                                              </span>
                                            </div>
                                          </DropdownMenuItem>
                                        </Show>
                                        <DropdownMenuItem
                                          class="gap-2"
                                          onClick={() =>
                                            runQueuedMessageFromPanel(row)
                                          }
                                        >
                                          <CornerDownRight class="h-4 w-4" />
                                          <Show
                                            when={usesBackendQueueScheduler()}
                                            fallback={<T>Run now</T>}
                                          >
                                            <T>Move to next</T>
                                          </Show>
                                        </DropdownMenuItem>
                                        <Show when={isOwnQueueRow(row)}>
                                          <DropdownMenuItem
                                            class="gap-2"
                                            onClick={() =>
                                              startEditQueuedMessage(row)
                                            }
                                          >
                                            <Pencil class="h-4 w-4" />
                                            <T>Edit</T>
                                          </DropdownMenuItem>
                                        </Show>
                                        <DropdownMenuItem
                                          class="gap-2 text-destructive focus:text-destructive"
                                          onClick={() =>
                                            void cancelQueuedMessage(row)
                                          }
                                        >
                                          <Trash2 class="h-4 w-4" />
                                          <T>Cancel</T>
                                        </DropdownMenuItem>
                                      </DropdownMenuContent>
                                    </DropdownMenu>
                                  </Show>
                                  <Show
                                    when={
                                      row.status === "queued" &&
                                      !isPhoneComposer() &&
                                      canManageQueueRow(row)
                                    }
                                  >
                                    <div class="flex items-center gap-0.5 opacity-60 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
                                      <Show when={canSteerQueuedRow(row)}>
                                        <Tooltip>
                                          <TooltipTrigger
                                            as={Button}
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            class="h-7 gap-1 px-2 text-xs"
                                            disabled={
                                              isQueueRowSteering(row) ||
                                              queueReorderInteractionActive()
                                            }
                                            onClick={() =>
                                              void steerQueuedMessageInline(row)
                                            }
                                            aria-label={t(
                                              msg(
                                                "Steer: send this message after the agent's next tool call"
                                              )
                                            )}
                                          >
                                            <Navigation class="h-3.5 w-3.5" />
                                            <T>Steer</T>
                                          </TooltipTrigger>
                                          <TooltipContent>
                                            <T>
                                              Send this message right after the
                                              agent's next tool call instead of
                                              waiting for it to finish
                                            </T>
                                          </TooltipContent>
                                        </Tooltip>
                                      </Show>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        class="h-7 w-7"
                                        disabled={
                                          row.status !== "queued" ||
                                          queueReorderInteractionActive()
                                        }
                                        onClick={() =>
                                          runQueuedMessageFromPanel(row)
                                        }
                                        aria-label={t(
                                          msg("Run this message now")
                                        )}
                                        title={
                                          usesBackendQueueScheduler()
                                            ? t(msg("Move to next"))
                                            : t(
                                                msg(
                                                  "Run now (interrupt current turn)"
                                                )
                                              )
                                        }
                                      >
                                        <CornerDownRight class="h-3.5 w-3.5" />
                                      </Button>
                                      <Show when={isOwnQueueRow(row)}>
                                        <Button
                                          type="button"
                                          variant="ghost"
                                          size="icon"
                                          class="h-7 w-7"
                                          disabled={
                                            row.status !== "queued" ||
                                            queueReorderInteractionActive()
                                          }
                                          onClick={() =>
                                            startEditQueuedMessage(row)
                                          }
                                          aria-label={t(
                                            msg("Edit queued message")
                                          )}
                                        >
                                          <Pencil class="h-3.5 w-3.5" />
                                        </Button>
                                      </Show>
                                      <Button
                                        type="button"
                                        variant="ghost"
                                        size="icon"
                                        class="h-7 w-7 text-destructive hover:text-destructive"
                                        disabled={
                                          row.status !== "queued" ||
                                          queueReorderInteractionActive()
                                        }
                                        onClick={() =>
                                          void cancelQueuedMessage(row)
                                        }
                                        aria-label={t(
                                          msg("Cancel queued message")
                                        )}
                                      >
                                        <Trash2 class="h-3.5 w-3.5" />
                                      </Button>
                                    </div>
                                  </Show>
                                </>
                              }
                            >
                              <div class="min-w-0 flex-1">
                                <Show when={row.messageOrigin === "mcp"}>
                                  <AgentMessageLabel
                                    compact
                                    messageContext={row.messageContext}
                                  />
                                </Show>
                                <input
                                  class="w-full min-w-0 rounded border border-border bg-background px-2 py-1 text-sm outline-none focus:ring-2 focus:ring-primary/40"
                                  value={editingQueueMessageText()}
                                  aria-label={t(
                                    msg("Edit queued message text")
                                  )}
                                  // eslint-disable-next-line jsx-a11y/no-autofocus
                                  autofocus
                                  onInput={(event) =>
                                    setEditingQueueMessageText(
                                      event.currentTarget.value
                                    )
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key === "Enter") {
                                      event.preventDefault()
                                      void saveQueuedMessageEdit(row)
                                    } else if (event.key === "Escape") {
                                      event.preventDefault()
                                      cancelQueueEdit()
                                    }
                                  }}
                                />
                              </div>
                              <Button
                                type="button"
                                variant="ghost"
                                size="sm"
                                class="h-7 px-2"
                                onClick={() => void saveQueuedMessageEdit(row)}
                              >
                                <T>Save</T>
                              </Button>
                            </Show>
                          </div>
                        )}
                      </For>
                    </div>
                  </div>
                </Show>
              </Loading>

              <Show when={!accountTransitionMasked() && editingMessage()}>
                <div
                  id="message-edit-status"
                  role="status"
                  class="message-edit-status mb-2 flex min-h-11 items-center justify-between gap-3 rounded-md border border-primary/30 bg-primary/5 px-3 py-2"
                >
                  <div class="flex min-w-0 items-center gap-2 text-sm">
                    <Pencil class="h-4 w-4 shrink-0 text-primary" />
                    <span class="truncate">
                      <T>Editing your latest message</T>
                    </span>
                  </div>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="min-h-9 shrink-0 px-3"
                    onClick={() => {
                      cancelMessageEdit()
                      scheduleTextareaFocusBurst()
                    }}
                    aria-label={t(msg("Cancel message edit"))}
                  >
                    <T>Cancel</T>
                  </Button>
                </div>
              </Show>

              {/* The raw textarea row lives OUTSIDE every composer-chrome
                  <Suspense> boundary. It reads only non-suspendable signals
                  (message text, upload/streaming flags), so it stays mounted —
                  and keeps focus + in-flight keystrokes — across ANY transient
                  suspend in the surrounding model/queue chrome. */}
              {/* The sidebar strip already names the active workspace, so a
                  steady-state "Workspace · <name>" line would be a second header
                  inside the command band. Surface only an actionable reason
                  (read-only workspace, queue unavailable) instead. */}
              <Show
                when={
                  composerWriteBlockedReason() ||
                  queueUnavailableReason() ||
                  codeThreadReplyBlockedReason()
                }
              >
                <div
                  data-testid="composer-workspace-context"
                  class="composer-status"
                  aria-live="polite"
                  id="composer-workspace-status"
                >
                  <Show when={composerWriteBlockedReason()}>
                    {(reason) => (
                      <span class="min-w-0 max-w-full truncate text-muted-foreground">
                        {reason()}
                      </span>
                    )}
                  </Show>
                  <Show when={queueUnavailableReason()}>
                    {(reason) => (
                      <span class="min-w-0 max-w-full truncate text-muted-foreground">
                        {reason()}
                      </span>
                    )}
                  </Show>
                  <Show when={codeThreadReplyBlockedReason()}>
                    {(reason) => (
                      <span class="min-w-0 max-w-full truncate text-muted-foreground">
                        {reason()}
                      </span>
                    )}
                  </Show>
                </div>
              </Show>
              <div class="flex flex-wrap gap-2" aria-label="Attached files">
                <For
                  each={
                    accountTransitionMasked()
                      ? []
                      : activeComposerContextMentions(
                          composerText(),
                          composerMentions()
                        ).filter(({ mention }) => mention.type === "artifact")
                  }
                >
                  {(item) => (
                    <ArtifactMentionPreview
                      id={item.mention.id}
                      label={item.displayToken.slice(1)}
                      showFile
                    />
                  )}
                </For>
              </div>
              <div class="composer-message-box-row relative w-full mb-2">
                <Loading fallback={null}>
                  <RepoMentionPopover
                    items={mentionFiltered()}
                    skillMode={skillPickerActive()}
                    filesError={
                      skillPickerActive()
                        ? skillCatalog.isError || skillPolicyError()
                        : mentionFiles.isError
                    }
                    isLoading={
                      skillPickerActive()
                        ? !skillPolicyError() &&
                          (skillCatalog.isPending || threadPolicyPending())
                        : githubRepos.isPending ||
                          mcpServers.isPending ||
                          composioApps.isPending ||
                          mentionFiles.isFetching
                    }
                    onRetryFiles={() => {
                      if (skillPickerActive()) {
                        void skillCatalog.refetch()
                        if (pendingAgentThread()) {
                          void pendingSkillAgent.refetch()
                        }
                        if (policyThreadId()) void threadToolPolicy.refetch()
                      } else void mentionFiles.refetch()
                    }}
                    visible={!accountTransitionMasked() && mentionActive()}
                    selectedIndex={mentionIndex()}
                    onSelect={handleMentionSelect}
                    mode={isPhoneComposer() ? "sheet" : "popover"}
                    query={mentionQuery()}
                    onQueryChange={(query) => {
                      setMentionQuery(query)
                      setMentionIndex(0)
                    }}
                    onClose={closeMobileMentionMenu}
                  />
                </Loading>
                <ComposerMentionOverlay
                  message={accountTransitionMasked() ? "" : composerText()}
                  mentions={visibleMentions()}
                  scrollTop={composerScrollTop()}
                  textarea={composerFieldElement()}
                />
                <Textarea
                  ref={attachTextarea}
                  // Stable handle for the simulator harnesses. The placeholder
                  // is state-dependent (queue, streaming, shell variant), so it
                  // cannot identify the composer.
                  data-testid="chat-composer-textarea"
                  // One row at rest where field-sizing is missing (WebKit
                  // before 26); the default two rows would rest taller.
                  rows={1}
                  readonly={
                    accountTransitionMasked() &&
                    activeComposerAccountScope() === transitionSourceScope
                  }
                  aria-busy={accountTransitionMasked() ? "true" : undefined}
                  // The placeholder is state-dependent, so it cannot be the
                  // accessible name either — and a placeholder is not a label:
                  // it disappears the moment there is text to read it against.
                  aria-label={
                    codeComposerActive()
                      ? t(msg("Describe the code task"))
                      : t(msg("Message Ditto"))
                  }
                  autofocus={shouldUseMobileAutofocus()}
                  aria-keyshortcuts={shortcutAriaKeyShortcuts(
                    keyboardShortcut("focus-chat-input"),
                    isMac
                  )}
                  onKeyDown={handleKeyDown}
                  onKeyUp={(event) =>
                    updatePromptSelection(event.currentTarget)
                  }
                  onSelect={(event) =>
                    updatePromptSelection(event.currentTarget)
                  }
                  // composerField tracks the composition and owns the value.
                  onCompositionEnd={(event) =>
                    updatePromptSelection(event.currentTarget)
                  }
                  data-has-composer-mentions={
                    !accountTransitionMasked() && visibleMentions().length > 0
                      ? "true"
                      : "false"
                  }
                  data-has-prompt-suggestion={
                    !accountTransitionMasked() && promptSuggestions.suggestion()
                      ? "true"
                      : "false"
                  }
                  aria-autocomplete="list"
                  aria-controls={
                    !accountTransitionMasked() && mentionActive()
                      ? "composer-mention-listbox"
                      : undefined
                  }
                  aria-expanded={
                    !accountTransitionMasked() && mentionActive()
                      ? "true"
                      : "false"
                  }
                  aria-activedescendant={
                    !accountTransitionMasked() &&
                    mentionActive() &&
                    mentionFiltered().length > 0
                      ? `composer-mention-option-${mentionIndex()}`
                      : undefined
                  }
                  aria-describedby={
                    !accountTransitionMasked() && editingMessage()
                      ? "composer-workspace-status message-edit-status"
                      : "composer-workspace-status"
                  }
                  onInput={handleTextareaChange}
                  onScroll={(event) =>
                    setComposerScrollTop(event.currentTarget.scrollTop)
                  }
                  onFocus={(event) => {
                    setIsTextareaFocused(true)
                    updatePromptSelection(event.currentTarget)
                  }}
                  onBlur={(event) => {
                    setIsTextareaFocused(false)
                    if (!hasComposerFocusLease()) return
                    if (!shouldAutoFocusTextarea()) {
                      clearComposerFocusLease()
                      return
                    }
                    if (
                      event.relatedTarget instanceof Element &&
                      !event.relatedTarget.closest(
                        "[data-repo-mention-popover]"
                      )
                    ) {
                      clearComposerFocusLease()
                      return
                    }
                    if (
                      document.visibilityState === "hidden" ||
                      hasActiveModalRoot()
                    ) {
                      clearComposerFocusLease()
                      return
                    }
                    scheduleMentionTextareaFocus({ force: true })
                  }}
                  placeholder={
                    !accountTransitionMasked() && promptSuggestions.suggestion()
                      ? ""
                      : shouldQueueSubmit()
                        ? composerHasText()
                          ? t(msg("Queue a follow-up..."))
                          : activeQueuedCount() > 0
                            ? t(msg("{{count}} queued"), {
                                count: activeQueuedCount(),
                              })
                            : isVisibleAgentStreaming()
                              ? typingPlaceholder()
                              : defaultComposerPlaceholder()
                        : isVisibleAgentStreaming() && !composerHasText()
                          ? typingPlaceholder()
                          : defaultComposerPlaceholder()
                  }
                  disabled={isUploading()}
                  class={cn(
                    textareaClass(),
                    visibleMentions().length > 0 &&
                      "relative z-10 bg-transparent text-transparent caret-primary selection:bg-primary/25"
                  )}
                  style={{
                    "--prompt-suggestion-height": promptGhostHeight()
                      ? `${promptGhostHeight()}px`
                      : undefined,
                    "min-height": promptGhostHeight()
                      ? `${promptGhostHeight()}px`
                      : undefined,
                    "background-color":
                      visibleMentions().length > 0
                        ? "transparent"
                        : effectiveTheme() === "light"
                          ? "var(--card)"
                          : undefined,
                    opacity: isUploading()
                      ? 0.6
                      : isVisibleAgentStreaming() && !composerHasText()
                        ? 0.85
                        : 1,
                    cursor: isUploading() ? "not-allowed" : "text",
                  }}
                />
                <PromptSuggestionGhost
                  suggestion={
                    accountTransitionMasked()
                      ? null
                      : promptSuggestions.suggestion()
                  }
                  textarea={composerFieldElement()}
                  scrollTop={composerScrollTop()}
                  onHeight={setPromptGhostHeight}
                  onAccept={acceptPromptSuggestion}
                  onDismiss={promptSuggestions.dismiss}
                />
              </div>

              {/* Model-dependent chrome (attach buttons, model button, send).
                  Wrapped in its OWN inner <Suspense> so a cold/idle-pending
                  model-details read here suspends CONTAINED — it can never reach
                  the composer's ChatFeed boundary and unmount the textarea
                  sibling above (the focus-loss / caret-jump bug). */}
              <Loading
                fallback={<div class="h-10 w-full" aria-hidden="true" />}
              >
                <>
                  <div
                    class="composer-context-deck"
                    data-layout={composerLayout()}
                    style={{
                      "--app-model-drawer-rows": Math.ceil(
                        (availableReasoningLevels().length + 1) / 3
                      ),
                    }}
                    aria-hidden={composerLayout() === "idle" ? "true" : "false"}
                  >
                    <div
                      class="composer-deck-panel composer-context-panel"
                      data-active={isContextPanelVisible() ? "true" : "false"}
                      aria-hidden={!isContextPanelVisible() ? "true" : "false"}
                      onFocusIn={() => setIsContextFocused(true)}
                      onFocusOut={(event) => {
                        const panel = event.currentTarget
                        requestAnimationFrame(() =>
                          setIsContextFocused(
                            panel.contains(document.activeElement)
                          )
                        )
                      }}
                    >
                      <Show
                        when={!codeChromeActive()}
                        fallback={
                          <Show when={codeComposerActive()}>
                            <CodeComposerWorkspace triggerClass="composer-context-chip code-workspace-chip" />
                          </Show>
                        }
                      >
                        <Show when={!compactMobileComposer()}>
                          <DropdownMenu
                            open={isRecallMenuOpen()}
                            onOpenChange={setIsRecallMenuOpen}
                          >
                            <DropdownMenuTrigger
                              class="composer-context-chip composer-recall-chip"
                              title={
                                memoryRecallEnabled()
                                  ? t(msg("Memory recall on"))
                                  : t(msg("Memory recall off"))
                              }
                              aria-label={
                                memoryRecallEnabled()
                                  ? t(msg("Memory recall on"))
                                  : t(msg("Memory recall off"))
                              }
                              aria-pressed={
                                memoryRecallEnabled() ? "true" : "false"
                              }
                              tabindex={isContextPanelVisible() ? 0 : -1}
                              disabled={!isContextPanelVisible()}
                              ref={[
                                captureEvent(
                                  "pointerdown",
                                  (
                                    event: PointerEvent & {
                                      currentTarget: HTMLButtonElement
                                    }
                                  ) => {
                                    event.stopPropagation()
                                    preserveComposerContextFocus(event)
                                  }
                                ),
                                captureEvent(
                                  "pointerup",
                                  (
                                    event: PointerEvent & {
                                      currentTarget: HTMLButtonElement
                                    }
                                  ) => {
                                    event.stopPropagation()
                                    if (completeComposerContextTap(event)) {
                                      setIsRecallMenuOpen(!isRecallMenuOpen())
                                    }
                                  }
                                ),
                                captureEvent(
                                  "pointercancel",
                                  (
                                    event: PointerEvent & {
                                      currentTarget: HTMLButtonElement
                                    }
                                  ) => {
                                    event.stopPropagation()
                                    cancelComposerContextTap(event)
                                  }
                                ),
                                captureEvent(
                                  "click",
                                  (
                                    event: MouseEvent & {
                                      currentTarget: HTMLButtonElement
                                    }
                                  ) => {
                                    if (event.detail === 0) return
                                    event.preventDefault()
                                    event.stopPropagation()
                                  }
                                ),
                              ]}
                            >
                              <BrandIcon name="bookmark" />
                              {/* One word, not a status line: "on" is the
                                norm, so only the exception says so. */}
                              <span class="composer-recall-label">
                                {memoryRecallEnabled()
                                  ? t(msg("Memory"))
                                  : t(msg("Memory off"))}
                              </span>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent
                              onEscapeKeyDown={() => setIsContextFocused(true)}
                            >
                              {recallMenuItems()}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </Show>

                        <button
                          ref={modelContextTriggerRef}
                          type="button"
                          class="composer-context-chip composer-model-chip"
                          aria-label={`${currentModelLabel()}, reasoning ${currentReasoningLabel()}`}
                          aria-expanded={
                            isContextMenuOpen() || isMobileModelPickerOpen()
                              ? "true"
                              : "false"
                          }
                          aria-controls={
                            isMobileModelPickerOpen()
                              ? "v2-composer-model-picker"
                              : "v2-composer-model-drawer"
                          }
                          tabindex={isContextPanelVisible() ? 0 : -1}
                          disabled={!isContextPanelVisible() || isUploading()}
                          onClick={(event) => {
                            if (event.detail === 0) {
                              toggleModelDrawer()
                              return
                            }
                            event.preventDefault()
                            event.stopPropagation()
                          }}
                          onPointerDown={(event) => {
                            event.stopPropagation()
                            if (isDesktopViewport()) {
                              if (event.button !== 0) return
                              event.preventDefault()
                              vibrateLight()
                              toggleModelDrawer()
                            } else {
                              preserveComposerContextFocus(event)
                            }
                          }}
                          onPointerUp={(event) => {
                            event.stopPropagation()
                            if (
                              !isDesktopViewport() &&
                              completeComposerContextTap(event)
                            ) {
                              toggleModelDrawer()
                            }
                          }}
                          onPointerCancel={(event) => {
                            event.stopPropagation()
                            cancelComposerContextTap(event)
                          }}
                        >
                          {/* Reasoning lives in the drawer this chip opens;
                              the resting composer shows only the model. */}
                          <span class="composer-model-logo" aria-hidden="true">
                            {getModelIcon(
                              currentModelDisplayName(),
                              currentModelDetails()?.provider as
                                | Vendor
                                | undefined,
                              "size-4",
                              currentModelName()
                            ) ?? <Bot class="size-4" />}
                          </span>
                          <span class="composer-model-name">
                            {fusionActive()
                              ? `Fusion · ${fusion.count()}`
                              : currentModelDisplayName()}
                          </span>
                          <ChevronDown
                            class="size-3 shrink-0"
                            aria-hidden="true"
                          />
                        </button>
                        {/* Bittensor inference (DITTO-3078): renders only
                            while the account's flag is on. */}
                        <BittensorInferenceIndicator
                          tabindex={isContextPanelVisible() ? 0 : -1}
                          disabled={!isContextPanelVisible() || isUploading()}
                          onPress={preserveComposerContextFocus}
                          isTap={completeComposerContextTap}
                          onCancelTap={cancelComposerContextTap}
                        />
                      </Show>
                      {summaryEntry(true, "context")}
                    </div>

                    <div
                      class="composer-deck-panel composer-summary-preview"
                      data-active={isSummaryPreviewVisible() ? "true" : "false"}
                      aria-hidden={
                        !isSummaryPreviewVisible() ? "true" : "false"
                      }
                      inert={!isSummaryPreviewVisible()}
                    >
                      {summaryEntry(false, "summary-preview")}
                    </div>
                    <div
                      id="v2-composer-summary-drawer"
                      class="composer-deck-panel composer-summary-panel"
                      data-active={
                        composerLayout() === "summary" ? "true" : "false"
                      }
                      aria-hidden={
                        composerLayout() !== "summary" ? "true" : "false"
                      }
                      inert={composerLayout() !== "summary"}
                    >
                      <Show when={composerLayout() === "summary"}>
                        <CompactionSummaryDialog
                          open
                          presentation="drawer"
                          entries={threadCompaction.entries()}
                          activeKey={openCompactionKey()}
                          onActiveKeyChange={setOpenCompactionKey}
                          onOpenChange={(open) => {
                            if (!open) closeSummaryDrawer()
                          }}
                        />
                      </Show>
                    </div>

                    <div
                      id="v2-composer-model-drawer"
                      class="composer-deck-panel composer-model-drawer-panel"
                      data-active={
                        composerLayout() === "model" ? "true" : "false"
                      }
                      role="menu"
                      aria-label="Model context options"
                      aria-hidden={
                        composerLayout() !== "model" ? "true" : "false"
                      }
                    >
                      <div class="composer-model-drawer-section">
                        <div class="composer-context-menu-label">
                          Reasoning effort
                        </div>
                        <div
                          class="composer-reasoning-options"
                          role="group"
                          aria-label="Reasoning effort"
                        >
                          <button
                            type="button"
                            role="menuitemradio"
                            class="composer-context-menu-item"
                            aria-checked={
                              currentReasoningEffort() === "" ? "true" : "false"
                            }
                            tabindex={composerLayout() === "model" ? 0 : -1}
                            onClick={() => {
                              updateReasoningEffort("")
                              closeModelDrawer()
                            }}
                          >
                            <span>Automatic</span>
                            <Show when={currentReasoningEffort() === ""}>
                              <BrandIcon name="check" />
                            </Show>
                          </button>
                          <For each={availableReasoningLevels()}>
                            {(level) => (
                              <button
                                type="button"
                                role="menuitemradio"
                                class="composer-context-menu-item"
                                aria-checked={
                                  currentReasoningEffort() === level.value
                                    ? "true"
                                    : "false"
                                }
                                tabindex={composerLayout() === "model" ? 0 : -1}
                                onClick={() => {
                                  updateReasoningEffort(level.value)
                                  closeModelDrawer()
                                }}
                              >
                                <span>{level.label}</span>
                                <Show
                                  when={
                                    currentReasoningEffort() === level.value
                                  }
                                >
                                  <BrandIcon name="check" />
                                </Show>
                              </button>
                            )}
                          </For>
                        </div>
                      </div>
                      <div class="composer-model-drawer-section">
                        <div class="composer-context-menu-label">Model</div>
                        <button
                          type="button"
                          role="menuitem"
                          class="composer-context-menu-item composer-model-choice"
                          tabindex={composerLayout() === "model" ? 0 : -1}
                          aria-label={t(msg("Choose model: {{model}}"), {
                            model: currentModelLabel(),
                          })}
                          onClick={openComposerModelSwitch}
                        >
                          <span
                            class="composer-model-choice-logo"
                            aria-hidden="true"
                          >
                            {getModelIcon(
                              currentModelDisplayName(),
                              currentModelDetails()?.provider as
                                | Vendor
                                | undefined,
                              "size-5",
                              currentModelName()
                            ) ?? <Bot class="size-5" />}
                          </span>
                          <span class="composer-model-choice-name">
                            {currentModelDisplayName()}
                          </span>
                          <ChevronDown
                            class="composer-model-choice-chevron"
                            aria-hidden="true"
                          />
                          <span class="composer-menu-value">
                            <T>Choose model</T>
                          </span>
                        </button>
                      </div>
                    </div>

                    <div
                      id="v2-composer-model-picker"
                      ref={(element) => (mobileModelPickerRef = element)}
                      class="composer-deck-panel composer-model-picker-panel"
                      data-active={isMobileModelPickerOpen() ? "true" : "false"}
                      aria-hidden={
                        !isMobileModelPickerOpen() ? "true" : "false"
                      }
                      inert={!isMobileModelPickerOpen()}
                      tabindex={-1}
                      onFocusIn={() => setIsContextFocused(true)}
                    >
                      <Show when={isMobileModelPickerMounted()}>
                        <Loading
                          fallback={
                            <div
                              class="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground"
                              role="status"
                            >
                              <Loader2 class="size-4 animate-spin" />
                              <T>Loading models...</T>
                            </div>
                          }
                        >
                          <ModelSwitchModal
                            isOpen={isMobileModelPickerOpen()}
                            presentation="drawer"
                            onClose={closeModelSwitch}
                            returnFocusTo={modelSwitchReturnFocusTo()}
                          />
                        </Loading>
                      </Show>
                    </div>
                  </div>
                </>

                <Show
                  when={!isVoiceRecording()}
                  fallback={
                    <InlineVoiceRecorder
                      dictation={voiceRecordingIntent() === "dictation"}
                      audioAttachmentDisabledReason={audioInputDisabledReason()}
                      onAttachAudio={handleVoiceAttachAudio}
                      onTranscribe={handleVoiceTranscribe}
                      onCancel={() => setIsVoiceRecording(false)}
                    />
                  }
                >
                  <div
                    data-testid="composer-action-row"
                    class="composer-action-row flex items-center justify-between gap-2 w-full relative"
                  >
                    <div
                      data-testid="composer-leading-actions"
                      class="flex min-w-0 flex-1 items-center gap-1.5"
                    >
                      <Show
                        when={isPhoneComposer() && !compactMobileComposer()}
                      >
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={openMobileMentionMenu}
                              aria-label={t(msg("Add connected source"))}
                              class="h-11 w-11 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper transition-all active:bg-muted"
                              onPointerDown={vibrateLight}
                            >
                              <AtSign class="h-5 w-5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            <T>Add connected source</T>
                          </TooltipContent>
                        </Tooltip>
                      </Show>

                      <Show
                        when={
                          !codeChromeActive() &&
                          !shouldUseCompactMediaControls() &&
                          hasCamera()
                        }
                      >
                        <Tooltip>
                          <TooltipTrigger asChild>
                            <Button
                              variant="ghost"
                              size="icon"
                              onClick={() => {
                                if (isSimulator) return gate()
                                if (rejectUnsupportedImageInput()) return
                                track("media", {
                                  action: "view",
                                  context: "camera",
                                })
                                props.onCameraOpen()
                              }}
                              disabled={!!imageInputDisabledReason()}
                              aria-label={t(msg("Open camera"))}
                              class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                              onPointerDown={vibrateLight}
                            >
                              <Camera class="h-5 w-5" />
                            </Button>
                          </TooltipTrigger>
                          <TooltipContent>
                            {imageInputDisabledReason() || t(msg("Camera"))}
                          </TooltipContent>
                        </Tooltip>
                      </Show>

                      {/* Code mode: chat-only media doors and the model picker
                          step aside — a code task starts from text and
                          mentions, its model comes from Settings → Ditto Code,
                          and its workspace chip sits on the context deck. */}
                      <Show when={!codeChromeActive()}>
                        {/* Media/action menu. The three media sources come
                            from the shared composer control, so this composer,
                            a connector thread, and the private Ditto rail all
                            offer the same doors in the same order. */}
                        <div class="composer-plus-slot">
                          <ComposerAttachMenu
                            disabled={!!mediaInputDisabledReason()}
                            disabledReason={mediaInputDisabledReason()}
                            sourceDisabledReason={(source) =>
                              source === "files"
                                ? fileInputDisabledReason()
                                : imageInputDisabledReason()
                            }
                            trigger={
                              compactMobileComposer() ? "plain-plus" : "plus"
                            }
                            triggerLabel={t(msg("Add"))}
                            triggerAriaLabel={t(msg("Add context or action"))}
                            triggerClass="inline-flex h-10 w-10 items-center justify-center rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                            contentClass={
                              compactMobileComposer()
                                ? "composer-action-menu floating-menu portal-scope compact-composer-menu"
                                : undefined
                            }
                            filesAccept={documentPickerAccept()}
                            onCamera={() => {
                              if (isSimulator) return gate()
                              if (rejectUnsupportedImageInput()) return
                              track("media", {
                                action: "view",
                                context: "camera",
                              })
                              props.onCameraOpen()
                            }}
                            onFiles={(picked) => void attachPickedFiles(picked)}
                            onCloseAutoFocus={(event) => {
                              const action = compactAttachAction
                              compactAttachAction = undefined
                              if (!action) return
                              event.preventDefault()
                              action()
                            }}
                          >
                            <Show when={compactMobileComposer()}>
                              <DropdownMenuItem
                                onSelect={() => {
                                  compactAttachAction = openMobileMentionMenu
                                }}
                                class="composer-menu-item"
                              >
                                <AtSign class="brand-icon" />
                                <T>Add connected source</T>
                              </DropdownMenuItem>
                            </Show>
                            <Show when={hasAudioInput()}>
                              <DropdownMenuItem
                                onClick={startMeetingMode}
                                disabled={
                                  isUploading() || isWaitingForResponse()
                                }
                                onPointerDown={vibrateLight}
                                class="composer-menu-item"
                              >
                                <FileText class="brand-icon" />
                                <span>Meeting mode</span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={startVoiceRecording}
                                disabled={isUploading()}
                                onPointerDown={vibrateLight}
                                class="composer-menu-item"
                              >
                                <BrandIcon name="mic" />
                                <span>Audio message</span>
                              </DropdownMenuItem>
                            </Show>
                            <DropdownMenuItem
                              onClick={requestAgentTasksContextual}
                              onPointerDown={vibrateLight}
                              class="composer-menu-item"
                            >
                              <BrandIcon name="check" />
                              <span>
                                <T>Create task</T>
                              </span>
                            </DropdownMenuItem>
                            <Show when={compactMobileComposer()}>
                              <DropdownMenuSeparator />
                              <DropdownMenuGroup>
                                <DropdownMenuLabel>
                                  <T>Memory</T>
                                </DropdownMenuLabel>
                                {recallMenuItems()}
                              </DropdownMenuGroup>
                            </Show>
                          </ComposerAttachMenu>
                        </div>

                        {/* Model switch button */}
                        <div
                          data-testid="model-button-slot"
                          class={cn(
                            "min-w-0",
                            shouldAdaptPhoneModelButton()
                              ? "flex-[0_1_auto]"
                              : isPhoneComposer()
                                ? "flex-1"
                                : "flex-none"
                          )}
                          style={{ "max-width": modelButtonMaxWidth() }}
                        >
                          <Tooltip>
                            <TooltipTrigger
                              as="div"
                              class={cn(
                                "block max-w-full",
                                shouldAdaptPhoneModelButton()
                                  ? "w-auto"
                                  : "w-full"
                              )}
                            >
                              <Button
                                variant="ghost"
                                onClick={(event) => {
                                  openModelSwitch("inline", event.currentTarget)
                                }}
                                disabled={isUploading()}
                                aria-label={currentModelAriaLabel()}
                                aria-keyshortcuts={shortcutAriaKeyShortcuts(
                                  keyboardShortcut("switch-model"),
                                  isMac
                                )}
                                class={cn(
                                  "h-10 min-w-0 justify-start gap-2 overflow-hidden rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-105 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100",
                                  shouldAdaptPhoneModelButton()
                                    ? "w-auto max-w-full px-2.5"
                                    : "w-full px-3",
                                  currentModelButtonState() === "loading" &&
                                    "text-muted-foreground",
                                  currentModelButtonState() === "error" &&
                                    "text-destructive ring-destructive/40 hover:ring-destructive/70"
                                )}
                                onPointerDown={vibrateLight}
                              >
                                <Show
                                  when={fusionActive()}
                                  fallback={
                                    <>
                                      <Switch>
                                        <Match
                                          when={
                                            currentModelButtonState() ===
                                            "loading"
                                          }
                                        >
                                          <Loader2
                                            class="h-5 w-5 shrink-0 animate-spin"
                                            aria-hidden="true"
                                          />
                                        </Match>
                                        <Match
                                          when={
                                            currentModelButtonState() ===
                                            "error"
                                          }
                                        >
                                          <AlertTriangle
                                            class="h-5 w-5 shrink-0"
                                            aria-hidden="true"
                                          />
                                        </Match>
                                        <Match
                                          when={
                                            currentModelButtonState() ===
                                            "ready"
                                          }
                                        >
                                          {getModelIcon(
                                            currentModelLabel(),
                                            currentModelDetails()?.provider as
                                              | Vendor
                                              | undefined,
                                            "h-5 w-5 shrink-0",
                                            currentModelName()
                                          ) ?? <Bot class="h-5 w-5 shrink-0" />}
                                        </Match>
                                      </Switch>
                                      <span class="min-w-0 truncate">
                                        {currentModelLabel()}
                                      </span>
                                    </>
                                  }
                                >
                                  <Layers
                                    class="h-5 w-5 shrink-0 text-primary"
                                    aria-hidden="true"
                                  />
                                  <span class="min-w-0 truncate font-medium">
                                    <T>
                                      Fusion · <Var>{fusion.count()}</Var>
                                    </T>
                                  </span>
                                </Show>
                              </Button>
                            </TooltipTrigger>
                            <TooltipContent>
                              {isUploading()
                                ? t(msg("Uploading files..."))
                                : currentModelTooltip()}
                            </TooltipContent>
                          </Tooltip>
                        </div>
                      </Show>
                    </div>

                    <div
                      data-testid="composer-trailing-actions"
                      class="flex shrink-0 items-center justify-end gap-1.5"
                    >
                      <Show
                        when={!codeChromeActive() && !compactMobileComposer()}
                      >
                        <div>
                          <DropdownMenu placement="top-end">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <DropdownMenuTrigger
                                  aria-label={
                                    memoryRecallEnabled()
                                      ? t(msg("Memory recall on"))
                                      : t(msg("Memory recall off"))
                                  }
                                  aria-pressed={
                                    memoryRecallEnabled() ? "true" : "false"
                                  }
                                  class={cn(
                                    "inline-flex h-11 w-11 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface outline-none hover:scale-110 hover:ring-primary hover:shadow-md focus-visible:ring-[3px] focus-visible:ring-ring/50 transition-all",
                                    !memoryRecallEnabled() &&
                                      "text-muted-foreground/60 ring-dashed"
                                  )}
                                  onPointerDown={vibrateLight}
                                >
                                  <Brain
                                    class={cn(
                                      "h-5 w-5",
                                      !memoryRecallEnabled() && "opacity-50"
                                    )}
                                    aria-hidden="true"
                                  />
                                </DropdownMenuTrigger>
                              </TooltipTrigger>
                              <TooltipContent class="max-w-[calc(100vw-1rem)] whitespace-normal">
                                {memoryRecallEnabled()
                                  ? t(MEMORY_RECALL_ON_MESSAGE)
                                  : t(MEMORY_RECALL_OFF_MESSAGE)}
                              </TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent>
                              {recallMenuItems()}
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </div>
                      </Show>

                      <Show
                        when={
                          hasAudioInput() &&
                          !codeChromeActive() &&
                          !compactMobileComposer()
                        }
                      >
                        <Show
                          when={shouldUseCompactMediaControls()}
                          fallback={
                            <>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={startMeetingMode}
                                    disabled={
                                      isUploading() || isWaitingForResponse()
                                    }
                                    aria-label={t(msg("Meeting mode"))}
                                    class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                    onPointerDown={vibrateLight}
                                  >
                                    <FileText class="h-5 w-5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  {isUploading()
                                    ? t(msg("Uploading files..."))
                                    : isWaitingForResponse()
                                      ? t(msg("Waiting for response..."))
                                      : t(msg("Meeting mode"))}
                                </TooltipContent>
                              </Tooltip>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <Button
                                    variant="ghost"
                                    size="icon"
                                    onClick={startVoiceRecording}
                                    disabled={isUploading()}
                                    aria-label={t(msg("Audio message"))}
                                    class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                    onPointerDown={vibrateLight}
                                  >
                                    <Mic class="h-5 w-5" />
                                  </Button>
                                </TooltipTrigger>
                                <TooltipContent>
                                  {isUploading()
                                    ? t(msg("Uploading files..."))
                                    : t(msg("Audio message"))}
                                </TooltipContent>
                              </Tooltip>
                            </>
                          }
                        >
                          <DropdownMenu>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <DropdownMenuTrigger
                                  disabled={isUploading()}
                                  aria-label={t(msg("Voice options"))}
                                  class="inline-flex h-10 w-10 items-center justify-center rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                  onPointerDown={vibrateLight}
                                >
                                  <Mic class="h-5 w-5" />
                                </DropdownMenuTrigger>
                              </TooltipTrigger>
                              <TooltipContent>
                                {isUploading()
                                  ? t(msg("Uploading files..."))
                                  : t(msg("Voice options"))}
                              </TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onClick={startMeetingMode}
                                disabled={
                                  isUploading() || isWaitingForResponse()
                                }
                                onPointerDown={vibrateLight}
                                class="h-12"
                              >
                                <FileText class="mr-2 h-4 w-4" />
                                <span>
                                  <T>Meeting Mode</T>
                                </span>
                              </DropdownMenuItem>
                              <DropdownMenuItem
                                onClick={startVoiceRecording}
                                disabled={isUploading()}
                                onPointerDown={vibrateLight}
                                class="h-12"
                              >
                                <Mic class="mr-2 h-4 w-4" />
                                <span>
                                  <T>Audio message</T>
                                </span>
                              </DropdownMenuItem>
                            </DropdownMenuContent>
                          </DropdownMenu>
                        </Show>
                      </Show>

                      <Show when={compactMobileComposer() && hasAudioInput()}>
                        <Tooltip>
                          <TooltipTrigger
                            type="button"
                            class="composer-dictation-button"
                            aria-label={t(msg("Dictate message"))}
                            disabled={isUploading() || liveMode.isActive()}
                            onClick={startDictation}
                            onPointerDown={vibrateLight}
                          >
                            <Mic class="brand-icon" aria-hidden="true" />
                          </TooltipTrigger>
                          <TooltipContent>
                            {liveMode.isActive()
                              ? t(msg("End the live call to dictate a message"))
                              : t(msg("Dictate message"))}
                          </TooltipContent>
                        </Tooltip>
                      </Show>

                      {/* Keep Stop reachable beside a follow-up or file draft.
                          An empty streaming composer retains its single Stop. */}
                      <div
                        class="composer-send-slot"
                        data-composer-mode={composerVisualMode()}
                        data-composer-draft={composerDraftState()}
                        data-composer-turn={composerTurnState()}
                        data-has-separate-stop={
                          showSeparateStop() ? "true" : undefined
                        }
                      >
                        <div class="composer-submit-actions flex items-center gap-2">
                          <Show when={showSeparateStop()}>
                            <Tooltip>
                              <TooltipTrigger
                                type="button"
                                class="composer-stop-button inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-destructive p-0 text-destructive-foreground transition-colors"
                                aria-label={stopButtonLabel()}
                                disabled={stoppingHere()}
                                onClick={handleStopGeneration}
                                onPointerDown={vibrateLight}
                              >
                                <Square class="h-5 w-5" />
                              </TooltipTrigger>
                              <TooltipContent>
                                <T>Stop generation</T>
                              </TooltipContent>
                            </Tooltip>
                          </Show>
                          {/* Live mode sits just left of Send (temporary
                              chat moved to the header). It steps aside for a
                              separate Stop so the row never holds three. */}
                          <Show
                            when={
                              !codeChromeActive() &&
                              !showSeparateStop() &&
                              hasAudioInput() &&
                              (!compactMobileComposer() ||
                                showCompactLiveAction())
                            }
                          >
                            {/* Live may start mid-reply: voice prompts queue
                                until the composer is free. Not mid-upload: a
                                voice prompt sets the draft and attachments
                                aside, which would race the upload. */}
                            <LiveModeButton
                              placement="composer"
                              disabledReason={
                                isUploading()
                                  ? t(msg("Uploading files..."))
                                  : undefined
                              }
                            />
                          </Show>
                          <Show when={!showCompactLiveAction()}>
                            <Tooltip>
                              <TooltipTrigger
                                type="button"
                                onClick={() => {
                                  if (showStopInSendSlot()) {
                                    handleStopGeneration()
                                    return
                                  }
                                  handleSubmit()
                                }}
                                disabled={
                                  (showStopInSendSlot() && stoppingHere()) ||
                                  (!showStopInSendSlot() &&
                                    (showSalesPitch() ||
                                      isUploading() ||
                                      isAuthLoading() ||
                                      codeTaskStartPending() ||
                                      !!composerWriteBlockedReason() ||
                                      !!codeThreadReplyBlockedReason()))
                                }
                                aria-label={
                                  showStopInSendSlot()
                                    ? stopButtonLabel()
                                    : isAuthLoading()
                                      ? "Signing in..."
                                      : codeTaskStartPending()
                                        ? "Starting task..."
                                        : isUploading()
                                          ? "Uploading files..."
                                          : composerWriteBlockedReason()
                                            ? `${composerWriteBlockedReason()}. Switch workspaces to send.`
                                            : queuesNextSend()
                                              ? "Queue message"
                                              : editingMessage()
                                                ? "Save message edit"
                                                : "Send message"
                                }
                                class={cn(
                                  "composer-submit-button inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full p-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
                                  showStopInSendSlot()
                                    ? "bg-destructive text-destructive-foreground"
                                    : "bg-card ring-1 ring-border",
                                  composerVisualMode() === "queue" &&
                                    "flex-col gap-0"
                                )}
                                onPointerDown={(event) => {
                                  if (showStopInSendSlot()) {
                                    vibrateLight()
                                    return
                                  }
                                  handleSendPointerDown(event)
                                }}
                              >
                                <Show
                                  when={showStopInSendSlot()}
                                  fallback={
                                    <>
                                      <Show
                                        when={codeTaskStartPending()}
                                        fallback={
                                          compactMobileComposer() ? (
                                            <svg
                                              class="brand-icon"
                                              viewBox="0 0 24 24"
                                              fill="none"
                                              stroke="currentColor"
                                              stroke-width="1.7"
                                              stroke-linecap="round"
                                              stroke-linejoin="round"
                                              aria-hidden="true"
                                            >
                                              <path d="M12 19V5M6 11l6-6 6 6" />
                                            </svg>
                                          ) : (
                                            <BrandIcon name="send" />
                                          )
                                        }
                                      >
                                        <Loader2
                                          class="h-5 w-5 animate-spin"
                                          aria-hidden="true"
                                        />
                                      </Show>
                                      <Show
                                        when={composerVisualMode() === "queue"}
                                      >
                                        <span
                                          class="composer-queue-label text-[10px] font-medium leading-none"
                                          aria-hidden="true"
                                        >
                                          <T>Queue</T>
                                        </span>
                                      </Show>
                                    </>
                                  }
                                >
                                  <Square class="h-5 w-5" />
                                </Show>
                              </TooltipTrigger>
                              <TooltipContent>
                                <Switch fallback={<T>Send message</T>}>
                                  <Match when={showStopInSendSlot()}>
                                    <T>Stop generation</T>
                                  </Match>
                                  <Match when={showSalesPitch()}>
                                    <T>Buy credits or add an API key</T>
                                  </Match>
                                  <Match when={isAuthLoading()}>
                                    <T>Signing in...</T>
                                  </Match>
                                  <Match when={codeTaskStartPending()}>
                                    <T>Starting task...</T>
                                  </Match>
                                  <Match when={isUploading()}>
                                    <T>Uploading files...</T>
                                  </Match>
                                  <Match when={queuesNextSend()}>
                                    <T>Queue message</T>
                                  </Match>
                                  <Match when={editingMessage()}>
                                    <T>Save message edit</T>
                                  </Match>
                                </Switch>
                              </TooltipContent>
                            </Tooltip>
                          </Show>
                        </div>
                      </div>
                    </div>
                  </div>
                </Show>

                <input
                  id="image-upload"
                  type="file"
                  multiple
                  accept="image/*"
                  style={{ display: "none" }}
                  disabled={!!imageInputDisabledReason()}
                  onInput={handleImageUpload}
                  aria-label={t(msg("Upload image"))}
                />
                <input
                  id="pdf-upload"
                  type="file"
                  multiple
                  accept={
                    docxEnabled()
                      ? "application/pdf,text/markdown,text/x-markdown,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,.md,.markdown,.mdown,.csv,.docx"
                      : "application/pdf,text/markdown,text/x-markdown,text/csv,.pdf,.md,.markdown,.mdown,.csv"
                  }
                  style={{ display: "none" }}
                  disabled={!!fileInputDisabledReason()}
                  onInput={(event) => void handleDocumentUpload(event)}
                  aria-label={t(msg("Upload document"))}
                />
                <input
                  id="audio-upload"
                  type="file"
                  multiple
                  accept="audio/wav, audio/x-wav, audio/mp3, audio/mpeg, audio/mpga, audio/mp4, audio/x-m4a, audio/m4a, audio/ogg, audio/flac, audio/aac, audio/x-aac, audio/pcm, audio/webm"
                  style={{ display: "none" }}
                  disabled={!!audioInputDisabledReason()}
                  onInput={handleAudioUpload}
                  aria-label={t(msg("Upload audio"))}
                />
              </Loading>
            </>
          </Show>

          {/* Media previews */}
          <Show
            when={
              !accountTransitionMasked() &&
              (images().length > 0 ||
                documents().length > 0 ||
                audios().length > 0)
            }
          >
            <div class="absolute bottom-full left-3 mb-3 flex gap-2 flex-wrap max-w-[calc(100vw-2rem)]">
              {/* Image previews */}
              <For each={images()}>
                {(img, idx) => {
                  const imageUrl = () => imageUrls()[idx()]
                  return (
                    <div
                      class="bg-background/85 backdrop-blur-md rounded-md flex items-center shadow-md border border-border overflow-hidden cursor-pointer relative"
                      onClick={() => handleImagePreviewClick(imageUrl())}
                    >
                      <img
                        src={imageUrl()}
                        alt={t(msg("Preview"))}
                        class="w-24 h-24 object-cover"
                      />
                      <AttachmentUploadStatus
                        state={attachmentUploadState(img)}
                        deferred={attachmentUploadsDeferred()}
                        name={getUploadLabel(
                          img,
                          t(msg("Image {{n}}"), { n: idx() + 1 })
                        )}
                        onRetry={() => composerAttachmentUploads.retry(img)}
                      />
                      <Button
                        variant="ghost"
                        size="icon"
                        type="button"
                        aria-label={t(msg("Remove image"))}
                        class="absolute right-0 top-0 h-7 w-7 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                        onClick={createImageClearHandler(img)}
                      >
                        <X class="h-4 w-4" />
                      </Button>
                    </div>
                  )
                }}
              </For>

              {/* Document previews */}
              <For each={documents()}>
                {(doc) => (
                  <div class="bg-background/85 backdrop-blur-md rounded-md flex items-center justify-center shadow-md border border-border overflow-hidden relative w-12 h-12">
                    <FileText class="w-6 h-6 text-muted-foreground" />
                    <AttachmentUploadStatus
                      state={attachmentUploadState(doc)}
                      deferred={attachmentUploadsDeferred()}
                      name={doc.name}
                      onRetry={() => composerAttachmentUploads.retry(doc)}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      aria-label={t(msg("Remove document"))}
                      class="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setDocuments((prev) => removeAttachment(prev, doc))
                        // Reset input to allow re-attaching the same file
                        resetFileInput("pdf-upload")
                      }}
                    >
                      <X class="h-3 w-3" />
                    </Button>
                  </div>
                )}
              </For>

              {/* Audio previews */}
              <For each={audios()}>
                {(audio) => (
                  <div class="bg-background/85 backdrop-blur-md rounded-md flex items-center justify-center shadow-md border border-border overflow-hidden relative w-12 h-12">
                    <AudioLines class="w-6 h-6 text-muted-foreground" />
                    <AttachmentUploadStatus
                      state={attachmentUploadState(audio)}
                      deferred={attachmentUploadsDeferred()}
                      name={audio.name}
                      onRetry={() => composerAttachmentUploads.retry(audio)}
                    />
                    <Button
                      variant="ghost"
                      size="icon"
                      type="button"
                      aria-label={t(msg("Remove audio"))}
                      class="absolute right-0 top-0 h-6 w-6 rounded-full bg-background/50 hover:bg-background/80 text-foreground/80"
                      onClick={(e) => {
                        e.preventDefault()
                        e.stopPropagation()
                        setAudios((prev) => removeAttachment(prev, audio))
                        // Reset input to allow re-attaching the same file
                        resetFileInput("audio-upload")
                      }}
                    >
                      <X class="h-3 w-3" />
                    </Button>
                  </div>
                )}
              </For>

              <AttachmentUploadSummaryLine
                summary={attachmentUploadSummary()}
                onRetryFailed={() => composerAttachmentUploads.retryAllFailed()}
              />
            </div>
          </Show>
        </ComposerFrame>
      </div>

      {/* Lazily mount the model catalog modal only while open. When mounted
          while closed, its catalog queries can suspend during New Chat surface
          restoration and tear down the app-wide shell. */}
      <Show when={isModelSwitchOpen() && isDesktopViewport()}>
        <Loading fallback={null}>
          <ModelSwitchModal
            isOpen
            onClose={closeModelSwitch}
            returnFocusTo={modelSwitchReturnFocusTo()}
          />
        </Loading>
      </Show>
    </div>
  )
}

// The attachment routing helpers moved to @/lib/attachmentRouting so the
// connector composers can share them. Re-exported here because this module is
// their established import site.
export {
  documentContentTypeFor,
  routeAttachmentFiles,
  type AttachmentRouting,
  type AttachmentRoutingCapabilities,
}
