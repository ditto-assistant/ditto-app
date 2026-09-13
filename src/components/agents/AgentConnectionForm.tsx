import { createMemo, For, Show } from "solid-js"
import {
  type ChatAgent,
  CONNECTION_DURATIONS,
  type ConnectionDuration,
  SESSION_COOLDOWNS,
  type SessionCooldown,
} from "@/api/chatAgents"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { ThemedSelect } from "@/components/ui/themed-select"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"

/** Sentinel agent id meaning "create a new agent with `newAgentName`". */
export const NEW_AGENT_ID = "__new__"
/** The user's Main Agent. */
export const MAIN_AGENT_ID = "main"

export interface AgentConnectionValue {
  /** Existing agent id, `MAIN_AGENT_ID`, or `NEW_AGENT_ID`. */
  agentId: string
  /** Name for the agent created when `agentId === NEW_AGENT_ID`. */
  newAgentName: string
  /** Display name of the connection (key / grant). */
  name: string
  duration: ConnectionDuration
  cooldownSeconds: SessionCooldown
}

export function defaultAgentConnectionValue(
  overrides: Partial<AgentConnectionValue> = {}
): AgentConnectionValue {
  return {
    agentId: MAIN_AGENT_ID,
    newAgentName: "",
    name: "",
    duration: "1mo",
    cooldownSeconds: 600,
    ...overrides,
  }
}

/** The agent fields a connection request carries, from a form value. */
export function agentTargetFor(
  value: AgentConnectionValue
):
  | { agentId: string; newAgentName?: undefined }
  | { agentId?: undefined; newAgentName: string } {
  if (value.agentId === NEW_AGENT_ID) {
    return { newAgentName: value.newAgentName.trim() }
  }
  return { agentId: value.agentId }
}

/** True when the value can be submitted. */
export function agentConnectionValueValid(
  value: AgentConnectionValue
): boolean {
  if (value.agentId === NEW_AGENT_ID)
    return value.newAgentName.trim().length > 0
  return value.agentId.trim().length > 0
}

export function durationLabel(d: ConnectionDuration) {
  switch (d) {
    case "1h":
      return msg("1 hour")
    case "8h":
      return msg("8 hours")
    case "1d":
      return msg("1 day")
    case "1w":
      return msg("1 week")
    case "1mo":
      return msg("1 month")
    case "3mo":
      return msg("3 months")
    case "6mo":
      return msg("6 months")
    case "1y":
      return msg("1 year")
    case "never":
      return msg("Never expires")
  }
}

export function cooldownLabel(seconds: SessionCooldown) {
  switch (seconds) {
    case 300:
      return msg("5 minutes")
    case 600:
      return msg("10 minutes")
    case 1800:
      return msg("30 minutes")
  }
}

/** Agents a connection may attach to: chat agents and the Main Agent only. */
function attachableAgents(agents: ChatAgent[] | undefined): ChatAgent[] {
  return (agents ?? []).filter(
    (a) =>
      a.status === "active" &&
      a.id !== MAIN_AGENT_ID &&
      (a.kind === "chat" || a.kind === "mcp" || a.kind === "main")
  )
}

/**
 * Picks the agent an external connection writes into: the Main Agent, one of
 * the user's agents, or a new agent named inline. Shared by the MCP key form,
 * the OAuth consent screen and the connection settings.
 */
export function ConnectionAgentPicker(props: {
  id?: string
  value: string
  newAgentName: string
  agents: ChatAgent[] | undefined
  onAgent: (agentId: string) => void
  onNewAgentName: (name: string) => void
  disabled?: boolean
}) {
  const t = useT()
  const options = createMemo(() => [
    { value: MAIN_AGENT_ID, label: t(msg("Main Agent")) },
    ...attachableAgents(props.agents).map((a) => ({
      value: a.id,
      label: a.name || t(msg("Untitled agent")),
    })),
    { value: NEW_AGENT_ID, label: t(msg("New agent…")) },
  ])
  return (
    <div class="space-y-2">
      <ThemedSelect
        id={props.id}
        value={props.value}
        options={options()}
        onChange={props.onAgent}
        aria-label={t(msg("Agent"))}
      />
      <Show when={props.value === NEW_AGENT_ID}>
        <Input
          aria-label={t(msg("New agent name"))}
          placeholder={t(msg("Agent name"))}
          value={props.newAgentName}
          disabled={props.disabled}
          onInput={(e) => props.onNewAgentName(e.currentTarget.value)}
        />
      </Show>
    </div>
  )
}

