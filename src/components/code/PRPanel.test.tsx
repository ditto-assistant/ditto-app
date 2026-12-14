import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, expect, it, vi } from "vitest"
import { createSignal, flush } from "solid-js"
import { parsePRCard, type PRCard } from "@/api/prPanel"
import { PRConversationCard, PRPanel } from "./PRPanel"
import { descriptionText, reviewText, runLink, splitPatch } from "./prEvidence"
const mock = vi.hoisted(() => ({ fetch: vi.fn(), active: (): string => "t" }))
vi.mock("@/lib/fetch", () => ({ fetchWithDittoHeaders: mock.fetch }))
vi.mock("@/firebaseConfig", () => ({
  getAPIBaseURL: () => "https://example.com",
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({
    user: () => ({ uid: "a" }),
    accountScopedStateVersion: () => 2,
  }),
}))
vi.mock("@/lib/codeThreads", () => ({
  activePersonalPRThreadId: () => mock.active(),
}))
vi.mock("./usePersonalPRConversation", () => ({
  usePersonalPRConversation: () => ({
    detail: () => ({ pullRequest: source }),
    query: { isPending: false },
    connection: () => ({ githubUserId: 5, id: "conn" }),
  }),
}))
const headSha = "a".repeat(40),
  baseSha = "b".repeat(40)
const source = {
  threadId: "t",
  repository: "acme/demo",
  number: 7,
  headSha,
  baseSha,
}
const card: PRCard = {
  ...source,
  kind: "personal_pr_panel",
  focus: { view: "diff", headSha, path: "src/foo.ts", line: 22 },
}
const diff = {
  headSha,
  baseSha,
  totalFiles: 1,
  files: [
    {
      filename: "src/foo.ts",
      status: "modified",
      patch: "@@ -20,2 +21,2 @@\n same\n-old\n+new",
      patchTruncated: false,
      patchUnavailable: false,
    },
  ],
  incomplete: false,
}
const reply = (data: unknown) =>
  mock.fetch.mockResolvedValueOnce(Response.json(data))
