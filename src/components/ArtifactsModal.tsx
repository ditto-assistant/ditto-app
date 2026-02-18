import { BookmarkCheck, Briefcase, Target } from "lucide-solid"
import { type Component } from "solid-js"
import { GoalsContent } from "@/components/GoalsModal"
import { LibraryContent } from "@/components/LibraryModal"
import Modal, { ModalTab } from "@/components/modals/Modal"
import { ModalId } from "@/hooks/useModal"
import { track } from "@/lib/analytics"

const ArtifactsModal: Component = () => {
  const handleTabChange = (tabId: string) => {
    track("artifacts", { action: "navigate", context: tabId })
  }

  const tabs: ModalTab[] = [
    {
      id: "library",
      label: "Library",
      content: <LibraryContent />,
      icon: <BookmarkCheck size={16} />,
    },
    {
      id: "goals",
      label: "Goals",
      content: <GoalsContent />,
      icon: <Target size={16} />,
    },
  ]

  return (
    <Modal
      id={ModalId.artifacts}
      title="Artifacts"
      icon={<Briefcase class="h-5 w-5 text-blue-400" />}
      tabs={tabs}
      defaultTabId="library"
      onTabChange={handleTabChange}
      persistTabKey="artifacts:lastTab"
      initialSize={{ width: 1000, height: 700 }}
    />
  )
}

export default ArtifactsModal
