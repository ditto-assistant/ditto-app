import { createSignal } from "solid-js"
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FLAG_ARTIFACT_LINK_REFRESH } from "@/api/features"
import { RemoteFileHTTPError } from "@/lib/artifactFileDownload"
import { AppTranslationProvider } from "@/i18n"
import ImageViewer from "./ImageViewer"

const [mediaUrlSignal, setMediaUrlSignal] = createSignal(
  "https://s3.hippius.com/ditto/u1/attachments/chat.pdf?X-Amz-Signature=expired"
)

const mocks = vi.hoisted(() => ({
  mediaUrl:
    "https://s3.hippius.com/ditto/u1/attachments/chat.pdf?X-Amz-Signature=expired",
  mediaMetadata: {
    contentType: "application/pdf",
    filename: "chat.pdf",
  } as Record<string, unknown>,
  flags: {} as Record<string, boolean>,
  fetchAgentArtifactContent: vi.fn(),
  refreshStorageURL: vi.fn(),
  fetchPdfPreviewBlob: vi.fn(),
  saveRemoteFile: vi.fn(),
  artifactDownload: vi.fn(),
  lastPdfPreviewProps: null as Record<string, unknown> | null,
}))

vi.mock("@/hooks/useImageViewer", () => ({
  useImageViewer: () => ({
    mediaUrl: () => mediaUrlSignal(),
    mediaMetadata: () => mocks.mediaMetadata,
    setMediaUrl: vi.fn(),
    mediaGallery: () => [],
    mediaGalleryIndex: () => 0,
    selectMedia: vi.fn(),
    retryMediaGalleryItem: vi.fn(),
    returnFocusTo: () => null,
    setReturnFocusTo: vi.fn(),
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: (key: string) => () => mocks.flags[key] === true,
}))

vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    download: mocks.artifactDownload,
    downloading: () => false,
    downloadingId: () => null,
  }),
}))

vi.mock("@/api/agentArtifacts", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/agentArtifacts")>()),
  fetchAgentArtifactContent: mocks.fetchAgentArtifactContent,
}))

vi.mock("@/api/storageRefresh", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/storageRefresh")>()),
  refreshStorageURL: mocks.refreshStorageURL,
}))

vi.mock("@/lib/pdfPreview", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/pdfPreview")>()),
  fetchPdfPreviewBlob: mocks.fetchPdfPreviewBlob,
}))

vi.mock("@/lib/artifactFileDownload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/artifactFileDownload")>()),
  saveRemoteFile: mocks.saveRemoteFile,
}))

vi.mock("@/components/modals/Modal", () => ({
  default: (props: { children: unknown; headerRightContent?: unknown }) => (
    <div>
      {props.headerRightContent as never}
      {props.children as never}
    </div>
  ),
}))

vi.mock("@/components/PdfPreview", () => ({
  default: (props: Record<string, unknown>) => {
    mocks.lastPdfPreviewProps = props
    return <div data-testid="pdf-preview-stub" />
  },
}))

