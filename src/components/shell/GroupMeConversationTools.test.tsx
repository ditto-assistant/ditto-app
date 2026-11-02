import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { IDBObjectStore as FakeObjectStore, IDBFactory } from "fake-indexeddb"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { useComposerDraft } from "@/hooks/useComposerDraft"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import {
  draftStorageKey,
  readLocalDraft,
  writeLocalDraft,
} from "@/lib/composerDrafts"
import { TranslationProvider } from "solid-translate"
import german from "@/locales/de.json"
import GroupMeConversationTools, {
  type GroupMeToolRequest,
} from "./GroupMeConversationTools"
const mocks = vi.hoisted(() => ({
  user: { uid: "tools-owner" },
  userSource: undefined as (() => { uid: string }) | undefined,
  admissionPause: undefined as (() => Promise<void>) | undefined,
  confirmationPause: undefined as (() => Promise<void>) | undefined,
  version: 1,
  versionSource: undefined as (() => number) | undefined,
  pins: vi.fn(),
  polls: vi.fn(),
  events: vi.fn(),
  albums: vi.fn(),
  poll: vi.fn(),
  event: vi.fn(),
  album: vi.fn(),
  createPoll: vi.fn(),
  vote: vi.fn(),
  createEvent: vi.fn(),
  rsvp: vi.fn(),
  createAlbum: vi.fn(),
  addMedia: vi.fn(),
  pin: vi.fn(),
  error: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => mocks.userSource?.() ?? mocks.user,
    accountScopedStateVersion: () => mocks.versionSource?.() ?? mocks.version,
  }),
}))
vi.mock("@/lib/errors", () => ({
  notifyError: (...args: unknown[]) => mocks.error(...args),
}))
vi.mock("@/hooks/useArtifactViewer", () => ({
  useArtifactViewer: () => ({ viewArtifact: vi.fn() }),
}))
vi.mock("@/hooks/useMemoryViewer", () => ({
  useMemoryViewer: () => ({ viewMemory: vi.fn() }),
}))
vi.mock("@/hooks/useSubjectViewer", () => ({
  useSubjectViewer: () => ({ viewSubjectById: vi.fn() }),
}))
vi.mock("@/lib/groupMeToolIntents", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/groupMeToolIntents")>()
  return {
    ...actual,
    beginGroupMeToolIntent: async (
      ...args: Parameters<typeof actual.beginGroupMeToolIntent>
    ) => {
      const intent = await actual.beginGroupMeToolIntent(...args)
      await mocks.admissionPause?.()
      return intent
    },
    confirmGroupMeToolIntent: async (
      ...args: Parameters<typeof actual.confirmGroupMeToolIntent>
    ) => {
      const confirmed = await actual.confirmGroupMeToolIntent(...args)
      await mocks.confirmationPause?.()
      return confirmed
    },
  }
})
vi.mock("@/api/groupme", () => ({
  listGroupMePins: (...args: unknown[]) => mocks.pins(...args),
  listGroupMePolls: (...args: unknown[]) => mocks.polls(...args),
  listGroupMeEvents: (...args: unknown[]) => mocks.events(...args),
  listGroupMeAlbums: (...args: unknown[]) => mocks.albums(...args),
  getGroupMePoll: (...args: unknown[]) => mocks.poll(...args),
  getGroupMeEvent: (...args: unknown[]) => mocks.event(...args),
  getGroupMeAlbum: (...args: unknown[]) => mocks.album(...args),
  createGroupMePoll: (...args: unknown[]) => mocks.createPoll(...args),
  voteGroupMePoll: (...args: unknown[]) => mocks.vote(...args),
  createGroupMeEvent: (...args: unknown[]) => mocks.createEvent(...args),
  rsvpGroupMeEvent: (...args: unknown[]) => mocks.rsvp(...args),
  createGroupMeAlbum: (...args: unknown[]) => mocks.createAlbum(...args),
  addGroupMeAlbumMedia: (...args: unknown[]) => mocks.addMedia(...args),
  setGroupMePin: (...args: unknown[]) => mocks.pin(...args),
}))
const poll = {
  id: "poll-one",
  title: "Synthetic lunch",
  options: [
    { id: "a", title: "First choice", voteCount: 1, votedByMe: false },
    { id: "b", title: "Second choice", voteCount: 0, votedByMe: false },
  ],
  multipleChoice: false,
  public: false,
  expiresAt: "",
  closed: false,
  totalVotes: 1,
  canManage: true,
}
const event = {
  id: "event-one",
  title: "Synthetic meeting",
  description: "Bring notes",
  startsAt: "2026-12-01T12:00:00Z",
  endsAt: "",
  location: "Synthetic room",
  timeZone: "UTC",
  isAllDay: false,
  videoCall: false,
  reminders: [],
  goingCount: 1,
  rsvp: null,
}
const album = {
  album: { id: "album-one", title: "Synthetic photos", mediaCount: 0 },
  items: [],
  nextCursor: "",
}
const request = (
  kind: "poll" | "event" | "album" | "pin",
  id: string
): GroupMeToolRequest => ({
  kind,
  id,
  sessionId: "chat-a",
  uid: "tools-owner",
  accountVersion: 1,
})
beforeEach(() => {
  mocks.admissionPause = undefined
  mocks.confirmationPause = undefined
  Object.defineProperty(globalThis, "indexedDB", {
    configurable: true,
    writable: true,
    value: new IDBFactory(),
  })
  mocks.versionSource = undefined
  localStorage.clear()
  mocks.user = { uid: "tools-owner" }
  mocks.userSource = undefined
  mocks.version = 1
  for (const value of Object.values(mocks))
    if (vi.isMockFunction(value)) value.mockReset()
  mocks.pins.mockResolvedValue({ ok: { items: [], nextCursor: "" } })
  mocks.polls.mockResolvedValue({ ok: { items: [poll], nextCursor: "" } })
  mocks.events.mockResolvedValue({ ok: { items: [event], nextCursor: "" } })
  mocks.albums.mockResolvedValue({
    ok: { items: [album.album], nextCursor: "" },
  })
  mocks.poll.mockResolvedValue({ ok: poll })
  mocks.event.mockResolvedValue({ ok: event })
  mocks.album.mockResolvedValue({ ok: album })
  mocks.createPoll.mockResolvedValue({ ok: poll })
  mocks.vote.mockResolvedValue({
    ok: {
      ...poll,
      options: [
        { ...poll.options[0], votedByMe: true, voteCount: 2 },
        poll.options[1],
      ],
      totalVotes: 2,
    },
  })
  mocks.createEvent.mockResolvedValue({ ok: event })
  mocks.rsvp.mockResolvedValue({
    ok: { ...event, rsvp: "going", goingCount: 2 },
  })
  mocks.createAlbum.mockResolvedValue({ ok: album })
  mocks.addMedia.mockResolvedValue({ ok: album })
  mocks.pin.mockResolvedValue({
    ok: { messageId: "message-one", pinned: true },
  })
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})
const mount = (
  props: {
    sessionId?: string
    request?: GroupMeToolRequest
    canWrite?: boolean
  } = {}
) =>
  render(() => (
    <GroupMeConversationTools
      sessionId={props.sessionId ?? "chat-a"}
      canWrite={props.canWrite ?? true}
      request={props.request}
    />
  ))
const click = (name: string) => {
  fireEvent.click(screen.getByRole("button", { name }))
  flush()
}
const input = (name: string, value: string) => {
  fireEvent.input(screen.getByLabelText(name, { exact: true }), {
    target: { value },
  })
  flush()
}
const fillPollOptions = (...values: string[]) => {
  for (const [index, value] of values.entries()) {
    if (!screen.queryByLabelText(`Option ${index + 1}`)) click("Add option")
    input(`Option ${index + 1}`, value)
  }
}
const beginPoll = async () => {
  click("Group details")
  click("Polls")
  await screen.findByText("Synthetic lunch")
  click("Create poll")
}
const submit = (name: string) => {
  fireEvent.submit(screen.getByRole("form", { name }))
  flush()
}

it("loads only the explicitly opened collection and cursor", async () => {
  mocks.polls
    .mockResolvedValueOnce({ ok: { items: [poll], nextCursor: "next/one" } })
    .mockResolvedValueOnce({
      ok: {
        items: [{ ...poll, id: "poll-two", title: "Synthetic dinner" }],
        nextCursor: "",
      },
    })
  mount()
  expect(mocks.pins).not.toHaveBeenCalled()
  expect(mocks.polls).not.toHaveBeenCalled()
  expect(mocks.events).not.toHaveBeenCalled()
  expect(mocks.albums).not.toHaveBeenCalled()
  click("Group details")
  await screen.findByText(
    "Pin a message from its message menu to keep it here."
  )
  expect(mocks.pins).toHaveBeenCalledOnce()
  click("Polls")
  await screen.findByText("Synthetic lunch")
  click("Load more")
  await screen.findByText("Synthetic dinner")
  expect(mocks.polls.mock.calls.map((args) => args[1])).toEqual([
    "",
    "next/one",
  ])
  expect(mocks.events).not.toHaveBeenCalled()
  expect(mocks.albums).not.toHaveBeenCalled()
})
it("keeps unsent poll fields through close and remount, isolated from another conversation", async () => {
  const view = mount()
  await beginPoll()
  input("Title", "Unsent synthetic poll")
  fillPollOptions("A", "B")
  click("Close group details")
  click("Group details")
  expect(screen.getByLabelText("Title")).toHaveValue("Unsent synthetic poll")
  view.unmount()
  const other = mount({ sessionId: "chat-b" })
  await beginPoll()
  expect(screen.getByLabelText("Title")).toHaveValue("")
  other.unmount()
  mount()
  await beginPoll()
  expect(screen.getByLabelText("Title")).toHaveValue("Unsent synthetic poll")
  expect(screen.getByLabelText("Option 1")).toHaveValue("A")
  expect(screen.getByLabelText("Option 2")).toHaveValue("B")
})

it("adds, edits and removes poll options without losing focus or the restored draft", async () => {
  let view = mount()
  await beginPoll()
  input("Title", "A normal poll")
  fillPollOptions("First", "Second")
  expect(screen.queryByRole("button", { name: "Remove option 1" })).toBeNull()
  const first = screen.getByLabelText("Option 1")
  first.focus()
  input("Option 1", "Edited first")
  expect(screen.getByLabelText("Option 1")).toBe(first)
  expect(document.activeElement).toBe(first)
  click("Add option")
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText("Option 3"))
  )
  input("Option 3", "Third")
  view.unmount()
  view = mount()
  await beginPoll()
  expect(screen.getByLabelText("Option 3")).toHaveValue("Third")
  click("Remove option 2")
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByLabelText("Option 2"))
  )
  expect(screen.getByLabelText("Option 1")).toHaveValue("Edited first")
  expect(screen.getByLabelText("Option 2")).toHaveValue("Third")
  expect(screen.queryByLabelText("Options, one per line")).toBeNull()
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  expect(mocks.createPoll.mock.calls[0][1].options).toEqual([
    { title: "Edited first" },
    { title: "Third" },
  ])
  view.unmount()
})

it("keeps poll options within GroupMe's supported count", async () => {
  mount()
  await beginPoll()
  input("Title", "Poll choices")
  fillPollOptions(
    ...Array.from({ length: 10 }, (_, index) => `Choice ${index + 1}`)
  )
  expect(screen.getByRole("button", { name: "Add option" })).toBeDisabled()
  click("Remove option 5")
  expect(screen.getByRole("button", { name: "Add option" })).toBeEnabled()
  expect(screen.getByLabelText("Option 5")).toHaveValue("Choice 6")
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  expect(mocks.createPoll.mock.calls[0][1].options).toHaveLength(9)
})
it("reuses an uncertain creation's action identity after remount and changes it after an edit", async () => {
  mocks.createPoll.mockResolvedValue({
    err: new Error("private provider diagnostic"),
  })
  let view = mount()
  await beginPoll()
  input("Title", "Synthetic question")
  fillPollOptions("A", "B")
  submit("Create poll")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  const first = mocks.createPoll.mock.calls[0][1]
  expect(first).toMatchObject({
    title: "Synthetic question",
    options: [{ title: "A" }, { title: "B" }],
    public: false,
  })
  expect(first.actionId).toEqual(expect.any(String))
  expect(screen.queryByText("private provider diagnostic")).toBeNull()
  view.unmount()
  view = mount()
  await beginPoll()
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledTimes(2))
  expect(mocks.createPoll.mock.calls[1][1].actionId).toBe(first.actionId)
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Create poll" })
    ).not.toBeDisabled()
  )
  input("Title", "Changed synthetic question")
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledTimes(3))
  expect(mocks.createPoll.mock.calls[2][1].actionId).not.toBe(first.actionId)
})
const creationCases = [
  {
    kind: "polls",
    label: "poll",
    item: "Synthetic lunch",
    mock: mocks.createPoll,
    result: poll,
  },
  {
    kind: "events",
    label: "event",
    item: "Synthetic meeting",
    mock: mocks.createEvent,
    result: event,
  },
  {
    kind: "albums",
    label: "album",
    item: "Synthetic photos",
    mock: mocks.createAlbum,
    result: album,
  },
] as const
const beginCreation = async (entry: (typeof creationCases)[number]) => {
  click("Group details")
  click(entry.kind[0].toUpperCase() + entry.kind.slice(1))
  await screen.findByText(entry.item)
  click(`Create ${entry.label}`)
}
const fillCreation = (kind: string) => {
  input("Title", "Uncertain synthetic creation")
  if (kind === "polls") fillPollOptions("A", "B")
  if (kind === "events") input("Starts", "2026-12-01T12:00")
}
const creationAction = (entry: (typeof creationCases)[number], index: number) =>
  entry.kind === "albums"
    ? entry.mock.mock.calls[index][2]
    : entry.mock.mock.calls[index][1].actionId

for (const entry of creationCases) {
  for (const edit of ["no-op", "round-trip"] as const)
    it(`retains uncertain ${entry.label} identity after a ${edit} input, remount, and exact retry`, async () => {
      entry.mock.mockResolvedValue({ err: new Error("uncertain receipt") })
      let view = mount()
      await beginCreation(entry)
      fillCreation(entry.kind)
      submit(`Create ${entry.label}`)
      await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
      const first = creationAction(entry, 0)
      submit(`Create ${entry.label}`)
      await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2))
      expect(creationAction(entry, 1)).toBe(first)
      if (edit === "round-trip") input("Title", "Temporary revision")
      input("Title", "Uncertain synthetic creation")
      view.unmount()
      view = mount()
      await beginCreation(entry)
      expect(screen.getByLabelText("Title")).toHaveValue(
        "Uncertain synthetic creation"
      )
      submit(`Create ${entry.label}`)
      await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(3))
      expect(creationAction(entry, 2)).toBe(first)
      // Change a non-title field where supported, so identity compares the
      // entire canonical request rather than just the resource title.
      if (entry.kind === "polls") fillPollOptions("A", "C")
      else if (entry.kind === "events") input("Starts", "2026-12-02T12:00")
      else input("Title", "Different album")
      submit(`Create ${entry.label}`)
      await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(4))
      expect(creationAction(entry, 3)).not.toBe(first)
    })
  for (const newer of ["identical", "different"] as const)
    it(`preserves a newer ${newer} ${entry.label} form after an older success, retiring only the acknowledged ID`, async () => {
      let finish!: (value: unknown) => void
      entry.mock.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
      const view = mount()
      await beginCreation(entry)
      fillCreation(entry.kind)
      submit(`Create ${entry.label}`)
      await waitFor(() => expect(entry.mock).toHaveBeenCalledOnce())
      const first = creationAction(entry, 0)
      const title =
        newer === "identical"
          ? "Uncertain synthetic creation"
          : "Newer synthetic creation"
      input("Title", title)
      finish({ ok: entry.result })
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: `Create ${entry.label}` })
        ).not.toBeDisabled()
      )
      expect(screen.getByLabelText("Title")).toHaveValue(title)
      view.unmount()
      mount()
      await beginCreation(entry)
      expect(screen.getByLabelText("Title")).toHaveValue(title)
      submit(`Create ${entry.label}`)
      await waitFor(() => expect(entry.mock).toHaveBeenCalledTimes(2))
      expect(creationAction(entry, 1)).not.toBe(first)
    })
}

it("preserves newer edits when an earlier creation succeeds", async () => {
  let finish!: (value: { ok: typeof poll }) => void
  mocks.createPoll.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const view = mount()
  await beginPoll()
  input("Title", "First intent")
  fillPollOptions("A", "B")
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  input("Title", "Newer question")
  finish({ ok: poll })
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Create poll" })
    ).not.toBeDisabled()
  )
  expect(screen.getByLabelText("Title")).toHaveValue("Newer question")
  view.unmount()
  mount()
  await beginPoll()
  expect(screen.getByLabelText("Title")).toHaveValue("Newer question")
})
it("clears a confirmed originating form after navigating to another conversation", async () => {
  let finish!: (value: { ok: typeof poll }) => void
  mocks.createPoll.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const [chat, setChat] = createSignal("chat-a")
  render(() => <GroupMeConversationTools sessionId={chat()} canWrite />)
  await beginPoll()
  input("Title", "Confirmed intent")
  fillPollOptions("A", "B")
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  setChat("chat-b")
  flush()
  finish({ ok: poll })
  await Promise.resolve()
  setChat("chat-a")
  flush()
  await beginPoll()
  await waitFor(() => expect(screen.getByLabelText("Title")).toHaveValue(""))
})
it("accepts a detail receipt after its principal object changes within the same UID and account version", async () => {
  let finish!: (value: { ok: typeof poll }) => void
  mocks.poll.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const principal = mocks.user
  const [currentPrincipal, setPrincipal] = createSignal(principal)
  mocks.userSource = currentPrincipal
  mount({ request: request("poll", "poll-one") })
  await waitFor(() => expect(mocks.poll).toHaveBeenCalledOnce())
  expect(mocks.poll.mock.calls[0][0].user).toBe(principal)
  setPrincipal({ uid: principal.uid })
  flush()
  finish({ ok: poll })
  expect(await screen.findByRole("heading", { name: poll.title })).toBeVisible()
  expect(screen.queryByText("Loading…")).toBeNull()
  expect(mocks.error).not.toHaveBeenCalled()
})

