import { cleanup, renderHook } from "@solidjs/testing-library"
import {
  onlineManager,
  QueryClient,
  QueryClientProvider,
} from "@tanstack/solid-query"
import type { ParentProps } from "solid-js"
import { flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import type { DocumentAssistantContext } from "@/lib/documentAssistant"
import { useDocumentAssistant } from "./useDocumentAssistant"

const mocks = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock("@/api/documentAssistant", () => ({
  requestDocumentAssistant: mocks.request,
}))

const context = {
  user: { uid: "qa" },
  scopeKey: "scope",
  artifactId: "doc",
  agentId: "main",
  kgID: "",
  revision: 1,
  title: "Notes",
  snapshot: {
    selection: { from: 1, to: 1, blockIds: [], text: "" },
    blocks: [{ id: "one", type: "paragraph", text: "Hello", html: "Hello" }],
    documentJSON: {},
    fingerprint: "f",
  },
} as unknown as DocumentAssistantContext
let client: QueryClient
const mount = () =>
  renderHook(
    () =>
      useDocumentAssistant({
        scopeKey: () => "scope",
        captureContext: () => context,
      }),
    {
      wrapper: (props: ParentProps) => (
        <QueryClientProvider client={(client = new QueryClient())}>
          {props.children}
        </QueryClientProvider>
      ),
    }
  ).result

afterEach(() => {
  onlineManager.setOnline(true)
  cleanup()
  vi.resetAllMocks()
})

it("asks for JSON, and adds question and answer once it has worked", async () => {
  const answer = Promise.withResolvers<string>()
  const asked = Promise.withResolvers<void>()
  mocks.request.mockImplementation(() => {
    asked.resolve()
    return answer.promise
  })
  const assistant = mount()
  const done = assistant.submit("What is this?")
  await asked.promise
  expect(assistant.busy()).toBe(true)
  expect(assistant.messages()).toEqual([])
  answer.resolve('{"type":"answer","message":"Ready"}')
  await done
  flush()
  expect(mocks.request).toHaveBeenCalledWith(
    expect.objectContaining({ json: true })
  )
  expect(assistant.messages().map((message) => message.content)).toEqual([
    "What is this?",
    "Ready",
  ])
})

it("says at once that there is no connection", async () => {
  mocks.request.mockRejectedValue(new TypeError("Failed to fetch"))
  const assistant = mount()
  onlineManager.setOnline(false)
  await assistant.submit("What is this?")
  flush()
  expect(assistant.error()).toMatch(/^Check your connection/)
  expect(assistant.busy()).toBe(false)
  expect(assistant.messages()).toEqual([])
  onlineManager.setOnline(true)
  await client.resumePausedMutations()
  expect(client.isMutating()).toBe(0)
  expect(mocks.request).toHaveBeenCalledTimes(1)
})
