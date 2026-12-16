import { createMemo, createSignal, For, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import { startHostSession } from "@/api/sessionControl"
import { Button } from "@/components/ui/button"
import { requestSettings } from "@/hooks/useHomeScreen"
import { useRemoteSessionsDirectory } from "@/hooks/useRemoteSessionsDirectory"
import { useInferenceEndpoints } from "@/hooks/useInferenceEndpoints"
import { useHosts } from "@/hooks/useSessionControl"
import { msg, T, useT } from "@/i18n"
import { toUserFacingError } from "@/lib/errors/userFacingError"
import { isLocalComputerSettingsVisible } from "@/lib/localComputerSettings"
import { queryData } from "@/lib/queryData"
import { startCodeTaskFromComposer } from "./codeComposer"
import {
  blockedMachines,
  type CodingTaskLaunchResult,
  type CodingTaskTarget,
  defaultRoute,
  harnessRoutes,
  hostLabel,
  launchableMachines,
  launchCodingTasks,
  machineDefaults,
  machineNeedsEndpoint,
  pendingStartKeys,
  reconcileInferenceRoute,
  startableHarnesses,
  startFingerprint,
  startOutcomeIsDefinite,
} from "./codingTaskLaunch"
import type { JSX } from "@solidjs/web"

type MachineChoice = {
  selected: boolean
  project: string
  harness: string
  endpoint: string
  inference: string
}

const HARNESS_NAMES: Record<string, string> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  grok: "Grok",
  cursor: "Cursor",
  opencode: "OpenCode",
  antigravity: "Antigravity",
}

function harnessName(id: string): string {
  return HARNESS_NAMES[id] ?? id
}

/**
 * Route names as the person sees them. Only Ditto Router puts the session's
 * transcript in Ditto (and bills Ditto credits); the others run on the
 * machine's own subscription or CLIProxy and show controls only.
 */
function routeLabel(route: string, t: ReturnType<typeof useT>): string {
  switch (route) {
    case "router":
      return t(msg("Ditto Router · transcript here"))
    case "native":
      return t(msg("Own subscription"))
    case "cliproxy":
      return t(msg("CLIProxy"))
    default:
      return route
  }
}

