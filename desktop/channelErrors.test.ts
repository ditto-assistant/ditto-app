import { describe, expect, it } from "vitest"
import { classifyChannelError } from "./channelErrors"

describe("classifyChannelError", () => {
  it("classifies attachment download timeout and stall messages", () => {
    expect(
      classifyChannelError(new Error("Attachment download timed out."))
    ).toEqual({
      code: "attachment_download_timeout",
      message: "The attachment download timed out. Try again.",
    })
    expect(
      classifyChannelError(new Error("Attachment download stalled."))
    ).toEqual({
      code: "attachment_download_timeout",
      message: "The attachment download timed out. Try again.",
    })
  })

  it("does not classify unrelated aborts as attachment download timeouts", () => {
    expect(
      classifyChannelError(new Error("The operation was aborted"))
    ).toEqual({
      code: "local-operation-failed",
    })
  })
})
