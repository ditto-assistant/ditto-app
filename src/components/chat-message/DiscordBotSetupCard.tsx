import { type Component, Errored, lazy, Loading } from "solid-js"
import { z } from "zod"
import { DiscordAuthorSchema } from "@/api/discord"
import { msg, T, useT } from "@/i18n"

/**
 * The Discord bring-your-own-bot setup, inline in the chat (DITTO-2381).
 *
 * Drawn from the discord_bot_setup tool's result. The setup itself (the
 * Application ID field, the masked token field, invite, connect, the endpoint
 * URL) is the same panel as Connectors → Discord, loaded only when a card is
 * drawn, so nothing about it weighs on the chat until it is needed. Nothing
 * typed into it is sent to the chat.
 */
export const DiscordBotSetupCardSchema = z
  .object({
    kind: z.literal("discord_bot_setup"),
    version: z.string(),
    author: DiscordAuthorSchema.extend({ name: z.string() }).optional(),
  })
  .passthrough()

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
