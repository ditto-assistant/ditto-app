import { Component, createMemo, createUniqueId, For, Show } from "solid-js"
import type { JSX } from "@solidjs/web"
import {
  defaultWorkflowOutputRouting,
  WORKFLOW_NOTIFY_ABOUT_MAX,
  type WorkflowDestKind,
  type WorkflowNotifyPolicy,
  type WorkflowOutputRouting,
  type WorkflowOwner,
  type WorkflowWakeMode,
} from "@/api/recipes"
import { Input } from "@/components/ui/input"
import { useArtifactOwnerAgents, useChatAgents } from "@/hooks/useChatAgents"
import { msg, T, useT } from "@/i18n"
import { isMainAgentID, mainAgentVisibleName } from "@/lib/mainAgentIdentity"
import { cn } from "@/lib/utils"
import {
  fieldControl,
  fieldLabel,
  fieldStack,
  helperText,
  insetBox,
} from "./WorkflowActions"

export interface WorkflowOwnershipFieldsProps {
  owner?: WorkflowOwner | null
  outputRouting?: WorkflowOutputRouting | null
  onChangeOwner: (owner: WorkflowOwner) => void
  onChangeRouting: (routing: WorkflowOutputRouting) => void
  /**
   * What applies while the routing carries no interrupt setting: a new workflow
   * is saved as "matters", one from before the setting pushes "every" run, and
   * a proposed update leaves whatever is saved ("keep").
   */
  notifyWhenUnset?: "matters" | "every" | "keep"
  /** Drawn under the interrupt setting: what it would have done lately. */
  notifyReplay?: JSX.Element
  compact?: boolean
  disabled?: boolean
}

export function isWorkflowRoutingValid(
  routing?: WorkflowOutputRouting | null
): boolean {
  if (!routing || routing.destination.kind !== "thread") return true
  return (routing.destination.sessionId ?? "").trim().length > 0
}

/**
 * The inbox wakes no one, and the server refuses a routing that says otherwise.
 * The wake controls are hidden there, so nobody could correct one (DITTO-4490).
 */
function inboxWake(
  wake: WorkflowOutputRouting["wake"] | undefined
): WorkflowOutputRouting["wake"] {
  const outcomes = Object.fromEntries(
    Object.entries(wake?.outcomes ?? {}).filter(
      ([, action]) => action && action !== "wake"
    )
  )
  return {
    mode: "never",
    ...(Object.keys(outcomes).length > 0 ? { outcomes } : {}),
    allowStepOverride: false,
  }
}

export function normalizeWorkflowRouting(
  routing?: WorkflowOutputRouting | null
): WorkflowOutputRouting {
  if (!routing) return defaultWorkflowOutputRouting()
  if (routing.destination?.kind === "inbox") {
    return {
      destination: { kind: "inbox" },
      wake: inboxWake(routing.wake),
      ...(routing.notify ? { notify: routing.notify } : {}),
    }
  }
  return {
    destination: {
      kind: routing.destination?.kind ?? "owner_thread",
      ...(routing.destination?.sessionId
        ? { sessionId: routing.destination.sessionId }
        : {}),
    },
    wake: {
      mode: routing.wake?.mode ?? "on_action_needed",
      ...(routing.wake?.outcomes ? { outcomes: routing.wake.outcomes } : {}),
      ...(routing.wake?.when ? { when: routing.wake.when } : {}),
      allowStepOverride: routing.wake?.allowStepOverride ?? true,
    },
    // Left out when unset: what that means depends on the workflow.
    ...(routing.notify ? { notify: routing.notify } : {}),
  }
}

export function wakeModeLabel(
  mode: string | undefined,
  t: ReturnType<typeof useT>
): string {
  switch (mode) {
    case "always":
      return t(msg("Always wake agent"))
    case "on_non_empty":
      return t(msg("Wake on non-empty result"))
    case "on_failure":
      return t(msg("Wake on failure only"))
    case "never":
      return t(msg("Never wake (post report only)"))
    case "custom":
      return t(msg("Custom wake rule"))
    case "on_action_needed":
    default:
      return t(msg("Wake on action needed"))
  }
}

export function destinationKindLabel(
  kind: string | undefined,
  t: ReturnType<typeof useT>
): string {
  switch (kind) {
    case "thread":
      return t(msg("Specific chat thread"))
    case "inbox":
      return t(msg("Inbox only"))
    case "owner_thread":
    default:
      return t(msg("Owning agent's chat"))
  }
}

/**
 * Shared ownership & output-routing controls used in both the in-chat workflow
 * proposal card (RecipeApprovalCard) and the full WorkflowEditor.
 */
export const WorkflowOwnershipFields: Component<
  WorkflowOwnershipFieldsProps
