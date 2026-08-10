import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { getSubjectById } from "@/api/kg"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { ModalId, useModal } from "@/hooks/useModal"
import { msg, useT } from "@/i18n"
import { getErrorMessage } from "@/types/errors"

export interface SubjectViewerData {
  id: string
  name: string
  description?: string | null
}

const [activeSubject, setActiveSubject] =
  createSignal<SubjectViewerData | null>(null)
const [loadingId, setLoadingId] = createSignal<string | null>(null)

export const subjectViewerData = activeSubject

export function useSubjectViewer() {
  const t = useT()
  const modal = useModal()
  const open = modal.createOpenHandler(ModalId.subjectViewer)
  // Resolve the active graph to its concrete kg_id (not the ?graph= alias) so a
  // subject opened from a transferred/company graph reads the owner namespace.
  const activeKgID = useActiveGraphKgID()

  const viewSubject = (subject: SubjectViewerData) => {
    setActiveSubject(subject)
    open()
  }

  const viewSubjectById = async (subjectId: string) => {
    const kg = activeKgID()
    if (kg === undefined) {
      toast.error(t(msg("Wait for the workspace to finish loading.")))
      return
    }
    setLoadingId(subjectId)
    try {
      const result = await getSubjectById({
        subjectId,
        kg,
      })
      if ("err" in result) {
        toast.error(
          t(msg("Failed to load subject: {{error}}"), {
            error: getErrorMessage(result.err),
          })
        )
        return
      }
      const subject = result.ok
      viewSubject({
        id: subject.id,
        name: subject.subjectText,
        description: subject.description,
      })
    } finally {
      setLoadingId(null)
    }
  }

  const isLoading = (subjectId: string) => loadingId() === subjectId

  return { viewSubject, viewSubjectById, isLoading }
}
