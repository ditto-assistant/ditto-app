import { useQueryClient } from "@tanstack/solid-query"
import { RotateCcw } from "lucide-solid"
import { Component, createMemo, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { ChatAgent } from "@/api/chatAgents"
import { MAIN_AGENT_ID, type ModelPolicy } from "@/api/modelPolicy"
import { AgentPicker } from "@/components/agents/AgentPicker"
import { ModelPicker } from "@/components/model-picker/ModelPicker"
import { createPolicyFanOut } from "@/components/model-preferences/policyFanOut"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import {
  modelPolicyQueryKey,
  useModelPolicy,
  useSaveAgentModelPolicy,
} from "@/hooks/useModelPolicy"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"

const isLiveAgent = (agent: ChatAgent) =>
  !!agent.id && agent.status !== "archived" && agent.status !== "deleted"

/**
 * Settings → Models: the full {@link ModelPicker} bound to the Main agent's
 * policy (the account-wide default), with an "Applies to" {@link AgentPicker}
 * so any set of agents can be edited from the same page. The picker below
 * edits the FIRST selected agent's policy; with several selected, every
 * change is also written to the other agents (bounded fan-out, one toast).
 */
const ModelPreferencesModal: Component = () => {
  const t = useT()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const agents = useChatAgents()
  const savePolicy = useSaveAgentModelPolicy()
  const [selectedAgentIds, setSelectedAgentIds] = createSignal<string[]>([
    MAIN_AGENT_ID,
  ])

  const liveAgents = createMemo<ChatAgent[]>(() =>
    agents.isSuccess ? (agents.data?.agents ?? []).filter(isLiveAgent) : []
  )
  const hasOtherAgents = () =>
    liveAgents().some((a) => a.id !== MAIN_AGENT_ID && a.kind !== "main")

  // Agents that disappear (deleted, graph switch) drop out of the selection;
  // it never goes empty, Main is the floor.
  const selection = createMemo<string[]>(() => {
    const ids = selectedAgentIds()
    if (!agents.isSuccess) return ids
    const known = new Set(liveAgents().map((a) => a.id))
    const kept = ids.filter((id) => id === MAIN_AGENT_ID || known.has(id))
    return kept.length > 0 ? kept : [MAIN_AGENT_ID]
  })
  const primaryAgentId = () => selection()[0]
  const policy = useModelPolicy(primaryAgentId)
  const isMain = () => primaryAgentId() === MAIN_AGENT_ID
  const isMulti = () => selection().length > 1

  const fanOut = createPolicyFanOut({
    save: savePolicy,
    onSettled: ({ ok, failed }) => {
      const uid = user()?.uid
      for (const id of [...ok, ...failed]) {
        queryClient.invalidateQueries({
          queryKey: modelPolicyQueryKey(uid, id),
        })
      }
      // +1 for the primary agent, saved through useModelPolicy.
      const total = ok.length + failed.length + 1
      if (failed.length > 0) {
        toast.error(
          t(
            msg(
              "Could not save the model setup for {{failed}} of {{count}} agents"
            ),
            {
              failed: failed.length,
              count: total,
            }
          )
        )
      } else {
        toast.success(
          t(msg("Saved the model setup for {{count}} agents"), { count: total })
        )
      }
    },
  })

  const applyChange = (next: ModelPolicy) => {
    track("settings", {
      action: "update",
      context: isMain() ? "model" : "agent-model-policy",
    })
    const others = selection().slice(1)
    policy.update(next)
    if (others.length > 0) fanOut.queue(next, others)
  }

  return (
    <div
      class="flex h-full w-full flex-col overflow-hidden bg-background text-foreground"
      data-model-preferences="true"
    >
      <ModelPicker
        variant="full"
        value={policy.policy()}
        onChange={applyChange}
        pendingModel={policy.pendingModel()}
        class="min-h-0 flex-1"
        idPrefix="settings-model-picker"
        header={
          <Show when={hasOtherAgents()}>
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
              <AgentPicker
                id="settings-model-picker-agent"
                mode="multi"
                value={selection()}
                onChange={(ids) =>
                  setSelectedAgentIds(ids.length > 0 ? ids : [MAIN_AGENT_ID])
                }
                class="h-8 w-auto min-w-[10rem] max-w-full text-xs"
                aria-label={t(msg("Agents whose models you are editing"))}
              />
              <Show when={isMulti()}>
                <span
                  class="text-[11px] text-muted-foreground"
                  data-model-policy-multi-hint="true"
                >
                  {t(msg("Every change here saves to each selected agent"))}
                </span>
              </Show>
              <Show when={!isMulti() && !isMain()}>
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
