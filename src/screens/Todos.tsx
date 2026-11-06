import { useNavigate } from "@solidjs/router"
import {
  CheckCircle2,
  Circle,
  ListTodo,
  Play,
  Sparkles,
  Trash2,
  Undo2,
  X,
} from "lucide-solid"
import { createMemo, createSignal, For, Show } from "solid-js"
import { type Todo, todoColumn, type TodoStatus } from "@/api/todos"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  useCreateTodo,
  useDeleteTodo,
  useTodos,
  useUpdateTodo,
} from "@/hooks/useTodos"
import { msg, T, useT } from "@/i18n"
import { queryData } from "@/lib/queryData"

// Todos is the thin first version of the Ditto to-do tracker (DITTO-2398): the
// to-dos Ditto found in saved memories and the ones added by hand, grouped by
// status. The "Ditto found N to-dos" notification links here (/todos).

const SECTIONS: { status: TodoStatus; label: string }[] = [
  { status: "doing", label: msg("Doing") },
  { status: "open", label: msg("To do") },
  { status: "done", label: msg("Done") },
]

export function groupTodos(items: readonly Todo[]): Record<TodoStatus, Todo[]> {
  const out: Record<TodoStatus, Todo[]> = {
    open: [],
    doing: [],
    done: [],
    dropped: [],
  }
  for (const item of items) out[todoColumn(item.status)].push(item)
  return out
}

function dueLabel(dueAt: string | undefined): string {
  if (!dueAt) return ""
  const d = new Date(dueAt)
  if (Number.isNaN(d.getTime())) return ""
  // The backend resolves a due date to midnight in the user's own timezone
  // ("by Friday" -> Friday 00:00 local), so it is shown in the viewer's zone.
  // Formatting it in UTC put it on the previous day east of Greenwich.
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric" })
}

