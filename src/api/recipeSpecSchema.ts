import { z } from "zod"
import {
  EDGE_KINDS,
  InputParamSchema,
  NODE_KINDS,
  NodeControlSchema,
  StepConditionSchema,
  WorkflowOutputRoutingSchema,
  WorkflowOwnerSchema,
} from "@/api/recipes"

/**
 * RecipeApprovalProposalSchema mirrors the backend recipeProposal emitted by the
 * in-chat create_recipe tool (pkg/api/v2/chatv2-recipe-tool.go). The tool only
 * PROPOSES; this card creates the recipe when the user clicks Apply
 * (POST .../recipes).
 */
const RecipeStepSpecSchema = z.object({
  name: z.string(),
  // Every node kind the graph engine executes, not just the two linear ones —
  // a proposal may be a graph with router/fanout/subrecipe control nodes.
  kind: z.enum(NODE_KINDS),
  // key correlates edges to steps before persisted ids exist.
  key: z.string().optional(),
  goal: z.string().optional(),
  script: z.string().optional(),
  model: z.string().optional(),
  allowedTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  autoApproveTools: z
    .array(z.string())
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  inputMapping: z.unknown().optional(),
  outputKey: z.string().optional(),
  outputSchema: z.unknown().optional(),
  // A card's step is as its author wrote it: a step that finishes with
  // suggested next steps says so here and carries no outputSchema. Zod strips
  // unknown keys, so without this Apply would create it without them.
  suggestNextSteps: z.boolean().optional().catch(undefined),
  // control is kind-specific config for control nodes (fanout/subrecipe).
  control: NodeControlSchema.nullish().transform((v) => v ?? null),
  condition: StepConditionSchema.nullish().transform((v) => v ?? null),
  onError: z.enum(["stop", "continue"]).optional(),
})

// One typed control-flow edge. from/to reference step keys.
const RecipeEdgeSpecSchema = z.object({
  from: z.string(),
  to: z.string(),
  kind: z.enum(EDGE_KINDS).default("seq"),
  guard: StepConditionSchema.nullish().transform((v) => v ?? null),
  ordinal: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
  maxIterations: z
    .number()
    .nullish()
    .transform((v) => v ?? 0),
})

const RecipeSourceSchema = z.object({
  sessionId: z.string().default(""),
  pairIds: z
    .array(z.string())
    .nullish()
    .transform((v) => v ?? []),
})

export const RecipeWriteSpecSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  // Saves the workflow as a guide (one AI step, run as a conversation).
  runsInChat: z.boolean().optional(),
  enabled: z.boolean().nullable().optional(),
  steps: z
    .array(RecipeStepSpecSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
  // Edges make the proposal graph-shaped; absent/empty = a linear chain. These
  // MUST survive parsing — dropping them would silently flatten a branchy
  // workflow into a straight line on Apply.
  edges: z
    .array(RecipeEdgeSpecSchema)
    .nullish()
    .transform((v) => v ?? []),
  inputSchema: z
    .array(InputParamSchema)
    .nullish()
    .transform((v) => v ?? []),
  ownerAgentId: z.string().nullish().catch(undefined),
  owner: WorkflowOwnerSchema.nullish().catch(undefined),
  outputRouting: WorkflowOutputRoutingSchema.nullish().catch(undefined),
  source: RecipeSourceSchema.nullish().catch(undefined),
})
