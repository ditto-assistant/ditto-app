import { createEffect, createMemo, createSignal, For, Show } from "solid-js"
import { Laptop } from "lucide-solid"
import {
  CHAT_SESSION_PROJECT,
  type SessionHost,
  type SessionMode,
  startHostSession,
} from "@/api/sessionControl"
import {
  byosDefaultRoute,
  byosMachineDefaults,
  chatLaunchableMachines,
  harnessDisplayName,
  harnessRoutes,
  harnessSignedIn,
  harnessSupportsChat,
  hostLabel,
  launchNeedsEndpoint,
  machineNeedsEndpoint,
  orderedByosHarnesses,
  pendingStartKeys,
  startFingerprint,
  startOutcomeIsDefinite,
  taskTitleFor,
} from "@/components/code/codingTaskLaunch"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { useInferenceEndpoints } from "@/hooks/useInferenceEndpoints"
import { useHosts } from "@/hooks/useSessionControl"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import { queryData } from "@/lib/queryData"
import { tryUseQueryClient } from "@/lib/studentPrivateThread"

function newRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
}

function byosRouteLabel(route: string, t: ReturnType<typeof useT>): string {
  switch (route) {
    case "native":
      return t(msg("Own subscription"))
    case "router":
      return t(msg("Ditto Router"))
    case "cliproxy":
      return t(msg("CLIProxy"))
    default:
      return route
  }
}

