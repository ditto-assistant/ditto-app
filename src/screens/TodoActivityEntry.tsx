import { createSignal, onSettled, Show, untrack } from "solid-js"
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
import { isComposingKey } from "@/lib/isComposingKey"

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
  onEditingChange: (active: boolean) => void
  onDelete: (commentId: string) => void
}) {
  const t = useT()
  const { user } = useAuth()
  const [editing, setEditing] = createSignal(false)
  const holdFocus = useFocusHold()
  let editAction: HTMLElement | undefined
  const screenshot = () =>
    props.event.field === "comment" && props.graph.startsWith("app_")
      ? parseScreenshot(props.event.to)
      : undefined
  const ownComment = () =>
    props.writable && !!user()?.uid && props.event.actorUid === user()?.uid
      ? props.event.commentId
      : undefined
  const close = () => {
    setEditing(false)
    holdFocus(() => editAction)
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
              <Show when={!editing() && ownComment()}>
                <div class="flex shrink-0">
                  {/* A screenshot comment holds only a file ID. */}
                  <Show when={!screenshot()}>
                    <TodoAction
                      icon="pencil"
                      label={t(msg("Edit comment"))}
                      ref={(el) => {
                        editAction = el
                      }}
                      onClick={() => setEditing(true)}
                    />
                  </Show>
                  {deleteAction()}
                </div>
              </Show>
            </div>
            <Show
              when={editing() && ownComment()}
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
                  text={props.event.to ?? ""}
                  onClose={close}
                  onEditingChange={props.onEditingChange}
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
  text: string
  onClose: () => void
  onEditingChange: (active: boolean) => void
}) {
  onSettled(() => {
    props.onEditingChange(true)
    return () => props.onEditingChange(false)
  })
  const t = useT()
  const { user } = useAuth()
  const expectedUserID = user()?.uid
  const edit = useEditTodoComment()
  const holdFocus = useFocusHold()
  const original = untrack(() => props.text)
  const [draft, setDraft] = createSignal(original)
  let field: HTMLTextAreaElement | undefined
  holdFocus(() => field, {})
  const ready = () =>
    !edit.isPending && !!draft().trim() && draft() !== original
  const save = async (event: SubmitEvent) => {
    event.preventDefault()
    if (!expectedUserID || user()?.uid !== expectedUserID || !ready()) return
    const pressed = pressedControl()
    try {
      await edit.mutate({
        id: props.todoId,
        commentId: props.commentId,
        body: draft(),
        expectedUserID,
      })
      props.onClose()
    } catch {
      // The mutation reports the error. Keep the text for another try.
      holdFocus(() => pressed)
    }
  }
  return (
    <form class="space-y-2 pt-1" onSubmit={save}>
      <textarea
        ref={(el) => {
          field = el
        }}
        class="w-full rounded-md border p-2 text-sm"
        rows={3}
        aria-label={t(msg("Edit comment"))}
        value={draft()}
        onInput={(e) => setDraft(e.currentTarget.value)}
        onKeyDown={submitOnModEnter}
        readonly={edit.isPending}
      />
      <div class="flex flex-wrap gap-2">
        <Button size="sm" type="submit" disabled={!ready()}>
          <T>Save</T>
        </Button>
        <Button
          size="sm"
          type="button"
          variant="secondary"
          disabled={edit.isPending}
          onClick={() => props.onClose()}
        >
          <T>Cancel</T>
        </Button>
      </div>
    </form>
  )
}
