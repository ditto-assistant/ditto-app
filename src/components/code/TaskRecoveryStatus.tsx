import { createSignal, Show } from "solid-js"
import {
  type AgentJob,
  downloadTaskRecovery,
  resumeCodeTask,
} from "@/api/agentJobs"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { useAuth } from "@/hooks/useAuth"
import { invalidateAgentJobScope } from "@/hooks/useAgentJobs"
import { msg, T, useT, Var } from "@/i18n"
import { downloadBlob } from "@/lib/artifactDownloads"
import { formatMessageCost, weeklyChargeParts } from "@/lib/billingFormat"
import { AuthRequiredError } from "@/types/errors"
import { notifyError } from "@/lib/errors"
import { openCodeTask } from "./codeModeState"

// The server's codes for a run that never got going: the handoff failed, the
// runner never launched, or it never reported in. Nothing ran, so the honest
// next step is to start again, not to recover saved work.
const START_FAILURE_CODES = new Set([
  "DISPATCH_FAILED",
  "EXECUTION_START_FAILED",
  "RUNNER_START_FAILED",
])

export function TaskRecoveryStatus(props: {
  job: AgentJob
  canMutate?: boolean
}) {
  const { user } = useAuth()
  const t = useT()
  const surfaces = useSurfaceCoordinator()
  const [resuming, setResuming] = createSignal(false)
  const [downloading, setDownloading] = createSignal(false)
  let resumePending = false
  let downloadPending = false
  const resume = async () => {
    const uid = user()?.uid
    if (resumePending) return
    if (!uid) {
      notifyError(new AuthRequiredError(), t, {
        operation: t(msg("Couldn't resume the task")),
      })
      return
    }
    resumePending = true
    setResuming(true)
    try {
      const next = await resumeCodeTask(uid, props.job.id, props.job.kgId)
      invalidateAgentJobScope(uid, props.job.kgId, props.job.id)
      openCodeTask(next, { uid, kgID: props.job.kgId }, surfaces)
    } catch (error) {
      notifyError(error, t, { operation: t(msg("Couldn't resume the task")) })
    } finally {
      resumePending = false
      setResuming(false)
    }
  }
  const download = async () => {
    if (downloadPending) return
    downloadPending = true
    setDownloading(true)
    try {
      const blob = await downloadTaskRecovery(props.job)
      downloadBlob(blob, `workspace-${props.job.id.slice(0, 8)}.tar.gz`)
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't download saved work")),
      })
    } finally {
      downloadPending = false
      setDownloading(false)
    }
  }
  const hours = () =>
    (Math.max(0, props.job.timeoutSeconds - 600) / 3600).toFixed(1)
  return (
    <div
      class="flex flex-wrap items-center gap-2 text-xs"
      data-testid="task-recovery-status"
    >
      <span>
        <T>
          Runtime limit: <Var>{hours()}</Var> hours
        </T>
      </span>
      <Show
        when={props.job.taskUsage}
        fallback={
          <span>
            <T>Spending unavailable</T>
          </span>
        }
      >
        {(usage) => (
          <>
            <span>
              <T>
                Spent:{" "}
                <Var>
                  {usage().weekly
                    ? weeklyChargeParts(
                        {
                          planShare: usage().planShare ?? 0,
                          walletCredits: usage().walletCredits,
                        },
                        t
                      ).join(" + ")
                    : formatMessageCost(usage().billedDittoTokens)}
                </Var>
              </T>
            </span>
            <span>
              <T>
                Elapsed: <Var>{Math.floor(usage().runtimeSeconds / 60)}</Var>{" "}
                min
              </T>
            </span>
            <Show when={usage().usageUnknown}>
              <span>
                <T>Usage incomplete; spending may increase</T>
              </span>
            </Show>
          </>
        )}
      </Show>
      <Show when={START_FAILURE_CODES.has(props.job.errorCode ?? "")}>
        <span role="status">
          <T>This task didn't start. Nothing ran, so you can start it again.</T>
        </span>
      </Show>
      <Show when={props.job.errorCode === "TIMEOUT"}>
        <span>
          <T>Task timed out</T>
        </span>
      </Show>
      <Show when={props.job.recovery?.savedAt}>
        {(savedAt) => (
          <span>
            <T>
              Work saved: <Var>{new Date(savedAt()).toLocaleString()}</Var>
            </T>
          </span>
        )}
      </Show>
      <Show when={props.job.recovery?.errorAt}>
        <span role="status">
          <T>The latest save failed. Resume uses the last saved checkpoint.</T>
        </span>
      </Show>
      <Show when={props.job.canResume && props.canMutate !== false}>
        <button
          class="code-task-bar-button"
          type="button"
          disabled={resuming()}
          onClick={() => void resume()}
          data-testid="code-task-resume"
        >
          <Show when={resuming()} fallback={<T>Resume task</T>}>
            <T>Resuming…</T>
          </Show>
        </button>
      </Show>
      <Show when={props.job.workspaceArchiveUrl && props.job.recovery?.savedAt}>
        <button
          type="button"
          class="code-task-bar-button"
          disabled={downloading()}
          onClick={() => void download()}
        >
          <T>Download saved work</T>
        </button>
      </Show>
      <Show when={props.job.recoveryIssue}>
        <span role="status">{props.job.recoveryIssue}</span>
      </Show>
    </div>
  )
}
