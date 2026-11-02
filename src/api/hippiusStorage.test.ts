import { beforeEach, describe, expect, it, vi } from "vitest"

const mockFetchDittoAPI = vi.fn()

vi.mock("@/lib/fetchDittoAPI", () => ({
  fetchDittoAPI: (...args: unknown[]) => mockFetchDittoAPI(...args),
}))

import {
  adoptHippiusStorageObject,
  deleteHippiusStorage,
  getHippiusStorage,
  HIPPIUS_STORAGE_DEFAULT_ENDPOINT,
  HIPPIUS_STORAGE_DEFAULT_REGION,
  HippiusStorageObjectListSchema,
  HippiusStorageObjectReadSchema,
  HippiusStorageObjectURLSchema,
  HippiusStorageStatusSchema,
  HippiusStorageTestResponseSchema,
  hippiusStorageObjectAdoptUrl,
  hippiusStorageObjectPresignUrl,
  hippiusStorageObjectsUrl,
  hippiusStorageTestUrl,
  hippiusStorageUrl,
  listAllHippiusStorageObjects,
  listHippiusStorageObjects,
  patchHippiusStorage,
  presignHippiusStorageObject,
  putHippiusStorage,
  testHippiusStorage,
} from "./hippiusStorage"

describe("HippiusStorageStatusSchema", () => {
  it("parses configured storage status and coerces timestamps", () => {
    const result = HippiusStorageStatusSchema.parse({
      configured: true,
      enabled: true,
      keyHint: "hip_...abcd",
      bucket: "ditto-user-data",
      endpoint: "https://s3.hippius.com",
      region: "decentralized",
      tokenKind: "sub-token",
      defaultBucketID: "bucket-1",
      buckets: [
        {
          id: "bucket-1",
          enabled: true,
          default: true,
          keyHint: "hip_...abcd",
          bucket: "ditto-user-data",
          endpoint: "https://s3.hippius.com",
          region: "decentralized",
          updatedAt: "2026-06-29T12:00:00Z",
        },
      ],
      expiresAt: "2026-07-01T00:00:00Z",
      lastUsedAt: "2026-06-30T12:00:00Z",
      updatedAt: "2026-06-29T12:00:00Z",
    })

    expect(result.configured).toBe(true)
    expect(result.buckets[0].id).toBe("bucket-1")
    expect(result.expiresAt).toBeInstanceOf(Date)
    expect(result.lastUsedAt).toBeInstanceOf(Date)
    expect(result.updatedAt).toBeInstanceOf(Date)
  })

  it("parses the empty not-configured response", () => {
    const result = HippiusStorageStatusSchema.parse({
      configured: false,
      enabled: false,
    })

    expect(result.bucket).toBeUndefined()
    expect(result.updatedAt).toBeUndefined()
  })

  it("parses credentials that must be reconnected in this environment", () => {
    const result = HippiusStorageStatusSchema.parse({
      configured: true,
      enabled: true,
      credentialState: "reconnect_required",
      buckets: [
        {
          id: "bucket-1",
          enabled: true,
          default: true,
          bucket: "production-bucket",
          endpoint: "https://s3.hippius.com",
          region: "decentralized",
          credentialState: "reconnect_required",
        },
      ],
    })

    expect(result.credentialState).toBe("reconnect_required")
    expect(result.buckets[0].credentialState).toBe("reconnect_required")
  })
})

