import { BookmarkCheck, Briefcase, Target } from "lucide-solid"
import { type Component, type JSX } from "solid-js"
import Modal from "@/components/modals/Modal"
import { ModalId, useModal } from "@/hooks/useModal"
import { track } from "@/lib/analytics"
import { HapticPattern, triggerHaptic } from "@/lib/haptics"
import { cn } from "@/lib/utils"

const ArtifactsModal: Component = () => {
  const modal = useModal()

  const openLibrary = () => {
    triggerHaptic(HapticPattern.Light)
    track("artifacts", { action: "open", target: "library" })
    modal.createOpenHandler(ModalId.library)()
  }

  const openGoals = () => {
    triggerHaptic(HapticPattern.Light)
    track("artifacts", { action: "open", target: "goals" })
    modal.createOpenHandler(ModalId.goals)()
  }

  return (
    <Modal
      id={ModalId.artifacts}
      title="Artifacts"
      icon={<Briefcase class="h-5 w-5 text-blue-400" />}
      notResizable
      fixedCentered
      initialSize={{ width: 380, height: 300 }}
    >
      <div class="flex flex-col gap-3 p-4">
        <ArtifactCard
          icon={<BookmarkCheck class="h-6 w-6 text-amber-400" />}
          title="Library"
          description="Saved conversations and bookmarks"
          onClick={openLibrary}
          accentClass="hover:border-amber-500/50 hover:bg-amber-500/5"
        />
        <ArtifactCard
          icon={<Target class="h-6 w-6 text-emerald-400" />}
          title="Goals"
          description="Track your active goals"
          onClick={openGoals}
          accentClass="hover:border-emerald-500/50 hover:bg-emerald-500/5"
        />
      </div>
    </Modal>
  )
}

interface ArtifactCardProps {
  icon: JSX.Element
  title: string
  description: string
  onClick: () => void
  accentClass?: string
}

const ArtifactCard: Component<ArtifactCardProps> = (props) => {
  return (
    <button
      onClick={props.onClick}
      class={cn(
        "flex items-center gap-4 w-full p-4 rounded-xl",
        "border border-border/50 bg-card/50",
        "transition-all duration-200 cursor-pointer",
        "text-left",
        props.accentClass
      )}
    >
      <div class="flex-shrink-0 flex items-center justify-center w-10 h-10 rounded-lg bg-muted/50">
        {props.icon}
      </div>
      <div class="flex flex-col gap-0.5 min-w-0">
        <span class="text-sm font-semibold text-foreground">{props.title}</span>
        <span class="text-xs text-muted-foreground">{props.description}</span>
      </div>
    </button>
  )
}

export default ArtifactsModal
