import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FeedbackReportSchema } from "@/api/feedbackReports"
import { setNotificationScope } from "@/components/notifications/notificationList"
import { saveRemoteFile } from "@/lib/artifactFileDownload"
import { notifyError } from "@/lib/errors"
import { FeedbackAttachmentList } from "./FeedbackReportDialog"

vi.mock("@/hooks/useFeedbackReports", () => ({
  useSetFeedbackAttachmentIncluded: () => ({ isPending: false }),
}))

vi.mock("@/lib/artifactFileDownload", () => ({ saveRemoteFile: vi.fn() }))
vi.mock("@/lib/errors", () => ({ notifyError: vi.fn() }))

const url =
  "https://s3.hippius.com/ditto/demo/attachments/gallery/voice.png?X-Amz-Signature=fixture"
const report = FeedbackReportSchema.parse({
  id: "report-1",
  userId: "demo",
  category: "bug",
  status: "new",
  title: "An existing feedback report",
  summary: "A fixture with a stored attachment and a source link",
  createdAt: "2026-11-17T20:00:00Z",
  attachments: [
    {
      id: "stored",
      kind: "image",
      filename: "voice.png",
      storagePath: "attachments/gallery/voice.png",
      url,
    },
    {
      id: "source",
      kind: "file",
      filename: "Reference",
      url: "https://example.org/reference",
    },
  ],
})

describe("feedback report attachment actions", () => {
  beforeEach(() => {
    vi.resetAllMocks()
    setNotificationScope("feedback-owner")
  })
  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    setNotificationScope("")
  })

  it("opens a stored attachment in a new tab on web", () => {
    render(() => <FeedbackAttachmentList report={report} editable={false} />)

    const link = screen.getByRole("link", { name: "voice.png" })
    expect(link).toHaveAttribute("href", url)
    expect(link).toHaveAttribute("target", "_blank")
  })

  it("downloads stored attachments and keeps source links on desktop", async () => {
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    render(() => <FeedbackAttachmentList report={report} editable={false} />)

    fireEvent.click(screen.getByRole("button", { name: "Download voice.png" }))

    await waitFor(() =>
      expect(saveRemoteFile).toHaveBeenCalledExactlyOnceWith(url, "voice.png")
    )
    expect(screen.getByRole("link", { name: "Reference" })).toHaveAttribute(
      "href",
      "https://example.org/reference"
    )
  })

  it.each([false, true])(
    "does not file a pending download error in a later account scope (switch back=%s)",
    async (switchBack) => {
      vi.stubGlobal("dittoDesktop", { platform: "electron" })
      const pending = Promise.withResolvers<void>()
      vi.mocked(saveRemoteFile).mockReturnValueOnce(pending.promise)
      render(() => <FeedbackAttachmentList report={report} editable={false} />)
      const button = screen.getByRole("button", { name: "Download voice.png" })
      fireEvent.click(button)
      await waitFor(() => expect(button).toBeDisabled())
      setNotificationScope("other-account")
      if (switchBack) setNotificationScope("feedback-owner")
      pending.reject(new Error("The old attachment failed"))
      await waitFor(() => expect(button).toBeEnabled())
      expect(notifyError).not.toHaveBeenCalled()
    }
  )

  it("reports a failed desktop download and allows a retry", async () => {
    const error = new Error("Attachment request failed")
    vi.stubGlobal("dittoDesktop", { platform: "electron" })
    vi.mocked(saveRemoteFile).mockRejectedValueOnce(error)
    render(() => <FeedbackAttachmentList report={report} editable={false} />)

    const download = screen.getByRole("button", { name: "Download voice.png" })
    fireEvent.click(download)

    await waitFor(() =>
      expect(notifyError).toHaveBeenCalledWith(
        error,
        expect.any(Function),
        expect.objectContaining({ operation: "Couldn't download attachment" })
      )
    )
    expect(download).toBeEnabled()
  })
})
