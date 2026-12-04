import { expect, it, vi } from "vitest"
import { listPersonalPRConversations } from "./github"

const fetchMock = vi.hoisted(() => vi.fn())
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: fetchMock }))

it("preserves distinct conversation identities without inventing a total", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        items: [
          {
            threadId: "thread-one",
            repository: "owner/repo",
            repositoryId: 17,
            number: 1,
            title: "One",
            state: "open",
            mergedAt: null,
          },
          {
            threadId: "thread-two",
            repository: "owner/repo",
            repositoryId: 17,
            number: 2,
            title: "Two",
            state: "open",
            mergedAt: null,
          },
        ],
        unavailable: 0,
        hasMore: true,
      }),
      { status: 200 }
    )
  )

  const page = await listPersonalPRConversations("preview-user", 1)
  expect
    .soft(page.items.map((item) => item.id))
    .toEqual(["thread-one", "thread-two"])
  expect(page.hasMore).toBe(true)
  expect.soft(page).not.toHaveProperty("totalCount")
})
