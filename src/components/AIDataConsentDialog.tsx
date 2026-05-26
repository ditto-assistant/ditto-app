import { Bot, FileText, Mic, ShieldCheck } from "lucide-solid"
import { For, Show } from "solid-js"
import {
  AI_DATA_CONSENT_PRIVACY_POLICY_URL,
  AIDataConsentSurface,
} from "@/api/aiDataConsent"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

const DATA_CATEGORIES = [
  "messages and prompts",
  "photos, files, and audio you attach",
  "voice transcripts and live voice audio",
  "memory context and connected-app results used in a request",
]

const PROVIDERS =
  "OpenAI, Anthropic, Google/Gemini, xAI, Mistral, Cerebras, OpenRouter, and providers routed through OpenRouter"

interface AIDataConsentDialogProps {
  open: boolean
  surface: AIDataConsentSurface
  isAccepting: boolean
  error: string | null
  onAccept: () => void
  onCancel: () => void
}

export default function AIDataConsentDialog(props: AIDataConsentDialogProps) {
  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => {
        if (!open && !props.isAccepting) props.onCancel()
      }}
    >
      <DialogContent class="sm:max-w-[560px]">
        <DialogHeader>
          <div class="mb-1 flex h-10 w-10 items-center justify-center rounded-lg border bg-muted/50">
            <ShieldCheck class="h-5 w-5 text-primary" />
          </div>
          <DialogTitle>Allow AI processing</DialogTitle>
          <DialogDescription>
            Ditto works by sending selected data to AI services when you ask it
            to respond, transcribe, speak, or use live voice.
          </DialogDescription>
        </DialogHeader>

        <div class="space-y-4 text-sm">
          <div class="rounded-lg border bg-muted/25 p-3">
            <div class="mb-2 flex items-center gap-2 font-medium">
              <FileText class="h-4 w-4 text-muted-foreground" />
              What may be sent
            </div>
            <ul class="list-disc space-y-1.5 pl-5 text-muted-foreground">
              <For each={DATA_CATEGORIES}>
                {(item) => <li class="leading-5">{item}</li>}
              </For>
            </ul>
          </div>

          <div class="rounded-lg border bg-muted/25 p-3">
            <div class="mb-2 flex items-center gap-2 font-medium">
              <Bot class="h-4 w-4 text-muted-foreground" />
              Who receives it
            </div>
            <p class="leading-5 text-muted-foreground">
              Ditto and the third-party AI providers needed for the feature or
              model you choose. Providers may include {PROVIDERS}.
            </p>
          </div>

          <div class="flex gap-2 rounded-lg border bg-muted/25 p-3">
            <Mic class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <p class="leading-5 text-muted-foreground">
              Your current model's separate data-retention notice still applies.
              This permission only covers sending data so Ditto can function.
            </p>
          </div>

          <p class="text-xs leading-5 text-muted-foreground">
            See the{" "}
            <a
              class="font-medium text-link hover:text-link/90"
              href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              Privacy Policy
            </a>{" "}
            for more detail.
          </p>

          <Show when={props.error}>
            {(error) => (
              <p class="rounded-md border border-destructive/30 bg-destructive/10 p-2 text-sm text-destructive">
                {error()}
              </p>
            )}
          </Show>
        </div>

        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={props.onCancel}
            disabled={props.isAccepting}
          >
            Not Now
          </Button>
          <Button
            type="button"
            onClick={props.onAccept}
            disabled={props.isAccepting}
          >
            {props.isAccepting ? "Saving..." : "Allow AI Processing"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
