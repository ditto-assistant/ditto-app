import { T } from "@/i18n"
import {
  ArtifactDeleteApprovalCard,
  AutomationApprovalCard,
  ComposioActionApprovalCard,
  DiscordBotSetupCard,
  FeedbackApprovalCard,
  GenUICard,
  GitHubAccessPromptCard,
  JobApprovalCard,
  LoginSecretCard,
  ProviderKeyCard,
  RecipeApprovalCard,
  RecipeRunProposalCard,
  SettingsProposalCard,
  SkillImportCard,
  SubnetDiscordSetupCard,
  UIActionCard,
  ViewCard,
  WorkflowActionProposalCard,
  WorkflowApprovalCard,
  WorkflowAuthoringStartedCard,
  WorkflowCard,
  WorkflowGuideCard,
  WorkflowTemplateListCard,
} from "./feedCards"
import { DiscordBotSetupCardSchema } from "./discordBotSetupCardProtocol"
import {
  SUBNET_DISCORD_SETUP_TOOL,
  SubnetDiscordSetupCardSchema,
} from "./subnetDiscordSetupCardProtocol"
import {
  PRESENT_PROVIDER_KEY_CARD_TOOL,
  ProviderKeyCardSchema,
} from "./providerKeyCardProtocol"
import {
  LoginSecretCardSchema,
  PRESENT_LOGIN_CARD_TOOL,
} from "./loginSecretCardProtocol"
import { lazy, Loading, Show } from "solid-js"
import { z, type ZodType } from "zod"
import type { ComposeSubmitReceipt } from "@/contexts/ComposeContext"
import type { ContentV2 } from "@/types/memory"
import { ChevronRight } from "@/components/shell/AppIcons"
import { removeNotification } from "@/components/notifications/notificationList"
import { reviveGenUICard } from "@/components/shell/genUIDeckIndex"
import { genUIAnswerFor, isGenUISkip } from "@/lib/genUIAnswers"
import { UIActionSchema } from "@/lib/uiAction"
import {
  findStructuredOutputRecord,
  parseStructuredRecord,
} from "@/lib/structuredToolOutput"
import { AutomationApprovalProposalSchema } from "./automationApprovalCardProtocol"
import { FeedbackApprovalProposalSchema } from "./feedbackApprovalCardProtocol"
import { JobApprovalProposalSchema } from "./jobApprovalCardProtocol"
import { GitHubAccessPromptSchema } from "./gitHubAccessPromptCardProtocol"
import {
  RecipeApprovalProposalSchema,
  WorkflowAuthoringProposalSchema,
} from "./recipeApprovalCardProtocol"
import { RecipeRunProposalSchema } from "./recipeRunProposalCardProtocol"
import { WorkflowGuideSchema } from "./workflowGuideCardProtocol"
import { WorkflowActionProposalSchema } from "./workflowActionProposalCardProtocol"
import { WorkflowCardSchema } from "./workflowCardProtocol"
import { SkillImportSchema } from "./skillImportCardProtocol"
import { WorkflowAuthoringStartedSchema } from "./workflowAuthoringStartedCardProtocol"
import { WorkflowTemplateListSchema } from "./workflowTemplateListCardProtocol"
import { SettingsProposalSchema } from "./settingsProposalCardProtocol"
import { ArtifactDeleteProposalSchema } from "./artifactDeleteApprovalCardProtocol"
import { ComposioActionProposalSchema } from "./composioActionApprovalCardProtocol"
import { WorkflowApprovalProposalSchema } from "./workflowApprovalCardProtocol"
import { GenUICardTransportSchema } from "./genUIProtocol"
import { BillingControlTransportSchema } from "./genUIProtocol"
import { CardOutcomeProvider } from "./cardOutcome"
import { ViewSchema } from "./viewProtocol"
import type { JSX } from "@solidjs/web"