describe("ImageViewer PDF link expiry recovery", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "ResizeObserver",
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    )
    mocks.mediaUrl =
      "https://s3.hippius.com/ditto/u1/attachments/chat.pdf?X-Amz-Signature=expired"
    setMediaUrlSignal(mocks.mediaUrl)
    mocks.mediaMetadata = {
      contentType: "application/pdf",
      filename: "chat.pdf",
    }
    mocks.flags = {}
    mocks.fetchAgentArtifactContent.mockReset()
    mocks.refreshStorageURL.mockReset()
    mocks.fetchPdfPreviewBlob.mockReset()
    mocks.saveRemoteFile.mockReset()
    mocks.artifactDownload.mockReset()
    mocks.lastPdfPreviewProps = null
    vi.spyOn(console, "error").mockImplementation(() => {})
  })

  afterEach(() => {
    cleanup()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it("does not wire fallback or URL refresh when artifact_link_refresh is off", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = false
    mocks.saveRemoteFile.mockRejectedValueOnce(new Error("403 Forbidden"))

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    expect(mocks.lastPdfPreviewProps?.loadFallback).toBeUndefined()
    expect(mocks.lastPdfPreviewProps?.preferDownloadRecovery).toBe(false)

    await fireEvent.click(screen.getByRole("button", { name: "Download file" }))

    await waitFor(() => expect(mocks.saveRemoteFile).toHaveBeenCalledOnce())
    expect(mocks.refreshStorageURL).not.toHaveBeenCalled()
  })

  it("refreshes an expired URL-only chat PDF on preview fallback and download when flag is on", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    const refreshedURL =
      "https://s3.hippius.com/ditto/u1/attachments/chat.pdf?X-Amz-Signature=fresh"
    mocks.refreshStorageURL.mockResolvedValue({
      url: refreshedURL,
      expiresAt: "2026-12-09T12:00:00Z",
    })
    mocks.fetchPdfPreviewBlob.mockResolvedValueOnce(
      new Blob(["%PDF-1.4"], { type: "application/pdf" })
    )
    mocks.saveRemoteFile
      .mockRejectedValueOnce(new RemoteFileHTTPError(403))
      .mockResolvedValueOnce(undefined)

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    const loadFallback = mocks.lastPdfPreviewProps?.loadFallback as
      | ((signal: AbortSignal) => Promise<Blob>)
      | undefined
    expect(loadFallback).toBeTypeOf("function")
    expect(mocks.lastPdfPreviewProps?.preferDownloadRecovery).toBe(false)

    const blob = await loadFallback!(new AbortController().signal)
    expect(blob.type).toBe("application/pdf")
    expect(mocks.refreshStorageURL).toHaveBeenCalledWith(mocks.mediaUrl, {
      signal: expect.any(AbortSignal),
    })
    expect(mocks.fetchPdfPreviewBlob).toHaveBeenCalledWith(
      refreshedURL,
      expect.any(AbortSignal)
    )

    await fireEvent.click(screen.getByRole("button", { name: "Download file" }))

    await waitFor(() => expect(mocks.saveRemoteFile).toHaveBeenCalledTimes(2))
    expect(mocks.saveRemoteFile).toHaveBeenNthCalledWith(
      1,
      mocks.mediaUrl,
      "chat.pdf"
    )
    expect(mocks.saveRemoteFile).toHaveBeenNthCalledWith(
      2,
      refreshedURL,
      "chat.pdf"
    )
  })

  it("loads artifact-backed PDFs via authenticated /content fallback when flag is on", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    mocks.mediaMetadata = {
      contentType: "application/pdf",
      filename: "brief.pdf",
      artifact: {
        id: "art-pdf-9",
        agentId: "agent-2",
        kg: "",
        originalFilename: "brief.pdf",
      },
    }
    mocks.fetchAgentArtifactContent.mockResolvedValueOnce(
      new Response("%PDF-1.4", {
        headers: { "Content-Type": "application/pdf" },
      })
    )

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    const loadFallback = mocks.lastPdfPreviewProps?.loadFallback as
      | ((signal: AbortSignal) => Promise<Blob>)
      | undefined
    expect(loadFallback).toBeTypeOf("function")
    expect(mocks.lastPdfPreviewProps?.preferDownloadRecovery).toBe(true)

    const controller = new AbortController()
    await loadFallback!(controller.signal)

    expect(mocks.fetchAgentArtifactContent).toHaveBeenCalledWith(
      "agent-2",
      "art-pdf-9",
      { kg: "", signal: controller.signal }
    )
    expect(mocks.refreshStorageURL).not.toHaveBeenCalled()
  })

  it("defaults an empty artifact agentId to main for the authenticated PDF fallback", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    mocks.mediaMetadata = {
      contentType: "application/pdf",
      filename: "brief.pdf",
      artifact: {
        id: "art-pdf-empty-agent",
        agentId: "",
        kg: "",
        originalFilename: "brief.pdf",
      },
    }
    mocks.fetchAgentArtifactContent.mockResolvedValueOnce(
      new Response("%PDF-1.4", {
        headers: { "Content-Type": "application/pdf" },
      })
    )

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    const loadFallback = mocks.lastPdfPreviewProps?.loadFallback as
      | ((signal: AbortSignal) => Promise<Blob>)
      | undefined
    expect(loadFallback).toBeTypeOf("function")
    const controller = new AbortController()
    await loadFallback!(controller.signal)
    expect(mocks.fetchAgentArtifactContent).toHaveBeenCalledWith(
      "main",
      "art-pdf-empty-agent",
      { kg: "", signal: controller.signal }
    )
  })

  it("keeps Open PDF recovery for an artifact without a graph scope", () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    mocks.mediaMetadata = {
      contentType: "application/pdf",
      filename: "brief.pdf",
      artifact: {
        id: "art-pdf-no-kg",
        agentId: "main",
        originalFilename: "brief.pdf",
      },
    }

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    expect(mocks.lastPdfPreviewProps?.preferDownloadRecovery).toBe(false)
  })

  it("does not refresh or retry download on non-expiry failures", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    mocks.saveRemoteFile.mockRejectedValueOnce(new Error("Disk full"))

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Download file" }))

    await waitFor(() => expect(mocks.saveRemoteFile).toHaveBeenCalledOnce())
    expect(mocks.refreshStorageURL).not.toHaveBeenCalled()
  })

  it("keeps Open PDF recovery and skips storage refresh for third-party PDFs without an artifact fallback", () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    mocks.mediaUrl = "https://example.com/public.pdf"
    setMediaUrlSignal(mocks.mediaUrl)

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    expect(mocks.lastPdfPreviewProps?.loadFallback).toBeUndefined()
    expect(mocks.lastPdfPreviewProps?.preferDownloadRecovery).toBe(false)
  })

  it("refreshes the originally requested URL when viewer navigates during a pending download", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    const originalURL =
      "https://s3.hippius.com/ditto/u1/attachments/first.pdf?X-Amz-Signature=expired"
    const nextURL =
      "https://s3.hippius.com/ditto/u1/attachments/second.pdf?X-Amz-Signature=valid"
    const refreshedOriginalURL =
      "https://s3.hippius.com/ditto/u1/attachments/first.pdf?X-Amz-Signature=fresh"
    mocks.mediaUrl = originalURL
    setMediaUrlSignal(originalURL)

    let rejectFirstSave!: (error: unknown) => void
    mocks.saveRemoteFile
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirstSave = reject
          })
      )
      .mockResolvedValueOnce(undefined)
    mocks.refreshStorageURL.mockResolvedValueOnce({
      url: refreshedOriginalURL,
      expiresAt: "2026-12-09T12:00:00Z",
    })

    render(() => (
      <AppTranslationProvider>
        <ImageViewer />
      </AppTranslationProvider>
    ))

    await fireEvent.click(screen.getByRole("button", { name: "Download file" }))
    await waitFor(() => expect(mocks.saveRemoteFile).toHaveBeenCalledOnce())

    setMediaUrlSignal(nextURL)
    rejectFirstSave(new RemoteFileHTTPError(403))

    await waitFor(() => expect(mocks.saveRemoteFile).toHaveBeenCalledTimes(2))
    expect(mocks.refreshStorageURL).toHaveBeenCalledExactlyOnceWith(originalURL)
    expect(mocks.saveRemoteFile).toHaveBeenNthCalledWith(
      2,
      refreshedOriginalURL,
      "chat.pdf"
    )
  })
})
