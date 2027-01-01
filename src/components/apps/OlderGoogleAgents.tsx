import { useQueryClient } from "@tanstack/solid-query"
import { CheckCircle2, Loader2 } from "lucide-solid"
import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  createUniqueId,
  For,
  onCleanup,
  Show,
} from "solid-js"
import type { ComposioApp } from "@/api/composio"
import {
  moveAgentGoogleTools,
  type OlderGoogleAgent,
  olderGoogleUsesPath,
  OlderGoogleUsesSchema,
} from "@/api/googleMove"
import { useAuth } from "@/hooks/useAuth"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { toUserFacingError } from "@/lib/errors"
import { GOOGLE_SUPER_SLUG } from "@/lib/googleProductMentions"
import { queryData } from "@/lib/queryData"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { getErrorCode } from "@/types/errors"
import { Button } from "../ui/button"
import {
  googleAccountName,
  googleMoveTarget,
  googleProductName,
} from "./OlderGoogleUses"

type Progress =
  | { step: "moving" }
  | { step: "moved"; left: boolean }
  | { step: "stopped"; reason: string }

/**
 * The person's agents whose list of tools names older Google ones, each with a
 * button that renames them. Only the list changes: what waits for approval
 * still waits, and connections are left alone.
 */
export const OlderGoogleAgents: Component<{
  open: boolean
  apps: readonly ComposioApp[]
}> = (props) => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const { requestConfirmation } = useConfirmationDialog()
  const headingId = createUniqueId()
  const [progress, setProgress] = createSignal<Record<string, Progress>>({})
  // Moved here, so a row stays to say so after the list no longer has it.
  const [moved, setMoved] = createSignal<readonly OlderGoogleAgent[]>([])
  let disposed = false
  onCleanup(() => {
    disposed = true
  })

  // Another person's rows don't carry over.
  createEffect(
    () => user()?.uid,
    (uid, previous) => {
      if (previous === undefined || uid === previous) return
      setProgress({})
      setMoved([])
    }
  )

  const hasTarget = (agent: OlderGoogleAgent) =>
    !!googleMoveTarget(agent, props.apps, true)
  // Several sign-ins and none the default: the row asks for one, because an
  // agent can't be told which account to use.
  const needsDefault = () =>
    (props.apps
      .find((app) => app.slug === GOOGLE_SUPER_SLUG)
      ?.connections.filter((connection) => connection.status === "ACTIVE")
      .length ?? 0) > 1
  const listed = (agent: OlderGoogleAgent) =>
    !agent.template && (hasTarget(agent) || needsDefault())
  // The same key and schema as OlderGoogleUses, so this is one request.
  const query = useDittoQuery({
    queryKey: ["older-google-uses"],
    url: olderGoogleUsesPath,
    schema: OlderGoogleUsesSchema,
    enabled: () => props.open,
    staleTime: 0,
  })
  const rows = createMemo(() => {
    const agents = (queryData(query)?.agents ?? []).filter(listed)
    const done = moved().filter((m) => !agents.some((a) => a.id === m.id))
    return [...agents, ...done]
  })

  const mark = (id: string, next: Progress) =>
    setProgress((all) => ({ ...all, [id]: next }))

  const move = async (agent: OlderGoogleAgent) => {
    const uid = user()?.uid
    const target = googleMoveTarget(agent, props.apps, true)
    const moving = () => progress()[agent.id]?.step === "moving"
    if (!uid || !target || moving()) return
    if (!target.sure) {
      const account = googleAccountName(target.connection, t)
      const agreed = await requestConfirmation({
        title: t(msg("Move to {{name}}"), { name: account }),
        content: t(
          msg(
            "Ditto can't confirm that “{{workflow}}” uses this Google account today. After the move, it reads and writes in {{account}}."
          ),
          { workflow: agent.name, account }
        ),
        confirmLabel: t(msg("Move")),
      })
      if (!agreed || disposed || moving() || user()?.uid !== uid) return
    }
    track("apps", { action: "google_move_agent" })
    mark(agent.id, { step: "moving" })
    const result = await moveAgentGoogleTools(
      uid,
      agent.id,
      target.connection.id
    )
    if (disposed || user()?.uid !== uid) return
    if (result.err) {
      mark(agent.id, {
        step: "stopped",
        reason:
          getErrorCode(result.err) === "google_move_by_hand"
            ? t(
                msg(
                  "These tools have no match on your one Google sign-in, so they stay on the older connection."
                )
              )
            : toUserFacingError(result.err, t, {
                operation: t(msg("Couldn't move this agent")),
              }).message,
      })
      return
    }
    setMoved((all) => [...all, agent])
    mark(agent.id, { step: "moved", left: result.ok.left.length > 0 })
    void queryClient.invalidateQueries({ queryKey: ["older-google-uses"] })
    void queryClient.invalidateQueries({ queryKey: ["agent-tools"] })
    void queryClient.invalidateQueries({ queryKey: ["chatAgents"] })
  }

  return (
    <Show when={rows().length > 0}>
      <section class="space-y-2" aria-labelledby={headingId}>
        <h3 id={headingId} class="font-medium">
          <T>Agents on older connections</T>
        </h3>
        <p class="text-sm text-muted-foreground">
          <T>
            Move an agent's tools to your one Google sign-in. Tools that wait
            for your approval still wait for it.
          </T>
        </p>
        <div class="divide-y divide-border overflow-hidden rounded-lg border border-border">
          <For each={rows()} keyed={(agent) => agent.id}>
            {(agent) => (
              <OlderGoogleAgentRow
                agent={agent()}
                progress={progress()[agent().id]}
                blocked={!hasTarget(agent())}
                onMove={() => void move(agent())}
              />
            )}
          </For>
        </div>
      </section>
    </Show>
  )
}

