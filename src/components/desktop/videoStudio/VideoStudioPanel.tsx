import {
  createEffect,
  createMemo,
  createSignal,
  For,
  onSettled,
  Show,
} from "solid-js"
import { Check, Copy, MessageSquarePlus, Play } from "lucide-solid"
import {
  SettingsEmpty,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import { ThemedSelect } from "@/components/ui/themed-select"
import { useOptionalComposeContext } from "@/contexts/ComposeContext"
import { useAuth } from "@/hooks/useAuth"
import { requestNewChat } from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { notifyError } from "@/lib/errors"
import { requestFilePreview } from "@/lib/filePreview"
import { toast } from "@/lib/toast"
import type {
  DesktopVideoStudioDelivery,
  DesktopVideoStudioJob,
  DesktopVideoStudioProject,
  DesktopVideoStudioQa,
} from "@/types/desktopCapabilities"
import {
  formatDuration,
  jobLabel,
  lufsOnTarget,
  srtToVtt,
  TARGET_LUFS,
  titleFromSlug,
  videoErrorCopy,
} from "./videoStudioFormat"
import {
  videoStudioBridge,
  type VideoStudioStatusHandle,
} from "./videoStudioStatus"

const WHERE = "Settings, Video Studio"
const POLL_MS = 2000
// Finished jobs stay listed this long, so a failure is seen before it goes.
const RECENT_MS = 10 * 60 * 1000

/** The prompt that hands the brief to the normal cloud agent in chat. */
export function storyboardPrompt(repo: string, brief: string): string {
  return [
    `Make a demo video of ${repo} with Video Studio on this Mac.`,
    "",
    brief.trim(),
    "",
    "First draft a storyboard of 6 to 9 scenes, each with one line of narration and one action, and wait for my approval before you record anything.",
  ].join("\n")
}

/**
 * The Studio view: hand a brief to Ditto in chat, follow the jobs it runs on
 * this Mac, review the finished cut and deliver it to the Library. The agent
 * loop stays in chat; this view adds the entry point, status and review.
 */
export default function VideoStudioPanel(props: {
  studio: VideoStudioStatusHandle
  onOpenSetup?: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const compose = useOptionalComposeContext()
  const status = () => props.studio.status()

  const [projects, setProjects] = createSignal<DesktopVideoStudioProject[]>()
  const [selected, setSelected] = createSignal<string | null>(null)
  const [repo, setRepo] = createSignal("")
  const [brief, setBrief] = createSignal("")

  const readyRepos = createMemo(
    () =>
      status()?.repos.filter(
        (entry) => entry.hasSimulator !== false && entry.available !== false
      ) ?? []
  )
  createEffect(readyRepos, (repos) => {
    if (!repos.some((entry) => entry.key === repo()))
      setRepo(repos[0]?.key ?? "")
  })

  const refreshProjects = async () => {
    const account = user()?.uid
    const api = videoStudioBridge()
    if (!account || !api?.videoStudioProjects) return
    try {
      const result = await api.videoStudioProjects(account)
      if (user()?.uid === account && result.ok) setProjects(result.value)
    } catch {
      /* the list keeps what it had */
    }
  }

  createEffect(
    () => user()?.uid,
    (account) => {
      setProjects(undefined)
      setSelected(null)
      if (account) void refreshProjects()
    }
  )

  const runningCount = () =>
    status()?.jobs?.filter((job) => job.state === "running").length ?? 0

  // Poll while work runs; when the count drops a cut may have landed.
  onSettled(() => {
    let lastRunning = runningCount()
    const timer = setInterval(() => {
      if (runningCount() === 0 && lastRunning === 0) return
      void props.studio.refresh().then(() => {
        const now = runningCount()
        if (now < lastRunning) void refreshProjects()
        lastRunning = now
      })
    }, POLL_MS)
    return () => clearInterval(timer)
  })

  const visibleJobs = createMemo(() => {
    const now = Date.now()
    return (status()?.jobs ?? [])
      .filter(
        (job) =>
          job.state === "running" ||
          (job.finishedAt != null && now - job.finishedAt < RECENT_MS)
      )
      .slice()
      .reverse()
  })

  const draftInChat = () => {
    const chosen = repo()
    const text = brief().trim()
    if (!chosen || !text) return
    if (!compose) {
      toast.error(t(msg("Chat isn't ready yet. Try again in a moment.")))
      return
    }
    requestNewChat()
    compose.setMessage(storyboardPrompt(chosen, text))
    compose.focusMainInput()
    toast.success(
      t(
        msg(
          "Your brief is in a new chat. Send it, and Ditto drafts the storyboard."
        )
      )
    )
  }

  const selectedProject = createMemo(() =>
    projects()?.find((p) => `${p.repo}#${p.slug}` === selected())
  )

  return (
    <div class="settings-stack" data-testid="video-studio-panel">
      <Show when={status() && !status()!.enabled}>
        <SettingsEmpty
          title={t(msg("Video Studio is off on this Mac"))}
          description={t(
            msg("Turn it on in setup, then add a checkout to record from.")
          )}
          action={
            <Show when={props.onOpenSetup}>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => props.onOpenSetup?.()}
              >
                <T>Open setup</T>
              </Button>
            </Show>
          }
        />
      </Show>

      <SettingsGroup
        title={t(msg("New video"))}
        description={t(
          msg(
            "Ditto drafts a storyboard in chat. Approve it there and the recording runs on this Mac."
          )
        )}
      >
        <Show
          when={readyRepos().length > 0}
          fallback={
            <p class="text-sm text-muted-foreground">
              <T>
                Add a checkout with a [simulator] table in setup to make a
                video.
              </T>
            </p>
          }
        >
          <form
            class="grid gap-3"
            onSubmit={(event) => {
              event.preventDefault()
              draftInChat()
            }}
          >
            <div class="grid gap-1.5">
              <span id="video-studio-repo-label" class="text-sm font-semibold">
                <T>Repository</T>
              </span>
              <ThemedSelect
                aria-labelledby="video-studio-repo-label"
                value={repo()}
                options={readyRepos().map((entry) => ({
                  value: entry.key,
                  label: entry.key,
                }))}
                onChange={setRepo}
              />
            </div>
            <label class="grid gap-1.5">
              <span class="text-sm font-semibold">
                <T>What should the video show?</T>
              </span>
              <Textarea
                data-testid="video-studio-brief"
                rows={3}
                placeholder={t(
                  msg(
                    "A 60 second demo of bulk invoicing, upbeat, for LinkedIn"
                  )
                )}
                onInput={(event) => setBrief(event.currentTarget.value)}
              />
            </label>
            <div>
              <Button
                type="submit"
                size="sm"
                data-testid="video-studio-draft"
                disabled={!repo() || !brief().trim() || !status()?.enabled}
              >
                <MessageSquarePlus
                  class="mr-1.5 h-3.5 w-3.5"
                  aria-hidden="true"
                />
                <T>Draft storyboard in chat</T>
              </Button>
            </div>
          </form>
        </Show>
      </SettingsGroup>

      <Show when={visibleJobs().length > 0}>
        <SettingsGroup title={t(msg("Jobs on this Mac"))}>
          <ul
            class="divide-y divide-border"
            aria-label={t(msg("Jobs on this Mac"))}
            aria-live="polite"
          >
            <For each={visibleJobs()} keyed={(job) => job.jobId}>
              {(job) => <JobRow job={job()} />}
            </For>
          </ul>
        </SettingsGroup>
      </Show>

      <SettingsGroup title={t(msg("Videos"))}>
        <Show
          when={(projects()?.length ?? 0) > 0}
          fallback={
            <p class="text-sm text-muted-foreground">
              <Show when={projects()} fallback={<T>Loading videos…</T>}>
                <T>Finished cuts show up here for review.</T>
              </Show>
            </p>
          }
        >
          <ul class="divide-y divide-border" aria-label={t(msg("Videos"))}>
            <For
              each={projects() ?? []}
              keyed={(project) => `${project.repo}#${project.slug}`}
            >
              {(project) => {
                const id = () => `${project().repo}#${project().slug}`
                return (
                  <li
                    class="flex min-h-14 items-center gap-3 py-2.5"
                    data-testid="video-studio-project"
                  >
                    <div class="min-w-0 flex-1">
                      <p class="truncate text-sm font-semibold">
                        {titleFromSlug(project().slug)}
                      </p>
                      <p class="truncate text-xs text-muted-foreground tabular-nums">
                        {[project().repo, formatDuration(project().durationSec)]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant={selected() === id() ? "secondary" : "outline"}
                      aria-pressed={selected() === id() ? "true" : "false"}
                      onClick={() =>
                        setSelected(selected() === id() ? null : id())
                      }
                    >
                      <Play class="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                      <T>Review</T>
                    </Button>
                  </li>
                )
              }}
            </For>
          </ul>
        </Show>
      </SettingsGroup>

      <Show keyed when={selectedProject()}>
        {(project) => <CutReview project={project} />}
      </Show>
    </div>
  )
}

function JobRow(props: { job: DesktopVideoStudioJob }) {
  const t = useT()
  const percent = () =>
    props.job.progress == null ? null : Math.round(props.job.progress * 100)
  const stateText = () => {
    switch (props.job.state) {
      case "running":
        return percent() == null
          ? t(msg("Running"))
          : t(msg("{{percent}}%"), { percent: percent() ?? 0 })
      case "succeeded":
        return t(msg("Done"))
      case "cancelled":
        return t(msg("Cancelled"))
      default:
        return t(msg("Failed"))
    }
  }
  const errorText = () => {
    const code = props.job.error?.code
    if (!code || props.job.state === "succeeded") return null
    const copy = videoErrorCopy(code)
    return copy ? t(copy) : t(msg("Ask Ditto in chat what went wrong."))
  }
  return (
    <li class="grid gap-1.5 py-2.5" data-testid="video-studio-job">
      <div class="flex items-baseline gap-3">
        <span class="min-w-0 flex-1 truncate text-sm font-semibold">
          {t(jobLabel(props.job.tool))}
          <Show when={props.job.slug}>
            <span class="font-normal text-muted-foreground">
              {" "}
              {props.job.slug}
            </span>
          </Show>
        </span>
        <span class="shrink-0 text-xs text-muted-foreground tabular-nums">
          {stateText()}
        </span>
      </div>
      <Show when={props.job.state === "running"}>
        <div
          role="progressbar"
          aria-label={t(jobLabel(props.job.tool))}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={percent() ?? undefined}
          class="h-1 overflow-hidden rounded-full bg-muted"
        >
          <div
            class={[
              "h-full rounded-full bg-primary transition-[width] duration-200 ease-out",
              percent() == null && "w-1/3 animate-pulse",
            ]}
            style={percent() == null ? undefined : { width: `${percent()}%` }}
          />
        </div>
      </Show>
      <Show when={errorText()}>
        {(text) => <p class="text-xs text-muted-foreground">{text()}</p>}
      </Show>
      <Show when={props.job.error?.install}>
        {(install) => <InstallCommand command={install()} />}
      </Show>
    </li>
  )
}

function InstallCommand(props: { command: string }) {
  const t = useT()
  const [copied, setCopied] = createSignal(false)
  return (
    <span class="flex min-w-0 items-center gap-1">
      <code class="min-w-0 truncate rounded-md bg-muted px-2 py-1 font-mono text-xs">
        {props.command}
      </code>
      <Button
        type="button"
        size="icon"
        variant="ghost"
        class="h-11 w-11 shrink-0"
        aria-label={t(msg("Copy the install command"))}
        onClick={() =>
          void copyTextToClipboard(props.command).then((ok) => {
            if (ok) setCopied(true)
            else toast.error(t(msg("Couldn't copy the command")))
          })
        }
      >
        <Show
          when={copied()}
          fallback={<Copy class="h-4 w-4" aria-hidden="true" />}
        >
          <Check class="h-4 w-4" aria-hidden="true" />
        </Show>
      </Button>
    </span>
  )
}

/** The review player, QA numbers and delivery for one finished cut. */
function CutReview(props: { project: DesktopVideoStudioProject }) {
  const t = useT()
  const { user } = useAuth()
  const [sources, setSources] = createSignal<{
    video: string
    captions: string
  }>()
  const [loadError, setLoadError] = createSignal<string | null>(null)
  const [qa, setQa] = createSignal<DesktopVideoStudioQa>()
  const [qaState, setQaState] = createSignal<"idle" | "running" | "failed">(
    "idle"
  )
  const [title, setTitle] = createSignal(titleFromSlug(props.project.slug))
  const [delivery, setDelivery] = createSignal<DesktopVideoStudioDelivery>()
  const [delivering, setDelivering] = createSignal(false)

  const explain = (code: string, operation: string) => {
    const copy = videoErrorCopy(code)
    if (copy) toast.error(t(copy))
    else notifyError(new Error(code), t, { operation, where: WHERE })
  }

  const runQa = async () => {
    const account = user()?.uid
    const api = videoStudioBridge()
    if (!account || !api?.videoStudioQa || qaState() === "running") return
    setQaState("running")
    try {
      const result = await api.videoStudioQa(
        account,
        props.project.repo,
        props.project.slug
      )
      if (user()?.uid !== account) return
      if (result.ok) {
        setQa(result.value)
        setQaState("idle")
      } else {
        setQaState("failed")
        explain(result.code, t(msg("Couldn't check the cut")))
      }
    } catch (error) {
      setQaState("failed")
      notifyError(error, t, {
        operation: t(msg("Couldn't check the cut")),
        where: WHERE,
      })
    }
  }

  onSettled(() => {
    const account = user()?.uid
    const api = videoStudioBridge()
    const urls: string[] = []
    let disposed = false
    if (account && api?.videoStudioReadCut) {
      void api
        .videoStudioReadCut(account, props.project.repo, props.project.slug)
        .then((result) => {
          if (disposed || user()?.uid !== account) return
          if (!result.ok) {
            const copy = videoErrorCopy(result.code)
            setLoadError(
              copy ? t(copy) : t(msg("Couldn't open this cut on this Mac."))
            )
            return
          }
          const video = URL.createObjectURL(
            new Blob([result.value.mp4 as BlobPart], { type: "video/mp4" })
          )
          const captions = URL.createObjectURL(
            new Blob([srtToVtt(result.value.captions)], { type: "text/vtt" })
          )
          urls.push(video, captions)
          setSources({ video, captions })
        })
        .catch(() => {
          if (!disposed)
            setLoadError(t(msg("Couldn't open this cut on this Mac.")))
        })
    }
    void runQa()
    return () => {
      disposed = true
      for (const url of urls) URL.revokeObjectURL(url)
    }
  })

  // Delivery is a job; asking again with the same title attaches to it and
  // returns the artifact ids once it finishes.
  const deliver = async () => {
    const account = user()?.uid
    const api = videoStudioBridge()
    const name = title().trim()
    if (!account || !api?.videoStudioDeliver || !name || delivering()) return
    setDelivering(true)
    try {
      for (;;) {
        const result = await api.videoStudioDeliver(
          account,
          props.project.repo,
          props.project.slug,
          name
        )
        if (user()?.uid !== account) return
        if (!result.ok) {
          explain(result.code, t(msg("Couldn't deliver to your Library")))
          return
        }
        setDelivery(result.value)
        if (result.value.state !== "running") return
        await new Promise((resolve) => setTimeout(resolve, POLL_MS))
      }
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't deliver to your Library")),
        where: WHERE,
      })
    } finally {
      setDelivering(false)
    }
  }

  const delivered = () => delivery()?.mp4ArtifactId
  const lufs = () => qa()?.lufs ?? props.project.lufs
  const duration = () => qa()?.durationSec ?? props.project.durationSec

  return (
    <SettingsGroup
      title={t(msg("Review: {{title}}"), {
        title: titleFromSlug(props.project.slug),
      })}
    >
      <div class="grid gap-4" data-testid="video-studio-review">
        <div class="overflow-hidden rounded-xl bg-black">
          <Show
            when={sources()}
            fallback={
              <div class="flex aspect-video items-center justify-center p-4 text-center text-sm text-white/70">
                {loadError() ?? t(msg("Opening the cut…"))}
              </div>
            }
          >
            {(src) => (
              <video
                class="aspect-video w-full"
                controls
                preload="metadata"
                src={src().video}
                aria-label={t(msg("Finished cut of {{title}}"), {
                  title: titleFromSlug(props.project.slug),
                })}
              >
                <track
                  kind="captions"
                  srclang="en"
                  label={t(msg("Captions"))}
                  src={src().captions}
                  default
                />
              </video>
            )}
          </Show>
        </div>

        <dl
          class="grid grid-cols-3 gap-3 text-sm"
          aria-busy={qaState() === "running" ? "true" : "false"}
          data-testid="video-studio-qa"
        >
          <QaFigure
            label={t(msg("Loudness"))}
            value={
              lufs() == null
                ? null
                : t(msg("{{value}} LUFS"), { value: lufs()!.toFixed(1) })
            }
            note={
              lufs() == null
                ? null
                : lufsOnTarget(lufs())
                  ? t(msg("On target"))
                  : t(msg("Target {{target}}"), { target: TARGET_LUFS })
            }
          />
          <QaFigure
            label={t(msg("Duration"))}
            value={formatDuration(duration())}
          />
          <QaFigure
            label={t(msg("Caption overlaps"))}
            value={qa() ? String(qa()!.overlaps.length) : null}
            note={
              qa() && qa()!.captionIssues.length > 0
                ? t(msg("{{count}} caption issues"), {
                    count: qa()!.captionIssues.length,
                  })
                : null
            }
          />
        </dl>
        <div class="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <Show when={qaState() === "running"}>
            <span role="status">
              <T>Checking the cut…</T>
            </span>
          </Show>
          <Show when={qaState() !== "running"}>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void runQa()}
            >
              <T>Check again</T>
            </Button>
          </Show>
        </div>

        <form
          class="flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void deliver()
          }}
        >
          <label class="grid min-w-48 flex-1 gap-1.5">
            <span class="text-sm font-semibold">
              <T>Title in your Library</T>
            </span>
            <Input
              value={title()}
              maxlength={200}
              data-testid="video-studio-title"
              onInput={(event) => setTitle(event.currentTarget.value)}
            />
          </label>
          <Show
            when={delivered()}
            fallback={
              <Button
                type="submit"
                size="sm"
                class="min-h-10"
                data-testid="video-studio-deliver"
                disabled={delivering() || !title().trim()}
              >
                <Show when={delivering()} fallback={<T>Deliver to Library</T>}>
                  <T>Delivering…</T>
                </Show>
              </Button>
            }
          >
            {(artifactId) => (
              <span class="flex items-center gap-2">
                <span
                  role="status"
                  class="inline-flex items-center gap-1 text-xs text-muted-foreground"
                >
                  <Check class="h-3.5 w-3.5" aria-hidden="true" />
                  <T>Delivered</T>
                </span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  class="min-h-10"
                  data-testid="video-studio-open-library"
                  onClick={() => requestFilePreview(artifactId(), "main")}
                >
                  <T>Open in Library</T>
                </Button>
              </span>
            )}
          </Show>
        </form>
      </div>
    </SettingsGroup>
  )
}

function QaFigure(props: {
  label: string
  value: string | null
  note?: string | null
}) {
  const t = useT()
  return (
    <div class="grid gap-0.5">
      <dt class="text-xs text-muted-foreground">{props.label}</dt>
      <dd class="text-base font-semibold tabular-nums">
        {props.value ?? t(msg("Not measured"))}
      </dd>
      <Show when={props.note}>
        {(note) => <dd class="text-xs text-muted-foreground">{note()}</dd>}
      </Show>
    </div>
  )
}
