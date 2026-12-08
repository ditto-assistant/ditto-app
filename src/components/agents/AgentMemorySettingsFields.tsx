import { createMemo, For, Show } from "solid-js"
import ConnectorLogo from "@/components/connectors/ConnectorLogo"
import { Switch } from "@/components/ui/switch"
import { msg, T, useT } from "@/i18n"
import {
  type AgentMemorySettings,
  chatAppProviderIsSelected,
  toggleChatAppProvider,
} from "@/lib/memorySourcePreferences"
import { queryData } from "@/lib/queryData"

export function isInitialConnectionsFetch(query: {
  readonly isPending: boolean
  readonly isFetching: boolean
  readonly data: unknown
  readonly isSuccess: boolean
  readonly isRefetchError: boolean
}): boolean {
  return query.isPending && query.isFetching && queryData(query) === undefined
}

export interface ConnectedChatAppOption {
  provider: string
  label: string
  logoKey: string
}

export interface AgentMemorySettingsFieldsProps {
  value: () => AgentMemorySettings
  onChange: (next: AgentMemorySettings) => void
  chatApps: () => readonly ConnectedChatAppOption[]
  chatAppsPending?: () => boolean
  disabled?: () => boolean
  compact?: boolean
  idPrefix: string
}

export function AgentMemorySettingsFields(
  props: AgentMemorySettingsFieldsProps
) {
  const t = useT()
  const availableProviders = createMemo(() =>
    props.chatApps().map((app) => app.provider)
  )

  const setAutomaticRecall = (enabled: boolean) => {
    const current = props.value()
    props.onChange({
      ...current,
      automaticRecall: enabled,
    })
  }

  const setChatAppMode = (mode: "all" | "none") => {
    const current = props.value()
    props.onChange({
      ...current,
      chatAppRecall: { mode, providers: [] },
    })
  }

  const handleToggleProvider = (provider: string, enabled: boolean) => {
    const current = props.value()
    props.onChange({
      ...current,
      chatAppRecall: toggleChatAppProvider(
        current.chatAppRecall,
        provider,
        enabled,
        availableProviders()
      ),
    })
  }

  return (
    <div
      class={
        props.compact
          ? "w-full space-y-3 rounded-xl border border-border/70 bg-muted/20 p-3 text-left"
          : "w-full space-y-3"
      }
      data-testid={`${props.idPrefix}-memory-settings`}
    >
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0 space-y-0.5">
          <div class="text-sm font-medium text-foreground">
            <T>Automatic memory recall</T>
          </div>
          <p class="text-xs text-muted-foreground leading-relaxed">
            <T>
              Recall relevant memories before replying. This agent can also
              adjust these settings for itself when you ask in chat.
            </T>
          </p>
        </div>
        <Switch
          checked={props.value().automaticRecall}
          disabled={props.disabled?.()}
          aria-label={t(msg("Automatic memory recall"))}
          onChange={setAutomaticRecall}
        />
      </div>

      <div class="space-y-2 border-t border-border/60 pt-2.5">
        <div class="flex items-center justify-between gap-2">
          <div class="text-xs font-medium text-muted-foreground">
            <T>Connected apps context</T>
          </div>
          <Show when={!props.value().automaticRecall}>
            <span class="text-[11px] text-muted-foreground">
              <T>Paused while recall is off</T>
            </span>
          </Show>
        </div>

        <div
          class="flex flex-wrap gap-1.5"
          role="radiogroup"
          aria-label={t(msg("Connected apps context mode"))}
        >
          <button
            type="button"
            role="radio"
            aria-checked={
              props.value().chatAppRecall.mode === "none" ? "true" : "false"
            }
            disabled={props.disabled?.() || !props.value().automaticRecall}
            class={
              props.value().chatAppRecall.mode === "none"
                ? "rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-foreground disabled:opacity-50"
                : "rounded-lg border border-border/70 bg-transparent px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
            }
            onClick={() => setChatAppMode("none")}
          >
            <T>Don&apos;t use chats elsewhere</T>
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={
              props.value().chatAppRecall.mode === "all" ? "true" : "false"
            }
            disabled={props.disabled?.() || !props.value().automaticRecall}
            class={
              props.value().chatAppRecall.mode === "all"
                ? "rounded-lg border border-primary/50 bg-primary/10 px-2.5 py-1.5 text-xs font-medium text-foreground disabled:opacity-50"
                : "rounded-lg border border-border/70 bg-transparent px-2.5 py-1.5 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
            }
            onClick={() => setChatAppMode("all")}
          >
            <T>Use all connected chats</T>
          </button>
        </div>

        <Show
          when={props.chatApps().length > 0}
          fallback={
            <Show
              when={props.chatAppsPending?.()}
              fallback={
                <p class="text-xs text-muted-foreground">
                  <T>
                    No chat apps connected yet. Connect Slack, Discord,
                    Telegram, or WhatsApp in Settings → Apps.
                  </T>
                </p>
              }
            >
              <p
                class="text-xs text-muted-foreground"
                data-testid={`${props.idPrefix}-chat-apps-loading`}
              >
                <T>Loading connected chat apps…</T>
              </p>
            </Show>
          }
        >
          <div class="flex flex-wrap gap-1.5 pt-0.5">
            <For each={props.chatApps()}>
              {(app) => {
                const selected = () =>
                  chatAppProviderIsSelected(
                    props.value().chatAppRecall,
                    app.provider
                  )
                return (
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={selected() ? "true" : "false"}
                    aria-label={app.label}
                    disabled={
                      props.disabled?.() || !props.value().automaticRecall
                    }
                    class={
                      selected()
                        ? "inline-flex items-center gap-1.5 rounded-full border border-primary/50 bg-primary/10 px-2.5 py-1 text-xs font-medium text-foreground disabled:opacity-50"
                        : "inline-flex items-center gap-1.5 rounded-full border border-border/70 bg-transparent px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-50"
                    }
                    onClick={() =>
                      handleToggleProvider(app.provider, !selected())
                    }
                  >
                    <span aria-hidden="true" class="inline-flex items-center">
                      <ConnectorLogo logoKey={app.logoKey} size={14} />
                    </span>
                    <span>{app.label}</span>
                  </button>
                )
              }}
            </For>
          </div>
        </Show>
      </div>
    </div>
  )
}
