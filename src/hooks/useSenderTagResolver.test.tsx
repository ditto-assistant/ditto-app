import { flush } from "solid-js"
import { cleanup, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, Loading } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AccessibleKnowledgeGraphSchema } from "@/api/accessibleKnowledgeGraphs"
import { CompanyMemberSchema, CompanySchema } from "@/api/companies"
import { useSenderTagResolver } from "./useSenderTagResolver"

const transport = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: transport.fetch,
  fetchDittoAPI: vi.fn(),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "self" }) }),
}))
vi.mock("@/hooks/useThreads", () => ({
  useThreads: () => ({ activeThreadId: () => null, sessions: () => [] }),
}))
vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => false,
}))
const [alias, setAlias] = createSignal("acme")
vi.mock("@/hooks/activeGraphParam", () => ({
  activeGraphAlias: () => alias(),
}))

const graph = (id: string) =>
  AccessibleKnowledgeGraphSchema.parse({
    alias: id,
    kgID: `kg-${id}`,
    mode: "company",
    role: "editor",
    companyID: id,
  })
const company = (id: string) =>
  CompanySchema.parse({
    id,
    slug: id,
    name: id,
    mainKgID: `kg-${id}`,
  })
const member = (handle: string) =>
  CompanyMemberSchema.parse({
    id: "member-1",
    userUid: "other",
    handle,
    role: "member",
    status: "active",
  })

function fixture() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: Infinity } },
  })
  const graphs = { knowledgeGraphs: [graph("acme"), graph("beta")] }
  const companies = { companies: [company("acme"), company("beta")] }
  const members = { members: [member("alice")] }
  const betaMembers = { members: [member("bob")] }
  client.setQueryData(["accessibleKnowledgeGraphs", "self"], graphs)
  client.setQueryData(["companies", "self"], companies)
  client.setQueryData(["companyMembers", "acme", "self"], members)
  client.setQueryData(["companyMembers", "beta", "self"], betaMembers)
  transport.fetch.mockImplementation(async (url: string) => {
    if (url === "/api/v5/knowledge-graphs") return graphs
    if (url === "/api/v5/companies") return companies
    if (url === "/api/v5/companies/acme/members") return members
    if (url === "/api/v5/companies/beta/members") return betaMembers
    throw new Error(`Unexpected query: ${url}`)
  })
  const Feed = () => {
    const resolveSender = useSenderTagResolver()
    return (
      <div>
        <textarea aria-label="Composer" />
        <output data-testid="other">
          {resolveSender()("other")?.label ?? "no-tag"}
        </output>
        <output data-testid="unknown">
          {JSON.stringify(resolveSender()("unknown"))}
        </output>
        <output data-testid="self">
          {JSON.stringify(resolveSender()("self"))}
        </output>
      </div>
    )
  }
  const view = render(() => (
    <QueryClientProvider client={client}>
      <Loading fallback={<div data-testid="feed-fallback" />}>
        <Feed />
      </Loading>
    </QueryClientProvider>
  ))
  return { client, view }
}

beforeEach(() => {
  setAlias("acme")
  flush()
  transport.fetch.mockReset()
})
afterEach(cleanup)

describe("useSenderTagResolver", () => {
  it.each([
    {
      source: "accessible graphs",
      key: ["accessibleKnowledgeGraphs", "self"],
      url: "/api/v5/knowledge-graphs",
    },
    {
      source: "companies",
      key: ["companies", "self"],
      url: "/api/v5/companies",
    },
    {
      source: "enabled company members",
      key: ["companyMembers", "acme", "self"],
      url: "/api/v5/companies/acme/members",
    },
  ])(
    "keeps the focused feed attached through cached $source refetch",
    async ({ key, url }) => {
      const { client, view } = fixture()
      let observer: MutationObserver | undefined
      try {
        await waitFor(() =>
          expect(screen.getByTestId("other")).toHaveTextContent("@alice")
        )
        const textarea = screen.getByRole("textbox", { name: "Composer" })
        textarea.focus()
        const removals: Node[] = []
        observer = new MutationObserver((records) => {
          for (const record of records) {
            for (const node of record.removedNodes) {
              if (node === textarea || node.contains(textarea))
                removals.push(node)
            }
          }
        })
        observer.observe(view.container, { childList: true, subtree: true })
        // Not a forced write to a disabled placeholder: the real hook has a
        // valid company, is enabled, and must make an actual transport request.
        flush()
        expect(
          client
            .getQueryCache()
            .find({ queryKey: key, exact: true })
            ?.isActive()
        ).toBe(true)
        transport.fetch.mockClear()
        await client.refetchQueries({
          queryKey: key,
          exact: true,
          type: "active",
        })
        flush()
        expect(
          transport.fetch.mock.calls.some(([requested]) => requested === url)
        ).toBe(true)
        await Promise.resolve()
        flush()
        expect(screen.getByRole("textbox", { name: "Composer" })).toBe(textarea)
        flush()
        expect(removals).toHaveLength(0)
        flush()
        expect(document.activeElement).toBe(textarea)
        flush()
        expect(screen.getByTestId("other")).toHaveTextContent("@alice")
      } finally {
        observer?.disconnect()
        view.unmount()
        client.clear()
      }
    }
  )

  it("adopts same-timestamp rosters and company changes while preserving tag rules", async () => {
    const { client, view } = fixture()
    try {
      await waitFor(() =>
        expect(screen.getByTestId("other")).toHaveTextContent("@alice")
      )
      flush()
      expect(screen.getByTestId("self")).toHaveTextContent("null")
      flush()
      expect(screen.getByTestId("unknown")).toHaveTextContent(
        JSON.stringify({ uid: "unknown", label: "", resolved: false })
      )
      const key = ["companyMembers", "acme", "self"]
      for (const handle of ["alice-new", "alice-latest"]) {
        client.setQueryData(
          key,
          { members: [member(handle)] },
          { updatedAt: 42 }
        )
        await waitFor(() =>
          expect(screen.getByTestId("other")).toHaveTextContent(`@${handle}`)
        )
      }
      setAlias("beta")
      flush()
      await waitFor(() =>
        expect(screen.getByTestId("other")).toHaveTextContent("@bob")
      )
      client.setQueryData(["companyMembers", "beta", "self"], { members: [] })
      await waitFor(() =>
        expect(screen.getByTestId("other").textContent).toBe("")
      )
      setAlias("main")
      flush()
      flush()
      expect(screen.getByTestId("other")).toHaveTextContent("no-tag")
      flush()
      expect(screen.getByTestId("unknown")).toHaveTextContent("null")
    } finally {
      view.unmount()
      client.clear()
    }
  })
})
