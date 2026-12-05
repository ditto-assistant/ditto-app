import {
  Component,
  createEffect,
  createMemo,
  createUniqueId,
  For,
  Show,
} from "solid-js"
import {
  defaultWorkflowOutputRouting,
  type WorkflowDestKind,
  type WorkflowOutputRouting,
  type WorkflowOwner,
  type WorkflowWakeMode,
} from "@/api/recipes"
import { Input } from "@/components/ui/input"
import { useChatAgents } from "@/hooks/useChatAgents"
import { msg, T, useT } from "@/i18n"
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
  compact?: boolean
  disabled?: boolean
}

export function normalizeWorkflowRouting(
  routing?: WorkflowOutputRouting | null
): WorkflowOutputRouting {
  if (!routing) return defaultWorkflowOutputRouting()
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

  // Never suspend: guard `.data` behind `isSuccess`.
  const agentsQuery = useChatAgents({ dittoAgentsOnly: true })

  const currentOwnerId = () => props.owner?.agentId?.trim() || "main"
  let ownerSelectRef: HTMLSelectElement | undefined
  const routing = createMemo(() =>
    normalizeWorkflowRouting(props.outputRouting)
  )

  const agentOptions = createMemo(() => {
    const loaded = agentsQuery.isSuccess ? (agentsQuery.data?.agents ?? []) : []
    const mainAgent = loaded.find((a) => a.kind === "main" || a.id === "main")
    const options: Array<{ id: string; label: string }> = [
      {
        id: "main",
        label: mainAgent?.name?.trim() || t(msg("Main Agent")),
      },
    ]
    const seen = new Set<string>(["main"])
    const specialists = loaded
      .filter(
        (a) => a.status !== "archived" && a.kind !== "main" && a.id !== "main"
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
      options.push({ id: selected, label: selected })
    }
    return options
  })

  // Re-sync the select element's displayed value whenever async options arrive
  // so a specialist owner never snaps visually to "Main Agent".
  createEffect(
    () => ({ options: agentOptions(), value: currentOwnerId() }),
    ({ value }) => {
      if (ownerSelectRef && ownerSelectRef.value !== value) {
        ownerSelectRef.value = value
      }
    }
  )

  const updateDestinationKind = (kind: WorkflowDestKind) => {
    const cur = routing()
    props.onChangeRouting({
      destination:
        kind === "thread"
          ? { kind, sessionId: cur.destination.sessionId ?? "" }
          : { kind },
      wake: cur.wake,
    })
  }

  const updateSessionId = (sessionId: string) => {
    const cur = routing()
    props.onChangeRouting({
      destination: { kind: "thread", sessionId },
      wake: cur.wake,
    })
  }

  const updateWakeMode = (mode: WorkflowWakeMode) => {
    const cur = routing()
    props.onChangeRouting({
      destination: cur.destination,
      wake: {
        ...cur.wake,
        mode,
      },
    })
  }

  const updateAllowStepOverride = (allowStepOverride: boolean) => {
    const cur = routing()
    props.onChangeRouting({
      destination: cur.destination,
      wake: {
        ...cur.wake,
        allowStepOverride,
      },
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
            ref={ownerSelectRef}
            id={ownerSelectId}
            data-testid="workflow-owner-select"
            class={fieldControl}
            value={currentOwnerId()}
            onChange={(e) => {
              const agentId = e.currentTarget.value.trim() || "main"
              props.onChangeOwner({
                agentId,
                agentUserId: props.owner?.agentUserId ?? "",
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

      <p class={helperText}>
        <T>
          Approvals and questions go directly to the owning agent's chat so you
          can decide inline.
        </T>
      </p>
    </fieldset>
  )
}
