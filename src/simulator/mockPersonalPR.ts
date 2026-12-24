import {
  addSimulatorPartsConversation,
  createSimulatorSession,
  simulatorRawResponse,
} from "./mockChatState"

// Repeatable Code → conversation → evidence → queue with no GitHub writes.
const actor = { id: 1, login: "ditto-assistant" }
const headSha = "a".repeat(40),
  baseSha = "b".repeat(40)
const repository = "acme/calendar"
const changes = [
  "Preserve local time across daylight saving changes",
  "Keep reminders in the selected time zone",
  "Update date-fns to v4",
  "Clear the active reminder on sign out",
  "Respect calendar start day",
  "Use locale-specific date formats",
  "Retain the selected week after refresh",
  "Handle a missing event organizer",
  "Keep invitations in chronological order",
  "Skip archived calendars",
  "Show the organizer in the sidebar",
  "Retry calendar sync after reconnect",
].map((title, i) => ({
  title,
  id: i + 1,
  number: 120 - i,
  repository,
  repositoryId: 1,
  headSha,
  baseSha,
  baseRef: "main",
  headRef: "calendar/" + (120 - i),
  additions: 1,
  deletions: 1,
  changedFiles: 1,
  state: "open",
  author: {
    login: i === 2 ? "dependabot[bot]" : i === 11 ? actor.login : "alex",
  },
  url: "https://github.com/" + repository + "/pull/" + (120 - i),
  updatedAt: new Date().toISOString(),
  body: "<details><summary>Calendar display</summary>Format event times in the calendar’s selected zone.</details>",
}))
const threads = new Map<string, (typeof changes)[number]>()
const path = "src/calendar/format.ts"
const content =
  "export function format(date: Date, zone: string) {\n  return date.toLocaleTimeString([], { timeZone: zone })\n}"
export function mockPersonalPR(url: URL, method: string) {
  const route = url.pathname.split("/github/")[1]
  if (!route) return
  if (method === "GET" && route === "pull-requests") {
    const items = changes.filter(
      (row) =>
        (row.author.login === actor.login) ===
        (url.searchParams.get("kind") === "authored")
    )
    return simulatorRawResponse({
      items,
      totalCount: items.length,
      hasMore: false,
      incomplete: false,
    })
  }
  if (method === "POST" && route.endsWith("/conversation")) {
    const pullRequest = changes.find(
      (row) =>
        route ===
        "repos/" + repository + "/pulls/" + row.number + "/conversation"
    )
    if (!pullRequest) return
    const threadId =
      Array.from(threads).find(([, pr]) => pr === pullRequest)?.[0] ??
      createSimulatorSession({
        title: pullRequest.title,
        metadata: { personalPR: true },
      }).id
    if (!threads.has(threadId) && pullRequest.number === 117) {
      addSimulatorPartsConversation(
        threadId,
        [{ type: "text", content: "Show the diff in format.ts" }],
        [
          {
            type: "tool_call",
            content: "",
            toolCall: {
              name: "get_personal_pr_diff",
              id: "sim-diff",
              args: "{}",
            },
          },
          {
            type: "tool_result",
            content: "",
            toolCallResponse: {
              id: "sim-diff",
              output: JSON.stringify({
                kind: "personal_pr_panel",
                automatic: true,
                repository,
                threadId,
                number: pullRequest.number,
                baseSha,
                focus: { view: "diff", headSha },
              }),
            },
          },
          {
            type: "text",
            content:
              "The selected time zone is passed to the formatter (format.ts:2).",
          },
        ]
      )
    }
    threads.set(threadId, pullRequest)
    return simulatorRawResponse({ threadId, actor, pullRequest })
  }
  if (method !== "GET" || !route.startsWith("pull-request-conversations/"))
    return
  const threadId = route.split("/")[1]!
  const pullRequest = threads.get(threadId)
  if (!pullRequest) return
  switch (url.searchParams.get("view")) {
    case "diff":
      return simulatorRawResponse({
        baseSha,
        headSha,
        totalFiles: 1,
        files: [
          {
            filename: path,
            status: "modified",
            additions: 1,
            deletions: 1,
            patch:
              "@@ -1,3 +1,3 @@\n export function format(date: Date, zone: string) {\n-  return date.toLocaleTimeString()\n+  return date.toLocaleTimeString([], { timeZone: zone })\n }",
            patchUnavailable: false,
            patchTruncated: false,
          },
        ],
        incomplete: false,
      })
    case "comments":
      return simulatorRawResponse({
        headSha,
        reviews: [],
        reviewComments: [
          {
            id: 21,
            author: "alex",
            body: "What happens with an invalid time zone?",
            path,
            line: 2,
            side: "RIGHT",
            commitId: headSha,
          },
        ],
        issueComments: [],
        reviewsIncomplete: false,
        reviewCommentsIncomplete: false,
        issueCommentsIncomplete: false,
      })
    case "checks":
      return simulatorRawResponse({
        headSha,
        checkRuns: [
          {
            name: "Calendar tests",
            status: "completed",
            conclusion: "failure",
            detailsUrl: "https://example.com/",
          },
        ],
        statuses: [],
        checkRunsIncomplete: false,
        statusesIncomplete: false,
      })
    case "file":
      return simulatorRawResponse({
        path,
        revision: headSha,
        startLine: 1,
        content,
        truncated: false,
      })
    default:
      return simulatorRawResponse({ threadId, actor, pullRequest })
  }
}
