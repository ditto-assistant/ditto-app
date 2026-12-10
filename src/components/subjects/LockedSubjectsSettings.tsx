import { createSignal, For, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import { Lock } from "@/components/shell/AppIcons"
import {
  removeSubjectLockPIN,
  setSubjectPrivacyMode,
} from "@/api/subjectPrivacy"
import { useSubjectPrivacy } from "@/hooks/useSubjectPrivacy"
import { SubjectPinDialog } from "@/components/subjects/SubjectPinDialog"
import { SubjectUnlockDialog } from "@/components/subjects/SubjectUnlockDialog"
import { isSubjectPrivacyQuery, subjectsUnlocked } from "@/lib/subjectUnlock"
import { notifyError } from "@/lib/errors"
import { getErrorCode } from "@/types/errors"
import { msg, T, useT } from "@/i18n"

/**
 * Settings → Security: the PIN fallback and the list of hidden and locked
 * memory subjects. Passkeys (managed just above) unlock them too.
 */
export function LockedSubjectsSettings() {
  const t = useT()
  const queryClient = useQueryClient()
  const privacy = useSubjectPrivacy()
  const [pinOpen, setPinOpen] = createSignal(false)
  const [unlockOpen, setUnlockOpen] = createSignal(false)
  const [busyId, setBusyId] = createSignal<string | null>(null)

  const makeVisible = async (subjectId: string, kgId: string) => {
    setBusyId(subjectId)
    const res = await setSubjectPrivacyMode(
      subjectId,
      "visible",
      kgId || undefined
    )
    setBusyId(null)
    if (res.err) {
      if (getErrorCode(res.err) === "subject_unlock_required") {
        setUnlockOpen(true)
        return
      }
      notifyError(res.err, t, {
        operation: t(msg("Couldn't show this subject")),
      })
      return
    }
    void privacy.refresh()
    void queryClient.invalidateQueries({ predicate: isSubjectPrivacyQuery })
  }

  const removePin = async () => {
    const res = await removeSubjectLockPIN()
    if (res.err) {
      if (getErrorCode(res.err) === "subject_unlock_required") {
        setUnlockOpen(true)
        return
      }
      notifyError(res.err, t, { operation: t(msg("Couldn't remove your PIN")) })
      return
    }
    void privacy.refresh()
  }

  return (
    <SettingsGroup
      title={t(msg("Hidden and locked subjects"))}
      description={t(
        msg(
          "Hide memory subjects from your lists, or lock them behind a passkey or PIN. Only the app is affected: Ditto still remembers them."
        )
      )}
    >
      <div data-testid="locked-subjects-settings">
        <SettingsRow
          icon={<Lock size={16} />}
          title={t(msg("Subject PIN"))}
          description={
            privacy.state()?.pinSet
              ? t(msg("Set. Use it when a passkey isn't available."))
              : t(msg("Optional. Passkeys unlock locked subjects without one."))
          }
          action={
            <div class="flex gap-2">
              <ModalButton
                variant="outline"
                size="sm"
                onClick={() => setPinOpen(true)}
              >
                <Show when={privacy.state()?.pinSet} fallback={<T>Set PIN</T>}>
                  <T>Change PIN</T>
                </Show>
              </ModalButton>
              <Show when={privacy.state()?.pinSet}>
                <ModalButton
                  variant="ghost"
                  size="sm"
                  onClick={() => void removePin()}
                >
                  <T>Remove</T>
                </ModalButton>
              </Show>
            </div>
          }
        />

        <Show when={privacy.lockedCount() > 0}>
          <SettingsRow
            title={
              subjectsUnlocked()
                ? t(msg("Locked subjects are open on this device"))
                : t(msg("{{count}} locked subjects"), {
                    count: privacy.lockedCount(),
                  })
            }
            description={t(
              msg("They lock again after 15 minutes or when you leave the app.")
            )}
            action={
              <Show
                when={subjectsUnlocked()}
                fallback={
                  <ModalButton
                    variant="outline"
                    size="sm"
                    onClick={() => setUnlockOpen(true)}
                  >
                    <T>Unlock</T>
                  </ModalButton>
                }
              >
                <ModalButton
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    void privacy.lockNow().then((err) => {
                      if (err)
                        notifyError(err, t, {
                          operation: t(
                            msg(
                              "Locked here, but couldn't lock your other devices"
                            )
                          ),
                        })
                    })
                  }
                >
                  <T>Lock now</T>
                </ModalButton>
              </Show>
            }
          />
        </Show>

        <Show
          when={(privacy.state()?.subjects.length ?? 0) > 0}
          fallback={
            <p class="px-1 py-3 text-sm text-muted-foreground">
              <T>
                No hidden or locked subjects. Open a subject in Memories to hide
                or lock it.
              </T>
            </p>
          }
        >
          <ul class="divide-y" role="list">
            <For each={privacy.state()?.subjects ?? []}>
              {(item) => (
                <li class="flex min-h-12 items-center justify-between gap-3 py-2">
                  <span class="min-w-0">
                    <span class="block truncate text-sm text-foreground">
                      {item.subjectText ||
                        (item.mode === "locked"
                          ? t(msg("Locked subject"))
                          : t(msg("Untitled subject")))}
                    </span>
                    <span class="text-xs text-muted-foreground">
                      {item.mode === "locked"
                        ? t(msg("Locked"))
                        : t(msg("Hidden"))}
                    </span>
                  </span>
                  <ModalButton
                    variant="ghost"
                    size="sm"
                    disabled={busyId() === item.subjectId}
                    onClick={() => void makeVisible(item.subjectId, item.kgId)}
                  >
                    <T>Show</T>
                  </ModalButton>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
      <Show when={pinOpen()}>
        <SubjectPinDialog open={pinOpen()} onOpenChange={setPinOpen} />
      </Show>
      <Show when={unlockOpen()}>
        <SubjectUnlockDialog open={unlockOpen()} onOpenChange={setUnlockOpen} />
      </Show>
    </SettingsGroup>
  )
}
