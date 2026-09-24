import V2StudioSidebar from "./V2StudioSidebar"

/** Desktop and mobile share one hierarchy and the same live conversations. */
export default function V2MobileAppMenu(props: { onClose: () => void }) {
  return (
    <V2StudioSidebar
      mobile
      onToggle={props.onClose}
      onNavigate={props.onClose}
    />
  )
}
