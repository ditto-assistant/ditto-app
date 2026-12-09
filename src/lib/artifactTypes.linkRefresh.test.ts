import { describe, expect, it } from "vitest"
import { artifactOpenURL } from "./artifactTypes"

describe("artifactOpenURL preferSigned option", () => {
  const unsignedFileURL = "https://s3.hippius.com/ditto/u1/report.pdf"
  const signedDownloadURL =
    "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Date=20261208T120000Z&X-Amz-Expires=86400&X-Amz-Signature=valid"
  const signedAttachmentURL =
    "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Date=20261208T120000Z&X-Amz-Expires=86400&X-Amz-Signature=att"

  it("keeps legacy fileURL precedence when preferSigned is omitted or false", () => {
    expect(
      artifactOpenURL({
        fileURL: unsignedFileURL,
        downloadURL: signedDownloadURL,
      })
    ).toBe(unsignedFileURL)
  })

  it("prefers signed downloadURL or attachment.url over unsigned fileURL when preferSigned is true", () => {
    expect(
      artifactOpenURL(
        {
          fileURL: unsignedFileURL,
          downloadURL: signedDownloadURL,
        },
        null,
        { preferSigned: true }
      )
    ).toBe(signedDownloadURL)

    expect(
      artifactOpenURL(
        {
          fileURL: unsignedFileURL,
        },
        {
          url: signedAttachmentURL,
        },
        { preferSigned: true }
      )
    ).toBe(signedAttachmentURL)

    expect(
      artifactOpenURL(
        {
          fileURL: unsignedFileURL,
        },
        null,
        { preferSigned: true }
      )
    ).toBe(unsignedFileURL)
  })

  it("prefers a refreshed signed downloadURL over a stale previewURL when preferSigned is true", () => {
    const stalePreviewURL =
      "https://s3.hippius.com/ditto/u1/report.pdf?X-Amz-Date=20261101T120000Z&X-Amz-Expires=86400&X-Amz-Signature=stale"
    expect(
      artifactOpenURL(
        { previewURL: stalePreviewURL, downloadURL: signedDownloadURL },
        null,
        { preferSigned: true }
      )
    ).toBe(signedDownloadURL)
    expect(
      artifactOpenURL(
        { previewURL: stalePreviewURL },
        { previewURL: stalePreviewURL, url: signedAttachmentURL },
        { preferSigned: true }
      )
    ).toBe(signedAttachmentURL)
    expect(
      artifactOpenURL({
        previewURL: stalePreviewURL,
        downloadURL: signedDownloadURL,
      })
    ).toBe(stalePreviewURL)
  })
})
