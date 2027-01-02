import {
  AgentRosterCard,
  AgentRosterUpdateMarker,
  ArtifactDeleteApprovalCard,
  AskUserQuestionToolCard,
  BrowserActionApprovalCard,
  BrowserLoginCard,
  ChatAccountConnectionCard,
  ChatAppConnectionsCard,
  FeedbackApprovalCard,
  FeedbackFollowUpCard,
  InstagramWriteApprovalCard,
  PRConversationCard,
  RecipeApprovalCard,
  SeedMemoriesDisplay,
  TokenUsageDisplay,
  ToolApprovalCard,
  TweetDraftCard,
  WorkflowRunReportCard,
  XWriteApprovalCard,
} from "./feedCards"
import { parsePRCard, type PRCard } from "@/api/prPanel"
import { isMarkdownFilename } from "@/lib/attachmentNames"
import type { ChatProgressState } from "@/lib/chatProgress"
import { literalTags } from "@/lib/literalTags"
import AudioPlaybackWaveform from "@/components/AudioPlaybackWaveform"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import AgentProgressLine from "./AgentProgressLine"
import {
  FLAG_CHAT_CARD_OPEN_IN_APP,
  FLAG_INSTAGRAM_LOCAL_AUTH,
  FLAG_INSTAGRAM_NATIVE_SCHEDULE,
  FLAG_INSTAGRAM_WRITE_TOOLS,
  FLAG_X_LOCAL_AUTH,
  FLAG_X_WRITE_TOOLS,
} from "@/api/features"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { useAuth } from "@/hooks/useAuth"
import { useCachedFeature, useFeatureFlags } from "@/hooks/useFeatures"
import { useAndroidRenderingStability } from "@/lib/androidRenderingStability"
import type { DittoAppIcon } from "@/components/shell/AppIcons"
import {
  AlertCircle,
  AtSign,
  BookOpen,
  Brain,
  Briefcase,
  Camera,
  Check,
  ChevronDown,
  ChevronRight,
  Clapperboard,
  Database,
  FileText,
  Globe,
  Hash,
  Image as ImageIcon,
  KeyRound,
  LayoutGrid,
  Link,
  Loader2,
  Megaphone,
  MessageCircleQuestion,
  MessageSquare,
  Minus,
  Palette,
  Pause,
  Play,
  Plug,
  Search,
  SlidersHorizontal,
  Terminal,
  Users,
  Volume2,
  Waypoints,
  Wrench,
} from "@/components/shell/AppIcons"
import { ExternalLink } from "lucide-solid"
import {
  type ChatAppDiscoveryApp,
  isChatAppDiscoveryTool,
  isChatConnectorPanelTool,
  parseChatAppDiscoveryApps,
  parseChatConnectorPanelApps,
} from "./chatAppConnectionsCardProtocol"
import {
  Accessor,
  children,
  Component,
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onSettled,
  Show,
  untrack,
} from "solid-js"
import { z } from "zod"
import { ContentV2, CreateImageResultSchema } from "@/api/getMemories"
import { Button } from "@/components/ui/button"
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible"
import { msg, Plural, T, useT } from "@/i18n"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { useImageViewerHandler } from "@/hooks/useImageViewerHandler"
import { parseMessageTokenUsage } from "@/lib/messageTokenUsage"
import {
  formatBlockedSideEffectReason,
  parseBlockedSideEffectToolResult,
} from "./BlockedSideEffectsPill"
import {
  formatDeduplicatedResultDetail,
  parseDeduplicatedToolResult,
} from "./toolResultDedup"
import {
  personalPRActionDone,
  personalPRActionLabel,
} from "./personalPRActions"
import {
  isAskUserQuestionResult,
  isAskUserQuestionTool,
  parseAskUserQuestions,
} from "@/lib/askUserQuestion"
import { parseDittoLink } from "@/lib/ditto-links"
import { removeDuplicateArtifactLinks } from "@/lib/removeDuplicateArtifactLinks"
import { formatMediaTime } from "@/lib/time"
import { cn } from "@/lib/utils"
import { sendErrorFeedback } from "@/lib/errors/notifyError"
import MarkdownRenderer from "../MarkdownRenderer"
import {
  isViewToolName,
  needsViewFallback,
  viewOutcome,
  ViewSchema,
} from "./viewProtocol"
import { CodeModeScript, createCodeModePreparation } from "./CodeModeScript"
import Spinner from "@/components/ui/Spinner"
import {
  CHAT_ATTACHMENT_IMAGE_FRAME_CLASS,
  CHAT_ATTACHMENT_IMAGE_FRAME_STYLE,
  CHAT_GENERATED_IMAGE_OBJECT_CLASS,
  CHAT_IMAGE_BUTTON_CLASS,
  CHAT_IMAGE_OBJECT_CLASS,
} from "./chatImageLayout"
import { ChatImageSlot } from "./ChatImageSlot"
import { chatImageNames } from "./chatImageNames"
import { ImageCarousel } from "./ImageCarousel"
import { WordAttachmentCard } from "./WordAttachmentCard"
import { MemoryResultCard } from "./MemoryResultCard"
import { SubjectResultCard } from "./SubjectResultCard"
import {
  findBrowserSessionInToolResult,
  isAboutBlankBrowserSession,
  isBrowserToolName,
  isSuppressedBlankBrowserResult,
  parseBrowserToolResult,
} from "@/lib/browserToolResult"
import { BrowserSessionCard } from "./BrowserSessionCard"
import {
  isBrowserLoginOutput,
  parseBrowserLoginResult,
} from "./browserLoginCardProtocol"
import { parseBrowserActionProposal } from "./browserActionApprovalCardProtocol"
import { parseFeedbackFollowUpProposal } from "./feedbackFollowUpCardProtocol"
import { parseArtifactDeleteProposal } from "./artifactDeleteApprovalCardProtocol"
import { isRecoverableXReplyError } from "./xWriteApprovalCardProtocol"
import { parseXWriteProposal } from "@/lib/xWriteProposal"
import { parseInstagramWriteProposal } from "@/lib/instagramWriteProposal"
import { parseFeedbackApprovalProposal } from "./feedbackApprovalCardProtocol"
import { parseRecipeApprovalProposal } from "./recipeApprovalCardProtocol"
import { parseWorkflowRunReport } from "./workflowRunReportCardProtocol"
import {
  isGenerativeCardOutput,
  matchGenerativeCard,
  parseStructuredRecord,
  renderGenerativeCard,
} from "./GenerativeCardRuntime"
import {
  skillImportFallback,
  SkillImportSchema,
} from "./skillImportCardProtocol"
import { parseToolApprovalProposal } from "./toolApprovalCardProtocol"
import { FLAG_ARTIFACT_LINK_REFRESH, FLAG_TWEET_CARD } from "@/api/features"
import {
  parseTweetDraftCardProposal,
  type TweetDraftCardProposal,
} from "@/lib/tweetCardState"
import { xLocalAuthClient, type XLocalStatus } from "@/lib/xLocalAuth"

const FlagGatedTweetDraftCard: Component<{
  proposal: TweetDraftCardProposal
}> = (props) => {
  const tweetCardEnabled = useCachedFeature(FLAG_TWEET_CARD)
  const xLocalAuthEnabled = useCachedFeature(FLAG_X_LOCAL_AUTH)
  const [xLocalStatus, setXLocalStatus] = createSignal<
    XLocalStatus | undefined
  >(undefined)

  createEffect(
    () => [tweetCardEnabled(), xLocalAuthEnabled()] as const,
    ([enabled, localAuthOn]) => {
      if (!enabled || !localAuthOn || !xLocalAuthClient.isDesktopSupported()) {
        setXLocalStatus(undefined)
        return
      }
      let cancelled = false
      void xLocalAuthClient
        .status()
        .then((res) => {
          if (!cancelled && res.ok) setXLocalStatus(res.value)
        })
        .catch(() => {})
      return () => {
        cancelled = true
      }
    }
  )

  return (
    <Show when={tweetCardEnabled()}>
      <TweetDraftCard proposal={props.proposal} xLocalStatus={xLocalStatus} />
    </Show>
  )
}
import {
  normalizeChatAppProvider,
  resolveChatAppLink,
} from "@/lib/chatAppLinks"
import { OpenInChatAppButton } from "./OpenInChatAppButton"
import { SendProgress } from "./SendProgress"
import { CardOutcomeProvider } from "./cardOutcome"
import { parseConnectorAccountAction } from "./chatAccountConnectionCardProtocol"
import {
  parseAgentRosterResult,
  parseAgentRosterUpdate,
} from "@/api/agentRosters"
import { ToolSearchResultsCard } from "./ToolSearchResultsCard"
import {
  parseToolSearchQuery,
  parseToolSearchResults,
} from "./toolSearchResultsCardProtocol"
import {
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY,
  ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE,
  hasAndroidExplicitContentSafety,
} from "@/lib/androidModeration"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import ConnectorTranscript from "./ConnectorTranscript"
import { parseConnectorToolMessages } from "@/lib/connectorToolMessages"
import { useThinkingAgentName } from "./thinkingAgentContext"
import {
  SaveAsWorkflowButton,
  type SaveAsWorkflowSource,
} from "./SaveAsWorkflowButton"
import { getInteractiveToolResultRecord } from "@/lib/interactiveToolResults"
import type {
  FeedPairAddress,
  FeedSide,
  FeedSummary,
} from "@/api/conversationFeed"
import {
  FeedDeferredPart,
  FeedDetails,
  FeedEarlierParts,
  FeedTextTail,
  keptIndices,
} from "./FeedLazy"
import {
  isEncryptionSetupCard,
  messagingAppsCardApps,
} from "@/lib/systemNotificationEvent"
import { homeTurnCardRecord } from "@/lib/homeTurnCard"
import { homeAnswerText } from "@/lib/homeAnswerText"
import {
  formatCollapsedErrorSummary,
  MAX_COLLAPSED_ERROR_SUMMARY_CHARS,
} from "./toolErrorSummary"

// Drawn only during inbox-first setup (DITTO-2777, DITTO-2779), so they stay
// out of the chat bundle.
const HomeTurnCards = lazy(() => import("./HomeTurnCards"))
const MessagingAppsCard = lazy(
  () => import("@/components/onboarding/MessagingAppsCard")
)
const EncryptionSetupCard = lazy(
  () => import("@/components/onboarding/EncryptionSetupCard")
)

/** User-friendly metadata for each tool */
const TOOL_META: Record<
  string,
  { icon: DittoAppIcon; activeLabel: string; doneLabel: string }
> = {
  present_connector_panel: {
    icon: Plug,
    activeLabel: msg("Preparing app connections..."),
    doneLabel: msg("Presented app connections"),
  },
  suggest_agents: {
    icon: Users,
    activeLabel: msg("Putting a team together..."),
    doneLabel: msg("Suggested a team"),
  },
  update_agent_roster: {
    icon: Users,
    activeLabel: msg("Updating the team..."),
    doneLabel: msg("Updated the team"),
  },
  list_connected_accounts: {
    icon: Plug,
    activeLabel: msg("Checking connected accounts..."),
    doneLabel: msg("Checked connected accounts"),
  },
  rename_connected_account: {
    icon: Plug,
    activeLabel: msg("Renaming account..."),
    doneLabel: msg("Renamed account"),
  },
  offer_account_connection: {
    icon: Plug,
    activeLabel: msg("Preparing sign-in..."),
    doneLabel: msg("Offered a sign-in"),
  },
  disconnect_connected_account: {
    icon: Plug,
    activeLabel: msg("Disconnecting account..."),
    doneLabel: msg("Disconnect account"),
  },
  connect_mcp_server: {
    icon: Plug,
    activeLabel: msg("Preparing MCP sign-in..."),
    doneLabel: msg("Offered an MCP sign-in"),
  },
  discover_capabilities: {
    icon: FileText,
    activeLabel: msg("Looking up Ditto features..."),
    doneLabel: msg("Looked up Ditto features"),
  },
  search_web: {
    icon: Globe,
    activeLabel: msg("Searching the web..."),
    doneLabel: msg("Searched the web"),
  },
  search_x: {
    icon: AtSign,
    activeLabel: msg("Searching X..."),
    doneLabel: msg("Searched X"),
  },
  x_create_post: {
    icon: AtSign,
    activeLabel: msg("Drafting X post..."),
    doneLabel: msg("Drafted X post"),
  },
  x_reply_post: {
    icon: AtSign,
    activeLabel: msg("Drafting X reply..."),
    doneLabel: msg("Drafted X reply"),
  },
  x_quote_post: {
    icon: AtSign,
    activeLabel: msg("Drafting X quote..."),
    doneLabel: msg("Drafted X quote"),
  },
  x_repost: {
    icon: AtSign,
    activeLabel: msg("Preparing X repost..."),
    doneLabel: msg("Prepared X repost"),
  },
  x_send_dm: {
    icon: AtSign,
    activeLabel: msg("Drafting X DM..."),
    doneLabel: msg("Drafted X DM"),
  },
  present_telegram_bot_setup: {
    icon: KeyRound,
    activeLabel: msg("Preparing Telegram bot setup…"),
    doneLabel: msg("Opened Telegram bot setup"),
  },
  discord_bot_setup: {
    icon: Hash,
    activeLabel: msg("Getting Discord bot setup steps..."),
    doneLabel: msg("Got Discord bot setup steps"),
  },
  subnet_discord_setup: {
    icon: Hash,
    activeLabel: msg("Opening Bittensor Subnet Discord setup..."),
    doneLabel: msg("Opened Bittensor Subnet Discord setup"),
  },
  subnet_discord_connect: {
    icon: Hash,
    activeLabel: msg("Generating Finney subnet Discord challenge..."),
    doneLabel: msg("Generated Finney subnet Discord challenge"),
  },
  subnet_discord_confirm: {
    icon: Hash,
    activeLabel: msg("Verifying Finney remark for subnet Discord..."),
    doneLabel: msg("Checked Finney remark for subnet Discord"),
  },
  subnet_discord_status: {
    icon: Hash,
    activeLabel: msg("Checking Bittensor subnet Discord status..."),
    doneLabel: msg("Checked Bittensor subnet Discord status"),
  },
  subnet_discord_configure_webhook: {
    icon: Hash,
    activeLabel: msg("Updating subnet Discord webhook settings..."),
    doneLabel: msg("Updated subnet Discord webhook settings"),
  },
  subnet_discord_disconnect: {
    icon: Hash,
    activeLabel: msg("Disconnecting subnet Discord gateway..."),
    doneLabel: msg("Disconnected subnet Discord gateway"),
  },
  subnet_discord_list_channels: {
    icon: Hash,
    activeLabel: msg("Listing Bittensor Discord channels..."),
    doneLabel: msg("Listed Bittensor Discord channels"),
  },
  subnet_discord_read: {
    icon: Hash,
    activeLabel: msg("Reading Bittensor Discord channel..."),
    doneLabel: msg("Read Bittensor Discord channel"),
  },
  subnet_discord_post: {
    icon: Hash,
    activeLabel: msg("Posting to Bittensor subnet Discord..."),
    doneLabel: msg("Posted to Bittensor subnet Discord"),
  },
  subnet_discord_create_thread: {
    icon: Hash,
    activeLabel: msg("Creating Bittensor Discord thread..."),
    doneLabel: msg("Created Bittensor Discord thread"),
  },
  present_provider_key_card: {
    icon: KeyRound,
    activeLabel: msg("Preparing a secure API key card..."),
    doneLabel: msg("Showed a secure API key card"),
  },
  present_login_card: {
    icon: KeyRound,
    activeLabel: msg("Preparing a secure login card..."),
    doneLabel: msg("Showed a secure login card"),
  },
  discord_list_connections: {
    icon: Hash,
    activeLabel: msg("Checking Discord connection..."),
    doneLabel: msg("Checked Discord connection"),
  },
  discord_list_channels: {
    icon: Hash,
    activeLabel: msg("Listing Discord channels..."),
    doneLabel: msg("Listed Discord channels"),
  },
  discord_read_messages: {
    icon: Hash,
    activeLabel: msg("Reading Discord messages..."),
    doneLabel: msg("Read Discord messages"),
  },
  discord_search_messages: {
    icon: Hash,
    activeLabel: msg("Searching Discord messages..."),
    doneLabel: msg("Searched Discord messages"),
  },
  discord_search_chats: {
    icon: Hash,
    activeLabel: msg("Searching Discord chats..."),
    doneLabel: msg("Searched Discord chats"),
  },
  discord_resolve_user: {
    icon: Hash,
    activeLabel: msg("Finding Discord person..."),
    doneLabel: msg("Found Discord person"),
  },
  discord_send_message: {
    icon: Hash,
    activeLabel: msg("Sending Discord message..."),
    doneLabel: msg("Sent Discord message"),
  },
  discord_reply_message: {
    icon: Hash,
    activeLabel: msg("Replying on Discord..."),
    doneLabel: msg("Replied on Discord"),
  },
  discord_react_message: {
    icon: Hash,
    activeLabel: msg("Reacting on Discord..."),
    doneLabel: msg("Reacted on Discord"),
  },
  google_messages_list_connections: {
    icon: MessageSquare,
    activeLabel: msg("Checking Google Messages connection..."),
    doneLabel: msg("Checked Google Messages connection"),
  },
  google_messages_list_conversations: {
    icon: MessageSquare,
    activeLabel: msg("Listing Google Messages conversations..."),
    doneLabel: msg("Listed Google Messages conversations"),
  },
  google_messages_read_messages: {
    icon: MessageSquare,
    activeLabel: msg("Reading Google Messages..."),
    doneLabel: msg("Read Google Messages"),
  },
  google_messages_search_messages: {
    icon: MessageSquare,
    activeLabel: msg("Searching Google Messages..."),
    doneLabel: msg("Searched Google Messages"),
  },
  google_messages_search_chats: {
    icon: MessageSquare,
    activeLabel: msg("Searching Google Messages chats..."),
    doneLabel: msg("Searched Google Messages chats"),
  },
  google_messages_resolve_contact: {
    icon: MessageSquare,
    activeLabel: msg("Finding Google Messages contact..."),
    doneLabel: msg("Found Google Messages contact"),
  },
  google_messages_send_message: {
    icon: MessageSquare,
    activeLabel: msg("Sending Google Messages text..."),
    doneLabel: msg("Sent Google Messages text"),
  },
  google_messages_get_send_operation: {
    icon: MessageSquare,
    activeLabel: msg("Checking Google Messages send status..."),
    doneLabel: msg("Checked Google Messages send status"),
  },
  search_instagram: {
    icon: Camera,
    activeLabel: msg("Searching Instagram..."),
    doneLabel: msg("Searched Instagram"),
  },
  instagram_create_post: {
    icon: Camera,
    activeLabel: msg("Drafting Instagram post..."),
    doneLabel: msg("Drafted Instagram post"),
  },
  instagram_schedule_post: {
    icon: Camera,
    activeLabel: msg("Preparing scheduled Instagram post..."),
    doneLabel: msg("Prepared scheduled Instagram post"),
  },
  instagram_cancel_scheduled_post: {
    icon: Camera,
    activeLabel: msg("Preparing Instagram cancel request..."),
    doneLabel: msg("Prepared Instagram cancel request"),
  },
  search_facebook: {
    icon: Megaphone,
    activeLabel: msg("Searching Facebook..."),
    doneLabel: msg("Searched Facebook"),
  },
  search_tiktok: {
    icon: Clapperboard,
    activeLabel: msg("Searching TikTok..."),
    doneLabel: msg("Searched TikTok"),
  },
  search_memories: {
    icon: BookOpen,
    activeLabel: msg("Searching memories..."),
    doneLabel: msg("Searched memories"),
  },
  search_subjects: {
    icon: Search,
    activeLabel: msg("Searching subjects..."),
    doneLabel: msg("Searched subjects"),
  },
  search_memories_in_subjects: {
    icon: BookOpen,
    activeLabel: msg("Searching memories in subjects..."),
    doneLabel: msg("Searched memories in subjects"),
  },
  fetch_memories: {
    icon: Database,
    activeLabel: msg("Fetching memories..."),
    doneLabel: msg("Fetched memories"),
  },
  read_links: {
    icon: Link,
    activeLabel: msg("Reading links..."),
    doneLabel: msg("Read links"),
  },
  read_link: {
    icon: Link,
    activeLabel: msg("Reading link..."),
    doneLabel: msg("Read link"),
  },
  create_image: {
    icon: Palette,
    activeLabel: msg("Creating image..."),
    doneLabel: msg("Created image"),
  },
  artifacts: {
    icon: Briefcase,
    activeLabel: msg("Working on artifacts..."),
    doneLabel: msg("Updated artifacts"),
  },
  run_code: {
    icon: Terminal,
    activeLabel: msg("Running code..."),
    doneLabel: msg("Ran code"),
  },
  generate_docx: {
    icon: FileText,
    activeLabel: msg("Generating Word document..."),
    doneLabel: msg("Generated Word document"),
  },
  search_tools: {
    icon: Wrench,
    activeLabel: msg("Finding tools..."),
    doneLabel: msg("Found tools"),
  },
  // Claude Code's own question tool, seen on inference traces. Without an entry
  // it reads as an unknown MCP tool with a plug icon.
  AskUserQuestion: {
    icon: MessageCircleQuestion,
    activeLabel: msg("Asking you a question..."),
    doneLabel: msg("Asked you a question"),
  },
  file_feedback_for_team: {
    icon: MessageSquare,
    activeLabel: msg("Drafting team feedback..."),
    doneLabel: msg("Feedback draft ready"),
  },
  ui_action: {
    icon: SlidersHorizontal,
    activeLabel: "Preparing the next screen...",
    doneLabel: "Prepared the next screen",
  },
  import_skill: {
    icon: BookOpen,
    activeLabel: msg("Importing a skill…"),
    doneLabel: msg("Checked the skill"),
  },
  // Workflow tools. Without these the generic renderer treats a built-in as an
  // MCP tool and shows formatToolName() with a plug icon — which surfaced the
  // retired vocabulary verbatim ("List Automations") and mislabelled the tool's
  // origin. The schedule reader keeps its wire name for chat history; only the
  // label the user reads is Workflows vocabulary.
  create_workflow: {
    icon: Waypoints,
    activeLabel: msg("Designing a workflow..."),
    doneLabel: msg("Workflow ready to review"),
  },
  list_workflows: {
    icon: Waypoints,
    activeLabel: msg("Checking your workflows..."),
    doneLabel: msg("Checked your workflows"),
  },
  get_workflow: {
    icon: Waypoints,
    activeLabel: msg("Reading the workflow..."),
    doneLabel: msg("Read the workflow"),
  },
  update_workflow: {
    icon: Waypoints,
    activeLabel: msg("Revising the workflow..."),
    doneLabel: msg("Workflow changes ready to review"),
  },
  run_workflow: {
    icon: Play,
    activeLabel: msg("Preparing to run a workflow..."),
    doneLabel: msg("Workflow ready to run"),
  },
  manage_workflow: {
    icon: Waypoints,
    activeLabel: msg("Preparing the change..."),
    doneLabel: msg("Change ready to confirm"),
  },
  // View tools (backend pkg/services/views). A shown view hides its row; these
  // labels appear while the call streams in and when a view was refused.
  show_facts: {
    icon: LayoutGrid,
    activeLabel: msg("Laying out the details..."),
    doneLabel: msg("Laid out the details"),
  },
  show_table: {
    icon: LayoutGrid,
    activeLabel: msg("Laying out a table..."),
    doneLabel: msg("Laid out a table"),
  },
  show_list: {
    icon: LayoutGrid,
    activeLabel: msg("Laying out a list..."),
    doneLabel: msg("Laid out a list"),
  },
  show_metric: {
    icon: LayoutGrid,
    activeLabel: msg("Laying out the numbers..."),
    doneLabel: msg("Laid out the numbers"),
  },
  show_compare: {
    icon: LayoutGrid,
    activeLabel: msg("Laying out a comparison..."),
    doneLabel: msg("Laid out a comparison"),
  },
  show_timeline: {
    icon: LayoutGrid,
    activeLabel: msg("Laying out a timeline..."),
    doneLabel: msg("Laid out a timeline"),
  },
  show_workflow: {
    icon: Waypoints,
    activeLabel: msg("Checking the workflow..."),
    doneLabel: msg("Checked the workflow"),
  },
  list_workflow_runs: {
    icon: Waypoints,
    activeLabel: msg("Checking recent runs..."),
    doneLabel: msg("Checked recent runs"),
  },
  get_workflow_run: {
    icon: Waypoints,
    activeLabel: msg("Reading the run..."),
    doneLabel: msg("Read the run"),
  },
  get_workflow_run_report: {
    icon: Waypoints,
    activeLabel: msg("Reading workflow run report..."),
    doneLabel: msg("Read workflow run report"),
  },
  workflow_status: {
    icon: Waypoints,
    activeLabel: msg("Checking workflow status..."),
    doneLabel: msg("Checked workflow status"),
  },
  list_schedules: {
    icon: Waypoints,
    activeLabel: msg("Checking workflow schedules..."),
    doneLabel: msg("Checked workflow schedules"),
  },
  // Retired tool name; kept so historical tool calls in a thread still render
  // with Workflows vocabulary instead of falling through to "List Automations".
  list_automations: {
    icon: Waypoints,
    activeLabel: msg("Checking workflow schedules..."),
    doneLabel: msg("Checked workflow schedules"),
  },
  set_theme: settingsToolMeta(
    msg("Preparing theme change..."),
    msg("Theme change ready")
  ),
  set_main_model: settingsToolMeta(
    msg("Preparing model change..."),
    msg("Model change ready")
  ),
  set_read_aloud_voice: settingsToolMeta(
    msg("Preparing voice change..."),
    msg("Voice change ready")
  ),
  set_reasoning_effort: settingsToolMeta(
    msg("Preparing reasoning change..."),
    msg("Reasoning change ready")
  ),
  set_enter_key_behavior: settingsToolMeta(
    msg("Preparing enter key change..."),
    msg("Enter key change ready")
  ),
  set_chat_tool_preferences: settingsToolMeta(
    msg("Preparing capabilities change..."),
    msg("Capabilities change ready")
  ),
  set_accent_color: settingsToolMeta(
    msg("Preparing accent color change..."),
    msg("Accent color change ready")
  ),
  set_interface_font: settingsToolMeta(
    msg("Preparing interface font change..."),
    msg("Interface font change ready")
  ),
  set_font_size: settingsToolMeta(
    msg("Preparing font size change..."),
    msg("Font size change ready")
  ),
  set_text_spacing: settingsToolMeta(
    msg("Preparing text spacing change..."),
    msg("Text spacing change ready")
  ),
  set_layout_density: settingsToolMeta(
    msg("Preparing density change..."),
    msg("Density change ready")
  ),
  set_corner_radius: settingsToolMeta(
    msg("Preparing corner radius change..."),
    msg("Corner radius change ready")
  ),
  set_chat_font: settingsToolMeta(
    msg("Preparing chat font change..."),
    msg("Chat font change ready")
  ),
  set_custom_theme: settingsToolMeta(
    msg("Preparing custom theme change..."),
    msg("Custom theme change ready")
  ),
  set_theme_color: settingsToolMeta(
    msg("Preparing theme color change..."),
    msg("Theme color change ready")
  ),
}

