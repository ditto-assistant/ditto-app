import { BrandIcon } from "@/components/shell/Brand"
import { PageHeading } from "@/components/shell/PageHeading"
import "./Code.css"
import {
  createEffect,
  createSignal,
  lazy,
  Loading,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { toast } from "@/lib/toast"
import {
  AGENT_JOB_START_TIMEOUT_MS,
  type AgentJob,
  createAgentJob,
  isAgentJobStartTimeout,
} from "@/api/agentJobs"
import {
  FLAG_CODE_TASK_REPO_URLS,
  FLAG_PERSONAL_PR_INBOX,
  FLAG_REMOTE_CODING_TASKS,
} from "@/api/features"
import type { LLMModel } from "@/api/services"
import {
  useActiveGraphState,
  writableActiveGraphTarget,
} from "@/hooks/useActiveGraph"
import {
  invalidateAgentJobScope,
  useAgentJobActions,
} from "@/hooks/useAgentJobs"
import { useAllServices } from "@/hooks/useAllServices"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useDittoCodeSettings } from "@/hooks/useDittoCodeSettings"
import { useFeature } from "@/hooks/useFeatures"
import { useSavedKeys } from "@/hooks/useKeyStorage"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import {
  HARNESS_DITTO_CODE,
  harnessNeedsKey,
  harnessOption,
} from "@/lib/harness"
import { addRecentRepo } from "@/lib/recentRepos"
import { DESKTOP_MEDIA_QUERY } from "@/lib/shell"
import { DittoHTTPError } from "@/types/errors"
import { codeGateAllowsStart } from "./codeGate"
import {
  codeTaskDraft,
  codeTaskStartFailure,
  codeTaskStarting,
  type CodeTaskStartInput,
  type CodeTaskStartResult,
  registerCodeTaskStarter,
  resubmitCodeTask,
  setCodeGithubReady,
  setCodeTaskStartFailure,
} from "./codeComposer"
import {
  clearCodeTask,
  codeComposerFocusRequest,
  codeRuntime,
  codeStartPanel,
  type CodeStartPanel,
  codeWorkspace,
  openCodeTask,
  selectedCodeTask,
  showCodeStartPanel,
} from "./codeModeState"
import { buildCodeTaskPayload, codeTaskRepos } from "./codeTaskPayload"
import { repoRefFromUrl } from "./codeTasks"
import { resolveUsableCodeModel } from "./CodeComposerHarness"
import { CodeGateCard, useCodeGate } from "./CodeGateCard"
import { CodeConnectedHostsStrip } from "./CodeRemotePanel"
import { CodeTaskLauncher } from "./CodeTaskLauncher"
import { CodeSidebarPanel } from "./CodeSidebarPanel"
import { PersonalPullRequests } from "./PersonalPullRequests"
import { createStartTimeoutGuard } from "./startTimeoutGuard"
import { useCodeTask, useCodeTaskList } from "./useCodeTasks"
import type { JSX } from "@solidjs/web"

// Opening Tools can prepare the Code start view. Keep task transcripts
// out of that request until a specific job is actually selected.
const AgentJobDetail = lazy(
  () => import("@/components/agent-tasks/AgentJobDetail"),
  { export: "AgentJobDetail" }
)
const DesktopSubscriptionLauncher = lazy(
  () => import("@/components/shell/DesktopSubscriptionLauncher")
)

/** The chat composer's textarea, which Code mode borrows for new tasks. */
const focusComposer = () =>
  document
    .querySelector<HTMLTextAreaElement>(
      "[data-testid='chat-composer-textarea']"
    )
    ?.focus({ preventScroll: true })

/**
 * Ditto Code mode — the `/code` page.
 *
 * Start view: the heading and the GitHub gate (when something is missing), over
 * the start-a-task composer with its repository picker. The full pull request
 * inbox and "Your computers" take its place when asked for. Task view: the selected
 * task's run as a chat conversation (AgentJobDetail); a Router task opens as
 * its chat thread instead.
 *
 * The task list is `CodeSidebarPanel`, which the icon rail's context pane
 * hosts on desktop. On narrow screens the page shows it above the composer.
 */
