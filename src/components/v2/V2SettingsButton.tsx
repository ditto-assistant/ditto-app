import { V2Icon } from "@/components/v2/V2Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

interface V2SettingsButtonProps {
  onNavigate?: () => void
}

export default function V2SettingsButton(props: V2SettingsButtonProps) {
  const surfaces = useSurfaceCoordinator()
  const openSettings = (): void => {
    surfaces.openSettings("general")
    props.onNavigate?.()
  }

  return (
    <button
      type="button"
      class="v2-settings-trigger"
      aria-label="Open Settings"
      title="Settings"
      onClick={openSettings}
    >
      <V2Icon name="sliders" />
      <span>Settings</span>
    </button>
  )
}
