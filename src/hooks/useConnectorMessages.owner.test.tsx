import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, renderHook, waitFor } from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
import { IDBObjectStore as FakeObjectStore, IDBFactory } from "fake-indexeddb"
import { toast } from "@/lib/toast"
import type { ConnectorMessagesPage } from "@/api/connectors"
import type { InfiniteData } from "@tanstack/solid-query"

const state = vi.hoisted(() => ({
  user: undefined as unknown as () => User | null,
  ambient: null as User | null,
}))
vi.mock("@/hooks/useAuth", () => ({ useAuth: () => ({ user: state.user }) }))
vi.mock("@/lib/firebase", () => ({
  getActiveAuth: () => ({
    app: { name: "owner-test" },
    currentUser: state.ambient,
  }),
}))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://owner-test.invalid",
}))
vi.mock("@/api/chatSocket", () => ({
  chatSocketConnected: () => true,
  chatSocketCapabilities: () => ["connector-message-events"],
  CONNECTOR_MESSAGE_EVENTS_CAPABILITY: "connector-message-events",
}))
vi.mock("@/hooks/useFeatures", () => ({ useFeature: () => () => true }))
vi.mock("@/lib/sessionRevocation", () => ({ revalidateCredential: vi.fn() }))
vi.mock("@/lib/deviceId", () => ({
  APP_VERSION: "test",
  getDeviceID: () => "test-device",
}))
vi.mock("@/lib/platform", () => ({ getPlatformString: () => "web" }))
import { useConnectorMessages } from "./useConnectorMessages"
import {
  reconcileConnectorReactionMessage,
  resetConnectorReactionReconciliationForTests,
} from "@/lib/connectorReactionReconciliation"
import type { JSX } from "@solidjs/web"

const session = "external:groupme-owner-test"
const makeUser = (uid: string, token: string) =>
  ({ uid, getIdToken: vi.fn(async () => token) }) as unknown as User
const first = makeUser("owner-a", "synthetic-a")
const second = makeUser("owner-b", "synthetic-b")
const message = (text = "Original") => ({
  id: "row-one",
  messageId: "provider-one",
  text,
  senderId: "self",
  sentAt: "2026-10-23T12:00:00Z",
  isFromSelf: true,
  reactions: [],
})
const key = (uid: string) => ["connector-messages", uid, session]
const page = (text: string) => ({
  pages: [{ messages: [message(text)], hasMore: false, nextCursor: "" }],
  pageParams: [""],
})
const requests: { url: string; options: RequestInit }[] = []
let client: QueryClient
let setUser: (user: User | null) => User | null
const response = (value: unknown) =>
  new Response(JSON.stringify(value), {
    status: 200,
    headers: { "Content-Type": "application/json" },
  })
const boot = (
  principal: User | null = first,
  sessionSource: () => string = () => session
) => {
  ;[state.user, setUser] = createSignal(principal)
  state.ambient = principal
  client = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  })
  if (principal) client.setQueryData(key(principal.uid), page("A cache"))
  client.setQueryData(key(second.uid), page("B cache"))
  const wrapper = (props: { children: JSX.Element }) => (
    <QueryClientProvider client={client}>{props.children}</QueryClientProvider>
  )
  return renderHook(() => useConnectorMessages(sessionSource), { wrapper })
    .result
}
beforeEach(() => {
  requests.length = 0
  localStorage.clear()
  vi.stubGlobal("indexedDB", new IDBFactory())
  vi.mocked(toast.error).mockClear()
  resetConnectorReactionReconciliationForTests()
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, options: RequestInit = {}) => {
      requests.push({ url: String(url), options })
      if (String(url).includes("/reaction-options"))
        return response({ reactions: [], customAllowed: false })
      if (options.method === "DELETE") return response({})
      if (options.method === "POST" && String(url).endsWith("/messages"))
        return response({
          message: {
            ...message("Sent receipt"),
            id: "sent-row",
            messageId: "sent-provider",
          },
        })
      if (String(url).endsWith("/reactions"))
        return response({
          message: {
            ...message("Reaction receipt"),
            reactions: JSON.parse(options.body as string).emoji
              ? [
                  {
                    emoji: JSON.parse(options.body as string).emoji,
                    count: 1,
                    byMe: true,
                  },
                ]
              : [],
          },
        })
      if (options.method === "PATCH")
        return response({ message: message("Edited receipt") })
      return response({ messages: [message()], hasMore: false, nextCursor: "" })
    })
  )
})
afterEach(() => {
  cleanup()
  client?.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})
const writes = () =>
  requests.filter((request) =>
    ["POST", "PATCH", "DELETE"].includes(request.options.method ?? "")
  )
const cache = (uid: string) =>
  client
    .getQueryData<InfiniteData<ConnectorMessagesPage>>(key(uid))
    ?.pages.flatMap((p) => p.messages)

