import { ExternalLink } from "lucide-solid"
import { type Component, createSignal, createUniqueId, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { msg, T, useT } from "@/i18n"
import type { BrandedConnectorAPIKey } from "@/lib/brandedConnectorSchema"
import {
  type OfficialMcpApp,
  officialMcpKeyHelpURL,
  type OfficialMcpKeyProblem,
  officialMcpKeyProblem,
} from "./officialMcpApps"

// Not a credential name a password manager would fill or save.
const KEY_FIELD = "connector-key"

/**
 * Asks for an API-key connector's key, in the app's manager. The key lives
 * only in the field: it is read when the form is sent, the field is emptied
 * once it is saved (or on cancel), and it is never kept in state, logged or
 * tracked. A key that
 * does not look like the partner's is never sent.
 */
const BrandedConnectorKeyForm: Component<{
  app: OfficialMcpApp
  spec: BrandedConnectorAPIKey
  /** Replacing the key of an existing connection rather than adding one. */
  replacing: boolean
  busy: boolean
  onSubmit: (key: string) => Promise<boolean>
  onCancel: () => void
}> = (props) => {
  const t = useT()
  const id = createUniqueId()
  const inputId = `branded-key-${id}`
  const errorId = `branded-key-error-${id}`
  const helpId = `branded-key-help-${id}`
  const [problem, setProblem] = createSignal<OfficialMcpKeyProblem>()

  const name = () => props.app.name
  const helpURL = () => officialMcpKeyHelpURL(props.spec)

  const problemText = (found: OfficialMcpKeyProblem) => {
    switch (found) {
      case "empty":
        return t(msg("Paste your {{name}} API key."), { name: name() })
      case "whitespace":
        return t(msg("API keys have no spaces. Copy the key again."))
      case "prefix":
        return t(msg("{{name}} keys start with {{prefix}}."), {
          name: name(),
          prefix: props.spec.prefix ?? "",
        })
    }
  }

  // The key field of the form an event came from.
  const keyField = (form: HTMLFormElement | null | undefined) => {
    const field = form?.elements.namedItem(KEY_FIELD)
    return field instanceof HTMLInputElement ? field : undefined
  }

  const submit = (event: SubmitEvent & { currentTarget: HTMLFormElement }) => {
    event.preventDefault()
    const field = keyField(event.currentTarget)
    if (props.busy || !field) return
    const value = field.value
    const found = officialMcpKeyProblem(props.spec, value)
    setProblem(found)
    if (found) {
      field.focus()
      return
    }
    // The field keeps the key only until it is saved: a failed save leaves
    // it for another try instead of making the person paste it again.
    // Saving disables the field, which drops focus; a failed save hands it
    // back so the person can retry from the keyboard.
    props.onSubmit(value.trim()).then(
      (saved) => {
        if (saved) field.value = ""
        else field.focus()
      },
      // The caller reports a failed save; the key stays for another try.
      () => field.focus()
    )
  }

  const cancel = (event: MouseEvent & { currentTarget: HTMLButtonElement }) => {
    const field = keyField(event.currentTarget.form)
    if (field) field.value = ""
    setProblem(undefined)
    props.onCancel()
  }

  return (
    <form class="space-y-4" onSubmit={submit} novalidate>
      <p class="text-sm text-muted-foreground">
        <Show
          when={props.replacing}
          fallback={t(
            msg("Paste your {{name}} API key to let Ditto use {{name}}."),
            { name: name() }
          )}
        >
          {t(
            msg(
              "Paste a new {{name}} API key. It replaces the key Ditto uses now."
            ),
            { name: name() }
          )}
        </Show>
      </p>
      <div class="space-y-2">
        <label for={inputId} class="block text-sm font-medium text-foreground">
          {t(msg("{{name}} API key"), { name: name() })}
        </label>
        <Input
          id={inputId}
          name={KEY_FIELD}
          // The form replaces the button that opened it: move focus here so
          // keyboard and screen-reader users are not left on the page body.
          ref={(el: HTMLInputElement) => queueMicrotask(() => el.focus())}
          type="password"
          // "new-password": Chrome and Safari ignore "off" on a password
          // field, but this stops them saving the key or filling another one.
          autocomplete="new-password"
          autocapitalize="off"
          autocorrect="off"
          spellcheck={false}
          placeholder={props.spec.prefix ? `${props.spec.prefix}...` : ""}
          class="h-11"
          disabled={props.busy}
          aria-invalid={problem() ? "true" : undefined}
          aria-describedby={
            [
              problem() ? errorId : "",
              props.spec.help || helpURL() ? helpId : "",
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          onInput={() => setProblem(undefined)}
        />
        <Show when={problem()}>
          {(found) => (
            <p id={errorId} class="text-sm text-destructive" role="alert">
              {problemText(found())}
            </p>
          )}
        </Show>
        <Show when={props.spec.help || helpURL()}>
          <p id={helpId} class="text-sm text-muted-foreground">
            <Show when={props.spec.help}>{(help) => <>{t(help())}</>}</Show>
            <Show when={helpURL()}>
              {(href) => (
                <>
                  {" "}
                  <a
                    href={href()}
                    target="_blank"
                    rel="noopener noreferrer"
                    class="inline-flex items-center gap-1 font-medium text-foreground underline underline-offset-4"
                  >
                    {t(msg("Open {{name}}"), { name: name() })}
                    <ExternalLink class="size-3.5" aria-hidden="true" />
                  </a>
                </>
              )}
            </Show>
          </p>
        </Show>
      </div>
      <div class="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="ghost"
          class="min-h-11"
          onClick={cancel}
          disabled={props.busy}
        >
          <T>Cancel</T>
        </Button>
        <Button type="submit" class="min-h-11" disabled={props.busy}>
          <Show when={props.replacing} fallback={<T>Connect</T>}>
            <T>Save key</T>
          </Show>
        </Button>
      </div>
    </form>
  )
}

export default BrandedConnectorKeyForm
