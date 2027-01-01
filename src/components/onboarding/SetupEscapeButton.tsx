import { Show } from "solid-js"
import { useAuth } from "@/hooks/useAuth"
import { mainSurface } from "@/hooks/useHomeScreen"
import { usePatchOnboardingProfile } from "@/hooks/useOnboardingProfile"
import { useSurfaceCoordinator } from "@/hooks/useSurfaceCoordinator"
import { msg, useT } from "@/i18n"
import { leaveSetupHere, useSetupEscape } from "./conversationalOnboardingState"
import { reportSetupWrite } from "./reportSetupWrite"

/**
 * Skip setup, in the shell's header (DITTO-2985). While chat setup holds back
 * the sidebar and the account menu, this is the one way out that is always on
 * screen: the setup chat's own Skip setup is gone once Main has messages, and
 * a step the app failed to record (an agent added from a team Ditto drafted
 * in an ordinary turn, a write that never landed) used to leave a new account
 * with no navigation at all.
 *
 * It ends setup the way the setup chat's Skip setup does (a dismissal), and
 * the chrome appears at once whatever happens to that write: this browser's
 * mirror keeps the dismissal when it fails, and a failure says so with a
 * retry.
 */
export function SetupEscapeButton() {
  const shown = useSetupEscape()
  // Mounted only while it is offered: everyone else's header carries no
  // setup write at all.
  return (
    <Show when={shown() && mainSurface() !== "settings"}>
      <SkipSetupButton />
    </Show>
  )
}

function SkipSetupButton() {
  const t = useT()
  const { user } = useAuth()
  const patch = usePatchOnboardingProfile()
  const surfaces = useSurfaceCoordinator()

  const skip = () => {
    const uid = user()?.uid
    if (!uid) return
    leaveSetupHere(uid)
    const body = { dismissed: true }
    reportSetupWrite(
      patch.mutate(body),
      body,
      t,
      {
        operation: t(msg("Couldn't skip setup")),
        where: "Header › Skip setup",
      },
      { uid, current: () => user()?.uid }
    )
    // A phone otherwise falls back to the agents list, with no chat in sight.
    surfaces.openMainAgent()
  }

  return (
    <button
      type="button"
      class="header-skip-setup"
      data-testid="header-skip-setup"
      onClick={skip}
    >
      {t(msg("Skip setup"))}
    </button>
  )
}