it.each([
  "json",
  "multipart",
  "reaction",
  "unreact",
  "delete-local",
  "delete-everyone",
])(
  "keeps the admitted owner through actual API dispatch and completion: %s",
  async (operation) => {
    const api = boot()
    let release!: () => void
    if (operation === "json" || operation === "multipart")
      vi.spyOn(client, "cancelQueries").mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      )
    const files =
      operation === "multipart"
        ? [new File(["Synthetic bytes"], "photo.png", { type: "image/png" })]
        : []
    if (operation === "json" || operation === "multipart")
      api.send("A @peer text", {
        files,
        replyToMessageId: "parent-A",
        mentions: [{ userId: "peer-A", label: "@peer" }],
        retryActionId: "owner-intent",
      })
    else if (operation.startsWith("delete"))
      api.remove("provider-one", operation === "delete-everyone")
    else api.react("provider-one", operation === "unreact" ? "" : "👍")
    if (operation === "json" || operation === "multipart") {
      await waitFor(() => expect(release).toBeTypeOf("function"))
      expect(writes()).toHaveLength(0)
    }
    setUser(second)
    state.ambient = second
    release?.()
    await waitFor(() => expect(writes()).toHaveLength(1))
    const request = writes()[0]
    expect(request.url).toContain(`/users/${first.uid}/connector-threads/`)
    expect(new Headers(request.options.headers).get("Authorization")).toBe(
      "Bearer synthetic-a"
    )
    expect(request.url).toContain(encodeURIComponent(session))
    if (operation === "json")
      expect(JSON.parse(request.options.body as string)).toEqual({
        text: "A @peer text",
        actionId: "owner-intent",
        replyToMessageId: "parent-A",
        mentions: [{ userId: "peer-A", label: "@peer" }],
      })
    if (operation === "multipart") {
      const body = request.options.body as FormData
      expect(body.get("text")).toBe("A @peer text")
      expect(body.get("actionId")).toBe("owner-intent")
      expect(body.get("replyToMessageId")).toBe("parent-A")
      expect(JSON.parse(body.get("mentions") as string)).toEqual([
        { userId: "peer-A", label: "@peer" },
      ])
      expect((body.get("file") as File).name).toBe("photo.png")
      expect(body.get("user")).toBeNull()
    }
    if (operation === "reaction" || operation === "unreact")
      expect(JSON.parse(request.options.body as string)).toEqual({
        emoji: operation === "unreact" ? "" : "👍",
      })
    if (operation.startsWith("delete"))
      expect(request.url.includes("forEveryone=true")).toBe(
        operation === "delete-everyone"
      )
    await waitFor(() =>
      expect(cache(second.uid)?.map((row) => row.text)).toEqual(["B cache"])
    )
    if (operation.startsWith("delete"))
      await waitFor(() => expect(cache(first.uid)).toEqual([]))
    else if (operation === "reaction" || operation === "unreact")
      await waitFor(() => {
        expect(cache(first.uid)?.[0].text).toBe("A cache")
        expect(cache(first.uid)?.[0].reactions).toEqual(
          operation === "reaction"
            ? [{ emoji: "👍", customEmojiId: "", count: 1, byMe: true }]
            : []
        )
      })
    else
      await waitFor(() =>
        expect(
          cache(first.uid)?.some((row) => row.text === "Sent receipt")
        ).toBe(true)
      )
  }
)

it.each(["before-dispatch", "during-edit"])(
  "prevents an older recovery read from overwriting a later edit when started %s",
  async (timing) => {
    const api = boot()
    await waitFor(() => expect(api.messages()).toHaveLength(1))
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    const patches: ((value: Response) => void)[] = []
    let resolveRecovery!: (value: Response) => void
    let reads = 0
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "PATCH")
        return new Promise<Response>((resolve) => patches.push(resolve))
      if (
        String(url).includes("/messages") &&
        (!options.method || options.method === "GET")
      )
        return ++reads === 1
          ? new Promise<Response>((resolve) => {
              resolveRecovery = resolve
            })
          : Promise.resolve(
              response({
                messages: [message("Newest")],
                hasMore: false,
                nextCursor: "",
              })
            )
      return originalFetch(url, options)
    })
    const earlier = api.edit(
      "provider-one",
      "Earlier",
      "4be7e37b-e396-4120-9746-2b6c2c16bd01"
    )
    const later = api.edit(
      "provider-one",
      "Later",
      "4be7e37b-e396-4120-9746-2b6c2c16bd02"
    )
    await waitFor(() => expect(patches).toHaveLength(2))
    patches[1](response({ message: message("Later") }))
    await later
    const startNewest = () =>
      api.edit("provider-one", "Newest", "4be7e37b-e396-4120-9746-2b6c2c16bd03")
    let newest: ReturnType<typeof startNewest> | undefined
    if (timing === "during-edit") {
      newest = startNewest()
      await waitFor(() => expect(patches).toHaveLength(3))
    }
    patches[0](response({ message: message("Earlier") }))
    await earlier
    if (timing === "during-edit")
      // A realtime invalidation can start a read while another edit is pending.
      void client.invalidateQueries({ queryKey: key(first.uid), exact: true })
    await waitFor(() => expect(resolveRecovery).toBeTypeOf("function"))
    if (!newest) newest = startNewest()
    await waitFor(() => expect(patches).toHaveLength(3))
    patches[2](response({ message: message("Newest") }))
    await newest
    expect(cache(first.uid)?.[0].text).toBe("Newest")
    // The transport deliberately ignores abort: query cancellation must still
    // reject this snapshot taken before the final provider edit completed.
    resolveRecovery(
      response({
        messages: [message("Earlier")],
        hasMore: false,
        nextCursor: "",
      })
    )
    await waitFor(() =>
      expect(client.getQueryState(key(first.uid))?.fetchStatus).toBe("idle")
    )
    expect(cache(first.uid)?.[0].text).toBe("Newest")
    expect(client.getQueryState(key(first.uid))?.status).toBe("success")
  }
)

it.each(["same-context", "other-account", "other-thread"])(
  "reports a failed delete admission only in its captured context: %s",
  async (change) => {
    const [activeSession, changeSession] = createSignal(session)
    const api = boot(first, activeSession)
    vi.stubGlobal("indexedDB", undefined)
    const admission = api.remove("provider-one", true)
    if (change === "other-account") {
      setUser(second)
      state.ambient = second
    }
    if (change === "other-thread")
      changeSession("external:groupme-other-thread")
    await admission
    expect(writes()).toHaveLength(0)
    expect(toast.error).toHaveBeenCalledTimes(change === "same-context" ? 1 : 0)
  }
)

