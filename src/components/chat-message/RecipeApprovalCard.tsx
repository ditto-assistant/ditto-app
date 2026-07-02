import {
  AlertTriangle,
  Check,
  Loader2,
  Pencil,
  Workflow,
  X,
} from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { z } from "zod"
import type { RecipeWriteSpec } from "@/api/recipes"
import { Button } from "@/components/ui/button"
import { RecipeForm } from "@/components/recipes/RecipeForm"
import { useCreateRecipe, useRecipeByKey } from "@/hooks/useRecipes"

/**
 * RecipeApprovalProposalSchema mirrors the backend recipeProposal emitted by the
 * in-chat create_recipe tool (pkg/api/v2/chatv2-recipe-tool.go). The tool only
 * PROPOSES; this card creates the recipe when the user clicks Apply
 * (POST .../recipes).
 */
const RecipeStepSpecSchema = z.object({
  name: z.string(),
  kind: z.enum(["agentic", "script"]),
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
  onError: z.enum(["stop", "continue"]).optional(),
})

export const RecipeWriteSpecSchema = z.object({
  name: z.string(),
  description: z.string().optional(),
  enabled: z.boolean().nullable().optional(),
  steps: z
    .array(RecipeStepSpecSchema)
    .nullable()
    .optional()
    .transform((v) => v ?? []),
})

export const RecipeApprovalProposalSchema = z.object({
  kind: z.literal("recipe_proposal"),
  status: z.string(),
  spec: RecipeWriteSpecSchema,
  stepSummary: z.array(z.string()).nullable().optional(),
  implications: z.array(z.string()).nullable().optional(),
})

export type RecipeApprovalProposal = z.infer<
  typeof RecipeApprovalProposalSchema
>

