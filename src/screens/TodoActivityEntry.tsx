import { movesWhatIsUnderPointer } from "@/lib/doubleClick"
import { flush, Show, untrack } from "solid-js"
import type { TodoEvent } from "@/api/todos"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { useEditTodoComment } from "@/hooks/useTodos"
import { msg, T, useT } from "@/i18n"
import { todoEventActor, todoEventText, todoEventTime } from "./todoEvent"
import { pressedControl, useFocusHold } from "./todoFocus"
import { TodoAction } from "./TodoGlyph"
import { parseScreenshot, ScreenshotPreview } from "./TodoScreenshot"
import { ImportedEvent, LinkedText } from "./TodoSource"
import { restoreFocusIfDropped } from "@/lib/restoreFocusIfDropped"
import { isComposingKey } from "@/lib/isComposingKey"
import { todoDraft, typedTodoDraft, updateCommentEdit } from "@/lib/todoDrafts"

/** Cmd+Enter or Ctrl+Enter sends the form a comment field is in. */
export function submitOnModEnter(
  event: KeyboardEvent & { currentTarget: HTMLTextAreaElement }
) {
  if (event.key !== "Enter" || !(event.metaKey || event.ctrlKey)) return
  if (isComposingKey(event)) return
  event.preventDefault()
  if (!event.repeat) event.currentTarget.form?.requestSubmit()
}

/**
 * One line of a to-do's activity. The person who wrote a comment can edit or
 * delete it here (DITTO-4339); the backend enforces the same rule.
 */
