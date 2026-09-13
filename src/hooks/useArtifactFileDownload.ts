import { type Accessor, createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import {
  type ArtifactFileDownloadSource,
  downloadArtifactFile,
} from "@/lib/artifactFileDownload"
import { getErrorMessage } from "@/types/errors"

export type ArtifactFileDownloadTarget = ArtifactFileDownloadSource & {
  artifactType?: string
}

/**
 * One download path for every Files surface: the in-flight guard, the active
 * graph's kg, the error toast and the analytics event live here so the header
 * button, the image viewer, the audio player and the bucket viewer cannot
 * drift apart.
 */
export function useArtifactFileDownload(options: {
  entry: string
  /** Overrides the active graph's kg (an explicit graph a viewer was opened for). */
  kg?: Accessor<string | undefined>
}): {
  downloadingId: Accessor<string | null>
  downloading: (artifactId: string) => boolean
  download: (
    artifact: ArtifactFileDownloadTarget,
    overrides?: { kg?: string }
  ) => Promise<boolean>
} {
  const t = useT()
  // Only reach for the active graph when the caller did not bring its own kg:
  // useActiveGraphKgID needs the auth/query providers, which surfaces such as
  // the media viewer (opened with the artifact's kg in hand) may render without.
  const kgID = options.kg ?? useActiveGraphKgID()
  const [downloadingId, setDownloadingId] = createSignal<string | null>(null)

  const download = async (
    artifact: ArtifactFileDownloadTarget,
    overrides: { kg?: string } = {}
  ): Promise<boolean> => {
    if (downloadingId()) return false
    const kg = overrides.kg ?? kgID()
    if (kg === undefined) {
      // Mirrors resolvedArtifactReadKG: a read without its graph resolves in
      // the wrong scope and 404s, which would read as a missing file.
      toast.error(
        t(msg("Wait for the active workspace to load before opening files."))
      )
      return false
    }
    setDownloadingId(artifact.id)
    try {
      await downloadArtifactFile(artifact, { kg })
      track("artifacts", {
        action: "download_file",
        type: artifact.artifactType ?? "",
        entry: options.entry,
      })
      return true
    } catch (error) {
      console.error("Failed to download artifact file:", error)
      toast.error(getErrorMessage(error))
      return false
    } finally {
      setDownloadingId(null)
    }
  }

  return {
    downloadingId,
    downloading: (artifactId) => downloadingId() === artifactId,
    download,
  }
}
