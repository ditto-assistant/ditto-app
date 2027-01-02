import { movesWhatIsUnderPointer, removesListItem } from "@/lib/doubleClick"
import { CodeHandoff, LinkedText, SourceBadge, SourceBody } from "./TodoSource"
import { ScreenshotUpload } from "./TodoScreenshot"
import { TodoAudit } from "./TodoAudit"
import { DeletedTodo } from "./DeletedTodo"
import { submitOnModEnter, TodoActivityEntry } from "./TodoActivityEntry"
import {
  type BoardSpot,
  boardSpot,
  isInView,
  isPartlyInView,
  pressedControl,
  returnToSpot,
  useFocusHold,
} from "./todoFocus"
import { useAddQueue } from "./todoAddQueue"
import { useStatusSaves } from "./todoStatusSaves"
import { cn } from "@/lib/cn"
import { PRIORITY_LABELS } from "./todoEvent"
import { githubPullURL, todoRoute, todoSpaceSupported } from "@/lib/todoRoute"
import { useSearchParams } from "@solidjs/router"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { TodoAction, TodoGlyph } from "./TodoGlyph"
import {
  createEffect,
  createMemo,
  createSignal,
  flush,
  For,
  latest,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import {
  linkLabels,
  originalIssue,
  safeLinkHref,
  type Todo,
  todoColumn,
  type TodoLink,
  todoPageSize,
  type TodoRef,
  TodoSchema,
  type TodoStatus,
} from "@/api/todos"
import { Badge, badgeVariants } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  useAddTodoLink,
  useCommentTodo,
  useDeleteTodo,
  useDeleteTodoComment,
  useRecheckTodos,
  useRemoveTodoLink,
  useTodoHistory,
  useTodoIssue,
  useTodos,
  useUpdateTodo,
} from "@/hooks/useTodos"
import { msg, Plural, T, useT } from "@/i18n"
import { useAccessibleKnowledgeGraphs } from "@/hooks/useAccessibleKnowledgeGraphs"
import { useActiveGraphState } from "@/hooks/useActiveGraph"
import { todoBoardRequests } from "@/hooks/useHomeScreen"
import { PageHeading } from "@/components/shell/PageHeading"
import { useAuth } from "@/hooks/useAuth"
import { useAutoResizeTextarea } from "@/hooks/useAutoResizeTextarea"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { todoLinkRefusal } from "@/lib/errors"
import { typedLinkHref } from "@/components/artifacts/typedLinkHref"
import { pastedList } from "@/lib/pastedList"
import { queryData } from "@/lib/queryData"
import { createPressGuard } from "@/lib/pressGuard"
import { scrollPageToTop } from "@/lib/scroll-reset-guard"
import { shortenText } from "@/lib/shortenText"
import { toast } from "@/lib/toast"
import { hasErrorStatus } from "@/types/errors"
import { isComposingKey } from "@/lib/isComposingKey"
import {
  dropUntouchedEdits,
  rememberTodos,
  type TodoDraft,
  todoDraft,
  todosWithUnsentText,
  typedTodoDraft,
  updateCommentEdit,
  updateTodoDraft,
} from "@/lib/todoDrafts"
import { dueAtForDay, dueDay, dueLabel, dueUrgency } from "@/lib/todoDueDate"
import { useToday } from "@/hooks/useToday"

// Todos is the Ditto to-do tracker (DITTO-2398), modeled on Jira: every to-do
// has a key ("LIFE-12"), a priority, links to issues elsewhere, and sits in one
// of three columns. Ditto adds the to-dos it finds in saved memories; the
// "Ditto found N to-dos" notification links here (/todos). It renders inside
// the shell (TodosSurface), and its Space, issue and pull request live in the
// URL.

const SECTIONS: { status: TodoStatus; label: string }[] = [
  { status: "open", label: msg("To do") },
  { status: "doing", label: msg("In progress") },
  { status: "done", label: msg("Done") },
]
// Not a column: the board keeps these folded away underneath (DITTO-4341).
const WONT_DO: (typeof SECTIONS)[number] = {
  status: "dropped",
  label: msg("Won’t do"),
}

/** Files each to-do under its column, highest priority first, newest next. */
export function groupTodos(items: readonly Todo[]): Record<TodoStatus, Todo[]> {
  const out: Record<TodoStatus, Todo[]> = {
    open: [],
    doing: [],
    done: [],
    dropped: [],
  }
  for (const item of items) out[todoColumn(item.status)].push(item)
  for (const column of Object.values(out)) {
    column.sort(
      (a, b) =>
        (a.priority ?? 3) - (b.priority ?? 3) ||
        (a.position ?? 0) - (b.position ?? 0)
    )
  }
  return out
}

/** Longest title quoted in the delete dialog, whose buttons must stay in view. */
const MAX_TITLE_IN_DIALOG = 100

const cardId = (id: string) => `todo-card-${id}`
const cardCheckbox = (id: string) =>
  document
    .getElementById(cardId(id))
    ?.querySelector<HTMLElement>('[role="checkbox"]')

/** A board as it was left for one of its to-dos, to come back to. */
type BoardPlace = {
  uid: string | undefined
  graph: string
  filter: string
  project: string
  newKey: string
  parent: string
  offset: number
  wontDo: boolean | undefined
  /** IDs of the cards whose details were open. */
  expanded: ReadonlySet<string>
  spot: BoardSpot
}

const isIssueKey = (key: string) =>
  /^[A-Z][A-Z0-9]{1,9}-[1-9][0-9]{0,9}$/.test(key)

export default function Todos() {
  const [params, setParams] = useSearchParams()
  const activeGraph = useActiveGraphState()
  // A link names its Space, and an issue or pull request without one is
  // personal. Otherwise the board is the active Space's.
  const graph = () => {
    if (params.space) return String(params.space)
    if (params.issue || params.pull || activeGraph().status === "main")
      return "main"
    return activeGraph().kgID
  }
  const showBoard = () =>
    setParams({
      // Stay on the personal board while another Space is active.
      space:
        graph() === "main" && activeGraph().status !== "main"
          ? "main"
          : params.space || undefined,
      issue: undefined,
      pull: undefined,
    })
  // Kept while one of its to-dos is open (DITTO-5256).
  let place: BoardPlace | undefined
  // To-dos pressed again while this page shows one issue or another Space.
  createEffect(
    todoBoardRequests,
    () => {
      place = undefined
      if (untrack(() => params.space || params.issue || params.pull))
        setParams({ space: undefined, issue: undefined, pull: undefined })
    },
    { defer: true }
  )
  const issue = () => String(params.issue || "").toUpperCase()
  // A to-do's own page starts at its top, wherever the board or the to-do it
  // was opened from had been scrolled to.
  let page: HTMLDivElement | undefined
  createEffect(
    issue,
    (opened) => {
      if (opened) scrollPageToTop(page)
    },
    { defer: true }
  )
  // A new account gets a new board, without what the last one was typing.
  const { user } = useAuth()
  const uid = createMemo(() => user()?.uid)
  const route = createMemo(() => ({
    uid: uid(),
    id: graph(),
    issue: issue(),
    pull:
      graph() === "main" ? githubPullURL(String(params.pull || "")) : undefined,
  }))
  const picker = useAccessibleKnowledgeGraphs()
  const spaces = createMemo(
    () =>
      queryData(picker)?.knowledgeGraphs.filter(
        (g) => !g.isMain && todoSpaceSupported(g)
      ) ?? []
  )
  const selected = () => spaces().find((g) => g.kgID === graph())
  return (
    <div
      ref={(el) => {
        page = el
      }}
      class="mx-auto max-w-6xl px-3 py-5"
    >
      <label class="mb-2 flex items-center gap-3 px-1 text-sm font-medium">
        <T>Space</T>
        <select
          class={selector}
          value={graph()}
          onChange={(e) =>
            setParams({
              space: e.currentTarget.value,
              issue: undefined,
              pull: undefined,
            })
          }
        >
          <option value="main">
            <T>Personal</T>
          </option>
          <For each={spaces()} keyed={(g) => g.kgID}>
            {(g) => (
              <option value={g().kgID}>
                {g().companyName ? g().companyName + " / " : ""}
                {g().name || g().alias}
              </option>
            )}
          </For>
          <Show when={graph() !== "main" && !selected()}>
            <option value={graph()} disabled>
              <T>Unavailable Space</T>
            </option>
          </Show>
        </select>
      </label>
      <Show
        keyed
        when={graph() === "main" || selected() ? route() : undefined}
        fallback={
          <p role="status">
            <Show
              when={
                picker.isPending ||
                (!graph() && activeGraph().status === "loading")
              }
              fallback={
                <T>
                  This Space is unavailable. Choose another Space or check your
                  access.
                </T>
              }
            >
              <T>Loading…</T>
            </Show>
          </p>
        }
      >
        {(target) => (
          <Board
            graph={target.id}
            alias={selected()?.alias ?? ""}
            issue={target.issue}
            pull={target.pull}
            place={
              place?.uid === target.uid && place?.graph === target.id
                ? place
                : undefined
            }
            opening={issue}
            onLeave={(left) => {
              place = left
            }}
            onBack={showBoard}
            writable={target.id === "main" || !!selected()?.canWrite}
          />
        )}
      </Show>
    </div>
  )
}
/** Wide enough for the long search hint in every language. */
const ROOMY = "(min-width: 1024px)"
const selector =
  "h-11 min-w-0 max-w-full rounded-md border bg-background px-3 text-sm"
