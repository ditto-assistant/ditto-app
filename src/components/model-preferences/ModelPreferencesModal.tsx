import { RotateCcw } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { MAIN_AGENT_ID } from "@/api/modelPolicy"
import { ModelPicker } from "@/components/model-picker/ModelPicker"
import { Button } from "@/components/ui/button"
import { ThemedSelect } from "@/components/ui/themed-select"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useModelPolicy } from "@/hooks/useModelPolicy"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"

/**
 * Settings → Models: the full {@link ModelPicker} bound to the Main agent's
 * policy (the account-wide default), with an agent switcher so any chat
 * agent's override can be edited or reset from the same page.
 */
const ModelPreferencesModal: Component = () => {
  const t = useT()
  const [agentId, setAgentId] = createSignal(MAIN_AGENT_ID)
  const policy = useModelPolicy(agentId)
  const agents = useChatAgents()

  const agentOptions = createMemo(() => {
    const options = [{ value: MAIN_AGENT_ID, label: t(msg("Main agent")) }]
    if (!agents.isSuccess) return options
    for (const agent of agents.data?.agents ?? []) {
      if (!agent.id || agent.id === MAIN_AGENT_ID || agent.kind === "main") {
        continue
      }
      options.push({
        value: agent.id,
        label: agent.name.trim() || t(msg("Untitled agent")),
      })
    }
    return options
  })

  // If the selected agent disappears (deleted, graph switch) fall back to Main.
  const selectedAgentId = () =>
    agentOptions().some((option) => option.value === agentId())
      ? agentId()
      : MAIN_AGENT_ID

  const isMain = () => selectedAgentId() === MAIN_AGENT_ID

  return (
    <div
      class="flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
      data-model-preferences="true"
    >
      <ModelPicker
        variant="full"
        value={policy.policy()}
        onChange={(next) => {
          track("settings", {
            action: "update",
            context: isMain() ? "model" : "agent-model-policy",
          })
          policy.update(next)
        }}
        pendingModel={policy.pendingModel()}
        scrollGuard={false}
        class="min-h-0 flex-1"
        idPrefix="settings-model-picker"
        header={
          <Show when={agentOptions().length > 1}>
            <div
              class="flex flex-wrap items-center gap-2 border-b px-3 py-2"
              data-model-policy-agent-switcher="true"
            >
              <label
                for="settings-model-picker-agent"
                class="text-xs font-medium text-muted-foreground"
              >
                <T>Applies to</T>
              </label>
              <ThemedSelect
                id="settings-model-picker-agent"
                value={selectedAgentId()}
                options={agentOptions()}
                onChange={setAgentId}
                class="h-8 w-auto min-w-[10rem] text-xs"
                aria-label={t(msg("Agent whose models you are editing"))}
              />
              <Show when={!isMain()}>
                <span class="text-[11px] text-muted-foreground">
                  {policy.inherited()
                    ? t(msg("Inherits the main agent setup"))
                    : t(msg("Custom setup for this agent"))}
                </span>
                <Show when={!policy.inherited()}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    class="ml-auto h-7 gap-1 px-2 text-xs"
                    disabled={policy.isResetting()}
                    onClick={() => policy.reset()}
                    data-model-policy-reset="true"
                  >
                    <RotateCcw class="h-3.5 w-3.5" aria-hidden="true" />
                    <T>Use main setup</T>
                  </Button>
                </Show>
              </Show>
            </div>
          </Show>
        }
      />
    </div>
  )
}

/** @public - Used by Settings modal Models tab */
export default ModelPreferencesModal
