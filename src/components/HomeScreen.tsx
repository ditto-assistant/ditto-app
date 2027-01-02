import PendingOnboardingSetups from "@/components/PendingOnboardingSetups"
import { useLocation } from "@solidjs/router"
import { useQueryClient } from "@tanstack/solid-query"
import {
  createEffect,
  createMemo,
  createSignal,
  Errored,
  lazy,
  Loading,
  Match,
  onCleanup,
  onSettled,
  Show,
  Switch,
} from "solid-js"
import { toast } from "@/lib/toast"
import { readerSpace } from "./reader/reader"
import ChatFeed from "@/components/ChatFeed"
import { ChatFeedErrorBoundary } from "@/components/ChatFeedErrorBoundary"
import MissingSpaceNotice from "@/components/MissingSpaceNotice"
import SovereignSpaceNotice, {
  isOwnSovereignSpace,
} from "@/components/sovereign/SovereignSpaceNotice"
import CameraModal from "@/components/modals/CameraModal"
import NativeNotificationPermissionPrompt from "@/components/NativeNotificationPermissionPrompt"
import {
  awaitingConsent,
  isShellOnboardingGate,
  useConversationalOnboarding,
  useShellOnboardingGate,
  useTermsSendState,
} from "@/components/onboarding/conversationalOnboardingState"
import TermsReadHint from "@/components/onboarding/TermsReadHint"
import OfflineHint from "@/components/OfflineHint"
import { useOnline } from "@/hooks/useOnline"
import { hasConsentedAccountHint } from "@/lib/tosConsentSnapshot"
import TermsConsentComposerHold from "@/components/onboarding/TermsConsentComposerHold"
import OnboardingBillingAsk from "@/components/onboarding/OnboardingBillingAsk"
import OnboardingGate from "@/components/onboarding/OnboardingGate"
import PageLoader from "@/components/ui/loading/PageLoader"
import { SharedAgentAccountNotice } from "@/components/agents/OwnerAccountNotice"
import SendMessage from "@/components/SendMessage"
import CodeThreadStatusBar from "@/components/CodeThreadStatusBar"
import { Eye } from "@/components/shell/AppIcons"
import { FilesDirectoryProvider } from "@/components/files/FilesDirectory"
import Shell from "@/components/shell/Shell"
import { activeGraphCanChat, useActiveGraphState } from "@/hooks/useActiveGraph"
import { isChatSurfaceActive } from "@/lib/chat/hiddenChatFeedGate"
import { isKnownPersonalPRThread } from "@/lib/codeThreads"
import { useAuth } from "@/hooks/useAuth"
import { useAIDataConsent } from "@/hooks/useAIDataConsent"
import { ModalId as ModalIdEnum, useModal } from "@/hooks/useModal"
import { useRemoteSession } from "@/hooks/useRemoteSession"
import { useThreads } from "@/hooks/useThreads"
import { useTOSCheck } from "@/hooks/useTOSCheck"
import {
  mainSurface,
  normalizeSettingsSurfaceTab,
  requestSettings,
  setSettingsSurfaceTab,
} from "@/hooks/useHomeScreen"
import { msg, T, useT } from "@/i18n"
import { CameraCaptureError } from "@/lib/cameraErrors"
import { captureNativeCameraPhoto } from "@/lib/nativeCameraCapture"
import { openNativeAppSettings } from "@/lib/nativeAppSettings"
import { isNativePlatform } from "@/lib/platform"
import { prefetchModals } from "@/lib/prefetchModals"
import { remoteSessionId } from "@/lib/remoteSessions"
import { noteSubscriptionCheckoutReturn } from "@/lib/billingHandoff"
import { settingsHeld } from "@/lib/settingsHold"

// Only on screen while this browser drives a remote session (DITTO-2802).
const ReaderSpace = lazy(() => import("./reader/ReaderSpace"))
const RemoteControlComposer = lazy(
  () => import("@/components/RemoteControlComposer")
)

