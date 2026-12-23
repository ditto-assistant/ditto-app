import { flush } from "solid-js"
import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import type { OnboardingJourney } from "@/api/onboarding"
import { useOnboardingEditor } from "./useOnboardingEditor"

const mocks = vi.hoisted(() => ({
  user: () => ({ uid: "user-a" }),
  resolve: vi.fn(),
  patch: vi.fn(),
  activate: vi.fn(),
  get: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.user() }),
}))
vi.mock("@/api/onboarding", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/onboarding")>()),
  resolveRequirement: mocks.resolve,
  patchJourney: mocks.patch,
  activateJourney: mocks.activate,
  getJourney: mocks.get,
}))
const key = "onboarding-selections:v1:user-a:journey-1"
function fixture(revision = 3): OnboardingJourney {
  return {
    id: "journey-1",
    templateId: "google-docs-notion",
    templateVersion: 1,
    revision,
    stage: "setting_up",
    dismissed: false,
    agentId: "agent-1",
    acquisition: {},
    createdAt: "",
    updatedAt: "",
    requirements: [
      {
        id: "google-docs",
        label: "Google Docs",
        kind: "app_connection",
        provider: "composio",
        toolkitSlug: "googledocs",
        required: true,
        status: "unresolved",
        accounts: [],
      },
      {
        id: "notion",
        label: "Notion",
        kind: "app_connection",
        provider: "composio",
        toolkitSlug: "notion",
        required: true,
        status: "unresolved",
        accounts: [],
      },
    ],
  }
}
function deferred<T>() {
  let resolve!: (value: T) => void
  const promise = new Promise<T>((yes) => {
    resolve = yes
  })
  return { promise, resolve }
}
let client: QueryClient
beforeEach(() => {
  sessionStorage.clear()
  vi.clearAllMocks()
  client = new QueryClient()
  mocks.user = () => ({ uid: "user-a" })
})
afterEach(() => {
  cleanup()
  client.clear()
})
function mount(initial = fixture()) {
  const [source, setSource] = createSignal<OnboardingJourney | undefined>(
    initial
  )
  let editor!: ReturnType<typeof useOnboardingEditor>
  const Harness = () => {
    editor = useOnboardingEditor(source)
    return <div>{JSON.stringify(editor.view())}</div>
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Harness />
    </QueryClientProvider>
  ))
  return { editor: () => editor, setSource, view }
}
it("renders immediate choices over late GETs and caches only acknowledged owner-scoped responses", async () => {
  const first = deferred<OnboardingJourney>()
  const second = deferred<OnboardingJourney>()
  mocks.resolve
    .mockReturnValueOnce(first.promise)
    .mockReturnValueOnce(second.promise)
  const h = mount()
  const a = h
    .editor()
    .enqueue({ kind: "select", slot: "google-docs", connectionId: "docs-work" })
  const b = h
    .editor()
    .enqueue({ kind: "select", slot: "notion", connectionId: "notion-work" })
  flush()
  expect(h.view.container.textContent).toContain("notion-work")
  flush()
  expect(mocks.resolve).toHaveBeenCalledTimes(1)
  const saved = fixture(4)
  saved.requirements[0] = {
    ...saved.requirements[0],
    status: "connected",
    connectionId: "docs-work",
  }
  first.resolve(saved)
  await a
  h.setSource(fixture(3))
  flush()
  expect(h.editor().view()?.requirements[1].connectionId).toBe("notion-work")
  flush()
  expect(mocks.resolve.mock.calls[1][0].revision).toBe(4)
  const both = {
    ...saved,
    revision: 5,
    requirements: saved.requirements.map((r) =>
      r.id === "notion"
        ? { ...r, status: "connected" as const, connectionId: "notion-work" }
        : r
    ),
  }
  second.resolve(both)
  await b
  flush()
  expect(
    client.getQueryData(["onboarding-journey", "journey-1", "user-a"])
  ).toEqual(both)
  flush()
  expect(
    client.getQueryData(["onboarding-journey", "journey-1"])
  ).toBeUndefined()
  flush()
  expect(sessionStorage.getItem(key)).toBeNull()
})
it("restores unfinished selections after reload against the fresh server revision", async () => {
  sessionStorage.setItem(
    key,
    JSON.stringify([{ slot: "google-docs", connectionId: "docs-work" }])
  )
  const pending = deferred<OnboardingJourney>()
  mocks.resolve.mockReturnValue(pending.promise)
  const h = mount(fixture(11))
  await waitFor(() =>
    expect(mocks.resolve).toHaveBeenCalledWith({
      journeyId: "journey-1",
      slot: "google-docs",
      connectionId: "docs-work",
      revision: 11,
    })
  )
  flush()
  expect(h.editor().pending("google-docs")).toBe(true)
  flush()
  expect(h.editor().view()?.requirements[0].connectionId).toBe("docs-work")
  pending.resolve(fixture(12))
})
it("does not send queued actions or apply late results after an account switch", async () => {
  const [user, setUser] = createSignal({ uid: "user-a" })
  mocks.user = user
  const pending = deferred<OnboardingJourney>()
  mocks.resolve.mockReturnValue(pending.promise)
  const h = mount()
  const a = h
    .editor()
    .enqueue({ kind: "select", slot: "google-docs", connectionId: "docs-work" })
    .catch(() => {})
  const activate = h
    .editor()
    .enqueue({ kind: "activate" })
    .catch(() => {})
  setUser({ uid: "user-b" })
  pending.resolve(fixture(4))
  await Promise.all([a, activate])
  flush()
  expect(mocks.activate).not.toHaveBeenCalled()
  flush()
  expect(
    client.getQueryData(["onboarding-journey", "journey-1", "user-b"])
  ).toBeUndefined()
  flush()
  expect(h.editor().view()?.requirements[0].connectionId).toBeUndefined()
  flush()
  expect(sessionStorage.getItem(key)).toContain("docs-work")
})
