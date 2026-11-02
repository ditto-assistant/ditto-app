import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { compressImage } from "./imageCompression"

// Helper to create a File with a given size
function makeFile(name: string, type: string, sizeBytes: number): File {
  const buf = new Uint8Array(sizeBytes)
  return new File([buf], name, { type })
}

// Mock canvas context
const mockDrawImage = vi.fn()
const mockCtx = { drawImage: mockDrawImage }

// Mock OffscreenCanvas
const mockConvertToBlob = vi.fn()

class MockOffscreenCanvas {
  width: number
  height: number
  constructor(w: number, h: number) {
    this.width = w
    this.height = h
  }
  getContext(): typeof mockCtx | null {
    return mockCtx
  }
  convertToBlob(opts?: { type?: string; quality?: number }) {
    return mockConvertToBlob(opts)
  }
}

// Mock createImageBitmap
const mockClose = vi.fn()
const mockCreateImageBitmap = vi.fn()

beforeEach(() => {
  vi.stubGlobal("OffscreenCanvas", MockOffscreenCanvas)
  vi.stubGlobal("createImageBitmap", mockCreateImageBitmap)

  mockCreateImageBitmap.mockResolvedValue({
    width: 4000,
    height: 3000,
    close: mockClose,
  })

  mockConvertToBlob.mockResolvedValue(
    new Blob(["compressed"], { type: "image/jpeg" })
  )
})

afterEach(() => {
  vi.clearAllMocks()
  vi.restoreAllMocks()
})

