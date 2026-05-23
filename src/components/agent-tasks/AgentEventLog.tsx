import { createEffect, createMemo, For, on, Show } from "solid-js"
import { cn } from "@/lib/utils"
import type { AgentJobEvent } from "@/api/agentJobs"

interface AgentEventLogProps {
  events: AgentJobEvent[]
  isRunning: boolean
}

const EVENT_COLORS: Record<string, string> = {
  agent_action: "text-blue-400",
  agent_observation: "text-green-400",
  agent_message: "text-foreground",
  error: "text-red-400",
  status_change: "text-amber-400",
}

const EVENT_LABELS: Record<string, string> = {
  agent_action: "ACTION",
  agent_observation: "OBSERVATION",
  agent_message: "MESSAGE",
  error: "ERROR",
  status_change: "STATUS",
}

function formatTimestamp(iso: string): string {
  try {
    const d = new Date(iso)
    return d.toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
  } catch {
    return iso
  }
}

function summarizePayload(
  eventType: string,
  payload: Record<string, unknown>
): string {
  if (payload.message && typeof payload.message === "string") {
    return payload.message
  }
  if (payload.action && typeof payload.action === "string") {
    return payload.action
  }
  if (payload.observation && typeof payload.observation === "string") {
    return payload.observation
  }
  if (payload.status && typeof payload.status === "string") {
    return payload.status
  }
  if (payload.error && typeof payload.error === "string") {
    return payload.error
  }
  const keys = Object.keys(payload)
  if (keys.length === 0) return eventType
  return JSON.stringify(payload)
}

export function AgentEventLog(props: AgentEventLogProps) {
  // eslint-disable-next-line no-unassigned-vars -- Solid ref binding assigns this in JSX
  let containerRef: HTMLDivElement | undefined

  const events = createMemo(() => props.events)

  createEffect(
    on(
      () => props.events.length,
      () => {
        if (containerRef) {
          containerRef.scrollTop = containerRef.scrollHeight
        }
      }
    )
  )

  return (
    <div class="rounded-xl border border-border bg-[#0d1117]">
      <div class="flex items-center gap-2 border-b border-border px-4 py-2">
        <div class="h-2 w-2 rounded-full bg-green-500" />
        <span class="text-[12px] font-medium text-muted-foreground">
          Event Log
        </span>
        <Show when={props.isRunning}>
          <span class="ml-auto text-[10px] text-muted-foreground animate-pulse">
            live
          </span>
        </Show>
      </div>
      <div
        ref={containerRef}
        class="max-h-64 overflow-y-auto p-3 font-mono text-[12px] leading-relaxed"
      >
        <Show
          when={events().length > 0}
          fallback={
            <div class="flex items-center justify-center py-6 text-muted-foreground">
              <span>No events yet</span>
            </div>
          }
        >
          <For each={events()}>
            {(event) => {
              const color =
                EVENT_COLORS[event.eventType] ?? "text-muted-foreground"
              const label =
                EVENT_LABELS[event.eventType] ?? event.eventType.toUpperCase()
              const summary = summarizePayload(event.eventType, event.payload)

              return (
                <div class="flex gap-2 py-0.5">
                  <span class="shrink-0 text-muted-foreground/60">
                    {formatTimestamp(event.createdAt)}
                  </span>
                  <span class={cn("shrink-0 font-semibold uppercase", color)}>
                    [{label}]
                  </span>
                  <span class="break-all text-foreground/80">{summary}</span>
                </div>
              )
            }}
          </For>
        </Show>
      </div>
    </div>
  )
}
