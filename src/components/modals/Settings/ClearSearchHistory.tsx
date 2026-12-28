import { createSignal, createUniqueId, untrack } from "solid-js"
import { clearSearchHistory } from "@/api/searchHistory"
import { Button } from "@/components/ui/button"
import { toast } from "@/lib/toast"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"
import { getErrorCode, getErrorStatus } from "@/types/errors"

/** Settings for the Personal Space: delete the saved text of its searches. */
export default function ClearSearchHistory(props: { uid: string }) {
  const t = useT()
  const headingID = createUniqueId()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [clearing, setClearing] = createSignal(false)

  const refuse = (description: string) =>
    toast.error(t(msg("Couldn't clear your search history")), { description })

  const clear = async () => {
    // "Try again" in an older notification can start it a second time.
    if (untrack(clearing)) return
    setClearing(true)
    try {
      const result = await clearSearchHistory(props.uid)
      if (result.err) throw result.err
      toast.success(t(msg("Search history cleared")))
    } catch (error) {
      // A server from before this endpoint answers 404 without a code. The
      // usual 404 text ("moved or deleted") would read as if it had worked.
      if (getErrorStatus(error) === 404 && !getErrorCode(error)) {
        refuse(
          t(
            msg(
              "Ditto's server doesn't support this yet. Nothing was deleted. Try again later."
            )
          )
        )
        return
      }
      if (getErrorCode(error) === "search_history_org_memory") {
        refuse(
          t(
            msg(
              "This memory belongs to your organization, so its search history can't be cleared here. Nothing was deleted."
            )
          )
        )
        return
      }
      notifyError(error, t, {
        operation: t(msg("Couldn't clear your search history")),
        where: "Settings › Spaces › Search history",
        onRetry: () => void clear(),
      })
    } finally {
      setClearing(false)
    }
  }

  return (
    <section aria-labelledby={headingID} class="space-y-2">
      <h3 id={headingID} class="text-sm font-semibold">
        <T>Search history</T>
      </h3>
      <p class="text-sm text-muted-foreground">
        <T>
          Ditto keeps the text of searches in your Personal Space for up to 30
          days to improve search. Searches in your other Spaces are not included
          here; they are deleted after 30 days.
        </T>
      </p>
      <Button
        variant="outline"
        disabled={clearing()}
        onClick={() =>
          showConfirmationDialog({
            title: t(msg("Clear your search history?")),
            content: t(
              msg(
                "This deletes the saved text of searches in your Personal Space. Searches in other Spaces are not cleared. Your memories stay, and searching them works as before. You can't undo this."
              )
            ),
            confirmLabel: t(msg("Clear search history")),
            cancelLabel: t(msg("Cancel")),
            variant: "destructive",
            onConfirm: clear,
          })
        }
      >
        <T>Clear search history</T>
      </Button>
    </section>
  )
}