it("restarts a cold captured read after applying a successful edit receipt", async () => {
  const api = boot()
  await waitFor(() => expect(api.messages()).toHaveLength(1))
  const originalFetch = vi.mocked(fetch).getMockImplementation()!
  const reads: ((value: Response) => void)[] = []
  let completeEdit!: (value: Response) => void
  vi.mocked(fetch).mockImplementation((url, options = {}) => {
    if (options.method === "PATCH")
      return new Promise<Response>((resolve) => {
        completeEdit = resolve
      })
    if (
      String(url).includes("/messages") &&
      (!options.method || options.method === "GET")
    )
      return new Promise<Response>((resolve) => {
        reads.push(resolve)
        if (reads.length > 1)
          resolve(
            response({
              messages: [message("Newest")],
              hasMore: false,
              nextCursor: "",
            })
          )
      })
    return originalFetch(url, options)
  })
  void client.resetQueries({ queryKey: key(first.uid), exact: true })
  await waitFor(() => expect(reads).toHaveLength(1))
  expect(cache(first.uid)).toBeUndefined()
  // A restored editor can retain its exact target while the transcript is cold.
  const edit = api.edit(
    "provider-one",
    "Newest",
    "4be7e37b-e396-4120-9746-2b6c2c16bd04"
  )
  await waitFor(() => expect(completeEdit).toBeTypeOf("function"))
  completeEdit(response({ message: message("Newest") }))
  await edit
  reads[0](
    response({ messages: [message("Earlier")], hasMore: false, nextCursor: "" })
  )
  await waitFor(() =>
    expect(client.getQueryState(key(first.uid))?.fetchStatus).toBe("idle")
  )
  await waitFor(() => expect(cache(first.uid)?.[0].text).toBe("Newest"))
  expect(client.getQueryState(key(first.uid))?.status).toBe("success")
})
it.each(
  ["send", "react", "delete"].flatMap((operation) =>
    ["no-switch", "same-uid-renewal"].map((mode) => [operation, mode] as const)
  )
)("preserves %s owner without crossing UID: %s", async (operation, mode) => {
  const api = boot()
  if (operation === "send") api.send("Admission control")
  else if (operation === "react") api.react("provider-one", "👍")
  else api.remove("provider-one", true)
  if (mode === "same-uid-renewal") {
    const renewed = makeUser(first.uid, "synthetic-renewed")
    setUser(renewed)
    state.ambient = renewed
  }
  await waitFor(() => expect(writes()).toHaveLength(1))
  expect(new Headers(writes()[0].options.headers).get("Authorization")).toBe(
    "Bearer synthetic-a"
  )
})
it("keeps the existing captured edit owner across the same microtask switch", async () => {
  const api = boot()
  const edited = api.edit("provider-one", "A edit", "edit-intent")
  setUser(second)
  state.ambient = second
  await edited
  expect(writes()).toHaveLength(1)
  expect(writes()[0].url).toContain(`/users/${first.uid}/`)
  expect(new Headers(writes()[0].options.headers).get("Authorization")).toBe(
    "Bearer synthetic-a"
  )
})
it("does not admit authless mutations into a subsequently authenticated account", async () => {
  const api = boot(null)
  const cancel = vi.spyOn(client, "cancelQueries")
  api.send("Unowned text", { files: [new File(["x"], "x.png")] })
  api.react("provider-one", "👍")
  api.remove("provider-one", true)
  const edited = api.edit("provider-one", "Unowned edit")
  setUser(second)
  state.ambient = second
  await edited
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(writes()).toHaveLength(0)
  expect(cancel).not.toHaveBeenCalled()
  expect(
    client.getQueryData(["connector-messages", undefined, session])
  ).toBeUndefined()
  expect(cache(second.uid)?.map((row) => row.text)).toEqual(["B cache"])
})

const interceptDeletes = (
  handler: (request: { url: string; options: RequestInit }) => Promise<Response>
) => {
  const delegate = vi.mocked(fetch).getMockImplementation()!
  vi.mocked(fetch).mockImplementation((input, options = {}) => {
    if (options.method !== "DELETE") return delegate(input, options)
    const request = { url: String(input), options }
    requests.push(request)
    return handler(request)
  })
}
const actionOf = (index: number) =>
  new URL(writes()[index].url, "https://synthetic.invalid").searchParams.get(
    "actionId"
  )
const rejection = (code: string, status = 503) =>
  new Response(
    JSON.stringify({
      status,
      code,
      message: "Synthetic public failure",
      ref: "synthetic-ref",
    }),
    { status, headers: { "Content-Type": "application/json" } }
  )
