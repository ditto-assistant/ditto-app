import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { cleanup, renderHook, waitFor } from "@solidjs/testing-library"
import { createSignal, type JSX } from "solid-js"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import type { User } from "firebase/auth"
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
import { resetConnectorReactionReconciliationForTests } from "@/lib/connectorReactionReconciliation"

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
const boot = (principal: User | null = first) => {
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
  return renderHook(() => useConnectorMessages(() => session), { wrapper })
    .result
}
beforeEach(() => {
  requests.length = 0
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
    else
      await waitFor(() =>
        expect(
          cache(first.uid)?.some(
            (row) =>
              row.text ===
              (operation.startsWith("react") || operation === "unreact"
                ? "Reaction receipt"
                : "Sent receipt")
          )
        ).toBe(true)
      )
  }
)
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
