import { removesListItem } from "@/lib/doubleClick"
import { createMemo, createSignal, For, Show } from "solid-js"
import {
  Check,
  Copy,
  ExternalLink,
  KeyRound,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-solid"
import {
  type Company,
  type CompanyInviteShowcaseInput,
  joinLinkFor,
} from "@/api/companies"
import {
  SettingsGroup,
  SettingsRow,
} from "@/components/shell/SettingsPrimitives"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ModalButton } from "@/components/ui/buttons/ModalButton"
import {
  useCompanyInviteLinks,
  useCreateCompanyInviteLink,
  useRevokeCompanyInviteLink,
} from "@/hooks/useCompanies"
import { T } from "@/i18n"
import { queryData } from "@/lib/queryData"
import { toast } from "@/lib/toast"
import { getErrorMessage } from "@/types/errors"

interface HighlightDraft {
  icon: string
  title: string
  description: string
}

const DEFAULT_COURSE_HIGHLIGHTS: HighlightDraft[] = [
  {
    icon: "lock",
    title: "Protected audio streaming",
    description:
      "Every lesson streams directly inside the private Space for active members — zero shareable public links.",
  },
  {
    icon: "sparkles",
    title: "24/7 Course Coach AI",
    description:
      "Trained on your lessons and guides so students get grounded answers anytime.",
  },
  {
    icon: "shield",
    title: "Private per-student threads",
    description:
      "Every student gets their own private conversation and memory — nothing ever leaks between members.",
  },
  {
    icon: "users",
    title: "Instant access control",
    description:
      "Add students in seconds and revoke access immediately on the very next request.",
  },
]

