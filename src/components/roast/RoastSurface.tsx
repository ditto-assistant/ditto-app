import { useMutation } from "@tanstack/solid-query"
import {
  createEffect,
  createSignal,
  For,
  onCleanup,
  Show,
  untrack,
} from "solid-js"
import {
  Bot,
  Download,
  FileText,
  Flame,
  Hash,
  Mail,
  MessageCircle,
  ReceiptText,
  RotateCcw,
  Send,
  Share2,
  ShieldCheck,
} from "lucide-solid"
import {
  defaultRoastLanguage,
  FLAG_ROAST_RECEIPTS,
  isRtlRoastLanguage,
  ROAST_INTENSITIES,
  ROAST_LANGUAGES,
  requestRoast,
  type RoastIntensity,
  type RoastLanguage,
  type RoastReceipt,
  type RoastResult,
} from "@/api/roast"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Switch } from "@/components/ui/switch"
import { useActiveGraphKgID } from "@/hooks/useActiveGraph"
import { useFeature } from "@/hooks/useFeatures"
import { useMemoryViewer } from "@/hooks/useMemoryViewer"
import { msg, useAppLocale, useT } from "@/i18n"
import { toUserFacingError, type UserFacingError } from "@/lib/errors"
import { cn } from "@/lib/utils"
import {
  INTENSITY_COPY,
  jabDelay,
  receiptDate,
  roastPreset,
  setRoastPreset,
  sourceKind,
  sourceName,
} from "./roastModel"
import { renderShareCard, shareCardModel } from "./roastShare"
import "./roast.css"

const focus =
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"

function SourceIcon(props: { source: string }) {
  const kind = () => sourceKind(props.source)
  return (
    <span
      class="inline-flex size-4 items-center justify-center"
      aria-hidden="true"
    >
      {kind() === "telegram" ? (
        <Send size={13} />
      ) : kind() === "slack" || kind() === "discord" ? (
        <Hash size={13} />
      ) : kind() === "email" ? (
        <Mail size={13} />
      ) : kind() === "agent" ? (
        <Bot size={13} />
      ) : kind() === "document" ? (
        <FileText size={13} />
      ) : (
        <MessageCircle size={13} />
      )}
    </span>
  )
}