describe("compressImage", () => {
  it("compresses a large image and returns JPEG", async () => {
    const file = makeFile("photo.png", "image/png", 5 * 1024 * 1024) // 5MB
    const result = await compressImage(file)

    expect(result.type).toBe("image/jpeg")
    expect(result.name).toBe("photo.jpg")
    expect(mockCreateImageBitmap).toHaveBeenCalledWith(file)
    expect(mockConvertToBlob).toHaveBeenCalledWith({
      type: "image/jpeg",
      quality: 0.8,
    })
    expect(mockClose).toHaveBeenCalled()
  })

  it("scales dimensions to fit maxDim", async () => {
    const file = makeFile("big.jpg", "image/jpeg", 8 * 1024 * 1024)
    mockCreateImageBitmap.mockResolvedValue({
      width: 4000,
      height: 3000,
      close: mockClose,
    })

    await compressImage(file)

    // scale = 1568/4000 = 0.392, target = 1568 x 1176
    // OffscreenCanvas constructed with scaled dims
    expect(mockDrawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      1568,
      1176
    )
  })

  it("scales correctly for tall images", async () => {
    const file = makeFile("tall.jpg", "image/jpeg", 4 * 1024 * 1024)
    mockCreateImageBitmap.mockResolvedValue({
      width: 2000,
      height: 5000,
      close: mockClose,
    })

    await compressImage(file)

    // scale = 1568/5000 = 0.3136, target = 627 x 1568
    expect(mockDrawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      627,
      1568
    )
  })

  it("skips compression for small images within bounds", async () => {
    const file = makeFile("small.jpg", "image/jpeg", 200 * 1024) // 200KB
    mockCreateImageBitmap.mockResolvedValue({
      width: 800,
      height: 600,
      close: mockClose,
    })

    const result = await compressImage(file)

    expect(result).toBe(file) // Same reference — no compression
    expect(mockConvertToBlob).not.toHaveBeenCalled()
  })

  it("compresses small-dimension images that exceed size threshold", async () => {
    const file = makeFile("heavy.jpg", "image/jpeg", 1024 * 1024) // 1MB but small dims
    mockCreateImageBitmap.mockResolvedValue({
      width: 1000,
      height: 800,
      close: mockClose,
    })

    const result = await compressImage(file)

    expect(result).not.toBe(file)
    expect(result.type).toBe("image/jpeg")
  })

  it("skips GIF files", async () => {
    const file = makeFile("anim.gif", "image/gif", 2 * 1024 * 1024)
    const result = await compressImage(file)
    expect(result).toBe(file)
    expect(mockCreateImageBitmap).not.toHaveBeenCalled()
  })

  it("skips SVG files", async () => {
    const file = makeFile("icon.svg", "image/svg+xml", 50 * 1024)
    const result = await compressImage(file)
    expect(result).toBe(file)
    expect(mockCreateImageBitmap).not.toHaveBeenCalled()
  })

  it("skips non-image files", async () => {
    const file = makeFile("doc.pdf", "application/pdf", 1024 * 1024)
    const result = await compressImage(file)
    expect(result).toBe(file)
    expect(mockCreateImageBitmap).not.toHaveBeenCalled()
  })

  it("accepts custom maxDim and quality", async () => {
    const file = makeFile("photo.jpg", "image/jpeg", 3 * 1024 * 1024)

    await compressImage(file, 1024, 0.6)

    // scale = 1024/4000 = 0.256, target = 1024 x 768
    expect(mockDrawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      1024,
      768
    )
    expect(mockConvertToBlob).toHaveBeenCalledWith({
      type: "image/jpeg",
      quality: 0.6,
    })
  })

  it("does not upscale images smaller than maxDim", async () => {
    const file = makeFile("medium.jpg", "image/jpeg", 800 * 1024) // >512KB so not skipped
    mockCreateImageBitmap.mockResolvedValue({
      width: 1200,
      height: 900,
      close: mockClose,
    })

    await compressImage(file)

    // scale = min(1, 1568/1200) = 1, dimensions stay the same
    expect(mockDrawImage).toHaveBeenCalledWith(
      expect.anything(),
      0,
      0,
      1200,
      900
    )
  })

  it("returns original file if getContext fails", async () => {
    const file = makeFile("photo.jpg", "image/jpeg", 5 * 1024 * 1024)

    // Override the mock to return null context
    const NullCtxCanvas = class extends MockOffscreenCanvas {
      override getContext() {
        return null
      }
    }
    vi.stubGlobal("OffscreenCanvas", NullCtxCanvas)

    const result = await compressImage(file)
    expect(result).toBe(file)
  })

  // Regression for #1726: Android/Pixel screenshots whose bytes `createImageBitmap`
  // refuses to decode ("The source image could not be decoded.") must not block
  // the upload.
  describe("decode-failure fallbacks (#1726)", () => {
    // Minimal <img> stub: setting `src` triggers onload/onerror asynchronously.
    function stubImage(behavior: "load" | "error", w = 4000, h = 3000) {
      vi.stubGlobal("URL", {
        createObjectURL: vi.fn(() => "blob:mock"),
        revokeObjectURL: vi.fn(),
      })
      class MockImage {
        onload: (() => void) | null = null
        onerror: (() => void) | null = null
        naturalWidth = w
        naturalHeight = h
        width = w
        height = h
        set src(_v: string) {
          queueMicrotask(() => {
            if (behavior === "load") this.onload?.()
            else this.onerror?.()
          })
        }
      }
      vi.stubGlobal("Image", MockImage)
    }

    it("retries createImageBitmap when the first decode fails", async () => {
      // Mirrors the user-observed "fails, then re-attach works" behavior:
      // the first decode throws, the retry succeeds — no <img> fallback needed.
      const file = makeFile("1000042536.png", "image/png", 5 * 1024 * 1024)
      mockCreateImageBitmap
        .mockRejectedValueOnce(
          new DOMException("The source image could not be decoded.")
        )
        .mockResolvedValueOnce({ width: 4000, height: 3000, close: mockClose })

      const result = await compressImage(file)

      expect(mockCreateImageBitmap).toHaveBeenCalledTimes(2)
      expect(result.type).toBe("image/jpeg")
      expect(result.name).toBe("1000042536.jpg")
    })

    it("falls back to <img> decoder when createImageBitmap throws", async () => {
      const file = makeFile("1000042536.png", "image/png", 5 * 1024 * 1024)
      mockCreateImageBitmap.mockRejectedValue(
        new DOMException("The source image could not be decoded.")
      )
      stubImage("load", 4000, 3000)

      const result = await compressImage(file)

      // The <img> fallback decoded it, so it still compresses to JPEG.
      expect(result.type).toBe("image/jpeg")
      expect(result.name).toBe("1000042536.jpg")
      expect(mockConvertToBlob).toHaveBeenCalled()
    })

    it("returns the original file when every decoder fails", async () => {
      const file = makeFile("1000042536.png", "image/png", 5 * 1024 * 1024)
      mockCreateImageBitmap.mockRejectedValue(
        new DOMException("The source image could not be decoded.")
      )
      stubImage("error")

      const result = await compressImage(file)

      // Upload must proceed with the untouched original.
      expect(result).toBe(file)
      expect(mockConvertToBlob).not.toHaveBeenCalled()
    })
  })
})