export function TodoActivityEntry(props: {
  graph: string
  todoId: string
  event: TodoEvent
  writable: boolean
  onDelete: (commentId: string) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const uid = untrack(() => user()?.uid)
  const holdFocus = useFocusHold()
  let editAction: HTMLElement | undefined
  let field: HTMLTextAreaElement | undefined
  const screenshot = () =>
    props.event.field === "comment" && props.graph.startsWith("app_")
      ? parseScreenshot(props.event.to)
      : undefined
  const ownComment = () =>
    props.writable && !!user()?.uid && props.event.actorUid === user()?.uid
      ? props.event.commentId
      : undefined
  // Kept outside the row, so leaving the to-do doesn't lose it.
  const edit = () => {
    const id = ownComment()
    return id ? todoDraft(uid, props.todoId).comments?.[id] : undefined
  }
  const open = () => {
    const id = ownComment()
    if (!id) return
    const text = props.event.to ?? ""
    updateCommentEdit(uid, props.todoId, id, () => ({ text, original: text }))
    // Now, not in the next frame: the second press of a double-click ends
    // the hold before it has moved focus.
    flush()
    field?.focus()
    holdFocus(() => field, {})
  }
  const deleteAction = () => (
    <Show when={ownComment()}>
      {(commentId) => (
        <TodoAction
          icon="trash"
          label={t(msg("Delete comment"))}
          onClick={() => props.onDelete(commentId())}
        />
      )}
    </Show>
  )
  return (
    <li class="wrap-anywhere">
      <Show
        when={props.event.source}
        fallback={
          <>
            <div class="flex items-center justify-between gap-2">
              <div class="min-w-0 text-muted-foreground">
                <Show when={todoEventActor(props.event, user()?.uid, t)}>
                  {(actor) => (
                    <>
                      <span class="font-medium text-foreground">{actor()}</span>{" "}
                      ·{" "}
                    </>
                  )}
                </Show>
                <time datetime={props.event.at}>
                  {todoEventTime(props.event.at)}
                </time>
                <Show when={props.event.editedAt}>
                  {" "}
                  <span class="whitespace-nowrap">
                    · <T>Edited</T>
                  </span>
                </Show>
              </div>
              <Show when={!edit() && ownComment()}>
                <div class="flex shrink-0">
                  {/* A screenshot comment holds only a file ID. */}
                  <Show when={!screenshot()}>
                    <TodoAction
                      icon="pencil"
                      label={t(msg("Edit comment"))}
                      ref={(el) => {
                        editAction = el
                        // It goes away, and the field takes its place.
                        movesWhatIsUnderPointer(el)
                      }}
                      onClick={open}
                    />
                  </Show>
                  {deleteAction()}
                </div>
              </Show>
            </div>
            <Show
              when={edit() && ownComment()}
              fallback={
                <Show
                  keyed
                  when={screenshot()}
                  fallback={
                    <p class="whitespace-pre-wrap">
                      <Show
                        when={props.event.field === "comment"}
                        fallback={todoEventText(props.event, t)}
                      >
                        <LinkedText text={props.event.to ?? ""} />
                      </Show>
                    </p>
                  }
                >
                  {(artifactId) => (
                    <ScreenshotPreview
                      graph={props.graph}
                      artifactId={artifactId}
                    />
                  )}
                </Show>
              }
            >
              {(commentId) => (
                <CommentEditor
                  todoId={props.todoId}
                  commentId={commentId()}
                  ref={(el) => {
                    field = el
                  }}
                  onClose={() => {
                    flush()
                    restoreFocusIfDropped(editAction, { preventScroll: true })
                    holdFocus(() => editAction)
                  }}
                />
              )}
            </Show>
          </>
        }
      >
        {(source) => (
          <>
            <ImportedEvent
              graph={props.graph}
              source={source()}
              body={props.event.to ?? ""}
              at={props.event.at}
            />
            <div class="flex justify-end">{deleteAction()}</div>
          </>
        )}
      </Show>
    </li>
  )
}

function CommentEditor(props: {
  todoId: string
  commentId: string
  ref: (el: HTMLTextAreaElement) => void
  onClose: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const expectedUserID = user()?.uid
  const edit = useEditTodoComment()
  const holdFocus = useFocusHold()
  const todoId = untrack(() => props.todoId)
  const commentId = untrack(() => props.commentId)
  const change = (next: Parameters<typeof updateCommentEdit>[3]) =>
    updateCommentEdit(expectedUserID, todoId, commentId, next)
  // Read here, not in the row: the row's comment reloads with the page, and
  // words typed meanwhile would wait for it (DITTO-5374).
  const kept = () => todoDraft(expectedUserID, todoId).comments?.[commentId]
  const sendable = (kept: { text: string; original: string } | undefined) =>
    !!kept?.text.trim() && kept.text !== kept.original
  const save = async (event: SubmitEvent) => {
    event.preventDefault()
    if (!expectedUserID || user()?.uid !== expectedUserID) return
    const typed = typedTodoDraft(expectedUserID, todoId).comments?.[commentId]
    if (edit.isPending || !typed || !sendable(typed)) return
    const pressed = pressedControl()
    const body = typed.text
    try {
      await edit.mutate({ id: todoId, commentId, body, expectedUserID })
      // Anything typed since, after leaving and coming back, stays open.
      change((kept) =>
        !kept || kept.text === body ? undefined : { ...kept, original: body }
      )
      props.onClose()
    } catch {
      // The mutation reports the error. Keep the text for another try.
      holdFocus(() => pressed)
    }
  }
  return (
    <form class="space-y-2 pt-1" onSubmit={save}>
      <textarea
        ref={props.ref}
        class="w-full rounded-md border p-2 text-sm"
        rows={3}
        aria-label={t(msg("Edit comment"))}
        value={kept()?.text ?? ""}
        onInput={(e) => {
          const text = e.currentTarget.value
          change((kept) => kept && { ...kept, text })
        }}
        onKeyDown={submitOnModEnter}
        readonly={edit.isPending}
      />
      <div class="flex flex-wrap gap-2">
        <Button
          size="sm"
          type="submit"
          disabled={edit.isPending || !sendable(kept())}
        >
          <T>Save</T>
        </Button>
        <Button
          size="sm"
          type="button"
          variant="secondary"
          disabled={edit.isPending}
          ref={movesWhatIsUnderPointer}
          onClick={() => {
            change(() => undefined)
            props.onClose()
          }}
        >
          <T>Cancel</T>
        </Button>
      </div>
    </form>
  )
}