function Board(props: {
  alias: string
  graph: string
  writable: boolean
  issue: string
  pull?: string
  /** The board as it was left, when coming back to it. */
  place?: BoardPlace
  /** The key of the to-do the page is on or going to. */
  opening: () => string
  onLeave: (place: BoardPlace) => void
  onBack: () => void
}) {
  const t = useT()
  const place = untrack(() => (props.issue ? undefined : props.place))
  const roomy = useMediaQuery(ROOMY)
  const today = useToday()
  const [offset, setOffset] = createSignal(place?.offset ?? 0)
  const board = useTodos(props.graph, offset, props.issue)
  // A link whose key can't be a to-do's is missing without asking the server.
  const malformed = !!props.issue && !isIssueKey(props.issue)
  const single = useTodoIssue(props.graph, malformed ? "" : props.issue)
  const todos = props.issue ? single : board
  const [pull, setPull] = createSignal(props.pull)
  const [project, setProject] = createSignal(place?.project ?? "")
  const [newKey, setNewKey] = createSignal(place?.newKey ?? "")
  const [settings, setSettings] = createSignal(false)
  const [filter, setFilter] = createSignal(place?.filter ?? "")
  const [parent, setParent] = createSignal(place?.parent ?? "")
  const items = createMemo(() => {
    if (todos.isError) return []
    if (!props.issue) return queryData(board)?.items ?? []
    const item = queryData(single)
    if (!item || item.key !== props.issue) return []
    if (
      props.graph === "main"
        ? item.kgId.startsWith("app_")
        : item.kgId !== props.graph
    )
      return []
    return [item]
  })
  const { user } = useAuth()
  const uid = untrack(() => user()?.uid)
  createEffect(
    () =>
      todos.isSuccess && !todos.isError
        ? items().map(({ id, key, title, status, priority, position }) => ({
            graph: props.graph,
            id,
            key,
            title,
            status,
            priority,
            position,
          }))
        : undefined,
    (list) => {
      if (list) rememberTodos(uid, list)
    }
  )
  // Every to-do of this Space is on the page.
  const complete = () => offset() === 0 && items().length < todoPageSize
  // Deleted somewhere else while text for them was unsent. They keep their
  // place until the text is dismissed (DITTO-5432).
  const gone = createMemo(() => {
    const left = props.issue
      ? todos.isError && hasErrorStatus(todos.error, 404)
      : todos.isSuccess && !todos.isError
    if (!left) return []
    const here = new Set(items().map((item) => item.id))
    return todosWithUnsentText(uid, props.graph)
      .filter(
        ({ id, key }) => !here.has(id) && (!props.issue || key === props.issue)
      )
      .map((todo) => TodoSchema.parse(todo))
  })
  const isGone = (id: string) => gone().some((item) => item.id === id)
  const keys = createMemo(() =>
    Array.from(new Set(items().map((i) => i.projectKey || "LIFE"))).sort()
  )
  // The chosen one stays listed while its first to-do is still loading. One
  // list, so the browser never drops the option the menu shows.
  const projects = createMemo(() =>
    Array.from(
      new Set(project() && project() !== "+" ? [...keys(), project()] : keys())
    ).sort()
  )
  const key = () =>
    project() === "+" ? newKey().trim().toUpperCase() : project()
  const valid = () => project() !== "+" || /^[A-Z][A-Z0-9]{1,9}$/.test(key())
  const children = createMemo(() => {
    const counts = new Map<string, number>()
    for (const i of items())
      if (i.parentId) counts.set(i.parentId, (counts.get(i.parentId) ?? 0) + 1)
    return counts
  })
  // A to-do's own page loads only that one, so the server names its epic and
  // the to-dos under it.
  const under = () => (props.issue ? queryData(single)?.children : undefined)
  const childrenCount = (item: Todo) =>
    props.issue ? (under()?.length ?? 0) : (children().get(item.id) ?? 0)
  const parentKey = (item: Todo) => {
    if (!item.parentId) return undefined
    return props.issue
      ? queryData(single)?.parent?.key
      : items().find((p) => p.id === item.parentId)?.key
  }
  // How many to-dos deleting this one takes with it; undefined when some of
  // them may be on another page of the board.
  const deletedWith = (item: Todo) => {
    if (props.issue) return under()?.length
    return complete() ? childrenCount(item) : undefined
  }
  const parents = createMemo(() =>
    items().filter(
      (i) =>
        !i.parentId &&
        // Finished and Won't do to-dos take no new ones.
        ["open", "doing"].includes(todoColumn(i.status)) &&
        (!key() ||
          (i.projectKey || "LIFE") === key() ||
          // Keep the selected option visible while its key is being typed.
          (project() === "+" &&
            i.id === parent() &&
            (i.projectKey || "LIFE").startsWith(key())))
    )
  )
  // Every typed word must be there, in any order.
  const visible = createMemo(() => {
    const words = filter().toLowerCase().split(/\s+/)
    return items().filter((i) => {
      if (
        project() &&
        project() !== "+" &&
        (i.projectKey || "LIFE") !== project()
      )
        return false
      const text = [
        i.key,
        i.title,
        i.notes,
        i.source?.provider,
        i.source?.author,
        i.source && originalIssue(i.source)?.ref,
      ]
        .join(" ")
        .toLowerCase()
      return words.every((word) => text.includes(word))
    })
  })
  const missing = () =>
    !!props.issue &&
    (malformed ||
      (todos.isError
        ? hasErrorStatus(todos.error, 404) || hasErrorStatus(todos.error, 403)
        : todos.isSuccess && total() === 0))
  const editable = () => props.writable && todos.isSuccess && !todos.isError
  const selectedEpic = () => parents().find((i) => i.id === parent())
  // A prefix can be a valid key itself, but cannot accept this parent.
  const parentItem = () => {
    const epic = selectedEpic()
    return !key() || (epic?.projectKey || "LIFE") === key() ? epic : undefined
  }
  // A chosen epic that was deleted, finished or marked Won't do leaves the
  // menu. Forget it too, or nothing more could be added.
  createEffect(
    () => todos.isSuccess && !todos.isError && !!parent() && !selectedEpic(),
    (gone) => {
      if (gone) setParent("")
    }
  )
  // A project ends with its last to-do. Go back to all of them, or the board
  // would look empty (DITTO-5322). One just added may not be in the list yet,
  // so only a project that was there can go.
  let listedProject = place?.project
  createEffect(
    () => ({
      name: project(),
      loaded: todos.isSuccess && !todos.isError,
      listed: keys().includes(project()),
    }),
    ({ name, loaded, listed }) => {
      if (!loaded || !name || name === "+") return
      if (listed) listedProject = name
      else if (listedProject === name) {
        listedProject = undefined
        setProject("")
      }
    }
  )
  // Stays true while another page loads, so the add form isn't redrawn under
  // someone typing in it.
  const opened = createMemo<boolean>((was) => !!was || todos.isSuccess)
  const canAdd = () =>
    props.writable && !props.issue && opened() && !todos.isError
  const update = useUpdateTodo()
  const statusSaves = useStatusSaves((id, status) =>
    update.mutate({ id, patch: { status } })
  )
  // Its own page has nothing left to show once it is deleted.
  const remove = useDeleteTodo((id) => {
    // Before the list loads without it, or its text would be offered back.
    updateTodoDraft(uid, id, () => ({}))
    if (!left && props.issue) props.onBack()
  })
  const { showConfirmationDialog } = useConfirmationDialog()
  let left = false
  let page: HTMLDivElement | undefined
  // A card is drawn again in its new column when its status changes, and stays
  // open there (DITTO-5383).
  const expanded = new Set(place?.expanded)
  let returning = !!place
  onCleanup(() => {
    left = true
    untrack(() => {
      if (props.issue) return
      const opened = items().find((item) => item.key === props.opening())
      props.onLeave({
        uid,
        graph: props.graph,
        filter: filter(),
        project: project(),
        newKey: newKey(),
        parent: parent(),
        offset: offset(),
        wontDo: wontDoToggled(),
        expanded: new Set(expanded),
        spot: boardSpot(page, opened && cardId(opened.id)),
      })
    })
  })
  // The same memory sheet About you opens from "See the memory".
  const memoryViewer = useMemoryViewer()
  const holdFocus = useFocusHold()
  let heading: HTMLHeadingElement | undefined
  createEffect(
    () => !!place && todos.isSuccess,
    (loaded) => {
      if (!loaded || !returning || !place || !page) return
      returning = false
      const target = returnToSpot(page, place.spot)
      holdFocus(() => target() ?? heading)
    }
  )
  let newTodo: HTMLInputElement | undefined
  // A pull request's own follow-up isn't the board's half-typed to-do.
  const [followUp, setFollowUp] = createSignal(
    props.pull
      ? t(msg("Follow up on {{pr}}"), {
          pr: props.pull.replace("https://github.com/", ""),
        })
      : ""
  )
  const newTodoKey = `new:${props.graph}`
  const draft = () =>
    props.pull ? followUp() : (todoDraft(uid, newTodoKey).title ?? "")
  const typedDraft = () =>
    props.pull
      ? latest(followUp)
      : (typedTodoDraft(uid, newTodoKey).title ?? "")
  const setDraft = (title: string) => {
    if (props.pull) setFollowUp(title)
    else updateTodoDraft(uid, newTodoKey, (kept) => ({ ...kept, title }))
  }

  const grouped = createMemo(() => groupTodos(visible()))
  // A filtered card with an unsaved edit, link or comment keeps its editor,
  // original text and pending mutation. Counts and navigation still use only
  // visible items. Never retain a card that leaves this board.
  const [draftCards, setDraftCards] = createSignal(new Set<string>())
  const markDraft = (id: string, active: boolean) =>
    setDraftCards((previous) => {
      if (previous.has(id) === active) return previous
      const next = new Set(previous)
      if (active) next.add(id)
      else next.delete(id)
      return next
    })
  const matches = createMemo(() => new Set(visible().map((item) => item.id)))
  const mounted = createMemo(() => {
    const filtered = draftCards().size && visible().length !== items().length
    if (!filtered && !gone().length) return grouped()
    return groupTodos([
      ...items().filter(
        (item) => matches().has(item.id) || draftCards().has(item.id)
      ),
      ...gone(),
    ])
  })
  const wontDo = () => grouped().dropped
  const active = createMemo(
    () => grouped().open.length + grouped().doing.length + grouped().done.length
  )
  const total = () => active() + wontDo().length
  // Folded until opened, except that a search shows what it found there.
  const [wontDoToggled, setWontDoToggled] = createSignal(place?.wontDo)
  const wontDoOpen = () =>
    wontDoToggled() ??
    (!!filter().trim() || mounted().dropped.some((item) => isGone(item.id)))

  const droppedCards = createMemo(() =>
    wontDoOpen()
      ? mounted().dropped
      : mounted().dropped.filter((item) => draftCards().has(item.id))
  )

  // "+" is the new project form, which doesn't filter the board.
  const filtering = () =>
    !!filter().trim() || (!!project() && project() !== "+")

  const changePage = (delta: number) => {
    setProject("")
    setParent("")
    setNewKey("")
    setOffset(offset() + delta)
  }
  const adds = useAddQueue(uid, newTodoKey, {
    onAdded: ({ projectKey }) => {
      if (project() === "+" && projectKey) setProject(projectKey)
      if (offset() > 0) {
        setParent("")
        if (project() !== "+" && projectKey) setProject(projectKey)
      }
      setOffset(0)
    },
    // Back in the box to correct or send again, unless the next one is there.
    onFailed: ({ title, notes }) => {
      if (typedDraft().trim()) return false
      setDraft(title)
      setPull(notes)
      return true
    },
  })
  // The box holds one line, so the browser joins a pasted list into one title.
  // Offer its lines as separate to-dos for as long as that title is unchanged.
  const [pasted, setPasted] = createSignal<{ title: string; lines: string[] }>()
  const pastedLines = () => {
    const list = pasted()
    return list && list.title === draft() ? list.lines : undefined
  }
  let pastedText: string | undefined
  const notePaste = (
    event: ClipboardEvent & { currentTarget: HTMLInputElement }
  ) => {
    const box = event.currentTarget
    // With what it is pasted into: "Buy " and "milk, eggs" on two lines start
    // with "Buy milk".
    pastedText =
      box.value.slice(0, box.selectionStart ?? undefined) +
      (event.clipboardData?.getData("text/plain") ?? "") +
      box.value.slice(box.selectionEnd ?? box.value.length)
  }
  const typed = (title: string) => {
    const lines = pastedText === undefined ? undefined : pastedList(pastedText)
    pastedText = undefined
    setPasted(lines ? { title, lines } : undefined)
    setDraft(title)
  }
  const addable = () => valid() && !(parent() && !parentItem())
  const send = (titles: readonly string[]) => {
    // What was chosen during a reload may not be on the page yet (DITTO-5374).
    if (!canAdd() || !latest(addable)) return
    const parentId = latest(parent)
    const projectKey = latest(() => key() || parentItem()?.projectKey)
    const notes = latest(pull)
    // The box is ready for the next to-do while this one saves (DITTO-4462).
    newTodo?.focus()
    setDraft("")
    setPasted(undefined)
    setPull(undefined)
    setFilter("")
    const shared = {
      ...(notes ? { notes } : {}),
      ...(projectKey ? { projectKey } : {}),
      ...(props.graph === "main" ? {} : { graph: props.graph }),
      ...(parentId ? { parentId } : {}),
    }
    for (const title of titles) adds.add({ title, ...shared })
  }
  const add = (event: SubmitEvent) => {
    event.preventDefault()
    const title = typedDraft()
    if (title.trim()) send([title])
  }

  // The cards to focus once this one is gone: the next in its column, then the
  // previous, then any other.
  const neighbours = (item: Todo) => {
    const column = grouped()[todoColumn(item.status)]
    const at = column.findIndex((i) => i.id === item.id)
    return [
      ...column.slice(at + 1),
      ...column.slice(0, Math.max(at, 0)).reverse(),
    ]
      .map((i) => i.id)
      .filter((id) => id !== item.id)
  }
  const cardsNear = (item: Todo) => [
    ...neighbours(item),
    ...SECTIONS.flatMap((section) => grouped()[section.status])
      .map((i) => i.id)
      .filter((id) => id !== item.id),
  ]
  const holdFocusOnCard = (
    ids: string[] | (() => string[]),
    options?: { preventScroll?: boolean }
  ) =>
    holdFocus(() => {
      for (const id of typeof ids === "function" ? ids() : ids) {
        const checkbox = cardCheckbox(id)
        if (checkbox) return checkbox
      }
      return heading
    }, options)
  const setStatus = async (item: Todo, status: TodoStatus) => {
    const { id } = item
    const near = cardsNear(item)
    const beside = neighbours(item)
    const byKeyboard = !!pressedControl()?.matches(":focus-visible")
    const saved = await statusSaves.set(id, status)
    if (!saved) {
      // It was deleted somewhere else, and its card with it.
      if (!document.getElementById(cardId(id))) holdFocusOnCard(near)
      return
    }
    // The card is drawn again in its new column. Focus follows it only where
    // it can be seen: a long list's Done can be screens away (DITTO-5257).
    holdFocusOnCard(
      () => {
        if (saved === "dropped" && !props.issue) return near
        const moved = cardCheckbox(id)
        const card = document.getElementById(cardId(id))
        // An open card can be taller than the screen, with only its top hidden.
        return (moved && isInView(moved)) || (card && isPartlyInView(card))
          ? [id]
          : [...beside, id, ...near]
      },
      { preventScroll: !byKeyboard }
    )
  }

  // Deleting is permanent and takes the to-dos under an epic with it.
  const deleteWarning = (title: string, count: number | undefined) => {
    if (count === undefined)
      return t(
        msg(
          "“{{title}}” will be permanently deleted with its comments and links, and any to-dos under it. This can't be undone."
        ),
        { title }
      )
    if (count === 0)
      return t(
        msg(
          "“{{title}}” will be permanently deleted with its comments and links. This can't be undone."
        ),
        { title }
      )
    if (count === 1)
      return t(
        msg(
          "“{{title}}” and the to-do under it will be permanently deleted with their comments and links. This can't be undone."
        ),
        { title }
      )
    return t(
      msg(
        "“{{title}}” and the {{count}} to-dos under it will be permanently deleted with their comments and links. This can't be undone."
      ),
      { title, count }
    )
  }
  const confirmDelete = (item: Todo) => {
    const { id } = item
    const title = shortenText(item.title, MAX_TITLE_IN_DIALOG)
    showConfirmationDialog({
      title: t(msg("Delete this to-do?")),
      content: deleteWarning(title, deletedWith(item)),
      confirmLabel: t(msg("Delete")),
      variant: "destructive",
      onConfirm: async () => {
        const near = cardsNear(item)
        try {
          await remove.mutate({ id })
        } catch {
          // notifyError in the hook shows the reason; the to-do is kept.
          return
        }
        toast.success(t(msg("To-do deleted")))
        // Applies once the dialog has closed.
        holdFocusOnCard(near)
      },
    })
  }

  // The card focus was last in. Its text may be taken away while in use.
  let lastCard: string | undefined
  const card = (item: () => Todo) => (
    <Show when={!isGone(item().id)} fallback={deletedCard(item)}>
      {liveCard(item)}
    </Show>
  )
  const deletedCard = (item: () => Todo) => (
    <DeletedTodo
      id={cardId(item().id)}
      uid={uid}
      graph={props.graph}
      item={item()}
      certain={!!props.issue || complete()}
      wasInUse={lastCard === cardId(item().id)}
      onDismiss={() => {
        const near = cardsNear(item())
        updateTodoDraft(uid, item().id, () => ({}))
        holdFocusOnCard(near)
      }}
    />
  )
  const liveCard = (item: () => Todo) => (
    <TodoCard
      graph={props.graph}
      alias={props.alias}
      detail={!!props.issue}
      hidden={!matches().has(item().id)}
      startExpanded={expanded.has(item().id)}
      onExpandedChange={(id, open) => {
        if (open) expanded.add(id)
        else expanded.delete(id)
      }}
      onDraftChange={markDraft}
      item={item()}
      today={today()}
      wanted={statusSaves.wanted(item().id)}
      writable={editable()}
      childrenCount={childrenCount(item())}
      under={under()}
      parentKey={parentKey(item())}
      openingSource={
        !!item().sourcePairId &&
        memoryViewer.isSourcePairLoading(item().sourcePairId ?? "")
      }
      onViewSource={() => {
        const id = item().sourcePairId
        if (id) void memoryViewer.viewMemoryBySourcePairID(id)
      }}
      onStatus={(s) => void setStatus(item(), s)}
      onDelete={() => confirmDelete(item())}
    />
  )

  return (
    <div
      ref={(el) => {
        page = el
      }}
      onFocusIn={(event) => {
        lastCard = event.target.closest('[id^="todo-card-"]')?.id
      }}
      class="flex justify-center"
    >
      <Card class="w-full max-w-6xl">
        <CardHeader>
          {/* Says where it goes: on phones the top bar has a back arrow of its
              own, which leaves for the agents (DITTO-5135). */}
          <Show when={props.issue}>
            <button
              type="button"
              class="-ml-2 inline-flex min-h-11 cursor-pointer items-center gap-2 justify-self-start rounded-xl px-2 text-sm text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-hidden"
              onKeyDown={(event) => {
                if (event.key === "Enter" && event.repeat)
                  event.preventDefault()
              }}
              onClick={() => props.onBack()}
            >
              <TodoGlyph name="back" />
              <T>Back to board</T>
            </button>
          </Show>
          <CardTitle class="flex items-center gap-2">
            <TodoGlyph name="board" class="size-6 text-primary" />
            <PageHeading
              ref={(el: HTMLHeadingElement) => {
                heading = el
              }}
              tabindex={-1}
              class="text-lg font-semibold outline-none"
            >
              <T>To-dos</T>
            </PageHeading>
            <Show when={todos.isSuccess && !props.issue}>
              <div class="ml-auto">
                <TodoAction
                  icon="settings"
                  label={t(msg("Board settings"))}
                  expanded={settings()}
                  onClick={() => setSettings(!settings())}
                />
              </div>
            </Show>
          </CardTitle>
          <Show
            when={props.graph === "main" && queryData(board)?.extractionEnabled}
          >
            <p class="flex items-center gap-1 text-sm text-muted-foreground">
              <TodoGlyph name="spark" class="size-4 shrink-0" />
              <T>
                Ditto adds to-dos it finds in what you write and save. Each one
                shows the words it came from.
              </T>
            </p>
          </Show>
        </CardHeader>
        <CardContent class="space-y-6">
          <Show when={settings() && todos.isSuccess && !props.issue}>
            <section
              aria-label={t(msg("Board settings"))}
              class="flex flex-wrap items-center gap-3 rounded-xl bg-muted/60 p-4"
            >
              <div>
                <h2 class="text-sm font-medium">
                  <T>Board settings</T>
                </h2>
                <p class="text-xs text-muted-foreground">
                  <T>Download this board’s activity and comments as JSON.</T>
                </p>
              </div>
              <TodoAudit graph={props.graph} />
            </section>
          </Show>
          <Show when={!props.issue}>
            <div class="flex flex-wrap items-center gap-2">
              <select
                aria-label={t(msg("Project"))}
                class={selector}
                value={project()}
                onChange={(e) => {
                  setProject(e.currentTarget.value)
                  setNewKey("")
                  setParent("")
                }}
                disabled={adds.saving()}
              >
                <option value="">
                  <T>All projects</T>
                </option>
                <For each={projects()}>
                  {(k) => <option value={k}>{k}</option>}
                </For>
                <Show when={editable()}>
                  <option value="+">
                    <T>New project…</T>
                  </option>
                </Show>
              </select>
              <Show when={project() === "+"}>
                <Input
                  class="w-36 uppercase placeholder:normal-case"
                  aria-label={t(msg("Project key"))}
                  placeholder={t(msg("e.g. ENG"))}
                  value={newKey()}
                  onInput={(e) => {
                    const value = e.currentTarget.value
                    const next = value.trim().toUpperCase()
                    const epic = selectedEpic()
                    if (epic && !(epic.projectKey || "LIFE").startsWith(next))
                      setParent("")
                    setNewKey(value)
                  }}
                  onBlur={() => {
                    if (selectedEpic() && !parentItem()) setParent("")
                  }}
                  maxlength={10}
                  disabled={adds.saving()}
                />
                <p class="text-xs text-muted-foreground">
                  <T>
                    Use 2–10 letters or digits, starting with a letter. Add the
                    first to-do to create the project.
                  </T>
                </p>
              </Show>
              <Input
                // Takes its own row where the hint wouldn't fit beside the menu.
                class="min-w-36 flex-[1_1_16rem]"
                type="search"
                aria-label={t(msg("Search to-dos"))}
                placeholder={
                  roomy()
                    ? t(msg("Search to-dos, people or sources"))
                    : t(msg("Search to-dos"))
                }
                value={filter()}
                onInput={(e) => {
                  setFilter(e.currentTarget.value)
                  // Folding it hides one search's matches, not the next one's.
                  if (wontDoToggled() === false) setWontDoToggled(undefined)
                }}
              />
            </div>
            {/* Stays mounted so a changed count is announced. */}
            <p class="sr-only" role="status" data-testid="todos-result-count">
              <Show when={filtering() && todos.isSuccess && !todos.isError}>
                <Plural n={total()} one="1 result" other="{n} results" />
              </Show>
            </p>
            <Show when={!props.writable}>
              <Badge variant="outline">
                <T>Read only</T>
              </Badge>
            </Show>
            <Show when={canAdd()}>
              <Show when={pull()}>
                <div class="flex items-center gap-2 text-sm">
                  <a
                    class="truncate rounded-md bg-muted px-3 py-2 hover:bg-accent"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={pull()}
                  >
                    {pull()}
                  </a>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setPull(undefined)}
                  >
                    <T>Remove</T>
                  </Button>
                </div>
              </Show>
              <form class="flex flex-wrap items-center gap-2" onSubmit={add}>
                <select
                  // A set width: its options change as epics come and go, and
                  // the field being typed in must not move with them.
                  class={cn(selector, "w-56 truncate")}
                  value={parent()}
                  aria-label={t(msg("Parent epic"))}
                  onChange={(e) => setParent(e.currentTarget.value)}
                  disabled={adds.saving()}
                >
                  <option value="">
                    <T>No parent epic</T>
                  </option>
                  <For each={parents()} keyed={(i) => i.id}>
                    {(i) => (
                      <option value={i().id}>
                        {i().key || "—"} · {i().title}
                      </option>
                    )}
                  </For>
                </select>
                <div class="flex min-w-0 flex-[1_1_18rem] items-center gap-2">
                  <label class="sr-only" for="todo-new">
                    <T>New to-do</T>
                  </label>
                  <Input
                    id="todo-new"
                    ref={(el: HTMLInputElement) => {
                      newTodo = el
                    }}
                    class="min-w-36 flex-1"
                    placeholder={t(msg("Add a to-do"))}
                    value={draft()}
                    onPaste={notePaste}
                    onKeyDown={preventRepeatedEnter}
                    onInput={(e) => typed(e.currentTarget.value)}
                  />
                  <Button
                    type="submit"
                    // The list as last loaded: a reload must not hold the button back.
                    disabled={!draft().trim() || !latest(addable)}
                  >
                    <Show
                      when={adds.saving() && !draft().trim()}
                      fallback={<T>Add</T>}
                    >
                      <T>Adding…</T>
                    </Show>
                  </Button>
                </div>
              </form>
              <div
                class={
                  pastedLines()
                    ? "flex flex-wrap items-center justify-between gap-3 rounded-xl bg-muted/60 p-4"
                    : "sr-only"
                }
                data-testid="todo-split"
              >
                {/* Stays mounted so the offer is announced. */}
                <p class="min-w-36 flex-1 text-sm" role="status">
                  <Show when={pastedLines()}>
                    {(lines) =>
                      t(
                        msg(
                          "You pasted {{count}} lines. Add each one as its own to-do, or press Add to keep them as one."
                        ),
                        { count: lines().length }
                      )
                    }
                  </Show>
                </p>
                <Show when={pastedLines()}>
                  {(lines) => (
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!addable()}
                      // The board puts the newest first: sent last to first,
                      // they end up in the order of the list.
                      onClick={() => send(lines().toReversed())}
                    >
                      {t(msg("Add {{count}} to-dos"), {
                        count: lines().length,
                      })}
                    </Button>
                  )}
                </Show>
              </div>
              <Show when={adds.failed().length > 0}>
                <section
                  aria-labelledby="todos-not-added"
                  class="space-y-2 rounded-xl bg-muted/60 p-4"
                >
                  <h2 id="todos-not-added" class="text-sm font-medium">
                    <T>Not added</T>
                  </h2>
                  <ul class="space-y-2">
                    <For each={adds.failed()} keyed={(entry) => entry.id}>
                      {(entry) => (
                        <li class="flex flex-wrap items-center gap-2 text-sm">
                          <span
                            id={`todo-not-added-${entry().id}`}
                            class="min-w-36 flex-1 wrap-anywhere"
                          >
                            {entry().todo.title}
                          </span>
                          <div class="flex flex-wrap items-center gap-2">
                            <Button
                              id={`todo-retry-${entry().id}`}
                              variant="outline"
                              size="sm"
                              aria-labelledby={`todo-retry-${entry().id} todo-not-added-${entry().id}`}
                              onClick={() => {
                                newTodo?.focus()
                                adds.retry(entry().id)
                              }}
                            >
                              <T>Try again</T>
                            </Button>
                            <Button
                              ref={removesListItem}
                              variant="ghost"
                              size="sm"
                              aria-label={t(msg("Remove “{{name}}”"), {
                                name: entry().todo.title,
                              })}
                              onClick={() => {
                                newTodo?.focus()
                                adds.discard(entry().id)
                              }}
                            >
                              <T>Remove</T>
                            </Button>
                          </div>
                        </li>
                      )}
                    </For>
                  </ul>
                </section>
              </Show>
            </Show>
            <Show when={offset() > 0 || items().length >= todoPageSize}>
              <div class="flex flex-wrap items-center gap-2 text-sm">
                <Button
                  variant="outline"
                  disabled={!offset() || todos.isPending || adds.saving()}
                  onClick={() => changePage(-todoPageSize)}
                >
                  <T>Previous</T>
                </Button>
                <span>
                  {t(msg("Page {{page}}"), {
                    page: offset() / todoPageSize + 1,
                  })}
                </span>
                <Button
                  variant="outline"
                  disabled={
                    items().length < todoPageSize ||
                    todos.isPending ||
                    adds.saving()
                  }
                  onClick={() => changePage(todoPageSize)}
                >
                  <T>Next</T>
                </Button>
                <span class="text-muted-foreground">
                  <T>Search and projects apply to this page.</T>
                </span>
              </div>
            </Show>
          </Show>
          <Show when={missing() && !gone().length}>
            <p
              class="text-sm text-muted-foreground"
              role="status"
              data-testid="todo-missing"
            >
              <T>
                Couldn't open that to-do. It may have been moved or deleted.
              </T>
            </p>
          </Show>

          <Show when={todos.isError && !missing()}>
            <div class="space-y-2" role="alert">
              <p class="text-sm">
                <T>Couldn't load your to-dos.</T>
              </p>
              <Button variant="outline" onClick={() => void todos.refetch()}>
                <T>Try again</T>
              </Button>
            </div>
          </Show>

          <Show when={todos.isPending && !missing()}>
            <p class="text-sm text-muted-foreground" aria-live="polite">
              <T>Loading…</T>
            </p>
          </Show>

          <Show
            when={
              todos.isSuccess &&
              !props.issue &&
              active() === 0 &&
              !gone().length &&
              // "No matches" would be wrong above a match in Won't do.
              (total() === 0 || !filtering())
            }
          >
            <p class="text-sm text-muted-foreground" data-testid="todos-empty">
              <Show when={filtering()} fallback={<T>Nothing to do yet.</T>}>
                <T>No matches. Clear the search or choose another project.</T>
              </Show>
            </p>
          </Show>

          <Show
            when={
              gone().length > 0 ||
              (props.issue
                ? total() > 0
                : active() > 0 || draftCards().size > 0)
            }
          >
            <div
              class={
                props.issue
                  ? "mx-auto max-w-2xl"
                  : active() || gone().length
                    ? "grid w-full gap-4 md:grid-cols-3"
                    : "hidden"
              }
            >
              <For
                each={
                  props.issue
                    ? [...SECTIONS, WONT_DO].filter(
                        (section) => mounted()[section.status].length
                      )
                    : SECTIONS
                }
              >
                {(section) => (
                  <section
                    aria-labelledby={`todos-${section.status}`}
                    data-testid={`todos-section-${section.status}`}
                    class="min-w-0 rounded-2xl bg-muted/50 p-3"
                  >
                    <h2
                      id={`todos-${section.status}`}
                      class="mb-3 flex items-center gap-2 px-1 text-sm font-semibold"
                    >
                      <span
                        aria-hidden="true"
                        class={[
                          "size-2 rounded-full",
                          section.status === "done"
                            ? "bg-emerald-500"
                            : section.status === "doing"
                              ? "bg-blue-500"
                              : "bg-muted-foreground",
                        ]}
                      />
                      {t(section.label)} ({grouped()[section.status].length})
                    </h2>
                    <ul class="space-y-2">
                      <For
                        each={mounted()[section.status]}
                        keyed={(item) => item.id}
                      >
                        {card}
                      </For>
                    </ul>
                  </section>
                )}
              </For>
            </div>
          </Show>

          <Show when={!props.issue && mounted().dropped.length > 0}>
            <section
              hidden={
                !wontDo().length &&
                !mounted().dropped.some((item) => isGone(item.id))
              }
              aria-labelledby="todos-dropped"
              data-testid="todos-section-dropped"
              class="rounded-2xl bg-muted/50 p-3"
            >
              <h2 id="todos-dropped" class="text-sm font-semibold">
                <button
                  type="button"
                  aria-expanded={wontDoOpen() ? "true" : "false"}
                  class="flex min-h-11 w-full cursor-pointer items-center gap-2 rounded-lg px-1 text-left focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9"
                  onKeyDown={preventRepeatedEnter}
                  onClick={() => setWontDoToggled(!wontDoOpen())}
                >
                  <TodoGlyph
                    name={wontDoOpen() ? "collapse" : "expand"}
                    class="size-4 text-muted-foreground"
                  />
                  {t(WONT_DO.label)} ({wontDo().length})
                </button>
              </h2>
              <Show when={droppedCards().length > 0}>
                <ul
                  hidden={!wontDoOpen()}
                  class="mt-2 grid items-start gap-2 md:grid-cols-3"
                >
                  <For each={droppedCards()} keyed={(item) => item.id}>
                    {card}
                  </For>
                </ul>
              </Show>
            </section>
          </Show>
        </CardContent>
      </Card>
    </div>
  )
}