it("retires a tool mutation after its principal object changes within the same UID and account version", async () => {
  let finish!: (value: { ok: typeof poll }) => void
  mocks.createPoll.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const principal = mocks.user
  const [currentPrincipal, setPrincipal] = createSignal(principal)
  mocks.userSource = currentPrincipal
  mount()
  await beginPoll()
  input("Title", "Confirmed synthetic creation")
  fillPollOptions("A", "B")
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  expect(mocks.createPoll.mock.calls[0][0].user).toBe(principal)
  setPrincipal({ uid: principal.uid })
  flush()
  finish({ ok: poll })
  expect(await screen.findByRole("heading", { name: poll.title })).toBeVisible()
  fireEvent.click(screen.getByLabelText(/^First choice/))
  flush()
  expect(screen.getByRole("button", { name: "Vote" })).not.toBeDisabled()
  fireEvent.click(screen.getAllByRole("button", { name: "Polls" })[0])
  flush()
  await screen.findByText(poll.title)
  click("Create poll")
  expect(screen.getByLabelText("Title")).toHaveValue("")
  expect(mocks.error).not.toHaveBeenCalled()
})

it.each(["uid", "account version"])(
  "rejects a late detail when the %s changes independently",
  async (change) => {
    let finish!: (value: { ok: typeof poll }) => void
    mocks.poll.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mount({ request: request("poll", "poll-one") })
    await waitFor(() => expect(mocks.poll).toHaveBeenCalledOnce())
    if (change === "uid") mocks.user = { uid: "another-owner" }
    else mocks.version++
    finish({ ok: poll })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole("heading", { name: poll.title })).toBeNull()
    expect(mocks.error).not.toHaveBeenCalled()
  }
)

it("uses a captured principal and rejects late data or stale pin requests after account/session changes", async () => {
  let finish!: (value: { ok: typeof poll }) => void
  mocks.poll.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const owner = mocks.user
  const [chat, setChat] = createSignal("chat-a")
  render(() => (
    <GroupMeConversationTools
      sessionId={chat()}
      canWrite
      request={request("poll", "poll-one")}
    />
  ))
  await waitFor(() => expect(mocks.poll).toHaveBeenCalledOnce())
  expect(mocks.poll.mock.calls[0][0].user).toBe(owner)
  mocks.user = { uid: "another-owner" }
  mocks.version = 2
  setChat("chat-b")
  flush()
  finish({ ok: poll })
  await Promise.resolve()
  expect(screen.queryByText("Synthetic lunch")).toBeNull()
  cleanup()
  mount({ sessionId: "chat-b", request: request("pin", "message-one") })
  expect(mocks.pin).not.toHaveBeenCalled()
})
it("opens a referenced poll, submits only the selected option, and shows canonical receipt state", async () => {
  mount({ request: request("poll", "poll-one") })
  await screen.findByText("Choose one option.")
  expect(mocks.polls).not.toHaveBeenCalled()
  fireEvent.click(screen.getByLabelText(/^First choice/))
  flush()
  click("Vote")
  await waitFor(() => expect(mocks.vote).toHaveBeenCalledOnce())
  expect(mocks.vote.mock.calls[0]).toEqual([
    { sessionId: "chat-a", user: mocks.user },
    "poll-one",
    ["a"],
    expect.any(String),
  ])
  await screen.findByText("2 votes")
})
it.each(["different polls", "the same poll"])(
  "keeps two views of %s independently selected and submits their visible votes",
  async (scenario) => {
    const secondId = scenario === "different polls" ? "poll-two" : poll.id
    const secondSession = scenario === "different polls" ? "chat-b" : "chat-a"
    mocks.poll.mockImplementation((_scope, id) =>
      Promise.resolve({ ok: { ...poll, id } })
    )
    mocks.vote.mockImplementation((_scope, id, selected) =>
      Promise.resolve({
        ok: {
          ...poll,
          id,
          options: poll.options.map((option) => ({
            ...option,
            votedByMe: selected.includes(option.id),
          })),
        },
      })
    )
    render(() => (
      <>
        <div data-testid="first-poll-view">
          <GroupMeConversationTools
            sessionId="chat-a"
            canWrite
            request={request("poll", poll.id)}
          />
        </div>
        <div data-testid="second-poll-view">
          <GroupMeConversationTools
            sessionId={secondSession}
            canWrite
            request={{
              ...request("poll", secondId),
              sessionId: secondSession,
            }}
          />
        </div>
      </>
    ))
    const first = within(screen.getByTestId("first-poll-view"))
    const second = within(screen.getByTestId("second-poll-view"))
    const firstA = await first.findByRole("radio", { name: /^First choice/ })
    const secondB = await second.findByRole("radio", { name: /^Second choice/ })
    fireEvent.click(firstA)
    flush()
    expect(firstA).toBeChecked()
    fireEvent.click(secondB)
    flush()
    expect(secondB).toBeChecked()
    // Native radio behavior must not uncheck a separate mounted view while
    // leaving that view's component-local vote payload unchanged.
    expect(firstA).toBeChecked()
    expect(
      first.getByRole("radio", { name: /^Second choice/ })
    ).not.toBeChecked()
    expect(
      second.getByRole("radio", { name: /^First choice/ })
    ).not.toBeChecked()
    const firstTrigger = first.getByRole("button", {
      name: "Group details",
    })
    const secondTrigger = second.getByRole("button", {
      name: "Group details",
    })
    expect(firstTrigger.getAttribute("aria-controls")).not.toBe(
      secondTrigger.getAttribute("aria-controls")
    )
    expect(
      document.getElementById(firstTrigger.getAttribute("aria-controls")!)
    ).toBe(first.getByRole("region", { name: "Group details" }))
    expect(
      document.getElementById(secondTrigger.getAttribute("aria-controls")!)
    ).toBe(second.getByRole("region", { name: "Group details" }))
    fireEvent.click(first.getByRole("button", { name: "Vote" }))
    flush()
    await waitFor(() => expect(mocks.vote).toHaveBeenCalledTimes(1))
    fireEvent.click(second.getByRole("button", { name: "Vote" }))
    flush()
    await waitFor(() => expect(mocks.vote).toHaveBeenCalledTimes(2))
    expect(
      mocks.vote.mock.calls.map(([scope, id, options]) => [
        scope.sessionId,
        id,
        options,
      ])
    ).toEqual([
      ["chat-a", poll.id, ["a"]],
      [secondSession, secondId, ["b"]],
    ])
  }
)

it("validates events, sends normalized dates and a supported RSVP", async () => {
  mount()
  click("Group details")
  click("Events")
  await screen.findByText("Synthetic meeting")
  click("Create event")
  input("Title", "Synthetic event title")
  submit("Create event")
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Choose an event start time."
  )
  input("Starts", "2026-12-01T12:00")
  input("Ends (optional)", "2026-12-01T13:00")
  fireEvent.change(screen.getByRole("combobox", { name: "Reminder" }), {
    target: { value: "5" },
  })
  flush()
  fireEvent.change(screen.getByRole("combobox", { name: "Second reminder" }), {
    target: { value: "60" },
  })
  flush()
  submit("Create event")
  await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
  expect(mocks.createEvent.mock.calls[0][1]).toMatchObject({
    title: "Synthetic event title",
    startsAt: expect.stringMatching(/T.*Z$/),
    reminders: [300, 3600],
    videoCall: false,
    isAllDay: false,
  })
  await screen.findByText("Bring notes")
  click("Going")
  await waitFor(() => expect(mocks.rsvp).toHaveBeenCalledOnce())
  expect(mocks.rsvp.mock.calls[0].slice(1)).toEqual([
    "event-one",
    "going",
    expect.any(String),
  ])
  expect(screen.queryByRole("button", { name: "Maybe" })).toBeNull()
})
it("creates an empty album, opens its canonical detail, and keeps uploads explicit", async () => {
  mount()
  click("Group details")
  click("Albums")
  await screen.findByText("Synthetic photos")
  click("Create album")
  input("Title", "Synthetic album title")
  submit("Create album")
  await waitFor(() => expect(mocks.createAlbum).toHaveBeenCalledOnce())
  expect(mocks.createAlbum.mock.calls[0].slice(1)).toEqual([
    "Synthetic album title",
    expect.any(String),
  ])
  await screen.findByText("No photos in this album yet.")
  expect(mocks.addMedia).not.toHaveBeenCalled()
  expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
})
it("pins and unpins via explicit actions without deleting a message", async () => {
  mocks.pins.mockResolvedValue({
    ok: {
      items: [
        {
          id: "row-one",
          messageId: "message-one",
          text: "Synthetic pinned text",
        },
      ],
      nextCursor: "",
    },
  })
  mount({ request: request("pin", "message-one") })
  await screen.findByText("Synthetic pinned text")
  expect(mocks.pin.mock.calls[0].slice(1)).toEqual([
    "message-one",
    true,
    expect.any(String),
  ])
  click("Unpin")
  await waitFor(() => expect(mocks.pin).toHaveBeenCalledTimes(2))
  expect(mocks.pin.mock.calls[1].slice(1)).toEqual([
    "message-one",
    false,
    expect.any(String),
  ])
})
it("preserves a usable catalog during a failed next page", async () => {
  mocks.polls
    .mockResolvedValueOnce({ ok: { items: [poll], nextCursor: "more" } })
    .mockResolvedValueOnce({ err: new Error("private failure") })
  mount()
  click("Group details")
  click("Polls")
  await screen.findByText("Synthetic lunch")
  click("Load more")
  await screen.findByText("Couldn't load these group details.")
  expect(screen.getByText("Synthetic lunch")).toBeVisible()
  expect(screen.queryByText("private failure")).toBeNull()
})

const imageFile = (bytes = [1, 2, 3], name = "synthetic.png") => {
  const file = new File([new Uint8Array(bytes)], name, {
    type: "image/png",
  })
  Object.defineProperty(file, "arrayBuffer", {
    configurable: true,
    value: async () => new Uint8Array(bytes).buffer,
  })
  return file
}
const stagePhoto = (file: File) => {
  fireEvent.change(screen.getByLabelText("Photos to add"), {
    target: { files: [file] },
  })
  flush()
}
it("appends album photo batches and restores every staged reference", async () => {
  const view = mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  const first = imageFile([1], "first.png")
  const second = imageFile([2], "second.png")
  stagePhoto(first)
  stagePhoto(second)
  expect(screen.getByText("first.png, second.png")).toBeVisible()
  mocks.addMedia.mockResolvedValue({ err: new Error("uncertain receipt") })
  click("Add photos")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  expect(mocks.addMedia.mock.calls[0][2]).toEqual([first, second])
  view.unmount()
  mount({ request: request("album", "album-one") })
  expect(
    await screen.findByText(/Attach these photos again/)
  ).toHaveTextContent("first.png, second.png")
  expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
})
it.each(["count", "bytes"])(
  "enforces the combined album photo %s limit without discarding the first batch",
  async (limit) => {
    mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    const first = imageFile([1], "first.png")
    if (limit === "bytes")
      Object.defineProperty(first, "size", { value: 50 * 1024 * 1024 })
    const files =
      limit === "count"
        ? Array.from({ length: 10 }, (_, i) => imageFile([i], `extra-${i}.png`))
        : [imageFile([2], "extra.png")]
    if (limit === "bytes")
      Object.defineProperty(files[0], "size", { value: 50 * 1024 * 1024 })
    stagePhoto(first)
    fireEvent.change(screen.getByLabelText("Photos to add"), {
      target: { files },
    })
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      limit === "count" ? "up to 10 files" : "Files are too large"
    )
    expect(screen.getByText("first.png")).toBeVisible()
    click("Add photos")
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
    expect(mocks.addMedia.mock.calls[0][2]).toEqual([first])
  }
)
it("reads album photo buffers sequentially before dispatching the selected batch", async () => {
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  const first = imageFile([1], "first.png")
  const second = imageFile([2], "second.png")
  let finishFirst!: (value: ArrayBuffer) => void
  let finishSecond!: (value: ArrayBuffer) => void
  const readFirst = vi.fn(
    () =>
      new Promise<ArrayBuffer>((resolve) => {
        finishFirst = resolve
      })
  )
  const readSecond = vi.fn(
    () =>
      new Promise<ArrayBuffer>((resolve) => {
        finishSecond = resolve
      })
  )
  Object.defineProperty(first, "arrayBuffer", { value: readFirst })
  Object.defineProperty(second, "arrayBuffer", { value: readSecond })
  fireEvent.change(screen.getByLabelText("Photos to add"), {
    target: { files: [first, second] },
  })
  flush()
  click("Add photos")
  await waitFor(() => expect(readFirst).toHaveBeenCalledOnce())
  expect(readSecond).not.toHaveBeenCalled()
  expect(mocks.addMedia).not.toHaveBeenCalled()
  finishFirst(new Uint8Array([1]).buffer)
  await waitFor(() => expect(readSecond).toHaveBeenCalledOnce())
  expect(mocks.addMedia).not.toHaveBeenCalled()
  finishSecond(new Uint8Array([2]).buffer)
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
  expect(mocks.addMedia.mock.calls[0][2]).toEqual([first, second])
})
it.each(["too-many", "too-large"])(
  "translates an album's %s file rejection using the active locale",
  async (reason) => {
    const countKey = "You can attach up to {{count}} files per message."
    const sizeKey = "Files are too large to upload."
    const maxKey = "max {{value}}"
    render(() => (
      <TranslationProvider
        locale="de"
        translations={{
          de: {
            [countKey]: german[countKey],
            [sizeKey]: german[sizeKey],
            [maxKey]: german[maxKey],
          },
        }}
      >
        <GroupMeConversationTools
          sessionId="chat-a"
          canWrite
          request={request("album", "album-one")}
        />
      </TranslationProvider>
    ))
    await screen.findByText("No photos in this album yet.")
    const files =
      reason === "too-many"
        ? Array.from({ length: 11 }, (_, i) => imageFile([i], `photo-${i}.png`))
        : [imageFile()]
    if (reason === "too-large")
      Object.defineProperty(files[0], "size", { value: 91 * 1024 * 1024 })
    fireEvent.change(screen.getByLabelText("Photos to add"), {
      target: { files },
    })
    flush()
    expect(screen.getByRole("alert")).toHaveTextContent(
      reason === "too-many"
        ? german[countKey].replace("{{count}}", "10")
        : `${german[sizeKey]} (${german[maxKey].replace("{{value}}", "90 MB")})`
    )
    expect(mocks.addMedia).not.toHaveBeenCalled()
  }
)

