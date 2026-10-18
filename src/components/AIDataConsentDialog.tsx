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
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/utils"

const DATA_CATEGORIES = [
  msg("messages and prompts"),
  msg("photos, files, and audio you attach"),
  msg("voice transcripts and live voice audio"),
  msg("memory context and connected-app results used in a request"),
]

const PROVIDERS =
  "OpenAI, Anthropic, Google/Gemini, xAI, Mistral, Cerebras, OpenRouter, and providers routed through OpenRouter"

interface AIDataConsentDetailsProps {
  error?: string | null
  class?: string
}

export function AIDataConsentDetails(props: AIDataConsentDetailsProps) {
  const t = useT()
  return (
    <div class={cn("space-y-3 text-sm", props.class)}>
      <div class="rounded-lg border bg-muted/25 p-3">
        <div class="mb-2 flex items-center gap-2 font-medium">
          <FileText class="h-4 w-4 text-muted-foreground" />
          <T>What may be sent</T>
        </div>
        <ul class="list-disc space-y-1.5 pl-5 text-muted-foreground">
          <For each={DATA_CATEGORIES}>
            {(item) => <li class="leading-5">{t(item)}</li>}
          </For>
        </ul>
      </div>

      <div class="rounded-lg border bg-muted/25 p-3">
        <div class="mb-2 flex items-center gap-2 font-medium">
          <Bot class="h-4 w-4 text-muted-foreground" />
          <T>Who receives it</T>
        </div>
        <p class="leading-5 text-muted-foreground">
          <T>
            Ditto and the third-party AI providers needed for the feature or
            model you choose. Providers may include <Var>{PROVIDERS}</Var>.
          </T>
        </p>
      </div>

      <div class="flex gap-2 rounded-lg border bg-muted/25 p-3">
        <Mic class="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
        <p class="leading-5 text-muted-foreground">
          <T>
            Your current model's separate data-retention notice still applies.
            This permission only covers sending data so Ditto can function.
          </T>
        </p>
      </div>

      <p class="text-xs leading-5 text-muted-foreground">
        <T>See the</T>{" "}
        <a
          class="font-medium text-primary underline-offset-4 transition-colors [-webkit-tap-highlight-color:transparent] hover:text-primary/90 focus:outline-none focus-visible:underline focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0"
          href={AI_DATA_CONSENT_PRIVACY_POLICY_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <T>Privacy Policy</T>
        </a>{" "}
        <T>for more detail.</T>
      </p>

      <Show when={props.error}>
        {(error) => (
          <p
            role="alert"
            class="v2-feedback-callout rounded-md border border-border bg-muted/25 p-2 text-sm text-foreground"
          >
            {error()}
          </p>
        )}
      </Show>
    </div>
  )
}

interface AIDataConsentDialogProps {
  open: boolean
  surface: AIDataConsentSurface
  isAccepting: boolean
  error: string | null
  acceptLabel?: string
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
      <DialogContent
        class="flex max-h-[calc(100dvh-1.5rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[560px]"
        style={{
          "max-height":
            "calc(100dvh - env(safe-area-inset-top, 0px) - env(safe-area-inset-bottom, 0px) - 1.5rem)",
        }}
      >
        <DialogHeader class="shrink-0 px-5 pb-3 pt-5 text-left sm:px-6 sm:pt-6">
          <div class="mb-2 flex h-10 w-10 items-center justify-center rounded-lg border bg-muted/50">
            <ShieldCheck class="h-5 w-5 text-primary" />
          </div>
          <DialogTitle>
            <T>Allow AI processing</T>
          </DialogTitle>
          <DialogDescription class="text-sm leading-6">
            <T>
              Ditto works by sending selected data to AI services when you ask
              it to respond, transcribe, speak, or use live voice.
            </T>
          </DialogDescription>
        </DialogHeader>

        <div
          class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-5 pb-4 sm:px-6"
          style={{ "-webkit-overflow-scrolling": "touch" }}
        >
          <AIDataConsentDetails error={props.error} />
        </div>

        <DialogFooter
          class={cn(
            "shrink-0 border-t bg-background px-5 pb-4 pt-3 sm:px-6",
            "sm:flex-row sm:justify-end"
          )}
          style={{
            "padding-bottom": "calc(1rem + env(safe-area-inset-bottom, 0px))",
          }}
        >
          <Button
            type="button"
            variant="outline"
            onClick={props.onCancel}
            disabled={props.isAccepting}
            class="w-full sm:w-auto"
          >
            <T>Not Now</T>
          </Button>
          <Button
            type="button"
            onClick={props.onAccept}
            disabled={props.isAccepting}
            class="w-full sm:w-auto"
          >
            {props.isAccepting ? (
              <T>Saving...</T>
            ) : (
              (props.acceptLabel ?? <T>Allow AI Processing</T>)
            )}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
