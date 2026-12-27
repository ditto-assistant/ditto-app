import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  onSettled,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import {
  SettingsDisclosure,
  SettingsGroup,
} from "@/components/shell/SettingsPrimitives"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useAuth } from "@/hooks/useAuth"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { msg, T, useT } from "@/i18n"
import type {
  DesktopBrowserStatus,
  DesktopCapabilityResult,
  DesktopCliProxyStatus,
  DesktopEngine,
  DesktopMemoryMatch,
  DesktopMemoryStatus,
  DesktopOmniSynthStatus,
  DesktopPiStatus,
} from "@/types/desktopCapabilities"

const TERMINAL_KEY = "settings"
const [piRefreshTick, setPiRefreshTick] = createSignal(0)

function useAccountScopedRunner() {
  const { user } = useAuth()
  const uid = () => user()?.uid
  const [failed, setFailed] = createSignal("")

  async function run<T>(
    call: (uid: string) => Promise<DesktopCapabilityResult<T>> | undefined,
    failure: string
  ): Promise<T | undefined> {
    const account = uid()
    if (!account) return undefined
    const result = await call(account)
    if (uid() !== account) return undefined
    if (!result?.ok) {
      setFailed(failure)
      return undefined
    }
    setFailed("")
    return result.value
  }

  return { uid, failed, setFailed, run }
}