it("deduplicates overlapping album source IDs with latest metadata and retains ID-less photos", async () => {
  mocks.album
    .mockResolvedValueOnce({
      ok: {
        ...album,
        items: [
          {
            type: "image",
            sourceId: "photo-one",
            name: "Old caption",
            url: "",
          },
          { type: "image", name: "Unidentified first", url: "" },
        ],
        nextCursor: "next-page",
      },
    })
    .mockResolvedValueOnce({
      ok: {
        ...album,
        items: [
          {
            type: "image",
            sourceId: "photo-one",
            name: "Updated caption",
            url: "",
          },
          {
            type: "image",
            sourceId: "photo-two",
            name: "Second photo",
            url: "",
          },
          { type: "image", name: "Unidentified second", url: "" },
        ],
      },
    })
  render(() => (
    <GroupMeConversationTools
      sessionId="chat-a"
      canWrite
      request={request("album", "album-one")}
      renderMedia={(attachment) => (
        <span data-testid="album-photo">{attachment.name}</span>
      )}
    />
  ))
  await screen.findByText("Old caption")
  click("Load more photos")
  await screen.findByText("Updated caption")
  expect(
    screen.getAllByTestId("album-photo").map((item) => item.textContent)
  ).toEqual([
    "Updated caption",
    "Unidentified first",
    "Second photo",
    "Unidentified second",
  ])
  expect(screen.queryByText("Old caption")).toBeNull()
  expect(mocks.album.mock.calls[1][2]).toBe("next-page")
})
it("keeps uncertain album upload identity through remount and requires the original bytes", async () => {
  mocks.addMedia.mockResolvedValue({
    err: new Error("ambiguous provider receipt"),
  })
  let view = mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile())
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
  const first = mocks.addMedia.mock.calls[0][3]
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  view.unmount()
  view = mount({ request: request("album", "album-one") })
  await screen.findByText(/Attach these photos again/)
  expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
  stagePhoto(imageFile())
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
  expect(mocks.addMedia.mock.calls[1][3]).toBe(first)
  await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2))
  click("Remove selected photos")
  stagePhoto(imageFile([3, 2, 1]))
  click("Add photos")
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Add photos" })
    ).not.toBeDisabled()
  )
  expect(mocks.addMedia).toHaveBeenCalledTimes(2)
  expect(
    screen.getAllByText(/Retry the original photos before adding more/).length
  ).toBeGreaterThan(0)
  view.unmount()
  mount({ request: request("album", "album-one") })
  await screen.findByText(/Attach these photos again/)
  stagePhoto(imageFile())
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(3))
  expect(mocks.addMedia.mock.calls[2][3]).toBe(first)
})
it.each([false, true])(
  "retires confirmed album files across closing tools, reopened before receipt=%s",
  async (reopenBeforeReceipt) => {
    let finish!: (value: { ok: typeof album }) => void
    mocks.addMedia.mockImplementation(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const view = mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    stagePhoto(imageFile())
    click("Add photos")
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
    click("Close group details")
    if (reopenBeforeReceipt) click("Group details")
    finish({ ok: album })
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (!reopenBeforeReceipt) click("Group details")
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
    )
    expect(screen.queryByText("synthetic.png")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Add photos" }))
    flush()
    expect(mocks.addMedia).toHaveBeenCalledOnce()
    view.unmount()
    mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    expect(screen.queryByText(/Attach these photos again/)).toBeNull()
  }
)
it("does not append a new selection while the original album upload is pending", async () => {
  let finish!: (value: { ok: typeof album }) => void
  mocks.addMedia.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile())
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
  stagePhoto(imageFile([4, 5, 6], "newer.png"))
  expect(screen.queryByText("newer.png")).toBeNull()
  finish({ ok: album })
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
  )
  expect(screen.queryByText("synthetic.png")).toBeNull()
})
it("does not dispatch an upload when its tools surface unmounts while hashing", async () => {
  let finish!: (value: ArrayBuffer) => void
  const file = imageFile()
  Object.defineProperty(file, "arrayBuffer", {
    configurable: true,
    value: () =>
      new Promise((resolve) => {
        finish = resolve
      }),
  })
  const view = mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(file)
  click("Add photos")
  await waitFor(() => expect(finish).toBeTypeOf("function"))
  view.unmount()
  finish(new Uint8Array([1, 2, 3]).buffer)
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(mocks.addMedia).not.toHaveBeenCalled()
})
it("retries the exact referenced detail after a read failure", async () => {
  mocks.event
    .mockResolvedValueOnce({ err: new Error("private diagnostic") })
    .mockResolvedValueOnce({ ok: event })
  mount({ request: request("event", "event-one") })
  await screen.findByText("Couldn't load these group details.")
  click("Try again")
  await screen.findByText("Bring notes")
  expect(mocks.event).toHaveBeenCalledTimes(2)
  expect(mocks.events).not.toHaveBeenCalled()
})

it("explicitly removes staged album photos and their restored references", async () => {
  const view = mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile())
  click("Remove selected photos")
  expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
  view.unmount()
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  expect(screen.queryByText(/Attach these photos again/)).toBeNull()
  expect(mocks.addMedia).not.toHaveBeenCalled()
})

it("keeps the viewed event when an earlier poll creation succeeds, while clearing its original draft", async () => {
  let finish!: (value: { ok: typeof poll }) => void
  mocks.createPoll.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount()
  await beginPoll()
  input("Title", "Submitted poll")
  fillPollOptions("A", "B")
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  click("Events")
  await screen.findByText("Synthetic meeting")
  click("Synthetic meeting")
  await screen.findByText("Bring notes")
  finish({ ok: poll })
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Going" })).not.toBeDisabled()
  )
  expect(screen.getByText("Bring notes")).toBeVisible()
  expect(screen.queryByText("Choose one option.")).toBeNull()
  click("Polls")
  await screen.findByText("Synthetic lunch")
  click("Create poll")
  expect(screen.getByLabelText("Title")).toHaveValue("")
})
it("does not replace a different detail with a late vote receipt", async () => {
  let finish!: (value: { ok: typeof poll }) => void
  mocks.vote.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount({ request: request("poll", "poll-one") })
  await screen.findByText("Choose one option.")
  fireEvent.click(screen.getByLabelText(/^First choice/))
  flush()
  click("Vote")
  await waitFor(() => expect(mocks.vote).toHaveBeenCalledOnce())
  click("Events")
  await screen.findByText("Synthetic meeting")
  click("Synthetic meeting")
  await screen.findByText("Bring notes")
  finish({ ok: poll })
  await waitFor(() =>
    expect(screen.getByRole("button", { name: "Going" })).not.toBeDisabled()
  )
  expect(screen.getByText("Bring notes")).toBeVisible()
  expect(screen.queryByText("Choose one option.")).toBeNull()
})
it("keeps another album and its newer staged files when an upload completes", async () => {
  let finish!: (value: { ok: typeof album }) => void
  mocks.addMedia.mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mocks.albums.mockResolvedValue({
    ok: {
      items: [{ ...album.album, id: "album-two", title: "Second album" }],
      nextCursor: "",
    },
  })
  mocks.album.mockImplementation((_scope, id) =>
    Promise.resolve({
      ok:
        id === "album-two"
          ? { ...album, album: { ...album.album, id, title: "Second album" } }
          : album,
    })
  )
  const view = mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile())
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
  fireEvent.click(screen.getAllByRole("button", { name: "Albums" })[0])
  flush()
  await screen.findByText("Second album")
  click("Second album")
  await screen.findByText("No photos in this album yet.")
  stagePhoto(new File(["newer"], "newer.png", { type: "image/png" }))
  finish({ ok: album })
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Add photos" })
    ).not.toBeDisabled()
  )
  expect(screen.getByRole("heading", { name: "Second album" })).toBeVisible()
  expect(screen.getByText("newer.png")).toBeVisible()
  view.unmount()
  mount({ request: request("album", "album-two") })
  expect(
    await screen.findByText(/Attach these photos again/)
  ).toHaveTextContent("newer.png")
})
it("shows a readable pinned message outside loaded history without a dead jump or history request", async () => {
  mocks.pins.mockResolvedValue({
    ok: {
      items: [
        {
          id: "pin-row",
          messageId: "outside",
          senderName: "Synthetic sender",
          text: "Complete pinned message body",
          sentAt: "2026-10-23T12:00:00Z",
          attachments: [
            {
              type: "poll",
              sourceId: "poll-one",
              name: "Synthetic pinned poll",
              url: "",
            },
          ],
        },
      ],
      nextCursor: "",
    },
  })
  render(() => (
    <GroupMeConversationTools
      sessionId="chat-a"
      canWrite
      renderMedia={() => <span>Generic media renderer</span>}
    />
  ))
  click("Group details")
  await screen.findByText("Complete pinned message body")
  click("Complete pinned message body")
  expect(screen.getByRole("heading", { name: "Pinned message" })).toBeVisible()
  expect(screen.getByText("Complete pinned message body")).toBeVisible()
  expect(screen.getByText(/Synthetic sender/)).toBeVisible()
  expect(
    screen.getByText("This message isn't currently shown in the chat.")
  ).toBeVisible()
  expect(screen.queryByRole("button", { name: "Go to message" })).toBeNull()
  expect(mocks.pins).toHaveBeenCalledOnce()
  expect(mocks.poll).not.toHaveBeenCalled()
  expect(mocks.event).not.toHaveBeenCalled()
  expect(mocks.album).not.toHaveBeenCalled()
  expect(screen.queryByText("Generic media renderer")).toBeNull()
  click("Open Poll: Synthetic pinned poll")
  expect(await screen.findByText("Choose one option.")).toBeVisible()
  expect(mocks.poll).toHaveBeenCalledOnce()
  expect(mocks.poll).toHaveBeenCalledWith(
    { sessionId: "chat-a", user: mocks.user },
    "poll-one"
  )
})
it.each(["staged", "restored"])(
  "leaves %s album selection out of pin detail without discarding its saved upload",
  async (state) => {
    mocks.pins.mockResolvedValue({
      ok: {
        items: [
          {
            id: "pin-row",
            messageId: "pinned-message",
            text: "Synthetic pinned message",
            senderName: "Synthetic sender",
            sentAt: "2026-10-23T12:00:00Z",
            attachments: [],
          },
        ],
        nextCursor: "",
      },
    })
    let view = mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    stagePhoto(imageFile())
    if (state === "restored") {
      view.unmount()
      view = mount({ request: request("album", "album-one") })
      await screen.findByText(/Attach these photos again/)
    }
    const draftKey = draftStorageKey({
      accountVersion: 1,
      uid: "tools-owner",
      agentID: "__groupme-tools__:chat-a:media:album-one",
      kgID: null,
      localOnly: true,
    })
    const savedDraft = localStorage.getItem(draftKey)
    expect(savedDraft).toContain("synthetic.png")
    click("Pins")
    await screen.findByText("Synthetic pinned message")
    click("Synthetic pinned message")
    expect(
      screen.getByRole("heading", { name: "Pinned message" })
    ).toBeVisible()
    expect(
      screen.queryByRole("button", { name: "Remove selected photos" })
    ).toBeNull()
    expect(screen.queryByText(/Attach these photos again/)).toBeNull()
    expect(localStorage.getItem(draftKey)).toBe(savedDraft)
    click("Albums")
    await screen.findByText("Synthetic photos")
    click("Synthetic photos")
    await screen.findByText("No photos in this album yet.")
    if (state === "restored") {
      expect(
        await screen.findByText(/Attach these photos again/)
      ).toHaveTextContent("synthetic.png")
      expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
      stagePhoto(imageFile())
    } else {
      expect(screen.queryByText(/Attach these photos again/)).toBeNull()
      expect(
        screen.getByRole("button", { name: "Add photos" })
      ).not.toBeDisabled()
    }
    click("Add photos")
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
    expect(mocks.addMedia.mock.calls[0][1]).toBe("album-one")
    expect(mocks.addMedia.mock.calls[0][2]).toHaveLength(1)
    view.unmount()
  }
)
it("renders pinned legacy emoji inline without invoking generic media or crawling history", async () => {
  mocks.pins.mockResolvedValue({
    ok: {
      items: [
        {
          id: "emoji-pin",
          messageId: "outside",
          senderName: "Synthetic sender",
          text: "Synthetic\uFFFDpin",
          sentAt: "2026-10-23T12:00:00Z",
          attachments: [
            {
              type: "emoji",
              sourceId: "groupme:emoji:1:52",
              name: "GroupMe emoji",
              url: "",
            },
          ],
        },
      ],
      nextCursor: "",
    },
  })
  const media = vi.fn(() => <span>Generic media renderer</span>)
  render(() => (
    <GroupMeConversationTools sessionId="chat-a" canWrite renderMedia={media} />
  ))
  click("Group details")
  await screen.findByText("Synthetic\uFFFDpin")
  click("Synthetic\uFFFDpin")
  expect(
    await screen.findByRole("img", { name: "GroupMe emoji" })
  ).toBeVisible()
  expect(screen.queryByText("GroupMe emoji (groupme:emoji:1:52)")).toBeNull()
  expect(media).not.toHaveBeenCalled()
  expect(mocks.pins).toHaveBeenCalledOnce()
  expect(mocks.poll).not.toHaveBeenCalled()
})
it("refreshes an open collection explicitly and again on reopening, without startup reads", async () => {
  mocks.polls
    .mockResolvedValueOnce({ ok: { items: [poll], nextCursor: "" } })
    .mockResolvedValueOnce({
      ok: { items: [{ ...poll, title: "Updated poll" }], nextCursor: "" },
    })
    .mockResolvedValueOnce({
      ok: { items: [{ ...poll, title: "Reopened poll" }], nextCursor: "" },
    })
  mount()
  expect(mocks.polls).not.toHaveBeenCalled()
  click("Group details")
  click("Polls")
  await screen.findByText("Synthetic lunch")
  click("Refresh Polls")
  await screen.findByText("Updated poll")
  click("Close group details")
  click("Group details")
  await screen.findByText("Reopened poll")
  expect(mocks.polls.mock.calls.map((args) => args[1])).toEqual(["", "", ""])
  expect(mocks.events).not.toHaveBeenCalled()
})
it.each(["1", "5, 15, 30"])(
  "lets a user replace unsupported saved reminders %s before dispatch",
  async (reminders) => {
    writeLocalDraft(
      {
        accountVersion: 1,
        uid: "tools-owner",
        agentID: "__groupme-tools__:chat-a:create:events",
        kgID: null,
        localOnly: true,
      },
      {
        prompt: JSON.stringify({
          title: "Synthetic reminder event",
          startsAt: "2026-12-01T12:00",
          reminders,
        }),
        updatedAt: Date.now(),
        dirty: true,
      }
    )
    mount()
    click("Group details")
    click("Events")
    await screen.findByText("Synthetic meeting")
    click("Create event")
    expect(screen.getByText("Choose your reminders again.")).toBeVisible()
    submit("Create event")
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose up to two reminders. Clear the saved reminders to choose again."
    )
    expect(mocks.createEvent).not.toHaveBeenCalled()
    click("Clear saved reminders")
    fireEvent.change(screen.getByRole("combobox", { name: "Reminder" }), {
      target: { value: "15" },
    })
    flush()
    submit("Create event")
    await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
    expect(mocks.createEvent.mock.calls[0][1].reminders).toEqual([900])
  }
)

for (const entry of creationCases)
  it(`reports a non-date ${entry.label} admission failure without blaming dates`, async () => {
    mount()
    await beginCreation(entry)
    fillCreation(entry.kind)
    const failure = new TypeError("secure operation identity unavailable")
    const uuid = vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
      throw failure
    })
    try {
      submit(`Create ${entry.label}`)
      await waitFor(() =>
        expect(mocks.error).toHaveBeenCalledWith(
          failure,
          expect.anything(),
          expect.anything()
        )
      )
      expect(screen.queryByText("Check the dates and try again.")).toBeNull()
      expect(entry.mock).not.toHaveBeenCalled()
      expect(screen.getByLabelText("Title")).toHaveValue(
        "Uncertain synthetic creation"
      )
    } finally {
      uuid.mockRestore()
    }
  })

it("keeps date conversion RangeError as actionable validation before event dispatch", async () => {
  mount()
  await beginCreation(creationCases[1])
  fillCreation("events")
  const iso = vi
    .spyOn(Date.prototype, "toISOString")
    .mockImplementationOnce(() => {
      throw new RangeError("invalid date")
    })
  try {
    submit("Create event")
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Check the dates and try again."
    )
    expect(mocks.createEvent).not.toHaveBeenCalled()
    expect(mocks.error).not.toHaveBeenCalled()
  } finally {
    iso.mockRestore()
  }
})

it("admits a recognized image extension with empty MIME for backend byte validation", async () => {
  const file = new File([new Uint8Array([1, 2, 3])], "camera.JPG")
  Object.defineProperty(file, "arrayBuffer", {
    value: async () => new Uint8Array([1, 2, 3]).buffer,
  })
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(file)
  expect(screen.getByRole("button", { name: "Add photos" })).not.toBeDisabled()
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
  expect(mocks.addMedia.mock.calls[0][2]).toEqual([file])
})

it.each([
  ["camera.png", "application/pdf"],
  ["unknown.bin", ""],
])(
  "rejects a file named %s with non-image or unrecognized missing MIME %s",
  async (name, type) => {
    mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    stagePhoto(new File(["fixture"], name, { type }))
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Choose image files for this album."
    )
    expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
    expect(mocks.addMedia).not.toHaveBeenCalled()
  }
)

it.each(["hash-first", "page-first"])(
  "serializes album pagination and upload admission when %s",
  async (order) => {
    const paged = { ...album, nextCursor: "next-page" }
    let finishPage!: (value: unknown) => void
    let finishHash!: (value: ArrayBuffer) => void
    const file = imageFile()
    if (order === "hash-first")
      Object.defineProperty(file, "arrayBuffer", {
        configurable: true,
        value: () =>
          new Promise((resolve) => {
            finishHash = resolve
          }),
      })
    mocks.album.mockResolvedValueOnce({ ok: paged }).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPage = resolve
        })
    )
    mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    stagePhoto(file)
    const older = {
      ...paged,
      items: [{ type: "image", name: "Older page", url: "" }],
    }
    if (order === "hash-first") {
      mocks.addMedia.mockResolvedValueOnce({ ok: paged })
      click("Add photos")
      await waitFor(() => expect(finishHash).toBeTypeOf("function"))
      expect(
        screen.getByRole("button", { name: "Load more photos" })
      ).toBeDisabled()
      click("Load more photos")
      expect(mocks.album).toHaveBeenCalledTimes(1)
      finishHash(new Uint8Array([1, 2, 3]).buffer)
      await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Load more photos" })
        ).not.toBeDisabled()
      )
      click("Load more photos")
      await waitFor(() => expect(mocks.album).toHaveBeenCalledTimes(2))
      finishPage({ ok: older })
      await screen.findByText("Older page")
    } else {
      click("Load more photos")
      expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
      click("Add photos")
      expect(mocks.addMedia).not.toHaveBeenCalled()
      finishPage({ ok: older })
      await screen.findByText("Older page")
      expect(
        screen.getByRole("button", { name: "Add photos" })
      ).not.toBeDisabled()
      // The upload starts from the completed page, rather than replacing an
      // outstanding page response. Its response is the canonical album state.
      mocks.addMedia.mockResolvedValueOnce({ ok: older })
      click("Add photos")
      await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
      await waitFor(() =>
        expect(screen.queryByText("synthetic.png")).toBeNull()
      )
      expect(screen.getByText("Older page")).toBeVisible()
    }
    expect(screen.queryByText("Loading…")).toBeNull()
  }
)

