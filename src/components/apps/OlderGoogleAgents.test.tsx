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
import { olderGoogleInUse, OlderGoogleUsesSchema } from "@/api/googleMove"
import { DittoHTTPError } from "@/types/errors"
import { OlderGoogleAgents } from "./OlderGoogleAgents"

const mocks = vi.hoisted(() => ({
  move: vi.fn(),
  confirm: vi.fn(),
  agents: [] as unknown[],
  signIn: (_: string) => {},
}))

vi.mock("@/api/googleMove", async (original) => ({
  ...(await original<typeof import("@/api/googleMove")>()),
  moveAgentGoogleTools: mocks.move,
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
  useDittoQuery: () => ({ data: { uses: [], agents: mocks.agents } }),
}))
vi.mock("@/lib/queryData", () => ({
  queryData: (query: { data: unknown }) => query.data,
}))

const app = (
  slug: string,
  ...accounts: { id: string; email: string; isDefault?: boolean }[]
) =>
  ({
    slug,
    name: slug,
    connections: accounts.map(({ id, email, isDefault }) => ({
      id,
      status: "ACTIVE",
      alias: "",
      isDefault,
      identity: { email, name: "" },
    })),
  }) as unknown as ComposioApp
const mail = app("gmail", { id: "mail", email: "me@example.com" })
const same = [
  app("googlesuper", { id: "super", email: "me@example.com" }),
  mail,
]
const agent = {
  id: "a1",
  name: "Mail helper",
  products: ["gmail"],
  tools: ["gmail__fetch_emails"],
}

describe("OlderGoogleAgents", () => {
  beforeEach(() => {
    mocks.agents = [agent]
    mocks.move.mockResolvedValue({ ok: { left: [] } })
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })
  const show = (apps: ComposioApp[]) =>
    render(() => <OlderGoogleAgents open apps={apps} />)
  const press = () =>
    fireEvent.click(screen.getByRole("button", { name: "Move Mail helper" }))

  it("moves an agent of the same account at once", async () => {
    show(same)
    press()
    await screen.findByText("Moved to your one Google sign-in")
    expect(mocks.move).toHaveBeenCalledWith("user-1", "a1", "super")
    expect(mocks.confirm).not.toHaveBeenCalled()
  })

  it("says so when some tools stay, and when all of them do", async () => {
    mocks.move.mockResolvedValueOnce({ ok: { left: ["gmail_send"] } })
    show(same)
    press()
    await screen.findByText(/Tools without a match stay/)
    cleanup()
    mocks.move.mockResolvedValueOnce({
      err: new DittoHTTPError(422, "no", {
        payload: { code: "google_move_by_hand" },
      }),
    })
    show(same)
    press()
    await screen.findByText(/These tools have no match/)
  })

  it("offers the default account, which agents act in, and asks first", async () => {
    mocks.confirm.mockResolvedValue(true)
    show([
      app(
        "googlesuper",
        { id: "match", email: "me@example.com" },
        { id: "default", email: "other@example.com", isDefault: true }
      ),
      mail,
    ])
    press()
    await waitFor(() =>
      expect(mocks.move).toHaveBeenCalledWith("user-1", "a1", "default")
    )
    expect(mocks.confirm.mock.calls[0][0].title).toContain("other@example.com")
  })

  it("asks for a default when several sign-ins have none", () => {
    show([
      app(
        "googlesuper",
        { id: "one", email: "me@example.com" },
        { id: "two", email: "other@example.com" }
      ),
      mail,
    ])
    screen.getByText(/Choose a default Google account first/)
    const button = screen.getByRole("button", { name: "Move Mail helper" })
    expect((button as HTMLButtonElement).disabled).toBe(true)
  })

  it("changes nothing on a no, or when another person signs in", async () => {
    mocks.confirm.mockResolvedValueOnce(false)
    show([same[0]])
    press()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(1))
    let answer = (_: boolean) => {}
    mocks.confirm.mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve))
    )
    await mocks.confirm.mock.results.at(-1)?.value
    press()
    await waitFor(() => expect(mocks.confirm).toHaveBeenCalledTimes(2))
    mocks.signIn("user-2")
    answer(true)
    await mocks.confirm.mock.results.at(-1)?.value
    expect(mocks.move).not.toHaveBeenCalled()
  })

  it("leaves out agents that can't be moved", () => {
    mocks.agents = [{ ...agent, template: true }]
    show(same)
    expect(screen.queryByText("Mail helper")).toBeNull()
    cleanup()
    mocks.agents = [agent]
    show([mail])
    expect(screen.queryByText("Mail helper")).toBeNull()
  })

  it("reads an answer from before agents were listed", () => {
    expect(OlderGoogleUsesSchema.parse({ uses: [] }).agents).toEqual([])
  })

  it("counts an agent, a template's too, as using the older connection", () => {
    const listed = (agents: unknown[]) =>
      OlderGoogleUsesSchema.parse({ uses: [], agents })
    expect(olderGoogleInUse(listed([{ ...agent, template: true }]))).toBe(true)
    expect(olderGoogleInUse(listed([]))).toBe(false)
  })
})
