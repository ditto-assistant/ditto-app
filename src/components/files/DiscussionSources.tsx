import { removesListItem } from "@/lib/doubleClick"
import { createSignal, For, onCleanup, Show } from "solid-js"
import {
  listRecentArtifactsPage,
  type RecentArtifact,
} from "@/api/agentArtifacts"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import type { DiscussionScope } from "./discussionNotes"

export type ReferenceFile = Pick<
  RecentArtifact,
  "id" | "agentId" | "path" | "revision"
>

export default function DiscussionSources(props: {
  scope: DiscussionScope
  selected: ReferenceFile[]
  disabled: boolean
  onChange: (files: ReferenceFile[]) => void
}) {
  const t = useT()
  const [query, setQuery] = createSignal("")
  const [rows, setRows] = createSignal<ReferenceFile[]>([])
  const [state, setState] = createSignal<
    "idle" | "searching" | "failed" | "done"
  >("idle")
  let generation = 0
  onCleanup(() => {
    generation++
  })
  async function search() {
    if (props.disabled || state() === "searching") return
    const ticket = ++generation
    setState("searching")
    setRows([])
    try {
      const result = await listRecentArtifactsPage({
        kg: props.scope.kg,
        kind: "doc",
        limit: 40,
        q: query().trim(),
      })
      if (ticket !== generation) return
      setRows(
        result.items
          .filter(
            (row) =>
              row.kgId === props.scope.kg &&
              row.id !== props.scope.fileId &&
              row.revision > 0 &&
              ["html", "csv", "markdown"].includes(row.artifactType)
          )
          .map(({ id, agentId, path, revision }) => ({
            id,
            agentId,
            path,
            revision,
          }))
      )
      setState("done")
    } catch {
      if (ticket === generation) setState("failed")
    }
  }
  return (
    <fieldset disabled={props.disabled} class="min-w-0 text-sm">
      <details>
        <summary class="cursor-pointer py-2 font-medium">
          <T>Compare with other files in this Space</T>
        </summary>
        <form
          class="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            void search()
          }}
        >
          <input
            class="min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-base"
            aria-label={t(msg("Search Space files"))}
            placeholder={t(msg("File name or folder"))}
            value={query()}
            maxlength={250}
            onInput={(event) => {
              generation++
              setQuery(event.currentTarget.value)
              setState("idle")
              setRows([])
            }}
          />
          <Button
            type="submit"
            variant="outline"
            disabled={state() === "searching"}
          >
            {state() === "searching" ? t(msg("Searching…")) : t(msg("Search"))}
          </Button>
        </form>
        <p class="text-xs text-muted-foreground py-1">
          <T>
            Choose up to three Markdown, HTML or CSV files. Ditto reads excerpts
            when you ask.
          </T>
        </p>
        <Show when={state() === "failed"}>
          <p role="alert">
            <T>Could not search this Space. Try again.</T>
          </p>
        </Show>
        <Show when={state() === "done" && rows().length === 0}>
          <p role="status">
            <T>No matching documents. Try a different name.</T>
          </p>
        </Show>
        <div class="max-h-[20dvh] overflow-auto overscroll-contain">
          <For each={rows()}>
            {(row) => (
              <button
                type="button"
                class="block w-full py-2 text-left [overflow-wrap:anywhere] enabled:hover:bg-muted disabled:opacity-50"
                disabled={
                  props.selected.length >= 3 ||
                  props.selected.some((item) => item.id === row.id)
                }
                onClick={() => props.onChange([...props.selected, row])}
              >
                + {row.path} · v{row.revision}
              </button>
            )}
          </For>
        </div>
      </details>
      <For each={props.selected}>
        {(item) => (
          <button
            ref={removesListItem}
            class="block max-w-full py-2 text-left [overflow-wrap:anywhere]"
            type="button"
            aria-label={t(msg("Remove {{path}}"), { path: item.path })}
            onClick={() =>
              props.onChange(props.selected.filter((row) => row.id !== item.id))
            }
          >
            × {item.path} · v{item.revision}
          </button>
        )}
      </For>
    </fieldset>
  )
}