it.each(["session", "account"])(
  "does not release a newer detail loader after an album page read's %s changes",
  async (change) => {
    let finishPage!: (value: unknown) => void
    let finishNew!: (value: unknown) => void
    mocks.album
      .mockResolvedValueOnce({ ok: { ...album, nextCursor: "next-page" } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPage = resolve
          })
      )
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishNew = resolve
          })
      )
    const [chat, setChat] = createSignal("chat-a")
    const [requested, setRequested] = createSignal<
      GroupMeToolRequest | undefined
    >(request("album", "album-one"))
    render(() => (
      <GroupMeConversationTools
        sessionId={chat()}
        canWrite
        request={requested()}
      />
    ))
    await screen.findByText("No photos in this album yet.")
    click("Load more photos")
    setRequested(undefined)
    flush()
    if (change === "account") {
      mocks.user = { uid: "other-owner" }
      mocks.version = 2
    }
    setChat("chat-b")
    flush()
    setRequested({
      kind: "album",
      id: "album-two",
      sessionId: "chat-b",
      uid: mocks.user.uid,
      accountVersion: mocks.version,
    })
    flush()
    await waitFor(() => expect(mocks.album).toHaveBeenCalledTimes(3))
    finishPage({
      ok: { ...album, items: [{ type: "image", name: "Stale page", url: "" }] },
    })
    await Promise.resolve()
    expect(screen.getByText("Loading…")).toBeVisible()
    expect(screen.queryByText("Stale page")).toBeNull()
    finishNew({
      ok: {
        ...album,
        album: { ...album.album, id: "album-two", title: "New detail" },
      },
    })
    await screen.findByRole("heading", { name: "New detail" })
    expect(screen.queryByText("Loading…")).toBeNull()
  }
)

it.each([false, true])(
  "keeps an uncertain upload ID after removing and reselecting photos, changed=%s",
  async (changed) => {
    mocks.addMedia.mockResolvedValue({ err: new Error("ambiguous receipt") })
    let view = mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    stagePhoto(imageFile())
    click("Add photos")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
    const original = mocks.addMedia.mock.calls[0][3]
    click("Remove selected photos")
    expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
    view.unmount()
    view = mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    await screen.findByText(/Attach these photos again/)
    stagePhoto(imageFile(changed ? [3, 2, 1] : [1, 2, 3]))
    click("Add photos")
    if (changed) {
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Add photos" })
        ).not.toBeDisabled()
      )
      expect(mocks.addMedia).toHaveBeenCalledOnce()
      view.unmount()
      mount({ request: request("album", "album-one") })
      await screen.findByText(/Attach these photos again/)
      stagePhoto(imageFile())
      click("Add photos")
    }
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
    expect(mocks.addMedia.mock.calls[1][3]).toBe(original)
  }
)

it("loads a cold pins collection even when the opening pin mutation fails", async () => {
  mocks.pin.mockResolvedValue({ err: new Error("pin refused") })
  mocks.pins.mockResolvedValue({
    ok: {
      items: [
        {
          id: "stored-row",
          messageId: "stored-pin",
          senderName: "Synthetic peer",
          text: "Previously pinned message",
          sentAt: "2026-12-01T12:00:00Z",
        },
      ],
      nextCursor: "",
    },
  })
  mount({ request: request("pin", "new-pin") })
  await screen.findByText("Previously pinned message")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  expect(mocks.pins).toHaveBeenCalledOnce()
  expect(mocks.pin).toHaveBeenCalledOnce()
})

it("resets a failed draft durability warning on conversation switch", async () => {
  const [chat, setChat] = createSignal("chat-a")
  render(() => <GroupMeConversationTools sessionId={chat()} canWrite />)
  await beginPoll()
  const backing = localStorage
  vi.stubGlobal("localStorage", {
    get length() {
      return backing.length
    },
    key: (index: number) => backing.key(index),
    getItem: (key: string) => backing.getItem(key),
    setItem: () => {
      throw new Error("Synthetic storage refusal")
    },
    removeItem: (key: string) => backing.removeItem(key),
    clear: () => backing.clear(),
  })
  try {
    input("Title", "Unsaved in A")
    expect(
      screen.getByText(
        "Your changes couldn't be saved on this device. Keep this page open."
      )
    ).toBeVisible()
  } finally {
    vi.unstubAllGlobals()
  }
  setChat("chat-b")
  flush()
  click("Group details")
  await screen.findByText("Synthetic lunch")
  expect(
    screen.queryByText(
      "Your changes couldn't be saved on this device. Keep this page open."
    )
  ).toBeNull()
})

it("does not carry an inactive form's failed receipt-retirement warning into the current conversation", async () => {
  let finish!: (value: unknown) => void
  mocks.createPoll.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  const [chat, setChat] = createSignal("chat-a")
  render(() => <GroupMeConversationTools sessionId={chat()} canWrite />)
  await beginPoll()
  input("Title", "Sent in A")
  fillPollOptions("A", "B")
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  input("Title", "Newer A form")
  setChat("chat-b")
  flush()
  click("Group details")
  await screen.findByText("Synthetic lunch")
  const backing = localStorage
  vi.stubGlobal("localStorage", {
    get length() {
      return backing.length
    },
    key: (index: number) => backing.key(index),
    getItem: (key: string) => backing.getItem(key),
    setItem: () => {
      throw new Error("Synthetic retirement refusal")
    },
    removeItem: (key: string) => backing.removeItem(key),
    clear: () => backing.clear(),
  })
  try {
    finish({ ok: poll })
    await Promise.resolve()
    await Promise.resolve()
    expect(
      screen.queryByText(
        "Your changes couldn't be saved on this device. Keep this page open."
      )
    ).toBeNull()
  } finally {
    vi.unstubAllGlobals()
  }
})

it.each(["cold", "loaded", "stale"])(
  "reads the %s pins collection once after a confirmed message-menu pin",
  async (state) => {
    const [activeRequest, setRequest] = createSignal<GroupMeToolRequest>()
    render(() => (
      <GroupMeConversationTools
        sessionId="chat-a"
        canWrite
        request={activeRequest()}
      />
    ))
    if (state !== "cold") {
      click("Group details")
      await screen.findByText(
        "Pin a message from its message menu to keep it here."
      )
    }
    if (state === "stale") {
      let finishFirst!: (value: unknown) => void
      mocks.pin.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve
          })
      )
      setRequest(request("pin", "first-pin"))
      flush()
      await waitFor(() => expect(mocks.pin).toHaveBeenCalledOnce())
      click("Polls")
      await screen.findByText("Synthetic lunch")
      finishFirst({ ok: { messageId: "first-pin", pinned: true } })
      await waitFor(() =>
        expect(
          screen.getByRole("button", { name: "Create poll" })
        ).not.toBeDisabled()
      )
    }
    const priorReads = mocks.pins.mock.calls.length
    const priorWrites = mocks.pin.mock.calls.length
    let committed = false
    let finish!: (value: unknown) => void
    mocks.pin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mocks.pins.mockImplementation(async () => ({
      ok: {
        items: committed
          ? [
              {
                id: "pin-row",
                messageId: "new-pin",
                text: "Pinned after confirmed write",
                attachments: [],
              },
            ]
          : [],
        nextCursor: "",
      },
    }))
    setRequest(request("pin", "new-pin"))
    flush()
    await waitFor(() =>
      expect(mocks.pin).toHaveBeenCalledTimes(priorWrites + 1)
    )
    const readsBeforeReceipt = mocks.pins.mock.calls.length - priorReads
    committed = true
    finish({ ok: { messageId: "new-pin", pinned: true } })
    await screen.findByText("Pinned after confirmed write")
    expect(mocks.pins).toHaveBeenCalledTimes(priorReads + 1)
    expect(readsBeforeReceipt).toBe(0)
  }
)

it("does not load a failed pin's cold collection after leaving its view", async () => {
  let finish!: (value: unknown) => void
  mocks.pin.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount({ request: request("pin", "new-pin") })
  await waitFor(() => expect(mocks.pin).toHaveBeenCalledOnce())
  click("Polls")
  await screen.findByText("Synthetic lunch")
  finish({ err: new Error("Synthetic pin failure") })
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Create poll" })
    ).not.toBeDisabled()
  )
  expect(mocks.pins).not.toHaveBeenCalled()
  expect(screen.getByText("Synthetic lunch")).toBeVisible()
})

const openAlbumList = () => {
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "GroupMe tools" })).getByRole(
      "button",
      { name: "Albums" }
    )
  )
  flush()
}
it.each([false, true])(
  "keeps exact live album files when returning through the collection (uncertain=%s)",
  async (uncertain) => {
    if (uncertain)
      mocks.addMedia.mockResolvedValue({
        err: new Error("uncertain album receipt"),
      })
    mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    const file = imageFile([1, 2, 3], "kept-live.png")
    stagePhoto(file)
    let actionId: string | undefined
    if (uncertain) {
      click("Add photos")
      await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(1))
      actionId = mocks.addMedia.mock.calls[0][3]
    }
    openAlbumList()
    await screen.findByRole("button", { name: "Synthetic photos" })
    click("Synthetic photos")
    await screen.findByText("No photos in this album yet.")
    expect(
      screen.getByRole("button", { name: "Add photos" })
    ).not.toBeDisabled()
    expect(screen.queryByText(/Attach these photos again/)).toBeNull()
    click("Add photos")
    await waitFor(() =>
      expect(mocks.addMedia).toHaveBeenCalledTimes(uncertain ? 2 : 1)
    )
    const call = mocks.addMedia.mock.calls.at(-1)!
    expect(call[2]).toEqual([file])
    expect(call[2][0]).toBe(file)
    if (uncertain) expect(call[3]).toBe(actionId)
  }
)
it("keeps per-album selections and retires only the origin selection after a late known receipt", async () => {
  const other = {
    ...album,
    album: { ...album.album, id: "album-two", title: "Other album" },
  }
  mocks.albums.mockResolvedValue({
    ok: { items: [album.album, other.album], nextCursor: "" },
  })
  mocks.album.mockImplementation((_scope, id) =>
    Promise.resolve({ ok: id === "album-one" ? album : other })
  )
  let finish!: (value: unknown) => void
  mocks.addMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  const first = imageFile([1, 2, 3], "first.png"),
    second = imageFile([4, 5, 6], "second.png")
  stagePhoto(first)
  openAlbumList()
  await screen.findByRole("button", { name: "Other album" })
  click("Other album")
  await screen.findByText("No photos in this album yet.")
  expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
  stagePhoto(second)
  openAlbumList()
  await screen.findByRole("button", { name: "Synthetic photos" })
  click("Synthetic photos")
  await screen.findByText("No photos in this album yet.")
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(1))
  expect(mocks.addMedia.mock.calls[0][2]).toEqual([first])
  openAlbumList()
  await screen.findByRole("button", { name: "Other album" })
  click("Other album")
  await screen.findByText("No photos in this album yet.")
  finish({ ok: album })
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Add photos" })
    ).not.toBeDisabled()
  )
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
  expect(mocks.addMedia.mock.calls[1][2]).toEqual([second])
  openAlbumList()
  await screen.findByRole("button", { name: "Synthetic photos" })
  click("Synthetic photos")
  await screen.findByText("No photos in this album yet.")
  expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
})

it.each(["uid", "version", "session"])(
  "does not carry live album files across a %s scope change",
  async (change) => {
    const [scope, setScope] = createSignal({
      uid: "tools-owner",
      version: 1,
      sessionId: "chat-a",
    })
    mocks.userSource = () => ({ uid: scope().uid })
    mocks.versionSource = () => scope().version
    const [selectedRequest, setSelectedRequest] = createSignal(
      request("album", "album-one")
    )
    render(() => (
      <GroupMeConversationTools
        sessionId={scope().sessionId}
        canWrite={true}
        request={selectedRequest()}
      />
    ))
    await screen.findByText("No photos in this album yet.")
    stagePhoto(imageFile())
    expect(
      screen.getByRole("button", { name: "Add photos" })
    ).not.toBeDisabled()
    const next = {
      uid: change === "uid" ? "other-owner" : "tools-owner",
      version: change === "version" ? 2 : 1,
      sessionId: change === "session" ? "chat-b" : "chat-a",
    }
    setScope(next)
    flush()
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Add photos" })).toBeNull()
    )
    setSelectedRequest({
      ...request("album", "album-one"),
      uid: next.uid,
      accountVersion: next.version,
      sessionId: next.sessionId,
    })
    flush()
    await screen.findByText("No photos in this album yet.")
    expect(screen.getByRole("button", { name: "Add photos" })).toBeDisabled()
    expect(mocks.addMedia).not.toHaveBeenCalled()
  }
)

it.each(["count", "bytes"])(
  "retains the album %s limit across detail navigation",
  async (limit) => {
    mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    if (limit === "count") {
      for (let index = 0; index < 10; index++)
        stagePhoto(imageFile([index], `photo-${index}.png`))
    } else {
      const large = imageFile([1], "large-first.png")
      Object.defineProperty(large, "size", { value: 46 * 1024 * 1024 })
      stagePhoto(large)
    }
    openAlbumList()
    await screen.findByRole("button", { name: "Synthetic photos" })
    click("Synthetic photos")
    await screen.findByText("No photos in this album yet.")
    const extra = imageFile([42], "extra.png")
    if (limit === "bytes")
      Object.defineProperty(extra, "size", { value: 46 * 1024 * 1024 })
    stagePhoto(extra)
    expect(screen.getByRole("alert")).toHaveTextContent(
      limit === "count" ? "10" : "90"
    )
    expect(mocks.addMedia).not.toHaveBeenCalled()
  }
)

it.each([false, true])(
  "isolates an uncertain album batch from new photos after navigation=%s",
  async (navigate) => {
    mocks.addMedia.mockResolvedValueOnce({
      err: new Error("provider committed; response uncertain"),
    })
    mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    const first = imageFile([1, 2, 3], "first.png")
    const next = imageFile([4, 5, 6], "new.png")
    stagePhoto(first)
    click("Add photos")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
    const original = mocks.addMedia.mock.calls[0][3]
    if (navigate) {
      openAlbumList()
      await screen.findByRole("button", { name: "Synthetic photos" })
      click("Synthetic photos")
      await screen.findByText("No photos in this album yet.")
    }
    const pickerWasDisabled = (
      screen.getByLabelText("Photos to add") as HTMLInputElement
    ).disabled
    const explanationWasVisible = !!screen.queryByText(
      /Retry the original photos before adding more/
    )
    // A stale/dispatched change event cannot bypass the disabled picker.
    stagePhoto(next)
    click("Add photos")
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
    // Assert actual dispatched bytes before the UI guards so old code proves
    // the duplicated [first, next] batch, rather than only a missing attribute.
    expect(mocks.addMedia.mock.calls[1][2]).toEqual([first])
    expect(mocks.addMedia.mock.calls[1][3]).toBe(original)
    expect(pickerWasDisabled).toBe(true)
    expect(explanationWasVisible).toBe(true)
    expect(screen.queryByText("new.png")).toBeNull()
    await waitFor(() =>
      expect(screen.getByLabelText("Photos to add")).not.toBeDisabled()
    )
    stagePhoto(next)
    click("Add photos")
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(3))
    expect(mocks.addMedia.mock.calls.map((call) => call[2])).toEqual([
      [first],
      [first],
      [next],
    ])
    expect(mocks.addMedia.mock.calls[2][3]).not.toBe(original)
  }
)

it("shows a read-only maybe-going RSVP while keeping the two verified write choices", async () => {
  mocks.event.mockResolvedValue({ ok: { ...event, rsvp: "maybe" } })
  mount({ request: request("event", event.id) })
  const status = await screen.findByText("Maybe going")
  expect(status).toHaveAttribute("role", "status")
  expect(screen.queryByRole("button", { name: /Maybe/ })).toBeNull()
  for (const name of ["Going", "Not going"])
    expect(screen.getByRole("button", { name })).toHaveAttribute(
      "aria-pressed",
      "false"
    )
  expect(mocks.rsvp).not.toHaveBeenCalled()
  click("Going")
  await waitFor(() => expect(mocks.rsvp).toHaveBeenCalledOnce())
  expect(mocks.rsvp.mock.calls[0].slice(1)).toEqual([
    event.id,
    "going",
    expect.any(String),
  ])
  await waitFor(() => expect(screen.queryByText("Maybe going")).toBeNull())
  expect(screen.getByRole("button", { name: "Going" })).toHaveAttribute(
    "aria-pressed",
    "true"
  )
})

