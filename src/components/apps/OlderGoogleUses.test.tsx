/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal, flush } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ComposioApp } from "@/api/composio"
import type { OlderGoogleUse } from "@/api/googleMove"
import { googleMoveTarget, OlderGoogleUses } from "./OlderGoogleUses"

const mocks = vi.hoisted(() => ({
  draft: vi.fn(),
  save: vi.fn(),
  confirm: vi.fn(),
  start: vi.fn(),
  uses: [] as unknown[],
  settle: (_: unknown) => {},
  signIn: (_: string) => {},
}))

vi.mock("@/api/googleMove", async (original) => ({
  ...(await original<typeof import("@/api/googleMove")>()),
  draftGoogleMove: mocks.draft,
}))
vi.mock("@/api/recipes", async (original) => ({
  ...(await original<typeof import("@/api/recipes")>()),
  updateRecipe: mocks.save,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => {
    const [uid, setUid] = createSignal("user-1")
    mocks.signIn = (next) => {
      setUid(next)
      flush()
    }
    return { user: () => ({ uid: uid() }) }
  },
}))
vi.mock("@/hooks/useConfirmationDialog", () => ({
  useConfirmationDialog: () => ({ requestConfirmation: mocks.confirm }),
}))
vi.mock("@tanstack/solid-query", () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}))
vi.mock("@/lib/useDittoQuery", () => ({
  useDittoQuery: () => ({ data: { uses: mocks.uses }, isSuccess: true }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (query: { data: unknown }) => query.data,
}))
vi.mock("@/hooks/useWorkflowRehearsal", () => ({
  useWorkflowRehearsal: () => {
    const [state, setState] = createSignal<{
      phase: string
      result?: unknown
    }>({ phase: "idle" })
    const [key, setKey] = createSignal<string | null>(null)
    mocks.settle = (result) => {
      setState({ phase: "done", result })
      flush()
    }
    return {
      phase: () => state().phase,
      result: () => state().result,
      triedKey: key,
      start: (req: unknown, id: string) => {
        mocks.start(req, id)
        setKey(id)
        setState({ phase: "trying" })
      },
    }
  },
}))

const app = (
  slug: string,
  ...accounts: { id: string; email?: string; isDefault?: boolean }[]
) =>
  ({
    slug,
    name: slug,
    connectionStatus: "connected",
    connections: accounts.map(({ id, email, isDefault }) => ({
      id,
      status: "ACTIVE",
      alias: "",
      isDefault,
      identity: email ? { email, name: "" } : undefined,
    })),
  }) as unknown as ComposioApp

const digest: OlderGoogleUse = {
  id: "w1",
  name: "Inbox digest",
  kind: "workflow",
  products: ["gmail"],
  tools: ["gmail__fetch_emails"],
}
const same = [
  app("googlesuper", { id: "super", email: "me@example.com" }),
  app("gmail", { id: "mail", email: "Me@example.com" }),
]
const draft = {
  updatedAt: "2026-12-31T00:00:00Z",
  spec: { name: "Inbox digest", steps: [] },
  summary: "",
  rewritten: false,
}

describe("googleMoveTarget", () => {
  it("is sure only of the same, single, known account", () => {
    expect(googleMoveTarget(digest, same)).toMatchObject({
      connection: { id: "super" },
      sure: true,
    })
    const other = app("gmail", { id: "mail", email: "other@example.com" })
    expect(googleMoveTarget(digest, [same[0], other])?.sure).toBe(false)
    expect(googleMoveTarget(digest, [same[0]])?.sure).toBe(false)
    const two = app(
      "gmail",
      { id: "a", email: "me@example.com", isDefault: true },
      { id: "b", email: "other@example.com" }
    )
    expect(googleMoveTarget(digest, [same[0], two])?.sure).toBe(false)
    expect(
      googleMoveTarget({ ...digest, tools: ["gmail_send"] }, same)?.sure
    ).toBe(false)
  })

  it("prefers the matching account over the default one", () => {
    const signIn = app(
      "googlesuper",
      { id: "default", email: "other@example.com", isDefault: true },
      { id: "match", email: "me@example.com" }
    )
    expect(googleMoveTarget(digest, [signIn, same[1]])?.connection.id).toBe(
      "match"
    )
  })
})

describe("OlderGoogleUses", () => {
  beforeEach(() => {
    mocks.uses = [digest]
    mocks.draft.mockResolvedValue({ ok: draft })
    mocks.save.mockResolvedValue({ ok: {} })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })
  const show = (apps: ComposioApp[]) =>
    render(() => <OlderGoogleUses open apps={apps} />)
  const press = () =>
    fireEvent.click(screen.getByRole("button", { name: "Move Inbox digest" }))

  it("saves the moved workflow only after its try passes", async () => {
    show(same)
    press()
    await waitFor(() => expect(mocks.start).toHaveBeenCalled())
    expect(mocks.confirm).not.toHaveBeenCalled()
    expect(mocks.draft).toHaveBeenCalledWith("user-1", "w1", "super")
    expect(mocks.save).not.toHaveBeenCalled()
    mocks.settle({ status: "passed", summary: "Found mail" })
    await screen.findByText("Moved to your one Google sign-in")
    expect(mocks.save).toHaveBeenCalledWith("user-1", "w1", {
      ...draft.spec,
      ifUnchangedSince: draft.updatedAt,
    })
  })

  it("changes nothing when the try falls short", async () => {
    show(same)
    press()
    await waitFor(() => expect(mocks.start).toHaveBeenCalled())
    mocks.settle({ status: "failed", summary: "Found no mail." })
    await screen.findByText(/Found no mail\./)
    expect(screen.getByText(/Nothing was changed\./)).toBeTruthy()
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it("asks before using an account it can't match", async () => {
    mocks.confirm.mockResolvedValue(false)
    show([same[0]])
    press()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled())
    expect(mocks.confirm.mock.calls[0][0].title).toContain("me@example.com")
    await Promise.resolve()
    expect(mocks.draft).not.toHaveBeenCalled()
  })

  it("drops the question when another person signs in meanwhile", async () => {
    let answer = (_: boolean) => {}
    mocks.confirm.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    show([same[0]])
    press()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalled())
    mocks.signIn("user-2")
    answer(true)
    await mocks.confirm.mock.results[0].value
    expect(mocks.draft).not.toHaveBeenCalled()
  })

  it("doesn't save a repair that nobody has seen", async () => {
    show(same)
    press()
    await waitFor(() => expect(mocks.start).toHaveBeenCalled())
    mocks.settle({
      status: "passed",
      summary: "Found mail",
      firstTry: { summary: "Found no mail." },
      repairedSpec: draft.spec,
    })
    await screen.findByText(/Found no mail\./)
    expect(mocks.save).not.toHaveBeenCalled()
  })

  it("drops a move when another person signs in", async () => {
    let answer = (_: unknown) => {}
    mocks.draft.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    show(same)
    press()
    await screen.findByText("Rewriting its steps…")
    mocks.signIn("user-2")
    answer({ ok: draft })
    await waitFor(() =>
      expect(
        screen.getByRole<HTMLButtonElement>("button", {
          name: "Move Inbox digest",
        }).disabled
      ).toBe(false)
    )
    expect(screen.queryByText("Rewriting its steps…")).toBeNull()
    expect(mocks.start).not.toHaveBeenCalled()
  })

  it("shows nothing without an active account to move to", () => {
    show([same[1]])
    expect(screen.queryByText("Inbox digest")).toBeNull()
    cleanup()
    show([app("googlesuper"), same[1]])
    expect(screen.queryByText("Inbox digest")).toBeNull()
  })
})
