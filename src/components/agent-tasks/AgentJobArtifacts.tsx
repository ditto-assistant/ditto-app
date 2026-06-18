import {
  Ban,
  FileText,
  FileWarning,
  Github,
  Image as ImageIcon,
  Music,
  Package,
} from "lucide-solid"
import { createMemo, For, type JSX, Show } from "solid-js"
import type { AgentArtifact } from "@/api/agentArtifacts"
import type { AgentJobArtifactManifestEntry } from "@/api/agentJobs"
import { useAgentJobArtifacts } from "@/hooks/useAgentJobs"
import { useArtifactViewer } from "@/hooks/useArtifactViewer"
import { CollapsibleSection } from "./CollapsibleSection"

interface AgentJobArtifactsProps {
  jobId: string
  /** Defer the fetch until true (e.g. the job has reached a terminal state). */
  enabled?: () => boolean
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return ""
  if (bytes < 1024) return `${bytes} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb < 10 ? 1 : 0)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(mb < 10 ? 1 : 0)} MB`
}

function artifactIcon(fileType: string): JSX.Element {
  const ft = fileType.toLowerCase()
  if (["png", "jpeg", "jpg", "webp", "gif"].includes(ft))
    return <ImageIcon class="h-3.5 w-3.5" />
  if (
    ["wav", "mp3", "mpeg", "mp4", "m4a", "flac", "ogg", "aac", "webm"].includes(
      ft
    )
  )
    return <Music class="h-3.5 w-3.5" />
  if (ft === "pdf") return <FileText class="h-3.5 w-3.5" />
  return <FileText class="h-3.5 w-3.5" />
}

// Friendly text + styling for non-persisted manifest dispositions.
const DISPOSITION_LABELS: Record<string, string> = {
  skipped_too_big: "Too large to save",
  skipped_binary: "Unsupported binary",
  skipped_empty: "Empty",
  skipped_read_error: "Couldn't read",
  repo_placeholder: "Linked to GitHub",
  failed: "Failed to save",
}

function dispositionLabel(d: string): string {
  return DISPOSITION_LABELS[d] ?? d
}

function dispositionIcon(d: string): JSX.Element {
  if (d === "repo_placeholder") return <Github class="h-3.5 w-3.5" />
  if (d === "failed") return <FileWarning class="h-3.5 w-3.5" />
  return <Ban class="h-3.5 w-3.5" />
}

/**
 * Per-run artifact panel: lists the files a DittoCode run persisted (click to
 * open in the artifact viewer) plus a manifest of files that were NOT saved,
 * each with a reason — so a run's full output is always accountable.
 */
export function AgentJobArtifacts(props: AgentJobArtifactsProps) {
  const query = useAgentJobArtifacts(() => props.jobId, props.enabled)
  const { viewArtifact } = useArtifactViewer()

  const artifacts = createMemo<AgentArtifact[]>(
    () => query.data?.artifacts ?? []
  )
  // Only show manifest rows that AREN'T already represented by a persisted
  // artifact above — the "what didn't make it" list.
  const skipped = createMemo<AgentJobArtifactManifestEntry[]>(() =>
    (query.data?.manifest ?? []).filter((m) => m.disposition !== "persisted")
  )

  // Total persisted count vs. what this page returned — the server caps the
  // page, so surface the gap rather than silently showing a partial list as
  // if it were the run's complete output.
  const total = createMemo(() => query.data?.total ?? artifacts().length)
  const truncated = createMemo(() => query.data?.truncated ?? false)
  const manifestTruncated = createMemo(
    () => query.data?.manifestTruncated ?? false
  )

  const hasAnything = createMemo(
    () => artifacts().length > 0 || skipped().length > 0
  )

  return (
    <Show when={!query.isPending && (hasAnything() || query.isError)}>
      <CollapsibleSection
        title={`Files produced (${
          truncated()
            ? `${artifacts().length} of ${total()}`
            : artifacts().length
        })`}
        icon={<Package class="h-4 w-4" />}
        defaultExpanded={false}
      >
        <Show
          when={!query.isError}
          fallback={
            <div class="flex items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2">
              <span class="flex items-center gap-2 text-[12px] text-muted-foreground">
                <FileWarning class="h-3.5 w-3.5 shrink-0" />
                Couldn't load this run's files.
              </span>
              <button
                type="button"
                onClick={() => query.refetch()}
                class="shrink-0 rounded-md border border-border px-2 py-1 text-[11px] font-medium text-foreground/90 transition-colors hover:bg-muted/50"
              >
                Retry
              </button>
            </div>
          }
        >
          <div class="flex flex-col gap-1.5">
            <For each={artifacts()}>
              {(artifact) => (
                <button
                  type="button"
                  onClick={() => viewArtifact(artifact.id, artifact.agentId)}
                  class="flex w-full items-center gap-2 rounded-lg border border-border bg-muted/20 px-3 py-2 text-left transition-colors hover:bg-muted/50"
                  title={artifact.path}
                >
                  <span class="shrink-0 text-muted-foreground">
                    {artifactIcon(artifact.fileType)}
                  </span>
                  <span class="min-w-0 flex-1">
                    <span class="block truncate text-[12px] font-medium text-foreground/90">
                      {artifact.title || artifact.path}
                    </span>
                    <span class="block truncate text-[10px] text-muted-foreground">
                      {artifact.path}
                    </span>
                  </span>
                  <Show when={artifact.sizeBytes > 0}>
                    <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground">
                      {formatBytes(artifact.sizeBytes)}
                    </span>
                  </Show>
                </button>
              )}
            </For>

            <Show when={truncated()}>
              <div class="px-1 py-1 text-[10px] text-muted-foreground/70">
                Showing the first {artifacts().length} of {total()} saved files.
              </div>
            </Show>

            <Show when={skipped().length > 0}>
              <div class="mt-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground">
                Not saved ({skipped().length})
              </div>
              <For each={skipped()}>
                {(entry) => (
                  <div
                    class="flex items-center gap-2 rounded-lg border border-border/60 bg-muted/10 px-3 py-1.5"
                    title={entry.reason || undefined}
                  >
                    <span class="shrink-0 text-muted-foreground/70">
                      {dispositionIcon(entry.disposition)}
                    </span>
                    <span class="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                      {entry.sourcePath}
                    </span>
                    <span class="shrink-0 text-[10px] text-muted-foreground/80">
                      {dispositionLabel(entry.disposition)}
                    </span>
                    <Show when={entry.sizeBytes && entry.sizeBytes > 0}>
                      <span class="shrink-0 text-[10px] tabular-nums text-muted-foreground/60">
                        {formatBytes(entry.sizeBytes ?? 0)}
                      </span>
                    </Show>
                  </div>
                )}
              </For>
              <Show when={manifestTruncated()}>
                <div class="px-1 py-1 text-[10px] text-muted-foreground/70">
                  Some entries aren't shown here (manifest truncated).
                </div>
              </Show>
            </Show>
          </div>
        </Show>
      </CollapsibleSection>
    </Show>
  )
}