export type GenerativeCardContext = {
  /** Actual tool-call provenance, never read from the generated payload. */
  originToolName?: string
  toolCallId?: string
  placement?: "chat" | "deck"
  /** Stable backend session that owns an adaptive Search card action. */
  conversationThreadID?: string
  /** Enables the V2 receipt -> attention-deck presentation for this render. */
  attentionDeckEnabled?: boolean
  onResponseSubmitted?: (result: {
    receipt: ComposeSubmitReceipt
    actionId: string
    label: string
  }) => void
  /**
   * Makes card items activatable. Supplied by hosts whose items point at
   * something openable — the Search panel folds real search hits into a card,
   * and those rows must stay clickable the way the plain result list was.
   * Omitted elsewhere, so ordinary cards keep rendering inert rows.
   */
  onItemActivate?: (itemId: string) => void
}

type GenerativeCardAdapter = {
  kind: string
  isValid: (value: unknown) => boolean
  render: (value: unknown, context: GenerativeCardContext) => JSX.Element | null
}

function defineCardAdapter<T>(
  kind: string,
  schema: ZodType<T>,
  render: (value: T, context: GenerativeCardContext) => JSX.Element,
  canRender?: (value: T, context: GenerativeCardContext) => boolean
): GenerativeCardAdapter {
  return {
    kind,
    isValid: (value) => schema.safeParse(value).success,
    render: (value, context) => {
      const parsed = schema.safeParse(value)
      if (!parsed.success) return null
      if (canRender && !canRender(parsed.data, context)) return null
      const data = parsed.data
      // Render the adapter lazily inside CardOutcomeProvider's children getter
      // so SolidJS component setup executes with CardOutcomeContext active.
      return (
        <div
          class="generative-card-runtime"
          data-chat-card="generated"
          data-generative-card-kind={kind}
          data-generative-card-placement={context.placement ?? "chat"}
        >
          <CardOutcomeProvider
            scope={{
              kind,
              toolCallId: context.toolCallId,
              conversationThreadID: context.conversationThreadID,
            }}
          >
            {render(data, context)}
          </CardOutcomeProvider>
        </div>
      )
    },
  }
}

/**
 * The single registry for generative cards rendered inside conversation tool
 * results. Each domain owns its schema and implementation; this runtime owns
 * only transport normalization, kind selection, and stable render context.
 */
const telegramDraftSchema = z
  .object({
    name: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    project: z.string().regex(/^telegram-[a-f0-9]{1,16}$/),
    note: z.string().max(160).catch("Telegram bot"),
    mode: z.enum(["new", "manage"]),
  })
  .optional()
  .catch(undefined)

