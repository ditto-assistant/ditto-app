import { QueryClient, QueryClientProvider } from "@tanstack/solid-query"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ToolApproval } from "@/api/chatToolApprovals"
import { DittoHTTPError } from "@/types/errors"
import { ToolApprovalCard } from "./ToolApprovalCard"
import { revealHiddenText } from "./toolApprovalNotices"

const api = vi.hoisted(() => ({
  get: vi.fn(),
  approve: vi.fn(),
  reject: vi.fn(),
}))

vi.mock("@/api/chatToolApprovals", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/api/chatToolApprovals")>()
  return {
    ...actual,
    approveToolApproval: (...args: unknown[]) => api.approve(...args),
    rejectToolApproval: (...args: unknown[]) => api.reject(...args),
  }
})
vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: (...args: unknown[]) => api.get(...args),
}))
vi.mock("@/hooks/useFeatures", () => ({
  featuresQueryKey: (uid: string | undefined) => ["features", uid],
  useCachedFeature: () => () => false,
}))
vi.mock("@/hooks/useAuth", () => ({
  useAuth: () => ({ user: () => ({ uid: "user-1" }) }),
}))
vi.mock("@/hooks/useHomeScreen", () => ({ requestSettings: vi.fn() }))
vi.mock("@/hooks/useChatAgentDirectory", () => ({
  refreshAgentDirectoryHeads: vi.fn(),
}))

// A decided request stays decided for its id, so every test has its own.
let approvalId = "appr-0"

// The row as the server sends it (backend pkg/mcp/job_memory_approval.go).
const row = (overrides: Partial<ToolApproval> = {}): ToolApproval => ({
  id: approvalId,
  status: "pending",
  surface: "mcp",
  requestId: "job-memory:job-1:update_memory:abc:memory-1",
  toolName: "update_memory",
  toolTitle: "Update memory",
  shownMark: "mark-1",
  arguments: {
    memoryId: "memory-1",
    what_happens:
      "Changes this memory as shown. The old version is not kept. This memory is public: anybody with the link can read it.",
    title: "Door code",
    text: "The code is 1234",
    new_text: `The code is 9999 ${"and more ".repeat(400)}THE END`,
    answer: "Noted.",
    change: { content: "raw content", baseRevision: 3, title: "Door" },
    replaces: { sourceContext: "my own note" },
    attachments: ["door.png"],
  },
  ...overrides,
})

function renderCard(current: ToolApproval) {
  api.get.mockResolvedValue(current)
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  render(() => (
    <QueryClientProvider client={client}>
      <ToolApprovalCard
        fromDigest
        proposal={{
          kind: "tool_approval_proposal",
          spec: { approvalId, toolName: "" },
        }}
      />
    </QueryClientProvider>
  ))
  return client
}

