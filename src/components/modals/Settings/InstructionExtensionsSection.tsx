import type { JSX } from "@solidjs/web"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  Show,
  untrack,
} from "solid-js"
import { createStore } from "solid-js"
import { useMutation } from "@tanstack/solid-query"
import {
  instructionUrl,
  type InstructionView,
  InstructionViewSchema,
  LEGACY_INSTRUCTION_KEEPER_ID,
  saveInstructionExtensions,
} from "@/api/instructionExtensions"
import { Button } from "@/components/ui/button"
import { ThemedSelect } from "@/components/ui/themed-select"
import { Switch as SettingsSwitch } from "@/components/ui/switch"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { sameInstructionSettings } from "@/lib/instructionDraft"
import {
  lastRunText,
  nextCheckText,
  topicStatusText,
} from "@/lib/instructionLearning"
import { isComposingKey } from "@/lib/isComposingKey"
import { queryData } from "@/lib/queryData"
import {
  isControlledResponseStyle,
  RESPONSE_STYLE_CONTROLS,
  responseStyleValue,
  withResponseStyle,
} from "@/lib/responseStyle"
import {
  DITTO_CODE_INSTRUCTION_SCOPE,
  takeRequestedInstructionScope,
} from "@/lib/settingsDeepLinks"
import { useDittoQuery } from "@/lib/useDittoQuery"
import { InstructionScopePicker } from "./InstructionScopePicker"
import {
  buildInstructionScopes,
  instructionStyleHelp,
} from "./instructionScopes"
import PersonalityInstruction from "./PersonalityInstruction"
import DittoCodeInstructionsEditor from "./DittoCodeInstructionsEditor"

function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

