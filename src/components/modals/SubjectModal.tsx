import { Hash } from "lucide-solid"
import { Show } from "solid-js"
import { ModalId, useModal } from "@/hooks/useModal"
import { subjectViewerData } from "@/hooks/useSubjectViewer"
import Modal from "./Modal"

export default function SubjectModal() {
  const { createCloseHandler } = useModal()
  const closeModal = createCloseHandler(ModalId.subjectViewer)

  return (
    <Modal
      id={ModalId.subjectViewer}
      title="Subject"
      icon={<Hash class="h-5 w-5 text-primary" />}
      initialSize={{ width: 480, height: 360 }}
    >
      <Show
        when={subjectViewerData()}
        fallback={
          <div class="flex h-full flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
            <p class="text-sm">This subject could not be loaded.</p>
            <button
              type="button"
              class="text-xs text-primary hover:underline"
              onClick={closeModal}
            >
              Close
            </button>
          </div>
        }
      >
        {(subject) => (
          <div class="flex h-full flex-col gap-3 overflow-y-auto p-5">
            <div class="flex items-start gap-2">
              <Hash class="mt-0.5 h-4 w-4 shrink-0 text-primary/80" />
              <h2 class="font-serif text-xl font-semibold leading-tight text-foreground">
                {subject().name}
              </h2>
            </div>
            <Show
              when={subject().description}
              fallback={
                <p class="text-sm italic text-muted-foreground">
                  No description for this subject yet.
                </p>
              }
            >
              <p class="whitespace-pre-wrap text-sm leading-relaxed text-foreground/90">
                {subject().description}
              </p>
            </Show>
          </div>
        )}
      </Show>
    </Modal>
  )
}