/** Shared metadata for the natural-language settings tools (set_*). */
function settingsToolMeta(activeLabel: string, doneLabel: string) {
  return {
    icon: SlidersHorizontal,
    activeLabel,
    doneLabel,
  }
}

const ARTIFACT_OPERATION_META: Record<
  string,
  { activeLabel: string; doneLabel: string; fallbackTitle: string }
> = {
  create: {
    activeLabel: msg("Creating artifact..."),
    doneLabel: msg("Created artifact"),
    fallbackTitle: msg("Created artifact"),
  },
  update: {
    activeLabel: msg("Updating artifact..."),
    doneLabel: msg("Updated artifact"),
    fallbackTitle: msg("Updated artifact"),
  },
  replace_text: {
    activeLabel: msg("Editing artifact..."),
    doneLabel: msg("Edited artifact"),
    fallbackTitle: msg("Edited artifact"),
  },
  append: {
    activeLabel: msg("Appending artifact..."),
    doneLabel: msg("Appended artifact"),
    fallbackTitle: msg("Appended artifact"),
  },
  present: {
    activeLabel: msg("Opening artifact..."),
    doneLabel: msg("Presented artifact"),
    fallbackTitle: msg("Presented artifact"),
  },
  read: {
    activeLabel: msg("Reading artifact..."),
    doneLabel: msg("Read artifact"),
    fallbackTitle: msg("Read artifact"),
  },
  list: {
    activeLabel: msg("Listing artifacts..."),
    doneLabel: msg("Listed artifacts"),
    fallbackTitle: msg("Artifacts listed"),
  },
  rename: {
    activeLabel: msg("Renaming artifact..."),
    doneLabel: msg("Renamed artifact"),
    fallbackTitle: msg("Renamed artifact"),
  },
  move: {
    activeLabel: msg("Moving artifact..."),
    doneLabel: msg("Moved artifact"),
    fallbackTitle: msg("Moved artifact"),
  },
  delete: {
    activeLabel: msg("Deleting artifact..."),
    doneLabel: msg("Deleted artifact"),
    fallbackTitle: msg("Deleted artifact"),
  },
}

const getArtifactOperation = (...values: unknown[]) => {
  for (const value of values) {
    const operation = parseStructuredRecord(value)?.operation
    if (typeof operation === "string") {
      const normalized = operation.trim().toLowerCase()
      if (normalized) return normalized
    }
  }
  return ""
}

const getArtifactWorkingSummary = (...values: unknown[]) => {
  for (const value of values) {
    const record = parseStructuredRecord(value)
    const summary =
      typeof record?.workingSummary === "string"
        ? record.workingSummary
        : typeof record?.summary === "string"
          ? record.summary
          : typeof record?.description === "string"
            ? record.description
            : typeof record?.instruction === "string"
              ? record.instruction
              : ""
    const normalized = summary.trim()
    if (normalized) return normalized
  }
  return ""
}

const getArtifactOperationMeta = (operation: string) =>
  ARTIFACT_OPERATION_META[operation] ?? null

type ToolResultError = {
  title: string
  message: string
  code?: string
  hint?: string
}

const getToolResultError = (
  parsedOutput: unknown,
  t: ReturnType<typeof useT>,
  originToolName?: string
): ToolResultError | null => {
  // run_code owns its own error rendering (it shows the error alongside any
  // console output and the return value). Letting the generic error box claim it
  // here would hide the console logs of a failed run, and a falsy `error` field
  // would masquerade as a failure.
  if (originToolName === "run_code") return null
  const record = parseStructuredRecord(parsedOutput)
  if (!record || !("error" in record)) return null

  // `error: false` / `error: null` / `error: ""` mark SUCCESS payloads that
  // merely carry an error field — they must never render as failures.
  const rawError = record.error
  if (rawError === false || rawError == null || rawError === "") return null

  // MCP failures arrive as {"error": true, "message": "..."} — the detail is a
  // SIBLING of the boolean flag, so stringifying the flag itself ("true") is
  // never the message the user should read.
  const errorRecord = parseStructuredRecord(rawError)
  const firstText = (...values: unknown[]) => {
    for (const value of values) {
      if (typeof value === "string" && value.trim()) return value
    }
    return ""
  }
  const message =
    typeof rawError === "string"
      ? rawError
      : firstText(
          errorRecord?.message,
          errorRecord?.detail,
          record.message,
          record.detail
        ) ||
        (typeof rawError === "boolean"
          ? t(msg("The tool reported a failure without details."))
          : JSON.stringify(rawError))
  if (!message) return null

  const toolLabel =
    originToolName === "artifacts"
      ? t(msg("Artifact"))
      : originToolName
        ? formatToolName(originToolName)
        : t(msg("Tool"))

  return {
    title: t(msg("{{tool}} error"), { tool: toolLabel }),
    message,
    code: firstText(errorRecord?.code, record.code) || undefined,
    hint: firstText(errorRecord?.hint, record.hint) || undefined,
  }
}

const summarizeToolError = (error: ToolResultError): string => {
  const messageSummary = formatCollapsedErrorSummary(error.message)
  if (error.code) {
    const rawCode = formatCollapsedErrorSummary(error.code)
    if (!rawCode) return messageSummary
    if (!messageSummary || messageSummary === rawCode) return rawCode
    const codeBudget = Math.floor((MAX_COLLAPSED_ERROR_SUMMARY_CHARS - 2) / 2)
    const code = formatCollapsedErrorSummary(error.code, codeBudget)
    const remaining = Math.max(
      1,
      MAX_COLLAPSED_ERROR_SUMMARY_CHARS - code.length - 2
    )
    return `${code}: ${formatCollapsedErrorSummary(error.message, remaining)}`
  }
  return messageSummary
}

/** Format a snake_case tool name into a human-readable label.
 * Handles MCP prefixed names like "heyditto__fetch_memories" → "Heyditto: Fetch Memories" */
function formatToolName(name: string): string {
  const parts = name.split("__")
  const format = (s: string) =>
    s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
  if (parts.length === 2 && parts[0] && parts[1]) {
    return `${format(parts[0])}: ${format(parts[1])}`
  }
  return format(name)
}

/** Get tool metadata, falling back to a formatted name + Plug icon for MCP/unknown tools */
function getToolMeta(name: string): {
  icon: DittoAppIcon
  activeLabel: string
  doneLabel: string
} {
  if (name in TOOL_META) return TOOL_META[name]
  const label = formatToolName(name)
  return {
    icon: Plug,
    activeLabel: `${label}...`,
    doneLabel: label,
  }
}

interface MessagePartsRendererProps {
  /**
   * What happened before the reply's work began (Auto choosing its model),
   * above its execution Details.
   */
  header?: import("@solidjs/web").JSX.Element
  /** Message actions stay after the answer, outside its execution disclosure. */
  footer?: import("@solidjs/web").JSX.Element
  parts: ContentV2[]
  keyPrefix: string
  /**
   * This surface renders Gen UI cards (the chat feed passes it). Omitted is
   * intentionally off for secondary views. Not a rollout flag: gen_ui is retired.
   */
  genUIEnabled?: boolean
  /** Show text in angle brackets that isn't HTML ("<plan>") as written. */
  keepsLiteralTags?: boolean
  /** A person typed these parts in the message box (MarkdownRenderer). */
  typed?: boolean
  /** Live streaming tool call args signal (only present during streaming) */
  streamingArgs?: Accessor<Map<string, string>>
  /**
   * True while this message's turn is still streaming. A tool call without a
   * result is "running" only then; on a finalized message it is "no result"
   * (interrupted/failed turn) — without this, historical calls pulse forever.
   */
  isMessageStreaming?: boolean
  /** Assistant transcript: execution Details above output, pricing beneath it. */
  compactAssistant?: boolean
  /**
   * Consumer main-chat mode: hide expandable developer tool-call/reasoning
   * Details disclosures and show clean typing dots while waiting on output.
   * Primary interactive cards (approvals, questions, GenUI, images, artifacts)
   * stay directly visible.
   */
  hideToolDetails?: boolean
  /**
   * Live single-line rolling progress summary (`chat.progress`) for this
   * streaming consumer-chat reply. Replaces plain typing dots when present.
   */
  liveProgress?: ChatProgressState
  /**
   * Frame the reply's answer, its final prose, as a chat bubble below every
   * card; memories, Details and cards stay unframed above it (compact only).
   */
  answerBubble?: boolean
  /** Drawn in place of the saved answer; the header and footer stay. */
  answer?: () => import("@solidjs/web").JSX.Element
  /** The reply's ⋯ menu owns pricing, so no billing row is drawn under it. */
  usageInMenu?: boolean
  /**
   * The saved turn this reply belongs to. When set, a finished turn that used
   * two or more tools offers "Save as workflow" on its Details row.
   */
  saveAsWorkflow?: SaveAsWorkflowSource
  /**
   * These parts came from the bounded v5 feed (DITTO-2802): only what renders
   * by default. The rest is summarized in `summary` and read on demand from
   * `address`. `details: false` leaves the activity summary to the caller
   * (the Router activity browser); `earlier` marks parts loaded by "Show N
   * earlier items", which draw neither Details nor another such control.
   */
  /** Optional active knowledge graph id for recovering expired image previews. */
  kgID?: string
  /** Optional owning agent/session id for recovering expired image previews. */
  agentId?: string
  feed?: {
    address: FeedPairAddress
    summary: FeedSummary
    side: FeedSide
    details?: boolean
    earlier?: boolean
  }
}

export const MAX_INLINE_TOOL_RESULT_CHARS = 64 * 1024

export const isOversizedToolResult = (output: string): boolean =>
  output.length > MAX_INLINE_TOOL_RESULT_CHARS

type ActivityPartItem = {
  part: ContentV2
  index: number
}

/**
 * Whether two message parts hold the same content, whatever their identity.
 *
 * The app's QueryClient turns structural sharing off, so a refetch or a cache
 * rewrite of a turn hands this renderer new part objects even when nothing in
 * them changed. Keeping a display record only for the same reference rebuilt
 * every card on such a refresh, and a card being edited lost its focused
 * field, which on a phone closes the keyboard mid-sentence. Parts are plain
 * JSON, so a structural walk is enough; it stops at the first difference.
 */
export function samePartContent(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (
    a === null ||
    b === null ||
    typeof a !== "object" ||
    typeof b !== "object"
  )
    return false
  if (Array.isArray(a) !== Array.isArray(b)) return false
  if (Array.isArray(a)) {
    const other = b as unknown[]
    return (
      a.length === other.length &&
      a.every((value, index) => samePartContent(value, other[index]))
    )
  }
  const left = a as Record<string, unknown>
  const right = b as Record<string, unknown>
  const keys = Object.keys(left).filter((key) => left[key] !== undefined)
  if (
    keys.length !==
    Object.keys(right).filter((key) => right[key] !== undefined).length
  )
    return false
  return keys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      samePartContent(left[key], right[key])
  )
}

/** The call id of a tool result drawn as a card the person can act on. */
const interactiveCardID = (part: ContentV2): string | undefined =>
  part.type === "tool_result" &&
  !!part.toolCallResponse?.id &&
  (isNonBrowserGenerativeToolResult(part) ||
    !!getInteractiveToolResultRecord(part.toolCallResponse.output))
    ? part.toolCallResponse.id
    : undefined

/**
 * Whether two parts are the same card, wherever each one was read from.
 *
 * The saved copy of a finished reply is never equal to the streamed one: the
 * server adds each part's row id, and the feed adds where the part sits in the
 * stored reply. None of that is drawn, and treating it as a change rebuilt
 * every card as the reply finished, losing what had been typed into it
 * (DITTO-2531). A card is its call and that call's result.
 */
const sameInteractiveCard = (a: ContentV2, b: ContentV2): boolean =>
  !a.deferred &&
  !b.deferred &&
  !a.truncated &&
  !b.truncated &&
  interactiveCardID(a) !== undefined &&
  interactiveCardID(a) === interactiveCardID(b) &&
  samePartContent(a.toolCallResponse, b.toolCallResponse)

type DisplayItem =
  | {
      type: "activity"
      key: string
      items: ActivityPartItem[]
    }
  | {
      type: "part"
      key: string
      part: ContentV2
      index: number
    }

type AnswerItem = DisplayItem | { type: "panel"; key: string; card: PRCard }

const ACTIVITY_PART_TYPES = new Set([
  "seed_memories",
  "reasoning",
  "tool_call",
  "tool_result",
])

const hasLoginShapedPayload = (output: unknown, depth = 0): boolean => {
  if (depth > 4 || output === null || output === undefined) return false
  if (typeof output === "string") {
    if (!output.includes("browser_login")) return false
    if (isBrowserLoginOutput(output)) return true
    try {
      return hasLoginShapedPayload(JSON.parse(output), depth + 1)
    } catch {
      return false
    }
  }
  if (typeof output !== "object") return false
  if (isBrowserLoginOutput(output)) return true
  return Object.values(output).some((child) =>
    hasLoginShapedPayload(child, depth + 1)
  )
}

const hasPromotedBrowserSession = (output: unknown) => {
  if (hasLoginShapedPayload(output)) return false
  const session = findBrowserSessionInToolResult(output)
  return !!session && !isSuppressedBlankBrowserResult(output, session)
}

const isNonBrowserGenerativeToolResult = (part: ContentV2) => {
  if (part.type !== "tool_result") return false
  const result = part.toolCallResponse
  const match = matchGenerativeCard(result?.output)
  // Keep generated lookalikes inside Details even when raw tool output is
  // visible. Only the backend can identify a saved import.
  if (match?.kind === "skill_imported")
    return result?.originToolName === "import_skill"
  return !!match || isAskUserQuestionResult(result?.output)
}

export const isGenUIPart = (part: ContentV2): boolean => {
  if (part.type === "tool_call") return part.toolCall?.name === "gen_ui"
  if (part.type !== "tool_result") return false
  return matchGenerativeCard(part.toolCallResponse?.output)?.kind === "gen_ui"
}

const shouldHideAndroidExplicitContent = (parts: readonly ContentV2[]) =>
  isNativePlatform() &&
  getPlatformInfo().isAndroid &&
  hasAndroidExplicitContentSafety(parts)

const AndroidExplicitContentPlaceholder: Component = () => (
  <div
    class="rounded-md border border-destructive/30 bg-destructive/10 p-3 text-destructive"
    data-testid="android-explicit-message-placeholder"
  >
    <div class="flex items-start gap-2">
      <AlertCircle size={16} class="mt-0.5 shrink-0" />
      <div class="min-w-0">
        <div class="text-sm font-medium">
          {ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_TITLE}
        </div>
        <div class="mt-1 text-sm leading-relaxed text-destructive/85">
          {ANDROID_EXPLICIT_MESSAGE_PLACEHOLDER_BODY}
        </div>
      </div>
    </div>
  </div>
)

