import { flush } from "solid-js"
import { cleanup, render, screen } from "@solidjs/testing-library"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { AccountReach, HistoryReach } from "./ConnectionReach"

const mocks = vi.hoisted(() => ({
  graph: {} as Record<string, unknown>,
  graphs: undefined as Record<string, unknown>[] | undefined,
  shares: [] as { subjectId: string; subjectType?: string }[],
  friends: [] as unknown[],
  publicKg: null as string | null,
  asked: [] as string[],
  uid: "me" as string | undefined,
}))
const query = (data: unknown) => ({
  data,
  isPending: data === undefined,
  isSuccess: data !== undefined,
  isError: false,
})
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => mocks.uid && { uid: mocks.uid } }),
}))
vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => mocks.graph,
}))
vi.mock("@/hooks/useAccessibleKnowledgeGraphs", async (original) => ({
  ...(await original<object>()),
  useAccessibleKnowledgeGraphs: () => query(undefined),
  useCachedAccessibleKnowledgeGraphs: () => () => mocks.graphs ?? [],
}))
vi.mock("@/hooks/useAppStore", () => ({
  useGraphShares: (appId: () => string) => {
    mocks.asked.push(appId())
    return query({ shares: mocks.shares })
  },
}))
vi.mock("@/hooks/useKnowledgeGraphs", () => ({
  useKnowledgeGraphFriendShares: () => query(mocks.friends),
  useKnowledgeGraphSharingSettings: (kg: () => string) =>
    query({ publicSubscriptionsEnabled: mocks.publicKg === kg() }),
}))

const main = { alias: "main", kgID: "user_memories_me", isMain: true }
const own = { alias: "plans", kgID: "app_plans_me", appID: "plans" }
const open = (status: string, mode: string, alias: string, label: string) => {
  mocks.graph = { status, mode, alias, label }
}
const show = () => {
  render(() => (
    <>
      <AccountReach />
      <HistoryReach app="Slack" />
    </>
  ))
  flush()
}
const account = () => screen.queryByTestId("account-reach")?.textContent
const history = () => screen.queryByTestId("history-reach")?.textContent
const personalShared = () => screen.queryByTestId("personal-space-shared")

beforeEach(() => {
  mocks.graphs = [main, own]
  mocks.shares = []
  mocks.friends = []
  mocks.publicKg = null
  mocks.asked = []
  mocks.uid = "me"
  open("main", "personal", "main", "Personal Space")
})
afterEach(cleanup)

it("says nothing in a personal Space nobody else can open", () => {
  show()
  expect(document.body.textContent).toBe("")
  cleanup()
  open("resolved", "personal", "plans", "Plans")
  mocks.shares = [{ subjectId: "me" }]
  show()
  expect(document.body.textContent).toBe("")
  expect(mocks.asked).toContain("plans")
})

it.each(["company", "shared"])("names the open %s Space", (mode) => {
  open("resolved", mode, "acme", "Acme")
  show()
  expect(account()).toBe(
    "Ditto uses an account you connect when you ask, for what you set up, and for your own Home page. In a shared chat in Acme, everyone who can open the chat can read the answer."
  )
  expect(history()).toBe(
    "Your Slack history is saved in your personal Space, not in Acme."
  )
  expect(personalShared()).toBeNull()
  expect(mocks.asked).toEqual([])
})

it.each([
  ["a person", () => (mocks.shares = [{ subjectId: "someone" }])],
  // An agent with its own account signs in and opens the chat like a person.
  [
    "an agent's account",
    () => (mocks.shares = [{ subjectId: "scout", subjectType: "agent" }]),
  ],
  ["the public", () => (mocks.publicKg = "plans")],
])("counts an own Space as shared once it is open to %s", (_, share) => {
  open("resolved", "personal", "plans", "Plans")
  share()
  show()
  expect(account()).toContain("In a shared chat in Plans")
  expect(history()).toContain("not in Plans")
})

it.each([
  ["a friend", () => (mocks.friends = [{ id: 1 }])],
  ["the public", () => (mocks.publicKg = "")],
])("says who reaches the history of a Main shared with %s", (_, share) => {
  share()
  show()
  expect(account()).toBeUndefined()
  expect(personalShared()).toHaveTextContent(
    "People you share your personal Space with may get answers from this history."
  )
})

it("waits for the Space list, and says where history stays when a company took over Main", () => {
  open("resolved", "company", "acme", "Acme")
  mocks.friends = [{ id: 1 }]
  mocks.graphs = undefined
  show()
  expect(history()).toBeUndefined()
  cleanup()
  mocks.graphs = [
    {
      alias: "acme",
      kgID: "user_memories_me",
      isCompanyMain: true,
      name: "Acme main",
      companyName: "Acme",
    },
  ]
  show()
  expect(account()).toContain("Acme")
  expect(history()).toBeUndefined()
  expect(screen.getByTestId("history-company")).toHaveTextContent(
    "Acme uses your personal Space as its own now. Your Slack history is still saved, but Acme doesn't show it."
  )
  expect(personalShared()).toBeNull()
})

it("does not take the owner for somebody else while the account loads", () => {
  open("resolved", "personal", "plans", "Plans")
  mocks.shares = [{ subjectId: "me" }]
  mocks.uid = undefined
  show()
  expect(account()).toBeUndefined()
})

it("does not guess while the open Space is unknown", () => {
  open("loading", "company", "acme", "Acme")
  show()
  expect(account()).toBeUndefined()
})

it("says that others can use an MCP connection that was shared", () => {
  open("resolved", "company", "acme", "Acme")
  render(() => <AccountReach mcp />)
  flush()
  expect(screen.getByTestId("mcp-reach")).toHaveTextContent(
    "Others can use it through your account too, if you share it with them or with a Space, or share an agent that has it. In a shared chat in Acme, everyone who can open the chat can read the answer."
  )
  expect(account()).toBeUndefined()
})