describe("HippiusStorageObjectListSchema", () => {
  it("parses bucket folders and files", () => {
    const result = HippiusStorageObjectListSchema.parse({
      bucket: "private-bucket",
      prefix: "docs/",
      isTruncated: false,
      items: [
        { kind: "folder", name: "reports", prefix: "docs/reports/" },
        {
          kind: "file",
          name: "readme.md",
          key: "docs/readme.md",
          size: 42,
          contentType: "text/markdown",
          contentBytes: 42,
          totalLines: 3,
          lastModified: "2026-06-27T19:30:12Z",
        },
      ],
    })

    expect(result.items[0].prefix).toBe("docs/reports/")
    expect(result.items[0].key).toBe("")
    expect(result.items[1].lastModified).toBeInstanceOf(Date)
    expect(result.items[1].prefix).toBe("")
    expect(result.items[1].contentType).toBe("text/markdown")
    expect(result.items[1].contentBytes).toBe(42)
    expect(result.items[1].totalLines).toBe(3)
  })

  it("rejects malformed object entries", () => {
    expect(() =>
      HippiusStorageObjectListSchema.parse({
        bucket: "private-bucket",
        prefix: "docs/",
        isTruncated: false,
        items: [{ kind: "file", name: "missing-key.md" }],
      })
    ).toThrow()

    expect(() =>
      HippiusStorageObjectListSchema.parse({
        bucket: "private-bucket",
        prefix: "docs/",
        isTruncated: false,
        items: [{ kind: "folder", name: "missing-prefix" }],
      })
    ).toThrow()
  })
})

describe("Hippius storage response schemas", () => {
  it("rejects malformed status and URL payloads", () => {
    expect(() => HippiusStorageStatusSchema.parse({ enabled: false })).toThrow()
    expect(() =>
      HippiusStorageObjectURLSchema.parse({
        downloadURL: "not-a-url",
        expiration: "2026-06-27T20:30:12Z",
      })
    ).toThrow()
    expect(() =>
      HippiusStorageObjectReadSchema.parse({
        key: "docs/readme.md",
        name: "readme.md",
        modelReadable: true,
        totalBytes: 10,
        truncated: false,
        downloadURL: "javascript:alert(1)",
      })
    ).toThrow()
  })

  it("accepts failed connection tests as a valid response", () => {
    expect(HippiusStorageTestResponseSchema.parse({ ok: false })).toEqual({
      ok: false,
    })
  })
})