export default function InstructionExtensionsSection() {
  const auth = useAuth()
  const t = useT()
  const agents = useChatAgents()
  const surfaces = useSurfaceCoordinator()
  // Ditto Code's page opens this tab on its own scope (DITTO-2124).
  const [agentId, setAgentId] = createSignal(
    takeRequestedInstructionScope() ?? ""
  )
  const dittoCodeScope = () => agentId() === DITTO_CODE_INSTRUCTION_SCOPE
  // Ditto Code's editor keeps its own draft; hold the scope while it is dirty.
  const [dittoCodeDirty, setDittoCodeDirty] = createSignal(false)
  const [dirty, setDirty] = createSignal(false)
  const [message, setMessage] = createSignal("")
  const [draft, setDraft] = createStore<{ view: InstructionView | null }>({
    view: null,
  })
  const scopes = createMemo(() =>
    buildInstructionScopes(
      (queryData(agents)?.agents ?? []).filter(
        (a) =>
          a.kgId === "" &&
          a.id !== "main" &&
          a.id !== LEGACY_INSTRUCTION_KEEPER_ID
      ),
      t,
      queryData(agents)?.agents.find((a) => a.id === "main")?.name
    )
  )
  const scopeType = () =>
    scopes().find((scope) => scope.id === agentId())?.type ?? "agent"
  const url = () => instructionUrl(agentId())
  const query = useDittoQuery({
    queryKey: () => ["instructionExtensions", agentId()],
    url: () => url(),
    schema: InstructionViewSchema,
    // Ditto Code's instructions are a user preference, not an extension scope.
    enabled: () => !dittoCodeScope(),
    retry: false,
    refetchOnWindowFocus: false,
    // The scheduled worker changes this view (last check, next check,
    // revision) with no client action, and the cache is persisted across
    // reloads. Revalidate on every open so a reload shows its result and a
    // quick edit does not start from a stale revision. A dirty draft is
    // never overwritten by the refetch (see the hydration effect).
    staleTime: 0,
  })
  const storageKey = () =>
    "ditto:instruction-draft:" + (auth.user()?.uid ?? "") + ":" + agentId()
  let loadedScope = ""
  let editRevision = 0
  let activeAccount = ""
  // The settings the server last confirmed for the loaded scope. A draft that
  // is back to these has nothing to save (DITTO-4380).
  let saved: InstructionView["settings"] | null = null
  createEffect(
    () => [
      auth.user()?.uid,
      auth.accountScopedStateVersion(),
      agentId(),
      query.dataUpdatedAt,
      query.status,
    ],
    () => {
      const uid = auth.user()?.uid ?? ""
      const account = uid + ":" + auth.accountScopedStateVersion()
      if (account !== activeAccount) {
        activeAccount = account
        setDraft((state) => {
          state.view = null
        })
        setDirty(false)
        setMessage("")
        loadedScope = ""
        saved = null
        editRevision++
        try {
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i)
            if (
              uid &&
              key?.startsWith("ditto:instruction-draft:") &&
              !key.startsWith("ditto:instruction-draft:" + uid + ":")
            )
              localStorage.removeItem(key)
          }
        } catch {
          /* Storage may be unavailable. */
        }
      }
      const scope = agentId()
      if (loadedScope && loadedScope !== uid + ":" + scope) {
        setDraft((state) => {
          state.view = null
        })
        loadedScope = ""
        saved = null
      }
      void query.dataUpdatedAt
      void query.status
      const data = untrack(() =>
        query.isPending || query.isError ? undefined : query.data
      )
      if (!data || query.isPending) return
      const key = data.scope.userId + ":" + (data.scope.agentId ?? "")
      if (
        (data.scope.agentId ?? "") !== scope ||
        data.scope.userId !== auth.user()?.uid
      )
        return
      // Revisions only grow within one account and scope. A revalidation
      // that started before a save can land after it; never let that older
      // response replace the saved view (and its newer revision). Applies
      // only to the scope already loaded: switching scope or account clears
      // loadedScope first, so another scope's revision never blocks it.
      const accepted = untrack(() => draft.view?.revision)
      if (
        key === loadedScope &&
        accepted !== undefined &&
        data.revision < accepted
      )
        return
      if (key !== loadedScope || !untrack(dirty)) {
        let restored: InstructionView | null = null
        if (key !== loadedScope) {
          try {
            const raw = localStorage.getItem(storageKey())
            if (raw) {
              const parsed = InstructionViewSchema.safeParse(JSON.parse(raw))
              if (
                parsed.success &&
                parsed.data.scope.userId === data.scope.userId &&
                (parsed.data.scope.agentId ?? "") === scope
              ) {
                // A draft that matches the server is no draft.
                if (
                  sameInstructionSettings(parsed.data.settings, data.settings)
                )
                  localStorage.removeItem(storageKey())
                else restored = parsed.data
              }
            }
          } catch {
            /* Invalid drafts are ignored. */
          }
        }
        setDraft((state) => {
          state.view = JSON.parse(JSON.stringify(restored ?? data))
        })
        loadedScope = key
        saved = JSON.parse(JSON.stringify(data.settings))
        setDirty(restored !== null)
      }
    }
  )
  const save = useMutation(() => ({
    mutationFn: async () => {
      const view = draft.view
      const user = auth.user()
      if (!user || view?.scope.userId !== user.uid)
        throw new Error("Account changed; reload instructions")
      if (!view) throw new Error("Settings have not loaded")
      const revision = editRevision
      const key = storageKey()
      const result = await saveInstructionExtensions(
        url(),
        JSON.parse(JSON.stringify(view.settings)),
        view.revision,
        user
      )
      if (result.err) throw result.err
      return { view: result.ok, revision, key }
    },
  }))
  // Entries the last save refused because nothing was written in them.
  const [refusedBlank, setRefusedBlank] = createSignal<string[]>([])
  // A topic fills its own entry, and an entry the server already holds blank
  // must not stop an unrelated change from being saved.
  const isBlank = (extension: { text: string; syncQuery?: string }) =>
    !extension.text.trim() && !extension.syncQuery?.trim()
  const newlyBlank = () =>
    (draft.view?.settings.extensions ?? [])
      .filter(
        (extension) =>
          isBlank(extension) &&
          !saved?.extensions.some(
            (before) => before.key === extension.key && isBlank(before)
          )
      )
      .map((extension) => extension.key)
  const isRefusedBlank = (extension: {
    key: string
    text: string
    syncQuery?: string
  }) => refusedBlank().includes(extension.key) && isBlank(extension)
  const saveDraft = async () => {
    const blank = newlyBlank()
    setRefusedBlank(blank)
    if (blank.length > 0) {
      setMessage("")
      flush()
      const text = rows()
        .find((row) => row.dataset.instructionRow === blank[0])
        ?.querySelector("textarea")
      const closed = text?.closest("details:not([open])")
      if (closed instanceof HTMLDetailsElement) closed.open = true
      text?.focus()
      return
    }
    try {
      const { view, revision, key } = await save.mutate()

      if (key !== storageKey()) return
      saved = JSON.parse(JSON.stringify(view.settings))
      if (revision === editRevision) {
        setDraft((state) => {
          state.view = view
        })
        setDirty(false)
        try {
          localStorage.removeItem(key)
        } catch {
          /* Saved remotely. */
        }
        setMessage("Saved. Your next message uses these instructions.")
      } else {
        setDraft((state) => {
          state.view!.revision = view.revision
        })
        flush()
        try {
          localStorage.setItem(key, JSON.stringify(draft.view))
        } catch {
          /* Keep in-memory draft. */
        }
        setMessage("Saved. You have newer unsaved changes.")
      }
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not save instructions"
      )
    }
  }
  // Whether the last edit put the form back to what the server has. Not while
  // a save is on its way: the server is about to hold something else. Not when
  // a newer revision arrived during the edits either: this draft is behind it.
  const backToSaved = () => {
    const view = draft.view
    if (!view || !saved || untrack(() => save.isPending)) return false
    const latest = untrack(() =>
      query.isPending || query.isError ? undefined : query.data?.revision
    )
    return (
      (latest === undefined || latest <= view.revision) &&
      sameInstructionSettings(view.settings, saved)
    )
  }
  const changed = () => {
    flush()
    editRevision++
    setMessage("")
    if (backToSaved()) {
      setDirty(false)
      try {
        localStorage.removeItem(storageKey())
      } catch {
        /* Nothing to keep. */
      }
      return
    }
    setDirty(true)
    try {
      localStorage.setItem(storageKey(), JSON.stringify(draft.view))
    } catch {
      setMessage(
        "Local draft storage is unavailable. Save before leaving this page."
      )
    }
  }
  // Accessible name for an entry's controls. "Add instruction" gives every new
  // entry the same title, so number entries whose title is not unique.
  // Style entries render as controls, not rows, so number by visible rows.
  const controlName = (index: number) => {
    const extensions = draft.view?.settings.extensions ?? []
    const rows = extensions.flatMap((extension, i) =>
      isControlledResponseStyle(extension) ? [] : [i]
    )
    const title = (i: number) => extensions[i]?.title || "Custom instruction"
    const name = title(index)
    const shared = rows.filter((i) => title(i) === name).length > 1
    return shared ? `${name} ${rows.indexOf(index) + 1}` : name
  }
  // Buttons that remove themselves or their row hand focus on, so a keyboard
  // user keeps their place (DITTO-4331).
  let section: HTMLElement | undefined
  let heading: HTMLHeadingElement | undefined
  let addButton: HTMLButtonElement | undefined
  const rows = () => [
    ...(section?.querySelectorAll<HTMLElement>("[data-instruction-row]") ?? []),
  ]
  // Add is disabled at the entry cap and can't take focus then.
  const focusAdd = () => {
    const target = addButton?.disabled ? heading : addButton
    target?.focus({ preventScroll: true })
  }
  const focusRowAt = (index: number) => {
    const remaining = rows()
    const row = remaining[index] ?? remaining[index - 1]
    const control = row?.querySelector<HTMLElement>('[role="switch"]')
    if (control) control.focus()
    else focusAdd()
  }
  return (
    <section
      ref={(element) => {
        section = element
      }}
      class="instructions-editor space-y-4"
      data-testid="instruction-extensions"
    >
      <div>
        <h2
          ref={(element) => {
            heading = element
          }}
          tabindex={-1}
          class="sr-only"
        >
          Instructions and style
        </h2>
        <p class="mt-1 text-sm text-muted-foreground">
          Tell Ditto how you want it to respond. Changes apply to your next
          message.
        </p>
        {/* What Ditto knows about you lives in Memories; link it rather than
            keeping a second copy here (DITTO-2123). */}
        <Button
          type="button"
          variant="link"
          class="h-auto p-0 text-sm"
          onClick={() => surfaces.openMemories("facts")}
        >
          What Ditto knows about you
        </Button>
      </div>
      <div class="instructions-scope space-y-1">
        <label
          id="instruction-scope-label"
          for="instruction-scope"
          class="mb-2 block text-sm font-medium"
        >
          Apply to
        </label>
        <InstructionScopePicker
          id="instruction-scope"
          labelId="instruction-scope-label"
          value={agentId()}
          disabled={dirty() || dittoCodeDirty() || save.isPending}
          options={scopes()}
          loading={agents.isPending}
          error={agents.isError}
          onRetry={() => void agents.refetch()}
          onChange={(value) => {
            setAgentId(value)
            setMessage("")
          }}
        />
      </div>
      <Show when={dittoCodeScope()}>
        <DittoCodeInstructionsEditor onDirtyChange={setDittoCodeDirty} />
        <Show when={dittoCodeDirty()}>
          <p class="text-xs text-muted-foreground">
            Save or discard your changes before switching scope.
          </p>
        </Show>
      </Show>
      <Show when={!dittoCodeScope()}>
        <Show when={dirty()}>
          <p class="text-xs text-muted-foreground">
            Save or discard your changes before switching scope.
          </p>
        </Show>
        <Show when={query.isError}>
          <p role="alert" class="text-sm text-destructive">
            Could not load instructions.{" "}
            <button class="underline" onClick={() => void query.refetch()}>
              Retry
            </button>
          </p>
        </Show>
        <Show
          when={draft.view}
          fallback={
            <div
              class="h-24 animate-pulse rounded bg-muted motion-reduce:animate-none"
              aria-label="Loading instructions"
            />
          }
        >
          {(view) => (
            <>
              <label class="flex min-h-11 items-center gap-3 text-sm">
                <SettingsSwitch
                  aria-label="Use custom instructions"
                  checked={view().settings.enabled}
                  onChange={(checked) => {
                    setDraft((state) => {
                      state.view!.settings.enabled = checked
                    })
                    changed()
                  }}
                />
                Use custom instructions
              </label>
              <fieldset
                class="instructions-style space-y-3 border-t pt-4"
                aria-describedby="instruction-style-help"
              >
                <legend class="text-sm font-medium">Response style</legend>
                <p
                  id="instruction-style-help"
                  class="text-xs text-muted-foreground"
                >
                  {instructionStyleHelp(scopeType(), t)}
                </p>
                <div class="grid gap-3 sm:grid-cols-2">
                  <For each={RESPONSE_STYLE_CONTROLS}>
                    {(control) => {
                      const id = `instruction-style-${control.key.replace(".", "-")}`
                      const value = () =>
                        responseStyleValue(view().settings.extensions, control)
                      // Replacing this control's entry (even an opt-out) never
                      // grows the list, so only a new entry meets the cap.
                      const atLimit = () =>
                        !view().settings.extensions.some(
                          (extension) => extension.key === control.key
                        ) && view().settings.extensions.length >= 16
                      return (
                        <div class="space-y-1">
                          <label id={`${id}-label`} for={id} class="text-sm">
                            {control.title}
                          </label>
                          <ThemedSelect
                            id={id}
                            aria-labelledby={`${id}-label`}
                            class="min-h-11"
                            value={value()}
                            disabled={save.isPending || atLimit()}
                            options={[
                              {
                                value: "",
                                label: agentId()
                                  ? "Default (account)"
                                  : "Default",
                              },
                              ...control.options.map((option) => ({
                                value: option.value,
                                label: option.label,
                              })),
                              ...(value() === "custom"
                                ? [{ value: "custom", label: "Custom text" }]
                                : []),
                            ]}
                            onChange={(next) => {
                              if (next === value() || next === "custom") return
                              setDraft((state) => {
                                state.view!.settings.extensions =
                                  withResponseStyle(
                                    JSON.parse(
                                      JSON.stringify(
                                        state.view!.settings.extensions
                                      )
                                    ),
                                    control,
                                    next
                                  )
                              })
                              changed()
                            }}
                          />
                        </div>
                      )
                    }}
                  </For>
                </div>
              </fieldset>
              <Show
                when={
                  !view().settings.extensions.some(
                    (extension) => !isControlledResponseStyle(extension)
                  )
                }
              >
                <p class="text-sm">Add preferences for how Ditto responds.</p>
              </Show>
              <For each={view().settings.extensions}>
                {(extension, index) => (
                  <Show when={!isControlledResponseStyle(extension)}>
                    <div
                      class="space-y-2 border-t pt-4"
                      data-instruction-row={extension.key}
                    >
                      <div class="flex items-center justify-between gap-3">
                        <label class="flex min-h-11 items-center gap-2 text-sm font-medium">
                          <SettingsSwitch
                            aria-label={`Enable ${controlName(index())}`}
                            checked={extension.enabled}
                            onChange={(checked) => {
                              setDraft((state) => {
                                state.view!.settings.extensions[
                                  index()
                                ].enabled = checked
                              })
                              changed()
                            }}
                          />
                          {extension.title || "Custom instruction"}
                        </label>
                        <span class="text-xs text-muted-foreground">
                          {extension.origin === "user"
                            ? "Your instruction"
                            : extension.origin === "personality"
                              ? "Personality assessment"
                              : "Learned from memories"}
                        </span>
                      </div>
                      <InstructionFields extension={extension}>
                        <label class="block text-sm">
                          Extension name
                          <input
                            class="mt-1 min-h-11 w-full rounded-md border bg-background px-3"
                            maxlength={80}
                            value={extension.title}
                            onInput={(e) => {
                              setDraft((state) => {
                                state.view!.settings.extensions[index()].title =
                                  e.currentTarget.value
                              })
                              changed()
                            }}
                          />
                        </label>
                        <textarea
                          class="min-h-40 w-full resize-y rounded-md border bg-background p-3 text-base leading-relaxed"
                          placeholder="For example: Keep answers concise and explain unfamiliar terms."
                          aria-label={controlName(index())}
                          aria-invalid={
                            isRefusedBlank(extension) ? "true" : undefined
                          }
                          aria-describedby={
                            isRefusedBlank(extension)
                              ? `instruction-${index()}-blank`
                              : undefined
                          }
                          maxlength={1200}
                          value={extension.text}
                          onInput={(e) => {
                            setDraft((state) => {
                              state.view!.settings.extensions[index()].text =
                                e.currentTarget.value
                            })
                            changed()
                          }}
                        />
                        <Show when={isRefusedBlank(extension)}>
                          <p
                            id={`instruction-${index()}-blank`}
                            role="alert"
                            class="text-sm text-destructive"
                          >
                            {t(msg("Write this instruction or remove it."))}
                          </p>
                        </Show>
                        <details class="text-sm">
                          <summary
                            onKeyDown={preventRepeatedEnter}
                            class="min-h-11 cursor-pointer font-medium"
                          >
                            Topic maintenance and sources
                          </summary>
                          <div class="space-y-3 pt-2">
                            <label class="block text-sm">
                              Keep a topic in sync (optional)
                              <input
                                class="mt-1 min-h-11 w-full rounded-md border bg-background px-3"
                                maxlength={240}
                                placeholder="For example: close family and their projects"
                                value={extension.syncQuery ?? ""}
                                onInput={(e) => {
                                  setDraft((state) => {
                                    state.view!.settings.extensions[
                                      index()
                                    ].syncQuery = e.currentTarget.value
                                  })
                                  changed()
                                }}
                              />
                            </label>
                            <Show when={extension.syncQuery}>
                              <label class="block text-sm">
                                <span
                                  id={`instruction-${index()}-sync-kind-label`}
                                >
                                  Maintain as
                                </span>
                                <span
                                  id={`instruction-${index()}-sync-kind-name`}
                                  class="sr-only"
                                >
                                  {`(${controlName(index())})`}
                                </span>
                                <ThemedSelect
                                  aria-labelledby={`instruction-${index()}-sync-kind-label instruction-${index()}-sync-kind-name`}
                                  class="mt-1 min-h-11"
                                  value={extension.syncKind || "context"}
                                  options={[
                                    {
                                      value: "context",
                                      label: "Background context",
                                    },
                                    {
                                      value: "preference",
                                      label: "Response preferences",
                                    },
                                  ]}
                                  onChange={(value) => {
                                    setDraft((state) => {
                                      state.view!.settings.extensions[
                                        index()
                                      ].syncKind = value
                                    })
                                    changed()
                                  }}
                                />
                              </label>
                              <p class="text-xs text-muted-foreground">
                                Maintenance:{" "}
                                {topicStatusText(extension.syncStatus)}. Ditto
                                keeps dated source statements, leaves uncertain
                                or conflicting facts blank, and preserves your
                                instruction text. Up to three topics per layer.
                              </p>
                            </Show>
                            <For each={extension.context ?? []}>
                              {(excerpt) => (
                                <blockquote class="border-l-2 pl-3 text-sm text-muted-foreground">
                                  {excerpt.text}
                                  <footer class="mt-1 text-xs">
                                    Memory {excerpt.memoryId} ·{" "}
                                    {new Date(
                                      excerpt.observedAt
                                    ).toLocaleDateString()}
                                  </footer>
                                </blockquote>
                              )}
                            </For>
                          </div>
                        </details>
                        <Button
                          variant="ghost"
                          onClick={() => {
                            const key = extension.key
                            const at = rows().findIndex(
                              (row) => row.dataset.instructionRow === key
                            )
                            setDraft((state) => {
                              state.view!.settings.extensions = ((items) =>
                                items.filter((item) => item.key !== key))(
                                state.view!.settings.extensions
                              )
                            })
                            changed()
                            focusRowAt(at)
                          }}
                        >
                          Remove instruction
                        </Button>
                      </InstructionFields>
                      <Show when={extension.evidence?.length}>
                        <details class="text-sm">
                          <summary
                            onKeyDown={preventRepeatedEnter}
                            class="cursor-pointer"
                          >
                            Evidence ({extension.evidence?.length})
                          </summary>
                          <For each={extension.evidence ?? []}>
                            {(source) => (
                              <p class="mt-2 break-all text-muted-foreground">
                                Memory {source.memoryId} ·{" "}
                                {new Date(
                                  source.observedAt
                                ).toLocaleDateString()}
                              </p>
                            )}
                          </For>
                        </details>
                      </Show>
                    </div>
                  </Show>
                )}
              </For>
              <div class="instructions-save-bar flex flex-wrap items-center gap-3">
                <Button
                  ref={(element: HTMLButtonElement) => {
                    addButton = element
                  }}
                  variant="outline"
                  disabled={view().settings.extensions.length >= 16}
                  onClick={() => {
                    const key = "custom." + crypto.randomUUID()
                    setDraft((state) => {
                      state.view!.settings.extensions = ((items) => [
                        ...items,
                        {
                          key,
                          title: "Custom instruction",
                          text: "",
                          enabled: true,
                          origin: "user" as const,
                          evidence: [],
                          updatedAt: new Date().toISOString(),
                        },
                      ])(state.view!.settings.extensions)
                    })
                    changed()
                    rows()
                      .find((row) => row.dataset.instructionRow === key)
                      ?.querySelector("textarea")
                      ?.focus()
                  }}
                >
                  Add instruction
                </Button>
                <Button
                  disabled={!dirty() || save.isPending}
                  onClick={saveDraft}
                >
                  {save.isPending
                    ? "Saving…"
                    : save.isError
                      ? "Retry save"
                      : "Save instructions"}
                </Button>
                <Show when={dirty()}>
                  <Button
                    variant="ghost"
                    disabled={save.isPending}
                    onClick={() => {
                      focusAdd()
                      editRevision++
                      try {
                        localStorage.removeItem(storageKey())
                      } catch {
                        /* Discard in memory. */
                      }
                      setDirty(false)
                      loadedScope = ""
                      void query.refetch()
                      setMessage("")
                    }}
                  >
                    Discard changes
                  </Button>
                </Show>
              </div>
              <Show when={message()}>
                <p
                  role={save.isError ? "alert" : "status"}
                  class={["text-sm", { "text-destructive": save.isError }]}
                >
                  {message()}
                </p>
              </Show>
              <details class="border-t pt-4 text-sm">
                <summary
                  onKeyDown={preventRepeatedEnter}
                  class="min-h-11 cursor-pointer font-medium"
                >
                  Learn preferences from memories
                </summary>
                <div class="space-y-3 pt-3">
                  <p class="text-sm text-muted-foreground">
                    {agentId()
                      ? "Main Ditto learns preferences from the conversations here on this schedule (Hero and Legend). Pausing learning on Your account pauses it here too. Your own edits take priority."
                      : "Main Ditto checks your memories on a schedule and keeps your preferences updated from clear evidence (Hero and Legend). This applies across your personal agents; each agent can still turn learning off or add its own instructions. Your own edits take priority."}
                  </p>
                  <label class="flex min-h-11 items-center gap-3 text-sm">
                    <SettingsSwitch
                      aria-label="Learn preferences from memories"
                      aria-describedby="instruction-learning-status"
                      checked={view().settings.syncEnabled}
                      disabled={!view().eligible}
                      onChange={(checked) => {
                        setDraft((state) => {
                          state.view!.settings.syncEnabled = checked
                        })
                        changed()
                      }}
                    />
                    Learn preferences from memories
                  </label>
                  <div class="space-y-1">
                    <label
                      for="instruction-frequency"
                      class="mb-2 block text-sm"
                    >
                      Update frequency
                    </label>
                    <ThemedSelect
                      id="instruction-frequency"
                      aria-label="Update frequency"
                      value={view().settings.cadence}
                      disabled={
                        !view().eligible || !view().settings.syncEnabled
                      }
                      options={[
                        { value: "daily", label: "Daily" },
                        { value: "weekly", label: "Weekly" },
                        { value: "monthly", label: "Monthly" },
                      ]}
                      onChange={(value) => {
                        setDraft((state) => {
                          state.view!.settings.cadence = value
                        })
                        changed()
                      }}
                    />
                  </div>
                  {/* Older backends send no learning field; keep their line. */}
                  <Show
                    when={view().learning}
                    fallback={
                      <p
                        id="instruction-learning-status"
                        role="status"
                        class="text-sm text-muted-foreground"
                      >
                        Sync: {view().status}. Next check:{" "}
                        {view().nextSyncAt &&
                        !Number.isNaN(Date.parse(view().nextSyncAt))
                          ? new Date(view().nextSyncAt).toLocaleString()
                          : "Not scheduled"}
                        .
                      </p>
                    }
                  >
                    {(learning) => (
                      <div
                        id="instruction-learning-status"
                        role="status"
                        class="space-y-1 text-sm text-muted-foreground"
                        data-testid="instruction-learning-status"
                      >
                        <p>{lastRunText(learning())}</p>
                        <p>{nextCheckText(learning())}</p>
                      </div>
                    )}
                  </Show>
                  <p class="text-sm text-muted-foreground">
                    Your edits take priority over learned preferences. Turning
                    off an agent instruction overrides the same account
                    instruction.
                  </p>
                </div>
              </details>
              <details class="border-t pt-4 text-sm">
                <summary
                  onKeyDown={preventRepeatedEnter}
                  class="cursor-pointer font-medium"
                >
                  What Ditto follows now
                </summary>
                <pre class="mt-3 whitespace-pre-wrap break-words font-sans text-sm text-muted-foreground">
                  {view().effectivePrompt ||
                    "No custom instructions are active."}
                </pre>
              </details>
              <p class="text-xs text-muted-foreground">
                Preferences never grant permission to take actions or bypass
                approvals. Personal preferences stay out of shared company
                conversations.
              </p>
            </>
          )}
        </Show>
      </Show>
    </section>
  )
}

// Disabling the live profile changes its origin to user, but retains its key.
function InstructionFields(props: {
  extension: { key: string; text: string }
  children: JSX.Element
}) {
  return (
    <Show
      when={props.extension.key === "personality"}
      fallback={props.children}
    >
      <PersonalityInstruction text={props.extension.text}>
        {props.children}
      </PersonalityInstruction>
    </Show>
  )
}
