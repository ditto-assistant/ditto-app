import { useV2ShellNavigation } from "./V2ShellNavigationContext"
import V2StudioSidebar from "./V2StudioSidebar"

/** Desktop and mobile share one hierarchy and the same live conversations. */
export default function V2MobileAppMenu(props: { onClose: () => void }) {
  const navigation = useV2ShellNavigation()
  const navigate = () => {
    navigation.closeContactSurface?.()
    props.onClose()
  }
  return (
    <V2StudioSidebar mobile onToggle={props.onClose} onNavigate={navigate} />
  )
}
