import { BellOff, History, Plus, Volume2 } from "lucide-solid"
import { Component, createMemo, createSignal, For, Show } from "solid-js"
import { FLAG_THREAD_MUTE } from "@/api/features"
import type { MutedThread, ThreadMuteScope } from "@/api/threadMutes"
import { useFeature } from "@/hooks/useFeatures"
import {
  useMutedThreads,
  useThreadMuteActions,
  useThreadMuteAudit,
} from "@/hooks/useThreadMutes"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { ignoreHeldEnter } from "@/lib/restoreFocusIfDropped"

const MuteListFallback: Component<{
  query: Pick<ReturnType<typeof useMutedThreads>, "isPending" | "isError">
  name: string
  error: string
  empty: string
  retry: () => void
}> = (props) => {
  const t = useT()
  return (
    <Show
      when={!props.query.isPending}
      fallback={
        <p role="status">
          <T>Loading…</T>
        </p>
      }
    >
      <Show when={props.query.isError} fallback={<p>{props.empty}</p>}>
        <p role="alert">{props.error}</p>
        <button
          type="button"
          class="min-h-11 px-2 text-foreground underline"
          aria-label={t(msg("Retry loading {{what}}"), { what: props.name })}
          onKeyDown={ignoreHeldEnter}
          onClick={(event) => {
            // Retry removes its button. Keep keyboard focus in this section.
            if (event.detail === 0)
              event.currentTarget.closest<HTMLElement>("section")?.focus()
            props.retry()
          }}
        >
          <T>Retry</T>
        </button>
      </Show>
    </Show>
  )
}

const SOURCE_OPTIONS = [
  { value: "slack", label: "Slack" },
  { value: "github", label: "GitHub" },
  { value: "ditto", label: "Ditto agent" },
  { value: "telegram", label: "Telegram" },
  { value: "discord", label: "Discord" },
  { value: "whatsapp", label: "WhatsApp" },
  { value: "groupme", label: "GroupMe" },
] as const

type DurationPreset = "until_revoked" | "1h" | "24h" | "7d"

function presetToDuration(preset: DurationPreset): {
  scope: ThreadMuteScope
  durationMinutes?: number
} {
  if (preset === "until_revoked") {
    return { scope: "until_revoked" }
  }
  const hours = preset === "1h" ? 1 : preset === "24h" ? 24 : 24 * 7
  return {
    scope: "until_time",
    durationMinutes: hours * 60,
  }
}

function isMuteStillActive(item: MutedThread): boolean {
  if (!item.active) return false
  if (!item.mutedUntil) return true
  const ms = Date.parse(item.mutedUntil)
  return !Number.isNaN(ms) && ms > Date.now()
}

function isPrimaryMainTarget(src: string, targetId: string): boolean {
  const normalized = targetId.trim().toLowerCase()
  if (!normalized) return false
  if (src === "ditto") {
    return normalized === "main" || normalized.startsWith("main:")
  }
  return false
}

function formatThreadHeading(item: MutedThread): string {
  if (item.label?.trim()) return item.label.trim()
  if (item.sourceThreadId?.trim()) return item.sourceThreadId.trim()
  return item.sessionId
}

/**
 * Compact "Muted threads" management panel rendered inside the Main Agent
 * drill-in view in BotSidebar when the `thread_mute` feature flag is enabled.
 */