it.each(
  (["poll", "event", "album"] as const).flatMap((kind) =>
    [false, true].flatMap((failed) =>
      [false, true].map((navigate) => [kind, failed, navigate] as const)
    )
  )
)(
  "fences a late %s detail read when opening Pins (failed=%s, navigate=%s)",
  async (kind, failed, navigate) => {
    let finishRead!: (value: unknown) => void
    let finishPin!: (value: unknown) => void
    const value = kind === "poll" ? poll : kind === "event" ? event : album
    const id =
      kind === "album" ? album.album.id : kind === "poll" ? poll.id : event.id
    const title =
      kind === "album"
        ? album.album.title
        : kind === "poll"
          ? poll.title
          : event.title
    const detailMock =
      kind === "poll"
        ? mocks.poll
        : kind === "event"
          ? mocks.event
          : mocks.album
    detailMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRead = resolve
        })
    )
    mocks.pin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPin = resolve
        })
    )
    const [requested, setRequested] = createSignal<GroupMeToolRequest | null>(
      request(kind, id)
    )
    render(() => (
      <GroupMeConversationTools
        sessionId="chat-a"
        canWrite
        request={requested()}
      />
    ))
    await waitFor(() => expect(detailMock).toHaveBeenCalledOnce())
    setRequested(request("pin", "new-pin"))
    flush()
    await waitFor(() => expect(mocks.pin).toHaveBeenCalledOnce())
    const loadingCleared = screen.queryByText("Loading…") === null
    if (navigate) {
      const label = kind === "event" ? "Albums" : "Events"
      fireEvent.click(
        within(
          screen.getByRole("navigation", { name: "GroupMe tools" })
        ).getByRole("button", { name: label })
      )
      flush()
      await screen.findByRole("button", {
        name: kind === "event" ? album.album.title : event.title,
      })
    }
    finishRead({ ok: value })
    await new Promise((resolve) => setTimeout(resolve, 0))
    // Exercise the actual old GET completion before checking reset cosmetics.
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
    expect(loadingCleared).toBe(true)
    expect(mocks.pins).not.toHaveBeenCalled()
    finishPin(
      failed
        ? { err: new Error("Synthetic pin failure") }
        : { ok: { messageId: "new-pin", pinned: true } }
    )
    if (navigate) {
      await waitFor(() => expect(mocks.pin).toHaveBeenCalledOnce())
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(mocks.pins).not.toHaveBeenCalled()
    } else {
      await screen.findByText(
        "Pin a message from its message menu to keep it here."
      )
      expect(mocks.pins).toHaveBeenCalledOnce()
    }
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
  }
)

const selectCatalog = (label: string) => {
  fireEvent.click(
    within(screen.getByRole("navigation", { name: "GroupMe tools" })).getByRole(
      "button",
      { name: label }
    )
  )
  flush()
}
const createCatalogResource = (
  kind: "polls" | "events" | "albums",
  title: string
) => {
  const action =
    kind === "polls"
      ? "Create poll"
      : kind === "events"
        ? "Create event"
        : "Create album"
  click(action)
  input("Title", title)
  if (kind === "polls") fillPollOptions("A", "B")
  if (kind === "events") input("Starts", "2026-12-01T12:00")
  submit(action)
}
it.each(
  (["polls", "events", "albums"] as const).flatMap((kind) =>
    [false, true].map(
      (settledBeforeCreate) => [kind, settledBeforeCreate] as const
    )
  )
)(
  "refreshes %s after creation without losing mutation freshness (initial settled=%s)",
  async (kind, settledBeforeCreate) => {
    let finishInitial!: (value: unknown) => void
    const title = `Confirmed ${kind}`
    const item =
      kind === "polls"
        ? { ...poll, title }
        : kind === "events"
          ? { ...event, title }
          : { ...album.album, title }
    const catalog =
      kind === "polls"
        ? mocks.polls
        : kind === "events"
          ? mocks.events
          : mocks.albums
    const create =
      kind === "polls"
        ? mocks.createPoll
        : kind === "events"
          ? mocks.createEvent
          : mocks.createAlbum
    catalog.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishInitial = resolve
        })
    )
    catalog.mockResolvedValue({ ok: { items: [item], nextCursor: "" } })
    create.mockResolvedValue({
      ok: kind === "albums" ? { ...album, album: item } : item,
    })
    mount()
    click("Group details")
    await screen.findByText(
      "Pin a message from its message menu to keep it here."
    )
    const label =
      kind === "polls" ? "Polls" : kind === "events" ? "Events" : "Albums"
    selectCatalog(label)
    await waitFor(() => expect(catalog).toHaveBeenCalledOnce())
    if (settledBeforeCreate) {
      finishInitial({ ok: { items: [], nextCursor: "" } })
      await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull())
    }
    createCatalogResource(kind, title)
    await screen.findByRole("heading", { name: title })
    if (!settledBeforeCreate) {
      finishInitial({ ok: { items: [], nextCursor: "" } })
      await new Promise((resolve) => setTimeout(resolve, 0))
    }
    expect(catalog).toHaveBeenCalledOnce()
    selectCatalog(label)
    await screen.findByRole("button", { name: title })
    expect(catalog).toHaveBeenCalledTimes(2)
    // This successful read began with the catalog already dirty. Once it lands,
    // another explicit visit must use its fresh cache rather than keep refetching.
    const other = label === "Events" ? "Albums" : "Events"
    selectCatalog(other)
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull())
    selectCatalog(label)
    await screen.findByRole("button", { name: title })
    expect(catalog).toHaveBeenCalledTimes(2)
  }
)
it("keeps a catalog dirty across multiple writes and an already-dirty in-flight read", async () => {
  let finishInitial!: (value: unknown) => void
  let finishDirtyRead!: (value: unknown) => void
  const first = {
    ...poll,
    id: "first-created-poll",
    title: "First confirmed poll",
  }
  const second = {
    ...poll,
    id: "second-created-poll",
    title: "Second confirmed poll",
  }
  mocks.polls
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishInitial = resolve
        })
    )
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishDirtyRead = resolve
        })
    )
    .mockResolvedValue({ ok: { items: [first, second], nextCursor: "" } })
  mocks.createPoll
    .mockResolvedValueOnce({ ok: first })
    .mockResolvedValueOnce({ ok: second })
  mount()
  click("Group details")
  await screen.findByText(
    "Pin a message from its message menu to keep it here."
  )
  selectCatalog("Polls")
  await waitFor(() => expect(mocks.polls).toHaveBeenCalledOnce())
  createCatalogResource("polls", first.title)
  await screen.findByRole("heading", { name: first.title })
  selectCatalog("Polls")
  await waitFor(() => expect(mocks.polls).toHaveBeenCalledTimes(2))
  createCatalogResource("polls", second.title)
  await screen.findByRole("heading", { name: second.title })
  finishInitial({ ok: { items: [], nextCursor: "" } })
  finishDirtyRead({ ok: { items: [first], nextCursor: "" } })
  await new Promise((resolve) => setTimeout(resolve, 0))
  selectCatalog("Polls")
  await screen.findByRole("button", { name: second.title })
  expect(screen.getByRole("button", { name: first.title })).toBeVisible()
  expect(mocks.polls).toHaveBeenCalledTimes(3)
  selectCatalog("Events")
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull())
  selectCatalog("Polls")
  await screen.findByRole("button", { name: second.title })
  expect(mocks.polls).toHaveBeenCalledTimes(3)
})

const albumDraftScope = (
  id = "album-one",
  uid = mocks.user.uid,
  version = mocks.version
) => ({
  uid,
  accountVersion: version,
  agentID: `__groupme-tools__:chat-a:media:${id}`,
  kgID: null,
  localOnly: true,
})
it("deliberately abandons a restored uncertain upload when original bytes are unavailable", async () => {
  mocks.addMedia.mockResolvedValueOnce({
    err: new Error("Uncertain original upload"),
  })
  let view = mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile([1, 2, 3], "unavailable-original.png"))
  click("Add photos")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  const actionId = mocks.addMedia.mock.calls[0][3]
  const scope = albumDraftScope()
  const original = readLocalDraft(scope)!
  writeLocalDraft(scope, {
    ...original,
    prompt: "Preserved upload note",
    meta: { ...original.meta, composerMode: "thread" },
  })
  view.unmount()
  view = mount({ request: request("album", "album-one") })
  await screen.findByText(/Attach these photos again/)
  click("Start a different upload")
  expect(screen.getByRole("alert")).toHaveTextContent(
    "The previous photos may already be in this album."
  )
  expect(readLocalDraft(scope)?.meta?.connectorRetry?.actionId).toBe(actionId)
  click("Continue with a new upload")
  await waitFor(() =>
    expect(readLocalDraft(scope)?.meta?.connectorRetry).toBeUndefined()
  )
  expect(mocks.addMedia).toHaveBeenCalledOnce()
  expect(screen.queryByText(/Attach these photos again/)).toBeNull()
  expect(readLocalDraft(scope)).toMatchObject({
    prompt: "Preserved upload note",
    meta: { composerMode: "thread" },
  })
  expect(readLocalDraft(scope)?.meta?.connectorRetry).toBeUndefined()
  expect(readLocalDraft(scope)?.meta?.connectorSend).toBeUndefined()
  expect(readLocalDraft(scope)?.meta?.attachments).toBeUndefined()
  const replacement = imageFile([4, 5, 6], "new-batch.png")
  stagePhoto(replacement)
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
  expect(mocks.addMedia.mock.calls[1][2]).toEqual([replacement])
  expect(mocks.addMedia.mock.calls[1][3]).not.toBe(actionId)
})
it("cancels abandoning an uncertain upload and keeps the exact retry identity", async () => {
  mocks.addMedia.mockResolvedValue({
    err: new Error("Uncertain original upload"),
  })
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  const file = imageFile()
  stagePhoto(file)
  click("Add photos")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  const original = readLocalDraft(albumDraftScope())
  click("Start a different upload")
  click("Cancel")
  expect(readLocalDraft(albumDraftScope())).toEqual(original)
  expect(screen.getByLabelText("Photos to add")).toBeDisabled()
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
  expect(mocks.addMedia.mock.calls[1][2]).toEqual([file])
  expect(mocks.addMedia.mock.calls[1][3]).toBe(mocks.addMedia.mock.calls[0][3])
})
it("preserves deliberately staged replacement photos when abandoning the prior uncertain batch", async () => {
  mocks.addMedia.mockResolvedValueOnce({
    err: new Error("Uncertain original upload"),
  })
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile())
  click("Add photos")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  const originalId = mocks.addMedia.mock.calls[0][3]
  click("Remove selected photos")
  const replacement = imageFile([8, 8, 8], "deliberate-new.png")
  stagePhoto(replacement)
  click("Add photos")
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Add photos" })
    ).not.toBeDisabled()
  )
  expect(mocks.addMedia).toHaveBeenCalledOnce()
  click("Start a different upload")
  click("Continue with a new upload")
  await waitFor(() =>
    expect(
      readLocalDraft(albumDraftScope())?.meta?.connectorRetry
    ).toBeUndefined()
  )
  expect(mocks.addMedia).toHaveBeenCalledOnce()
  expect(screen.getByText("deliberate-new.png")).toBeVisible()
  expect(
    readLocalDraft(albumDraftScope())?.meta?.attachments?.map(
      (file) => file.name
    )
  ).toEqual(["deliberate-new.png"])
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
  expect(mocks.addMedia.mock.calls[1][2]).toEqual([replacement])
  expect(mocks.addMedia.mock.calls[1][3]).not.toBe(originalId)
})
it.each(["album", "account", "intent"])(
  "rejects stale album-abandon confirmation after %s changes",
  async (change) => {
    mocks.addMedia.mockResolvedValue({
      err: new Error("Uncertain original upload"),
    })
    const [uid, setUID] = createSignal("tools-owner")
    const [version, setVersion] = createSignal(1)
    mocks.userSource = () => ({ uid: uid() })
    mocks.versionSource = version
    const [requested, setRequested] = createSignal<GroupMeToolRequest>(
      request("album", "album-one")
    )
    mocks.album.mockImplementation((_scope, id) =>
      Promise.resolve({ ok: { ...album, album: { ...album.album, id } } })
    )
    render(() => (
      <GroupMeConversationTools
        sessionId="chat-a"
        canWrite
        request={requested()}
      />
    ))
    await screen.findByText("No photos in this album yet.")
    stagePhoto(imageFile())
    click("Add photos")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
    click("Start a different upload")
    const staleConfirmation = screen.getByRole("button", {
      name: "Continue with a new upload",
    })
    const firstScope = albumDraftScope()
    let targetScope = firstScope
    if (change === "album") {
      setRequested(request("album", "album-two"))
      flush()
      await screen.findByText("No photos in this album yet.")
      targetScope = albumDraftScope("album-two")
    } else if (change === "account") {
      setUID("other-owner")
      flush()
      setVersion(2)
      flush()
      targetScope = albumDraftScope("album-one", "other-owner", 2)
    }
    const firstBefore = readLocalDraft(firstScope)
    writeLocalDraft(targetScope, {
      prompt: "Newer owned draft",
      updatedAt: Date.now() + 1,
      dirty: true,
      meta: {
        connectorRetry: {
          actionId: "different-owned-intent",
          payload: "different-payload",
        },
      },
    })
    const targetBefore = readLocalDraft(targetScope)
    fireEvent.click(staleConfirmation)
    flush()
    expect(readLocalDraft(targetScope)).toEqual(targetBefore)
    if (change !== "intent")
      expect(readLocalDraft(firstScope)).toEqual(firstBefore)
    expect(mocks.addMedia).toHaveBeenCalledOnce()
  }
)

it.each(
  (["polls", "events", "albums"] as const).flatMap((kind) =>
    [false, true].map((receiptBeforeBack) => [kind, receiptBeforeBack] as const)
  )
)(
  "refreshes the visible %s catalog when creation settles (receipt before Back=%s)",
  async (kind, receiptBeforeBack) => {
    let finish!: (value: unknown) => void
    const title = `Visible confirmed ${kind}`
    const item =
      kind === "polls"
        ? { ...poll, title }
        : kind === "events"
          ? { ...event, title }
          : { ...album.album, title }
    const catalog =
      kind === "polls"
        ? mocks.polls
        : kind === "events"
          ? mocks.events
          : mocks.albums
    const create =
      kind === "polls"
        ? mocks.createPoll
        : kind === "events"
          ? mocks.createEvent
          : mocks.createAlbum
    const label =
      kind === "polls" ? "Polls" : kind === "events" ? "Events" : "Albums"
    catalog
      .mockResolvedValueOnce({ ok: { items: [], nextCursor: "" } })
      .mockResolvedValue({ ok: { items: [item], nextCursor: "" } })
    create.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mount()
    click("Group details")
    await screen.findByText(
      "Pin a message from its message menu to keep it here."
    )
    selectCatalog(label)
    await screen.findByText(`No ${kind} in this conversation yet.`)
    createCatalogResource(kind, title)
    await waitFor(() => expect(create).toHaveBeenCalledOnce())
    const result = { ok: kind === "albums" ? { ...album, album: item } : item }
    if (receiptBeforeBack) {
      finish(result)
      await screen.findByRole("heading", { name: title })
      selectCatalog(label)
    } else {
      click("Back")
      await screen.findByText(`No ${kind} in this conversation yet.`)
      expect(catalog).toHaveBeenCalledOnce()
      finish(result)
    }
    await screen.findByRole("button", { name: title })
    expect(catalog).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
    selectCatalog(label === "Events" ? "Albums" : "Events")
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull())
    selectCatalog(label)
    await screen.findByRole("button", { name: title })
    expect(catalog).toHaveBeenCalledTimes(2)
  }
)
it.each(["vote", "rsvp", "media"] as const)(
  "refreshes only the visible affected catalog after a late %s receipt",
  async (operation) => {
    let finish!: (value: unknown) => void
    const kind =
      operation === "vote"
        ? "polls"
        : operation === "rsvp"
          ? "events"
          : "albums"
    const label =
      operation === "vote"
        ? "Polls"
        : operation === "rsvp"
          ? "Events"
          : "Albums"
    const initialTitle =
      operation === "vote"
        ? poll.title
        : operation === "rsvp"
          ? event.title
          : album.album.title
    const catalog =
      operation === "vote"
        ? mocks.polls
        : operation === "rsvp"
          ? mocks.events
          : mocks.albums
    const mutation =
      operation === "vote"
        ? mocks.vote
        : operation === "rsvp"
          ? mocks.rsvp
          : mocks.addMedia
    mutation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mount()
    click("Group details")
    await screen.findByText(
      "Pin a message from its message menu to keep it here."
    )
    selectCatalog(label)
    fireEvent.click(await screen.findByRole("button", { name: initialTitle }))
    flush()
    await screen.findByRole("heading", { name: initialTitle })
    if (operation === "vote") {
      fireEvent.click(screen.getAllByRole("radio")[0])
      flush()
      click("Vote")
    } else if (operation === "rsvp") click("Going")
    else {
      stagePhoto(imageFile())
      click("Add photos")
    }
    await waitFor(() => expect(mutation).toHaveBeenCalledOnce())
    selectCatalog(label)
    await screen.findByRole("button", { name: initialTitle })
    expect(catalog).toHaveBeenCalledOnce()
    const title = `Refreshed ${kind}`
    const updated =
      operation === "vote"
        ? { ...poll, title }
        : operation === "rsvp"
          ? { ...event, title }
          : { ...album.album, title }
    catalog.mockResolvedValue({ ok: { items: [updated], nextCursor: "" } })
    finish({
      ok: operation === "media" ? { ...album, album: updated } : updated,
    })
    await screen.findByRole("button", { name: title })
    expect(catalog).toHaveBeenCalledTimes(2)
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
    expect(mocks.pins).toHaveBeenCalledOnce()
  }
)
it.each(
  [false, true].flatMap((unpin) =>
    [false, true].map((changeView) => [unpin, changeView] as const)
  )
)(
  "refreshes pin state once on receipt (unpin=%s, changed view=%s)",
  async (unpin, changeView) => {
    let finish!: (value: unknown) => void
    const pinned = {
      id: "late-pin-row",
      messageId: "late-pin",
      text: "Late pin content",
    }
    mocks.pin.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mocks.pins.mockResolvedValue({
      ok: { items: unpin ? [pinned] : [], nextCursor: "" },
    })
    if (unpin) {
      mount()
      click("Group details")
      await screen.findByText(pinned.text)
      click("Unpin")
    } else mount({ request: request("pin", pinned.messageId) })
    await waitFor(() => expect(mocks.pin).toHaveBeenCalledOnce())
    if (changeView) {
      selectCatalog("Events")
      await screen.findByRole("button", { name: event.title })
      selectCatalog("Pins")
      await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull())
    }
    const callsBefore = mocks.pins.mock.calls.length
    mocks.pins.mockResolvedValue({
      ok: { items: unpin ? [] : [pinned], nextCursor: "" },
    })
    finish({ ok: { messageId: pinned.messageId, pinned: !unpin } })
    if (unpin)
      await screen.findByText(
        "Pin a message from its message menu to keep it here."
      )
    else await screen.findByText(pinned.text)
    expect(mocks.pins).toHaveBeenCalledTimes(callsBefore + 1)
  }
)
it("leaves a hidden catalog dirty without hijacking another visible catalog", async () => {
  let finish!: (value: unknown) => void
  const created = { ...poll, title: "Hidden created poll" }
  mocks.createPoll.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount()
  click("Group details")
  await screen.findByText(
    "Pin a message from its message menu to keep it here."
  )
  selectCatalog("Polls")
  await screen.findByRole("button", { name: poll.title })
  createCatalogResource("polls", created.title)
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  selectCatalog("Events")
  await screen.findByRole("button", { name: event.title })
  finish({ ok: created })
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Create event" })
    ).not.toBeDisabled()
  )
  expect(mocks.polls).toHaveBeenCalledOnce()
  expect(mocks.events).toHaveBeenCalledOnce()
  expect(screen.getByRole("button", { name: event.title })).toBeVisible()
  mocks.polls.mockResolvedValue({
    ok: { items: [poll, created], nextCursor: "" },
  })
  selectCatalog("Polls")
  await screen.findByRole("button", { name: created.title })
  expect(mocks.polls).toHaveBeenCalledTimes(2)
})
it("does not replace a pending detail intent with a catalog refresh after a late creation receipt", async () => {
  let finishCreate!: (value: unknown) => void
  let finishDetail!: (value: unknown) => void
  const created = {
    ...poll,
    id: "late-created-poll",
    title: "Late created poll",
  }
  mocks.createPoll.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishCreate = resolve
      })
  )
  mocks.poll.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishDetail = resolve
      })
  )
  mount()
  click("Group details")
  await screen.findByText(
    "Pin a message from its message menu to keep it here."
  )
  selectCatalog("Polls")
  await screen.findByRole("button", { name: poll.title })
  createCatalogResource("polls", created.title)
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  click("Back")
  click(poll.title)
  await waitFor(() => expect(mocks.poll).toHaveBeenCalledOnce())
  finishCreate({ ok: created })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(mocks.polls).toHaveBeenCalledOnce()
  finishDetail({ ok: poll })
  await screen.findByRole("heading", { name: poll.title })
  expect(screen.queryByRole("heading", { name: created.title })).toBeNull()
  mocks.polls.mockResolvedValue({
    ok: { items: [poll, created], nextCursor: "" },
  })
  selectCatalog("Polls")
  await screen.findByRole("button", { name: created.title })
  expect(mocks.polls).toHaveBeenCalledTimes(2)
})