it("retains an uncertain delete gesture across actual HTTP retries and a hook remount", async () => {
  let api = boot()
  interceptDeletes(async () => {
    throw new TypeError("synthetic lost response")
  })
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(1))
  await waitFor(() => expect(api.isMutating()).toBe(false))
  const original = actionOf(0)
  expect(original).toMatch(
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
  )
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(2))
  await waitFor(() => expect(api.isMutating()).toBe(false))
  expect(actionOf(1)).toBe(original)
  cleanup()
  client.clear()
  api = boot()
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(3))
  expect(actionOf(2)).toBe(original)
  expect(
    writes().every(
      (request) =>
        new Headers(request.options.headers).get("Authorization") ===
        "Bearer synthetic-a"
    )
  ).toBe(true)
  expect(writes().every((request) => request.options.body === undefined)).toBe(
    true
  )
  expect(cache(first.uid)?.map((row) => row.text)).toEqual(["A cache"])
})
it.each([
  ["groupme_reconnect", 401],
  ["groupme_forbidden", 403],
  ["groupme_rate_limited", 503],
  ["connector_operation_failed", 500],
  ["connector_operation_conflict", 409],
  ["connector_delete_rejected", 503],
] as const)(
  "retires a delete error only with ledger-backed rejection proof: %s",
  async (code, status) => {
    const api = boot()
    interceptDeletes(async () => rejection(code, status))
    api.remove("provider-one", true)
    await waitFor(() => expect(writes()).toHaveLength(1))
    await waitFor(() => expect(api.isMutating()).toBe(false))
    const original = actionOf(0)
    expect(original).not.toBeNull()
    api.remove("provider-one", true)
    await waitFor(() => expect(writes()).toHaveLength(2))
    if (code === "connector_delete_rejected")
      expect(actionOf(1)).not.toBe(original)
    else expect(actionOf(1)).toBe(original)
    expect(cache(first.uid)?.length).toBe(1)
  }
)
it("keeps delete identity when a successful HTTP response cannot be read", async () => {
  const api = boot()
  interceptDeletes(async () => {
    const unreadable = new Response("{}", { status: 200 })
    vi.spyOn(unreadable, "text").mockRejectedValue(
      new TypeError("synthetic response read failure")
    )
    return unreadable
  })
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(1))
  await waitFor(() => expect(api.isMutating()).toBe(false))
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(2))
  expect(actionOf(0)).not.toBeNull()
  expect(actionOf(1)).toBe(actionOf(0))
  expect(cache(first.uid)?.length).toBe(1)
})
it.each(["owner", "session", "message", "visibility"] as const)(
  "isolates delete gestures by %s and recovers the original unresolved gesture on return",
  async (change) => {
    const [selectedSession, setSession] = createSignal(session)
    const api = boot(first, selectedSession)
    interceptDeletes(async () => {
      throw new TypeError("synthetic uncertain outcome")
    })
    api.remove("provider-one", true)
    await waitFor(() => expect(writes()).toHaveLength(1))
    await waitFor(() => expect(api.isMutating()).toBe(false))
    const original = actionOf(0)
    if (change === "owner") {
      setUser(second)
      state.ambient = second
    }
    if (change === "session") setSession("external:groupme-other-session")
    flush()
    api.remove(
      change === "message" ? "other-message" : "provider-one",
      change !== "visibility"
    )
    await waitFor(() => expect(writes()).toHaveLength(2))
    await waitFor(() => expect(api.isMutating()).toBe(false))
    expect(actionOf(1)).not.toBeNull()
    expect(actionOf(1)).not.toBe(original)
    expect(writes()[1].url).toContain(
      `/users/${change === "owner" ? second.uid : first.uid}/`
    )
    setUser(first)
    state.ambient = first
    setSession(session)
    flush()
    api.remove("provider-one", true)
    await waitFor(() => expect(writes()).toHaveLength(3))
    expect(actionOf(2)).toBe(original)
  }
)
it.each(["storage denied", "transaction abort", "corrupt identity"])(
  "blocks GroupMe delete admission before mutation when %s",
  async (failure) => {
    const api = boot()
    if (failure === "storage denied") vi.stubGlobal("indexedDB", undefined)
    if (failure === "transaction abort") {
      const add = FakeObjectStore.prototype.add
      vi.spyOn(FakeObjectStore.prototype, "add").mockImplementationOnce(
        function (this: IDBObjectStore, ...args) {
          const request = add.apply(this, args)
          request.addEventListener("success", () => this.transaction.abort())
          return request
        }
      )
    }
    if (failure === "corrupt identity") {
      interceptDeletes(async () => {
        throw new TypeError("synthetic lost response")
      })
      api.remove("provider-one", true)
      await waitFor(() => expect(writes()).toHaveLength(1))
      await waitFor(() => expect(api.isMutating()).toBe(false))
      const get = FakeObjectStore.prototype.get
      vi.spyOn(FakeObjectStore.prototype, "get").mockImplementationOnce(
        function (this: IDBObjectStore, key) {
          const request = get.call(this, key)
          request.addEventListener("success", () => {
            Object.defineProperty(request, "result", {
              value: { actionId: "corrupt" },
            })
          })
          return request
        }
      )
      vi.mocked(toast.error).mockClear()
    }
    const count = writes().length
    api.remove("provider-one", true)
    await waitFor(() => expect(toast.error).toHaveBeenCalled())
    expect(writes()).toHaveLength(count)
    expect(api.isMutating()).toBe(false)
  }
)
it("retires confirmed deletes but does not let an older same-target receipt retire a newer gesture", async () => {
  const api = boot()
  const finish: ((response: Response) => void)[] = []
  interceptDeletes(() => new Promise((resolve) => finish.push(resolve)))
  api.remove("provider-one", true)
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(2))
  expect(actionOf(0)).not.toBeNull()
  expect(actionOf(1)).toBe(actionOf(0))
  finish[0](response({}))
  await waitFor(() => expect(cache(first.uid)).toEqual([]))
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(3))
  expect(actionOf(2)).not.toBe(actionOf(0))
  finish[1](rejection("connector_delete_rejected"))
  await new Promise((resolve) => setTimeout(resolve, 0))
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(4))
  expect(actionOf(3)).toBe(actionOf(2))
  expect(cache(second.uid)?.map((row) => row.text)).toEqual(["B cache"])
  finish[2](response({}))
  finish[3](response({}))
})
it("leaves non-GroupMe deletion independent of the GroupMe durable intent store", async () => {
  const api = boot(first, () => "external:telegram-private")
  vi.stubGlobal("indexedDB", undefined)
  api.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(1))
  expect(actionOf(0)).toBeNull()
  expect(writes()[0].url).toContain("forEveryone=true")
  expect(writes()[0].options.body).toBeUndefined()
})

