import { createEffect, createSignal, For, onSettled, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { V2SettingsGroup } from "@/components/v2/V2SettingsPrimitives"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { msg, T, useT } from "@/i18n"
import type { DesktopLocalStatus } from "@/types/desktop"

export default function DesktopLocalTasks() {
  const t = useT()
  const api = window.dittoDesktop?.local
  const [status, setStatus] = createSignal<DesktopLocalStatus>()
  const [prompt, setPrompt] = createSignal("")
  const [provider, setProvider] = createSignal("codex")
  const [sessionId, setSessionId] = createSignal<string>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  const draft = useComposerDraft({
    agentID: () =>
      [
        "__desktop_local__",
        status()?.workspace ?? "choose",
        provider(),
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
  const refresh = async () => {
    const result = await api?.status()
    if (result?.ok) setStatus(result.value)
    else setFailed(true)
  }
  onSettled(() => {
    if (!api) return
    void refresh()
    return api.onEvent(() => {
      void refresh()
    })
  })
  const choose = async () => {
    setFailed(false)
    const result = await api?.chooseWorkspace()
    if (result?.ok) {
      setStatus(result.value)
      setSessionId(undefined)
    } else setFailed(true)
  }
  const run = async () => {
    if (!api || busy() || !prompt().trim()) return
    setBusy(true)
    setFailed(false)
    const submitted = prompt()
    try {
      const result = await api.run(provider(), submitted, sessionId())
      if (!result.ok) {
        setFailed(true)
        return
      }
      // Keep newer typing, including a replacement with the same words.
      // The task prompt stays available in local history after acceptance.
      await refresh()
    } finally {
      setBusy(false)
    }
  }
  return (
    <Show when={api}>
      <V2SettingsGroup
        title={t(msg("On this computer"))}
        description={t(
          msg(
            "Run an installed coding engine in a project you choose. It uses that engine's local account and can edit the project."
          )
        )}
      >
        <div class="space-y-4">
          <div class="flex flex-wrap items-center gap-3">
            <Button
              variant="outline"
              disabled={busy() || Boolean(status()?.active.length)}
              onClick={() => void choose()}
            >
              <T>Choose project</T>
            </Button>
            <span class="min-w-0 break-all text-sm text-muted-foreground">
              {status()?.workspace}
            </span>
          </div>
          <Show when={status()?.workspaceReplaced}>
            <p role="status" class="text-sm text-muted-foreground">
              <T>
                Your last project folder was moved, removed or replaced. Choose
                it again to keep working.
              </T>
            </p>
          </Show>
          <label class="block space-y-2">
            <span class="text-sm font-semibold">
              <T>Coding engine</T>
            </span>
            <select
              class="w-full rounded-md border border-input bg-background p-2 text-foreground"
              value={provider()}
              onChange={(event) => setProvider(event.currentTarget.value)}
            >
              <For each={status()?.providers ?? []}>
                {(engine) => (
                  <option value={engine.id} disabled={!engine.available}>
                    {engine.name}
                    {engine.available ? "" : t(msg(" (not installed)"))}
                  </option>
                )}
              </For>
            </select>
          </label>
          <Textarea
            aria-label={t(msg("Local coding task"))}
            value={prompt()}
            maxlength={12000}
            placeholder={t(msg("What would you like to work on?"))}
            onInput={(event) => {
              const value = event.currentTarget.value
              setPrompt(value)
              draft.save(value)
            }}
          />
          <div class="flex flex-wrap gap-2">
            <Button
              disabled={
                busy() ||
                !status()?.workspace ||
                !prompt().trim() ||
                !status()?.providers.find((engine) => engine.id === provider())
                  ?.available
              }
              onClick={() => void run()}
            >
              <T>Run locally</T>
            </Button>
            <Button
              variant="ghost"
              disabled={!prompt()}
              onClick={() => {
                draft.discard()
                setPrompt("")
              }}
            >
              <T>Clear draft</T>
            </Button>
            <Show when={sessionId()}>
              <Button variant="ghost" onClick={() => setSessionId(undefined)}>
                <T>New conversation</T>
              </Button>
            </Show>
          </div>
          <Show when={failed()}>
            <p role="alert" class="text-sm text-muted-foreground">
              <T>Check the coding engine's setup and try again.</T>
            </p>
          </Show>
          <For each={status()?.runs.map((run) => run.id) ?? []}>
            {(id) => {
              const initial = status()!.runs.find((run) => run.id === id)!
              const run = () =>
                status()?.runs.find((run) => run.id === id) ?? initial
              return (
                <article class="space-y-2 border-t border-border py-4">
                  <div class="flex items-start justify-between gap-3">
                    <h4 class="text-sm font-semibold">{run().prompt}</h4>
                    <Show when={status()?.active.includes(id)}>
                      <Button
                        variant="outline"
                        onClick={async () => {
                          await api?.cancel(id)
                          await refresh()
                        }}
                      >
                        <T>Stop</T>
                      </Button>
                    </Show>
                  </div>
                  <p class="text-sm text-muted-foreground">
                    {run().provider} · {run().status}
                  </p>
                  <MarkdownRenderer>{run().response}</MarkdownRenderer>
                  <Show
                    when={run().session_id && !status()?.active.includes(id)}
                  >
                    <Button
                      variant="ghost"
                      onClick={() => {
                        setProvider(run().provider)
                        setSessionId(run().session_id!)
                      }}
                    >
                      <T>Continue conversation</T>
                    </Button>
                  </Show>
                </article>
              )
            }}
          </For>
        </div>
      </V2SettingsGroup>
    </Show>
  )
}
