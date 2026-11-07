import {
  BarChart3,
  BookOpen,
  Briefcase,
  Check,
  Code2,
  GraduationCap,
  Headphones,
  Lightbulb,
  Megaphone,
  MoreHorizontal,
  Palette,
  Radio,
  Settings2,
  TrendingUp,
} from "lucide-solid"
import { createSignal, flush, For, Show } from "solid-js"
import type { OnboardingRole } from "@/api/onboardingProfile"
import StepFrame from "@/components/onboarding/StepFrame"
import {
  isKnownRole,
  ROLE_OPTIONS,
} from "@/components/onboarding/onboardingModel"
import { msg, T, useT } from "@/i18n"
import { cn } from "@/lib/utils"
import type { JSX } from "@solidjs/web"

const ROLE_ICONS: Record<
  OnboardingRole,
  (props: { class?: string }) => JSX.Element
> = {
  developer: Code2,
  founder: Briefcase,
  product: Lightbulb,
  design: Palette,
  marketing: Megaphone,
  sales: TrendingUp,
  support: Headphones,
  operations: Settings2,
  finance: BarChart3,
  research: BookOpen,
  student: GraduationCap,
  creator: Radio,
  other: MoreHorizontal,
}

/** The backend keeps 80 characters of the "Something else" answer. */
const ROLE_DETAIL_MAX = 80

/**
 * Bring the "In a few words" field fully into view and focus it. It appears
 * below the role grid, which on a phone is below the fold, where the sticky
 * action row covered half of it (DITTO-1769). The scroll margin is the row's
 * own height, so a later focus scroll (the keyboard opening) keeps it clear
 * too.
 */
function revealAboveFooter(input: HTMLInputElement) {
  const field = input.closest("label") ?? input
  const footer = input
    .closest(".onboarding-step")
    ?.querySelector<HTMLElement>(".onboarding-actions")
  const margin = (footer?.offsetHeight ?? 0) + 16
  field.style.scrollMarginBottom = `${margin}px`
  input.style.scrollMarginBottom = `${margin}px`
  field.scrollIntoView?.({ block: "nearest" })
  input.focus({ preventScroll: true })
}

/**
 * "What do you do?" — the first real question. The answer is stored on the
 * account (not just this browser) because it decides which apps the next step
 * suggests, and it is the signal the team uses to shape onboarding by role.
 */
export default function RoleStep(props: {
  eyebrow: JSX.Element
  role: string
  roleDetail: string
  saving: boolean
  /** Every change to the answer, so the parent can keep it across Back. */
  onChange?: (role: OnboardingRole, detail: string) => void
  onSubmit: (role: OnboardingRole, detail: string) => void
  onSkip: () => void
}) {
  const t = useT()
  const [selected, setSelected] = createSignal<OnboardingRole | null>(
    isKnownRole(props.role) ? props.role : null
  )
  const [detail, setDetail] = createSignal(
    props.roleDetail.slice(0, ROLE_DETAIL_MAX)
  )
  let detailInput: HTMLInputElement | undefined
  const choose = (role: OnboardingRole) => {
    setSelected(role)
    props.onChange?.(role, detail())
    if (role !== "other") return
    // Commit now so the field exists to measure and focus.
    flush()
    if (detailInput) revealAboveFooter(detailInput)
  }

  const submit = () => {
    const role = selected()
    if (!role) return
    props.onSubmit(
      role,
      role === "other" ? detail().trim().slice(0, ROLE_DETAIL_MAX) : ""
    )
  }

  return (
    <StepFrame
      eyebrow={props.eyebrow}
      title={<T>What do you do?</T>}
      lede={
        <T>
          Ditto uses this to suggest the apps worth connecting first. You can
          change it later in Settings.
        </T>
      }
      primary={{
        label: <T>Continue</T>,
        onClick: submit,
        disabled:
          !selected() || (selected() === "other" && !detail().trim().length),
        busy: props.saving,
        testId: "onboarding-role-continue",
      }}
      tertiary={{ label: <T>Skip for now</T>, onClick: props.onSkip }}
    >
      <div
        role="radiogroup"
        aria-label={t(msg("Your role"))}
        class="grid grid-cols-2 gap-3 sm:grid-cols-3"
      >
        <For each={ROLE_OPTIONS}>
          {(option) => {
            const Icon = ROLE_ICONS[option.id]
            const checked = () => selected() === option.id
            return (
              <button
                type="button"
                role="radio"
                aria-checked={checked() ? "true" : "false"}
                data-role={option.id}
                class={cn(
                  "group relative flex min-h-[5.5rem] flex-col items-start gap-2 rounded-xl border border-border p-4 text-left transition-colors",
                  "hover:border-foreground/30 hover:bg-muted/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  checked() && "border-foreground bg-muted/40"
                )}
                onClick={() => choose(option.id)}
              >
                <Icon class="h-5 w-5 text-foreground" aria-hidden="true" />
                <span class="text-sm font-semibold leading-5">
                  {t(msg(option.label))}
                </span>
                <span class="text-xs leading-4 text-muted-foreground">
                  {t(msg(option.hint))}
                </span>
                <Show when={checked()}>
                  <span
                    class="absolute right-3 top-3 flex h-5 w-5 items-center justify-center rounded-full bg-foreground text-background"
                    aria-hidden="true"
                  >
                    <Check class="h-3 w-3" />
                  </span>
                </Show>
              </button>
            )
          }}
        </For>
      </div>
      <Show when={selected() === "other"}>
        <label class="mt-5 block max-w-md" data-testid="onboarding-role-detail">
          <span class="text-sm font-medium">
            <T>In a few words</T>
          </span>
          <input
            ref={(element) => (detailInput = element)}
            type="text"
            maxlength={ROLE_DETAIL_MAX}
            value={detail()}
            onInput={(event) => {
              setDetail(event.currentTarget.value)
              props.onChange?.("other", event.currentTarget.value)
            }}
            placeholder={t(msg("e.g. Real estate agent"))}
            autocomplete="organization-title"
            aria-describedby="onboarding-role-detail-count"
            class="mt-2 h-11 w-full rounded-lg border border-border bg-transparent px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
          <span
            id="onboarding-role-detail-count"
            data-testid="onboarding-role-detail-count"
            class={cn(
              "mt-1.5 block text-right text-xs tabular-nums text-muted-foreground",
              detail().length >= ROLE_DETAIL_MAX &&
                "font-medium text-foreground"
            )}
          >
            {t(msg("{{count}}/{{max}} characters"), {
              count: detail().length,
              max: ROLE_DETAIL_MAX,
            })}
          </span>
        </label>
      </Show>
    </StepFrame>
  )
}