const CARD_ADAPTERS = [
  defineCardAdapter(
    "billing_control",
    BillingControlTransportSchema,
    (value) => <GenUICard value={value} />,
    (_, context) => context.originToolName === "manage_billing"
  ),
  // backend#2125's general-purpose generative card. `GenUICard` is the single
  // renderer for it in the transcript (a bespoke, hand-styled component, not
  // the A2UI catalog). A client-side card-generation layer (see
  // a2ui/providers/*) also builds this same GenUICardValue shape from local
  // app state and renders it through this exact adapter.
  defineCardAdapter("gen_ui", GenUICardTransportSchema, (value, context) => (
    <GenUICard
      value={value}
      showHeader={context.placement !== "deck"}
      conversationThreadID={context.conversationThreadID}
      pageQuestions={
        context.placement === "chat" || context.placement === "deck"
      }
      onSubmitted={(result) => {
        context.onResponseSubmitted?.(result)
        if (context.placement === "chat" && value.uiId) {
          removeNotification(`genui:${value.uiId}`)
        }
      }}
      onItemActivate={context.onItemActivate}
    />
  )),
  defineCardAdapter(
    "ui_action",
    UIActionSchema.extend({
      draft: telegramDraftSchema,
      agent: z.string().optional(),
      kg: z.string().optional(),
    }),
    (action, context) => {
      if (action.action.target === "apps.telegram-bot") {
        if (
          context.originToolName !== "ui_action" ||
          !action.agent ||
          action.kg === undefined
        )
          return null
        return (
          <TelegramCard
            agent={action.agent}
            kg={action.kg}
            draft={action.draft}
          />
        )
      }
      return <UIActionCard action={action} />
    },
    (action, context) =>
      action.action.target !== "apps.telegram-bot" ||
      (context.originToolName === "ui_action" &&
        !!action.agent &&
        action.kg !== undefined)
  ),
  defineCardAdapter(
    "present_telegram_bot_setup",
    z.object({
      kind: z.literal("present_telegram_bot_setup"),
      version: z.literal("1"),
      agent: z.string(),
      draft: telegramDraftSchema,
      kg: z.string(),
    }),
    (card) => (
      <TelegramCard agent={card.agent} kg={card.kg} draft={card.draft} />
    ),
    (_, context) => context.originToolName === "present_telegram_bot_setup"
  ),
  // Holds a credential field, so only the discord_bot_setup tool's own
  // result (origin stamped by the server, never by a client) draws it.
  defineCardAdapter(
    "discord_bot_setup",
    DiscordBotSetupCardSchema,
    (card) => <DiscordBotSetupCard author={card.author} />,
    (_, context) => context.originToolName === "discord_bot_setup"
  ),
  // Origin-verified inline setup card for Bittensor Subnet Discord Gateway.
  defineCardAdapter(
    "subnet_discord_setup",
    SubnetDiscordSetupCardSchema,
    (card) => (
      <SubnetDiscordSetupCard netuid={card.netuid} author={card.author} />
    ),
    (_, context) => context.originToolName === SUBNET_DISCORD_SETUP_TOOL
  ),
  // A provider's API key goes in this card's masked field (DITTO-2731), so it
  // is drawn only for present_provider_key_card's own result.
  defineCardAdapter(
    "provider_key_card",
    ProviderKeyCardSchema,
    (card) => <ProviderKeyCard card={card} />,
    (_, context) => context.originToolName === PRESENT_PROVIDER_KEY_CARD_TOOL
  ),
  // A website login's username and password go in this card's fields
  // (FB-128), so it is drawn only for present_login_card's own result.
  defineCardAdapter(
    "login_secret_card",
    LoginSecretCardSchema,
    (card) => <LoginSecretCard card={card} />,
    (_, context) => context.originToolName === PRESENT_LOGIN_CARD_TOOL
  ),
  defineCardAdapter("settings_proposal", SettingsProposalSchema, (proposal) => (
    <SettingsProposalCard proposal={proposal} />
  )),
  defineCardAdapter(
    "workflow_approval_proposal",
    WorkflowApprovalProposalSchema,
    (proposal) => <WorkflowApprovalCard proposal={proposal} />
  ),
  defineCardAdapter(
    "job_approval_proposal",
    JobApprovalProposalSchema,
    (proposal) => <JobApprovalCard proposal={proposal} />
  ),
  // Only execute_agent_job may present the inline GitHub connect/install card
  // so untrusted MCP tools cannot spoof an external GitHub OAuth or app prompt.
  defineCardAdapter(
    "github_access_prompt",
    GitHubAccessPromptSchema,
    (prompt, context) => (
      <GitHubAccessPromptCard prompt={prompt} toolCallId={context.toolCallId} />
    ),
    (_, context) => context.originToolName === "execute_agent_job"
  ),
  defineCardAdapter(
    "automation_proposal",
    AutomationApprovalProposalSchema,
    (proposal, context) => (
      <AutomationApprovalCard
        proposal={proposal}
        idempotencyKey={context.toolCallId}
      />
    )
  ),
  defineCardAdapter(
    "workflow_authoring_started",
    WorkflowAuthoringStartedSchema,
    (receipt) => <WorkflowAuthoringStartedCard receipt={receipt} />
  ),
  defineCardAdapter(
    "workflow_authoring_proposal",
    WorkflowAuthoringProposalSchema,
    ({ proposal }, context) => (
      <RecipeApprovalCard
        proposal={proposal}
        idempotencyKey={context.toolCallId}
      />
    )
  ),
  defineCardAdapter(
    "recipe_proposal",
    RecipeApprovalProposalSchema,
    (proposal, context) => (
      <RecipeApprovalCard
        proposal={proposal}
        idempotencyKey={context.toolCallId}
        operationKey={
          proposal.authoringOperationId
            ? `workflow-authoring:${proposal.authoringOperationId}`
            : undefined
        }
      />
    )
  ),
  defineCardAdapter(
    "feedback_proposal",
    FeedbackApprovalProposalSchema,
    (proposal, context) => (
      <FeedbackApprovalCard
        proposal={proposal}
        idempotencyKey={context.toolCallId}
      />
    )
  ),
  // Only a server-stamped save may offer controls on a person's catalog.
  defineCardAdapter(
    "skill_imported",
    SkillImportSchema,
    (receipt) => <SkillImportCard receipt={receipt} />,
    (_, context) => context.originToolName === "import_skill"
  ),
  // list_workflow_templates: pick a template and set it up in place.
  defineCardAdapter(
    "workflow_template_list",
    WorkflowTemplateListSchema,
    (list, context) => (
      <WorkflowTemplateListCard list={list} toolCallId={context.toolCallId} />
    )
  ),
  defineCardAdapter(
    "recipe_run_proposal",
    RecipeRunProposalSchema,
    (proposal, context) => (
      <RecipeRunProposalCard
        proposal={proposal}
        toolCallId={context.toolCallId}
      />
    )
  ),
  // run_workflow on a guide: a marker that the guide has started.
  defineCardAdapter("workflow_guide", WorkflowGuideSchema, (guide) => (
    <WorkflowGuideCard guide={guide} />
  )),
  // manage_workflow: pause, resume or delete, behind one button.
  defineCardAdapter(
    "workflow_action_proposal",
    WorkflowActionProposalSchema,
    (proposal) => <WorkflowActionProposalCard proposal={proposal} />
  ),
  // show_workflow (or create_workflow for one the user already has): a saved
  // workflow with its live state.
  defineCardAdapter("workflow_card", WorkflowCardSchema, (card, context) => (
    <WorkflowCard card={card} toolCallId={context.toolCallId} />
  )),
  // Same card as recipe_proposal; it switches to a PATCH on Apply when the
  // proposal names a workflow that already exists.
  defineCardAdapter(
    "recipe_update_proposal",
    RecipeApprovalProposalSchema,
    (proposal, context) => (
      <RecipeApprovalCard
        proposal={proposal}
        idempotencyKey={context.toolCallId}
        operationKey={
          proposal.authoringOperationId
            ? `workflow-authoring:${proposal.authoringOperationId}`
            : undefined
        }
      />
    )
  ),
  defineCardAdapter(
    "artifact_delete_proposal",
    ArtifactDeleteProposalSchema,
    (proposal) => <ArtifactDeleteApprovalCard proposal={proposal} />
  ),
  // Code Mode destructive app actions (Composio) wait for explicit approval.
  defineCardAdapter(
    "composio_action_proposal",
    ComposioActionProposalSchema,
    (proposal) => <ComposioActionApprovalCard proposal={proposal} />
  ),
  // show_<kind>: an answer laid out as a card (backend pkg/services/views),
  // drawn through the A2UI catalog by `a2ui/bridge/viewBridge.ts`.
  defineCardAdapter("view", ViewSchema, (view) => <ViewCard view={view} />),
] as const satisfies readonly GenerativeCardAdapter[]

