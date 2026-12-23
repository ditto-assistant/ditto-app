import { untrack } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { msg, useT } from "@/i18n"
import {
  useConversationalOnboarding,
  useSetupSteps,
} from "./conversationalOnboardingState"
import { agentsStepFor } from "./inboxFirstSteps"
import { reportSetupWrite } from "./reportSetupWrite"

/**
 * Records an answer on any suggested team as setup's `agents` step, while the
 * signed-in account is in setup (DITTO-2985). The backend records the step
 * only for the setup chat's own roster, so an agent added from a team Ditto
 * drafted in an ordinary turn left setup waiting on an answer the person had
 * already given, with the sidebar and account menu hidden for good. Recorded
 * like every other setup answer: this browser's mirror keeps it when the
 * write fails, so setup still finishes here, and the failure says so with a
 * retry, so other devices and reminders get the answer too.
 */
export function useRecordSetupAgents(): (
  answer: "added" | "dismissed",
  /** The account that gave the answer, read before it was sent. */
  uid: string | undefined
) => void {
  const t = useT()
  const { user } = useAuth()
  const phase = useConversationalOnboarding()
  const steps = useSetupSteps()
  const patch = usePatchOnboardingProfile()
  return (answer, uid) => {
    // An account switch while the roster call was in flight: the answer is
    // not the account now signed in, so it records nothing for it.
    if (!uid || untrack(user)?.uid !== uid) return
    if (untrack(phase) !== "agreed") return
    const next = agentsStepFor(untrack(steps).agents, answer)
    if (!next) return
    const body = { steps: { agents: next } }
    reportSetupWrite(
      patch.mutate(body),
      body,
      t,
      {
        operation: t(msg("Couldn't save your answer")),
        where: "Agent team › Setup answer",
      },
      { uid, current: () => user()?.uid }
    )
  }
}
