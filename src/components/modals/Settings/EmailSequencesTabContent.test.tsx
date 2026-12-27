/// <reference lib="dom" />
import { flush } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import EmailSequencesTabContent from "./EmailSequencesTabContent"

const ok = <T,>(data: T) => ({
  data,
  isSuccess: true,
  isRefetchError: false,
  isError: false,
  refetch: vi.fn(),
})

const mutation = () => ({
  isPending: false,
  mutate: vi.fn(async () => ({ changed: 1, enrolled: [], skipped: [] })),
})

const mocks = vi.hoisted(() => ({
  flag: true,
  inboxes: undefined as unknown,
  sequences: undefined as unknown,
  pending: undefined as unknown,
  decide: undefined as unknown as { mutate: ReturnType<typeof vi.fn> },
  enroll: undefined as unknown as { mutate: ReturnType<typeof vi.fn> },
}))

vi.mock("@/hooks/useFeatures", () => ({
  useFeature: () => () => mocks.flag,
}))

vi.mock("@/hooks/useEmailSequences", () => ({
  PENDING_PAGE: 100,
  useEmailSeqInboxes: () => mocks.inboxes,
  useEmailSeqSequences: () => mocks.sequences,
  useEmailSeqPendingSends: () => mocks.pending,
  useDecideEmailSeqSends: () => mocks.decide,
  useEnrollEmailSeq: () => mocks.enroll,
  useEditEmailSeqSend: () => mutation(),
  useSaveEmailSeqSequence: () => mutation(),
  useCreateEmailSeqInbox: () => mutation(),
  useUpdateEmailSeqInbox: () => mutation(),
}))

vi.mock("@/lib/toast", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}))

const inbox = {
  id: "i1",
  fromEmail: "omar@outreach.example.com",
  fromName: "Omar",
  status: "active",
  pauseReason: "",
  timezone: "America/Denver",
  dailyCap: 30,
  warmupStartCap: 5,
  warmupDailyIncrease: 2,
  windowStartMinute: 540,
  windowEndMinute: 1020,
  minGapSeconds: 60,
  weekdaysOnly: true,
  lastSentAt: null,
  todayCap: 11,
  sentToday: 3,
  inWindow: true,
}

const sequence = {
  id: "q1",
  name: "Founders",
  status: "active",
  approvalMode: "each",
  footer: "1 Example St",
  steps: [{ subject: "Hi {{first_name}}", body: "Hello", delayDays: 0 }],
  revision: 1,
  updatedAt: null,
}

const send = {
  id: "s1",
  enrollmentId: "e1",
  inboxId: "i1",
  step: 0,
  status: "pending_approval",
  toEmail: "pat@example.com",
  subject: "Hi Pat",
  body: "Hello Pat",
  error: "",
  createdAt: null,
  sentAt: null,
}

beforeEach(() => {
  mocks.flag = true
  mocks.inboxes = ok({ inboxes: [inbox], ready: true })
  mocks.sequences = ok({ sequences: [sequence] })
  mocks.pending = ok({ sends: [send] })
  mocks.decide = mutation()
  mocks.enroll = mutation()
})

afterEach(cleanup)

describe("EmailSequencesTabContent", () => {
  it("stays closed when the flag is off", () => {
    mocks.flag = false
    render(() => <EmailSequencesTabContent />)
    expect(
      screen.getByText("Email sequences aren't enabled for your account")
    ).toBeTruthy()
    expect(screen.queryByText("pat@example.com")).toBeNull()
  })

  it("shows the queue, sequences and inboxes, and approves one email", async () => {
    render(() => <EmailSequencesTabContent />)
    expect(screen.getByText("pat@example.com")).toBeTruthy()
    expect(screen.getByText("Hello Pat")).toBeTruthy()
    expect(screen.getByText("Founders")).toBeTruthy()
    expect(screen.getByText("Omar <omar@outreach.example.com>")).toBeTruthy()
    expect(
      screen.getByText("3 of 11 sent today · 09:00–17:00 America/Denver")
    ).toBeTruthy()

    fireEvent.click(screen.getByRole("button", { name: "Approve" }))
    await waitFor(() =>
      expect(mocks.decide.mutate).toHaveBeenCalledWith({
        decision: "approve",
        ids: ["s1"],
      })
    )
  })

  it("checks a pasted list as a dry run before adding anyone", async () => {
    mocks.enroll.mutate = vi.fn(async () => ({
      enrolled: ["pat@example.com"],
      skipped: [
        {
          email: "x@example.com",
          dealId: "",
          reason: "suppressed",
          detail: "",
        },
      ],
      dryRun: true,
    }))
    render(() => <EmailSequencesTabContent />)
    const trigger = screen.getByText("Choose a sequence").closest("button")!
    await fireEvent.keyDown(trigger, { key: "ArrowDown" })
    const option = await screen.findByRole("menuitemradio", {
      name: "Founders",
    })
    await fireEvent.keyDown(option, { key: "Enter" })
    fireEvent.input(screen.getByLabelText("Recipients"), {
      target: {
        value: "email,first_name\npat@example.com,Pat\nx@example.com,X",
      },
    })
    flush()
    fireEvent.click(screen.getByRole("button", { name: "Check the list" }))
    await waitFor(() =>
      expect(mocks.enroll.mutate).toHaveBeenCalledWith({
        sequenceId: "q1",
        inboxId: undefined,
        recipients: [
          { email: "pat@example.com", vars: { first_name: "Pat" } },
          { email: "x@example.com", vars: { first_name: "X" } },
        ],
        dryRun: true,
      })
    )
    expect(await screen.findByText("1 would be added")).toBeTruthy()
    expect(screen.getByText(/Unsubscribed or blocked/)).toBeTruthy()
    expect(
      screen.getByRole("button", { name: "Add 1 recipients" })
    ).toBeTruthy()
  })

  it("says when the approval queue holds more than it shows", () => {
    mocks.pending = ok({
      sends: Array.from({ length: 100 }, (_, i) => ({ ...send, id: `s${i}` })),
    })
    render(() => <EmailSequencesTabContent />)
    expect(screen.getByText(/Showing the oldest 100/)).toBeTruthy()
  })

  it("warns while sending is not switched on", () => {
    mocks.inboxes = ok({ inboxes: [], ready: false })
    render(() => <EmailSequencesTabContent />)
    expect(screen.getByText("Sending isn't switched on yet")).toBeTruthy()
  })
})
