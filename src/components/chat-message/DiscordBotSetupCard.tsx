import { type Component, Errored, lazy, Loading } from "solid-js"
import { z } from "zod"
import { msg, T, useT } from "@/i18n"
import { DiscordBotSetupCardSchema } from "./discordBotSetupCardProtocol"

const DiscordBYOBPanel = lazy(() =>
  import("@/components/modals/Settings/DiscordBYOBPanel").then((m) => ({
    default: m.DiscordBYOBPanel,
  }))
)

export const DiscordBotSetupCard: Component<{
  author?: z.infer<typeof DiscordBotSetupCardSchema>["author"]
}> = (props) => {
  const t = useT()
  return (
    <section
      class="rounded-3xl border border-border/80 bg-card/70 p-3 text-card-foreground shadow-sm sm:p-4"
      data-chat-inline-card
      data-testid="discord-bot-setup-card"
      aria-label={t(msg("Discord bot setup"))}
    >
      <Errored
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>Couldn't load the Discord setup. Reload to try again.</T>
          </p>
        }
      >
        <Loading
          fallback={
            <div class="space-y-2" aria-hidden="true">
              <div class="h-4 w-40 animate-pulse rounded bg-muted" />
              <div class="h-16 animate-pulse rounded-lg bg-muted" />
            </div>
          }
        >
          <DiscordBYOBPanel inline author={props.author} />
        </Loading>
      </Errored>
    </section>
  )
}
