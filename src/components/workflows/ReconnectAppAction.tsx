import { type Component } from "solid-js"
import type { ReconnectTarget } from "@/components/recipes/runPresentation"
import { msg, useT } from "@/i18n"
import { LinkAction } from "./WorkflowActions"

/**
 * "Reconnect Gmail": opens that app's connection panel in Apps & services,
 * for a run that stopped because the app refused a call for a missing
 * permission (failureCode app_reconnect_required, DITTO-1968).
 */
export const ReconnectAppAction: Component<{
  target: ReconnectTarget
  primary?: boolean
  class?: string
}> = (props) => {
  const t = useT()
  return (
    <LinkAction
      href={props.target.href}
      primary={props.primary}
      class={props.class}
      data-reconnect-app
    >
      {props.target.app
        ? t(msg("Reconnect {{appName}}"), { appName: props.target.app })
        : t(msg("Reconnect"))}
    </LinkAction>
  )
}
