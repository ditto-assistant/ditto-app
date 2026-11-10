import { BrandIcon } from "@/components/shell/Brand"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"

interface SettingsButtonProps {
  onNavigate?: () => void
}

export default function SettingsButton(props: SettingsButtonProps) {
  const surfaces = useSurfaceCoordinator()
  const openSettings = (): void => {
    surfaces.openSettings("general")
    props.onNavigate?.()
  }

  return (
    <button
      type="button"
      class="settings-trigger"
      aria-label="Open Settings"
      title="Settings"
      onClick={openSettings}
    >
      <BrandIcon name="sliders" />
      <span>Settings</span>
    </button>
  )
}
