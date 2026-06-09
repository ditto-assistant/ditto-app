import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { z } from "zod"

// ============================================================================
// Mock Setup
// ============================================================================

const mockFetchDittoAPI = vi.fn()
const mockFetchDittoAPIOrThrow = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
  fetchDittoAPIOrThrow: (...args: unknown[]) =>
    mockFetchDittoAPIOrThrow(...args),
}))

const mockFetchWithDittoHeaders = vi.fn()

vi.mock("@/lib/fetch", () => ({
  fetchWithDittoHeaders: (...args: unknown[]) =>
    mockFetchWithDittoHeaders(...args),
  waitForAuthReady: vi.fn(() => Promise.resolve(null)),
}))

const mockPresignURLV2 = vi.fn()

vi.mock("@/api/bucket", () => ({
  presignURLV2: (...args: unknown[]) => mockPresignURLV2(...args),
}))

// Mock compressImage to pass through (no-op) so existing tests aren't affected
vi.mock("@/lib/imageCompression", () => ({
  compressImage: (file: File) => Promise.resolve(file),
}))

// Mock global fetch for uploadImage base64 conversion and S3 upload
const mockGlobalFetch = vi.fn()

// ============================================================================
// Imports (after mocks)
// ============================================================================

import {
  uploadFile,
  uploadDirectArtifactFile,
  uploadImage,
  syncHippiusStorageBucket,
  deleteConversation,
  deleteUserAccount,
  getConversationCount,
  ConversationCountResponseSchema,
} from "./userContent"
import type {
  UploadFileResponse,
  DeleteConversationResponse,
} from "./userContent"
import { auth } from "@/lib/firebase"

// ============================================================================
// Helpers
// ============================================================================

/** Extract the URL builder from the first argument of a mock call and invoke it */
function resolveUrlBuilder(
  mockFn: ReturnType<typeof vi.fn>,
  userId = "test-user-123"
): string {
  const urlBuilder = mockFn.mock.calls[0][0]
  expect(typeof urlBuilder).toBe("function")
  return urlBuilder(userId)
}

/** Create a mock Response object */
function createMockResponse(body: unknown, init: ResponseInit = {}): Response {
  const status = init.status ?? 200
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: init.statusText ?? "OK",
    headers: new Headers(init.headers),
    json: () => Promise.resolve(body),
    text: () =>
      Promise.resolve(typeof body === "string" ? body : JSON.stringify(body)),
    blob: () => Promise.resolve(new Blob()),
    clone: () => createMockResponse(body, init),
  } as unknown as Response
}

// ============================================================================
// Test Data
// ============================================================================

const validUploadFileResponse: UploadFileResponse = {
  fileID: "file-abc-123",
  downloadURL: "https://cdn.example.com/files/file-abc-123",
  fileURL: "https://storage.example.com/users/uid-1/attachments/doc.pdf",
  filename: "document.pdf",
  sanitizedFilename: "document.pdf",
  contentType: "application/pdf",
  originalType: "application/pdf",
  size: 1024,
  expiration: "2026-03-01T00:00:00Z",
  converted: false,
}

const validDeleteConversationResponse: DeleteConversationResponse = {
  success: true,
  message: "Conversation deleted successfully",
  cleanupStats: {
    firestoreDeleted: true,
    kgPairDeleted: true,
    subjectsOrphaned: 0,
    attachmentsClean: true,
    orphanPairsCleaned: 0,
    orphanSubjectsCleaned: 0,
  },
}

const uploadSession = (overrides: Record<string, unknown> = {}) => ({
  uploadSessionId: "upload-session-1",
  batchId: "",
  provider: "hippius",
  bucket: "ditto-local-u-test",
  storageKey: "files/2026/06/upload-session-1/clip.mp4",
  artifactPath: "clip.mp4",
  uploadId: "s3-upload-1",
  partSizeBytes: 5,
  partCount: 2,
  expiresAt: "2026-06-09T12:00:00Z",
  parts: [
    {
      partNumber: 1,
      uploadURL: "https://s3.example.com/upload/part-1",
      expiresAt: "2026-06-09T12:00:00Z",
    },
    {
      partNumber: 2,
      uploadURL: "https://s3.example.com/upload/part-2",
      expiresAt: "2026-06-09T12:00:00Z",
    },
  ],
  completedParts: [],
  status: "created",
  contentType: "video/mp4",
  fileType: "mp4",
  sizeBytes: 10,
  artifactId: "",
  ...overrides,
})

