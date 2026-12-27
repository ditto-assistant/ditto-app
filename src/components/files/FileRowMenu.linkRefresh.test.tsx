import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@solidjs/testing-library"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AgentArtifact } from "@/api/agentArtifacts"
import { FLAG_ARTIFACT_LINK_REFRESH } from "@/api/features"
import FileRowMenu from "./FileRowMenu"

const mocks = vi.hoisted(() => ({
  canAdminister: false,
  flags: {} as Record<string, boolean>,
  download: vi.fn(),
  downloading: vi.fn(() => false),
  saveRemoteFile: vi.fn(),
  refreshStorageURL: vi.fn(),
}))

vi.mock("@/lib/artifactFileDownload", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/artifactFileDownload")>()),
  saveRemoteFile: mocks.saveRemoteFile,
}))

vi.mock("@/api/storageRefresh", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/api/storageRefresh")>()),
  refreshStorageURL: mocks.refreshStorageURL,
}))

vi.mock("@/hooks/useActiveGraph", () => ({
  useActiveGraphState: () => () => ({
    canAdminister: mocks.canAdminister,
    canWrite: mocks.canAdminister,
  }),
}))

vi.mock("@/hooks/useFeatures", () => ({
  useCachedFeature: (key: string) => () => mocks.flags[key] === true,
}))

vi.mock("@/hooks/useArtifactFileDownload", () => ({
  useArtifactFileDownload: () => ({
    download: mocks.download,
    downloading: mocks.downloading,
    downloadingId: () => null,
  }),
}))

vi.mock("@/components/artifacts/ArtifactDetailsDialog", () => ({
  ArtifactDetailsDialog: () => null,
}))

const pdfArtifact = {
  id: "art-pdf-row-1",
  agentId: "main",
  title: "Quarterly Report",
  path: "reports/quarterly.pdf",
  artifactType: "attachment",
  fileType: "pdf",
  contentType: "application/pdf",
  storageKey: "u1/attachments/quarterly.pdf",
  downloadURL:
    "https://s3.hippius.com/ditto/u1/quarterly.pdf?X-Amz-Signature=expired",
  fileURL: "https://s3.hippius.com/ditto/u1/quarterly.pdf",
  createdAt: "2026-08-01T12:00:00Z",
  updatedAt: "2026-08-02T12:00:00Z",
} as AgentArtifact

async function openRowMenu(name: RegExp) {
  const trigger = screen.getByRole("button", { name })
  await fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" })
  await fireEvent.click(trigger)
  await waitFor(() =>
    expect(screen.getByRole("menuitem", { name: /^open$/i })).toBeVisible()
  )
}

