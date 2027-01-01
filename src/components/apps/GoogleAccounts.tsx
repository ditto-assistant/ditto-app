import { ChevronRight } from "lucide-solid"
import { type Component, createUniqueId, For, Show } from "solid-js"
import { msg, T, useT } from "@/i18n"
import { GOOGLE_PRODUCTS, GOOGLE_SUPER_SLUG } from "@/lib/googleProductMentions"
import { Button } from "../ui/button"
import ConnectionAccountIdentity from "./ConnectionAccountIdentity"
import type { GoogleAccountGroup } from "./googleAccountGroups"

/** The person's Google accounts, each once, with every connection to it. */
export const GoogleAccounts: Component<{
  accounts: readonly GoogleAccountGroup[]
  /** A product's own name, for one that can't be mentioned (Google Forms). */
  nameOf: (slug: string) => string
  /** Open the account manager of one connected app. */
  onManage: (slug: string) => void
  /** Open the manager of Ditto's first Google connection. */
  onManageFirst?: () => void
}> = (props) => {
  const t = useT()
  const headingId = createUniqueId()
  const name = (slug: string) =>
    GOOGLE_PRODUCTS.find((product) => product.slug === slug)?.name ??
    props.nameOf(slug)
  const Manage: Component<{ label: string; onClick: () => void }> = (own) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      class="min-h-11"
      aria-label={t(msg("Manage {{name}}"), { name: own.label })}
      onClick={() => own.onClick()}
    >
      {own.label}
      <ChevronRight class="h-4 w-4" aria-hidden="true" />
    </Button>
  )

  return (
    <Show when={props.accounts.length > 0}>
      <section class="space-y-2" aria-labelledby={headingId}>
        <h3 id={headingId} class="font-medium">
          <T>Your Google accounts</T>
        </h3>
        <div class="divide-y divide-border overflow-hidden rounded-lg border border-border">
          <For each={props.accounts} keyed={(account) => account.key}>
            {(account) => (
              <div class="p-3">
                <ConnectionAccountIdentity
                  connection={account().connection}
                  fallbackLabel={
                    account().key
                      ? t(msg("Google account"))
                      : t(msg("Other Google connections"))
                  }
                  isDefault={account().isDefault}
                >
                  {/* Services connected one by one are named by their buttons. */}
                  <Show when={account().oneSignIn || account().first}>
                    <p class="mt-2 text-xs text-muted-foreground">
                      {account().products.map(name).join(", ")}
                    </p>
                  </Show>
                  <Show when={account().oneSignIn}>
                    <div class="mt-2">
                      <Manage
                        label={t(msg("Google sign-in"))}
                        onClick={() => props.onManage(GOOGLE_SUPER_SLUG)}
                      />
                    </div>
                  </Show>
                  <Show when={account().separate.length > 0 || account().first}>
                    <Show when={account().oneSignIn}>
                      <p class="mt-3 text-xs text-foreground">
                        <T>Older connections to this account</T>
                      </p>
                    </Show>
                    <div class="mt-2 flex flex-wrap gap-2">
                      <For each={account().separate}>
                        {(slug) => (
                          <Manage
                            label={name(slug)}
                            onClick={() => props.onManage(slug)}
                          />
                        )}
                      </For>
                      <Show when={account().first && props.onManageFirst}>
                        <Manage
                          label={t(msg("Older Google connection"))}
                          onClick={() => props.onManageFirst?.()}
                        />
                      </Show>
                    </div>
                  </Show>
                </ConnectionAccountIdentity>
              </div>
            )}
          </For>
        </div>
      </section>
    </Show>
  )
}
