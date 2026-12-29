import { createSignal, Show } from "solid-js"
import { cancelAccountDeletion } from "@/api/accountDeletion"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  refreshWaitingDeletion,
  useWaitingDeletion,
} from "@/hooks/useWaitingDeletion"
import { msg, T, useAppLocale, useT } from "@/i18n"
import { notifyError } from "@/lib/errors/notifyError"
import { toast } from "@/lib/toast"
import type { JSX } from "@solidjs/web"

/**
 * A deletion that waits, because the person handed over a Space or an agent:
 * by when it is done, and the way to take it back. Otherwise the children.
 */
export function WaitingDeletion(props: { children?: JSX.Element }) {
  const t = useT()
  const { locale } = useAppLocale()
  const waiting = useWaitingDeletion()
  const [busy, setBusy] = createSignal(false)

  const takeBack = async (id: string) => {
    setBusy(true)
    const result = await cancelAccountDeletion(id)
    if (result.err) {
      notifyError(result.err, t, {
        operation: t(msg("Couldn't take the deletion back")),
        where: "Settings › Account › Keep my account",
      })
    } else {
      toast.success(t(msg("Your account stays. Nothing was deleted.")))
    }
    // Also after a refusal: it can have started in the meantime.
    await refreshWaitingDeletion()
    setBusy(false)
  }

  return (
    <Show when={waiting()} fallback={props.children}>
      {(request) => (
        <SettingsGroup title={<T>Your account will be deleted</T>}>
          <SettingsRow
            title={t(msg("By {{date}} at the latest"), {
              date: request().until.toLocaleDateString(locale(), {
                dateStyle: "long",
              }),
            })}
            description={
              <T>
                You handed a Space or an agent to another person, and its files
                have to reach them first. Until the deletion starts, nothing
                about your account changes, and a paid plan keeps running.
              </T>
            }
            action={
              <ModalButton
                variant="outline"
                disabled={busy()}
                onClick={() => void takeBack(request().id)}
              >
                <T>Keep my account</T>
              </ModalButton>
            }
          />
        </SettingsGroup>
      )}
    </Show>
  )
}
