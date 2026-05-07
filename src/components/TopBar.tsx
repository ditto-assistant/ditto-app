import {
  ArrowLeft,
  Brain,
  Briefcase,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  Loader2,
  LucideIcon,
  Menu,
  MessageSquare,
  Pencil,
  Search,
  Settings as SettingsIcon,
  UserCheck,
} from "lucide-solid"
import { useQueryClient } from "@tanstack/solid-query"
import { Component, createMemo, createSignal, JSX, Show } from "solid-js"
import { Portal } from "solid-js/web"
import {
  createBillingPortalSession,
  createSubscriptionCheckoutSession,
  type DodoPlanCode,
  updateOverageConfig,
} from "@/api/v5/billing"
import MonthlyCreditPlanPicker from "@/components/billing/MonthlyCreditPlanPicker"
import QuickSearch from "@/components/QuickSearch"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Switch } from "@/components/ui/switch"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import {
  isHomeVisible,
  requestHome,
  setRequestedDashboardView,
} from "@/hooks/useHomeScreen"
import { useBillingUsage } from "@/hooks/useBillingUsage"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { track } from "@/lib/analytics"
import {
  hasPayAsYouGoSetup,
  hasPendingTopup,
  isLegacySubscription,
  shouldShowFreeMessageCountdown,
} from "@/lib/billing-state"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { cn } from "@/lib/utils"
import { toast } from "sonner-solid"

const { modKey } = getPlatformInfo()

