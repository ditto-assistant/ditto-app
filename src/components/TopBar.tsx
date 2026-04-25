import {
  ArrowLeft,
  Brain,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  LucideIcon,
  Menu,
  Pencil,
  Plus,
  Search,
} from "lucide-solid"
import { Component, createMemo, createSignal, JSX, Show } from "solid-js"
import { Portal } from "solid-js/web"
import QuickSearch from "@/components/QuickSearch"
import { useTheme } from "@/components/theme-provider"
import { Button } from "@/components/ui/button"
import {
  Popover,
  PopoverContent,
  PopoverPortal,
  PopoverTrigger,
} from "@/components/ui/popover"
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip"
import { isHomeVisible, requestHome } from "@/hooks/useHomeScreen"
import { useMediaQuery } from "@/hooks/useMediaQuery"
import { useMemoryNetwork } from "@/hooks/useMemoryNetwork"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useSettingsSidebar } from "@/hooks/useSettingsSidebar"
import { useThreads } from "@/hooks/useThreads"
import { useUser } from "@/hooks/useUser"
import { createHotkey } from "@tanstack/solid-hotkeys"
import { track } from "@/lib/analytics"
import { getPlatformInfo, isNativePlatform } from "@/lib/platform"
import { withScrollPreservation } from "@/lib/scroll-preservation"
import { openStripeCheckout } from "@/lib/stripeActions"
import { cn } from "@/lib/utils"

const { isMac, modKey } = getPlatformInfo()

// Main TopBar Component - Fixed height, no audio controls (moved to AudioControlsOverlay)
const TopBar: Component = () => {
  const { effectiveTheme } = useTheme()
  const isWidescreen = useMediaQuery("(min-width: 1280px)")
  const { sidebarOpen, setSidebarOpen } = useMemoryNetwork()
  const { setMobileDrawerOpen } = useSettingsSidebar()
  const modal = useModal()
  const { activeThreadId, setActiveThreadId, sessions, setEditingSession } =
    useThreads()
  const [searchOpen, setSearchOpen] = createSignal(false)
  let searchButtonRef: HTMLButtonElement | undefined

  const activeSession = createMemo(() => {
    const id = activeThreadId()
    if (!id) return null
    return sessions().find((s) => s.id === id) ?? null
  })
  const activeThreadName = () => activeSession()?.title || "Thread"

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

  const handleNewThread = () => {
    track("threads", { action: "open_create", entry: "topbar" })
    setEditingSession(null)
    modal.createOpenHandler(ModalIdEnum.newThread)()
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
      modal.createOpenHandler(ModalIdEnum.memories)()
    }
  }

  // Search button handler: open quick search modal
  const handleSearchClick = () => {
    track("search", { action: "view", entry: "nav" })
    setSearchOpen(true)
  }

  // Global keyboard shortcuts via TanStack Hotkeys.
  // Search/help stay out of text inputs, while settings/new-thread remain available during typing.
  createHotkey("Mod+K", () => setSearchOpen((open) => !open), {
    ignoreInputs: true,
  })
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
        "top-bar w-full backdrop-blur-md border-b border-border/50",
        "px-4 py-4 relative z-10"
        // No transition or height changes - fixed height to prevent layout shift
      )}
      style={{
        background:
          effectiveTheme() === "light"
            ? "linear-gradient(135deg, rgba(100, 120, 200, 0.08) 0%, rgba(60, 180, 120, 0.08) 50%, rgba(200, 160, 50, 0.08) 100%), rgba(255, 255, 255, 0.95)"
            : "rgba(18, 18, 18, 0.9)",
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
            iconClass="h-5 w-5 text-black dark:text-green-400 group-hover:text-gray-800 dark:group-hover:text-green-300 transition-colors"
          />
          <Show when={isWidescreen()}>
            <TopBarIconButton
              icon={Plus}
              tooltip={`New thread (${isMac ? "⌥" : "Alt+"}N)`}
              onClick={handleNewThread}
              ariaLabel="Create new thread"
              iconClass="h-5 w-5 text-black dark:text-emerald-400 group-hover:text-gray-800 dark:group-hover:text-emerald-300 transition-colors"
            />
          </Show>
        </TopBarButtonGroup>

        {/* Center - Brand / Thread indicator */}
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
                      <ArrowLeft class="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                    <div class="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-muted/60 border border-border/50">
                      <img
                        src="/icons/clear/ditto-icon-192x192.png"
                        alt="Ditto logo"
                        class="h-5 w-5"
                      />
                      <span class="text-sm font-medium text-foreground">
                        Main Thread
                      </span>
                    </div>
                  </div>
                }
              >
                {/* Branded header when home screen is showing */}
                <img
                  src="/assets/logos/heyditto-icon-words-128.png"
                  alt="Hey Ditto"
                  class="h-8"
                />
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
                    aria-label="Back to main thread"
                  >
                    <ArrowLeft class="h-3.5 w-3.5 text-muted-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Back to main</TooltipContent>
              </Tooltip>
              {/* Thread badge */}
              <div class="flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary/10 border border-primary/20">
                <img
                  src="/icons/clear/ditto-icon-192x192.png"
                  alt=""
                  class="h-5 w-5"
                />
                <span class="text-sm font-medium text-primary truncate max-w-[120px] sm:max-w-[200px]">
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
                    aria-label="Edit thread"
                  >
                    <Pencil class="h-3 w-3 text-muted-foreground" />
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">Edit thread</TooltipContent>
              </Tooltip>
            </div>
          </Show>
        </div>

        {/* Right - Search + Memories (Brain hidden on narrow screens) */}
        <TopBarButtonGroup>
          <TopBarIconButton
            icon={Search}
            tooltip={`Search (${modKey}K)`}
            onClick={handleSearchClick}
            ariaLabel="Search memories"
            buttonRef={(el) => {
              searchButtonRef = el
            }}
            iconClass="h-5 w-5 text-black dark:text-amber-400 group-hover:text-gray-800 dark:group-hover:text-amber-300 transition-colors"
          />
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
              iconClass="h-5 w-5 text-black dark:text-cyan-400 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors"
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
          anchorRef={searchButtonRef}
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
            "h-10 p-0 border-none ring-1 ring-blue-500/70 shadow-sm shadow-blue-500/50",
            "hover:scale-110 hover:ring-blue-500 hover:shadow-md hover:shadow-blue-500/80",
            "transition-all group",
            "bg-white dark:bg-transparent hover:bg-white/90 dark:hover:bg-transparent focus:bg-white/90 dark:focus:bg-transparent",
            // Widescreen sidebar toggle: wider button with chevron
            props.showChevron
              ? "w-14 rounded-l-full rounded-r-lg gap-0.5"
              : "w-10 rounded-full"
          )}
        >
          <Icon class={iconClass()} />
          <Show when={props.showChevron === "right"}>
            <ChevronRight class="h-3 w-3 -ml-0.5 text-black/60 dark:text-cyan-400/70 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors" />
          </Show>
          <Show when={props.showChevron === "left"}>
            <ChevronLeft class="h-3 w-3 -ml-0.5 text-black/60 dark:text-cyan-400/70 group-hover:text-gray-800 dark:group-hover:text-cyan-300 transition-colors" />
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
// Billing control: "Set up billing" chip or credit balance popover
// ---------------------------------------------------------------------------