describe("Hippius storage API", () => {
  beforeEach(() => {
    vi.clearAllMocks()
  })

  it("builds the user-scoped storage URL", () => {
    expect(hippiusStorageUrl("user-123")).toBe(
      "/api/v2/users/user-123/storage/hippius"
    )
  })

  it("builds the bucket object listing URL", () => {
    expect(
      hippiusStorageObjectsUrl({
        bucketID: "bucket-1",
        prefix: "docs/",
        cursor: "next",
        limit: 50,
      })("user-123")
    ).toBe(
      "/api/v2/users/user-123/storage/hippius/objects?bucketID=bucket-1&prefix=docs%2F&cursor=next&limit=50"
    )
  })

  it("uses the status endpoint for GET", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({
      ok: { configured: false, enabled: false },
    })

    await getHippiusStorage()

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageUrl,
      HippiusStorageStatusSchema
    )
  })

  it("returns API errors from critical storage calls", async () => {
    const getError = new Error("status failed")
    mockFetchDittoAPI.mockResolvedValueOnce({ err: getError })
    await expect(getHippiusStorage()).resolves.toEqual({ err: getError })

    const saveError = new Error("save failed")
    mockFetchDittoAPI.mockResolvedValueOnce({ err: saveError })
    await expect(
      putHippiusStorage({
        accessKeyID: "hip_abc",
        secretAccessKey: "secret",
        bucket: "ditto-bucket",
      })
    ).resolves.toEqual({ err: saveError })

    const testError = new Error("test failed")
    mockFetchDittoAPI.mockResolvedValueOnce({ err: testError })
    await expect(testHippiusStorage()).resolves.toEqual({ err: testError })
  })

  it("normalizes defaults when saving storage settings", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({
      ok: { configured: true, enabled: false },
    })

    await putHippiusStorage({
      accessKeyID: " hip_abc ",
      secretAccessKey: " secret ",
      bucket: " ditto-bucket ",
      enabled: false,
    })

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageUrl,
      HippiusStorageStatusSchema,
      {
        method: "PUT",
        body: {
          accessKeyID: "hip_abc",
          secretAccessKey: "secret",
          bucket: "ditto-bucket",
          endpoint: HIPPIUS_STORAGE_DEFAULT_ENDPOINT,
          region: HIPPIUS_STORAGE_DEFAULT_REGION,
          providerKind: "hippius",
          enabled: false,
        },
      }
    )
  })

  it("can clear the default Hippius bucket", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({
      ok: { configured: true, enabled: false, buckets: [] },
    })

    await patchHippiusStorage({ id: "bucket-1", default: false })

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageUrl,
      HippiusStorageStatusSchema,
      {
        method: "PATCH",
        body: {
          id: "bucket-1",
          default: false,
        },
      }
    )
  })

  it("deletes a stored bucket with the no-content schema", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: undefined })

    await deleteHippiusStorage("bucket-1")

    expect(mockFetchDittoAPI).toHaveBeenCalledTimes(1)
    const [url, schema, options] = mockFetchDittoAPI.mock.calls[0]
    expect(typeof url).toBe("function")
    expect(schema.safeParse(undefined).success).toBe(true)
    expect(options).toEqual({ method: "DELETE" })
  })

  it("tests the stored configuration when no draft is provided", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { ok: true } })

    await testHippiusStorage()

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageTestUrl,
      expect.any(Object),
      {
        method: "POST",
        body: undefined,
      }
    )
  })

  it("tests a stored bucket by ID", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { ok: true } })

    await testHippiusStorage({ kind: "stored", id: "bucket-1" })

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageTestUrl,
      expect.any(Object),
      {
        method: "POST",
        body: { id: "bucket-1" },
      }
    )
  })

  it("returns a failed stored bucket test response", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { ok: false } })

    const result = await testHippiusStorage({
      kind: "stored",
      id: "bucket-1",
    })

    expect(result).toEqual({ ok: { ok: false } })
  })

  it("tests an edited stored bucket draft", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: { ok: true } })

    await testHippiusStorage({
      kind: "draft",
      settings: {
        id: "bucket-1",
        accessKeyID: "",
        secretAccessKey: "",
        bucket: " edited-bucket ",
        endpoint: " https://eu-central-1.hippius.com ",
        region: " eu-central-1 ",
        enabled: true,
        default: false,
      },
    })

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageTestUrl,
      expect.any(Object),
      {
        method: "POST",
        body: {
          id: "bucket-1",
          accessKeyID: "",
          secretAccessKey: "",
          bucket: "edited-bucket",
          endpoint: "https://eu-central-1.hippius.com",
          region: "eu-central-1",
          providerKind: "hippius",
          enabled: true,
          default: false,
        },
      }
    )
  })

  it("lists Hippius bucket objects", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({
      ok: {
        bucket: "private-bucket",
        prefix: "",
        items: [],
        isTruncated: false,
      },
    })

    await listHippiusStorageObjects({ prefix: "docs/" })

    const [urlBuilder, schema] = mockFetchDittoAPI.mock.calls[0]
    expect(urlBuilder("user-123")).toBe(
      "/api/v2/users/user-123/storage/hippius/objects?prefix=docs%2F"
    )
    expect(schema).toBe(HippiusStorageObjectListSchema)
  })

  it("follows object list cursors so later loose bucket files are shown", async () => {
    mockFetchDittoAPI
      .mockResolvedValueOnce({
        ok: {
          bucketID: "bucket-1",
          bucket: "private-bucket",
          prefix: "",
          items: [],
          nextCursor: "page-2",
          isTruncated: true,
        },
      })
      .mockResolvedValueOnce({
        ok: {
          bucketID: "bucket-1",
          bucket: "private-bucket",
          prefix: "",
          items: [
            {
              kind: "file",
              name: "loose-note.md",
              key: "loose-note.md",
              size: 64,
            },
          ],
          nextCursor: "",
          isTruncated: false,
        },
      })

    const result = await listAllHippiusStorageObjects({
      bucketID: "bucket-1",
      limit: 500,
    })

    expect(result.ok?.items.map((item) => item.name)).toEqual(["loose-note.md"])
    expect(mockFetchDittoAPI).toHaveBeenCalledTimes(2)
    expect(mockFetchDittoAPI.mock.calls[0][0]("user-123")).toBe(
      "/api/v2/users/user-123/storage/hippius/objects?bucketID=bucket-1&limit=500"
    )
    expect(mockFetchDittoAPI.mock.calls[1][0]("user-123")).toBe(
      "/api/v2/users/user-123/storage/hippius/objects?bucketID=bucket-1&cursor=page-2&limit=500"
    )
  })

  it("adopts bucket objects with an explicit bucket ID", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({ ok: {} })

    await adoptHippiusStorageObject({
      bucketID: "bucket-1",
      key: "docs/readme.md",
    })

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageObjectAdoptUrl,
      expect.any(Object),
      {
        method: "POST",
        body: { key: "docs/readme.md", bucketID: "bucket-1" },
      }
    )
  })

  it("requests a presigned URL for a bucket object", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({
      ok: {
        downloadURL: "https://s3.example.com/file",
        expiration: new Date("2026-06-27T20:30:12Z"),
      },
    })

    await presignHippiusStorageObject("docs/readme.md")

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageObjectPresignUrl,
      expect.any(Object),
      {
        method: "POST",
        body: { key: "docs/readme.md" },
      }
    )
  })

  it("requests a presigned URL for a bucket object by bucket ID", async () => {
    mockFetchDittoAPI.mockResolvedValueOnce({
      ok: {
        downloadURL: "https://s3.example.com/file",
        expiration: new Date("2026-06-27T20:30:12Z"),
      },
    })

    await presignHippiusStorageObject("docs/readme.md", "bucket-1")

    expect(mockFetchDittoAPI).toHaveBeenCalledWith(
      hippiusStorageObjectPresignUrl,
      expect.any(Object),
      {
        method: "POST",
        body: { key: "docs/readme.md", bucketID: "bucket-1" },
      }
    )
  })
})