it("shares one durable delete identity across separate hooks entering during minting", async () => {
  const firstAPI = boot()
  const firstClient = client
  const secondAPI = boot()
  interceptDeletes(async () => {
    throw new TypeError("synthetic lost response")
  })
  const mint = crypto.randomUUID.bind(crypto)
  vi.spyOn(crypto, "randomUUID").mockImplementationOnce(() => {
    secondAPI.remove("provider-one", true)
    return mint()
  })
  firstAPI.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(2))
  await waitFor(() =>
    expect(firstAPI.isMutating() || secondAPI.isMutating()).toBe(false)
  )
  expect(actionOf(0)).not.toBeNull()
  expect(actionOf(1)).toBe(actionOf(0))
  secondAPI.remove("provider-one", true)
  await waitFor(() => expect(writes()).toHaveLength(3))
  expect(actionOf(2)).toBe(actionOf(0))
  firstClient.clear()
})

it.each(["same-context", "other-account", "other-thread"])(
  "reports a failed delete only in its captured context: %s",
  async (change) => {
    const [activeSession, changeSession] = createSignal(session)
    const api = boot(first, activeSession)
    await waitFor(() => expect(api.messages()).toHaveLength(1))
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    let complete!: (value: Response) => void
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "DELETE")
        return new Promise<Response>((resolve) => {
          complete = resolve
        })
      return originalFetch(url, options)
    })
    api.remove("provider-one", true)
    await waitFor(() => expect(complete).toBeTypeOf("function"))
    if (change === "other-account") {
      setUser(second)
      state.ambient = second
    }
    if (change === "other-thread") changeSession("external:groupme-room-two")
    complete(
      new Response(JSON.stringify({ error: "Synthetic delete failure" }), {
        status: 422,
        headers: { "Content-Type": "application/json" },
      })
    )
    await waitFor(() => expect(api.isMutating()).toBe(false))
    expect(toast.error).toHaveBeenCalledTimes(change === "same-context" ? 1 : 0)
  }
)

it.each(["active", "inactive"])(
  "refetches the captured query when an earlier initiated edit applies last: %s",
  async (topology) => {
    const [activeSession, changeSession] = createSignal(session)
    const api = boot(first, activeSession)
    await waitFor(() => expect(api.messages()).toHaveLength(1))
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    const completions: ((value: Response) => void)[] = []
    let providerText = "Original"
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "PATCH")
        return new Promise<Response>((resolve) => {
          completions.push(resolve)
        })
      if (
        String(url).includes("/messages") &&
        (!options.method || options.method === "GET")
      )
        return Promise.resolve(
          response({
            messages: [message(providerText)],
            hasMore: false,
            nextCursor: "",
          })
        )
      return originalFetch(url, options)
    })
    const invalidation = vi.spyOn(client, "invalidateQueries")
    const old = api.edit(
      "provider-one",
      "Earlier initiated",
      "12972540-331a-4a97-b9bc-96ca9300445a"
    )
    await waitFor(() => expect(completions).toHaveLength(1))
    const next = api.edit(
      "provider-one",
      "Later initiated",
      "0dcd4c3a-10af-4899-a727-e490c1124c86"
    )
    await waitFor(() => expect(completions).toHaveLength(2))
    if (topology === "inactive") changeSession("external:groupme-room-two")
    providerText = "Later initiated"
    completions[1](
      response({
        message: { ...message(providerText), editedAt: "2026-10-24T05:00:00Z" },
      })
    )
    await next
    providerText = "Earlier initiated"
    completions[0](
      response({
        message: { ...message(providerText), editedAt: "2026-10-24T05:00:01Z" },
      })
    )
    await old
    expect(invalidation).toHaveBeenCalledWith(
      expect.objectContaining({ queryKey: key(first.uid) })
    )
    if (topology === "active")
      await waitFor(() => expect(cache(first.uid)?.[0].text).toBe(providerText))
    else expect(client.getQueryState(key(first.uid))?.isInvalidated).toBe(true)
  }
)

it.each(
  [false, true].flatMap((reverseCommit) =>
    [false, true].flatMap((reverseReceipt) =>
      ["active", "other-thread", "other-account"].map((navigation) => ({
        reverseCommit,
        reverseReceipt,
        navigation,
      }))
    )
  )
)(
  "reads canonical state after an edit batch: commit=$reverseCommit receipt=$reverseReceipt navigation=$navigation",
  async ({ reverseCommit, reverseReceipt, navigation }) => {
    const [activeSession, changeSession] = createSignal(session)
    const api = boot(first, activeSession)
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    const patches: ((value: Response) => void)[] = []
    let canonical = "A cache"
    let reads = 0
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "PATCH")
        return new Promise<Response>((resolve) => patches.push(resolve))
      if (
        String(url).includes(encodeURIComponent(session)) &&
        String(url).includes("/messages") &&
        (!options.method || options.method === "GET")
      ) {
        reads++
        return Promise.resolve(
          response({
            messages: [message(canonical)],
            hasMore: false,
            nextCursor: "",
          })
        )
      }
      return originalFetch(url, options)
    })
    const edits = [
      api.edit("provider-one", "First", "669d2302-ccfb-43b9-ae6d-373592637c01"),
      api.edit(
        "provider-one",
        "Second",
        "669d2302-ccfb-43b9-ae6d-373592637c02"
      ),
    ]
    await waitFor(() => expect(patches).toHaveLength(2))
    const responses: Response[] = []
    for (const index of reverseCommit ? [1, 0] : [0, 1]) {
      canonical = index === 0 ? "First" : "Second"
      responses[index] = response({ message: message(canonical) })
    }
    if (navigation === "other-thread")
      changeSession("external:groupme-batch-away")
    if (navigation === "other-account") {
      setUser(second)
      state.ambient = second
    }
    const order = reverseReceipt ? [1, 0] : [0, 1]
    patches[order[0]](responses[order[0]])
    await edits[order[0]]
    expect(reads).toBe(0)
    patches[order[1]](responses[order[1]])
    await edits[order[1]]
    if (navigation !== "active") {
      expect(reads).toBe(0)
      expect(client.getQueryState(key(first.uid))?.isInvalidated).toBe(true)
      if (navigation === "other-thread") changeSession(session)
      else {
        setUser(first)
        state.ambient = first
      }
    }
    await waitFor(() => expect(cache(first.uid)?.[0].text).toBe(canonical))
    await waitFor(() => expect(reads).toBe(1))
    expect(cache(second.uid)?.[0].text).toBe("B cache")
  }
)

