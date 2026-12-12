import { createMemo, createSignal, Match, Show, Switch } from "solid-js"
import { z } from "zod"
import BrowserLoginForm from "@/components/modals/Settings/secrets/BrowserLoginForm"
import { siteHost } from "@/components/modals/Settings/secrets/loginSite"
import {
  AlertTriangle,
  Check,
  KeyRound,
  Loader2,
} from "@/components/shell/AppIcons"
import { Button } from "@/components/ui/button"
import { requestSettings } from "@/hooks/useHomeScreen"
import { useBrowserLogins, useSecretsKeyring } from "@/hooks/useSecrets"
import { msg, T, useT, Var } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { useCardOutcome } from "./cardOutcome"

/** The one tool allowed to produce this card (backend trust binding too). */
export const PRESENT_LOGIN_CARD_TOOL = "present_login_card"

/**
 * present_login_card's result (backend pkg/services/logincard). The service
 * name and site come from the model, so they are re-checked here as
 * untrusted text: the site must be the plain hostname the backend normalized
 * it to, and the name is plain text with no markup. Nothing in it is a
 * credential.
 *
 * They are untrusted relative to each other too: an agent following
 * injected instructions can name the card "Google" and bind it to
 * accounts-google-verify.com. `site` is the host's registrable domain (who
 * controls the site the vault will fill the login on) and
 * `service_mismatch` says the name does not name it; the card leads with
 * the site and warns on a mismatch.
 */
