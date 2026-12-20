import { createSignal, onCleanup } from "solid-js"
import { Download } from "lucide-solid"
import { exportTodoAudit } from "@/api/todos"
import { Button } from "@/components/ui/button"
import { useAuth } from "@/hooks/useAuth"
import { msg, T, useT } from "@/i18n"
import { downloadBlob } from "@/lib/artifactDownloads"
import { notifyError } from "@/lib/errors"

export function TodoAudit(props: { graph: string }) {
  const { user } = useAuth()
  const t = useT()
  const [pending, setPending] = createSignal(false)
  let controller: AbortController | undefined
  onCleanup(() => controller?.abort())
  const save = async () => {
    const uid = user()?.uid
    if (!uid || pending()) return
    const request = new AbortController()
    controller = request
    setPending(true)
    try {
      const file = await exportTodoAudit(props.graph, uid, request.signal)
      if (!request.signal.aborted && user()?.uid === uid)
        downloadBlob(
          file,
          `todo-audit-${new Date().toISOString().slice(0, 10)}.json`
        )
    } catch (error) {
      if (!request.signal.aborted)
        notifyError(error, t, {
          operation: t(msg("Couldn't export the board audit log")),
        })
    } finally {
      if (!request.signal.aborted) setPending(false)
    }
  }
  return (
    <Button
      variant="outline"
      size="sm"
      class="ml-auto"
      disabled={pending()}
      onClick={() => void save()}
    >
      <Download class="size-4" aria-hidden="true" />
      <T>Export audit log</T>
    </Button>
  )
}
