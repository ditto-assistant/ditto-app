import { createSignal } from "solid-js"
import { toast } from "sonner-solid"
import { getSubjectById } from "@/api/kg"
import { activeGraphAlias } from "@/hooks/activeGraphParam"
import { ModalId, useModal } from "@/hooks/useModal"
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
  const modal = useModal()
  const open = modal.createOpenHandler(ModalId.subjectViewer)

  const viewSubject = (subject: SubjectViewerData) => {
    setActiveSubject(subject)
    open()
  }

  const viewSubjectById = async (subjectId: string) => {
    setLoadingId(subjectId)
    try {
      const result = await getSubjectById({
        subjectId,
        kg: activeGraphAlias(),
      })
      if ("err" in result) {
        toast.error(`Failed to load subject: ${getErrorMessage(result.err)}`)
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
