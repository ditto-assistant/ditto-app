import { Loader2 } from "lucide-solid"
import {
  createEffect,
  createSignal,
  createUniqueId,
  type JSX,
  on,
  onMount,
  Show,
} from "solid-js"
import { toast } from "sonner-solid"
import { createAgentJob } from "@/api/agentJobs"
import { Button } from "@/components/ui/button"
import {
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import { invalidateAgentJobScope } from "@/hooks/useAgentJobs"
import { useAuth } from "@/hooks/useAuth"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { msg, T, useT } from "@/i18n"
import { addRecentRepo } from "@/lib/recentRepos"
import { codeGateAllowsStart, type CodeGateState } from "./codeGate"
import {
  codeComposerRequest,
  loadLastCodeRepo,
  persistLastCodeRepo,
  selectCodeTask,
} from "./codeModeState"
import { repoRefFromUrl } from "./codeTasks"
import { V2CodeRepoPicker } from "./V2CodeRepoPicker"

/** The draft key: Code mode's new-task box has no server thread yet. */
const CODE_NEW_TASK_DRAFT_AGENT = "code:new-task"

/**
 * "What should Ditto Code do?" — the one-screen start of a code task.
 *
 * Runs through the same direct-run endpoint as the New Task modal
 * (`POST …/agent/jobs`), so harness and model come from Settings → Ditto Code.
 * The prompt is a durable local draft (it survives reloads and remounts) and
 * is cleared only once the task was accepted.
 */
export function V2CodeStartComposer(props: {
  gateState: CodeGateState
  pinned: readonly { key: string; fullName: string; url: string }[]
}): JSX.Element {
  const t = useT()
  const promptId = createUniqueId()
  const { user, accountScopedStateVersion } = useAuth()
  const activeGraph = useActiveGraphState()
  const [prompt, setPrompt] = createSignal("")
  const [repoUrl, setRepoUrl] = createSignal(
    loadLastCodeRepo(user()?.uid ?? "")
  )
  const [submitting, setSubmitting] = createSignal(false)
  const [error, setError] = createSignal("")
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let textarea: HTMLTextAreaElement | undefined

  const draft = useComposerDraft({
    agentID: () => CODE_NEW_TASK_DRAFT_AGENT,
    kgID: () => activeGraph().kgID,
    localOnly: true,
  })
  // Hydrate once per scope; never clobber text typed since.
  let hydratedScope = ""
  createEffect(() => {
    const scope = draft.scopeKey()
    const resolved = draft.hydration()
    if (!scope || !resolved || hydratedScope === scope) return
    hydratedScope = scope
    if (!prompt()) setPrompt(resolved.prompt)
  })

  // The last-used repository belongs to the account, not the device session.
  createEffect(
    on(
      () => user()?.uid ?? "",
      (uid) => setRepoUrl(loadLastCodeRepo(uid)),
      { defer: true }
    )
  )

  // "New task in <repo>" from the panel.
  createEffect(
    on(codeComposerRequest, (request) => {
      if (!request) return
      if (request.url !== null) chooseRepo(request.url)
      queueMicrotask(() => textarea?.focus({ preventScroll: true }))
    })
  )
  onMount(() => {
    if (codeComposerRequest()) textarea?.focus({ preventScroll: true })
  })

  const chooseRepo = (url: string) => {
    setRepoUrl(url)
    persistLastCodeRepo(user()?.uid ?? "", url)
  }

  const blockedReason = (): string | null => {
    const graph = activeGraph()
    if (graph.status === "loading") return t(msg("Loading workspace details…"))
    if (graph.status === "missing")
      return t(msg("This workspace is unavailable. Choose another workspace."))
    if (!graph.canWrite)
      return t(msg("{{label}} is read-only."), { label: graph.label })
    return null
  }
  // A workspace still resolving is not a problem worth announcing.
  const visibleBlockedReason = () =>
    activeGraph().status === "loading" ? null : blockedReason()
  const canStart = () =>
    codeGateAllowsStart(props.gateState) &&
    !!prompt().trim() &&
    !!user()?.uid &&
    !blockedReason() &&
    !submitting()

  const start = async () => {
    if (!canStart()) return
    const uid = user()!.uid
    const target = writableActiveGraphTarget(activeGraph())
    if (!target) {
      setError(blockedReason() ?? t(msg("Choose a writable workspace.")))
      return
    }
    const text = prompt().trim()
    const repo = repoUrl().trim()
    setSubmitting(true)
    setError("")
    try {
      const job = await createAgentJob(uid, {
        prompt: text,
        billingMode: "ditto_tokens",
        repoUrl: repo || undefined,
        kgID: target.kgID,
      })
      if (repo) {
        const ref = repoRefFromUrl(repo)
        addRecentRepo(
          { uid, accountVersion: accountScopedStateVersion() },
          { fullName: ref.fullName, url: repo }
        )
      }
      // Clear only what was sent: text typed while the request was in flight
      // stays as the next draft.
      if (prompt().trim() === text) {
        setPrompt("")
        draft.discard()
      }
      invalidateAgentJobScope(uid, target.kgID, job.id)
      toast.success(t(msg("Task started")))
      selectCodeTask({ uid, kgID: target.kgID, jobId: job.id })
    } catch (err) {
      setError(
        err instanceof Error ? err.message : t(msg("Failed to start the task"))
      )
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form
      class="v2-code-composer"
      aria-label={t(msg("Start a code task"))}
      onSubmit={(event) => {
        event.preventDefault()
        void start()
      }}
    >
      <label class="sr-only" for={promptId}>
        <T>Describe the task</T>
      </label>
      <textarea
        id={promptId}
        ref={textarea}
        class="v2-code-composer-input"
        rows={4}
        value={prompt()}
        placeholder={
          repoUrl()
            ? t(msg("What should Ditto Code do in {{repo}}?"), {
                repo: repoRefFromUrl(repoUrl()).fullName,
              })
            : t(msg("What should Ditto Code build?"))
        }
        data-testid="code-composer-input"
        onInput={(event) => {
          const value = event.currentTarget.value
          setPrompt(value)
          draft.save(value)
        }}
        onKeyDown={(event) => {
          if (
            event.key === "Enter" &&
            (event.metaKey || event.ctrlKey) &&
            !event.isComposing
          ) {
            event.preventDefault()
            void start()
          }
        }}
      />
      <div class="v2-code-composer-bar">
        <V2CodeRepoPicker
          value={repoUrl()}
          onChange={chooseRepo}
          pinned={props.pinned}
          githubReady={
            props.gateState === "ready" || props.gateState === "unverified"
          }
        />
        <Button
          type="submit"
          class="v2-code-composer-start"
          disabled={!canStart()}
          aria-busy={submitting()}
          data-testid="code-composer-start"
        >
          <Show when={submitting()} fallback={<T>Start task</T>}>
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
            <T>Starting…</T>
          </Show>
        </Button>
      </div>
      <Show when={error() || visibleBlockedReason()}>
        <p class="v2-code-composer-error" role="alert">
          {error() || visibleBlockedReason()}
        </p>
      </Show>
    </form>
  )
}