export function parseRecipeApprovalProposal(
  value: unknown
): RecipeApprovalProposal | null {
  const result = RecipeApprovalProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

// Backend proposals are emitted with status "awaiting_confirmation". A persisted
// applied/committed status means the user already created this recipe, so on a
// chat reload the card should render terminal instead of a fresh Apply button.
const APPLIED_PROPOSAL_STATUSES = new Set([
  "applied",
  "committed",
  "created",
  "confirmed",
])

export const RecipeApprovalCard: Component<{
  proposal: RecipeApprovalProposal
  // Stable tool-call id; stamped on Apply so a repeat create is a server-side
  // no-op, and used to self-heal the card to its terminal state on reload.
  idempotencyKey?: string
}> = (props) => {
  const mutation = useCreateRecipe()
  // The proposal seed is inert on reload (the backend never persists an applied
  // status), so treat it as one input and derive the real state below.
  const seededApplied = () =>
    APPLIED_PROPOSAL_STATUSES.has(props.proposal.status)
  // Optimistic override for the in-flight click / dismiss; null = derive from
  // seed + self-heal query.
  const [override, setOverride] = createSignal<
    "applying" | "applied" | "cancelled" | "error" | null
  >(null)
  const [editing, setEditing] = createSignal(false)
  const [errorMsg, setErrorMsg] = createSignal("")

  // Self-heal: if this card would show pending but the recipe was already
  // created under this key (e.g. Apply clicked before a chat reload), the
  // by-key lookup returns it and we render terminal instead of a fresh Apply
  // button. Gated so the fetch fires only when actually needed.
  const healEnabled = () =>
    !!props.idempotencyKey && !seededApplied() && override() === null
  const healed = useRecipeByKey(() => props.idempotencyKey, healEnabled)

  const state = createMemo<
    "pending" | "applying" | "applied" | "cancelled" | "error"
  >(() => {
    const o = override()
    if (o) return o
    if (seededApplied()) return "applied"
    if (!healed.isPending && healed.data) return "applied"
    return "pending"
  })
  const setState = setOverride

  const spec = () => props.proposal.spec
  const steps = createMemo(() => spec().steps ?? [])
  const summary = createMemo(() => props.proposal.stepSummary ?? [])
  const implications = createMemo(() => props.proposal.implications ?? [])

  const onApply = async () => {
    setState("applying")
    try {
      const key = props.idempotencyKey
      const body = spec() as RecipeWriteSpec
      await mutation.mutateAsync(key ? { ...body, idempotencyKey: key } : body)
      setState("applied")
    } catch (e) {
      setState("error")
      setErrorMsg(e instanceof Error ? e.message : "Failed to create recipe")
    }
  }

  return (
    <Show
      when={!editing()}
      fallback={
        <div class="my-2 rounded-lg border border-border bg-card p-4">
          <RecipeForm
            initialSpec={spec() as RecipeWriteSpec}
            autosave={false}
            onCreated={() => setState("applied")}
            onDone={() => setEditing(false)}
          />
        </div>
      }
    >
      <div class="my-2 rounded-lg border border-border bg-card p-4">
        <div class="flex items-start gap-3">
          <Workflow size={18} class="mt-0.5 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <h3 class="font-medium">{spec().name}</h3>
            <Show when={spec().description}>
              <p class="text-sm text-muted-foreground">{spec().description}</p>
            </Show>
            <p class="mt-1 text-xs text-muted-foreground">
              {steps().length} step{steps().length === 1 ? "" : "s"}
            </p>

            {/* Ordered step outline. Prefer the backend's summary lines; fall
                back to the spec steps if absent. */}
            <ol class="mt-2 flex flex-col gap-1.5">
              <Show
                when={summary().length > 0}
                fallback={
                  <For each={steps()}>
                    {(s, i) => (
                      <li class="flex items-start gap-2 text-sm">
                        <span class="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-muted-foreground">
                          {i() + 1}
                        </span>
                        <div class="min-w-0">
                          <span class="font-medium">{s.name}</span>{" "}
                          <span class="text-xs uppercase text-primary">
                            {s.kind}
                          </span>
                          <p class="line-clamp-2 text-xs text-muted-foreground">
                            {s.kind === "agentic" ? s.goal : s.script}
                          </p>
                        </div>
                      </li>
                    )}
                  </For>
                }
              >
                <For each={summary()}>
                  {(line) => (
                    <li class="text-sm text-muted-foreground">{line}</li>
                  )}
                </For>
              </Show>
            </ol>

            <Show when={implications().length > 0}>
              <div class="mt-3 rounded-md border border-amber-500/40 bg-amber-500/10 p-2.5">
                <div class="flex items-center gap-1.5 text-sm font-medium text-amber-600 dark:text-amber-400">
                  <AlertTriangle size={14} />
                  Runs destructive actions automatically
                </div>
                <ul class="mt-1 space-y-0.5 text-xs text-amber-700 dark:text-amber-300">
                  <For each={implications()}>{(line) => <li>{line}</li>}</For>
                </ul>
              </div>
            </Show>

            <Show when={state() === "error"}>
              <p class="mt-2 text-xs text-destructive" role="alert">
                {errorMsg()}
              </p>
            </Show>

            <div class="mt-3 flex gap-2" aria-live="polite">
              <Show
                when={state() !== "applied" && state() !== "cancelled"}
                fallback={
                  <span class="flex items-center gap-1 text-sm text-muted-foreground">
                    <Check size={14} />
                    {state() === "applied" ? "Recipe created" : "Dismissed"}
                  </span>
                }
              >
                <Button
                  size="sm"
                  onClick={onApply}
                  disabled={state() === "applying"}
                >
                  <Show
                    when={state() === "applying"}
                    fallback={<>Create recipe</>}
                  >
                    <Loader2 size={14} class="animate-spin" /> Creating…
                  </Show>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEditing(true)}
                  disabled={state() === "applying"}
                >
                  <Pencil size={14} /> Edit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setState("cancelled")}
                  disabled={state() === "applying"}
                >
                  <X size={14} /> Dismiss
                </Button>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}
