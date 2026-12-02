import { Check, Loader2, Trash2, X } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { z } from "zod"
import { Button } from "@/components/ui/button"
import {
  useAgentArtifactExists,
  useDeleteAgentArtifact,
} from "@/hooks/useAgentArtifacts"
import { msg, T, useT } from "@/i18n"
import { useCardOutcome } from "./cardOutcome"
import { ProposalStandingApprovalBar } from "./StandingApprovalBar"
import {
  createApprovalCollapse,
  DecidedApprovalShell,
} from "./CollapsibleApprovalCard"

/**
 * ArtifactDeleteProposalSchema mirrors the backend artifactDeleteProposal
 * emitted by the in-chat `artifacts` tool for operation=delete
 * (pkg/api/v2/chatv2-artifacts-delete.go). The tool only RESOLVES the artifact;
 * this card removes it when the user clicks Delete
 * (DELETE /api/v5/agents/{agentId}/artifacts/{artifactId}). That is the
 * user-approval gate: nothing is removed without that click.
 */
export const ArtifactDeleteSpecSchema = z.object({
  agentId: z.string(),
  artifactId: z.string(),
  // The backend always emits kg (""=the user's main workspace), but tolerate
  // its absence so an older backend still renders a working card.
  kg: z.string().nullable().optional(),
  path: z.string(),
  title: z.string().optional(),
  fileType: z.string().optional(),
  artifactType: z.string().optional(),
  sourceToolCallId: z.string().optional(),
  revision: z.number().nullable().optional(),
  sizeBytes: z.number().nullable().optional(),
})

export const ArtifactDeleteProposalSchema = z.object({
  kind: z.literal("artifact_delete_proposal"),
  status: z.string(),
  message: z.string().default(""),
  spec: ArtifactDeleteSpecSchema,
})

export type ArtifactDeleteProposal = z.infer<
  typeof ArtifactDeleteProposalSchema
>

export function parseArtifactDeleteProposal(
  value: unknown
): ArtifactDeleteProposal | null {
  const result = ArtifactDeleteProposalSchema.safeParse(value)
  return result.success ? result.data : null
}