export function CompanyShowcaseHandoffCard(props: { company: Company }) {
  const companyId = () => props.company.id
  const isOwner = () => props.company.role === "owner"

  const linksQuery = useCompanyInviteLinks(companyId)
  const createLink = useCreateCompanyInviteLink(companyId)
  const revokeLink = useRevokeCompanyInviteLink(companyId)

  const [expanded, setExpanded] = createSignal(false)
  const [role, setRole] = createSignal<"owner" | "admin" | "member">(
    isOwner() ? "owner" : "admin"
  )
  const [recipientEmail, setRecipientEmail] = createSignal("")
  const [headline, setHeadline] = createSignal("")
  const [subtitle, setSubtitle] = createSignal("")
  const [summary, setSummary] = createSignal("")
  const [builtByName, setBuiltByName] = createSignal("")
  const [ctaLabel, setCtaLabel] = createSignal("")
  const [showOrgStats, setShowOrgStats] = createSignal(true)
  const [highlights, setHighlights] = createSignal<HighlightDraft[]>([])
  const [copiedId, setCopiedId] = createSignal<string | null>(null)
  const [formError, setFormError] = createSignal("")

  const activeShowcaseLinks = createMemo(() => {
    const links = queryData(linksQuery)?.links ?? []
    return links.filter(
      (link) =>
        link.active &&
        (link.role === "owner" ||
          Boolean(
            link.showcase &&
            (link.showcase.headline ||
              link.showcase.subtitle ||
              link.showcase.summary ||
              link.showcase.builtByName ||
              link.showcase.ctaLabel ||
              link.showcase.showOrgStats ||
              (link.showcase.highlights?.length ?? 0) > 0)
          ))
    )
  })

  const applyCoursePreset = () => {
    const name = props.company.name || "Your Organization"
    if (!headline().trim()) {
      setHeadline(`${name} — Built & Secured on Ditto`)
    }
    if (!subtitle().trim()) {
      setSubtitle(
        "Your private member Space, protected audio lessons, and 24/7 Course Coach are ready."
      )
    }
    if (!ctaLabel().trim()) {
      setCtaLabel(
        role() === "owner" ? "Claim Your Organization" : "Open Your Space"
      )
    }
    setShowOrgStats(true)
    setHighlights(DEFAULT_COURSE_HIGHLIGHTS.map((h) => ({ ...h })))
  }

  const updateHighlight = (idx: number, patch: Partial<HighlightDraft>) => {
    setHighlights((prev) =>
      prev.map((item, i) => (i === idx ? { ...item, ...patch } : item))
    )
  }

  const addHighlight = () => {
    if (highlights().length >= 6) return
    setHighlights((prev) => [
      ...prev,
      { icon: "check", title: "", description: "" },
    ])
  }

  const removeHighlight = (idx: number) => {
    setHighlights((prev) => prev.filter((_, i) => i !== idx))
  }

  const copyLink = async (id: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url)
      setCopiedId(id)
      toast.success("Showcase link copied")
      setTimeout(() => {
        if (copiedId() === id) setCopiedId(null)
      }, 2000)
    } catch {
      toast.error("Could not copy link")
    }
  }

  const handleSubmit = async (e: SubmitEvent) => {
    e.preventDefault()
    setFormError("")
    const selectedRole = role()
    const cleanEmail = recipientEmail().trim().toLowerCase()
    if (selectedRole === "owner" && !cleanEmail) {
      setFormError("Enter the recipient's email address for an owner handoff.")
      return
    }
    const cleanedHighlights = highlights()
      .map((h) => ({
        icon: h.icon.trim(),
        title: h.title.trim(),
        description: h.description.trim(),
      }))
      .filter((h) => h.title.length > 0)

    const showcase: CompanyInviteShowcaseInput = {
      headline: headline().trim() || undefined,
      subtitle: subtitle().trim() || undefined,
      summary: summary().trim() || undefined,
      builtByName: builtByName().trim() || undefined,
      ctaLabel: ctaLabel().trim() || undefined,
      showOrgStats: showOrgStats(),
      highlights: cleanedHighlights.length > 0 ? cleanedHighlights : undefined,
    }

    const audience =
      selectedRole === "owner" || cleanEmail ? "emails" : "anyone"

    try {
      const created = await createLink.mutate({
        audience,
        allowedEmails: cleanEmail ? [cleanEmail] : undefined,
        role: selectedRole,
        maxUses: selectedRole === "owner" ? 1 : undefined,
        expiresInDays: selectedRole === "owner" ? 30 : undefined,
        showcase,
      })
      if (created) {
        const shareUrl = joinLinkFor(created)
        toast.success("Showcase handoff link created")
        setExpanded(false)
        setRecipientEmail("")
        await copyLink(created.id, shareUrl)
      }
    } catch (err) {
      setFormError(getErrorMessage(err))
    }
  }

  return (
    <SettingsGroup title={<T>White-glove handoff & showcase</T>}>
      <SettingsRow
        title={<T>Custom org landing page</T>}
        description={
          <T>
            Create a branded landing page that previews this organization and
            hands over the keys on sign-in.
          </T>
        }
        action={
          <ModalButton
            variant="outline"
            onClick={() => setExpanded((v) => !v)}
            data-testid="open-showcase-handoff-builder"
          >
            <Sparkles class="mr-1.5 h-3.5 w-3.5" />
            {expanded() ? <T>Close</T> : <T>New showcase link</T>}
          </ModalButton>
        }
      />

      <Show when={expanded()}>
        <form
          onSubmit={handleSubmit}
          class="space-y-4 rounded-xl border border-border/70 bg-muted/20 p-4"
          data-testid="showcase-handoff-form"
        >
          <div class="flex flex-wrap items-center justify-between gap-2">
            <div class="flex items-center gap-2 text-xs font-medium text-muted-foreground">
              <KeyRound class="h-3.5 w-3.5" />
              <T>Configure handoff link & landing page</T>
            </div>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={applyCoursePreset}
              data-testid="showcase-apply-preset"
            >
              <Sparkles class="mr-1.5 h-3.5 w-3.5" />
              <T>Use course vault preset</T>
            </Button>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1 text-xs">
              <span class="font-medium text-foreground">
                <T>Access role</T>
              </span>
              <select
                class="flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm"
                value={role()}
                onChange={(e) =>
                  setRole(e.currentTarget.value as "owner" | "admin" | "member")
                }
                data-testid="showcase-role-select"
              >
                <Show when={isOwner()}>
                  <option value="owner">Owner (single-use keys handoff)</option>
                </Show>
                <option value="admin">Admin</option>
                <option value="member">Member</option>
              </select>
            </label>

            <label class="space-y-1 text-xs">
              <span class="font-medium text-foreground">
                {role() === "owner" ? (
                  <T>Recipient email (required)</T>
                ) : (
                  <T>Lock to email (optional)</T>
                )}
              </span>
              <Input
                type="email"
                placeholder="owner@company.com"
                value={recipientEmail()}
                onInput={(e) =>
                  setRecipientEmail(
                    e.currentTarget?.value ??
                      (e.target as HTMLInputElement)?.value ??
                      ""
                  )
                }
                data-testid="showcase-email-input"
              />
            </label>
          </div>

          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1 text-xs">
              <span class="font-medium text-foreground">
                <T>Headline</T>
              </span>
              <Input
                placeholder="Your Private Course Vault on Ditto"
                value={headline()}
                onInput={(e) => setHeadline(e.currentTarget.value)}
                data-testid="showcase-headline-input"
              />
            </label>

            <label class="space-y-1 text-xs">
              <span class="font-medium text-foreground">
                <T>Prepared by (optional)</T>
              </span>
              <Input
                placeholder="Ditto Partner Team"
                value={builtByName()}
                onInput={(e) =>
                  setBuiltByName(
                    e.currentTarget?.value ??
                      (e.target as HTMLInputElement)?.value ??
                      ""
                  )
                }
                data-testid="showcase-built-by-input"
              />
            </label>
          </div>

          <label class="block space-y-1 text-xs">
            <span class="font-medium text-foreground">
              <T>Subtitle</T>
            </span>
            <Input
              placeholder="Protected audio lessons, private student threads, and a 24/7 Course Coach."
              value={subtitle()}
              onInput={(e) => setSubtitle(e.currentTarget.value)}
              data-testid="showcase-subtitle-input"
            />
          </label>

          <label class="block space-y-1 text-xs">
            <span class="font-medium text-foreground">
              <T>Personal note / summary (optional)</T>
            </span>
            <textarea
              class="min-h-20 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
              placeholder="Walk them through what is already loaded and waiting inside."
              value={summary()}
              onInput={(e) => setSummary(e.currentTarget.value)}
              data-testid="showcase-summary-input"
            />
          </label>

          <div class="grid gap-3 sm:grid-cols-2">
            <label class="space-y-1 text-xs">
              <span class="font-medium text-foreground">
                <T>Button label (optional)</T>
              </span>
              <Input
                placeholder="Claim Your Organization"
                value={ctaLabel()}
                onInput={(e) => setCtaLabel(e.currentTarget.value)}
                data-testid="showcase-cta-input"
              />
            </label>

            <label class="flex items-center gap-2 pt-5 text-xs">
              <input
                type="checkbox"
                checked={showOrgStats()}
                onChange={(e) => setShowOrgStats(e.currentTarget.checked)}
                data-testid="showcase-stats-toggle"
              />
              <span>
                <T>Show live Space, audio lesson, and agent counts</T>
              </span>
            </label>
          </div>

          <div class="space-y-2">
            <div class="flex items-center justify-between">
              <span class="text-xs font-medium text-foreground">
                <T>Value highlights (up to 6)</T>
              </span>
              <Show when={highlights().length < 6}>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={addHighlight}
                >
                  <Plus class="mr-1 h-3.5 w-3.5" />
                  <T>Add highlight</T>
                </Button>
              </Show>
            </div>
            <For each={highlights()}>
              {(item, idx) => (
                <div class="grid gap-2 rounded-lg border border-border/60 bg-background/60 p-2.5 sm:grid-cols-[110px_1fr_1fr_auto]">
                  <select
                    class="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    value={item.icon}
                    onChange={(e) =>
                      updateHighlight(idx(), { icon: e.currentTarget.value })
                    }
                  >
                    <option value="lock">Lock</option>
                    <option value="headphones">Audio</option>
                    <option value="sparkles">AI</option>
                    <option value="shield">Shield</option>
                    <option value="users">Users</option>
                    <option value="book">Book</option>
                    <option value="check">Check</option>
                  </select>
                  <Input
                    class="h-8 text-xs"
                    placeholder="Highlight title"
                    value={item.title}
                    onInput={(e) =>
                      updateHighlight(idx(), { title: e.currentTarget.value })
                    }
                  />
                  <Input
                    class="h-8 text-xs"
                    placeholder="Short description"
                    value={item.description}
                    onInput={(e) =>
                      updateHighlight(idx(), {
                        description: e.currentTarget.value,
                      })
                    }
                  />
                  <Button
                    ref={removesListItem}
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-label="Remove highlight"
                    onClick={() => removeHighlight(idx())}
                  >
                    <Trash2 class="h-3.5 w-3.5" />
                  </Button>
                </div>
              )}
            </For>
          </div>

          <Show when={formError()}>
            <p class="text-xs text-destructive" role="alert">
              {formError()}
            </p>
          </Show>

          <div class="flex justify-end gap-2">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setExpanded(false)}
            >
              <T>Cancel</T>
            </Button>
            <Button
              type="submit"
              size="sm"
              disabled={createLink.isPending}
              data-testid="showcase-create-submit"
            >
              <Show when={createLink.isPending}>
                <Loader2 class="mr-1.5 h-3.5 w-3.5 animate-spin" />
              </Show>
              <T>Create & copy link</T>
            </Button>
          </div>
        </form>
      </Show>

      <Show when={activeShowcaseLinks().length > 0}>
        <div class="space-y-2 pt-2">
          <For each={activeShowcaseLinks()}>
            {(link) => {
              const url = () => joinLinkFor(link)
              return (
                <div class="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-3 py-2.5 text-xs">
                  <div class="min-w-0 space-y-0.5">
                    <div class="flex flex-wrap items-center gap-1.5">
                      <span class="truncate font-medium text-foreground">
                        {link.showcase?.headline || props.company.name}
                      </span>
                      <Badge variant="outline" class="text-[10px]">
                        {link.role === "owner" ? "Owner handoff" : link.role}
                      </Badge>
                      <Show when={link.maxUses === 1}>
                        <Badge variant="secondary" class="text-[10px]">
                          1-use
                        </Badge>
                      </Show>
                    </div>
                    <Show when={link.allowedEmails.length > 0}>
                      <p class="truncate text-muted-foreground">
                        {link.allowedEmails.join(", ")}
                      </p>
                    </Show>
                  </div>
                  <div class="flex items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label="Copy showcase link"
                      onClick={() => copyLink(link.id, url())}
                    >
                      <Show
                        when={copiedId() === link.id}
                        fallback={<Copy class="h-3.5 w-3.5" />}
                      >
                        <Check class="h-3.5 w-3.5 text-green-500" />
                      </Show>
                    </Button>
                    <a
                      href={url()}
                      target="_blank"
                      rel="noopener noreferrer"
                      class="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
                      title="Preview landing page"
                    >
                      <ExternalLink class="h-3.5 w-3.5" />
                    </a>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      aria-label="Revoke showcase link"
                      disabled={revokeLink.isPending}
                      onClick={() => revokeLink.mutate(link.id)}
                    >
                      <Trash2 class="h-3.5 w-3.5 text-destructive" />
                    </Button>
                  </div>
                </div>
              )
            }}
          </For>
        </div>
      </Show>
    </SettingsGroup>
  )
}
