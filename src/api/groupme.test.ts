import { beforeEach, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import {
  addGroupMeAlbumMedia,
  createGroupMeAlbum,
  createGroupMeEvent,
  createGroupMePoll,
  getGroupMeAlbum,
  getGroupMeEvent,
  getGroupMePoll,
  GroupMeAlbumDetailSchema,
  GroupMeEventSchema,
  GroupMePollSchema,
  listGroupMeAlbums,
  listGroupMeEvents,
  listGroupMePins,
  listGroupMePolls,
  rsvpGroupMeEvent,
  setGroupMePin,
  voteGroupMePoll,
} from "./groupme"
const fetch = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPI: fetch }))
const user = { uid: "synthetic-owner" } as User
const scope = { user, sessionId: "session/one" }
beforeEach(() => {
  fetch.mockReset()
  fetch.mockResolvedValue({ ok: {} })
})

it("uses owner-scoped collections and encodes only the explicit cursor", async () => {
  for (const [call, resource] of [
    [listGroupMePins, "pins"],
    [listGroupMePolls, "polls"],
    [listGroupMeEvents, "events"],
    [listGroupMeAlbums, "albums"],
  ] as const) {
    await call(scope, "next/30")
    const [builder, , options] = fetch.mock.calls.at(-1)!
    expect(builder(user.uid)).toBe(
      `/api/v5/users/synthetic-owner/connector-threads/session%2Fone/groupme/${resource}?cursor=next%2F30`
    )
    expect(options.user).toBe(user)
  }
})
it("keeps provider resource ids encoded and canonical details on one route", async () => {
  for (const [call, resource] of [
    [getGroupMePoll, "polls"],
    [getGroupMeEvent, "events"],
    [getGroupMeAlbum, "albums"],
  ] as const) {
    await call(scope, "resource/id")
    expect(fetch.mock.calls.at(-1)![0](user.uid)).toContain(
      `/groupme/${resource}/resource%2Fid`
    )
  }
  const poll = GroupMePollSchema.parse({
    id: "poll",
    title: "Synthetic poll",
    options: [{ id: "one", title: "First" }],
  })
  expect(poll.options[0]).toMatchObject({ voteCount: 0, votedByMe: false })
  expect(poll.public).toBe(false)
  expect(
    GroupMeAlbumDetailSchema.parse({
      album: { id: "album", title: "Synthetic album" },
      items: [],
    }).nextCursor
  ).toBe("")
})
it("sends normalized creation and vote/RSVP intent without replacing action identity", async () => {
  await createGroupMePoll(scope, {
    title: "Synthetic poll",
    options: [{ title: "A" }, { title: "B" }],
    multipleChoice: true,
    public: false,
    expiresAt: "2026-12-01T00:00:00Z",
    actionId: "unchanged",
  })
  expect(fetch.mock.calls.at(-1)![2].body).toMatchObject({
    actionId: "unchanged",
    options: [{ title: "A" }, { title: "B" }],
    expiresAt: "2026-12-01T00:00:00Z",
  })
  await voteGroupMePoll(scope, "poll", ["a", "b"], "vote-intent")
  expect(fetch.mock.calls.at(-1)![0](user.uid)).toContain("/polls/poll/votes")
  expect(fetch.mock.calls.at(-1)![2].body).toEqual({
    optionIds: ["a", "b"],
    actionId: "vote-intent",
  })
  await createGroupMeEvent(scope, {
    title: "Synthetic event",
    startsAt: "2026-12-01T00:00:00Z",
    timeZone: "UTC",
    isAllDay: false,
    videoCall: false,
    actionId: "event-intent",
  })
  expect(fetch.mock.calls.at(-1)![2].body.actionId).toBe("event-intent")
  await rsvpGroupMeEvent(scope, "event", "not_going", "rsvp-intent")
  expect(fetch.mock.calls.at(-1)![2].body).toEqual({
    rsvp: "not_going",
    actionId: "rsvp-intent",
  })
})
it("reads canonical event reminders as arrays of seconds, including no reminders", () => {
  const event = {
    id: "event",
    title: "Synthetic event",
    startsAt: "2026-12-01T00:00:00Z",
  }
  // The canonical backend NormalizeEvent initializes its slice to [] before
  // appending native reminders, so an absent native slice is serialized as [].
  expect(
    GroupMeEventSchema.parse({ ...event, reminders: [] }).reminders
  ).toEqual([])
  expect(GroupMeEventSchema.parse(event).reminders).toEqual([])
  expect(
    GroupMeEventSchema.parse({ ...event, reminders: [300, 86400] }).reminders
  ).toEqual([300, 86400])
})
it("creates albums and uploads repeated named file parts under the same captured principal", async () => {
  await createGroupMeAlbum(scope, "Synthetic album", "album-intent")
  expect(fetch.mock.calls.at(-1)![2].body).toEqual({
    title: "Synthetic album",
    actionId: "album-intent",
  })
  const files = [
    new File(["a"], "first.png", { type: "image/png" }),
    new File(["b"], "second.png", { type: "image/png" }),
  ]
  await addGroupMeAlbumMedia(scope, "album/id", files, "media-intent")
  const options = fetch.mock.calls.at(-1)![2]
  expect(options.user).toBe(user)
  expect(options.body.get("actionId")).toBe("media-intent")
  expect(options.body.getAll("file").map((file: File) => file.name)).toEqual([
    "first.png",
    "second.png",
  ])
  expect(options.headers).toBeUndefined()
})
it("changes pin state with explicit method, body, and message scope", async () => {
  await setGroupMePin(scope, "message/id", true, "pin-intent")
  expect(fetch.mock.calls.at(-1)![2]).toMatchObject({
    method: "POST",
    body: { actionId: "pin-intent" },
    user,
  })
  await setGroupMePin(scope, "message/id", false, "unpin-intent")
  expect(fetch.mock.calls.at(-1)![0](user.uid)).toContain("/pins/message%2Fid")
  expect(fetch.mock.calls.at(-1)![2]).toMatchObject({
    method: "DELETE",
    body: { actionId: "unpin-intent" },
  })
})

it("reads canonical maybe-going RSVP without widening the supported mutation choices", async () => {
  const wire = {
    id: "maybe-event",
    title: "Synthetic maybe event",
    startsAt: "2026-12-01T12:00:00Z",
    rsvp: "maybe",
    goingCount: 3,
    reminders: [300],
    location: "Synthetic location",
  }
  await getGroupMeEvent(scope, wire.id)
  const schema = fetch.mock.calls.at(-1)![1]
  expect(schema.parse(wire)).toMatchObject(wire)
  expect(
    GroupMeEventSchema.safeParse({ ...wire, rsvp: "unrecognized" }).success
  ).toBe(false)
  await rsvpGroupMeEvent(scope, wire.id, "going", "supported-rsvp")
  expect(fetch.mock.calls.at(-1)![2].body).toEqual({
    rsvp: "going",
    actionId: "supported-rsvp",
  })
})