function newRequestId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`
}

/**
 * "Start on your machines": one prompt, spawned at once onto any of the
 * person's own computers that accept coding sessions (Ditto Desktop's "Let
 * Ditto start coding sessions on this computer", or `heyditto host`) and,
 * optionally, Ditto Cloud. Each machine runs the prompt in its own session
 * (default permission mode: the harness asks before it acts, and the question
 * shows up in the session's thread here). Behind FlagRemoteCodingTasks.
 */
export function CodeTaskLauncher(): JSX.Element {
  const t = useT()
  const queryClient = useQueryClient()
  const hostsState = useHosts()
  const directory = useRemoteSessionsDirectory()

  const ready = createMemo(() => launchableMachines(hostsState.hosts()))
  const blocked = createMemo(() => blockedMachines(hostsState.hosts()))
  const endpointsQuery = useInferenceEndpoints(undefined, () =>
    ready().some(machineNeedsEndpoint)
  )
  // Plain slugs, never the query's live rows.
  const endpointSlugs = createMemo(() =>
    endpointsQuery.isSuccess
      ? (queryData(endpointsQuery)?.endpoints ?? []).map((e) => e.slug)
      : []
  )

  const [prompt, setPrompt] = createSignal("")
  const [choices, setChoices] = createSignal<Record<string, MachineChoice>>({})
  const [cloud, setCloud] = createSignal(false)
  const [worktree, setWorktree] = createSignal(true)
  const [busy, setBusy] = createSignal(false)
  const [results, setResults] = createSignal<CodingTaskLaunchResult[]>([])

  const choiceFor = (hostId: string): MachineChoice => {
    const existing = choices()[hostId]
    const host = ready().find((h) => h.id === hostId)
    if (existing) {
      let resolved = existing
      // A choice made while endpoints were loading picks up the default.
      const fallback = endpointSlugs()[0]
      if (
        !resolved.endpoint &&
        fallback &&
        host &&
        machineNeedsEndpoint(host)
      ) {
        resolved = { ...resolved, endpoint: fallback }
      }
      if (host && resolved.inference) {
        const pendingFp = startFingerprint(
          {
            kind: "machine",
            hostId,
            name: hostLabel(host),
            project: resolved.project,
            harness: resolved.harness,
            ...(machineNeedsEndpoint(host)
              ? { endpoint: resolved.endpoint }
              : {}),
            inference: resolved.inference,
          },
          prompt(),
          worktree()
        )
        const nextInference = reconcileInferenceRoute(
          host,
          resolved.harness,
          resolved.inference,
          pendingStartKeys.has(pendingFp)
        )
        if (nextInference !== resolved.inference) {
          resolved = { ...resolved, inference: nextInference }
        }
      }
      return resolved
    }
    const defaults = host
      ? machineDefaults(host)
      : { project: "", harness: "", inference: "" }
    // A machine without a default Ditto endpoint starts on the first one.
    const endpoint =
      host && machineNeedsEndpoint(host) ? (endpointSlugs()[0] ?? "") : ""
    // The only ready machine starts selected: the common case is one Mac.
    return { selected: ready().length === 1, endpoint, ...defaults }
  }
  const updateChoice = (hostId: string, patch: Partial<MachineChoice>) =>
    setChoices((prev) => ({
      ...prev,
      [hostId]: { ...choiceFor(hostId), ...patch },
    }))

  const targets = createMemo<CodingTaskTarget[]>(() => {
    const out: CodingTaskTarget[] = []
    for (const host of ready()) {
      const c = choiceFor(host.id)
      const needsEndpoint = machineNeedsEndpoint(host)
      if (
        c.selected &&
        c.project &&
        c.harness &&
        (!needsEndpoint || c.endpoint)
      ) {
        out.push({
          kind: "machine",
          hostId: host.id,
          name: hostLabel(host),
          project: c.project,
          harness: c.harness,
          ...(needsEndpoint ? { endpoint: c.endpoint } : {}),
          ...(c.inference ? { inference: c.inference } : {}),
        })
      }
    }
    if (cloud()) out.push({ kind: "cloud" })
    return out
  })
  // Selected machines that cannot be sent the task yet: Start waits rather
  // than starting on the others and silently skipping these.
  const missingEndpoint = createMemo(() =>
    ready().filter((host) => {
      const c = choiceFor(host.id)
      return c.selected && machineNeedsEndpoint(host) && !c.endpoint
    })
  )
  const canStart = () =>
    !busy() &&
    prompt().trim().length > 0 &&
    targets().length > 0 &&
    missingEndpoint().length === 0

  // One idempotency key per start, kept across retries (and remounts) until
  // that start is known to have succeeded or been refused.
  const startKeys = pendingStartKeys

  const openThread = async (threadId: string) => {
    await directory.query.refetch()
    const row = directory.rows().find((r) => r.threadId === threadId)
    if (row) directory.openRow(row)
  }

  const start = async () => {
    if (!canStart()) return
    setBusy(true)
    setResults([])
    try {
      const out = await launchCodingTasks(
        targets(),
        prompt(),
        { worktree: worktree() },
        {
          startHost: startHostSession,
          startCloud: async (text) => {
            const res = await startCodeTaskFromComposer({
              prompt: text,
              displayPrompt: text,
              contextMentions: [],
            })
            return res.status === "started"
              ? { jobId: res.jobId }
              : { reason: res.reason }
          },
          requestIdFor: (target) => {
            const fp = startFingerprint(target, prompt(), worktree())
            let key = startKeys.get(fp)
            if (!key) {
              key = newRequestId()
              startKeys.set(fp, key)
            }
            return key
          },
        }
      )
      setResults(out)
      for (const r of out) {
        if (r.target.kind === "cloud") {
          if (r.status === "started") setCloud(false)
          continue
        }
        const fp = startFingerprint(r.target, prompt(), worktree())
        if (r.status === "started") {
          // A retry of the rest must not start this one again.
          startKeys.delete(fp)
          updateChoice(r.target.hostId, { selected: false })
        } else if (startOutcomeIsDefinite(r.error)) {
          startKeys.delete(fp)
        }
      }
      void queryClient.invalidateQueries({
        queryKey: ["remoteSessionDirectory"],
      })
      if (out.every((r) => r.status === "started")) setPrompt("")
    } finally {
      setBusy(false)
    }
  }

  const resultLabel = (r: CodingTaskLaunchResult) =>
    r.target.kind === "cloud" ? t(msg("Ditto Cloud")) : r.target.name

  const visible = () => ready().length > 0 || blocked().length > 0

  return (
    <Show when={visible()}>
      <section
        class="code-launcher"
        aria-label={t(msg("Start a coding task on your machines"))}
        data-testid="code-task-launcher"
      >
        <div class="code-launcher-head">
          <h2>
            <T>Start on your machines</T>
          </h2>
          <button
            type="button"
            class="code-remote-strip-manage"
            onClick={() =>
              requestSettings(
                isLocalComputerSettingsVisible()
                  ? "local-computer"
                  : "ditto-code"
              )
            }
          >
            <T>Devices</T>
          </button>
        </div>

        <textarea
          class="code-launcher-prompt"
          rows={3}
          placeholder={t(
            msg("Describe the task. It runs on each place you pick.")
          )}
          aria-label={t(msg("Task"))}
          value={prompt()}
          onInput={(e) => setPrompt(e.currentTarget.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault()
              void start()
            }
          }}
        />

        <div
          class="code-launcher-targets"
          role="group"
          aria-label={t(msg("Where to run it"))}
        >
          <For each={ready()}>
            {(host) => {
              const choice = () => choiceFor(host.id)
              return (
                <div
                  class="code-launcher-target"
                  data-host-id={host.id}
                  data-selected={choice().selected ? "true" : "false"}
                >
                  <label class="code-launcher-check">
                    <input
                      type="checkbox"
                      checked={choice().selected}
                      onChange={(e) =>
                        updateChoice(host.id, {
                          selected: e.currentTarget.checked,
                        })
                      }
                    />
                    <span
                      class="code-status-dot code-remote-dot"
                      data-online="true"
                      aria-hidden="true"
                    />
                    <span class="code-launcher-name">{hostLabel(host)}</span>
                  </label>
                  <select
                    aria-label={t(msg("Project on {{name}}"), {
                      name: hostLabel(host),
                    })}
                    value={choice().project}
                    onChange={(e) =>
                      updateChoice(host.id, { project: e.currentTarget.value })
                    }
                  >
                    <For each={host.inventory?.projects ?? []}>
                      {(project) => <option value={project}>{project}</option>}
                    </For>
                  </select>
                  <select
                    aria-label={t(msg("Coding tool on {{name}}"), {
                      name: hostLabel(host),
                    })}
                    value={choice().harness}
                    onChange={(e) => {
                      const harness = e.currentTarget.value
                      // A new tool may not run on the route picked for the
                      // last one: start it on its own default.
                      updateChoice(host.id, {
                        harness,
                        inference: defaultRoute(host, harness),
                      })
                    }}
                  >
                    <For each={startableHarnesses(host)}>
                      {(id) => <option value={id}>{harnessName(id)}</option>}
                    </For>
                  </select>
                  <Show when={harnessRoutes(host, choice().harness).length > 0}>
                    <select
                      aria-label={t(msg("Inference for {{name}}"), {
                        name: hostLabel(host),
                      })}
                      value={choice().inference}
                      onChange={(e) =>
                        updateChoice(host.id, {
                          inference: e.currentTarget.value,
                        })
                      }
                    >
                      <For each={harnessRoutes(host, choice().harness)}>
                        {(route) => (
                          <option value={route}>{routeLabel(route, t)}</option>
                        )}
                      </For>
                    </select>
                  </Show>
                  <Show
                    when={
                      machineNeedsEndpoint(host) && endpointSlugs().length > 0
                    }
                  >
                    <select
                      aria-label={t(msg("Ditto endpoint on {{name}}"), {
                        name: hostLabel(host),
                      })}
                      title={t(
                        msg(
                          "This computer has no default Ditto endpoint, so pick the one the session runs against."
                        )
                      )}
                      value={choice().endpoint}
                      onChange={(e) =>
                        updateChoice(host.id, {
                          endpoint: e.currentTarget.value,
                        })
                      }
                    >
                      <For each={endpointSlugs()}>
                        {(slug) => <option value={slug}>{slug}</option>}
                      </For>
                    </select>
                  </Show>
                </div>
              )
            }}
          </For>
          <div
            class="code-launcher-target"
            data-selected={cloud() ? "true" : "false"}
          >
            <label class="code-launcher-check">
              <input
                type="checkbox"
                checked={cloud()}
                onChange={(e) => setCloud(e.currentTarget.checked)}
              />
              <span class="code-launcher-name">
                <T>Ditto Cloud</T>
              </span>
            </label>
            <span class="code-launcher-hint">
              <T>
                Uses the repository picked in the composer, and asks you to
                approve.
              </T>
            </span>
          </div>
        </div>

        <Show when={blocked().length > 0}>
          <ul class="code-launcher-blocked">
            <For each={blocked()}>
              {(item) => (
                <li data-host-id={item.host.id}>
                  <span class="code-launcher-name">{hostLabel(item.host)}</span>{" "}
                  {item.reason === "offline"
                    ? t(msg("is offline."))
                    : item.reason === "not_enabled"
                      ? t(
                          msg(
                            "does not take coding tasks yet. In Ditto Desktop, turn on “Let Ditto start coding sessions on this computer” and add a project."
                          )
                        )
                      : item.reason === "no_project"
                        ? t(
                            msg(
                              "has no project Ditto may start sessions in. Add one in Ditto Desktop, or run heyditto host --project <folder>."
                            )
                          )
                        : t(
                            msg(
                              "has no coding tool signed in (Claude Code or Codex)."
                            )
                          )}
                </li>
              )}
            </For>
          </ul>
        </Show>

        <Show when={missingEndpoint().length > 0 && endpointsQuery.isPending}>
          <p role="status">
            <T>Loading inference endpoints…</T>
          </p>
        </Show>
        <Show when={missingEndpoint().length > 0 && endpointsQuery.isError}>
          <p role="alert">
            <T>Could not load inference endpoints.</T>{" "}
            <button
              type="button"
              class="underline"
              onClick={() => void endpointsQuery.refetch()}
            >
              <T>Try again</T>
            </button>
          </p>
        </Show>
        <Show when={missingEndpoint().length > 0 && endpointsQuery.isSuccess}>
          <p class="code-launcher-error" role="alert">
            {t(
              msg(
                "{{names}} has no default Ditto endpoint, and you have none to pick yet. Create one in Settings → Endpoints, or run heyditto endpoints use <endpoint> on that computer."
              ),
              { names: missingEndpoint().map(hostLabel).join(", ") }
            )}
          </p>
        </Show>

        <div class="code-launcher-actions">
          <label class="code-launcher-check">
            <input
              type="checkbox"
              checked={worktree()}
              onChange={(e) => setWorktree(e.currentTarget.checked)}
            />
            <span>
              <T>New git worktree on each machine</T>
            </span>
          </label>
          <Button
            type="button"
            disabled={!canStart()}
            onClick={() => void start()}
            data-testid="code-task-launcher-start"
          >
            {busy()
              ? t(msg("Starting…"))
              : targets().length > 1
                ? t(msg("Start on {{count}}"), { count: targets().length })
                : t(msg("Start"))}
          </Button>
        </div>

        <Show when={results().length > 0}>
          <ul class="code-launcher-results" aria-live="polite">
            <For each={results()}>
              {(r) => (
                <li data-status={r.status}>
                  <span class="code-launcher-name">{resultLabel(r)}</span>
                  <Show
                    when={r.status === "started" ? r : undefined}
                    fallback={
                      <span class="code-launcher-error">
                        {r.status === "failed"
                          ? toUserFacingError(r.error, t, {
                              operation: t(msg("Couldn't start there")),
                            }).message
                          : ""}
                      </span>
                    }
                  >
                    {(ok) => (
                      <Show
                        when={ok().threadId}
                        fallback={
                          <span>
                            <T>Waiting for your approval in Your tasks.</T>
                          </span>
                        }
                      >
                        {(threadId) => (
                          <button
                            type="button"
                            class="code-launcher-open"
                            onClick={() => void openThread(threadId())}
                          >
                            <T>Started · Open</T>
                          </button>
                        )}
                      </Show>
                    )}
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </section>
    </Show>
  )
}
