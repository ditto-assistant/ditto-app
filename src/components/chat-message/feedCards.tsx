/**
 * The cards a turn can draw, each loaded with the first turn that shows one.
 *
 * Most chats open without a card, but their code was a third of what the app
 * downloaded before it could show anything. Import a card from here, and its
 * schema or parser from its `*Protocol` module: a static import of the card's
 * own module puts it back in the startup download, which
 * `bun run check:startup-js` measures.
 *
 * A loaded card renders synchronously, so only the first of its kind shows the
 * placeholder. A card that fails to load says so in its own place and can be
 * retried; the rest of the conversation stays.
 */
import { type Component, lazy, Loading } from "solid-js"
import { OptionalLazyBoundary } from "@/components/ChatFeedErrorBoundary"
import { msg, useT } from "@/i18n"
// Kept with the app stylesheet: loaded from the lazy chunks these would land
// after it and change which rule wins.
import "@/components/code/PRPanel.css"
import "@/components/brand/brand-wave-banner.css"
import "@/a2ui/a2ui.css"

function CardLoading() {
  const t = useT()
  return (
    <div
      class="my-2 h-24 w-full max-w-xl animate-skeleton-pulse rounded-lg bg-muted/45"
      role="status"
      aria-label={t(msg("Loading…"))}
    />
  )
}

/** Stands in for a card whose code could not be loaded. */
export function CardUnavailable(props: { onRetry: () => void }) {
  const t = useT()
  return (
    <p class="text-xs text-muted-foreground" role="status">
      {t(msg("Couldn't load this."))}{" "}
      <button
        type="button"
        class="min-h-11 underline underline-offset-4"
        onClick={() => props.onRetry()}
      >
        {t(msg("Retry"))}
      </button>
    </p>
  )
}

/** The usage line is one row, not a card. */
const UsageLineLoading = () => <div class="mt-1.5 h-5" aria-hidden="true" />

const preloads: Array<() => Promise<unknown>> = []

function feedCard<P extends object>(
  name: string,
  Card: Component<P> & { preload: () => Promise<unknown> },
  Placeholder: Component = CardLoading
): Component<P> {
  preloads.push(Card.preload)
  return (props) => (
    <OptionalLazyBoundary
      name={name}
      fallback={(retry) => <CardUnavailable onRetry={retry} />}
    >
      <Loading fallback={<Placeholder />}>
        <Card {...props} />
      </Loading>
    </OptionalLazyBoundary>
  )
}

/** Load every card, so the next render of any of them is synchronous. */
export const preloadFeedCards = () =>
  Promise.all(preloads.map((preload) => preload()))