it.each(
  (["poll", "event", "album"] as const).flatMap((kind) =>
    ["draft", "receipt", "error"].map((outcome) => [kind, outcome] as const)
  )
)(
  "retires a pending %s detail when Create admits a new view (%s)",
  async (kind, outcome) => {
    let finish!: (value: unknown) => void
    const value = kind === "poll" ? poll : kind === "event" ? event : album
    const title =
      kind === "album"
        ? album.album.title
        : kind === "poll"
          ? poll.title
          : event.title
    const getter =
      kind === "poll"
        ? mocks.poll
        : kind === "event"
          ? mocks.event
          : mocks.album
    const creator =
      kind === "poll"
        ? mocks.createPoll
        : kind === "event"
          ? mocks.createEvent
          : mocks.createAlbum
    const label =
      kind === "poll" ? "Polls" : kind === "event" ? "Events" : "Albums"
    const action = `Create ${kind}`
    const newTitle = `New ${kind} after pending detail`
    getter.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const created =
      kind === "album"
        ? {
            ...album,
            album: { ...album.album, id: "new-album", title: newTitle },
          }
        : { ...value, id: `new-${kind}`, title: newTitle }
    creator.mockResolvedValue({ ok: created })
    mount()
    click("Group details")
    await screen.findByText(
      "Pin a message from its message menu to keep it here."
    )
    selectCatalog(label)
    fireEvent.click(await screen.findByRole("button", { name: title }))
    flush()
    await waitFor(() => expect(getter).toHaveBeenCalledOnce())
    await screen.findByText("Loading…")
    click(action)
    input("Title", newTitle)
    if (outcome === "receipt") {
      if (kind === "poll") fillPollOptions("A", "B")
      if (kind === "event") input("Starts", "2026-12-01T12:00")
      submit(action)
      await screen.findByRole("heading", { name: newTitle })
    }
    finish(
      outcome === "error"
        ? { err: new Error("stale synthetic read") }
        : { ok: value }
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByRole("heading", { name: title })).toBeNull()
    expect(screen.queryByText("Couldn't load these group details.")).toBeNull()
    expect(mocks.error).not.toHaveBeenCalled()
    if (outcome === "receipt") {
      expect(screen.getByRole("heading", { name: newTitle })).toBeVisible()
      expect(screen.queryByRole("form", { name: action })).toBeNull()
    } else {
      expect(screen.getByRole("form", { name: action })).toBeVisible()
      expect(screen.getByLabelText("Title", { exact: true })).toHaveValue(
        newTitle
      )
      expect(creator).not.toHaveBeenCalled()
    }
    expect(screen.queryByText("Loading…")).toBeNull()
    expect(getter).toHaveBeenCalledOnce()
  }
)
it.each(["poll", "event", "album"] as const)(
  "re-admits a pending %s detail on reopen and ignores its closed-view error",
  async (kind) => {
    let finish!: (value: unknown) => void
    const getter =
      kind === "poll"
        ? mocks.poll
        : kind === "event"
          ? mocks.event
          : mocks.album
    const id =
      kind === "poll" ? poll.id : kind === "event" ? event.id : album.album.id
    const title =
      kind === "poll"
        ? poll.title
        : kind === "event"
          ? event.title
          : album.album.title
    getter.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mount({ request: request(kind, id) })
    await screen.findByText("Loading…")
    click("Close group details")
    finish({ err: new Error("closed synthetic read") })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.error).not.toHaveBeenCalled()
    click("Group details")
    await screen.findByRole("heading", { name: title })
    expect(getter).toHaveBeenCalledTimes(2)
    expect(mocks.pins).not.toHaveBeenCalled()
    expect(mocks.polls).not.toHaveBeenCalled()
    expect(mocks.events).not.toHaveBeenCalled()
    expect(mocks.albums).not.toHaveBeenCalled()
  }
)
it.each(["polls", "events", "albums"] as const)(
  "does not adopt an old %s catalog after Create and reads again on Back",
  async (kind) => {
    let finish!: (value: unknown) => void
    const catalog =
      kind === "polls"
        ? mocks.polls
        : kind === "events"
          ? mocks.events
          : mocks.albums
    const label =
      kind === "polls" ? "Polls" : kind === "events" ? "Events" : "Albums"
    const action =
      kind === "polls"
        ? "Create poll"
        : kind === "events"
          ? "Create event"
          : "Create album"
    catalog.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mount()
    click("Group details")
    await screen.findByText(
      "Pin a message from its message menu to keep it here."
    )
    selectCatalog(label)
    await screen.findByText("Loading…")
    click(action)
    input("Title", "Retained new draft")
    finish({ err: new Error("superseded catalog") })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(screen.queryByText("Loading…")).toBeNull()
    expect(screen.queryByText("Couldn't load these group details.")).toBeNull()
    expect(mocks.error).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Title", { exact: true })).toHaveValue(
      "Retained new draft"
    )
    click("Back")
    await waitFor(() => expect(catalog).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull())
    click(action)
    expect(screen.getByLabelText("Title", { exact: true })).toHaveValue(
      "Retained new draft"
    )
  }
)
it.each(["poll", "event", "album"] as const)(
  "still accepts the current %s detail read and reports a current read error",
  async (kind) => {
    const getter =
      kind === "poll"
        ? mocks.poll
        : kind === "event"
          ? mocks.event
          : mocks.album
    const id =
      kind === "poll" ? poll.id : kind === "event" ? event.id : album.album.id
    const title =
      kind === "poll"
        ? poll.title
        : kind === "event"
          ? event.title
          : album.album.title
    getter.mockResolvedValueOnce({ err: new Error("current synthetic read") })
    mount({ request: request(kind, id) })
    await screen.findByText("Couldn't load these group details.")
    expect(mocks.error).toHaveBeenCalledOnce()
    click("Try again")
    await screen.findByRole("heading", { name: title })
    expect(getter).toHaveBeenCalledTimes(2)
    expect(screen.queryByText("Loading…")).toBeNull()
  }
)
it("releases a closed album page read without adopting its stale page on reopen", async () => {
  let finish!: (value: unknown) => void
  mocks.album
    .mockResolvedValueOnce({ ok: { ...album, nextCursor: "older-media" } })
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    .mockResolvedValueOnce({ ok: album })
  mount({ request: request("album", album.album.id) })
  await screen.findByRole("heading", { name: album.album.title })
  click("Load more photos")
  await waitFor(() => expect(mocks.album).toHaveBeenCalledTimes(2))
  click("Close group details")
  click("Group details")
  expect(screen.queryByText("Loading…")).toBeNull()
  expect(
    screen.getByRole("button", { name: "Load more photos" })
  ).not.toBeDisabled()
  finish({ err: new Error("closed album page") })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(mocks.error).not.toHaveBeenCalled()
  click("Load more photos")
  await waitFor(() => expect(mocks.album).toHaveBeenCalledTimes(3))
  await waitFor(() => expect(screen.queryByText("Loading…")).toBeNull())
  expect(mocks.album.mock.calls.map((args) => args[2])).toEqual([
    undefined,
    "older-media",
    "older-media",
  ])
})

it.each(
  (["vote", "rsvp", "media"] as const).flatMap((operation) =>
    ["same", "reopened", "closed", "pending read"].map(
      (timing) => [operation, timing] as const
    )
  )
)(
  "keeps an accepted %s receipt fresh in its matching detail (%s)",
  async (operation, timing) => {
    let finish!: (value: unknown) => void
    let finishOldRead!: (value: unknown) => void
    const kind =
      operation === "vote" ? "poll" : operation === "rsvp" ? "event" : "album"
    const id =
      kind === "poll" ? poll.id : kind === "event" ? event.id : album.album.id
    const title =
      kind === "poll"
        ? poll.title
        : kind === "event"
          ? event.title
          : album.album.title
    const getter =
      kind === "poll"
        ? mocks.poll
        : kind === "event"
          ? mocks.event
          : mocks.album
    const mutation =
      operation === "vote"
        ? mocks.vote
        : operation === "rsvp"
          ? mocks.rsvp
          : mocks.addMedia
    const updated =
      operation === "vote"
        ? {
            ...poll,
            title: "Current canonical poll",
            totalVotes: 2,
            options: [
              { ...poll.options[0], votedByMe: true, voteCount: 2 },
              poll.options[1],
            ],
          }
        : operation === "rsvp"
          ? {
              ...event,
              title: "Current canonical event",
              rsvp: "going",
              goingCount: 2,
            }
          : {
              ...album,
              album: { ...album.album, title: "Current canonical album" },
              items: [
                {
                  type: "image",
                  sourceId: "new-media",
                  name: "Confirmed new photo",
                },
              ],
            }
    const updatedTitle =
      operation === "vote"
        ? "Current canonical poll"
        : operation === "rsvp"
          ? "Current canonical event"
          : "Current canonical album"
    mutation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    mount({ request: request(kind, id) })
    await screen.findByRole("heading", { name: title })
    if (operation === "vote") {
      fireEvent.click(screen.getAllByRole("radio")[0])
      flush()
      click("Vote")
    } else if (operation === "rsvp") click("Going")
    else {
      stagePhoto(imageFile())
      click("Add photos")
    }
    await waitFor(() => expect(mutation).toHaveBeenCalledOnce())
    if (timing === "reopened" || timing === "closed") {
      click("Close group details")
      if (timing === "reopened") click("Group details")
    } else if (timing === "pending read") {
      getter.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishOldRead = resolve
          })
      )
      selectCatalog(
        kind === "poll" ? "Polls" : kind === "event" ? "Events" : "Albums"
      )
      fireEvent.click(await screen.findByRole("button", { name: title }))
      flush()
      await waitFor(() => expect(getter).toHaveBeenCalledTimes(2))
    }
    getter.mockResolvedValue({ ok: updated })
    finish({
      ok:
        timing === "same"
          ? updated
          : operation === "media"
            ? { ...album, album: { ...album.album, title: "Old receipt body" } }
            : {
                ...(operation === "vote" ? poll : event),
                title: "Old receipt body",
              },
    })
    if (timing === "closed") {
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(getter).toHaveBeenCalledOnce()
      click("Group details")
    }
    await screen.findByRole("heading", { name: updatedTitle })
    expect(
      screen.queryByRole("heading", { name: "Old receipt body" })
    ).toBeNull()
    if (operation === "vote") {
      expect(screen.getAllByRole("radio")[0]).toBeChecked()
      expect(screen.getByText("2 votes")).toBeVisible()
    } else if (operation === "rsvp") {
      expect(screen.getByRole("button", { name: "Going" })).toHaveAttribute(
        "aria-pressed",
        "true"
      )
      expect(screen.getByText("2 going")).toBeVisible()
    } else {
      expect(screen.getByText("Confirmed new photo")).toBeVisible()
      expect(screen.queryByText("synthetic.png")).toBeNull()
      expect(
        screen.queryByText("Attach these photos again to finish your upload:")
      ).toBeNull()
    }
    expect(getter).toHaveBeenCalledTimes(
      timing === "same" ? 1 : timing === "pending read" ? 3 : 2
    )
    if (timing === "pending read") {
      finishOldRead({
        ok: operation === "vote" ? poll : operation === "rsvp" ? event : album,
      })
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(screen.getByRole("heading", { name: updatedTitle })).toBeVisible()
    }
    expect(mutation).toHaveBeenCalledOnce()
  }
)
it.each(["vote", "rsvp", "media"] as const)(
  "does not hijack another same-kind resource after a late %s receipt",
  async (operation) => {
    let finish!: (value: unknown) => void
    const kind =
      operation === "vote" ? "poll" : operation === "rsvp" ? "event" : "album"
    const id =
      kind === "poll" ? poll.id : kind === "event" ? event.id : album.album.id
    const title =
      kind === "poll"
        ? poll.title
        : kind === "event"
          ? event.title
          : album.album.title
    const getter =
      kind === "poll"
        ? mocks.poll
        : kind === "event"
          ? mocks.event
          : mocks.album
    const mutation =
      operation === "vote"
        ? mocks.vote
        : operation === "rsvp"
          ? mocks.rsvp
          : mocks.addMedia
    mutation.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve
        })
    )
    const [target, setTarget] = createSignal(request(kind, id))
    render(() => (
      <GroupMeConversationTools
        sessionId="chat-a"
        canWrite
        request={target()}
      />
    ))
    await screen.findByRole("heading", { name: title })
    if (operation === "vote") {
      fireEvent.click(screen.getAllByRole("radio")[0])
      flush()
      click("Vote")
    } else if (operation === "rsvp") click("Going")
    else {
      stagePhoto(imageFile())
      click("Add photos")
    }
    await waitFor(() => expect(mutation).toHaveBeenCalledOnce())
    const other =
      kind === "album"
        ? {
            ...album,
            album: {
              ...album.album,
              id: "another-album",
              title: "Another resource",
            },
          }
        : {
            ...(kind === "poll" ? poll : event),
            id: `another-${kind}`,
            title: "Another resource",
          }
    getter.mockResolvedValue({ ok: other })
    setTarget(request(kind, `another-${kind}`))
    flush()
    await screen.findByRole("heading", { name: "Another resource" })
    finish({ ok: kind === "poll" ? poll : kind === "event" ? event : album })
    await waitFor(() => expect(screen.queryByText("Saving…")).toBeNull())
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(
      screen.getByRole("heading", { name: "Another resource" })
    ).toBeVisible()
    expect(getter).toHaveBeenCalledTimes(2)
    expect(mutation).toHaveBeenCalledOnce()
  }
)
it.each([false, true])(
  "keeps album pagination and staged files independent (select photos=%s)",
  async (selectPhotos) => {
    let finish!: (value: unknown) => void
    mocks.album
      .mockResolvedValueOnce({ ok: { ...album, nextCursor: "older" } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          })
      )
    mount({ request: request("album", album.album.id) })
    await screen.findByRole("heading", { name: album.album.title })
    click("Load more photos")
    await waitFor(() => expect(mocks.album).toHaveBeenCalledTimes(2))
    if (selectPhotos) stagePhoto(imageFile([4, 5, 6], "retained-new.png"))
    finish({
      ok: {
        ...album,
        items: [
          {
            type: "image",
            sourceId: "older-media",
            name: "Older canonical photo",
          },
        ],
      },
    })
    await screen.findByText("Older canonical photo")
    expect(screen.queryByText("Loading…")).toBeNull()
    if (selectPhotos) {
      expect(screen.getByText("retained-new.png")).toBeVisible()
      expect(
        screen.getByRole("button", { name: "Add photos" })
      ).not.toBeDisabled()
      click("Add photos")
      await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
      expect(
        mocks.addMedia.mock.calls[0][2].map((file: File) => file.name)
      ).toEqual(["retained-new.png"])
    } else expect(mocks.addMedia).not.toHaveBeenCalled()
    expect(mocks.album).toHaveBeenCalledTimes(2)
  }
)
it("refreshes a reopened newly-created detail without needing its original reference", async () => {
  let finish!: (value: unknown) => void
  mocks.vote.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  mount()
  await beginPoll()
  input("Title", "Synthetic lunch")
  fillPollOptions("A", "B")
  submit("Create poll")
  await screen.findByRole("heading", { name: poll.title })
  expect(mocks.poll).not.toHaveBeenCalled()
  fireEvent.click(screen.getAllByRole("radio")[0])
  flush()
  click("Vote")
  await waitFor(() => expect(mocks.vote).toHaveBeenCalledOnce())
  click("Close group details")
  click("Group details")
  mocks.poll.mockResolvedValue({ ok: { ...poll, totalVotes: 4 } })
  finish({ ok: poll })
  await screen.findByText("4 votes")
  expect(mocks.poll).toHaveBeenCalledOnce()
})