// Main TopBar Component - Fixed height, no audio controls (moved to AudioControlsOverlay)
const TopBar: Component = () => {
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const { sidebarOpen, setSidebarOpen } = useMemoryNetwork()
  const { setMobileDrawerOpen } = useSettingsSidebar()
  const modal = useModal()
  const { activeThreadId, setActiveThreadId, sessions, setEditingSession } =
    useThreads()
  const [searchOpen, setSearchOpen] = createSignal(false)
  const [searchAnchorRef, setSearchAnchorRef] = createSignal<
    HTMLElement | undefined
  >(undefined)
  let searchButtonRef: HTMLButtonElement | undefined

  const activeSession = createMemo(() => {
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((s) => s.id === id) ?? null
  })
  const activeThreadName = () => activeSession()?.title || "Agent"
  const isMobileHome = createMemo(
    () => !isWidescreen() && isHomeVisible() && !activeThreadId()
  )

  const handleBackToMain = () => {
    track("threads", { action: "switch", context: "main", entry: "topbar" })
    setActiveThreadId(null)
  }

  const handleEditThread = () => {
    const session = activeSession()
    if (!session) return
    track("threads", { action: "open_edit", entry: "topbar" })
    setEditingSession(session)
    modal.createOpenHandler(ModalIdEnum.newThread)()
  }

  const handleArtifactsClick = () => {
    track("artifacts", { action: "view", entry: "topbar" })
    modal.createOpenHandler(ModalIdEnum.artifacts, "artifacts")()
  }

  // Brain button handler: toggle sidebar on widescreen, open modal on mobile/tablet
  const handleBrainClick = () => {
    if (isWidescreen()) {
      if (!sidebarOpen()) {
        track("memory_graph", { action: "view", entry: "nav" })
      }
      withScrollPreservation(() => setSidebarOpen(!sidebarOpen()))
    } else {
      track("memory_graph", { action: "view", entry: "nav" })
      setRequestedDashboardView("home")
      modal.createOpenHandler(ModalIdEnum.memories)()
    }
  }

  const handlePersonalityClick = () => {
    track("personality_dashboard", { action: "view", entry: "topbar" })
    modal.createOpenHandler(ModalIdEnum.personalityAssessments)()
  }

  // Search button handler: open quick search modal
  const handleSearchClick = () => {
    track("search", { action: "view", entry: "nav" })
    setSearchAnchorRef(searchButtonRef)
    setSearchOpen(true)
  }

  // Global keyboard shortcuts via TanStack Hotkeys.
  // Quick search remains available while typing so keyboard-first users can switch agents from the composer.
  createHotkey(
    "Mod+K",
    () => {
      setSearchOpen((open) => {
        if (open) return false

        track("search", { action: "view", entry: "keyboard_shortcut" })
        setSearchAnchorRef(undefined)
        return true
      })
    },
    {
      ignoreInputs: false,
    }
  )
  createHotkey(
    { key: "/", shift: true },
    () => modal.createOpenHandler(ModalIdEnum.keyboardShortcuts)(),
    { ignoreInputs: true }
  )
  createHotkey(
    "Mod+,",
    () => {
      track("settings", { action: "view", entry: "keyboard_shortcut" })
      modal.createOpenHandler(ModalIdEnum.settings)()
    },
    { ignoreInputs: false }
  )
  createHotkey(
    "Alt+N",
    () => {
      track("threads", { action: "open_create", entry: "keyboard_shortcut" })
      setEditingSession(null)
      modal.createOpenHandler(ModalIdEnum.newThread)()
    },
    { ignoreInputs: false }
  )

  // Menu button handler: always open the overlay drawer (same on all screen sizes)
  const handleSettingsClick = () => {
    track("settings", { action: "view", entry: "nav" })
    setMobileDrawerOpen(true)
  }

  return (
    <header
      role="banner"
      class={cn(
        "top-bar w-full border-b border-border",
        "px-4 h-[var(--header-height)] flex items-center relative z-10"
      )}
      style={{
        background: "var(--header-background, var(--background))",
      }}
    >
      <nav
        aria-label="Main navigation"
        class="flex items-center justify-between w-full"
      >
        {/* Left side - Menu + New Chat (New Chat hidden on narrow screens) */}
        <TopBarButtonGroup>
          <TopBarIconButton
            icon={Menu}
            tooltip="Open menu"
            onClick={handleSettingsClick}
            ariaLabel="Open menu"
            data-modal-return-focus-default="true"
            iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
          />
          <Show when={isWidescreen()}>
            <TopBarIconButton
              icon={SettingsIcon}
              tooltip="Settings (Mod+,)"
              onClick={() => {
                track("settings", { action: "view", entry: "topbar" })
                modal.createOpenHandler(ModalIdEnum.settings)()
              }}
              ariaLabel="Open settings"
              iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
            />
          </Show>
        </TopBarButtonGroup>

        {/* Center - Brand / agent indicator */}
        <div class="flex-1 flex items-center justify-center min-w-0 px-4">
          <Show
            when={activeSession()}
            fallback={
              <Show
                when={isHomeVisible() && !activeThreadId()}
                fallback={
                  <div class="relative inline-flex items-center">
                    {/* Back to home; absolute, anchored to the badge. */}
                    <button
                      onClick={() => requestHome()}
                      class="absolute right-[calc(100%+0.5rem)] p-1.5 rounded-full hover:bg-muted transition-colors"
                      aria-label="Back to home"
                      title="Home"
                    >
                      <ArrowLeft class="h-3.5 w-3.5 text-primary" />
                    </button>
                    <div class="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-card border border-border shadow-sm shadow-paper">
                      <img
                        src="/assets/originals/paperditto.svg"
                        alt="Ditto logo"
                        class="h-5 w-5"
                      />
                      <span class="text-sm font-medium text-foreground">
                        Main Agent
                      </span>
                    </div>
                  </div>
                }
              >
                {/* Empty center when home screen is showing (no agent title) */}
                <span class="hidden" />
              </Show>
            }
          >
            <div class="flex items-center gap-1.5">
              {/* Back to main */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-7 w-7 rounded-full"
                    onClick={handleBackToMain}
                    aria-label="Back to main agent"
                  >
                    <ArrowLeft class="h-3.5 w-3.5 text-primary" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">
                  Back to main agent
                </TooltipContent>
              </Tooltip>
              {/* Agent badge */}
              <div class="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-construction-blue-light border border-construction-blue/30 shadow-sm shadow-paper">
                <img
                  src="/assets/originals/paperditto.svg"
                  alt=""
                  class="h-5 w-5"
                />
                <span class="text-sm font-bold text-construction-blue truncate max-w-[120px] sm:max-w-[200px]">
                  {activeThreadName()}
                </span>
              </div>
              {/* Edit button */}
              <Tooltip>
                <TooltipTrigger asChild>
                  <Button
                    variant="ghost"
                    size="icon"
                    class="h-7 w-7 rounded-full"
                    onClick={handleEditThread}
                    aria-label="Edit agent"
                  >
                    <Pencil class="h-3 w-3 text-primary" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Edit agent</TooltipContent>
              </Tooltip>
            </div>
          </Show>
        </div>

        {/* Right - mobile home exposes only the two global context surfaces. */}
        <TopBarButtonGroup>
          <Show
            when={isMobileHome()}
            fallback={
              <>
                <Show when={isWidescreen() === false}>
                  <TopBarIconButton
                    icon={Briefcase}
                    tooltip="Artifacts"
                    onClick={handleArtifactsClick}
                    ariaLabel="Open artifacts"
                    iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
                  />
                </Show>
                <TopBarIconButton
                  icon={Search}
                  tooltip={`Search (${modKey}K)`}
                  onClick={handleSearchClick}
                  ariaLabel="Search memories"
                  buttonRef={(el) => {
                    searchButtonRef = el
                  }}
                  iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
                />
              </>
            }
          >
            <TopBarIconButton
              icon={Briefcase}
              tooltip="Artifacts"
              onClick={handleArtifactsClick}
              ariaLabel="Open artifacts"
              iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
            />
            <TopBarIconButton
              icon={Brain}
              tooltip="Memories"
              onClick={handleBrainClick}
              ariaLabel="Open memories dashboard"
              iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
            />
            <TopBarIconButton
              icon={UserCheck}
              tooltip="Personality"
              onClick={handlePersonalityClick}
              ariaLabel="Open personality"
              iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
            />
          </Show>
          <BillingTopBarControl isWidescreen={!!isWidescreen()} />
          {/* Brain button - widescreen only, with chevron indicator to show it controls sidebar */}
          <Show when={isWidescreen()}>
            <TopBarIconButton
              icon={Brain}
              tooltip={sidebarOpen() ? "Close Memories" : "Open Memories"}
              onClick={handleBrainClick}
              ariaLabel={
                sidebarOpen()
                  ? "Close memories sidebar"
                  : "Open memories sidebar"
              }
              iconClass="h-5 w-5 text-primary group-hover:opacity-80 transition-opacity"
              showChevron={sidebarOpen() ? "left" : "right"}
            />
          </Show>
        </TopBarButtonGroup>
      </nav>

      {/* Quick Search Modal; Portal to body so it's not clipped by header. */}
      <Portal>
        <QuickSearch
          isOpen={searchOpen()}
          onClose={() => setSearchOpen(false)}
          anchorRef={searchAnchorRef()}
        />
      </Portal>
    </header>
  )
}

// TopBar Icon Button Component
// Modal shells now appear instantly with skeleton loading, no button spinner needed
interface TopBarIconButtonProps {
  icon: LucideIcon
  tooltip: string
  ariaLabel: string
  iconClass?: string
  "data-modal-return-focus-default"?: "true"
  buttonRef?: (el: HTMLButtonElement) => void
  modalId?: ModalIdEnum // Optional if onClick is provided
  initialTabId?: string
  onClick?: () => void // Optional custom click handler (overrides modal behavior)
  showChevron?: "left" | "right" // Show chevron indicator (for widescreen sidebar toggle)
  customClass?: string
}

const TopBarIconButton: Component<TopBarIconButtonProps> = (props) => {
  const modal = useModal()
  const Icon = props.icon
  const iconClass = () =>
    props.iconClass ||
    "h-5 w-5 text-muted-foreground group-hover:text-foreground transition-colors"

  // Use custom onClick if provided, otherwise create modal handler
  const handleClick = () => {
    if (props.onClick) {
      props.onClick()
    } else if (props.modalId) {
      modal.createOpenHandler(props.modalId, props.initialTabId)()
    }
  }

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          ref={props.buttonRef}
          variant="ghost"
          size="icon"
          onClick={handleClick}
          aria-label={props.ariaLabel}
          data-modal-return-focus-default={
            props["data-modal-return-focus-default"]
          }
          class={cn(
            "h-10 p-0 border-none ring-1 ring-border shadow-sm shadow-paper",
            "hover:scale-110 hover:ring-primary hover:shadow-md hover:shadow-md",
            "bg-card hover:bg-card/95 focus:bg-card/95 transition-all group",
            // Widescreen sidebar toggle: wider button with chevron
            props.showChevron
              ? "w-14 rounded-l-full rounded-r-lg gap-0.5"
              : "w-10 rounded-full",
            props.customClass
          )}
        >
          <Icon class={iconClass()} />
          <Show when={props.showChevron === "right"}>
            <ChevronRight class="h-3 w-3 -ml-0.5 text-primary/70 group-hover:opacity-80 transition-opacity" />
          </Show>
          <Show when={props.showChevron === "left"}>
            <ChevronLeft class="h-3 w-3 -ml-0.5 text-primary/70 group-hover:opacity-80 transition-opacity" />
          </Show>
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{props.tooltip}</TooltipContent>
    </Tooltip>
  )
}

