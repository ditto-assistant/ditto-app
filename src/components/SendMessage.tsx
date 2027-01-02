import { guardSharedButtonPlace, removesListItem } from "@/lib/doubleClick"
import { isComposingKey } from "@/lib/isComposingKey"
import { latestQueryData, queryData } from "@/lib/queryData"
import { scopeSurfaceDraft } from "@/lib/surfaceDraftSession"
import { armComposerTapGuard } from "@/lib/iosComposerTapGuard"
import { chatQueueOptions } from "@/lib/chatQueueOptions"
import { useChatQueueSnapshot } from "@/lib/chatQueueSnapshot"
import { registerComposerLiveEntry } from "@/lib/liveDockObstacles"
import {
  buildDictationWrapUpSteps,
  computeWrapUpStepIntervalMs,
} from "@/lib/dictation/wrapUpReveal"
import { readTrajectoryControl } from "@/lib/trajectoryControl"
import {
  AgentSkillsSchema,
  agentSkillsUrl,
  availableSkills,
} from "@/api/agentSkills"
import {
  confirmOwnThread,
  isSharedOwnerPending,
  waitForSharedOwner,
} from "@/api/agentShares"
import { sharedAgentNoteWasShown } from "@/lib/sharedAgentNote"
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
  activeGraphCanChat,
  chatableActiveGraphTarget,
  chatableActiveGraphTargetMatches,
  useActiveGraphKgID,
  useActiveGraphState,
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
  FileText,
  KeyRound,
  Layers,
  Loader2,
  Mic,
  Paperclip,
  Pencil,
  Reply,
  Sparkles,
  Square,
  X,
} from "@/components/shell/AppIcons"
import {
  isInvalidReplyTargetError,
  type MessageReplyRef,
  replyDraftKey,
  replyDraftToRef,
  replyDraftToResolved,
  type ResolvedMessageReply,
  unavailableReplyDraft,
} from "@/lib/messageReply"
import {
  type ComponentProps,
  createEffect,
  createMemo,
  createRenderEffect,
  createSignal,
  createUniqueId,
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
  countRepeatedNames,
  moveFocusAfterAttachmentRemoval,
} from "@/lib/attachmentRemoval"
import {
  composerModeFor,
  draftStateFor,
  removeAttachment,
  sendControlFor,
  turnStateFor,
} from "@/lib/chat/composerMachines"
import {
  type ComposerTextElement,
  createComposerField,
  isComposerTextElement,
} from "@/lib/chat/composerField"
import { createComposerScrollFollow } from "@/lib/chat/composerScrollFollow"
import {
  canDrawSuggestionAfter,
  hasBlockMarkdownSyntax,
} from "@/lib/chat/tiptap/composerRichText"
import {
  detectComposerMentionTrigger,
  mentionMatchesQuery,
  mentionMatchScore,
  mergeMentionableDittoAgents,
  reconcileDismissedMentionAtPos,
} from "@/lib/chat/mentionSearch"
import { dittoCodeAgentIds } from "@/components/shell/dittoCodeFilter"
import { AccountTransitionPendingError } from "@/lib/principalGate"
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
  FLAG_AGENT_MENTIONS,
  FLAG_CHAIN_GAMMA_CREDITS,
  FLAG_CHAT_PLACEMENT,
  FLAG_CODE_TASK_FOLLOWUPS,
  FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD,
  FLAG_COMPOSER_RICH_EDITOR_PROP_SYNC,
  FLAG_COMPOSER_SCROLL_FOLLOW,
  FLAG_COMPOSER_SINGLE_SEND_GUARD,
  FLAG_DOCX_ARTIFACTS,
  FLAG_FOLD_THREADS,
  FLAG_SOVEREIGN_MEMORY,
  FLAG_SPACE_MENTIONS,
  FLAG_YOUTUBE_GRACEFUL_FALLBACK,
} from "@/api/features"
import { type ConversationSurfaceContext } from "@/api/sessions"
import {
  CHAT_COMMAND_CAPABILITY,
  CHAT_DRAFT_EMOTE_CAPABILITY,
  CHAT_PROGRESS_CAPABILITY,
  chatSocketCapabilities,
  type ChatSocketClient,
  type ChatSocketEvent,
  chatSocketRoutesAvailable,
  isCommandInProgress,
  isDefinitiveCommandRejection,
  isTurnAlreadyOver,
  isUnknownCommandOutcome,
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
  type MessageMention,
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
import { ReplyPreview } from "./chat-message/ReplyPreview"
import { useHistoryImportChat } from "./chat-message/historyImportChat"
import {
  detectHistoryFile,
  historyImportIntent,
  isHistoryFileCandidate,
  isHistoryPaste,
  isSkillFile,
  mentionsSkillImport,
} from "@/lib/chatHistoryIntent"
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
import { InlineVoiceRecorder } from "@/components/lazyVoiceRecorder"
import { ComposerEditor } from "@/components/composer/ComposerEditor"
import { ArtifactMentionPreview } from "@/components/ArtifactMentionPreview"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
// Its lazy chunk would load this after the app stylesheet.
import "@/components/model-preferences/ModelCard.css"
import DictationRecoveryNotice from "@/components/DictationRecoveryNotice"
import { ProviderKeyRecoveryDialog } from "@/components/ProviderKeyRecoveryDialog"
import { lazy } from "solid-js"
import { isCryptoPurchaseSurface } from "@/lib/platform"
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
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { useChatSocket } from "@/contexts/ChatSocketContext"
import {
  type ComposeSubmitReceipt,
  type MessageEditDraft,
  useComposeContext,
} from "@/contexts/ComposeContext"
import { msg, T, useT, Var } from "@/i18n"
import { useLiveMode } from "@/contexts/LiveModeContext"
import { liveDockObstacleRef } from "@/lib/liveDockObstacles"
import { LiveModeButton, useLiveDockView } from "@/components/live/LiveModeDock"
import { DEFAULT_PREFERENCES } from "@/constants"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { useAuth } from "@/hooks/useAuth"
import { useAudioInputAvailability } from "@/hooks/useAudioInputAvailability"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { refreshSessionsKeepingDirectoryPages } from "@/hooks/useChatAgentDirectory"
import { DeletedChatNotice } from "@/components/chat/DeletedChatNotice"
import {
  deletedChat,
  deletedChatFromError,
  forgetDeletedChat,
  markChatDeleted,
} from "@/lib/deletedChats"
import { useDraftEmote } from "@/hooks/useDraftEmote"
import { useFusionModels } from "@/hooks/useFusionModels"
import { useFeature } from "@/hooks/useFeatures"
import { storedPaperLook } from "@/components/shell/storedPaperLook"
import { pixelLookFor, storedPixelLook } from "@/components/shell/PixelAvatar"
import { applyChatEmoteEvent } from "@/lib/chatEmote"
import {
  applyChatProgressEvent,
  beginChatProgressTurn,
  clearChatProgress,
  pauseChatProgressForContent,
} from "@/lib/chatProgress"
import { pendingPixelStage } from "@/lib/pixelStage"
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
} from "@/hooks/useHomeScreen"
import { requestAgentTasksContextual } from "@/hooks/useAgentTaskNavigation"
import {
  clearPendingAgentThread,
  newThreadDraftAgentID,
  type PendingAgentThread,
  pendingAgentThread,
} from "@/hooks/usePendingAgentThread"
import {
  type ChatAgent,
  createChatAgentThread,
  ensureSpaceMain,
} from "@/api/chatAgents"
import {
  CONVERSATION_START_HOME,
  type ConversationStart,
} from "@/lib/conversationStart"
import {
  AUTO_LEVEL_NAMES,
  AUTO_LEVELS,
  type AutoLevel,
  autoLevelOf,
  autoModelId,
  DEFAULT_AUTO_LEVEL,
  isAutoModel,
} from "@/lib/autoModel"
import { openProviderKeys } from "@/lib/providerKeys"
import { createHomePlacementPrefetch } from "@/lib/homePlacementPrefetch"
import {
  mainAgentDisplayName,
  mainAgentVisibleName,
} from "@/lib/mainAgentIdentity"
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
import { SiDittoRouter } from "@/lib/brand-icons"
import { useAgentModel, useSaveAgentModel } from "@/hooks/useAgentModel"
import { useModelPreferences } from "@/hooks/useModelPreferences"
import { useReadAloud } from "@/hooks/useReadAloud"
import { useUser } from "@/hooks/useUser"
import {
  agentArtifactKeys,
  useAgentMentionArtifacts,
} from "@/hooks/useAgentArtifacts"
import { track } from "@/lib/analytics"
import { agentDisplayLabels } from "@/lib/agentDisplayLabels"
import { ANDROID_EXPLICIT_CONTENT_BLOCKED_TOAST } from "@/lib/androidModeration"
import { isArtifactAssistantStreamActive } from "@/lib/artifactAssistantStream"
import {
  activeThreadChatTopicForGraph,
  chatQueueKey,
  type ChatQueueState,
  eventGraphID,
  isTerminalQueueMessage,
  MAIN_SESSION_ID,
  planQueueMessage,
  promptStatusComposerIntent,
  promptStatusThreadWaiting,
  STOPPED_REPLY_MESSAGE,
  streamSessionIDForEvent,
} from "@/lib/chatSocketBridge"
import {
  clearTurnStopRequested,
  markTurnStopRequested,
} from "@/lib/stopRequestedTurns"
import {
  awaitOptimisticAgentCreation,
  isOptimisticAgentId,
} from "@/lib/optimisticAgentCreation"
import {
  cancelChatQueueMessage,
  type ChatQueueSocketAck,
  enqueueChatQueueMessage,
} from "@/lib/chatQueueTransport"
import { parseDittoLink } from "@/lib/ditto-links"
import { effectivePlanTier } from "@/lib/effective-plan-tier"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { ignoreHeldKey } from "@/lib/ignoreHeldKey"
import { handleLineBoundaryKeyDown } from "@/lib/lineBoundaryKeys"
import { mcpServerMentionOptions } from "@/lib/mcpServerMentionOption"
import { xLocalChatAccounts } from "@/desktop/xLocalChatAccounts"
import { localXMentionOptions } from "@/lib/localXMentionOption"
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
  type AsideAttachments,
  type ComposerSubmitOptions,
  createAsideQueue,
  restoreAsideList,
  restoreAsideText,
  runAside,
} from "@/lib/composerAside"
import {
  isConnectionError,
  notifyError,
  onErrorFeedbackRequest,
} from "@/lib/errors"
import { isMessageGone } from "@/lib/goneMessage"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"
import { onRetryReplyRequest } from "@/lib/retryReply"
import { activeBotFor, distinctBotLabel } from "@/components/shell/activeBot"
import { registerGenUIAnswer } from "@/lib/genUIAnswers"
import {
  type GenUIProvenance,
  recordGenUIProvenance,
} from "@/lib/genUIProvenance"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import {
  useInlineCompletion,
  usePromptAutocomplete,
} from "@/hooks/usePromptAutocompletePreference"
import {
  activeGraphIsStudent,
  ensureStudentPrivateThread,
  findStudentPrivateSessionForAgent,
  isStudentSharedThreadId,
  pickStudentTargetAgent,
} from "@/lib/studentPrivateThread"
import { usePromptSuggestions } from "@/hooks/usePromptSuggestions"
import {
  PROMPT_SUGGESTION_ACTIONS_SELECTOR,
  PromptSuggestionGhost,
} from "@/components/composer/PromptSuggestionGhost"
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
import {
  activeCodeThreadId,
  codeThreadJobId,
  rememberCodeThread,
} from "@/lib/codeThreads"
import { probeCodeThreadActivity } from "@/lib/codeThreadActivity"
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
import { type A2UIClientAction } from "@/components/chat-message/genUIProtocol"
import { hasActiveModalRoot } from "@/lib/modal-accessibility"
import {
  keyboardShortcut,
  registerableKeyboardShortcut,
  shortcutAriaKeyShortcuts,
} from "@/lib/keyboardShortcuts"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { reasoningLevelsForModel } from "@/lib/model-reasoning"
import { cn, isDocxFile, validateFileSizeCallback } from "@/lib/utils"
import { AttachmentUploadStatus } from "@/components/composer/AttachmentUploadStatus"
import { ComposerAttachMenu } from "@/components/composer/ComposerAttachMenu"
import {
  captureComposerMorph,
  composerAgentActionColors,
  type ComposerFontMetrics,
  estimateCompactInlineSlotWidth,
  measureComposerTextWidth,
  playComposerMorph,
  readComposerFontMetrics,
  resolveComposerExpanded,
} from "@/components/composer/composerShape"
import {
  type AttachmentRouting,
  type AttachmentRoutingCapabilities,
  documentContentTypeFor,
  isAttachableText,
  needsDocxValidation,
  routeAttachmentFiles,
  supportedDocumentFormats,
  validateDocxDocuments,
  withJSONType,
} from "@/lib/attachmentRouting"
import { fileNamesForNotice } from "@/lib/attachmentNames"
import { clipboardFiles, textBesideFiles } from "@/lib/clipboardFiles"
import { getModelIcon } from "@/lib/vendor-utils"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import {
  type MentionPrefetchScope,
  prefetchScopedMentionSources,
  scheduleMentionSourcesPrefetch,
} from "@/lib/prefetchMentionSources"
import { isTEEModel } from "@/lib/tee"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { createQueryProjection } from "@/lib/createQueryProjection"
import {
  type MentionOption,
  RepoMentionPopover,
} from "@/components/RepoMentionPopover"
import { useAgentTools } from "@/hooks/useAgentTools"
import { useThreadToolPolicy } from "@/hooks/useThreadToolPolicy"
import { useArtifactOwnerAgents, useChatAgents } from "@/hooks/useChatAgents"
import { useCachedAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useMentionFileTerm } from "@/hooks/useMentionFileTerm"
import { useMentionableParticipants } from "@/hooks/useMentionableParticipants"
import {
  buildSpaceMentionOptions,
  rehydrateSpaceMentions,
  removeSpaceMentionFromText,
  resolveSpaceScopeChipInfo,
} from "@/lib/spaceMentions"
import { useComposioApps } from "@/hooks/useComposioApps"
import { useRecipesList } from "@/hooks/useRecipes"
import { useGitHubRepos, useGitHubStatus } from "@/hooks/useGitHub"
import { useGoogleStatus } from "@/hooks/useGoogleApps"
import {
  googleProductMentionOptions,
  isGoogleMentionSlug,
} from "@/lib/googleProductMentions"
import { useMCPServersList } from "@/hooks/useMCPServers"
import { useNativeApps } from "@/hooks/useNativeApps"
import type { MCPServer } from "@/api/mcpServers"
import {
  activeComposerContextMentions,
  activeContextMentions,
  addComposerMention,
  agentMentionToken,
  appMentionToken,
  artifactMentionToken,
  type ComposerContextMention,
  composerMentionDisplayToken,
  extractStructuredMentions,
  fuzzyFileScore,
  githubRepoMentionToken,
  legacyMainAgentMentions,
  rehydrateDisplayMentions,
  removeComposerMentionBeforeCaret,
  serializeComposerMentions,
  userMentionToken,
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
  hasErrorStatus,
  isGeneratedOutputModerationBlock,
  isModerationBlockedError,
  isProviderKeyUndecryptableError,
  isTerminalPollError,
  isUsageAccessError,
} from "@/types/errors"
import type { Model, Vendor } from "@/types/llm"
import type { ReasoningEffort } from "@/api/userPreferences"

/**
 * True when a send targets the Main thread: the bare "main" alias or the
 * Space-scoped `main:<kgID>` id the sidebar's materialized Main row carries.
 * The chat-only (student) gate must catch both spellings.
 */
export function isMainThreadTarget(
  threadId: string | null | undefined,
  kgID: string | null | undefined
): boolean {
  if (!threadId) return false
  if (threadId === MAIN_SESSION_ID) return true
  return !!kgID && threadId === `main:${kgID}`
}

/**
 * Waits for an in-flight shared-agent registry load on personal non-main
 * threads, then confirms the caller's scope/account is still active.
 * Returns false if the scope or account changed while waiting.
 */
export async function awaitSharedRegistryForPersonalThread(
  kgID: string,
  threadId: string | null | undefined,
  stillCurrent: () => boolean
): Promise<boolean> {
  if (!kgID && threadId && isSharedOwnerPending(threadId)) {
    await waitForSharedOwner(threadId)
    return stillCurrent()
  }
  return true
}

