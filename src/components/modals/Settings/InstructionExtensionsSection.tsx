import {
  createEffect,
  createMemo,
  createSignal,
  For,
  Show,
  untrack,
} from "solid-js"
import { createStore } from "solid-js/store"
import { useMutation } from "@tanstack/solid-query"
import {
  instructionUrl,
  type InstructionView,
  InstructionViewSchema,
  saveInstructionExtensions,
} from "@/api/instructionExtensions"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useChatAgents } from "@/hooks/useChatAgents"
import { useDittoQuery } from "@/lib/useDittoQuery"

export default function InstructionExtensionsSection() {
  const auth = useAuth()
  const agents = useChatAgents()
  const [agentId, setAgentId] = createSignal("")
  const [dirty, setDirty] = createSignal(false)
  const [message, setMessage] = createSignal("")
  const [draft, setDraft] = createStore<{ view: InstructionView | null }>({
    view: null,
  })
  const choices = createMemo(() =>
    agents.isPending
      ? []
      : (agents.data?.agents ?? []).filter(
          (a) =>
            a.kgId === "" &&
            a.id !== "main" &&
            a.id !== "ditto-instruction-sync"
        )
  )
  const url = () => instructionUrl(agentId())
  const query = useDittoQuery({
    queryKey: () => ["instructionExtensions", agentId()],
    url: () => url(),
    schema: InstructionViewSchema,
    retry: false,
    refetchOnWindowFocus: false,
  })
  const storageKey = () =>
    "ditto:instruction-draft:" + (auth.user()?.uid ?? "") + ":" + agentId()
  let loadedScope = ""
  let editRevision = 0
  let activeAccount = ""
  createEffect(() => {
    const uid = auth.user()?.uid ?? ""
    const account = uid + ":" + auth.accountScopedStateVersion()
    if (account !== activeAccount) {
      activeAccount = account
      setDraft("view", null)
      setDirty(false)
      setMessage("")
      loadedScope = ""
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
      setDraft("view", null)
      loadedScope = ""
    }
    void query.dataUpdatedAt
    void query.status
    const data = untrack(() => query.data)
    if (!data || query.isPending) return
    const key = data.scope.userId + ":" + (data.scope.agentId ?? "")
    if (
      (data.scope.agentId ?? "") !== scope ||
      data.scope.userId !== auth.user()?.uid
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
            )
              restored = parsed.data
          }
        } catch {
          /* Invalid drafts are ignored. */
        }
      }
      setDraft("view", JSON.parse(JSON.stringify(restored ?? data)))
      loadedScope = key
      setDirty(restored !== null)
    }
  })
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
    onSuccess: ({ view, revision, key }) => {
      if (key !== storageKey()) return
      if (revision === editRevision) {
        setDraft("view", view)
        setDirty(false)
        try {
          localStorage.removeItem(key)
        } catch {
          /* Saved remotely. */
        }
        setMessage("Saved. Your next message uses these instructions.")
      } else {
        setDraft("view", "revision", view.revision)
        try {
          localStorage.setItem(key, JSON.stringify(draft.view))
        } catch {
          /* Keep in-memory draft. */
        }
        setMessage("Saved. You have newer unsaved changes.")
      }
    },
    onError: (error: Error) => setMessage(error.message),
  }))
  const changed = () => {
    editRevision++
    setDirty(true)
    setMessage("")
    try {
      localStorage.setItem(storageKey(), JSON.stringify(draft.view))
    } catch {
      setMessage(
        "Local draft storage is unavailable. Save before leaving this page."
      )
    }
  }
  return (
    <section
      class="space-y-4 rounded-lg border bg-card p-4"
      data-testid="instruction-extensions"
    >
      <div>
        <h2 class="text-base font-semibold">Custom instructions</h2>
        <p class="mt-1 text-sm text-muted-foreground">
          Choose how Ditto responds. Hero and Legend can keep preferences in
          sync with clear evidence from your memories, in any language. You can
          also choose topics such as family or current projects.
        </p>
      </div>
      <label class="block text-sm font-medium">
        Apply to
        <select
          class="mt-1 min-h-11 w-full rounded-md border bg-background px-3"
          value={agentId()}
          disabled={dirty() || save.isPending}
          onChange={(e) => {
            setAgentId(e.currentTarget.value)
            setMessage("")
          }}
        >
          <option value="">Your account</option>
          <option value="main">Main Agent</option>
          <For each={choices()}>
            {(a) => <option value={a.id}>{a.name || "Untitled Ditto"}</option>}
          </For>
        </select>
      </label>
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
              <input
                type="checkbox"
                checked={view().settings.enabled}
                onChange={(e) => {
                  setDraft(
                    "view",
                    "settings",
                    "enabled",
                    e.currentTarget.checked
                  )
                  changed()
                }}
              />
              Use custom instructions
            </label>
            <label class="flex min-h-11 items-center gap-3 text-sm">
              <input
                type="checkbox"
                checked={view().settings.syncEnabled}
                disabled={!view().eligible}
                onChange={(e) => {
                  setDraft(
                    "view",
                    "settings",
                    "syncEnabled",
                    e.currentTarget.checked
                  )
                  changed()
                }}
              />
              Enable Instruction keeper
            </label>
            <label class="block text-sm">
              Update frequency
              <select
                class="ml-3 min-h-11 rounded-md border bg-background px-3"
                value={view().settings.cadence}
                disabled={!view().eligible}
                onChange={(e) => {
                  setDraft(
                    "view",
                    "settings",
                    "cadence",
                    e.currentTarget.value as "daily" | "weekly" | "monthly"
                  )
                  changed()
                }}
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
              </select>
            </label>
            <p class="text-sm text-muted-foreground">
              Sync: {view().status}. Next check:{" "}
              {new Date(view().nextSyncAt).toLocaleString()}. Your edits take
              priority over learned preferences. Turning off an agent
              instruction overrides the same account instruction.
            </p>
            <Show when={view().settings.extensions.length === 0}>
              <p class="text-sm">
                No instructions yet. Add your own, or let Ditto learn supported
                preferences. It will leave uncertain preferences blank.
              </p>
            </Show>
            <For each={view().settings.extensions}>
              {(extension, index) => (
                <div class="space-y-2 border-t pt-4">
                  <div class="flex items-center justify-between gap-3">
                    <label class="flex min-h-11 items-center gap-2 text-sm font-medium">
                      <input
                        type="checkbox"
                        checked={extension.enabled}
                        onChange={(e) => {
                          setDraft(
                            "view",
                            "settings",
                            "extensions",
                            index(),
                            "enabled",
                            e.currentTarget.checked
                          )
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
                  <label class="block text-sm">
                    Extension name
                    <input
                      class="mt-1 min-h-11 w-full rounded-md border bg-background px-3"
                      maxLength={80}
                      value={extension.title}
                      onInput={(e) => {
                        setDraft(
                          "view",
                          "settings",
                          "extensions",
                          index(),
                          "title",
                          e.currentTarget.value
                        )
                        changed()
                      }}
                    />
                  </label>
                  <textarea
                    class="min-h-28 w-full rounded-md border bg-background p-3 text-sm"
                    aria-label={extension.title || "Custom instruction"}
                    maxLength={1200}
                    value={extension.text}
                    onInput={(e) => {
                      setDraft(
                        "view",
                        "settings",
                        "extensions",
                        index(),
                        "text",
                        e.currentTarget.value
                      )
                      changed()
                    }}
                  />
                  <label class="block text-sm">
                    Keep a topic in sync (optional)
                    <input
                      class="mt-1 min-h-11 w-full rounded-md border bg-background px-3"
                      maxLength={240}
                      placeholder="For example: close family and their projects"
                      value={extension.syncQuery ?? ""}
                      onInput={(e) => {
                        setDraft(
                          "view",
                          "settings",
                          "extensions",
                          index(),
                          "syncQuery",
                          e.currentTarget.value
                        )
                        changed()
                      }}
                    />
                  </label>
                  <Show when={extension.syncQuery}>
                    <label class="block text-sm">
                      Maintain as
                      <select
                        class="ml-3 min-h-11 rounded-md border bg-background px-3"
                        value={extension.syncKind || "context"}
                        onChange={(e) => {
                          setDraft(
                            "view",
                            "settings",
                            "extensions",
                            index(),
                            "syncKind",
                            e.currentTarget.value as "context" | "preference"
                          )
                          changed()
                        }}
                      >
                        <option value="context">Background context</option>
                        <option value="preference">Response preferences</option>
                      </select>
                    </label>
                    <p class="text-xs text-muted-foreground">
                      Maintenance:{" "}
                      {extension.syncStatus || "Awaiting next check"}. Ditto
                      keeps dated source statements, leaves uncertain or
                      conflicting facts blank, and preserves your instruction
                      text. Up to three topics per layer.
                    </p>
                  </Show>
                  <For each={extension.context ?? []}>
                    {(excerpt) => (
                      <blockquote class="border-l-2 pl-3 text-sm text-muted-foreground">
                        {excerpt.text}
                        <footer class="mt-1 text-xs">
                          Memory {excerpt.memoryId} ·{" "}
                          {new Date(excerpt.observedAt).toLocaleDateString()}
                        </footer>
                      </blockquote>
                    )}
                  </For>
                  <Button
                    variant="ghost"
                    onClick={() => {
                      setDraft("view", "settings", "extensions", (items) =>
                        items.filter((item) => item.key !== extension.key)
                      )
                      changed()
                    }}
                  >
                    Remove instruction
                  </Button>
                  <Show when={extension.evidence?.length}>
                    <details class="text-sm">
                      <summary class="cursor-pointer">
                        Evidence ({extension.evidence?.length})
                      </summary>
                      <For each={extension.evidence ?? []}>
                        {(source) => (
                          <p class="mt-2 break-all text-muted-foreground">
                            Memory {source.memoryId} ·{" "}
                            {new Date(source.observedAt).toLocaleDateString()}
                          </p>
                        )}
                      </For>
                    </details>
                  </Show>
                </div>
              )}
            </For>
            <Button
              variant="outline"
              disabled={view().settings.extensions.length >= 16}
              onClick={() => {
                setDraft("view", "settings", "extensions", (items) => [
                  ...items,
                  {
                    key: "custom." + crypto.randomUUID(),
                    title: "Custom instruction",
                    text: "",
                    enabled: true,
                    origin: "user" as const,
                    evidence: [],
                    updatedAt: new Date().toISOString(),
                  },
                ])
                changed()
              }}
            >
              Add instruction
            </Button>
            <div class="flex flex-wrap items-center gap-3">
              <Button
                disabled={!dirty() || save.isPending}
                onClick={() => save.mutate()}
              >
                {save.isPending ? "Saving…" : "Save instructions"}
              </Button>
              <Show when={dirty()}>
                <Button
                  variant="ghost"
                  onClick={() => {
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
              <p role="status" class="text-sm">
                {message()}
              </p>
            </Show>
            <details class="border-t pt-4 text-sm">
              <summary class="cursor-pointer font-medium">
                Effective instructions (saved)
              </summary>
              <pre class="mt-3 whitespace-pre-wrap break-words font-sans text-sm text-muted-foreground">
                {view().effectivePrompt || "No custom instructions are active."}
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
    </section>
  )
}
