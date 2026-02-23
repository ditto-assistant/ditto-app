import { Workflow } from "lucide-solid"
import Modal from "@/components/modals/Modal"
import { ModalId } from "@/hooks/useModal"
import ThoughtTrainWorkspace from "./ThoughtTrainWorkspace"

export default function ThoughtTrainModal() {
  return (
    <Modal
      id={ModalId.thoughtTrains}
      title="Thought Train Designer"
      icon={<Workflow class="h-5 w-5 text-emerald-500" />}
      fullScreen={true}
    >
      <ThoughtTrainWorkspace context="modal" />
    </Modal>
  )
}