const artifactResponse = (overrides: Record<string, unknown> = {}) => ({
  id: "artifact-1",
  userId: "test-user-456",
  agentId: "main",
  path: "clip.mp4",
  title: "clip.mp4",
  artifactType: "attachment",
  fileType: "mp4",
  contentType: "video/mp4",
  content: "",
  downloadURL: "https://s3.example.com/file/clip.mp4",
  fileURL: "https://s3.example.com/file/clip.mp4",
  previewURL: "",
  storageKey: "files/2026/06/upload-session-1/clip.mp4",
  storageProvider: "hippius",
  storageBucket: "ditto-local-u-test",
  fileID: "file-1",
  originalFilename: "clip.mp4",
  sourcePairID: "",
  sourceUserContentID: null,
  messageRole: "",
  contentIndex: null,
  metadata: {},
  revision: 1,
  editable: false,
  sizeBytes: 10,
  totalLines: 0,
  createdAt: "2026-06-09T12:00:00Z",
  updatedAt: "2026-06-09T12:00:00Z",
  ...overrides,
})

// ============================================================================
// Tests: UploadFileResponseSchema
// ============================================================================

describe("UploadFileResponseSchema", () => {
  // Re-create schema locally for direct testing (not exported)
  const UploadFileResponseSchema = z.object({
    fileID: z.string(),
    downloadURL: z.string(),
    fileURL: z.string(),
    filename: z.string(),
    sanitizedFilename: z.string(),
    contentType: z.string(),
    originalType: z.string(),
    size: z.number(),
    expiration: z.string(),
    converted: z.boolean(),
  })

  it("should parse a valid upload file response with all fields", () => {
    const result = UploadFileResponseSchema.parse(validUploadFileResponse)
    expect(result).toEqual(validUploadFileResponse)
  })

  it("should reject missing fileID", () => {
    const { fileID: _, ...data } = validUploadFileResponse
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing downloadURL", () => {
    const { downloadURL: _, ...data } = validUploadFileResponse
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing fileURL", () => {
    const { fileURL: _, ...data } = validUploadFileResponse
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing filename", () => {
    const { filename: _, ...data } = validUploadFileResponse
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing sanitizedFilename", () => {
    const { sanitizedFilename: _, ...data } = validUploadFileResponse
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-number size", () => {
    const data = { ...validUploadFileResponse, size: "1024" }
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-boolean converted", () => {
    const data = { ...validUploadFileResponse, converted: "false" }
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-string contentType", () => {
    const data = { ...validUploadFileResponse, contentType: 123 }
    const result = UploadFileResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject empty object", () => {
    const result = UploadFileResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("should reject null", () => {
    const result = UploadFileResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Tests: ConversationCountResponseSchema
// ============================================================================

describe("ConversationCountResponseSchema", () => {
  it("should parse a valid count", () => {
    const result = ConversationCountResponseSchema.parse({ count: 42 })
    expect(result.count).toBe(42)
  })

  it("should parse zero count", () => {
    const result = ConversationCountResponseSchema.parse({ count: 0 })
    expect(result.count).toBe(0)
  })

  it("should parse negative count", () => {
    const result = ConversationCountResponseSchema.parse({ count: -1 })
    expect(result.count).toBe(-1)
  })

  it("should reject missing count", () => {
    const result = ConversationCountResponseSchema.safeParse({})
    expect(result.success).toBe(false)
  })

  it("should reject string count", () => {
    const result = ConversationCountResponseSchema.safeParse({ count: "42" })
    expect(result.success).toBe(false)
  })

  it("should reject null", () => {
    const result = ConversationCountResponseSchema.safeParse(null)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Tests: DeleteConversationResponseSchema
// ============================================================================

describe("DeleteConversationResponseSchema", () => {
  const DeleteConversationResponseSchema = z.object({
    success: z.boolean(),
    message: z.string(),
    cleanupStats: z
      .object({
        firestoreDeleted: z.boolean(),
        kgPairDeleted: z.boolean(),
        subjectsOrphaned: z.number(),
        attachmentsClean: z.boolean(),
        orphanPairsCleaned: z.number().optional().default(0),
        orphanSubjectsCleaned: z.number().optional().default(0),
      })
      .optional(),
  })

  it("should parse a valid response with all cleanup stats", () => {
    const result = DeleteConversationResponseSchema.parse(
      validDeleteConversationResponse
    )
    expect(result.success).toBe(true)
    expect(result.message).toBe("Conversation deleted successfully")
    expect(result.cleanupStats?.firestoreDeleted).toBe(true)
  })

  it("should parse response without cleanupStats", () => {
    const data = { success: true, message: "Deleted" }
    const result = DeleteConversationResponseSchema.parse(data)
    expect(result.success).toBe(true)
    expect(result.cleanupStats).toBeUndefined()
  })

  it("should default orphanPairsCleaned to 0 when omitted", () => {
    const data = {
      success: true,
      message: "OK",
      cleanupStats: {
        firestoreDeleted: true,
        kgPairDeleted: false,
        subjectsOrphaned: 3,
        attachmentsClean: true,
      },
    }
    const result = DeleteConversationResponseSchema.parse(data)
    expect(result.cleanupStats?.orphanPairsCleaned).toBe(0)
    expect(result.cleanupStats?.orphanSubjectsCleaned).toBe(0)
  })

  it("should reject missing success field", () => {
    const data = { message: "OK" }
    const result = DeleteConversationResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing message field", () => {
    const data = { success: true }
    const result = DeleteConversationResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject non-boolean success", () => {
    const data = { success: "true", message: "OK" }
    const result = DeleteConversationResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject invalid cleanupStats shape", () => {
    const data = { success: true, message: "OK", cleanupStats: "invalid" }
    const result = DeleteConversationResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject cleanupStats with non-number subjectsOrphaned", () => {
    const data = {
      success: true,
      message: "OK",
      cleanupStats: {
        firestoreDeleted: true,
        kgPairDeleted: true,
        subjectsOrphaned: "none",
        attachmentsClean: true,
      },
    }
    const result = DeleteConversationResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Tests: PresignedUploadResponseSchema
// ============================================================================

describe("PresignedUploadResponseSchema", () => {
  const PresignedUploadResponseSchema = z.object({
    uploadURL: z.string(),
    fileURL: z.string(),
    expiration: z.string().transform((str) => new Date(str)),
  })

  it("should parse a valid presigned upload response", () => {
    const data = {
      uploadURL: "https://s3.example.com/presigned-upload-url",
      fileURL: "https://storage.example.com/users/uid/file.jpg",
      expiration: "2026-03-01T12:00:00Z",
    }
    const result = PresignedUploadResponseSchema.parse(data)
    expect(result.uploadURL).toBe(data.uploadURL)
    expect(result.fileURL).toBe(data.fileURL)
    expect(result.expiration).toBeInstanceOf(Date)
  })

  it("should transform expiration string to Date", () => {
    const data = {
      uploadURL: "https://s3.example.com/upload",
      fileURL: "https://storage.example.com/file.jpg",
      expiration: "2026-06-15T18:30:00Z",
    }
    const result = PresignedUploadResponseSchema.parse(data)
    expect(result.expiration.getFullYear()).toBe(2026)
    expect(result.expiration.getMonth()).toBe(5) // June = 5
  })

  it("should reject missing uploadURL", () => {
    const data = {
      fileURL: "https://example.com/f",
      expiration: "2026-01-01T00:00:00Z",
    }
    const result = PresignedUploadResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing fileURL", () => {
    const data = {
      uploadURL: "https://example.com/u",
      expiration: "2026-01-01T00:00:00Z",
    }
    const result = PresignedUploadResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })

  it("should reject missing expiration", () => {
    const data = {
      uploadURL: "https://example.com/u",
      fileURL: "https://example.com/f",
    }
    const result = PresignedUploadResponseSchema.safeParse(data)
    expect(result.success).toBe(false)
  })
})

// ============================================================================
// Tests: uploadFile
// ============================================================================

describe("uploadFile", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should upload a file and return parsed response on success", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse(validUploadFileResponse)
    )

    const file = new File(["file content"], "document.pdf", {
      type: "application/pdf",
    })
    const result = await uploadFile(file)

    expect(result).not.toBeInstanceOf(Error)
    const data = result as UploadFileResponse
    expect(data.fileID).toBe("file-abc-123")
    expect(data.filename).toBe("document.pdf")
    expect(data.size).toBe(1024)
  })

  it("should pass the file in FormData to fetchWithDittoHeaders", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse(validUploadFileResponse)
    )

    const file = new File(["content"], "test.txt", { type: "text/plain" })
    await uploadFile(file)

    expect(mockFetchWithDittoHeaders).toHaveBeenCalledTimes(1)
    const [urlBuilder, options] = mockFetchWithDittoHeaders.mock.calls[0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user-123")).toBe("/api/v2/users/user-123/upload")
    expect(options.method).toBe("POST")
    expect(options.body).toBeInstanceOf(FormData)
  })

  it("should include subfolder in FormData when provided", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse(validUploadFileResponse)
    )

    const file = new File(["content"], "image.png", { type: "image/png" })
    await uploadFile(file, "gallery")

    const [, options] = mockFetchWithDittoHeaders.mock.calls[0]
    const formData = options.body as FormData
    expect(formData.get("subfolder")).toBe("gallery")
  })

  it("should infer Markdown content type from filename before upload", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse(validUploadFileResponse)
    )

    const file = new File(["# Notes"], "notes.md", { type: "" })
    await uploadFile(file, "gallery")

    const [, options] = mockFetchWithDittoHeaders.mock.calls[0]
    const formData = options.body as FormData
    const uploadedFile = formData.get("file") as File
    expect(uploadedFile.name).toBe("notes.md")
    expect(uploadedFile.type).toBe("text/markdown")
  })

  it("should not include subfolder in FormData when not provided", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse(validUploadFileResponse)
    )

    const file = new File(["content"], "doc.txt", { type: "text/plain" })
    await uploadFile(file)

    const [, options] = mockFetchWithDittoHeaders.mock.calls[0]
    const formData = options.body as FormData
    expect(formData.get("subfolder")).toBeNull()
  })

  it("should return Error on 401 status", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse({}, { status: 401 })
    )

    const file = new File(["content"], "test.txt", { type: "text/plain" })
    const result = await uploadFile(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("User not logged in")
  })

  it("should return Error on non-ok response", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse("File too large", {
        status: 413,
        statusText: "Payload Too Large",
      })
    )

    const file = new File(["content"], "big.zip", { type: "application/zip" })
    const result = await uploadFile(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toContain("HTTP 413")
  })

  it("should return Error on invalid response schema", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse({ unexpectedField: "value" })
    )

    const file = new File(["content"], "test.txt", { type: "text/plain" })
    const result = await uploadFile(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Invalid response from server")
  })

  it("should return Error when fetch throws a network error", async () => {
    mockFetchWithDittoHeaders.mockRejectedValue(
      new TypeError("Failed to fetch")
    )

    const file = new File(["content"], "test.txt", { type: "text/plain" })
    const result = await uploadFile(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Failed to fetch")
  })

  it("should return Error with 'Unknown error occurred' for non-Error throws", async () => {
    mockFetchWithDittoHeaders.mockRejectedValue("string error")

    const file = new File(["content"], "test.txt", { type: "text/plain" })
    const result = await uploadFile(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Unknown error occurred")
  })

  it("should return Error on 500 server error", async () => {
    mockFetchWithDittoHeaders.mockResolvedValue(
      createMockResponse("Internal Server Error", { status: 500 })
    )

    const file = new File(["content"], "test.txt", { type: "text/plain" })
    const result = await uploadFile(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toContain("HTTP 500")
  })
})

// ============================================================================
// Tests: uploadDirectArtifactFile
// ============================================================================

describe("uploadDirectArtifactFile", () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
    globalThis.fetch = mockGlobalFetch as unknown as typeof fetch
    window.localStorage.clear()
    Object.defineProperty(auth, "currentUser", {
      value: {
        uid: "test-user-456",
        email: "test@example.com",
        getIdToken: vi.fn(),
      },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    window.localStorage.clear()
    vi.restoreAllMocks()
    Object.defineProperty(auth, "currentUser", {
      value: null,
      writable: true,
      configurable: true,
    })
  })

  it("uploads file parts directly and completes an artifact", async () => {
    mockFetchDittoAPIOrThrow.mockImplementation(
      async (url: unknown, _schema: unknown, options?: { body?: unknown }) => {
        const resolvedURL =
          typeof url === "function" ? url("test-user-456") : String(url)
        if (resolvedURL === "/api/v5/agents/agent-1/files/uploads") {
          return uploadSession({ artifactPath: "videos/clip.mp4" })
        }
        if (
          resolvedURL ===
          "/api/v5/agents/agent-1/files/uploads/upload-session-1/complete"
        ) {
          expect(options?.body).toEqual({
            parts: [
              { partNumber: 1, eTag: '"etag-1"' },
              { partNumber: 2, eTag: '"etag-2"' },
            ],
          })
          return artifactResponse({
            agentId: "agent-1",
            path: "videos/clip.mp4",
          })
        }
        throw new Error(`unexpected API URL: ${resolvedURL}`)
      }
    )
    mockGlobalFetch
      .mockResolvedValueOnce(
        createMockResponse("", {
          status: 200,
          headers: { ETag: '"etag-1"' },
        })
      )
      .mockResolvedValueOnce(
        createMockResponse("", {
          status: 200,
          headers: { ETag: '"etag-2"' },
        })
      )

    const progress: string[] = []
    const file = new File(["abcdefghij"], "clip.mp4", { type: "" })
    const artifact = await uploadDirectArtifactFile(file, {
      agentId: "agent-1",
      targetPath: "videos/clip.mp4",
      onProgress: (next) => progress.push(next.phase),
    })

    expect(artifact.path).toBe("videos/clip.mp4")
    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(2)
    const [, , initiateOptions] = mockFetchDittoAPIOrThrow.mock.calls[0]
    expect(initiateOptions.body).toMatchObject({
      filename: "clip.mp4",
      contentType: "video/mp4",
      sizeBytes: 10,
      targetPath: "videos/clip.mp4",
    })
    expect(mockGlobalFetch).toHaveBeenCalledWith(
      "https://s3.example.com/upload/part-1",
      expect.objectContaining({
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
      })
    )
    expect(mockGlobalFetch).toHaveBeenCalledWith(
      "https://s3.example.com/upload/part-2",
      expect.objectContaining({
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
      })
    )
    expect(progress).toContain("starting")
    expect(progress).toContain("completing")
  })

  it("resumes a failed multipart upload and skips completed parts", async () => {
    mockFetchDittoAPIOrThrow
      .mockResolvedValueOnce(uploadSession())
      .mockResolvedValueOnce(uploadSession({ parts: [], status: "uploading" }))
      .mockResolvedValueOnce({
        parts: [{ partNumber: 1, eTag: '"etag-1"' }],
      })
      .mockResolvedValueOnce({
        parts: [
          {
            partNumber: 2,
            uploadURL: "https://s3.example.com/upload/part-2-resigned",
            expiresAt: "2026-06-09T12:00:00Z",
          },
        ],
      })
      .mockResolvedValueOnce(artifactResponse())

    mockGlobalFetch
      .mockResolvedValueOnce(
        createMockResponse("", {
          status: 200,
          headers: { ETag: '"etag-1"' },
        })
      )
      .mockResolvedValueOnce(
        createMockResponse("failed", {
          status: 500,
          statusText: "Internal Server Error",
        })
      )
      .mockResolvedValueOnce(
        createMockResponse("", {
          status: 200,
          headers: { ETag: '"etag-2"' },
        })
      )

    const file = new File(["abcdefghij"], "clip.mp4", { type: "video/mp4" })
    await expect(uploadDirectArtifactFile(file)).rejects.toThrow("HTTP 500")

    const artifact = await uploadDirectArtifactFile(file)
    expect(artifact.id).toBe("artifact-1")
    expect(mockGlobalFetch).toHaveBeenCalledTimes(3)
    expect(mockGlobalFetch.mock.calls[2][0]).toBe(
      "https://s3.example.com/upload/part-2-resigned"
    )
    const completeCall = mockFetchDittoAPIOrThrow.mock.calls[4]
    expect(completeCall[2].body).toEqual({
      parts: [
        { partNumber: 1, eTag: '"etag-1"' },
        { partNumber: 2, eTag: '"etag-2"' },
      ],
    })
  })
})

// ============================================================================
// Tests: syncHippiusStorageBucket
// ============================================================================

describe("syncHippiusStorageBucket", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("posts agent sync request and parses import counters", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({
      provider: "hippius",
      bucket: "ditto-test-u-abc",
      prefix: "",
      limit: 1000,
      scanned: 3,
      imported: 1,
      existing: 1,
      skipped: 0,
      unsupported: 1,
      conflicts: 0,
      updated: 0,
      restored: 0,
      missingMarked: 0,
      objects: [
        {
          key: "files-visible/project/clip.mp4",
          artifactId: "artifact-1",
          artifactPath: "project/clip.mp4",
          status: "imported",
        },
      ],
    })

    const result = await syncHippiusStorageBucket({ agentId: "agent-1" })

    expect(result.imported).toBe(1)
    expect(resolveUrlBuilder(mockFetchDittoAPIOrThrow)).toBe(
      "/api/v5/storage/hippius/sync"
    )
    expect(mockFetchDittoAPIOrThrow.mock.calls[0][2]).toEqual({
      method: "POST",
      body: {
        agentId: "agent-1",
        prefix: "",
        limit: 0,
      },
    })
  })
})