it.each(["type", "count", "bytes", "empty", "accepted"] as const)(
  "changes an armed album abandonment only for an accepted file selection: %s",
  async (selection) => {
    mocks.addMedia.mockResolvedValueOnce({
      err: new Error("synthetic uncertain upload"),
    })
    mount({ request: request("album", album.album.id) })
    await screen.findByText("No photos in this album yet.")
    stagePhoto(imageFile([1, 2, 3], "original-uncertain.png"))
    click("Add photos")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
    const originalID = mocks.addMedia.mock.calls[0][3]
    click("Remove selected photos")
    const original = readLocalDraft(albumDraftScope())
    click("Start a different upload")
    expect(
      screen.getByRole("button", { name: "Continue with a new upload" })
    ).toBeVisible()
    const incoming =
      selection === "type"
        ? [new File(["synthetic"], "rejected.txt", { type: "text/plain" })]
        : selection === "count"
          ? Array.from({ length: 11 }, (_, i) =>
              imageFile([i], `rejected-${i}.png`)
            )
          : selection === "empty"
            ? []
            : [imageFile([8, 8, 8], "replacement.png")]
    if (selection === "bytes")
      Object.defineProperty(incoming[0], "size", { value: 91 * 1024 * 1024 })
    fireEvent.change(screen.getByLabelText("Photos to add"), {
      target: { files: incoming },
    })
    flush()
    expect(mocks.addMedia).toHaveBeenCalledOnce()
    expect(readLocalDraft(albumDraftScope())).toEqual(original)
    if (selection === "accepted") {
      expect(
        screen.queryByRole("button", { name: "Continue with a new upload" })
      ).toBeNull()
      expect(
        screen.getByRole("button", { name: "Start a different upload" })
      ).toBeVisible()
      expect(screen.getByText("replacement.png")).toBeVisible()
      click("Start a different upload")
    } else
      expect(
        screen.getByRole("button", { name: "Continue with a new upload" })
      ).toBeVisible()
    click("Continue with a new upload")
    await waitFor(() =>
      expect(
        readLocalDraft(albumDraftScope())?.meta?.connectorRetry
      ).toBeUndefined()
    )
    expect(mocks.addMedia).toHaveBeenCalledOnce()
    if (selection !== "accepted")
      stagePhoto(imageFile([8, 8, 8], "replacement.png"))
    click("Add photos")
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
    expect(mocks.addMedia.mock.calls[1][3]).not.toBe(originalID)
    expect(
      mocks.addMedia.mock.calls[1][2].map((file: File) => file.name)
    ).toEqual(["replacement.png"])
  }
)

const constrainDraftStorage = (extraCharacters = 32) => {
  const backing = localStorage
  const usage = () =>
    Array.from({ length: backing.length }, (_, i) => backing.key(i)!).reduce(
      (total, key) => total + key.length + (backing.getItem(key)?.length ?? 0),
      0
    )
  const limit = usage() + extraCharacters
  vi.stubGlobal("localStorage", {
    get length() {
      return backing.length
    },
    key: (index: number) => backing.key(index),
    getItem: (key: string) => backing.getItem(key),
    setItem: (key: string, value: string) => {
      const old = backing.getItem(key)
      if (
        usage() +
          (old === null ? key.length : 0) +
          value.length -
          (old?.length ?? 0) >
        limit
      )
        throw new DOMException("QuotaExceededError")
      backing.setItem(key, value)
    },
    removeItem: (key: string) => backing.removeItem(key),
  })
}
it.each([false, true])(
  "keeps an uncertain album's original action after selecting another album's photos (quota=%s)",
  async (quota) => {
    mocks.addMedia.mockResolvedValueOnce({
      err: new Error("synthetic provider committed, response lost"),
    })
    mocks.album.mockImplementation((_scope, id) =>
      Promise.resolve({
        ok: { ...album, album: { ...album.album, id, title: `Album ${id}` } },
      })
    )
    const [target, setTarget] = createSignal(request("album", "album-one"))
    render(() => (
      <GroupMeConversationTools
        sessionId="chat-a"
        canWrite
        request={target()}
      />
    ))
    await screen.findByRole("heading", { name: "Album album-one" })
    const originalPhoto = imageFile([1, 2, 3], "original.png")
    stagePhoto(originalPhoto)
    click("Add photos")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
    const originalID = mocks.addMedia.mock.calls[0][3]
    const original = readLocalDraft(albumDraftScope())
    if (quota) constrainDraftStorage()
    setTarget(request("album", "album-two"))
    flush()
    await screen.findByRole("heading", { name: "Album album-two" })
    const nextPhoto = imageFile([7, 8, 9], "new.jpeg")
    Object.defineProperty(nextPhoto, "type", { value: "image/jpeg" })
    stagePhoto(nextPhoto)
    const afterSelection = readLocalDraft(albumDraftScope())
    const durabilityWarning = !!screen.queryByText(
      "Your changes couldn't be saved on this device. Keep this page open."
    )
    // Storage becomes available again before an explicit retry. Eviction must
    // not have erased the original operation while the quota was exhausted.
    vi.unstubAllGlobals()
    setTarget(request("album", "album-one"))
    flush()
    await screen.findByRole("heading", { name: "Album album-one" })
    click("Add photos")
    await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
    // Complete the actual retry path before assertions: old eviction generated
    // a second logical operation for these same provider-committed bytes.
    expect(mocks.addMedia.mock.calls[1][3]).toBe(originalID)
    expect(mocks.addMedia.mock.calls[1][2]).toEqual([originalPhoto])
    expect(afterSelection).toEqual(original)
    expect(durabilityWarning).toBe(quota)
  }
)
it("does not dispatch a new album upload when quota can only evict an unresolved operation", async () => {
  mocks.addMedia.mockResolvedValueOnce({
    err: new Error("synthetic uncertain original upload"),
  })
  mocks.album.mockImplementation((_scope, id) =>
    Promise.resolve({
      ok: { ...album, album: { ...album.album, id, title: `Album ${id}` } },
    })
  )
  const [target, setTarget] = createSignal(request("album", "album-one"))
  render(() => (
    <GroupMeConversationTools sessionId="chat-a" canWrite request={target()} />
  ))
  await screen.findByRole("heading", { name: "Album album-one" })
  stagePhoto(imageFile())
  click("Add photos")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  const original = readLocalDraft(albumDraftScope())
  constrainDraftStorage()
  setTarget(request("album", "album-two"))
  flush()
  await screen.findByRole("heading", { name: "Album album-two" })
  stagePhoto(imageFile([4, 5, 6], "new.png"))
  click("Add photos")
  const failure =
    "Your changes couldn't be saved on this device. Try again before submitting."
  await waitFor(() =>
    expect(
      mocks.addMedia.mock.calls.length > 1 || !!screen.queryByText(failure)
    ).toBe(true)
  )
  expect(mocks.addMedia).toHaveBeenCalledOnce()
  expect(screen.getByText(failure)).toBeVisible()
  expect(readLocalDraft(albumDraftScope())).toEqual(original)
})

it.each([1, 2])(
  "renders the poll total with the correct vote label for %s",
  async (count) => {
    mocks.poll.mockResolvedValue({ ok: { ...poll, totalVotes: count } })
    mount({ request: request("poll", "poll-one") })
    expect(
      await screen.findByText(`${count} ${count === 1 ? "vote" : "votes"}`)
    ).toBeVisible()
    expect(
      screen.queryByText(`${count} ${count === 1 ? "votes" : "vote"}`)
    ).toBeNull()
    expect(mocks.vote).not.toHaveBeenCalled()
  }
)

for (const entry of creationCases) {
  it(`retains uncertain ${entry.label} identity through the real composer account-pruning effect`, async () => {
    const [account, setAccount] = createSignal({
      uid: "tools-owner",
      version: 1,
    })
    mocks.userSource = () => ({ uid: account().uid })
    mocks.versionSource = () => account().version
    entry.mock.mockResolvedValue({
      err: new Error("Provider accepted; receipt lost"),
    })
    const client = new QueryClient()
    const AccountPruner = () => {
      useComposerDraft({
        agentID: () => "private-account-pruning-probe",
        kgID: () => null,
        localOnly: true,
        enabled: () => false,
      })
      return null
    }
    render(() => (
      <QueryClientProvider client={client}>
        <AccountPruner />
        <GroupMeConversationTools sessionId="chat-a" canWrite />
      </QueryClientProvider>
    ))
    await beginCreation(entry)
    fillCreation(entry.kind)
    submit(`Create ${entry.label}`)
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
    const original = creationAction(entry, 0)
    const oldScope = {
      accountVersion: 1,
      uid: "tools-owner",
      agentID: `__groupme-tools__:chat-a:create:${entry.kind}`,
      kgID: null,
      localOnly: true,
    }
    expect(readLocalDraft(oldScope)?.meta?.connectorSend?.actionId).toBe(
      original
    )
    setAccount({ uid: "another-owner", version: 2 })
    flush()
    await waitFor(() => expect(readLocalDraft(oldScope)).toBeNull())
    setAccount({ uid: "tools-owner", version: 3 })
    flush()
    await beginCreation(entry)
    fillCreation(entry.kind)
    submit(`Create ${entry.label}`)
    await waitFor(() => expect(entry.mock).toHaveBeenCalledTimes(2))
    expect(creationAction(entry, 1)).toBe(original)
    client.clear()
  })

  it(`retires a confirmed ${entry.label} identity when storage refuses removals but permits writes`, async () => {
    mount()
    await beginCreation(entry)
    fillCreation(entry.kind)
    const backing = localStorage
    vi.stubGlobal("localStorage", {
      get length() {
        return backing.length
      },
      key: (index: number) => backing.key(index),
      getItem: (key: string) => backing.getItem(key),
      setItem: (key: string, value: string) => backing.setItem(key, value),
      removeItem: () => {
        throw new Error("Synthetic remove refusal")
      },
      clear: () => backing.clear(),
    })
    submit(`Create ${entry.label}`)
    await waitFor(() => expect(entry.mock).toHaveBeenCalledOnce())
    const first = creationAction(entry, 0)
    await waitFor(() =>
      expect(
        screen.queryByRole("form", { name: `Create ${entry.label}` })
      ).toBeNull()
    )
    fireEvent.click(
      screen
        .getAllByRole("button", {
          name: entry.kind[0].toUpperCase() + entry.kind.slice(1),
        })
        .find((button) => button.getAttribute("aria-current") === "page")!
    )
    flush()
    await screen.findByRole("button", { name: `Create ${entry.label}` })
    click(`Create ${entry.label}`)
    expect(screen.getByLabelText("Title")).toHaveValue("")
    fillCreation(entry.kind)
    submit(`Create ${entry.label}`)
    await waitFor(() => expect(entry.mock).toHaveBeenCalledTimes(2))
    expect(creationAction(entry, 1)).not.toBe(first)
  })
}

it("keeps a known accepted creation fenced when durable receipt confirmation fails", async () => {
  mount()
  await beginPoll()
  fillCreation("polls")
  const originalPut = FakeObjectStore.prototype.put
  const blocked = vi
    .spyOn(FakeObjectStore.prototype, "put")
    .mockImplementation(function (
      this: IDBObjectStore,
      value: unknown,
      key?: IDBValidKey
    ) {
      if ((value as { confirmed?: boolean }).confirmed)
        throw new Error("Synthetic receipt storage refusal")
      return originalPut.call(this, value, key)
    })
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledOnce())
  const first = mocks.createPoll.mock.calls[0][1].actionId
  await screen.findByText(
    "Saved. Keep this page open and try again to confirm before making another change."
  )
  expect(screen.getByRole("form", { name: "Create poll" })).toBeVisible()
  blocked.mockRestore()
  submit("Create poll")
  await waitFor(() => expect(mocks.createPoll).toHaveBeenCalledTimes(2))
  expect(mocks.createPoll.mock.calls[1][1].actionId).toBe(first)
  await waitFor(() =>
    expect(screen.queryByRole("form", { name: "Create poll" })).toBeNull()
  )
})

it("retains an uncertain album upload across the real account-pruning effect and reselected identical bytes", async () => {
  const [account, setAccount] = createSignal({ uid: "tools-owner", version: 1 })
  mocks.userSource = () => ({ uid: account().uid })
  mocks.versionSource = () => account().version
  const [target, setTarget] = createSignal(request("album", "album-one"))
  mocks.addMedia.mockResolvedValue({
    err: new Error("Upload accepted; receipt lost"),
  })
  const client = new QueryClient()
  const AccountPruner = () => {
    useComposerDraft({
      agentID: () => "private-account-pruning-probe",
      kgID: () => null,
      localOnly: true,
      enabled: () => false,
    })
    return null
  }
  render(() => (
    <QueryClientProvider client={client}>
      <AccountPruner />
      <GroupMeConversationTools
        sessionId="chat-a"
        canWrite
        request={target()}
      />
    </QueryClientProvider>
  ))
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile([1, 2, 3], "same-owned-photo.png"))
  click("Add photos")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  const original = mocks.addMedia.mock.calls[0][3]
  const oldScope = albumDraftScope()
  expect(readLocalDraft(oldScope)?.meta?.connectorSend?.actionId).toBe(original)
  setAccount({ uid: "another-owner", version: 2 })
  flush()
  await waitFor(() => expect(readLocalDraft(oldScope)).toBeNull())
  setAccount({ uid: "tools-owner", version: 3 })
  flush()
  setTarget({ ...request("album", "album-one"), accountVersion: 3 })
  flush()
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile([1, 2, 3], "same-owned-photo.png"))
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
  expect(mocks.addMedia.mock.calls[1][3]).toBe(original)
  client.clear()
})

it("starts a deliberately new operation for identical album bytes only after confirmed abandonment", async () => {
  mocks.addMedia.mockResolvedValue({
    err: new Error("Synthetic uncertain upload"),
  })
  mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  const file = imageFile([1, 2, 3], "same-photo.png")
  stagePhoto(file)
  click("Add photos")
  await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
  const first = mocks.addMedia.mock.calls[0][3]
  click("Remove selected photos")
  stagePhoto(file)
  click("Start a different upload")
  click("Continue with a new upload")
  await waitFor(() =>
    expect(
      readLocalDraft(albumDraftScope())?.meta?.connectorRetry
    ).toBeUndefined()
  )
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledTimes(2))
  expect(mocks.addMedia.mock.calls[1][3]).not.toBe(first)
  expect(mocks.addMedia.mock.calls[1][2]).toEqual([file])
})