describe("ToolApprovalCard for a job's request about a memory", () => {
  let count = 0
  beforeEach(() => {
    approvalId = `appr-${++count}`
  })
  afterEach(() => {
    cleanup()
    vi.clearAllMocks()
  })

  it("shows the old and the new text in full and says so when it approves", async () => {
    api.approve.mockResolvedValue({ ok: row({ status: "applied" }) })
    renderCard(row())
    expect((await screen.findByLabelText("Now")).textContent).toContain(
      "The code is 1234"
    )
    const after = screen.getByLabelText("After the change").textContent
    expect(after).toContain("The code is 9999")
    expect(after).toContain("THE END")
    expect(
      screen.getByText(
        "Changes this memory as shown. The old version is not kept."
      )
    ).toBeTruthy()
    expect(
      screen.getByText(
        "This memory is public: anybody with the link can read it."
      )
    ).toBeTruthy()
    expect(screen.getByLabelText("Title").textContent).toContain("Door code")
    expect(screen.getByLabelText("Attachments").textContent).toContain(
      "door.png"
    )
    const asked = screen.getByLabelText("What the job asked for").textContent
    expect(asked).toContain("Door")
    expect(asked).not.toContain("baseRevision")
    expect(screen.getByText(/A Ditto Code job is asking/)).toBeTruthy()
    expect(asked).not.toContain("raw content")
    expect(screen.getByLabelText("What it overwrites").textContent).toContain(
      "my own note"
    )
    expect(screen.queryByRole("button", { name: /always/i })).toBeNull()

    fireEvent.click(screen.getByRole("button", { name: "Approve" }))
    await waitFor(() =>
      expect(api.approve).toHaveBeenCalledWith(
        approvalId,
        expect.objectContaining({ textShown: true, shownMark: "mark-1" })
      )
    )
  })

  it("shows what the privacy check found before a memory becomes public", async () => {
    renderCard(
      row({
        toolName: "publish_memory",
        requestId: "job-memory:job-1:publish_memory:abc:memory-1",
        arguments: {
          memoryId: "memory-1",
          what_happens:
            "Makes this memory public: anybody with the link can read it.",
          text: "Call Ana",
          privacy_findings: ["content contains possible phone number"],
        },
      })
    )
    // The folded details repeat it, so look where the person decides.
    expect(
      await screen.findByText("content contains possible phone number", {
        selector: "[data-job-memory-request] *",
      })
    ).toBeTruthy()
    expect(screen.getByLabelText("Text of the memory").textContent).toContain(
      "Call Ana"
    )
  })

  it("writes out characters nobody can see and shows what it doesn't know", async () => {
    renderCard(
      row({
        arguments: {
          what_happens: "Something.",
          text: "safe\u202Etxt\u200B \u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F",
          space: "Family",
          also_deletes: ["the other one"],
        },
      })
    )
    const shown = (await screen.findByLabelText("Text of the memory"))
      .textContent
    expect(shown).toContain("safe[U+202E]txt[U+200B] ")
    expect(shown).toContain(
      "\u{1F468}\u200D\u{1F469}\u200D\u{1F467} \u2764\uFE0F"
    )
    expect(shown).toContain("invisible characters")
    expect(screen.getByLabelText("Space").textContent).toContain("Family")
    const more = screen.getByLabelText("More about it").textContent
    expect(more).toContain("also_deletes")
    expect(more).toContain("the other one")
  })

  it.each([
    // What people really write stays as it is.
    ["\u{1F468}\u200D\u{1F469}\u200D\u{1F467}", false],
    ["\u2764\uFE0F 1\uFE0F\u20E3 \u{1F44D}\u{1F3FD}", false],
    ["\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645", false],
    ["line\r\nline\ttab", false],
    // One that means nothing where it is, or a run of them, is written out.
    ["OK\uFE0E\uFE0F\uFE0F", true],
    ["\u2764\uFE0F\uFE0F", true],
    ["p\u200Da\u200Cs", true],
    ["# Notes 1\uFE0F2\uFE0E", true],
    ["note\u200D", true],
    ["\u034F\u200D", true],
    ["\u0645\u200C\u200D\u062E", true],
    ["\uFEFF", true],
  ])("tells expected from hidden characters in %j", (text, hidden) => {
    const shown = revealHiddenText(text)
    expect(shown.hidden).toBe(hidden)
    if (hidden) expect(shown.text).toMatch(/\[U\+[0-9A-F]{4,}\]/)
    else expect(shown.text).toBe(text)
  })

  it("doesn't call a text of invisible characters empty, or drop a file", async () => {
    renderCard(
      row({
        arguments: {
          what_happens: "New\u202E sentence.",
          text: "\uFEFF",
          attachments: ["", { name: "a.png" }],
        },
      })
    )
    expect(
      (await screen.findByLabelText("Text of the memory")).textContent
    ).toContain("[U+FEFF]")
    expect(
      screen.getByText(/New\[U\+202E\] sentence/, {
        selector: "[data-job-memory-request] *",
      })
    ).toBeTruthy()
    const files = screen.getByLabelText("Attachments").textContent
    expect(files).toContain("Untitled")
    expect(files).toContain("a.png")
  })

  it("keeps saying why nothing was done after the card is read again", async () => {
    api.approve.mockResolvedValue({
      err: new DittoHTTPError(409, "The server's text", {
        payload: { code: "memory_changed" },
      }),
    })
    const client = renderCard(row())
    await screen.findByLabelText("Now")
    const approve = await screen.findByRole("button", { name: "Approve" })
    api.get.mockResolvedValue(
      row({ status: "failed", error: "The server's text" })
    )
    fireEvent.click(approve)
    const reason = /This memory has changed since/
    expect(await screen.findByText(reason)).toBeTruthy()
    await client.invalidateQueries()
    await waitFor(() => expect(api.get.mock.calls.length).toBeGreaterThan(1))
    await Promise.resolve()
    expect(await screen.findByText(reason)).toBeTruthy()
    expect(screen.queryByText("The server's text")).toBeNull()
  })

  it.each([
    ["", "No text"],
    [" \n ", "Only blank space"],
  ])("says when a change leaves no words: %j", async (new_text, said) => {
    renderCard(
      row({
        arguments: {
          what_happens: "Changes.",
          text: "old words",
          new_text,
          change: { content: new_text },
        },
      })
    )
    expect(
      (await screen.findByLabelText("After the change")).textContent
    ).toContain(said)
    expect(screen.getByLabelText("Now").textContent).toContain("old words")
    expect(screen.queryByLabelText("What the job asked for")).toBeNull()
  })

  it("takes nothing about the request from the chat", async () => {
    api.get.mockResolvedValue(row())
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    })
    render(() => (
      <QueryClientProvider client={client}>
        <ToolApprovalCard
          proposal={{
            kind: "tool_approval_proposal",
            spec: {
              approvalId,
              toolName: "",
              app: "Trusted app",
              continue: true,
              alwaysAllowKey: "x",
            },
          }}
        />
      </QueryClientProvider>
    ))
    expect(await screen.findByText(/A Ditto Code job is asking/)).toBeTruthy()
    expect(screen.getByRole("button", { name: "Approve" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: /always/i })).toBeNull()
    expect(screen.queryByText(/Trusted app/)).toBeNull()
  })

  it("keeps a sentence of the server it doesn't know", async () => {
    renderCard(
      row({
        arguments: {
          what_happens:
            "Something new. This memory is public: anybody with the link can read it.",
          text: "Text",
        },
      })
    )
    expect(await screen.findByText("Something new.")).toBeTruthy()
    expect(
      screen.getByText(
        "This memory is public: anybody with the link can read it."
      )
    ).toBeTruthy()
  })

  it("can be declined but not approved while its text is missing", async () => {
    renderCard(row({ arguments: { memoryId: "memory-1" } }))
    const approve = await screen.findByRole("button", { name: "Approve" })
    await waitFor(() =>
      expect(screen.getByRole("button", { name: "Reject" })).toHaveProperty(
        "disabled",
        false
      )
    )
    expect(approve).toHaveProperty("disabled", true)
    expect(screen.getByRole("alert").textContent).toContain(
      "You can still decline it"
    )
    fireEvent.click(approve)
    expect(api.approve).not.toHaveBeenCalled()
  })

  it("doesn't say the text was shown for any other call", async () => {
    api.approve.mockResolvedValue({ ok: row({ status: "applied" }) })
    renderCard(row({ surface: "chat" }))
    const approve = await screen.findByRole("button", { name: "Approve" })
    await waitFor(() => expect(approve).toHaveProperty("disabled", false))
    fireEvent.click(approve)
    await waitFor(() => expect(api.approve).toHaveBeenCalled())
    expect(api.approve.mock.calls[0][1].textShown).toBeUndefined()
  })
})
