import { Key } from "@solid-primitives/keyed"
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  on,
  onCleanup,
  Show,
} from "solid-js"
import type { Session } from "@/api/sessions"
import { CHAT_SECTION_NAME_MAX } from "@/api/chatSections"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import { useChatSections } from "@/hooks/useChatSections"
import { useAuth } from "@/hooks/useAuth"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useThreads, useThreadSearch } from "@/hooks/useThreads"
import { msg, T, useT } from "@/i18n"
import { isDittoCodeSession } from "./dittoCodeFilter"
import { V2Icon } from "./V2Brand"
import "./V2ChatSectionOrganizer.css"

export type ChatSectionOrganizerTarget =
  | { kind: "move"; session: Session }
  | { kind: "add"; sectionId: string }

/** A deliberate filing choice. It never changes a chat's Space or audience. */
export default function V2ChatSectionOrganizer(props: {
  target: ChatSectionOrganizerTarget
  onClose: () => void
}) {
  const t = useT()
  const { user } = useAuth()
  const graph = useActiveGraphKgID()
  const scope = createMemo(() => JSON.stringify([user()?.uid, graph()]))
  let alive = true
  let operation = 0
  onCleanup(() => {
    alive = false
    operation++
  })
  createEffect(
    on(
      scope,
      () => {
        operation++
        props.onClose()
      },
      { defer: true }
    )
  )
  const sections = useChatSections()
  const threads = useThreads()
  const [search, setSearch] = createSignal("")
  const [destinationSearch, setDestinationSearch] = createSignal("")
  const [name, setName] = createSignal("")
  const [creating, setCreating] = createSignal(false)
  const initial = props.target
  const [destination, setDestination] = createSignal(
    initial.kind === "move"
      ? (sections.sectionOf(initial.session.id)?.id ?? "")
      : initial.sectionId
  )
  const [selected, setSelected] = createSignal<ReadonlySet<string>>(new Set())
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal("")
  const [notice, setNotice] = createSignal("")
  const adding = () => props.target.kind === "add"
  const section = () =>
    sections.sections().find((item) => item.id === destination())
  const currentSection = () =>
    props.target.kind === "move"
      ? sections.sectionOf(props.target.session.id)
      : undefined
  const filteredSections = createMemo(() => {
    const query = destinationSearch().trim().toLocaleLowerCase()
    return sections
      .sections()
      .filter((item) => item.name.toLocaleLowerCase().includes(query))
  })
  const destinationFilteredOut = () =>
    !creating() &&
    !!section() &&
    !filteredSections().some((item) => item.id === destination())
  const canMove = () =>
    sections.available() &&
    (adding()
      ? !!section() && !!selected().size
      : creating()
        ? !!name().trim()
        : (!destination() || !!section()) &&
          !destinationFilteredOut() &&
          destination() !== (currentSection()?.id ?? ""))
  const lane = useThreadSearch(search, { includeEmpty: true, enabled: adding })
  const results = createMemo(() =>
    lane
      .sessions()
      .filter((row) => row.status === "active" && !isDittoCodeSession(row))
  )
  const toggle = (session: Session) => {
    threads.registerThreadMetadata(session)
    setSelected((current) => {
      const next = new Set(current)
      if (next.has(session.id)) next.delete(session.id)
      else next.add(session.id)
      return next
    })
  }
  const move = async () => {
    if (busy() || !canMove()) return
    const identity = scope()
    const token = ++operation
    const current = () => alive && operation === token && scope() === identity
    setBusy(true)
    setError("")
    let id = destination()
    try {
      if (creating()) {
        const created = await sections.create(name())
        if (!current()) return
        if (!created) {
          setError(t(msg("Couldn’t create this section. Try again.")))
          return
        }
        id = created.id
        setDestination(id)
        setCreating(false)
        setDestinationSearch("")
      }
      const target = props.target
      const ids = target.kind === "move" ? [target.session.id] : [...selected()]
      if (!ids.length) return
      for (const threadId of ids) {
        if (!current()) return
        const success = id
          ? await sections.file(id, threadId)
          : await sections.unfile(threadId)
        if (!current()) return
        if (success === false) {
          setError(
            t(
              msg(
                "Some chats couldn’t be moved. Review the selection and try again."
              )
            )
          )
          return
        }
        if (target.kind === "add")
          setSelected(
            (current) => new Set([...current].filter((key) => key !== threadId))
          )
      }
      if (target.kind === "move") props.onClose()
      else
        setNotice(
          t(msg("Chats added to {{name}}."), { name: section()?.name ?? "" })
        )
    } finally {
      if (current()) setBusy(false)
    }
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy() && props.onClose()}>
      <DialogContent
        class="v2-section-organizer v2-portal-scope"
        onCloseAutoFocus={(event) => event.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>
            {adding()
              ? t(msg("Add chats to {{name}}"), { name: section()?.name ?? "" })
              : t(msg("Move chat to section"))}
          </DialogTitle>
          <DialogDescription>
            <T>
              Sections organize your sidebar. Moving a chat keeps its Space and
              audience unchanged.
            </T>
          </DialogDescription>
        </DialogHeader>
        <Show
          when={!adding()}
          fallback={
            <>
              <label class="v2-section-search-label">
                <T>Find chats in this Space</T>
                <input
                  type="search"
                  disabled={busy()}
                  value={search()}
                  onInput={(event) => setSearch(event.currentTarget.value)}
                  placeholder={t(msg("Search all chats"))}
                />
              </label>
              <div class="v2-section-organizer-results">
                <Key each={results()} by="id">
                  {(session) => {
                    const existing = () => sections.sectionOf(session().id)
                    const alreadyHere = () => existing()?.id === destination()
                    return (
                      <button
                        type="button"
                        class="v2-section-choice"
                        role="checkbox"
                        aria-checked={
                          alreadyHere() || selected().has(session().id)
                        }
                        disabled={busy() || alreadyHere()}
                        onClick={() => toggle(session())}
                      >
                        <V2Icon
                          name={
                            alreadyHere() || selected().has(session().id)
                              ? "check"
                              : "chat"
                          }
                          size={17}
                        />
                        <span>
                          <strong>
                            {session().title || t(msg("Untitled chat"))}
                          </strong>
                          <small>
                            {alreadyHere()
                              ? t(msg("Already in this section"))
                              : existing()
                                ? t(msg("Move from {{name}}"), {
                                    name: existing()!.name,
                                  })
                                : session().metadata?.provider ||
                                  t(msg("Not in a section"))}
                          </small>
                        </span>
                      </button>
                    )
                  }}
                </Key>
                <Show when={lane.isPending()}>
                  <p role="status">
                    <T>Loading chats…</T>
                  </p>
                </Show>
                <Show when={lane.isError()}>
                  <button type="button" onClick={() => void lane.refetch()}>
                    <T>Couldn’t load chats. Try again</T>
                  </button>
                </Show>
                <Show
                  when={
                    !lane.isPending() && !lane.isError() && !results().length
                  }
                >
                  <p role="status">
                    <T>No chats match this search.</T>
                  </p>
                </Show>
                <InfiniteListSentinel
                  hasMore={lane.hasNextPage}
                  isFetching={lane.isFetching}
                  isError={lane.isError}
                  fetchNext={() => void lane.fetchNextPage()}
                  label="chats"
                />
              </div>
            </>
          }
        >
          <p class="v2-section-chat-title">
            {props.target.kind === "move" ? props.target.session.title : ""}
          </p>
          <p class="v2-section-current">
            <T>Current section:</T> {currentSection()?.name ?? t(msg("None"))}
          </p>
          <Show when={sections.sections().length > 5 || destinationSearch()}>
            <div class="v2-section-destination-search">
              <label class="v2-section-search-label">
                <T>Find a section</T>
                <input
                  type="search"
                  disabled={busy()}
                  value={destinationSearch()}
                  onInput={(event) =>
                    setDestinationSearch(event.currentTarget.value)
                  }
                  placeholder={t(msg("Search sections"))}
                  maxLength={128}
                  autocomplete="off"
                />
              </label>
              <Show when={destinationSearch()}>
                <Button
                  variant="ghost"
                  disabled={busy()}
                  onClick={() => setDestinationSearch("")}
                >
                  <T>Clear search</T>
                </Button>
              </Show>
            </div>
          </Show>
          <Show when={destinationSearch().trim() && !creating()}>
            <p class="v2-section-current">
              <T>Selected destination:</T>{" "}
              {section()?.name ??
                (destination()
                  ? t(msg("Unavailable section"))
                  : t(msg("No section")))}
            </p>
          </Show>
          <Show when={destinationFilteredOut()}>
            <p role="status">
              <T>
                The selected section is hidden by this search. Clear the search
                to keep it, or choose another section.
              </T>
            </p>
          </Show>
          <div
            class="v2-section-destinations"
            role="radiogroup"
            aria-label={t(msg("Destination section"))}
            onKeyDown={(event) => {
              const direction = ["ArrowRight", "ArrowDown"].includes(event.key)
                ? 1
                : ["ArrowLeft", "ArrowUp"].includes(event.key)
                  ? -1
                  : 0
              if (!direction || busy()) return
              const choices = [
                ...event.currentTarget.querySelectorAll<HTMLButtonElement>(
                  'button[role="radio"]:not(:disabled)'
                ),
              ]
              const index = choices.indexOf(
                document.activeElement as HTMLButtonElement
              )
              if (index < 0 || !choices.length) return
              event.preventDefault()
              const next =
                choices[(index + direction + choices.length) % choices.length]
              next.focus()
              next.click()
            }}
          >
            <button
              type="button"
              class="v2-section-choice"
              role="radio"
              disabled={busy()}
              aria-checked={!creating() && !destination()}
              onClick={() => {
                setCreating(false)
                setDestination("")
              }}
            >
              <V2Icon name="chats" size={17} />
              <span>
                <T>No section</T>
              </span>
            </button>
            <For each={filteredSections()}>
              {(item) => (
                <button
                  type="button"
                  class="v2-section-choice"
                  role="radio"
                  disabled={busy()}
                  aria-checked={!creating() && destination() === item.id}
                  onClick={() => {
                    setCreating(false)
                    setDestination(item.id)
                  }}
                >
                  <V2Icon name="folder" size={17} />
                  <span>{item.name}</span>
                </button>
              )}
            </For>
            <Show
              when={destinationSearch().trim() && !filteredSections().length}
            >
              <p role="status">
                <T>No sections match this search.</T>
              </p>
            </Show>
            <button
              type="button"
              class="v2-section-choice"
              role="radio"
              disabled={busy()}
              aria-checked={creating()}
              onClick={() => setCreating(true)}
            >
              <V2Icon name="plus" size={17} />
              <span>
                <T>New section</T>
              </span>
            </button>
          </div>
          <Show when={creating()}>
            <label class="v2-section-search-label">
              <T>Section name</T>
              <input
                value={name()}
                disabled={busy()}
                maxlength={CHAT_SECTION_NAME_MAX}
                onInput={(event) => setName(event.currentTarget.value)}
                placeholder={t(msg("For example, Operations"))}
              />
            </label>
          </Show>
        </Show>
        <Show when={error()}>
          <p class="v2-section-error" role="alert">
            {error()}
          </p>
        </Show>
        <Show when={notice()}>
          <p role="status">{notice()}</p>
        </Show>
        <footer class="v2-section-organizer-footer">
          <Button variant="outline" disabled={busy()} onClick={props.onClose}>
            {adding() ? t(msg("Done")) : t(msg("Cancel"))}
          </Button>
          <Button disabled={busy() || !canMove()} onClick={() => void move()}>
            {busy()
              ? t(msg("Moving…"))
              : adding()
                ? t(msg("Add selected chats"))
                : t(msg("Move chat"))}
          </Button>
        </footer>
      </DialogContent>
    </Dialog>
  )
}