function LinkChip(props: {
  link: TodoLink
  label: string
  writable: boolean
  removing: boolean
  onRemove: () => void
}) {
  const t = useT()
  return (
    <span class="inline-flex max-w-full items-center gap-1 rounded-md border px-1.5 py-0.5 text-xs @max-[10rem]:gap-0 @max-[10rem]:pl-1 has-[button]:pr-0">
      <TodoGlyph name="link" class="size-4 shrink-0" />
      <Tooltip>
        <TooltipTrigger
          as="a"
          href={safeLinkHref(props.link.url)}
          target="_blank"
          rel="noopener noreferrer"
          class={cn(
            "min-w-0 wrap-anywhere rounded-md px-1 py-2 hover:bg-muted focus-visible:ring-2",
            props.removing && "opacity-50"
          )}
          data-testid="todo-link"
          data-provider={props.link.provider}
        >
          {props.label}
        </TooltipTrigger>
        <TooltipContent class="max-w-80 wrap-anywhere">
          {props.link.url}
        </TooltipContent>
      </Tooltip>
      <Show when={props.writable}>
        <TodoAction
          icon="remove"
          label={t(msg("Remove link {{label}}"), {
            label: props.label,
          })}
          busy={props.removing}
          onClick={props.onRemove}
        />
      </Show>
    </span>
  )
}