it.each(
  [
    [true, false],
    [false, true],
    [true, true],
  ].flatMap((failures) =>
    [false, true].map((reverseReceipt) => ({ failures, reverseReceipt }))
  )
)(
  "repairs a settled edit batch with failures=$failures reverse=$reverseReceipt and retires its order",
  async ({ failures, reverseReceipt }) => {
    const api = boot()
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    const patches: ((value: Response) => void)[] = []
    let reads = 0
    let canonical = "A cache"
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "PATCH")
        return new Promise<Response>((resolve) => patches.push(resolve))
      if (
        String(url).includes("/messages") &&
        (!options.method || options.method === "GET")
      ) {
        reads++
        return Promise.resolve(
          response({
            messages: [message(canonical)],
            hasMore: false,
            nextCursor: "",
          })
        )
      }
      return originalFetch(url, options)
    })
    const edits = ["First", "Second"].map((text, index) =>
      api
        .edit(
          "provider-one",
          text,
          `669d2302-ccfb-43b9-ae6d-373592637c0${index + 3}`
        )
        .catch(() => undefined)
    )
    await waitFor(() => expect(patches).toHaveLength(2))
    const responses = failures.map((failed, index) => {
      if (failed)
        return new Response(
          JSON.stringify({ message: "Synthetic edit failure" }),
          { status: 422 }
        )
      canonical = index === 0 ? "First" : "Second"
      return response({ message: message(canonical) })
    })
    for (const index of reverseReceipt ? [1, 0] : [0, 1]) {
      patches[index](responses[index])
      await edits[index]
    }
    await waitFor(() => expect(reads).toBe(1))
    await waitFor(() => expect(cache(first.uid)?.[0].text).toBe(canonical))
    const single = api.edit(
      "provider-one",
      "Next isolated edit",
      "669d2302-ccfb-43b9-ae6d-373592637c05"
    )
    await waitFor(() => expect(patches).toHaveLength(3))
    patches[2](response({ message: message("Next isolated edit") }))
    await single
    expect(cache(first.uid)?.[0].text).toBe("Next isolated edit")
    expect(reads).toBe(1)
  }
)

it("applies isolated edits without a canonical GET", async () => {
  const api = boot()
  const originalFetch = vi.mocked(fetch).getMockImplementation()!
  let reads = 0
  vi.mocked(fetch).mockImplementation((url, options = {}) => {
    if (options.method === "PATCH")
      return Promise.resolve(
        response({ message: message(JSON.parse(options.body as string).text) })
      )
    if (
      String(url).includes("/messages") &&
      (!options.method || options.method === "GET")
    )
      reads++
    return originalFetch(url, options)
  })
  for (const text of ["First isolated", "Second isolated"]) {
    await api.edit("provider-one", text, crypto.randomUUID())
    expect(cache(first.uid)?.[0].text).toBe(text)
  }
  expect(reads).toBe(0)
})

it.each(["reaction-first", "edit-first"])(
  "preserves each mutation's fields when receipts arrive %s",
  async (order) => {
    const api = boot()
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    let finishReaction!: (value: Response) => void
    let finishEdit!: (value: Response) => void
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (String(url).endsWith("/reactions"))
        return new Promise<Response>((resolve) => {
          finishReaction = resolve
        })
      if (options.method === "PATCH")
        return new Promise<Response>((resolve) => {
          finishEdit = resolve
        })
      return originalFetch(url, options)
    })
    api.react("provider-one", "👍")
    await waitFor(() => expect(finishReaction).toBeTypeOf("function"))
    const edit = api.edit("provider-one", "Canonical edit", crypto.randomUUID())
    await waitFor(() => expect(finishEdit).toBeTypeOf("function"))
    const canonical = {
      ...message("Canonical edit"),
      senderName: "Canonical sender",
      editedAt: "2026-10-24T06:20:00Z",
      replyToMessageId: "canonical-parent",
    }
    const reaction = () =>
      finishReaction(
        response({
          message: {
            ...message("Stale body"),
            senderName: "Stale sender",
            reactions: [{ emoji: "👍", count: 1, byMe: true }],
          },
        })
      )
    if (order === "reaction-first") {
      reaction()
      await waitFor(() => expect(api.isMutating()).toBe(true))
      await waitFor(() =>
        expect(cache(first.uid)?.[0].reactions[0]?.byMe).toBe(true)
      )
    }
    finishEdit(response({ message: canonical }))
    await edit
    if (order === "edit-first") reaction()
    await waitFor(() => expect(api.isMutating()).toBe(false))
    expect(cache(first.uid)?.[0]).toMatchObject({
      ...canonical,
      reactions: expect.any(Array),
    })
    expect(cache(first.uid)?.[0].reactions).toEqual([
      { emoji: "👍", customEmojiId: "", count: 1, byMe: true },
    ])
  }
)

