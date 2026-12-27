import { type Component } from "solid-js"
import { T } from "@/i18n"
import { LinkAction } from "./WorkflowActions"

/**
 * "Add credits": opens Plans & usage, for a run that stopped because the
 * account can't pay for it (DITTO-4457).
 */
export const AddCreditsAction: Component<{ primary?: boolean }> = (props) => (
  <LinkAction href="/settings/usage" primary={props.primary} data-add-credits>
    <T>Add credits</T>
  </LinkAction>
)