export const AgentMutedThreadsSection: Component<{
  isMain?: boolean
}> = (props) => {
  const t = useT()
  const flagEnabled = useFeature(FLAG_THREAD_MUTE)
  const visible = createMemo(() => Boolean(props.isMain) && flagEnabled())
  const mutedQ = useMutedThreads(visible)
  const [showAddForm, setShowAddForm] = createSignal(false)
  const [showAudit, setShowAudit] = createSignal(false)
  const [source, setSource] = createSignal<string>("slack")
  const [sourceThreadId, setSourceThreadId] = createSignal("")
  const [label, setLabel] = createSignal("")
  const [duration, setDuration] = createSignal<DurationPreset>("until_revoked")
  const [formError, setFormError] = createSignal<string | null>(null)
  const auditQ = useThreadMuteAudit(() => visible() && showAudit())
  const actions = useThreadMuteActions()

  const activeMutes = createMemo(() =>
    (queryData(mutedQ) ?? []).filter(isMuteStillActive)
  )
  const auditRows = createMemo(() => queryData(auditQ) ?? [])

  const formatMuteExpiry = (mutedUntil?: string | null): string => {
    if (!mutedUntil) return t(msg("Until unmuted"))
    const parsed = new Date(mutedUntil)
    if (Number.isNaN(parsed.getTime())) return t(msg("Snoozed"))
    return t(msg("Until {{when}}"), {
      when: parsed.toLocaleString(undefined, {
        month: "short",
        day: "numeric",
        hour: "numeric",
        minute: "2-digit",
      }),
    })
  }

  const submitMute = async (event: SubmitEvent) => {
    event.preventDefault()
    const targetId = sourceThreadId().trim()
    if (!targetId) return
    if (isPrimaryMainTarget(source(), targetId)) {
      setFormError(t(msg("The primary Main Ditto thread cannot be muted.")))
      return
    }
    setFormError(null)
    const { scope, durationMinutes } = presetToDuration(duration())
    try {
      await actions.mute({
        source: source(),
        sourceThreadId: targetId,
        scope,
        durationMinutes,
        label: label().trim() || undefined,
      })
      setSourceThreadId("")
      setLabel("")
      setFormError(null)
      setShowAddForm(false)
    } catch {
      // useThreadMuteActions already surfaces the error toast; keep inputs for retry.
    }
  }

  return (
    <Show when={visible()}>
      <section
        data-testid="agent-muted-threads"
        tabindex={-1}
        aria-label={t(msg("Muted threads"))}
        class="mt-2 border-t border-border/50 pt-2"
      >
        <div class="flex flex-wrap items-center justify-between gap-2 px-2 pb-1 wrap-anywhere">
          <p class="flex items-center gap-1.5 text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            <BellOff size={12} aria-hidden="true" />
            <span>
              <T>Muted threads</T>
            </span>
            <Show when={activeMutes().length > 0}>
              <span class="rounded bg-muted px-1.5 py-0.5 text-[10px] font-semibold text-foreground">
                {activeMutes().length}
              </span>
            </Show>
          </p>
          <div class="flex flex-wrap items-center gap-1">
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              onKeyDown={ignoreHeldEnter}
              aria-expanded={showAudit() ? "true" : "false"}
              onClick={() => setShowAudit((open) => !open)}
            >
              <History size={11} aria-hidden="true" />
              <span>
                <T>Audit</T>
              </span>
            </button>
            <button
              type="button"
              class="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              onKeyDown={ignoreHeldEnter}
              aria-expanded={showAddForm() ? "true" : "false"}
              onClick={() => {
                setFormError(null)
                setShowAddForm((open) => !open)
              }}
            >
              <Plus size={11} aria-hidden="true" />
              <span>
                <T>Mute</T>
              </span>
            </button>
          </div>
        </div>

        <Show when={showAddForm()}>
          <form
            class="mx-2 mb-2 flex flex-col gap-1.5 rounded-md border border-border/60 bg-muted/30 p-2 text-xs"
            onSubmit={(event) => {
              void submitMute(event)
            }}
          >
            <label class="flex flex-col gap-0.5">
              <span class="text-[11px] text-muted-foreground">
                <T>Source</T>
              </span>
              <select
                aria-label={t(msg("Mute source"))}
                class="rounded border border-border bg-background px-2 py-1 text-xs"
                value={source()}
                onChange={(event) => {
                  setSource(event.currentTarget.value)
                  setFormError(null)
                }}
              >
                <For each={SOURCE_OPTIONS}>
                  {(option) => (
                    <option value={option.value}>{option.label}</option>
                  )}
                </For>
              </select>
            </label>
            <label class="flex flex-col gap-0.5">
              <span class="text-[11px] text-muted-foreground">
                <T>Thread ID</T>
              </span>
              <input
                type="text"
                required
                aria-label={t(msg("Thread ID"))}
                placeholder={
                  source() === "github"
                    ? "owner/repo#123"
                    : source() === "ditto"
                      ? "agent-id or thread-id"
                      : "C12345:1730000000.000100"
                }
                class="rounded border border-border bg-background px-2 py-1 text-xs"
                value={sourceThreadId()}
                onInput={(event) => {
                  setSourceThreadId(event.currentTarget.value)
                  setFormError(null)
                }}
              />
            </label>
            <label class="flex flex-col gap-0.5">
              <span class="text-[11px] text-muted-foreground">
                <T>Label (optional, no message text)</T>
              </span>
              <input
                type="text"
                aria-label={t(msg("Thread label"))}
                placeholder={t(msg("GitHub deploy alerts"))}
                class="rounded border border-border bg-background px-2 py-1 text-xs"
                value={label()}
                onInput={(event) => setLabel(event.currentTarget.value)}
              />
            </label>
            <label class="flex flex-col gap-0.5">
              <span class="text-[11px] text-muted-foreground">
                <T>Duration</T>
              </span>
              <select
                aria-label={t(msg("Mute duration"))}
                class="rounded border border-border bg-background px-2 py-1 text-xs"
                value={duration()}
                onChange={(event) =>
                  setDuration(event.currentTarget.value as DurationPreset)
                }
              >
                <option value="until_revoked">{t(msg("Until unmuted"))}</option>
                <option value="1h">{t(msg("Snooze 1 hour"))}</option>
                <option value="24h">{t(msg("Snooze 24 hours"))}</option>
                <option value="7d">{t(msg("Snooze 7 days"))}</option>
              </select>
            </label>
            <Show when={formError()}>
              {(err) => (
                <p role="alert" class="text-[11px] text-destructive">
                  {err()}
                </p>
              )}
            </Show>
            <div class="flex flex-wrap justify-end gap-1.5 pt-1 wrap-anywhere">
              <button
                type="button"
                class="rounded px-2 py-1 text-[11px] text-muted-foreground hover:bg-muted"
                onClick={() => {
                  setFormError(null)
                  setShowAddForm(false)
                }}
              >
                <T>Cancel</T>
              </button>
              <button
                type="submit"
                disabled={actions.isMuting() || !sourceThreadId().trim()}
                class="rounded bg-primary px-2 py-1 text-[11px] font-medium text-primary-foreground disabled:opacity-50"
              >
                <T>Mute thread</T>
              </button>
            </div>
          </form>
        </Show>

        <Show
          when={activeMutes().length > 0}
          fallback={
            <div class="px-2 pb-1 text-[11px] text-muted-foreground">
              <MuteListFallback
                query={mutedQ}
                name={t(msg("Muted threads"))}
                error={t(msg("Couldn't load threads."))}
                empty={t(msg("No muted threads."))}
                retry={() => void mutedQ.refetch()}
              />
            </div>
          }
        >
          <ul class="bot-list" aria-label={t(msg("Muted threads"))}>
            <For each={activeMutes()}>
              {(item) => (
                <li class="bot-thread flex items-center justify-between gap-2 px-2 py-1.5 text-xs">
                  <div class="min-w-0 flex-1">
                    <div class="flex items-center gap-1.5">
                      <span class="truncate font-medium text-foreground">
                        {formatThreadHeading(item)}
                      </span>
                      <Show when={item.source}>
                        <span class="shrink-0 rounded bg-muted px-1 py-0.5 text-[10px] text-muted-foreground uppercase">
                          {item.source}
                        </span>
                      </Show>
                    </div>
                    <p class="truncate text-[10px] text-muted-foreground">
                      {formatMuteExpiry(item.mutedUntil)}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={actions.isUnmuting()}
                    class="inline-flex shrink-0 items-center gap-1 rounded border border-border px-2 py-0.5 text-[11px] text-foreground hover:bg-muted disabled:opacity-50"
                    aria-label={t(msg("Unmute {{thread}}"), {
                      thread: formatThreadHeading(item),
                    })}
                    onClick={() => {
                      void actions.unmute(item.sessionId).catch(() => {})
                    }}
                  >
                    <Volume2 size={11} aria-hidden="true" />
                    <span>
                      <T>Unmute</T>
                    </span>
                  </button>
                </li>
              )}
            </For>
          </ul>
        </Show>

        <Show when={showAudit()}>
          <div
            data-testid="agent-muted-threads-audit"
            class="mx-2 mt-1.5 rounded-md border border-border/60 bg-muted/20 p-2 text-[11px]"
          >
            <p class="pb-1 font-medium text-muted-foreground">
              <T>Recent mute audit (metadata only)</T>
            </p>
            <Show
              when={auditRows().length > 0}
              fallback={
                <div class="text-muted-foreground">
                  <MuteListFallback
                    query={auditQ}
                    name={t(msg("Audit"))}
                    error={t(msg("Something went wrong. Please try again."))}
                    empty={t(msg("No audit entries yet."))}
                    retry={() => void auditQ.refetch()}
                  />
                </div>
              }
            >
              <ul class="flex flex-col gap-1">
                <For each={auditRows().slice(0, 10)}>
                  {(entry) => (
                    <li class="flex items-center justify-between gap-2 text-[10px] text-muted-foreground">
                      <span class="truncate">
                        <strong class="text-foreground">{entry.action}</strong>{" "}
                        {entry.source ? `[${entry.source}] ` : ""}
                        {entry.sourceThreadId || entry.sessionId} ({entry.actor}
                        )
                      </span>
                    </li>
                  )}
                </For>
              </ul>
            </Show>
          </div>
        </Show>
      </section>
    </Show>
  )
}
