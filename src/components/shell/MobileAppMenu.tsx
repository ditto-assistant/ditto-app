import StudioSidebar from "./StudioSidebar"

/** Desktop and mobile share one hierarchy and the same live conversations. */
export default function MobileAppMenu(props: {
  returningToAgents?: boolean
  onLeaveCodeList?: () => void
  onClose: () => void
}) {
  const navigate = () => props.onClose()
  return (
    <StudioSidebar
      mobile
      returningToAgents={props.returningToAgents}
      onLeaveCodeList={props.onLeaveCodeList}
      onToggle={props.onClose}
      onNavigate={navigate}
    />
  )
}
