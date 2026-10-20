import {
  type Component,
  createEffect,
  createMemo,
  createSignal,
  Show,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { useGraphKeyThreads, useSetGraphKeyThreads } from "@/hooks/useAppStore"
import { msg, Plural, T, useT } from "@/i18n"
import {
  type GraphKeyThreadDraft,
  hasThreadGrantChanges,
  savedThreadDraft,
  threadGrantUpdate,
} from "./graphKeyThreadDraft"

// GraphKeyThreadEditor edits a dedicated-graph key's READ/WRITE thread allow-lists
// (the source the agent passes to save_memory maps to a thread). Threads are
// entered by name, comma/space separated; a name that doesn't exist yet is
// created on first save. Leaving a field EMPTY allows every thread in that
// direction. Example: an issue-worker key reads "feedback-triage" and writes
// "issue-worker".
const GraphKeyThreadEditor: Component<{
  appId: string
  keyId: number
  onSaved?: () => void
}> = (props) => {
  const t = useT()
  const threads = useGraphKeyThreads(
    () => props.appId,
    () => props.keyId
  )
  const setThreads = useSetGraphKeyThreads()

  const current = createMemo(() =>
    threads.isSuccess ? (threads.data?.threads ?? []) : []
  )
  // Prefill from the saved grants (use the human label).
  const [readText, setReadText] = createSignal("")
  const [writeText, setWriteText] = createSignal("")
  const [seeded, setSeeded] = createSignal(false)
  const [saved, setSaved] = createSignal<GraphKeyThreadDraft>()
  createEffect(() => {
    const scope = `${props.appId}:${props.keyId}`
    if (!threads.isSuccess) return
    const rows = threads.data?.threads ?? []
    const draft = savedThreadDraft(scope, rows)
    setSaved(draft)
    setReadText(draft.read.join(", "))
    setWriteText(draft.write.join(", "))
    setSeeded(true)
  })

  const dirty = createMemo(() =>
    hasThreadGrantChanges(saved(), readText(), writeText())
  )

  const resetDraft = () => {
    const baseline = saved()
    if (!baseline) return
    setReadText(baseline.read.join(", "))
    setWriteText(baseline.write.join(", "))
  }

  const save = () => {
    // Defense in depth: never submit before the saved grants have been seeded
    // into the inputs. The mutation is replace-all, and an unseeded submit
    // sends read: [] / write: [], which the backend treats as "allow every
    // thread" — silently wiping the key's existing restrictions.
    const baseline = saved()
    if (!seeded() || !baseline) return
    setThreads.mutate(
      {
        appId: props.appId,
        keyId: props.keyId,
        ...threadGrantUpdate(baseline, readText(), writeText()),
      },
      { onSuccess: () => props.onSaved?.() }
    )
  }

  return (
    <Show
      when={!(threads.isError && !seeded())}
      fallback={
        <div class="space-y-2">
          <p class="text-[11px] text-destructive">
            <T>Couldn't load this key's thread grants.</T>
          </p>
          <div class="flex justify-end">
            <Button size="sm" onClick={() => threads.refetch()}>
              <T>Retry</T>
            </Button>
          </div>
        </div>
      }
    >
      <div class="space-y-2">
        <div class="space-y-1">
          <Label class="text-[11px]">
            <T>Readable threads</T>
          </Label>
          <Input
            class="h-8 text-xs"
            value={readText()}
            placeholder={t(
              msg("feedback-triage, notes  (empty = all threads)")
            )}
            disabled={!seeded()}
            onInput={(e) => setReadText(e.currentTarget.value)}
          />
        </div>
        <div class="space-y-1">
          <Label class="text-[11px]">
            <T>Writable threads</T>
          </Label>
          <Input
            class="h-8 text-xs"
            value={writeText()}
            placeholder={t(msg("issue-worker  (empty = all threads)"))}
            disabled={!seeded()}
            onInput={(e) => setWriteText(e.currentTarget.value)}
          />
        </div>
        <p class="text-[11px] text-muted-foreground">
          <Show when={seeded()} fallback={<T>Loading thread grants…</T>}>
            <T>
              Comma-separated thread names. Empty = the key may use any thread.
              New names are created the first time the key saves to them.
            </T>
            <Show when={current().length > 0}>
              {" "}
              <Plural
                n={current().length}
                one="Currently scoped to {n} thread."
                other="Currently scoped to {n} threads."
              />
            </Show>
          </Show>
        </p>
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] text-muted-foreground" aria-live="polite">
            <Show when={dirty()}>
              <T>Unsaved changes</T>
            </Show>
          </span>
          <div class="flex gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={!dirty() || setThreads.isPending}
              onClick={resetDraft}
            >
              <T>Reset</T>
            </Button>
            <Button
              size="sm"
              disabled={setThreads.isPending || !seeded() || !dirty()}
              onClick={save}
            >
              <T>Save</T>
            </Button>
          </div>
        </div>
      </div>
    </Show>
  )
}

export default GraphKeyThreadEditor