it("preserves edited content and the newest reaction when older reaction receipts arrive late", async () => {
  const api = boot()
  const originalFetch = vi.mocked(fetch).getMockImplementation()!
  const reactions: ((value: Response) => void)[] = []
  vi.mocked(fetch).mockImplementation((url, options = {}) => {
    if (String(url).endsWith("/reactions"))
      return new Promise<Response>((resolve) => reactions.push(resolve))
    if (options.method === "PATCH")
      return Promise.resolve(response({ message: message("Canonical edit") }))
    return originalFetch(url, options)
  })
  api.react("provider-one", "👍")
  api.react("provider-one", "❤️")
  await waitFor(() => expect(reactions).toHaveLength(2))
  await api.edit("provider-one", "Canonical edit", crypto.randomUUID())
  for (const index of [1, 0]) {
    reactions[index](
      response({
        message: {
          ...message("Stale body"),
          reactions: [
            { emoji: index === 0 ? "👍" : "❤️", count: 1, byMe: true },
          ],
        },
      })
    )
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  await waitFor(() => expect(api.isMutating()).toBe(false))
  expect(cache(first.uid)?.[0].text).toBe("Canonical edit")
  expect(cache(first.uid)?.[0].reactions.map((r) => r.emoji)).toEqual(["❤️"])
})

it.each(
  [false, true].flatMap((cold) =>
    [false, true].flatMap((inactive) =>
      [false, true].map((readFirst) => ({ cold, inactive, readFirst }))
    )
  )
)(
  "keeps confirmed deletion after recovery: cold=$cold inactive=$inactive readFirst=$readFirst",
  async ({ cold, inactive, readFirst }) => {
    const [activeSession, changeSession] = createSignal(session)
    const api = boot(first, activeSession)
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    let finishRead!: (value: Response) => void
    let finishDelete!: (value: Response) => void
    let reads = 0
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "DELETE")
        return new Promise<Response>((resolve) => {
          finishDelete = resolve
        })
      if (
        String(url).includes(encodeURIComponent(session)) &&
        String(url).includes("/messages") &&
        (!options.method || options.method === "GET")
      ) {
        if (++reads === 1)
          return new Promise<Response>((resolve) => {
            finishRead = resolve
          })
        return Promise.resolve(
          response({ messages: [], hasMore: false, nextCursor: "" })
        )
      }
      return originalFetch(url, options)
    })
    if (cold)
      void client.resetQueries({ queryKey: key(first.uid), exact: true })
    else
      void client.invalidateQueries({ queryKey: key(first.uid), exact: true })
    await waitFor(() => expect(finishRead).toBeTypeOf("function"))
    if (readFirst) {
      finishRead(
        response({
          messages: [message("Old read")],
          hasMore: false,
          nextCursor: "",
        })
      )
      await waitFor(() => expect(cache(first.uid)?.[0].text).toBe("Old read"))
    }
    api.remove("provider-one", true)
    await waitFor(() => expect(finishDelete).toBeTypeOf("function"))
    if (inactive) changeSession("external:groupme-delete-away")
    finishDelete(response({}))
    await waitFor(() => expect(api.isMutating()).toBe(false))
    if (!readFirst) {
      finishRead(
        response({
          messages: [message("Old read")],
          hasMore: false,
          nextCursor: "",
        })
      )
      await waitFor(() =>
        expect(client.getQueryState(key(first.uid))?.fetchStatus).toBe("idle")
      )
    }
    if (inactive) changeSession(session)
    await waitFor(() => expect(cache(first.uid)).toEqual([]))
    expect(cache(second.uid)?.[0].text).toBe("B cache")
    expect(client.getQueryState(key(first.uid))?.status).toBe("success")
  }
)

it.each([false, true])(
  "refreshes canonical pages without inserting an edited row absent from cache: otherRow=%s",
  async (otherRow) => {
    const api = boot()
    const other = {
      ...message("Other page row"),
      id: "other-row",
      messageId: "other-provider",
    }
    const selected = {
      pages: [
        {
          messages: otherRow ? [other] : [],
          hasMore: true,
          nextCursor: "older-cursor",
        },
      ],
      pageParams: [""],
    }
    client.setQueryData(key(first.uid), selected)
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    let finishRead!: (value: Response) => void
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "PATCH")
        return Promise.resolve(
          response({ message: message("Edited restored target") })
        )
      if (
        String(url).includes("/messages") &&
        (!options.method || options.method === "GET")
      )
        return new Promise<Response>((resolve) => {
          finishRead = resolve
        })
      return originalFetch(url, options)
    })
    // A restored editor retains its target descriptor even when newer pages
    // no longer include that exact message. The receipt proves no insertion slot.
    await api.edit(
      "provider-one",
      "Edited restored target",
      crypto.randomUUID()
    )
    expect(cache(first.uid)?.map((row) => row.messageId)).toEqual(
      otherRow ? [other.messageId] : []
    )
    expect(
      client.getQueryData<InfiniteData<ConnectorMessagesPage>>(key(first.uid))
        ?.pages[0].nextCursor
    ).toBe("older-cursor")
    await waitFor(() => expect(finishRead).toBeTypeOf("function"))
    finishRead(
      response({
        messages: otherRow ? [{ ...other, text: "Canonical other row" }] : [],
        hasMore: true,
        nextCursor: "canonical-older-cursor",
      })
    )
    await waitFor(() =>
      expect(client.getQueryState(key(first.uid))?.fetchStatus).toBe("idle")
    )
    expect(
      cache(first.uid)?.some((row) => row.messageId === "provider-one")
    ).toBe(false)
    if (otherRow) expect(cache(first.uid)?.[0].text).toBe("Canonical other row")
  }
)

