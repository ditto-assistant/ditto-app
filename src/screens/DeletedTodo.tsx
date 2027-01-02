import { For, onSettled, Show, untrack } from "solid-js"
import type { Todo } from "@/api/todos"
import { Button } from "@/components/ui/button"
import { useTodoIssue } from "@/hooks/useTodos"
import { msg, T, useT } from "@/i18n"
import { copyTextToClipboard } from "@/lib/clipboard"
import { removesListItem } from "@/lib/doubleClick"
import { toast } from "@/lib/toast"
import { todoDraft, unsentTexts } from "@/lib/todoDrafts"
import { hasErrorStatus } from "@/types/errors"
import { useFocusHold } from "./todoFocus"

const LABELS = {
  title: msg("To-do title"),
  notes: msg("Description"),
  link: msg("Link URL"),
  comment: msg("Comment"),
  commentEdit: msg("Edit comment"),
} as const

/**
 * Takes the place of a to-do that was deleted somewhere else, to hand back the
 * text typed on it but never sent (DITTO-5432).
 */
export function DeletedTodo(props: {
  id: string
  uid: string | undefined
  graph: string
  item: Todo
  /** False when it may just be on another page of the board. */
  certain: boolean
  /** Focus was in its card, which has gone away. */
  wasInUse: boolean
  onDismiss: () => void
}) {
  const t = useT()
  const todoId = untrack(() => props.item.id)
  const lookup = useTodoIssue(
    untrack(() => props.graph),
    untrack(() => (props.certain ? "" : todoId))
  )
  const deleted = () =>
    props.certain || (lookup.isError && hasErrorStatus(lookup.error, 404))
  const texts = () => unsentTexts(todoDraft(props.uid, todoId))
  const holdFocus = useFocusHold()
  let copyButton: HTMLElement | undefined
  onSettled(() => {
    if (untrack(() => props.wasInUse)) holdFocus(() => copyButton)
  })
  const copy = async () => {
    const all = texts().map(({ text }) => text)
    if (await copyTextToClipboard(all.join("\n\n")))
      toast.success(t(msg("Copied to clipboard")))
    else toast.error(t(msg("Failed to copy")))
  }
  return (
    <Show when={deleted()}>
      <li
        id={props.id}
        class="space-y-3 rounded-xl bg-background p-3 text-sm ring-1 ring-border/50"
        data-testid="todo-deleted"
      >
        <p class="font-medium text-muted-foreground line-through wrap-anywhere line-clamp-6">
          {props.item.title}
        </p>
        <p id={`${props.id}-deleted`} role="alert">
          <T>
            This to-do was deleted. Copy your unsent text before dismissing it.
          </T>
        </p>
        <dl class="space-y-3">
          <For each={texts()} keyed={false}>
            {(entry) => (
              <div>
                <dt class="text-xs text-muted-foreground">
                  {t(LABELS[entry().kind])}
                </dt>
                <dd class="mt-1 max-h-60 overflow-y-auto rounded-md bg-muted/60 p-2 whitespace-pre-wrap select-text wrap-anywhere">
                  {entry().text}
                </dd>
              </div>
            )}
          </For>
        </dl>
        <div class="flex flex-wrap gap-2">
          <Button
            ref={(el: HTMLElement) => {
              copyButton = el
            }}
            size="sm"
            aria-describedby={`${props.id}-deleted`}
            onClick={() => void copy()}
          >
            <T>Copy</T>
          </Button>
          <Button
            ref={removesListItem}
            size="sm"
            variant="secondary"
            onClick={props.onDismiss}
          >
            <T>Dismiss</T>
          </Button>
        </div>
      </li>
    </Show>
  )
}
