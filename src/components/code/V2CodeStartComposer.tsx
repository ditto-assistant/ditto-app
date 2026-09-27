import { Loader2, X } from "lucide-solid"
import {
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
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
import { addRecentRepo, getRecentRepos } from "@/lib/recentRepos"
import { useGitHubRepos } from "@/hooks/useGitHub"
import { untrackedQueryData } from "@/lib/untrackedQueryData"
import { codeGateAllowsStart, type CodeGateState } from "./codeGate"
import {
  codeComposerRequest,
  loadLastCodeRepo,
  persistLastCodeRepo,
  selectCodeTask,
} from "./codeModeState"
import { repoRefFromUrl } from "./codeTasks"
import { buildRepoOptions, V2CodeRepoPicker } from "./V2CodeRepoPicker"

export function codeTaskPrompt(text: string, repos: readonly string[]): string {
  return repos.length > 1
    ? `${text}\n\nRepositories for this task (work across all of them; clone additional repositories if needed):\n${repos.map((url) => `- ${url}`).join("\n")}`
    : text
}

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
  const [repoUrls, setRepoUrls] = createSignal<string[]>(
    [loadLastCodeRepo(user()?.uid ?? "")].filter(Boolean)
  )
  const [mention, setMention] = createSignal<{
    start: number
    query: string
  } | null>(null)
  const githubRepos = useGitHubRepos({
    enabled: () =>
      props.gateState === "ready" || props.gateState === "unverified",
  })
  const mentionOptions = createMemo(() => {
    const current = mention()
    if (!current) return []
    return buildRepoOptions({
      query: current.query,
      pinned: props.pinned,
      recent: getRecentRepos({
        uid: user()?.uid ?? "",
        accountVersion: accountScopedStateVersion(),
      }),
      github:
        githubRepos.status === "success"
          ? (untrackedQueryData(githubRepos) ?? [])
          : [],
      limit: 20,
    })
  })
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
      (uid) => setRepoUrls([loadLastCodeRepo(uid)].filter(Boolean)),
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

  const chooseRepos = (urls: string[]) => {
    setRepoUrls(urls)
    persistLastCodeRepo(user()?.uid ?? "", urls[0] ?? "")
  }
  const chooseRepo = (url: string) => chooseRepos(url ? [url] : [])

  const selectMention = (url: string, name: string) => {
    const current = mention()
    if (!current || !textarea) return
    const caret = textarea.selectionStart
    const text = prompt()
    const next = `${text.slice(0, current.start)}@${name} ${text.slice(caret)}`
    setPrompt(next)
    draft.save(next)
    if (
      !repoUrls().some(
        (existing) => repoRefFromUrl(existing).key === repoRefFromUrl(url).key
      )
    ) {
      chooseRepos([...repoUrls(), url])
    }
    setMention(null)
    requestAnimationFrame(() => {
      textarea?.focus()
      textarea?.setSelectionRange(
        current.start + name.length + 2,
        current.start + name.length + 2
      )
    })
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
    const repos = repoUrls()
      .map((url) => url.trim())
      .filter(Boolean)
    // Keep the first repo as the legacy checkout target; make additional
    // checkouts explicit for runners that only understand repoUrl today.
    const taskPrompt = codeTaskPrompt(text, repos)
    setSubmitting(true)
    setError("")
    try {
      const job = await createAgentJob(uid, {
        prompt: taskPrompt,
        billingMode: "ditto_tokens",
        repoUrl: repos[0],
        repoUrls: repos,
        kgID: target.kgID,
      })
      for (const repo of repos) {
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
          repoUrls().length
            ? t(msg("What should Ditto Code do in {{repo}}?"), {
                repo: repoUrls()
                  .map((url) => repoRefFromUrl(url).fullName)
                  .join(", "),
              })
            : t(msg("What should Ditto Code build?"))
        }
        data-testid="code-composer-input"
        onInput={(event) => {
          const value = event.currentTarget.value
          setPrompt(value)
          draft.save(value)
          const caret = event.currentTarget.selectionStart
          const before = value.slice(0, caret)
          const match = /(?:^|\s)@([\w./:-]*)$/.exec(before)
          setMention(
            match
              ? { start: caret - match[1].length - 1, query: match[1] }
              : null
          )
        }}
        onKeyDown={(event) => {
          if (mention() && event.key === "Escape") {
            setMention(null)
            event.preventDefault()
            return
          }
          if (
            mention() &&
            event.key === "Enter" &&
            !event.shiftKey &&
            !event.metaKey &&
            !event.ctrlKey &&
            mentionOptions()[0]
          ) {
            event.preventDefault()
            selectMention(mentionOptions()[0].url, mentionOptions()[0].fullName)
            return
          }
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
      <Show when={repoUrls().length > 0}>
        <div
          class="v2-code-selected-repos"
          aria-label={t(msg("Selected repositories"))}
        >
          <For each={repoUrls()}>
            {(url) => (
              <button
                type="button"
                class="v2-code-selected-repo"
                aria-label={t(msg("Remove {{repo}}"), {
                  repo: repoRefFromUrl(url).fullName,
                })}
                onClick={() =>
                  chooseRepos(repoUrls().filter((item) => item !== url))
                }
              >
                {repoRefFromUrl(url).fullName}{" "}
                <X class="h-3 w-3" aria-hidden="true" />
              </button>
            )}
          </For>
        </div>
      </Show>
      <Show when={mention()}>
        <div
          class="v2-code-mention-list"
          role="listbox"
          aria-label={t(msg("Repositories"))}
        >
          <For each={mentionOptions()}>
            {(option) => (
              <button
                type="button"
                role="option"
                class="v2-code-repo-option"
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => selectMention(option.url, option.fullName)}
              >
                @{option.fullName}
              </button>
            )}
          </For>
        </div>
      </Show>
      <div class="v2-code-composer-bar">
        <V2CodeRepoPicker
          value={repoUrls()}
          onChange={chooseRepos}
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
