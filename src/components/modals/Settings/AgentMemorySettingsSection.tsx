import { createMemo, createSignal, For, Show } from "solid-js"
import { ChevronDown, ChevronRight } from "@/components/shell/AppIcons"
import {
  AgentMemorySettingsFields,
  type ConnectedChatAppOption,
} from "@/components/agents/AgentMemorySettingsFields"
import { useChatAgents, useUpdateChatAgent } from "@/hooks/useChatAgents"
import { useConnectorConnections } from "@/hooks/useConnectorMessages"
import { msg, T, useT } from "@/i18n"
import { mainAgentDisplayName } from "@/lib/mainAgentIdentity"
import {
  type AgentMemorySettings,
  readChatAppRecallPreference,
  readMemoryRecallPreference,
  resolveAgentMemorySettings,
} from "@/lib/memorySourcePreferences"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"

/**
 * Per-agent memory & connected-app context section rendered inside Settings → Apps.
 * Each agent owns its own automatic recall & cross-Space chat app toggles and can
 * also update them for itself in chat with owner approval.
 */
export function AgentMemorySettingsSection() {
  const t = useT()
  const agentsQuery = useChatAgents()
  const connections = useConnectorConnections()
  const updateAgent = useUpdateChatAgent()
  const [expandedId, setExpandedId] = createSignal<string | null>(null)
  const [savingId, setSavingId] = createSignal<string | null>(null)

  const chatApps = createMemo<ConnectedChatAppOption[]>(() => {
    const seen = new Set<string>()
    const out: ConnectedChatAppOption[] = []
    for (const connection of queryData(connections) ?? []) {
      if (connection.status !== "active") continue
      const provider = connection.provider.trim().toLowerCase()
      if (!provider || seen.has(provider)) continue
      seen.add(provider)
      out.push({
        provider,
        label:
          connection.name ||
          provider.charAt(0).toUpperCase() + provider.slice(1),
        logoKey: connection.logoKey || provider,
      })
    }
    return out
  })

  const activeAgents = createMemo(() =>
    (queryData(agentsQuery)?.agents ?? []).filter(
      (agent) => agent.status === "active"
    )
  )

  const agentSummary = (settings: AgentMemorySettings): string => {
    if (!settings.automaticRecall) return t(msg("Recall off"))
    if (settings.chatAppRecall.mode === "all") {
      return t(msg("Recall on · All connected chats"))
    }
    if (
      settings.chatAppRecall.mode === "custom" &&
      settings.chatAppRecall.providers.length > 0
    ) {
      return t(msg("Recall on · {{count}} apps"), {
        count: settings.chatAppRecall.providers.length,
      })
    }
    return t(msg("Recall on"))
  }

  const handleSave = async (
    agentId: string,
    kgId: string,
    next: AgentMemorySettings
  ) => {
    setSavingId(agentId)
    try {
      await updateAgent.mutate({
        agentId,
        kg: kgId || undefined,
        input: { memory: next },
      })
      toast.success(t(msg("Agent memory updated")))
    } catch {
      // useUpdateChatAgent already displays an error toast.
    } finally {
      setSavingId((current) => (current === agentId ? null : current))
    }
  }

  return (
    <section
      class="mt-6 space-y-3 border-t border-border/70 pt-5"
      data-testid="settings-agent-memory-section"
      aria-label={t(msg("Agent memory & app context"))}
    >
      <div class="space-y-1">
        <h3 class="text-sm font-semibold text-foreground">
          <T>Agent memory &amp; app context</T>
        </h3>
        <p class="text-xs text-muted-foreground leading-relaxed">
          <T>
            Control automatic memory recall and connected chat-app context per
            agent. Agents can also adjust their own toggles when you ask them in
            chat.
          </T>
        </p>
      </div>

      <Show
        when={activeAgents().length > 0}
        fallback={
          <p class="text-xs text-muted-foreground">
            <T>Your agents will appear here once loaded.</T>
          </p>
        }
      >
        <div class="divide-y divide-border/60 rounded-xl border border-border/70 bg-card/40">
          <For each={activeAgents()}>
            {(agent) => {
              const isExpanded = () => expandedId() === agent.id
              const settings = () =>
                resolveAgentMemorySettings(agent.metadata, {
                  automaticRecall: readMemoryRecallPreference(),
                  chatAppRecall: readChatAppRecallPreference(),
                })
              const displayName = () =>
                agent.kind === "main"
                  ? mainAgentDisplayName(agent.name)
                  : agent.name || t(msg("Agent"))
              return (
                <div class="px-3.5 py-2.5">
                  <button
                    type="button"
                    class="flex w-full items-center justify-between gap-3 text-left"
                    aria-expanded={isExpanded() ? "true" : "false"}
                    data-testid={`settings-agent-memory-row-${agent.id}`}
                    onClick={() =>
                      setExpandedId((current) =>
                        current === agent.id ? null : agent.id
                      )
                    }
                  >
                    <div class="min-w-0">
                      <div class="truncate text-sm font-medium text-foreground">
                        {displayName()}
                      </div>
                      <div class="text-xs text-muted-foreground">
                        {agentSummary(settings())}
                      </div>
                    </div>
                    <Show
                      when={isExpanded()}
                      fallback={
                        <ChevronRight class="size-4 shrink-0 text-muted-foreground" />
                      }
                    >
                      <ChevronDown class="size-4 shrink-0 text-muted-foreground" />
                    </Show>
                  </button>

                  <Show when={isExpanded()}>
                    <div class="pt-3">
                      <AgentMemorySettingsFields
                        idPrefix={`settings-agent-${agent.id}`}
                        value={settings}
                        chatApps={chatApps}
                        chatAppsPending={() =>
                          connections.isPending &&
                          queryData(connections) === undefined
                        }
                        disabled={() => savingId() === agent.id}
                        onChange={(next) => {
                          void handleSave(agent.id, agent.kgId, next)
                        }}
                      />
                    </div>
                  </Show>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </section>
  )
}
