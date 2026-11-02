import StudioSidebar from "./StudioSidebar"

/** Desktop and mobile share one hierarchy and the same live conversations. */
export default function MobileAppMenu(props: { onClose: () => void }) {
  const navigate = () => props.onClose()
  return <StudioSidebar mobile onToggle={props.onClose} onNavigate={navigate} />
}