const COLUMN_GLYPHS = {
  open: "open",
  doing: "doing",
  done: "done",
  dropped: "remove",
} as const

function ChildLink(props: { item: TodoRef; href: string }) {
  const t = useT()
  const column = () => todoColumn(props.item.status)
  const closed = () => column() === "done" || column() === "dropped"
  const label = () =>
    [...SECTIONS, WONT_DO].find(({ status }) => status === column())!.label
  return (
    <li>
      <a
        class="flex min-h-11 items-center gap-2 rounded-lg px-1 py-1.5 text-sm hover:bg-muted focus-visible:outline-2 focus-visible:outline-ring sm:min-h-9"
        href={props.href}
        data-testid="todo-child"
      >
        <TodoGlyph
          name={COLUMN_GLYPHS[column()]}
          class="size-4 shrink-0 text-muted-foreground"
        />
        <span
          class={[
            "min-w-0 flex-1 wrap-anywhere line-clamp-6",
            { "text-muted-foreground line-through": closed() },
          ]}
        >
          {props.item.title}
        </span>{" "}
        <span class="shrink-0 text-xs text-muted-foreground">
          <span class="font-mono">{props.item.key}</span> · {t(label())}
        </span>
      </a>
    </li>
  )
}

function preventRepeatedEnter(event: KeyboardEvent) {
  if (event.key === "Enter" && event.repeat && !isComposingKey(event))
    event.preventDefault()
}

