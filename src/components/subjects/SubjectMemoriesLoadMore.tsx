import { onCleanup } from "solid-js"
import { InfiniteListSentinel } from "@/components/ui/InfiniteListSentinel"
import type { SubjectMemories } from "@/hooks/useSubjectMemories"
import { msg, useT } from "@/i18n"
import { holdFocusWhileDropped } from "@/lib/restoreFocusIfDropped"

/** The end of a subject's memory list: loads the next page on scroll or press. */
export function SubjectMemoriesLoadMore(props: {
  subject: SubjectMemories
  /** The list the pages are added to, for keeping keyboard focus. */
  list: () => HTMLElement | undefined
}) {
  const t = useT()
  let cancelHold: (() => void) | undefined
  let disposed = false
  onCleanup(() => {
    disposed = true
    cancelHold?.()
  })

  const fetchNext = async (): Promise<void> => {
    const firstNew = props.subject.memories().length
    const pressed = document.activeElement?.closest("[data-infinite-sentinel]")
    await props.subject.query.fetchNextPage()
    if (!pressed || disposed) return
    // The button goes away with the last page, so carry on at its first row.
    cancelHold?.()
    cancelHold = holdFocusWhileDropped(
      () => props.list()?.children[firstNew]?.querySelector("button"),
      { preventScroll: true }
    )
  }

  return (
    <InfiniteListSentinel
      hasMore={() => props.subject.query.hasNextPage}
      isFetching={() => props.subject.query.isFetchingNextPage}
      isError={() => props.subject.query.isFetchNextPageError}
      fetchNext={() => void fetchNext()}
      label="subject-memories"
      loadLabel={t(msg("Load more"))}
      loadAriaLabel={t(msg("Load more memories"))}
      loadingLabel={t(msg("Loading memories…"))}
      retryAriaLabel={t(msg("Retry loading memories"))}
    />
  )
}