const ADAPTER_BY_KIND = new Map(
  CARD_ADAPTERS.map((adapter) => [adapter.kind, adapter])
)

export const GENERATIVE_CARD_KINDS = Object.freeze(
  CARD_ADAPTERS.map((adapter) => adapter.kind)
)

export type GenerativeCardMatch = {
  kind: string
  record: Record<string, unknown>
}

export type GenerativeCardResult = {
  match: GenerativeCardMatch
  output: unknown
  toolCallId?: string
}

export type GenerativeCardMetadata = {
  eyebrow: string
  title: string
  status: string
  complete: boolean
}

const resolvedStatuses = new Set([
  "applied",
  "approved",
  "cancelled",
  "completed",
  "complete",
  "created",
  "deleted",
  "dismissed",
  "failed",
  "rejected",
  "resolved",
  "success",
  "superseded",
])

const textField = (
  record: Record<string, unknown>,
  ...keys: string[]
): string | undefined => {
  for (const key of keys) {
    const value = record[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return undefined
}

const nestedTextField = (
  record: Record<string, unknown>,
  objectKey: string,
  ...keys: string[]
): string | undefined => {
  const value = record[objectKey]
  if (!value || typeof value !== "object" || Array.isArray(value)) return
  return textField(value as Record<string, unknown>, ...keys)
}

const sentenceCase = (value: string): string => {
  const normalized = value.replaceAll("_", " ").trim()
  return normalized
    ? normalized.charAt(0).toUpperCase() + normalized.slice(1)
    : "Ready"
}

export function generativeCardMetadata(
  match: GenerativeCardMatch
): GenerativeCardMetadata {
  const { kind, record } = match
  const rawStatus = textField(record, "status", "state") ?? "ready"
  const complete = resolvedStatuses.has(rawStatus.toLowerCase())

  switch (kind) {
    case "workflow_authoring_proposal": {
      const parsed = WorkflowAuthoringProposalSchema.safeParse(record)
      return parsed.success
        ? generativeCardMetadata({
            kind: parsed.data.proposal.kind,
            record: parsed.data.proposal,
          })
        : {
            eyebrow: "WORKFLOW",
            title: "Review this workflow",
            status: "Needs you",
            complete: false,
          }
    }
    case "workflow_approval_proposal":
      return {
        eyebrow: "DITTO WORKFLOW",
        title: textField(record, "goal") ?? "Review this workflow",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "job_approval_proposal":
      return {
        eyebrow: "DITTO TASK",
        title: textField(record, "prompt") ?? "Review this task",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "automation_proposal":
      return {
        eyebrow: "AUTOMATION",
        title:
          nestedTextField(record, "spec", "name", "goal") ??
          "Review this automation",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "recipe_proposal":
    case "recipe_update_proposal":
    case "recipe_run_proposal":
    case "workflow_action_proposal":
      return {
        eyebrow: "WORKFLOW",
        title:
          nestedTextField(record, "spec", "name", "description") ??
          textField(record, "recipeName", "name", "title") ??
          "Review this workflow",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    // A started guide is a marker, not a decision.
    case "workflow_guide":
      return {
        eyebrow: "GUIDE",
        title: textField(record, "recipeName") ?? "Guide",
        status: "Started",
        complete: true,
      }
    // An answer laid out as a card: it reports, it never asks for attention.
    case "view":
      return {
        eyebrow: "DITTO",
        title: textField(record, "title") ?? "Answer",
        status: "Shown",
        complete: true,
      }
    case "skill_imported":
      return {
        eyebrow: record.type === "workflow" ? "WORKFLOW" : "SKILL",
        title: textField(record, "name") ?? "Import",
        status: "Saved",
        complete: true,
      }
    // A saved workflow, not a decision: it never asks for attention.
    case "workflow_card":
      return {
        eyebrow: "WORKFLOW",
        title: textField(record, "name") ?? "Workflow",
        status: "Saved",
        complete: true,
      }
    // A browsable list, not a decision: it never asks for attention.
    case "workflow_template_list":
      return {
        eyebrow: "WORKFLOWS",
        title: "Workflow templates",
        status: "Browse",
        complete: true,
      }
    case "composio_action_proposal":
      return {
        eyebrow: "APPS",
        title:
          nestedTextField(record, "spec", "actionName", "appName") ??
          "Review this app action",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "artifact_delete_proposal":
      return {
        eyebrow: "FILES",
        title:
          textField(record, "title", "artifactName", "filename") ??
          "Review file deletion",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "settings_proposal":
      return {
        eyebrow: "SETTINGS",
        title: textField(record, "title", "summary") ?? "Review this change",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "feedback_proposal":
      return {
        eyebrow: "FEEDBACK",
        title:
          nestedTextField(record, "spec", "title", "summary") ??
          textField(record, "title", "summary") ??
          "Review this feedback",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "ui_action":
      return {
        eyebrow: "DITTO",
        title: textField(record, "title") ?? "Continue with Ditto",
        status: "Ready",
        complete: false,
      }
    case "gen_ui":
      if (record.a2ui) {
        const parsed = GenUICardTransportSchema.safeParse(record)
        if (parsed.success) {
          const materialized = parsed.data
          const materializedComplete = resolvedStatuses.has(
            materialized.state.toLowerCase()
          )
          return {
            eyebrow: materialized.eyebrow || "DITTO",
            title: materialized.title,
            status: materializedComplete
              ? sentenceCase(materialized.state)
              : "Needs you",
            complete: materializedComplete,
          }
        }
      }
      return {
        eyebrow: textField(record, "eyebrow") ?? "DITTO",
        title: textField(record, "title") ?? "Needs your attention",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
    case "billing_control":
      return {
        eyebrow: "BILLING",
        title: textField(record, "title", "summary") ?? "Billing",
        status: "Ready",
        complete: true,
      }
    default:
      return {
        eyebrow: "DITTO",
        title: textField(record, "title", "summary") ?? "Needs your attention",
        status: complete ? sentenceCase(rawStatus) : "Needs you",
        complete,
      }
  }
}

export function matchGenerativeCard(
  value: unknown
): GenerativeCardMatch | null {
  const record = findStructuredOutputRecord(value, (candidate) => {
    const kind = candidate.kind
    return typeof kind === "string" && ADAPTER_BY_KIND.has(kind)
  })
  if (!record || typeof record.kind !== "string") return null
  return { kind: record.kind, record }
}

export function isGenerativeCardOutput(value: unknown): boolean {
  return matchGenerativeCard(value) !== null
}

/**
 * Find the newest complete generative result across chronological message-part
 * groups. Search cards use the full output for rendering; metadata alone would
 * reduce a real A2UI response to a static title and discard its controls.
 */
export function latestGenerativeCardResult(
  groups: readonly (readonly ContentV2[])[]
): GenerativeCardResult | null {
  let latest: GenerativeCardResult | null = null
  for (const parts of groups) {
    for (const part of parts) {
      if (part.type !== "tool_result") continue
      const output = part.toolCallResponse?.output
      const match = matchGenerativeCard(output)
      if (!match) continue
      latest = {
        match,
        output,
        ...(part.toolCallResponse?.id
          ? { toolCallId: part.toolCallResponse.id }
          : {}),
      }
    }
  }
  return latest
}

/**
 * Whether a card is represented in chat by a compact Cards receipt rather than
 * its full inline body. Legacy approval/UI cards resolve themselves and stay
 * inline. Every valid `gen_ui` card becomes a receipt.
 *
 * This is the *chat presentation* question. Owning a slot in the attention
 * deck is stricter — see `canOwnAttentionDeckSlot`.
 *
 * `gen_ui` used to require `placement === "attention"`, an unresolved state,
 * and at least one action to earn a receipt. Missing any one of those dropped
 * the card through to `adapter.render`, which painted a full GenUICard inside
 * the chat bubble — and inline, GenUICard hides its action footer for resolved
 * states. A model emitting `placement:"inline"` or `state:"complete"` therefore
 * produced a card in a bubble with no controls at all. Cards belong to the
 * Cards surface; chat gets a receipt pointing at it.
 */
/**
 * How much room a card needs, from its transport shape.
 * - "inline": small enough to live fully interactive inside the chat bubble.
 * - "long": minimized in chat (summary + Open), regular modal when opened.
 * - "huge": minimized in chat, with the roomiest chat-local modal when opened.
 */
export type GenUICardSize = "inline" | "long" | "huge"

export function genUICardSize(
  record: unknown,
  placement: "chat" | "deck" = "chat"
): GenUICardSize {
  const parsed = GenUICardTransportSchema.safeParse(record)
  if (!parsed.success) return "inline"
  const card = parsed.data
  // Chat renders one question at a time, even for long questionnaires.
  if (
    placement === "chat" &&
    card.inputs.length > 1 &&
    !card.billingControl &&
    !card.settingControl
  )
    return "inline"
  const items = card.sections.reduce(
    (count, section) => count + ("items" in section ? section.items.length : 0),
    0
  )
  const inputs = card.inputs.length
  if (card.sections.length >= 4 || items >= 12 || inputs >= 4) return "huge"
  if (
    card.sections.length >= 3 ||
    items >= 6 ||
    inputs >= 2 ||
    card.summary.length > 220
  ) {
    return "long"
  }
  return "inline"
}

export function shouldQueueGenerativeCard(match: GenerativeCardMatch): boolean {
  return genUIBelongsInDrawer(match)
}

/**
 * The single predicate behind both chat presentation and deck ownership.
 *
 * Keeping them in lockstep is the invariant that matters: a receipt whose card
 * the deck refuses is a dead end, and a card the deck holds but chat renders in
 * full is shown twice. The two used to be computed from different rules and
 * could disagree, which is how both failure modes reached users.
 *
 * "Live decision" means: parseable `gen_ui`, at least one action, and not yet
 * resolved. Cards that fail this have nothing to act on, so they render inline
 * — GenUICard hides its footer for resolved states, and an actionless card has
 * no footer to hide, so neither case strands controls inside a bubble.
 */
function genUIBelongsInDrawer(match: GenerativeCardMatch): boolean {
  if (match.kind !== "gen_ui") return false
  // Every card the runtime can parse belongs in the drawer, including resolved
  // and actionless ones. Cards accumulate there and leave only when the user
  // dismisses them, so "nothing left to do" is not a reason to withhold one —
  // the drawer is where the user goes to find cards, and a card that silently
  // never arrived is indistinguishable from one that was never generated.
  //
  // Safe precisely because chat presentation and deck ownership are the same
  // predicate: widening this cannot produce a receipt the drawer refuses.
  return GenUICardTransportSchema.safeParse(match.record).success
}

/**
 * Whether a card may occupy a slot in the attention deck — a durable queue with
 * a badge, not a second renderer for everything seen in chat.
 *
 * Stricter than `shouldQueueGenerativeCard` on two counts, each of which
 * produced a badge the user could not clear:
 *
 * - Only `gen_ui` forwards `onResponseSubmitted`. The legacy approval cards
 *   (workflow, job, settings, automation, recipe, feedback, delete) handle
 *   completion internally, so a queued one never calls `controls.resolve()`
 *   and sits in the deck with a live count until dismissed by hand.
 * - The payload must satisfy its adapter, not merely carry a known `kind`.
 *   `renderGenerativeCard` returns null for anything the adapter rejects, so
 *   an older or malformed result would hold an empty card behind that badge.
 */
export function canOwnAttentionDeckSlot(match: GenerativeCardMatch): boolean {
  if (match.kind !== "gen_ui") return false
  if (!ADAPTER_BY_KIND.get(match.kind)?.isValid(match.record)) return false
  // Same predicate as chat presentation, by construction — see
  // genUIBelongsInDrawer. The extra condition here is adapter validity: the
  // deck must not hold a card `renderGenerativeCard` would return null for.
  return genUIBelongsInDrawer(match)
}

export function renderGenerativeCard(
  value: unknown,
  context: GenerativeCardContext = {}
): JSX.Element | null {
  const match = matchGenerativeCard(value)
  if (!match) return null
  if (
    match.kind === "present_telegram_bot_setup" &&
    context.originToolName !== match.kind
  )
    return null
  if (
    match.kind === "billing_control" &&
    context.originToolName !== "manage_billing"
  )
    return null
  if (
    match.kind === "discord_bot_setup" &&
    context.originToolName !== "discord_bot_setup"
  )
    return null
  if (
    match.kind === "subnet_discord_setup" &&
    context.originToolName !== SUBNET_DISCORD_SETUP_TOOL
  )
    return null
  if (
    match.kind === "provider_key_card" &&
    context.originToolName !== PRESENT_PROVIDER_KEY_CARD_TOOL
  )
    return null
  if (
    match.kind === "login_secret_card" &&
    context.originToolName !== PRESENT_LOGIN_CARD_TOOL
  )
    return null
  const adapter = ADAPTER_BY_KIND.get(match.kind)
  if (!adapter?.isValid(match.record)) return null
  if (
    context.placement === "chat" &&
    context.attentionDeckEnabled === true &&
    shouldQueueGenerativeCard(match)
  ) {
    const metadata = generativeCardMetadata(match)
    const parsedReceipt = GenUICardTransportSchema.safeParse(match.record)
    const uiId = parsedReceipt.success ? parsedReceipt.data.uiId : ""
    const size = genUICardSize(match.record)
    const needsDecision =
      !metadata.complete &&
      parsedReceipt.success &&
      parsedReceipt.data.actions.length > 0

    // Small cards live fully interactive inside the bubble — the user sees
    // the card and their prior answer in the transcript itself. Bigger cards
    // minimize to a summary that opens the modal (huge ones take the whole
    // page there). See the Aug 28 redesign.
    if (size === "inline") {
      return (
        <div class="gen-ui-inline">{adapter.render(match.record, context)}</div>
      )
    }

    const counts: string[] = []
    if (parsedReceipt.success) {
      const sections = parsedReceipt.data.sections.length
      const inputs = parsedReceipt.data.inputs.length
      counts.push(`${sections} ${sections === 1 ? "section" : "sections"}`)
      if (inputs > 0) {
        counts.push(`${inputs} ${inputs === 1 ? "question" : "questions"}`)
      }
    }
    const answer = () => (uiId ? genUIAnswerFor(uiId) : undefined)
    return (
      <button
        type="button"
        class="gen-ui-minimized"
        data-generative-card-kind={match.kind}
        data-state={
          metadata.complete
            ? "complete"
            : needsDecision
              ? "attention"
              : "working"
        }
        onClick={() => reviveGenUICard(uiId)}
        aria-label={`Open card: ${metadata.title}`}
      >
        <span class="gen-ui-minimized-head">
          <strong>{metadata.title}</strong>
          {/* metadata.status is itself "Needs you" for anything incomplete,
              so an actionless card takes its label from the card state. */}
          <span class="gen-ui-minimized-status">
            {needsDecision
              ? "Needs you"
              : metadata.complete
                ? metadata.status
                : parsedReceipt.success
                  ? sentenceCase(parsedReceipt.data.state)
                  : metadata.status}
          </span>
        </span>
        <Show when={parsedReceipt.success && parsedReceipt.data.summary}>
          <span class="gen-ui-minimized-summary">
            {parsedReceipt.success ? parsedReceipt.data.summary : ""}
          </span>
        </Show>
        <span class="gen-ui-minimized-meta">
          <Show when={answer()} fallback={<span>{counts.join(" · ")}</span>}>
            {(prior) => (
              <span class="gen-ui-minimized-answer">
                <Show
                  when={isGenUISkip(prior())}
                  fallback={
                    <>You answered{prior().label ? `: ${prior().label}` : ""}</>
                  }
                >
                  <T>You skipped this</T>
                </Show>
              </span>
            )}
          </Show>
          <span class="gen-ui-minimized-open">
            Open <ChevronRight aria-hidden="true" />
          </span>
        </span>
      </button>
    )
  }
  return adapter.render(match.record, context)
}

// Kept here as the canonical parser export for non-card tool result helpers.
export { parseStructuredRecord }

const TelegramPanel = lazy(() => import("../modals/Settings/TelegramPanel"))

function TelegramCard(card: {
  agent: string
  kg: string
  draft?: import("../modals/Settings/TelegramCreate").TelegramDraft
}) {
  return (
    <section data-chat-inline-card class="rounded-3xl border bg-card p-4">
      <h3 class="mb-2 font-semibold">
        <T>Telegram bot setup</T>
      </h3>
      <Loading fallback={<T>Loading…</T>}>
        <TelegramPanel agent={card.agent} kg={card.kg} draft={card.draft} />
      </Loading>
    </section>
  )
}