declare global {
  interface Window {
    __dittoDesktopInitialComposerAutofocusDone?: boolean
    __dittoInitialComposerFocusRequest?: {
      surface: ReturnType<typeof mainSurface>
      threadId: string | null
      kgID: string | undefined
      expiresAt: number | null
      focusedTextarea?: ComposerTextElement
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
/** The recorder's code could not load: say so, and give the composer back. */
function VoiceRecorderUnavailable(props: {
  onRetry: () => void
  onCancel: () => void
}) {
  const t = useT()
  return (
    <p class="flex min-h-11 items-center gap-3 px-3 text-sm" role="status">
      {t(msg("Couldn't load this."))}
      <button type="button" class="min-h-11" onClick={() => props.onRetry()}>
        {t(msg("Retry"))}
      </button>
      <button type="button" class="min-h-11" onClick={() => props.onCancel()}>
        {t(msg("Cancel"))}
      </button>
    </p>
  )
}

const CodeComposerHarness = lazy(
  () => import("@/components/code/CodeComposerHarness"),
  { export: "CodeComposerHarness" }
)
const CodeComposerWorkspace = lazy(
  () => import("@/components/code/CodeComposerWorkspace"),
  { export: "CodeComposerWorkspace" }
)
const ModelSwitchModal = lazy(
  () => import("@/components/modals/ModelSwitchModal"),
  { export: "ModelSwitchModal" }
)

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
  voiceAgent = false,
  omitLegacyToolStream = false,
  mentions: MessageMention[] = [],
  replyTo?: MessageReplyRef
) => ({
  input,
  // Explicitly persist the active workspace, including the empty Personal Main
  // sentinel. Omitting main lets a reused queue shell inherit a stale company
  // graph when the background worker reconstructs the prompt.
  kgID,
  requestContext: getPromptRequestContext(),
  ...(skipMemories ? { skipMemories: true } : {}),
  ...(omitLegacyToolStream ? { omitLegacyToolStream: true } : {}),
  ...(memorySourceProviders.length > 0 ? { memorySourceProviders } : {}),
  ...(contextMentions.length > 0 ? { contextMentions } : {}),
  ...(mentions.length > 0 ? { mentions } : {}),
  ...(a2uiAction ? { a2uiAction } : {}),
  ...(surfaceContext ? { surfaceContext } : {}),
  ...(replyTo ? { replyTo } : {}),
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
    cause: unknown,
    /** The original was already deleted, in another tab or on another device. */
    readonly originalGone: boolean
  ) {
    super("The original message could not be replaced", { cause })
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
// The composer's own layout boxes. A press whose target is one of these hit
// the blank space between its contents, not a control or text.
const COMPOSER_BLANK_SELECTOR = [
  ".composer-form-body",
  ".composer-message-box-row",
  ".composer-context-deck",
  ".composer-context-panel",
  ".composer-action-row",
  ".composer-plus-slot",
  ".composer-send-slot",
].join(", ")
function formatMarkdownPasteFilename(date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `pasted-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}.md`
}

function nextTextareaValueLength(
  currentValue: string,
  pastedText: string,
  target: EventTarget | null
): number {
  if (!isComposerTextElement(target)) {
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

/** Max time to wait for the server to ack an enqueue before treating it failed. */
const ENQUEUE_ACK_TIMEOUT_MS = 10_000
// Room above the composer card the phone model picker needs for its title
// and search: about 128px of sheet plus the 72px it keeps clear of the top bar.
const MIN_MOBILE_PICKER_ROOM_PX = 200

// Drops the click a touch tap sends after its pointerup, when the pointerup
// already acted and moved something new under the finger. Only a click at
// that tap's point counts, so a tap that sends no click cannot cost the next,
// unrelated one.
function swallowTapClick(
  tap: { clientX: number; clientY: number },
  windowMs = 400
): void {
  const stop = (event: MouseEvent) => {
    if (
      Math.abs(event.clientX - tap.clientX) > 10 ||
      Math.abs(event.clientY - tap.clientY) > 10
    )
      return
    event.preventDefault()
    event.stopPropagation()
    remove()
  }
  const remove = () =>
    document.removeEventListener("click", stop, { capture: true })
  document.addEventListener("click", stop, { capture: true })
  setTimeout(remove, windowMs)
}

// The resolved env(safe-area-inset-top), which CSS custom properties cannot
// resolve for script.
function readSafeAreaTopPx(): number {
  const probe = document.createElement("div")
  probe.setAttribute("data-safe-area-probe", "")
  probe.style.cssText =
    "position:fixed;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top, 0px)"
  document.body.append(probe)
  const inset = Number.parseFloat(getComputedStyle(probe).paddingTop) || 0
  probe.remove()
  return inset
}

const MEMORY_RECALL_STORAGE_KEY = "ditto-memory-recall"
const REASONING_LABELS = {
  minimal: msg("Lowest"),
  low: msg("Low"),
  medium: msg("Medium"),
  high: msg("High"),
  xhigh: msg("Extra high"),
}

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

/**
 * Threads a send created from a target it could not finish sending to. Module
 * level like the target itself, so a composer remount does not create another.
 */
const createdPendingThreads = new WeakMap<
  PendingAgentThread,
  {
    kgID: string
    thread: NonNullable<Awaited<ReturnType<typeof createChatAgentThread>>["ok"]>
  }
>()

// The newest restore a composer has seen, applied or not. Module level so a
// restore published while the composer was unmounted (a layout swap) still
// lands on remount, and one already seen never lands twice.
let seenAttachmentRestoreSeq = 0

/** Test hook: forget observed attachment restores between tests. */
export function resetComposerAttachmentModeForTests(): void {
  seenAttachmentRestoreSeq = temporaryChatAttachmentRestore().seq
}

export default function SendMessage(props: SendMessageProps) {
  const t = useT()
  const vaultEnabled = useFeature(FLAG_SOVEREIGN_MEMORY)
  const docxEnabled = useFeature(FLAG_DOCX_ARTIFACTS)
  const subtitlesEnabled = useFeature(FLAG_YOUTUBE_GRACEFUL_FALLBACK)
  const subtitleAccept = () =>
    subtitlesEnabled()
      ? ",.srt,.vtt,application/x-subrip,text/srt,text/vtt"
      : ""
  const chatPlacementEnabled = useFeature(FLAG_CHAT_PLACEMENT)
  const foldThreadsEnabled = useFeature(FLAG_FOLD_THREADS)
  const agentMentionsEnabled = useFeature(FLAG_AGENT_MENTIONS)
  const spaceMentionsEnabled = useFeature(FLAG_SPACE_MENTIONS)
  const composerScrollFollowEnabled = useFeature(FLAG_COMPOSER_SCROLL_FOLLOW)
  const composerRichEditorPropSyncEnabled = useFeature(
    FLAG_COMPOSER_RICH_EDITOR_PROP_SYNC
  )
  const finishedStreamDraftGuardEnabled = useFeature(
    FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD
  )
  const singleSendGuardEnabled = useFeature(FLAG_COMPOSER_SINGLE_SEND_GUARD)
  useTaskCards()
  const queryClient = useQueryClient()
  const activeGraph = useActiveGraphState()
  const cachedAccessibleSpaces = useCachedAccessibleKnowledgeGraphs()
  const resolvedActiveKgID = useActiveGraphKgID()
  const archivedLookup = useActiveArchivedSpaceLookup()
  const activeKgID = () => activeGraph().kgID
  // Undefined while the Space isn't known yet.
  const knownKgID = () => (activeGraph().ready ? activeGraph().kgID : undefined)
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
    if (!activeGraphCanChat(graph)) return t(msg("Read-only workspace"))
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
  const [isRecallMenuOpen, setIsRecallMenuOpen] = createSignal(false)
  const [isContextFocused, setIsContextFocused] = createSignal(false)
  const usageLimitHeadingId = createUniqueId()
  let contextDeckRef: HTMLDivElement | undefined
  let usageLimitCardRef: HTMLDivElement | undefined
  let usageLimitDismissRef: HTMLButtonElement | undefined
  let pendingFocusComposerAfterUsageDismiss = false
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
    () => {
      if (!connections.isSuccess) return null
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
      return next !== preference ? next : null
    },
    (next) => {
      if (next) setChatAppRecallPreference(next)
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
        <Show
          when={chatApps().length > 0}
          fallback={
            <DropdownMenuItem class="min-h-11" disabled>
              <T>No chats connected</T>
            </DropdownMenuItem>
          }
        >
          {/* "custom" (some chats picked below) leaves both modes unchecked;
              the per-chat checkboxes show that selection. */}
          <DropdownMenuRadioGroup
            value={chatAppRecall().mode}
            onChange={(mode) => {
              if (mode === "all" || mode === "none") {
                setChatAppRecallPreference({ mode, providers: [] })
              }
            }}
          >
            <DropdownMenuRadioItem class="min-h-11" value="all" closeOnSelect>
              <T>Use all connected chats</T>
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem class="min-h-11" value="none" closeOnSelect>
              <T>Don't use chats elsewhere</T>
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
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
      setModelSwitchReturnFocusTo(returnFocusTo)
      setIsModelSwitchOpen(true)
    })
  }
  const closeModelSwitch = () => {
    // The chip that opens the phone picker is disabled once the composer
    // collapses, so focus would fall to the body. Hand it back to the draft
    // instead. Any other opener (the switch-model hotkey) keeps its target.
    const opener = modelSwitchReturnFocusTo()
    const target =
      isMobileModelPickerOpen() &&
      opener === modelContextTriggerRef &&
      textAreaRef?.isConnected
        ? textAreaRef
        : opener
    updateModelDrawerLayout(() => {
      if (target === modelContextTriggerRef || target === textAreaRef)
        setIsContextFocused(true)
      if (isMobileModelPickerOpen()) target?.focus({ preventScroll: true })
      setIsModelSwitchOpen(false)
    })
    requestAnimationFrame(() => {
      // Reopened before this frame: the new opener owns focus now.
      if (isModelSwitchOpen()) return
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
  const [dictationBaseText, setDictationBaseText] = createSignal("")
  // A recording an earlier visit left on this device, re-opened by the
  // recovery notice instead of the microphone.
  const [recoverRecordingId, setRecoverRecordingId] = createSignal<
    string | undefined
  >(undefined)
  const [dictationScope, setDictationScope] = createSignal<string | null>(null)
  const [audioScope, setAudioScope] = createSignal<string | null>(null)
  const recordingScope = () =>
    voiceRecordingIntent() === "audio" ? audioScope() : dictationScope()
  const isLiveDictating = () =>
    isVoiceRecording() && voiceRecordingIntent() === "dictation"
  // Live dictation that writes into the composer as it goes. A recovered
  // recording does not: it appends its transcript when done, so edits made
  // while it transcribes are kept.
  const isLiveComposing = () => isLiveDictating() && !recoverRecordingId()
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textAreaRef!: ComposerTextElement
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let modelContextTriggerRef!: HTMLButtonElement
  const toggleModelDrawer = (): void => {
    if (isMobileModelPickerOpen()) {
      closeModelSwitch()
      return
    }
    // On a phone or tablet the model is one tap away: the chip opens the
    // picker itself, which carries Auto and the in-use model's reasoning
    // effort. The reasoning drawer stays a desktop shortcut.
    if (!isDesktopViewport()) {
      openComposerModelSwitch()
      return
    }
    updateModelDrawerLayout(() => {
      const opening = !isContextMenuOpen()
      if (opening) setIsRecallMenuOpen(false)
      setIsContextMenuOpen(opening)
    })
  }
  // Arrow navigation moves focus only. Enter and Space commit a choice.
  const navigateModelDrawer = (event: KeyboardEvent) => {
    if (
      event.defaultPrevented ||
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      isComposingKey(event) ||
      !isDesktopViewport()
    )
      return
    const { key } = event
    const fromChip = event.currentTarget === modelContextTriggerRef
    const forward = key === "ArrowDown" || key === "ArrowRight"
    const backward = key === "ArrowUp" || key === "ArrowLeft"
    if (fromChip) {
      if (key !== "ArrowDown" && key !== "ArrowUp") return
      if (!isContextMenuOpen()) toggleModelDrawer()
    } else if (!forward && !backward && key !== "Home" && key !== "End") return
    const items = Array.from(
      composerBodyRef?.querySelectorAll<HTMLButtonElement>(
        '.composer-model-drawer-panel[data-active="true"] button:not(:disabled)'
      ) ?? []
    )
    if (!items.length) return
    const index = items.findIndex((item) => item === event.target)
    if (!fromChip && index < 0) return
    event.preventDefault()
    event.stopPropagation()
    if (key === "Home" || (fromChip && forward)) items[0]?.focus()
    else if (key === "End" || fromChip) items.at(-1)?.focus()
    else
      items[(index + (forward ? 1 : -1) + items.length) % items.length]?.focus()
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
  let activeSubmitEntryCount = 0
  let guardedSubmitEntryCount = 0
  const [submitLocked, setSubmitLocked] = createSignal(false)
  const [submitActive, setSubmitActive] = createSignal(false)
  // Mirrors handleSubmit's latch so the Send button stays disabled exactly
  // while a submission would be blocked, including across flag transitions:
  // a guarded submission blocks regardless of the flag, and an unguarded one
  // blocks once the flag turns on.
  const sendLatchBlocks = () =>
    submitLocked() || (singleSendGuardEnabled() && submitActive())
  let unconfirmedResendKey: {
    scope: string
    revision: ComposerRevision
    clientMessageID: string
    disposeWatch?: () => void
  } | null = null
  let submitCancelled = false
  let pendingGenUIAction: A2UIClientAction | undefined
  let pendingGenUIMeta: GenUIProvenance | undefined
  const restoreComposerData = (data: RollbackData | null): boolean => {
    if (!data) return false
    setMessage(data.messageText)
    setImages(data.images)
    setDocuments(data.documents)
    setAudios(data.audios)
    setReplyingTo(data.replyTo ?? null)
    return true
  }

  // Temporary Chats borrow the composer's DOM, not the chat draft behind it.
  // Routing reads and writes at this boundary keeps a temporary draft out of
  // the per-agent draft store while preserving the ordinary chat draft
  // verbatim.
  const composerSurfaces = useSurfaceCoordinator()
  const historyChat = useHistoryImportChat()
  const historyScope = () => historyChat?.scope() ?? null
  const historyBlocked = () =>
    t(msg("Open a private Main chat in your Personal Space to import history."))
  const separateHistory = () =>
    t(msg("Import history and skills in separate messages."))
  const incompleteHistory = () =>
    t(
      msg(
        "The export looks incomplete. Choose the original file or paste the complete JSON."
      )
    )
  const historyBusy = () =>
    t(
      msg(
        "Finish or dismiss your current import before choosing another export."
      )
    )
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
  // Submission is a DOM event boundary. Capture the value the user can see at
  // that boundary instead of trusting a draft signal that may still reflect a
  // prior graph while Solid finishes a graph/new-chat transition. When the
  // single-send guard is enabled and a clear was held behind an open IME
  // composition (Gboard), do not treat the stale DOM text as an unsent draft.
  const currentComposerMessage = () => {
    if (
      (singleSendGuardEnabled() || guardedSubmitEntryCount > 0) &&
      composerField.hasHeldClear()
    ) {
      return ""
    }
    return textAreaRef?.isConnected ? textAreaRef.value : composerText()
  }
  const composerScrollFollow = createComposerScrollFollow({
    onScrollTopWritten: (scrollTop) => setComposerScrollTop(scrollTop),
  })
  createEffect(composerScrollFollowEnabled, (enabled) => {
    if (!enabled) composerScrollFollow.reset()
  })
  onCleanup(() => composerScrollFollow.reset())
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
    field: ComposerTextElement | undefined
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
    ComposerTextElement | undefined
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
      // An agent with its own model runs on that model, not on Fusion.
      !agentModel.ownModel() &&
      storedFusion.enabled(),
  }
  const { enterKeyBehavior } = useEnterKeyBehavior()
  const {
    activeThreadId,
    setActiveThreadId,
    registerThreadMetadata,
    applyThreadTitle,
    sessions: threadSessions,
    sidebarAgents,
    isPending: threadsDirectoryPending,
  } = useThreads()
  // The chat whose agent answers here. A code task and a temporary chat have
  // no agent model, and an agent still being created has none yet.
  const agentModelTarget = createMemo(() => {
    const kgId = activeKgID()
    if (kgId === undefined || !activeGraph().ready) return null
    if (codeChromeActive() || temporaryComposerActive()) return null
    const threadId =
      pendingAgentThread()?.agentId ??
      activeThreadId() ??
      newThreadDraftAgentID() ??
      MAIN_SESSION_ID
    return isOptimisticAgentId(threadId) ? null : { threadId, kgId }
  })
  const agentModel = useAgentModel(agentModelTarget)
  // Reactive model name — keep as primitive for proper SolidJS reactivity.
  // An agent's own model is what its turns run on, whatever the account's is.
  const currentModelName = () => {
    if (preferences.isLoading || preferences.isError) return undefined
    return agentModel.ownModel() ?? preferences.preferences?.mainModel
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
    () =>
      [
        currentModelName(),
        currentModelQuery.isError,
        preferences.isPending,
        // This replaces the account's model, so an agent's own failing to
        // load is no reason for it.
        !!agentModel.ownModel(),
      ] as const,
    ([modelName, isModelError, isPrefsPending, isAgentModel]) => {
      if (
        !modelName ||
        !isModelError ||
        isPrefsPending ||
        isAgentModel ||
        modelName === DEFAULT_PREFERENCES.mainModel ||
        // Auto is not a catalog model. A failure to load its details is the
        // base model's catalog failing, not a reason to take the user off Auto.
        isAutoModel(modelName) ||
        lastMissingModelFallback === modelName
      ) {
        return
      }
      lastMissingModelFallback = modelName
      untrack(() =>
        preferences.updatePreferences({
          mainModel: DEFAULT_PREFERENCES.mainModel,
          reasoningEffort: DEFAULT_PREFERENCES.reasoningEffort,
        })
      )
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
  const reasoningLabel = (effort: ReasoningEffort) =>
    t(msg("Reasoning: {{level}}"), {
      level: effort ? t(REASONING_LABELS[effort]) : t(msg("Auto")),
    })
  const updateReasoningEffort = (effort: ReasoningEffort) => {
    preferences.updatePreferences({ reasoningEffort: effort })
    toast.info(reasoningLabel(effort))
  }
  const saveAgentModel = useSaveAgentModel(agentModelTarget)
  // While the agent's model loads, currentModelName() is the account's.
  const isModelChoiceKnown = () =>
    !preferences.isLoading && !agentModel.isLoading()
  const savedAutoLevel = () =>
    isModelChoiceKnown() ? autoLevelOf(currentModelName()) : undefined
  // Fusion answers in place of the chosen model, Auto included.
  const currentAutoLevel = () =>
    fusion.enabled() ? undefined : savedAutoLevel()
  // Until it is known whose model this is, a pick could change the wrong one.
  const canChooseAuto = () =>
    activeGraph().ready &&
    activeGraph().canWrite &&
    isModelChoiceKnown() &&
    !preferences.isError &&
    !agentModel.isError()
  const chooseAuto = (level: AutoLevel) => {
    if (!canChooseAuto()) return
    if (currentAutoLevel() !== level) {
      track("settings", { action: "update", context: "model" })
      triggerHaptic(HapticPattern.Light)
      if (agentModel.ownModel()) {
        saveAgentModel(autoModelId(level)).catch((error: unknown) =>
          notifyError(error, t, {
            operation: t(msg("Couldn't change this agent's model")),
            where: "composer.auto",
          })
        )
      } else {
        if (fusion.enabled()) fusion.setEnabled(false)
        // Auto chooses how long to think, so no effort is left over.
        preferences.updatePreferences({
          mainModel: autoModelId(level),
          reasoningEffort: "",
        })
      }
    }
    closeModelDrawer()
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
  // Only what the server reports: a provider can also offer models without a TEE.
  const selectedModelIsTEE = createMemo(() => {
    const model = currentModelDetails()
    return !!model && isTEEModel(model)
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
    () =>
      [autoCapabilitiesUnknown(), currentModelQuery.errorUpdatedAt] as const,
    ([capabilitiesUnknown]) => {
      if (!capabilitiesUnknown) return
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
  const {
    isMobile,
    isTablet,
    isIOS,
    isAndroid,
    isMac,
    isPWA,
    isDesktopApp,
    safeAreaBottom,
  } = getPlatformInfo()
  const {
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
    finishRemoteStream,
    confirmRemoteStreamCompletion,
    invalidateConversation,
    settleUnstartedRemoteStream,
    refetch: refetchConversationHistory,
  } = useConversationHistory()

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
    captureDocumentAttachmentTarget,
    isValidatingDocuments,
    beginDocumentValidation,
    editingMessage,
    cancelMessageEdit,
    finishMessageEdit,
    keepsMessageEdit,
    replyingTo = () => null,
    setReplyingTo = () => {},
    clearMessageReply = () => {},
    setThreadWaiting,
    isThreadWaiting,
    isAnyThreadWaiting,
    isAnyThreadWaitingInAnyGraph,
    registerComposerSocketHandler,
    setDepartingPrompt,
  } = useComposeContext()
  const validatingDocuments = () =>
    !codeComposerActive() && isValidatingDocuments()
  // Attachment draft ownership (including Temporary mode) lives in ComposeProvider.
  // A temporary turn that could not upload hands its files back, in front of
  // anything attached since — only into the chat it came from.
  createEffect(temporaryChatAttachmentRestore, (restore) => {
    if (restore.seq <= seenAttachmentRestoreSeq) return
    seenAttachmentRestoreSeq = restore.seq
    if (!untrack(temporaryComposerActive)) return
    if (untrack(activeTemporaryChatID) !== restore.chatID) return
    setImages((current) => [...restore.attachments.images, ...current])
    setDocuments((current) => [...restore.attachments.documents, ...current])
    setAudios((current) => [...restore.attachments.audios, ...current])
  })
  const modal = useModal()
  const openUsageTab = () => {
    requestSettings("usage", { allowDuringSetup: true })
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
    agentID: activeThreadId() ?? newThreadDraftAgentID() ?? MAIN_SESSION_ID,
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
    untrack(() => {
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
  })
  // A cross-tab Firebase change can return to this account while an IME was
  // still open, without publishing an intervening user. Restore only actions
  // that finished and explicitly deferred their draft in that window.
  createEffect(
    () => {
      void authUser()
      void accountScopedStateVersion()
      const currentPrincipal = isCurrentPrincipal()
      const appliedScope = appliedAccountScope()
      const composing = promptComposing()
      const masked = accountTransitionMasked()
      const inputScope = transitionInputScope()
      const surfaceBelongs = composerSurfaceBelongsToActiveAccount()
      void deferredRestoreRevision()
      void actionDraftRecoveryRevision()
      const scope = activeComposerAccountScope()
      const ready =
        currentPrincipal &&
        !composing &&
        !masked &&
        inputScope.graphReady &&
        surfaceBelongs &&
        appliedScope === scope
      return {
        ready,
        identity: ready ? actionDraftIdentity() : "",
      }
    },
    ({ ready, identity }) => {
      if (!ready) return
      for (const [restore, record] of accountDraftRestores) {
        if (record.deferred && record.identity === identity) untrack(restore)
      }
      for (const snapshot of takeActionDraftRecoveries(identity)) {
        untrack(() => {
          setMessage(
            restoreAsideText(snapshot.draft, snapshot.placed, message())
          )
          setComposerMentions(
            restoreAsideList(snapshot.mentions, composerMentions())
          )
          setImages(restoreAsideList(snapshot.images, images()))
          setDocuments(restoreAsideList(snapshot.documents, documents()))
          setAudios(restoreAsideList(snapshot.audios, audios()))
          if (snapshot.replyTo && !replyingTo()) setReplyingTo(snapshot.replyTo)
        })
      }
    }
  )
  // Only assign ownership once the provider has applied that account and
  // its text has reached the field. Composition can postpone that write.
  const transitionInputScopeKey = createMemo(() =>
    JSON.stringify(transitionInputScope())
  )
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
        transitionInputScopeKey(),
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
      inputKey,
    ]) => {
      if (!element || !scope || scope !== activeScope || !surfaceReady) return
      if (masked && scope === transitionSourceScope) return
      if (masked && !inputScope.graphReady) return
      const pending = inputScope.uid
        ? takeTransitionInput(inputScope)
        : undefined
      const nextText = pending ?? text
      if (pending !== undefined) untrack(() => setComposerText(pending))
      const isScopeSwitch =
        (composerFieldAccountScope !== null &&
          composerFieldAccountScope !== scope) ||
        (composerFieldInputKey !== null && composerFieldInputKey !== inputKey)
      if (isScopeSwitch || nextText === "") {
        composerScrollFollow.reset()
      }
      const didChange = element.value !== nextText
      const scrollFollowActive = untrack(composerScrollFollowEnabled)
      if (scrollFollowActive && (didChange || isScopeSwitch)) {
        composerScrollFollow.preserveScrollAcrossWrite(element, () => {
          composerField.write(nextText, { replace: isScopeSwitch })
        })
      } else {
        composerField.write(nextText, { replace: isScopeSwitch })
      }
      if (
        scrollFollowActive &&
        didChange &&
        !composing &&
        element.value === nextText &&
        (untrack(isLiveDictating) || untrack(isDictationWrappingUp))
      ) {
        composerScrollFollow.onDictationText(element, {
          allowSilenceResume: untrack(isLiveDictating),
        })
      }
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
    return !!uid && graph.ready && activeGraphCanChat(graph)
  }
  const user = useUser()
  const [paymentError, setPaymentError] = createSignal(false)
  const [usageLimitCardDismissed, setUsageLimitCardDismissed] =
    createSignal(false)
  const gammaEnabled = useFeature(FLAG_CHAIN_GAMMA_CREDITS)
  const taoEnabled = () => gammaEnabled() && isCryptoPurchaseSurface()
  const walletFirst = () => {
    try {
      return (
        taoEnabled() &&
        !!authUser()?.uid &&
        sessionStorage.getItem("ditto:tao-login") === authUser()?.uid
      )
    } catch {
      return false
    }
  }
  const ChatVault = lazy(() => import("./sovereign/ChatVault"))
  const TaoCheckout = lazy(() => import("./TaoCheckout"))
  const [checkoutOwner, setCheckoutOwner] = createSignal<string>()
  const openCheckout = () => {
    setUsageLimitDialogOpen(false)
    setCheckoutOwner(authUser()?.uid)
  }
  const [usageLimitDialogOpen, setUsageLimitDialogOpen] = createSignal(false)
  const [providerKeyRecoveryDialogOpen, setProviderKeyRecoveryDialogOpen] =
    createSignal(false)
  const [paymentErrorDataUpdatedAt, setPaymentErrorDataUpdatedAt] =
    createSignal<number | null>(null)
  const { gate, isSimulator, scripted } = useSimulatorGate()
  const isNativeApp = isNativePlatform()
  const isCompactViewport = useMediaQuery("(max-width: 767px)")
  const isDesktopViewport = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const hasFinePointer = useMediaQuery("(pointer: fine)")
  const isMobileModelPickerOpen = () =>
    isModelSwitchOpen() && !isDesktopViewport()
  const [isMobileModelPickerMounted, setIsMobileModelPickerMounted] =
    createSignal(false)
  // Room between the top of the visible viewport and the composer card, read
  // while the picker is open. The picker grows up from the card, so a
  // multi-line draft or an attachment row must shorten it, not push it under
  // the top bar.
  const [composerPickerSpace, setComposerPickerSpace] = createSignal<
    number | undefined
  >()
  // Too little room for the picker's title and search, after the top
  // safe-area inset the CSS also keeps clear.
  const [isComposerPickerCramped, setIsComposerPickerCramped] =
    createSignal(false)
  let mobileModelPickerRef: HTMLDivElement | undefined
  createEffect(
    () => isMobileModelPickerOpen(),
    (open) => {
      if (!open) return
      // Measured against the visible viewport, so an open keyboard counts.
      // Read afresh on open so a keyboard transition or previous picker
      // cannot leave stale room.
      const updateViewport = () => {
        const body = composerBodyRef
        if (!body) return
        const space =
          body.getBoundingClientRect().top -
          (window.visualViewport?.offsetTop ?? 0)
        const cramped = space - readSafeAreaTopPx() < MIN_MOBILE_PICKER_ROOM_PX
        updateModelDrawerLayout(() => {
          setComposerPickerSpace(Math.max(0, Math.round(space)))
          setIsComposerPickerCramped(cramped)
        })
      }
      updateViewport()
      const resizeObserver =
        typeof ResizeObserver === "undefined"
          ? undefined
          : new ResizeObserver(updateViewport)
      if (composerBodyRef) resizeObserver?.observe(composerBodyRef)
      window.visualViewport?.addEventListener("resize", updateViewport)
      window.addEventListener("resize", updateViewport)
      return () => {
        resizeObserver?.disconnect()
        window.visualViewport?.removeEventListener("resize", updateViewport)
        window.removeEventListener("resize", updateViewport)
      }
    }
  )
  createEffect(
    () => isMobileModelPickerOpen(),
    (open) => {
      if (open) {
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
    () => {
      const pending = pendingAgentThread()
      if (
        !pending?.main ||
        pending.continueMain ||
        activeThreadId() ||
        !chatPlacementEnabled() ||
        foldThreadsEnabled() ||
        !aiDataConsentAccepted() ||
        temporaryComposerActive() ||
        codeComposerActive()
      ) {
        return null
      }
      return [pending.agentId, composerText(), activeKgID()] as const
    },
    (params) => {
      if (!params) return
      const [agentId, draft, kgID] = params
      const timer = setTimeout(
        () =>
          homePlacementPrefetch.warm({
            agentId,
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
    () =>
      [
        paymentError(),
        user.dataUpdatedAt,
        paymentErrorDataUpdatedAt(),
        userBalance(),
      ] as const,
    ([hasPaymentError, rawDataUpdatedAt, paymentErrorAt, balance]) => {
      if (!hasPaymentError) return

      const dataUpdatedAt = rawDataUpdatedAt ?? 0
      if (
        paymentErrorAt !== null &&
        dataUpdatedAt > paymentErrorAt &&
        (balance ?? 0) > 0
      ) {
        setPaymentError(false)
        setPaymentErrorDataUpdatedAt(null)
        setUsageLimitDialogOpen(false)
      }
    }
  )

  const showSalesPitch = createMemo(() => {
    if (selectedModelBYOKEnabled() || walletFirst()) return false
    return paymentError() || (userBalance() ?? 1_000_000_000) <= 0
  })
  const showUsageLimitCard = createMemo(
    () => showSalesPitch() && !usageLimitCardDismissed()
  )

  createEffect(
    () => showSalesPitch(),
    (visible) => {
      if (!visible) setUsageLimitCardDismissed(false)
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
    openProviderKeys(undefined, { allowDuringSetup: true })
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
    pendingFocusComposerAfterUsageDismiss = true
    setUsageLimitCardDismissed(true)
    track("usage_limit_action", { action: "dismiss" })
  }

  const pendingFocusTimeouts = new Set<number>()
  const pendingFocusFrames = new Set<number>()
  let initialFocusFrame: number | null = null
  let initialFocusObserver: MutationObserver | null = null
  let pendingMentionFocusFrame: number | null = null
  const [isTextareaFocused, setIsTextareaFocused] = createSignal(false)
  // Whether focus is in the field or on the suggestion's own Insert/Dismiss
  // buttons. A screen reader moving to those buttons blurs the field; treating
  // that as leaving the composer cleared the suggestion under the button.
  // Read once focus has settled: blur/focusin order and relatedTarget vary.
  const [promptFocusWithin, setPromptFocusWithin] = createSignal(false)
  const syncPromptFocus = () =>
    queueMicrotask(() => {
      const active = document.activeElement
      const within =
        !!active &&
        (active === textAreaRef ||
          !!active.closest?.(PROMPT_SUGGESTION_ACTIONS_SELECTOR))
      if (untrack(promptFocusWithin) !== within) setPromptFocusWithin(within)
    })
  // A focused node removed by a surface or account transition may not fire
  // blur; re-read focus whenever those change.
  createEffect(
    () =>
      [
        temporaryComposerActive(),
        codeChromeActive(),
        accountTransitionMasked(),
      ] as const,
    () => syncPromptFocus()
  )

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

  // Unified @ mention popover state. Reactive source observers stay lazy until
  // the user starts a mention (no Suspense subscriptions or background polling
  // during ordinary typing), while idle prefetching proactively warms the same
  // query cache entries in a non-blocking background pass.
  const [mentionActive, setMentionActive] = createSignal(false)
  const [skillPickerActive, setSkillPickerActive] = createSignal(false)
  const contextPickerActive = () => mentionActive() && !skillPickerActive()
  const [mentionQuery, setMentionQuery] = createSignal("")
  // Give the already scoped agent list one paint before waking the
  // connected-source observers. A typed query or slash command goes straight
  // to the full catalog, as does a workspace without local agents.
  const [catalogReady, setCatalogReady] = createSignal(false)
  const mentionCodeAgentIds = createMemo(() =>
    dittoCodeAgentIds(threadSessions())
  )
  const localFirst = createMemo(() =>
    Boolean(
      isDesktopApp &&
      contextPickerActive() &&
      !mentionQuery() &&
      agentMentionsEnabled() &&
      !codeChromeActive() &&
      !temporaryComposerActive() &&
      mergeMentionableDittoAgents(
        [],
        sidebarAgents?.() ?? [],
        activeKgID() ?? "",
        mentionCodeAgentIds()
      ).length > 0
    )
  )
  createEffect(contextPickerActive, (open) => {
    if (!open) {
      setCatalogReady(false)
      return
    }
    if (!localFirst()) {
      setCatalogReady(true)
      return
    }
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => setCatalogReady(true))
    })
    return () => cancelAnimationFrame(frame)
  })
  const showingLocalAgents = () => localFirst() && !catalogReady()
  const contextSourcesActive = () =>
    contextPickerActive() && !showingLocalAgents()
  const pickerSourcesActive = () => mentionActive() && !showingLocalAgents()
  const hasMentionTriggerToken = (text: string) => /(?:^|[^\w.-])@/.test(text)
  const agentMentionCatalogEnabled = createMemo(
    () =>
      agentMentionsEnabled() &&
      !codeChromeActive() &&
      !temporaryComposerActive() &&
      !showingLocalAgents() &&
      (contextPickerActive() || hasMentionTriggerToken(composerText()))
  )
  const mentionAgents = useChatAgents({
    enabled: agentMentionCatalogEnabled,
    dittoAgentsOnly: true,
  })
  const mentionPeople = useMentionableParticipants(agentMentionCatalogEnabled)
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
  const [mentionIndex, setMentionIndex] = createSignal(0)
  const [mentionStartPos, setMentionStartPos] = createSignal(0)
  const [dismissedMentionAtPos, setDismissedMentionAtPos] = createSignal<
    number | null
  >(null)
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
      setDismissedMentionAtPos(null)
    }
  )
  // An agent switch can focus the composer programmatically. Reading a
  // thread should not fetch its 200-file catalog, tool policy and tools.
  // Warm them on an editor press or typing. Opening the picker still reads directly.
  const currentMentionPrefetchScope = (
    editorPress = false
  ): MentionPrefetchScope | null => {
    const uid = authUser()?.uid
    const graph = activeGraph()
    if (!uid || !graph.ready || accountTransitionMasked()) return null
    if (!editorPress && activeThreadId() && !composerText()) return null
    const pendingAgent = pendingAgentThread()
    return {
      uid,
      kgID: graph.kgID,
      threadId: pendingAgent ? null : activeThreadId(),
      canWrite: graph.canWrite,
      includeWorkflows: !codeChromeActive() && !temporaryComposerActive(),
      includeFiles: !pendingAgent,
    }
  }
  let cancelPendingMentionPrefetch: (() => void) | undefined
  const cancelMentionPrefetch = () => {
    cancelPendingMentionPrefetch?.()
    cancelPendingMentionPrefetch = undefined
  }
  const scheduleComposerMentionPrefetch = (scope: MentionPrefetchScope) => {
    cancelMentionPrefetch()
    const cancel = scheduleMentionSourcesPrefetch(scope, queryClient)
    cancelPendingMentionPrefetch = cancel
    return () => {
      if (cancelPendingMentionPrefetch === cancel) {
        cancelPendingMentionPrefetch = undefined
      }
      cancel()
    }
  }
  onCleanup(cancelMentionPrefetch)
  const mentionPrefetchKey = createMemo(() => {
    const scope = currentMentionPrefetchScope()
    if (!scope) return null
    return JSON.stringify([accountScopedStateVersion(), scope])
  })
  createEffect(mentionPrefetchKey, (serialized) => {
    cancelMentionPrefetch()
    if (!serialized) return
    const [, scope] = JSON.parse(serialized) as [number, MentionPrefetchScope]
    return scheduleComposerMentionPrefetch(scope)
  })

  // The mention catalog is ONE narrow request, not the agent's whole corpus
  // paged to exhaustion. Bookmarks/memories are excluded server-side.
  const fileTerm = useMentionFileTerm(mentionQuery, contextSourcesActive)
  const mentionFiles = useAgentMentionArtifacts(
    () => activeThreadId() ?? MAIN_SESSION_ID,
    {
      enabled: () => contextSourcesActive() && !pendingAgentThread(),
      // The typed term goes to the server, so a file older than the newest
      // page is still findable. The client-side fuzzy rank still runs over
      // whatever comes back, which is what keeps typing responsive.
      query: fileTerm,
    }
  )
  // No paging effect: the mention catalog is a single bounded request now,
  // so there is nothing to drain.
  const workflowPickerActive = () =>
    pickerSourcesActive() && !codeChromeActive() && !temporaryComposerActive()
  const savedWorkflows = useRecipesList({ enabled: workflowPickerActive })
  const githubRepos = useGitHubRepos({ enabled: contextSourcesActive })
  const githubStatus = useGitHubStatus({ enabled: contextSourcesActive })
  const googleStatus = useGoogleStatus({ enabled: contextSourcesActive })
  const mcpServers = useMCPServersList(contextSourcesActive)
  const ownedApps = useNativeApps(contextSourcesActive)
  const composioApps = useComposioApps(() => ({
    enabled: contextSourcesActive(),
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
    () => pickerSourcesActive() && !!policyThreadId()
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
    () => pickerSourcesActive() && (activeAllowedTools()?.length ?? 0) > 0
  )
  const agentToolCatalogError = () =>
    !threadPolicyPending() &&
    (activeAllowedTools()?.length ?? 0) > 0 &&
    activeGraph().canWrite &&
    agentToolCatalog.isError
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
  const addressableMentionOptions = createMemo<MentionOption[]>(() => {
    if (
      !agentMentionsEnabled() ||
      codeChromeActive() ||
      temporaryComposerActive()
    ) {
      return []
    }
    void mentionAgents.dataUpdatedAt
    const currentAgentThreadId =
      pendingAgentThread()?.agentId ?? activeThreadId() ?? MAIN_SESSION_ID
    const primaryRows =
      mentionAgents.status === "success"
        ? (untrackedQueryData(mentionAgents)?.agents ?? [])
        : []
    const sidebarRows = sidebarAgents?.() ?? []
    const scopeKg = activeKgID() ?? ""
    const mergedRows = mergeMentionableDittoAgents(
      primaryRows,
      sidebarRows,
      scopeKg,
      mentionCodeAgentIds()
    )
    const hasCatalog =
      mentionAgents.status === "success" || mergedRows.length > 0
    const addressableAgents: MentionOption[] = !hasCatalog
      ? []
      : (() => {
          const hasMain = mergedRows.some(
            (a) => a.kind === "main" || a.id === MAIN_SESSION_ID
          )
          const list: ChatAgent[] = hasMain
            ? mergedRows
            : [
                {
                  id: MAIN_SESSION_ID,
                  name: "",
                  kind: "main",
                  mainThreadId: MAIN_SESSION_ID,
                  kgId: scopeKg,
                  status: "active",
                  pinned: false,
                  threadCount: 0,
                  lastActivityAt: null,
                  metadata: {},
                  connections: [],
                },
                ...mergedRows,
              ]
          const nameOf = (agent: ChatAgent) =>
            agent.kind === "main"
              ? mainAgentVisibleName(agent.name, t(msg("Ditto")))
              : agent.name.trim() || agent.id
          // Agents that share a name carry the sidebar's short code. A draft is
          // saved as text, so the code also keeps the picked one after a reload.
          const labels = agentDisplayLabels(list, nameOf)
          return list
            .map((agent) => ({
              agent,
              name: nameOf(agent),
              displayName: labels.get(agent.id) ?? nameOf(agent),
            }))
            .sort((a, b) => {
              const aCurrent =
                a.agent.id === currentAgentThreadId ||
                a.agent.mainThreadId === currentAgentThreadId
              const bCurrent =
                b.agent.id === currentAgentThreadId ||
                b.agent.mainThreadId === currentAgentThreadId
              if (aCurrent !== bCurrent) return aCurrent ? -1 : 1
              return a.displayName.localeCompare(b.displayName)
            })
            .map(({ agent, name, displayName }) => {
              const token = agentMentionToken(name, agent.id)
              const isCurrent =
                agent.id === currentAgentThreadId ||
                agent.mainThreadId === currentAgentThreadId
              return {
                key: `agent:${agent.id}`,
                kind: "agent" as const,
                label: displayName,
                displayLabel: displayName,
                detail:
                  agent.kind === "main"
                    ? t(msg("Your main agent"))
                    : t(msg("Ditto agent")),
                trailing: isCurrent ? t(msg("Current")) : undefined,
                token,
                agent,
                contextMention: {
                  type: "agent" as const,
                  id: agent.id,
                  token,
                },
              }
            })
        })()
    const addressablePeople: MentionOption[] = mentionPeople().map((person) => {
      const token = userMentionToken(person.handle, person.uid)
      return {
        key: `user:${person.uid}`,
        kind: "user" as const,
        label: person.displayName,
        displayLabel: person.handle.replace(/^@/, ""),
        detail: person.detail || t(msg("Workspace member")),
        token,
        contextMention: {
          type: "user" as const,
          id: person.uid,
          token,
        },
      }
    })
    return [...addressableAgents, ...addressablePeople]
  })
  /** Agents and people by the text that stands for them in the message box. */
  const displayMentionCandidates = createMemo(() => {
    const current = addressableMentionOptions().flatMap((item) =>
      item.contextMention
        ? [
            {
              displayToken: composerMentionDisplayToken(
                item.displayLabel ?? item.label
              ),
              mention: item.contextMention,
            },
          ]
        : []
    )
    return [...current, ...legacyMainAgentMentions(current)]
  })
  // Drafts are stored as plain text. Sending one finds its mentions again, so
  // show them as chips here too. Not while the menu is open: a name that is
  // still being typed may be the start of another.
  createEffect(
    () =>
      agentMentionCatalogEnabled() &&
      mentionAgents.status === "success" &&
      !mentionActive()
        ? rehydrateDisplayMentions(
            composerText(),
            displayMentionCandidates(),
            composerMentions()
          )
        : [],
    (found) => {
      if (found.length > 0)
        setComposerMentions((current) =>
          found.reduce((acc, added) => addComposerMention(acc, added), current)
        )
    }
  )
  const activeSpaceContext = createMemo(() => {
    const kgID = activeKgID() ?? ""
    const graphs = cachedAccessibleSpaces()
    const current = kgID
      ? graphs.find((g) => g.kgID === kgID)
      : graphs.find((g) => g.isMain)
    if (kgID && !current) {
      return {
        kgID,
        unresolved: true,
      }
    }
    return {
      kgID,
      mode: current?.mode,
      companyID: current?.companyID,
    }
  })
  const spaceMentionOptions = createMemo<MentionOption[]>(() => {
    if (
      !spaceMentionsEnabled() ||
      codeChromeActive() ||
      temporaryComposerActive()
    ) {
      return []
    }
    return buildSpaceMentionOptions(
      cachedAccessibleSpaces(),
      activeSpaceContext(),
      {
        currentLabel: t(msg("Current")),
        readOnlyLabel: t(msg("Read-only")),
        personalDetail: t(msg("Personal space")),
        companyDetail: t(msg("Company space")),
        sharedDetail: t(msg("Shared space")),
      }
    )
  })

  // `enabled: mentionActive` keeps this query in status:"pending" /
  // fetchStatus:"idle" until the user types "@" (isLoading FALSE, .data
  // undefined). This memo is eager and runs during the composer's setup on
  // every New Chat mount, so an isLoading-only guard let the idle-pending
  // `.data` read suspend the app-root <Suspense> and remount the shell. Guard
  // with isPending. (#1845)
  let retainedMentionScope = ""
  let retainedMentionItems: MentionOption[] = []
  const mentionItems = createMemo<MentionOption[]>(() => {
    const scope = `${accountScopedStateVersion()}\0${authUser()?.uid ?? ""}\0${activeGraph().kgID}\0${
      activeThreadId() ?? MAIN_SESSION_ID
    }`
    // Rebuild the catalog on server query changes, not every keystroke.
    // mentionFiltered reads the live query for immediate local ranking.
    void fileTerm()
    void mentionFiles.dataUpdatedAt
    if (!pickerSourcesActive()) {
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
    // settled `fileTerm()`, `agentId`, `uid`, `kg` and thread (the last
    // four via `scope` above); `githubRepos`'s key embeds `uid` only. Both
    // are tracked in this scope, so a term or an account/thread switch
    // re-runs the memo and re-reads the (possibly new) entry.
    const connectedCatalogApps =
      composioApps.status !== "success"
        ? []
        : (untrackedQueryData(composioApps)?.pages ?? [])
            .flatMap((page) => page.apps)
            .filter((app) => app.connectionStatus === "connected")
    const connectedApps = connectedCatalogApps
      .filter(
        (app) =>
          !isGoogleMentionSlug(app.slug) &&
          (app.slug.toLowerCase() !== "github" || !nativeGitHubConnected)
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
    // One row per Google product, whichever Google connection has it.
    const googleApps: MentionOption[] = googleProductMentionOptions(
      connectedCatalogApps,
      googleStatus.status === "success"
        ? (untrackedQueryData(googleStatus) ?? undefined)
        : undefined,
      t
    )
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
    // X connected in this Ditto Desktop (device-only session). The store is
    // empty unless x_local_connected_accounts is on (XLocalChatAccountsController).
    const localXApp = localXMentionOptions(
      xLocalChatAccounts(authUser()?.uid),
      t
    )
    const apps = mergeAppMentionOptions(
      nativeOwnedApps,
      [...githubApp, ...googleApps, ...localXApp],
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
    // Keep already shown files searchable while the next server term
    // resolves. Never borrow rows across users, spaces, or threads.
    const files: MentionOption[] = pendingAgentThread()
      ? []
      : mentionFiles.status === "pending" &&
          retainedMentionScope === scope &&
          fileTerm()
        ? retainedMentionItems.filter((item) => item.kind === "artifact")
        : mentionFiles.status !== "success"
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
    void savedWorkflows.dataUpdatedAt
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
      ...addressableMentionOptions(),
      ...spaceMentionOptions(),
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
    if (showingLocalAgents()) {
      return addressableMentionOptions()
        .filter((item) => item.kind === "agent")
        .slice(0, 4)
    }
    const q = mentionQuery().trim().toLowerCase()
    if (skillPickerActive()) {
      if (threadPolicyPending() || skillPolicyError()) return []
      const allowed = activeAllowedTools()
      const skillsAllowed = !allowed?.length || allowed.includes("get_skill")
      const view =
        skillsAllowed &&
        !skillCatalog.isFetching &&
        skillCatalog.status === "success"
          ? untrackedQueryData(skillCatalog)
          : undefined
      // Personal Main uses an empty request alias; the server returns its
      // concrete graph ID. Query keys already bind results to the account,
      // requested graph and owning target. Compare concrete IDs only.
      const requestedKg = activeKgID() ?? ""
      const skills: MentionOption[] =
        !view || (requestedKg && view.scope.kgId !== requestedKg)
          ? []
          : availableSkills(view)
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
                  kind: "skill",
                  label: `/${skill.name}`,
                  detail: skill.description,
                  token: `/${skill.name} `,
                })
              )
      const workflows = mentionItems().filter(
        (item) =>
          item.kind === "workflow" &&
          (!q ||
            item.label.toLowerCase().includes(q) ||
            item.detail.toLowerCase().includes(q))
      )
      return [...skills, ...workflows]
    }
    const maxPerGroup = q ? 6 : 4
    const kinds: MentionOption["kind"][] = [
      // Addressable agents and workspace people lead when @agent mentions are enabled.
      ...(agentMentionsEnabled() ? (["agent", "user"] as const) : []),
      ...(spaceMentionsEnabled() ? (["space"] as const) : []),
      // Connected apps come first, including when files or workflows also match.
      "app",
      "workflow",
      "artifact",
      "mcp_server",
      "repository",
    ]
    // Score each candidate once. Recomputing fuzzy matches inside the
    // sort comparator multiplies that work on every keystroke.
    const groups = new Map<
      MentionOption["kind"],
      { item: MentionOption; score: number }[]
    >()
    for (const item of mentionItems()) {
      let score = 0
      if (q && item.kind === "artifact") {
        score = fuzzyFileScore(q, `${item.label} ${item.detail}`)
        if (!Number.isFinite(score)) continue
      } else if (q) {
        if (!mentionMatchesQuery(item, q)) continue
        score = mentionMatchScore(item, q)
      }
      const group = groups.get(item.kind)
      if (group) group.push({ item, score })
      else groups.set(item.kind, [{ item, score }])
    }
    return kinds.flatMap((kind) => {
      const group = groups.get(kind) ?? []
      if (q) group.sort((a, b) => a.score - b.score)
      if (kind !== "app")
        return group.slice(0, maxPerGroup).map((entry) => entry.item)
      const matching = group.map((entry) => entry.item)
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

  createEffect(
    () => mentionFiltered().length,
    (count) => {
      setMentionIndex((index) => (count === 0 ? 0 : Math.min(index, count - 1)))
    }
  )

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

  const EMPTY_VISIBLE_MENTIONS: ComposerContextMention[] = []
  /** Mentions the composer shows as chips, including text-derived memory refs. */
  const visibleComposerMentions = (value: string) => {
    const committed = composerMentions()
    const hasMemoryCandidate =
      memoryReferencesEnabled() && value.includes("@memory:")
    if (committed.length === 0 && !hasMemoryCandidate) {
      return EMPTY_VISIBLE_MENTIONS
    }
    const active = activeComposerContextMentions(value, committed)
    const memories = hasMemoryCandidate ? memoryComposerMentions(value) : []
    if (active.length === 0 && memories.length === 0) {
      return EMPTY_VISIBLE_MENTIONS
    }
    return [...active, ...memories]
  }
  // The chips in the field right now. Read on every keystroke by the overlay,
  // the textarea's styling and prompt suggestions, so it is parsed once and
  // keeps a stable empty array reference when no mentions are present.
  const visibleMentions = createMemo(() =>
    visibleComposerMentions(composerText())
  )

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
        ? (msg.slice(start).match(/^\/[^\s/]*/)?.[0].length ?? 1)
        : mentionQuery().length + 1 // +1 for @
    const after = msg.slice(start + replacementLength)
    const insertedToken = item.contextMention
      ? composerMentionDisplayToken(item.displayLabel ?? item.label)
      : item.token
    let adjustedBefore = before
    let adjustedAfter = after
    if (item.contextMention?.type === "space") {
      const previousSpace = activeComposerContextMentions(
        msg,
        composerMentions()
      ).find(
        (m) =>
          m.mention.type === "space" &&
          m.displayToken &&
          m.displayToken !== insertedToken
      )
      if (previousSpace) {
        adjustedBefore = removeSpaceMentionFromText(
          adjustedBefore,
          previousSpace.displayToken
        )
        adjustedAfter = removeSpaceMentionFromText(
          adjustedAfter,
          previousSpace.displayToken
        )
      }
    }
    const trailingSpace =
      item.contextMention && !/^\s/.test(adjustedAfter) ? " " : ""
    const nextMessage =
      adjustedBefore + insertedToken + trailingSpace + adjustedAfter
    const caretPosition =
      adjustedBefore.length + insertedToken.length + trailingSpace.length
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
    setDismissedMentionAtPos(null)
    setMentionActive(false)
    setSkillPickerActive(false)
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
    setDismissedMentionAtPos(null)
    const caretPosition = textAreaRef?.selectionStart ?? composerText().length
    clearComposerFocusLease()
    setMentionStartPos(caretPosition)
    setMentionQuery("")
    setMentionIndex(0)
    setMentionOpenedFromMenu(true)
    setMentionActive(true)
    textAreaRef?.blur()
  }

  const closeMobileMentionMenu = (options?: { dismissCurrentAt?: boolean }) => {
    if (
      options?.dismissCurrentAt &&
      !mentionOpenedFromMenu() &&
      !skillPickerActive()
    ) {
      setDismissedMentionAtPos(mentionStartPos())
    }
    setMentionActive(false)
    setSkillPickerActive(false)
    setMentionQuery("")
    setMentionIndex(0)
    setMentionOpenedFromMenu(false)
  }

  // Typing closes the picker in the input handler, but sending, clearing or
  // swapping the draft changes the text without an input event. Close it
  // whenever the "@" or "/" that opened it is gone.
  createEffect(
    () =>
      mentionActive() &&
      !mentionOpenedFromMenu() &&
      !/[@/]/.test(composerText()[mentionStartPos()] ?? ""),
    (triggerGone) => {
      if (triggerGone) closeMobileMentionMenu()
    }
  )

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

  // The active thread == the active "agent" for queue purposes. The chatQueue
  // cache and the thread topic are both keyed by this id ("main" for default).
  const activeAgentId = createMemo(() => activeThreadId() ?? MAIN_SESSION_ID)
  const composerScopeKey = (): string =>
    JSON.stringify([
      authUser()?.uid ?? "",
      accountScopedStateVersion(),
      activeKgID(),
      activeThreadId() ?? newThreadDraftAgentID() ?? activeAgentId(),
      mainSurface(),
    ])
  const [vaultScope, setVaultScope] = createSignal<string>()
  const canOpenVault = () =>
    vaultEnabled() &&
    activeGraph().ready &&
    activeKgID() === "" &&
    !!authUser()?.uid &&
    !pendingAgentThread() &&
    !newThreadDraftAgentID()
  const vaultCurrent = () =>
    canOpenVault() && vaultScope() === composerScopeKey()
  createEffect(vaultCurrent, (open) => {
    if (!open) setVaultScope(undefined)
  })
  /** New Thread's draft scope and the created thread's it became. */
  let createdThreadDraftMove: { from: string; to: string } | null = null
  const [replyTargetError, setReplyTargetError] = createSignal<string | null>(
    null
  )
  createEffect(
    () => [composerScopeKey(), replyDraftKey(replyingTo())] as const,
    () => {
      setReplyTargetError(null)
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
      replyTo: replyDraftKey(replyingTo()),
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
        replyTo: replyDraftKey(replyingTo()),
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
  ): number | null => {
    // An edit that was not sent is still open in its chat; a second copy of
    // the same text would only ask to be restored over it.
    const edit =
      activeSubmission?.data === data ? activeSubmission.edit : undefined
    if (edit && keepsMessageEdit(edit, data.messageText)) return null
    const [uid, accountVersion] = JSON.parse(revision.scope) as [string, number]
    if (
      uid !== authUser()?.uid ||
      accountVersion !== accountScopedStateVersion()
    )
      return null
    const id = ++failedComposerSubmissionID
    setFailedComposerSubmissions((items) => [
      ...items,
      {
        id,
        uid,
        accountVersion,
        scope: revision.scope,
        data,
        mentions,
      },
    ])
    return id
  }
  const discardRetainedFailedSubmission = (id: number | null): void => {
    if (id === null) return
    setFailedComposerSubmissions((items) =>
      items.filter((item) => item.id !== id)
    )
  }
  const recoverSubmission = (
    revision: ComposerRevision,
    data: RollbackData,
    mentions: ComposerContextMention[],
    onRetained?: (id: number | null) => void
  ): boolean => {
    if (composerRevisions.owns(revision, observeComposerRevision())) {
      {
        restoreComposerData(data)
        setComposerMentions(mentions)
      }
      return true
    }
    const retainedId = retainFailedSubmission(revision, data, mentions)
    onRetained?.(retainedId)
    return false
  }
  // The message being edited was deleted elsewhere. The edited text becomes an
  // ordinary draft, after any draft set aside for the edit. Returns what to say.
  const releaseGoneEdit = (edit: MessageEditDraft): string => {
    flush()
    const stillOpen = editingMessage() === edit
    if (stillOpen) {
      const restoreDraftBehind = finishMessageEdit(edit, {
        message: "",
        images: [],
        documents: [],
        audios: [],
      })
      flush()
      // With no draft behind it, the text in the box is saved as the draft.
      if (restoreDraftBehind) restoreDraftBehind()
      else setMessage(message())
    }
    dispatchMemoryUpdated({
      memoryId: edit.pairID,
      action: "deleted",
      ...(edit.kgID !== undefined ? { kgID: edit.kgID } : {}),
    })
    return stillOpen
      ? t(
          msg(
            "The original message was deleted. Your text is still in the box, and you can send it as a new message."
          )
        )
      : t(
          msg(
            "The original message was deleted. Your edited text is kept in its chat."
          )
        )
  }
  type ActiveSubmission = {
    revision: ComposerRevision
    data: RollbackData
    mentions: ComposerContextMention[]
    /** The message edit this send carries, if any. */
    edit?: MessageEditDraft
    dispatched: boolean
    /** The server accepted the prompt (its reply stream opened). */
    streamOpened?: boolean
    /** The server persisted the conversation pair and finalized the row. */
    pairFinalized?: boolean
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
    () => [stopRequest(), isLegacyStopTargetBusy()] as const,
    ([request, busy]) => {
      if (!request || request.state === "requesting") return
      if (!busy) {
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
  const composerHasText = createMemo(() => composerText().trim().length > 0)
  const composerHasSendableInput = createMemo(
    () =>
      validatingDocuments() ||
      composerHasText() ||
      promptComposing() ||
      (!codeComposerActive() &&
        (images().length > 0 || documents().length > 0 || audios().length > 0))
  )
  const composerHasContent = createMemo(
    () =>
      validatingDocuments() ||
      composerHasText() ||
      (!temporaryComposerActive() &&
        !codeComposerActive() &&
        (images().length > 0 || documents().length > 0 || audios().length > 0))
  )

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
  // composer is in use, else nothing.
  const composerDeckPanel = createMemo<"idle" | "context" | "blocked">(() => {
    if (showUsageLimitCard()) return "blocked"
    // Where a code task works is part of the task, not an option behind a
    // focus: the workspace chip stays on the deck in Code mode.
    if (codeComposerActive()) return "context"
    // On a phone the context chips are the composer's own action row, beside
    // Add (DITTO-2180), so they are always there.
    if (!isDesktopViewport()) return "context"
    return composerHasText() ||
      isTextareaFocused() ||
      isContextFocused() ||
      isContextMenuOpen() ||
      isRecallMenuOpen() ||
      isModelSwitchOpen() ||
      isMobileModelPickerOpen()
      ? "context"
      : "idle"
  })
  // The composer's in-flow shape. Only this decides the composer's height,
  // and nothing a focus does changes it (DITTO-2108): the context chips a
  // focus reveals are an overlay over the bottom of the feed on a phone, as
  // the model drawer and model picker are. A row is in flow only when it is
  // there regardless of focus: a code task's workspace chip.
  const composerFlowLayout = createMemo<"idle" | "context" | "blocked">(() => {
    if (showUsageLimitCard()) return "blocked"
    if (codeComposerActive()) return "context"
    return "idle"
  })
  // The flow shape plus the overlay that is open, if any. The device capture
  // and the stylesheet read these values from data-v2-composer-layout.
  const composerLayout = createMemo<
    "idle" | "context" | "model" | "picker" | "blocked"
  >(() => {
    if (showUsageLimitCard()) return "blocked"
    if (isMobileModelPickerOpen()) return "picker"
    if (isContextMenuOpen()) return "model"
    return composerDeckPanel()
  })
  // The context chips are the handle of every overlay opened from them, so
  // they stay on the deck while the drawer or picker is open.
  const isContextPanelVisible = () => composerDeckPanel() === "context"

  // Latches true once we know the active agent has a queue, so the fetch gate
  // can keep the panel alive between turns even if the socket briefly degrades.
  // Updated from the query data below (kept as a signal to avoid a TDZ cycle
  // with chatQueueQuery's own enable gate).
  const [hasKnownQueue, setHasKnownQueue] = createSignal(false)

  // Per-agent queued/running messages, seeded from the REST chat-messages GET
  // and then patched in place by the ChatSocketProvider queue reducers (both
  // write chatQueueKey(uid, graphID, agentID)). Enable is RELAXED from the streaming-only gate
  // (#1845 starved the cache): a backlog can outlive the running turn, so keep
  // it visible BETWEEN turns. Fetch whenever the socket is healthy, while the
  // any prompt is busy, or once a queue is already known — so the visible
  // agent's panel can receive follow-ups while another agent is responding and
  // doesn't vanish the moment a turn finishes.
  const chatQueueQuery = useQuery(() => ({
    ...chatQueueOptions(authUser(), activeGraph().kgID, activeAgentId()),
    enabled:
      !!authUser()?.uid &&
      activeGraph().ready &&
      chatSocketRoutesAvailable() &&
      !isOptimisticAgentId(activeAgentId()) &&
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
    activeGraph().ready
      ? chatQueueKey(authUser()?.uid ?? "", activeGraph().kgID, activeAgentId())
      : ["chat-queue", "__unavailable__"]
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
  const activeQueuedRows = createMemo(() =>
    (activeQueueState()?.items ?? []).filter((item) => item.status === "queued")
  )
  const activeRunningMessages = createMemo(() =>
    (activeQueueState()?.items ?? []).filter(
      (item) => item.status === "running"
    )
  )
  const activeQueueItemCount = createMemo(
    () => activeQueueState()?.items.length ?? 0
  )
  const composerSendControl = createMemo(() =>
    sendControlFor(composerDraftState(), composerTurnState())
  )
  // Stop occupies the single primary action slot only when busy with an empty
  // draft (or while an in-flight send is still uploading its attachments and
  // the textarea is disabled).
  const showStopInSendSlot = () =>
    composerSendControl().action === "stop" ||
    (isUploading() && composerTurnState() !== "idle")
  // What the device capture and the stylesheet read: a projection of the
  // two machines, with the values they had before the machines existed.
  const composerVisualMode = () =>
    showStopInSendSlot() ? "stop" : composerModeFor(composerSendControl())
  let compactAttachAction: (() => void) | undefined
  const compactMobileComposer = () =>
    !isDesktopViewport() && !codeChromeActive()
  // When the call has its own controls, Send takes the place of the
  // composer’s Live and dictation buttons so texting stays available.
  const liveDockView = useLiveDockView()
  const liveDockOwnsVoice = () =>
    !codeChromeActive() && liveDockView() !== "none"
  const showDictationButton = () =>
    !codeChromeActive() && hasAudioInput() && !liveDockOwnsVoice()
  // Multipurpose primary action button: when the draft is empty and idle, it
  // renders LiveModeButton when the call controls are absent. When busy and
  // empty it renders Stop. Text, attachments, edits, and blocked states
  // switch the button to Send.
  const showComposerLiveAction = () =>
    !codeChromeActive() &&
    !liveDockOwnsVoice() &&
    !(liveMode.isActive() && liveMode.mode() === "meeting") &&
    hasAudioInput() &&
    composerDraftState() === "empty" &&
    composerTurnState() === "idle" &&
    !editingMessage() &&
    !isAuthLoading() &&
    !showSalesPitch() &&
    !composerWriteBlockedReason() &&
    !codeThreadReplyBlockedReason() &&
    !codeTaskStartPending()
  // Keep ownership in the composer when its Live button becomes Send. The
  // header otherwise mistakes the unmounted button for a missing composer
  // and adds another Live control while the user is typing.
  registerComposerLiveEntry(
    () =>
      !codeChromeActive() &&
      hasAudioInput() &&
      !showUsageLimitCard() &&
      ["chat", "new-chat", "temporary"].includes(mainSurface())
  )
  const activePixelAgent = createMemo(() => {
    const preview = pendingPixelStage()
    if (preview) return preview.bot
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
  const activePixelColor = createMemo(() => {
    const bot = activePixelAgent()
    if (
      !bot ||
      bot.kind === "main" ||
      (typeof bot.metadata.logoKey === "string" &&
        bot.metadata.logoKey.length > 0)
    ) {
      const scopeKg = resolvedActiveKgID() || ""
      const mainAgent =
        bot?.kind === "main"
          ? bot
          : (sidebarAgents?.() ?? []).find(
              (agent) => agent.kind === "main" && (agent.kgId || "") === scopeKg
            )
      const mainLook = pixelLookFor({
        id: mainAgent?.id ?? "main",
        kind: "main",
        name: mainAgent?.name,
        pixelLook: storedPixelLook(mainAgent?.metadata.avatar),
      })
      return mainLook.color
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
      pixelLook: storedPixelLook(bot.metadata.avatar),
    })
    return look.color
  })
  const composerActionPalette = createMemo(() =>
    composerAgentActionColors(activePixelColor())
  )
  // The bot this composer talks to, by name (including a custom name given to
  // Main Ditto, e.g. "Charles"): "Message Ditto" misdirects when talking to
  // another bot or a renamed Main Ditto.
  const activeBotName = createMemo((): string => {
    const list = sidebarAgents?.() ?? []
    const scopeKg = resolvedActiveKgID() || ""
    const mainCustomName = (): string => {
      const main = list.find(
        (agent) => agent.kind === "main" && (agent.kgId || "") === scopeKg
      )
      const display = mainAgentDisplayName(main?.name)
      return display !== "Main Ditto" ? display : ""
    }
    // A new thread started from an agent's + has no thread yet: name the
    // agent it is addressed to, not Ditto.
    const pending = pendingAgentThread()
    const pendingIsMain =
      pending?.agentId === "main" ||
      list.some(
        (agent) => agent.id === pending?.agentId && agent.kind === "main"
      )
    const distinctLabel = (id: string) =>
      distinctBotLabel(id, list, scopeKg, t(msg("Ditto")))
    if (pending && !pending.main && !pendingIsMain && !activeThreadId())
      return distinctLabel(pending.agentId) ?? pending.agentName?.trim() ?? ""
    const activeBot = activeBotFor(activeThreadId(), threadSessions(), list)
    if (activeBot) return distinctLabel(activeBot.id) ?? activeBot.name.trim()
    return mainCustomName()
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
  // Feed the enable-gate latch: once a queue row is known, keep fetching it.
  createEffect(
    () => activeQueueItemCount() > 0,
    (known) => {
      setHasKnownQueue(known)
    }
  )
  const [activeCommandTurnID, setActiveCommandTurnID] = createSignal("")

  const activeThreadTopic = () =>
    activeThreadChatTopicForGraph(
      activeGraph(),
      authUser()?.uid ?? "",
      activeThreadId()
    )
  const applyQueueCommandEvent = (
    uid: string,
    event: ChatSocketEvent | null
  ) => {
    const patches = event ? planQueueMessage(event) : null
    if (!patches) return
    for (const patch of patches) {
      queryClient.setQueryData<ChatQueueState>(
        chatQueueKey(uid, patch.graphID, patch.agentID),
        (old) => patch.apply(old)
      )
    }
  }

  // Drive isWaitingForResponse from pushed prompt.status frames. Scoping is
  // pure logic in chatSocketBridge: only SAME-SESSION SELF-AUTHORED streams
  // block — another member's stream in a shared graph must NOT lock this
  // composer, and neither must the user's own stream in a different thread.
  createEffect(
    () => chatSocket.client(),
    (client) => {
      if (!client) return
      let disposed = false
      const releaseComposerSocketHandler = registerComposerSocketHandler?.()
      const pendingSyncStatusChecks = new Set<string>()
      const syncCheckGeneration = new Map<string, number>()
      const bumpSyncCheckGeneration = (sessionID: string, graphID: string) => {
        if (!sessionID) return
        const key = `${graphID}\0${sessionID}`
        syncCheckGeneration.set(key, (syncCheckGeneration.get(key) ?? 0) + 1)
      }
      const dispose = client.onEvent((event) => {
        // Socket callbacks run outside any reactive scope; these signal reads
        // are point-in-time snapshots, not subscriptions.
        const clearGlobalWaitingIfIdle = () => {
          if (
            isWaitingForResponse() &&
            !isLocalStreamActive() &&
            !isArtifactAssistantStreamActive() &&
            !isAnyThreadWaitingInAnyGraph()
          ) {
            setIsWaitingForResponse(false)
          }
        }
        const isLocalStreamFor = (sessionID: string, graphID: string) =>
          isLocalStreamActive() &&
          localStreamAgentID() === sessionID &&
          localStreamGraphID() === graphID
        const queueHasOtherRunningRow = (
          sessionID: string,
          graphID: string,
          excludeEvent?: ChatSocketEvent
        ) => {
          const isActiveThread =
            sessionID === activeAgentId() && graphID === activeKgID()
          const queueState = isActiveThread
            ? activeQueueState()
            : queryClient.getQueryData<ChatQueueState>(
                chatQueueKey(authUser()?.uid ?? "", graphID, sessionID)
              )
          // For a background thread whose queue has never been cached, absence
          // from the cache means unknown rather than idle — preserve waiting
          // state until its queue is known.
          if (!queueState && !isActiveThread) return true
          return (queueState?.items ?? []).some(
            (row) =>
              row.status === "running" &&
              (!excludeEvent || !queueRowsMatch(row, excludeEvent))
          )
        }

        // Per-thread ("agent") waiting: reflect ANY author's stream on the frame's
        // own session so background threads light up their "Streaming" pill even
        // while the user views a different thread. Independent of the local
        // composer lock below (which filters to same-session self-authored).
        const threadWaiting = promptStatusThreadWaiting(event)
        if (threadWaiting) {
          if (threadWaiting.waiting) {
            bumpSyncCheckGeneration(
              threadWaiting.sessionId,
              threadWaiting.graphID ?? ""
            )
          }
          setThreadWaiting(
            threadWaiting.sessionId,
            threadWaiting.waiting,
            threadWaiting.agentId,
            threadWaiting.graphID
          )
          flush()
          if (!threadWaiting.waiting) {
            // Clearing the last waiting thread on stream.done / stream.error or
            // an off-thread prompt.status(false) (from any author) would
            // otherwise leave the legacy global isWaitingForResponse flag
            // latched while !isAnyThreadWaitingInAnyGraph(), sticking every
            // idle composer in Stop/busy state. clearGlobalWaitingIfIdle()
            // already guards against active local/artifact streams and any
            // remaining waiting thread.
            clearGlobalWaitingIfIdle()
          }
        }

        const eventSessionID = event.threadID || event.agentID
        const eventTurnID = event.turnID || event.messageID
        if (
          event.type === "stream.start" ||
          (event.type === "message" &&
            (event.status === "running" || event.status === "queued"))
        ) {
          bumpSyncCheckGeneration(
            streamSessionIDForEvent(event) || eventSessionID || "",
            eventGraphID(event)
          )
        }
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
          activeQueuedRows().every(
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

        // Durable queue completion/failure/cancellation is the fallback when
        // stream.done and prompt.status(false) were dropped or missed. Settle
        // waiting state whenever no live stream or other running row remains on
        // that thread so the composer cannot stay stuck on Stop after Ditto
        // finishes.
        if (rowEnded && !codeThreadComposerActive()) {
          const rowSessionID = streamSessionIDForEvent(event) || eventSessionID
          const rowGraphID = eventGraphID(event)
          const matchesActiveTurn =
            !!eventTurnID && activeCommandTurnID() === eventTurnID
          if (
            rowSessionID &&
            (!isSessionStreaming(rowSessionID, rowGraphID) ||
              matchesActiveTurn) &&
            !isLocalStreamFor(rowSessionID, rowGraphID) &&
            !queueHasOtherRunningRow(rowSessionID, rowGraphID, event)
          ) {
            setThreadWaiting(
              rowSessionID,
              false,
              event.chatAgentID || undefined,
              rowGraphID
            )
            flush()
            if (matchesActiveTurn) setActiveCommandTurnID("")
            clearGlobalWaitingIfIdle()
          }
          return
        }

        // Reconnect after a turn finished while disconnected: resume.miss means
        // the server no longer holds that stream, so clear stale waiting flags
        // when no stream or running queue row holds the thread.
        if (event.type === "resume.miss") {
          const missSessionID = streamSessionIDForEvent(event) || eventSessionID
          const missGraphID = eventGraphID(event)
          if (
            missSessionID &&
            !isSessionStreaming(missSessionID, missGraphID) &&
            !isLocalStreamFor(missSessionID, missGraphID) &&
            !queueHasOtherRunningRow(missSessionID, missGraphID)
          ) {
            setThreadWaiting(missSessionID, false, undefined, missGraphID)
            flush()
            if (eventTurnID && activeCommandTurnID() === eventTurnID)
              setActiveCommandTurnID("")
            clearGlobalWaitingIfIdle()
          }
          return
        }
        // sync.required arrives before any still-active stream replay on
        // reconnect. Never clear waiting eagerly (that would briefly expose an
        // idle composer while a server turn is still running); instead verify
        // with an authoritative getStreamStatus check and clear only if the
        // server confirms no stream is running and no new activity arrived.
        if (event.type === "sync.required") {
          const eventSession = streamSessionIDForEvent(event)
          if (!eventSession && !activeGraph().ready) return
          const syncSessionID = eventSession || activeAgentId()
          const syncGraphID = eventSession ? eventGraphID(event) : activeKgID()
          const uid = authUser()?.uid ?? ""
          const needsCheck =
            !!uid &&
            !!syncSessionID &&
            (isThreadWaiting(syncSessionID, syncGraphID) ||
              isWaitingForResponse())
          if (
            needsCheck &&
            !isSessionStreaming(syncSessionID, syncGraphID) &&
            !isLocalStreamFor(syncSessionID, syncGraphID) &&
            !isArtifactAssistantStreamActive() &&
            !queueHasOtherRunningRow(syncSessionID, syncGraphID)
          ) {
            const scopeKey = `${syncGraphID}\0${syncSessionID}`
            const inflightKey = `${uid}\0${scopeKey}`
            if (!pendingSyncStatusChecks.has(inflightKey)) {
              pendingSyncStatusChecks.add(inflightKey)
              const checkGen = syncCheckGeneration.get(scopeKey) ?? 0
              const checkSubmitSeq = submittingTokenSeq
              void (async () => {
                try {
                  const status = await getStreamStatus(uid, {
                    sessionId: syncSessionID,
                    kgID: syncGraphID,
                  })
                  if (
                    disposed ||
                    authUser()?.uid !== uid ||
                    status.isStreaming ||
                    (syncCheckGeneration.get(scopeKey) ?? 0) !== checkGen ||
                    submittingTokenSeq !== checkSubmitSeq ||
                    isSessionStreaming(syncSessionID, syncGraphID) ||
                    isLocalStreamFor(syncSessionID, syncGraphID) ||
                    isArtifactAssistantStreamActive() ||
                    queueHasOtherRunningRow(syncSessionID, syncGraphID)
                  ) {
                    return
                  }
                  if (
                    activeCodeThreadId() === syncSessionID ||
                    !!codeThreadJobId(syncSessionID)
                  ) {
                    const probe = await probeCodeThreadActivity(
                      uid,
                      syncSessionID,
                      syncGraphID
                    )
                    if (
                      probe.state !== "idle" ||
                      disposed ||
                      authUser()?.uid !== uid ||
                      (syncCheckGeneration.get(scopeKey) ?? 0) !== checkGen ||
                      submittingTokenSeq !== checkSubmitSeq ||
                      isSessionStreaming(syncSessionID, syncGraphID) ||
                      isLocalStreamFor(syncSessionID, syncGraphID) ||
                      isArtifactAssistantStreamActive() ||
                      queueHasOtherRunningRow(syncSessionID, syncGraphID)
                    ) {
                      return
                    }
                  }
                  setThreadWaiting(syncSessionID, false, undefined, syncGraphID)
                  flush()
                  clearGlobalWaitingIfIdle()
                } catch {
                  // Keep waiting state intact on transient status check errors.
                } finally {
                  pendingSyncStatusChecks.delete(inflightKey)
                }
              })()
            }
          }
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
      return () => {
        disposed = true
        pendingSyncStatusChecks.clear()
        releaseComposerSocketHandler?.()
        dispose()
      }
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
    refetchInterval: (query) =>
      isTerminalPollError(query.state.error) &&
      !hasErrorStatus(query.state.error, 404)
        ? false
        : 4000, // Poll for cross-device stream detection
    refetchIntervalInBackground: false, // Don't poll when tab is hidden
  }))

  /** Resolve the run that is active now; a remembered job can already be finished. */
  const activeCodeThreadRun = async (
    uid: string,
    threadId: string,
    kg = activeKgID()
  ): Promise<string | undefined> => {
    if (!threadId) return undefined
    const jobs: Awaited<ReturnType<typeof listAgentJobs>>["jobs"] = []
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

  // Sync stream status from backend polling
  // - Detects streams started on other devices
  // - Handles completion for streams detected via polling
  createEffect(
    () => {
      if (streamStatusQuery.isPending) return null
      void streamStatusQuery.dataUpdatedAt
      const data = latestQueryData(streamStatusQuery)
      if (!data) return null
      return {
        isStreaming: Boolean(data.isStreaming),
        isPlaceholderData: streamStatusQuery.isPlaceholderData,
      }
    },
    (status, previous) => {
      if (previous === undefined) return
      if (!status) return
      // Skip placeholder data - only react to real backend responses
      if (status.isPlaceholderData) return
      if (isArtifactAssistantStreamActive()) return
      // Detect active stream (started on this or another device)
      if (status.isStreaming && !untrack(isWaitingForResponse)) {
        setIsWaitingForResponse(true)
      }
      // Reset state when stream completes (for streams detected via polling)
      // Local streams handle completion via SSE callback, but this also fires
      // which is fine - idempotent state reset
      if (!status.isStreaming && !untrack(isLocalStreamActive)) {
        const activeSession = untrack(activeAgentId)
        const activeGraph = untrack(activeKgID)
        const threadWasWaiting =
          untrack(() => isThreadWaiting(activeSession, activeGraph)) &&
          !untrack(() => isSessionStreaming(activeSession, activeGraph))
        const globalWasWaiting = untrack(isWaitingForResponse)
        if (!threadWasWaiting && !globalWasWaiting) return

        const settlePolledCompletion = () => {
          const settledThread =
            untrack(() => isThreadWaiting(activeSession, activeGraph)) &&
            !untrack(() => isSessionStreaming(activeSession, activeGraph))
          const settledGlobal = untrack(isWaitingForResponse)
          if (settledThread) {
            setThreadWaiting(activeSession, false, undefined, activeGraph)
          }
          if (settledGlobal) {
            setIsWaitingForResponse(false)
          }
          if (settledThread || settledGlobal) {
            // This branch is a NON-local completion (the stream ran on another
            // device, or a local SSE that never delivered its finalize). The new
            // message is therefore NOT in this device's cache, so we DO need to
            // refresh; otherwise the feed is stale until a reopen/other device
            // (the long-standing "missing my latest message" bug). This is safe
            // for scroll now: ChatFeed keys rows by stable message id, so a
            // refetch reuses existing DOM nodes and only adds the new message
            // rather than recreating the whole list.
            void refetchConversationHistory()
          }
        }

        // A Code thread runs an agent job without a conversation stream, so
        // getStreamStatus reports isStreaming: false while the job is active.
        // Confirm no queue row or pending/running agent job remains before
        // settling waiting state under a degraded socket.
        if (untrack(codeThreadComposerActive)) {
          const uid = untrack(() => authUser()?.uid ?? "")
          if (
            !uid ||
            untrack(activeRunningMessages).length > 0 ||
            untrack(activeQueuedRows).length > 0
          ) {
            return
          }
          let cancelled = false
          const checkSubmitSeq = submittingTokenSeq
          void (async () => {
            try {
              const probe = await probeCodeThreadActivity(
                uid,
                activeSession,
                activeGraph
              )
              if (
                cancelled ||
                probe.state !== "idle" ||
                untrack(() => authUser()?.uid ?? "") !== uid ||
                untrack(activeAgentId) !== activeSession ||
                untrack(activeKgID) !== activeGraph ||
                !untrack(codeThreadComposerActive) ||
                submittingTokenSeq !== checkSubmitSeq ||
                untrack(isLocalStreamActive) ||
                isArtifactAssistantStreamActive() ||
                untrack(() => isSessionStreaming(activeSession, activeGraph)) ||
                untrack(activeRunningMessages).length > 0 ||
                untrack(activeQueuedRows).length > 0
              ) {
                return
              }
              settlePolledCompletion()
            } catch {
              // Keep waiting state intact if job-status lookup fails while degraded.
            }
          })()
          return () => {
            cancelled = true
          }
        }

        settlePolledCompletion()
      }
    }
  )

  // A message deleted while still saving (ditto-app#4064): cancel its turn
  // without the composer's Stop UI. A turn that already finished nacks; its
  // saved pair is then deleted when it lands (pendingMessageDeletes).
  const cancelTurnForDelete = async (
    turnID: string,
    scope: PendingDeleteScope
  ) => {
    const owner = authUser()
    const uid = owner?.uid
    const version = accountScopedStateVersion()
    const agentID = scope.agentID || activeAgentId()
    const graphID = scope.graphID ?? activeKgID()
    if (
      !(await awaitSharedRegistryForPersonalThread(
        graphID,
        agentID,
        () => uid === authUser()?.uid && version === accountScopedStateVersion()
      ))
    ) {
      return
    }
    // The turn's own chat: the active topic only when both its thread and
    // graph are the ones on screen, else the tombstone's graph and thread.
    const topic =
      agentID === activeAgentId() && graphID === activeKgID()
        ? (activeThreadTopic() ??
          activeThreadChatTopicForGraph(
            activeGraph(),
            uid ?? "",
            agentID === MAIN_SESSION_ID ? null : agentID
          ))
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
        user: owner,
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
    applyQueueCommandEvent(uid ?? "", result.event)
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
        activeQueuedRows().length > 0 ||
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
    const owner = authUser()
    const uid = owner?.uid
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

    // The turn is over: release what this composer holds for it.
    const settleStoppedTurnWaiting = (
      agentID: string,
      graphID: string,
      turnID: string
    ) => {
      flush()
      setThreadWaiting(
        agentID,
        isSessionStreaming(agentID, graphID),
        undefined,
        graphID
      )
      if (submitting?.turnID === turnID) releaseSubmittingTurn(submitting.token)
      flush()
      if (stillVisible()) {
        if (activeCommandTurnID() === turnID) setActiveCommandTurnID("")
        setIsWaitingForResponse(isAnyThreadWaiting())
      }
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
        if (!turnID || !topic) {
          if (stillVisible())
            toast.info(
              t(
                msg(
                  "Couldn't stop the response yet. Press Stop once it starts."
                )
              )
            )
          return
        }
        const agentID = activeAgentId()
        const graphID = activeKgID()
        // Mark before sending: the worker can close the stream before the
        // cancel ack arrives, and that terminal must read as a stop.
        markTurnStopRequested(turnID)
        let result: Awaited<ReturnType<typeof cancelChatQueueMessage>>
        try {
          result = await cancelChatQueueMessage({
            client: chatSocket.client(),
            user: owner,
            topic,
            agentID,
            graphID,
            messageID: turnID,
            allowRestFallback: true,
          })
        } catch (error) {
          clearTurnStopRequested(turnID)
          if (!isTurnAlreadyOver(error)) throw error
          if (!sameAccount()) return
          // The reply ended before the stop reached the server, so there is
          // nothing to stop and nothing to report. A stopped reply can end
          // with the same frame as a finished one, so one that arrived while
          // the stop was in flight reads "You stopped this response": reload
          // the saved reply, which says which it was. If its last frames were
          // lost instead, recover the turn so Stop does not stay on screen.
          void invalidateConversation(agentID, graphID)
          confirmRemoteStreamCompletion(agentID, graphID, { turnID })
          settleStoppedTurnWaiting(agentID, graphID, turnID)
          return
        }
        if (!sameAccount()) return
        applyQueueCommandEvent(uid ?? "", result.event)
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
        settleStoppedTurnWaiting(agentID, graphID, turnID)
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
        // No answer, so the stop may still have landed. A refusal is shown
        // through the shared classifier, never as the server's own text.
        if (isUnknownCommandOutcome(error))
          toast.error(
            t(
              msg(
                "Couldn't confirm cancellation. The response may still be running."
              )
            )
          )
        else
          notifyError(error, t, {
            operation: t(msg("Couldn't stop the response")),
            where: "Chat composer",
          })
      }
    } finally {
      // Receipt writes are deferred; settle them before checking whether this
      // request is still untouched, or we'd erase an accepted/unconfirmed stop.
      flush()
      if (stopRequest() === request) setStopRequest(null)
    }
  }
  const focusableComposer = () =>
    canFocusTextareaNode(textAreaRef) ? textAreaRef : null

  const handleStopGeneration = (event: MouseEvent) => {
    // Stop is disabled as soon as it is pressed, which drops keyboard focus to
    // the top of the page. Pointer presses are left alone: focusing the
    // composer would open the on-screen keyboard.
    if (event.detail === 0) {
      ignoreHeldKey()
      focusableComposer()?.focus({ preventScroll: true })
      // While files upload the composer is disabled until the send is undone.
      holdFocusWhileDropped(focusableComposer, { preventScroll: true })
    }
    void stopGeneration()
  }

  // Stop also goes away when the reply ends by itself. If the keyboard was on
  // it (Send becomes Stop in place, so sending by keyboard counts), move on to
  // the composer.
  createEffect(showStopInSendSlot, (shown) => {
    if (!shown) return
    const isKeyboardOnStop = (element: Element | null) =>
      !!element?.closest(".composer-send-slot") &&
      element.matches(":focus-visible")
    let keyboardOnStop = isKeyboardOnStop(document.activeElement)
    const onFocusIn = (event: FocusEvent) => {
      keyboardOnStop =
        event.target instanceof Element && isKeyboardOnStop(event.target)
    }
    const onPointerDown = () => {
      keyboardOnStop = false
    }
    document.addEventListener("focusin", onFocusIn)
    document.addEventListener("pointerdown", onPointerDown, true)
    return () => {
      document.removeEventListener("focusin", onFocusIn)
      document.removeEventListener("pointerdown", onPointerDown, true)
      if (keyboardOnStop)
        holdFocusWhileDropped(focusableComposer, {
          preventScroll: true,
          windowMs: 1000,
        })
    }
  })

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

    const uploadScope = {
      uid: fileArrays.user.uid,
      sessionId: fileArrays.sessionId ?? "main",
      user: fileArrays.user,
    }
    const readyBeforeSend = [
      ...fileArrays.images,
      ...fileArrays.documents,
      ...fileArrays.audios,
    ].filter((item) =>
      composerAttachmentUploads.isReady(item, uploadScope)
    ).length
    const needsUpload = readyBeforeSend < totalFiles
    let settledCount = readyBeforeSend
    if (needsUpload) {
      setUploadProgressStore((store) => {
        store.value = {
          current: settledCount,
          total: totalFiles,
          currentFile: "",
        }
      })
      setIsUploading(true)
    }
    try {
      const updateUploadProgress = (currentFile: string) => {
        if (!needsUpload) return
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
        const alreadyReady = composerAttachmentUploads.isReady(
          item,
          uploadScope
        )
        const currentFile = getUploadLabel(item, label)
        if (!alreadyReady) updateUploadProgress(currentFile)
        try {
          const result = await upload()
          if (result instanceof Error) throw result
          return result
        } finally {
          if (!alreadyReady) {
            settledCount += 1
            updateUploadProgress(currentFile)
          }
        }
      }

      // Join or reuse each attachment's own upload. Most finished while the
      // user was composing; a failed one gets one more round here.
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

  const refreshQueue = () => {
    if (!canUseThreadQueue()) return
    const client = chatSocket.client()
    // Re-subscribe nudges the server to re-emit a fresh snapshot; the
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
    () => [isContextMenuOpen(), isMobileModelPickerOpen()] as const,
    ([contextOpen, mobilePickerOpen]) => {
      if (!contextOpen && !mobilePickerOpen) return

      const closeFromOutside = (event: PointerEvent): void => {
        if (
          !(event.target instanceof Node) ||
          composerBodyRef?.contains(event.target)
        )
          return
        if (isMobileModelPickerOpen()) {
          if (hasActiveModalRoot()) return
          closeModelSwitch()
        } else updateModelDrawerLayout(() => setIsContextMenuOpen(false))
      }
      // Capture phase: the open drawer is the top layer, so Escape closes it
      // wherever focus is. In bubble phase the composer editor had already
      // consumed Escape (ProseMirror prevents default), so with the caret in
      // the draft the drawer stayed open. Stopping it here also keeps the same
      // press from cancelling a reply or edit underneath.
      const closeFromKeyboard = (event: KeyboardEvent): void => {
        if (
          event.key !== "Escape" ||
          event.defaultPrevented ||
          isComposingKey(event)
        )
          return
        // A modal above the composer owns Escape (it closes first).
        if (hasActiveModalRoot()) return
        event.preventDefault()
        event.stopPropagation()
        if (isMobileModelPickerOpen()) closeModelSwitch()
        else closeModelDrawer()
      }

      document.addEventListener("pointerdown", closeFromOutside)
      document.addEventListener("keydown", closeFromKeyboard, true)
      return () => {
        document.removeEventListener("pointerdown", closeFromOutside)
        document.removeEventListener("keydown", closeFromKeyboard, true)
      }
    }
  )
  onSettled(() => {
    if (!composerBodyRef || typeof ResizeObserver === "undefined") return
    const updateComposerWidth = () =>
      setComposerWidth(composerBodyRef?.getBoundingClientRect().width ?? null)
    const observer = new ResizeObserver(updateComposerWidth)
    // The observer delivers the initial size before paint. Reading geometry
    // here would force layout midway through mounting Temporary Chat.
    observer.observe(composerBodyRef)
    return () => observer.disconnect()
  })
  // Adaptive SMS-pill <-> expanded two-row card shape.
  // Stays a single ultra-compact pill while empty or holding a short single-line
  // draft, then morphs smoothly (via FLIP) to a full-width textarea over the
  // bottom button bar once the draft approaches the inline buttons or media is
  // attached.
  const [composerExpanded, setComposerExpanded] = createSignal(false)
  // The draft as it reads with the visible autocomplete/follow-up ghost, plus
  // room for its inline accept hint. The pill sizes for what is painted, so a
  // suggestion that would not fit inline opens the card instead of wrapping
  // inside the pill. Set from the suggestion hook further down.
  const [promptGhostDraft, setPromptGhostDraft] = createSignal("")
  // Touch has no Tab or Escape: a visible suggestion needs the card's action
  // row, so it opens the card even from the compact pill.
  const [promptSuggestionNeedsCard, setPromptSuggestionNeedsCard] =
    createSignal(false)
  // Once a suggestion opens the card it stays open until the draft is sent or
  // cleared. Each keystroke clears the suggestion and the next one may bring it
  // back, so following the ghost alone would flip pill/card while typing.
  const [promptSuggestionCardLatch, setPromptSuggestionCardLatch] =
    createSignal(false)
  let measuredCompactSlotWidth: number | null = null
  let measuredComposerFont: ComposerFontMetrics | null = null
  let expandedPrefix: { text: string; slotWidth: number } | null = null
  let measuredCompactFormHeight: number | null = null
  const [composerFontRevision, setComposerFontRevision] = createSignal(0)
  onSettled(() => {
    if (typeof document === "undefined") return
    const bump = () => setComposerFontRevision((value) => value + 1)
    const observer =
      typeof MutationObserver === "function"
        ? new MutationObserver(bump)
        : undefined
    observer?.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [
        "style",
        "class",
        "data-theme",
        "data-text-spacing",
        "data-density",
        "data-font-size",
      ],
    })
    const fonts = document.fonts
    fonts?.addEventListener?.("loadingdone", bump)
    return () => {
      observer?.disconnect()
      fonts?.removeEventListener?.("loadingdone", bump)
    }
  })
  const hasComposerAttachments = () =>
    !accountTransitionMasked() &&
    (validatingDocuments() ||
      images().length > 0 ||
      documents().length > 0 ||
      audios().length > 0)
  const visibleArtifactMentions = createMemo(() => {
    if (accountTransitionMasked()) return EMPTY_VISIBLE_MENTIONS
    const committed = composerMentions()
    if (committed.length === 0) return EMPTY_VISIBLE_MENTIONS
    const artifacts = activeComposerContextMentions(
      composerText(),
      committed
    ).filter(({ mention }) => mention.type === "artifact")
    return artifacts.length > 0 ? artifacts : EMPTY_VISIBLE_MENTIONS
  })
  const visibleSpaceScope = createMemo(() => {
    if (
      accountTransitionMasked() ||
      !spaceMentionsEnabled() ||
      codeChromeActive() ||
      temporaryComposerActive() ||
      !mentionAllowedByPolicy({ kind: "space", id: "" }, mentionPolicy())
    ) {
      return null
    }
    const committed = composerMentions()
    if (committed.length === 0) return null
    const activeSpaceMention = activeComposerContextMentions(
      composerText(),
      committed
    ).find(({ mention }) => mention.type === "space")
    if (!activeSpaceMention) return null
    return resolveSpaceScopeChipInfo(
      activeSpaceMention,
      cachedAccessibleSpaces(),
      activeSpaceContext()
    )
  })
  const clearSpaceScopeMention = (event: MouseEvent) => {
    const scope = visibleSpaceScope()
    if (!scope) return
    // The chip is about to disappear. A held Enter must not send the draft.
    if (event.detail === 0 && document.activeElement === event.currentTarget) {
      ignoreHeldKey()
      const editor = focusableComposer()
      if (editor) editor.focus({ preventScroll: true })
      else if (textAreaRef?.disabled) {
        // An upload can keep the editor disabled until after the chip unmounts.
        holdFocusWhileDropped(focusableComposer, { preventScroll: true })
      }
    }
    setComposerMentions((current) =>
      current.filter(({ mention }) => mention.type !== "space")
    )
    setComposerText(
      removeSpaceMentionFromText(composerText(), scope.displayToken)
    )
  }
  const composerForceExpanded = createMemo(() => {
    if (showUsageLimitCard()) return false
    if (isLiveDictating()) return true
    if (isVoiceRecording()) return false
    return (
      (!accountTransitionMasked() && hasBlockMarkdownSyntax(composerText())) ||
      hasComposerAttachments() ||
      visibleArtifactMentions().length > 0 ||
      !!visibleSpaceScope() ||
      (!accountTransitionMasked() && !!editingMessage()) ||
      (!accountTransitionMasked() &&
        !editingMessage() &&
        !temporaryComposerActive() &&
        !codeChromeActive() &&
        !!replyingTo()) ||
      (!accountTransitionMasked() && !!uploadProgress()) ||
      !!stopRequestHere() ||
      (!accountTransitionMasked() && failedSubmissionsHere().length > 0) ||
      !!composerWriteBlockedReason() ||
      !!codeThreadReplyBlockedReason() ||
      codeComposerActive() ||
      (!isDesktopViewport() &&
        (isContextMenuOpen() || isMobileModelPickerOpen()))
    )
  })
  // Kept apart from composerForceExpanded so the latch can tell whether the
  // suggestion, rather than the draft or another force, opened the card.
  const promptSuggestionForcesCard = createMemo(
    () =>
      !isVoiceRecording() &&
      !showUsageLimitCard() &&
      (promptSuggestionNeedsCard() || promptSuggestionCardLatch())
  )
  const sampleCompactSlotWidth = (
    textarea: ComposerTextElement | undefined
  ) => {
    if (!textarea || untrack(composerExpanded)) return
    const rect = textarea.getBoundingClientRect()
    if (rect.width <= 0) return
    const style = getComputedStyle(textarea)
    const padInline =
      (Number.parseFloat(style.paddingLeft) || 0) +
      (Number.parseFloat(style.paddingRight) || 0)
    const inner = rect.width - padInline
    if (inner > 40) measuredCompactSlotWidth = inner
  }
  createEffect(
    () =>
      [
        composerWidth(),
        showDictationButton(),
        composerFieldElement(),
        composerFontRevision(),
      ] as const,
    () => {
      measuredCompactSlotWidth = null
      expandedPrefix = null
      measuredComposerFont = null
    }
  )
  createEffect(
    () =>
      [
        composerText(),
        composerWidth(),
        composerFieldElement(),
        showDictationButton(),
        composerForceExpanded(),
        isVoiceRecording(),
        isLiveDictating(),
        promptGhostDraft(),
        promptSuggestionForcesCard(),
        composerFontRevision(),
      ] as const,
    ([
      draft,
      width,
      textarea,
      hasMic,
      forced,
      recording,
      dictating,
      ghost,
      suggestionForced,
    ]) => {
      const text = ghost || draft
      if (recording && !dictating) {
        expandedPrefix = null
        if (untrack(composerExpanded)) setComposerExpanded(false)
        return
      }
      const prev = untrack(composerExpanded)
      const isForced = forced || suggestionForced
      // One character always fits in the compact slot. Measuring it would
      // force layout in the middle of the first keypress, when the most styles
      // are stale. The second character measures a settled page.
      if (draft.length === 1 && draft !== "\n" && !prev && !isForced && !ghost)
        return
      const needsWidthMeasure = (value: string, force: boolean) =>
        !force && value.length > 0 && !value.includes("\n")
      const shouldMeasure =
        needsWidthMeasure(text, isForced) ||
        ((ghost || suggestionForced) && needsWidthMeasure(draft, forced))
      if (!prev && measuredCompactSlotWidth === null && shouldMeasure) {
        sampleCompactSlotWidth(textarea)
      }
      const compactSlotWidth =
        measuredCompactSlotWidth ??
        estimateCompactInlineSlotWidth(width ?? 358, hasMic)
      const staysExpandedByPrefix =
        prev &&
        !isForced &&
        !text.includes("\n") &&
        expandedPrefix !== null &&
        expandedPrefix.slotWidth === compactSlotWidth &&
        text.length >= expandedPrefix.text.length &&
        text.startsWith(expandedPrefix.text)
      if (staysExpandedByPrefix) return
      if (measuredComposerFont === null && textarea && shouldMeasure) {
        measuredComposerFont = readComposerFontMetrics(textarea)
      }
      const measuredTextWidth = needsWidthMeasure(text, isForced)
        ? measureComposerTextWidth(text, textarea, measuredComposerFont)
        : 0
      const next = resolveComposerExpanded({
        text,
        measuredTextWidth,
        compactSlotWidth,
        wasExpanded: prev,
        forceExpanded: isForced,
      })
      if (!next) {
        expandedPrefix = null
      } else if (
        !isForced &&
        !text.includes("\n") &&
        (expandedPrefix === null ||
          expandedPrefix.slotWidth !== compactSlotWidth ||
          text.length < expandedPrefix.text.length)
      ) {
        expandedPrefix = { text, slotWidth: compactSlotWidth }
      }
      // Latch only when the suggestion is what opened the card: the draft and
      // every other force alone would have left the pill compact.
      if (
        !prev &&
        next &&
        (ghost || suggestionForced) &&
        !untrack(promptSuggestionCardLatch) &&
        !resolveComposerExpanded({
          text: draft,
          measuredTextWidth: needsWidthMeasure(draft, forced)
            ? measureComposerTextWidth(draft, textarea, measuredComposerFont)
            : 0,
          compactSlotWidth,
          wasExpanded: prev,
          forceExpanded: forced,
        })
      )
        setPromptSuggestionCardLatch(true)
      if (next === prev) return
      // Code replaces the composer controls. A FLIP snapshot of the old
      // chat controls forces layout for elements that are leaving the page.
      const snap = untrack(codeComposerActive)
        ? null
        : captureComposerMorph(composerBodyRef)
      setComposerExpanded(next)
      queueMicrotask(() => {
        playComposerMorph(snap)
        if (!next) sampleCompactSlotWidth(textAreaRef)
        if (
          textAreaRef &&
          !untrack(showUsageLimitCard) &&
          !untrack(isDesktopViewport)
        ) {
          publishComposerGrowth(textAreaRef)
        }
      })
    }
  )
  // A growing draft rises over the bottom of the feed instead of shrinking it
  // (DITTO-2180): the phone stylesheet lifts the command region by this much
  // and adds it to the feed's bottom reserve, so .messages-scroll-view keeps
  // its clientHeight and the latest row still ends above the composer.
  const publishComposerGrowth = (
    textarea: ComposerTextElement,
    fromResizeObserver = false
  ) => {
    const feed = textarea.closest<HTMLElement>(".chat-feed-container")
    if (!feed) return
    if (
      !fromResizeObserver &&
      !untrack(composerExpanded) &&
      !untrack(hasComposerAttachments) &&
      !untrack(isVoiceRecording)
    ) {
      if (feed.style.getPropertyValue("--composer-growth") !== "0px")
        feed.style.setProperty("--composer-growth", "0px")
      return
    }
    const form = composerBodyRef
    if (form && form.offsetHeight > 0) {
      if (
        !untrack(composerExpanded) &&
        !untrack(isVoiceRecording) &&
        !untrack(composerText)
      ) {
        measuredCompactFormHeight = form.offsetHeight
      }
      const restForm =
        measuredCompactFormHeight ??
        (Number.parseFloat(getComputedStyle(textarea).minHeight) || 44) + 8
      const growth = `${Math.max(0, Math.round(form.offsetHeight - restForm))}px`
      if (feed.style.getPropertyValue("--composer-growth") !== growth)
        feed.style.setProperty("--composer-growth", growth)
      return
    }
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
              if (!isDesktopViewport()) publishComposerGrowth(textarea, true)
            })
      observer?.observe(textarea)
      if (composerBodyRef) observer?.observe(composerBodyRef)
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
      [
        composerFieldElement(),
        composerText(),
        showUsageLimitCard(),
        composerExpanded(),
        hasComposerAttachments(),
        isDesktopViewport(),
      ] as const,
    ([textarea, , blocked, , , desktop]) => {
      if (textarea && !blocked && !desktop) publishComposerGrowth(textarea)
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
    options: ComposerSubmitOptions = {}
  ): Promise<ComposeSubmitReceipt> => {
    if (event) event.preventDefault()
    if (isLiveDictating()) {
      return {
        status: "blocked",
        reason: "Finish live dictation before sending.",
      }
    }
    flushDictationWrapUp()
    if (
      !isCurrentPrincipal() ||
      appliedAccountScope() !== activeComposerAccountScope() ||
      (textAreaRef?.isConnected && !composerFieldBelongsToActiveAccount())
    )
      return { status: "blocked", reason: "The account is still switching." }
    // Consent first (consentHold): the chat's own composer is replaced while
    // the card waits; this holds for every other composer too. Offline, the
    // Terms may just be unread, so say what is really in the way.
    const consentHeld = consentHold()
    if (consentHeld)
      return (
        offlineSendBlock([...images(), ...documents(), ...audios()]) ??
        consentHeld
      )
    const flagOnAtEntry = singleSendGuardEnabled()
    if (
      guardedSubmitEntryCount > 0 ||
      (flagOnAtEntry && (activeSubmitEntryCount > 0 || submitInFlight))
    ) {
      return { status: "blocked", reason: "A message is already being sent." }
    }
    const singleSendGuard = flagOnAtEntry
    activeSubmitEntryCount += 1
    setSubmitActive(true)
    if (singleSendGuard) {
      guardedSubmitEntryCount += 1
      setSubmitLocked(true)
    }
    try {
      return await runHandleSubmit(options, singleSendGuard)
    } finally {
      activeSubmitEntryCount = Math.max(0, activeSubmitEntryCount - 1)
      if (activeSubmitEntryCount === 0) setSubmitActive(false)
      if (singleSendGuard) {
        guardedSubmitEntryCount = Math.max(0, guardedSubmitEntryCount - 1)
        if (guardedSubmitEntryCount === 0) {
          setSubmitLocked(false)
        }
      }
    }
  }

  // A send started offline cannot reach the server, so refuse it before the
  // draft leaves the box. Dispatching it anyway drew the message and a Stop
  // button for a reply that could not start, then ended in "Couldn't confirm
  // your message was sent" (DITTO-4051). Attachments still uploading keep
  // their own explanation of what happens to them.
  const offlineSendBlock = (
    attachments: Array<string | File>
  ): ComposeSubmitReceipt | null => {
    if (typeof navigator === "undefined" || navigator.onLine !== false)
      return null
    const reason = composerAttachmentUploads.hasPending(attachments)
      ? t(
          msg(
            "You're offline. Your attachments will finish uploading when you reconnect; send again then."
          )
        )
      : t(
          msg(
            "You're offline. Your message is still in the box; send it when you reconnect."
          )
        )
    toast.error(reason, { id: "composer-offline" })
    return { status: "blocked", reason }
  }

  const runHandleSubmit = async (
    options: ComposerSubmitOptions,
    singleSendGuard: boolean
  ): Promise<ComposeSubmitReceipt> => {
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
    if (validatingDocuments())
      return {
        status: "blocked",
        reason: t(msg("Files are still being checked.")),
      }
    const codeReplyBlocked = codeThreadReplyBlockedReason()
    if (codeReplyBlocked) {
      toast.info(codeReplyBlocked)
      return { status: "blocked", reason: codeReplyBlocked }
    }
    // Keep the draft and attachments mounted until the user explicitly sends again.
    if (
      walletFirst() &&
      !selectedModelBYOKEnabled() &&
      (userBalance() ?? 1) <= 0
    ) {
      openCheckout()
      return { status: "blocked", reason: "Add credits to continue." }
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
      const offlineBlocked = offlineSendBlock([
        ...attachments.images,
        ...attachments.documents,
        ...attachments.audios,
      ])
      if (offlineBlocked) return offlineBlocked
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
    // Never interpret a replay, an edit or an agent-authored card answer as
    // authorization to start a native import. Only consume this draft's text.
    if (
      historyChat &&
      !pinnedTargetThreadID &&
      !submittedGenUIAction &&
      !submittedGenUIMeta &&
      !messageEdit &&
      !submittedCodeThreadID &&
      !options.voiceAgent
    ) {
      const intent = historyImportIntent(submittedMessageText)
      if (intent) {
        const block = (reason: string) => {
          toast.info(reason)
          return { status: "blocked" as const, reason }
        }
        if (!historyScope()) return block(historyBlocked())
        if (mentionsSkillImport(submittedMessageText))
          return block(separateHistory())
        if (intent.incomplete) return block(incompleteHistory())
        if (
          images().length ||
          audios().length ||
          documents().length ||
          replyingTo() ||
          composerMentions().length
        ) {
          return block(
            t(
              msg(
                "Import history separately from other attachments, mentions and replies."
              )
            )
          )
        }
        if (
          !historyChat.present(
            intent,
            intent.file ? "" : submittedMessageText.trim()
          )
        ) {
          return block(historyBusy())
        }
        setComposerText("")
        return { status: "started" }
      }
    }
    let messageEditDeleted = false
    let restoreDraftBehindEdit: (() => void) | null = null
    // On the legacy /prompt path without chat commands, block editing a sent
    // message while the active agent is still responding; non-edit follow-ups
    // proceed directly through /prompt instead of stranding in a clientless queue.
    if (
      !usesBackendQueueScheduler() &&
      messageEdit &&
      !codeComposerActive() &&
      (isActiveAgentStreamingForQueueing() ||
        activeRunningMessages().length > 0)
    ) {
      toast.info(
        t(
          msg("Wait for the current response to finish before saving the edit.")
        )
      )
      return {
        status: "blocked",
        reason: "Wait for the current response before saving this edit.",
      }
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
      submittedMessageText.trim() === "" &&
      images().length === 0 &&
      documents().length === 0 &&
      audios().length === 0
    ) {
      return { status: "blocked", reason: "There is no message to send." }
    }
    const offlineBlocked = offlineSendBlock([
      ...images(),
      ...documents(),
      ...audios(),
    ])
    if (offlineBlocked) return offlineBlocked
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
    const target = chatableActiveGraphTarget(graph)
    if (!target) {
      if (graph.status === "loading") {
        toast.info(t(msg("Loading your workspace — try again in a moment.")))
      } else if (graph.ready && !activeGraphCanChat(graph)) {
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
    const effectiveTargetThreadID = pinnedTargetThreadID ?? activeThreadId()
    const draftForMainCheck = pendingAgentThread()
    if (
      !graph.canWrite &&
      ((draftForMainCheck?.main ??
        isMainThreadTarget(effectiveTargetThreadID, graph.kgID)) ||
        draftForMainCheck?.continueMain)
    ) {
      toast.error(
        t(
          msg(
            "This workspace is chat-only: switch to your private thread to send."
          )
        )
      )
      return {
        status: "blocked",
        reason: "Chat-only workspace cannot write the Space Main thread.",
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

    if (
      !messageEdit &&
      !temporaryComposerActive() &&
      !codeChromeActive() &&
      replyingTo()?.available === false
    ) {
      const reason = t(
        msg(
          "That message is no longer available to reply to. Clear the reply or choose another message."
        )
      )
      setReplyTargetError(reason)
      return {
        status: "blocked",
        reason,
      }
    }

    let submissionRevision = observeComposerRevision()
    const initialSubmissionRevision = submissionRevision
    const initialDraftScope = actionDraftScope()
    const submittedReplyDraft =
      !messageEdit && !temporaryComposerActive() && !codeChromeActive()
        ? replyingTo()
        : null
    const submittedReplyRef = replyDraftToRef(submittedReplyDraft)
    const submittedReplyResolved = submittedReplyDraft
      ? replyDraftToResolved(submittedReplyDraft)
      : undefined
    const submittedDraft: RollbackData = {
      messageText: submittedMessageText,
      images: [...images()],
      documents: [...documents()],
      audios: [...audios()],
      replyTo: submittedReplyDraft ? { ...submittedReplyDraft } : null,
    }
    const submittedMentions = [...composerMentions()]
    let submittedSerializedMessageText = submittedMessageText
    let submittedContextMentions: PromptContextMention[] = []
    let submittedStructuredMentions: MessageMention[] = []
    let mentionPrepCompleted = false
    try {
      // Before anything changes: no upload, no deleted original of an edit, no
      // emptied field. What is sent is what was there when Send was pressed.
      if (!graph.kgID && isSharedOwnerPending(effectiveTargetThreadID)) {
        submitInFlight = true
        const shown = await sharedAgentNoteWasShown(
          effectiveTargetThreadID,
          () => graph.kgID,
          t
        )
        if (!shown)
          return {
            status: "blocked",
            reason: "Read the note above the message field, then send again.",
          }
        if (
          composerDisposed ||
          !isCurrentPrincipal() ||
          authUser()?.uid !== userID ||
          editingMessage() !== messageEdit ||
          // A card's answer goes to its own chat, whichever is open.
          (pinnedTargetThreadID
            ? activeGraph().alias !== graph.alias
            : actionDraftScope() !== initialDraftScope)
        )
          return { status: "blocked", reason: "The chat changed meanwhile." }
      }
      // If a restored draft containing an `@mention` is submitted before the
      // lazy agent catalog has finished loading on a cold cache, wait briefly
      // for it so rehydration resolves structured mention IDs instead of sending
      // literal `@Name` text. Acquire `submitInFlight` before awaiting so a
      // second Enter press during the wait cannot queue a duplicate billed turn.
      if (
        agentMentionsEnabled() &&
        hasMentionTriggerToken(submittedMessageText) &&
        (mentionAgents.status === "pending" || mentionAgents.status === "error")
      ) {
        submitInFlight = true
        await Promise.race([
          mentionAgents.refetch().catch(() => undefined),
          new Promise<void>((resolve) => setTimeout(resolve, 1500)),
        ])
        if (
          composerDisposed ||
          !isCurrentPrincipal() ||
          authUser()?.uid !== userID
        ) {
          return {
            status: "blocked",
            reason: "Workspace state changed before the message could be sent.",
          }
        }
      }
      const liveAddressableCatalog = addressableMentionOptions()
      const seenCatalogKeys = new Set(liveAddressableCatalog.map((i) => i.key))
      const submittedMentionCatalog = [
        ...liveAddressableCatalog,
        ...mentionItems().filter((i) => !seenCatalogKeys.has(i.key)),
      ]
      // If a draft containing `@AgentName` was restored across a reload,
      // rehydrate display-token mentions from the live agent/member catalog so
      // the turn still sends structured mention IDs and serialized tokens even
      // when the `@` picker was never opened after reload.
      const rehydratedDisplayMentions = agentMentionsEnabled()
        ? rehydrateDisplayMentions(
            submittedMessageText,
            displayMentionCandidates(),
            submittedMentions
          )
        : []
      const spaceMentionsAllowed =
        spaceMentionsEnabled() &&
        mentionAllowedByPolicy({ kind: "space", id: "" }, mentionPolicy())
      const flagFilteredSubmittedMentions = spaceMentionsAllowed
        ? submittedMentions
        : submittedMentions.filter((m) => m.mention.type !== "space")
      const hasActiveSubmittedSpaceMention = activeComposerContextMentions(
        submittedMessageText,
        flagFilteredSubmittedMentions
      ).some((m) => m.mention.type === "space")
      const agentCatalogReady =
        !agentMentionsEnabled() ||
        (mentionAgents.status !== "pending" && mentionAgents.status !== "error")
      const rehydratedSpaceMentions =
        spaceMentionsAllowed &&
        agentCatalogReady &&
        !codeChromeActive() &&
        !temporaryComposerActive() &&
        !hasActiveSubmittedSpaceMention
          ? rehydrateSpaceMentions(
              submittedMessageText,
              cachedAccessibleSpaces(),
              activeSpaceContext(),
              new Set(
                liveAddressableCatalog.flatMap((item) => {
                  const vals = [item.label, item.displayLabel ?? ""]
                    .map((v) => v.trim().replace(/^@+/, "").toLowerCase())
                    .filter(Boolean)
                  return vals
                })
              )
            )
          : []
      const effectiveSubmittedMentions = [
        ...rehydratedDisplayMentions,
        ...rehydratedSpaceMentions,
      ].reduce(
        (acc, added) => addComposerMention(acc, added),
        flagFilteredSubmittedMentions
      )
      // Consent can stay open while the user edits another draft. Resolve this
      // turn's display tokens and trusted context from its original snapshot.
      submittedSerializedMessageText = serializeComposerMentions(
        submittedMessageText,
        effectiveSubmittedMentions
      )
      submittedContextMentions = contextMentionsForMessage(
        submittedMessageText,
        effectiveSubmittedMentions,
        submittedMentionCatalog
      )
      submittedStructuredMentions = extractStructuredMentions(
        submittedContextMentions
      )
      mentionPrepCompleted = true
    } finally {
      if (!mentionPrepCompleted) {
        submitInFlight = false
      }
    }
    const submissionAccountVersion = accountScopedStateVersion()
    const submissionAccountActive = () =>
      isCurrentPrincipal() &&
      authUser()?.uid === userID &&
      accountScopedStateVersion() === submissionAccountVersion
    const sameSubmissionAccount = () =>
      !composerDisposed && submissionAccountActive()
    // Where this message's draft belongs, once the composer gave it up.
    let submittedDraftIdentity = ""
    const sameSubmissionScope = () =>
      sameSubmissionAccount() &&
      composerRevisions.sameScope(submissionRevision, observeComposerRevision())
    const ownedSubmission: ActiveSubmission = {
      revision: submissionRevision,
      data: submittedDraft,
      mentions: submittedMentions,
      ...(messageEdit ? { edit: messageEdit } : {}),
      dispatched: false,
      consumed: false,
      pairID: "",
    }
    activeSubmission = ownedSubmission
    submitInFlight = true
    // A move belongs to the send that made it, never to a later one.
    createdThreadDraftMove = null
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
    // Client idempotency key for the active interactive submission; kept in
    // outer scope so the unknown-outcome catch path can bind it for resend.
    let submittedClientMessageID = ""
    let reusedUnconfirmedResend = false
    // Frames the server sends about this turn, which prove it accepted the
    // turn even when the command's answer is lost or a later step throws
    // (DITTO-2541). Set at dispatch; disposed in `finally`.
    let turnAcceptance: TurnAcceptanceWatch | null = null
    let unsubscribeQueueCache: (() => void) | null = null
    const disposeAcceptanceWatch = () => {
      unsubscribeQueueCache?.()
      unsubscribeQueueCache = null
      turnAcceptance?.dispose()
    }
    // Snapshot of the flag at submission start so SSE, grace, reconcile, and
    // cleanup paths stay consistent for one submission even if features refetch
    // mid-flight.
    const guardEnabledAtDispatch = finishedStreamDraftGuardEnabled()
    // Recovery card id if an unconfirmed send was retained instead of put
    // directly back into the composer.
    let retainedFailedSubmissionID: number | null = null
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
      if (isOptimisticAgentId(targetThreadId)) {
        const optimisticId = targetThreadId!
        let resolvedSession: { id: string } | null = null
        try {
          resolvedSession = await awaitOptimisticAgentCreation(optimisticId)
        } catch {
          retainFailedSubmission(
            submissionRevision,
            submittedDraft,
            submittedMentions
          )
          return {
            status: "failed",
            reason: "Agent creation failed before your message could be sent.",
          }
        }
        if (
          !resolvedSession ||
          !sameSubmissionAccount() ||
          !chatableActiveGraphTargetMatches(target, activeGraph())
        ) {
          retainFailedSubmission(
            submissionRevision,
            submittedDraft,
            submittedMentions
          )
          return {
            status: "blocked",
            reason:
              "The chat target changed before the message was sent. Your original draft is kept for recovery.",
          }
        }
        targetThreadId = resolvedSession.id
        if (activeThreadId() === optimisticId) {
          setActiveThreadId(resolvedSession.id)
        }
      }
      // A thread started from an agent's write icon is created only now, on
      // the first message, so abandoned composers never leave empty threads.
      const pendingAgent = pendingAgentThread()
      // This send uses up that target. It stays set until the turn is on
      // screen, so Home never sees a moment with neither target nor thread.
      let consumesPendingAgent = false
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
        !foldThreadsEnabled() &&
        messageText.trim().length > 0
      ) {
        const placement = await homePlacementPrefetch.take({
          agentId: pendingAgent.agentId,
          message: messageText,
          kgID: target.kgID,
        })
        if (
          !sameSubmissionAccount() ||
          !chatableActiveGraphTargetMatches(target, activeGraph()) ||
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
          consumesPendingAgent = true
          void refreshSessionsKeepingDirectoryPages(queryClient)
        } else if (!draftWritesMain) {
          // Main already has a conversation. Its thread is known unless Main
          // has no row yet, and then the branches below keep their behavior.
          const mainThread = composerSurfaces.mainDraftMainThread()
          if (mainThread !== undefined) {
            homePlacement = "main"
            placedChatName = mainAgentDisplayName(pendingAgent.agentName)
            targetThreadId = mainThread
            consumesPendingAgent = true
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
          consumesPendingAgent = true
          // Through the alias the send may create Main's directory row.
          if (!mainThread) {
            void refreshSessionsKeepingDirectoryPages(queryClient)
            queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
          }
        }
      }
      // Home and old /chat/main links can address a Space's Main before its
      // directory metadata has loaded. Resolve that alias before uploads,
      // optimistic rows and stream subscriptions capture a different chat ID.
      // Students in a Space may only post in their own private per-member
      // thread. If a student submits while still landing on the Space root or
      // an agent's shared main thread, resolve (create or reuse) their private
      // thread first instead of sending to the shared thread.
      if (
        target.kgID &&
        activeGraphIsStudent(graph) &&
        isStudentSharedThreadId(
          targetThreadId,
          sidebarAgents(),
          threadSessions(),
          target.kgID,
          threadsDirectoryPending?.() ?? false
        )
      ) {
        const studentAgent = pickStudentTargetAgent(
          pendingAgent?.agentId ?? targetThreadId,
          sidebarAgents()
        )
        if (!studentAgent) {
          toast.error(
            t(msg("No agent is available to chat with in this Space yet."))
          )
          return {
            status: "blocked",
            reason: "No agent available for student private thread.",
          }
        }
        const existingPrivate = findStudentPrivateSessionForAgent(
          studentAgent.id,
          threadSessions(),
          target.kgID
        )
        if (existingPrivate) {
          targetThreadId = existingPrivate.id
          registerThreadMetadata(existingPrivate, [studentAgent])
          composerSurfaces.openThread(existingPrivate.id)
        } else {
          const ensured = await ensureStudentPrivateThread(
            target.kgID,
            studentAgent.id
          )
          if (
            !sameSubmissionAccount() ||
            !chatableActiveGraphTargetMatches(target, activeGraph())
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
              reason: "The chat target changed before the message was sent.",
            }
          }
          if (ensured.err || !ensured.ok) {
            notifyError(ensured.err, t, {
              operation: t(msg("Couldn't start your private chat")),
              where: "Chat composer",
            })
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
              reason: "Couldn't start your private chat.",
            }
          }
          targetThreadId = ensured.ok.id
          registerThreadMetadata(ensured.ok, [studentAgent])
          composerSurfaces.openThread(ensured.ok.id)
          void refreshSessionsKeepingDirectoryPages(queryClient)
          queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
          queryClient.invalidateQueries({
            queryKey: ["chatAgentThreads", studentAgent.id],
          })
        }
      } else if (
        target.kgID &&
        (targetThreadId === MAIN_SESSION_ID ||
          (!targetThreadId &&
            (!pendingAgent ||
              draftWritesMain ||
              continuesMain ||
              homePlacement === "main")))
      ) {
        if (!graph.canWrite) {
          toast.error(
            t(
              msg(
                "This workspace is chat-only: switch to your private thread to send."
              )
            )
          )
          return {
            status: "blocked",
            reason: "Chat-only workspace cannot write the Space Main thread.",
          }
        }
        const resolvingThread = activeThreadId()
        const resolvingDraft = pendingAgentThread()
        const ensured = await ensureSpaceMain(userID, target.kgID)
        if (
          !sameSubmissionAccount() ||
          !chatableActiveGraphTargetMatches(target, activeGraph()) ||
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
        | [
            {
              conversationStart?: ConversationStart
              voiceAgent?: true
              replyTo?: ResolvedMessageReply
            },
          ] =
        conversationStart || voiceAgent || submittedReplyResolved
          ? [
              {
                ...(conversationStart ? { conversationStart } : {}),
                ...(voiceAgent ? { voiceAgent: true as const } : {}),
                ...(submittedReplyResolved
                  ? { replyTo: submittedReplyResolved }
                  : {}),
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
        consumesPendingAgent = true
        void refreshSessionsKeepingDirectoryPages(queryClient)
        queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
      } else if (pendingAgent && !targetThreadId) {
        // A send that failed after creating (an upload, say) left this target
        // open with its text; sending again uses the thread it made.
        const reused = createdPendingThreads.get(pendingAgent)
        const created =
          reused?.kgID === target.kgID
            ? { ok: reused.thread, err: undefined }
            : await createChatAgentThread(pendingAgent.agentId, {}, target.kgID)
        if (created.err || !created.ok) {
          toast.error(
            created.err?.message || t(msg("Couldn't start a new thread."))
          )
          return { status: "blocked", reason: "Couldn't start a new thread." }
        }
        if (
          !sameSubmissionAccount() ||
          !chatableActiveGraphTargetMatches(target, activeGraph()) ||
          pendingAgentThread() !== pendingAgent
        ) {
          return {
            status: "blocked",
            reason: "The chat target changed before the message was sent.",
          }
        }
        targetThreadId = created.ok.id
        historyChat?.created(pendingAgent, userID, targetThreadId)
        consumesPendingAgent = true
        createdPendingThreads.set(pendingAgent, {
          kgID: target.kgID,
          thread: created.ok,
        })
        registerThreadMetadata(created.ok)
        if (!target.kgID) confirmOwnThread(targetThreadId)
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
        void refreshSessionsKeepingDirectoryPages(queryClient)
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
          submittedMentions,
          (id) => {
            retainedFailedSubmissionID = id
          }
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
          !chatableActiveGraphTargetMatches(target, activeGraph())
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
          !chatableActiveGraphTargetMatches(target, activeGraph())
        ) {
          throw new WorkspaceChangedDuringSubmitError()
        }

        submittedDraftIdentity = actionDraftIdentity()
        if (messageEdit) {
          let result: Awaited<ReturnType<typeof deleteConversation>>
          try {
            result =
              messageEdit.kgID !== undefined
                ? await deleteConversation(messageEdit.pairID, messageEdit.kgID)
                : await deleteConversation(messageEdit.pairID)
          } catch (error) {
            throw new MessageEditDeletionError(error, false)
          }
          if (result instanceof Error || !result.success) {
            const originalGone = await isMessageGone(
              result,
              messageEdit.pairID,
              { kgID: messageEdit.kgID, sessionID: messageEdit.agentID }
            )
            throw new MessageEditDeletionError(result, originalGone)
          }

          // The composer is another account's now, and let go of this edit.
          if (!submissionAccountActive()) {
            messageEditDeleted = true
            throw new WorkspaceChangedDuringSubmitError()
          }

          // The destructive half happens only after consent and uploads have
          // succeeded. Finish the edit before clearing the composer so the
          // normal draft is cleared exactly like an ordinary successful send.
          //
          // Opening another page or chat and coming back ends this send's
          // claim on the box. If the box still holds just this edit, take the
          // claim up again, or the sent text would stay behind as a draft.
          const current = observeComposerRevision()
          if (
            !composerRevisions.sameScope(submissionRevision, current) &&
            editingMessage() === messageEdit &&
            message() === submittedMessageText &&
            images().length === submittedDraft.images.length &&
            documents().length === submittedDraft.documents.length &&
            audios().length === submittedDraft.audios.length
          ) {
            submissionRevision = current
            ownedSubmission.revision = current
          }
          restoreDraftBehindEdit = finishMessageEdit(messageEdit, {
            message: submittedMessageText,
            images: submittedDraft.images,
            documents: submittedDraft.documents,
            audios: submittedDraft.audios,
          })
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
          if (
            composerRevisions.ownsField(
              submissionRevision,
              consumeRevision,
              "replyTo"
            )
          )
            clearMessageReply()
        }
        // The recovery lease must describe the cleared draft, not the sent one.
        flush()
        ownedSubmission.consumed = true
        // Auto-restoration is allowed only if no newer draft ever intervened.
        if (wholeDraftOwned) {
          submissionRevision = observeComposerRevision()
          ownedSubmission.revision = submissionRevision
        }
        // The draft set aside for an edit is newer than what was just sent:
        // if the send fails, the edit is kept for recovery beside it.
        restoreDraftBehindEdit?.()
        flush()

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
          // The name is for this local copy only: the backend writes a title for
          // a picture that arrives without one, and saves it with the message.
          ...uploadedImageURIs.map((u, i) => {
            const originalFilename = getUploadLabel(
              submittedDraft.images[i]!,
              ""
            )
            return {
              type: "image" as const,
              content: u,
              ...(originalFilename && { originalFilename }),
            }
          }),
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
        // When resending an unchanged draft restored after an unconfirmed send
        // within TURN_RECONCILE_MS, reuse the original clientMessageID once so
        // backend EnqueueAgentChatMessage deduplicates while the first row is
        // still queued, and dispose the earlier late-acceptance watch so it
        // cannot match the resend's frames or apply an earlier held Stop.
        const matchingUnconfirmedResend =
          singleSendGuard &&
          !messageEdit &&
          !submittedGenUIAction &&
          unconfirmedResendKey !== null &&
          unconfirmedResendKey.scope === initialDraftScope &&
          composerRevisions.owns(
            unconfirmedResendKey.revision,
            initialSubmissionRevision
          )
            ? unconfirmedResendKey
            : null
        unconfirmedResendKey = null
        if (matchingUnconfirmedResend) {
          reusedUnconfirmedResend = true
          matchingUnconfirmedResend.disposeWatch?.()
        }
        const interactiveClientMessageID =
          matchingUnconfirmedResend?.clientMessageID ?? newClientMessageID()
        submittedClientMessageID = interactiveClientMessageID
        let optimisticPairID = ""
        options.onSending?.()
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
        // A new thread opens even if the person has typed on since pressing
        // Send: its first message must be seen. That text goes with them.
        const opensCreatedThread =
          consumesPendingAgent &&
          pendingAgentThread() === pendingAgent &&
          createdPendingThreads.get(pendingAgent!)?.thread.id === targetThreadId
        if (
          shouldActivateTargetThread &&
          (opensCreatedThread
            ? sameSubmissionScope()
            : composerRevisions.owns(
                submissionRevision,
                observeComposerRevision()
              ))
        ) {
          const beforeActivation = observeComposerRevision()
          const mayTransferDraft = composerRevisions.owns(
            submissionRevision,
            beforeActivation
          )
          const typedSince = opensCreatedThread ? message() : ""
          const attachedSince = opensCreatedThread
            ? { images: images(), documents: documents(), audios: audios() }
            : null
          const draftScopeBefore = actionDraftScope()
          if (typedSince) setMessage("")
          if (attachedSince) {
            setImages([])
            setDocuments([])
            setAudios([])
          }
          setActiveThreadId(targetThreadId, { invalidateConversations: false })
          // Opened from Home (a placed message, a new agent thread): leave Home
          // in the same step, or ChatFeed does it on the next flush when it
          // sees this turn's row, after the lease was taken (DITTO-2159).
          if (mainSurface() === "new-chat") requestMainAgent()
          flush()
          if (attachedSince) {
            setImages(attachedSince.images)
            setDocuments(attachedSince.documents)
            setAudios(attachedSince.audios)
          }
          if (typedSince) setMessage(typedSince)
          flush()
          if (mayTransferDraft) {
            submissionRevision = observeComposerRevision()
            ownedSubmission.revision = submissionRevision
          } else if (opensCreatedThread) {
            // The send follows its thread; the newer text stays the person's.
            submissionRevision = {
              ...observeComposerRevision(),
              revision: submissionRevision.revision,
              fields: submissionRevision.fields,
            }
            ownedSubmission.revision = submissionRevision
          }
          submittedDraftIdentity = actionDraftIdentity()
          if (opensCreatedThread)
            createdThreadDraftMove = {
              from: draftScopeBefore,
              to: actionDraftScope(),
            }
        }
        // The turn is on screen. Clearing the target any earlier left Home with
        // neither a target nor a thread while the send awaited, and Home moved
        // to Main or dropped the composer, aborting the send (DITTO-3043).
        // Not for a composer gone mid-send: its retry needs the same target.
        if (
          consumesPendingAgent &&
          pendingAgentThread() === pendingAgent &&
          (sameSubmissionScope() || activeThreadId() === targetThreadId)
        ) {
          clearPendingAgentThread()
          flush()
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
          !submittedGenUIAction &&
          !submittedReplyRef &&
          input.every((part) => part.type === "text")
            ? await provideCard(messageText)
            : null
        if (submitCancelled) {
          finishSubmissionWaiting()
          return { status: "cancelled", reason: "The send was cancelled." }
        }
        if (
          !sameSubmissionScope() ||
          !chatableActiveGraphTargetMatches(target, activeGraph())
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
          const graphForSubmit = activeGraph()
          if (
            !(await awaitSharedRegistryForPersonalThread(
              graphForSubmit.kgID,
              targetThreadId,
              () =>
                sameSubmissionScope() &&
                chatableActiveGraphTargetMatches(target, activeGraph())
            ))
          ) {
            throw new WorkspaceChangedDuringSubmitError()
          }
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
          turnAcceptance = watchTurnAcceptance(
            chatSocket.client(),
            interactiveClientMessageID,
            guardEnabledAtDispatch ? { observeSnapshots: true } : undefined
          )
          if (guardEnabledAtDispatch) {
            const queueQueryKey = chatQueueKey(
              userID,
              target.kgID,
              targetAgentID
            )
            const inspectQueueCache = () => {
              const cached =
                queryClient.getQueryData<ChatQueueState>(queueQueryKey)
              if (cached?.items?.length) {
                turnAcceptance?.observeQueueItems(cached.items)
              }
            }
            inspectQueueCache()
            unsubscribeQueueCache = queryClient
              .getQueryCache()
              .subscribe((event) => {
                if (event.type !== "updated" && event.type !== "added") return
                const key = event.query?.queryKey
                if (
                  !Array.isArray(key) ||
                  key.length !== queueQueryKey.length ||
                  queueQueryKey.some((part, i) => key[i] !== part)
                ) {
                  return
                }
                inspectQueueCache()
              })
          }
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
            user: submittedUser,
            topic: targetTopic,
            agentID: targetAgentID,
            graphID: target.kgID,
            allowRestFallback: true,
            waitForSocketAck: waitForEnqueueAck,
            input: {
              clientMessageID: interactiveClientMessageID,
              content,
              ...(submittedStructuredMentions.length > 0
                ? { mentions: submittedStructuredMentions }
                : {}),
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
                voiceAgent,
                !submittedCodeThreadID &&
                  chatSocketCapabilities().includes(CHAT_PROGRESS_CAPABILITY),
                submittedStructuredMentions,
                submittedReplyRef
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
          applyQueueCommandEvent(userID, result.event)
          if (result.command.disposition !== "starting") {
            // Steering behind an active turn: stay at Submitting until a frame
            // for this turn arrives, rather than reading idle between this ack
            // and the turn's stream.start.
            handOffSubmittingTurn(submittingToken, result.command.turnID)
          }
          if (result.command.disposition === "starting") {
            beginChatProgressTurn(targetAgentID, target.kgID, [
              result.command.turnID,
              interactiveClientMessageID,
            ])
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
        if (sameSubmissionAccount()) {
          beginChatProgressTurn(
            targetThreadId,
            target.kgID,
            interactiveClientMessageID
          )
        }
        try {
          await prompt({
            user: submittedUser ?? undefined,
            input,
            sessionId: targetThreadId,
            kgID: target.kgID,
            clientMessageID: interactiveClientMessageID,
            skipMemories: memoryRecallEnabled() ? undefined : true,
            omitLegacyToolStream:
              !submittedCodeThreadID &&
              chatSocketCapabilities().includes(CHAT_PROGRESS_CAPABILITY),
            memorySourceProviders: memorySourceProviders(),
            contextMentions,
            mentions: submittedStructuredMentions,
            a2uiAction: submittedGenUIAction,
            surfaceContext,
            conversationStart,
            voiceAgent,
            replyTo: submittedReplyRef,
            onOpen: () => {
              ownedSubmission.streamOpened = true
              // The server has the turn: a first message finishes
              // conversational onboarding (ConversationalOnboardingController).
              if (sameSubmissionAccount()) notePromptSent()
            },
            textCallback: (chunk) => {
              if (!sameSubmissionAccount()) return
              if (chunk.trim().length > 0) {
                pauseChatProgressForContent(
                  targetThreadId,
                  target.kgID,
                  interactiveClientMessageID
                )
              }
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
            onChatProgress: (progress) => {
              if (!sameSubmissionAccount()) return
              applyChatProgressEvent(
                targetThreadId,
                target.kgID,
                progress,
                interactiveClientMessageID
              )
            },
            onPairID: (id) => {
              if (!sameSubmissionAccount()) return
              ownedSubmission.pairFinalized = true
              placementPairIds.add(id)
              finalizeOptimisticMessage(id)
              // Legacy sends have no queue receipt to name the turn; record
              // under the real pair id (the optimistic id is already covered).
              if (submittedGenUIMeta) {
                recordGenUIProvenance(
                  [id, optimisticPairID],
                  submittedGenUIMeta
                )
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
        } finally {
          if (sameSubmissionAccount()) {
            clearChatProgress(targetThreadId, target.kgID, {
              suppressUntilStart: true,
              turnKey: interactiveClientMessageID,
            })
          }
        }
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
        // The account changed after the composer gave the message up, and the
        // message never left this device: it waits in its chat for the account
        // that wrote it. One that may have reached the server does not come
        // back, or it could be sent twice. A card's own answer is not a draft.
        if (
          !submissionAccountActive() &&
          (ownedSubmission.consumed || messageEditDeleted) &&
          (!ownedSubmission.dispatched ||
            error instanceof AccountTransitionPendingError) &&
          !submittedGenUIAction
        )
          rememberActionDraftRecovery({
            identity: submittedDraftIdentity,
            uid: userID,
            draft: submittedDraft.messageText,
            placed: "",
            images: submittedDraft.images,
            documents: submittedDraft.documents,
            audios: submittedDraft.audios,
            mentions: submittedMentions,
            replyTo: submittedDraft.replyTo,
          })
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
          restoreInputAfterError()
          const reason = error.originalGone
            ? releaseGoneEdit(messageEdit!)
            : isConnectionError(error.cause)
              ? t(
                  msg(
                    "Couldn't update that message. Check your connection and try again."
                  )
                )
              : t(
                  msg(
                    "Couldn't update that message. The original is unchanged."
                  )
                )
          toast.error(reason)
          finishSubmissionWaiting()
          receipt = { status: "failed", reason }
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
          if (walletFirst()) openCheckout()
          else setUsageLimitDialogOpen(true)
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
          !messageEditDeleted &&
          sameSubmissionAccount() &&
          guardEnabledAtDispatch &&
          !ownedSubmission.acked &&
          turnAcceptance?.accepted() == null &&
          (ownedSubmission.pairFinalized || ownedSubmission.streamOpened)
        ) {
          // The server accepted the prompt (opened the reply stream or already
          // finalized the persisted pair). Never fall through to
          // restoreInputAfterError() and put already-sent text back into the
          // composer. If the optimistic row is still pending, mark it
          // interrupted for inline Retry; if it was already finalized or
          // cleared by background completion, refetch history so the persisted
          // server row replaces any partial local copy.
          const interrupted = ownedSubmission.pairFinalized
            ? false
            : interruptOptimisticMessage({
                uid: userID,
                accountVersion: submissionAccountVersion,
                sessionId: targetAgentID,
                graphID: target.kgID,
                pendingMessageID: ownedSubmission.pairID,
              })
          console.error("❌ [SendMessage] Reply interrupted:", error)
          setRollbackData(null)
          finishSubmissionWaiting()
          if (!interrupted) {
            void refetchConversationHistory()
          }
          receipt = { status: "failed", reason: "The reply was interrupted." }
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
          const accepted = turnAcceptance?.accepted() ?? null
          const acceptedTerminal = Boolean(
            guardEnabledAtDispatch && accepted?.terminal
          )
          const acceptedTurnID =
            ownedSubmission.ackedTurnID ?? accepted?.turnID ?? null
          // A Stop pressed while the send was in flight is carried out on the
          // accepted turn below, which needs the turn to read as running here.
          // When no frame has named the turn yet, the Stop waits for one.
          const holdStop = !!ownedSubmission.stopOnAck && !acceptedTerminal
          if (!ownedSubmission.acked) {
            // A named turn takes over the row drawn at send. Without a name
            // (or when the background stream already finished), `finally`
            // discards the sending row by clientMessageID and the refetch
            // below shows the server's durable row: one row, never both.
            if (acceptedTurnID && adoptAcceptedTurn && !acceptedTerminal)
              adoptAcceptedTurn(acceptedTurnID)
            // The server has the turn here too: a first message finishes
            // conversational onboarding, as on the ack and stream-open paths.
            if (!ownedSubmission.streamOpened) notePromptSent()
            if (holdStop) {
              if (acceptedTurnID) setActiveCommandTurnID(acceptedTurnID)
              setThreadWaiting(targetAgentID, true, undefined, target.kgID)
              setIsWaitingForResponse(true)
            } else if (acceptedTerminal || sameSubmissionScope()) {
              // Nothing this send set up is waiting on the turn; its frames
              // own the feed's state from here.
              finishSubmissionWaiting()
            }
          } else if (acceptedTerminal) {
            // The turn was already acked and observed as terminal (for example
            // via snapshot or queue cache): release waiting state so the
            // thread does not stay busy if no separate terminal frame arrives.
            finishSubmissionWaiting()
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
              const namedTerminal = Boolean(
                guardEnabledAtDispatch && watch?.accepted()?.terminal
              )
              if (keepAcceptanceWatch) disposeAcceptanceWatch()
              if (!sameSubmissionAccount()) return
              if (!turnID || namedTerminal) {
                // This send marked its own thread waiting for the Stop. With no
                // turn to stop (or when the turn already ended while waiting
                // for its name), release that thread, wherever the reader went,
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
                if (namedTerminal) return
              }
              // This thread's waiting state was released above; a newer
              // send's is its own.
              carryOutHeldStop(turnID, heldScope)
            })()
          }
          if (acceptedTerminal) {
            if (accepted?.terminalOutcome === "failed") {
              receipt = {
                status: "failed",
                reason: "The reply failed.",
                ...(acceptedTurnID ? { turnID: acceptedTurnID } : {}),
              }
            } else if (accepted?.terminalOutcome === "canceled") {
              receipt = {
                status: "cancelled",
                reason: "The send was cancelled.",
                ...(acceptedTurnID ? { turnID: acceptedTurnID } : {}),
              }
            } else {
              receipt = {
                status: "completed",
                ...(acceptedTurnID ? { turnID: acceptedTurnID } : {}),
              }
            }
          } else {
            receipt = {
              status: "started",
              ...(acceptedTurnID ? { turnID: acceptedTurnID } : {}),
            }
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
          const resendClientMessageID = submittedClientMessageID
          let createdResendKey: typeof unconfirmedResendKey = null
          // Only arm one idempotent resend per original attempt (while the
          // first row may still be queued); never re-arm on a resend that
          // already reused the key so a non-queued backend conflict cannot trap
          // the user in a repeated "Couldn't confirm" loop.
          if (
            singleSendGuard &&
            !reusedUnconfirmedResend &&
            restored &&
            restoredRevision &&
            resendClientMessageID
          ) {
            createdResendKey = {
              scope: actionDraftScope(),
              revision: restoredRevision,
              clientMessageID: resendClientMessageID,
            }
            unconfirmedResendKey = createdResendKey
          }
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
            let watchSuperseded = false
            if (createdResendKey) {
              createdResendKey.disposeWatch = () => {
                watchSuperseded = true
                disposeAcceptanceWatch()
              }
            }
            void (async () => {
              const late = await watch.wait(TURN_RECONCILE_MS)
              if (watchSuperseded) return
              const lateTerminal = Boolean(
                guardEnabledAtDispatch && late?.terminal
              )
              const lateTurnID =
                late && holdStop && !lateTerminal && !late.turnID
                  ? await watch.named(HELD_STOP_NAME_WAIT_MS)
                  : (late?.turnID ?? null)
              if (watchSuperseded) return
              const lateNowTerminal = Boolean(
                lateTerminal ||
                (guardEnabledAtDispatch && watch.accepted()?.terminal)
              )
              disposeAcceptanceWatch()
              // Expire this resend key once the reconcile window ends (whether
              // confirmed late or timed out) so stale keys cannot loop.
              if (
                createdResendKey !== null &&
                unconfirmedResendKey === createdResendKey
              ) {
                unconfirmedResendKey = null
              }
              if (!sameSubmissionAccount()) return
              if (!late) {
                // Never confirmed: a Stop held for it says it found nothing
                // to stop, rather than vanishing.
                if (holdStop) carryOutHeldStop(null, heldScope)
                return
              }
              if (guardEnabledAtDispatch) {
                discardRetainedFailedSubmission(retainedFailedSubmissionID)
                retainedFailedSubmissionID = null
              }
              if (lateTurnID && adoptAcceptedTurn && !lateNowTerminal)
                adoptAcceptedTurn(lateTurnID)
              if (holdStop && !lateNowTerminal)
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
                clearMessageReply()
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

          const invalidReplyTarget = isInvalidReplyTargetError(error)
          // Deleted in another tab or on another device (DITTO-5440).
          const deleted = deletedChatFromError(error)
          if (deleted && sameSubmissionAccount()) {
            markChatDeleted(userID, target.kgID, targetAgentID, deleted)
            void refreshSessionsKeepingDirectoryPages(queryClient)
            queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
          }
          if (messageEditDeleted) {
            errorMessage = composerRevisions.owns(
              submissionRevision,
              observeComposerRevision()
            )
              ? t(
                  msg(
                    "The original message was removed, but the edit was not sent. Your revised text is back in the composer."
                  )
                )
              : t(
                  msg(
                    "The original message was removed, but the edit was not sent. Your revised text is kept in its chat, ready to restore."
                  )
                )
          } else if (deleted) {
            errorMessage =
              deleted === "agent"
                ? t(msg("This agent was deleted, so your message wasn't sent."))
                : t(msg("This chat was deleted, so your message wasn't sent."))
          } else if (invalidReplyTarget) {
            errorMessage = t(
              msg(
                "That message is no longer available to reply to. Clear the reply or choose another message."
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

          // The message may have been deleted in another tab or on another
          // device: bring the text back with its reply marked unavailable.
          if (invalidReplyTarget && submittedReplyDraft)
            submittedDraft.replyTo = unavailableReplyDraft(submittedReplyDraft)

          // Rollback optimistic message and restore the user's input
          const restoredResult = restoreInputAfterError()
          if (invalidReplyTarget && restoredResult === "full") {
            // Restoring the reply clears its error, so let that happen first.
            flush()
            setReplyTargetError(errorMessage)
          }
          finishSubmissionWaiting()
          if (!user.isLoading) {
            user.refetch()
          }
          receipt = { status: "failed", reason: errorMessage }
        }
      }
    } finally {
      if (!keepAcceptanceWatch) disposeAcceptanceWatch()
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

  const openDeletedChat = () =>
    accountTransitionMasked() || temporaryComposerActive() || codeChromeActive()
      ? undefined
      : deletedChat(authUser()?.uid, activeKgID(), activeThreadId())

  const leaveDeletedChat = () => {
    const uid = authUser()?.uid
    const kgID = activeKgID()
    const threadID = activeThreadId()
    if (!uid || kgID === undefined || !threadID) return
    if (editingMessage()) cancelMessageEdit()
    setMessage("")
    setComposerMentions([])
    setImages([])
    setDocuments([])
    setAudios([])
    clearMessageReply()
    // The draft is saved per chat: empty this one before leaving it.
    flush()
    setActiveThreadId(null)
    forgetDeletedChat(uid, kgID, threadID)
    scheduleTextareaFocusBurst()
  }

  // Cleanup blob URLs when component unmounts
  onCleanup(() => {
    unconfirmedResendKey?.disposeWatch?.()
    unconfirmedResendKey = null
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
        actionId,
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
              actionId,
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
      guardedSubmitEntryCount > 0 ||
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
    // An aside that creates the thread it was sent from (Live's first message
    // to a new agent) gives the draft back there, where the person now is.
    canRestoreAccountScope: (scope: string) =>
      !composerDisposed &&
      isCurrentPrincipal() &&
      (actionDraftScope() === scope ||
        (createdThreadDraftMove?.from === scope &&
          createdThreadDraftMove.to === actionDraftScope())),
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
    submit: (options?: ComposerSubmitOptions) =>
      handleSubmit(undefined, options),
  }
  const submitAside = async (
    text: string,
    options?: ComposerSubmitOptions,
    control?: LivePromptControl,
    attached?: AsideAttachments<string | File, File, File>
  ): Promise<ComposeSubmitReceipt> => {
    const scope = actionDraftScope()
    // Before the queue: a held aside never swaps the person's draft out.
    const heldBefore = consentHold()
    if (heldBefore) return heldBefore
    if (
      !(await sharedAgentNoteWasShown(
        options?.targetThreadID ?? activeThreadId(),
        knownKgID,
        t
      ))
    )
      return {
        status: "blocked",
        reason: "Read the note above the message field, then send again.",
      }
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
      return runAside(asideComposer, text, options, control, attached)
    })
  }
  onSettled(() => {
    const stopListening = onErrorFeedbackRequest(({ prompt }) =>
      submitAside(prompt)
    )
    return stopListening
  })
  onSettled(() => {
    const stopListening = onRetryReplyRequest(({ prompt, onSending }) =>
      submitAside(prompt, { onSending })
    )
    return stopListening
  })

  // Live Mode prompting an agent by voice: the same out-of-band submit, so the
  // message appears in the feed as the user's own and the draft survives.
  onSettled(() => {
    // Labelled "Voice Agent message" in the feed: it is the user's message,
    // but they did not type it (ditto-app#3910).
    // A tapped suggested reply is the person's own choice: no label.
    const stopListening = onLivePromptRequest(
      async ({ text, threadId, source, attachments }, control) => {
        const scope = actionDraftScope()
        const attached = attachments?.length
          ? await asideAttachments(attachments)
          : undefined
        // Checking a file takes a moment, and the account can change in it.
        if (attachments?.length && actionDraftScope() !== scope)
          return {
            status: "blocked",
            reason: "The account is still switching.",
          }
        // Sending the text without a file it is about would be a wrong message.
        if (attached === null)
          return { status: "blocked", reason: "A file could not be attached." }
        return submitAside(
          text,
          {
            ...(threadId ? { targetThreadID: threadId } : {}),
            voiceAgent: source === undefined || source === "voice",
          },
          control,
          attached
        )
      }
    )
    return stopListening
  })

  const attachmentCapabilities = (): AttachmentRoutingCapabilities => ({
    supportsImageInput: supportsImageInput(),
    supportsFileInput: supportsFileInput(),
    supportsAudioInput: supportsAudioInput(),
    docxEnabled: !!docxEnabled(),
    subtitlesEnabled: !!subtitlesEnabled(),
    // Only a composer that can recognise history exports lets plain JSON by.
    jsonInspected: Boolean(historyChat),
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
    const owner = activeComposerAccountScope()
    const ownsAccount = () =>
      !accountTransitionMasked() &&
      isCurrentPrincipal() &&
      owner === activeComposerAccountScope()
    const appendDocuments = routing.documents.length
      ? captureDocumentAttachmentTarget()
      : null
    const needsValidation = needsDocxValidation(routing.documents)
    const finishValidation = needsValidation ? beginDocumentValidation() : null
    try {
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

      const documents = needsValidation
        ? await validateDocxDocuments(routing.documents, (message) =>
            ownsAccount() ? toast.error(message) : undefined
          )
        : routing.documents
      if (!ownsAccount()) return
      if (documents.length > 0) {
        track("compose", { action: "attach", context: `document${suffix}` })
        appendDocuments?.(documents)
      }
    } finally {
      finishValidation?.()
    }
  }

  /** Files for an out-of-band message, or null when any one is refused. */
  const asideAttachments = async (
    files: File[]
  ): Promise<AsideAttachments<string | File, File, File> | null> => {
    const scope = actionDraftScope()
    const routing = routeAttachmentFiles(
      files,
      attachmentCapabilities(),
      (message) => toast.error(message)
    )
    reportAttachmentRoutingRejections(routing)
    const documents = needsDocxValidation(routing.documents)
      ? await validateDocxDocuments(routing.documents, (message) =>
          actionDraftScope() === scope && isCurrentPrincipal()
            ? toast.error(message)
            : undefined
        )
      : routing.documents
    const { images, audios } = routing
    const kept = images.length + audios.length + documents.length
    return kept === files.length ? { images, documents, audios } : null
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
    if (routing.subtitlesDisabledCount > 0) {
      toast.error(t(msg("Subtitle uploads are disabled for this account.")))
    }
    if (routing.docxDisabledCount > 0) {
      toast.error(
        t(msg("Word document support is not enabled for this account yet.")),
        { retention: "transient" }
      )
    }
    if (routing.unsupported.length > 0) {
      toast.error(
        t(
          msg(
            "Not supported: {{files}}. Supported types: images, audio, {{formats}}."
          ),
          {
            files: fileNamesForNotice(routing.unsupported, t),
            formats: supportedDocumentFormats(attachmentCapabilities()).join(
              ", "
            ),
          }
        ),
        { retention: "transient" }
      )
    }
  }

  /**
   * Files that may hold exported history, picked in a chat that can't import
   * it. Most people attaching a .zip aren't importing anything, so the notice
   * starts with what happened to their file.
   */
  const reportHistoryFilesNotAttached = (files: File[]) => {
    const capabilities = attachmentCapabilities()
    const unsupported = files.filter(
      (file) => !isAttachableText(file, capabilities)
    )
    const exports = files.filter((file) => isAttachableText(file, capabilities))
    if (unsupported.length > 0) {
      toast.error(
        t(
          msg(
            "Not supported: {{files}}. Supported types: images, audio, {{formats}}. To import chat history, open a private Main chat in your Personal Space."
          ),
          {
            files: fileNamesForNotice(unsupported, t),
            formats: supportedDocumentFormats(capabilities).join(", "),
          }
        ),
        { retention: "transient" }
      )
    }
    if (exports.length > 0) {
      toast.info(
        t(
          msg(
            "Not attached: {{files}}. To import chat history, open a private Main chat in your Personal Space."
          ),
          { files: fileNamesForNotice(exports, t) }
        )
      )
    }
  }

  const staleFileSelection = () =>
    toast.info(
      t(
        msg(
          "The account or chat changed. Choose the files again to attach them."
        )
      )
    )

  // The ordinary attachment queue starts uploading on selection, before
  // Send. Divert exports here, before size validation or any queue writes.
  const routePickedFiles = async (files: File[], source: "picker" | "drop") => {
    let ordinaryFiles = files
    if (historyChat && files.some(isHistoryFileCandidate)) {
      const account = activeComposerAccountScope()
      const scope = historyScope()
      const draft = composerScopeKey()
      const types = await Promise.all(files.map(detectHistoryFile))
      const index = types.findIndex((type) => type !== null)
      const skills = index >= 0 ? await Promise.all(files.map(isSkillFile)) : []
      if (
        composerDisposed ||
        !isCurrentPrincipal() ||
        accountTransitionMasked() ||
        account !== activeComposerAccountScope() ||
        draft !== composerScopeKey() ||
        scope !== historyScope()
      ) {
        staleFileSelection()
        return
      }
      if (index >= 0) {
        if (!scope) {
          reportHistoryFilesNotAttached(
            files.filter((_, i) => types[i] !== null || skills[i])
          )
        } else if (consentHold()) {
          toast.info(historyBlocked())
        } else if (
          files.length !== 1 ||
          skills[index] ||
          mentionsSkillImport(composerText())
        ) {
          toast.info(
            t(
              msg(
                "Choose one history export separately from skills and other files."
              )
            )
          )
        } else {
          const detected = types[index]
          if (
            !historyChat.present({
              file: files[index],
              vendor: detected && detected !== "unknown" ? detected : undefined,
            })
          ) {
            toast.info(historyBusy())
          }
          return
        }
        // A mixed selection can contain several exports or a SKILL.md.
        // Keep only ordinary attachments, in the order the user chose them.
        ordinaryFiles = files.filter((_, i) => types[i] === null && !skills[i])
        if (!ordinaryFiles.length) return
      }
      // Only offer ordinary JSON to the document queue after the
      // history detector has reserved exports and uncertain matches.
      ordinaryFiles = ordinaryFiles.map(withJSONType)
    }
    const routing = routeAttachmentFiles(
      ordinaryFiles,
      attachmentCapabilities(),
      (message) => toast.error(message)
    )
    await commitAttachmentRouting(routing, source)
  }

  const handlePickedFiles = async (
    event: Event & { currentTarget: HTMLInputElement }
  ) => {
    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      event.currentTarget.value = ""
      return
    }
    const files = event.currentTarget.files
    if (!files || files.length === 0) return

    // Route by real file type, NOT by which picker was used. Android's system
    // picker ignores our `accept` filter, so users routinely pick screenshots
    // as documents; those belong in the image lane.
    const picked = Array.from(files)
    event.currentTarget.value = ""
    await routePickedFiles(picked, "picker")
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

  let modifiedSpace = false
  const handleKeyDown = (e: KeyboardEvent) => {
    modifiedSpace =
      e.key === " " &&
      (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.repeat)
    if (isLiveDictating()) {
      if (e.key === "Enter") e.preventDefault()
      return
    }
    if (e.isComposing || promptComposing()) return
    if (
      !mentionActive() &&
      !e.defaultPrevented &&
      (e.key === "Tab" ||
        (e.key === " " && !modifiedSpace && canAcceptWholePrompt())) &&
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
    // Expand the editor before the picker can consume Shift+ArrowUp.
    if (
      (!isMobile || isTablet) &&
      e.key === "ArrowUp" &&
      e.shiftKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      !e.altKey
    ) {
      e.preventDefault()
      if (mentionActive()) closeMobileMentionMenu({ dismissCurrentAt: true })
      track("compose", { action: "view", entry: "keyboard_shortcut" })
      openComposeModal()
      return
    }

    // Escape dismisses the @ search or skill picker and keeps that @ dismissed while typing.
    if (mentionActive() && e.key === "Escape") {
      e.preventDefault()
      closeMobileMentionMenu({ dismissCurrentAt: true })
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
      const plainTab =
        e.key === "Tab" && !e.shiftKey && !e.ctrlKey && !e.altKey && !e.metaKey
      const lineBreak = e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey
      if ((e.key === "Enter" && !lineBreak) || plainTab) {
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
      isComposerTextElement(e.currentTarget) &&
      e.currentTarget.selectionStart === e.currentTarget.selectionEnd
    ) {
      const removal = removeComposerMentionBeforeCaret(
        e.currentTarget.value,
        e.currentTarget.selectionStart ?? e.currentTarget.value.length,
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
    if (
      e.key === "Escape" &&
      replyingTo() &&
      !editingMessage() &&
      !temporaryComposerActive() &&
      !codeChromeActive()
    ) {
      e.preventDefault()
      clearMessageReply()
      scheduleTextareaFocusBurst()
      return
    }

    // Reply controls can move focus here while Enter is still held.
    const submitOnPress = () => {
      e.preventDefault()
      if (!e.repeat) handleSubmit()
    }

    if (isMobile && !isTablet) {
      if (e.key === "Enter") {
        if (e.ctrlKey || e.metaKey) {
          submitOnPress()
        } else {
          e.preventDefault()
          appendToComposerText("\n")
        }
      }
    } else {
      if (e.key === "Enter") {
        const wantsNewLine = enterKeyBehavior() === "newline"

        if (wantsNewLine && (e.ctrlKey || e.metaKey)) {
          submitOnPress()
        } else if (!wantsNewLine && (e.ctrlKey || e.metaKey)) {
          e.preventDefault()
          if (textAreaRef instanceof HTMLTextAreaElement) {
            if (textAreaRef.readOnly || textAreaRef.disabled) return
            textAreaRef.setRangeText(
              "\n",
              textAreaRef.selectionStart,
              textAreaRef.selectionEnd,
              "end"
            )
            textAreaRef.dispatchEvent(new Event("input", { bubbles: true }))
          } else {
            textAreaRef.insertLineBreak?.()
          }
        } else if (e.shiftKey) {
          // Allow shift+enter for newlines
        } else if (wantsNewLine) {
          // Allow plain Enter for newlines when newline mode is enabled
        } else {
          submitOnPress()
        }
      }
    }
  }

  const handleTextareaChange = (
    e: Event & { currentTarget: ComposerTextElement }
  ) => {
    cancelDictationWrapUp()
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
    const prevVal = composerText()
    const val = e.currentTarget.value
    setComposerText(val)
    updatePromptSelection(e.currentTarget)
    // The first @ in an empty editor cannot overflow the viewport.
    if (
      composerScrollFollowEnabled() &&
      !(isDesktopApp && !prevVal && val === "@")
    ) {
      composerScrollFollow.onInput(e.currentTarget)
    }
    // Keep the same list while every mention is still in the text: a new
    // array on each keystroke re-notifies everything that reads mentions.
    if (composerMentions().length > 0) {
      setComposerMentions((current) => {
        const active = activeComposerContextMentions(val, current)
        return active.length === current.length ? current : active
      })
    }

    // A temporary chat sends plain text. Typing "@" here must not open the
    // chat-only repository mention palette or mutate chat draft state.
    if (temporaryComposerActive()) {
      setMentionActive(false)
      return
    }

    // A slash command starts the message (skills or saved workflows). Arguments remain plain user text.
    const cursor = e.currentTarget.selectionStart ?? val.length
    const command = val.slice(0, cursor).match(/^\s*\/([^\s/]*)$/)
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
    // Detect @ mention (supports spaces in the search query; Escape dismisses the active @).
    const cursorPos = e.currentTarget.selectionStart ?? val.length
    const dismissedAt = dismissedMentionAtPos()
    const effectiveDismissedAt = reconcileDismissedMentionAtPos(
      prevVal,
      val,
      cursorPos,
      dismissedAt
    )
    if (effectiveDismissedAt !== dismissedAt) {
      setDismissedMentionAtPos(effectiveDismissedAt)
    }
    const mentionTrigger = detectComposerMentionTrigger(val, cursorPos, {
      committedMentions: composerMentions(),
      dismissedAtPos: effectiveDismissedAt,
    })
    if (mentionTrigger) {
      if (
        effectiveDismissedAt !== null &&
        mentionTrigger.startPos !== effectiveDismissedAt
      ) {
        setDismissedMentionAtPos(null)
      }
      setMentionActive(true)
      setMentionQuery(mentionTrigger.query)
      setMentionStartPos(mentionTrigger.startPos)
      setMentionIndex(0)
      setMentionOpenedFromMenu(false)
      return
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
    textarea: ComposerTextElement,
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

  const attachPastedImages = (pasted: File[]) => {
    if (rejectUnsupportedImageInput()) return
    const validFiles: File[] = []
    for (const blob of pasted) {
      // Keep the pasted file's name when available so per-thumbnail status
      // labels stay distinct; fall back to a default name for anonymous clips.
      const name = blob.name?.trim() || "pasted-image.png"
      const file = new File([blob], name, {
        type: blob.type || "image/png",
      })
      if (validateFileSizeCallback(file)) {
        validFiles.push(file)
      }
    }
    if (validFiles.length > 0) {
      setImages((prev) => [...prev, ...validFiles])
    }
  }

  /**
   * Takes pasted text that should not go into the draft as typed: memory links
   * become references and very long text becomes a Markdown attachment.
   */
  const takePastedText = (
    pastedText: string,
    target: ComposerTextElement | null,
    eventTarget: EventTarget | null
  ): boolean => {
    if (memoryReferencesEnabled() && target) {
      const links = findMemoryLinks(pastedText)
      if (links.length > 0) {
        void pasteMemoryReferences(target, pastedText, links)
        return true
      }
    }

    if (isUploading() || isWaitingForResponse()) return false
    if (!pastedText.trim()) return false
    const nextLength = nextTextareaValueLength(
      composerText(),
      pastedText,
      target ?? eventTarget
    )
    if (
      pastedText.length < LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS &&
      nextLength < LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS
    ) {
      return false
    }

    const file = new File([pastedText], formatMarkdownPasteFilename(), {
      type: "text/markdown",
      lastModified: Date.now(),
    })
    if (!validateFileSizeCallback(file)) return true

    track("compose", { action: "attach", context: "markdown_paste" })
    setDocuments((prev) => [...prev, file])
    toast.success(t(msg("Attached {{name}} as Markdown"), { name: file.name }))
    return true
  }

  /**
   * Attach pasted files and paste any text copied with them. The rich editor
   * leaves every file paste to this code, so whatever is not taken here
   * disappears without a word.
   */
  const pasteFiles = (
    files: File[],
    data: DataTransfer | null,
    target: ComposerTextElement | null
  ) => {
    // Read the text first: `data` is only readable during the paste event.
    const text = textBesideFiles(data, files)
    if (files.every((file) => file.type.includes("image"))) {
      attachPastedImages(files)
    } else {
      void routePickedFiles(files, "picker")
    }
    if (!text || takePastedText(text, target, target)) return
    const before = composerText()
    const start = target?.selectionStart ?? before.length
    const end = target?.selectionEnd ?? start
    setComposerText(before.slice(0, start) + text + before.slice(end))
    scheduleMentionTextareaFocus({
      force: true,
      caretPosition: start + text.length,
    })
  }

  const handlePaste = (event: ClipboardEvent) => {
    const files = clipboardFiles(event.clipboardData)
    if (accountTransitionMasked() || !isCurrentPrincipal()) {
      if (files.length > 0) {
        event.preventDefault()
        toast.error(t(msg("Wait for account switching to finish")))
      }
      return
    }
    const pasteComposerTarget = isComposerTextElement(event.target)
      ? event.target
      : event.target instanceof Element
        ? event.target.closest<ComposerTextElement>(
            '[data-composer-rich-text="true"]'
          )
        : null
    if (files.length > 0) {
      event.preventDefault()
      pasteFiles(files, event.clipboardData, pasteComposerTarget)
      return
    }
    const pastedText = event.clipboardData?.getData("text/plain") ?? ""
    if (takePastedText(pastedText, pasteComposerTarget, event.target)) {
      event.preventDefault()
    }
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
    await routePickedFiles(Array.from(files), "drop")
  }

  /** `accept` for the shared menu's files lane: exactly what this composer
   *  can take, so the picker does not offer what routing would reject. */
  const historyAccept = () => (historyScope() ? ",.zip,.json,.jsonl,.jex" : "")
  const documentAccept = () =>
    (docxEnabled()
      ? "application/pdf,text/plain,.txt,.text,.log,text/markdown,text/x-markdown,text/csv,application/vnd.openxmlformats-officedocument.wordprocessingml.document,.pdf,.md,.markdown,.mdown,.csv,.docx"
      : "application/pdf,text/plain,.txt,.text,.log,text/markdown,text/x-markdown,text/csv,.pdf,.md,.markdown,.mdown,.csv") +
    subtitleAccept() +
    historyAccept()
  const documentPickerAccept = () => `image/*,${documentAccept()},audio/*`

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
    await routePickedFiles(picked, "picker")
  }

  const startVoiceRecording = () => {
    if (isSimulator) return gate()
    track("media", {
      action: "view",
      context: "audio_message",
    })
    setAudioScope(actionDraftScope())
    setVoiceRecordingIntent("audio")
    setIsVoiceRecording(true)
  }

  const [isDictationWrappingUp, setIsDictationWrappingUp] = createSignal(false)
  let dictationWrapUpTimer: ReturnType<typeof setTimeout> | null = null
  let dictationWrapUpTarget: string | null = null
  let dictationWrapUpScope: string | null = null
  let dictationWrapUpLastWritten: string | null = null

  const cancelDictationWrapUp = () => {
    if (dictationWrapUpTimer !== null) {
      clearTimeout(dictationWrapUpTimer)
      dictationWrapUpTimer = null
    }
    dictationWrapUpTarget = null
    dictationWrapUpScope = null
    dictationWrapUpLastWritten = null
    setIsDictationWrappingUp(false)
  }

  const flushDictationWrapUp = () => {
    const target = dictationWrapUpTarget
    const scope = dictationWrapUpScope
    const lastWritten = dictationWrapUpLastWritten
    if (target === null) return
    cancelDictationWrapUp()
    if (
      scope !== null &&
      scope === actionDraftScope() &&
      lastWritten !== null &&
      composerText() === lastWritten
    ) {
      setComposerText(target)
      flush()
    }
  }

  const startDictationWrapUp = (
    displayedText: string,
    finalText: string,
    scope: string
  ) => {
    cancelDictationWrapUp()
    const steps = buildDictationWrapUpSteps(displayedText, finalText)
    if (steps.length === 0) return

    const prefersReducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches

    if (prefersReducedMotion || steps.length <= 1) {
      setComposerText(finalText)
      flush()
      if (
        composerScrollFollowEnabled() &&
        !composerScrollFollow.isPausedByUser() &&
        textAreaRef?.isConnected
      ) {
        composerScrollFollow.onDictationText(textAreaRef, {
          allowSilenceResume: false,
        })
      }
      return
    }

    const intervalMs = computeWrapUpStepIntervalMs(steps.length)
    dictationWrapUpTarget = finalText
    dictationWrapUpScope = scope
    setIsDictationWrappingUp(true)

    let stepIndex = 0
    dictationWrapUpLastWritten = steps[stepIndex]!
    setComposerText(steps[stepIndex]!)
    flush()

    const tick = () => {
      if (
        dictationWrapUpScope !== actionDraftScope() ||
        composerText() !== dictationWrapUpLastWritten
      ) {
        cancelDictationWrapUp()
        return
      }
      stepIndex += 1
      if (stepIndex >= steps.length) {
        cancelDictationWrapUp()
        return
      }
      dictationWrapUpLastWritten = steps[stepIndex]!
      setComposerText(steps[stepIndex]!)
      flush()
      if (stepIndex === steps.length - 1) {
        cancelDictationWrapUp()
        if (
          composerScrollFollowEnabled() &&
          !composerScrollFollow.isPausedByUser() &&
          textAreaRef?.isConnected
        ) {
          if (document.activeElement === textAreaRef) {
            const end = textAreaRef.value.length
            if (end > 0) textAreaRef.setSelectionRange(end, end)
          }
          composerScrollFollow.followBottom(textAreaRef)
        }
        return
      }
      dictationWrapUpTimer = setTimeout(tick, intervalMs)
    }

    dictationWrapUpTimer = setTimeout(tick, intervalMs)
  }

  onCleanup(() => {
    cancelDictationWrapUp()
  })

  const startDictation = () => {
    if (isSimulator && !scripted("dictation")) return gate()
    flushDictationWrapUp()
    track("media", { action: "view", context: "dictation" })
    setDictationBaseText(composerText())
    setDictationScope(actionDraftScope())
    setRecoverRecordingId(undefined)
    setVoiceRecordingIntent("dictation")
    setIsVoiceRecording(true)
    if (composerScrollFollowEnabled()) {
      composerScrollFollow.onDictationStart(textAreaRef)
    }
  }

  const recoverDictation = (recordingId: string) => {
    if (isSimulator) return gate()
    flushDictationWrapUp()
    track("media", { action: "view", context: "dictation_recovery" })
    setDictationBaseText(composerText())
    setDictationScope(actionDraftScope())
    setRecoverRecordingId(recordingId)
    setVoiceRecordingIntent("dictation")
    setIsVoiceRecording(true)
    if (composerScrollFollowEnabled()) {
      composerScrollFollow.onDictationStart(textAreaRef)
    }
  }

  // Cancel audio, live dictation and any trailing wrap-up reveal cleanly if the active
  // thread, workspace, account, or composer surface changes so streaming
  // callbacks never overwrite another draft.
  createEffect(
    () =>
      [
        isVoiceRecording(),
        isDictationWrappingUp(),
        actionDraftScope(),
        recordingScope(),
      ] as const,
    ([recording, wrappingUp, currentScope, startedScope]) => {
      if (recording && startedScope !== null && currentScope !== startedScope) {
        if (untrack(voiceRecordingIntent) === "audio") {
          toast.info(
            t(msg("Audio message canceled because the conversation changed."))
          )
        }
        setDictationScope(null)
        setIsVoiceRecording(false)
      }
      if (
        wrappingUp &&
        dictationWrapUpScope !== null &&
        currentScope !== dictationWrapUpScope
      ) {
        cancelDictationWrapUp()
      }
    }
  )

  const startMeetingMode = () => {
    if (isSimulator) return gate()
    liveMode.startMeetingMode()
  }

  const handleVoiceAttachAudio = (audioFile: File) => {
    cancelDictationWrapUp()
    setIsVoiceRecording(false)
    if (rejectUnsupportedAudioInput()) return
    if (!validateFileSizeCallback(audioFile)) return
    track("compose", { action: "attach", context: "voice_recording" })
    setAudios((prev) => [...prev, audioFile])
    toast.success(t(msg("Voice recording added")))
  }

  const handleVoiceTranscribe = (text: string) => {
    cancelDictationWrapUp()
    setIsVoiceRecording(false)
    track("compose", { action: "transcribe", context: "voice_recording" })
    appendToComposerText(text)
    if (composerScrollFollowEnabled()) {
      queueMicrotask(() => {
        if (textAreaRef?.isConnected) {
          composerScrollFollow.onDictationText(textAreaRef, {
            allowSilenceResume: false,
          })
        }
      })
    }
  }

  // A pending batch transcript can resolve after unmount, even after a new
  // recorder opens in the original thread. Bind results to this mount.
  const ScopedVoiceRecorder = (
    props: Omit<
      ComponentProps<typeof InlineVoiceRecorder>,
      "onTranscribe" | "onAttachAudio"
    >
  ) => {
    // Dictation clears its live scope while restoring text immediately
    // before attaching fallback audio. Keep the original scope for both.
    const startedScope = untrack(recordingScope)
    let disposed = false
    onCleanup(() => {
      disposed = true
    })
    const current = () =>
      !disposed && isVoiceRecording() && startedScope === actionDraftScope()
    return (
      <InlineVoiceRecorder
        {...props}
        onAttachAudio={(file) => {
          if (current()) handleVoiceAttachAudio(file)
        }}
        onTranscribe={(text) => {
          if (current()) handleVoiceTranscribe(text)
        }}
      />
    )
  }

  const handleLiveDictationText = (text: string) => {
    if (dictationScope() !== actionDraftScope()) return
    setComposerText(text)
  }

  const handleLiveDictationRestore = (text: string) => {
    cancelDictationWrapUp()
    const matchesScope = dictationScope() === actionDraftScope()
    setDictationScope(null)
    if (!matchesScope) return
    setComposerText(text)
  }

  const handleLiveDictationComplete = (finalText: string) => {
    const scope = dictationScope()
    const matchesScope = scope !== null && scope === actionDraftScope()
    const displayedBeforeComplete = composerText()
    setDictationScope(null)
    setIsVoiceRecording(false)
    if (!matchesScope) return
    track("compose", { action: "transcribe", context: "voice_dictation" })
    startDictationWrapUp(displayedBeforeComplete, finalText, scope)
    if (canFocusTextareaNode(textAreaRef)) {
      textAreaRef.focus({ preventScroll: true })
      if (
        composerScrollFollowEnabled() &&
        !composerScrollFollow.isPausedByUser()
      ) {
        const end = textAreaRef.value.length
        if (end > 0) textAreaRef.setSelectionRange(end, end)
        composerScrollFollow.followBottom(textAreaRef)
      }
    }
  }

  const handleLiveDictationSend = (finalText: string) => {
    cancelDictationWrapUp()
    const scope = dictationScope()
    const matchesScope = scope !== null && scope === actionDraftScope()
    setDictationScope(null)
    setIsVoiceRecording(false)
    if (!matchesScope) return
    track("compose", { action: "transcribe", context: "voice_dictation_send" })
    setComposerText(finalText)
    flush()
    if (finalText.trim() || hasComposerAttachments()) {
      void handleSubmit()
    } else if (canFocusTextareaNode(textAreaRef)) {
      textAreaRef.focus({ preventScroll: true })
    }
  }

  const handleImagePreviewClick = (imageUrl: string, image: string | File) => {
    if (image instanceof File) {
      // The composer still owns the preview URL while the attachment is in the tray.
      setMediaUrl(imageUrl, {
        filename: image.name,
        contentType: image.type,
        sizeBytes: image.size,
      })
    } else {
      setMediaUrl(imageUrl)
    }
    track("media", { action: "view", context: "image" })
    modal.createOpenHandler(ModalId.imageViewer)()
  }

  const focusAfterAttachmentRemoval = (e: MouseEvent) =>
    moveFocusAfterAttachmentRemoval(e, focusableComposer)

  const createImageClearHandler = (image: string | File) => (e: MouseEvent) => {
    e.preventDefault()
    e.stopPropagation()
    focusAfterAttachmentRemoval(e)
    handleClearImage(image)
  }

  // What each attachment is called, in tray order: images, documents, audio.
  // By position, because the same image URL can be attached twice.
  const attachmentNames = createMemo(() =>
    countRepeatedNames(
      [...images(), ...documents(), ...audios()].map((item, i) =>
        getUploadLabel(item, t(msg("Image {{n}}"), { n: i + 1 }))
      )
    ).map(({ name, n, total }) =>
      total > 1
        ? t(msg("{{name}} ({{n}} of {{total}})"), { name, n, total })
        : name
    )
  )
  const removeAttachmentLabel = (position: number) =>
    t(msg("Remove {{name}}"), { name: attachmentNames()[position] ?? "" })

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
  const updatePromptSelection = (textarea: ComposerTextElement) => {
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
    inlineEnabled: useInlineCompletion().enabled,
    blocked: () =>
      !aiDataConsentAccepted() ||
      !!composerWriteBlockedReason() ||
      (activeGraphIsStudent(activeGraph()) &&
        isStudentSharedThreadId(
          activeThreadId(),
          sidebarAgents(),
          threadSessions(),
          activeGraph().kgID,
          threadsDirectoryPending?.() ?? false
        )) ||
      temporaryComposerActive() ||
      codeChromeActive() ||
      codeThreadComposerActive() ||
      !!editingMessage() ||
      mentionActive() ||
      // Never ask for a suggestion that can't be shown: Tab would insert it
      // unseen.
      !canDrawSuggestionAfter(composerText()) ||
      isVoiceRecording() ||
      validatingDocuments() ||
      images().length > 0 ||
      documents().length > 0 ||
      audios().length > 0 ||
      visibleMentions().length > 0,
    busy: () =>
      isUploading() ||
      (!pendingAgentThread() &&
        (isVisibleAgentStreaming() ||
          isThreadWaiting(activeAgentId()) ||
          activeQueuedRows().length > 0)),
    focused: promptFocusWithin,
    text: composerText,
    selection: promptSelection,
    composing: promptComposing,
    newThread: () => !!pendingAgentThread(),
    skipMemories: () => !memoryRecallEnabled(),
    memorySourceProviders,
  })
  const pixelEmoteSessionId = () =>
    activeThreadId() ?? newThreadDraftAgentID() ?? MAIN_SESSION_ID
  const pixelEmoteStreaming = () => {
    if (pendingAgentThread()) return false
    const kg = resolvedActiveKgID()
    if (kg === undefined) return false
    return isSessionStreaming(activeThreadId() ?? MAIN_SESSION_ID, kg)
  }
  useDraftEmote({
    userId: () => authUser()?.uid,
    graphId: resolvedActiveKgID,
    sessionId: pixelEmoteSessionId,
    agentId: () =>
      pendingAgentThread()?.agentId ?? activeThreadId() ?? MAIN_SESSION_ID,
    text: composerText,
    enabled: () =>
      aiDataConsentAccepted() &&
      !accountTransitionMasked() &&
      !codeChromeActive() &&
      !temporaryComposerActive() &&
      resolvedActiveKgID() !== undefined,
    isStreaming: pixelEmoteStreaming,
    composing: promptComposing,
    socketClient: chatSocket.client,
    socketStatus: chatSocket.status,
    socketSupportsDraftEmote: () =>
      chatSocket.supports(CHAT_DRAFT_EMOTE_CAPABILITY),
  })
  createEffect(
    () => {
      const suggestion = accountTransitionMasked()
        ? null
        : promptSuggestions.suggestion()
      if (!suggestion) return { ghost: "", card: false }
      if (!hasFinePointer()) return { ghost: "", card: true }
      // Em spaces and the labeled key hints stand in for the inline chips' width.
      return {
        ghost: `${suggestion.prefix}${suggestion.text}\u2003\u2003${suggestion.mode === "followup" ? t(msg("Space")) : "Tab"} ${t(msg("Accept"))}\u2003Esc ${t(msg("Dismiss"))}`,
        card: false,
      }
    },
    ({ ghost, card }) => {
      if (untrack(promptGhostDraft) !== ghost) setPromptGhostDraft(ghost)
      if (untrack(promptSuggestionNeedsCard) !== card)
        setPromptSuggestionNeedsCard(card)
    }
  )
  // The latch belongs to one draft: drop it when the draft is sent or cleared,
  // the account is masked, or the composer moves to another thread or agent.
  let latchedThreadKey: string | undefined
  createEffect(
    () =>
      [
        composerText() === "",
        accountTransitionMasked(),
        // Thread, agent and composer surface: a temporary or code composer
        // never shows suggestions, so a latch must not follow the draft there.
        [
          activeThreadId() ?? "",
          pendingAgentThread()?.agentId ?? "",
          temporaryComposerActive(),
          codeChromeActive(),
          codeThreadComposerActive(),
        ].join("\0"),
      ] as const,
    ([empty, masked, threadKey]) => {
      const moved =
        latchedThreadKey !== undefined && latchedThreadKey !== threadKey
      latchedThreadKey = threadKey
      if ((empty || masked || moved) && untrack(promptSuggestionCardLatch))
        setPromptSuggestionCardLatch(false)
    }
  )
  const canAcceptWholePrompt = () =>
    promptSuggestions.suggestion()?.mode === "followup" &&
    textAreaRef?.value === "" &&
    composerText() === "" &&
    !accountTransitionMasked() &&
    !mentionActive() &&
    !isLiveDictating() &&
    !promptComposing()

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
  // One tap on a touch follow-up suggestion sends it (FB-146). The draft is
  // empty here (canAcceptWholePrompt), so the suggestion is the whole message.
  // Focus stays where it is: focusing the field would only raise the phone
  // keyboard for a message that is already on its way.
  const sendPromptSuggestion = () => {
    if (!canAcceptWholePrompt()) return false
    const accepted = promptSuggestions.accept()
    if (accepted === null) return false
    setComposerText(accepted)
    flush()
    void handleSubmit()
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
    // The read-only file preview deliberately focuses its region or iframe.
    return !!element.closest(
      "#v2-context-right-pane, button, a[href], select, [role=button], [role=link], [role=menuitem], [role=tab], [role=switch], [role=checkbox], [contenteditable=true], [contenteditable=''], [tabindex]:not([tabindex='-1'])"
    )
  }

  const canFocusTextareaNode = (
    textarea: ComposerTextElement | undefined
  ): textarea is ComposerTextElement => {
    if (!textarea || !textarea.isConnected || textarea.disabled) return false
    if (textarea.closest("[inert], [hidden], [aria-hidden='true']"))
      return false
    if (document.visibilityState === "hidden") return false
    if (hasActiveModalRoot()) return false
    return true
  }

  // The text line is only part of the box: it moves up once the toolbar takes
  // the row below. A mouse press on a blank part belongs to the draft; without
  // this it lands on the page, and typing after it is lost (DITTO-5057). Only
  // the layout elements count as blank, so controls, chips and banner text keep
  // their own presses. Touch is left alone: focus would open the keyboard.
  const focusDraftFromBlankPress = (event: MouseEvent) => {
    if (
      event.button !== 0 ||
      event.defaultPrevented ||
      !hasFinePointer() ||
      isVoiceRecording() ||
      !(event.target instanceof Element) ||
      !event.target.matches(COMPOSER_BLANK_SELECTOR) ||
      !canFocusTextareaNode(textAreaRef)
    )
      return
    // The browser would move focus to the page right after this handler.
    event.preventDefault()
    textAreaRef.focus({ preventScroll: true })
  }

  const focusTextarea = (options?: { allowStealFrom?: Element | null }) => {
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
      const canStealFromActive =
        options?.allowStealFrom !== undefined &&
        activeElement === options.allowStealFrom
      if (!canStealFromActive && isInteractiveElement(activeElement)) {
        clearPendingFocusTimeouts()
        return
      }
    }
    textarea.focus({ preventScroll: true })
    if (options && document.activeElement === textarea) {
      options.allowStealFrom = undefined
    }
  }

  let disarmComposerTapGuard: (() => void) | undefined
  const focusNativeComposerOnPointerDown = (
    event: PointerEvent & { currentTarget: ComposerTextElement }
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
    // The keyboard lifts the composer before this tap's compatibility
    // mousedown arrives at the old point, which would blur it again (FB-29).
    disarmComposerTapGuard?.()
    disarmComposerTapGuard =
      document.activeElement === textarea &&
      (event.pointerType === "touch" || event.pointerType === "pen")
        ? armComposerTapGuard(textarea)
        : undefined
  }

  const clearPendingFocusTimeouts = () => {
    for (const timeoutId of pendingFocusTimeouts) {
      window.clearTimeout(timeoutId)
    }
    pendingFocusTimeouts.clear()
    for (const frameId of pendingFocusFrames) {
      cancelAnimationFrame(frameId)
    }
    pendingFocusFrames.clear()
  }

  const scheduleTextareaFocusBurst = (options?: {
    allowStealFrom?: Element | null
  }) => {
    if (!shouldAutoFocusTextarea()) return

    const frameId = requestAnimationFrame(() => {
      pendingFocusFrames.delete(frameId)
      focusTextarea(options)
    })
    pendingFocusFrames.add(frameId)
    for (const delay of [0, 120, 320]) {
      const timeoutId = window.setTimeout(() => {
        pendingFocusTimeouts.delete(timeoutId)
        focusTextarea(options)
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

  const scheduleTextareaFocusForExplicitRequest = (options?: {
    allowStealFromEditable?: boolean
  }) => {
    if (!shouldAutoFocusTextarea()) return
    if (textAreaRef && document.activeElement === textAreaRef) return

    if (shouldUseMobileAutofocus()) {
      scheduleMobileTextareaFocusAfterSurfaceReturn()
      return
    }

    // Explicit desktop focus requests (such as clicking Reply, Edit, or
    // switching agents in the sidebar) intentionally move focus from the
    // triggering control into the composer, without stealing focus while the
    // user is typing in another editable field unless the caller explicitly
    // hands off focus from an editable control (for example, QuickSearch).
    const activeElement = document.activeElement
    if (!options?.allowStealFromEditable && isEditableElement(activeElement))
      return
    const focusOptions: { allowStealFrom?: Element | null } = {
      allowStealFrom: activeElement,
    }
    clearPendingFocusTimeouts()
    focusTextarea(focusOptions)
    scheduleTextareaFocusBurst(focusOptions)
  }

  const isUsageLimitCardAvailable = (): boolean => {
    const card = usageLimitCardRef
    if (!card || !card.isConnected) return false
    if (card.closest("[inert], [hidden], [aria-hidden='true']")) return false
    return !hasActiveModalRoot()
  }

  const focusUsageLimitCard = (): boolean => {
    if (!isUsageLimitCardAvailable()) return false
    const target =
      (usageLimitDismissRef &&
      usageLimitDismissRef.isConnected &&
      !usageLimitDismissRef.disabled
        ? usageLimitDismissRef
        : null) ??
      usageLimitCardRef?.querySelector<HTMLElement>(
        "button:not([disabled]), a[href], [tabindex]:not([tabindex='-1'])"
      ) ??
      usageLimitCardRef
    if (!target) return false
    target.focus({ preventScroll: true })
    return true
  }

  const focusComposerOrUsageCard = (): boolean => {
    if (showUsageLimitCard()) {
      return focusUsageLimitCard()
    }
    const textarea = textAreaRef
    if (isUploading() || !canFocusTextareaNode(textarea)) {
      return false
    }
    textarea.focus({ preventScroll: true })
    return true
  }

  const hasOpenOverlayAboveComposer = (): boolean =>
    hasActiveModalRoot() ||
    !!document.querySelector(
      '[data-modal-root]:not([aria-hidden="true"]):not([inert]), [role="dialog"]:not([aria-hidden="true"]):not([inert]), [role="alertdialog"]:not([aria-hidden="true"]):not([inert]), [role="menu"]:not([aria-hidden="true"]):not([inert]), [role="listbox"]:not([aria-hidden="true"]):not([inert])'
    )

  createEffect(showUsageLimitCard, (visible) => {
    if (!visible) return
    pendingFocusComposerAfterUsageDismiss = false
    let cancelled = false
    queueMicrotask(() => {
      if (cancelled || !showUsageLimitCard() || hasOpenOverlayAboveComposer())
        return
      const active = document.activeElement
      if (active instanceof Node && usageLimitCardRef?.contains(active)) return
      if (isEditableElement(active)) return
      focusUsageLimitCard()
    })
    const onEscape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.key !== "Escape")
        return
      if (hasOpenOverlayAboveComposer()) return
      if (!isUsageLimitCardAvailable()) return
      event.preventDefault()
      event.stopPropagation()
      handleDismissUsageCard()
    }
    window.addEventListener("keydown", onEscape)
    return () => {
      cancelled = true
      window.removeEventListener("keydown", onEscape)
    }
  })

  createEffect(
    () => [composerFieldElement(), showUsageLimitCard()] as const,
    ([textarea, blocked]) => {
      if (!pendingFocusComposerAfterUsageDismiss || blocked || !textarea) return
      pendingFocusComposerAfterUsageDismiss = false
      let cancelled = false
      queueMicrotask(() => {
        if (cancelled || !canFocusTextareaNode(textarea)) return
        textarea.focus({ preventScroll: true })
      })
      return () => {
        cancelled = true
      }
    }
  )

  onCleanup(() => {
    pendingFocusComposerAfterUsageDismiss = false
  })

  createHotkey(
    () => registerableKeyboardShortcut("focus-chat-input"),
    () => {
      if (isEditableElement(document.activeElement)) return
      if (hasOpenOverlayAboveComposer()) return
      focusComposerOrUsageCard()
    },
    { ignoreInputs: true }
  )

  onSettled(() => {
    const onSlashFocusComposer = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        event.isComposing ||
        event.key !== "/" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey ||
        event.shiftKey
      ) {
        return
      }
      if (isEditableElement(document.activeElement)) return
      if (hasOpenOverlayAboveComposer()) return
      if (
        !composerBodyRef?.isConnected ||
        composerBodyRef.closest("[inert], [hidden], [aria-hidden='true']")
      ) {
        return
      }
      if (focusComposerOrUsageCard()) {
        event.preventDefault()
      }
    }
    window.addEventListener("keydown", onSlashFocusComposer)
    return () => window.removeEventListener("keydown", onSlashFocusComposer)
  })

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
    let stableTextarea: ComposerTextElement | undefined
    let stableRect: DOMRect | undefined
    // Keep the request across a startup remount, but never grant a fresh one
    // on later navigation. Pending-agent assignment is bootstrap state, not a
    // scope change; it can legitimately land after this composer mounts.
    const request: NonNullable<Window["__dittoInitialComposerFocusRequest"]> =
      (window.__dittoInitialComposerFocusRequest ??= untrack(() => ({
        surface: mainSurface(),
        threadId: activeThreadId(),
        kgID: activeGraph().kgID,
        expiresAt: null,
      })))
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
  // Register unconditionally when autofocus is enabled: ComposerRichEditor
  // attaches textAreaRef in its own child onSettled after this effect runs.
  onSettled(() => {
    if (!shouldAutoFocusTextarea()) return

    const onVisible = () => {
      if (document.visibilityState === "visible") {
        scheduleSurfaceReturnFocus()
      }
    }

    const unregisterReturnFocusCallback = registerReturnFocusCallback(
      (options) => {
        scheduleTextareaFocusForExplicitRequest(options)
      }
    )

    const handlePointerDown = (event: PointerEvent) => {
      if (!(event.target instanceof Element)) {
        clearComposerFocusLease()
        clearPendingFocusTimeouts()
        return
      }
      if (
        textAreaRef?.contains(event.target) ||
        event.target.closest("[data-repo-mention-popover]")
      ) {
        return
      }
      if (hasComposerFocusLease()) {
        clearComposerFocusLease()
      }
      clearPendingFocusTimeouts()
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

  const attachTextarea = (textarea: ComposerTextElement) => {
    // Software keyboards often send only beforeinput (or keyCode 229).
    // Leave composition, paste and non-cancelable edits to the editor.
    textarea.addEventListener(
      "beforeinput",
      (event) => {
        if (
          event.inputType === "insertText" &&
          event.data === " " &&
          event.cancelable &&
          !event.defaultPrevented &&
          !event.isComposing &&
          !modifiedSpace &&
          textarea === textAreaRef &&
          canAcceptWholePrompt() &&
          acceptPromptSuggestion()
        ) {
          event.preventDefault()
          event.stopImmediatePropagation()
        }
      },
      true
    )
    // Focus can move before a modified Space releases its key.
    textarea.addEventListener("blur", () => {
      modifiedSpace = false
    })
    textarea.addEventListener("keyup", () => {
      modifiedSpace = false
    })
    // Capture before the rich editor, the long-paste Markdown converter and
    // draft persistence can see the export (including embedded commands).
    textarea.addEventListener(
      "paste",
      (event: ClipboardEvent) => {
        const data = event.clipboardData
        if (!data || !historyChat) return
        const files = Array.from(data.files ?? [])
        const text = data.getData?.("text/plain") ?? ""
        const containsHistory = isHistoryPaste(text)
        if (!containsHistory && !files.some(isHistoryFileCandidate)) return
        event.preventDefault()
        event.stopImmediatePropagation()
        if (!composerFieldBelongsToActiveAccount() || !isCurrentPrincipal()) {
          if (files.length) staleFileSelection()
          else toast.info(t(msg("Wait for account switching to finish")))
          return
        }
        if (files.length && containsHistory) {
          toast.info(
            t(msg("Paste the history separately from file attachments."))
          )
          return
        }
        if (files.length) {
          pasteFiles(files, data, textarea)
          return
        }
        if (consentHold() || !historyScope()) {
          toast.info(historyBlocked())
          return
        }
        // Commands in an export are inert. If the surrounding request
        // asks for a skill, block both routes rather than send private JSON.
        if (mentionsSkillImport(text) || mentionsSkillImport(composerText())) {
          toast.info(separateHistory())
          return
        }
        const pasted = historyImportIntent(text)
        if (pasted?.incomplete) {
          toast.info(incompleteHistory())
          return
        }
        if (pasted?.file && !historyChat.present(pasted))
          toast.info(historyBusy())
      },
      true
    )
    textAreaRef = textarea
    composerFieldAccountScope = null
    composerFieldInputKey = null
    composerField.attach(textarea, untrack(composerText))
    setComposerFieldElement(textarea)
    if (shouldAutoFocusTextarea() && hasComposerFocusLease()) {
      scheduleTextareaFocusBurst()
    }
    textarea.addEventListener(
      "pointerdown",
      (event) => {
        if (isComposerTextElement(event.currentTarget)) {
          focusNativeComposerOnPointerDown(
            event as PointerEvent & { currentTarget: ComposerTextElement }
          )
        }
      },
      true
    )
  }

  const cancelVoiceRecording = () => {
    cancelDictationWrapUp()
    setDictationScope(null)
    setRecoverRecordingId(undefined)
    setIsVoiceRecording(false)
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
      <Show
        when={
          checkoutOwner() && checkoutOwner() === authUser()?.uid && taoEnabled()
        }
      >
        <TaoCheckout
          model={currentModelLabel()}
          balance={user.isFetching ? undefined : userBalance()}
          close={() => setCheckoutOwner(undefined)}
          other={() => {
            setCheckoutOwner(undefined)
            setUsageLimitDialogOpen(true)
          }}
          resume={() => {
            setCheckoutOwner(undefined)
            void user.refetch()
            handleDismissUsageCard()
          }}
        />
      </Show>
      <Show when={vaultCurrent()}>
        <ChatVault
          uid={authUser()!.uid}
          thread={activeAgentId()}
          current={vaultCurrent}
          close={() => setVaultScope(undefined)}
        />
      </Show>
      <UsageLimitDialog
        onTao={taoEnabled() ? openCheckout : undefined}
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
          id="chat-composer"
          ref={composerBodyRef}
          class="composer-form-body px-3 py-2 relative w-full"
          onMouseDown={focusDraftFromBlankPress}
          data-compact-mobile={compactMobileComposer() ? "true" : undefined}
          data-composer-expanded={
            composerExpanded() || composerForceExpanded() ? "true" : "false"
          }
          data-composer-shape={
            composerExpanded() || composerForceExpanded()
              ? "expanded"
              : "compact"
          }
          data-composer-mode={composerVisualMode()}
          data-v2-composer-layout={composerLayout()}
          data-v2-composer-flow={composerFlowLayout()}
          // A tall draft on a short screen leaves too little room above the
          // card for the picker's title and search, so it covers the card.
          data-picker-cramped={
            isMobileModelPickerOpen() && isComposerPickerCramped()
              ? "true"
              : undefined
          }
          data-voice-recording={isVoiceRecording() ? "true" : undefined}
          data-voice-dictating={isLiveDictating() ? "true" : undefined}
          data-voice-wrapping-up={isDictationWrappingUp() ? "true" : undefined}
          style={{
            "--app-picker-space":
              composerPickerSpace() !== undefined
                ? `${composerPickerSpace()}px`
                : undefined,
            "--composer-agent-bg": codeChromeActive()
              ? "var(--app-ink)"
              : composerActionPalette().bg,
            "--composer-agent-bg-hover": codeChromeActive()
              ? "color-mix(in oklch, var(--app-ink) 88%, var(--app-surface))"
              : composerActionPalette().hoverBg,
            "--composer-agent-ink": codeChromeActive()
              ? "var(--app-surface)"
              : composerActionPalette().ink,
          }}
        >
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
              <div
                ref={(el) => {
                  usageLimitCardRef = el
                }}
                data-testid="composer-usage-limit-card"
                role="region"
                aria-labelledby={usageLimitHeadingId}
                tabindex="-1"
                class="w-full"
              >
                <Card class="w-full border-none shadow-none bg-transparent">
                  <CardHeader class="p-3 pb-1">
                    <CardTitle
                      id={usageLimitHeadingId}
                      class="text-base font-semibold"
                    >
                      <T>You’re out of usage</T>
                    </CardTitle>
                    <CardAction>
                      <Button
                        ref={(el) => {
                          usageLimitDismissRef = el
                        }}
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
                    <Show when={taoEnabled()}>
                      <Button
                        type="button"
                        class="min-h-11 w-full justify-start"
                        variant={walletFirst() ? "default" : "outline"}
                        onClick={openCheckout}
                      >
                        <Coins class="mr-2 h-4 w-4" />
                        <T>Pay with TAO</T>
                      </Button>
                    </Show>
                    <Button
                      type="button"
                      variant={walletFirst() ? "outline" : "default"}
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
              </div>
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

              <Show when={openDeletedChat()}>
                {(reason) => (
                  <DeletedChatNotice
                    reason={reason()}
                    text={message()}
                    onDismiss={leaveDeletedChat}
                  />
                )}
              </Show>

              <Show
                when={
                  !accountTransitionMasked() &&
                  !editingMessage() &&
                  !temporaryComposerActive() &&
                  !codeChromeActive() &&
                  replyingTo()
                }
              >
                {(target) => (
                  <div
                    id="composer-reply-banner"
                    data-testid="composer-reply-banner"
                    role="status"
                    class={cn(
                      "composer-reply-banner mb-2 flex items-start justify-between gap-2.5 rounded-xl border px-3 py-2",
                      replyTargetError() || target().available === false
                        ? "border-destructive/50 bg-destructive/5"
                        : "border-primary/25 bg-muted/60"
                    )}
                  >
                    <div class="min-w-0 flex-1 border-l-2 border-primary/70 pl-2.5">
                      <div class="flex items-center gap-1.5 text-xs font-medium text-foreground/85">
                        <Reply
                          class="h-3.5 w-3.5 shrink-0 text-primary"
                          aria-hidden="true"
                        />
                        <span class="truncate">
                          <Show
                            when={target().available !== false}
                            fallback={<T>Original message unavailable</T>}
                          >
                            <T>
                              Replying to{" "}
                              <Var>
                                {target().author ||
                                  (target().role === "assistant"
                                    ? activeBotName() || t(msg("Ditto"))
                                    : t(msg("You")))}
                              </Var>
                            </T>
                          </Show>
                        </span>
                      </div>
                      <Show when={target().available !== false}>
                        <p
                          class="mt-0.5 line-clamp-2 break-words text-xs text-muted-foreground"
                          data-testid="composer-reply-preview"
                        >
                          <ReplyPreview
                            text={target().preview || t(msg("Quoted message"))}
                            typed={target().role === "user"}
                          />
                        </p>
                      </Show>
                      <Show when={replyTargetError()}>
                        {(reason) => (
                          <p
                            class="mt-1 text-xs font-medium text-destructive"
                            data-testid="composer-reply-error"
                          >
                            {reason()}
                          </p>
                        )}
                      </Show>
                    </div>
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      class="h-8 w-8 shrink-0 text-muted-foreground hover:text-foreground"
                      data-testid="composer-reply-cancel"
                      onClick={() => {
                        clearMessageReply()
                        scheduleTextareaFocusBurst()
                      }}
                      aria-label={t(msg("Remove reply target"))}
                    >
                      <X class="h-4 w-4" aria-hidden="true" />
                    </Button>
                  </div>
                )}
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
                  composerWriteBlockedReason() || codeThreadReplyBlockedReason()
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
                  <Show when={codeThreadReplyBlockedReason()}>
                    {(reason) => (
                      <span class="min-w-0 max-w-full truncate text-muted-foreground">
                        {reason()}
                      </span>
                    )}
                  </Show>
                </div>
              </Show>
              {/* In-card attachment previews (shown inside the expanded composer card) */}
              <Show when={hasComposerAttachments()}>
                <div
                  class="composer-attachments-tray"
                  data-attachment-tray=""
                  data-testid="composer-attachments"
                >
                  {/* Image previews */}
                  <For each={images()}>
                    {(img, idx) => {
                      const imageUrl = () => imageUrls()[idx()]
                      return (
                        <div
                          class="composer-attachment-thumb composer-attachment-thumb--image focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                          role="group"
                          tabindex={-1}
                          aria-label={attachmentNames()[idx()]}
                        >
                          <button
                            type="button"
                            aria-label={t(msg("Open {{name}}"), {
                              name: attachmentNames()[idx()] ?? "",
                            })}
                            class="h-full w-full cursor-pointer rounded-[inherit] p-0 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                            onClick={() =>
                              handleImagePreviewClick(imageUrl(), img)
                            }
                          >
                            <img
                              src={imageUrl()}
                              alt={attachmentNames()[idx()] ?? ""}
                              class="composer-attachment-img"
                            />
                          </button>
                          <AttachmentUploadStatus
                            state={attachmentUploadState(img)}
                            deferred={attachmentUploadsDeferred()}
                            name={attachmentNames()[idx()] ?? ""}
                            onRetry={() => composerAttachmentUploads.retry(img)}
                          />
                          <Button
                            ref={removesListItem}
                            variant="ghost"
                            size="icon"
                            type="button"
                            aria-label={removeAttachmentLabel(idx())}
                            data-attachment-remove=""
                            class="composer-attachment-remove"
                            onClick={createImageClearHandler(img)}
                          >
                            <X class="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )
                    }}
                  </For>

                  {/* Document previews */}
                  <For each={documents()}>
                    {(doc, idx) => (
                      <div
                        class="composer-attachment-thumb composer-attachment-thumb--file focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                        role="group"
                        tabindex={-1}
                        aria-label={attachmentNames()[images().length + idx()]}
                      >
                        <FileText class="w-5 h-5 text-muted-foreground" />
                        <AttachmentUploadStatus
                          state={attachmentUploadState(doc)}
                          deferred={attachmentUploadsDeferred()}
                          name={
                            attachmentNames()[images().length + idx()] ??
                            doc.name
                          }
                          onRetry={() => composerAttachmentUploads.retry(doc)}
                        />
                        <Button
                          ref={removesListItem}
                          variant="ghost"
                          size="icon"
                          type="button"
                          aria-label={removeAttachmentLabel(
                            images().length + idx()
                          )}
                          data-attachment-remove=""
                          class="composer-attachment-remove"
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            focusAfterAttachmentRemoval(e)
                            setDocuments((prev) => removeAttachment(prev, doc))
                            // Reset input to allow re-attaching the same file
                            resetFileInput("pdf-upload")
                          }}
                        >
                          <X class="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </For>

                  {/* Audio previews */}
                  <For each={audios()}>
                    {(audio, idx) => (
                      <div
                        class="composer-attachment-thumb composer-attachment-thumb--file focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                        role="group"
                        tabindex={-1}
                        aria-label={
                          attachmentNames()[
                            images().length + documents().length + idx()
                          ]
                        }
                      >
                        <AudioLines class="w-5 h-5 text-muted-foreground" />
                        <AttachmentUploadStatus
                          state={attachmentUploadState(audio)}
                          deferred={attachmentUploadsDeferred()}
                          name={
                            attachmentNames()[
                              images().length + documents().length + idx()
                            ] ?? audio.name
                          }
                          onRetry={() => composerAttachmentUploads.retry(audio)}
                        />
                        <Button
                          ref={removesListItem}
                          variant="ghost"
                          size="icon"
                          type="button"
                          aria-label={removeAttachmentLabel(
                            images().length + documents().length + idx()
                          )}
                          data-attachment-remove=""
                          class="composer-attachment-remove"
                          onClick={(e) => {
                            e.preventDefault()
                            e.stopPropagation()
                            focusAfterAttachmentRemoval(e)
                            setAudios((prev) => removeAttachment(prev, audio))
                            // Reset input to allow re-attaching the same file
                            resetFileInput("audio-upload")
                          }}
                        >
                          <X class="h-3.5 w-3.5" />
                        </Button>
                      </div>
                    )}
                  </For>
                  <Show when={validatingDocuments()}>
                    <div
                      role="status"
                      data-testid="document-validation-status"
                      class="flex items-center gap-1.5 text-xs text-muted-foreground"
                    >
                      <Loader2
                        class="h-3.5 w-3.5 animate-spin"
                        aria-hidden="true"
                      />
                      {t(msg("Checking files..."))}
                    </div>
                  </Show>
                </div>
              </Show>
              <Show when={visibleSpaceScope()}>
                {(scope) => (
                  <div
                    role="group"
                    data-testid="composer-space-scope-chip"
                    class="mb-2 flex items-center gap-1.5"
                    aria-label={t(msg("Space in scope"))}
                  >
                    <span class="inline-flex max-w-full items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-2.5 py-1 text-xs font-medium text-primary">
                      <Layers class="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span class="truncate">
                        <T>Space in scope:</T> {scope().label}
                      </span>
                      <span class="truncate text-[11px] text-primary/75">
                        @{scope().alias}
                      </span>
                      <Show when={scope().canWrite === false}>
                        <span class="rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-medium">
                          <T>Read-only</T>
                        </span>
                      </Show>
                      <button
                        type="button"
                        class="ml-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full text-primary/80 transition-colors hover:bg-primary/20 hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        aria-label={t(msg("Remove space scope"))}
                        onClick={clearSpaceScopeMention}
                      >
                        <X class="h-3 w-3" aria-hidden="true" />
                      </button>
                    </span>
                  </div>
                )}
              </Show>
              <Show when={visibleArtifactMentions().length > 0}>
                <div
                  class="composer-artifact-mentions flex flex-wrap gap-2"
                  aria-label="Attached files"
                >
                  <For each={visibleArtifactMentions()}>
                    {(item) => (
                      <ArtifactMentionPreview
                        id={item.mention.id}
                        label={item.displayToken.slice(1)}
                        showFile
                      />
                    )}
                  </For>
                </div>
              </Show>
              <div
                class="composer-message-box-row relative w-full mb-2"
                data-has-prompt-suggestion={
                  !accountTransitionMasked() && promptSuggestions.suggestion()
                    ? "true"
                    : undefined
                }
              >
                <Loading fallback={null}>
                  <RepoMentionPopover
                    items={mentionFiltered()}
                    agentCatalogPending={
                      contextPickerActive() &&
                      agentMentionCatalogEnabled() &&
                      (mentionAgents.status === "pending" ||
                        mentionAgents.isFetching)
                    }
                    skillMode={skillPickerActive()}
                    filesError={
                      skillPickerActive()
                        ? skillCatalog.isError ||
                          savedWorkflows.isError ||
                          skillPolicyError()
                        : mentionFiles.isError || agentToolCatalogError()
                    }
                    isLoading={
                      skillPickerActive()
                        ? !skillPolicyError() &&
                          (skillCatalog.isPending ||
                            skillCatalog.isFetching ||
                            savedWorkflows.isPending ||
                            threadPolicyPending())
                        : Boolean(
                            showingLocalAgents() ||
                            githubRepos.isPending ||
                            mcpServers.isPending ||
                            composioApps.isPending ||
                            (composioApps.isPlaceholderData &&
                              composioApps.isFetching) ||
                            (mcpServers.isPlaceholderData &&
                              mcpServers.isFetching) ||
                            (ownedApps.isPlaceholderData &&
                              ownedApps.isFetching) ||
                            (mentionActive() &&
                              (threadPolicyPending() ||
                                (mentionPolicy().kind === "pending" &&
                                  !agentToolCatalogError() &&
                                  activeGraph().canWrite))) ||
                            fileTerm() !== mentionQuery().trim() ||
                            mentionFiles.isFetching
                          )
                    }
                    onRetryFiles={() => {
                      if (skillPickerActive()) {
                        void skillCatalog.refetch()
                        void savedWorkflows.refetch()
                        if (pendingAgentThread()) {
                          void pendingSkillAgent.refetch()
                        }
                        if (policyThreadId()) void threadToolPolicy.refetch()
                      } else {
                        void mentionFiles.refetch()
                        if (agentToolCatalogError()) {
                          void agentToolCatalog.refetch()
                        }
                      }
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
                <ComposerEditor
                  ref={attachTextarea}
                  // Stable handle for the simulator harnesses. The placeholder
                  // is state-dependent (queue, streaming, shell variant), so it
                  // cannot identify the composer.
                  data-testid="chat-composer-textarea"
                  readonly={
                    isLiveDictating() ||
                    (accountTransitionMasked() &&
                      activeComposerAccountScope() === transitionSourceScope)
                  }
                  aria-busy={accountTransitionMasked() ? "true" : undefined}
                  // The placeholder is state-dependent, so it cannot be the
                  // accessible name either — and a placeholder is not a label:
                  // it disappears the moment there is text to read it against.
                  // The bot's name is fixed for the chat, so it belongs in the
                  // label: "Message Ditto" in an agent's chat misdirects.
                  aria-label={
                    codeComposerActive()
                      ? t(msg("Describe the code task"))
                      : activeBotName()
                        ? t(msg("Message {{name}}"), { name: activeBotName() })
                        : t(msg("Message Ditto"))
                  }
                  autofocus={shouldUseMobileAutofocus()}
                  aria-keyshortcuts={shortcutAriaKeyShortcuts(
                    keyboardShortcut("focus-chat-input"),
                    isMac
                  )}
                  mentions={accountTransitionMasked() ? [] : visibleMentions()}
                  mentionActive={!accountTransitionMasked() && mentionActive()}
                  enterKeyBehavior={enterKeyBehavior()}
                  isMobile={isMobile && !isTablet}
                  maxInlinePasteLength={
                    !accountTransitionMasked() &&
                    isCurrentPrincipal() &&
                    !isUploading() &&
                    !isWaitingForResponse()
                      ? LONG_TEXT_PASTE_MARKDOWN_THRESHOLD_CHARS
                      : undefined
                  }
                  memoryReferencesEnabled={
                    !accountTransitionMasked() &&
                    isCurrentPrincipal() &&
                    memoryReferencesEnabled()
                  }
                  optimizePropSync={composerRichEditorPropSyncEnabled()}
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
                    !accountTransitionMasked() &&
                    !mentionActive() &&
                    canDrawSuggestionAfter(composerText()) &&
                    promptSuggestions.suggestion()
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
                  onMouseDown={(event) => {
                    // Auto-focus on a thread switch is not user intent. Warm
                    // files and any thread policy on a real editor press instead.
                    if (
                      event.button !== 0 ||
                      composerText() ||
                      mentionActive() ||
                      temporaryComposerActive() ||
                      codeChromeActive() ||
                      pendingAgentThread()
                    )
                      return
                    const scope = currentMentionPrefetchScope(true)
                    if (scope)
                      prefetchScopedMentionSources(
                        { ...scope, includeWorkflows: false },
                        queryClient
                      )
                  }}
                  onInput={handleTextareaChange}
                  onScroll={(event) => {
                    setComposerScrollTop(event.currentTarget.scrollTop)
                    if (composerScrollFollowEnabled()) {
                      composerScrollFollow.onScroll(event.currentTarget)
                    }
                  }}
                  onFocus={(event) => {
                    setIsTextareaFocused(true)
                    syncPromptFocus()
                    updatePromptSelection(event.currentTarget)
                    if (!mentionActive()) {
                      const scope = currentMentionPrefetchScope()
                      if (scope) scheduleComposerMentionPrefetch(scope)
                    }
                  }}
                  onBlur={(event) => {
                    if (
                      event.relatedTarget instanceof Node &&
                      contextDeckRef?.contains(event.relatedTarget)
                    ) {
                      setIsContextFocused(true)
                    }
                    setIsTextareaFocused(false)
                    syncPromptFocus()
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
                    !accountTransitionMasked() &&
                    !mentionActive() &&
                    canDrawSuggestionAfter(composerText()) &&
                    promptSuggestions.suggestion()
                      ? ""
                      : isVisibleAgentStreaming() && !composerHasText()
                        ? typingPlaceholder()
                        : defaultComposerPlaceholder()
                  }
                  disabled={isUploading()}
                  class={textareaClass()}
                  style={{
                    "--prompt-suggestion-height": promptGhostHeight()
                      ? `${promptGhostHeight()}px`
                      : undefined,
                    "min-height": promptGhostHeight()
                      ? `${promptGhostHeight()}px`
                      : undefined,
                    "background-color":
                      effectiveTheme() === "light" ? "var(--card)" : undefined,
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
                    accountTransitionMasked() ||
                    mentionActive() ||
                    !canDrawSuggestionAfter(composerText())
                      ? null
                      : promptSuggestions.suggestion()
                  }
                  textarea={composerFieldElement()}
                  scrollTop={composerScrollTop()}
                  onHeight={setPromptGhostHeight}
                  onAccept={acceptPromptSuggestion}
                  onSend={sendPromptSuggestion}
                  onDismiss={() => {
                    // Read focus first: hiding the row can drop it on <body>.
                    const fromActions = !!document.activeElement?.closest?.(
                      PROMPT_SUGGESTION_ACTIONS_SELECTOR
                    )
                    promptSuggestions.dismiss()
                    // The dismissed control disappears; give focus back to
                    // the draft rather than dropping it on the page.
                    if (fromActions && canFocusTextareaNode(textAreaRef))
                      textAreaRef.focus({ preventScroll: true })
                  }}
                  onRestoreFocus={() => {
                    if (canFocusTextareaNode(textAreaRef))
                      textAreaRef.focus({ preventScroll: true })
                  }}
                  onActionsFocusChange={syncPromptFocus}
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
                    ref={(el) => {
                      contextDeckRef = el
                    }}
                    class="composer-context-deck"
                    data-layout={composerLayout()}
                    style={{
                      "--app-model-drawer-rows": Math.ceil(
                        (currentAutoLevel() === undefined
                          ? availableReasoningLevels().length + 1
                          : AUTO_LEVELS.length) / 3
                      ),
                    }}
                    aria-hidden={composerLayout() === "idle" ? "true" : "false"}
                    inert={composerLayout() === "idle" ? true : undefined}
                  >
                    <div
                      class="composer-deck-panel composer-context-panel"
                      data-active={isContextPanelVisible() ? "true" : "false"}
                      aria-hidden={!isContextPanelVisible() ? "true" : "false"}
                      inert={!isContextPanelVisible() ? true : undefined}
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
                            <OptionalLazyBoundary name="CodeComposerControls">
                              <Loading fallback={null}>
                                <CodeComposerWorkspace triggerClass="composer-context-chip code-workspace-chip" />
                                <CodeComposerHarness
                                  triggerClass="composer-context-chip code-harness-chip"
                                  disabled={!isContextPanelVisible()}
                                />
                              </Loading>
                            </OptionalLazyBoundary>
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
                          onKeyDown={(event) => {
                            if (
                              event.key === "Enter" &&
                              event.repeat &&
                              !isComposingKey(event)
                            )
                              event.preventDefault()
                            navigateModelDrawer(event)
                          }}
                          aria-label={
                            fusionActive()
                              ? currentModelAriaLabel()
                              : `${currentModelLabel()}, ${reasoningLabel(currentReasoningEffort())}`
                          }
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
                              // The tap's click follows this pointerup. When
                              // the picker opens over the card (a cramped
                              // screen) that click would land inside it.
                              if (!isMobileModelPickerOpen())
                                swallowTapClick(event)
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
                      </Show>
                    </div>

                    <div
                      id="v2-composer-model-drawer"
                      onKeyDown={navigateModelDrawer}
                      class="composer-deck-panel composer-model-drawer-panel"
                      data-active={
                        composerLayout() === "model" ? "true" : "false"
                      }
                      role="menu"
                      aria-label={t(msg("Model options"))}
                      aria-hidden={
                        composerLayout() !== "model" ? "true" : "false"
                      }
                      inert={composerLayout() !== "model" ? true : undefined}
                    >
                      <Show
                        when={currentAutoLevel() === undefined}
                        fallback={
                          <div class="composer-model-drawer-section">
                            <div class="composer-context-menu-label">
                              <T>How Auto chooses</T>
                            </div>
                            <div
                              class="composer-reasoning-options"
                              role="group"
                              aria-label={t(msg("How Auto chooses"))}
                            >
                              <For each={AUTO_LEVELS}>
                                {(level) => (
                                  <button
                                    type="button"
                                    role="menuitemradio"
                                    class="composer-context-menu-item"
                                    aria-checked={
                                      currentAutoLevel() === level
                                        ? "true"
                                        : "false"
                                    }
                                    aria-disabled={
                                      canChooseAuto() ? undefined : "true"
                                    }
                                    tabindex={
                                      composerLayout() === "model" ? 0 : -1
                                    }
                                    onClick={() => chooseAuto(level)}
                                  >
                                    <span>{t(AUTO_LEVEL_NAMES[level])}</span>
                                    <Show when={currentAutoLevel() === level}>
                                      <BrandIcon name="check" />
                                    </Show>
                                  </button>
                                )}
                              </For>
                            </div>
                          </div>
                        }
                      >
                        <Show
                          when={isModelChoiceKnown()}
                          fallback={
                            <div
                              class="composer-model-drawer-section"
                              aria-busy="true"
                            />
                          }
                        >
                          <div class="composer-model-drawer-section">
                            <div class="composer-context-menu-label">
                              <T>Reasoning effort</T>
                            </div>
                            <div
                              class="composer-reasoning-options"
                              role="group"
                              aria-label={t(msg("Reasoning effort"))}
                            >
                              <button
                                type="button"
                                role="menuitemradio"
                                class="composer-context-menu-item"
                                aria-checked={
                                  currentReasoningEffort() === ""
                                    ? "true"
                                    : "false"
                                }
                                tabindex={composerLayout() === "model" ? 0 : -1}
                                onClick={() => {
                                  updateReasoningEffort("")
                                  closeModelDrawer()
                                }}
                              >
                                <span>
                                  <T>Automatic</T>
                                </span>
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
                                    tabindex={
                                      composerLayout() === "model" ? 0 : -1
                                    }
                                    onClick={() => {
                                      updateReasoningEffort(level.value)
                                      closeModelDrawer()
                                    }}
                                  >
                                    <span>
                                      {t(REASONING_LABELS[level.value])}
                                    </span>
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
                        </Show>
                      </Show>
                      <div class="composer-model-drawer-section">
                        <div class="composer-context-menu-label">
                          <T>Model</T>
                        </div>
                        <button
                          type="button"
                          role="menuitemradio"
                          class="composer-context-menu-item composer-auto-choice"
                          aria-checked={
                            currentAutoLevel() === undefined ? "false" : "true"
                          }
                          aria-disabled={canChooseAuto() ? undefined : "true"}
                          tabindex={composerLayout() === "model" ? 0 : -1}
                          onClick={() =>
                            chooseAuto(savedAutoLevel() ?? DEFAULT_AUTO_LEVEL)
                          }
                        >
                          <span
                            class="composer-model-choice-logo"
                            aria-hidden="true"
                          >
                            <SiDittoRouter class="size-5" />
                          </span>
                          <span>
                            <T>Auto</T>
                          </span>
                          <Show when={currentAutoLevel() !== undefined}>
                            <BrandIcon name="check" />
                          </Show>
                        </button>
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
                            <Show
                              when={currentAutoLevel() === undefined}
                              fallback={<Bot class="size-5" />}
                            >
                              {getModelIcon(
                                currentModelDisplayName(),
                                currentModelDetails()?.provider as
                                  | Vendor
                                  | undefined,
                                "size-5",
                                currentModelName()
                              ) ?? <Bot class="size-5" />}
                            </Show>
                          </span>
                          <span class="composer-model-choice-name">
                            {currentAutoLevel() === undefined
                              ? currentModelDisplayName()
                              : t(msg("Choose model"))}
                          </span>
                          <ChevronDown
                            class="composer-model-choice-chevron"
                            aria-hidden="true"
                          />
                          <Show when={currentAutoLevel() === undefined}>
                            <span class="composer-menu-value">
                              <T>Choose model</T>
                            </span>
                          </Show>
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
                        <OptionalLazyBoundary name="ModelSwitchModal">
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
                              agent={agentModelTarget()}
                            />
                          </Loading>
                        </OptionalLazyBoundary>
                      </Show>
                    </div>
                  </div>
                </>

                <Show when={!isVoiceRecording()}>
                  <DictationRecoveryNotice
                    uid={authUser()?.uid}
                    refreshKey={isVoiceRecording()}
                    onRecover={recoverDictation}
                  />
                </Show>
                <Show
                  when={!isVoiceRecording()}
                  fallback={
                    <OptionalLazyBoundary
                      name="InlineVoiceRecorder"
                      fallback={(retry) => (
                        <VoiceRecorderUnavailable
                          onRetry={retry}
                          onCancel={cancelVoiceRecording}
                        />
                      )}
                    >
                      <Loading
                        fallback={
                          <div
                            class="flex min-h-11 items-center px-3"
                            role="status"
                          >
                            <Loader2 class="size-4 animate-spin" />
                            <span class="sr-only">{t(msg("Loading…"))}</span>
                          </div>
                        }
                      >
                        <ScopedVoiceRecorder
                          dictation={voiceRecordingIntent() === "dictation"}
                          recoverRecordingId={
                            isLiveDictating() ? recoverRecordingId() : undefined
                          }
                          onRecoveryEnded={() => {
                            setDictationBaseText(composerText())
                            setRecoverRecordingId(undefined)
                          }}
                          initialText={
                            isLiveComposing() ? dictationBaseText() : undefined
                          }
                          audioAttachmentDisabledReason={audioInputDisabledReason()}
                          onLiveText={
                            isLiveComposing()
                              ? handleLiveDictationText
                              : undefined
                          }
                          onDictationComplete={
                            isLiveComposing()
                              ? handleLiveDictationComplete
                              : undefined
                          }
                          onDictationSend={
                            isLiveComposing()
                              ? handleLiveDictationSend
                              : undefined
                          }
                          sendDisabled={
                            isLiveDictating()
                              ? showSalesPitch() ||
                                isUploading() ||
                                isAuthLoading() ||
                                sendLatchBlocks() ||
                                codeTaskStartPending() ||
                                !!composerWriteBlockedReason() ||
                                !!codeThreadReplyBlockedReason()
                              : undefined
                          }
                          onRestoreText={
                            isLiveComposing()
                              ? handleLiveDictationRestore
                              : undefined
                          }
                          onCancel={cancelVoiceRecording}
                        />
                      </Loading>
                    </OptionalLazyBoundary>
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
                          <TooltipTrigger
                            as={Button}
                            variant="ghost"
                            size="icon"
                            onClick={openMobileMentionMenu}
                            aria-label={t(msg("Add connected source"))}
                            class="h-11 w-11 rounded-full bg-card ring-1 ring-border shadow-sm shadow-paper transition-all active:bg-muted"
                            onPointerDown={vibrateLight}
                          >
                            <AtSign class="h-5 w-5" />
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
                          <TooltipTrigger
                            as={Button}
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
                            // Never the whole menu: tasks, the Vault and, on
                            // phones, the model picker are in it too.
                            sourceDisabledReason={(source) =>
                              source === "files"
                                ? fileInputDisabledReason()
                                : imageInputDisabledReason()
                            }
                            trigger="plain-plus"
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
                              <DropdownMenuItem
                                data-testid="composer-attach-model-item"
                                aria-label={currentModelAriaLabel()}
                                onSelect={() => {
                                  compactAttachAction = toggleModelDrawer
                                }}
                                disabled={isUploading()}
                                class="composer-menu-item"
                              >
                                <BrandIcon name="models" />
                                <span>
                                  <Show
                                    when={fusionActive()}
                                    fallback={currentModelDisplayName()}
                                  >
                                    <T>
                                      Fusion · <Var>{fusion.count()}</Var>
                                    </T>
                                  </Show>
                                </span>
                              </DropdownMenuItem>
                            </Show>
                            <Show when={hasAudioInput()}>
                              <DropdownMenuItem
                                onSelect={startMeetingMode}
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
                                onSelect={startVoiceRecording}
                                disabled={isUploading()}
                                onPointerDown={vibrateLight}
                                class="composer-menu-item"
                              >
                                <BrandIcon name="mic" />
                                <span>Audio message</span>
                              </DropdownMenuItem>
                            </Show>
                            <Show when={canOpenVault()}>
                              <DropdownMenuItem
                                class="composer-menu-item"
                                onSelect={() => {
                                  const scope = composerScopeKey()
                                  compactAttachAction = () => {
                                    if (scope === composerScopeKey())
                                      setVaultScope(scope)
                                  }
                                }}
                              >
                                <KeyRound class="brand-icon" />
                                <T>Vault</T>
                              </DropdownMenuItem>
                            </Show>
                            <DropdownMenuItem
                              onSelect={requestAgentTasksContextual}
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
                              <TooltipTrigger
                                as={DropdownMenuTrigger}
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
                                <TooltipTrigger
                                  as={Button}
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
                                <TooltipTrigger
                                  as={Button}
                                  variant="ghost"
                                  size="icon"
                                  onClick={startVoiceRecording}
                                  disabled={isUploading()}
                                  aria-label={t(msg("Audio message"))}
                                  class="h-10 w-10 rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                  onPointerDown={vibrateLight}
                                >
                                  <Mic class="h-5 w-5" />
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
                              <TooltipTrigger
                                as={DropdownMenuTrigger}
                                disabled={isUploading()}
                                aria-label={t(msg("Voice options"))}
                                class="inline-flex h-10 w-10 items-center justify-center rounded-full bg-card ring-1 ring-border shadow-sm shadow-surface hover:scale-110 hover:ring-primary hover:shadow-md transition-all disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:scale-100"
                                onPointerDown={vibrateLight}
                              >
                                <Mic class="h-5 w-5" />
                              </TooltipTrigger>
                              <TooltipContent>
                                {isUploading()
                                  ? t(msg("Uploading files..."))
                                  : t(msg("Voice options"))}
                              </TooltipContent>
                            </Tooltip>
                            <DropdownMenuContent align="end">
                              <DropdownMenuItem
                                onSelect={startMeetingMode}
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
                                onSelect={startVoiceRecording}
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

                      <div
                        class="composer-trailing-group"
                        data-testid="composer-trailing-group"
                      >
                        <Show when={showDictationButton()}>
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
                                ? t(
                                    msg(
                                      "End the live call to dictate a message"
                                    )
                                  )
                                : t(msg("Dictate message"))}
                            </TooltipContent>
                          </Tooltip>
                        </Show>

                        {/* Single primary action button: Live Mode when idle
                            and empty, Stop only when busy and empty, and Send
                            whenever the composer has text or an attachment
                            (submitting while busy steers normally). */}
                        <div
                          ref={(el) =>
                            guardSharedButtonPlace(el, () =>
                              showComposerLiveAction()
                                ? "live"
                                : showStopInSendSlot()
                                  ? "stop"
                                  : "send"
                            )
                          }
                          class="composer-send-slot"
                          data-composer-mode={composerVisualMode()}
                          data-composer-draft={composerDraftState()}
                          data-composer-turn={composerTurnState()}
                        >
                          <div class="composer-submit-actions flex items-center gap-2">
                            <Show when={showComposerLiveAction()}>
                              <LiveModeButton
                                placement="composer"
                                class="composer-primary-action-button"
                                disabledReason={
                                  validatingDocuments()
                                    ? t(msg("Checking files..."))
                                    : isUploading()
                                      ? t(msg("Uploading files..."))
                                      : undefined
                                }
                              />
                            </Show>
                            <Show when={!showComposerLiveAction()}>
                              <Tooltip>
                                <TooltipTrigger
                                  type="button"
                                  onClick={(event: MouseEvent) => {
                                    if (showStopInSendSlot()) {
                                      handleStopGeneration(event)
                                      return
                                    }
                                    handleSubmit()
                                  }}
                                  disabled={
                                    (showStopInSendSlot() && stoppingHere()) ||
                                    (!showStopInSendSlot() &&
                                      ((!editingMessage() &&
                                        !composerHasSendableInput()) ||
                                        showSalesPitch() ||
                                        isUploading() ||
                                        validatingDocuments() ||
                                        isAuthLoading() ||
                                        sendLatchBlocks() ||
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
                                          : validatingDocuments()
                                            ? t(msg("Checking files..."))
                                            : isUploading()
                                              ? "Uploading files..."
                                              : composerWriteBlockedReason()
                                                ? `${composerWriteBlockedReason()}. Switch workspaces to send.`
                                                : editingMessage()
                                                  ? "Save message edit"
                                                  : t(msg("Send message"))
                                  }
                                  class={cn(
                                    "composer-submit-button composer-primary-action-button inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full p-0 transition-colors disabled:opacity-50 disabled:cursor-not-allowed",
                                    showStopInSendSlot()
                                      ? "bg-destructive text-destructive-foreground"
                                      : "bg-card ring-1 ring-border"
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
                                      <Show
                                        when={
                                          codeTaskStartPending() ||
                                          validatingDocuments()
                                        }
                                        fallback={
                                          <svg
                                            class="brand-icon composer-send-arrow"
                                            viewBox="0 0 24 24"
                                            fill="none"
                                            stroke="currentColor"
                                            stroke-width="2.2"
                                            stroke-linecap="round"
                                            stroke-linejoin="round"
                                            aria-hidden="true"
                                          >
                                            <path d="M12 19V5M6 11l6-6 6 6" />
                                          </svg>
                                        }
                                      >
                                        <Loader2
                                          class="h-5 w-5 animate-spin"
                                          aria-hidden="true"
                                        />
                                      </Show>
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
                  </div>
                </Show>

                <input
                  id="image-upload"
                  type="file"
                  multiple
                  accept="image/*"
                  style={{ display: "none" }}
                  disabled={!!imageInputDisabledReason()}
                  onInput={(event) => void handlePickedFiles(event)}
                  aria-label={t(msg("Upload image"))}
                />
                <input
                  id="pdf-upload"
                  type="file"
                  multiple
                  accept={documentAccept()}
                  style={{ display: "none" }}
                  disabled={!!fileInputDisabledReason()}
                  onInput={(event) => void handlePickedFiles(event)}
                  aria-label={t(msg("Upload document"))}
                />
                <input
                  id="audio-upload"
                  type="file"
                  multiple
                  accept="audio/wav, audio/x-wav, audio/mp3, audio/mpeg, audio/mpga, audio/mp4, audio/x-m4a, audio/m4a, audio/ogg, audio/flac, audio/aac, audio/x-aac, audio/pcm, audio/webm"
                  style={{ display: "none" }}
                  disabled={!!audioInputDisabledReason()}
                  onInput={(event) => void handlePickedFiles(event)}
                  aria-label={t(msg("Upload audio"))}
                />
              </Loading>
            </>
          </Show>
        </ComposerFrame>
      </div>

      {/* Lazily mount the model catalog modal only while open. When mounted
          while closed, its catalog queries can suspend during New Chat surface
          restoration and tear down the app-wide shell. */}
      <Show when={isModelSwitchOpen() && isDesktopViewport()}>
        <OptionalLazyBoundary name="ModelSwitchModal">
          <Loading fallback={null}>
            <ModelSwitchModal
              isOpen
              onClose={closeModelSwitch}
              returnFocusTo={modelSwitchReturnFocusTo()}
              agent={agentModelTarget()}
            />
          </Loading>
        </OptionalLazyBoundary>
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