afterEach(() => {
  cleanup()
  mock.fetch.mockReset()
  mock.active = () => "t"
})
it("displays verified tool evidence inline and opens the changed line on that head", async () => {
  expect(parsePRCard(JSON.stringify(card))).toEqual(parsePRCard(card))
  expect(
    parsePRCard({ ...card, focus: { ...card.focus, path: "../escape" } })
  ).toBeUndefined()
  reply(diff)
  render(() => <PRConversationCard card={card} />)
  const line = await screen.findByText("+new")
  expect(line.closest("[data-focus]")).toBeTruthy()
  expect(line.closest("a")).toHaveAttribute(
    "href",
    "https://github.com/acme/demo/blob/" + headSha + "/src/foo.ts#L22"
  )
  expect(screen.getByText("-old").closest("a")?.href).toContain(
    baseSha + "/src/foo.ts#L21"
  )
  expect(mock.fetch).toHaveBeenCalledTimes(1)
  expect(screen.queryByRole("button", { name: "Files" })).toBeNull()
  await fireEvent.click(screen.getByLabelText("Close evidence"))
  expect(screen.getByText("Reopen evidence")).toBeVisible()
})
it("does not fetch for an old head or an unrelated thread", () => {
  render(() => (
    <PRConversationCard
      card={{ ...card, focus: { ...card.focus, headSha: baseSha } }}
    />
  ))
  expect(screen.getByText(/no longer available/)).toBeVisible()
  mock.active = () => "other"
  render(() => <PRConversationCard card={card} />)
  expect(screen.getByText(/original PR conversation/)).toBeVisible()
  expect(mock.fetch).not.toHaveBeenCalled()
})
it("opens an inline review at the changed hunk and returns to discussion", async () => {
  const comments = {
    headSha,
    reviews: null,
    reviewComments: [
      {
        id: 123,
        author: "sam",
        body: "<img> unsafe",
        path: "src/foo.ts",
        line: 22,
        commitId: headSha,
      },
    ],
    issueComments: null,
    reviewsIncomplete: false,
    reviewCommentsIncomplete: false,
    issueCommentsIncomplete: false,
  }
  reply(comments)
  reply(diff)
  reply(comments)
  render(() => <PRPanel source={source} actor={5} />)
  expect(mock.fetch).not.toHaveBeenCalled()
  await fireEvent.click(screen.getByText("Reviews"))
  await fireEvent.click(await screen.findByText("src/foo.ts:22"))
  expect((await screen.findByText("+new")).closest("[data-focus]")).toBeTruthy()
  await fireEvent.click(screen.getByText("Previous view"))
  expect(await screen.findByText("unsafe")).toBeVisible()
  expect(document.querySelector("img")).toBeNull()
})
it("never links a failed check to the provider homepage", async () => {
  reply({
    headSha,
    checkRuns: [
      {
        name: "ci",
        status: "completed",
        conclusion: "failure",
        detailsUrl: "https://example.com/",
      },
    ],
    statuses: null,
    checkRunsIncomplete: false,
    statusesIncomplete: false,
  })
  render(() => <PRPanel source={source} actor={5} />)
  await fireEvent.click(screen.getByText("Checks"))
  expect(
    await screen.findByRole("link", { name: /Open PR checks/ })
  ).toHaveAttribute("href", "https://github.com/acme/demo/pull/7/checks")
})
it("hides stale data on an actor change and cancels an outstanding read", async () => {
  const [actor, setActor] = createSignal(5)
  reply(diff)
  mock.fetch.mockReturnValueOnce(new Promise(() => {}))
  render(() => (
    <PRPanel source={source} actor={actor()} initial={{ view: "diff" }} />
  ))
  await screen.findByText("+new")
  setActor(6)
  flush()
  await waitFor(() => expect(mock.fetch).toHaveBeenCalledTimes(2))
  expect(screen.queryByText("+new")).toBeNull()
  await fireEvent.click(screen.getByLabelText("Close evidence"))
  expect(mock.fetch.mock.calls[1][1].signal.aborted).toBe(true)
})
it("rejects mismatched revisions and retries", async () => {
  reply({ ...diff, headSha: baseSha })
  reply(diff)
  render(() => <PRPanel source={source} actor={5} initial={{ view: "diff" }} />)
  expect(await screen.findByText(/Revision changed/)).toBeVisible()
  expect(screen.queryByText("+new")).toBeNull()
  await fireEvent.click(screen.getByText("Retry"))
  expect(await screen.findByText("+new")).toBeVisible()
})
it("shows an unread file without an automatic retry", async () => {
  reply({
    revision: headSha,
    path: "src/A B.ts",
    content: "line",
    startLine: 83,
    truncated: false,
  })
  render(() => (
    <PRConversationCard
      card={{
        threadId: "t",
        kind: "personal_pr_file_issue",
        reason: "bounds",
        path: "src/A B.ts",
        side: "head",
        line: 83,
      }}
    />
  ))
  expect(mock.fetch).not.toHaveBeenCalled()
  await fireEvent.click(screen.getByText(/Retry on current revision/))
  expect(await screen.findByText("line")).toBeVisible()
  const url = new URL(mock.fetch.mock.calls[0][0])
  expect(url.searchParams.get("path")).toBe("src/A B.ts")
  expect(url.searchParams.get("start")).toBe("63")
})
it("resets dual gutters per hunk and strips template markup", () => {
  expect(
    splitPatch("@@ -1 +1 @@\n-old\n+new\n@@ -19 +30 @@\n same").at(-1)
  ).toMatchObject({ old: 19, next: 30 })
  expect(
    descriptionText(
      "<!-- hidden --><details><summary>hello</summary></details>"
    )
  ).toBe("hello")
  expect(runLink("javascript:void(0)")).toBeUndefined()
})

it("reads an expanded tool response as a target only, never replaying private source", () => {
  const value = parsePRCard(
    JSON.stringify({ ...card, file: { content: "hidden".repeat(2500) } })
  )
  expect(value).toEqual(parsePRCard(card))
  expect(reviewText("### Review\n**Fixed** in `a.go`")).toBe(
    "Review\nFixed in a.go"
  )
})

it("turns partial provider HTML into readable rows without interpreting markup", () => {
  expect(
    reviewText(
      '<table>\n<thead><tr><th width="20">Package</th> <th>Supply Chain<br/>Security</th></tr></thead><tr><td><a href="x">ReportLab</a></td><td>OK</td></tr><script>bad()</script><sub>Details</sub>'
    )
  ).toBe("Package · Supply Chain Security\nReportLab · OK\nDetails")
  expect(reviewText("Map<K, V> and x < y")).toBe("Map<K, V> and x < y")
})

it("bounds long inline patches around the exact line and preserves expansion", async () => {
  reply({
    ...diff,
    files: [
      {
        ...diff.files[0],
        patch:
          "@@ -0,0 +1,60 @@\n" +
          Array.from({ length: 60 }, (_, i) => "+statement" + (i + 1)).join(
            "\n"
          ),
      },
    ],
  })
  render(() => <PRConversationCard card={card} />)
  const line = await screen.findByText("+statement22")
  expect(line.closest("a")?.href).toContain("#L22")
  expect(document.querySelectorAll(".pr-line")).toHaveLength(12)
  expect(screen.queryByText("+statement60")).toBeNull()
  await fireEvent.click(screen.getByText("Show all loaded lines"))
  expect(await screen.findByText("+statement60")).toBeVisible()
})