/** Local memory indexing, watched folders, export, and index search. */
export function DesktopLocalMemoryPanel() {
  const t = useT()
  const api = window.dittoDesktop?.capabilities
  const { uid, failed, setFailed, run } = useAccountScopedRunner()
  const [memory, setMemory] = createSignal<DesktopMemoryStatus>()
  const [progress, setProgress] = createSignal("")
  const [query, setQuery] = createSignal("")
  const [matches, setMatches] = createSignal<DesktopMemoryMatch[]>([])

  const refreshMemory = async () => {
    const value = await run(
      (id) => api?.memoryStatus(id),
      t(msg("Couldn't read the local memory index."))
    )
    if (value) setMemory(value)
  }

  createEffect(uid, (account) => {
    setMemory(undefined)
    setMatches([])
    setProgress("")
    setFailed("")
    if (!account || !api) return
    void refreshMemory()
  })

  onSettled(() => {
    if (!api) return
    return api.onEvent((event) => {
      if (event.scope === "memory") {
        setProgress(event.type === "done" ? "" : (event.message ?? ""))
        if (event.type === "done") void refreshMemory()
      }
    })
  })

  const search = async () => {
    const value = await run(
      (id) => api?.memorySearch(id, query()),
      t(msg("Couldn't search the local memory index."))
    )
    if (value) setMatches(value.matches)
  }

  return (
    <Show when={api && uid()}>
      <Show when={failed()}>
        <p role="alert" class="text-sm text-muted-foreground">
          {failed()}
        </p>
      </Show>
      <SettingsGroup
        title={t(msg("Local memory"))}
        description={t(
          msg(
            "Index code folders and coding-agent history on this computer for this account. The index stays here unless you export it or allow a chat engine to receive excerpts."
          )
        )}
      >
        <div class="space-y-3">
          <p class="text-sm text-muted-foreground">
            {t(msg("{{count}} indexed items"), {
              count: Object.values(memory()?.stats ?? {}).reduce(
                (sum, value) => sum + (Number(value) || 0),
                0
              ),
            })}
            <Show when={memory()?.memoryEngine}>
              {" · "}
              <T>Memory engine on</T>
            </Show>
          </p>
          <ul class="space-y-1">
            <For each={memory()?.roots ?? []}>
              {(root) => (
                <li class="flex items-center justify-between gap-2 text-sm">
                  <span class="min-w-0 break-all">{root}</span>
                  <Button
                    variant="ghost"
                    onClick={async () => {
                      const roots = await run(
                        (id) => api?.memoryRemoveRoot(id, root),
                        t(msg("Couldn't remove that folder."))
                      )
                      if (roots) void refreshMemory()
                    }}
                  >
                    <T>Remove</T>
                  </Button>
                </li>
              )}
            </For>
          </ul>
          <div class="flex flex-wrap gap-2">
            <Button
              variant="outline"
              onClick={async () => {
                await run(
                  (id) => api?.memoryChooseRoot(id),
                  t(msg("Couldn't add that folder."))
                )
                void refreshMemory()
              }}
            >
              <T>Add folder</T>
            </Button>
            <Button
              disabled={memory()?.scanning}
              onClick={async () => {
                setMemory(
                  (current) => current && { ...current, scanning: true }
                )
                await run(
                  (id) => api?.memoryScan(id),
                  t(msg("The scan stopped. Try again."))
                )
                void refreshMemory()
              }}
            >
              <T>Scan now</T>
            </Button>
            <Show when={memory()?.codingChats === false}>
              <Button
                variant="outline"
                disabled={memory()?.scanning}
                onClick={async () => {
                  await run(
                    (id) => api?.memoryAddCodingChats?.(id),
                    t(msg("The scan stopped. Try again."))
                  )
                  void refreshMemory()
                }}
              >
                <T>Index Codex and Cursor chats</T>
              </Button>
            </Show>
            <Show when={memory()?.codingChats || memory()?.hasCodingChats}>
              <Button
                variant="outline"
                disabled={memory()?.scanning}
                onClick={async () => {
                  await run(
                    (id) => api?.memoryRemoveCodingChats?.(id),
                    t(
                      msg(
                        "Couldn't remove those chats. Wait for scanning to finish."
                      )
                    )
                  )
                  void refreshMemory()
                }}
              >
                <T>Remove Codex and Cursor chats</T>
              </Button>
            </Show>
            <Button
              variant="ghost"
              onClick={() =>
                void run(
                  (id) => api?.memoryExport(id),
                  t(msg("Couldn't export the local memory index."))
                )
              }
            >
              <T>Export for Ditto import</T>
            </Button>
          </div>
          <Show when={progress()}>
            <p class="text-sm text-muted-foreground" aria-live="polite">
              {progress()}
            </p>
          </Show>
          <form
            class="flex gap-2"
            onSubmit={(event) => {
              event.preventDefault()
              void search()
            }}
          >
            <Input
              aria-label={t(msg("Search local memory"))}
              value={query()}
              maxlength={500}
              placeholder={t(msg("Search local memory"))}
              onInput={(event) => setQuery(event.currentTarget.value)}
            />
            <Button type="submit" variant="outline">
              <T>Search</T>
            </Button>
          </form>
          <For each={matches()}>
            {(match) => (
              <article class="space-y-1 border-t border-border pt-2">
                <h4 class="text-sm font-semibold">
                  {match.source} · {match.title}
                </h4>
                <p class="whitespace-pre-wrap text-sm text-muted-foreground">
                  {match.excerpt}
                </p>
              </article>
            )}
          </For>
        </div>
      </SettingsGroup>
    </Show>
  )
}

