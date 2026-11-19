import { untrack } from "solid-js"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import {
  useConversationalOnboarding,
  useSetupSteps,
} from "./conversationalOnboardingState"
import { agentsStepFor } from "./inboxFirstSteps"

/**
 * Records an answer on any suggested team as setup's `agents` step, while the
 * signed-in account is in setup (DITTO-2985). The backend records the step
 * only for the setup chat's own roster, so an agent added from a team Ditto
 * drafted in an ordinary turn left setup waiting on an answer the person had
 * already given, with the sidebar and account menu hidden for good. Recorded
 * like every other step: this browser's mirror keeps it when the write
 * fails, so setup still finishes here.
 */
export function useRecordSetupAgents(): (
  answer: "added" | "dismissed"
) => void {
  const phase = useConversationalOnboarding()
  const steps = useSetupSteps()
  const patch = usePatchOnboardingProfile()
  return (answer) => {
    if (untrack(phase) !== "agreed") return
    const next = agentsStepFor(untrack(steps).agents, answer)
    if (!next) return
    void patch.mutate({ steps: { agents: next } }).catch(() => undefined)
  }
}
