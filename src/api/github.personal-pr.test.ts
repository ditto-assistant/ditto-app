import { expect, it, vi } from "vitest"
import {
  getPersonalPRConversation,
  GitHubPRConversationDeletedError,
  listPersonalPRConversations,
} from "./github"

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

it("loads live personal PR conversation metadata by thread id", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(
      JSON.stringify({
        threadId: "thread-42",
        actor: { id: 11, login: "alice" },
        pullRequest: {
          repository: "acme/demo",
          repositoryId: 17,
          number: 42,
          title: "Improve PR chat",
          body: "Summary text",
          url: "https://github.com/acme/demo/pull/42",
          state: "open",
          draft: false,
          author: { login: "bob" },
          baseRef: "main",
          baseSha: "1111111111111111111111111111111111111111",
          headRef: "feat/pr-chat",
          headSha: "abcdef1234567890abcdef1234567890abcdef12",
          additions: 80,
          deletions: 12,
          changedFiles: 4,
          labels: [{ name: "ux", color: "1d76db" }],
        },
      }),
      { status: 200 }
    )
  )

  const detail = await getPersonalPRConversation("preview-user", "thread-42")
  expect(detail.threadId).toBe("thread-42")
  expect(detail.actor.login).toBe("alice")
  expect(detail.pullRequest.repository).toBe("acme/demo")
  expect(detail.pullRequest.headRef).toBe("feat/pr-chat")
  expect(detail.pullRequest.additions).toBe(80)
})

it("throws GitHubPRConversationDeletedError when the conversation detail returns 410", async () => {
  fetchMock.mockResolvedValueOnce(new Response("", { status: 410 }))
  await expect(
    getPersonalPRConversation("preview-user", "deleted-thread")
  ).rejects.toBeInstanceOf(GitHubPRConversationDeletedError)
})