/** Sandboxed Ditto Code (Pi) workspace tasks with on-demand Terminal & Browser disclosures. */
export function DesktopWorkspaceTasksPanel() {
  const t = useT()
  const api = window.dittoDesktop?.capabilities
  const { uid, failed, setFailed, run } = useAccountScopedRunner()
  const [pi, setPi] = createSignal<DesktopPiStatus>()
  const [prompt, setPrompt] = createSignal("")
  const [sessionId, setSessionId] = createSignal<string>()
  const [streaming, setStreaming] = createSignal("")
  const [terminalDisclosureOpen, setTerminalDisclosureOpen] =
    createSignal(false)
  const [terminalOpen, setTerminalOpen] = createSignal(false)
  const [terminalOutput, setTerminalOutput] = createSignal("")
  const [terminalInput, setTerminalInput] = createSignal("")
  const [browserDisclosureOpen, setBrowserDisclosureOpen] = createSignal(false)
  const [browser, setBrowser] = createSignal<DesktopBrowserStatus>()
  const [address, setAddress] = createSignal("")
  const [browserOpen, setBrowserOpen] = createSignal(false)
  let browserFrame: HTMLDivElement | undefined

  const refreshPi = async () => {
    const value = await run(
      (id) => api?.piStatus(id),
      t(msg("Couldn't read Ditto Code on this computer."))
    )
    if (value) setPi(value)
  }

  // The native browser and terminal are owned per account; close the previous
  // account's by its own uid before switching to the next one.
  let shownAccount: string | undefined
  createEffect(uid, (account) => {
    const previous = shownAccount
    shownAccount = account
    if (previous && previous !== account) {
      if (browserOpen()) void api?.browserHide(previous)
      if (terminalOpen()) void api?.terminalClose(previous, TERMINAL_KEY)
    }
    setPi(undefined)
    setSessionId(undefined)
    setStreaming("")
    setTerminalOpen(false)
    setTerminalDisclosureOpen(false)
    setTerminalOutput("")
    setBrowserOpen(false)
    setBrowserDisclosureOpen(false)
    setFailed("")
    if (!account || !api) return
    void refreshPi()
  })

  const draft = useComposerDraft({
    agentID: () =>
      [
        "__desktop_pi__",
        pi()?.workspace ?? "choose",
        sessionId() ?? "new",
      ].join(":"),
    kgID: () => null,
    localOnly: true,
  })
  createEffect(
    () => [draft.scopeKey(), draft.hydration()] as const,
    ([, saved]) => {
      setPrompt(saved?.prompt ?? "")
    }
  )

  onSettled(() => {
    if (!api) return
    return api.onEvent((event) => {
      if (event.scope === "pi") {
        if (event.type === "start") setStreaming("")
        else if (event.type === "text")
          setStreaming((text) => text + (event.text ?? ""))
        else if (["done", "error", "cancelled"].includes(event.type)) {
          setStreaming("")
          void refreshPi()
        }
      } else if (event.scope === "terminal" && event.key === TERMINAL_KEY) {
        if (event.type === "data")
          setTerminalOutput((output) =>
            (output + (event.data ?? "")).slice(-100000)
          )
        else setTerminalOpen(false)
      } else if (event.scope === "browser" && event.status) {
        setBrowser(event.status)
      }
    })
  })

  createEffect(piRefreshTick, (_tick, previous) => {
    if (previous === undefined || !uid() || !api) return
    void refreshPi()
  })

  const placeBrowser = () => {
    if (!browserOpen() || !browserFrame) return
    const rect = browserFrame.getBoundingClientRect()
    void run(
      (id) =>
        api?.browserShow(id, {
          x: rect.left,
          y: rect.top,
          width: rect.width,
          height: rect.height,
        }),
      t(msg("Couldn't open the browser panel."))
    )
  }
  createEffect(browserOpen, (open) => {
    if (!open) {
      void run((id) => api?.browserHide(id), "")
      return
    }
    queueMicrotask(placeBrowser)
    const observer = new ResizeObserver(placeBrowser)
    if (browserFrame) observer.observe(browserFrame)
    window.addEventListener("resize", placeBrowser)
    window.addEventListener("scroll", placeBrowser, true)
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", placeBrowser)
      window.removeEventListener("scroll", placeBrowser, true)
    }
  })

  onCleanup(() => {
    const account = uid()
    if (account && browserOpen()) void api?.browserHide(account)
    if (account && terminalOpen())
      void api?.terminalClose(account, TERMINAL_KEY)
  })

  const runPi = async () => {
    const submitted = prompt()
    if (!submitted.trim()) return
    const value = await run(
      (id) => api?.piRun(id, submitted, sessionId()),
      t(msg("Ditto Code couldn't start. Check its model setup and try again."))
    )
    if (value) {
      draft.discard()
      setPrompt("")
      void refreshPi()
    }
  }
  const openTerminal = async () => {
    const value = await run(
      (id) => api?.terminalOpen(id, TERMINAL_KEY, 100, 30),
      t(msg("Couldn't open a terminal in the project folder."))
    )
    if (value) {
      setTerminalOutput(value.output)
      setTerminalOpen(true)
    }
  }
  const sendTerminal = async () => {
    const line = terminalInput()
    setTerminalInput("")
    await run(
      (id) => api?.terminalWrite(id, TERMINAL_KEY, `${line}\n`),
      t(msg("The terminal stopped. Open it again."))
    )
  }

  return (
    <Show when={api && uid()}>
      <Show when={failed()}>
        <p role="alert" class="text-sm text-muted-foreground">
          {failed()}
        </p>
      </Show>
      <SettingsGroup
        title={t(msg("Ditto Code with local memory"))}
        description={t(
          msg(
            "Ditto Code runs in a sandbox on this computer, reads your local memory as evidence and can edit only the project you choose."
          )
        )}
      >
        <div class="space-y-3">
          <p class="text-sm text-muted-foreground">
            {pi()?.available === false
              ? t(
                  msg(
                    "This build lacks the local runner for sandboxed workspace tasks. You can still open Code."
                  )
                )
              : pi()?.model.model}
          </p>
          <div class="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              disabled={pi()?.active != null}
              onClick={async () => {
                await run(
                  (id) => api?.piChooseWorkspace(id),
                  t(msg("Couldn't use that project folder."))
                )
                setSessionId(undefined)
                void refreshPi()
              }}
            >
              <T>Choose project</T>
            </Button>
            <Button
              variant="ghost"
              disabled={pi()?.active != null}
              onClick={async () => {
                await run(
                  (id) => api?.piDefaultWorkspace(id),
                  t(msg("Couldn't use the Ditto workspace."))
                )
                setSessionId(undefined)
                void refreshPi()
              }}
            >
              <T>Use Ditto workspace</T>
            </Button>
            <Show when={pi()?.available && !pi()?.model.ready}>
              <Button
                variant="outline"
                onClick={() =>
                  void run(
                    (id) => api?.piLogin(id),
                    t(msg("Couldn't open model setup."))
                  )
                }
              >
                <T>Set up model</T>
              </Button>
            </Show>
          </div>
          <span class="block break-all text-sm text-muted-foreground">
            {pi()?.workspace}
          </span>
          <Textarea
            aria-label={t(msg("Ditto Code task"))}
            value={prompt()}
            maxlength={12000}
            placeholder={t(msg("What would you like Ditto Code to do?"))}
            onInput={(event) => {
              setPrompt(event.currentTarget.value)
              draft.save(event.currentTarget.value)
            }}
          />
          <div class="flex flex-wrap gap-2">
            <Button
              disabled={
                !pi()?.available ||
                !pi()?.model.ready ||
                pi()?.active != null ||
                !prompt().trim()
              }
              onClick={() => void runPi()}
            >
              <T>Run Ditto Code</T>
            </Button>
            <Show when={pi()?.active != null}>
              <Button
                variant="outline"
                onClick={() =>
                  void run(
                    (id) => api?.piCancel(id),
                    t(msg("Couldn't stop Ditto Code."))
                  )
                }
              >
                <T>Stop</T>
              </Button>
            </Show>
            <Show when={sessionId()}>
              <Button variant="ghost" onClick={() => setSessionId(undefined)}>
                <T>New conversation</T>
              </Button>
            </Show>
          </div>
          <Show when={streaming()}>
            <MarkdownRenderer>{streaming()}</MarkdownRenderer>
          </Show>
          <For each={pi()?.runs ?? []}>
            {(entry) => (
              <article class="space-y-2 border-t border-border py-3">
                <h4 class="text-sm font-semibold">{entry.prompt}</h4>
                <p class="text-sm text-muted-foreground">{entry.status}</p>
                <MarkdownRenderer>{entry.response}</MarkdownRenderer>
                <Show when={entry.sessionId && pi()?.active !== entry.id}>
                  <Button
                    variant="ghost"
                    onClick={() => setSessionId(entry.sessionId!)}
                  >
                    <T>Continue conversation</T>
                  </Button>
                </Show>
              </article>
            )}
          </For>
        </div>
      </SettingsGroup>

      <SettingsGroup title={t(msg("Workspace tools"))}>
        <SettingsDisclosure
          open={terminalDisclosureOpen()}
          onOpenChange={(open) => {
            setTerminalDisclosureOpen(open)
            if (!open && terminalOpen()) {
              void run((id) => api?.terminalClose(id, TERMINAL_KEY), "")
              setTerminalOpen(false)
            }
          }}
          label={t(msg("Terminal"))}
          title={t(msg("Terminal"))}
          description={t(
            msg("A shell in Ditto Code's project folder on this computer.")
          )}
        >
          <div class="space-y-2">
            <Show
              when={terminalOpen()}
              fallback={
                <Button variant="outline" onClick={() => void openTerminal()}>
                  <T>Open terminal</T>
                </Button>
              }
            >
              <pre
                class="max-h-72 overflow-auto rounded-md border border-border bg-background p-2 text-xs"
                aria-live="polite"
              >
                {terminalOutput()}
              </pre>
              <form
                class="flex gap-2"
                onSubmit={(event) => {
                  event.preventDefault()
                  void sendTerminal()
                }}
              >
                <Input
                  aria-label={t(msg("Terminal command"))}
                  value={terminalInput()}
                  onInput={(event) =>
                    setTerminalInput(event.currentTarget.value)
                  }
                />
                <Button type="submit" variant="outline">
                  <T>Send</T>
                </Button>
                <Button
                  variant="ghost"
                  onClick={async () => {
                    await run((id) => api?.terminalClose(id, TERMINAL_KEY), "")
                    setTerminalOpen(false)
                  }}
                >
                  <T>Close</T>
                </Button>
              </form>
            </Show>
          </div>
        </SettingsDisclosure>

        <SettingsDisclosure
          open={browserDisclosureOpen()}
          onOpenChange={(open) => {
            setBrowserDisclosureOpen(open)
            if (!open && browserOpen()) setBrowserOpen(false)
          }}
          label={t(msg("Browser"))}
          title={t(msg("Browser"))}
          description={t(
            msg(
              "A browser for this account that Ditto Code can also use. Its sign-ins are kept apart from other accounts."
            )
          )}
        >
          <div class="space-y-2">
            <form
              class="flex flex-wrap gap-2"
              onSubmit={async (event) => {
                event.preventDefault()
                setBrowserOpen(true)
                const status = await run(
                  (id) => api?.browserNavigate(id, address()),
                  t(msg("Enter a web address that starts with http or https."))
                )
                if (status) setBrowser(status)
              }}
            >
              <Input
                aria-label={t(msg("Web address"))}
                value={address()}
                maxlength={2048}
                placeholder="https://"
                onInput={(event) => setAddress(event.currentTarget.value)}
              />
              <Button type="submit" variant="outline">
                <T>Open</T>
              </Button>
              <For
                each={
                  [
                    ["back", t(msg("Back"))],
                    ["forward", t(msg("Forward"))],
                    ["reload", t(msg("Reload"))],
                  ] as const
                }
              >
                {([action, label]) => (
                  <Button
                    variant="ghost"
                    disabled={!browserOpen()}
                    onClick={() =>
                      void run(
                        (id) =>
                          action === "back"
                            ? api?.browserBack(id)
                            : action === "forward"
                              ? api?.browserForward(id)
                              : api?.browserReload(id),
                        ""
                      )
                    }
                  >
                    {label}
                  </Button>
                )}
              </For>
              <Show when={browserOpen()}>
                <Button variant="ghost" onClick={() => setBrowserOpen(false)}>
                  <T>Close</T>
                </Button>
              </Show>
            </form>
            <Show when={browser()?.error}>
              <p role="alert" class="text-sm text-muted-foreground">
                {browser()?.error}
              </p>
            </Show>
            <Show when={browserOpen()}>
              <div
                ref={(element) => (browserFrame = element)}
                class="h-96 w-full rounded-md border border-border"
                aria-label={browser()?.title ?? t(msg("Browser"))}
                role="region"
              />
            </Show>
          </div>
        </SettingsDisclosure>
      </SettingsGroup>
    </Show>
  )
}