// TopBar Button Group Component
interface TopBarButtonGroupProps {
  children: JSX.Element
}

const TopBarButtonGroup: Component<TopBarButtonGroupProps> = (props) => {
  return <div class="flex items-center gap-2">{props.children}</div>
}

// ---------------------------------------------------------------------------
// Billing control: setup chip or usage popover
// ---------------------------------------------------------------------------

interface BillingTopBarControlProps {
  isWidescreen: boolean
}

const BillingTopBarControl: Component<BillingTopBarControlProps> = (props) => {
  const userQuery = useUser()
  const billingUsageQuery = useBillingUsage()
  const queryClient = useQueryClient()
  const modal = useModal()
  const [settingUpPayAsYouGo, setSettingUpPayAsYouGo] =
    createSignal<DodoPlanCode | null>(null)
  const [savingOverage, setSavingOverage] = createSignal(false)
  const [openingBillingPortal, setOpeningBillingPortal] = createSignal(false)
  const [dismissedTopupNotice, setDismissedTopupNotice] = createSignal("")

  // Native shells do not currently expose the external billing redirect here.
  if (isNativePlatform()) return null

  const billing = () =>
    userQuery.isLoading ? undefined : userQuery.data?.billing

  const formatUsd = (amount: number) =>
    new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount)
  const currentCycleUsageCents = createMemo(() => {
    const b = billing()
    if (!b) return 0
    if (!hasPayAsYouGoSetup(b)) return Math.round(b.creditBalanceUsd * 100)
    if (billingUsageQuery.isLoading) return b.overageUsedCents
    return billingUsageQuery.data?.estimatedMeterCents ?? b.overageUsedCents
  })

  const openSettingsBilling = modal.createOpenHandler(
    ModalIdEnum.settings,
    "billing"
  )

  const shouldShowBalance = createMemo(() => {
    const b = billing()
    if (!b) return false
    if (hasPendingTopup(b) && b.creditBalanceUsd <= 0) return false
    return b.creditBalanceUsd > 0 || hasPayAsYouGoSetup(b)
  })
  const topupPending = () => hasPendingTopup(billing())
  const topupNoticeKey = () =>
    billing()?.autoTopupPendingStartedAt?.toISOString() ??
    String(billing()?.autoTopupPendingAmountCents ?? "")
  const shouldShowTopupNotice = () => {
    const b = billing()
    if (!hasPendingTopup(b) || !b || b.creditBalanceUsd <= 0) return false
    return topupNoticeKey() !== dismissedTopupNotice()
  }

  const freeMessagesRemaining = () =>
    Math.max(0, billing()?.freeMessagesRemaining ?? 0)
  const freeMessagesLimit = () => billing()?.freeMessageLimit ?? 30
  const freeMessagesCritical = () => {
    const limit = freeMessagesLimit()
    if (limit <= 0) return false
    return freeMessagesRemaining() <= Math.max(3, Math.ceil(limit * 0.2))
  }
  const setupButtonLabel = () => {
    const b = billing()
    if (hasPendingTopup(b)) return "Topping up"
    if (shouldShowFreeMessageCountdown(b)) {
      return `${freeMessagesRemaining()} free left`
    }
    if (isLegacySubscription(b)) return "Pay as you go"
    if (hasPayAsYouGoSetup(b)) return "Usage"
    return "Set up billing"
  }

  const handleSetupPayAsYouGo = async (plan: DodoPlanCode) => {
    track("subscription", {
      action: "view",
      context: "pay_as_you_go_setup",
      entry: "topbar",
      plan,
    })
    const b = billing()
    if (hasPendingTopup(b)) return
    if (hasPayAsYouGoSetup(b)) {
      openSettingsBilling()
      return
    }
    setSettingUpPayAsYouGo(plan)
    try {
      const session = await createSubscriptionCheckoutSession(plan)
      window.location.href = session.checkoutUrl
    } catch {
      setSettingUpPayAsYouGo(null)
      openSettingsBilling()
    }
  }

  const handleOpenBilling = () => {
    track("subscription", {
      action: "view",
      context: "billing_settings",
      entry: "topbar",
    })
    openSettingsBilling()
  }

  const refetchBilling = () => {
    queryClient.invalidateQueries({ queryKey: ["billing-history"] })
    queryClient.invalidateQueries({ queryKey: ["billing-usage"] })
    userQuery.refetch?.()
  }

  const handleToggleStopAtZero = async (enabled: boolean) => {
    if (savingOverage()) return
    const b = billing()
    if (!hasPayAsYouGoSetup(b)) {
      openSettingsBilling()
      return
    }
    setSavingOverage(true)
    try {
      await updateOverageConfig({ enabled: !enabled })
      toast.success(enabled ? "Stop at zero is on." : "Overage is on.")
      refetchBilling()
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not update overage."
      )
    } finally {
      setSavingOverage(false)
    }
  }

  const handleManagePayAsYouGo = async () => {
    if (openingBillingPortal()) return
    const b = billing()
    if (!hasPayAsYouGoSetup(b)) {
      openSettingsBilling()
      return
    }
    setOpeningBillingPortal(true)
    try {
      const session = await createBillingPortalSession()
      window.location.href = session.url
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not open billing."
      )
      setOpeningBillingPortal(false)
    }
  }

  return (
    <Show when={billing()}>
      {(b) => (
        <Show
          when={shouldShowBalance()}
          fallback={
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={freeMessagesCritical() ? "destructive" : "default"}
                  aria-label={setupButtonLabel()}
                  class="h-9 gap-1.5 px-3"
                >
                  <Show
                    when={topupPending()}
                    fallback={
                      <Show
                        when={shouldShowFreeMessageCountdown(b())}
                        fallback={<CreditCard class="h-4 w-4" />}
                      >
                        <MessageSquare class="h-4 w-4" />
                      </Show>
                    }
                  >
                    <Loader2 class="h-4 w-4 animate-spin" />
                  </Show>
                  <Show when={props.isWidescreen} fallback={null}>
                    <span class="text-xs font-medium">
                      {setupButtonLabel()}
                    </span>
                  </Show>
                </Button>
              </PopoverTrigger>
              <PopoverPortal>
                <PopoverContent class="w-[18rem] p-0" align="end">
                  <div class="flex flex-col">
                    <div class="border-b px-4 py-3">
                      <div class="text-[0.7rem] font-medium uppercase tracking-wide text-muted-foreground">
                        Free messages
                      </div>
                      <div class="mt-1 flex items-end justify-between gap-3">
                        <div class="text-2xl font-semibold tabular-nums">
                          {freeMessagesRemaining()}
                        </div>
                        <div class="pb-1 text-xs text-muted-foreground">
                          of {freeMessagesLimit()} left
                        </div>
                      </div>
                      <p class="mt-2 text-xs leading-5 text-muted-foreground">
                        Set up usage billing when you want models, live mode,
                        and image generation after free messages.
                      </p>
                    </div>
                    <div class="px-3 py-3">
                      <MonthlyCreditPlanPicker
                        popover
                        startingPlan={settingUpPayAsYouGo()}
                        onSelectPlan={handleSetupPayAsYouGo}
                        disabled={topupPending()}
                        ariaLabel="Set up pay as you go"
                      />
                    </div>
                  </div>
                </PopoverContent>
              </PopoverPortal>
            </Popover>
          }
        >
          <Popover
            open={shouldShowTopupNotice() ? true : undefined}
            onOpenChange={(open) => {
              if (!open && shouldShowTopupNotice()) {
                setDismissedTopupNotice(topupNoticeKey())
              }
            }}
          >
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label={
                  hasPayAsYouGoSetup(b()) ? "Billing usage" : "Credit balance"
                }
                class="h-9 gap-1.5 px-3 font-mono"
              >
                <CreditCard class="h-4 w-4 text-primary" />
                <span class="text-xs">
                  {hasPayAsYouGoSetup(b())
                    ? formatUsd(currentCycleUsageCents() / 100)
                    : formatUsd(b().creditBalanceUsd)}
                </span>
              </Button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent class="w-[20rem] p-0" align="end">
                <Show
                  when={hasPendingTopup(b()) && b().creditBalanceUsd > 0}
                  fallback={
                    <div class="flex flex-col">
                      <div class="flex items-start justify-between gap-4 border-b px-4 py-3">
                        <div class="min-w-0">
                          <div class="text-[0.7rem] font-medium uppercase tracking-wide text-muted-foreground">
                            Credit balance
                          </div>
                          <p class="mt-1 text-xs leading-5 text-muted-foreground">
                            {hasPayAsYouGoSetup(b())
                              ? "Usage billing active."
                              : "No billing subscription."}
                          </p>
                        </div>
                        <div class="shrink-0 text-right text-xl font-semibold font-mono tabular-nums">
                          {hasPayAsYouGoSetup(b())
                            ? formatUsd(currentCycleUsageCents() / 100)
                            : formatUsd(b().creditBalanceUsd)}
                        </div>
                      </div>
                      <div class="flex flex-col gap-3 px-3 py-3">
                        <Show when={hasPayAsYouGoSetup(b())}>
                          <div class="flex items-center justify-between gap-3 rounded-md bg-muted/40 px-3 py-2.5">
                            <div class="min-w-0 space-y-0.5">
                              <div class="text-sm font-medium leading-none">
                                Stop at zero
                              </div>
                              <div class="text-xs text-muted-foreground">
                                {b().overageEnabled
                                  ? "Overage is currently on"
                                  : "Overage is currently off"}
                              </div>
                            </div>
                            <Switch
                              checked={!b().overageEnabled}
                              disabled={savingOverage() || topupPending()}
                              onChange={handleToggleStopAtZero}
                              aria-label="Toggle stop at zero"
                            />
                          </div>
                        </Show>
                        <Button
                          type="button"
                          size="sm"
                          variant="default"
                          onClick={handleOpenBilling}
                          class="h-9"
                        >
                          Billing settings
                        </Button>
                        <Show
                          when={hasPayAsYouGoSetup(b())}
                          fallback={
                            <div class="space-y-2 rounded-md border bg-muted/20 p-2.5">
                              <div class="flex items-center justify-between gap-2">
                                <div class="text-sm font-medium text-foreground">
                                  Usage billing
                                </div>
                                <div class="text-xs text-muted-foreground">
                                  One subscription
                                </div>
                              </div>
                              <MonthlyCreditPlanPicker
                                popover
                                startingPlan={settingUpPayAsYouGo()}
                                onSelectPlan={handleSetupPayAsYouGo}
                              />
                            </div>
                          }
                        >
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            onClick={handleManagePayAsYouGo}
                            disabled={openingBillingPortal()}
                            class="h-9"
                          >
                            <Show
                              when={openingBillingPortal()}
                              fallback="Manage pay as you go"
                            >
                              Opening...
                            </Show>
                          </Button>
                        </Show>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          onClick={() => {
                            track("subscription", {
                              action: "view",
                              context: "settings",
                              entry: "topbar_popover",
                            })
                            openSettingsBilling()
                          }}
                        >
                          Billing settings
                        </Button>
                      </div>
                    </div>
                  }
                >
                  <div class="flex flex-col gap-3">
                    <div class="flex items-start gap-3">
                      <div class="mt-0.5 rounded-full bg-primary/15 p-1.5 text-primary">
                        <Loader2 class="h-4 w-4 animate-spin" />
                      </div>
                      <div class="min-w-0">
                        <div class="font-semibold">Adding credits</div>
                        <p class="mt-1 text-sm text-muted-foreground">
                          {formatUsd(
                            (b().autoTopupPendingAmountCents ?? 0) / 100
                          )}{" "}
                          is processing. You can keep chatting while the payment
                          finishes.
                        </p>
                      </div>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => setDismissedTopupNotice(topupNoticeKey())}
                    >
                      Dismiss
                    </Button>
                  </div>
                </Show>
              </PopoverContent>
            </PopoverPortal>
          </Popover>
        </Show>
      )}
    </Show>
  )
}

export default TopBar