it.each(
  ["edit", "delete"].flatMap((operation) =>
    ["active", "other-thread", "other-account"].map((navigation) => ({
      operation,
      navigation,
    }))
  )
)(
  "retains another message's batch repair after $operation interrupts its read: $navigation",
  async ({ operation, navigation }) => {
    const [activeSession, changeSession] = createSignal(session)
    const api = boot(first, activeSession)
    const other = {
      ...message("Other original"),
      id: "other-row",
      messageId: "other-provider",
    }
    client.setQueryData(key(first.uid), {
      pages: [
        {
          messages: [message("A cache"), other],
          hasMore: false,
          nextCursor: "",
        },
      ],
      pageParams: [""],
    })
    const otherSession = "external:groupme-interrupted-away"
    const unrelatedKey = ["connector-messages", first.uid, otherSession]
    client.setQueryData(unrelatedKey, page("Unrelated conversation"))
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    const patches: ((value: Response) => void)[] = []
    let finishDelete!: (value: Response) => void
    let finishRead!: (value: Response) => void
    let reads = 0
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (options.method === "PATCH")
        return new Promise<Response>((resolve) => patches.push(resolve))
      if (options.method === "DELETE")
        return new Promise<Response>((resolve) => {
          finishDelete = resolve
        })
      if (
        String(url).includes(encodeURIComponent(session)) &&
        String(url).includes("/messages") &&
        (!options.method || options.method === "GET")
      ) {
        if (++reads === 1)
          return new Promise<Response>((resolve) => {
            finishRead = resolve
          })
        return Promise.resolve(
          response({
            messages: [
              message("Provider final first"),
              ...(operation === "edit"
                ? [{ ...other, text: "Other newest" }]
                : []),
            ],
            hasMore: false,
            nextCursor: "",
          })
        )
      }
      return originalFetch(url, options)
    })
    const firstEdit = api.edit(
      "provider-one",
      "Provider final first",
      crypto.randomUUID()
    )
    const secondEdit = api.edit(
      "provider-one",
      "Second receipt",
      crypto.randomUUID()
    )
    await waitFor(() => expect(patches).toHaveLength(2))
    // Provider applies second then first, while HTTP delivers first then second.
    patches[0](response({ message: message("Provider final first") }))
    await firstEdit
    patches[1](response({ message: message("Second receipt") }))
    await secondEdit
    await waitFor(() => expect(finishRead).toBeTypeOf("function"))
    expect(cache(first.uid)?.[0].text).toBe("Second receipt")
    const later =
      operation === "edit"
        ? api.edit(other.messageId, "Other newest", crypto.randomUUID())
        : api.remove(other.messageId, true)
    await waitFor(() =>
      expect(operation === "edit" ? patches.length : typeof finishDelete).toBe(
        operation === "edit" ? 3 : "function"
      )
    )
    if (navigation === "other-thread") changeSession(otherSession)
    if (navigation === "other-account") {
      setUser(second)
      state.ambient = second
    }
    if (operation === "edit")
      patches[2](response({ message: { ...other, text: "Other newest" } }))
    else finishDelete(response({}))
    await later
    await waitFor(() => expect(api.isMutating()).toBe(false))
    finishRead(
      response({
        messages: [message("Provider final first"), other],
        hasMore: false,
        nextCursor: "",
      })
    )
    if (navigation !== "active") {
      expect(client.getQueryState(key(first.uid))?.isInvalidated).toBe(true)
      if (navigation === "other-thread") changeSession(session)
      else {
        setUser(first)
        state.ambient = first
      }
    }
    await waitFor(() =>
      expect(cache(first.uid)?.[0].text).toBe("Provider final first")
    )
    expect(
      cache(first.uid)?.find((row) => row.messageId === other.messageId)?.text
    ).toBe(operation === "edit" ? "Other newest" : undefined)
    expect(
      client.getQueryData<InfiniteData<ConnectorMessagesPage>>(unrelatedKey)
        ?.pages[0].messages[0].text
    ).toBe("Unrelated conversation")
    expect(cache(second.uid)?.[0].text).toBe("B cache")
  }
)

it.each(
  [false, true].flatMap((acknowledged) =>
    ["same", "renewed", "account", "thread"].map((change) => ({
      acknowledged,
      change,
    }))
  )
)(
  "reports reaction failure only to its captured context: ack=$acknowledged change=$change",
  async ({ acknowledged, change }) => {
    const [activeSession, changeSession] = createSignal(session)
    const api = boot(first, activeSession)
    const originalFetch = vi.mocked(fetch).getMockImplementation()!
    let finish!: (value: Response) => void
    let request!: { url: string; options: RequestInit }
    vi.mocked(fetch).mockImplementation((url, options = {}) => {
      if (String(url).endsWith("/reactions")) {
        request = { url: String(url), options }
        return new Promise<Response>((resolve) => {
          finish = resolve
        })
      }
      return originalFetch(url, options)
    })
    api.react("provider-one", "👍")
    await waitFor(() => expect(finish).toBeTypeOf("function"))
    if (acknowledged)
      reconcileConnectorReactionMessage(
        { uid: first.uid, sessionID: session, messageID: "provider-one" },
        {
          ...message(),
          reactions: [{ emoji: "👍", count: 1, byMe: true }],
        } as never,
        "socket"
      )
    if (change === "renewed") {
      setUser({ ...first })
      state.ambient = state.user()
    }
    if (change === "account") {
      setUser(second)
      state.ambient = second
    }
    if (change === "thread") changeSession("external:groupme-reaction-away")
    finish(
      new Response(
        JSON.stringify({
          status: 503,
          message: "Synthetic reaction failure",
          code: "connector_operation_failed",
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      )
    )
    await waitFor(() => expect(api.isMutating()).toBe(false))
    expect(toast.error).toHaveBeenCalledTimes(
      !acknowledged && (change === "same" || change === "renewed") ? 1 : 0
    )
    expect(request.url).toContain(`/users/${first.uid}/`)
    expect(request.url).toContain(encodeURIComponent(session))
    expect(new Headers(request.options.headers).get("Authorization")).toBe(
      "Bearer synthetic-a"
    )
    if (acknowledged)
      expect(
        cache(first.uid)?.[0].reactions.some(
          (reaction) => reaction.byMe && reaction.emoji === "👍"
        )
      ).toBe(true)
    expect(cache(second.uid)?.[0].text).toBe("B cache")
  }
)