/** Installed local coding engines (sign in and update). */
export function DesktopCodingEnginesPanel() {
  const t = useT()
  const api = window.dittoDesktop?.capabilities
  const { uid, failed, setFailed, run } = useAccountScopedRunner()
  const [engines, setEngines] = createSignal<DesktopEngine[]>([])
  const [cliproxy, setCliproxy] = createSignal<DesktopCliProxyStatus | null>(
    null
  )
  const [updating, setUpdating] = createSignal<string | null>(null)

  const refreshEngines = async () => {
    const value = await run(
      (id) => api?.enginesStatus(id),
      t(msg("Couldn't check the installed coding engines."))
    )
    if (value) {
      setEngines(value.engines)
      setCliproxy(value.cliproxy ?? null)
      setUpdating(value.updating)
    }
  }

  createEffect(uid, (account) => {
    setEngines([])
    setCliproxy(null)
    setUpdating(null)
    setFailed("")
    if (!account || !api) return
    void refreshEngines()
  })

  onSettled(() => {
    if (!api) return
    return api.onEvent((event) => {
      if (event.scope === "engines") {
        setUpdating(event.updating ? event.provider : null)
        if (!event.updating) void refreshEngines()
      }
    })
  })

  const providerSummary = () => {
    const providers = cliproxy()?.providers ?? []
    return providers.map((p) => p.label).join(", ")
  }

  return (
    <Show when={api && uid()}>
      <Show when={failed()}>
        <p role="alert" class="text-sm text-muted-foreground">
          {failed()}
        </p>
      </Show>
      <SettingsGroup
        title={t(msg("Coding engines"))}
        description={t(
          msg(
            "Ditto automatically routes local coding tasks through CLIProxy when detected on this computer, and also supports signing into each engine natively in Terminal."
          )
        )}
      >
        <Show when={cliproxy()?.state === "ready"}>
          <div class="mb-3 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            <span class="font-medium text-foreground">
              {t(msg("CLIProxy detected on localhost:{{port}}"), {
                port: cliproxy()?.port ?? 8317,
              })}
            </span>
            <span>
              {" · "}
              {t(msg("{{count}} models"), {
                count: cliproxy()?.modelCount ?? 0,
              })}
            </span>
            <Show when={providerSummary()}>
              <span>
                {" · "}
                {t(msg("Providers: {{providers}}"), {
                  providers: providerSummary(),
                })}
              </span>
            </Show>
          </div>
        </Show>
        <Show when={cliproxy()?.state === "auth_required"}>
          <div class="mb-3 rounded-lg border border-border/60 bg-muted/40 px-3 py-2 text-xs text-muted-foreground">
            {t(
              msg(
                "CLIProxy detected on localhost:{{port}}, but an API key is required. Configure CLIPROXY_API_KEY or your CLIProxy config file."
              ),
              { port: cliproxy()?.port ?? 8317 }
            )}
          </div>
        </Show>
        <ul class="space-y-2">
          <For each={engines()}>
            {(engine) => (
              <li class="flex flex-wrap items-center justify-between gap-2">
                <span class="min-w-0 text-sm">
                  <span class="font-semibold">{engine.name}</span>
                  <Show when={engine.installed && engine.cliProxy?.available}>
                    <span class="ml-2 inline-flex items-center rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                      {t(msg("Ready via CLIProxy ({{count}} models)"), {
                        count: engine.cliProxy?.modelCount ?? 0,
                      })}
                    </span>
                  </Show>
                  <span class="block text-muted-foreground">
                    {engine.installed
                      ? (engine.version ?? engine.detail)
                      : t(msg("Not installed"))}
                  </span>
                </span>
                <span class="flex gap-2">
                  <Show when={engine.installed && engine.id !== "pi"}>
                    <Button
                      variant="ghost"
                      onClick={() =>
                        void run(
                          (id) => api?.enginesLogin(id, engine.id),
                          t(msg("Couldn't open the engine's sign-in."))
                        )
                      }
                    >
                      <T>Sign in</T>
                    </Button>
                  </Show>
                  <Show when={engine.updatable}>
                    <Button
                      variant="outline"
                      disabled={updating() !== null}
                      onClick={async () => {
                        await run(
                          (id) => api?.enginesUpdate(id, engine.id),
                          t(msg("The update didn't finish. Try again later."))
                        )
                        void refreshEngines()
                      }}
                    >
                      {updating() === engine.id
                        ? t(msg("Updating…"))
                        : t(msg("Update"))}
                    </Button>
                  </Show>
                </span>
              </li>
            )}
          </For>
        </ul>
      </SettingsGroup>
    </Show>
  )
}

