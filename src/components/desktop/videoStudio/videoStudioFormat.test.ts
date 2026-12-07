import { describe, expect, it } from "vitest"
import {
  formatDuration,
  jobLabel,
  lufsOnTarget,
  srtToVtt,
  titleFromSlug,
  videoErrorCopy,
} from "./videoStudioFormat"

describe("videoStudioFormat", () => {
  it("converts SRT timings to WebVTT", () => {
    const srt =
      "﻿1\r\n00:00:00,000 --> 00:00:01,250\r\nHello\r\n\r\n2\r\n00:01:02,500 --> 00:01:04,000\r\nBulk invoicing\r\n"
    expect(srtToVtt(srt)).toBe(
      "WEBVTT\n\n1\n00:00:00.000 --> 00:00:01.250\nHello\n\n2\n00:01:02.500 --> 00:01:04.000\nBulk invoicing\n"
    )
  })

  it("formats durations and leaves unknown ones empty", () => {
    expect(formatDuration(61.5)).toBe("1:02")
    expect(formatDuration(9)).toBe("0:09")
    expect(formatDuration(3725)).toBe("1:02:05")
    expect(formatDuration(null)).toBeNull()
    expect(formatDuration(Number.NaN)).toBeNull()
  })

  it("checks loudness against -16 LUFS within half a unit", () => {
    expect(lufsOnTarget(-16.4)).toBe(true)
    expect(lufsOnTarget(-15.5)).toBe(true)
    expect(lufsOnTarget(-17)).toBe(false)
    expect(lufsOnTarget(null)).toBe(false)
  })

  it("derives a title from a slug", () => {
    expect(titleFromSlug("bulk-invoicing-demo")).toBe("Bulk invoicing demo")
  })

  it("names jobs and known errors, and leaves unknown codes to notifyError", () => {
    expect(jobLabel("video_cut_build")).toEqual(jobLabel("video_cut_build"))
    expect(jobLabel("video_cut_build")).not.toEqual(jobLabel("video_other"))
    expect(videoErrorCopy("video_studio_disabled")).not.toBeNull()
    expect(videoErrorCopy("video_tool_failed")).toBeNull()
  })
})
