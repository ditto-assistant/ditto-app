import { Show } from "solid-js"
import { msg, useAppLocale } from "@/i18n"
import { awayDigestAsOf } from "@/lib/awayDigestTime"

/**
 * "While you were away · as of Nov 22, 9:05 AM". A digest describes the moment
 * it was written: its counts are never updated, so every surface that shows one
 * says when that was (DITTO-3076).
 */
export function AwayDigestLabel(props: {
  at: string | number | Date | null | undefined
}) {
  const { t, locale } = useAppLocale()
  const when = () => awayDigestAsOf(props.at, locale())
  return (
    <Show when={when()} fallback={t(msg("While you were away"))}>
      {(time) => (
        <span data-away-digest-as-of>
          {t(msg("While you were away · as of {{time}}"), { time: time() })}
        </span>
      )}
    </Show>
  )
}
