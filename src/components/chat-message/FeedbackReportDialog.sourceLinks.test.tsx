/// <reference lib="dom" />
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { createSignal } from "solid-js"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FeedbackReportSchema } from "@/api/feedbackReports"
import { setNotificationScope } from "@/components/notifications/notificationList"
import { FeedbackAttachmentList } from "./FeedbackReportDialog"

const mocks = vi.hoisted(() => ({
  open: vi.fn(),
  copy: vi.fn(),
  toggle: vi.fn(),
}))
vi.mock("@/lib/clipboard", () => ({ copyTextToClipboard: mocks.copy }))
vi.mock("@/hooks/useFeedbackReports", () => ({
  useSetFeedbackAttachmentIncluded: () => ({
    isPending: false,
    mutate: mocks.toggle,
  }),
}))
const url = "https://example.com/report?from=feedback#reference"
const report = FeedbackReportSchema.parse({
  id: "source-report",
  userId: "demo",
  category: "bug",
  status: "new",
  title: "Source link",
  summary: "Synthetic source link",
  createdAt: "2026-11-19T00:00:00Z",
  attachments: [{ id: "source", kind: "file", filename: "Reference", url }],
})
const click = (type: string, metaKey = false) =>
  fireEvent(
    screen.getByRole("link", { name: "Reference" }),
    new MouseEvent(type, {
      button: type === "auxclick" ? 1 : 0,
      metaKey,
      bubbles: true,
      cancelable: true,
    })
  )
beforeEach(() => {
  vi.resetAllMocks()
  mocks.open.mockResolvedValue({ ok: false })
  mocks.copy.mockResolvedValue(true)
  setNotificationScope("feedback-owner")
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  setNotificationScope("")
})

describe("feedback source links", () => {
  it.each([
    ["click", false],
    ["click", true],
    ["auxclick", false],
  ] as const)(
    "recovers a denied desktop source link (%s, meta=%s)",
    async (type, metaKey) => {
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: mocks.open,
      })
      render(() => <FeedbackAttachmentList report={report} editable={false} />)
      expect(click(type, metaKey)).toBe(false)
      const copy = await screen.findByRole("button", { name: "Copy link" })
      expect(mocks.open).toHaveBeenCalledExactlyOnceWith(url)
      await fireEvent.click(copy)
      await screen.findByText("Link copied")
      expect(mocks.copy).toHaveBeenCalledExactlyOnceWith(url)
      expect(mocks.toggle).not.toHaveBeenCalled()
    }
  )
  it.each(["click", "auxclick"])("keeps web %s native", (type) => {
    render(() => <FeedbackAttachmentList report={report} editable={false} />)
    expect(click(type)).toBe(true)
    expect(screen.getByRole("link", { name: "Reference" })).toHaveAttribute(
      "href",
      url
    )
    expect(mocks.open).not.toHaveBeenCalled()
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
  })
  it("does not show recovery after a successful desktop handoff", async () => {
    mocks.open.mockResolvedValue({ ok: true })
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: mocks.open,
    })
    render(() => <FeedbackAttachmentList report={report} editable={false} />)
    expect(click("click")).toBe(false)
    await waitFor(() => expect(mocks.open).toHaveBeenCalledExactlyOnceWith(url))
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
  })
  it("drops recovery when the report changes", async () => {
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: mocks.open,
    })
    const [current, setCurrent] = createSignal(report)
    render(() => <FeedbackAttachmentList report={current()} editable={false} />)
    click("click")
    await screen.findByRole("button", { name: "Copy link" })
    setCurrent({ ...report, id: "another-report" })
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
    )
  })
  it("does not attribute a pending denial to a different report with the same URL", async () => {
    const pending = Promise.withResolvers<{ ok: boolean }>()
    mocks.open.mockReturnValue(pending.promise)
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: mocks.open,
    })
    const [current, setCurrent] = createSignal(report)
    render(() => <FeedbackAttachmentList report={current()} editable={false} />)
    expect(click("click")).toBe(false)
    setCurrent({ ...report, id: "another-report" })
    pending.resolve({ ok: false })
    await waitFor(() =>
      expect(mocks.open.mock.settledResults[0]?.type).toBe("fulfilled")
    )
    expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
    click("click")
    await screen.findByRole("button", { name: "Copy link" })
  })
  it("reports a clipboard failure inline so the user can retry", async () => {
    mocks.copy.mockResolvedValueOnce(false)
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: mocks.open,
    })
    render(() => <FeedbackAttachmentList report={report} editable={false} />)
    click("click")
    const copy = await screen.findByRole("button", { name: "Copy link" })
    await fireEvent.click(copy)
    await screen.findByText("Failed to copy to clipboard")
    await fireEvent.click(copy)
    await screen.findByText("Link copied")
    expect(mocks.copy).toHaveBeenCalledTimes(2)
  })
  it("does not show a late clipboard result in another report", async () => {
    const pending = Promise.withResolvers<boolean>()
    mocks.copy.mockReturnValue(pending.promise)
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: mocks.open,
    })
    const [current, setCurrent] = createSignal(report)
    render(() => <FeedbackAttachmentList report={current()} editable={false} />)
    click("click")
    await fireEvent.click(
      await screen.findByRole("button", { name: "Copy link" })
    )
    setCurrent({ ...report, id: "another-report" })
    pending.resolve(true)
    await waitFor(() =>
      expect(mocks.copy.mock.settledResults[0]?.type).toBe("fulfilled")
    )
    expect(screen.queryByText("Link copied")).toBeNull()
  })
  it("leaves stored attachments to their separate download flow", () => {
    vi.stubGlobal("dittoDesktop", {
      platform: "electron",
      openExternal: mocks.open,
    })
    render(() => (
      <FeedbackAttachmentList
        report={{
          ...report,
          attachments: [
            {
              ...report.attachments[0],
              storagePath: "attachments/reference.txt",
            },
          ],
        }}
        editable={false}
      />
    ))
    expect(click("click")).toBe(true)
    expect(mocks.open).not.toHaveBeenCalled()
  })
  it.each([false, true])(
    "drops a pending clipboard result after an account change (switch back=%s)",
    async (back) => {
      const pending = Promise.withResolvers<boolean>()
      mocks.copy.mockReturnValue(pending.promise)
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: mocks.open,
      })
      render(() => <FeedbackAttachmentList report={report} editable={false} />)
      click("click")
      await fireEvent.click(
        await screen.findByRole("button", { name: "Copy link" })
      )
      setNotificationScope("another-owner")
      if (back) setNotificationScope("feedback-owner")
      pending.resolve(true)
      await waitFor(() =>
        expect(mocks.copy.mock.settledResults[0]?.type).toBe("fulfilled")
      )
      expect(screen.queryByText("Link copied")).toBeNull()
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
    }
  )
  it.each([false, true])(
    "ignores a late denial after account scope changes (switch back=%s)",
    async (back) => {
      const pending = Promise.withResolvers<{ ok: boolean }>()
      mocks.open.mockReturnValue(pending.promise)
      vi.stubGlobal("dittoDesktop", {
        platform: "electron",
        openExternal: mocks.open,
      })
      render(() => <FeedbackAttachmentList report={report} editable={false} />)
      click("click")
      setNotificationScope("another-owner")
      if (back) setNotificationScope("feedback-owner")
      pending.resolve({ ok: false })
      await pending.promise
      expect(screen.queryByRole("button", { name: "Copy link" })).toBeNull()
    }
  )
})