> = (props) => {
  const t = useT()
  const ownerSelectId = createUniqueId()
  const destSelectId = createUniqueId()
  const sessionInputId = createUniqueId()
  const wakeSelectId = createUniqueId()
  const overrideCheckId = createUniqueId()
  const notifySelectId = createUniqueId()
  const notifyAboutId = createUniqueId()

  // Never suspend: guard `.data` behind `isSuccess`.
  const agentsQuery = useChatAgents({ dittoAgentsOnly: true })

  const currentOwnerId = () => {
    const raw = props.owner?.agentId?.trim() || "main"
    return isMainAgentID(raw) ? "main" : raw
  }
  const routing = createMemo(() =>
    normalizeWorkflowRouting(props.outputRouting)
  )

  const loadedAgents = () =>
    agentsQuery.isSuccess ? (agentsQuery.data?.agents ?? []) : []
  // A saved workflow can belong to an agent that is archived by now. The list
  // above holds active agents only, so its name is looked up on its own.
  const unlistedOwnerIds = createMemo(() => {
    const id = currentOwnerId()
    return !agentsQuery.isSuccess ||
      id === "main" ||
      loadedAgents().some((a) => a.id === id && a.status !== "archived")
      ? []
      : [id]
  })
  const unlistedOwnerQuery = useArtifactOwnerAgents(unlistedOwnerIds)

  const agentOptions = createMemo(() => {
    const loaded = loadedAgents()
    const mainAgent = loaded.find(
      (a) => a.kind === "main" || isMainAgentID(a.id)
    )
    const options: Array<{ id: string; label: string }> = [
      {
        id: "main",
        label: mainAgentVisibleName(mainAgent?.name, t(msg("Ditto"))),
      },
    ]
    const seen = new Set<string>(["main"])
    const specialists = loaded
      .filter(
        (a) =>
          a.status !== "archived" && a.kind !== "main" && !isMainAgentID(a.id)
      )
      .sort((a, b) => a.name.localeCompare(b.name))
    for (const agent of specialists) {
      if (!agent.id || seen.has(agent.id)) continue
      seen.add(agent.id)
      options.push({
        id: agent.id,
        label: agent.name?.trim() || agent.id,
      })
    }
    const selected = currentOwnerId()
    if (selected && !seen.has(selected)) {
      const owner = unlistedOwnerQuery.isSuccess
        ? unlistedOwnerQuery.data?.find((a) => a.id === selected)
        : undefined
      options.push({ id: selected, label: owner?.name?.trim() || selected })
    }
    return options
  })

  // What to go back to when "Inbox only" was a detour.
  let wakeBeforeInbox: WorkflowOutputRouting["wake"] | undefined
  const updateDestinationKind = (kind: WorkflowDestKind) => {
    const cur = routing()
    const wasInbox = cur.destination.kind === "inbox"
    if (kind === "inbox" && !wasInbox) wakeBeforeInbox = cur.wake
    props.onChangeRouting({
      ...cur,
      wake:
        kind === "inbox"
          ? inboxWake(cur.wake)
          : wasInbox
            ? (wakeBeforeInbox ?? defaultWorkflowOutputRouting().wake)
            : cur.wake,
      destination:
        kind === "thread"
          ? { kind, sessionId: cur.destination.sessionId ?? "" }
          : { kind },
    })
  }

  const updateSessionId = (sessionId: string) => {
    const cur = routing()
    props.onChangeRouting({
      ...cur,
      destination: { kind: "thread", sessionId: sessionId.trim() },
    })
  }

  const updateWakeMode = (mode: WorkflowWakeMode) => {
    const cur = routing()
    props.onChangeRouting({
      ...cur,
      wake: {
        ...cur.wake,
        mode,
      },
    })
  }

  const updateAllowStepOverride = (allowStepOverride: boolean) => {
    const cur = routing()
    props.onChangeRouting({
      ...cur,
      wake: {
        ...cur.wake,
        allowStepOverride,
      },
    })
  }

  const notifyWhen = () =>
    routing().notify?.when ?? props.notifyWhenUnset ?? "matters"
  const updateNotify = (next: Partial<WorkflowNotifyPolicy>) => {
    const cur = routing()
    const when = next.when ?? cur.notify?.when ?? "matters"
    const about = next.about ?? cur.notify?.about
    props.onChangeRouting({
      ...cur,
      notify: { when, ...(about ? { about } : {}) },
    })
  }

  return (
    <fieldset
      data-testid="workflow-ownership-fields"
      disabled={props.disabled}
      class={cn(insetBox, props.compact ? "mt-3 space-y-2.5" : "space-y-3")}
    >
      <legend class={cn(fieldLabel, "mb-1")}>
        <T>Owner &amp; output delivery</T>
      </legend>

      <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <div class={fieldStack}>
          <label for={ownerSelectId} class={fieldLabel}>
            <T>Owned by</T>
          </label>
          <select
            id={ownerSelectId}
            data-testid="workflow-owner-select"
            class={fieldControl}
            value={currentOwnerId()}
            onChange={(e) => {
              const agentId = e.currentTarget.value.trim() || "main"
              const prevId = currentOwnerId()
              props.onChangeOwner({
                agentId,
                agentUserId:
                  agentId === prevId ? (props.owner?.agentUserId ?? "") : "",
              })
            }}
          >
            <For each={agentOptions()}>
              {(opt) => (
                <option value={opt.id} selected={opt.id === currentOwnerId()}>
                  {opt.label}
                </option>
              )}
            </For>
          </select>
        </div>

        <div class={fieldStack}>
          <label for={destSelectId} class={fieldLabel}>
            <T>Output destination</T>
          </label>
          <select
            id={destSelectId}
            data-testid="workflow-destination-select"
            class={fieldControl}
            value={routing().destination.kind}
            onChange={(e) =>
              updateDestinationKind(e.currentTarget.value as WorkflowDestKind)
            }
          >
            <option value="owner_thread">
              {t(msg("Owning agent's chat"))}
            </option>
            <option value="thread">{t(msg("Specific chat thread"))}</option>
            <option value="inbox">{t(msg("Inbox only"))}</option>
          </select>
        </div>
      </div>

      <Show when={routing().destination.kind === "thread"}>
        <div class={fieldStack}>
          <label for={sessionInputId} class={fieldLabel}>
            <T>Chat thread ID</T>
          </label>
          <Input
            id={sessionInputId}
            data-testid="workflow-destination-session-input"
            value={routing().destination.sessionId ?? ""}
            onInput={(e) => updateSessionId(e.currentTarget.value)}
            placeholder={t(msg("Paste a thread ID"))}
          />
          <Show when={!isWorkflowRoutingValid(routing())}>
            <p class="text-xs text-destructive" role="alert">
              <T>
                Enter a chat thread ID to route output to a specific thread.
              </T>
            </p>
          </Show>
        </div>
      </Show>

      <Show when={routing().destination.kind !== "inbox"}>
        <div class={fieldStack}>
          <label for={wakeSelectId} class={fieldLabel}>
            <T>Wake owning agent</T>
          </label>
          <select
            id={wakeSelectId}
            data-testid="workflow-wake-mode-select"
            class={fieldControl}
            value={routing().wake.mode}
            onChange={(e) =>
              updateWakeMode(e.currentTarget.value as WorkflowWakeMode)
            }
          >
            <option value="on_action_needed">
              {t(msg("On action needed (approvals, questions & failures)"))}
            </option>
            <option value="on_non_empty">
              {t(msg("On non-empty result"))}
            </option>
            <option value="always">{t(msg("Always"))}</option>
            <option value="on_failure">{t(msg("On failure only"))}</option>
            <option value="never">{t(msg("Never (post report only)"))}</option>
            <Show when={routing().wake.mode === "custom"}>
              <option value="custom">{t(msg("Custom rule"))}</option>
            </Show>
          </select>
        </div>

        <Show when={!props.compact}>
          <label
            for={overrideCheckId}
            class="flex items-start gap-2 text-xs text-muted-foreground"
          >
            <input
              id={overrideCheckId}
              data-testid="workflow-wake-override-checkbox"
              type="checkbox"
              class="mt-0.5 rounded border-border"
              checked={routing().wake.allowStepOverride !== false}
              onChange={(e) => updateAllowStepOverride(e.currentTarget.checked)}
            />
            <span>
              <T>
                Let workflow steps decide whether to wake the agent based on
                what they find
              </T>
            </span>
          </label>
        </Show>
      </Show>

      <div class={fieldStack}>
        <label for={notifySelectId} class={fieldLabel}>
          <T>Interrupt me</T>
        </label>
        <select
          id={notifySelectId}
          data-testid="workflow-notify-select"
          class={fieldControl}
          value={notifyWhen()}
          onChange={(e) => {
            const when = e.currentTarget.value
            if (when === "every" || when === "matters" || when === "never")
              updateNotify({ when })
          }}
        >
          <Show when={notifyWhen() === "keep"}>
            <option value="keep">{t(msg("As it is set now"))}</option>
          </Show>
          <option value="matters">{t(msg("Only when it matters"))}</option>
          <option value="every">{t(msg("Every run"))}</option>
          <option value="never">{t(msg("Never"))}</option>
        </select>
        <Show when={notifyWhen() === "matters"}>
          <label for={notifyAboutId} class="sr-only">
            <T>What matters to you</T>
          </label>
          <Input
            id={notifyAboutId}
            data-testid="workflow-notify-about-input"
            value={routing().notify?.about ?? ""}
            maxlength={WORKFLOW_NOTIFY_ABOUT_MAX}
            onInput={(e) => updateNotify({ about: e.currentTarget.value })}
            placeholder={t(
              msg("What matters? For example: a flight under $400 (optional)")
            )}
          />
        </Show>
        <p class={helperText}>
          <T>
            For runs that start on their own. Every run is still in your
            notifications, and failures, questions and approvals always reach
            you.
          </T>
        </p>
        {props.notifyReplay}
      </div>

      <p class={helperText}>
        <T>
          Approvals and questions go directly to the owning agent's chat so you
          can decide inline.
        </T>
      </p>
    </fieldset>
  )
}