// ============================================================================
// Tests: uploadImage
// ============================================================================

describe("uploadImage", () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
    globalThis.fetch = mockGlobalFetch as unknown as typeof fetch
    // Set up auth.currentUser for the uid check in uploadImage
    Object.defineProperty(auth, "currentUser", {
      value: {
        uid: "test-user-456",
        email: "test@example.com",
        getIdToken: vi.fn(),
      },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
    Object.defineProperty(auth, "currentUser", {
      value: null,
      writable: true,
      configurable: true,
    })
  })

  it("should upload a File and return presigned download URL", async () => {
    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })

    // Mock createPresignedUpload (via fetchDittoAPI)
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload-url",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    // Mock S3 upload
    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    // Mock presignURLV2
    mockPresignURLV2.mockResolvedValue({
      presignedURL: "https://cdn.example.com/presigned/photo.jpg",
      expiration: new Date(),
    })

    const result = await uploadImage(file)

    expect(result).toBe("https://cdn.example.com/presigned/photo.jpg")
  })

  it("should convert base64 string to File before uploading", async () => {
    const base64Data = "data:image/png;base64,iVBORw0KGgo="

    // Mock the fetch call that converts base64 to blob
    const mockBlob = new Blob(["image data"], { type: "image/png" })
    mockGlobalFetch
      // First call: base64 to blob conversion
      .mockResolvedValueOnce({
        blob: () => Promise.resolve(mockBlob),
      } as unknown as Response)
      // Second call: S3 upload
      .mockResolvedValueOnce(createMockResponse("", { status: 200 }))

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/image.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockPresignURLV2.mockResolvedValue({
      presignedURL: "https://cdn.example.com/presigned/image.jpg",
      expiration: new Date(),
    })

    const result = await uploadImage(base64Data)

    expect(result).toBe("https://cdn.example.com/presigned/image.jpg")
    // First fetch should be the base64 conversion
    expect(mockGlobalFetch).toHaveBeenCalledWith(base64Data)
  })

  it("should default to image/jpeg when blob type is empty (base64 input)", async () => {
    const base64Data = "data:image/jpeg;base64,/9j/4AAQ="

    const mockBlob = new Blob(["image data"], { type: "" })
    mockGlobalFetch
      .mockResolvedValueOnce({
        blob: () => Promise.resolve(mockBlob),
      } as unknown as Response)
      .mockResolvedValueOnce(createMockResponse("", { status: 200 }))

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/image.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockPresignURLV2.mockResolvedValue({
      presignedURL: "https://cdn.example.com/presigned/image.jpg",
      expiration: new Date(),
    })

    const result = await uploadImage(base64Data)
    expect(result).not.toBeInstanceOf(Error)

    // Check that createPresignedUpload was called with the default content type
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body.contentType).toBe("image/jpeg")
  })

  it("should default to image/jpeg when File type is empty", async () => {
    const file = new File(["image data"], "photo.jpg", { type: "" })

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    mockPresignURLV2.mockResolvedValue({
      presignedURL: "https://cdn.example.com/presigned/photo.jpg",
      expiration: new Date(),
    })

    const result = await uploadImage(file)
    expect(result).not.toBeInstanceOf(Error)

    // Verify contentType passed to createPresignedUpload
    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body.contentType).toBe("image/jpeg")
  })

  it("should infer image/png from Android screenshot filename when MIME type is generic", async () => {
    const file = new File(["image data"], "Screenshot_20260325-114422.png", {
      type: "application/octet-stream",
    })

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/Screenshot_20260325-114422.png",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    mockPresignURLV2.mockResolvedValue({
      presignedURL:
        "https://cdn.example.com/presigned/Screenshot_20260325-114422.png",
      expiration: new Date(),
    })

    const result = await uploadImage(file)
    expect(result).not.toBeInstanceOf(Error)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body.contentType).toBe("image/png")
    expect(mockGlobalFetch).toHaveBeenCalledWith(
      "https://s3.example.com/upload",
      expect.objectContaining({
        headers: { "Content-Type": "image/png" },
      })
    )
  })

  it("should infer image/png from wildcard MIME types before uploading small Android screenshots", async () => {
    const file = new File(["image data"], "Screenshot_20260325-114422.png", {
      type: "image/*",
    })

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/Screenshot_20260325-114422.png",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    mockPresignURLV2.mockResolvedValue({
      presignedURL:
        "https://cdn.example.com/presigned/Screenshot_20260325-114422.png",
      expiration: new Date(),
    })

    const result = await uploadImage(file)
    expect(result).not.toBeInstanceOf(Error)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.body.contentType).toBe("image/png")
    expect(mockGlobalFetch).toHaveBeenCalledWith(
      "https://s3.example.com/upload",
      expect.objectContaining({
        headers: { "Content-Type": "image/png" },
      })
    )
  })

  it("should return Error when createPresignedUpload fails with err", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Server error" })

    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })
    const result = await uploadImage(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Server error")
  })

  it("should return Error when createPresignedUpload returns no ok", async () => {
    mockFetchDittoAPI.mockResolvedValue({})

    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })
    const result = await uploadImage(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe(
      "Failed to create presigned upload URL"
    )
  })

  it("should return Error when S3 upload fails", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(
      createMockResponse("", { status: 403, statusText: "Forbidden" })
    )

    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })
    const result = await uploadImage(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toContain("HTTP 403")
  })

  it("should return Error when user is not logged in", async () => {
    Object.defineProperty(auth, "currentUser", {
      value: null,
      writable: true,
      configurable: true,
    })

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/some-user/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })
    const result = await uploadImage(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("User not logged in")
  })

  it("should return Error when fileURL does not contain userID", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/other-user/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })
    const result = await uploadImage(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Invalid file URL format")
  })

  it("should extract correct filePath and call presignURLV2", async () => {
    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    mockPresignURLV2.mockResolvedValue({
      presignedURL: "https://cdn.example.com/presigned/photo.jpg",
      expiration: new Date(),
    })

    await uploadImage(file)

    expect(mockPresignURLV2).toHaveBeenCalledWith(
      "attachments/gallery/photo.jpg"
    )
  })

  it("should return Error when fetch throws during upload", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockRejectedValue(new TypeError("Network error"))

    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })
    const result = await uploadImage(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Network error")
  })

  it("should return Error wrapping non-Error throws", async () => {
    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/photo.jpg",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockRejectedValue("string error")

    const file = new File(["image data"], "photo.jpg", { type: "image/jpeg" })
    const result = await uploadImage(file)

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Unknown error occurred")
  })

  it("should send correct Content-Type header to S3", async () => {
    const file = new File(["image data"], "photo.webp", { type: "image/webp" })

    mockFetchDittoAPI.mockResolvedValue({
      ok: {
        uploadURL: "https://s3.example.com/upload",
        fileURL:
          "https://storage.example.com/test-user-456/attachments/gallery/photo.webp",
        expiration: new Date("2026-03-01T00:00:00Z"),
      },
    })

    mockGlobalFetch.mockResolvedValue(createMockResponse("", { status: 200 }))

    mockPresignURLV2.mockResolvedValue({
      presignedURL: "https://cdn.example.com/presigned/photo.webp",
      expiration: new Date(),
    })

    await uploadImage(file)

    // Check the S3 upload call (first call to global fetch)
    expect(mockGlobalFetch).toHaveBeenCalledWith(
      "https://s3.example.com/upload",
      {
        method: "PUT",
        headers: { "Content-Type": "image/webp" },
        body: file,
      }
    )
  })
})

