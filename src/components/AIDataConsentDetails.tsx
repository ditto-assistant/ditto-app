import { Bot, FileText, Mic } from "lucide-solid"
import { For, Show } from "solid-js"
import { AI_DATA_CONSENT_PRIVACY_POLICY_URL } from "@/api/aiDataConsentPolicy"
import { msg, T, useT, Var } from "@/i18n"
import { cn } from "@/lib/cn"

// What AI processing sends and to whom. Kept free of the app's fetch client
// and dialogs so the auth site's server-rendered consent step shows the same
// details (DITTO-2792); AIDataConsentDialog re-exports it.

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
            class="feedback-callout rounded-md border border-border bg-muted/25 p-2 text-sm text-foreground"
          >
            {error()}
          </p>
        )}
      </Show>
    </div>
  )
}