export default function Todos() {
  const t = useT()
  const navigate = useNavigate()
  const todos = useTodos()
  const create = useCreateTodo()
  const update = useUpdateTodo()
  const remove = useDeleteTodo()
  const [draft, setDraft] = createSignal("")

  const grouped = createMemo(() => groupTodos(queryData(todos)?.items ?? []))
  const total = createMemo(
    () => grouped().open.length + grouped().doing.length + grouped().done.length
  )

  const add = async (event: SubmitEvent) => {
    event.preventDefault()
    const title = draft().trim()
    if (!title) return
    try {
      await create.mutate({ title })
      setDraft("")
    } catch {
      // notifyError in the hook shows the reason; the draft is kept.
    }
  }

  const setStatus = (item: Todo, status: TodoStatus) => {
    void update.mutate({ id: item.id, patch: { status } }).catch(() => {})
  }

  return (
    <div class="flex min-h-screen justify-center p-4">
      <Card class="w-full max-w-2xl">
        <CardHeader>
          <CardTitle class="flex items-center gap-2">
            <ListTodo class="h-5 w-5" aria-hidden="true" />
            <h1 class="text-lg font-semibold">
              <T>To-dos</T>
            </h1>
          </CardTitle>
          <Show when={queryData(todos)?.extractionEnabled}>
            <p class="flex items-center gap-1 text-sm text-muted-foreground">
              <Sparkles class="h-4 w-4" aria-hidden="true" />
              <T>
                Ditto adds to-dos it finds in what you write and save. Each one
                shows the words it came from.
              </T>
            </p>
          </Show>
        </CardHeader>
        <CardContent class="space-y-6">
          <form class="flex gap-2" onSubmit={add}>
            <label class="sr-only" for="todo-new">
              <T>New to-do</T>
            </label>
            <Input
              id="todo-new"
              class="w-full"
              placeholder={t(msg("Add a to-do"))}
              value={draft()}
              onInput={(e) => {
                setDraft(e.currentTarget.value)
              }}
              maxlength={200}
            />
            <Button
              type="submit"
              disabled={!draft().trim() || create.isPending}
            >
              <T>Add</T>
            </Button>
          </form>

          <Show when={todos.isError}>
            <div class="space-y-2" role="alert">
              <p class="text-sm">
                <T>Couldn't load your to-dos.</T>
              </p>
              <Button variant="outline" onClick={() => void todos.refetch()}>
                <T>Try again</T>
              </Button>
            </div>
          </Show>

          <Show when={todos.isPending}>
            <p class="text-sm text-muted-foreground" aria-live="polite">
              <T>Loading…</T>
            </p>
          </Show>

          <Show when={todos.isSuccess && total() === 0}>
            <p class="text-sm text-muted-foreground" data-testid="todos-empty">
              <T>Nothing to do yet.</T>
            </p>
          </Show>

          <For each={SECTIONS}>
            {(section) => (
              <Show when={grouped()[section.status].length > 0}>
                <section
                  aria-labelledby={`todos-${section.status}`}
                  data-testid={`todos-section-${section.status}`}
                >
                  <h2
                    id={`todos-${section.status}`}
                    class="mb-2 text-sm font-medium text-muted-foreground"
                  >
                    {t(section.label)} ({grouped()[section.status].length})
                  </h2>
                  <ul class="space-y-1">
                    <For
                      each={grouped()[section.status]}
                      keyed={(item) => item.id}
                    >
                      {(item) => (
                        <TodoRow
                          item={item()}
                          onStatus={(s) => setStatus(item(), s)}
                          onDelete={() =>
                            void remove
                              .mutate({ id: item().id })
                              .catch(() => {})
                          }
                        />
                      )}
                    </For>
                  </ul>
                </section>
              </Show>
            )}
          </For>

          <Button variant="outline" onClick={() => navigate("/")}>
            <T>Go to Ditto</T>
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}

function TodoRow(props: {
  item: Todo
  onStatus: (status: TodoStatus) => void
  onDelete: () => void
}) {
  const t = useT()
  const done = () => todoColumn(props.item.status) === "done"
  const doing = () => todoColumn(props.item.status) === "doing"
  return (
    <li
      class="group flex items-start gap-2 rounded-md px-2 py-2 hover:bg-muted/50"
      data-testid="todo-row"
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={done() ? "true" : "false"}
        aria-label={
          done()
            ? t(msg("Mark {{title}} as not done"), { title: props.item.title })
            : t(msg("Mark {{title}} as done"), { title: props.item.title })
        }
        class="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ring sm:h-6 sm:w-6"
        onClick={() => props.onStatus(done() ? "open" : "done")}
      >
        <Show
          when={done()}
          fallback={<Circle class="h-5 w-5" aria-hidden="true" />}
        >
          <CheckCircle2 class="h-5 w-5 text-primary" aria-hidden="true" />
        </Show>
      </button>
      <div class="min-w-0 flex-1">
        <p
          class={["text-sm", { "text-muted-foreground line-through": done() }]}
        >
          {props.item.title}
        </p>
        <div class="mt-1 flex flex-wrap items-center gap-2">
          <Show when={dueLabel(props.item.dueAt)}>
            <Badge variant="outline">
              {t(msg("Due {{date}}"), { date: dueLabel(props.item.dueAt) })}
            </Badge>
          </Show>
          <Show when={props.item.origin === "extracted"}>
            <Badge variant="secondary">
              <T>Found by Ditto</T>
            </Badge>
          </Show>
        </div>
        <Show when={props.item.origin === "extracted" && props.item.sourceText}>
          <details class="mt-1 text-xs text-muted-foreground">
            <summary class="cursor-pointer">
              <T>Where this came from</T>
            </summary>
            <blockquote class="mt-1 border-l-2 pl-2" data-testid="todo-source">
              {props.item.sourceText}
            </blockquote>
          </details>
        </Show>
        <Show when={props.item.notes}>
          <p class="mt-1 text-xs text-muted-foreground">{props.item.notes}</p>
        </Show>
      </div>
      <div class="flex shrink-0 items-center gap-1">
        <Show when={!done()}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={
              doing()
                ? t(msg("Move {{title}} back to to do"), {
                    title: props.item.title,
                  })
                : t(msg("Start {{title}}"), { title: props.item.title })
            }
            onClick={() => props.onStatus(doing() ? "open" : "doing")}
          >
            <Show
              when={doing()}
              fallback={<Play class="h-4 w-4" aria-hidden="true" />}
            >
              <Undo2 class="h-4 w-4" aria-hidden="true" />
            </Show>
          </Button>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t(msg("Drop {{title}}"), { title: props.item.title })}
            onClick={() => props.onStatus("dropped")}
          >
            <X class="h-4 w-4" aria-hidden="true" />
          </Button>
        </Show>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(msg("Delete {{title}}"), { title: props.item.title })}
          onClick={() => props.onDelete()}
        >
          <Trash2 class="h-4 w-4" aria-hidden="true" />
        </Button>
      </div>
    </li>
  )
}