export const LoginSecretCardSchema = z
  .object({
    kind: z.literal("login_secret_card"),
    service: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .refine((name) => !/[<>`]/.test(name), "plain text"),
    host: z
      .string()
      .min(3)
      .max(253)
      .regex(/^[a-z0-9.-]+$/)
      .refine(
        (host) => host.includes(".") && siteHost(host) === host,
        "a website host"
      ),
    /** The host's registrable domain (eTLD+1); absent on an older backend. */
    site: z
      .string()
      .min(3)
      .max(253)
      .regex(/^[a-z0-9.-]+$/)
      .optional(),
    /** The backend found the service name does not name `site`. */
    service_mismatch: z.boolean().optional().default(false),
    totp: z.boolean().optional().default(false),
    /** Ties the card to its person and site; its "saved" report echoes it. */
    binding: z.string().min(1).max(200),
  })
  .passthrough()
  // The site must be the host or a parent of it: a card can never lead with
  // a domain other than the one the login is bound to.
  .refine(
    (card) =>
      card.site === undefined ||
      (card.site.includes(".") &&
        (card.host === card.site || card.host.endsWith(`.${card.site}`))),
    "site is the host's own domain"
  )

export type LoginSecretCardValue = z.infer<typeof LoginSecretCardSchema>

/**
 * "Save my Paramount+ login" in chat (FB-128): the add-a-login form, set up
 * for the site the agent named, drawn inline. The site is fixed (the card is
 * bound to it), the Name is the service, and the two-factor field is open
 * when the site uses codes. The person types the username, password and
 * vault passphrase; they go to PUT /api/v5/secrets/logins and nowhere else.
 * Once saved, the card tells the agent the vault name it was saved under
 * (decision "saved"), which is all the agent ever learns.
 */
export function LoginSecretCard(props: { card: LoginSecretCardValue }) {
  const t = useT()
  // What the card leads with: the domain the login will be filled on, never
  // the name the model chose. A card from a backend that did not send the
  // site falls back to the host and cannot vouch for the name.
  const site = () => props.card.site ?? props.card.host
  const mismatch = () =>
    props.card.service_mismatch || props.card.site === undefined
  // The model's name, shown only as its description. Omitted when it is just
  // the host (the backend's default when the model passed none).
  const describedAs = () =>
    props.card.service === props.card.host ? undefined : props.card.service
  // The backend found the name does not name the site (as opposed to an
  // older backend that sent no site, where the card cannot tell).
  const knownMismatch = () =>
    props.card.service_mismatch && props.card.site !== undefined
  const keyring = useSecretsKeyring()
  const logins = useBrowserLogins()
  // Repeatable: "Save another account" saves a second login from this card,
  // and the agent hears about each one (the backend resumes once per login).
  const reportOutcome = useCardOutcome({ repeatable: true })
  const [savedName, setSavedName] = createSignal<string>()
  // Every name this card saved, so "Save another account" never derives one
  // of them again while the logins list is still refetching.
  const [savedNames, setSavedNames] = createSignal<readonly string[]>([])

  const vaultReady = () => queryData(keyring)?.configured === true
  const walletOnly = () =>
    Boolean(queryData(keyring)?.wallet) &&
    queryData(keyring)?.hasPassphrase === false

  // A login already saved for this site (the www twin included), named so
  // the person knows saving here adds another account rather than replacing.
  const existing = createMemo(() => {
    const host = props.card.host.replace(/^www\./, "")
    return (queryData(logins)?.logins ?? []).find(
      (login) =>
        !login.scope &&
        login.domains.some(
          (domain) => domain === host || domain === `www.${host}`
        )
    )?.name
  })

  const onSaved = (name: string) => {
    setSavedName(name)
    setSavedNames((names) => [...names, name])
    reportOutcome("saved", undefined, {
      host: props.card.host,
      login: name,
      binding: props.card.binding,
    })
  }

  return (
    <section
      class="rounded-2xl border border-border bg-card p-4 text-card-foreground"
      data-chat-inline-card
      data-testid="login-secret-card"
      data-host={props.card.host}
      data-site={site()}
      data-service-mismatch={mismatch() ? "true" : undefined}
      aria-label={t(msg("Login for {{site}}"), { site: site() })}
    >
      <div class="flex items-start gap-3">
        <span class="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-background">
          <KeyRound size={18} aria-hidden="true" />
        </span>
        <div class="min-w-0 flex-1">
          <h3
            class="text-sm font-medium break-words"
            data-testid="login-card-heading"
          >
            {/* One translatable sentence, so a locale can move the site. */}
            <T>
              Save a login for{" "}
              <strong class="font-mono font-semibold">
                <Var>{site()}</Var>
              </strong>
            </T>
          </h3>
          <Show when={!mismatch() && describedAs()}>
            {(service) => (
              <p
                class="mt-0.5 text-xs text-muted-foreground break-words"
                data-testid="login-card-service"
              >
                {t(msg("Ditto's name for it: {{service}}"), {
                  service: service(),
                })}
              </p>
            )}
          </Show>
          <p class="mt-1 text-sm leading-relaxed text-muted-foreground">
            {t(
              msg(
                "Ditto types it in for you, only on {{host}}. Your password is saved encrypted in your vault and never reaches the AI."
              ),
              { host: props.card.host }
            )}
          </p>
        </div>
      </div>

      <Show when={mismatch()}>
        <div
          class="mt-3 flex items-start gap-2 rounded-xl border border-[color-mix(in_oklch,var(--status-warning)_45%,transparent)] bg-[color-mix(in_oklch,var(--status-warning)_10%,transparent)] p-3 text-sm"
          role="note"
          data-testid="login-card-mismatch"
        >
          <AlertTriangle
            size={16}
            class="mt-0.5 shrink-0 text-[var(--app-warning,var(--status-warning))]"
            aria-hidden="true"
          />
          <p class="min-w-0 break-words">
            <Show
              when={describedAs()}
              fallback={t(
                msg(
                  "Check the website before you save. Only save a login here if {{site}} is the site you sign in to."
                ),
                { site: site() }
              )}
            >
              {(service) =>
                knownMismatch()
                  ? t(
                      msg(
                        "Ditto called this “{{service}}”, but the website is {{site}}. Only save a login here if {{site}} is the site you sign in to."
                      ),
                      { service: service(), site: site() }
                    )
                  : t(
                      msg(
                        "Ditto called this “{{service}}”, and this card can't confirm that name belongs to {{site}}. Only save a login here if {{site}} is the site you sign in to."
                      ),
                      { service: service(), site: site() }
                    )
              }
            </Show>
          </p>
        </div>
      </Show>

      <Switch>
        <Match when={savedName()}>
          {(name) => (
            <div class="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2">
              <p
                class="flex items-center gap-2 text-sm text-[var(--app-positive,var(--status-positive))]"
                role="status"
              >
                <Check size={14} aria-hidden="true" />
                <span>
                  <T>Login saved as</T> <span class="font-mono">{name()}</span>
                </span>
              </p>
              <Button
                variant="link"
                size="sm"
                class="min-h-11 px-0"
                // The form's Match remounts it empty.
                onClick={() => setSavedName(undefined)}
              >
                <T>Save another account</T>
              </Button>
            </div>
          )}
        </Match>
        <Match when={keyring.isPending}>
          <p class="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2
              size={14}
              class="animate-spin motion-reduce:animate-none"
              aria-hidden="true"
            />
            <T>Checking vault…</T>
          </p>
        </Match>
        <Match when={keyring.isError}>
          <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              <T>Couldn't check your vault.</T>
            </span>
            <Button
              size="sm"
              variant="outline"
              class="min-h-11"
              onClick={() => void keyring.refetch()}
            >
              <T>Retry</T>
            </Button>
          </div>
        </Match>
        <Match when={!vaultReady()}>
          <div class="mt-3 space-y-2">
            <p class="text-sm text-muted-foreground">
              <T>
                Set up your vault first. It takes a minute, then come back to
                this card.
              </T>
            </p>
            <Button
              size="sm"
              variant="outline"
              class="min-h-11"
              onClick={() => requestSettings("secrets")}
            >
              <KeyRound size={14} aria-hidden="true" /> <T>Set up your vault</T>
            </Button>
          </div>
        </Match>
        <Match when={walletOnly()}>
          <div class="mt-3 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span>
              <T>Saving website logins requires a vault passphrase for now.</T>
            </span>
            <Button
              size="sm"
              variant="outline"
              class="min-h-11"
              onClick={() => requestSettings("secrets")}
            >
              <KeyRound size={14} aria-hidden="true" />{" "}
              <T>Set a passphrase with your recovery kit</T>
            </Button>
          </div>
        </Match>
        <Match when={true}>
          <Show when={existing()}>
            {(name) => (
              <p class="mt-3 text-xs text-muted-foreground">
                <T>You already have a login for this site:</T>{" "}
                <span class="font-mono">{name()}</span>.{" "}
                <T>Saving here adds another account.</T>
              </p>
            )}
          </Show>
          <BrowserLoginForm
            class="mt-4"
            initialSite={props.card.host}
            lockSite
            // The model's name becomes the login's stored description, so
            // only a name that matches the site is prefilled.
            initialLabel={mismatch() ? site() : props.card.service}
            showTotp={props.card.totp}
            reservedNames={savedNames()}
            onSaved={onSaved}
          />
        </Match>
      </Switch>
    </section>
  )
}