/** Local OmniSynth bridge controls (Ditto Code access and chat Strudel relay). */
export function DesktopOmniSynthPanel(props: { onAccessChange?: () => void }) {
  const t = useT()
  const api = window.dittoDesktop?.capabilities
  const { uid, failed, setFailed, run } = useAccountScopedRunner()
  const [omnisynth, setOmnisynth] = createSignal<DesktopOmniSynthStatus>()

  const refreshOmniSynth = async () => {
    const value = await run(
      (id) => api?.omnisynthStatus(id),
      t(msg("Couldn't check OmniSynth."))
    )
    if (value) setOmnisynth(value)
  }

  createEffect(uid, (account) => {
    setOmnisynth(undefined)
    setFailed("")
    if (!account || !api) return
    void refreshOmniSynth()
  })

  onSettled(() => {
    if (!api) return
    return api.onEvent((event) => {
      if (event.scope === "omnisynth") void refreshOmniSynth()
    })
  })

  return (
    <Show when={api && uid()}>
      <Show when={failed()}>
        <p role="alert" class="text-sm text-muted-foreground">
          {failed()}
        </p>
      </Show>
      <SettingsGroup
        title={t(msg("OmniSynth"))}
        description={t(
          msg(
            "Connect OmniSynth on this computer. Access stays off until you turn it on for this account."
          )
        )}
      >
        <div class="flex flex-wrap items-center gap-3">
          <Switch
            aria-label={t(msg("Let Ditto Code use OmniSynth"))}
            checked={omnisynth()?.access ?? false}
            onChange={async (enabled: boolean) => {
              await run(
                (id) => api?.omnisynthSetAccess(id, enabled),
                t(msg("Couldn't change OmniSynth access."))
              )
              void refreshOmniSynth()
              setPiRefreshTick((n) => n + 1)
              props.onAccessChange?.()
            }}
          />
          <span class="text-sm text-muted-foreground">
            {omnisynth()?.running
              ? t(msg("OmniSynth is running."))
              : omnisynth()?.installed
                ? t(msg("OmniSynth is installed but not running."))
                : t(msg("OmniSynth isn't installed on this computer."))}
          </span>
          <Show
            when={
              (omnisynth()?.access || omnisynth()?.chatAccess) &&
              omnisynth()?.installed &&
              !omnisynth()?.running
            }
          >
            <Button
              variant="outline"
              onClick={async () => {
                await run(
                  (id) => api?.omnisynthLaunch(id),
                  t(msg("Couldn't open OmniSynth."))
                )
                void refreshOmniSynth()
              }}
            >
              <T>Open OmniSynth</T>
            </Button>
          </Show>
        </div>
        <Show when={api?.omnisynthSetChatAccess}>
          <div class="flex flex-wrap items-center gap-3">
            <Switch
              aria-label={t(msg("Let chat agents write and play Strudel"))}
              checked={omnisynth()?.chatAccess ?? false}
              onChange={async (enabled: boolean) => {
                await run(
                  (id) => api?.omnisynthSetChatAccess?.(id, enabled),
                  t(msg("Couldn't change chat access to OmniSynth."))
                )
                void refreshOmniSynth()
              }}
            />
            <span class="text-sm">
              <T>Let chat agents write and play Strudel</T>
            </span>
            <Show when={omnisynth()?.chatAccess}>
              <span class="text-sm text-muted-foreground">
                {omnisynth()?.cloudConnected
                  ? t(msg("Connected to chat."))
                  : t(msg("Chat connection unavailable."))}
              </span>
            </Show>
          </div>
        </Show>
      </SettingsGroup>
    </Show>
  )
}

/** Composed desktop capabilities panel kept for direct callers. */
export default function DesktopCapabilities() {
  return (
    <>
      <DesktopLocalMemoryPanel />
      <DesktopWorkspaceTasksPanel />
      <DesktopCodingEnginesPanel />
      <DesktopOmniSynthPanel />
    </>
  )
}
