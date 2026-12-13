import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { T } from "@/i18n"
import { BrandIcon } from "./Brand"

export default function BackToAgents(props: {
  onBack?: () => void
  onNavigate?: () => void
}) {
  const surfaces = useSurfaceCoordinator()
  return (
    <button
      class="bot-threads__back"
      type="button"
      onClick={() => {
        if (props.onBack) return props.onBack()
        surfaces.openPrimary("chats")
        props.onNavigate?.()
      }}
    >
      <BrandIcon name="back" size={16} />
      <span>
        <T>Back to agents</T>
      </span>
    </button>
  )
}