/**
 * The fields every external connection shares — which agent it writes into,
 * what to call it, how long it lives and how long a burst of tool activity
 * counts as one session — so MCP keys, OAuth grants and connection settings
 * render and validate identically.
 */
export function AgentConnectionForm(props: {
  idPrefix: string
  value: AgentConnectionValue
  onChange: (value: AgentConnectionValue) => void
  agents: ChatAgent[] | undefined
  /** Duration choices to offer (default: all). */
  durations?: readonly ConnectionDuration[]
  /** Hide the connection-name field (e.g. the name comes from elsewhere). */
  hideName?: boolean
  namePlaceholder?: string
  showCooldown?: boolean
  showAgent?: boolean
  disabled?: boolean
  class?: string
}) {
  const t = useT()
  const set = (patch: Partial<AgentConnectionValue>) =>
    props.onChange({ ...props.value, ...patch })
  const durations = () => props.durations ?? CONNECTION_DURATIONS

  return (
    <div class={cn("space-y-4", props.class)}>
      <Show when={props.showAgent !== false}>
        <div class="space-y-1">
          <Label for={`${props.idPrefix}-agent`}>
            <T>Writes into agent</T>
          </Label>
          <ConnectionAgentPicker
            id={`${props.idPrefix}-agent`}
            value={props.value.agentId}
            newAgentName={props.value.newAgentName}
            agents={props.agents}
            disabled={props.disabled}
            onAgent={(agentId) => set({ agentId })}
            onNewAgentName={(newAgentName) => set({ newAgentName })}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              Each burst of activity becomes its own thread inside this agent.
            </T>
          </p>
        </div>
      </Show>
      <Show when={!props.hideName}>
        <div class="space-y-1">
          <Label for={`${props.idPrefix}-name`}>
            <T>Connection name</T>
          </Label>
          <Input
            id={`${props.idPrefix}-name`}
            value={props.value.name}
            disabled={props.disabled}
            placeholder={props.namePlaceholder ?? t(msg("e.g. Claude Desktop"))}
            onInput={(e) => set({ name: e.currentTarget.value })}
          />
        </div>
      </Show>
      <div class="space-y-1">
        <Label>
          <T>Expires</T>
        </Label>
        <div
          class="flex flex-wrap gap-1"
          role="group"
          aria-label={t(msg("Expires"))}
        >
          <For each={durations()}>
            {(d) => (
              <Button
                type="button"
                size="sm"
                variant={props.value.duration === d ? "secondary" : "ghost"}
                aria-pressed={props.value.duration === d}
                disabled={props.disabled}
                onClick={() => set({ duration: d })}
              >
                {t(durationLabel(d))}
              </Button>
            )}
          </For>
        </div>
      </div>
      <Show when={props.showCooldown !== false}>
        <div class="space-y-1">
          <Label for={`${props.idPrefix}-cooldown`}>
            <T>Session ends after</T>
          </Label>
          <ThemedSelect
            id={`${props.idPrefix}-cooldown`}
            value={String(props.value.cooldownSeconds)}
            options={SESSION_COOLDOWNS.map((s) => ({
              value: String(s),
              label: t(cooldownLabel(s)),
            }))}
            onChange={(v) =>
              set({ cooldownSeconds: Number(v) as SessionCooldown })
            }
            aria-label={t(msg("Session ends after"))}
          />
          <p class="text-xs text-muted-foreground">
            <T>
              Idle time after which the next tool call starts a new thread. The
              finished thread is named automatically.
            </T>
          </p>
        </div>
      </Show>
    </div>
  )
}

export default AgentConnectionForm