function TodoCard(props: {
  hidden: boolean
  /** Its details were open when it was last drawn. */
  startExpanded: boolean
  onExpandedChange: (id: string, expanded: boolean) => void
  onDraftChange: (id: string, active: boolean) => void
  alias: string
  item: Todo
  /** Today's day, which decides whether the to-do is late. */
  today: string
  /** The status just pressed, until it is saved. */
  wanted?: TodoStatus
  graph: string
  detail: boolean
  writable: boolean
  childrenCount: number
  /** The to-dos to list under this one, on its own page. */
  under?: readonly TodoRef[]
  parentKey?: string
  openingSource: boolean
  onStatus: (status: TodoStatus) => void
  onDelete: () => void
  onViewSource: () => void
}) {
  const t = useT()
  const activeGraph = useActiveGraphState()
  const addLink = useAddTodoLink()
  const removeLink = useRemoveTodoLink()
  const labels = createMemo(() => linkLabels(props.item.links ?? []))
  const { user } = useAuth()
  const uid = untrack(() => user()?.uid)
  const cardKey = untrack(() => props.item.id)
  // Not a memo: one made while a draft is being shown ahead of a reload reads
  // as undefined at first, which took the page down (DITTO-5374).
  const draft = () => todoDraft(uid, cardKey)
  const editing = () => !!draft().edit
  const url = () => draft().link ?? ""
  const setUrl = (link: string) =>
    updateTodoDraft(uid, cardKey, (kept) => ({ ...kept, link }))
  const hasActivityDraft = () => !!draft().comment || !!draft().comments
  const hasDraft = () =>
    props.writable && (editing() || !!url() || hasActivityDraft())
  // Text left here earlier is in view again (DITTO-5073).
  const [expanded, setExpanded] = createSignal(
    untrack(() => props.detail || props.startExpanded || hasDraft())
  )
  const [linking, setLinking] = createSignal(untrack(() => !!url()))
  createEffect(expanded, (open) => {
    props.onExpandedChange(cardKey, open)
  })
  createEffect(hasDraft, (active) => {
    props.onDraftChange(cardKey, active)
  })
  onCleanup(() => {
    props.onDraftChange(cardKey, false)
    dropUntouchedEdits(uid, cardKey)
  })
  const [linkProblem, setLinkProblem] = createSignal<string>()
  let linkField: HTMLInputElement | undefined
  const holdFocus = useFocusHold()
  let linkAction: HTMLElement | undefined
  const done = () => todoColumn(props.item.status) === "done"
  const doing = () => todoColumn(props.item.status) === "doing"
  const dropped = () => todoColumn(props.item.status) === "dropped"
  // The circle and title show a press at once. The actions below wait for the
  // save, so the pressed one doesn't go away under the pointer.
  const shown = () => props.wanted ?? todoColumn(props.item.status)
  const ticked = () => shown() === "done"
  // Only unfinished to-dos can be late.
  const urgency = () =>
    ticked() || shown() === "dropped"
      ? undefined
      : dueUrgency(props.item.dueAt, props.today)
  const openLinkForm = () => {
    setLinkProblem(undefined)
    setLinking(true)
    // Mount the field now: iOS opens its keyboard only for a focus made
    // during the tap itself.
    flush()
    linkField?.focus()
  }
  const closeLinkForm = () => {
    linkAction?.focus({ preventScroll: true })
    setLinking(false)
  }
  const submitLink = async (event: SubmitEvent) => {
    event.preventDefault()
    const value = typedTodoDraft(uid, cardKey).link?.trim()
    if (!value) return
    const pressed = pressedControl()
    setLinkProblem(undefined)
    const refuse = (problem: string) => {
      setLinkProblem(problem)
      if (pressed && document.activeElement === pressed) linkField?.focus()
      else holdFocus(() => linkField)
    }
    // People leave out "https://". Only web pages can be linked here.
    const href = typedLinkHref(value)
    if (!href || !/^https?:/i.test(href)) {
      refuse(t(msg("This isn't a web address. Try one like example.com/page.")))
      return
    }
    try {
      await addLink.mutate({ id: cardKey, url: href })
      // Anything typed since, after leaving and coming back, stays.
      updateTodoDraft(uid, cardKey, (kept) =>
        kept.link?.trim() === value ? { ...kept, link: undefined } : kept
      )
      setLinking(false)
      holdFocus(() => linkAction)
    } catch (error) {
      // The URL is kept. A refused link is explained on the field; notifyError
      // in the hook reports anything else.
      const problem = todoLinkRefusal(error, t)
      if (problem) {
        refuse(problem)
        return
      }
      holdFocus(() => pressed)
    }
  }
  const unlinks = createPressGuard()
  const unlink = async (linkId: string) => {
    if (!unlinks.take(linkId)) return
    try {
      await removeLink.mutate({ id: props.item.id, linkId })
    } catch {
      return // notifyError in the hook shows the reason.
    } finally {
      unlinks.release(linkId)
    }
    holdFocus(() => linkAction)
  }
  return (
    <li
      hidden={props.hidden}
      id={cardId(props.item.id)}
      class="rounded-xl bg-background p-3 ring-1 ring-border/50 transition-shadow hover:shadow-sm"
      data-testid="todo-row"
    >
      <div class="flex items-start gap-2">
        <button
          type="button"
          role="checkbox"
          disabled={!props.writable}
          aria-checked={ticked() ? "true" : "false"}
          aria-label={
            ticked()
              ? t(msg("Mark {{title}} as not done"), {
                  title: props.item.title,
                })
              : t(msg("Mark {{title}} as done"), { title: props.item.title })
          }
          // On phones the press area is taller than the title's first line, which
          // the circle stays level with.
          class="-mt-2.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-ring sm:mt-0.5 sm:h-6 sm:w-6"
          onKeyDown={preventRepeatedEnter}
          onClick={() => props.onStatus(ticked() ? "open" : "done")}
        >
          <TodoGlyph
            name={ticked() ? "done" : shown() === "doing" ? "doing" : "open"}
            class={
              ticked()
                ? "size-5 text-emerald-600"
                : shown() === "doing"
                  ? "size-5 text-blue-500"
                  : "size-5 text-muted-foreground"
            }
          />
        </button>
        <div class="min-w-0 flex-1">
          <div class="flex min-w-0 items-start gap-1">
            <p
              class={[
                "flex-1 min-w-0 pt-0.5 text-sm font-medium wrap-anywhere",
                {
                  "text-muted-foreground line-through":
                    ticked() || shown() === "dropped",
                  // The whole title is one press away, under Details. A link
                  // reached by keyboard must not be in the hidden part.
                  "line-clamp-6 has-[a:focus-visible]:line-clamp-none":
                    !expanded(),
                },
              ]}
            >
              <LinkedText text={props.item.title} linkClass="text-inherit" />
            </p>
            {/* On the card itself, so a mistaken press is quick to take back. */}
            <Show when={dropped() && props.writable}>
              <div class="-mt-1.5 -mr-1.5">
                <TodoAction
                  icon="back"
                  label={t(msg("Move {{title}} back to To do"), {
                    title: props.item.title,
                  })}
                  hint={t(msg("Move back to To do"))}
                  onClick={() => props.onStatus("open")}
                />
              </div>
            </Show>
            <Show when={!props.detail}>
              <div class="-mt-1.5 -mr-1.5">
                <TodoAction
                  icon={expanded() ? "collapse" : "expand"}
                  expanded={expanded()}
                  label={t(msg("Details for {{title}}"), {
                    title: props.item.title,
                  })}
                  hint={
                    expanded()
                      ? t(msg("Collapse details"))
                      : t(msg("Details and activity"))
                  }
                  onClick={() => setExpanded(!expanded())}
                />
              </div>
            </Show>
          </div>
          <div class="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <Show when={props.childrenCount}>
              <Badge variant="secondary">
                {t(msg("Epic · {{count}}"), { count: props.childrenCount })}
              </Badge>
            </Show>
            <Show when={props.parentKey}>
              {(key) => (
                <a
                  class={cn(
                    badgeVariants({ variant: "outline" }),
                    "py-1 focus-visible:ring-2"
                  )}
                  href={todoRoute(props.graph, key(), activeGraph().alias)}
                  data-testid="todo-parent"
                >
                  {t(msg("Part of {{key}}"), { key: key() })}
                </a>
              )}
            </Show>
            <Show when={props.item.key}>
              <a
                class="inline-flex items-center gap-1 rounded-md bg-muted/70 px-2 py-1 font-mono hover:bg-accent hover:text-foreground focus-visible:ring-2"
                href={todoRoute(
                  props.graph,
                  props.item.key,
                  activeGraph().alias
                )}
                data-testid="todo-key"
              >
                {props.item.key}
                <TodoGlyph name="external" class="size-3" />
              </a>
            </Show>
            <Show when={(props.item.priority ?? 3) !== 3}>
              <span
                class="inline-flex items-center gap-0.5"
                data-testid="todo-priority"
              >
                <TodoGlyph
                  class={
                    props.item.priority < 3
                      ? "size-4 text-destructive"
                      : "size-4"
                  }
                  name={
                    props.item.priority === 1
                      ? "highest"
                      : props.item.priority === 2
                        ? "high"
                        : props.item.priority === 4
                          ? "low"
                          : "lowest"
                  }
                />
                {t(PRIORITY_LABELS[props.item.priority] ?? msg("Medium"))}
              </span>
            </Show>
            <Show when={dueLabel(props.item.dueAt)}>
              <Badge
                variant={
                  urgency() === "overdue"
                    ? "destructive"
                    : urgency() === "today"
                      ? "warning"
                      : "outline"
                }
                class="max-w-full shrink justify-start whitespace-normal"
                data-testid="todo-due"
              >
                {urgency() === "today"
                  ? t(msg("Due today"))
                  : t(
                      urgency() === "overdue"
                        ? msg("Overdue · {{date}}")
                        : msg("Due {{date}}"),
                      { date: dueLabel(props.item.dueAt) }
                    )}
              </Badge>
            </Show>
            <Show when={expanded() && props.item.origin === "extracted"}>
              <Badge variant="secondary">
                <T>Found by Ditto</T>
              </Badge>
            </Show>
          </div>
          <Show when={expanded()}>
            <Show when={props.item.source}>
              {(source) => (
                <SourceBadge source={source()} detail={props.detail} />
              )}
            </Show>
            <Show when={(props.item.links ?? []).length > 0}>
              {/* On a narrow card, links also use the space under the status
                circle and sit closer together, so a site name fits on one
                line. */}
              <div class="@container">
                <div class="mt-1 flex flex-wrap gap-1 @max-[10rem]:-ml-8">
                  <For each={props.item.links ?? []} keyed={(link) => link.id}>
                    {(link) => (
                      <LinkChip
                        link={link()}
                        label={labels().get(link().id) ?? link().url}
                        writable={props.writable}
                        removing={unlinks.held(link().id)}
                        onRemove={() => void unlink(link().id)}
                      />
                    )}
                  </For>
                </div>
              </div>
            </Show>
            <Show
              when={props.item.origin === "extracted" && props.item.sourceText}
            >
              {/* Provenance the way About you shows it: what you said, then a
                way to open the memory it came from. */}
              <p class="mt-1 text-xs text-muted-foreground">
                <q class="italic" data-testid="todo-source">
                  {props.item.sourceText}
                </q>
                <Show when={props.item.sourcePairId}>
                  <TodoAction
                    icon="spark"
                    label={t(msg("See the memory"))}
                    disabled={props.openingSource}
                    onClick={props.onViewSource}
                  />
                </Show>
              </p>
            </Show>
            <Show when={props.item.notes}>
              <div class="mt-1 whitespace-pre-wrap wrap-anywhere text-xs text-muted-foreground">
                <Show
                  when={/^https:\/\/github\.com\/[a-zA-Z0-9-]+\/[a-zA-Z0-9_.-]+\/pull\/[1-9]\d*$/.test(
                    props.item.notes
                  )}
                  fallback={
                    <SourceBody
                      text={props.item.notes}
                      source={props.item.source}
                    />
                  }
                >
                  <a
                    class="inline-flex max-w-full rounded-lg bg-muted px-2 py-1 hover:bg-accent"
                    href={props.item.notes}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    {props.item.notes}
                  </a>
                </Show>
              </div>
            </Show>
          </Show>
        </div>
      </div>
      <Show when={props.under?.length}>
        <section
          class="mt-3 border-t pt-2"
          aria-labelledby={`todo-under-${props.item.id}`}
        >
          <h3
            id={`todo-under-${props.item.id}`}
            class="px-1 text-xs font-medium text-muted-foreground"
          >
            <T>To-dos under this one</T>
          </h3>
          <ul class="mt-1">
            <For each={props.under ?? []} keyed={(child) => child.id}>
              {(child) => (
                <ChildLink
                  item={child()}
                  href={todoRoute(
                    props.graph,
                    child().key,
                    activeGraph().alias
                  )}
                />
              )}
            </For>
          </ul>
        </section>
      </Show>
      {/* Keep the draft, conflict baseline and in-flight save together across
          collapse. Activity and its history query remain expansion-only. */}
      <Show when={expanded() || editing()}>
        <Show when={props.writable}>
          <div
            hidden={!expanded()}
            class={
              expanded()
                ? "mt-3 flex flex-wrap items-center gap-1 border-t pt-2"
                : "hidden"
            }
          >
            <IssueEditor item={props.item} />
            <TodoAction
              ref={(el) => {
                linkAction = el
                // Or a double-click opens the field and closes it again.
                movesWhatIsUnderPointer(el)
              }}
              icon="link"
              label={t(msg("Add link to {{title}}"), {
                title: props.item.title,
              })}
              hint={t(msg("Add link"))}
              expanded={linking()}
              onClick={() => (linking() ? closeLinkForm() : openLinkForm())}
            />
            <Show when={linking()}>
              <form
                class="order-last mt-2 flex w-full flex-wrap gap-2"
                // submitLink says what is wrong; the browser's own bubble doesn't.
                novalidate
                onSubmit={submitLink}
                onKeyDown={(event) => {
                  if (event.key !== "Escape" || isComposingKey(event)) return
                  event.preventDefault()
                  event.stopPropagation()
                  if (!addLink.isPending) closeLinkForm()
                }}
              >
                <label class="sr-only" for={`todo-link-${props.item.id}`}>
                  <T>Link URL</T>
                </label>
                <Input
                  ref={(el) => {
                    linkField = el
                  }}
                  id={`todo-link-${props.item.id}`}
                  // Below 12rem the button wraps, leaving the field a full row.
                  class="h-8 min-w-0 flex-[1_1_12rem] text-xs"
                  type="url"
                  placeholder="https://"
                  aria-invalid={linkProblem() ? "true" : undefined}
                  aria-describedby={`todo-link-hint-${props.item.id} todo-link-problem-${props.item.id}`}
                  value={url()}
                  readonly={addLink.isPending}
                  onInput={(e) => {
                    setUrl(e.currentTarget.value)
                    setLinkProblem(undefined)
                  }}
                />
                <Button
                  type="submit"
                  size="sm"
                  disabled={!url().trim() || addLink.isPending}
                >
                  <T>Link</T>
                </Button>
                {/* Not a placeholder: cards are too narrow to show it whole. */}
                <p
                  id={`todo-link-hint-${props.item.id}`}
                  class="w-full text-xs text-muted-foreground"
                >
                  <T>Paste an issue, PR or to-do link</T>
                </p>
                <p
                  id={`todo-link-problem-${props.item.id}`}
                  role="alert"
                  class="w-full text-xs text-destructive wrap-anywhere"
                >
                  {linkProblem()}
                </p>
              </form>
            </Show>
            <Show when={!done() && !dropped()}>
              <TodoAction
                icon={doing() ? "back" : "start"}
                label={
                  doing()
                    ? t(msg("Move {{title}} back to To do"), {
                        title: props.item.title,
                      })
                    : t(msg("Start {{title}}"), { title: props.item.title })
                }
                hint={
                  doing() ? t(msg("Move back to To do")) : t(msg("Start work"))
                }
                onClick={() => props.onStatus(doing() ? "open" : "doing")}
              />
              <TodoAction
                icon="remove"
                label={t(msg("Mark {{title}} won't do"), {
                  title: props.item.title,
                })}
                hint={t(msg("Won’t do"))}
                onClick={() => props.onStatus("dropped")}
              />
            </Show>
            <div class="ml-auto">
              <TodoAction
                icon="trash"
                label={t(msg("Delete {{title}}"), { title: props.item.title })}
                hint={t(msg("Delete to-do"))}
                onClick={props.onDelete}
              />
            </div>
          </div>
        </Show>
      </Show>
      <Show when={expanded()}>
        {/* Finished work has nothing left to ship. Reopening brings this back. */}
        <Show when={props.writable && props.item.key && !done() && !dropped()}>
          <CodeHandoff
            graph={props.graph}
            alias={props.alias}
            issue={props.item.key}
          />
        </Show>
      </Show>
      {/* Keep unsent comments and in-flight saves, but release idle history. */}
      <Show when={expanded() || (props.writable && hasActivityDraft())}>
        <Activity
          hidden={!expanded()}
          graph={props.graph}
          id={props.item.id}
          writable={props.writable}
        />
      </Show>
    </li>
  )
}

