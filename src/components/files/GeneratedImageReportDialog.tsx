import FeedbackFlagDialog from "@/components/chat-message/FeedbackFlagDialog"
import {
  type ReportableImage,
  useGeneratedImageReport,
} from "@/hooks/useGeneratedImageReport"
import { msg, useT } from "@/i18n"

/** Report form for one generated image. Mount it to open it. */
export default function GeneratedImageReportDialog(props: {
  image: ReportableImage
  onClose: () => void
  returnFocus?: () => HTMLElement | undefined
}) {
  const t = useT()
  const report = useGeneratedImageReport()
  return (
    <FeedbackFlagDialog
      open
      title={t(msg("Report image"))}
      onSubmit={async (reason, details) => {
        const sent = await report(props.image, reason, details)
        if (sent) props.onClose()
        return sent
      }}
      onClose={props.onClose}
      returnFocus={props.returnFocus}
    />
  )
}