function DesktopSubscriptionLauncherInner(props: {
  mobile?: boolean
  onNavigate?: () => void
}) {
  const t = useT()
  const queryClient = tryUseQueryClient()
  const surfaces = useSurfaceCoordinator()
  const hostsState = useHosts()

  const readyHosts = createMemo(() =>
    chatLaunchableMachines(hostsState.hosts())
  )
  const [open, setOpen] = createSignal(false)
  const [hostId, setHostId] = createSignal("")
  const [harness, setHarness] = createSignal("")
  const [inference, setInference] = createSignal("")
  const [sessionMode, setSessionMode] = createSignal<SessionMode>("chat")
  const [project, setProject] = createSignal("")
  const [endpoint, setEndpoint] = createSignal("")
  const [prompt, setPrompt] = createSignal("")
  const [busy, setBusy] = createSignal(false)
  const [errorText, setErrorText] = createSignal<string | null>(null)

  const selectedHost = createMemo<SessionHost | undefined>(() => {
    const list = readyHosts()
    return list.find((h) => h.id === hostId()) ?? list[0]
  })

  const endpointsQuery = useInferenceEndpoints(
    undefined,
    () =>
      open() && Boolean(selectedHost() && machineNeedsEndpoint(selectedHost()!))
  )
  const endpointSlugs = createMemo(() =>
    endpointsQuery.isSuccess
      ? (queryData(endpointsQuery)?.endpoints ?? []).map((e) => e.slug)
      : []
  )

  const applyHostDefaults = (host: SessionHost) => {
    const defaults = byosMachineDefaults(host)
    setHostId(host.id)
    setHarness(defaults.harness)
    setInference(defaults.inference)
    setSessionMode(defaults.sessionMode)
    setProject(host.inventory?.projects[0] ?? "")
    setErrorText(null)
  }

  createEffect(
    () => open(),
    (isOpen) => {
      if (!isOpen) return
      setErrorText(null)
      const host = selectedHost()
      if (host) applyHostDefaults(host)
    }
  )

  createEffect(
    () => (open() ? selectedHost() : undefined),
    (host) => {
      if (host && host.id !== hostId()) applyHostDefaults(host)
    }
  )

  createEffect(
    () => endpointSlugs()[0] ?? "",
    (firstSlug) => {
      if (firstSlug && !endpoint()) setEndpoint(firstSlug)
    }
  )

  const availableHarnesses = createMemo(() => {
    const host = selectedHost()
    return host ? orderedByosHarnesses(host) : []
  })

  const availableRoutes = createMemo(() => {
    const host = selectedHost()
    const id = harness()
    return host && id ? harnessRoutes(host, id) : []
  })

  const availableProjects = createMemo(
    () => selectedHost()?.inventory?.projects ?? []
  )

  const needsEndpoint = createMemo(() => {
    const host = selectedHost()
    return Boolean(host && launchNeedsEndpoint(host, harness()))
  })

  const selectedHarnessSignedIn = createMemo(() => {
    const host = selectedHost()
    const id = harness()
    return host && id ? harnessSignedIn(host, id) : undefined
  })

  const handleHostChange = (nextHostId: string) => {
    const next = readyHosts().find((h) => h.id === nextHostId)
    if (next) applyHostDefaults(next)
  }

  const handleHarnessChange = (nextHarness: string) => {
    const host = selectedHost()
    setHarness(nextHarness)
    if (host) setInference(byosDefaultRoute(host, nextHarness))
    if (!harnessSupportsChat(nextHarness)) handleModeChange("coding")
    setErrorText(null)
  }

  const handleModeChange = (nextMode: SessionMode) => {
    setSessionMode(nextMode)
    if (nextMode === "coding" && !project() && availableProjects().length > 0) {
      setProject(availableProjects()[0] ?? "")
    }
    setErrorText(null)
  }

  const canSubmit = createMemo(() => {
    const host = selectedHost()
    if (
      busy() ||
      !host ||
      !harness() ||
      !availableHarnesses().includes(harness()) ||
      !prompt().trim()
    ) {
      return false
    }
    if (sessionMode() === "coding" && !project()) return false
    if (needsEndpoint() && !endpoint()) return false
    return true
  })

  const submit = async (event?: Event) => {
    event?.preventDefault()
    if (!canSubmit()) return
    const host = selectedHost()
    if (!host) return
    const text = prompt().trim()
    const mode = sessionMode()
    const resolvedProject =
      mode === "chat" ? CHAT_SESSION_PROJECT : project().trim()
    const resolvedEndpoint =
      needsEndpoint() && endpoint() ? endpoint() : undefined
    const fp = startFingerprint(
      {
        kind: "machine",
        hostId: host.id,
        name: hostLabel(host),
        harness: harness(),
        project: resolvedProject,
        ...(inference() ? { inference: inference() } : {}),
        ...(resolvedEndpoint ? { endpoint: resolvedEndpoint } : {}),
      },
      text,
      false
    )
    const reqId = pendingStartKeys.get(fp) ?? newRequestId()
    pendingStartKeys.set(fp, reqId)
    setBusy(true)
    setErrorText(null)
    try {
      const res = await startHostSession(host.id, {
        harness: harness(),
        sessionMode: mode,
        project: resolvedProject,
        prompt: text,
        title: taskTitleFor(text),
        requestId: reqId,
        ...(inference() ? { inference: inference() } : {}),
        ...(resolvedEndpoint ? { endpoint: resolvedEndpoint } : {}),
      })
      pendingStartKeys.delete(fp)
      void queryClient?.invalidateQueries({
        queryKey: ["remoteSessionDirectory"],
      })
      setPrompt("")
      setOpen(false)
      surfaces.openThread(res.threadId)
      props.onNavigate?.()
    } catch (error) {
      if (startOutcomeIsDefinite(error)) pendingStartKeys.delete(fp)
      const userFacing = toUserFacingError(error, t, {
        operation: "start desktop session",
      })
      setErrorText(userFacing.message)
    } finally {
      setBusy(false)
    }
  }

  const subtitle = createMemo(() => {
    const list = readyHosts()
    if (list.length === 0) return ""
    if (list.length === 1) return hostLabel(list[0]!)
    return t(msg("{{count}} computers online"), { count: list.length })
  })

  return (
    <Show when={readyHosts().length > 0}>
      <section
        class="px-2 py-1"
        aria-label={t(msg("Desktop subscription sessions"))}
        data-testid="desktop-subscription-launcher"
      >
        <button
          type="button"
          class="flex min-h-11 w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted/70 focus-visible:outline-2 focus-visible:outline-ring"
          data-testid="desktop-subscription-launcher-open"
          onClick={() => setOpen(true)}
        >
          <span
            class="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground"
            aria-hidden="true"
          >
            <Laptop size={16} />
            <span class="absolute -right-0.5 -bottom-0.5 h-2.5 w-2.5 rounded-full border-2 border-background bg-emerald-500" />
          </span>
          <span class="min-w-0 flex-1">
            <span class="block truncate text-sm font-medium text-foreground">
              <T>Desktop subscription</T>
            </span>
            <span class="block truncate text-xs text-muted-foreground">
              {subtitle()}
            </span>
          </span>
        </button>

        <Dialog open={open()} onOpenChange={setOpen}>
          <DialogContent class="max-w-md">
            <DialogHeader>
              <DialogTitle>
                <T>Start Desktop subscription session</T>
              </DialogTitle>
              <DialogDescription>
                <T>
                  Run Claude, Gemini, Grok, or Codex on your computer with Ditto
                  tools and control the live session from here.
                </T>
              </DialogDescription>
            </DialogHeader>

            <form
              class="space-y-3"
              onSubmit={(event) => void submit(event)}
              data-testid="desktop-subscription-launcher-form"
            >
              <div class="space-y-1">
                <label
                  for="byos-machine-select"
                  class="block text-xs font-medium text-muted-foreground"
                >
                  <T>Computer</T>
                </label>
                <select
                  id="byos-machine-select"
                  class="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  value={selectedHost()?.id ?? ""}
                  disabled={busy()}
                  onChange={(e) => handleHostChange(e.currentTarget.value)}
                >
                  <For each={readyHosts()}>
                    {(host) => (
                      <option value={host.id}>{hostLabel(host)}</option>
                    )}
                  </For>
                </select>
              </div>

              <div class="space-y-1">
                <div class="flex items-center justify-between gap-2">
                  <label
                    for="byos-harness-select"
                    class="block text-xs font-medium text-muted-foreground"
                  >
                    <T>Subscription CLI</T>
                  </label>
                  <Show when={selectedHarnessSignedIn() === true}>
                    <span
                      class="text-xs font-medium text-emerald-600 dark:text-emerald-400"
                      data-testid="byos-harness-signin-status"
                    >
                      <T>Signed in natively</T>
                    </span>
                  </Show>
                  <Show when={selectedHarnessSignedIn() === false}>
                    <span
                      class="text-xs text-amber-600 dark:text-amber-400"
                      data-testid="byos-harness-signin-status"
                    >
                      <T>Not signed in</T>
                    </span>
                  </Show>
                </div>
                <select
                  id="byos-harness-select"
                  class="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                  value={harness()}
                  disabled={busy()}
                  onChange={(e) => handleHarnessChange(e.currentTarget.value)}
                >
                  <For each={availableHarnesses()}>
                    {(id) => (
                      <option value={id}>{harnessDisplayName(id)}</option>
                    )}
                  </For>
                </select>
              </div>

              <Show when={availableRoutes().length > 1}>
                <div class="space-y-1">
                  <label
                    for="byos-route-select"
                    class="block text-xs font-medium text-muted-foreground"
                  >
                    <T>Billing &amp; inference route</T>
                  </label>
                  <select
                    id="byos-route-select"
                    class="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                    value={inference()}
                    disabled={busy()}
                    onChange={(e) => {
                      setInference(e.currentTarget.value)
                    }}
                  >
                    <For each={availableRoutes()}>
                      {(route) => (
                        <option value={route}>
                          {byosRouteLabel(route, t)}
                        </option>
                      )}
                    </For>
                  </select>
                </div>
              </Show>

              <Show when={needsEndpoint()}>
                <div class="space-y-1">
                  <label
                    for="byos-endpoint-select"
                    class="block text-xs font-medium text-muted-foreground"
                  >
                    <T>Ditto endpoint</T>
                  </label>
                  <select
                    id="byos-endpoint-select"
                    class="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                    value={endpoint()}
                    disabled={busy() || endpointSlugs().length === 0}
                    onChange={(e) => {
                      setEndpoint(e.currentTarget.value)
                    }}
                  >
                    <Show when={endpointSlugs().length === 0}>
                      <option value="">
                        {t(msg("No Ditto endpoint available"))}
                      </option>
                    </Show>
                    <For each={endpointSlugs()}>
                      {(slug) => <option value={slug}>{slug}</option>}
                    </For>
                  </select>
                </div>
                <Show when={endpointsQuery.isError}>
                  <Button
                    type="button"
                    variant="ghost"
                    class="min-h-11"
                    onClick={() => void endpointsQuery.refetch()}
                  >
                    <T>Retry loading endpoints</T>
                  </Button>
                </Show>
              </Show>

              <fieldset class="space-y-1.5">
                <legend class="block text-xs font-medium text-muted-foreground">
                  <T>Session mode</T>
                </legend>
                <div class="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    aria-pressed={sessionMode() === "chat" ? "true" : "false"}
                    data-testid="byos-mode-chat"
                    disabled={busy() || !harnessSupportsChat(harness())}
                    class={`min-h-11 rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors disabled:opacity-50 ${
                      sessionMode() === "chat"
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-input bg-background text-muted-foreground hover:bg-muted/50"
                    }`}
                    onClick={() => handleModeChange("chat")}
                  >
                    <span class="block text-sm font-medium text-foreground">
                      <T>Chat with Ditto tools</T>
                    </span>
                    <span class="block text-[11px] text-muted-foreground">
                      <T>No project folder needed</T>
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-pressed={sessionMode() === "coding" ? "true" : "false"}
                    data-testid="byos-mode-coding"
                    disabled={busy() || availableProjects().length === 0}
                    class={`min-h-11 rounded-md border px-3 py-2 text-left text-xs font-medium transition-colors disabled:opacity-50 ${
                      sessionMode() === "coding"
                        ? "border-primary bg-primary/10 text-foreground"
                        : "border-input bg-background text-muted-foreground hover:bg-muted/50"
                    }`}
                    onClick={() => handleModeChange("coding")}
                  >
                    <span class="block text-sm font-medium text-foreground">
                      <T>Hybrid coding + chat</T>
                    </span>
                    <span class="block text-[11px] text-muted-foreground">
                      {availableProjects().length > 0 ? (
                        <T>Run inside a local project</T>
                      ) : (
                        <T>Add a project in Desktop</T>
                      )}
                    </span>
                  </button>
                </div>
              </fieldset>

              <Show
                when={
                  sessionMode() === "coding" && availableProjects().length > 0
                }
              >
                <div class="space-y-1">
                  <label
                    for="byos-project-select"
                    class="block text-xs font-medium text-muted-foreground"
                  >
                    <T>Project folder</T>
                  </label>
                  <select
                    id="byos-project-select"
                    class="min-h-11 w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground"
                    value={project()}
                    disabled={busy()}
                    onChange={(e) => {
                      setProject(e.currentTarget.value)
                    }}
                  >
                    <For each={availableProjects()}>
                      {(name) => <option value={name}>{name}</option>}
                    </For>
                  </select>
                </div>
              </Show>

              <div class="space-y-1">
                <label
                  for="byos-prompt-input"
                  class="block text-xs font-medium text-muted-foreground"
                >
                  <T>Initial message</T>
                </label>
                <textarea
                  id="byos-prompt-input"
                  rows={3}
                  class="w-full rounded-md border border-input bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground"
                  placeholder={
                    sessionMode() === "chat"
                      ? t(
                          msg(
                            "Ask anything using your own subscription and Ditto memories/tools…"
                          )
                        )
                      : t(
                          msg(
                            "Describe what to build, debug, or review in this project…"
                          )
                        )
                  }
                  value={prompt()}
                  disabled={busy()}
                  onInput={(e) => setPrompt(e.currentTarget.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                      e.preventDefault()
                      void submit()
                    }
                  }}
                />
              </div>

              <Show when={errorText()}>
                {(message) => (
                  <p
                    role="alert"
                    class="text-sm text-destructive"
                    data-testid="byos-launcher-error"
                  >
                    {message()}
                  </p>
                )}
              </Show>

              <DialogFooter>
                <Button
                  type="button"
                  variant="ghost"
                  class="min-h-11"
                  disabled={busy()}
                  onClick={() => setOpen(false)}
                >
                  <T>Cancel</T>
                </Button>
                <Button
                  type="submit"
                  class="min-h-11"
                  disabled={!canSubmit()}
                  data-testid="byos-launcher-submit"
                >
                  {busy() ? <T>Starting…</T> : <T>Start session</T>}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      </section>
    </Show>
  )
}

/**
 * Bring Your Own Subscription launcher, shown on the Code start page.
 * Shown whenever at least one online Ditto Desktop / `heyditto host` accepts
 * remote session starts, independent of the internal `remote_coding_tasks` flag.
 */
export default function DesktopSubscriptionLauncher(props: {
  mobile?: boolean
  onNavigate?: () => void
}) {
  // Guard unit tests that render BotSidebar without a QueryClientProvider.
  if (!tryUseQueryClient()) return null
  return (
    <DesktopSubscriptionLauncherInner
      mobile={props.mobile}
      onNavigate={props.onNavigate}
    />
  )
}