function Activity(props: {
  graph: string
  id: string
  writable: boolean
  hidden: boolean
}) {
  const history = useTodoHistory(props.id)
  const { user } = useAuth()
  const expectedUserID = user()?.uid
  const comment = useCommentTodo()
  const todoId = untrack(() => props.id)
  const recheck = useRecheckTodos()
  // The to-do was deleted somewhere else, and the board doesn't know yet.
  createEffect(
    () => history.isError && hasErrorStatus(history.error, 404),
    (deleted) => {
      if (deleted) void recheck()
    }
  )
  const draft = () => todoDraft(expectedUserID, todoId).comment ?? ""
  const setDraft = (text: string) =>
    updateTodoDraft(expectedUserID, todoId, (kept) => ({
      ...kept,
      comment: text,
    }))

  const remove = useDeleteTodoComment()
  const { showConfirmationDialog } = useConfirmationDialog()
  const holdFocus = useFocusHold()
  let commentField: HTMLTextAreaElement | undefined
  let list: HTMLOListElement | undefined
  const t = useT()
  // Newest first. A comment keeps its row across refetches, so an edit being
  // typed isn't lost to one.
  const entries = createMemo(() =>
    (queryData(history)?.events ?? [])
      .map((event, index) => ({ key: event.commentId ?? `${index}`, event }))
      .reverse()
  )
  const confirmDelete = (commentId: string) =>
    showConfirmationDialog({
      title: t(msg("Delete this comment?")),
      content: t(
        msg(
          "It will be permanently deleted for everyone who can see this to-do. This can't be undone."
        )
      ),
      confirmLabel: t(msg("Delete")),
      variant: "destructive",
      onConfirm: async () => {
        if (!expectedUserID || user()?.uid !== expectedUserID) return
        try {
          await remove.mutate({ id: props.id, commentId, expectedUserID })
        } catch {
          // The mutation reports the error; the comment is kept.
          return
        }
        updateCommentEdit(expectedUserID, todoId, commentId, () => undefined)
        toast.success(t(msg("Comment deleted")))
        // Applies once the dialog has closed.
        holdFocus(() => list)
      },
    })
  const post = async (e: SubmitEvent) => {
    e.preventDefault()
    if (
      !expectedUserID ||
      user()?.uid !== expectedUserID ||
      !props.writable ||
      comment.isPending
    )
      return
    const body = typedTodoDraft(expectedUserID, todoId).comment
    if (!body?.trim()) return
    // The Comment button is disabled while this runs.
    commentField?.focus()
    try {
      await comment.mutate({ id: todoId, body, expectedUserID })
      // Anything typed since, after leaving and coming back, stays.
      updateTodoDraft(expectedUserID, todoId, (kept) =>
        kept.comment === body ? { ...kept, comment: undefined } : kept
      )
    } catch {
      // The mutation reports the error and preserves the draft.
    }
  }
  return (
    <div hidden={props.hidden} class="mt-2 space-y-2 border-t pt-2 text-xs">
      <Show when={history.isError}>
        <Button
          variant="outline"
          size="sm"
          class="h-auto min-h-8 max-w-full whitespace-normal py-1"
          onClick={() => void history.refetch()}
        >
          <T>Retry activity</T>
        </Button>
      </Show>
      <Show when={history.isPending}>
        <T>Loading…</T>
      </Show>
      <Show when={history.isSuccess}>
        <ol
          ref={(el) => {
            list = el
          }}
          tabindex="-1"
          aria-label={t(msg("Activity"))}
          class="-mx-1 max-h-96 space-y-3 overflow-y-auto p-1 focus:outline-hidden"
        >
          <For each={entries()} keyed={(entry) => entry.key}>
            {(entry) => (
              <TodoActivityEntry
                graph={props.graph}
                todoId={props.id}
                event={entry().event}
                writable={props.writable}
                onDelete={confirmDelete}
              />
            )}
          </For>
        </ol>
        <Show when={props.writable}>
          <Show when={props.graph.startsWith("app_")}>
            <ScreenshotUpload graph={props.graph} todoId={props.id} />
          </Show>
          <form class="space-y-1" onSubmit={post}>
            <textarea
              ref={(el) => {
                commentField = el
              }}
              class="w-full rounded-md border p-2 text-sm"
              placeholder={t(msg("Write a comment"))}
              aria-label={t(msg("Comment"))}
              value={draft()}
              onInput={(e) => setDraft(e.currentTarget.value)}
              onKeyDown={submitOnModEnter}
              readonly={comment.isPending}
            />
            <Button
              size="sm"
              type="submit"
              disabled={comment.isPending || !draft().trim()}
            >
              <T>Comment</T>
            </Button>
          </form>
        </Show>
      </Show>
    </div>
  )
}

