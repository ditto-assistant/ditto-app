import { useSearchParams } from "@solidjs/router"
import { ArrowLeft, Check, ClipboardCopy, ExternalLink } from "lucide-solid"
import {
  Component,
  createSignal,
  For,
  Match,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { DITTO_APP_ICON } from "@/constants"
import { msg, T, useT, Var } from "@/i18n"
import { track } from "@/lib/analytics"
import { copyTextToClipboard } from "@/lib/clipboard"
import { cn } from "@/lib/utils"

export type ConnectFooterLink = {
  href: string
  label: string
  context: string
}

export type ConnectBrand = {
  /** Plausible event name fired on landing + nav, e.g. "connect_openclaw". */
  trackEvent: string
  /** Hero title, e.g. "Ditto for OpenClaw". */
  heroTitle: string
  /** One-liner under the title — keep it about "no API key needed". */
  heroTagline: string
  /** Name used in the "what happens next" copy, e.g. "OpenClaw". */
  agentName: string
  /** Command shown under the "CLI" tab. Multi-line strings render verbatim. */
  installCli: string
  /** Prompt shown under the "Prompt" tab — meant to paste back into the agent. */
  installPrompt: string
  /** Footer "Learn more" links. Match OpenClaw's count of 3 for consistent layout. */
  links: ReadonlyArray<ConnectFooterLink>
}

const CopyableCode: Component<{ value: string; ariaLabel: string }> = (
  props
) => {
  const [copied, setCopied] = createSignal(false)
  const handleCopy = async () => {
    if (await copyTextToClipboard(props.value)) {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    }
  }
  return (
    <div class="flex items-start gap-2">
      <pre class="flex-1 overflow-x-auto whitespace-pre-wrap break-words rounded bg-muted px-2.5 py-2 text-xs font-mono select-all">
        {props.value}
      </pre>
      <Button
        variant="ghost"
        size="sm"
        class="h-8 w-8 p-0 shrink-0"
        onClick={handleCopy}
        aria-label={props.ariaLabel}
      >
        <Show when={copied()} fallback={<ClipboardCopy class="h-3.5 w-3.5" />}>
          <Check class="h-3.5 w-3.5 text-green-500" />
        </Show>
      </Button>
    </div>
  )
}

const InstallCard: Component<{
  trackEvent: string
  installCli: string
  installPrompt: string
}> = (props) => {
  const t = useT()
  // Prompt-first: pasting the prompt into the agent is the seamless path —
  // the agent handles install + signup itself. The raw CLI is the fallback.
  const [tab, setTab] = createSignal<"cli" | "prompt">("prompt")

  const handleTabChange = (next: "cli" | "prompt") => {
    if (tab() === next) return
    setTab(next)
    track(props.trackEvent, {
      action: "navigate",
      context: `install_tab_${next}`,
    })
  }

  return (
    <Card>
      <CardHeader>
        <div class="flex items-center justify-between gap-3">
          <CardTitle class="text-base">
            <T>Install the skill</T>
          </CardTitle>
          <div
            role="tablist"
            aria-label={t(msg("Install method"))}
            class="inline-flex rounded-md border bg-background p-0.5 text-xs"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab() === "prompt" ? "true" : "false"}
              onClick={() => handleTabChange("prompt")}
              class={cn(
                "rounded-sm px-2.5 py-1 font-mono uppercase tracking-wide transition-colors",
                tab() === "prompt"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <T>Prompt</T>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab() === "cli" ? "true" : "false"}
              onClick={() => handleTabChange("cli")}
              class={cn(
                "rounded-sm px-2.5 py-1 font-mono uppercase tracking-wide transition-colors",
                tab() === "cli"
                  ? "bg-foreground text-background"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              <T>CLI</T>
            </button>
          </div>
        </div>
      </CardHeader>
      <CardContent>
        <Switch>
          <Match when={tab() === "cli"}>
            <CopyableCode
              value={props.installCli}
              ariaLabel={t(msg("Copy install command"))}
            />
          </Match>
          <Match when={tab() === "prompt"}>
            <CopyableCode
              value={props.installPrompt}
              ariaLabel={t(msg("Copy install prompt"))}
            />
          </Match>
        </Switch>
      </CardContent>
    </Card>
  )
}

const FooterLink: Component<{
  href: string
  label: string
  context: string
  trackEvent: string
}> = (props) => {
  const t = useT()
  return (
    <a
      href={props.href}
      target="_blank"
      rel="noopener noreferrer"
      class="flex items-center justify-between gap-3 rounded-md border bg-background/60 px-3 py-2 text-sm hover:bg-muted transition-colors"
      onClick={() =>
        track(props.trackEvent, {
          action: "navigate",
          context: props.context,
        })
      }
    >
      <span>{t(props.label)}</span>
      <ExternalLink class="h-3.5 w-3.5 text-muted-foreground" />
    </a>
  )
}

// Public page — no sign-in required. The agent creates its own Ditto account
// (agent-native signup) and hands the human a claim link, so there is no API
// key to fetch from here.
const ConnectShell: Component<{ brand: ConnectBrand }> = (props) => {
  const t = useT()
  const [searchParams] = useSearchParams<{ source?: string }>()

  onSettled(() => {
    track(props.brand.trackEvent, {
      action: "view",
      source: searchParams.source ?? "direct",
    })
  })

  const handleBackToDitto = () => {
    track(props.brand.trackEvent, {
      action: "navigate",
      context: "back_to_ditto",
    })
    window.location.assign("/")
  }

  // `flex-1 overflow-y-auto` because global.css locks html/body/#root with
  // overflow:hidden — the chat app relies on internal scrollers, so this
  // standalone page has to be its own scroll container.
  return (
    <main class="flex-1 overflow-y-auto flex justify-center px-4 py-8 sm:py-12 bg-background">
      <Button
        variant="ghost"
        size="sm"
        class="fixed left-3 top-3 z-10 bg-background/80 text-muted-foreground backdrop-blur hover:text-foreground sm:left-4 sm:top-4"
        onClick={handleBackToDitto}
      >
        <ArrowLeft class="h-4 w-4" />
        <T>Back to Ditto</T>
      </Button>

      <div class="w-full max-w-lg space-y-6">
        {/* Header */}
        <header class="flex flex-col items-center text-center space-y-3">
          <img src={DITTO_APP_ICON} alt="Ditto" class="h-14 w-14 rounded-xl" />
          <div class="space-y-1">
            <h1 class="text-2xl font-bold tracking-tight">
              {t(props.brand.heroTitle)}
            </h1>
            <p class="text-sm text-muted-foreground">
              {t(props.brand.heroTagline)}
            </p>
          </div>
        </header>

        {/* Install the skill */}
        <InstallCard
          trackEvent={props.brand.trackEvent}
          installCli={props.brand.installCli}
          installPrompt={props.brand.installPrompt}
        />

        {/* What happens next */}
        <Card>
          <CardHeader>
            <CardTitle class="text-base">
              <T>What happens next</T>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <ol class="space-y-2 text-sm text-muted-foreground">
              <li>
                <span class="mr-2 font-mono text-xs text-primary">1.</span>
                <T>
                  <Var>{props.brand.agentName}</Var> installs the skill and
                  creates its own Ditto account, so there's no API key to copy.
                </T>
              </li>
              <li>
                <span class="mr-2 font-mono text-xs text-primary">2.</span>
                <T>It sends you a claim link when it's done.</T>
              </li>
              <li>
                <span class="mr-2 font-mono text-xs text-primary">3.</span>
                <T>
                  Open the link and sign in. The account and every memory it
                  saved become yours.
                </T>
              </li>
            </ol>
          </CardContent>
        </Card>

        {/* Helpful links */}
        <Card>
          <CardHeader>
            <CardTitle class="text-base">
              <T>Learn more</T>
            </CardTitle>
          </CardHeader>
          <CardContent class="space-y-2">
            <For each={props.brand.links}>
              {(link) => (
                <FooterLink
                  href={link.href}
                  label={link.label}
                  context={link.context}
                  trackEvent={props.brand.trackEvent}
                />
              )}
            </For>
          </CardContent>
        </Card>
      </div>
    </main>
  )
}

export default ConnectShell
