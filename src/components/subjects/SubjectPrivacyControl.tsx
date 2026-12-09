import { createSignal, For, Show } from "solid-js"
import { useQueryClient } from "@tanstack/solid-query"
import {
  setSubjectPrivacyMode,
  type SubjectPrivacyMode,
} from "@/api/subjectPrivacy"
import { useSubjectPrivacy } from "@/hooks/useSubjectPrivacy"
import { SubjectPinDialog } from "@/components/subjects/SubjectPinDialog"
import { SubjectUnlockDialog } from "@/components/subjects/SubjectUnlockDialog"
import { isSubjectPrivacyQuery } from "@/lib/subjectUnlock"
import { notifyError } from "@/lib/errors"
import { toast } from "@/lib/toast"
import { getErrorCode } from "@/types/errors"
import { cn } from "@/lib/utils"
import { msg, useT } from "@/i18n"

/**
 * Visible / Hidden / Locked for one subject. Hidden takes it out of the
 * subject list and search; Locked also needs a passkey or PIN to open.
 */
export function SubjectPrivacyControl(props: {
  subjectId: string
  kgId?: string
  mode: SubjectPrivacyMode
  onChanged?: (mode: SubjectPrivacyMode) => void
  /** Called once the privacy state has been refetched after a change. */
  /** Called with the subject whose refresh succeeded. */
  onRefreshed?: (subjectId: string) => void
}) {
  const t = useT()
  const queryClient = useQueryClient()
  const privacy = useSubjectPrivacy()
  const [busy, setBusy] = createSignal(false)
  const [pinOpen, setPinOpen] = createSignal(false)
  const [unlockOpen, setUnlockOpen] = createSignal(false)
  const [pending, setPending] = createSignal<SubjectPrivacyMode | null>(null)

  const options: {
    mode: SubjectPrivacyMode
    label: () => string
    hint: () => string
  }[] = [
    {
      mode: "visible",
      label: () => t(msg("Visible")),
      hint: () => t(msg("Shown everywhere in your memories")),
    },
    {
      mode: "hidden",
      label: () => t(msg("Hidden")),
      hint: () => t(msg("Left out of lists and search; links still open")),
    },
    {
      mode: "locked",
      label: () => t(msg("Locked")),
      hint: () => t(msg("Hidden until you unlock with a passkey or PIN")),
    },
  ]

  const apply = async (mode: SubjectPrivacyMode) => {
    if (mode === props.mode || busy()) return
    if (mode === "locked" && !privacy.hasUnlockMethod()) {
      setPending(mode)
      setPinOpen(true)
      return
    }
    setBusy(true)
    const res = await setSubjectPrivacyMode(props.subjectId, mode, props.kgId)
    setBusy(false)
    if (res.err) {
      const code = getErrorCode(res.err)
      if (code === "subject_lock_method_required") {
        setPending(mode)
        setPinOpen(true)
        return
      }
      if (code === "subject_unlock_required") {
        setPending(mode)
        setUnlockOpen(true)
        return
      }
      notifyError(res.err, t, {
        operation: t(msg("Couldn't change this subject's privacy")),
      })
      return
    }
    setPending(null)
    props.onChanged?.(mode)
    const refreshedId = props.subjectId
    void privacy.refresh().then(() => {
      if (!privacy.query.isError) props.onRefreshed?.(refreshedId)
    })
    void queryClient.invalidateQueries({ predicate: isSubjectPrivacyQuery })
    toast.success(
      mode === "locked"
        ? t(msg("Subject locked"))
        : mode === "hidden"
          ? t(msg("Subject hidden"))
          : t(msg("Subject visible"))
    )
  }

  const retryPending = async () => {
    const next = pending()
    if (!next) return
    await privacy.refresh()
    void apply(next)
  }

  return (
    <>
      <div
        role="radiogroup"
        aria-label={t(msg("Subject privacy"))}
        class="inline-flex rounded-lg border bg-muted/30 p-0.5"
        data-testid="subject-privacy-control"
      >
        <For each={options}>
          {(option) => (
            <button
              type="button"
              role="radio"
              aria-checked={props.mode === option.mode ? "true" : "false"}
              title={option.hint()}
              disabled={busy()}
              onClick={() => void apply(option.mode)}
              data-mode={option.mode}
              class={cn(
                "min-h-9 rounded-md px-3 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50",
                props.mode === option.mode
                  ? "bg-background text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              {option.label()}
            </button>
          )}
        </For>
      </div>
      <Show when={pinOpen()}>
        <SubjectPinDialog
          open={pinOpen()}
          onOpenChange={setPinOpen}
          onSaved={() => void retryPending()}
        />
      </Show>
      <Show when={unlockOpen()}>
        <SubjectUnlockDialog
          open={unlockOpen()}
          onOpenChange={setUnlockOpen}
          onUnlocked={() => void retryPending()}
        />
      </Show>
    </>
  )
}