export const AgentRosterCard = feedCard(
  "AgentRosterCard",
  lazy(() => import("./AgentRosterCard"), { export: "AgentRosterCard" })
)
export const AgentRosterUpdateMarker = feedCard(
  "AgentRosterUpdateMarker",
  lazy(() => import("./AgentRosterCard"), { export: "AgentRosterUpdateMarker" })
)
export const ArtifactDeleteApprovalCard = feedCard(
  "ArtifactDeleteApprovalCard",
  lazy(() => import("./ArtifactDeleteApprovalCard"), {
    export: "ArtifactDeleteApprovalCard",
  })
)
export const AskUserQuestionCard = feedCard(
  "AskUserQuestionCard",
  lazy(() => import("./AskUserQuestionCard"), { export: "AskUserQuestionCard" })
)
export const AskUserQuestionToolCard = feedCard(
  "AskUserQuestionToolCard",
  lazy(() => import("./AskUserQuestionCard"), {
    export: "AskUserQuestionToolCard",
  })
)
export const AutomationApprovalCard = feedCard(
  "AutomationApprovalCard",
  lazy(() => import("./AutomationApprovalCard"), {
    export: "AutomationApprovalCard",
  })
)
export const BrowserActionApprovalCard = feedCard(
  "BrowserActionApprovalCard",
  lazy(() => import("./BrowserActionApprovalCard"), {
    export: "BrowserActionApprovalCard",
  })
)
export const BrowserLoginCard = feedCard(
  "BrowserLoginCard",
  lazy(() => import("./BrowserLoginCard"), { export: "BrowserLoginCard" })
)
export const ChatAccountConnectionCard = feedCard(
  "ChatAccountConnectionCard",
  lazy(() => import("./ChatAccountConnectionCard"), {
    export: "ChatAccountConnectionCard",
  })
)
export const ChatAppConnectionsCard = feedCard(
  "ChatAppConnectionsCard",
  lazy(() => import("./ChatAppConnectionsCard"), {
    export: "ChatAppConnectionsCard",
  })
)
export const ComposioActionApprovalCard = feedCard(
  "ComposioActionApprovalCard",
  lazy(() => import("./ComposioActionApprovalCard"), {
    export: "ComposioActionApprovalCard",
  })
)
export const DiscordBotSetupCard = feedCard(
  "DiscordBotSetupCard",
  lazy(() => import("./DiscordBotSetupCard"), { export: "DiscordBotSetupCard" })
)
export const FeedbackApprovalCard = feedCard(
  "FeedbackApprovalCard",
  lazy(() => import("./FeedbackApprovalCard"), {
    export: "FeedbackApprovalCard",
  })
)
export const FeedbackFollowUpCard = feedCard(
  "FeedbackFollowUpCard",
  lazy(() => import("./FeedbackFollowUpCard"), {
    export: "FeedbackFollowUpCard",
  })
)
export const GenUICard = feedCard(
  "GenUICard",
  lazy(() => import("./GenUICard"), { export: "GenUICard" })
)
export const GitHubAccessPromptCard = feedCard(
  "GitHubAccessPromptCard",
  lazy(() => import("./GitHubAccessPromptCard"), {
    export: "GitHubAccessPromptCard",
  })
)
export const InstagramWriteApprovalCard = feedCard(
  "InstagramWriteApprovalCard",
  lazy(() => import("./InstagramWriteApprovalCard"), {
    export: "InstagramWriteApprovalCard",
  })
)
export const JobApprovalCard = feedCard(
  "JobApprovalCard",
  lazy(() => import("./JobApprovalCard"), { export: "JobApprovalCard" })
)
export const LoginSecretCard = feedCard(
  "LoginSecretCard",
  lazy(() => import("./LoginSecretCard"), { export: "LoginSecretCard" })
)
export const PRConversationCard = feedCard(
  "PRConversationCard",
  lazy(() => import("@/components/code/PRPanel"), {
    export: "PRConversationCard",
  })
)
export const ProviderKeyCard = feedCard(
  "ProviderKeyCard",
  lazy(() => import("./ProviderKeyCard"), { export: "ProviderKeyCard" })
)
export const RecipeApprovalCard = feedCard(
  "RecipeApprovalCard",
  lazy(() => import("./RecipeApprovalCard"), { export: "RecipeApprovalCard" })
)
export const RecipeRunProposalCard = feedCard(
  "RecipeRunProposalCard",
  lazy(() => import("./RecipeRunProposalCard"), {
    export: "RecipeRunProposalCard",
  })
)
export const SeedMemoriesDisplay = feedCard(
  "SeedMemoriesDisplay",
  lazy(() => import("./SeedMemoriesDisplay"), { export: "SeedMemoriesDisplay" })
)
export const SettingsProposalCard = feedCard(
  "SettingsProposalCard",
  lazy(() => import("./SettingsProposalCard"), {
    export: "SettingsProposalCard",
  })
)
export const SkillImportCard = feedCard(
  "SkillImportCard",
  lazy(() => import("./SkillImportCard"), { export: "SkillImportCard" })
)
export const SubnetDiscordSetupCard = feedCard(
  "SubnetDiscordSetupCard",
  lazy(() => import("./SubnetDiscordSetupCard"), {
    export: "SubnetDiscordSetupCard",
  })
)
export const ToolApprovalCard = feedCard(
  "ToolApprovalCard",
  lazy(() => import("./ToolApprovalCard"), { export: "ToolApprovalCard" })
)
export const TokenUsageDisplay = feedCard(
  "TokenUsageDisplay",
  lazy(() => import("./TokenUsageDisplay"), { export: "TokenUsageDisplay" }),
  UsageLineLoading
)
export const TweetDraftCard = feedCard(
  "TweetDraftCard",
  lazy(() => import("./TweetCard"), { export: "TweetDraftCard" })
)
export const UIActionCard = feedCard(
  "UIActionCard",
  lazy(() => import("./UIActionCard"), { export: "UIActionCard" })
)
export const ViewCard = feedCard(
  "ViewCard",
  lazy(() => import("./ViewCard"), { export: "ViewCard" })
)
export const WorkflowActionProposalCard = feedCard(
  "WorkflowActionProposalCard",
  lazy(() => import("./WorkflowActionProposalCard"), {
    export: "WorkflowActionProposalCard",
  })
)
export const WorkflowApprovalCard = feedCard(
  "WorkflowApprovalCard",
  lazy(() => import("./WorkflowApprovalCard"), {
    export: "WorkflowApprovalCard",
  })
)
export const WorkflowAuthoringStartedCard = feedCard(
  "WorkflowAuthoringStartedCard",
  lazy(() => import("./WorkflowAuthoringStartedCard"), {
    export: "WorkflowAuthoringStartedCard",
  })
)
export const WorkflowCard = feedCard(
  "WorkflowCard",
  lazy(() => import("./WorkflowCard"), { export: "WorkflowCard" })
)
export const WorkflowGuideCard = feedCard(
  "WorkflowGuideCard",
  lazy(() => import("./WorkflowGuideCard"), { export: "WorkflowGuideCard" })
)
export const WorkflowRunReportCard = feedCard(
  "WorkflowRunReportCard",
  lazy(() => import("./WorkflowRunReportCard"), {
    export: "WorkflowRunReportCard",
  })
)
export const WorkflowTemplateListCard = feedCard(
  "WorkflowTemplateListCard",
  lazy(() => import("./WorkflowTemplateListCard"), {
    export: "WorkflowTemplateListCard",
  })
)
export const XWriteApprovalCard = feedCard(
  "XWriteApprovalCard",
  lazy(() => import("./XWriteApprovalCard"), { export: "XWriteApprovalCard" })
)
