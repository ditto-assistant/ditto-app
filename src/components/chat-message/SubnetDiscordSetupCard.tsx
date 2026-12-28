import { type Component, Errored, lazy, Loading } from "solid-js"
import type { z } from "zod"
import { msg, T, useT } from "@/i18n"
import type { SubnetDiscordSetupCardSchema } from "./subnetDiscordSetupCardProtocol"

const BittensorDiscordPanel = lazy(
  () => import("@/components/modals/Settings/BittensorDiscordDialog"),
  { export: "BittensorDiscordPanel" }
)

export const SubnetDiscordSetupCard: Component<{
  netuid?: z.infer<typeof SubnetDiscordSetupCardSchema>["netuid"]
  author?: z.infer<typeof SubnetDiscordSetupCardSchema>["author"]
}> = (props) => {
  const t = useT()
  return (
    <section
      class="rounded-3xl border border-border/80 bg-card/70 p-3 text-card-foreground shadow-sm sm:p-4"
      data-chat-inline-card
      data-testid="subnet-discord-setup-card"
      aria-label={t(msg("Bittensor Subnet Discord setup"))}
    >
      <Errored
        fallback={
          <p class="text-sm text-muted-foreground">
            <T>
              Couldn't load the Bittensor Subnet Discord setup. Reload to try
              again.
            </T>
          </p>
        }
      >
        <Loading
          fallback={
            <div class="space-y-2" aria-hidden="true">
              <div class="h-4 w-48 animate-pulse rounded bg-muted" />
              <div class="h-16 animate-pulse rounded-lg bg-muted" />
            </div>
          }
        >
          <BittensorDiscordPanel
            inline
            defaultNetuid={props.netuid}
            defaultAgentId={props.author?.agentId}
            defaultKgId={props.author?.kgId}
            authorName={props.author?.name}
          />
        </Loading>
      </Errored>
    </section>
  )
}
