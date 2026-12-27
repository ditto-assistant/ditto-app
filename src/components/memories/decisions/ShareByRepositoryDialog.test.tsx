import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { Loading } from "solid-js"
import { beforeEach, describe, expect, it, vi } from "vitest"
import ShareByRepositoryDialog from "./ShareByRepositoryDialog"

const mocks = vi.hoisted(() => ({ fetch: vi.fn() }))
vi.mock("@/lib/fetchDittoAPI", () => ({ fetchDittoAPIOrThrow: mocks.fetch }))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "u1" }), isLoading: () => false }),
}))

const memory = (id: string, status: string, extra: object = {}) => ({
  id,
  title: `Title ${id}`,
  preview: `Preview ${id}`,
  timestamp: "2026-04-01T12:00:00Z",
  author: { uid: "u1", name: "Ada" },
  status,
  ...extra,
})
let previews: Record<string, object>
let posts: Array<{ url: string; body: unknown }>
let results: object[]

beforeEach(() => {
  posts = []
  results = []
  previews = {
    "o/app": {
      memories: [
        memory("plain", "ready"),
        memory("files", "ready", { files: 2 }),
        memory("secret", "blocked", { reasons: ["possible api key"] }),
        memory("public", "shared", { url: "https://x.test/share/1" }),
        memory("newer", "something-new"),
      ],
      total: 5,
    },
    "o/api": { memories: [], total: 0 },
  }
  mocks.fetch.mockReset()
  mocks.fetch.mockImplementation(
    async (
      input: string | ((uid: string) => string),
      schema: { parse: (value: unknown) => unknown },
      options?: { method?: string; body?: unknown }
    ) => {
      const url = typeof input === "string" ? input : input("u1")
      if (options?.method === "POST") {
        posts.push({ url, body: options.body })
        return schema.parse({ results })
      }
      const params = new URL(url, "https://x.test").searchParams
      if (url.includes("/share"))
        return schema.parse(
          previews[
            params.getAll("repo").join("+") +
              (params.has("offset") ? `@${params.get("offset")}` : "")
          ]
        )
      return schema.parse({
        repos: [
          { name: "o/app", count: 5 },
          { name: "o/api", count: 1 },
        ],
      })
    }
  )
})

const open = (initialRepo = "") => {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const onClose = vi.fn()
  render(() => (
    <QueryClientProvider client={client}>
      <Loading>
        <ShareByRepositoryDialog
          kgId="app_acme_u1"
          initialRepo={initialRepo}
          onClose={onClose}
        />
      </Loading>
    </QueryClientProvider>
  ))
  return onClose
}
const box = (id: string) =>
  screen.getByRole("checkbox", { name: new RegExp(`Title ${id}`) })
const submit = () => screen.getByRole("button", { name: /^Share publicly/ })

describe("ShareByRepositoryDialog", () => {
  it("previews nothing and shares nothing before a repository is chosen", async () => {
    open()
    const app = await screen.findByRole("button", { name: "o/app" })
    expect(submit()).toBeDisabled()
    expect(
      mocks.fetch.mock.calls.some(([url]) => String(url).includes("/share"))
    ).toBe(false)
    fireEvent.click(app)
    await screen.findByText("Title plain")
  })

  it("ticks only what was fully checked and can be shared", async () => {
    open("o/app")
    await screen.findByText("Title plain")
    expect(box("plain")).toBeChecked()
    expect(box("files")).not.toBeChecked()
    expect(box("files")).toBeEnabled()
    for (const id of ["secret", "public", "newer"]) {
      expect(box(id)).not.toBeChecked()
      expect(box(id)).toBeDisabled()
    }
    expect(screen.getByText(/possible api key/)).toBeInTheDocument()
    expect(submit()).toHaveTextContent("Share publicly (1)")
  })

  it("sends exactly the ticked memories and shows what happened", async () => {
    results = [
      { id: "plain", status: "shared", url: "https://x.test/share/2" },
      { id: "files", status: "blocked", reasons: ["possible token"] },
    ]
    open("o/app")
    await screen.findByText("Title plain")
    fireEvent.click(box("files"))
    await waitFor(() => expect(submit()).toHaveTextContent("(2)"))
    fireEvent.click(submit())
    await screen.findByText(/possible token/)
    expect(posts).toEqual([
      {
        url: "/api/v5/structured-memories/share?graph=app_acme_u1",
        body: { repos: ["o/app"], memoryIds: ["plain", "files"] },
      },
    ])
    expect(
      screen
        .getAllByRole("link", { name: "Open public link" })
        .map((link) => link.getAttribute("href"))
    ).toContain("https://x.test/share/2")
    expect(submit()).toBeDisabled()
  })

  it("does not link to an address that is not on the web", async () => {
    previews["o/app"] = {
      memories: [memory("odd", "shared", { url: "javascript:alert(1)" })],
      total: 1,
    }
    open("o/app")
    await screen.findByText("Public")
    expect(screen.queryByRole("link")).toBeNull()
  })

  it("drops the ticks when the repositories change", async () => {
    open("o/app")
    await screen.findByText("Title plain")
    fireEvent.click(screen.getByRole("button", { name: "o/app" }))
    fireEvent.click(screen.getByRole("button", { name: "o/api" }))
    await screen.findByText("No memories are about only these repositories.")
    expect(submit()).toBeDisabled()
  })

  it("shares one page at a time and says so", async () => {
    previews["o/app"] = { memories: [memory("plain", "ready")], total: 51 }
    previews["o/app@50"] = { memories: [memory("last", "ready")], total: 51 }
    results = [{ id: "last", status: "shared" }]
    open("o/app")
    await screen.findByText("Title plain")
    expect(screen.getByText(/Each page is shared on its own/)).toBeTruthy()
    fireEvent.click(box("plain"))
    fireEvent.click(screen.getByRole("button", { name: "Next" }))
    await screen.findByText("Title last")
    expect(submit()).toHaveTextContent("(1)")
    fireEvent.click(submit())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0].body).toEqual({ repos: ["o/app"], memoryIds: ["last"] })
    const previous = screen.getByRole("button", { name: "Previous" })
    await waitFor(() => expect(previous).toBeEnabled())
    fireEvent.click(previous)
    await screen.findByText("Title plain")
    expect(box("plain")).toBeChecked()
  })

  it("says an encrypted space keeps a readable copy", async () => {
    previews["o/app"] = { ...previews["o/app"], notice: "copy" }
    open("o/app")
    await screen.findByText(/This space is encrypted/)
  })
})
