import { ChevronDown, ChevronRight } from "@/components/v2/V2AppIcons"
import { type Component, createSignal, For, Show } from "solid-js"
import type { AppResponse } from "@/api/appStore"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useUpdateApp } from "@/hooks/useAppStore"
import { msg, T, useT } from "@/i18n"

type LinkField = {
  key:
    | "landingURL"
    | "appURL"
    | "xURL"
    | "youtubeURL"
    | "instagramURL"
    | "linkedinURL"
  label: string
  placeholder: string
}

const LINK_FIELDS: LinkField[] = [
  {
    key: "landingURL",
    label: msg("Landing page"),
    placeholder: "https://yourapp.com",
  },
  {
    key: "appURL",
    label: msg("App link"),
    placeholder: "https://app.yourapp.com",
  },
  { key: "xURL", label: "X (Twitter)", placeholder: "https://x.com/yourapp" },
  {
    key: "youtubeURL",
    label: "YouTube",
    placeholder: "https://youtube.com/@yourapp",
  },
  {
    key: "instagramURL",
    label: "Instagram",
    placeholder: "https://instagram.com/yourapp",
  },
  {
    key: "linkedinURL",
    label: "LinkedIn",
    placeholder: "https://linkedin.com/company/yourapp",
  },
]

// AppMetadataEditor edits an app's public listing metadata — a description, two
// link slots (landing page + app link), and social links. This is the "app
// listing" surface, distinct from the developer keys/graphs below it. Saved via
// PATCH /api/v5/admin/apps/{id}; the same metadata feeds the staff review tab.
export const AppMetadataEditor: Component<{ app: AppResponse }> = (props) => {
  const t = useT()
  const updateApp = useUpdateApp()
  const [open, setOpen] = createSignal(false)
  const m = () => props.app.metadata
  const [description, setDescription] = createSignal(m()?.description ?? "")
  const [links, setLinks] = createSignal<Record<string, string>>({
    landingURL: m()?.landingURL ?? "",
    appURL: m()?.appURL ?? "",
    xURL: m()?.xURL ?? "",
    youtubeURL: m()?.youtubeURL ?? "",
    instagramURL: m()?.instagramURL ?? "",
    linkedinURL: m()?.linkedinURL ?? "",
  })

  const save = () => {
    updateApp.mutate({
      appId: props.app.appID,
      description: description(),
      ...links(),
    })
  }

  return (
    <div class="space-y-2 border-t border-border/60 pt-4">
      <button
        type="button"
        class="flex w-full items-center gap-2 text-left text-sm font-medium"
        onClick={() => setOpen(!open())}
        aria-expanded={open()}
      >
        <Show when={open()} fallback={<ChevronRight class="h-4 w-4" />}>
          <ChevronDown class="h-4 w-4" />
        </Show>
        <T>Listing &amp; links</T>
      </button>
      <Show when={open()}>
        <div class="space-y-3 pl-1">
          <div class="space-y-1">
            <Label for={`desc-${props.app.appID}`}>
              <T>Description</T>
            </Label>
            <Textarea
              id={`desc-${props.app.appID}`}
              rows={2}
              value={description()}
              placeholder={t(msg("What does your app do?"))}
              onInput={(e) => setDescription(e.currentTarget.value)}
            />
          </div>
          <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <For each={LINK_FIELDS}>
              {(field) => (
                <div class="space-y-1">
                  <Label for={`${field.key}-${props.app.appID}`}>
                    {t(field.label)}
                  </Label>
                  <Input
                    id={`${field.key}-${props.app.appID}`}
                    type="url"
                    value={links()[field.key]}
                    placeholder={field.placeholder}
                    onInput={(e) =>
                      setLinks({
                        ...links(),
                        [field.key]: e.currentTarget.value,
                      })
                    }
                  />
                </div>
              )}
            </For>
          </div>
          <Button size="sm" disabled={updateApp.isPending} onClick={save}>
            {updateApp.isPending ? <T>Saving…</T> : <T>Save listing</T>}
          </Button>
        </div>
      </Show>
    </div>
  )
}