// ============================================================================
// Tests: deleteConversation
// ============================================================================

describe("deleteConversation", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should delete a conversation and return parsed response", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validDeleteConversationResponse })

    const result = await deleteConversation("conv-123")

    expect(result).not.toBeInstanceOf(Error)
    const data = result as DeleteConversationResponse
    expect(data.success).toBe(true)
    expect(data.message).toBe("Conversation deleted successfully")
  })

  it("should build the correct URL with conversation ID", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validDeleteConversationResponse })

    await deleteConversation("conv-abc-456")

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toBe("/api/v4/users/test-user-123/conversations/conv-abc-456")
  })

  it("should use DELETE method", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: validDeleteConversationResponse })

    await deleteConversation("conv-123")

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("DELETE")
  })

  it("should return Error when API returns err", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Not found" })

    const result = await deleteConversation("conv-nonexistent")

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Not found")
  })

  it("should return Error when API returns no ok", async () => {
    mockFetchDittoAPI.mockResolvedValue({})

    const result = await deleteConversation("conv-123")

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Failed to delete conversation")
  })
})

// ============================================================================
// Tests: deleteUserAccount
// ============================================================================

describe("deleteUserAccount", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should delete user account successfully (returns privacy-request response)", async () => {
    const privacyRequest = { id: "pr-abc-123" }
    mockFetchDittoAPI.mockResolvedValue({ ok: privacyRequest })

    const result = await deleteUserAccount()

    expect(result).toEqual(privacyRequest)
  })

  it("should build the correct URL", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { id: "pr-abc-123" } })

    await deleteUserAccount()

    const url = resolveUrlBuilder(mockFetchDittoAPI)
    expect(url).toBe("/api/v2/users/test-user-123/account")
  })

  it("should use DELETE method", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { id: "pr-abc-123" } })

    await deleteUserAccount()

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("DELETE")
  })

  it("should pass a schema that accepts the privacy-request body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ ok: { id: "pr-abc-123" } })

    await deleteUserAccount()

    const [, schema] = mockFetchDittoAPI.mock.calls[0]
    // Schema accepts a privacy-request body with id + passthrough fields
    const validResult = schema.safeParse({
      id: "pr-abc-123",
      type: "account_deletion",
      status: "pending",
      progress: 0,
      created: "2026-04-20T00:00:00Z",
    })
    expect(validResult.success).toBe(true)
    // Schema rejects bodies missing the required id field
    const invalidResult = schema.safeParse({ status: "pending" })
    expect(invalidResult.success).toBe(false)
  })

  it("should return Error when API returns err", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "Auth failed" })

    const result = await deleteUserAccount()

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Auth failed")
  })

  it("should return Error when API returns no ok", async () => {
    mockFetchDittoAPI.mockResolvedValue({})

    const result = await deleteUserAccount()

    expect(result).toBeInstanceOf(Error)
    expect((result as Error).message).toBe("Failed to delete user account")
  })
})

