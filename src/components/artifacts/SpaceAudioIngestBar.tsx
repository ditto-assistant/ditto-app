import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  RefreshCw,
  Sparkles,
} from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  Match,
  Show,
  Switch,
} from "solid-js"
import {
  enqueueSpaceMediaIngest,
  listSpaceMediaIngestJobs,
  parseSpaceAppIdFromKg,
  type SpaceMediaIngestJob,
} from "@/api/spaceMediaIngest"
import { Button } from "@/components/ui/button"
import { toast } from "@/lib/toast"
import { getErrorMessage } from "@/types/errors"

export interface SpaceAudioIngestBarProps {
  artifactId: string
  kg?: string | null
  title?: string
  /** Only Space owners/admins can ingest audio into the Space Knowledge Graph. */
  canManage: boolean
}

export function SpaceAudioIngestBar(props: SpaceAudioIngestBarProps) {
  const appId = createMemo(() => parseSpaceAppIdFromKg(props.kg))
  const enabled = createMemo(() => props.canManage && Boolean(appId()))

  const [job, setJob] = createSignal<SpaceMediaIngestJob | undefined>(undefined)
  const [submitting, setSubmitting] = createSignal(false)

  const refreshJob = async (targetAppId: string, targetArtifactId: string) => {
    try {
      const res = await listSpaceMediaIngestJobs(targetAppId, 100)
      if (appId() !== targetAppId || props.artifactId !== targetArtifactId) {
        return
      }
      setJob(res.jobs.find((j) => j.artifactId === targetArtifactId))
    } catch {
      // Keep current state on transient poll errors.
    }
  }

  createEffect(
    () => ({
      active: enabled(),
      id: appId(),
      artifactId: props.artifactId,
    }),
    (state) => {
      if (!state.active || !state.id || !state.artifactId) {
        setJob(undefined)
        return
      }
      void refreshJob(state.id, state.artifactId)
    }
  )

  createEffect(
    () => ({
      active: enabled(),
      id: appId(),
      artifactId: props.artifactId,
      status: job()?.status,
    }),
    (state) => {
      if (
        !state.active ||
        !state.id ||
        !state.artifactId ||
        (state.status !== "queued" && state.status !== "running")
      ) {
        return
      }
      const timer = setInterval(() => {
        void refreshJob(state.id!, state.artifactId)
      }, 4000)
      return () => clearInterval(timer)
    }
  )

  const triggerIngest = async () => {
    const id = appId()
    const artifactId = props.artifactId
    if (!id || submitting()) return
    setSubmitting(true)
    try {
      const res = await enqueueSpaceMediaIngest(id, {
        artifactId,
        title: props.title?.trim() || undefined,
      })
      if (appId() !== id || props.artifactId !== artifactId) return
      setJob(res.job)
      if (res.deduplicated && res.job.status === "completed") {
        toast.success("Already indexed for Course Coach")
      } else {
        toast.success("Indexing audio lesson for Course Coach")
      }
    } catch (err) {
      if (appId() === id && props.artifactId === artifactId) {
        toast.error(getErrorMessage(err))
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <Show when={enabled()}>
      <div
        class="mx-auto mt-3 flex w-full max-w-2xl flex-wrap items-center justify-between gap-2 rounded-xl border border-border/70 bg-muted/30 px-4 py-2.5 text-xs"
        data-testid="space-audio-ingest-bar"
      >
        <Switch>
          <Match when={job()?.status === "completed"}>
            <div class="flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
              <CheckCircle2 class="h-4 w-4 shrink-0" />
              <span class="font-medium">Indexed for Course Coach</span>
              <Show when={(job()?.chunksSaved ?? 0) > 0}>
                <span class="text-muted-foreground">
                  ({job()?.chunksSaved} transcript{" "}
                  {job()?.chunksSaved === 1 ? "chunk" : "chunks"})
                </span>
              </Show>
            </div>
          </Match>

          <Match
            when={job()?.status === "queued" || job()?.status === "running"}
          >
            <div class="flex items-center gap-2 text-cyan-600 dark:text-cyan-400">
              <Loader2 class="h-4 w-4 shrink-0 animate-spin" />
              <span class="font-medium">
                {job()?.status === "running"
                  ? "Transcribing & indexing for Course Coach…"
                  : "Queued for Course Coach indexing…"}
              </span>
            </div>
          </Match>

          <Match when={job()?.status === "failed"}>
            <div class="flex items-center gap-2 text-destructive">
              <AlertCircle class="h-4 w-4 shrink-0" />
              <span class="font-medium">
                Indexing failed
                {job()?.errorMessage ? `: ${job()?.errorMessage}` : ""}
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={submitting()}
              onClick={() => void triggerIngest()}
              data-testid="space-audio-ingest-retry"
            >
              <RefreshCw class="mr-1.5 h-3.5 w-3.5" />
              Retry indexing
            </Button>
          </Match>

          <Match when={true}>
            <div class="flex items-center gap-2 text-muted-foreground">
              <Sparkles class="h-4 w-4 shrink-0 text-cyan-500" />
              <span>
                Index this audio lesson so your Course Coach can answer
                questions from it.
              </span>
            </div>
            <Button
              size="sm"
              variant="outline"
              disabled={submitting()}
              onClick={() => void triggerIngest()}
              data-testid="space-audio-ingest-trigger"
            >
              <Show
                when={submitting()}
                fallback={<Sparkles class="mr-1.5 h-3.5 w-3.5" />}
              >
                <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />
              </Show>
              Index for Course Coach
            </Button>
          </Match>
        </Switch>
      </div>
    </Show>
  )
}
