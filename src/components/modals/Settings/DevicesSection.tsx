import { Laptop, Monitor, Terminal } from "lucide-solid"
import { createMemo, For, Show } from "solid-js"
import { type Host } from "@/api/sessionControl"
import { inferenceHarnessLabel } from "@/api/sessions"
import { useHosts } from "@/hooks/useSessionControl"
import { useThreads } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"

function hostIcon(host: Host) {
  if (host.kind === "desktop") return Monitor
  if ((host.platform ?? "").toLowerCase().includes("darwin")) return Laptop
  return Terminal
}

function relativeTime(
  iso: string | null | undefined,
  t: ReturnType<typeof useT>
) {
  if (!iso) return ""
  const ms = Date.now() - new Date(iso).getTime()
  if (!Number.isFinite(ms) || ms < 0) return ""
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return t(msg("just now"))
  if (minutes < 60) return t(msg("{{n}} min ago"), { n: minutes })
  const hours = Math.round(minutes / 60)
  if (hours < 48) return t(msg("{{n}} h ago"), { n: hours })
  return t(msg("{{n}} d ago"), { n: Math.round(hours / 24) })
}

/**
 * Devices: every host linked to the account (ditto-cli launchers, desktop
 * servers) with presence and the Router sessions it is running. Clicking a
 * session opens its thread, whose input then drives that host.
 */
export default function DevicesSection(props: { onOpenThread?: () => void }) {
  const t = useT()
  const hosts = useHosts()
  const threads = useThreads()
  // `hosts.hosts()` is a query-cache projection; reading the resource here
  // would subscribe the Settings Suspense boundary to the hosts query.
  const sorted = createMemo(() =>
    [...(hosts.hosts() ?? [])].sort(
      (a, b) => Number(b.online) - Number(a.online)
    )
  )
  const loaded = () => hosts.hosts() !== undefined
  const open = (threadId: string) => {
    threads.setActiveThreadId(threadId)
    props.onOpenThread?.()
  }

  return (
    <section class="space-y-3" data-testid="devices-section">
      <div>
        <h3 class="text-base font-semibold">
          <T>Devices</T>
        </h3>
        <p class="text-sm text-muted-foreground">
          <T>
            Machines signed in with this account. Sessions started with{" "}
            <code>heyditto claude</code> or <code>heyditto codex</code> and
            desktop threads appear here; open one to control it from any device.
          </T>
        </p>
      </div>
      <Show when={hosts.query.isError && !loaded()}>
        <p class="text-sm text-destructive">
          <T>Could not load devices.</T>
        </p>
      </Show>
      <Show
        when={sorted().length > 0}
        fallback={
          <Show when={loaded()}>
            <p
              class="text-sm text-muted-foreground"
              data-testid="devices-empty"
            >
              <T>
                No devices yet. Run <code>npx -y @heyditto/cli claude</code> on
                a machine to link it.
              </T>
            </p>
          </Show>
        }
      >
        <ul class="divide-y divide-border rounded-md border border-border">
          <For each={sorted()}>
            {(host) => {
              const Icon = hostIcon(host)
              return (
                <li class="px-3 py-2" data-testid={`device-${host.id}`}>
                  <div class="flex items-center gap-2">
                    <Icon class="h-4 w-4 text-muted-foreground" />
                    <span class="font-medium">{host.name}</span>
                    <span
                      class="inline-block h-2 w-2 rounded-full"
                      classList={{
                        "bg-emerald-500": host.online,
                        "bg-zinc-400": !host.online,
                      }}
                      aria-hidden="true"
                    />
                    <span class="text-xs text-muted-foreground">
                      {host.online
                        ? t(msg("online"))
                        : t(msg("offline · seen {{when}}"), {
                            when: relativeTime(host.lastSeenAt, t) || "—",
                          })}
                    </span>
                    <span class="ml-auto text-xs text-muted-foreground">
                      {host.kind === "desktop" ? "ditto-desktop" : "heyditto"}
                      <Show when={host.platform}> · {host.platform}</Show>
                    </span>
                  </div>
                  <Show when={host.sessions.length > 0}>
                    <ul class="mt-1.5 space-y-1 pl-6">
                      <For each={host.sessions}>
                        {(session) => (
                          <li>
                            <button
                              type="button"
                              class="flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-sm hover:bg-muted"
                              onClick={() => open(session.threadId)}
                            >
                              <span>
                                {inferenceHarnessLabel(session.harness)}
                              </span>
                              <Show when={session.cwd}>
                                <span class="truncate text-xs text-muted-foreground">
                                  {session.cwd}
                                </span>
                              </Show>
                              <span class="ml-auto text-xs text-muted-foreground">
                                {session.mode === "headless"
                                  ? "headless"
                                  : "TUI"}
                                <Show when={session.status}>
                                  {" "}
                                  · {session.status}
                                </Show>
                              </span>
                            </button>
                          </li>
                        )}
                      </For>
                    </ul>
                  </Show>
                </li>
              )
            }}
          </For>
        </ul>
      </Show>
    </section>
  )
}