// ============================================================================
// Tests: getConversationCount
// ============================================================================

describe("getConversationCount", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("should call fetchDittoAPIOrThrow with correct URL builder", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ count: 42 })

    await getConversationCount()

    expect(mockFetchDittoAPIOrThrow).toHaveBeenCalledTimes(1)
    const urlBuilder = mockFetchDittoAPIOrThrow.mock.calls[0][0]
    expect(typeof urlBuilder).toBe("function")
    expect(urlBuilder("user-123")).toBe(
      "/api/v2/users/user-123/conversation-count"
    )
  })

  it("should pass ConversationCountResponseSchema as schema", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ count: 10 })

    await getConversationCount()

    const [, schema] = mockFetchDittoAPIOrThrow.mock.calls[0]
    // Verify it's the ConversationCountResponseSchema by parsing
    const validResult = schema.safeParse({ count: 5 })
    expect(validResult.success).toBe(true)
    const invalidResult = schema.safeParse({ count: "five" })
    expect(invalidResult.success).toBe(false)
  })

  it("should return the result from fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockResolvedValue({ count: 99 })

    const result = await getConversationCount()

    expect(result).toEqual({ count: 99 })
  })

  it("should propagate errors from fetchDittoAPIOrThrow", async () => {
    mockFetchDittoAPIOrThrow.mockRejectedValue(new Error("User not logged in"))

    await expect(getConversationCount()).rejects.toThrow("User not logged in")
  })
})