type TodoEdit = NonNullable<TodoDraft["edit"]>

function IssueEditor(props: { item: Todo }) {
  const t = useT()
  const { user } = useAuth()
  const expectedUserID = user()?.uid
  const update = useUpdateTodo()
  const todoId = untrack(() => props.item.id)
  const edit = () => todoDraft(expectedUserID, todoId).edit
  const setEdit = (change: (edit: TodoEdit) => TodoEdit | undefined) =>
    updateTodoDraft(expectedUserID, todoId, (kept) =>
      kept.edit ? { ...kept, edit: change(kept.edit) } : kept
    )
  // The to-do as last loaded. A plain read would make Save wait for a reload
  // (DITTO-5374).
  const item = () => latest(() => props.item)
  const base = () => edit()?.base ?? item()
  const title = () => edit()?.title ?? ""
  const notes = () => edit()?.notes ?? ""
  // The date as a calendar day, so an untouched one keeps its exact time.
  const itemDue = () => dueDay(item().dueAt)
  const baseDue = () => edit()?.base.due ?? itemDue()
  const due = () => edit()?.due ?? baseDue()
  let dueField: HTMLInputElement | undefined
  const holdFocus = useFocusHold()
  let editAction: HTMLElement | undefined
  let titleField: HTMLTextAreaElement | undefined
  // Only for browsers without CSS `field-sizing`; the class covers the rest.
  useAutoResizeTextarea(() => titleField ?? null, {
    value: title,
    maxHeight: Infinity,
    debounceMs: 0,
    onResize: (field) => {
      // The measured height leaves out the border.
      const border = field.offsetHeight - field.clientHeight
      field.style.height = `${field.offsetHeight + border}px`
    },
  })
  // Edit can move focus here before its Enter key is released.
  let openingTitle = false
  const begin = () => {
    openingTitle = true
    // A double-click presses Edit again. Keep what has been typed.
    if (typedTodoDraft(expectedUserID, todoId).edit) {
      titleField?.focus()
      return
    }
    const { title, notes } = props.item
    const due = itemDue()
    updateTodoDraft(expectedUserID, todoId, (kept) => ({
      ...kept,
      edit: { title, notes, due, base: { title, notes, due } },
    }))
    // Edit stays on the page, so focus isn't dropped: move it.
    flush()
    titleField?.focus()
  }
  const close = () => {
    // Edit stays on the page, so focus isn't dropped: move it. A double-click
    // would end a hold before it has moved focus.
    editAction?.focus({ preventScroll: true })
    setEdit(() => undefined)
  }
  // While saving, the refreshed issue is this edit, not someone else's.
  const conflict = () =>
    !update.isPending &&
    (base().title !== item().title ||
      base().notes !== item().notes ||
      baseDue() !== itemDue())
  const sendable = (edit: TodoEdit | undefined) =>
    !!edit?.title.trim() &&
    (edit.title !== edit.base.title ||
      edit.notes !== edit.base.notes ||
      (edit.due ?? baseDue()) !== baseDue())
  const save = async (event: SubmitEvent) => {
    event.preventDefault()
    if (
      !expectedUserID ||
      user()?.uid !== expectedUserID ||
      conflict() ||
      update.isPending
    )
      return
    const typed = typedTodoDraft(expectedUserID, todoId).edit
    if (!typed || !sendable(typed)) return
    const { base } = typed
    const pressed = pressedControl()
    const saved = {
      title: typed.title,
      notes: typed.notes,
      due: typed.due ?? baseDue(),
    }
    try {
      await update.mutate({
        id: todoId,
        expectedUserID,
        patch: {
          ...(saved.title !== base.title ? { title: saved.title } : {}),
          ...(saved.notes !== base.notes ? { notes: saved.notes } : {}),
          ...(saved.due !== baseDue() ? { dueAt: dueAtForDay(saved.due) } : {}),
        },
      })
      // Anything typed since, after leaving and coming back, stays open.
      setEdit((kept) =>
        kept.title === saved.title &&
        kept.notes === saved.notes &&
        (kept.due ?? saved.due) === saved.due
          ? undefined
          : { ...kept, base: saved }
      )
      holdFocus(() => editAction)
    } catch {
      // The mutation reports the error. Keep both fields for retry.
      holdFocus(() => pressed)
    }
  }
  return (
    <>
      {/* Stays in place while editing, so the other actions don't move under
          the pointer. */}
      <TodoAction
        icon="pencil"
        label={t(msg("Edit {{name}}"), { name: props.item.title })}
        hint={t(msg("Edit details"))}
        expanded={!!edit()}
        ref={(el) => {
          editAction = el
          // The page scrolls to show the title.
          movesWhatIsUnderPointer(el)
        }}
        onClick={begin}
      />
      <Show when={edit()}>
        {/* The focus ring reaches 5px past a field. The space under each label
            keeps the ring off the words (DITTO-5303). */}
        <form class="order-last mt-2 w-full space-y-3 text-sm" onSubmit={save}>
          <label class="block">
            <T>To-do title</T>
            <textarea
              ref={(el) => {
                titleField = el
              }}
              // Grows with the title, so its first line is never cut off.
              class="mt-2 block field-sizing-content max-h-[50vh] min-h-[3.625rem] w-full rounded-md border p-2 wrap-anywhere"
              rows={2}
              value={title()}
              readonly={update.isPending}
              onInput={(e) => {
                const title = e.currentTarget.value
                setEdit((kept) => ({ ...kept, title }))
              }}
              onKeyDown={(event) => {
                if (!event.repeat) openingTitle = false
                else if (openingTitle) preventRepeatedEnter(event)
              }}
              onBlur={() => {
                openingTitle = false
              }}
            />
          </label>
          <label class="block">
            <T>Description</T>
            <textarea
              class="mt-2 block w-full rounded-md border p-2"
              rows={6}
              value={notes()}
              readonly={update.isPending}
              onInput={(e) => {
                const notes = e.currentTarget.value
                setEdit((kept) => ({ ...kept, notes }))
              }}
            />
          </label>
          <div>
            <label class="block" for={`todo-due-${todoId}`}>
              <T>Due date</T>
            </label>
            <div class="mt-2 flex flex-wrap items-center gap-2">
              <Input
                ref={(el) => {
                  dueField = el
                }}
                id={`todo-due-${todoId}`}
                type="date"
                class="max-w-44 px-2"
                // Catches a year typed as two digits.
                min="1970-01-01"
                max="9999-12-31"
                value={due()}
                readonly={update.isPending}
                onInput={(e) => {
                  // A half-typed date reads as "". It isn't a removed date.
                  if (e.currentTarget.validity.badInput) return
                  const due = e.currentTarget.value
                  setEdit((kept) => ({ ...kept, due }))
                }}
              />
              <Show when={due()}>
                <Button
                  size="sm"
                  type="button"
                  variant="ghost"
                  // Text only, so it lines up with the field above it.
                  class="px-0"
                  disabled={update.isPending}
                  onClick={() => {
                    setEdit((kept) => ({ ...kept, due: "" }))
                    // This button goes away with the date.
                    dueField?.focus()
                  }}
                >
                  <T>Remove due date</T>
                </Button>
              </Show>
            </div>
          </div>
          <Show when={conflict()}>
            <p role="alert">
              <T>This to-do changed. Copy your edits before reopening it.</T>
            </p>
          </Show>
          <div class="flex flex-wrap gap-2">
            <Button
              size="sm"
              type="submit"
              class="h-auto min-h-8 max-w-full whitespace-normal py-1"
              disabled={conflict() || !sendable(edit()) || update.isPending}
            >
              <T>Save changes</T>
            </Button>
            <Button
              size="sm"
              type="button"
              variant="secondary"
              disabled={update.isPending}
              // What was below the form moves up.
              ref={movesWhatIsUnderPointer}
              onClick={close}
            >
              <T>Cancel</T>
            </Button>
          </div>
        </form>
      </Show>
    </>
  )
}
