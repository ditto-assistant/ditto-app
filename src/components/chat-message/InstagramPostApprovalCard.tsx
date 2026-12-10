import { Camera, Loader2 } from "lucide-solid"
import { Component, createSignal, Show } from "solid-js"
import { Button } from "@/components/ui/button"
import { msg, T, useT } from "@/i18n"
import {
  INSTAGRAM_CAPTION_MAX,
  instagramLocalBridge,
  type InstagramPostProposal,
} from "@/lib/instagramLocalClient"

type LocalImageFile = File & { path?: string }

function filesFromInput(input: HTMLInputElement): LocalImageFile[] {
  return Array.from(input.files ?? []) as LocalImageFile[]
}

export const InstagramPostApprovalCard: Component<{
  proposal: InstagramPostProposal
}> = (props) => {
  const t = useT()
  const [caption, setCaption] = createSignal(props.proposal.spec.caption)
  const [files, setFiles] = createSignal<LocalImageFile[]>([])
  const [busy, setBusy] = createSignal(false)
  const [error, setError] = createSignal<string | null>(null)
  const [permalink, setPermalink] = createSignal<string | null>(null)
  const [done, setDone] = createSignal<string | null>(null)

  const scheduled = () => props.proposal.spec.action === "schedule_post"

  const onPick = (event: Event) => {
    const input = event.currentTarget
    if (!(input instanceof HTMLInputElement)) return
    setFiles(filesFromInput(input))
    setError(null)
  }

  const publish = async () => {
    const picked = files()
    const paths = picked
      .map((file) => file.path)
      .filter((value): value is string => Boolean(value))
    if (paths.length !== picked.length || paths.length < 1) {
      setError(
        t(
          msg(
            "Choose the photos on this computer. Instagram publishing runs in Ditto Desktop."
          )
        )
      )
      return
    }
    if (paths.length > 10) {
      setError(t(msg("Instagram carousels can include up to 10 photos.")))
      return
    }
    const bridge = instagramLocalBridge()
    if (!bridge) {
      setError(
        t(
          msg("Open Ditto Desktop to publish from the local Instagram session.")
        )
      )
      return
    }
    setBusy(true)
    setError(null)
    try {
      const result = await bridge.execute({
        proposalId: props.proposal.spec.proposalId,
        caption: caption(),
        imagePaths: paths,
        ...(props.proposal.spec.scheduleAt
          ? { scheduleAt: props.proposal.spec.scheduleAt }
          : {}),
      })
      if (!result.ok) {
        setError(t(msg("Instagram did not publish. Nothing was posted.")))
        return
      }
      if (
        !result.value.receipt.ok &&
        result.value.receipt.code !== "queued_locally"
      ) {
        setError(t(msg("Instagram did not publish. Nothing was posted.")))
        return
      }
      setPermalink(result.value.receipt.permalink ?? null)
      setDone(
        result.value.receipt.code === "queued_locally" ||
          result.value.receipt.code === "scheduled"
          ? t(msg("Scheduled from this computer."))
          : t(msg("Published from this computer."))
      )
    } catch {
      setError(t(msg("Instagram did not publish. Nothing was posted.")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <article
      class="w-full max-w-xl rounded-xl border bg-card p-4 text-card-foreground"
      data-testid="instagram-post-card"
    >
      <header class="mb-3 flex items-center gap-2">
        <Camera size={18} class="text-muted-foreground" />
        <h3 class="text-sm font-medium">
          {scheduled() ? (
            <T>Schedule on Instagram</T>
          ) : (
            <T>Post on Instagram</T>
          )}
        </h3>
      </header>
      <Show when={props.proposal.spec.scheduleAt}>
        <p class="mb-2 text-sm text-muted-foreground">
          <T>Publishes at</T> {props.proposal.spec.scheduleAt}
        </p>
      </Show>
      <label class="mb-2 block text-sm">
        <span class="mb-1 block text-muted-foreground">
          <T>Caption</T>
        </span>
        <textarea
          class="min-h-24 w-full rounded-md border bg-background p-2"
          aria-label={t(msg("Instagram caption"))}
          maxlength={INSTAGRAM_CAPTION_MAX}
          value={caption()}
          onInput={(event) => setCaption(event.currentTarget.value)}
        />
      </label>
      <label class="mb-3 block text-sm">
        <span class="mb-1 block text-muted-foreground">
          <T>Photos</T>
        </span>
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          multiple
          data-testid="instagram-photo-input"
          aria-label={t(msg("Instagram photos"))}
          onChange={onPick}
        />
      </label>
      <p class="mb-3 text-xs text-muted-foreground">
        <T>
          You sign in to Instagram yourself in Ditto's browser. The session
          stays in that profile.
        </T>
      </p>
      <Show when={error()}>
        <p class="mb-2 text-sm text-destructive" role="alert">
          {error()}
        </p>
      </Show>
      <Show when={done()}>
        <p class="mb-2 text-sm" data-testid="instagram-post-result">
          {done()}
        </p>
      </Show>
      <Show when={permalink()}>
        <a
          class="mb-2 block text-sm underline"
          href={permalink()!}
          target="_blank"
          rel="noreferrer"
        >
          <T>Open on Instagram</T>
        </a>
      </Show>
      <Button
        type="button"
        data-testid="instagram-publish"
        disabled={busy() || Boolean(done())}
        onClick={() => {
          void publish()
        }}
      >
        <Show
          when={busy()}
          fallback={scheduled() ? <T>Schedule</T> : <T>Post</T>}
        >
          <Loader2 size={16} class="animate-spin" />
        </Show>
      </Button>
    </article>
  )
}