const OlderGoogleAgentRow: Component<{
  agent: OlderGoogleAgent
  progress?: Progress
  /** No default Google account to move to yet. */
  blocked: boolean
  onMove: () => void
}> = (props) => {
  const t = useT()
  const working = () => props.progress?.step === "moving"
  const status = () => {
    if (props.progress?.step !== "moved")
      return props.agent.products.map(googleProductName).join(", ")
    return props.progress.left
      ? t(msg("Moved. Tools without a match stay on the older connection."))
      : t(msg("Moved to your one Google sign-in"))
  }
  const stopped = () =>
    props.progress?.step === "stopped" ? props.progress.reason : ""

  return (
    <div class="flex items-center gap-3 p-3">
      <div class="min-w-0 flex-1" aria-live="polite">
        <span class="block truncate text-sm font-medium text-foreground">
          {props.agent.name}
        </span>
        <span class="block text-xs text-muted-foreground">{status()}</span>
        <Show when={props.blocked && !props.progress}>
          <span class="block text-xs text-foreground">
            <T>Choose a default Google account first, then move this agent.</T>
          </span>
        </Show>
        <Show when={stopped()}>
          <span class="block text-xs text-destructive [overflow-wrap:anywhere]">
            {stopped()}
          </span>
        </Show>
      </div>
      <Show
        when={props.progress?.step !== "moved"}
        fallback={
          <CheckCircle2
            class="h-4 w-4 shrink-0 text-[var(--status-positive)]"
            aria-hidden="true"
          />
        }
      >
        <Button
          type="button"
          variant="outline"
          class="min-h-11 shrink-0"
          disabled={working() || props.blocked}
          aria-label={t(msg("Move {{name}}"), { name: props.agent.name })}
          onClick={() => props.onMove()}
        >
          <Show when={working()}>
            <Loader2 class="h-4 w-4 animate-spin" aria-hidden="true" />
          </Show>
          <Show when={stopped()} fallback={<T>Move</T>}>
            <T>Try again</T>
          </Show>
        </Button>
      </Show>
    </div>
  )
}
