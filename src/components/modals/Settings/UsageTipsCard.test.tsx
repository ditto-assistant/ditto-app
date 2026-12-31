import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import { fireEvent, render, screen, waitFor } from "@solidjs/testing-library"
import { beforeEach, describe, expect, it, vi } from "vitest"
import UsageTipsCard from "./UsageTipsCard"

const digest = {
  id: "unread_workflow:a1",
  kind: "unread_workflow",
  workflowId: "r1",
  workflowName: "Morning digest",
  count: 6,
  saving: { basis: "week", percent: 4.25 },
}

let tips: { id: string; [field: string]: unknown }[] = []
let answerStatus = 204
let uid = "user-1"
const posts: { url: string; body: unknown }[] = []
const { notifyError } = vi.hoisted(() => ({ notifyError: vi.fn() }))

function respond(url: string, init?: RequestInit) {
  if (init?.method !== "POST") {
    return Promise.resolve(
      new Response(JSON.stringify({ tips, windowDays: 28 }), {
        headers: { "Content-Type": "application/json" },
      })
    )
  }
  const body = JSON.parse(String(init.body)) as { id: string }
  posts.push({ url, body })
  if (answerStatus !== 204) {
    return Promise.resolve(new Response("{}", { status: answerStatus }))
  }
  // As the server does: an answered tip is no longer listed.
  if (!url.endsWith("/undo")) tips = tips.filter((tip) => tip.id !== body.id)
  else tips = [digest]
  return Promise.resolve(new Response(null, { status: 204 }))
}

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (url: string, init?: RequestInit) =>
    respond(url, init),
  fetchWithDittoHeadersForUser: (
    _user: unknown,
    url: string,
    init?: RequestInit
  ) => respond(url, init),
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid }) }),
}))
vi.mock("@/lib/errors/notifyError", () => ({ notifyError }))

function renderCard() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  const view = render(() => (
    <QueryClientProvider client={client}>
      <UsageTipsCard />
    </QueryClientProvider>
  ))
  return { ...view, client }
}

beforeEach(() => {
  tips = [digest]
  answerStatus = 204
  posts.length = 0
  notifyError.mockClear()
})

describe("UsageTipsCard", () => {
  it("approves with one tap, keeps the row, and undoes", async () => {
    renderCard()
    expect(await screen.findByText("Pause “Morning digest”")).toBeVisible()
    expect(screen.getByText("Its last 6 results are unread.")).toBeVisible()

    fireEvent.click(screen.getByRole("button", { name: "Approve" }))
    expect(await screen.findByText("Paused “Morning digest”")).toBeVisible()
    expect(posts).toEqual([
      {
        url: expect.stringContaining("/api/v5/me/usage-tips/approve"),
        body: { id: digest.id },
      },
    ])

    fireEvent.click(screen.getByRole("button", { name: "Undo" }))
    expect(await screen.findByRole("button", { name: "Approve" })).toBeVisible()
    expect(posts[1]!.url).toContain("/undo")
  })

  it("still offers Undo after leaving the tab, to that user only", async () => {
    const first = renderCard()
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }))
    await screen.findByRole("button", { name: "Undo" })
    first.unmount()

    uid = "user-2"
    const other = renderCard()
    await waitFor(() =>
      expect(other.client.getQueryCache().getAll()[0]?.state.status).toBe(
        "success"
      )
    )
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull()
    other.unmount()

    uid = "user-1"
    renderCard()
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }))
    expect(await screen.findByRole("button", { name: "Approve" })).toBeVisible()
  })

  it("hides a suggestion that is turned down", async () => {
    renderCard()
    fireEvent.click(await screen.findByRole("button", { name: "Not now" }))
    await waitFor(() => expect(screen.queryByTestId("usage-tip")).toBeNull())
    expect(posts[0]!.url).toContain("/dismiss")
  })

  it("leaves the suggestion in place when approving fails", async () => {
    answerStatus = 500
    renderCard()
    fireEvent.click(await screen.findByRole("button", { name: "Approve" }))
    await waitFor(() => expect(notifyError).toHaveBeenCalledOnce())
    expect(screen.queryByText("Paused “Morning digest”")).toBeNull()
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Approve" })).toBeEnabled()
    )
  })

  it("shows plan usage as a percentage and credits only for credit spend", async () => {
    tips = [
      digest,
      { ...digest, id: "p", saving: { basis: "period", percent: 1 } },
      {
        ...digest,
        id: "c",
        saving: { basis: "credits", creditUnits: 250_000_000 },
      },
    ]
    renderCard()
    expect(
      await screen.findByText("Saves about 4.3% of your weekly limit")
    ).toBeVisible()
    expect(
      screen.getByText("Saves about 1% of your plan's usage")
    ).toBeVisible()
    expect(
      screen.getByText("Saves about 250M Ditto usage credits a week")
    ).toBeVisible()
    expect(screen.getAllByText(/credits/)).toHaveLength(1)
  })

  it("skips a kind it doesn't know and shows nothing without tips", async () => {
    tips = [{ id: "x", kind: "from_the_future", count: 1 }]
    const { container, client } = renderCard()
    await waitFor(() =>
      expect(client.getQueryCache().getAll()[0]?.state.status).toBe("success")
    )
    expect(container.textContent).toBe("")
  })
})