it("preserves another tab's new album batch after a delayed old upload receipt", async () => {
  let finish!: (result: unknown) => void
  mocks.addMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve
      })
  )
  let view = mount({ request: request("album", "album-one") })
  await screen.findByText("No photos in this album yet.")
  stagePhoto(imageFile([1, 2, 3], "old-pending-batch.png"))
  click("Add photos")
  await waitFor(() => expect(mocks.addMedia).toHaveBeenCalledOnce())
  const scope = albumDraftScope()
  const original = readLocalDraft(scope)!
  const previous = original.meta!.connectorRetry!
  const actual = await vi.importActual<
    typeof import("@/lib/groupMeToolIntents")
  >("@/lib/groupMeToolIntents")
  const old = await actual.beginGroupMeToolIntent(
    scope,
    previous.payload,
    previous.actionId
  )
  expect(await actual.confirmGroupMeToolIntent(old)).toBe(true)
  const payload = JSON.stringify({
    albumId: "album-one",
    files: ["different-batch"],
  })
  const next = await actual.beginGroupMeToolIntent(scope, payload)
  writeLocalDraft(scope, {
    ...original,
    prompt: "New batch from another tab",
    updatedAt: original.updatedAt + 1,
    meta: {
      composerMode: "thread",
      attachments: [
        { name: "new-pending-batch.png", size: 4, type: "image/png" },
      ],
      connectorSend: { actionId: next.actionId, payload },
      connectorRetry: { actionId: next.actionId, payload },
    },
  })
  const newer = readLocalDraft(scope)
  finish({ ok: album })
  await waitFor(() =>
    expect(screen.queryByText("old-pending-batch.png")).toBeNull()
  )
  expect(readLocalDraft(scope)).toEqual(newer)
  expect(mocks.addMedia).toHaveBeenCalledOnce()
  view.unmount()
  view = mount({ request: request("album", "album-one") })
  await screen.findByText(/Attach these photos again/)
  expect(screen.getByText(/new-pending-batch\.png/)).toBeVisible()
  expect(readLocalDraft(scope)).toEqual(newer)
  expect((await actual.beginGroupMeToolIntent(scope, payload)).actionId).toBe(
    next.actionId
  )
})

it.each(["admission", "confirmation"] as const)(
  "preserves another tab's new album batch during deferred abandonment %s",
  async (boundary) => {
    mocks.addMedia.mockResolvedValue({
      err: new Error("Uncertain original upload"),
    })
    let view = mount({ request: request("album", "album-one") })
    await screen.findByText("No photos in this album yet.")
    stagePhoto(imageFile([1, 2, 3], "original-batch.png"))
    click("Add photos")
    await waitFor(() => expect(mocks.error).toHaveBeenCalledOnce())
    const scope = albumDraftScope()
    const original = readLocalDraft(scope)!
    const originalIntent = original.meta!.connectorRetry!
    let release!: () => void
    const pause = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    if (boundary === "admission") mocks.admissionPause = pause
    else mocks.confirmationPause = pause
    click("Start a different upload")
    click("Continue with a new upload")
    await waitFor(() => expect(pause).toHaveBeenCalledOnce())
    // A second tab explicitly retires A, then starts an uncertain different B.
    // Its private record changes without invalidating this view's memoized intent.
    const actual = await vi.importActual<
      typeof import("@/lib/groupMeToolIntents")
    >("@/lib/groupMeToolIntents")
    const old = await actual.beginGroupMeToolIntent(
      scope,
      originalIntent.payload,
      originalIntent.actionId
    )
    expect(await actual.confirmGroupMeToolIntent(old)).toBe(true)
    const payload = JSON.stringify({
      albumID: "album-one",
      photos: ["new-batch"],
    })
    const next = await actual.beginGroupMeToolIntent(scope, payload)
    expect(next.actionId).not.toBe(originalIntent.actionId)
    writeLocalDraft(scope, {
      ...original,
      prompt: "Newer batch note",
      updatedAt: original.updatedAt + 1,
      meta: {
        composerMode: "thread",
        attachments: [{ name: "new-batch.png", size: 4, type: "image/png" }],
        connectorSend: { actionId: next.actionId, payload },
        connectorRetry: { actionId: next.actionId, payload },
      },
    })
    const newer = readLocalDraft(scope)
    release()
    await waitFor(() =>
      expect(
        screen.getByRole("button", {
          name: "Add photos",
        })
      ).not.toBeDisabled()
    )
    expect(readLocalDraft(scope)).toEqual(newer)
    expect(mocks.addMedia).toHaveBeenCalledOnce()
    view.unmount()
    view = mount({ request: request("album", "album-one") })
    await screen.findByText(/Attach these photos again/)
    expect(screen.getByText(/new-batch\.png/)).toBeVisible()
    expect(readLocalDraft(scope)).toEqual(newer)
    expect((await actual.beginGroupMeToolIntent(scope, payload)).actionId).toBe(
      next.actionId
    )
  }
)

it.each([
  "form-edit",
  "another-tab",
  "same-value",
  "ABA",
  "another-tab-same-value",
] as const)(
  "preserves a newer draft during deferred durable admission: %s",
  async (change) => {
    let release!: () => void
    const pause = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          release = resolve
        })
    )
    mocks.admissionPause = pause
    let view = mount()
    await beginPoll()
    input("Title", "Clicked poll A")
    fillPollOptions("A", "B")
    submit("Create poll")
    await waitFor(() => expect(pause).toHaveBeenCalledOnce())
    const scope = {
      uid: "tools-owner",
      accountVersion: 1,
      agentID: "__groupme-tools__:chat-a:create:polls",
      kgID: null,
      localOnly: true,
    }
    const expectedTitle = [
      "same-value",
      "ABA",
      "another-tab-same-value",
    ].includes(change)
      ? "Clicked poll A"
      : "Newer poll B"
    if (change === "form-edit") input("Title", expectedTitle)
    else if (change === "same-value") input("Title", "Clicked poll A")
    else if (change === "ABA") {
      input("Title", "Intermediate edit")
      input("Title", "Clicked poll A")
    } else {
      const stored = readLocalDraft(scope)!
      writeLocalDraft(scope, {
        ...stored,
        prompt: JSON.stringify({
          ...JSON.parse(stored.prompt),
          title: expectedTitle,
        }),
        updatedAt: stored.updatedAt + 1,
      })
    }
    const newer = readLocalDraft(scope)
    release()
    await waitFor(() => {
      const submit = screen.queryByRole("button", {
        name: "Create poll",
      }) as HTMLButtonElement | null
      expect(
        mocks.createPoll.mock.calls.length > 0 || (!!submit && !submit.disabled)
      ).toBe(true)
    })
    expect(mocks.createPoll).not.toHaveBeenCalled()
    expect(readLocalDraft(scope)).toEqual(newer)
    view.unmount()
    view = mount()
    await beginPoll()
    expect(screen.getByLabelText("Title")).toHaveValue(expectedTitle)
  }
)

it("preserves a restored event's displayed timezone after traveling to another device zone", async () => {
  vi.stubEnv("TZ", "America/New_York")
  expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(
    "America/New_York"
  )
  let view = mount()
  await beginCreation(creationCases[1])
  input("Title", "Travel-safe event")
  input("Starts", "2026-12-01T12:00")
  input("Ends (optional)", "2026-12-01T13:00")
  view.unmount()
  vi.stubEnv("TZ", "America/Los_Angeles")
  expect(new Date("2026-12-01T12:00").toISOString()).toBe(
    "2026-12-01T20:00:00.000Z"
  )
  view = mount()
  await beginCreation(creationCases[1])
  expect(screen.getByText("Eastern Time")).toBeVisible()
  expect(screen.queryByText(/America\/New_York/)).toBeNull()
  submit("Create event")
  await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
  expect(mocks.createEvent.mock.calls[0][1]).toMatchObject({
    startsAt: "2026-12-01T17:00:00.000Z",
    endsAt: "2026-12-01T18:00:00.000Z",
    timeZone: "America/New_York",
  })
})

it("restores both reminder choices and sends their original durations", async () => {
  let view = mount()
  await beginCreation(creationCases[1])
  input("Title", "Reminder choices")
  input("Starts", "2026-12-01T12:00")
  fireEvent.change(screen.getByRole("combobox", { name: "Reminder" }), {
    target: { value: "0" },
  })
  flush()
  fireEvent.change(screen.getByRole("combobox", { name: "Second reminder" }), {
    target: { value: "10080" },
  })
  flush()
  view.unmount()
  view = mount()
  await beginCreation(creationCases[1])
  expect(screen.getByRole("combobox", { name: "Reminder" })).toHaveValue("0")
  expect(screen.getByRole("combobox", { name: "Second reminder" })).toHaveValue(
    "10080"
  )
  expect(screen.queryByPlaceholderText("15, 60")).toBeNull()
  submit("Create event")
  await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
  expect(mocks.createEvent.mock.calls[0][1].reminders).toEqual([0, 604800])
  view.unmount()
})

it("describes an all-day event by its local date without exposing midnight endpoints", async () => {
  mocks.event.mockResolvedValue({
    ok: {
      ...event,
      startsAt: "2026-11-01T00:00:00-04:00",
      endsAt: "2026-11-02T00:00:00-05:00",
      timeZone: "America/New_York",
      isAllDay: true,
    },
  })
  mount({ request: request("event", event.id) })
  await screen.findByText("Synthetic meeting")
  const date = screen.getByText(/All day/)
  expect(date).toHaveTextContent("Nov 1, 2026 · All day")
  expect(date).not.toHaveTextContent(/Nov 2|12:00|00:00/)
})

it.each(["America/Los_Angeles", "America/New_York"])(
  "labels a timed event's zone only when it differs from the viewer in %s",
  async (viewerZone) => {
    vi.stubEnv("TZ", viewerZone)
    expect(Intl.DateTimeFormat().resolvedOptions().timeZone).toBe(viewerZone)
    mocks.event.mockResolvedValue({
      ok: {
        ...event,
        startsAt: "2026-12-01T14:00:00Z",
        endsAt: "2026-12-01T15:00:00Z",
        timeZone: "America/New_York",
      },
    })
    mount({ request: request("event", event.id) })
    await screen.findByRole("heading", { name: "Synthetic meeting" })
    const date = screen.getByText(/9:00/)
    expect(date).toHaveTextContent("10:00")
    if (viewerZone === "America/Los_Angeles")
      expect(date).toHaveTextContent("· Eastern Time")
    else expect(date).not.toHaveTextContent("Eastern Time")
    expect(screen.queryByText(/America\/New_York/)).toBeNull()
  }
)

it.each([false, true])(
  "labels a poll's closing date (closed=%s)",
  async (closed) => {
    mocks.poll.mockResolvedValue({
      ok: { ...poll, closed, expiresAt: "2026-12-01T12:34:56Z" },
    })
    mount({ request: request("poll", poll.id) })
    await screen.findByRole("heading", { name: "Synthetic lunch" })
    const metadata = screen.getByText(closed ? /Closed / : /Closes /)
    expect(metadata).toHaveTextContent("2026")
    expect(metadata).not.toHaveTextContent(":56")
  }
)

it("uses a member label instead of showing a raw sender ID on a pin", async () => {
  mocks.pins.mockResolvedValue({
    ok: {
      items: [
        {
          id: "id-only-pin",
          messageId: "outside",
          senderName: "",
          senderId: "21392859",
          text: "A pinned message",
          sentAt: "2026-10-23T12:00:00Z",
          attachments: [],
        },
      ],
      nextCursor: "",
    },
  })
  mount()
  click("Group details")
  await screen.findByText("A pinned message")
  click("A pinned message")
  expect(screen.getByText(/GroupMe member/)).toBeVisible()
  expect(screen.queryByText(/21392859/)).toBeNull()
})

it.each([
  [
    "2026-11-01",
    "2026-11-01",
    "2026-11-01T04:00:00.000Z",
    "2026-11-02T05:00:00.000Z",
  ],
  [
    "2026-03-08",
    "2026-03-10",
    "2026-03-08T05:00:00.000Z",
    "2026-03-11T04:00:00.000Z",
  ],
])(
  "sends an inclusive all-day date range across DST",
  async (start, end, startsAt, endsAt) => {
    vi.stubEnv("TZ", "America/New_York")
    mount()
    await beginCreation(creationCases[1])
    input("Title", "All-day calendar dates")
    fireEvent.click(screen.getByRole("checkbox", { name: "All-day event" }))
    flush()
    expect(screen.getByLabelText("Starts", { exact: true })).toHaveAttribute(
      "type",
      "date"
    )
    input("Starts", start)
    input("Ends (optional)", end)
    submit("Create event")
    await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
    expect(mocks.createEvent.mock.calls[0][1]).toMatchObject({
      startsAt,
      endsAt,
      isAllDay: true,
      timeZone: "America/New_York",
    })
  }
)

it("keeps a timed draft while switching to all-day dates and back", async () => {
  mount()
  await beginCreation(creationCases[1])
  input("Title", "Preserved timed draft")
  input("Starts", "2026-12-01T12:45")
  input("Ends (optional)", "2026-12-01T13:45")
  const toggle = () => {
    fireEvent.click(screen.getByRole("checkbox", { name: "All-day event" }))
    flush()
  }
  toggle()
  expect(screen.getByLabelText("Starts", { exact: true })).toHaveValue(
    "2026-12-01"
  )
  expect(screen.getByLabelText("Ends (optional)")).toHaveValue("2026-12-01")
  input("Starts", "2026-12-04")
  input("Ends (optional)", "2026-12-05")
  toggle()
  expect(screen.getByLabelText("Starts", { exact: true })).toHaveValue(
    "2026-12-01T12:45"
  )
  expect(screen.getByLabelText("Ends (optional)")).toHaveValue(
    "2026-12-01T13:45"
  )
  toggle()
  expect(screen.getByLabelText("Starts", { exact: true })).toHaveValue(
    "2026-12-04"
  )
  expect(screen.getByLabelText("Ends (optional)")).toHaveValue("2026-12-05")
})

it.each([
  ["2030-01-03T00:00", "2030-01-02", "2030-01-03T00:00:00.000Z"],
  ["2030-01-03T00:00:00", "2030-01-02", "2030-01-03T00:00:00.000Z"],
  ["2030-01-03T00:00:00.0", "2030-01-02", "2030-01-03T00:00:00.000Z"],
  ["2030-01-03T00:00:00.00", "2030-01-02", "2030-01-03T00:00:00.000Z"],
  ["2030-01-03T00:00:00.000", "2030-01-02", "2030-01-03T00:00:00.000Z"],
  ["2030-01-03T00:00:00.001", "2030-01-03", "2030-01-04T00:00:00.000Z"],
  ["2030-01-03T00:01", "2030-01-03", "2030-01-04T00:00:00.000Z"],
])(
  "converts a timed draft end %s to its inclusive all-day date",
  async (timedEnd, inclusiveEnd, exclusiveEnd) => {
    const scope = {
      accountVersion: 1,
      uid: "tools-owner",
      agentID: "__groupme-tools__:chat-a:create:events",
      kgID: null,
      localOnly: true,
    }
    writeLocalDraft(scope, {
      prompt: JSON.stringify({
        title: "Midnight boundary",
        startsAt: "2030-01-01T10:00",
        endsAt: timedEnd,
        timeZone: "UTC",
        isAllDay: false,
      }),
      updatedAt: Date.now(),
      dirty: true,
    })
    mount()
    await beginCreation(creationCases[1])
    const toggle = () => {
      fireEvent.click(screen.getByRole("checkbox", { name: "All-day event" }))
      flush()
    }
    toggle()
    expect(screen.getByLabelText("Starts", { exact: true })).toHaveValue(
      "2030-01-01"
    )
    expect(screen.getByLabelText("Ends (optional)")).toHaveValue(inclusiveEnd)
    toggle()
    expect(JSON.parse(readLocalDraft(scope)!.prompt)).toMatchObject({
      startsAt: "2030-01-01T10:00",
      endsAt: timedEnd,
    })
    toggle()
    submit("Create event")
    await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
    expect(mocks.createEvent.mock.calls[0][1]).toMatchObject({
      startsAt: "2030-01-01T00:00:00.000Z",
      endsAt: exclusiveEnd,
      isAllDay: true,
    })
  }
)

it("restores a legacy all-day draft with its original exclusive provider end", async () => {
  vi.stubEnv("TZ", "America/Los_Angeles")
  writeLocalDraft(
    {
      accountVersion: 1,
      uid: "tools-owner",
      agentID: "__groupme-tools__:chat-a:create:events",
      kgID: null,
      localOnly: true,
    },
    {
      prompt: JSON.stringify({
        title: "Restored all-day draft",
        startsAt: "2026-11-01T00:00",
        endsAt: "2026-11-02T00:00",
        timeZone: "America/New_York",
        isAllDay: true,
      }),
      updatedAt: Date.now(),
      dirty: true,
    }
  )
  mount()
  await beginCreation(creationCases[1])
  expect(screen.getByLabelText("Starts", { exact: true })).toHaveValue(
    "2026-11-01"
  )
  expect(screen.getByLabelText("Ends (optional)")).toHaveValue("2026-11-01")
  expect(screen.getByText("Eastern Time")).toBeVisible()
  submit("Create event")
  await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
  expect(mocks.createEvent.mock.calls[0][1]).toMatchObject({
    startsAt: "2026-11-01T04:00:00.000Z",
    endsAt: "2026-11-02T05:00:00.000Z",
    isAllDay: true,
    timeZone: "America/New_York",
  })
})

it("leaves an all-day end optional and rejects an earlier last day", async () => {
  mount()
  await beginCreation(creationCases[1])
  input("Title", "One-day event")
  fireEvent.click(screen.getByRole("checkbox", { name: "All-day event" }))
  flush()
  input("Starts", "2026-12-02")
  input("Ends (optional)", "2026-12-01")
  submit("Create event")
  expect(screen.getByRole("alert")).toHaveTextContent(
    "Choose an end date on or after the start date."
  )
  expect(mocks.createEvent).not.toHaveBeenCalled()
  input("Ends (optional)", "")
  submit("Create event")
  await waitFor(() => expect(mocks.createEvent).toHaveBeenCalledOnce())
  expect(mocks.createEvent.mock.calls[0][1]).not.toHaveProperty("endsAt")
})
