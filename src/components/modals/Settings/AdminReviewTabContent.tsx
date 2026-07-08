import { ExternalLink, Globe, Instagram, Linkedin, Youtube } from "lucide-solid"
import { createMemo, For, type JSX, Show } from "solid-js"
import { toast } from "sonner-solid"
import type { AppReviewItem } from "@/api/appReview"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import {
  useAppReview,
  useApproveAppPublish,
  useRejectAppPublish,
} from "@/hooks/useAppReview"
import { useAuth } from "@/hooks/useAuth"
import { getErrorMessage } from "@/types/errors"
import FeatureFlagsAdminSection from "./FeatureFlagsAdminSection"

const OMNIAURA_DOMAIN = "@omniaura.ai"

export function isOmniauraEmail(email: string | undefined | null): boolean {
  return !!email && email.toLowerCase().endsWith(OMNIAURA_DOMAIN)
}

const tierClasses: Record<string, string> = {
  approved: "bg-green-500/15 text-green-600 dark:text-green-400",
  pending_review: "bg-amber-500/15 text-amber-600 dark:text-amber-400",
  suspended: "bg-red-500/15 text-red-600 dark:text-red-400",
  unapproved: "bg-muted text-muted-foreground",
}

function SocialLink(props: { href: string; label: string; icon: JSX.Element }) {
  return (
    <Show when={props.href}>
      <a
        href={props.href}
        target="_blank"
        rel="noreferrer noopener"
        class="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
        aria-label={props.label}
      >
        {props.icon}
        <span>{props.label}</span>
      </a>
    </Show>
  )
}

function ReviewCard(props: { app: AppReviewItem }) {
  const approve = useApproveAppPublish()
  const reject = useRejectAppPublish()
  const pending = () => props.app.publishStatus === "pending"
  const tierClass = () =>
    tierClasses[props.app.trustTier] ?? tierClasses.unapproved

  const onApprove = async () => {
    try {
      await approve.mutateAsync(props.app.appId)
      toast.success(`Approved ${props.app.name}`)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }
  const onReject = async () => {
    try {
      await reject.mutateAsync({ appId: props.app.appId })
      toast.info(`Rejected ${props.app.name}`)
    } catch (e) {
      toast.error(getErrorMessage(e))
    }
  }

  return (
    <Card>
      <CardHeader class="flex flex-row items-start justify-between gap-2">
        <div class="min-w-0">
          <CardTitle class="truncate">{props.app.name}</CardTitle>
          <p class="mt-0.5 truncate text-xs text-muted-foreground">
            {props.app.appId}
          </p>
        </div>
        <span
          class={`shrink-0 rounded-full px-2 py-0.5 text-xs ${tierClass()}`}
        >
          {props.app.trustTier.replace("_", " ")}
        </span>
      </CardHeader>
      <CardContent class="space-y-3">
        <Show when={props.app.description}>
          <p class="text-sm text-foreground/90">{props.app.description}</p>
        </Show>

        {/* Developer contact (from their Ditto account) */}
        <div class="text-xs text-muted-foreground">
          <span class="font-medium text-foreground">Developer:</span>{" "}
          <Show when={props.app.ownerName} fallback={props.app.ownerEmail}>
            {props.app.ownerName}
          </Show>
          <Show when={props.app.ownerEmail}> · {props.app.ownerEmail}</Show>
          <Show when={props.app.ownerUsername}>
            {" "}
            · @{props.app.ownerUsername}
          </Show>
        </div>

        {/* Links + socials */}
        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
          <SocialLink
            href={props.app.landingURL}
            label="Landing page"
            icon={<Globe size={14} />}
          />
          <SocialLink
            href={props.app.appURL}
            label="App"
            icon={<ExternalLink size={14} />}
          />
          <SocialLink
            href={props.app.xURL}
            label="X"
            icon={<ExternalLink size={14} />}
          />
          <SocialLink
            href={props.app.youtubeURL}
            label="YouTube"
            icon={<Youtube size={14} />}
          />
          <SocialLink
            href={props.app.instagramURL}
            label="Instagram"
            icon={<Instagram size={14} />}
          />
          <SocialLink
            href={props.app.linkedinURL}
            label="LinkedIn"
            icon={<Linkedin size={14} />}
          />
        </div>

        <Show when={pending()}>
          <div class="flex gap-2 pt-1">
            <Button
              size="sm"
              onClick={onApprove}
              disabled={approve.isPending || reject.isPending}
            >
              Approve
            </Button>
            <Button
              size="sm"
              variant="outline"
              onClick={onReject}
              disabled={approve.isPending || reject.isPending}
            >
              Reject
            </Button>
          </div>
        </Show>
      </CardContent>
    </Card>
  )
}

// AdminReviewTabContent is the omniaura-staff "Admin" tab: a review queue of
// every app with its developer contact, trust tier, listing metadata and links.
// Gated to @omniaura.ai both in the nav (settingsNav omniauraOnly) and here, so
// a deep link can't bypass it. The backend independently enforces the same gate.
export default function AdminReviewTabContent() {
  // Gate on the VERIFIED Firebase identity (mirrors the backend + the nav gate),
  // not the mutable Ditto profile email.
  const { user: authUser } = useAuth()
  const allowed = createMemo(() => {
    const u = authUser()
    return !!u?.emailVerified && isOmniauraEmail(u.email)
  })
  const apps = useAppReview()
  const sorted = createMemo<AppReviewItem[]>(() => {
    if (apps.isLoading || apps.isPending) return []
    const list: AppReviewItem[] = apps.data?.apps ?? []
    // Pending review first, then everything else (newest order from the API).
    return [...list].sort((a, b) => {
      const ap = a.publishStatus === "pending" ? 0 : 1
      const bp = b.publishStatus === "pending" ? 0 : 1
      return ap - bp
    })
  })

  return (
    <Show
      when={allowed()}
      fallback={
        <div class="p-6 text-sm text-muted-foreground">
          This area is restricted to Ditto staff.
        </div>
      }
    >
      <div class="space-y-4 p-4">
        {/* Gradual-rollout controls (staff only). */}
        <FeatureFlagsAdminSection />
        <div class="h-px bg-border/60" />
        <div>
          <h2 class="text-lg font-semibold">App Review</h2>
          <p class="text-sm text-muted-foreground">
            Every app with its developer contact, trust tier, and links. Approve
            or reject pending submissions.
          </p>
        </div>
        <Show
          when={sorted().length > 0}
          fallback={
            <p class="text-sm text-muted-foreground">No apps to review yet.</p>
          }
        >
          <div class="space-y-3">
            <For each={sorted()}>{(app) => <ReviewCard app={app} />}</For>
          </div>
        </Show>
      </div>
    </Show>
  )
}