describe("storage provider kinds", () => {
  it("treats Hippius and blank endpoints as hippius, everything else as s3", async () => {
    const mod = await import("./hippiusStorage")
    expect(mod.storageProviderKindForEndpoint("")).toBe("hippius")
    expect(mod.storageProviderKindForEndpoint("https://s3.hippius.com")).toBe(
      "hippius"
    )
    expect(
      mod.storageProviderKindForEndpoint(
        "https://abc123.r2.cloudflarestorage.com"
      )
    ).toBe("s3")
    expect(mod.storageProviderKindForEndpoint("not a url")).toBe("s3")
  })

  it("builds a generic S3 body with its own region and provider kind", async () => {
    const mod = await import("./hippiusStorage")
    const body = mod.buildHippiusStorageBody({
      accessKeyID: " AKIA ",
      secretAccessKey: " secret ",
      bucket: " teleport ",
      endpoint: "https://s3.us-west-2.amazonaws.com",
      region: "",
      teleportMirror: true,
    })
    expect(body).toMatchObject({
      accessKeyID: "AKIA",
      secretAccessKey: "secret",
      bucket: "teleport",
      endpoint: "https://s3.us-west-2.amazonaws.com",
      region: "us-east-1",
      providerKind: "s3",
      teleportMirror: true,
    })
    const hippius = mod.buildHippiusStorageBody({
      accessKeyID: "hip_a",
      secretAccessKey: "b",
      bucket: "c",
    })
    expect(hippius).toMatchObject({
      endpoint: "https://s3.hippius.com",
      region: "decentralized",
      providerKind: "hippius",
    })
  })
})
