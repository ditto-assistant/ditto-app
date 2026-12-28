import { createSignal, createUniqueId } from "solid-js"
import { clearSearchHistory } from "@/api/searchHistory"
import { Button } from "@/components/ui/button"
import { toast } from "@/lib/toast"
import { useConfirmationDialog } from "@/hooks/useConfirmationDialog"
import { msg, T, useT } from "@/i18n"
import { notifyError } from "@/lib/errors"

/** Settings for the person's own memory: delete the saved text of searches. */
export default function ClearSearchHistory(props: { uid: string }) {
  const t = useT()
  const headingID = createUniqueId()
  const { showConfirmationDialog } = useConfirmationDialog()
  const [clearing, setClearing] = createSignal(false)

  const clear = async () => {
    setClearing(true)
    try {
      const result = await clearSearchHistory(props.uid)
      if (result.err) throw result.err
      toast.success(t(msg("Search history cleared")))
    } catch (error) {
      notifyError(error, t, {
        operation: t(msg("Couldn't clear your search history")),
        where: "Settings › Spaces › Search history",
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
          Ditto keeps the text of searches in your memory for up to 30 days to
          improve search. Searches in shared Spaces are not included here; they
          are deleted after 30 days.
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
                "This deletes the saved text of searches in your own memory. Your memories stay, and searching them works as before. You can't undo this."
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