export default function HomeScreen() {
  const location = useLocation()
  const t = useT()
  const modal = useModal()
  // Keep unresolved access distinct from read-only access. Writes stay blocked
  // until the workspace resolves, but the UI must not claim it is read-only
  // while the authoritative permissions query is still pending.
  const activeGraph = useActiveGraphState()
  const tosCheck = useTOSCheck()
  const showTOS = tosCheck.showTOS
  const aiDataConsent = useAIDataConsent()
  const { user } = useAuth()
  const queryClient = useQueryClient()
  // While Ditto's chat asks for consent (conversational onboarding), that
  // card records it: no composer, and no AI-consent dialog of the shell's own.
  const onboardingPhase = useConversationalOnboarding()
  const consentInChat = () => awaitingConsent(onboardingPhase())
  // The account's Terms could not be read: sends wait (DITTO-2776), so the
  // composer says why and offers Retry while it is re-read with backoff.
  const termsSendState = useTermsSendState()
  const online = useOnline()
  // Someone who agreed on this browser before keeps the composer, so a page
  // opened without a connection can still take a draft (DITTO-3871). Sends
  // stay held either way: SendMessage checks the Terms itself.
  const composerWaitsForTerms = createMemo(() => {
    const uid = user()?.uid
    return (
      termsSendState() === "error" &&
      !(uid && hasConsentedAccountHint(uid, tosCheck.tos?.version))
    )
  })
  // Offline comes first: it is why the Terms could not be read.
  const connectionHint = (className: string) => (
    <Switch>
      <Match when={!online()}>
        <OfflineHint canType={!composerWaitsForTerms()} class={className} />
      </Match>
      <Match when={termsSendState() === "error"}>
        <TermsReadHint class={className} />
      </Match>
    </Switch>
  )
  // Hold the main app shell while first-run consent/onboarding state is still
  // unresolved for an unconfirmed account so a brand-new user never sees the
  // sidebar, suggestion chips, or usage paywall before the consent gate.
  const shellGate = useShellOnboardingGate({
    gateActive: isShellOnboardingGate(OnboardingGate),
    termsAccepted: () => tosCheck.hasAccepted,
    termsError: () => Boolean(tosCheck.error),
    tosVersion: () => tosCheck.tos?.version,
  })

  // Camera modal state
  const [isCameraOpen, setIsCameraOpen] = createSignal(false)
  // Remote Control: a Router session thread whose harness runs on a linked
  // device or in Ditto Code takes turns from the thread input instead of chat.
  const { activeThreadId, sessions } = useThreads()
  const activeSession = createMemo(() =>
    sessions().find((s) => s.id === activeThreadId())
  )
  // `control()` is a query-cache projection: this component sits under the
  // app-root Suspense, so it must never read the placement resource directly.
  const controlId = createMemo(() => remoteSessionId(activeSession()))
  const remoteTarget = createMemo(() => {
    if (!isChatSurfaceActive(mainSurface())) return null
    const graph = activeGraph()
    const threadId = activeThreadId()
    const alias = controlId()
    return graph.ready && threadId && alias
      ? { threadId, graphKgId: graph.kgID, controlId: alias }
      : null
  })
  const remote = useRemoteSession(remoteTarget)
  const remoteControlled = () => !!remoteTarget()
  const [isCapturingNativeCamera, setIsCapturingNativeCamera] =
    createSignal(false)
  let imageCaptureHandlerRef: ((imageDataURL: string) => void) | null = null

  // Prefetch lazy-loaded modal chunks after app is interactive
  onSettled(() => {
    // Offline navigation benchmarks should exercise the production preload.
    if (
      import.meta.env.VITE_SIMULATOR &&
      !new URLSearchParams(window.location.search).has("simPrefetch")
    )
      return
    prefetchModals()
  })

  // Handle URL parameters for opening modals - runs once on mount
  // Uses onMount + direct URL parsing to avoid SolidJS reactive system issues
  let stopCheckoutRefresh: (() => void) | undefined
  let checkoutRefreshDisposed = false
  onCleanup(() => {
    checkoutRefreshDisposed = true
    stopCheckoutRefresh?.()
  })
  onSettled(() => {
    // Read directly from browser URL to avoid router timing issues in dev mode
    const urlParams = new URLSearchParams(window.location.search)
    const openModalParam = urlParams.get("openModal")
    const openTab = urlParams.get("openTab")
    const tokenSuccess = urlParams.get("tokenSuccess")
    const portalReturn = urlParams.get("portalReturn")
    const success = urlParams.get("success")
    // Exit early if no params to process
    if (
      !openModalParam &&
      !tokenSuccess &&
      !portalReturn &&
      success !== "true"
    ) {
      return
    }
    // Stripe Checkout returns here with success=true&session_id=…; remember it
    // briefly so Settings › Usage can offer auto-top-up once the plan is live.
    noteSubscriptionCheckoutReturn(urlParams, window.location.pathname)
    // Clear URL parameters using non-reactive history API
    window.history.replaceState({}, document.title, window.location.pathname)
    // Invalidate user cache after returning from Stripe to show updated balance/subscription
    if (portalReturn || tokenSuccess === "true" || success === "true") {
      queryClient.invalidateQueries({ queryKey: ["user", user()?.uid] })
    }
    // The payment may settle a moment after the browser is back, so one read is
    // not enough to show the new balance (DITTO-826).
    if (tokenSuccess === "true" || success === "true") {
      void import("@/lib/checkoutReturnRefresh").then(
        ({ refreshAfterCheckout }) => {
          if (!checkoutRefreshDisposed)
            stopCheckoutRefresh = refreshAfterCheckout(
              queryClient,
              () => user()?.uid
            )
        },
        // Without it the read above still ran.
        () => {}
      )
    }
    // Legacy Stripe redirects may still return here; account data was already
    // invalidated above, and the checkout UI is no longer opened in-app.
    // Handle modal opening from URL params
    // Convert string param to numeric ModalId
    const openModal =
      openModalParam !== null
        ? ModalIdEnum[openModalParam as keyof typeof ModalIdEnum]
        : undefined
    if (openModal !== undefined) {
      if (openModal === ModalIdEnum.settings) {
        const settingsTab = normalizeSettingsSurfaceTab(openTab)
        if (settingsTab) {
          setSettingsSurfaceTab(settingsTab)
        }
        requestSettings()
      } else {
        const openModalHandler = modal.createOpenHandler(openModal)
        openModalHandler()
      }
    }
  })

  // Refresh the mobile viewport after an update. Update announcements and
  // release notes are owned by the shared notification drawer.
  onSettled(() => {
    const forceReloadLazy = localStorage.getItem("force-reload-lazy") === "true"
    if (forceReloadLazy) {
      localStorage.removeItem("force-reload-lazy")

      // Force aggressive viewport recalculation after PWA update
      // Critical for mobile PWA where viewport might not recalculate properly
      // Dispatch events multiple times to ensure browser settles
      const timeouts = [100, 500, 1000, 2000]
      timeouts.forEach((delay) => {
        setTimeout(() => {
          window.dispatchEvent(new Event("resize"))
          window.dispatchEvent(new Event("orientationchange"))
          if ("visualViewport" in window && window.visualViewport) {
            window.visualViewport.dispatchEvent(new Event("resize"))
          }
          // Force layout recalculation
          void (document.body.offsetHeight + window.innerHeight)
        }, delay)
      })

      // Retire the old handoff flag. Its value was the pre-update version;
      // UpdateNotification publishes the installed version after boot instead.
      localStorage.removeItem("show-whats-new-version")
    }
  })

  createEffect(
    () =>
      !showTOS() &&
      !consentInChat() &&
      !tosCheck.loading &&
      tosCheck.hasAccepted &&
      !aiDataConsent.isPromptOpen() &&
      !aiDataConsent.isLoading() &&
      !aiDataConsent.hasAccepted(),
    (needsConsent) => {
      if (needsConsent)
        void aiDataConsent.ensureAIDataConsent("post_tos", { passive: true })
    }
  )

  const consentPending = () =>
    showTOS() ||
    tosCheck.loading ||
    !tosCheck.hasAccepted ||
    aiDataConsent.isPromptOpen() ||
    aiDataConsent.isLoading() ||
    !aiDataConsent.hasAccepted()

  const readerKey = createMemo(
    () => {
      const kg = readerSpace(activeGraph())
      const uid = user()?.uid
      return kg &&
        uid &&
        ["chat", "new-chat"].includes(mainSurface()) &&
        !consentPending() &&
        !consentInChat() &&
        termsSendState() === "accepted"
        ? { uid, kg }
        : null
    },
    { equals: (prev, next) => prev?.uid === next?.uid && prev?.kg === next?.kg }
  )
  const handleNativeCameraOpen = async () => {
    if (isCapturingNativeCamera()) return

    setIsCapturingNativeCamera(true)
    try {
      const imageDataURL = await captureNativeCameraPhoto()
      if (imageDataURL) handleCaptureImage(imageDataURL)
    } catch (error) {
      if (error instanceof CameraCaptureError) {
        const toastOptions = error.info.canOpenSettings
          ? {
              action: {
                label: t(msg("Open Settings")),
                onClick: () => {
                  void openNativeAppSettings()
                },
              },
              duration: 10_000,
            }
          : undefined
        toast.error(error.info.title, {
          description: error.info.message,
          ...toastOptions,
        })
      } else {
        console.error("Native camera capture failed:", error)
        toast.error(t(msg("Camera error")), {
          description: t(msg("Failed to access camera. Please try again.")),
        })
      }
    } finally {
      setIsCapturingNativeCamera(false)
    }
  }

  const handleCameraOpen = () => {
    if (isNativePlatform()) {
      void handleNativeCameraOpen()
      return
    }

    setIsCameraOpen(true)
  }

  const handleCameraClose = () => {
    setIsCameraOpen(false)
  }

  const handleCaptureImage = (imageDataURL: string) => {
    // Forward the capture to SendMessage's handler
    if (imageCaptureHandlerRef) {
      imageCaptureHandlerRef(imageDataURL)
    }
  }

  return (
    <>
      <OnboardingGate />

      <Switch fallback={<PageLoader />}>
        <Match when={shellGate() === "open"}>
          <FilesDirectoryProvider>
            <Shell
              landOnMobileHome={!readerKey()}
              readerKey={readerKey()?.kg}
              chatFeed={
                <Show
                  when={readerKey()}
                  keyed
                  fallback={
                    <div class="flex h-full min-h-0 flex-col">
                      <Show
                        when={
                          isChatSurfaceActive(mainSurface())
                            ? activeThreadId()
                            : undefined
                        }
                      >
                        {(threadId) => (
                          <CodeThreadStatusBar threadId={threadId()} />
                        )}
                      </Show>
                      {/* Each one links to /onboarding, out of the setup chat:
                      not while it holds (DITTO-2778). */}
                      <Show
                        when={
                          (location.pathname === "/" ||
                            location.pathname === "/chat" ||
                            location.pathname === "/chats" ||
                            (location.pathname.startsWith("/chat/") &&
                              !/^\/chat\/archive(?:\/|$)/.test(
                                location.pathname
                              ))) &&
                          !settingsHeld()
                        }
                      >
                        <div class="shrink-0 px-4">
                          <PendingOnboardingSetups />
                        </div>
                      </Show>
                      <div class="min-h-0 flex-1">
                        <ChatFeedErrorBoundary
                          outsideChat={
                            mainSurface() !== "chat" &&
                            mainSurface() !== "new-chat"
                          }
                          personalPR={
                            mainSurface() === "chat" &&
                            isKnownPersonalPRThread(
                              user()?.uid,
                              activeThreadId()
                            )
                          }
                          resetKey={`${activeGraph().alias ?? ""}:${activeGraph().kgID ?? ""}:${activeGraph().status}:${activeThreadId() ?? ""}:${mainSurface()}`}
                        >
                          <ChatFeed
                            canSendSovereign={
                              !consentInChat() &&
                              termsSendState() === "accepted" &&
                              activeGraphCanChat(activeGraph())
                            }
                            sendMessage={
                              <Switch>
                                <Match
                                  when={
                                    consentInChat() ||
                                    termsSendState() === "owed"
                                  }
                                >
                                  <TermsConsentComposerHold class="flex w-full flex-wrap items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground" />
                                </Match>
                                <Match when={composerWaitsForTerms()}>
                                  {connectionHint(
                                    "flex w-full items-center justify-center gap-1 border-t border-border px-3 py-3 text-sm text-muted-foreground"
                                  )}
                                </Match>
                                <Match
                                  when={activeGraph().status === "loading"}
                                >
                                  <div class="flex w-full items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground">
                                    <span>
                                      <T>Loading workspace…</T>
                                    </span>
                                  </div>
                                </Match>
                                <Match
                                  when={activeGraph().status === "missing"}
                                >
                                  <MissingSpaceNotice />
                                </Match>
                                <Match when={!activeGraph().ready}>
                                  <div class="flex w-full items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground">
                                    <Eye class="h-4 w-4 shrink-0" />
                                    <span>
                                      <T>
                                        This workspace is unavailable. Switch to
                                        another Workspace to chat.
                                      </T>
                                    </span>
                                  </div>
                                </Match>
                                <Match when={remoteControlled()}>
                                  <Errored
                                    fallback={
                                      <div
                                        class="flex w-full items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground"
                                        role="alert"
                                      >
                                        <T>
                                          Couldn't load remote control. Reload
                                          to try again.
                                        </T>
                                      </div>
                                    }
                                  >
                                    <Loading
                                      fallback={
                                        <div
                                          class="min-h-14 w-full border-t border-border"
                                          aria-hidden="true"
                                        />
                                      }
                                    >
                                      <RemoteControlComposer
                                        threadId={activeThreadId() ?? ""}
                                        controlId={controlId() ?? ""}
                                        session={activeSession()}
                                        remote={remote}
                                      />
                                    </Loading>
                                  </Errored>
                                </Match>
                                <Match
                                  when={isOwnSovereignSpace(activeGraph())}
                                >
                                  <SovereignSpaceNotice />
                                </Match>
                                <Match
                                  when={!activeGraphCanChat(activeGraph())}
                                >
                                  <div class="flex w-full items-center justify-center gap-2 border-t border-border px-3 py-3 text-sm text-muted-foreground">
                                    <Eye class="h-4 w-4 shrink-0" />
                                    <span>
                                      <T>
                                        This is a read-only workspace. Open
                                        Memories in the sidebar to browse it, or
                                        switch to one of your own Workspaces to
                                        chat.
                                      </T>
                                    </span>
                                  </div>
                                </Match>
                                <Match when={activeGraphCanChat(activeGraph())}>
                                  <div
                                    style={{
                                      display: isCameraOpen()
                                        ? "none"
                                        : "block",
                                    }}
                                  >
                                    <OnboardingBillingAsk
                                      personal={activeGraph().kgID === ""}
                                    />
                                    <SharedAgentAccountNotice class="px-4 pb-2" />
                                    <SendMessage
                                      onCameraOpen={handleCameraOpen}
                                      onImageCapture={(handler) => {
                                        imageCaptureHandlerRef = handler
                                      }}
                                    />
                                    {/* Below: the composer's own bar opens upwards over whatever is above it. */}
                                    {connectionHint(
                                      "px-3 pt-2 pb-1 text-center text-xs text-muted-foreground"
                                    )}
                                  </div>
                                </Match>
                              </Switch>
                            }
                          />
                        </ChatFeedErrorBoundary>
                      </div>
                    </div>
                  }
                >
                  {(scope) => (
                    <ReaderSpace
                      kg={scope.kg}
                      uid={scope.uid}
                      label={activeGraph().label}
                    />
                  )}
                </Show>
              }
            />
          </FilesDirectoryProvider>
        </Match>
        <Match when={shellGate() === "modal"}>
          <main class="flex-1 bg-background" data-testid="consent-gate" />
        </Match>
      </Switch>

      <CameraModal
        isOpen={isCameraOpen()}
        onClose={handleCameraClose}
        onCapture={handleCaptureImage}
      />

      <NativeNotificationPermissionPrompt
        enabled={!!user()?.uid && !consentPending()}
      />
    </>
  )
}