/** Roast with receipts: every jab is backed by memories the server sampled. */
export default function RoastSurface() {
  const t = useT()
  const { locale } = useAppLocale()
  const kgID = useActiveGraphKgID()
  const enabled = useFeature(FLAG_ROAST_RECEIPTS)
  const viewer = useMemoryViewer()

  // The Home chip's choice is read once, on open, and then consumed.
  const [intensity, setIntensity] = createSignal<RoastIntensity>(
    untrack(roastPreset) ?? "spicy"
  )
  setRoastPreset(null)
  const [language, setLanguage] = createSignal<RoastLanguage>(
    defaultRoastLanguage(untrack(locale))
  )
  const [includeSensitive, setIncludeSensitive] = createSignal(false)
  const [result, setResult] = createSignal<RoastResult | null>(null)
  const [failure, setFailure] = createSignal<UserFacingError | null>(null)
  const [round, setRound] = createSignal(0)
  const [shareOpen, setShareOpen] = createSignal(false)

  const roast = useMutation(() => ({
    mutationFn: () =>
      requestRoast(
        {
          intensity: intensity(),
          language: language(),
          includeSensitive: includeSensitive(),
        },
        kgID() || undefined
      ),
  }))

  const run = async () => {
    setFailure(null)
    try {
      const out = await roast.mutate()
      setResult(out)
      setRound((n) => n + 1)
    } catch (error) {
      setFailure(
        toUserFacingError(error, t, { operation: t(msg("Couldn't roast you")) })
      )
    }
  }

  const languageName = (code: string) =>
    ROAST_LANGUAGES.find((l) => l.code === code)?.name ?? code

  return (
    <section
      class="absolute inset-0 overflow-y-auto overscroll-contain bg-background"
      data-main-surface="roast"
      aria-labelledby="roast-title"
    >
      <div class="mx-auto w-full max-w-[760px] px-4 pt-8 pb-24 sm:px-7 sm:pt-12">
        <header class="mb-7">
          <p class="flex items-center gap-2 text-sm font-medium text-muted-foreground">
            <ReceiptText size={16} aria-hidden="true" />
            {t(msg("Roast with receipts"))}
          </p>
          <h1
            id="roast-title"
            class="mt-2 text-3xl font-semibold tracking-tight text-balance sm:text-4xl"
          >
            {t(msg("Get roasted. Every jab comes with proof."))}
          </h1>
          <p class="mt-3 max-w-[56ch] text-[15px] text-muted-foreground">
            {t(
              msg(
                "Ditto reads a sample of your memories and writes a roast. A jab only makes it to you when the memories it cites check out."
              )
            )}
          </p>
        </header>

        <Show
          when={enabled()}
          fallback={
            <p class="rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground">
              {t(msg("Roasts are not available for your account yet."))}
            </p>
          }
        >
          <div
            class="rounded-[22px] border border-border/70 bg-card/60 p-4 sm:p-5"
            data-testid="roast-controls"
          >
            <fieldset>
              <legend class="mb-2 text-sm font-medium">
                {t(msg("Intensity"))}
              </legend>
              <div class="grid grid-cols-3 gap-2" role="radiogroup">
                <For each={ROAST_INTENSITIES}>
                  {(level) => (
                    <button
                      type="button"
                      role="radio"
                      aria-checked={intensity() === level ? "true" : "false"}
                      data-testid={`roast-intensity-${level}`}
                      onClick={() => setIntensity(level)}
                      style={{
                        color:
                          intensity() === level
                            ? "var(--background)"
                            : undefined,
                      }}
                      class={cn(
                        "flex min-h-11 flex-col items-start gap-0.5 rounded-2xl border px-3 py-2.5 text-start transition-colors",
                        focus,
                        intensity() === level
                          ? "border-foreground/80 bg-foreground text-background"
                          : "border-border bg-background hover:bg-muted"
                      )}
                    >
                      <span class="flex items-center gap-1.5 text-sm font-semibold">
                        <Flame
                          size={14}
                          aria-hidden="true"
                          stroke-width={level === "gentle" ? 1.5 : 2.25}
                        />
                        {t(INTENSITY_COPY[level].label)}
                      </span>
                      <span
                        class={cn(
                          "hidden text-xs sm:block",
                          intensity() === level
                            ? "text-background/75"
                            : "text-muted-foreground"
                        )}
                      >
                        {t(INTENSITY_COPY[level].hint)}
                      </span>
                    </button>
                  )}
                </For>
              </div>
            </fieldset>

            <fieldset class="mt-5">
              <legend class="mb-2 text-sm font-medium">
                {t(msg("Language"))}
              </legend>
              <div class="flex flex-wrap gap-2">
                <For each={ROAST_LANGUAGES}>
                  {(lang) => (
                    <button
                      type="button"
                      aria-pressed={language() === lang.code ? "true" : "false"}
                      lang={lang.code}
                      data-testid={`roast-language-${lang.code}`}
                      onClick={() => setLanguage(lang.code)}
                      style={{
                        color:
                          language() === lang.code
                            ? "var(--background)"
                            : undefined,
                      }}
                      class={cn(
                        "min-h-10 rounded-full border px-3.5 text-sm transition-colors",
                        focus,
                        language() === lang.code
                          ? "border-foreground/80 bg-foreground text-background"
                          : "border-border bg-background hover:bg-muted"
                      )}
                    >
                      {lang.name}
                    </button>
                  )}
                </For>
              </div>
            </fieldset>

            <label class="mt-5 flex items-start justify-between gap-4 rounded-2xl bg-muted/50 px-3.5 py-3">
              <span class="min-w-0">
                <span class="flex items-center gap-1.5 text-sm font-medium">
                  <ShieldCheck size={15} aria-hidden="true" />
                  {t(msg("Include sensitive subjects"))}
                </span>
                <span class="mt-0.5 block text-xs text-muted-foreground">
                  {t(
                    msg(
                      "Health, relationships, money and other people stay out unless you turn this on. Protected traits are always off limits."
                    )
                  )}
                </span>
              </span>
              <Switch
                checked={includeSensitive()}
                onChange={setIncludeSensitive}
                aria-label={t(msg("Include sensitive subjects"))}
              />
            </label>

            <div class="mt-5 flex flex-wrap items-center gap-3">
              <Button
                size="lg"
                class="min-h-12 rounded-full px-6 text-base"
                disabled={roast.isPending}
                onClick={run}
                data-testid="roast-run"
              >
                <Flame size={18} aria-hidden="true" />
                {roast.isPending
                  ? t(msg("Reading your memories..."))
                  : result()
                    ? t(msg("Roast me again"))
                    : t(msg("Roast me"))}
              </Button>
              <p class="text-xs text-muted-foreground">
                {t(msg("One roast per tap. Nothing is posted anywhere."))}
              </p>
            </div>
          </div>

          <Show when={roast.isPending}>
            <RoastPending />
          </Show>

          <Show when={failure()}>
            {(f) => (
              <div
                role="alert"
                class="mt-6 rounded-2xl border border-border bg-card p-4"
                data-testid="roast-error"
              >
                <p class="text-sm font-semibold">{f().title}</p>
                <p class="mt-1 text-sm text-muted-foreground">{f().message}</p>
              </div>
            )}
          </Show>

          <Show when={!roast.isPending && result()}>
            {(r) => (
              <For each={[round()]} keyed={(n) => n}>
                {() => (
                  <RoastReveal
                    result={r()}
                    languageName={languageName(r().language)}
                    onOpenReceipt={(receipt) =>
                      void viewer.viewMemory(receipt.pairId)
                    }
                    onShare={() => setShareOpen(true)}
                    onAgain={run}
                  />
                )}
              </For>
            )}
          </Show>
        </Show>
      </div>

      <Show when={result()}>
        {(r) => (
          <ShareDialog
            open={shareOpen()}
            onOpenChange={setShareOpen}
            result={r()}
          />
        )}
      </Show>
    </section>
  )
}