describe("FileRowMenu PDF download behind artifact_link_refresh", () => {
  beforeEach(() => {
    mocks.canAdminister = false
    mocks.flags = {}
    mocks.download.mockReset()
    mocks.saveRemoteFile.mockReset()
    mocks.refreshStorageURL.mockReset()
    mocks.downloading.mockReturnValue(false)
  })

  afterEach(() => {
    cleanup()
    vi.restoreAllMocks()
  })

  it.each([
    ["an image", { fileType: "png", contentType: "image/png" }],
    ["a text file", { fileType: "markdown", contentType: "text/markdown" }],
  ])(
    "saves %s kept in storage instead of opening its link, without the flag",
    async (_label, type) => {
      const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
      const stored = { ...pdfArtifact, ...type }

      render(() => <FileRowMenu artifact={stored} onOpen={vi.fn()} />)
      await openRowMenu(/file actions for quarterly report/i)
      await fireEvent.pointerUp(
        screen.getByRole("menuitem", { name: /download/i }),
        { button: 0 }
      )

      expect(mocks.download).toHaveBeenCalledExactlyOnceWith(stored)
      expect(openSpy).not.toHaveBeenCalled()
    }
  )

  it("opens the link of a row without a storage key when artifact_link_refresh is off", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = false
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)

    render(() => (
      <FileRowMenu
        artifact={{ ...pdfArtifact, storageKey: "" }}
        onOpen={vi.fn()}
      />
    ))
    await openRowMenu(/file actions for quarterly report/i)
    await fireEvent.pointerUp(
      screen.getByRole("menuitem", { name: /download/i }),
      { button: 0 }
    )

    expect(mocks.download).not.toHaveBeenCalled()
    expect(openSpy).toHaveBeenCalledWith(
      pdfArtifact.downloadURL,
      "_blank",
      "noopener,noreferrer"
    )
  })

  it("uses authenticated content download for PDFs when artifact_link_refresh is on", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)

    render(() => (
      <FileRowMenu
        artifact={{ ...pdfArtifact, downloadURL: "", fileURL: "" }}
        onOpen={vi.fn()}
      />
    ))
    await openRowMenu(/file actions for quarterly report/i)
    await fireEvent.pointerUp(
      screen.getByRole("menuitem", { name: /download/i }),
      { button: 0 }
    )

    expect(mocks.download).toHaveBeenCalledOnce()
    expect(openSpy).not.toHaveBeenCalled()
  })

  it("keeps wrapped .html.md artifacts on the authenticated download path when flag is on", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    const htmlWrappedArtifact = {
      id: "art-html-md-1",
      agentId: "main",
      title: "Landing Draft",
      path: "pages/landing.html.md",
      artifactType: "html",
      fileType: "html",
      contentType: "text/html",
      content: "```html\n<!doctype html><html><body>Hi</body></html>\n```",
      downloadURL:
        "https://s3.hippius.com/ditto/u1/landing.html.md?X-Amz-Signature=old",
      createdAt: "2026-08-01T12:00:00Z",
      updatedAt: "2026-08-02T12:00:00Z",
    } as AgentArtifact

    render(() => (
      <FileRowMenu artifact={htmlWrappedArtifact} onOpen={vi.fn()} />
    ))
    await openRowMenu(/file actions for landing draft/i)
    await fireEvent.pointerUp(
      screen.getByRole("menuitem", { name: /download/i }),
      { button: 0 }
    )

    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(htmlWrappedArtifact)
    expect(openSpy).not.toHaveBeenCalled()
  })

  it("uses authenticated download for contentless stored .html.md list rows when flag is on", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    const listRow = {
      id: "art-html-md-list-1",
      agentId: "main",
      title: "Landing List Row",
      path: "pages/landing.html.md",
      artifactType: "html",
      fileType: "md",
      contentType: "text/markdown",
      storageKey: "u1/artifacts/landing.html.md",
      downloadURL:
        "https://s3.hippius.com/ditto/u1/landing.html.md?X-Amz-Signature=expired",
      createdAt: "2026-08-01T12:00:00Z",
      updatedAt: "2026-08-02T12:00:00Z",
    } as AgentArtifact

    render(() => <FileRowMenu artifact={listRow} onOpen={vi.fn()} />)
    await openRowMenu(/file actions for landing list row/i)
    await fireEvent.pointerUp(
      screen.getByRole("menuitem", { name: /download/i }),
      { button: 0 }
    )

    expect(mocks.download).toHaveBeenCalledExactlyOnceWith(listRow)
    expect(openSpy).not.toHaveBeenCalled()
  })

  it("refreshes an expired legacy URL-only row once before saving when flag is on", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    const expiredURL =
      "https://s3.hippius.com/ditto/u1/legacy.bin?X-Amz-Signature=expired"
    const freshURL =
      "https://s3.hippius.com/ditto/u1/legacy.bin?X-Amz-Signature=fresh"
    const legacyRow = {
      id: "art-legacy-1",
      agentId: "main",
      title: "Legacy Blob",
      path: "uploads/legacy.bin",
      artifactType: "attachment",
      fileType: "unknown",
      contentType: "application/octet-stream",
      downloadURL: expiredURL,
      createdAt: "2026-08-01T12:00:00Z",
      updatedAt: "2026-08-02T12:00:00Z",
    } as AgentArtifact
    const { RemoteFileHTTPError } = await import("@/lib/artifactFileDownload")
    mocks.saveRemoteFile
      .mockRejectedValueOnce(new RemoteFileHTTPError(403))
      .mockResolvedValueOnce(undefined)
    mocks.refreshStorageURL.mockResolvedValueOnce({
      url: freshURL,
      expiresAt: "2026-12-11T00:00:00Z",
    })

    render(() => <FileRowMenu artifact={legacyRow} onOpen={vi.fn()} />)
    await openRowMenu(/file actions for legacy blob/i)
    await fireEvent.pointerUp(
      screen.getByRole("menuitem", { name: /download/i }),
      { button: 0 }
    )

    await waitFor(() => expect(mocks.saveRemoteFile).toHaveBeenCalledTimes(2))
    expect(mocks.refreshStorageURL).toHaveBeenCalledExactlyOnceWith(expiredURL)
    expect(mocks.saveRemoteFile).toHaveBeenLastCalledWith(
      freshURL,
      "legacy.bin"
    )
    expect(mocks.download).not.toHaveBeenCalled()
    expect(openSpy).not.toHaveBeenCalled()
  })

  it("names an extensionless legacy download from its type and blocks a second click while saving", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    vi.spyOn(window, "open").mockImplementation(() => null)
    const url = "https://s3.hippius.com/ditto/u1/q3?X-Amz-Signature=valid"
    const row = {
      id: "art-legacy-2",
      agentId: "main",
      title: "Q3 Report",
      path: "",
      artifactType: "attachment",
      fileType: "zip",
      contentType: "application/octet-stream",
      downloadURL: url,
      createdAt: "2026-08-01T12:00:00Z",
      updatedAt: "2026-08-02T12:00:00Z",
    } as AgentArtifact
    let finish: () => void = () => {}
    mocks.saveRemoteFile.mockImplementationOnce(
      () => new Promise<void>((resolve) => (finish = resolve))
    )

    render(() => <FileRowMenu artifact={row} onOpen={vi.fn()} />)
    await openRowMenu(/file actions for q3 report/i)
    await fireEvent.pointerUp(
      screen.getByRole("menuitem", { name: /download/i }),
      { button: 0 }
    )
    expect(mocks.saveRemoteFile).toHaveBeenCalledExactlyOnceWith(
      url,
      "Q3 Report.zip"
    )

    const item = await screen.findByRole("menuitem", { name: /download/i })
    await waitFor(() => expect(item).toHaveAttribute("data-disabled"))
    await fireEvent.pointerUp(item, { button: 0 })
    expect(mocks.saveRemoteFile).toHaveBeenCalledOnce()
    finish()
  })

  it("falls back to opening the legacy URL when the save fails for a non-expiry reason", async () => {
    mocks.flags[FLAG_ARTIFACT_LINK_REFRESH] = true
    const openSpy = vi.spyOn(window, "open").mockImplementation(() => null)
    const url =
      "https://oaidalleapiprodscus.blob.core.windows.net/private/img.bin?se=2026-01-01T00%3A00%3A00Z&sig=x"
    const row = {
      id: "art-legacy-cors",
      agentId: "main",
      title: "Old Image",
      path: "images/old.bin",
      artifactType: "attachment",
      fileType: "unknown",
      contentType: "application/octet-stream",
      downloadURL: url,
      createdAt: "2026-08-01T12:00:00Z",
      updatedAt: "2026-08-02T12:00:00Z",
    } as AgentArtifact
    mocks.saveRemoteFile.mockRejectedValueOnce(new TypeError("Failed to fetch"))

    render(() => <FileRowMenu artifact={row} onOpen={vi.fn()} />)
    await openRowMenu(/file actions for old image/i)
    await fireEvent.pointerUp(
      screen.getByRole("menuitem", { name: /download/i }),
      { button: 0 }
    )

    await waitFor(() =>
      expect(openSpy).toHaveBeenCalledWith(url, "_blank", "noopener,noreferrer")
    )
    expect(mocks.refreshStorageURL).not.toHaveBeenCalled()
  })
})