const MessagePartsRenderer: Component<MessagePartsRendererProps> = (props) => {
  const t = useT()
  const thinkingAgentName = useThinkingAgentName()
  const thinkingLabel = () =>
    t(msg("{{name}} is thinking…"), { name: thinkingAgentName() })
  // Map tool call IDs to their tool names (for looking up names in tool_result rendering)
  const toolCallNames = createMemo(() => {
    const map = new Map<string, string>()
    for (const p of props.parts) {
      if (p.type === "tool_call" && p.toolCall?.id && p.toolCall?.name) {
        map.set(p.toolCall.id, p.toolCall.name)
      }
    }
    // A feed turn keeps a card result but not, usually, its call: the result
    // carries the call's name instead.
    for (const p of props.parts) {
      const id = p.toolCallResponse?.id
      if (id && p.callName && !map.has(id)) map.set(id, p.callName)
    }
    return map
  })

  const chatCardOpenInAppEnabled = useCachedFeature(FLAG_CHAT_CARD_OPEN_IN_APP)
  const connectionResults = createMemo<{
    first: number
    parts: Set<string>
    apps: ChatAppDiscoveryApp[]
  }>((previous) => {
    const result = {
      first: -1,
      parts: new Set<string>(),
      apps: [] as ChatAppDiscoveryApp[],
    }
    const apps = new Map<string, ChatAppDiscoveryApp>()
    for (const [index, part] of props.parts
      .filter((part) => part.type !== "image")
      .entries()) {
      if (part.type !== "tool_result" || !part.toolCallResponse) continue
      const origin =
        toolCallNames().get(part.toolCallResponse.id) ??
        part.toolCallResponse.originToolName
      const matches = isChatConnectorPanelTool(origin)
        ? parseChatConnectorPanelApps(part.toolCallResponse.output)
        : isChatAppDiscoveryTool(origin)
          ? parseChatAppDiscoveryApps(part.toolCallResponse.output)
          : []
      if (!matches.length) continue
      if (result.first < 0) result.first = index
      result.parts.add(part.toolCallResponse.id)
      for (const app of matches) {
        const old = apps.get(app.slug)
        // A verified connection wins across sources. Within one source use
        // its latest state; when states match prefer the native connector.
        if (
          !old ||
          old.source === app.source ||
          (old.connectionStatus === "unknown" &&
            app.connectionStatus !== "unknown") ||
          (app.connectionStatus === "connected" &&
            old.connectionStatus !== "connected") ||
          (app.connectionStatus === "available" &&
            old.connectionStatus !== "connected" &&
            old.connectionStatus !== "available") ||
          (app.connectionStatus === old.connectionStatus &&
            app.source === "ditto")
        )
          apps.set(app.slug, app)
      }
    }
    result.apps = [...apps.values()]
      .slice(0, 5)
      .map(
        (app) =>
          previous?.apps.find(
            (old) =>
              old.slug === app.slug &&
              old.source === app.source &&
              old.name === app.name &&
              old.connectionStatus === app.connectionStatus &&
              (old.connectionStatus !== "available" ||
                (app.connectionStatus === "available" &&
                  old.connectUrl === app.connectUrl))
          ) ?? app
      )
    return result
  })
  const hasConnectionOffers = (part: ContentV2) =>
    part.type === "tool_result" &&
    connectionResults().parts.has(part.toolCallResponse?.id ?? "")
  // The agent's add-account / reconnect card (DITTO-2471) is a visible card,
  // not activity: it carries the sign-in button.
  const hasAccountAction = (part: ContentV2) =>
    part.type === "tool_result" &&
    !!part.toolCallResponse &&
    !!parseConnectorAccountAction(
      toolCallNames().get(part.toolCallResponse.id) ??
        part.toolCallResponse.originToolName,
      part.toolCallResponse.output
    )
  // A suggested team (DITTO-2785) is a live card with its own Add buttons,
  // drawn only for suggest_agents' own result; a later update_agent_roster
  // result changes that same card and draws a short marker of what changed.
  // With the flag off neither draws, so the result falls back to the ordinary
  // tool row instead of disappearing.
  const [
    suggestAgentsEnabled,
    xLocalAuthEnabled,
    xWriteToolsEnabled,
    instagramLocalAuthEnabled,
    instagramWriteToolsEnabled,
    instagramNativeScheduleEnabled,
  ] = useFeatureFlags([
    "suggest_agents",
    FLAG_X_LOCAL_AUTH,
    FLAG_X_WRITE_TOOLS,
    FLAG_INSTAGRAM_LOCAL_AUTH,
    FLAG_INSTAGRAM_WRITE_TOOLS,
    FLAG_INSTAGRAM_NATIVE_SCHEDULE,
  ])
  const rosterToolOf = (part: ContentV2) =>
    suggestAgentsEnabled() &&
    part.type === "tool_result" &&
    part.toolCallResponse
      ? {
          name:
            toolCallNames().get(part.toolCallResponse.id) ??
            part.toolCallResponse.originToolName,
          output: part.toolCallResponse.output,
        }
      : null
  const agentRosterOf = (part: ContentV2) => {
    const result = rosterToolOf(part)
    return result ? parseAgentRosterResult(result.name, result.output) : null
  }
  const agentRosterUpdateOf = (part: ContentV2) => {
    const result = rosterToolOf(part)
    return result ? parseAgentRosterUpdate(result.name, result.output) : null
  }
  const isBrowserLoginToolResult = (part: ContentV2) => {
    if (part.type !== "tool_result" || !part.toolCallResponse) return false
    const resolved =
      toolCallNames().get(part.toolCallResponse.id) ??
      part.toolCallResponse.originToolName
    return (
      (resolved === "browser_login" || resolved === "computer_browser") &&
      isBrowserLoginOutput(part.toolCallResponse.output)
    )
  }
  const prCardOf = (part: ContentV2) =>
    part.type === "tool_result"
      ? parsePRCard(part.toolCallResponse?.output)
      : undefined
  const isGenerativeToolResult = (part: ContentV2, partIndex: number) => {
    const browserPromoted =
      part.type === "tool_result" &&
      !suppressedBlankBrowserIndices().has(partIndex) &&
      hasPromotedBrowserSession(part.toolCallResponse?.output)
    return (
      !!prCardOf(part) ||
      isNonBrowserGenerativeToolResult(part) ||
      browserPromoted ||
      isBrowserLoginToolResult(part) ||
      hasConnectionOffers(part) ||
      hasAccountAction(part) ||
      !!agentRosterOf(part) ||
      !!agentRosterUpdateOf(part)
    )
  }

  const { handleImageClick } = useImageViewerHandler()
  const { viewArtifact } = useArtifactViewer()
  const androidRenderingStability = useAndroidRenderingStability()
  const imageRecoveryKgID = () => props.kgID ?? props.feed?.address.graph
  const imageRecoveryAgentId = () => props.agentId
  const artifactLinkRefreshEnabled = useCachedFeature(
    FLAG_ARTIFACT_LINK_REFRESH
  )

  /**
   * An image that was materialized as an artifact belongs in the V2 file
   * previewer — the same place its Files row opens, with rename, share,
   * download and details on it. Only a plain inline image (a remote markdown
   * asset, an upload still in flight) has no file behind it, and those keep
   * the zoom lightbox.
   */
  const openImagePart = (image: ContentV2): void => {
    if (image.artifactId) viewArtifact(image.artifactId)
    else handleImageClick(image.content)
  }
  const [collapsedStates, setCollapsedStates] = createSignal<
    Record<string, boolean>
  >({})
  const hideExplicitContent = createMemo(() =>
    shouldHideAndroidExplicitContent(props.parts)
  )

  // Separate image parts from other parts for carousel rendering
  const imageParts = createMemo(() =>
    props.parts.filter((p) => p.type === "image")
  )
  // A turn asked on Home carries its cards (DITTO-3053). They are the
  // answer; the text part that spells the same answer out (kept for the
  // agent and search) is not drawn a second time. Any other text stays.
  const homeAnswer = createMemo(() => {
    for (const part of props.parts)
      if (part.type === "ditto_card") {
        const record = homeTurnCardRecord(part.content)
        if (record) return homeAnswerText(record.plan).trim()
      }
    return null
  })
  const { user } = useAuth()
  // The import dispatcher sends a single text part right after its receipt.
  // Keep the original parts for search and copy, and keep the text whenever
  // the card isn't the active user's complete result for this space.
  const isImportFallback = (part: ContentV2, index: number) => {
    if (!props.compactAssistant || part.type !== "text") return false
    const previous = props.parts[index - 1]
    const result = previous?.toolCallResponse
    if (
      previous?.type !== "tool_result" ||
      result?.originToolName !== "import_skill" ||
      !result.output ||
      previous.deferred ||
      previous.truncated ||
      part.deferred ||
      part.truncated ||
      isOversizedToolResult(result.output)
    )
      return false
    const record = parseStructuredRecord(result.output)
    if (!record || getToolResultError(record, t, result.originToolName))
      return false
    const saved = SkillImportSchema.safeParse(record)
    const uid = user()?.uid
    return (
      !!uid &&
      saved.success &&
      (saved.data.type === "skill" && saved.data.folderId
        ? saved.data.owner === uid &&
          saved.data.kgId ===
            (props.kgID || props.feed?.address.graph || `user_memories_${uid}`)
        : !props.kgID &&
          !props.feed?.address.graph &&
          activeGraphAlias() === "main" &&
          saved.data.kgId === `user_memories_${uid}`) &&
      part.content === skillImportFallback(saved.data)
    )
  }
  const nonImageParts = createMemo(() =>
    props.parts.filter(
      (p, index) =>
        p.type !== "image" &&
        !isImportFallback(p, index) &&
        !(
          p.type === "text" &&
          homeAnswer() !== null &&
          p.content?.trim() === homeAnswer()
        )
    )
  )
  const nonImagePartIndexByPart = createMemo(() => {
    const map = new Map<ContentV2, number>()
    nonImageParts().forEach((part, index) => map.set(part, index))
    return map
  })

  // Suppress cold-start `about:blank` browser cards when the tool reported
  // `rendered: false` or when a subsequent navigated browser card exists in
  // the same message (FB-112).
  const suppressedBlankBrowserIndices = createMemo(() => {
    const parts = nonImageParts()
    const suppressed = new Set<number>()
    const blankIndices: number[] = []
    let lastNonBlankIndex = -1
    parts.forEach((part, index) => {
      if (!part.toolCallResponse) return
      const output = part.toolCallResponse.output
      const session =
        part.type === "tool_result"
          ? findBrowserSessionInToolResult(output)
          : part.type === "tool_result_image"
            ? parseBrowserToolResult(output)
            : null
      if (!session) return
      if (isSuppressedBlankBrowserResult(output, session)) {
        suppressed.add(index)
        return
      }
      if (isAboutBlankBrowserSession(session)) {
        blankIndices.push(index)
        return
      }
      if (
        part.type === "tool_result" &&
        getToolResultError(parseStructuredRecord(output), t)
      ) {
        return
      }
      lastNonBlankIndex = index
    })
    for (const idx of blankIndices) {
      if (idx < lastNonBlankIndex) suppressed.add(idx)
    }
    return suppressed
  })

  // A deferred feed part keeps its place: it is a placeholder for something
  // the feed chose to show (usually a card), not a Details step.
  const isActivityPart = (part: ContentV2) =>
    ACTIVITY_PART_TYPES.has(part.type) && !part.deferred

  const getSeedMemoryCount = (part: ContentV2) => {
    if (part.type !== "seed_memories") return 0
    const parsed = parseStructuredRecord(part.content)
    const memories = parsed?.memories
    return Array.isArray(memories) ? memories.length : 0
  }

  const footer = children(() => props.footer)

  // Keep generated images in the message flow. Artifact navigation belongs
  // beside the normal message actions, not in a second card around the image.
  const imageResultActions = createMemo(() =>
    props.parts.flatMap((part, index) => {
      if (part.type !== "tool_result_image" || !part.toolCallResponse) {
        return []
      }
      try {
        const parsed = CreateImageResultSchema.safeParse(
          JSON.parse(part.toolCallResponse.output)
        )
        if (!parsed.success) return []
        const metadata = parsed.data
        const artifactLink = parseDittoLink(metadata.artifactURI)
        const artifactId =
          metadata.artifactId ||
          (artifactLink?.kind === "artifact" ? artifactLink.id : "")
        return [
          {
            key: `${props.keyPrefix}-image-action-${index}`,
            title: metadata.title || t(msg("Image generated")),
            artifactId,
            agentId:
              (artifactLink?.kind === "artifact"
                ? artifactLink.agentId
                : undefined) ?? metadata.agentId,
          },
        ]
      } catch {
        return []
      }
    })
  )
  const renderImageResultActions = () => (
    <For each={imageResultActions()}>
      {(image) => (
        <Show when={image.artifactId}>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            class="chat-image-result-open"
            aria-label={t(msg("Open artifact {{title}}"), {
              title: image.title,
            })}
            onClick={() =>
              image.agentId
                ? viewArtifact(image.artifactId, image.agentId)
                : viewArtifact(image.artifactId)
            }
          >
            <ExternalLink size={14} aria-hidden="true" />
            <T>Open artifact</T>
          </Button>
        </Show>
      )}
    </For>
  )
  const removeInlineGeneratedImageArtifactLinks = (content: string) => {
    const artifactIds = new Set(
      imageResultActions()
        .map((image) => image.artifactId)
        .filter(Boolean)
    )
    if (!artifactIds.size) return content
    if (!props.compactAssistant) return content
    if (!/ditto(?:-context)?:/i.test(content)) return content
    return removeDuplicateArtifactLinks(content, artifactIds)
  }

  // DITTO-1229: what this reply's show_* calls came to. A refused view's row
  // must not claim the card was laid out, and a finished reply that ends on
  // one with no card and no prose gets a readable fallback with its reference.
  const viewResult = createMemo(() => viewOutcome(props.parts))
  const viewFallback = createMemo(() => {
    const outcome = viewResult()
    return needsViewFallback(props.parts, outcome, !!props.isMessageStreaming)
      ? { ref: outcome.ref }
      : undefined
  })
  const sendViewFeedback = (ref: string | undefined) => {
    const title = t(msg("Ditto couldn't show this answer as a card"))
    sendErrorFeedback(
      {
        title,
        message: title,
        retryable: true,
        reportable: true,
        code: "view_refused",
        referenceId: ref,
        technical: "",
      },
      t,
      "Chat reply"
    )
  }

  const displayItems = createMemo<DisplayItem[]>((previous) => {
    // Appending a token/detail, or refetching the turn into equal copies of
    // its parts, must not remount an already visible approval card and steal
    // focus from its fields. Reuse unchanged display records: unchanged means
    // the same content (samePartContent), not the same object. A card is also
    // unchanged when only its place or its storage fields differ. Cards whose
    // drawing depends on their place (connection offers) are left out.
    const retainDisplayIdentity = (next: DisplayItem[]): DisplayItem[] =>
      next.map((item) => {
        const old = previous?.find((candidate) =>
          item.type === "part"
            ? candidate.type === "part" &&
              candidate.key === item.key &&
              ((candidate.index === item.index &&
                samePartContent(candidate.part, item.part)) ||
                (!hasConnectionOffers(item.part) &&
                  sameInteractiveCard(candidate.part, item.part)))
            : candidate.type === "activity" &&
              candidate.key === item.key &&
              candidate.items.length === item.items.length &&
              candidate.items.every(
                (entry, index) =>
                  entry.index === item.items[index].index &&
                  samePartContent(entry.part, item.items[index].part)
              )
        )
        if (!old) return item
        // A kept card may have moved; its place still orders the reply.
        if (old.type === "part" && item.type === "part") old.index = item.index
        return old
      })
    const items: DisplayItem[] = []
    let activityParts: ActivityPartItem[] = []

    const flushActivity = () => {
      if (activityParts.length === 0) return
      items.push({
        type: "activity",
        key: `${props.keyPrefix}-activity-${activityParts[0].index}`,
        items: activityParts,
      })
      activityParts = []
    }

    // A show_<kind> call whose view was drawn needs no row of its own: the
    // card IS the reply. A refused view keeps its row, with the error, and so
    // does a view the card cannot draw: hiding both would show nothing.
    const shownViewCallIDs = new Set(
      props.parts.flatMap((part) => {
        if (part.type !== "tool_result" || !part.toolCallResponse?.id) return []
        const match = matchGenerativeCard(part.toolCallResponse.output)
        return match?.kind === "view" &&
          ViewSchema.safeParse(match.record).success
          ? [part.toolCallResponse.id]
          : []
      })
    )

    // Where the first shown view's result sits, for the closing-ellipsis rule.
    const firstShownViewAt = nonImageParts().findIndex(
      (part) =>
        part.type === "tool_result" &&
        shownViewCallIDs.has(part.toolCallResponse?.id ?? "")
    )

    // Keyed by kind and place among parts of that kind, not by raw index: a
    // saved reply can carry its recalled memories or usage differently from
    // the stream that drew it (the conversation API returns seed memories as
    // a field, not a part), and an index key rebuilt every part after the
    // difference, including the whole rendered answer, as the reply finished.
    // A card is keyed by its call: the feed leaves other results out of a
    // saved reply, which moves the card's place among them.
    const cardIDs = new Set<string>()
    const partKeys: string[] = []
    const kindCounts: Record<string, number> = {}
    nonImageParts().forEach((part, index) => {
      const ordinal = kindCounts[part.type] ?? 0
      kindCounts[part.type] = ordinal + 1
      const cardID = interactiveCardID(part)
      if (cardID && !cardIDs.has(cardID)) {
        cardIDs.add(cardID)
        partKeys[index] = `${props.keyPrefix}-card-${cardID}`
      } else {
        partKeys[index] = `${props.keyPrefix}-${part.type}-${ordinal}`
      }
    })

    nonImageParts().forEach((part, index) => {
      // A disabled experimental result must not leak raw generated JSON into
      // the generic tool log when an old conversation is reopened.
      if (!props.genUIEnabled && isGenUIPart(part)) return
      if (
        part.type === "tool_call" &&
        isViewToolName(part.toolCall?.name) &&
        shownViewCallIDs.has(part.toolCall?.id ?? "")
      ) {
        return
      }
      // Told the card is the answer, a model sometimes closes the reply with
      // only "..." or "…". After a shown view that is noise, not an answer;
      // dots written before the card are left alone.
      if (
        firstShownViewAt >= 0 &&
        index > firstShownViewAt &&
        part.type === "text" &&
        /^[\s.…·]*$/.test(part.content ?? "")
      ) {
        return
      }

      // Recalled memories are a pre-prompt search, not agent work: a chat
      // reply shows them at its head (RecalledMemories, via `header`), so
      // they are neither a Details step nor part of the answer.
      if (props.compactAssistant && part.type === "seed_memories") return

      // Generative cards are primary interaction objects. Rendering one inside
      // the generic "Worked" disclosure creates a second shell, hides its
      // controls, and makes the card feel like tool-log chrome instead of part
      // of the conversation.
      if (isGenerativeToolResult(part, index)) {
        flushActivity()
        items.push({
          type: "part",
          key: partKeys[index]!,
          part,
          index,
        })
        return
      }
      if (isActivityPart(part)) {
        activityParts.push({ part, index })
        return
      }

      flushActivity()
      items.push({
        type: "part",
        key: partKeys[index]!,
        part,
        index,
      })
    })

    flushActivity()
    if (!props.compactAssistant) return retainDisplayIdentity(items)

    // Keep execution details above the answer and billing beneath it. Primary
    // cards and questions never go inside the disclosure. Textless tool
    // results remain directly reachable: they may be the only deliverable.
    const primary: DisplayItem[] = []
    const detailParts: ActivityPartItem[] = []
    const usageParts: DisplayItem[] = []
    const hasAnswer = props.parts.some(
      (part) =>
        ((part.type === "text" || part.type === "image") &&
          !!part.content?.trim()) ||
        part.type === "tool_result_image"
    )
    for (const item of items) {
      if (item.type === "part") {
        if (item.part.type === "token_usage") {
          usageParts.push(item)
        } else {
          primary.push(item)
        }
        continue
      }
      for (const detail of item.items) {
        const part = detail.part
        const isQuestion =
          part.type === "tool_call" &&
          isAskUserQuestionTool(part.toolCall?.name)
        const isAction =
          part.type === "tool_result" &&
          !!getInteractiveToolResultRecord(part.toolCallResponse?.output)
        const toolName =
          part.type === "tool_result"
            ? (props.parts.find(
                (candidate) =>
                  candidate.type === "tool_call" &&
                  candidate.toolCall?.id === part.toolCallResponse?.id
              )?.toolCall?.name ??
              part.toolCallResponse?.originToolName ??
              part.callName)
            : undefined
        // Artifact results expose an Open action. Code execution output is
        // activity detail, including when it is the only output in the turn.
        const isDeliverable =
          part.type === "tool_result" && toolName === "artifacts"
        const isCodeExecution =
          (part.type === "tool_call" && part.toolCall?.name === "run_code") ||
          (part.type === "tool_result" && toolName === "run_code")
        // A refused view is not the reply: its row would show the model's
        // repair instruction as if it were the answer. It stays in Details,
        // and the reply's fallback (viewFallback) speaks for it.
        const refusedViewCallId =
          part.type === "tool_call"
            ? part.toolCall?.id
            : part.type === "tool_result"
              ? part.toolCallResponse?.id
              : undefined
        const isRefusedView =
          !!refusedViewCallId &&
          viewResult().refusedCallIds.has(refusedViewCallId)
        const isFailedToolResult =
          part.type === "tool_result" &&
          !!getToolResultError(
            parseStructuredRecord(part.toolCallResponse?.output),
            t,
            toolName
          )
        const isOnlyToolOutput =
          (!props.hideToolDetails || isFailedToolResult) &&
          !props.isMessageStreaming &&
          !hasAnswer &&
          !isCodeExecution &&
          !isRefusedView &&
          (part.type === "tool_call" || part.type === "tool_result")
        if (isQuestion || isAction || isDeliverable || isOnlyToolOutput) {
          primary.push({
            type: "part",
            key: partKeys[detail.index]!,
            part,
            index: detail.index,
          })
        } else {
          detailParts.push(detail)
        }
      }
    }
    // Prose written before a later Details step narrates that work ("I'll
    // check memory first..."). Left in the answer it stacks below the Details
    // row out of stream order, so it goes into Details beside the steps it
    // narrates; only prose after the last step stays below as the answer. A
    // finished turn that ended on a step keeps its last prose as the answer
    // rather than showing nothing outside Details.
    const lastDetailAt = detailParts.reduce(
      (latest, detail) => Math.max(latest, detail.index),
      -1
    )
    const textParts = primary.filter(
      (item) => item.type === "part" && item.part.type === "text"
    )
    // Blank text (a stray delta) is not an answer and must not stand in for one.
    const answerCandidates = textParts.filter(
      (item) => item.type === "part" && !!item.part.content?.trim()
    )
    // In consumer chat (hideToolDetails), keep the latest interleaved prose
    // visible while tools run instead of abruptly clearing it to loading dots;
    // it swaps out once a newer text part arrives after the tool step.
    const keptAnswer =
      (!props.isMessageStreaming || props.hideToolDetails) &&
      !answerCandidates.some(
        (item) => item.type === "part" && item.index > lastDetailAt
      )
        ? answerCandidates.at(-1)
        : undefined
    // Prose that leads straight into a card the person acts on ("I've
    // prepared the draft — it's ready for you to send", "Let me check your
    // calendar") introduces that card rather than narrating steps. It stays
    // above the card whether or not the turn is still streaming, so the
    // finished message does not pop text in above a card that was already on
    // screen (DITTO-2468: final text must not jump relative to the cards).
    const cardIndices = primary.flatMap((item) =>
      item.type === "part" &&
      item.part.type === "tool_result" &&
      (item.part.toolCallResponse?.originToolName === "import_skill" ||
        !!getInteractiveToolResultRecord(item.part.toolCallResponse?.output))
        ? [item.index]
        : []
    )
    const introducesCard = (item: (typeof textParts)[number]) =>
      item.type === "part" &&
      cardIndices.some(
        (cardIndex) =>
          cardIndex > item.index &&
          !answerCandidates.some(
            (other) =>
              other.type === "part" &&
              other.index > item.index &&
              other.index < cardIndex
          )
      )
    const narration = new Set(
      textParts.filter(
        (item) =>
          item !== keptAnswer &&
          item.type === "part" &&
          item.index < lastDetailAt &&
          !introducesCard(item)
      )
    )
    if (narration.size > 0) {
      for (let i = primary.length - 1; i >= 0; i--) {
        const item = primary[i]
        if (!narration.has(item) || item.type !== "part") continue
        primary.splice(i, 1)
        detailParts.push({ part: item.part, index: item.index })
      }
      detailParts.sort((a, b) => a.index - b.index)
    }
    if (detailParts.length > 0) {
      primary.unshift({
        type: "activity",
        key: `${props.keyPrefix}-details`,
        items: detailParts,
      })
    }
    return retainDisplayIdentity([...primary, ...usageParts])
  })

  const compactDetails = createMemo(() =>
    props.compactAssistant
      ? displayItems().find((item) => item.type === "activity")
      : undefined
  )
  // True while streaming when the latest visible text came BEFORE a later
  // tool/activity detail step (interleaved prose kept readable while tools run).
  // Kept unbubbled so only the final reply gets the SMS answer bubble, and
  // allows liveProgress to stay visible underneath it during tool execution.
  const hasStreamingIntermediateText = createMemo(() => {
    if (!props.isMessageStreaming || !props.compactAssistant) return false
    const details = compactDetails()
    if (!details || details.type !== "activity") return false
    const lastDetailAt = details.items.reduce(
      (latest, entry) => Math.max(latest, entry.index),
      -1
    )
    if (lastDetailAt < 0) return false
    const items = displayItems()
    const latestText = items.findLast(
      (item) =>
        item.type === "part" &&
        item.part.type === "text" &&
        !item.part.deferred &&
        !!item.part.content?.trim()
    )
    return (
      !!latestText &&
      latestText.type === "part" &&
      latestText.index < lastDetailAt
    )
  })
  // The answer is the reply's last prose, and in a bubbled chat it is the
  // only thing in a bubble (DITTO-2635). While the turn streams, prose that a
  // card or tool step has already followed is intermediate narration, so it
  // stays unbubbled rather than jumping in and out of the final answer bubble.
  const answerBubbleKey = createMemo(() => {
    if (!props.answerBubble || !props.compactAssistant) return undefined
    if (hasStreamingIntermediateText()) return undefined
    const items = displayItems()
    const answer = items.findLast(
      (item) =>
        item.type === "part" &&
        item.part.type === "text" &&
        !!item.part.content?.trim()
    )
    if (!answer || answer.type !== "part") return undefined
    if (
      props.isMessageStreaming &&
      items.some(
        (item) =>
          item.type === "part" &&
          item.index > answer.index &&
          item.part.type !== "token_usage"
      )
    ) {
      return undefined
    }
    return answer.key
  })
  const answerItems = createMemo<AnswerItem[]>(() => {
    if (!props.compactAssistant) return displayItems()
    const items = displayItems().filter(
      (item) =>
        item.type !== "activity" &&
        !(item.type === "part" && item.part.type === "token_usage")
    )
    // Keep the verdict ahead of tall PR viewers. Preserve the order of
    // the remaining parts, particularly real approval controls.
    const panels = items.filter(
      (item) => item.type === "part" && prCardOf(item.part)
    )
    if (panels.length) {
      const seen = new Set<string>()
      // A background status read must never displace an explicitly
      // requested file, hunk or discussion. Keep error/recovery controls.
      const cards = panels.map((item) =>
        item.type === "part" ? prCardOf(item.part) : undefined
      )
      const explicit = cards.some(
        (card) => card?.kind === "personal_pr_panel" && !card.automatic
      )
      const fallback =
        cards.find(
          (card) =>
            card?.kind === "personal_pr_panel" &&
            card.focus.view === "diff" &&
            card.focus.path
        ) ??
        cards.find(
          (card) =>
            card?.kind === "personal_pr_panel" && card.focus.view === "diff"
        ) ??
        cards.find((card) => card?.kind === "personal_pr_panel")
      const unique: AnswerItem[] = []
      const diffPages = new Set<string>()
      panels.forEach((item, index) => {
        const card = cards[index]
        if (!card || card.kind !== "personal_pr_panel") {
          unique.push(item)
          return
        }
        if (card.automatic && (explicit || card !== fallback)) return
        if (card.automatic && card.defer && props.isMessageStreaming) return
        // Explicit checks and the matching checks read differ in optional
        // metadata. Deduplicate by the actual revision and navigation target.
        const f = card.focus
        const page = JSON.stringify([
          card.threadId,
          card.repository,
          card.number,
          card.baseSha,
          f.headSha,
          f.view,
          f.offset ?? 0,
        ])
        const focus = JSON.stringify([
          page,
          f.path ?? "",
          f.line ?? 0,
          f.side ?? "head",
        ])
        if (seen.has(focus)) return
        seen.add(focus)
        // Keep the first viewer on a diff page mounted as a streamed read
        // becomes a focused show call or a saved locator. Additional hunks
        // still get independent viewers. Discard the model's raw payload.
        let key = "pr-panel:" + focus
        if (f.view === "diff") {
          if (!diffPages.has(page)) key = "pr-diff:" + page
          diffPages.add(page)
        }
        unique.push({ type: "panel", key, card })
      })
      const moved = new Set(panels)
      return [...items.filter((item) => !moved.has(item)), ...unique]
    }
    // Other cards sit above the bubbled answer.
    const key = answerBubbleKey()
    const at = key ? items.findIndex((item) => item.key === key) : -1
    if (at < 0 || at === items.length - 1) return items
    // A message the person sent after that text stays after it.
    if (
      items
        .slice(at)
        .some(
          (item) => item.type === "part" && item.part.type === "user_message"
        )
    )
      return items
    return [...items.slice(0, at), ...items.slice(at + 1), items[at]]
  })
  const hasVisibleAnswerItem = createMemo(() =>
    answerItems().some(
      (item) =>
        item.type !== "part" ||
        item.part.type !== "text" ||
        (!item.part.deferred && !!item.part.content?.trim())
    )
  )
  // The person has just added to the turn: what Ditto does about it goes under
  // their message.
  const awaitsReplyToJoined = createMemo(() => {
    if (!props.hideToolDetails || !props.isMessageStreaming) return false
    const last = answerItems().at(-1)
    return last?.type === "part" && last.part.type === "user_message"
  })
  const compactUsageItems = createMemo(() =>
    props.compactAssistant
      ? displayItems().filter(
          (item) => item.type === "part" && item.part.type === "token_usage"
        )
      : []
  )

  const toolCallArgsById = createMemo(() => {
    const map = new Map<string, unknown>()
    for (const p of props.parts) {
      if (p.type === "tool_call" && p.toolCall?.id) {
        map.set(p.toolCall.id, p.toolCall.rawArguments || p.toolCall.args)
      }
    }
    return map
  })

  // Set of tool call IDs that have a matching tool_result, meaning the tool has completed.
  // For tool_result_image, only count as complete when the final presigned URL arrives
  // (not during partial streaming with data: URLs, and not when initially empty).
  const completedToolCallIds = createMemo(() => {
    const ids = new Set<string>()
    for (const p of props.parts) {
      if (p.type === "tool_result" && p.toolCallResponse?.id) {
        ids.add(p.toolCallResponse.id)
      } else if (
        p.type === "tool_result_image" &&
        p.toolCallResponse?.id &&
        p.content &&
        !p.content.startsWith("data:")
      ) {
        ids.add(p.toolCallResponse.id)
      }
    }
    return ids
  })

  // Use direct state setter instead of toggle to work correctly with Kobalte's onOpenChange
  const setOpenState = (key: string, isOpen: boolean) => {
    setCollapsedStates((prev) => ({
      ...prev,
      [key]: isOpen,
    }))
  }

  const isToolCallDone = (part: ContentV2) =>
    part.toolCall ? completedToolCallIds().has(part.toolCall.id) : false

  // tool_result parts by tool call id (image results complete via
  // completedToolCallIds and keep their standalone rendering).
  const toolResultPartsById = createMemo(() => {
    const map = new Map<string, ContentV2>()
    for (const p of props.parts) {
      if (p.type === "tool_result" && p.toolCallResponse?.id) {
        map.set(p.toolCallResponse.id, p)
      }
    }
    return map
  })

  const parseToolResultOutput = (part: ContentV2) => {
    const rawOutput: unknown = part.toolCallResponse?.output
    const output =
      typeof rawOutput === "string"
        ? rawOutput
        : (() => {
            try {
              return JSON.stringify(rawOutput)
            } catch {
              return String(rawOutput ?? "")
            }
          })()
    let parsedOutput: any
    let isStringFallback = false
    try {
      parsedOutput = JSON.parse(output)
    } catch {
      parsedOutput = output
      isStringFallback = true
    }
    return { rawOutput, output, parsedOutput, isStringFallback }
  }

  type ToolCallStatus = "running" | "done" | "error" | "no_result"

  const getToolCallStatus = (part: ContentV2): ToolCallStatus => {
    if (!part.toolCall) return "done"
    const result = toolResultPartsById().get(part.toolCall.id)
    if (result) {
      const { parsedOutput } = parseToolResultOutput(result)
      return getToolResultError(parsedOutput, t, part.toolCall.name)
        ? "error"
        : "done"
    }
    if (isToolCallDone(part)) return "done"
    return props.isMessageStreaming ? "running" : "no_result"
  }

  const isToolCallStreaming = (part: ContentV2) =>
    part.type === "tool_call" &&
    !!part.toolCall &&
    getToolCallStatus(part) === "running"

  // A result is absorbed into its tool call row when it has no rich standalone
  // rendering (search/memory cards, artifacts, run_code, generative cards).
  // Generic MCP payloads and error envelopes read better as the call row's
  // status + expandable detail than as a second, near-identical card.
  const isAbsorbedToolResult = (
    part: ContentV2,
    partIndex: number,
    inAnswer = false
  ): boolean => {
    if (part.type !== "tool_result" || !part.toolCallResponse?.id) return false
    const originToolName = toolCallNames().get(part.toolCallResponse.id)
    // Orphan results (call missing from this message) keep their own card.
    if (!originToolName) return false
    if (isGenerativeToolResult(part, partIndex)) return false
    // Approval cards outside the generative registry (tool approval,
    // browser action, feedback follow-up) are answered here: absorbed, they
    // rendered as a JSON "Result" under the call and could not be approved.
    if (getInteractiveToolResultRecord(part.toolCallResponse?.output))
      return false
    const { parsedOutput, isStringFallback } = parseToolResultOutput(part)
    // The saved-login card waits on the person, with or without a live view.
    const loginToolName =
      originToolName ?? part.toolCallResponse?.originToolName
    if (
      (loginToolName === "browser_login" ||
        loginToolName === "computer_browser") &&
      parseBrowserLoginResult(parsedOutput)
    )
      return false
    if (getToolResultError(parsedOutput, t, originToolName)) {
      // In consumer chat answers the matching tool_call row is hidden inside
      // Details, so a promoted failure must render its own sanitized error card.
      return !(inAnswer && props.hideToolDetails)
    }
    if (originToolName === "artifacts" && !isStringFallback) return false
    if (originToolName === "run_code" && !isStringFallback) return false
    // Tool search results have their own card (ToolSearchResultsCard).
    if (
      originToolName === "search_tools" &&
      parseToolSearchResults(parsedOutput)
    )
      return false
    if (!isStringFallback && parsedOutput && typeof parsedOutput === "object") {
      if (
        Array.isArray(parsedOutput.queries) ||
        Array.isArray(parsedOutput.memories) ||
        Array.isArray(parsedOutput.results)
      ) {
        return false
      }
    }
    return true
  }

  const getToolCallArgsText = (part: ContentV2) => {
    if (!part.toolCall) return ""
    const liveArgs = props.streamingArgs?.()?.get(part.toolCall.id)
    if (liveArgs) return liveArgs
    const raw = part.toolCall.rawArguments
    if (raw) return raw
    return part.toolCall.args
  }

  // For run_code, pull the JS source out of the `{ code: "..." }` arguments so we
  // can render it as a formatted code block instead of raw JSON. Returns null
  // while the arguments are still streaming (partial/invalid JSON), so the caller
  // falls back to the raw args view until the snippet is complete.
  const getRunCodeSource = (part: ContentV2): string | null => {
    if (part.toolCall?.name !== "run_code") return null
    try {
      const parsed = JSON.parse(getToolCallArgsText(part))
      if (parsed && typeof parsed.code === "string") return parsed.code
    } catch {
      // arguments still streaming — not valid JSON yet
    }
    return null
  }

  const getToolCallLabel = (part: ContentV2) => {
    if (!part.toolCall) return ""
    const { name, args } = part.toolCall
    const personalPRAction = personalPRActionLabel(name)
    if (personalPRAction) return t(personalPRAction)
    if (name === "show_personal_pr") return t(msg("Show PR evidence"))
    const meta = getToolMeta(name)
    if (
      isViewToolName(name) &&
      !isToolCallStreaming(part) &&
      viewResult().refusedCallIds.has(part.toolCall.id ?? "")
    ) {
      return t(msg("Couldn't show this as a card"))
    }
    const artifactOperation =
      name === "artifacts"
        ? getArtifactOperation(getToolCallArgsText(part), args)
        : ""
    const artifactWorkingSummary =
      name === "artifacts"
        ? getArtifactWorkingSummary(getToolCallArgsText(part), args)
        : ""
    const artifactMeta = getArtifactOperationMeta(artifactOperation)

    if (artifactWorkingSummary && isToolCallStreaming(part)) {
      return artifactWorkingSummary
    }

    if (artifactMeta) {
      return t(
        isToolCallStreaming(part)
          ? artifactMeta.activeLabel
          : artifactMeta.doneLabel
      )
    }

    return t(isToolCallStreaming(part) ? meta.activeLabel : meta.doneLabel)
  }

  const AudioPlayer: Component<{
    url: string
    filename: string
  }> = (audioProps) => {
    const [isPlaying, setIsPlaying] = createSignal(false)
    const [currentTime, setCurrentTime] = createSignal(0)
    const [duration, setDuration] = createSignal(0)
    const [playbackFailed, setPlaybackFailed] = createSignal(false)
    let disposed = false
    // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
    let audioRef!: HTMLAudioElement

    onSettled(() => {
      const audio = audioRef
      if (!audio) return

      const handleTimeUpdate = () => setCurrentTime(audio.currentTime)
      const handleLoadedMetadata = () => setDuration(audio.duration)
      const handlePlay = () => {
        setIsPlaying(true)
        setPlaybackFailed(false)
      }
      const handlePause = () => setIsPlaying(false)
      const handleEnded = () => setIsPlaying(false)
      const handleError = () => {
        setIsPlaying(false)
        setPlaybackFailed(true)
      }
      const handleEmptied = () => {
        setIsPlaying(false)
        setPlaybackFailed(false)
        setCurrentTime(0)
        setDuration(0)
      }

      audio.addEventListener("timeupdate", handleTimeUpdate)
      audio.addEventListener("loadedmetadata", handleLoadedMetadata)
      audio.addEventListener("ended", handleEnded)
      audio.addEventListener("play", handlePlay)
      audio.addEventListener("pause", handlePause)
      audio.addEventListener("error", handleError)
      audio.addEventListener("emptied", handleEmptied)

      return () => {
        disposed = true
        audio.removeEventListener("timeupdate", handleTimeUpdate)
        audio.removeEventListener("loadedmetadata", handleLoadedMetadata)
        audio.removeEventListener("ended", handleEnded)
        audio.removeEventListener("play", handlePlay)
        audio.removeEventListener("pause", handlePause)
        audio.removeEventListener("error", handleError)
        audio.removeEventListener("emptied", handleEmptied)
      }
    })

    const handlePlayPause = async () => {
      const audio = audioRef
      if (!audio) return
      const retrying = playbackFailed() || !!audio.error
      if (!audio.paused && !retrying) {
        audio.pause()
        return
      }

      const source = audio.src
      setPlaybackFailed(false)
      try {
        // A failed media element keeps its error until explicitly reloaded.
        if (retrying) audio.load()
        await audio.play()
      } catch (error) {
        if (disposed || audio.src !== source) return
        // Pausing or changing the source can cancel a pending play request.
        if (
          error instanceof DOMException &&
          error.name === "AbortError" &&
          !audio.error
        )
          return
        console.error("Audio playback failed:", error)
        setIsPlaying(false)
        setPlaybackFailed(true)
      }
    }

    const handleSeek = (
      e: InputEvent & { currentTarget: HTMLInputElement }
    ) => {
      const audio = audioRef
      if (
        !audio ||
        playbackFailed() ||
        !Number.isFinite(duration()) ||
        duration() <= 0
      )
        return

      const newTime = (parseFloat(e.currentTarget.value) / 100) * duration()
      audio.currentTime = newTime
      setCurrentTime(newTime)
    }

    return (
      <div class="flex items-center gap-3 p-3 border border-border rounded-md bg-muted/20">
        <audio ref={audioRef} src={audioProps.url} preload="metadata" />
        <Button
          variant="outline"
          size="sm"
          onClick={handlePlayPause}
          aria-label={t(
            playbackFailed()
              ? msg("Retry audio: {{name}}")
              : isPlaying()
                ? msg("Pause audio: {{name}}")
                : msg("Play audio: {{name}}"),
            { name: audioProps.filename }
          )}
          class="shrink-0"
        >
          <Show when={isPlaying()} fallback={<Play size={16} />}>
            <Pause size={16} />
          </Show>
        </Button>
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 mb-1">
            <Volume2 size={14} class="text-muted-foreground" />
            <span class="text-sm font-medium truncate">
              {audioProps.filename}
            </span>
          </div>
          <AudioPlaybackWaveform
            isPlaying={isPlaying()}
            progressPercent={
              duration() > 0 ? (currentTime() / duration()) * 100 : 0
            }
            class="mb-1"
          />
          <div class="flex items-center gap-2">
            <span class="text-xs text-muted-foreground w-10 text-right">
              {formatMediaTime(currentTime())}
            </span>
            <input
              type="range"
              min="0"
              max="100"
              value={duration() ? (currentTime() / duration()) * 100 : 0}
              onInput={handleSeek}
              disabled={
                playbackFailed() ||
                !Number.isFinite(duration()) ||
                duration() <= 0
              }
              class="flex-1 h-2 cursor-pointer accent-foreground"
              aria-label={t(msg("Audio progress"))}
            />
            <span class="text-xs text-muted-foreground w-10">
              {formatMediaTime(duration())}
            </span>
          </div>
          <Show when={playbackFailed()}>
            <p role="alert" class="mt-1 text-xs text-muted-foreground">
              <T>Could not play this audio. Try again.</T>
            </p>
          </Show>
        </div>
      </div>
    )
  }

  const textPartSource = (part: ContentV2) =>
    props.isMessageStreaming
      ? part.content
      : removeInlineGeneratedImageArtifactLinks(part.content)
  const withLiteralTags = (text: string) =>
    props.keepsLiteralTags ? literalTags(text) : text

  // The live browser a promoted tool result carries, when the browser is the
  // only reason it is in the answer. Login, question, approval and generative
  // cards keep their own rendering, and a failed result keeps its error: a
  // stale session must not read as "browser ready" over a script failure.
  const answerBrowserSessionOf = (part: ContentV2, index: number) => {
    if (!props.compactAssistant || part.type !== "tool_result") return null
    if (suppressedBlankBrowserIndices().has(index)) return null
    const output = part.toolCallResponse?.output
    if (
      isGenerativeCardOutput(output) ||
      hasLoginShapedPayload(output) ||
      isBrowserLoginToolResult(part) ||
      isAskUserQuestionResult(output) ||
      getInteractiveToolResultRecord(output)
    )
      return null
    // No tool name: run_code is exempt from the generic error box, but any
    // truthy error (a string, `true` with a message, an object) still means
    // the run failed, and it takes the ordinary path that shows it.
    const { parsedOutput } = parseToolResultOutput(part)
    if (getToolResultError(parsedOutput, t)) return null
    const session = findBrowserSessionInToolResult(output)
    return session && !isSuppressedBlankBrowserResult(output, session)
      ? session
      : null
  }

  const renderPart = (
    part: ContentV2,
    index: number,
    isVisible = () => true,
    inAnswer = false
  ) => {
    const key = `${props.keyPrefix}-${index}`

    switch (part.type) {
      case "compaction":
        return null
      // A message the person sent while this reply was being written.
      case "user_message":
        return (
          <div
            class="chat-joined-message"
            role="group"
            aria-label={t(msg("User message"))}
            data-testid="joined-user-message"
          >
            <MarkdownRenderer linkPreviews typed>
              {part.content}
            </MarkdownRenderer>
          </div>
        )
      // A system notification's card (DITTO-2784). Only the chat apps card
      // of inbox-first setup (DITTO-2777) is drawn; any other kind is
      // skipped, and the text part before it carries the message.
      case "ditto_card": {
        const home = homeTurnCardRecord(part.content)
        if (home)
          return (
            <OptionalLazyBoundary name="HomeTurnCards">
              <Loading fallback={null}>
                <HomeTurnCards record={home} />
              </Loading>
            </OptionalLazyBoundary>
          )
        if (isEncryptionSetupCard(part.content))
          return (
            <OptionalLazyBoundary name="EncryptionSetupCard">
              <Loading fallback={null}>
                <EncryptionSetupCard />
              </Loading>
            </OptionalLazyBoundary>
          )
        const apps = messagingAppsCardApps(part.content)
        if (!apps) return null
        return (
          <OptionalLazyBoundary name="MessagingAppsCard">
            <Loading fallback={null}>
              <MessagingAppsCard apps={apps} />
            </Loading>
          </OptionalLazyBoundary>
        )
      }
      case "text":
        return (
          <MarkdownRenderer
            math
            streaming={props.isMessageStreaming}
            linkPreviews
            typed={props.typed}
          >
            {withLiteralTags(textPartSource(part))}
          </MarkdownRenderer>
        )
      // Note: "image" type is handled separately via ImageCarousel/renderSingleImage
      case "tool_call": {
        if (!part.toolCall) return null
        const { name } = part.toolCall
        // Claude Code asked you something. Show the exchange itself — the
        // paired result carries the answers, so this one card is the whole
        // story and the result part below renders nothing.
        if (
          isAskUserQuestionTool(name) &&
          parseAskUserQuestions(getToolCallArgsText(part))
        ) {
          return (
            <AskUserQuestionToolCard
              args={getToolCallArgsText(part)}
              result={
                toolResultPartsById().get(part.toolCall.id)?.toolCallResponse
                  ?.output
              }
            />
          )
        }
        const toolCallKey = `${key}-tool-call`
        const meta = getToolMeta(name)
        const ToolIcon = meta.icon
        // All of these must be reactive getters (not plain values) so SolidJS
        // re-evaluates as tool_result parts stream into props.parts.
        const status = () => getToolCallStatus(part)
        const isStreaming = () => status() === "running"
        const isCodeMode = name === "run_code"
        const codeSource = createMemo(() => getRunCodeSource(part))
        const requestedOpen = () =>
          collapsedStates()[toolCallKey] ?? isStreaming()
        const prepared = isCodeMode
          ? createCodeModePreparation(
              codeSource,
              () => isVisible() && requestedOpen()
            )
          : () => undefined
        const [rawOpened, setRawOpened] = createSignal(false)
        const [rawSource, setRawSource] = createSignal("")
        createEffect(
          () => ({
            visible: isVisible(),
            open: requestedOpen(),
            source: codeSource(),
            args: getToolCallArgsText(part),
          }),
          ({ visible, open, source, args }) => {
            if (!visible || !open) setRawOpened(false)
            else if (isCodeMode && source === null) {
              setRawOpened(true)
              setRawSource(args)
            }
          }
        )
        const getToolCallOpen = () =>
          requestedOpen() &&
          (!isCodeMode || codeSource() === null || !!prepared() || rawOpened())
        const preparing = () =>
          isCodeMode &&
          isVisible() &&
          requestedOpen() &&
          codeSource() !== null &&
          !prepared()
        const incompleteStream = () =>
          isCodeMode && isStreaming() && codeSource() === null
        // The matching generic/error result renders INSIDE this row (see
        // isAbsorbedToolResult) so a tool call reads as one unit: status on
        // the row, input + result in the disclosure.
        const absorbedResult = () => {
          const result = part.toolCall
            ? toolResultPartsById().get(part.toolCall.id)
            : undefined
          if (!result) return undefined
          const resultIndex = nonImagePartIndexByPart().get(result) ?? -1
          return isAbsorbedToolResult(result, resultIndex) ? result : undefined
        }
        const resultError = () => {
          const result = absorbedResult()
          if (!result) return null
          return getToolResultError(
            parseToolResultOutput(result).parsedOutput,
            t,
            name
          )
        }
        // Backend MCP successes arrive wrapped as {"result": ...}; read the
        // payload, not the envelope.
        const absorbedPayload = (): { isString: boolean; value: unknown } => {
          const result = absorbedResult()
          if (!result || resultError()) return { isString: true, value: "" }
          const { parsedOutput, isStringFallback } =
            parseToolResultOutput(result)
          if (isStringFallback) return { isString: true, value: parsedOutput }
          const record = parseStructuredRecord(parsedOutput)
          const value =
            record && "result" in record && Object.keys(record).length === 1
              ? record.result
              : parsedOutput
          return { isString: false, value }
        }
        // A connected-chat read result is a conversation: show it as the
        // same transcript bubbles a synced chat uses, in place of its JSON.
        const absorbedConversation = createMemo(() => {
          const payload = absorbedPayload()
          return payload.isString
            ? null
            : parseConnectorToolMessages(name, payload.value)
        })
        // Chat app read and status tool cards link directly to the referenced
        // conversation/channel when IDs are present (flag-gated, off by default).
        // Bail before JSON-parsing args for non-chat tools or when the flag is off.
        const chatAppProvider = normalizeChatAppProvider(undefined, name)
        const chatAppOpenTarget = createMemo(() => {
          if (!chatAppProvider || !chatCardOpenInAppEnabled()) return null
          const rawArgs = getToolCallArgsText(part)
          let parsedArgs: Record<string, unknown> | undefined
          if (rawArgs) {
            try {
              const decoded = JSON.parse(rawArgs)
              parsedArgs = parseStructuredRecord(decoded) ?? undefined
            } catch {
              parsedArgs = undefined
            }
          }
          const payload = absorbedPayload()
          return resolveChatAppLink({
            provider: chatAppProvider,
            toolName: name,
            arguments: parsedArgs,
            result: payload.isString ? undefined : payload.value,
          })
        })
        const absorbedBlockedSideEffect = createMemo(() =>
          parseBlockedSideEffectToolResult(absorbedPayload().value)
        )
        const absorbedDedup = createMemo(() =>
          parseDeduplicatedToolResult(absorbedPayload().value)
        )
        const absorbedResultText = () => {
          const { isString, value } = absorbedPayload()
          if (isString) return typeof value === "string" ? value.trim() : ""
          if (value == null || value === "") return ""
          return typeof value === "string"
            ? value.trim()
            : JSON.stringify(value, null, 2)
        }
        // A failed call must not read as its success label ("Deleted artifact"
        // when the delete errored) — use the error title instead.
        const rowLabel = () =>
          (status() === "error" && resultError()?.title) ||
          getToolCallLabel(part)
        const personalPRDraft = () =>
          !!personalPRActionLabel(name) &&
          !personalPRActionDone(absorbedPayload().value)
        const statusSubtitle = () => {
          const error = resultError()
          if (error) return summarizeToolError(error)
          const blocked = absorbedBlockedSideEffect()
          if (blocked) {
            return t(msg("Blocked unrequested action ({{reason}})"), {
              reason: formatBlockedSideEffectReason(blocked.reason, t),
            })
          }
          if (absorbedDedup()) return t(msg("Reused earlier result"))
          if (status() === "done" && personalPRDraft())
            return t(msg("Draft prepared"))
          if (status() === "no_result") return t(msg("No result recorded"))
          return ""
        }
        const renderToolCallTrigger = (triggerClass: string) => (
          <CollapsibleTrigger asChild class={triggerClass}>
            <div
              class={cn(
                "flex w-full min-w-0 items-center gap-2 p-3 cursor-pointer transition-colors",
                status() === "error"
                  ? "hover:bg-red-100 dark:hover:bg-red-950/30"
                  : "hover:bg-muted/50"
              )}
            >
              <ToolIcon
                size={16}
                class={cn(
                  "shrink-0",
                  status() === "error"
                    ? "text-red-600 dark:text-red-400"
                    : "text-muted-foreground"
                )}
              />
              <div class="min-w-0 flex-1 text-left">
                <span
                  class={cn(
                    "block truncate text-sm font-medium",
                    status() === "error"
                      ? "text-red-700 dark:text-red-300"
                      : "text-muted-foreground"
                  )}
                >
                  {rowLabel()}
                </span>
                <Show when={statusSubtitle()}>
                  <div
                    class={cn(
                      "truncate text-xs",
                      status() === "error"
                        ? "text-red-700 dark:text-red-300"
                        : "text-muted-foreground/70"
                    )}
                    data-tool-error-summary={
                      status() === "error" ? "" : undefined
                    }
                  >
                    {statusSubtitle()}
                  </div>
                </Show>
              </div>
              <Show when={status() === "running"}>
                <Loader2
                  size={14}
                  class="shrink-0 animate-spin text-muted-foreground"
                  label={t(msg("Running"))}
                />
              </Show>
              <Show when={status() === "done" && !personalPRDraft()}>
                <Check
                  size={14}
                  class="shrink-0 text-green-600 dark:text-green-400"
                  label={t(msg("Completed"))}
                />
              </Show>
              <Show when={status() === "error"}>
                <AlertCircle
                  size={14}
                  class="shrink-0 text-red-600 dark:text-red-400"
                  label={t(msg("Failed"))}
                />
              </Show>
              <Show when={status() === "no_result"}>
                <Minus
                  size={14}
                  class="shrink-0 text-muted-foreground/60"
                  label={t(msg("No result"))}
                />
              </Show>
              <Show
                when={!preparing()}
                fallback={
                  <span
                    class="h-4 w-4 shrink-0"
                    role="status"
                    aria-label={t(msg("Preparing script"))}
                    data-testid="code-mode-prepare"
                  >
                    <Spinner size="sm" />
                  </span>
                }
              >
                <Show
                  when={getToolCallOpen()}
                  fallback={
                    <ChevronRight
                      size={16}
                      class={cn(
                        "shrink-0",
                        status() === "error"
                          ? "text-red-600 dark:text-red-400"
                          : "text-muted-foreground"
                      )}
                    />
                  }
                >
                  <ChevronDown
                    size={16}
                    class={cn(
                      "shrink-0",
                      status() === "error"
                        ? "text-red-600 dark:text-red-400"
                        : "text-muted-foreground"
                    )}
                  />
                </Show>
              </Show>
            </div>
          </CollapsibleTrigger>
        )
        // Use getter function to maintain reactivity when accessing signal
        return (
          <Collapsible
            open={getToolCallOpen()}
            onOpenChange={(isOpen) =>
              setOpenState(toolCallKey, isCodeMode ? !requestedOpen() : isOpen)
            }
          >
            <div
              class={cn(
                "overflow-hidden rounded-md border",
                status() === "error"
                  ? "border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/20"
                  : "bg-muted/30 border-border"
              )}
              data-tool-status={status()}
            >
              <Show
                when={chatAppOpenTarget()}
                fallback={renderToolCallTrigger(
                  "block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                )}
              >
                {(target) => (
                  <div class="flex w-full min-w-0 items-center">
                    {renderToolCallTrigger(
                      "block min-w-0 flex-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                    )}
                    <OpenInChatAppButton target={target} compact class="mr-2" />
                  </div>
                )}
              </Show>
              <Show
                when={isVisible() && incompleteStream() && !getToolCallOpen()}
              >
                <div
                  class="flex h-10 items-end overflow-hidden px-3 pb-2 text-xs text-muted-foreground"
                  data-testid="code-mode-stream-preview"
                  aria-hidden="true"
                >
                  <div class="min-w-0 break-all font-mono">
                    {getToolCallArgsText(part).slice(-160)}
                  </div>
                </div>
              </Show>
              <CollapsibleContent class="px-3 pb-3">
                <div class="space-y-2">
                  <Show
                    when={isCodeMode}
                    fallback={
                      <Show when={getToolCallArgsText(part)}>
                        <div class="space-y-1">
                          <div class="text-xs font-medium text-muted-foreground">
                            <T>Input</T>
                          </div>
                          <pre
                            class="whitespace-pre-wrap wrap-break-word font-mono text-xs text-muted-foreground"
                            data-tool-call-arguments={part.toolCall?.id}
                          >
                            {getToolCallArgsText(part)}
                          </pre>
                        </div>
                      </Show>
                    }
                  >
                    <Show when={isVisible() && getToolCallOpen()}>
                      <CodeModeScript
                        source={codeSource() ?? getToolCallArgsText(part)}
                        tokens={
                          prepared()?.tokens ??
                          (rawOpened() ? [{ text: rawSource() }] : undefined)
                        }
                      />
                    </Show>
                  </Show>
                  <Show when={resultError()}>
                    {(error) => (
                      <div class="space-y-2 text-sm text-red-900 dark:text-red-100">
                        <div class="text-xs font-medium text-red-600 dark:text-red-400">
                          <T>Error</T>
                        </div>
                        <Show when={error().code}>
                          <div class="font-mono text-xs text-red-700 dark:text-red-300">
                            {error().code}
                          </div>
                        </Show>
                        <p class="whitespace-pre-wrap wrap-break-word">
                          {error().message}
                        </p>
                        <Show when={error().hint}>
                          <p class="rounded border border-red-200/70 bg-background/60 p-2 text-xs text-muted-foreground dark:border-red-800/70">
                            {error().hint}
                          </p>
                        </Show>
                      </div>
                    )}
                  </Show>
                  <Show when={absorbedResultText()}>
                    <div class="space-y-1">
                      <div class="text-xs font-medium text-muted-foreground">
                        <T>Result</T>
                      </div>
                      <Show
                        when={absorbedBlockedSideEffect()}
                        fallback={
                          <Show
                            when={absorbedDedup()}
                            fallback={
                              <Show
                                when={absorbedConversation()}
                                fallback={
                                  <pre class="max-h-96 overflow-auto whitespace-pre-wrap wrap-break-word rounded bg-muted/50 p-2 font-mono text-xs">
                                    {absorbedResultText()}
                                  </pre>
                                }
                              >
                                {(conversation) => (
                                  <div
                                    class="max-h-96 overflow-auto"
                                    data-tool-result-transcript={
                                      part.toolCall?.id
                                    }
                                  >
                                    <ConnectorTranscript
                                      messages={conversation().messages}
                                      platform={conversation().platform}
                                    />
                                  </div>
                                )}
                              </Show>
                            }
                          >
                            {(dedup) => (
                              <div
                                class="rounded bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground"
                                data-testid="deduplicated-tool-result"
                              >
                                <div class="font-medium text-foreground/80">
                                  <T>Reused earlier result</T>
                                </div>
                                <Show
                                  when={formatDeduplicatedResultDetail(dedup())}
                                >
                                  {(detail) => (
                                    <div class="mt-0.5">{detail()}</div>
                                  )}
                                </Show>
                              </div>
                            )}
                          </Show>
                        }
                      >
                        {(blocked) => (
                          <div
                            class="rounded bg-muted/50 px-2.5 py-2 text-xs text-muted-foreground"
                            data-testid="blocked-side-effect-tool-result"
                          >
                            <div class="font-medium text-foreground/80">
                              {t(
                                msg(
                                  "Blocked unrequested action: {{tool}} ({{reason}})"
                                ),
                                {
                                  tool: blocked().toolName || name,
                                  reason: formatBlockedSideEffectReason(
                                    blocked().reason,
                                    t
                                  ),
                                }
                              )}
                            </div>
                            <Show when={blocked().note}>
                              {(note) => <div class="mt-0.5">{note()}</div>}
                            </Show>
                          </div>
                        )}
                      </Show>
                    </div>
                  </Show>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      }
      case "tool_result_image": {
        // Tool result with image URL in Content field (e.g., create_image tool)
        if (!part.toolCallResponse) return null
        // Code Mode emits attachments with synthetic call IDs, so there may
        // be no matching browser tool call. Use the validated result metadata.
        const browserSession = parseBrowserToolResult(
          part.toolCallResponse.output
        )
        if (browserSession) {
          const showSessionCard =
            !suppressedBlankBrowserIndices().has(index) &&
            !isSuppressedBlankBrowserResult(
              part.toolCallResponse.output,
              browserSession
            )
          if (!showSessionCard && !part.content) return null
          return (
            <div class="space-y-3">
              <Show when={showSessionCard}>
                <BrowserSessionCard session={browserSession} />
              </Show>
              <Show when={part.content}>
                <img
                  src={part.content!}
                  alt="Browser screenshot"
                  loading="lazy"
                  class="max-w-full rounded-lg border border-border"
                  onClick={() => handleImageClick(part.content!)}
                />
              </Show>
            </div>
          )
        }
        const imageToolResultKey = `${key}-tool-result-image`
        // Reactive getters so SolidJS re-evaluates when content changes
        // (empty → data URL partial → final presigned URL)
        const imageURL = () => part.content
        const isCompleted = () =>
          !!imageURL() && !imageURL()!.startsWith("data:")
        const getImageOpen = () =>
          collapsedStates()[imageToolResultKey] !== undefined
            ? collapsedStates()[imageToolResultKey]
            : true

        // Parse metadata JSON from ToolCallResponse with Zod validation
        let metadata: z.infer<typeof CreateImageResultSchema> | null = null
        try {
          const parsed = JSON.parse(part.toolCallResponse.output)
          const result = CreateImageResultSchema.safeParse(parsed)
          if (result.success) {
            metadata = result.data
          } else {
            console.warn("Invalid create_image metadata format:", result.error)
          }
        } catch {
          // If parsing fails, use defaults
        }
        const imageArtifactLink = parseDittoLink(metadata?.artifactURI)
        const imageArtifactId =
          metadata?.artifactId ||
          (imageArtifactLink?.kind === "artifact" ? imageArtifactLink.id : "")
        const pdfPreview = metadata?.pdfPreview === true
        const PreviewIcon = pdfPreview ? FileText : ImageIcon
        const imageTitle = metadata?.title || t(msg("Generated image"))

        return (
          <Collapsible
            class="chat-generated-image-disclosure"
            open={getImageOpen()}
            onOpenChange={(isOpen) => setOpenState(imageToolResultKey, isOpen)}
          >
            <div class="chat-generated-image-disclosure-inner space-y-2">
              <CollapsibleTrigger class="chat-generated-image-toggle">
                <PreviewIcon
                  size={16}
                  class={`text-green-600 dark:text-green-400 ${!isCompleted() ? "animate-pulse" : ""}`}
                />
                <span class="chat-generated-image-toggle-copy">
                  <span class="chat-image-result-title" title={imageTitle}>
                    {imageTitle}
                  </span>{" "}
                  <span class="chat-image-result-status">
                    {pdfPreview ? (
                      <T>PDF</T>
                    ) : isCompleted() ? (
                      <T>Image generation completed</T>
                    ) : (
                      <T>Generating image...</T>
                    )}
                  </span>
                </span>
                <Show
                  when={getImageOpen()}
                  fallback={
                    <ChevronRight
                      size={16}
                      class="chat-generated-image-chevron"
                      aria-hidden="true"
                    />
                  }
                >
                  <ChevronDown
                    size={16}
                    class="chat-generated-image-chevron"
                    aria-hidden="true"
                  />
                </Show>
              </CollapsibleTrigger>
              <CollapsibleContent>
                <Show
                  when={imageURL()}
                  fallback={
                    <div class="flex min-h-12 items-center gap-2 text-sm text-muted-foreground">
                      <div class="relative">
                        <ImageIcon size={32} class="text-muted-foreground/50" />
                        <div class="absolute -bottom-1 -right-1 w-3 h-3 bg-green-500 rounded-full animate-ping" />
                      </div>
                      <div class="flex flex-col items-center gap-1">
                        <span class="text-sm font-medium text-muted-foreground">
                          <T>Generating image...</T>
                        </span>
                        <span class="text-xs text-muted-foreground/70">
                          <T>This may take a moment</T>
                        </span>
                      </div>
                    </div>
                  }
                >
                  <img
                    src={imageURL()!}
                    alt={metadata?.title || t(msg("Generated image"))}
                    role="button"
                    tabindex={0}
                    aria-label={imageTitle}
                    loading="lazy"
                    class={cn(
                      "block max-w-full rounded-sm",
                      CHAT_GENERATED_IMAGE_OBJECT_CLASS
                    )}
                    draggable={false}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        event.currentTarget.click()
                      }
                    }}
                    onClick={(e) => {
                      e.stopPropagation()
                      const agentId =
                        (imageArtifactLink?.kind === "artifact"
                          ? imageArtifactLink.agentId
                          : undefined) ?? metadata?.agentId
                      if (imageArtifactId)
                        viewArtifact(imageArtifactId, agentId)
                      else handleImageClick(imageURL()!)
                    }}
                  />
                </Show>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      }
      case "tool_result":
        if (!part.toolCallResponse) return null
        // Generic and error results render inside their tool call row (status
        // + disclosure); a second standalone card would just duplicate it.
        const prCard = prCardOf(part)
        if (prCard) return <PRConversationCard card={prCard} />
        if (isAbsorbedToolResult(part, index, inAnswer)) return null
        // In the answer, a result promoted because it carries a live browser
        // is that browser and nothing else. Its envelope (session id, view
        // ticket, console, /results paths) is tool detail (FB-113).
        if (inAnswer) {
          const answerSession = answerBrowserSessionOf(part, index)
          if (answerSession)
            return <BrowserSessionCard session={answerSession} />
        }
        const { rawOutput, output, parsedOutput, isStringFallback } =
          parseToolResultOutput(part)

        if (hasConnectionOffers(part)) {
          return (
            <Show when={connectionResults().first === index}>
              <ChatAppConnectionsCard apps={connectionResults().apps} />
            </Show>
          )
        }

        // Huge generic payloads are deferred until asked for; rendering them
        // inline stalls the transcript. In consumer chat answers, skip the raw
        // fallback dump so cards/errors can still run without leaking JSON.
        if (
          isOversizedToolResult(output) &&
          !(inAnswer && props.hideToolDetails)
        ) {
          const oversizedResultKey = `${key}-tool-result-oversized`
          const getOversizedOpen = () =>
            collapsedStates()[oversizedResultKey] ?? false
          return (
            <Collapsible
              open={getOversizedOpen()}
              onOpenChange={(isOpen) =>
                setOpenState(oversizedResultKey, isOpen)
              }
            >
              <div class="overflow-hidden rounded-md border bg-muted/20">
                <CollapsibleTrigger asChild>
                  <button
                    type="button"
                    class="flex w-full items-center gap-2 p-3 text-left text-sm hover:bg-muted/40"
                  >
                    <span class="min-w-0 flex-1">
                      Large tool result ({Math.ceil(output.length / 1024)} KB)
                    </span>
                    <span class="text-xs text-muted-foreground">
                      {getOversizedOpen() ? "Hide result" : "Show full result"}
                    </span>
                  </button>
                </CollapsibleTrigger>
                <Show when={getOversizedOpen()}>
                  <CollapsibleContent class="border-t p-3">
                    <pre class="max-h-96 overflow-auto whitespace-pre-wrap wrap-break-word text-xs">
                      {output}
                    </pre>
                  </CollapsibleContent>
                </Show>
              </div>
            </Collapsible>
          )
        }

        const standaloneDedup = parseDeduplicatedToolResult(parsedOutput)
        if (standaloneDedup && !(inAnswer && props.hideToolDetails)) {
          const detail = formatDeduplicatedResultDetail(standaloneDedup)
          return (
            <div
              class="rounded-md border border-border bg-muted/30 px-3 py-2 text-xs text-muted-foreground"
              data-testid="deduplicated-tool-result"
            >
              <div class="font-medium text-foreground/80">
                <T>Reused earlier result</T>
              </div>
              <Show when={detail}>
                <div class="mt-0.5">{detail}</div>
              </Show>
            </div>
          )
        }

        const interactiveOutput = getInteractiveToolResultRecord(rawOutput)
        const toolResultKey = `${key}-tool-result`
        const originToolName = part.toolCallResponse?.id
          ? toolCallNames().get(part.toolCallResponse.id)
          : undefined

        // The answers already render on the question card at the tool call.
        if (
          isAskUserQuestionTool(originToolName) &&
          parseAskUserQuestions(
            toolCallArgsById().get(part.toolCallResponse.id)
          )
        )
          return null

        const resolvedErrorToolName =
          originToolName ?? part.toolCallResponse?.originToolName
        const resultError = getToolResultError(
          parsedOutput,
          t,
          resolvedErrorToolName
        )

        if (
          interactiveOutput?.kind === "x_write_proposal" &&
          xLocalAuthEnabled() &&
          xWriteToolsEnabled()
        ) {
          const proposal = parseXWriteProposal(interactiveOutput)
          if (
            proposal &&
            ((proposal.status === "awaiting_confirmation" && !resultError) ||
              (proposal.status === "failed" &&
                interactiveOutput.outcome === "failed" &&
                isRecoverableXReplyError(interactiveOutput.error) &&
                proposal.spec.action === "reply_post" &&
                !proposal.spec.mediaAttachments?.length))
          ) {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "x_write_proposal",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <XWriteApprovalCard
                  proposal={proposal}
                  toolCallId={part.toolCallResponse?.id}
                />
              </CardOutcomeProvider>
            )
          }
        }

        if (resultError) {
          const errorResultKey = `${toolResultKey}-error`
          const getErrorOpen = () => collapsedStates()[errorResultKey] ?? false
          const ErrorToolIcon = resolvedErrorToolName
            ? getToolMeta(resolvedErrorToolName).icon
            : Wrench

          return (
            <Collapsible
              open={getErrorOpen()}
              onOpenChange={(isOpen) => setOpenState(errorResultKey, isOpen)}
            >
              <div
                class="overflow-hidden rounded-md border border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/20"
                data-tool-status="error"
              >
                <CollapsibleTrigger
                  asChild
                  class="block w-full min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                >
                  <div class="flex w-full min-w-0 cursor-pointer items-center gap-2 p-3 transition-colors hover:bg-red-100 dark:hover:bg-red-950/30">
                    <ErrorToolIcon
                      size={16}
                      class="shrink-0 text-red-600 dark:text-red-400"
                    />
                    <div class="min-w-0 flex-1 text-left">
                      <div class="truncate text-sm font-medium text-red-700 dark:text-red-300">
                        {resultError.title}
                      </div>
                      <div
                        class="truncate text-xs text-red-700 dark:text-red-300"
                        data-tool-error-summary
                      >
                        {summarizeToolError(resultError)}
                      </div>
                    </div>
                    <AlertCircle
                      size={14}
                      class="shrink-0 text-red-600 dark:text-red-400"
                      label={t(msg("Failed"))}
                    />
                    <Show
                      when={getErrorOpen()}
                      fallback={
                        <ChevronRight
                          size={16}
                          class="shrink-0 text-red-600 dark:text-red-400"
                        />
                      }
                    >
                      <ChevronDown
                        size={16}
                        class="shrink-0 text-red-600 dark:text-red-400"
                      />
                    </Show>
                  </div>
                </CollapsibleTrigger>
                <Show when={getErrorOpen()}>
                  <CollapsibleContent class="px-3 pb-3">
                    <div class="space-y-2 text-sm text-red-900 dark:text-red-100">
                      <div class="text-xs font-medium text-red-600 dark:text-red-400">
                        <T>Error</T>
                      </div>
                      <Show when={resultError.code}>
                        <div class="font-mono text-xs text-red-700 dark:text-red-300">
                          {resultError.code}
                        </div>
                      </Show>
                      <p class="whitespace-pre-wrap wrap-break-word">
                        {resultError.message}
                      </p>
                      <Show when={resultError.hint}>
                        <p class="rounded border border-red-200/70 bg-background/60 p-2 text-xs text-muted-foreground dark:border-red-800/70">
                          {resultError.hint}
                        </p>
                      </Show>
                    </div>
                  </CollapsibleContent>
                </Show>
              </div>
            </Collapsible>
          )
        }

        if (originToolName === "search_tools") {
          const toolSearchResult = parseToolSearchResults(parsedOutput)
          if (toolSearchResult) {
            const toolArgs = part.toolCallResponse?.id
              ? toolCallArgsById().get(part.toolCallResponse.id)
              : undefined
            return (
              <ToolSearchResultsCard
                result={toolSearchResult}
                query={parseToolSearchQuery(toolArgs)}
              />
            )
          }
        }

        // In Code Mode the result has a synthetic call id, so the tool name is
        // only on its backend-stamped transport (DITTO-3080).
        const resolvedToolName =
          originToolName ?? part.toolCallResponse?.originToolName
        if (
          resolvedToolName === "browser_login" ||
          resolvedToolName === "computer_browser"
        ) {
          const login = parseBrowserLoginResult(parsedOutput)
          if (login) {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "browser_login_unlock",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <BrowserLoginCard result={login} raw={parsedOutput} />
              </CardOutcomeProvider>
            )
          }
        }

        if (isBrowserToolName(resolvedToolName)) {
          const session = parseBrowserToolResult(parsedOutput)
          if (session) {
            if (
              suppressedBlankBrowserIndices().has(index) ||
              isSuppressedBlankBrowserResult(parsedOutput, session)
            ) {
              return null
            }
            return <BrowserSessionCard session={session} />
          }
        }

        // The connected-account card is bound to the one tool allowed to
        // produce it; a Code Mode result carries that name on its transport.
        const accountAction = parseConnectorAccountAction(
          originToolName ?? part.toolCallResponse?.originToolName,
          rawOutput
        )
        // The card reads live account and server queries; a failure there
        // drops only the card, never the whole conversation.
        if (accountAction)
          return (
            <OptionalLazyBoundary name="ChatAccountConnectionCard">
              <ChatAccountConnectionCard action={accountAction} />
            </OptionalLazyBoundary>
          )

        const generativeCard = renderGenerativeCard(rawOutput, {
          // Code Mode cards have synthetic IDs without a model-issued call.
          // Read their backend-authored provenance only from the response
          // transport; generated output and script source are never proof.
          originToolName: part.toolCallResponse?.originToolName,
          toolCallId: part.toolCallResponse?.id,
          placement: "chat",
          attentionDeckEnabled: props.genUIEnabled === true,
        })
        if (generativeCard) return generativeCard

        if (interactiveOutput?.kind === "browser_action_proposal") {
          const proposal = parseBrowserActionProposal(interactiveOutput)
          if (proposal) {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "browser_action_proposal",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <BrowserActionApprovalCard proposal={proposal} />
              </CardOutcomeProvider>
            )
          }
        }

        // Update proposals are the one recipe shape not owned by the current
        // generative-card registry; keep the existing PATCH-capable card as a
        // fallback until the registry gains that adapter.
        if (interactiveOutput?.kind === "recipe_update_proposal") {
          const proposal = parseRecipeApprovalProposal(interactiveOutput)
          if (proposal) {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "recipe_update_proposal",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <RecipeApprovalCard
                  proposal={proposal}
                  idempotencyKey={part.toolCallResponse?.id}
                />
              </CardOutcomeProvider>
            )
          }
        }

        if (interactiveOutput?.kind === "feedback_proposal") {
          const proposal = parseFeedbackApprovalProposal(interactiveOutput)
          if (proposal) {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "feedback_proposal",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <FeedbackApprovalCard
                  proposal={proposal}
                  idempotencyKey={part.toolCallResponse?.id}
                />
              </CardOutcomeProvider>
            )
          }
        }
        if (interactiveOutput?.kind === "feedback_followup_proposal") {
          const proposal = parseFeedbackFollowUpProposal(interactiveOutput)
          if (proposal) {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "feedback_followup_proposal",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <FeedbackFollowUpCard
                  proposal={proposal}
                  toolCallId={part.toolCallResponse?.id}
                />
              </CardOutcomeProvider>
            )
          }
        }

        // Must stay ahead of the generic `artifacts` tool-result rendering
        // below — a delete proposal is an approval card, not an artifact
        // summary.
        if (interactiveOutput?.kind === "artifact_delete_proposal") {
          const proposal = parseArtifactDeleteProposal(interactiveOutput)
          if (proposal) {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "artifact_delete_proposal",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <ArtifactDeleteApprovalCard proposal={proposal} />
              </CardOutcomeProvider>
            )
          }
        }

        if (
          interactiveOutput?.kind === "instagram_write_proposal" &&
          instagramLocalAuthEnabled() &&
          instagramWriteToolsEnabled()
        ) {
          const proposal = parseInstagramWriteProposal(interactiveOutput)
          if (proposal?.status === "awaiting_confirmation") {
            return (
              <CardOutcomeProvider
                scope={{
                  kind: "instagram_write_proposal",
                  toolCallId: part.toolCallResponse?.id,
                }}
              >
                <InstagramWriteApprovalCard
                  proposal={proposal}
                  toolCallId={part.toolCallResponse?.id}
                  nativeScheduleEnabled={instagramNativeScheduleEnabled()}
                />
              </CardOutcomeProvider>
            )
          }
        }

        if (interactiveOutput?.kind === "tool_approval_proposal") {
          const proposal = parseToolApprovalProposal(interactiveOutput)
          if (proposal) {
            return <ToolApprovalCard proposal={proposal} />
          }
        }

        if (interactiveOutput?.kind === "tweet_draft_card") {
          const draftProposal = parseTweetDraftCardProposal(interactiveOutput)
          if (draftProposal) {
            return <FlagGatedTweetDraftCard proposal={draftProposal} />
          }
        }

        if (interactiveOutput?.kind === "workflow_run_report") {
          const report = parseWorkflowRunReport(interactiveOutput)
          if (report) {
            return <WorkflowRunReportCard report={report} />
          }
        }

        if (originToolName === "artifacts" && !isStringFallback) {
          const artifactsResultKey = `${toolResultKey}-artifacts`
          const getArtifactsOpen = () =>
            collapsedStates()[artifactsResultKey] ?? false
          const artifact = parsedOutput.artifact ?? parsedOutput
          const listedArtifacts = Array.isArray(parsedOutput.artifacts)
            ? parsedOutput.artifacts
            : Array.isArray(parsedOutput.items)
              ? parsedOutput.items
              : []
          const artifactCount = listedArtifacts.length
          const primaryArtifact =
            artifactCount > 0 ? listedArtifacts[0] : artifact
          const toolArgs = part.toolCallResponse?.id
            ? toolCallArgsById().get(part.toolCallResponse.id)
            : undefined
          const artifactOpenTarget = (item: any) => {
            const artifactLink = parseDittoLink(
              typeof item?.artifactURI === "string"
                ? item.artifactURI
                : typeof item?.uri === "string"
                  ? item.uri
                  : ""
            )
            const artifactId =
              typeof item?.id === "string"
                ? item.id
                : typeof item?.artifact_id === "string"
                  ? item.artifact_id
                  : typeof item?.artifactId === "string"
                    ? item.artifactId
                    : artifactLink?.kind === "artifact"
                      ? artifactLink.id
                      : ""
            const agentId =
              typeof item?.agentId === "string"
                ? item.agentId
                : typeof item?.agent_id === "string"
                  ? item.agent_id
                  : artifactLink?.kind === "artifact"
                    ? artifactLink.agentId
                    : undefined
            return { artifactId, agentId }
          }
          const canOpenArtifact = (item: any) =>
            !!artifactOpenTarget(item).artifactId
          const openArtifact = (item: any) => {
            const { artifactId, agentId } = artifactOpenTarget(item)
            if (artifactId) {
              if (agentId) viewArtifact(artifactId, agentId)
              else viewArtifact(artifactId)
            }
          }
          const resultOperationMeta = getArtifactOperationMeta(
            getArtifactOperation(parsedOutput, artifact, toolArgs)
          )
          const primaryArtifactId =
            artifactOpenTarget(primaryArtifact).artifactId ||
            (typeof parsedOutput.artifact_id === "string"
              ? parsedOutput.artifact_id
              : typeof parsedOutput.artifactId === "string"
                ? parsedOutput.artifactId
                : "")
          // Generated-image results already expose this artifact in the
          // message action row; do not repeat it as a separate artifact card.
          const cardArtifactIds: string[] =
            artifactCount > 0
              ? listedArtifacts.map(
                  (item: unknown) => artifactOpenTarget(item).artifactId
                )
              : [primaryArtifactId]
          if (
            props.compactAssistant &&
            cardArtifactIds.length > 0 &&
            cardArtifactIds.every(
              (id) =>
                !!id &&
                imageResultActions().some((image) => image.artifactId === id)
            )
          ) {
            return null
          }
          const title =
            artifact?.title ||
            artifact?.path ||
            (artifactCount > 0
              ? t(msg("Artifacts listed"))
              : t(
                  resultOperationMeta?.fallbackTitle ?? msg("Artifact updated")
                ))
          const subtitle =
            artifactCount > 0
              ? artifactCount === 1
                ? t(msg("1 artifact in this agent"))
                : t(msg("{{count}} artifacts in this agent"), {
                    count: artifactCount,
                  })
              : [
                  artifact?.path,
                  artifact?.revision ? `rev ${artifact.revision}` : "",
                ]
                  .filter(Boolean)
                  .join(" · ") ||
                (resultOperationMeta?.doneLabel
                  ? t(resultOperationMeta.doneLabel)
                  : "") ||
                t(msg("Artifact operation completed"))

          return (
            <Collapsible
              open={getArtifactsOpen()}
              onOpenChange={(isOpen) =>
                setOpenState(artifactsResultKey, isOpen)
              }
            >
              <div class="rounded-md border border-blue-200 bg-blue-50 dark:border-blue-800 dark:bg-blue-950/20">
                <div class="flex items-center gap-2 p-2 transition-colors hover:bg-blue-100 dark:hover:bg-blue-950/30">
                  <button
                    type="button"
                    onClick={() => {
                      if (primaryArtifactId) {
                        openArtifact(primaryArtifact)
                      } else {
                        setOpenState(artifactsResultKey, !getArtifactsOpen())
                      }
                    }}
                    class="flex min-w-0 flex-1 items-center gap-2 rounded p-1 text-left"
                    aria-label={
                      primaryArtifactId
                        ? t(msg("Open artifact {{title}}"), { title })
                        : t(msg("Toggle artifact result details"))
                    }
                  >
                    <Briefcase
                      size={16}
                      class="text-blue-600 dark:text-blue-400"
                    />
                    <div class="min-w-0 flex-1 text-left">
                      <div class="truncate text-sm font-medium text-blue-700 dark:text-blue-300">
                        {title}
                      </div>
                      <div class="truncate text-xs text-muted-foreground">
                        {subtitle || t(msg("Artifact operation completed"))}
                      </div>
                    </div>
                  </button>
                  <Show when={primaryArtifactId}>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      class="h-7 px-2 text-xs text-blue-700 hover:bg-blue-100 dark:text-blue-300 dark:hover:bg-blue-950/50"
                      onClick={() => openArtifact(primaryArtifact)}
                    >
                      <T>Open</T>
                    </Button>
                  </Show>
                  <CollapsibleTrigger asChild>
                    <button
                      type="button"
                      class="rounded p-1 text-blue-600 hover:bg-blue-100 dark:text-blue-400 dark:hover:bg-blue-950/50"
                      aria-label={t(msg("Toggle artifact result details"))}
                    >
                      <Show
                        when={getArtifactsOpen()}
                        fallback={
                          <ChevronRight
                            size={16}
                            class="text-blue-600 dark:text-blue-400"
                          />
                        }
                      >
                        <ChevronDown
                          size={16}
                          class="text-blue-600 dark:text-blue-400"
                        />
                      </Show>
                    </button>
                  </CollapsibleTrigger>
                </div>
                <CollapsibleContent class="px-3 pb-3">
                  <Show
                    when={artifactCount > 0}
                    fallback={
                      <div class="space-y-2 text-xs text-blue-900 dark:text-blue-100">
                        <button
                          type="button"
                          onClick={() => openArtifact(artifact)}
                          disabled={!canOpenArtifact(artifact)}
                          class="w-full rounded border border-blue-200/70 bg-background/60 p-2 text-left transition-colors enabled:hover:bg-blue-100/60 disabled:cursor-default dark:border-blue-800/70 dark:enabled:hover:bg-blue-950/40"
                        >
                          <div class="font-medium">
                            {artifact?.title || t(msg("Artifact"))}
                          </div>
                          <div class="mt-1 font-mono text-muted-foreground">
                            {artifact?.path || t(msg("No path returned"))}
                          </div>
                        </button>
                        <Show when={parsedOutput.content}>
                          <pre class="max-h-48 overflow-auto whitespace-pre-wrap rounded border border-blue-200/70 bg-background/60 p-2 font-mono dark:border-blue-800/70">
                            {parsedOutput.content}
                          </pre>
                        </Show>
                      </div>
                    }
                  >
                    <div class="space-y-2">
                      <For each={listedArtifacts.slice(0, 8)}>
                        {(item: any) => (
                          <button
                            type="button"
                            onClick={() => openArtifact(item)}
                            disabled={!canOpenArtifact(item)}
                            class="w-full rounded border border-blue-200/70 bg-background/60 p-2 text-left transition-colors enabled:hover:bg-blue-100/60 disabled:cursor-default dark:border-blue-800/70 dark:enabled:hover:bg-blue-950/40"
                          >
                            <div class="truncate text-xs font-medium text-blue-900 dark:text-blue-100">
                              {item.title || item.path}
                            </div>
                            <div class="mt-1 truncate font-mono text-[11px] text-muted-foreground">
                              {item.path}
                            </div>
                          </button>
                        )}
                      </For>
                    </div>
                  </Show>
                </CollapsibleContent>
              </div>
            </Collapsible>
          )
        }

        // Handle 2D query structure for search_web and search_memories: {queries: [{query, rationale, reasoning, results: [...]}]}
        if (parsedOutput.queries && Array.isArray(parsedOutput.queries)) {
          return (
            <div class="space-y-2">
              <For each={parsedOutput.queries}>
                {(queryData: any, qIdx) => {
                  const queryKey = `${toolResultKey}-q${qIdx()}`
                  // Use getter function to maintain reactivity when accessing signal
                  const getQueryOpen = () =>
                    collapsedStates()[queryKey] ?? false
                  const resultCount = queryData.results?.length || 0
                  // search_subjects returns SUBJECTS ({id, name, ...}), not
                  // memories — render them as subjects that open via the v5
                  // single-subject endpoint, not as "View Memory" cards that fetch
                  // a conversation by the subject id (→ 404).
                  const resultType =
                    originToolName === "search_subjects"
                      ? ("subject" as const)
                      : queryData.results?.[0]?.id
                        ? ("memory" as const)
                        : ("url" as const)
                  const ResultIcon =
                    resultType === "url"
                      ? Globe
                      : resultType === "subject"
                        ? Hash
                        : BookOpen

                  return (
                    <Collapsible
                      open={getQueryOpen()}
                      onOpenChange={(isOpen) => setOpenState(queryKey, isOpen)}
                    >
                      <div class="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
                        <CollapsibleTrigger asChild>
                          <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                            <ResultIcon
                              size={16}
                              class="text-green-600 dark:text-green-400"
                            />
                            <div class="flex-1 text-left">
                              <div class="text-sm font-medium text-green-700 dark:text-green-300">
                                {queryData.query ||
                                  (resultType === "subject"
                                    ? t(msg("Subjects"))
                                    : "")}
                              </div>
                              <div class="text-xs text-muted-foreground">
                                <Plural
                                  n={resultCount}
                                  one="1 result"
                                  other="{n} results"
                                />
                              </div>
                            </div>
                            <Show
                              when={getQueryOpen()}
                              fallback={
                                <ChevronRight
                                  size={16}
                                  class="text-green-600 dark:text-green-400"
                                />
                              }
                            >
                              <ChevronDown
                                size={16}
                                class="text-green-600 dark:text-green-400"
                              />
                            </Show>
                          </div>
                        </CollapsibleTrigger>
                        <CollapsibleContent class="px-3 pb-3">
                          <div class="text-xs text-muted-foreground mb-2 italic">
                            {queryData.rationale}
                          </div>
                          <div class="space-y-2">
                            <For each={queryData.results || []}>
                              {(result: any) =>
                                resultType === "subject" ? (
                                  <SubjectResultCard result={result} />
                                ) : (
                                  <MemoryResultCard
                                    result={result}
                                    type={resultType}
                                  />
                                )
                              }
                            </For>
                          </div>
                        </CollapsibleContent>
                      </div>
                    </Collapsible>
                  )
                }}
              </For>
            </div>
          )
        }

        // Handle flat memory list for fetch_memories: {memories: [{id, timestamp, user, ditto, summary}]}
        if (parsedOutput.memories && Array.isArray(parsedOutput.memories)) {
          const getMemoriesOpen = () =>
            collapsedStates()[toolResultKey] ?? false
          const memoryCount = parsedOutput.memories.length

          return (
            <Collapsible
              open={getMemoriesOpen()}
              onOpenChange={(isOpen) => setOpenState(toolResultKey, isOpen)}
            >
              <div class="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
                <CollapsibleTrigger asChild>
                  <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                    <BookOpen
                      size={16}
                      class="text-green-600 dark:text-green-400"
                    />
                    <div class="flex-1 text-left">
                      <div class="text-sm font-medium text-green-700 dark:text-green-300">
                        <T>Fetched memories</T>
                      </div>
                      <div class="text-xs text-muted-foreground">
                        <Plural
                          n={memoryCount}
                          one="1 memory"
                          other="{n} memories"
                        />
                      </div>
                    </div>
                    <Show
                      when={getMemoriesOpen()}
                      fallback={
                        <ChevronRight
                          size={16}
                          class="text-green-600 dark:text-green-400"
                        />
                      }
                    >
                      <ChevronDown
                        size={16}
                        class="text-green-600 dark:text-green-400"
                      />
                    </Show>
                  </div>
                </CollapsibleTrigger>
                <CollapsibleContent class="px-3 pb-3">
                  <div class="space-y-2">
                    <For each={parsedOutput.memories}>
                      {(mem: any) => (
                        <MemoryResultCard
                          result={{
                            id: mem.id,
                            prompt: mem.user || mem.summary || mem.preview,
                            timestamp: mem.timestamp,
                          }}
                          type="memory"
                        />
                      )}
                    </For>
                  </div>
                </CollapsibleContent>
              </div>
            </Collapsible>
          )
        }

        // Handle simple array structure for read_links: {reasoning, results: [{url, summary}]}
        if (parsedOutput.results && Array.isArray(parsedOutput.results)) {
          // Use getter function to maintain reactivity when accessing signal
          const getReadLinksOpen = () =>
            collapsedStates()[toolResultKey] ?? false
          const resultCount = parsedOutput.results.length

          return (
            <Collapsible
              open={getReadLinksOpen()}
              onOpenChange={(isOpen) => setOpenState(toolResultKey, isOpen)}
            >
              <div class="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
                <CollapsibleTrigger asChild>
                  <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                    <Link
                      size={16}
                      class="text-green-600 dark:text-green-400"
                    />
                    <div class="flex-1 text-left">
                      <div class="text-sm font-medium text-green-700 dark:text-green-300">
                        <T>Pages read</T>
                      </div>
                      <div class="text-xs text-muted-foreground">
                        <Plural
                          n={resultCount}
                          one="1 page"
                          other="{n} pages"
                        />
                      </div>
                    </div>
                    <Show
                      when={getReadLinksOpen()}
                      fallback={
                        <ChevronRight
                          size={16}
                          class="text-green-600 dark:text-green-400"
                        />
                      }
                    >
                      <ChevronDown
                        size={16}
                        class="text-green-600 dark:text-green-400"
                      />
                    </Show>
                  </div>
                </CollapsibleTrigger>
                <CollapsibleContent class="px-3 pb-3">
                  <Show when={parsedOutput.reasoning}>
                    <div class="text-xs text-muted-foreground mb-2 italic">
                      {parsedOutput.reasoning}
                    </div>
                  </Show>
                  <div class="space-y-2">
                    <For each={parsedOutput.results}>
                      {(result: any) => (
                        <MemoryResultCard result={result} type="url" />
                      )}
                    </For>
                  </div>
                </CollapsibleContent>
              </div>
            </Collapsible>
          )
        }

        // run_code result: distinguish the produced Output (return value) from
        // the Console log, and surface errors — rather than dumping the raw
        // {return, console, ...} envelope.
        if (resolvedErrorToolName === "run_code" && !isStringFallback) {
          const ret = parsedOutput?.return
          const hasReturn = ret !== undefined && ret !== null
          const retText =
            typeof ret === "string" ? ret : JSON.stringify(ret, null, 2)
          const consoleText =
            typeof parsedOutput?.console === "string"
              ? parsedOutput.console
              : ""
          // The sandbox writes a string; a boolean or object error (an MCP
          // envelope a script returned as-is) still names its failure, by a
          // text field only: the object itself is never serialized here.
          const runErrValue: unknown = parsedOutput?.error
          const runErrText = (...values: unknown[]) =>
            values.find(
              (value): value is string =>
                typeof value === "string" && !!value.trim()
            )
          const runErrRecord = parseStructuredRecord(runErrValue)
          const runErr =
            typeof runErrValue === "string"
              ? runErrValue
              : runErrValue === false || runErrValue == null
                ? ""
                : (runErrText(
                    runErrRecord?.message,
                    runErrRecord?.detail,
                    parsedOutput?.message,
                    parsedOutput?.detail
                  ) ?? t(msg("The script failed without details.")))
          // A script that drove the remote browser gets the same card a direct
          // browser tool call does; the envelope stays below it. Search the
          // whole envelope, not just `return`: a script that replied with only
          // a page title leaves the session in the backend's `browser` field
          // (ditto-assistant/backend#2659).
          const rawRunBrowserSession = hasLoginShapedPayload(parsedOutput)
            ? null
            : findBrowserSessionInToolResult(parsedOutput)
          const runBrowserSession =
            rawRunBrowserSession &&
            !suppressedBlankBrowserIndices().has(index) &&
            !isSuppressedBlankBrowserResult(parsedOutput, rawRunBrowserSession)
              ? rawRunBrowserSession
              : null
          const hideRawCodeDetails = inAnswer && !!props.hideToolDetails
          if (hideRawCodeDetails && !runErr) {
            return runBrowserSession ? (
              <BrowserSessionCard session={runBrowserSession} />
            ) : null
          }
          const getRunOpen = () => collapsedStates()[toolResultKey] ?? false
          const jsonOutputText = () => {
            if (!hasReturn || hideRawCodeDetails) return null
            try {
              const value = typeof ret === "string" ? JSON.parse(ret) : ret
              const serialized = JSON.stringify(value, null, 2)
              if (serialized === undefined) return null
              JSON.parse(serialized)
              return serialized
            } catch {
              return null
            }
          }
          const preparedJsonOutput = createCodeModePreparation(
            jsonOutputText,
            getRunOpen,
            "json"
          )
          return (
            <div class="space-y-3">
              <Show when={runBrowserSession} keyed>
                {(browserSession) => (
                  <BrowserSessionCard session={browserSession} />
                )}
              </Show>
              <Collapsible
                open={getRunOpen()}
                onOpenChange={(isOpen) => setOpenState(toolResultKey, isOpen)}
              >
                <div
                  class={cn(
                    "overflow-hidden rounded-md border",
                    runErr
                      ? "border-red-200 bg-red-50 dark:border-red-800 dark:bg-red-950/20"
                      : "bg-muted/30 border-border"
                  )}
                  data-tool-status={runErr ? "error" : "done"}
                >
                  <CollapsibleTrigger
                    asChild
                    class="block w-full min-w-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
                  >
                    <div
                      class={cn(
                        "flex w-full min-w-0 items-center gap-2 p-3 cursor-pointer transition-colors",
                        runErr
                          ? "hover:bg-red-100 dark:hover:bg-red-950/30"
                          : "hover:bg-muted/50"
                      )}
                    >
                      <Terminal
                        size={16}
                        class={cn(
                          "shrink-0",
                          runErr
                            ? "text-red-600 dark:text-red-400"
                            : "text-muted-foreground"
                        )}
                      />
                      <div class="min-w-0 flex-1 text-left">
                        <span
                          class={cn(
                            "block truncate text-sm font-medium",
                            runErr
                              ? "text-red-700 dark:text-red-300"
                              : "text-muted-foreground"
                          )}
                        >
                          <T>Output</T>
                        </span>
                        <Show when={runErr}>
                          <div
                            class="truncate text-xs text-red-700 dark:text-red-300"
                            data-tool-error-summary
                          >
                            {formatCollapsedErrorSummary(runErr)}
                          </div>
                        </Show>
                      </div>
                      <Show when={runErr}>
                        <AlertCircle
                          size={14}
                          class="shrink-0 text-red-600 dark:text-red-400"
                          label={t(msg("Failed"))}
                        />
                      </Show>
                      <Show
                        when={getRunOpen()}
                        fallback={
                          <ChevronRight
                            size={16}
                            class={cn(
                              "shrink-0",
                              runErr
                                ? "text-red-600 dark:text-red-400"
                                : "text-muted-foreground"
                            )}
                          />
                        }
                      >
                        <ChevronDown
                          size={16}
                          class={cn(
                            "shrink-0",
                            runErr
                              ? "text-red-600 dark:text-red-400"
                              : "text-muted-foreground"
                          )}
                        />
                      </Show>
                    </div>
                  </CollapsibleTrigger>
                  <CollapsibleContent class="px-3 pb-3 space-y-2">
                    <Show when={runErr}>
                      <div class="whitespace-pre-wrap wrap-break-word text-xs text-destructive">
                        <span class="font-medium">
                          <T>Error:</T>{" "}
                        </span>
                        {runErr}
                      </div>
                    </Show>
                    <Show when={hasReturn && !hideRawCodeDetails}>
                      <div class="space-y-1">
                        <div class="text-xs font-medium text-muted-foreground">
                          <T>Result</T>
                        </div>
                        <Show
                          when={jsonOutputText()}
                          fallback={
                            <pre class="whitespace-pre-wrap wrap-break-word font-mono text-xs overflow-auto max-h-96 rounded bg-muted/50 p-2">
                              {retText}
                            </pre>
                          }
                        >
                          {(json) => (
                            <Show
                              when={preparedJsonOutput()}
                              fallback={
                                <div
                                  class="flex min-h-12 items-center gap-2 rounded bg-muted/50 px-3 text-xs text-muted-foreground"
                                  role="status"
                                  data-testid="code-mode-output-prepare"
                                >
                                  <Spinner size="sm" />
                                  <T>Preparing output</T>
                                </div>
                              }
                            >
                              <CodeModeScript
                                source={json()}
                                language="JSON"
                                tokens={preparedJsonOutput()?.tokens}
                              />
                            </Show>
                          )}
                        </Show>
                      </div>
                    </Show>
                    <Show when={consoleText && !hideRawCodeDetails}>
                      <div class="space-y-1">
                        <div class="text-xs font-medium text-muted-foreground">
                          <T>Console</T>
                        </div>
                        <pre class="whitespace-pre-wrap wrap-break-word font-mono text-xs overflow-auto max-h-96 rounded bg-muted/50 p-2">
                          {consoleText}
                        </pre>
                      </div>
                    </Show>
                    <Show
                      when={
                        (!hasReturn || hideRawCodeDetails) &&
                        (!consoleText || hideRawCodeDetails) &&
                        !runErr
                      }
                    >
                      <div class="text-xs text-muted-foreground italic">
                        <T>No output.</T>
                      </div>
                    </Show>
                  </CollapsibleContent>
                </div>
              </Collapsible>
            </div>
          )
        }

        // Consumer chat answers never render raw fallback tool JSON blocks
        // (FB-113); legitimate cards and errors have already returned above.
        if (inAnswer && props.hideToolDetails) return null

        // Fallback for old formats, plain text, or MCP tool results
        const isXML = isStringFallback && output.trim().startsWith("<")
        const isMCPTool = originToolName && !(originToolName in TOOL_META)
        const toolName = isMCPTool ? formatToolName(originToolName) : ""
        const ResultIcon = isMCPTool ? Plug : FileText
        // Use getter function to maintain reactivity when accessing signal
        const getResultOpen = () => collapsedStates()[toolResultKey] ?? false

        return (
          <Collapsible
            open={getResultOpen()}
            onOpenChange={(isOpen) => setOpenState(toolResultKey, isOpen)}
          >
            <div class="bg-green-50 dark:bg-green-950/20 rounded-md border border-green-200 dark:border-green-800">
              <CollapsibleTrigger asChild>
                <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-green-100 dark:hover:bg-green-950/30 transition-colors">
                  <ResultIcon
                    size={16}
                    class="text-green-600 dark:text-green-400"
                  />
                  <div class="flex-1">
                    <span class="text-sm font-medium text-green-700 dark:text-green-300">
                      {isMCPTool
                        ? toolName
                        : isXML
                          ? t(msg("Memory search results"))
                          : props.compactAssistant
                            ? t(msg("Tool result"))
                            : t(msg("Research results"))}
                    </span>
                  </div>
                  <Show
                    when={getResultOpen()}
                    fallback={
                      <ChevronRight
                        size={16}
                        class="text-green-600 dark:text-green-400"
                      />
                    }
                  >
                    <ChevronDown
                      size={16}
                      class="text-green-600 dark:text-green-400"
                    />
                  </Show>
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent class="px-3 pb-3">
                <div class="text-sm text-green-800 dark:text-green-200">
                  <Show
                    when={isStringFallback}
                    fallback={
                      <pre class="whitespace-pre-wrap wrap-break-word font-mono text-xs overflow-auto max-h-96">
                        {JSON.stringify(parsedOutput, null, 2)}
                      </pre>
                    }
                  >
                    <Show
                      when={isXML}
                      fallback={<MarkdownRenderer>{output}</MarkdownRenderer>}
                    >
                      <pre class="whitespace-pre-wrap wrap-break-word font-mono text-xs overflow-auto max-h-96">
                        {output}
                      </pre>
                    </Show>
                  </Show>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      case "token_usage": {
        const usage = parseMessageTokenUsage(part.content ?? "")
        if (!usage) return null
        return <TokenUsageDisplay usage={usage} />
      }
      case "seed_memories":
        let seedMemoriesData: {
          memories: Array<{
            pairID: string
            parent?: string
            preview?: string
            timestamp?: string
            cosineSim?: number
            recencyScore?: number
            frequencyScore?: number
            compositeScore?: number
            reranked?: boolean
            crossEncoderScore?: number
            rankBefore?: number
            rankAfter?: number
            retrievedBy?: "vector" | "lexical" | "hybrid"
            lexicalScore?: number
            vectorRank?: number
            lexicalRank?: number
            matchKind?:
              | "direct"
              | "entity_bridge"
              | "graph_hop"
              | "date_backlink"
              | "descriptive_echo"
              | "relationship_chain"
              | "fuzzy_match"
              | "entity_timeline"
              | "temporal_anchor"
              | "taxonomic_match"
              | "canonical_gloss"
            bridgeTerm?: string
            linkedDate?: string
            temporalState?: "current" | "historical" | "superseded" | "rival"
            supersededBy?: string
            correctsMemoryID?: string
            correctedByMemoryID?: string
            disambiguated_names?: Array<{
              mention: string
              resolved_full_name: string
            }>
          }>
          retrieval?: {
            w1Similarity: number
            w2Recency: number
            w3Frequency: number
            predictedIntent: string
            reranked?: boolean
            hybrid?: boolean
            lexicalHits?: number
            multiHopHits?: number
          }
        }
        try {
          seedMemoriesData = JSON.parse(part.content)
        } catch {
          return null
        }
        if (
          !seedMemoriesData?.memories ||
          seedMemoriesData.memories.length === 0
        ) {
          return null
        }
        return (
          <SeedMemoriesDisplay
            memories={seedMemoriesData.memories}
            retrieval={seedMemoriesData.retrieval}
          />
        )
      case "reasoning":
        const reasoningKey = `${key}-reasoning`
        // Auto-open if streaming, auto-collapse if not streaming
        // Must be a reactive getter so SolidJS re-evaluates when part.isStreaming changes
        const isReasoningStreaming = () => part.isStreaming ?? false
        // Use getter function to maintain reactivity when accessing signal
        const getReasoningOpen = () =>
          collapsedStates()[reasoningKey] !== undefined
            ? collapsedStates()[reasoningKey]
            : isReasoningStreaming()
        return (
          <Collapsible
            open={getReasoningOpen()}
            onOpenChange={(isOpen) => setOpenState(reasoningKey, isOpen)}
          >
            <div class="bg-blue-50 dark:bg-blue-950/20 rounded-md border border-blue-200 dark:border-blue-800">
              <CollapsibleTrigger asChild>
                <div class="flex items-center gap-2 p-3 cursor-pointer hover:bg-blue-100 dark:hover:bg-blue-950/30 transition-colors">
                  <Brain
                    size={16}
                    class={`${isReasoningStreaming() ? "animate-pulse" : ""} text-blue-600 dark:text-blue-400`}
                  />
                  <div class="flex-1">
                    <span class="text-sm font-medium text-blue-700 dark:text-blue-300">
                      {isReasoningStreaming() ? (
                        thinkingLabel()
                      ) : (
                        <T>Thought process</T>
                      )}
                    </span>
                  </div>
                  <Show
                    when={getReasoningOpen()}
                    fallback={
                      <ChevronRight
                        size={16}
                        class="text-blue-600 dark:text-blue-400"
                      />
                    }
                  >
                    <ChevronDown
                      size={16}
                      class="text-blue-600 dark:text-blue-400"
                    />
                  </Show>
                </div>
              </CollapsibleTrigger>
              <CollapsibleContent class="px-3 pb-3">
                <div class="text-sm text-blue-800 dark:text-blue-200 leading-relaxed">
                  <MarkdownRenderer math>{part.content}</MarkdownRenderer>
                </div>
              </CollapsibleContent>
            </div>
          </Collapsible>
        )
      case "application/vnd.openxmlformats-officedocument.wordprocessingml.document":
        return <WordAttachmentCard part={part} />
      case "text/markdown":
      case "application/json":
      case "text/vtt":
      case "application/x-subrip":
      case "text/csv":
      case "application/pdf":
        const isMarkdownDocument = part.type === "text/markdown"
        // Plain text files are sent as Markdown but keep their own name.
        const isPlainTextFile =
          isMarkdownDocument && !isMarkdownFilename(part.originalFilename)
        const isJSONDocument = part.type === "application/json"
        const isCsvDocument = part.type === "text/csv"
        const subtitle =
          part.type === "text/vtt"
            ? "VTT"
            : part.type === "application/x-subrip"
              ? "SRT"
              : null
        const fallbackFilename = isMarkdownDocument
          ? "document.md"
          : isCsvDocument
            ? "document.csv"
            : isJSONDocument
              ? "document.json"
              : subtitle
                ? `captions.${subtitle.toLowerCase()}`
                : "document.pdf"
        // A markdown or CSV attachment is materialized as an editable artifact;
        // when artifact_link_refresh is enabled, materialized PDFs also open
        // in the artifact previewer so previews and downloads use authenticated
        // content instead of a presigned URL that can expire in chat history.
        const resolveArtifactTargetId = () =>
          part.artifactId &&
          (isMarkdownDocument ||
            isCsvDocument ||
            (part.type === "application/pdf" && artifactLinkRefreshEnabled()))
            ? part.artifactId
            : null
        return (
          <button
            type="button"
            class="flex items-center gap-3 p-3 border border-border rounded-md bg-muted/20 hover:bg-muted/40 transition-colors cursor-pointer w-full text-left"
            onClick={(e) => {
              e.preventDefault()
              e.stopPropagation()
              const targetId = resolveArtifactTargetId()
              if (targetId) {
                viewArtifact(targetId)
              } else {
                handleImageClick(part.content, {
                  contentType: part.type,
                  filename: part.originalFilename || fallbackFilename,
                })
              }
            }}
            aria-label={t(msg("Open {{kind}}: {{name}}"), {
              kind: isPlainTextFile
                ? t(msg("Text file"))
                : isMarkdownDocument
                  ? t(msg("Markdown file"))
                  : isCsvDocument
                    ? t(msg("CSV file"))
                    : isJSONDocument
                      ? t(msg("JSON file"))
                      : (subtitle ?? t(msg("PDF"))),
              name: part.originalFilename || fallbackFilename,
            })}
          >
            <FileText size={20} class="text-muted-foreground shrink-0" />
            <div class="flex-1 min-w-0">
              <p class="text-sm font-medium">
                {isPlainTextFile ? (
                  <T>Text file</T>
                ) : isMarkdownDocument ? (
                  <T>Markdown file</T>
                ) : isCsvDocument ? (
                  <T>CSV file</T>
                ) : isJSONDocument ? (
                  <T>JSON file</T>
                ) : subtitle ? (
                  subtitle
                ) : (
                  <T>PDF document</T>
                )}
              </p>
              <p class="text-xs text-muted-foreground truncate">
                {part.originalFilename ||
                  part.content.split("/").pop()?.split("?")[0] ||
                  fallbackFilename}
              </p>
            </div>
            <ChevronRight size={16} class="text-muted-foreground shrink-0" />
          </button>
        )
      case "audio/aac":
      case "audio/flac":
      case "audio/m4a":
      case "audio/mpga":
      case "audio/pcm":
      case "audio/x-aac":
      case "audio/x-m4a":
      case "audio/x-wav":
      case "audio/wav":
      case "audio/mp3":
      case "audio/webm":
      case "audio/mp4":
      case "audio/mpeg":
      case "audio/ogg":
      case "audio/opus":
        const filename =
          part.originalFilename ||
          part.content.split("/").pop()?.split("?")[0] ||
          `audio.${part.type.split("/")[1]}`
        return <AudioPlayer url={part.content} filename={filename} />
      default:
        return null
    }
  }

  // Render a single image (used when there's only one image)
  const renderSingleImage = (image: ContentV2) => (
    <div
      data-chat-image-frame
      class={CHAT_ATTACHMENT_IMAGE_FRAME_CLASS}
      style={CHAT_ATTACHMENT_IMAGE_FRAME_STYLE}
    >
      <Show
        when={androidRenderingStability()}
        fallback={
          <button
            type="button"
            class={CHAT_IMAGE_BUTTON_CLASS}
            aria-label={chatImageNames([image], t)[0]?.openLabel}
            onClick={(e) => {
              e.stopPropagation()
              openImagePart(image)
            }}
          >
            <img
              src={image.content}
              alt={chatImageNames([image], t)[0]?.alt}
              loading="lazy"
              class={cn("rounded-sm", CHAT_IMAGE_OBJECT_CLASS)}
              draggable={false}
            />
          </button>
        }
      >
        <ChatImageSlot
          image={image}
          alt={chatImageNames([image], t)[0]?.alt ?? ""}
          kgID={imageRecoveryKgID()}
          agentId={imageRecoveryAgentId()}
          onImageClick={openImagePart}
        />
      </Show>
    </div>
  )

  const ActivityGroup: Component<{
    groupKey: string
    items: ActivityPartItem[]
  }> = (groupProps) => {
    const [hasOpened, setHasOpened] = createSignal(false)
    // A chat reply's Details is a bounded box with its own scroll, so
    // opening it never takes over the screen. While the reply streams it
    // follows the newest step, until the reader scrolls up inside it.
    // The box mounts when Details first opens, so follow it from its ref.
    const [detailsScroll, setDetailsScroll] = createSignal<HTMLDivElement>()
    let followTail = true
    // Where the follower last put the box. A reader's scroll can land after
    // a resize but before its scroll event, so the follower checks the box
    // itself has not moved up from there before pulling it down again.
    let followedTop: number | undefined
    const DETAILS_TAIL_SLOP = 24
    const atTail = (box: HTMLDivElement) =>
      box.scrollHeight - box.scrollTop - box.clientHeight <= DETAILS_TAIL_SLOP
    const onDetailsScroll = () => {
      const box = detailsScroll()
      if (!box) return
      // The follower's own write can report after more content has landed,
      // when the box is no longer at the tail; that is not the reader.
      if (
        followTail &&
        followedTop !== undefined &&
        Math.abs(box.scrollTop - followedTop) <= 1
      ) {
        return
      }
      followTail = atTail(box)
      // A shrink clamps the box to a new, higher tail: follow from there.
      if (followTail) followedTop = box.scrollTop
    }
    createEffect(
      () => ({ box: detailsScroll(), compact: props.compactAssistant }),
      ({ box, compact }) => {
        const content = box?.firstElementChild
        if (!compact || !box || !content) return
        if (typeof ResizeObserver === "undefined") return
        const observer = new ResizeObserver(() => {
          if (!followTail || !props.isMessageStreaming) return
          const movedUp =
            followedTop !== undefined &&
            box.scrollTop < followedTop - DETAILS_TAIL_SLOP &&
            !atTail(box)
          if (movedUp) {
            followTail = false
            return
          }
          box.scrollTop = box.scrollHeight - box.clientHeight
          followedTop = box.scrollTop
        })
        observer.observe(content)
        // The box's own height can change too (a viewport resize, the
        // keyboard), which moves the tail without the content changing.
        observer.observe(box)
        return () => observer.disconnect()
      }
    )
    // Tool results that need a user action default their activity group open;
    // otherwise the primary card is buried in a collapsed "Worked" row.
    //
    // AskUserQuestion counts even though it arrives as a tool_CALL: it is a
    // question addressed to the reader, and Kobalte does not render closed
    // collapsible content, so leaving it grouped-and-collapsed means the card
    // never mounts at all.
    const hasInteractiveToolResult = createMemo(() =>
      groupProps.items.some(
        (item) =>
          isGenerativeToolResult(item.part, item.index) ||
          (item.part.type === "tool_call" &&
            isAskUserQuestionTool(item.part.toolCall?.name ?? ""))
      )
    )
    const hasStreamingActivity = createMemo(() =>
      groupProps.items.some(
        (item) =>
          (item.part.type === "reasoning" && !!item.part.isStreaming) ||
          isToolCallStreaming(item.part)
      )
    )
    // Tool completion is a pause within a turn, not the end of the activity.
    // Hold the automatic expansion through subsequent reasoning/tool rounds.
    const hasStreamedActivity = createMemo<boolean>(
      (wasStreaming = false) =>
        hasStreamingActivity() || (!!props.isMessageStreaming && wasStreaming)
    )
    const getActivityOpen = () =>
      collapsedStates()[groupProps.groupKey] ??
      (hasInteractiveToolResult() ||
        (!props.compactAssistant && hasStreamedActivity()))
    createEffect(getActivityOpen, (open) => {
      if (open) setHasOpened(true)
    })
    const activitySummary = createMemo(() => {
      let reasoningCount = 0
      let seedMemoryCount = 0
      let toolCallCount = 0
      let toolResultCount = 0
      // A failed call the model retried successfully (a create_workflow the
      // backend refused, then accepted) is not an issue left for the user, so
      // failures only count until a later call to the same tool succeeds.
      const unresolvedFailures = new Map<string, number>()
      let activeTool: ActivityPartItem | undefined
      let latestTool: ActivityPartItem | undefined
      let hasStreamingReasoning = false
      const toolNames: string[] = []

      for (const item of groupProps.items) {
        if (item.part.type === "seed_memories") {
          seedMemoryCount += getSeedMemoryCount(item.part)
        } else if (item.part.type === "reasoning") {
          reasoningCount += 1
          hasStreamingReasoning ||= !!item.part.isStreaming
        } else if (item.part.type === "tool_call") {
          toolCallCount += 1
          latestTool = item
          if (item.part.toolCall?.name) {
            toolNames.push(item.part.toolCall.name)
          }
          const toolName = item.part.toolCall?.name ?? ""
          const status = getToolCallStatus(item.part)
          if (status === "error") {
            unresolvedFailures.set(
              toolName,
              (unresolvedFailures.get(toolName) ?? 0) + 1
            )
          } else if (status === "done") {
            unresolvedFailures.delete(toolName)
          }
          if (isToolCallStreaming(item.part)) {
            activeTool = item
          }
        } else if (item.part.type === "tool_result") {
          toolResultCount += 1
        }
      }

      let failedCount = 0
      for (const count of unresolvedFailures.values()) failedCount += count
      const isActive = !!activeTool || hasStreamingReasoning
      const actionCount = Math.max(toolCallCount, toolResultCount)
      const actionDetail =
        actionCount > 0 &&
        toolNames.length > 0 &&
        toolNames.every((name) => name === "artifacts")
          ? t(msg("artifact work"))
          : actionCount
            ? actionCount === 1
              ? t(msg("1 action"))
              : t(msg("{{count}} actions"), { count: actionCount })
            : ""
      const title = isActive
        ? t(msg("Working"))
        : failedCount > 0 && props.compactAssistant
          ? t(msg("Details · {{count}} tool issues"), { count: failedCount })
          : t(msg("Details"))
      const label = activeTool?.part.toolCall
        ? getToolCallLabel(activeTool.part)
        : hasStreamingReasoning
          ? thinkingLabel()
          : latestTool?.part.toolCall
            ? getToolCallLabel(latestTool.part)
            : reasoningCount
              ? t(msg("Thought process"))
              : seedMemoryCount
                ? t(msg("Recalled memories"))
                : t(msg("Activity"))

      const details = [
        seedMemoryCount
          ? seedMemoryCount === 1
            ? t(msg("1 memory"))
            : t(msg("{{count}} memories"), { count: seedMemoryCount })
          : "",
        reasoningCount ? t(msg("reasoning")) : "",
        actionDetail,
        failedCount
          ? failedCount === 1
            ? t(msg("1 failed"))
            : t(msg("{{count}} failed"), { count: failedCount })
          : "",
      ].filter(Boolean)

      return {
        detail:
          details.join(" + ") ||
          (groupProps.items.length === 1
            ? t(msg("1 event"))
            : t(msg("{{count}} events"), { count: groupProps.items.length })),
        failedCount,
        isActive,
        label,
        title,
        toolCallCount,
      }
    })
    // One quiet action on the Details row of a finished assistant turn that
    // did real work: replaying a single tool call is not worth a workflow.
    const saveAsWorkflow = createMemo(() =>
      props.compactAssistant &&
      !props.isMessageStreaming &&
      !activitySummary().isActive &&
      activitySummary().toolCallCount >= 2
        ? props.saveAsWorkflow
        : undefined
    )
    // The dots are steps; narration prose inside Details is not one.
    const timelineSteps = createMemo(() =>
      groupProps.items.filter((item) => item.part.type !== "text")
    )
    const timelineItems = createMemo(() => timelineSteps().slice(-8))
    const hiddenTimelineCount = createMemo(() =>
      Math.max(0, timelineSteps().length - timelineItems().length)
    )
    const getTimelineDotClass = (item: ActivityPartItem) =>
      cn(
        "h-1.5 w-1.5 rounded-full transition-colors",
        (item.part.type === "reasoning" && item.part.isStreaming) ||
          isToolCallStreaming(item.part)
          ? "bg-primary animate-pulse"
          : item.part.type === "tool_call" &&
              getToolCallStatus(item.part) === "error"
            ? "bg-red-500/80"
            : item.part.type === "tool_result"
              ? "bg-muted-foreground/50"
              : "bg-muted-foreground/30"
      )
    const handleActivityOpenChange = (isOpen: boolean) => {
      if (isOpen) setHasOpened(true)
      setOpenState(groupProps.groupKey, isOpen)
    }

    return (
      <Collapsible
        forceMount={hasOpened()}
        open={getActivityOpen()}
        onOpenChange={handleActivityOpenChange}
      >
        <div
          class={[
            "chat-activity-group overflow-hidden",
            { "chat-response-details": props.compactAssistant },
          ]}
          data-chat-card="activity"
        >
          <div class="chat-response-utility-row not-prose">
            <CollapsibleTrigger
              asChild
              class="block w-full text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              <div class="chat-activity-group-trigger flex min-h-10 w-full items-center gap-2 px-1 py-1.5 text-left transition-colors hover:bg-muted/35">
                <div
                  class={cn(
                    "flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-muted/35 text-muted-foreground",
                    activitySummary().isActive &&
                      "border-primary/30 bg-primary/10 text-primary",
                    !activitySummary().isActive &&
                      activitySummary().failedCount > 0 &&
                      "bg-red-500/10 text-red-600 dark:text-red-400"
                  )}
                >
                  <Brain
                    size={15}
                    class={cn(activitySummary().isActive && "animate-pulse")}
                  />
                </div>
                <div class="min-w-0 flex-1">
                  <div class="flex min-w-0 items-baseline gap-2">
                    <span class="shrink-0 text-xs font-medium leading-5 text-muted-foreground">
                      {activitySummary().title}
                    </span>
                    <Show
                      when={
                        !props.compactAssistant || activitySummary().isActive
                      }
                    >
                      {" "}
                      <span class="truncate text-xs leading-5 text-muted-foreground">
                        {activitySummary().label}
                      </span>
                    </Show>
                  </div>
                  <Show when={!props.compactAssistant}>
                    <div class="truncate text-[11px] leading-4 text-muted-foreground/75">
                      {activitySummary().detail}
                    </div>
                  </Show>
                </div>
                <Show when={getActivityOpen()}>
                  <div class="hidden shrink-0 items-center gap-1 sm:flex">
                    <For each={timelineItems()}>
                      {(item) => (
                        <span
                          class={getTimelineDotClass(item)}
                          aria-hidden="true"
                        />
                      )}
                    </For>
                    <Show when={hiddenTimelineCount() > 0}>
                      <span class="text-[10px] leading-none text-muted-foreground">
                        +{hiddenTimelineCount()}
                      </span>
                    </Show>
                  </div>
                </Show>
                <Show
                  when={getActivityOpen()}
                  fallback={
                    <ChevronRight
                      size={15}
                      class="shrink-0 text-muted-foreground"
                    />
                  }
                >
                  <ChevronDown
                    size={15}
                    class="shrink-0 text-muted-foreground"
                  />
                </Show>
              </div>
            </CollapsibleTrigger>
            <Show when={saveAsWorkflow()}>
              {(source) => (
                <SaveAsWorkflowButton
                  sessionId={source().sessionId}
                  pairId={source().pairId}
                  suggested={source().suggested}
                  entry="details_row"
                />
              )}
            </Show>
          </div>
          <CollapsibleContent
            aria-hidden={!getActivityOpen()}
            inert={!getActivityOpen()}
            class="grid overflow-hidden border-t border-border/60 opacity-100 [grid-template-rows:1fr] data-[closed]:border-transparent data-[closed]:opacity-0 data-[closed]:[grid-template-rows:0fr]"
            classList={{
              "transition-[grid-template-rows,opacity,border-color] duration-150":
                !props.compactAssistant,
            }}
          >
            <div class="min-h-0 overflow-hidden">
              <div
                ref={setDetailsScroll}
                // Focusable so a keyboard can scroll the bounded box.
                tabindex={props.compactAssistant ? 0 : undefined}
                role={props.compactAssistant ? "region" : undefined}
                aria-label={
                  props.compactAssistant ? t(msg("Details")) : undefined
                }
                class={{ "chat-details-scroll": !!props.compactAssistant }}
                data-testid={
                  props.compactAssistant ? "details-scroll" : undefined
                }
                onScroll={onDetailsScroll}
              >
                <div class="space-y-1.5 px-3 py-2.5">
                  <For each={groupProps.items}>
                    {(item) => (
                      <RenderedPart
                        part={item.part}
                        index={item.index}
                        isVisible={getActivityOpen}
                      />
                    )}
                  </For>
                </div>
              </div>
            </div>
          </CollapsibleContent>
        </div>
      </Collapsible>
    )
  }

  // A component boundary keeps derived tool maps from subscribing the parent
  // list's JSX fallback and recreating a focused approval as other parts append.
  const PartBody = (bodyProps: {
    part: ContentV2
    index: number
    isVisible: () => boolean
    inAnswer?: boolean
  }) =>
    renderPart(
      bodyProps.part,
      bodyProps.index,
      bodyProps.isVisible,
      bodyProps.inAnswer
    )

  // A suggested team (or a change to one) is chosen here, reactively, so a
  // result drawn before the suggest_agents flag loaded becomes the card once
  // it does. Everything else stays behind PartBody's untracked boundary.
  const PartOrRoster = (bodyProps: {
    part: ContentV2
    index: number
    isVisible: () => boolean
    inAnswer?: boolean
  }) => (
    <Show
      when={agentRosterOf(bodyProps.part)}
      fallback={
        <Show
          when={agentRosterUpdateOf(bodyProps.part)}
          fallback={
            <PartBody
              part={bodyProps.part}
              index={bodyProps.index}
              isVisible={bodyProps.isVisible}
              inAnswer={bodyProps.inAnswer}
            />
          }
        >
          {(update) => <AgentRosterUpdateMarker update={update()} />}
        </Show>
      }
    >
      {(roster) => (
        <CardOutcomeProvider
          scope={{
            kind: "agent_roster",
            toolCallId: bodyProps.part.toolCallResponse?.id,
          }}
        >
          <AgentRosterCard card={roster()} />
        </CardOutcomeProvider>
      )}
    </Show>
  )

  const RenderedPart = (partProps: {
    part: ContentV2
    index: number
    isVisible?: () => boolean
    /** Drawn as part of the answer, outside the Details disclosure. */
    inAnswer?: boolean
  }) => {
    if (props.feed && partProps.part.deferred)
      return (
        <FeedDeferredPart
          address={props.feed.address}
          part={partProps.part}
          side={props.feed.side}
          render={(full) => (
            <PartOrRoster
              part={full}
              index={partProps.index}
              isVisible={partProps.isVisible ?? (() => true)}
              inAnswer={partProps.inAnswer}
            />
          )}
        />
      )
    return (
      <PartOrRoster
        part={partProps.part}
        index={partProps.index}
        isVisible={partProps.isVisible ?? (() => true)}
        inAnswer={partProps.inAnswer}
      />
    )
  }

  // --- Bounded feed (DITTO-2802) ---------------------------------------------
  // The Details row of a feed turn is drawn from its activity summary; its
  // rows are read only when it is opened (FeedDetails).
  const feedActivity = createMemo(() => {
    const feed = props.feed
    if (
      !feed ||
      feed.side !== "output" ||
      feed.details === false ||
      feed.earlier
    )
      return undefined
    const hidden = feed.summary.outputStats.hidden
    if (hidden <= 0) return undefined
    const activity = feed.summary.activity
    if (activity && activity.total > 0) return activity
    // Hidden parts with no usable summary (omitted or malformed) still get a
    // Details row that opens them, labelled only by how many there are.
    return {
      revision: feed.summary.revision,
      total: hidden,
      toolCallCount: 0,
      answerStart: 0,
      toolResultCount: 0,
      reasoningCount: 0,
      failedToolCount: 0,
      pendingToolCallCount: 0,
    }
  })
  const feedMore = () => {
    const feed = props.feed
    if (!feed || feed.earlier) return undefined
    return feed.side === "output"
      ? feed.summary.outputStats.more
      : feed.summary.inputStats.more
  }
  const feedKept = createMemo(() => keptIndices(props.parts))
  // An answerless turn showed its tool rows directly; its Details opens.
  const feedHasAnswer = createMemo(() =>
    props.parts.some(
      (part) =>
        ((part.type === "text" || part.type === "image") &&
          !!part.content?.trim()) ||
        part.type === "tool_result_image"
    )
  )
  const feedToolLabel = (name: string) => t(getToolMeta(name).doneLabel)
  const renderFeedDetailParts = (parts: ContentV2[]) => (
    <MessagePartsRenderer
      parts={parts}
      keyPrefix={`${props.keyPrefix}-feed-detail`}
      genUIEnabled={props.genUIEnabled}
      kgID={imageRecoveryKgID()}
      agentId={imageRecoveryAgentId()}
    />
  )
  const renderFeedEarlierParts = (parts: ContentV2[]) => (
    <MessagePartsRenderer
      parts={parts}
      keyPrefix={`${props.keyPrefix}-earlier-${parts[0]?.index ?? 0}`}
      genUIEnabled={props.genUIEnabled}
      kgID={imageRecoveryKgID()}
      agentId={imageRecoveryAgentId()}
      compactAssistant={props.compactAssistant}
      // Earlier parts of a chat reply are still the reply: tool detail stays
      // hidden there too (FB-113).
      hideToolDetails={props.hideToolDetails}
      feed={props.feed ? { ...props.feed, earlier: true } : undefined}
    />
  )
  // The rest of a cut text, by part index, once it has been read.
  const [textTails, setTextTails] = createSignal<Record<number, string>>({})
  // Tails belong to a revision; a new one starts every cut text again.
  createEffect(
    () => props.feed?.summary.revision,
    () => {
      setTextTails({})
    }
  )
  const feedTextTail = (part: ContentV2) =>
    part.truncated && part.index !== undefined
      ? (textTails()[part.index] ?? "")
      : ""
  // Read the feed reactively: a refetched page carries a new revision, and
  // every lazy read must follow it (a captured address would 409 forever).
  const renderFeedDetails = (
    activity: () => NonNullable<ReturnType<typeof feedActivity>>
  ) => {
    return (
      <FeedDetails
        address={props.feed!.address}
        summary={activity()}
        compact={!!props.compactAssistant}
        skip={feedKept()}
        hasLocal={!!compactDetails()}
        local={
          <For each={compactDetails()?.items ?? []}>
            {(item) => <RenderedPart part={item.part} index={item.index} />}
          </For>
        }
        defaultOpen={!feedHasAnswer()}
        utility={
          <Show
            when={
              props.compactAssistant &&
              !props.isMessageStreaming &&
              activity().toolCallCount >= 2
                ? props.saveAsWorkflow
                : undefined
            }
          >
            {(source) => (
              <SaveAsWorkflowButton
                sessionId={source().sessionId}
                pairId={source().pairId}
                suggested={source().suggested}
                entry="details_row"
              />
            )}
          </Show>
        }
        toolLabel={feedToolLabel}
        renderParts={renderFeedDetailParts}
      />
    )
  }

  return (
    <>
      <style>{`
        .slider::-webkit-slider-thumb {
          appearance: none;
          height: 12px;
          width: 12px;
          border-radius: 50%;
          background: var(--primary);
          cursor: pointer;
          border: 2px solid var(--background);
          box-shadow: var(--shadow-surface);
        }
        .slider::-moz-range-thumb {
          height: 12px;
          width: 12px;
          border-radius: 50%;
          background: var(--primary);
          cursor: pointer;
          border: 2px solid var(--background);
          box-shadow: var(--shadow-surface);
        }
        .slider::-webkit-slider-track {
          background: var(--muted);
          height: 4px;
          border-radius: 2px;
        }
        .slider::-moz-range-track {
          background: var(--muted);
          height: 4px;
          border-radius: 2px;
        }
      `}</style>
      <Show
        when={!hideExplicitContent()}
        fallback={
          <div class="mb-2">
            {props.header}
            <AndroidExplicitContentPlaceholder />
            {footer()}
          </div>
        }
      >
        <div class="chat-message-parts min-w-0 max-w-full mb-2 space-y-2">
          {props.header}
          <Show when={feedMore()}>
            {(more) => (
              <FeedEarlierParts
                address={props.feed!.address}
                side={props.feed!.side}
                more={more()}
                renderParts={renderFeedEarlierParts}
              />
            )}
          </Show>
          <Show when={!props.hideToolDetails}>
            <Show
              when={feedActivity()}
              fallback={
                <Show when={compactDetails()}>
                  {(group) => (
                    <ActivityGroup
                      groupKey={group().key}
                      items={group().items}
                    />
                  )}
                </Show>
              }
            >
              {(activity) => renderFeedDetails(activity)}
            </Show>
          </Show>
          <Show
            when={
              props.hideToolDetails &&
              props.isMessageStreaming &&
              !hasVisibleAnswerItem() &&
              imageParts().length === 0
            }
          >
            <Show
              when={props.liveProgress}
              fallback={
                <div
                  class="chat-typing-label not-prose"
                  data-testid="chat-typing-label"
                  role="status"
                  aria-label={t(msg("Ditto is replying"))}
                >
                  {t(msg("Thinking..."))}
                </div>
              }
            >
              {(progress) => (
                <AgentProgressLine
                  progress={progress()}
                  ariaLabel={t(msg("Ditto is replying"))}
                />
              )}
            </Show>
          </Show>
          {/* Render images: carousel for multiple, single image otherwise */}
          <Show when={imageParts().length > 0}>
            <Show
              when={imageParts().length > 1}
              fallback={renderSingleImage(imageParts()[0])}
            >
              <ImageCarousel
                images={imageParts()}
                kgID={imageRecoveryKgID()}
                agentId={imageRecoveryAgentId()}
                onImageClick={openImagePart}
              />
            </Show>
          </Show>

          {/* Render non-image parts, grouping activity details into one compact row. */}
          <Show when={props.answer}>{(answer) => answer()()}</Show>
          <SendProgress>
            <For
              each={props.answer ? [] : answerItems()}
              keyed={(item) => item.key}
            >
              {(item) => {
                const activity = () => {
                  const value = item()
                  return value.type === "activity" ? value : undefined
                }
                // Read refinements through the keyed row accessor instead of
                // rebuilding the component each time its part is replaced.
                const panel = () => {
                  const value = item()
                  return value.type === "panel" ? value.card : undefined
                }
                if (untrack(panel))
                  return <PRConversationCard card={panel()!} />
                const standalonePart = () => {
                  const value = item()
                  return value.type === "part" ? (
                    <RenderedPart
                      part={value.part}
                      index={value.index}
                      inAnswer
                    />
                  ) : null
                }
                // A text part is the answer: it keeps ONE MarkdownRenderer for
                // as long as its slot holds text, reading the latest part's
                // content. Re-creating it whenever the item object changes (a
                // finished reply swaps the stream's parts for the saved ones)
                // rebuilt every rendered block of the reply.
                const textItem = createMemo(() => {
                  const value = item()
                  return (
                    value.type === "part" &&
                    value.part.type === "text" &&
                    !value.part.deferred
                  )
                })
                const textSource = () => {
                  const value = item()
                  return value.type === "part"
                    ? withLiteralTags(
                        textPartSource(value.part) + feedTextTail(value.part)
                      )
                    : ""
                }
                const truncatedPart = () => {
                  const value = item()
                  return props.feed &&
                    value.type === "part" &&
                    value.part.truncated
                    ? value.part
                    : undefined
                }
                return (
                  <Show
                    when={activity()}
                    fallback={
                      <Show when={textItem()} fallback={standalonePart()}>
                        <MarkdownRenderer
                          math
                          streaming={props.isMessageStreaming}
                          linkPreviews
                          typed={props.typed}
                          class={
                            item().key === answerBubbleKey()
                              ? "chat-answer-bubble"
                              : undefined
                          }
                        >
                          {textSource()}
                        </MarkdownRenderer>
                        <Show when={truncatedPart()}>
                          {(part) => (
                            <FeedTextTail
                              address={props.feed!.address}
                              part={part()}
                              side={props.feed!.side}
                              onText={(text) => {
                                const index = part().index
                                if (index === undefined) return
                                setTextTails((tails) => ({
                                  ...tails,
                                  [index]: text,
                                }))
                              }}
                            />
                          )}
                        </Show>
                      </Show>
                    }
                  >
                    {(group) => (
                      <ActivityGroup
                        groupKey={group().key}
                        items={group().items}
                      />
                    )}
                  </Show>
                )
              }}
            </For>
          </SendProgress>
          <Show
            when={
              props.hideToolDetails &&
              props.isMessageStreaming &&
              hasVisibleAnswerItem() &&
              imageParts().length === 0 &&
              (props.liveProgress?.resumedAfterContent ||
                hasStreamingIntermediateText() ||
                awaitsReplyToJoined())
                ? props.liveProgress
                : undefined
            }
          >
            {(progress) => (
              <AgentProgressLine
                progress={progress()}
                ariaLabel={t(msg("Ditto is replying"))}
              />
            )}
          </Show>
          <Show when={awaitsReplyToJoined() && !props.liveProgress}>
            <div
              class="chat-typing-label not-prose"
              data-testid="chat-typing-label"
              role="status"
              aria-label={t(msg("Ditto is replying"))}
            >
              {t(msg("Thinking..."))}
            </div>
          </Show>
          <Show when={viewFallback()}>
            {(fallback) => (
              <div
                role="status"
                data-testid="view-refused-fallback"
                class="not-prose my-2 flex flex-col gap-1 rounded-md border border-border bg-muted/40 p-3 text-sm"
              >
                <p class="font-medium text-foreground">
                  {t(msg("Ditto couldn't show this answer as a card"))}
                </p>
                <p class="text-muted-foreground">
                  {t(
                    msg(
                      "Ask again for a written answer, or send feedback so the team can look into it."
                    )
                  )}
                </p>
                <Show when={fallback().ref}>
                  {(ref) => (
                    <p class="text-xs text-muted-foreground">
                      {t(msg("Reference: {{ref}}"), { ref: ref() })}
                    </p>
                  )}
                </Show>
                <div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => sendViewFeedback(fallback().ref)}
                  >
                    {t(msg("Send feedback"))}
                  </Button>
                </div>
              </div>
            )}
          </Show>
          <Show
            when={
              props.compactAssistant ||
              !displayItems().some((item) => item.type === "activity")
            }
          >
            {/* Keep footer nodes under one parent when an artifact id arrives mid-stream. */}
            <Show when={props.compactAssistant} fallback={footer()}>
              <div
                class={
                  imageResultActions().some((image) => !!image.artifactId)
                    ? "chat-response-utility-row not-prose"
                    : undefined
                }
              >
                {footer()}
                {renderImageResultActions()}
              </div>
            </Show>
          </Show>
          <Show
            when={
              props.compactAssistant &&
              !props.usageInMenu &&
              compactUsageItems().length > 0
            }
          >
            <div class="chat-response-billing-row not-prose">
              <For each={compactUsageItems()} keyed={(item) => item.key}>
                {(item) => {
                  const usage = item()
                  return usage.type === "part" ? (
                    <RenderedPart part={usage.part} index={usage.index} />
                  ) : null
                }}
              </For>
            </div>
          </Show>
        </div>
      </Show>
    </>
  )
}

export default MessagePartsRenderer
