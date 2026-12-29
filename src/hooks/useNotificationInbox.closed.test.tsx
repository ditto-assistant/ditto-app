import { cleanup, render, waitFor } from "@solidjs/testing-library"
import { QueryClientProvider } from "@tanstack/solid-query"
import { createSignal, flush } from "solid-js"
import { afterEach, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/toolApprovals"
import {
  notificationList,
  resetNotificationsForTest,
  setNotificationScope,
} from "@/components/notifications/notificationList"
import { queryClient } from "@/lib/queryClient"
import {
  closeListedApproval,
  resetClosedApprovalsForTest,
  useNotificationInbox,
} from "./useNotificationInbox"

const api = vi.hoisted(() => ({
  inbox: vi.fn(),
  approvals: vi.fn(),
  language: () => "en" as string,
  texts: () => "en" as string,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "reader" }) }),
}))
vi.mock("@/i18n", async (original) => ({
  ...(await original<typeof import("@/i18n")>()),
  useAppLocale: () => ({
    t: (text: string) => `${api.texts()}: ${text}`,
    locale: () => api.language(),
  }),
}))
vi.mock("@/api/notifications", async (original) => ({
  ...(await original<typeof import("@/api/notifications")>()),
  listNotifications: api.inbox,
}))
vi.mock("@/api/toolApprovals", async (original) => ({
  ...(await original<typeof import("@/api/toolApprovals")>()),
  listDecidableToolApprovals: api.approvals,
}))

afterEach(() => {
  cleanup()
  queryClient.clear()
  resetClosedApprovalsForTest()
  resetNotificationsForTest()
  localStorage.clear()
  flush()
  vi.clearAllMocks()
})

const alert = {
  id: "alert",
  type: "tool_approval_requested",
  resourceType: "tool_approval",
  resourceId: "call",
  body: "Create note",
  createdAt: "2026-01-01T00:00:00Z",
}
const open = {
  id: "call",
  status: "pending",
  toolName: "create_note",
} as ToolApproval

const show = async () => {
  setNotificationScope("reader")
  api.inbox.mockResolvedValue({ items: [alert] })
  const Harness = () => {
    useNotificationInbox()
    return null
  }
  render(() => (
    <QueryClientProvider client={queryClient}>
      <Harness />
    </QueryClientProvider>
  ))
  await waitFor(() => expect(notificationList()).toHaveLength(1))
}

it("follows a change of language without reading the list again", async () => {
  const [language, setLanguage] = createSignal("en")
  const [texts, setTexts] = createSignal("en")
  api.language = language
  api.texts = texts
  api.approvals.mockResolvedValue([])
  closeListedApproval("call", "tool_approval_tool_keeps_changing", "reader")
  await show()
  await waitFor(() =>
    expect(notificationList()[0].body).toMatch(/^en: This tool keeps changing/)
  )
  const reads = api.inbox.mock.calls.length
  setLanguage("de")
  flush()
  // The texts of a language come after it was chosen.
  setTexts("de")
  flush()
  await waitFor(() =>
    expect(notificationList()[0].body).toMatch(/^de: This tool keeps changing/)
  )
  expect(api.inbox).toHaveBeenCalledTimes(reads)
})

it("never offers a call again that may have run, whatever an older read says", async () => {
  api.language = api.texts = () => "en"
  let answer!: (rows: ToolApproval[]) => void
  api.approvals
    .mockResolvedValueOnce([open])
    .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    .mockResolvedValue([open])
  await show()
  await waitFor(() => expect(notificationList()[0].approvalId).toBe("call"))

  // A read is under way when the answer closes the request.
  void queryClient.refetchQueries({ queryKey: ["toolApprovals", "decidable"] })
  await waitFor(() => expect(api.approvals).toHaveBeenCalledTimes(2))
  closeListedApproval("call", "tool_approval_outcome_unknown", "reader")
  answer([open])
  const closed = () =>
    expect(notificationList()[0]).toMatchObject({
      approvalId: undefined,
      done: true,
      outcomeUnknown: true,
      body: expect.stringContaining("We don't know whether this ran"),
    })
  await waitFor(closed)
  await queryClient.refetchQueries({ queryKey: ["toolApprovals", "decidable"] })
  flush()
  closed()
})
