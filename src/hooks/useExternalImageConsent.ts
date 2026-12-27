import { msg, useT } from "@/i18n"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { externalImageHosts } from "@/lib/artifactDownloads"

/**
 * Asks once per export whether a PDF may load the document's images from other
 * websites. Saying no, or closing the question, leaves those images out.
 */
export function useExternalImageConsent() {
  const t = useT()
  const { requestConfirmation } = useConfirmationDialog()
  return async (markdown: string): Promise<boolean> => {
    const hosts = externalImageHosts(markdown)
    if (hosts.length === 0) return false
    const shown = hosts.slice(0, 3).join(", ")
    return requestConfirmation({
      title: t(msg("Include images from other websites?")),
      content: t(
        msg(
          "This document has images from {{hosts}}. To add them to the PDF, Ditto has to load them from there."
        ),
        {
          hosts: hosts.length > 3 ? `${shown} (+${hosts.length - 3})` : shown,
        }
      ),
      confirmLabel: t(msg("Include images")),
      cancelLabel: t(msg("Leave them out")),
    })
  }
}
