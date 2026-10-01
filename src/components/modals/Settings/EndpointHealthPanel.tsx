import { AlertTriangle, CheckCircle2, Clock } from "lucide-solid"
import { type Component, For, Show } from "solid-js"
import type { InferenceProviderStatus } from "@/api/inferenceEndpoints"
import { Badge } from "@/components/ui/badge"
import { useInferenceEndpointHealth } from "@/hooks/useInferenceEndpoints"
import { msg, T, useT } from "@/i18n"

/** Relative time in the coarsest unit that still says something useful. */
function sinceLabel(iso: string): string {
  if (!iso) return ""
  const at = new Date(iso).getTime()
  if (Number.isNaN(at)) return ""
  const minutes = Math.max(0, Math.round((Date.now() - at) / 60000))
  if (minutes < 1) return "just now"
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.round(hours / 24)}d ago`
}

const StateBadge: Component<{ state: string }> = (props) => (
  <Show
    when={props.state !== "healthy"}
    fallback={
      <Badge variant="outline" class="gap-1 text-green-600">
        <CheckCircle2 class="h-3 w-3" />
        <T>Healthy</T>
      </Badge>
    }
  >
    <Badge variant="destructive" class="gap-1">
      <AlertTriangle class="h-3 w-3" />
      {props.state === "down" ? <T>Down</T> : <T>Degraded</T>}
    </Badge>
  </Show>
)

const ProviderRow: Component<{ status: InferenceProviderStatus }> = (props) => {
  const t = useT()
  return (
    <div class="flex flex-col gap-1 rounded-md border p-3 text-sm">
      <div class="flex items-center justify-between gap-2">
        <div class="min-w-0">
          <span class="font-medium">{props.status.provider}</span>
          <span class="text-muted-foreground"> · {props.status.model}</span>
        </div>
        <StateBadge state={props.status.state} />
      </div>
      <Show when={props.status.reason}>
        <p class="text-xs text-muted-foreground">
          {props.status.reason}
          <Show when={sinceLabel(props.status.since)}>
            {" · "}
            {sinceLabel(props.status.since)}
          </Show>
        </p>
      </Show>
      {/* The window that produced the verdict: the numbers someone needs to
          decide whether to trust it. */}
      <p class="text-xs text-muted-foreground">
        {t(
          msg(
            "{{calls}} calls · {{errors}} errors · {{timeouts}} timeouts · p95 first token {{p95}}ms (baseline {{baseline}}ms)"
          ),
          {
            calls: props.status.windowCalls,
            errors: props.status.windowErrors,
            timeouts: props.status.windowTimeouts,
            p95: props.status.p95TtftMs,
            baseline: props.status.baselineP95TtftMs,
          }
        )}
      </p>
    </div>
  )
}

/**
 * The health of everything an endpoint routes to — its model, its archetype
 * routes and every rung of its failover ladder. This is the panel someone
 * opens when a session hangs, so it says what the router currently thinks
 * and why, not just up or down.
 */
export const EndpointHealthPanel: Component<{
  endpointId: string
  open?: boolean
}> = (props) => {
  const health = useInferenceEndpointHealth(
    () => props.endpointId,
    () => props.open !== false
  )
  return (
    <div class="space-y-2">
      {/* Every read of health.data sits inside this guard: a cold query
          otherwise suspends the nearest Suspense and remounts the settings
          shell under the panel. */}
      <Show
        when={health.isSuccess ? health.data : undefined}
        fallback={
          <>
            <h4 class="text-sm font-medium">
              <T>Provider health</T>
            </h4>
            <p class="text-xs text-muted-foreground">
              <T>Loading…</T>
            </p>
          </>
        }
      >
        {(data) => (
          <>
            <div class="flex items-center justify-between gap-2">
              <h4 class="text-sm font-medium">
                <T>Provider health</T>
              </h4>
              <Show when={data().degraded}>
                <Badge variant="destructive" class="gap-1">
                  <AlertTriangle class="h-3 w-3" />
                  <T>Routing around a problem</T>
                </Badge>
              </Show>
            </div>
            <Show
              when={data().providers.length > 0}
              fallback={
                <p class="text-xs text-muted-foreground">
                  <T>
                    No verdict yet — health is judged from recent calls, so this
                    fills in once the endpoint has traffic.
                  </T>
                </p>
              }
            >
              <div class="space-y-2">
                <For each={data().providers}>
                  {(status) => <ProviderRow status={status} />}
                </For>
              </div>
            </Show>
            <Show when={data().probes.length > 0}>
              <details class="text-xs text-muted-foreground">
                <summary class="cursor-pointer">
                  <T>Recent probes</T>
                </summary>
                <ul class="mt-1 space-y-1">
                  <For each={data().probes}>
                    {(probe) => (
                      <li class="flex items-center gap-2">
                        <Clock class="h-3 w-3 shrink-0" />
                        <span>
                          {probe.provider}
                          {probe.model ? ` · ${probe.model}` : ""} ·{" "}
                          {probe.ok ? "ok" : probe.error || "failed"} ·{" "}
                          {probe.latencyMs}ms · {sinceLabel(probe.probedAt)}
                        </span>
                      </li>
                    )}
                  </For>
                </ul>
              </details>
            </Show>
          </>
        )}
      </Show>
    </div>
  )
}
