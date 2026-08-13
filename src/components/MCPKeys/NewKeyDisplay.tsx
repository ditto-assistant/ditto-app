import { Check, ClipboardCopy, X } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { toast } from "sonner-solid"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"

const NewKeyDisplay: Component<{
  apiKey: string
  onDismiss: () => void
}> = (props) => {
  const t = useT()
  const [copied, setCopied] = createSignal(false)

  const handleCopy = async () => {
    if (await copyTextToClipboard(props.apiKey)) {
      track("mcp_keys", { action: "copy" })
      setCopied(true)
      toast.success(t(msg("API key copied to clipboard")))
      setTimeout(() => setCopied(false), 2000)
    } else {
      toast.error(t(msg("Failed to copy to clipboard")))
    }
  }

  return (
    <div class="bg-primary/5 border border-primary/20 rounded-lg p-4 space-y-3">
      <div class="flex items-center justify-between">
        <span class="text-sm font-medium text-primary">
          <T>New API Key Created</T>
        </span>
        <Button
          variant="ghost"
          size="sm"
          class="h-6 w-6 p-0"
          onClick={props.onDismiss}
          aria-label={t(msg("Dismiss"))}
        >
          <X class="h-4 w-4" />
        </Button>
      </div>
      <p class="text-xs text-muted-foreground">
        <T>Copy this key now. You won't be able to see it again.</T>
      </p>
      <div class="flex items-center gap-2">
        <code class="flex-1 bg-muted px-3 py-2 rounded text-xs font-mono break-all select-all">
          {props.apiKey}
        </code>
        <Button
          variant="outline"
          size="sm"
          onClick={handleCopy}
          aria-label={t(msg("Copy API key"))}
        >
          <Show when={copied()} fallback={<ClipboardCopy class="h-4 w-4" />}>
            <Check class="h-4 w-4 text-green-500" />
          </Show>
        </Button>
      </div>
    </div>
  )
}

export default NewKeyDisplay