export function CodeSurface(props: {
  /**
   * Render the task panel as a desktop pane inside the page. Off by default:
   * the icon rail's context pane hosts it. Narrow screens always show the
   * list on the page, since the rail is a drawer there.
   */
  showInlinePanel?: boolean
}): JSX.Element {
  const t = useT()
  const { user, accountScopedStateVersion } = useAuth()
  const queryClient = useQueryClient()
  const surfaces = useSurfaceCoordinator()
  const repoUrlsSupported = useFeature(FLAG_CODE_TASK_REPO_URLS)
  const personalPRInboxEnabled = useFeature(FLAG_PERSONAL_PR_INBOX)
  const remoteCodingTasksEnabled = useFeature(FLAG_REMOTE_CODING_TASKS)
  const dittoCode = useDittoCodeSettings()
  const savedKeys = useSavedKeys()
  const graph = useActiveGraphState()
  const isDesktop = useMediaQuery(DESKTOP_MEDIA_QUERY)
  const gate = useCodeGate()
  const list = useCodeTaskList()
  const uid = () => user()?.uid ?? ""
  const [modelCatalog, setModelCatalog] = createSignal<{
    models: readonly LLMModel[]
    complete: boolean
  }>({ models: [], complete: false })
  const hasSavedModelOverride = () => Boolean(codeRuntime(uid()).model?.trim())
  const selectedId = () =>
    graph().ready ? selectedCodeTask(uid(), graph().kgID) : undefined
  const job = useCodeTask(selectedId, list.jobs)
  const { approveJob, deleteJob, cancelJob } = useAgentJobActions()
  const { showConfirmationDialog } = useConfirmationDialog()
  const panel = (): CodeStartPanel =>
    codeStartPanel() === "pull-requests" && !personalPRInboxEnabled()
      ? "new"
      : codeStartPanel()
  const inlinePanel = () => props.showInlinePanel ?? false

  // A Router task selected here (a notification, an approval card's "Open
  // task") is a chat thread: open it there.
  createEffect(
    () => ({
      current: job(),
      id: selectedId(),
      uid: uid(),
      kgID: graph().kgID,
    }),
    ({ current, id, uid, kgID }) => {
      if (current?.threadId && id === current.id) {
        clearCodeTask(uid, kgID)
        openCodeTask(current, { uid, kgID }, surfaces)
      }
    }
  )

  const canMutate = (target: AgentJob | undefined) => {
    const current = graph()
    return (
      !!target &&
      current.ready &&
      current.canWrite &&
      target.kgId === current.kgID
    )
  }
  const back = () => clearCodeTask(uid(), graph().kgID)
  const onApprove = async (jobId: string) => {
    if (canMutate(job())) await approveJob(jobId)
  }
  const onCancel = async (jobId: string) => {
    if (canMutate(job())) await cancelJob(jobId)
  }
  const onDelete = async (jobId: string): Promise<void> => {
    const target = job()
    if (!canMutate(target)) return
    showConfirmationDialog({
      title: t(msg("Delete task?")),
      content: () => (
        <T>
          This permanently removes the task and its run history. You can't undo
          this.
        </T>
      ),
      confirmLabel: t(msg("Delete")),
      variant: "destructive",
      onConfirm: () => {
        void (async () => {
          if (!canMutate(job())) return
          try {
            await deleteJob(jobId)
            back()
          } catch (err) {
            notifyError(err, t, {
              operation: t(msg("Couldn't delete the task")),
              where: "Code › delete task",
            })
          }
        })()
      },
    })
  }

  // The picker in the composer lists repositories only once GitHub can.
  createEffect(gate.state, (state) => {
    setCodeGithubReady(state === "ready" || state === "unverified")
  })
  onCleanup(() => setCodeGithubReady(false))

  // "New task" from the panel (or the rail) focuses the composer.
  createEffect(codeComposerFocusRequest, (request) => {
    if (request) queueMicrotask(focusComposer)
  })
  onSettled(() => {
    if (codeComposerFocusRequest() && isDesktop()) focusComposer()
  })

  const startTimeout = createStartTimeoutGuard()
  const slowStartNotice = () =>
    toast.info(
      t(
        msg(
          "Ditto Code is taking longer than usual to start this task. If it started, it will appear in your tasks, so check there before trying again."
        )
      )
    )

  /**
   * Start a task from the composer: in the picked workspace, with the
   * prompt's mentions. The composer keeps its draft unless this resolves
   * "started".
   */
  const startTask = async (
    input: CodeTaskStartInput
  ): Promise<CodeTaskStartResult> => {
    const account = user()
    const target = writableActiveGraphTarget(graph())
    if (!account?.uid) {
      return { status: "blocked", reason: t(msg("Sign in to start a task.")) }
    }
    if (!target) {
      return {
        status: "blocked",
        reason: t(msg("Choose a writable workspace to start a task.")),
      }
    }
    // The same request timed out a moment ago and may have started; sending it
    // again could run the task twice. An edited prompt is a new request.
    if (startTimeout.holds(account.uid, target.kgID, input.prompt)) {
      slowStartNotice()
      return { status: "blocked", reason: "The task may already be starting." }
    }
    setCodeTaskStartFailure(null)
    const picked = codeWorkspace(account.uid)
    const workspace = picked.repos
    const repos = codeTaskRepos(workspace, input.contextMentions)
    // Only repositories need GitHub; a scratch task can always start.
    if (repos.length > 0 && !codeGateAllowsStart(gate.state())) {
      toast.info(t(msg("Connect GitHub to work in a repository.")))
      return {
        status: "blocked",
        reason: "Connect GitHub to work in a repository.",
      }
    }
    try {
      const runtime = codeRuntime(account.uid)
      const loadedKeys = savedKeys()
      const enabledProviders = new Set(
        (loadedKeys ?? [])
          .filter((k) => k.configured && k.enabled)
          .map((k) => k.provider)
      )
      const candidateHarness =
        runtime.harness || dittoCode.harness || HARNESS_DITTO_CODE
      const candidateOption = harnessOption(candidateHarness)
      const candidateUnavailable =
        Boolean(candidateOption.keyProvider) &&
        loadedKeys !== undefined &&
        !enabledProviders.has(candidateOption.keyProvider!)
      const effectiveHarness = candidateUnavailable
        ? HARNESS_DITTO_CODE
        : candidateOption.id
      const requestedHarness = (() => {
        if (candidateUnavailable) return HARNESS_DITTO_CODE
        return runtime.harness ? candidateOption.id : undefined
      })()
      const catalog = modelCatalog()
      const requestedModel = !harnessNeedsKey(effectiveHarness)
        ? resolveUsableCodeModel(
            runtime.model,
            catalog.models,
            catalog.complete
          )
        : undefined
      const created = await createAgentJob(
        account.uid,
        buildCodeTaskPayload({
          prompt: input.prompt,
          contextMentions: input.contextMentions,
          workspace,
          projectId: picked.projectId,
          harness: requestedHarness,
          model: requestedModel,
          kgID: target.kgID,
          repoUrlsSupported: repoUrlsSupported(),
        }),
        { timeoutMs: AGENT_JOB_START_TIMEOUT_MS }
      )
      for (const url of repos) {
        addRecentRepo(
          { uid: account.uid, accountVersion: accountScopedStateVersion() },
          { fullName: repoRefFromUrl(url).fullName, url }
        )
      }
      invalidateAgentJobScope(account.uid, target.kgID, created.id)
      openCodeTask(created, { uid: account.uid, kgID: target.kgID }, surfaces)
      // A task with repositories may have created its project just now.
      if (repos.length > 0) {
        void queryClient.invalidateQueries({ queryKey: ["projects"] })
      }
      return { status: "started", jobId: created.id }
    } catch (err) {
      if (isAgentJobStartTimeout(err)) {
        // The task may exist already: starting it again could run it twice.
        // Refresh the scope it was created in, which may no longer be active.
        startTimeout.hold(account.uid, target.kgID, input.prompt)
        invalidateAgentJobScope(account.uid, target.kgID)
        slowStartNotice()
        setCodeTaskStartFailure({
          message: t(
            msg(
              "Ditto Code is taking longer than usual to start this task. Check your tasks before trying again."
            )
          ),
          retry: false,
        })
        return { status: "failed", reason: "The task is taking long to start." }
      }
      if (!startRefusedByBackend(err)) {
        // No answer from the backend (a dropped connection, a gateway error,
        // an unreadable reply): the POST may have created the task, so treat
        // it like a timeout — refresh the list, hold the same prompt, and
        // point at the tasks instead of offering to start it again.
        startTimeout.hold(account.uid, target.kgID, input.prompt)
        invalidateAgentJobScope(account.uid, target.kgID)
        const ue = notifyError(err, t, {
          operation: t(msg("Couldn't confirm the task started")),
          where: "Code › start task",
        })
        setCodeTaskStartFailure({
          message: t(
            msg(
              "Couldn't confirm the task started. If it did, it will appear in your tasks, so check there before trying again."
            )
          ),
          ...(ue.referenceId ? { ref: ue.referenceId } : {}),
          retry: false,
        })
        return { status: "failed", reason: "The task may have started." }
      }
      const ue = notifyError(err, t, {
        operation: t(msg("Couldn't start the task")),
        where: "Code › start task",
        onRetry: resubmitCodeTask,
      })
      // The backend refused it, so nothing was created and sending the kept
      // draft again is safe.
      setCodeTaskStartFailure({
        message: ue.message ? `${ue.title}. ${ue.message}` : ue.title,
        ...(ue.referenceId ? { ref: ue.referenceId } : {}),
        retry: true,
      })
      return { status: "failed", reason: "The task could not start." }
    }
  }
  onCleanup(registerCodeTaskStarter(startTask))
  // An edited prompt is a new request: the old failure no longer describes it.
  let failedDraft: string | null = null
  createEffect(
    () => ({ failure: codeTaskStartFailure(), draft: codeTaskDraft() }),
    ({ failure, draft }) => {
      if (!failure) {
        failedDraft = null
        return
      }
      if (failedDraft === null) failedDraft = draft
      else if (draft !== failedDraft) setCodeTaskStartFailure(null)
    }
  )
  onCleanup(() => setCodeTaskStartFailure(null))

  return (
    <section
      class={[
        "code-surface",
        {
          "has-inline-panel": inlinePanel() && isDesktop(),
        },
      ]}
      aria-label={t(msg("Code"))}
      data-main-surface="code"
    >
      <Show when={inlinePanel() && isDesktop()}>
        <aside class="code-surface-panel" aria-label={t(msg("Code tasks"))}>
          <Loading fallback={null}>
            <CodeSidebarPanel />
          </Loading>
        </aside>
      </Show>
      <div class="code-surface-main native-bottom-reachability-scroll">
        <Show
          when={selectedId() && job()}
          fallback={
            <div class="code-start" data-panel={panel()}>
              <Show
                when={panel() === "new"}
                fallback={
                  <button
                    type="button"
                    class="code-start-back"
                    onClick={() =>
                      showCodeStartPanel(
                        { uid: uid(), kgID: graph().kgID },
                        "new"
                      )
                    }
                  >
                    <BrandIcon name="back" size={16} />
                    <T>Code</T>
                  </button>
                }
              >
                <Show when={isDesktop()}>
                  <header class="code-start-header">
                    <PageHeading>
                      <T>What should Ditto Code do?</T>
                    </PageHeading>
                    <p>
                      <T>
                        It works in its own sandbox and opens a pull request
                        when it's done.
                      </T>{" "}
                      <button
                        type="button"
                        class="code-link"
                        onClick={() =>
                          showCodeStartPanel(
                            { uid: uid(), kgID: graph().kgID },
                            "computers"
                          )
                        }
                      >
                        <T>Run it on your computers instead</T>
                      </button>
                    </p>
                  </header>
                </Show>
              </Show>
              <CodeStartStatus />
              <Show when={panel() === "new"}>
                <Loading fallback={null}>
                  <CodeGateCard gate={gate} />
                </Loading>
                <Show when={!isDesktop()}>
                  <Loading fallback={null}>
                    <CodeSidebarPanel
                      heading={
                        <PageHeading>
                          <T>Code</T>
                        </PageHeading>
                      }
                    />
                  </Loading>
                </Show>
              </Show>
              <Show when={panel() === "pull-requests"}>
                <PersonalPullRequests />
              </Show>
              <Show when={panel() === "computers"}>
                <PageHeading>
                  <T>Your computers</T>
                </PageHeading>
                <Show when={remoteCodingTasksEnabled()}>
                  <Loading fallback={null}>
                    <CodeTaskLauncher />
                  </Loading>
                </Show>
                <Loading fallback={null}>
                  <DesktopSubscriptionLauncher />
                </Loading>
                <Loading fallback={null}>
                  <CodeConnectedHostsStrip />
                </Loading>
              </Show>
            </div>
          }
        >
          <div class="code-task-view">
            <AgentJobDetail
              fill
              job={job()!}
              canMutate={canMutate(job())}
              onBack={back}
              onApprove={onApprove}
              onDelete={onDelete}
              onCancel={onCancel}
            />
          </div>
        </Show>
        <Show when={hasSavedModelOverride()}>
          <CodeModelCatalogSync onSnapshot={setModelCatalog} />
        </Show>
      </div>
    </section>
  )
}