function RoastPending() {
  const t = useT()
  return (
    <div class="mt-7 space-y-3" aria-live="polite" data-testid="roast-pending">
      <p class="text-sm text-muted-foreground">
        {t(msg("Sampling memories and checking every receipt..."))}
      </p>
      <For each={[0, 1, 2]}>
        {() => <div class="h-20 animate-pulse rounded-2xl bg-muted/60" />}
      </For>
    </div>
  )
}

function RoastReveal(props: {
  result: RoastResult
  languageName: string
  onOpenReceipt: (receipt: RoastReceipt) => void
  onShare: () => void
  onAgain: () => void
}) {
  const t = useT()
  const { locale } = useAppLocale()
  const rtl = () => isRtlRoastLanguage(props.result.language)
  const ledgerDelay = () => jabDelay(props.result.jabs.length) + 300
  return (
    <section
      ref={(el) =>
        // Bring the first jab into view as it lands; the controls stay above.
        requestAnimationFrame(() =>
          el.scrollIntoView({
            block: "start",
            behavior: window.matchMedia("(prefers-reduced-motion: reduce)")
              .matches
              ? "auto"
              : "smooth",
          })
        )
      }
      class="mt-8 scroll-mt-6"
      aria-label={t(msg("Your roast"))}
      data-testid="roast-result"
    >
      <ol class="space-y-5">
        <For each={props.result.jabs} keyed={(jab) => jab.n}>
          {(jab, index) => (
            <li
              class="roast-jab"
              style={{ "--roast-delay": `${jabDelay(index())}ms` }}
              data-testid="roast-jab"
            >
              <div class="relative rounded-[22px] border border-border/70 bg-card p-4 sm:p-5">
                <div class="flex items-start gap-3.5">
                  <span class="mt-0.5 font-mono text-sm font-semibold text-muted-foreground tabular-nums">
                    {String(jab().n).padStart(2, "0")}
                  </span>
                  <p
                    class="min-w-0 flex-1 text-lg leading-snug font-medium text-pretty sm:text-xl"
                    lang={props.result.language}
                    dir={rtl() ? "rtl" : "ltr"}
                  >
                    {jab().text}
                  </p>
                </div>
                <span
                  class="roast-stamp pointer-events-none absolute -top-2.5 end-4 rounded-md border-2 border-primary/70 bg-card px-1.5 py-px font-mono text-[10px] font-bold tracking-[0.14em] text-primary uppercase"
                  style={{ "--roast-delay": `${jabDelay(index())}ms` }}
                  aria-hidden="true"
                >
                  {t(msg("Verified"))}
                </span>
                <div class="mt-3.5 space-y-2 ps-8">
                  <For each={jab().receipts} keyed={(r) => r.pairId}>
                    {(receipt, ri) => (
                      <button
                        type="button"
                        class={cn(
                          "roast-slip group block w-full rounded-b-xl border border-t-0 border-dashed border-border bg-muted/40 px-3 pt-3 pb-2.5 text-start transition-colors hover:bg-muted/70",
                          focus
                        )}
                        style={{
                          "--roast-delay": `${jabDelay(index()) + ri() * 140}ms`,
                        }}
                        onClick={() => props.onOpenReceipt(receipt())}
                        data-testid="roast-receipt"
                        aria-label={t(msg("Open the memory from {{date}}"), {
                          date: receiptDate(receipt().date, locale()),
                        })}
                      >
                        <span class="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[11px] tracking-wide text-muted-foreground uppercase">
                          <span>{t(msg("Receipt"))}</span>
                          <span aria-hidden="true">·</span>
                          <span class="tabular-nums">
                            {receiptDate(receipt().date, locale())}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span class="inline-flex items-center gap-1 normal-case">
                            <SourceIcon source={receipt().source} />
                            {t(sourceName(receipt().source))}
                          </span>
                        </span>
                        <span class="mt-1 block text-sm text-foreground/85 group-hover:text-foreground">
                          “{receipt().snippet}”
                        </span>
                      </button>
                    )}
                  </For>
                </div>
              </div>
            </li>
          )}
        </For>
      </ol>

      <div
        class="roast-ledger mt-7 rounded-[22px] border border-border/70 p-4 sm:p-5"
        style={{ "--roast-delay": `${ledgerDelay()}ms` }}
        data-testid="roast-ledger"
      >
        <p class="text-sm font-medium">
          {t(msg("How this roast was checked"))}
        </p>
        <ul class="mt-2 space-y-1 text-sm text-muted-foreground">
          <li>
            {t(
              msg(
                "Written in {{language}} from {{count}} memories sampled across your history."
              ),
              { language: props.languageName, count: props.result.sampled }
            )}
          </li>
          <Show when={props.result.withheld > 0}>
            <li>
              {t(
                msg(
                  "{{count}} sensitive memories were left out before Ditto read anything."
                ),
                { count: props.result.withheld }
              )}
            </li>
          </Show>
          <Show when={props.result.dropped > 0}>
            <li data-testid="roast-dropped">
              {props.result.dropped === 1
                ? t(msg("1 jab was cut because its receipt did not check out."))
                : t(
                    msg(
                      "{{count}} jabs were cut because their receipts did not check out."
                    ),
                    { count: props.result.dropped }
                  )}
            </li>
          </Show>
          <li>{t(msg("Tap a receipt to open the memory behind it."))}</li>
        </ul>
        <div class="mt-4 flex flex-wrap gap-2">
          <Button
            variant="outline"
            class="min-h-11 rounded-full"
            onClick={props.onShare}
            data-testid="roast-share"
          >
            <Share2 size={16} aria-hidden="true" />
            {t(msg("Share card"))}
          </Button>
          <Button
            variant="ghost"
            class="min-h-11 rounded-full"
            onClick={props.onAgain}
          >
            <RotateCcw size={16} aria-hidden="true" />
            {t(msg("Roast me again"))}
          </Button>
        </div>
      </div>
    </section>
  )
}