// ============================================================================
// Tests: createPresignedUpload (tested indirectly through uploadImage)
// ============================================================================

describe("createPresignedUpload (via uploadImage)", () => {
  const originalFetch = globalThis.fetch

  beforeEach(() => {
    vi.clearAllMocks()
    globalThis.fetch = mockGlobalFetch as unknown as typeof fetch
    Object.defineProperty(auth, "currentUser", {
      value: {
        uid: "test-user-456",
        email: "test@example.com",
        getIdToken: vi.fn(),
      },
      writable: true,
      configurable: true,
    })
  })

  afterEach(() => {
    globalThis.fetch = originalFetch
    vi.restoreAllMocks()
    Object.defineProperty(auth, "currentUser", {
      value: null,
      writable: true,
      configurable: true,
    })
  })

  it("should call fetchDittoAPI with correct URL for presigned upload", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "test abort" })

    const file = new File(["data"], "img.jpg", { type: "image/jpeg" })
    await uploadImage(file)

    const urlBuilder = mockFetchDittoAPI.mock.calls[0][0]
    expect(urlBuilder("uid-abc")).toBe("/api/v2/users/uid-abc/upload/presigned")
  })

  it("should pass contentType and fileSize in request body", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "test abort" })

    const file = new File(["small image data"], "photo.png", {
      type: "image/png",
    })
    await uploadImage(file)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("POST")
    expect(options.body.contentType).toBe("image/png")
    expect(options.body.fileSize).toBe(file.size)
  })

  it("should use POST method for presigned upload", async () => {
    mockFetchDittoAPI.mockResolvedValue({ err: "abort" })

    const file = new File(["data"], "img.jpg", { type: "image/jpeg" })
    await uploadImage(file)

    const [, , options] = mockFetchDittoAPI.mock.calls[0]
    expect(options.method).toBe("POST")
  })
})
