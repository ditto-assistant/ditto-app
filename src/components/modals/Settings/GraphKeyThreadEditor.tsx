import { queryData } from "@/lib/queryData"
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
    threads.isSuccess ? (queryData(threads)?.threads ?? []) : []
  )
  // Prefill from the saved grants (use the human label).
  const [readText, setReadText] = createSignal("")
  const [writeText, setWriteText] = createSignal("")
  const [seeded, setSeeded] = createSignal(false)
  createEffect(
    () => ({ seeded: seeded(), rows: queryData(threads)?.threads }),
    ({ seeded, rows }) => {
      if (seeded || !rows) return
      setReadText(
        rows
          .filter((t) => t.canRead)
          .map((t) => t.label || t.threadId)
          .join(", ")
      )
      setWriteText(
        rows
          .filter((t) => t.canWrite)
          .map((t) => t.label || t.threadId)
          .join(", ")
      )
      setSeeded(true)
    }
  )

  const parse = (raw: string): string[] =>
    raw
      .split(/[\s,]+/)
      .map((s) => s.trim())
      .filter(Boolean)

  const save = () => {
    // Defense in depth: never submit before the saved grants have been seeded
    // into the inputs. The mutation is replace-all, and an unseeded submit
    // sends read: [] / write: [], which the backend treats as "allow every
    // thread" — silently wiping the key's existing restrictions.
    if (!seeded()) return
    setThreads
      .mutate({
        appId: props.appId,
        keyId: props.keyId,
        read: parse(readText()),
        write: parse(writeText()),
      })
      .then(() => props.onSaved?.())
      .catch(() => {})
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
          <Label class="mb-2 block text-[11px]">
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
          <Label class="mb-2 block text-[11px]">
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
        <div class="flex justify-end">
          <Button
            size="sm"
            disabled={setThreads.isPending || !seeded()}
            onClick={save}
          >
            <T>Save</T>
          </Button>
        </div>
      </div>
    </Show>
  )
}

export default GraphKeyThreadEditor
