import { Building2, Handshake } from "lucide-solid"
import type { Component } from "solid-js"
import { Dynamic } from "solid-js/web"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import { type ConsoleSurface, openConsole } from "@/lib/consoleLinks"

const copy: Record<
  ConsoleSurface,
  { eyebrow: string; title: string; description: string }
> = {
  admin: {
    eyebrow: "Company administration",
    title: "Company controls have a new home",
    description:
      "Review your organizations in the Admin Console. Creation, members, roles, domains, invitations, and shared-workspace controls will move there before this handoff is activated.",
  },
  developer: {
    eyebrow: "Developer tools",
    title: "Build and publish in Developer Console",
    description:
      "Review your applications in Developer Console. App creation, OAuth, credentials, and publishing controls will move there before this handoff is activated.",
  },
}

const ConsoleHandoff: Component<{ surface: ConsoleSurface }> = (props) => {
  const details = () => copy[props.surface]
  const icon = () => (props.surface === "admin" ? Building2 : Handshake)

  return (
    <section class="mx-auto flex min-h-full max-w-3xl items-center px-5 py-10 sm:px-8">
      <div class="w-full rounded-2xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <div class="mb-5 flex h-11 w-11 items-center justify-center rounded-xl border border-border bg-muted text-primary">
          <Dynamic component={icon()} />
        </div>
        <p class="mb-2 text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
          {details().eyebrow}
        </p>
        <h2 class="text-balance text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          {details().title}
        </h2>
        <p class="mt-3 max-w-2xl text-sm leading-6 text-muted-foreground sm:text-base">
          {details().description}
        </p>
        <div class="mt-6 flex flex-wrap items-center gap-3">
          <Button onClick={() => void openConsole(props.surface)}>
            <T>Open console</T>
            <span class="ml-2" aria-hidden="true">
              ↗
            </span>
          </Button>
          <span class="text-xs text-muted-foreground">
            <T>Opens securely in your browser</T>
          </span>
        </div>
      </div>
    </section>
  )
}

export default ConsoleHandoff
