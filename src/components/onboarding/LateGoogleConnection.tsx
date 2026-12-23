import { useComposioConnectionCompletion } from "@/hooks/useComposioConnectionCompletion"
import { useGoogleSetupConnection } from "./useGoogleSetupConnection"

/**
 * Takes a Google connection as setup's answer while the setup chat, whose
 * picker normally does, is not on screen. Renders nothing.
 */
export default function LateGoogleConnection(props: {
  onConnected: () => void
}) {
  // The setup chat was also what verified a sign-in still under way.
  useComposioConnectionCompletion()
  useGoogleSetupConnection(() => props.onConnected())
  return null
}