it("omits a provider link cut off mid-tag without losing the preceding row", () => {
  expect(
    reviewText(
      'Updated · ReportLab <a href="https://example.org/scan?tab=dependenc…'
    )
  ).toBe("Updated · ReportLab")
})

it("refines a diff focus on the loaded page without losing ready state", async () => {
  reply({
    ...diff,
    totalFiles: 2,
    files: [
      {
        ...diff.files[0],
        filename: "first.ts",
        patch: "@@ -1 +1 @@\n-first\n+updated",
      },
      ...diff.files,
    ],
  })
  const [current, setCurrent] = createSignal<PRCard>({
    ...card,
    automatic: true,
    focus: { view: "diff", headSha, offset: 0 },
  })
  render(() => <PRConversationCard card={current()} />)
  await screen.findByText("+updated")
  const status = screen.getByText("Evidence ready")
  setCurrent(card)
  flush()
  expect(mock.fetch).toHaveBeenCalledTimes(1)
  expect(screen.getByText("Evidence ready")).toBe(status)
  expect((await screen.findByText("+new")).closest("[data-focus]")).toBeTruthy()
  await fireEvent.click(screen.getByLabelText("Close evidence"))
  setCurrent({ ...card, focus: { ...card.focus, line: 21 } })
  flush()
  expect(screen.getByText("Reopen evidence")).toBeVisible()
  expect(mock.fetch).toHaveBeenCalledTimes(1)
})

it("shares an outstanding diff across answers until the last reader closes", async () => {
  mock.fetch.mockReturnValueOnce(new Promise(() => {}))
  render(() => (
    <>
      <PRConversationCard card={card} />
      <PRConversationCard
        card={{ ...card, focus: { ...card.focus, line: 21 } }}
      />
    </>
  ))
  await waitFor(() =>
    expect(screen.getAllByText(/Loading this revision/)).toHaveLength(2)
  )
  expect(mock.fetch).toHaveBeenCalledTimes(1)
  const signal = mock.fetch.mock.calls[0][1].signal
  await fireEvent.click(screen.getAllByLabelText("Close evidence")[0])
  expect(signal.aborted).toBe(false)
  await fireEvent.click(screen.getByLabelText("Close evidence"))
  expect(signal.aborted).toBe(true)
  reply(diff)
  await fireEvent.click(screen.getAllByText("Reopen evidence")[0])
  expect(await screen.findByText("+new")).toBeVisible()
  expect(mock.fetch).toHaveBeenCalledTimes(2)
})
it("shares concurrent Reviews, then revalidates after settlement", async () => {
  const result = {
    headSha,
    reviews: null,
    reviewComments: null,
    issueComments: null,
    reviewsIncomplete: false,
    reviewCommentsIncomplete: false,
    issueCommentsIncomplete: false,
  }
  reply(result)
  const review: PRCard = { ...card, focus: { view: "comments", headSha } }
  render(() => (
    <>
      <PRConversationCard card={review} />
      <PRConversationCard card={review} />
    </>
  ))
  await waitFor(() =>
    expect(screen.getAllByText("Evidence ready")).toHaveLength(2)
  )
  expect(mock.fetch).toHaveBeenCalledTimes(1)
  await fireEvent.click(screen.getAllByLabelText("Close evidence")[0])
  reply(result)
  await fireEvent.click(screen.getByText("Reopen evidence"))
  await waitFor(() =>
    expect(screen.getAllByText("Evidence ready")).toHaveLength(2)
  )
  expect(mock.fetch).toHaveBeenCalledTimes(2)
})
it("isolates pending reads by connection, actor and diff page", async () => {
  mock.fetch.mockImplementation(() => new Promise(() => {}))
  render(() => (
    <>
      <PRPanel
        source={source}
        actor={5}
        connectionId="a"
        initial={{ view: "diff" }}
      />
      <PRPanel
        source={source}
        actor={6}
        connectionId="a"
        initial={{ view: "diff" }}
      />
      <PRPanel
        source={source}
        actor={5}
        connectionId="b"
        initial={{ view: "diff" }}
      />
      <PRPanel
        source={source}
        actor={5}
        connectionId="a"
        initial={{ view: "diff", offset: 20 }}
      />
    </>
  ))
  await waitFor(() => expect(mock.fetch).toHaveBeenCalledTimes(4))
})
