import type { JSX } from "solid-js"
import type { ZodType } from "zod"
import V2OnboardingDeck from "@/components/v2/V2OnboardingDeck"
import { V2OnboardingSetupSchema } from "@/components/v2/v2OnboardingState"
import { UIActionSchema } from "@/lib/uiAction"
import {
  findStructuredOutputRecord,
  parseStructuredRecord,
} from "@/lib/structuredToolOutput"
import {
  AutomationApprovalCard,
  AutomationApprovalProposalSchema,
} from "./AutomationApprovalCard"
import {
  FeedbackApprovalCard,
  FeedbackApprovalProposalSchema,
} from "./FeedbackApprovalCard"
import { JobApprovalCard, JobApprovalProposalSchema } from "./JobApprovalCard"
import {
  RecipeApprovalCard,
  RecipeApprovalProposalSchema,
} from "./RecipeApprovalCard"
import {
  RecipeRunProposalCard,
  RecipeRunProposalSchema,
} from "./RecipeRunProposalCard"
import {
  SettingsProposalCard,
  SettingsProposalSchema,
} from "./SettingsProposalCard"
import {
  ArtifactDeleteApprovalCard,
  ArtifactDeleteProposalSchema,
} from "./ArtifactDeleteApprovalCard"
import { UIActionCard } from "./UIActionCard"
import { CapabilityWalkthroughSchema, WalkthroughCard } from "./WalkthroughCard"
import {
  WorkflowApprovalCard,
  WorkflowApprovalProposalSchema,
} from "./WorkflowApprovalCard"

export type GenerativeCardContext = {
  toolCallId?: string
}

type GenerativeCardAdapter = {
  kind: string
  render: (value: unknown, context: GenerativeCardContext) => JSX.Element | null
}

function defineCardAdapter<T>(
  kind: string,
  schema: ZodType<T>,
  render: (value: T, context: GenerativeCardContext) => JSX.Element
): GenerativeCardAdapter {
  return {
    kind,
    render: (value, context) => {
      const parsed = schema.safeParse(value)
      return parsed.success ? (
        <div
          class="generative-card-runtime"
          data-chat-card="generated"
          data-generative-card-kind={kind}
        >
          {render(parsed.data, context)}
        </div>
      ) : null
    },
  }
}

/**
 * The single registry for generative cards rendered inside conversation tool
 * results. Each domain owns its schema and implementation; this runtime owns
 * only transport normalization, kind selection, and stable render context.
 */
const CARD_ADAPTERS = [
  defineCardAdapter("onboarding_setup", V2OnboardingSetupSchema, (setup) => (
    <V2OnboardingDeck setup={setup} />
  )),
  defineCardAdapter("ui_action", UIActionSchema, (action) => (
    <UIActionCard action={action} />
  )),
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
    "recipe_proposal",
    RecipeApprovalProposalSchema,
    (proposal, context) => (
      <RecipeApprovalCard
        proposal={proposal}
        idempotencyKey={context.toolCallId}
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
  defineCardAdapter(
    "recipe_run_proposal",
    RecipeRunProposalSchema,
    (proposal) => <RecipeRunProposalCard proposal={proposal} />
  ),
  // Same card as recipe_proposal; it switches to a PATCH on Apply when the
  // proposal names a workflow that already exists.
  defineCardAdapter(
    "recipe_update_proposal",
    RecipeApprovalProposalSchema,
    (proposal, context) => (
      <RecipeApprovalCard
        proposal={proposal}
        idempotencyKey={context.toolCallId}
      />
    )
  ),
  defineCardAdapter(
    "artifact_delete_proposal",
    ArtifactDeleteProposalSchema,
    (proposal) => <ArtifactDeleteApprovalCard proposal={proposal} />
  ),
  defineCardAdapter(
    "capability_walkthrough",
    CapabilityWalkthroughSchema,
    (walkthrough) => <WalkthroughCard walkthrough={walkthrough} />
  ),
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

export function renderGenerativeCard(
  value: unknown,
  context: GenerativeCardContext = {}
): JSX.Element | null {
  const match = matchGenerativeCard(value)
  if (!match) return null
  return ADAPTER_BY_KIND.get(match.kind)?.render(match.record, context) ?? null
}

// Kept here as the canonical parser export for non-card tool result helpers.
export { parseStructuredRecord }
