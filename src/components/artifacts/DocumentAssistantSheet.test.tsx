import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Show } from "solid-js"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { User } from "firebase/auth"
import type { DocumentAssistantContext } from "@/lib/documentAssistant"
import { useDocumentAssistant } from "@/hooks/useDocumentAssistant"
import DocumentAssistantSheet from "./DocumentAssistantSheet"

const user: User = {
  uid: "test-user",
  email: "test@example.com",
  emailVerified: true,
  displayName: "Test User",
  photoURL: null,
  phoneNumber: null,
  providerId: "firebase",
  providerData: [],
  isAnonymous: false,
  metadata: {},
  refreshToken: "",
  tenantId: null,
  delete: async () => {},
  getIdToken: async () => "test-token",
  getIdTokenResult: async () => ({
    token: "test-token",
    claims: {},
    authTime: "",
    issuedAtTime: "",
    expirationTime: "",
    signInProvider: "password",
    signInSecondFactor: null,
  }),
  reload: async () => {},
  toJSON: () => ({ uid: "test-user" }),
}

const mocks = vi.hoisted(() => ({ request: vi.fn() }))
vi.mock("@/api/documentAssistant", () => ({
  requestDocumentAssistant: mocks.request,
}))
vi.mock("@/lib/errors", () => ({
  notifyError: () => ({ message: "Couldn't edit the document. Try again." }),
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

afterEach(() => {
  cleanup()
  mocks.request.mockReset()
})

describe("document assistant failed request recovery", () => {
  it("retains the failed prompt beside a new draft across close and reopen, and retries only that prompt", async () => {
    let rejectRequest!: (cause: Error) => void
    mocks.request.mockImplementationOnce(
      () =>
        new Promise<string>((_resolve, reject) => {
          rejectRequest = reject
        })
    )
    mocks.request.mockResolvedValueOnce(
      JSON.stringify({ type: "answer", message: "Done" })
    )
    const client = new QueryClient({
      defaultOptions: { mutations: { retry: false } },
    })
    const Parent = () => {
      const [open, setOpen] = createSignal(true)
      const [instruction, setInstruction] = createSignal(
        "Fix the first sentence"
      )
      const [scope, setScope] = createSignal("file-1")
      const assistant = useDocumentAssistant({
        scopeKey: scope,
        captureContext: () =>
          ({
            user,
            scopeKey: scope(),
            artifactId: scope(),
            agentId: "agent-1",
            kgID: "kg-1",
            revision: 1,
            title: "Document",
            snapshot: {
              serializedMarkdown: "Original",
              documentJSON: {
                type: "doc",
                content: [
                  {
                    type: "paragraph",
                    content: [{ type: "text", text: "Original" }],
                  },
                ],
              },
              fingerprint: "original",
              blocks: [],
              selection: { from: 1, to: 1, text: "", blockIds: [] },
            },
          }) as DocumentAssistantContext,
      })
      return (
        <>
          <button onClick={() => setOpen(true)}>Reopen assistant</button>
          <button onClick={() => setScope("file-2")}>Switch document</button>
          <Show when={open()}>
            <DocumentAssistantSheet
              title="Document"
              instruction={instruction()}
              onInstructionChange={setInstruction}
              selectionText=""
              imageHydrationToken={0}
              busy={assistant.busy()}
              error={assistant.error() ?? ""}
              failedInstruction={assistant.failedInstruction()}
              messages={assistant.messages()}
              variants={[]}
              selectedVariantId=""
              reviewError=""
              reviewNotice=""
              applied={false}
              canUndo={false}
              requestDisabled={false}
              onSelectVariant={() => {}}
              onSubmit={async (value) => !!(await assistant.submit(value))}
              onApply={() => {}}
              onDiscard={() => {}}
              onUndo={() => {}}
              onStop={assistant.stop}
              onClose={() => setOpen(false)}
            />
          </Show>
        </>
      )
    }
    render(() => (
      <QueryClientProvider client={client}>
        <Parent />
      </QueryClientProvider>
    ))
    fireEvent.click(
      screen.getByRole("button", { name: "Send editing request" })
    )
    await waitFor(() => expect(mocks.request).toHaveBeenCalledTimes(1))
    fireEvent.input(
      screen.getByRole("textbox", { name: "Document editing instructions" }),
      { target: { value: "Then shorten the conclusion" } }
    )
    rejectRequest(new Error("provider failure"))
    await waitFor(() =>
      expect(screen.getByText("Fix the first sentence")).toBeVisible()
    )
    expect(screen.getByRole("textbox")).toHaveValue(
      "Then shorten the conclusion"
    )
    fireEvent.click(
      screen.getAllByRole("button", { name: "Close document assistant" })[1]!
    )
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "Reopen assistant" }))
    expect(screen.getByText("Fix the first sentence")).toBeVisible()
    expect(screen.getByRole("textbox")).toHaveValue(
      "Then shorten the conclusion"
    )
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Retry" })
      ).not.toBeInTheDocument()
    )
    expect(mocks.request).toHaveBeenCalledTimes(2)
    expect(JSON.parse(mocks.request.mock.calls[1]![0].prompt).instruction).toBe(
      "Fix the first sentence"
    )
    expect(screen.getByRole("textbox")).toHaveValue(
      "Then shorten the conclusion"
    )
    fireEvent.click(
      screen.getAllByRole("button", { name: "Close document assistant" })[1]!
    )
    fireEvent.click(screen.getByRole("button", { name: "Switch document" }))
    fireEvent.click(screen.getByRole("button", { name: "Reopen assistant" }))
    expect(screen.queryByText("Fix the first sentence")).not.toBeInTheDocument()
    client.clear()
  })
})