const formatSize = (bytes: number) => {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

export const ArtifactDeleteApprovalCard: Component<{
  proposal: ArtifactDeleteProposal
}> = (props) => {
  const t = useT()
  const mutation = useDeleteAgentArtifact()
  // Optimistic override for the in-flight click / dismiss; null = derive from
  // the self-heal query.
  const [override, setOverride] = createSignal<
    "deleting" | "deleted" | "cancelled" | "error" | null
  >(null)
  const [errorMsg, setErrorMsg] = createSignal("")
  // The agent may be waiting on this card; the decision resumes it (DITTO-2468).
  const reportOutcome = useCardOutcome()

  const spec = () => props.proposal.spec
  const scopedKg = () => spec().kg ?? undefined

  // Self-heal: if this card would show pending but the artifact is already
  // gone (e.g. Delete clicked before a chat reload, or removed from the Files
  // UI), the probe returns false and we render terminal instead of a Delete
  // button that would 404. Gated so the fetch fires only when actually needed.
  const healEnabled = () => override() === null
  const healed = useAgentArtifactExists(
    () => spec().agentId,
    () => spec().artifactId,
    healEnabled,
    scopedKg
  )

  const state = createMemo<
    "pending" | "deleting" | "deleted" | "cancelled" | "error"
  >(() => {
    const o = override()
    if (o) return o
    // A probe failure (offline, 5xx) leaves the card pending rather than
    // claiming the artifact is gone.
    if (healed.isSuccess && healed.data === false) return "deleted"
    return "pending"
  })

  const onDelete = async () => {
    setOverride("deleting")
    try {
      await mutation.mutate({
        agentId: spec().agentId,
        artifactId: spec().artifactId,
        kg: scopedKg(),
      })
      setOverride("deleted")
      reportOutcome("approved", spec().title || spec().path)
    } catch (e) {
      setOverride("error")
      setErrorMsg(
        e instanceof Error ? e.message : t(msg("Failed to delete artifact"))
      )
    }
  }

  const canCollapse = createMemo(
    () => state() === "deleted" || state() === "cancelled"
  )
  const collapse = createApprovalCollapse(
    canCollapse,
    () => `${spec().agentId}:${spec().artifactId}`
  )

  const decidedView = () => (
    <DecidedApprovalShell
      expanded={collapse.expanded}
      onToggle={collapse.toggle}
      icon={
        <Show
          when={state() === "deleted"}
          fallback={
            <X size={16} class="text-muted-foreground" aria-hidden="true" />
          }
        >
          <Check size={16} class="text-muted-foreground" aria-hidden="true" />
        </Show>
      }
      title={spec().title || spec().path}
      footer={
        <ProposalStandingApprovalBar
          eligible={() => state() === "deleted"}
          kind="artifact_delete_proposal"
          kgId={scopedKg}
          targetKind="agent"
          targetValue={() => spec().agentId}
          targetLabel={() => spec().agentId}
          actionLabel={() => t(msg("Delete workspace files"))}
          appName="Files"
          destructive
        />
      }
      outcome={
        <Show
          when={state() === "deleted"}
          fallback={<T>Dismissed — nothing was deleted</T>}
        >
          <T>Deleted from your workspace</T>
        </Show>
      }
    >
      <p class="font-mono text-sm text-muted-foreground wrap-break-word">
        {spec().path}
      </p>
      <dl class="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
        <Show when={spec().fileType}>
          <div class="flex gap-1">
            <dt>
              <T>Type:</T>
            </dt>
            <dd class="uppercase">{spec().fileType}</dd>
          </div>
        </Show>
        <Show when={spec().revision}>
          <div class="flex gap-1">
            <dt>
              <T>Revision:</T>
            </dt>
            <dd>{spec().revision}</dd>
          </div>
        </Show>
        <Show when={spec().sizeBytes}>
          <div class="flex gap-1">
            <dt>
              <T>Size:</T>
            </dt>
            <dd>{formatSize(spec().sizeBytes ?? 0)}</dd>
          </div>
        </Show>
      </dl>
    </DecidedApprovalShell>
  )

  return (
    <Show when={!collapse.collapsible()} fallback={decidedView()}>
      <div class="my-2 rounded-lg border border-border bg-card p-4">
        <div class="flex items-start gap-3">
          <Trash2 size={18} class="mt-0.5 text-muted-foreground" />
          <div class="min-w-0 flex-1">
            <p class="text-xs text-muted-foreground">
              <T>Delete artifact</T>
            </p>
            <h3 class="font-medium wrap-break-word">
              {spec().title || spec().path}
            </h3>
            <p class="mt-1 font-mono text-sm text-muted-foreground wrap-break-word">
              {spec().path}
            </p>

            <dl class="mt-2 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted-foreground">
              <Show when={spec().fileType}>
                <div class="flex gap-1">
                  <dt>
                    <T>Type:</T>
                  </dt>
                  <dd class="uppercase">{spec().fileType}</dd>
                </div>
              </Show>
              <Show when={spec().revision}>
                <div class="flex gap-1">
                  <dt>
                    <T>Revision:</T>
                  </dt>
                  <dd>{spec().revision}</dd>
                </div>
              </Show>
              <Show when={spec().sizeBytes}>
                <div class="flex gap-1">
                  <dt>
                    <T>Size:</T>
                  </dt>
                  <dd>{formatSize(spec().sizeBytes ?? 0)}</dd>
                </div>
              </Show>
            </dl>

            <p class="mt-2 text-xs text-muted-foreground">
              <T>
                Only tapping Delete removes this artifact from your workspace.
              </T>
            </p>

            <Show when={state() === "error"}>
              <p class="mt-2 text-xs text-destructive" role="alert">
                {errorMsg()}
              </p>
            </Show>

            <div class="mt-3 flex gap-2" aria-live="polite">
              <Show
                when={state() !== "deleted" && state() !== "cancelled"}
                fallback={
                  <span class="flex items-center gap-1 text-sm text-muted-foreground">
                    <Check size={14} />
                    {state() === "deleted" ? (
                      <T>Deleted from your workspace</T>
                    ) : (
                      <T>Dismissed — nothing was deleted</T>
                    )}
                  </span>
                }
              >
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={onDelete}
                  disabled={state() === "deleting"}
                >
                  <Show
                    when={state() === "deleting"}
                    fallback={
                      <>
                        <Trash2 size={14} /> <T>Delete</T>
                      </>
                    }
                  >
                    <Loader2 size={14} class="animate-spin" /> <T>Deleting…</T>
                  </Show>
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setOverride("cancelled")
                    reportOutcome("dismissed", spec().title || spec().path)
                  }}
                  disabled={state() === "deleting"}
                >
                  <X size={14} /> <T>Keep</T>
                </Button>
              </Show>
            </div>
          </div>
        </div>
      </div>
    </Show>
  )
}
