import { createEffect, createSignal, For, Match, Switch } from "solid-js"
import MarkdownRenderer from "@/components/MarkdownRenderer"
import { Button } from "@/components/ui/button"
import { T } from "@/i18n"
import { getAPIBaseURL } from "@/firebaseConfig"
import { fetchWithDittoHeaders } from "@/lib/fetch"
import { parseCsv } from "@/lib/csvUtils"

export default function TextAttachmentPreview(props: {
  url: string
  kind: "markdown" | "csv" | "json" | "subtitle"
}) {
  const [content, setContent] = createSignal("")
  const [loading, setLoading] = createSignal(true)
  const [failed, setFailed] = createSignal(false)
  const [retry, setRetry] = createSignal(0)

  createEffect(
    () => [props.url, retry()] as const,
    ([url]) => {
      const controller = new AbortController()
      let disposed = false
      setContent("")
      setLoading(true)
      setFailed(false)

      const load = async () => {
        const target = new URL(url, window.location.href)
        const api = new URL(getAPIBaseURL(), window.location.href)
        // Signed storage URLs must not receive the user's Ditto credentials.
        const authenticated =
          target.origin === window.location.origin ||
          target.origin === api.origin
        const response = authenticated
          ? await fetchWithDittoHeaders(url, { signal: controller.signal })
          : await fetch(url, { signal: controller.signal })
        if (!response.ok) throw new Error("Attachment request failed")
        const text = await response.text()
        if (!disposed) setContent(text)
      }
      void load()
        .catch(() => {
          if (!disposed) setFailed(true)
        })
        .finally(() => {
          if (!disposed) setLoading(false)
        })
      return () => {
        disposed = true
        controller.abort()
      }
    }
  )

  return (
    <div
      class="w-full h-full overflow-auto p-4 sm:p-6"
      data-testid="text-attachment-preview"
    >
      <Switch>
        <Match when={loading()}>
          <p role="status">
            <T>Loading file…</T>
          </p>
        </Match>
        <Match when={failed()}>
          <div role="alert" class="flex flex-col items-start gap-3">
            <p>
              <T>Could not load this file.</T>
            </p>
            <Button onClick={() => setRetry((value) => value + 1)}>
              <T>Try again</T>
            </Button>
          </div>
        </Match>
        <Match when={!content()}>
          <p>
            <T>This file is empty.</T>
          </p>
        </Match>
        <Match when={props.kind === "markdown"}>
          <article class="max-w-4xl mx-auto">
            <MarkdownRenderer>{content()}</MarkdownRenderer>
          </article>
        </Match>
        <Match when={props.kind === "json"}>
          <pre class="whitespace-pre-wrap break-all text-sm">{content()}</pre>
        </Match>
        <Match when={props.kind === "subtitle"}>
          <pre class="whitespace-pre-wrap break-words">{content()}</pre>
        </Match>
        <Match when={props.kind === "csv"}>
          <table class="w-full text-sm border-collapse">
            <tbody>
              <For each={parseCsv(content())}>
                {(row) => (
                  <tr>
                    <For each={row}>
                      {(cell) => (
                        <td class="border border-border p-2 whitespace-pre-wrap">
                          {cell}
                        </td>
                      )}
                    </For>
                  </tr>
                )}
              </For>
            </tbody>
          </table>
        </Match>
      </Switch>
    </div>
  )
}