function ShareDialog(props: {
  open: boolean
  onOpenChange: (open: boolean) => void
  result: RoastResult
}) {
  const t = useT()
  const { locale } = useAppLocale()
  const [showSnippets, setShowSnippets] = createSignal(false)
  const [preview, setPreview] = createSignal<{ url: string; blob: Blob }>()
  const [busy, setBusy] = createSignal(false)
  const [failed, setFailed] = createSignal(false)
  let renderSeq = 0

  const release = () => {
    const p = preview()
    if (p) URL.revokeObjectURL(p.url)
  }
  onCleanup(() => {
    renderSeq++
    release()
  })

  const render = async (snippets: boolean) => {
    const seq = ++renderSeq
    setBusy(true)
    // Drop the card drawn for the other snippet setting first, so it cannot be
    // downloaded or shared while the new one renders.
    release()
    setPreview(undefined)
    setFailed(false)
    try {
      const intensityLabel = t(INTENSITY_COPY[props.result.intensity].label)
      const model = shareCardModel(
        props.result,
        {
          title: t(msg("Roasted by Ditto, with receipts")),
          intensity: intensityLabel,
          receipt: t(msg("Receipt")),
          redacted: t(msg("Redacted")),
          footer: t(
            msg(
              "Every jab cites a real memory. Snippets {{state}}. heyditto.ai"
            ),
            { state: snippets ? t(msg("shown")) : t(msg("redacted")) }
          ),
          sourceName: (kind) => t(sourceName(kind)),
          formatDate: (iso) => receiptDate(iso, locale()),
        },
        snippets
      )
      const blob = await renderShareCard(model)
      if (seq !== renderSeq) return
      release()
      setPreview({ url: URL.createObjectURL(blob), blob })
    } catch (error) {
      console.warn("[roast] share card render failed", error)
      if (seq === renderSeq) setFailed(true)
    } finally {
      if (seq === renderSeq) setBusy(false)
    }
  }

  // Draw the card each time the dialog opens; the toggle redraws it too.
  createEffect(
    () => props.open,
    (open) => {
      if (open) void render(showSnippets())
    }
  )

  const file = () => {
    const p = preview()
    return p
      ? new File([p.blob], "ditto-roast.png", { type: "image/png" })
      : undefined
  }
  const canShareFile = () => {
    const f = file()
    return (
      !!f &&
      typeof navigator !== "undefined" &&
      typeof navigator.canShare === "function" &&
      navigator.canShare({ files: [f] })
    )
  }

  const download = () => {
    const p = preview()
    if (!p) return
    const a = document.createElement("a")
    a.href = p.url
    a.download = "ditto-roast.png"
    a.click()
  }
  const share = async () => {
    const f = file()
    if (!f) return
    try {
      await navigator.share({ files: [f], title: t(msg("My Ditto roast")) })
    } catch {
      // The person closed the share sheet.
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent class="sm:max-w-lg" data-testid="roast-share-dialog">
        <DialogHeader>
          <DialogTitle>{t(msg("Share card"))}</DialogTitle>
          <DialogDescription>
            {t(
              msg(
                "Made on this device. It goes nowhere unless you download or share it."
              )
            )}
          </DialogDescription>
        </DialogHeader>
        <label class="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2.5 text-sm">
          <span>
            {t(msg("Show snippet text"))}
            <span class="block text-xs text-muted-foreground">
              {t(
                msg("Off: receipts keep their dates, the words are redacted.")
              )}
            </span>
          </span>
          <Switch
            checked={showSnippets()}
            onChange={(on) => {
              setShowSnippets(on)
              void render(on)
            }}
            aria-label={t(msg("Show snippet text"))}
          />
        </label>
        <div class="max-h-[42dvh] overflow-y-auto rounded-xl border border-border bg-muted/30">
          <Show
            when={preview()}
            fallback={
              failed() ? (
                <p class="p-6 text-sm text-muted-foreground">
                  {t(
                    msg(
                      "Couldn't draw your card. Toggle snippet text to try again."
                    )
                  )}
                </p>
              ) : (
                <div class="h-64 animate-pulse bg-muted/60" />
              )
            }
          >
            {(p) => (
              <img
                src={p().url}
                alt={t(msg("Preview of your roast card"))}
                class={cn(
                  "block w-full transition-opacity",
                  busy() && "opacity-60"
                )}
                data-testid="roast-share-preview"
              />
            )}
          </Show>
        </div>
        <div class="flex flex-wrap justify-end gap-2">
          <Button
            variant="outline"
            class="min-h-11 rounded-full"
            disabled={!preview()}
            onClick={download}
            data-testid="roast-share-download"
          >
            <Download size={16} aria-hidden="true" />
            {t(msg("Download PNG"))}
          </Button>
          <Show when={canShareFile()}>
            <Button class="min-h-11 rounded-full" onClick={share}>
              <Share2 size={16} aria-hidden="true" />
              {t(msg("Share"))}
            </Button>
          </Show>
        </div>
      </DialogContent>
    </Dialog>
  )
}