interface BillingTopBarControlProps {
  isWidescreen: boolean
}

const BillingTopBarControl: Component<BillingTopBarControlProps> = (props) => {
  const userQuery = useUser()
  const modal = useModal()

  // Never render on native platforms; Stripe is web-only.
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

  const openSettingsBilling = modal.createOpenHandler(
    ModalIdEnum.settings,
    "general"
  )
  const openTopUpModal = modal.createOpenHandler(ModalIdEnum.tokenCheckout)

  // Free tier users get a "Add credits" nudge once they've used 80% of their
  // daily message allotment so they don't hit the 429 limit cold.
  const isApproachingDailyLimit = createMemo(() => {
    const b = billing()
    if (!b) return false
    if (b.mode !== "free") return false
    const limit = b.dailyMessageLimit ?? 0
    if (limit <= 0) return false
    const used = b.dailyMessagesUsed ?? 0
    return used >= limit * 0.8
  })

  const handleSetupBilling = async () => {
    track("subscription", {
      action: "view",
      context: "checkout",
      entry: "topbar",
    })
    // Prefer the in-app TopUpModal when available; fall back to the hosted
    // Checkout for users where Stripe Elements can't load (e.g. missing key).
    if (import.meta.env.VITE_STRIPE_PUBLISHABLE_KEY) {
      openTopUpModal()
      return
    }
    await openStripeCheckout()
  }

  const handleAddCredits = () => {
    track("subscription", {
      action: "view",
      context: "topup_modal",
      entry: "topbar_threshold",
    })
    openTopUpModal()
  }

  return (
    <Show when={billing()}>
      {(b) => (
        <Show
          when={b().hasPaymentMethod}
          fallback={
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  type="button"
                  size="sm"
                  variant={
                    isApproachingDailyLimit() ? "destructive" : "default"
                  }
                  onClick={
                    isApproachingDailyLimit()
                      ? handleAddCredits
                      : handleSetupBilling
                  }
                  aria-label={
                    isApproachingDailyLimit() ? "Add credits" : "Set up billing"
                  }
                  class="h-9 gap-1.5 px-3"
                >
                  <CreditCard class="h-4 w-4" />
                  <Show when={props.isWidescreen} fallback={null}>
                    <span class="text-xs font-medium">
                      {isApproachingDailyLimit()
                        ? "Add credits"
                        : "Set up billing"}
                    </span>
                  </Show>
                </Button>
              </TooltipTrigger>
              <TooltipContent side="bottom">
                <Show
                  when={isApproachingDailyLimit()}
                  fallback="Set up billing to unlock every model"
                >
                  You're close to today's limit — add credits to keep going.
                </Show>
              </TooltipContent>
            </Tooltip>
          }
        >
          <Popover>
            <PopoverTrigger asChild>
              <Button
                type="button"
                variant="outline"
                size="sm"
                aria-label="Credit balance"
                class="h-9 gap-1.5 px-3 font-mono"
              >
                <CreditCard class="h-4 w-4 text-primary" />
                <span class="text-xs">{formatUsd(b().creditBalanceUsd)}</span>
              </Button>
            </PopoverTrigger>
            <PopoverPortal>
              <PopoverContent class="w-64 p-3" align="end">
                <div class="flex flex-col gap-2">
                  <div>
                    <div class="text-xs uppercase tracking-wide text-muted-foreground">
                      Credit balance
                    </div>
                    <div class="text-lg font-semibold font-mono">
                      {formatUsd(b().creditBalanceUsd)}
                    </div>
                    <p class="text-xs text-muted-foreground mt-1">
                      Remaining credits. Auto top-up is{" "}
                      {b().autoTopupEnabled ? "on" : "off"}.
                    </p>
                  </div>
                  <div class="flex flex-col gap-1.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      onClick={handleAddCredits}
                    >
                      Add credits
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => {
                        track("subscription", {
                          action: "view",
                          context: "settings",
                          entry: "topbar_popover",
                        })
                        openSettingsBilling()
                      }}
                    >
                      Manage billing
                    </Button>
                  </div>
                </div>
              </PopoverContent>
            </PopoverPortal>
          </Popover>
        </Show>
      )}
    </Show>
  )
}

export default TopBar
