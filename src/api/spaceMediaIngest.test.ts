import { beforeEach, describe, expect, it, vi } from "vitest"

const mocks = vi.hoisted(() => ({
  fetchDittoAPIOrThrow: vi.fn(),
}))

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPIOrThrow: mocks.fetchDittoAPIOrThrow,
}))

import {
  enqueueSpaceMediaIngest,
  isAudioUploadFile,
  listSpaceMediaIngestJobs,
  parseSpaceAppIdFromKg,
  uploadSpaceAudioArtifact,
} from "./spaceMediaIngest"

describe("spaceMediaIngest API helpers", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("parses Space appID from app_<appID>_<ownerUID> KGs", () => {
    expect(parseSpaceAppIdFromKg("app_course-1_owner123")).toBe("course-1")
    expect(parseSpaceAppIdFromKg("app_my_course_owner123")).toBe("my_course")
    expect(parseSpaceAppIdFromKg("user_memories_owner123")).toBeNull()
    expect(parseSpaceAppIdFromKg("")).toBeNull()
  })

  it("detects audio upload files by MIME or extension", () => {
    expect(isAudioUploadFile({ name: "lesson1.mp3", type: "audio/mpeg" })).toBe(
      true
    )
    expect(isAudioUploadFile({ name: "lesson2.m4a", type: "" })).toBe(true)
    expect(isAudioUploadFile({ name: "voice.webm", type: "audio/webm" })).toBe(
      true
    )
    expect(isAudioUploadFile({ name: "video.webm", type: "" })).toBe(false)
    expect(isAudioUploadFile({ name: "video.mpeg", type: "" })).toBe(false)
    expect(isAudioUploadFile({ name: "clip.mp4", type: "video/mp4" })).toBe(
      false
    )
    expect(
      isAudioUploadFile({ name: "notes.pdf", type: "application/pdf" })
    ).toBe(false)
  })

  it("posts multipart FormData to /api/v5/agents/{agent}/artifacts/upload", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({ artifact: { id: "a1" } })
    const file = new File(["abc"], "lesson-1.mp3", { type: "audio/mpeg" })

    await uploadSpaceAudioArtifact({
      agentId: "main",
      kg: "app_course-1_owner123",
      file,
      title: "Lesson 1",
      path: "audio/lesson-1.mp3",
      ingestToGraph: true,
      keepBoth: true,
    })

    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const [url, , options] = mocks.fetchDittoAPIOrThrow.mock.calls[0]
    expect(url).toBe(
      "/api/v5/agents/main/artifacts/upload?kg=app_course-1_owner123"
    )
    expect(options.method).toBe("POST")
    expect(options.body).toBeInstanceOf(FormData)
    const form = options.body as FormData
    expect(form.get("title")).toBe("Lesson 1")
    expect(form.get("path")).toBe("audio/lesson-1.mp3")
    expect(form.get("ingestToGraph")).toBe("true")
    expect(form.get("keepBoth")).toBe("true")
    expect(form.get("file")).toBeInstanceOf(File)
  })

  it("enqueues and lists Space media ingest jobs", async () => {
    mocks.fetchDittoAPIOrThrow.mockResolvedValue({ jobs: [] })
    await listSpaceMediaIngestJobs("course-1", 25)
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenLastCalledWith(
      "/api/v5/graphs/course-1/media-ingest?limit=25",
      expect.anything(),
      expect.objectContaining({ method: "GET" })
    )

    await enqueueSpaceMediaIngest("course-1", {
      artifactId: "art-1",
      title: "Lesson 1",
    })
    expect(mocks.fetchDittoAPIOrThrow).toHaveBeenLastCalledWith(
      "/api/v5/graphs/course-1/media-ingest",
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: { artifactId: "art-1", title: "Lesson 1" },
      })
    )
  })
})