/**
 * Lazy model-catalog subscriber mounted only when the user actually has a
 * saved per-task model override, so `/code` does not trigger catalog queries
 * on mount while still validating saved overrides against disabled/removed
 * models before `createAgentJob`.
 */
function CodeModelCatalogSync(props: {
  onSnapshot: (snap: { models: readonly LLMModel[]; complete: boolean }) => void
}): JSX.Element {
  const services = useAllServices()
  createEffect(
    () => ({
      models: services.promptModels(),
      complete:
        !services.isLoadingPromptModels() &&
        !services.hasNextPromptModels() &&
        !services.isFetchingNextPromptModels(),
    }),
    (snap) => {
      props.onSnapshot(snap)
    }
  )
  return <></>
}

/**
 * Whether the backend itself answered the start with an error, so no task was
 * created. Gateway errors (502/503/504) come from the proxy in front of it and
 * say nothing about whether the request was handled; anything without a
 * status (a dropped connection, a reply that failed validation) is ambiguous
 * too.
 */
function startRefusedByBackend(err: unknown): boolean {
  if (!(err instanceof DittoHTTPError)) return false
  const { status } = err
  return status >= 400 && status !== 502 && status !== 503 && status !== 504
}

/**
 * The start view's honest progress line: "Starting…" while the request is in
 * flight (the task view opens once Ditto Code accepts it, where its own status
 * takes over), or why the last start ended without a task, with its reference
 * and a retry when sending again is safe.
 */
function CodeStartStatus(): JSX.Element {
  const t = useT()
  return (
    <div class="code-start-status" role="status" aria-live="polite">
      <Show
        when={codeTaskStarting()}
        fallback={
          <Show when={codeTaskStartFailure()}>
            {(failure) => (
              <div
                class="code-start-status-failure"
                data-testid="code-start-failure"
              >
                <p>{failure().message}</p>
                <Show when={failure().ref}>
                  {(ref) => (
                    <p class="code-start-status-ref">
                      <T>Reference</T>: <code>{ref()}</code>
                    </p>
                  )}
                </Show>
                <Show when={failure().retry}>
                  <button
                    type="button"
                    class="code-start-status-retry"
                    onClick={resubmitCodeTask}
                  >
                    <T>Try again</T>
                  </button>
                </Show>
              </div>
            )}
          </Show>
        }
      >
        <p class="code-start-status-pending" data-testid="code-start-pending">
          {t(msg("Starting your task…"))}
        </p>
      </Show>
    </div>
  )
}
