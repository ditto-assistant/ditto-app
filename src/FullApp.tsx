import { Route, Router } from "@solidjs/router"
import { Briefcase, Image, UserCheck } from "lucide-solid"
import {
  Component,
  createEffect,
  JSX,
  lazy,
  Match,
  onMount,
  Show,
  Suspense,
  Switch,
} from "solid-js"
import ComposeModal from "@/components/modals/ComposeModal"
import NativeNotificationsController from "@/components/NativeNotificationsController"
import { GraphParamProvider } from "@/hooks/activeGraphParam"
import KeyboardShortcutsModal from "@/components/modals/KeyboardShortcutsModal"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import Modal from "@/components/modals/Modal"
import SubjectModal from "@/components/modals/SubjectModal"
import PersonalitySkeleton from "@/components/modals/skeletons/PersonalitySkeleton"
import { RouterErrorBoundary } from "@/components/RouterErrorBoundary"
import AppSkeleton from "@/components/skeletons/AppSkeleton"
import PageLoader from "@/components/ui/loading/PageLoader"
import WhatsNew from "@/components/WhatsNew/WhatsNew"
import LiveMode from "@/components/LiveMode"
import FeedbackCommentModalHost from "@/components/chat-message/FeedbackCommentModalHost"
import { BookmarkProvider } from "@/contexts/BookmarkContext"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { ChatSocketProvider } from "@/contexts/ChatSocketContext"
import { LiveModeProvider } from "@/contexts/LiveModeContext"
import AuthenticatedRoute from "@/hooks/AuthenticatedRoute"
import { ImageViewerProvider } from "@/hooks/useImageViewer"
import {
  MemoryLinkHandler,
  MemoryNodeViewerProvider,
} from "@/hooks/useMemoryNodeViewer"
import { ModalId, ModalProvider, ModalRegistry } from "@/hooks/useModal"
import { useAuth } from "@/hooks/useAuth"
import { useRegionStatus } from "@/hooks/useRegionStatus"
import {
  shouldBypassV2Access,
  useV2Access,
  v2DoorEmail,
} from "@/hooks/useV2Waitlist"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { SettingsSidebarProvider } from "@/hooks/useSettingsSidebar"
import { ThreadProvider, useThreads } from "@/hooks/useThreads"
import { NewThreadModal } from "@/components/threads/NewThreadModal"
import { NewAgentModal } from "@/components/agent-tasks/NewAgentModal"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { LazyShow } from "@/lib/LazyShow"
import Layout from "@/components/ui/Layout"
import { AIDataConsentProvider } from "@/hooks/useAIDataConsent"
import { ConversationProvider } from "@/hooks/useConversationHistory"
import HomeScreen from "@/components/HomeScreen"
import ViewUrlSync from "@/components/ViewUrlSync"
import { ErrorActionHost } from "@/lib/errors/ErrorActionHost"
import { installDevMainContentGuard } from "@/lib/devMainContentGuard"
import { TimezoneSync } from "@/hooks/useTimezoneSync"
import { markAppRenderHealthy, queryClient } from "@/lib/queryClient"
import { markAppBooted } from "@/lib/updateService"
import { installSimulatorControls } from "@/simulator/simulatorControls"
import { installSimulatorScrollProbe } from "@/simulator/simulatorScrollProbe"
import { installSimulatorSnapshotController } from "@/simulator/snapshotController"

const Login = lazy(() => import("@/components/Login"))
const V2WaitlistScreen = lazy(() => import("@/components/v2/V2WaitlistScreen"))
const DeviceAuth = lazy(() => import("@/screens/DeviceAuth"))
const CLIAuth = lazy(() => import("@/screens/CLIAuth"))
const OAuthConsent = lazy(() => import("@/screens/OAuthConsent"))
const GoogleOAuthCallback = lazy(() => import("@/screens/GoogleOAuthCallback"))
const GitHubOAuthCallback = lazy(() => import("@/screens/GitHubOAuthCallback"))
const SlackOAuthCallback = lazy(() => import("@/screens/SlackOAuthCallback"))
const DiscordOAuthCallback = lazy(
  () => import("@/screens/DiscordOAuthCallback")
)
const DiscordLinkScreen = lazy(() => import("@/screens/DiscordLinkScreen"))
const SlackLinkScreen = lazy(() => import("@/screens/SlackLinkScreen"))
const ConnectorOAuthCallback = lazy(
  () => import("@/screens/ConnectorOAuthCallback")
)
const RegionBlocked = lazy(() => import("@/screens/RegionBlocked"))
const MCPSettings = lazy(() => import("@/screens/MCPSettings"))
const OpenClawConnect = lazy(() => import("@/screens/OpenClawConnect"))
const HermesConnect = lazy(() => import("@/screens/HermesConnect"))
const ClaudeConnect = lazy(() => import("@/screens/ClaudeConnect"))
const AgentClaim = lazy(() => import("@/screens/AgentClaim"))
const AppInviteAccept = lazy(() => import("@/screens/AppInviteAccept"))
const CompanyInviteAccept = lazy(() => import("@/screens/CompanyInviteAccept"))
const TryoutAccept = lazy(() => import("@/screens/TryoutAccept"))
const GraphTransfers = lazy(() => import("@/screens/GraphTransfers"))
const KgKeyClaim = lazy(() => import("@/screens/KgKeyClaim"))
const AppConsent = lazy(() => import("@/screens/AppConsent"))
const OnboardingScreen = lazy(
  () => import("@/components/onboarding/OnboardingScreen")
)

const PersonalitySkeletonModal = () => {
  const t = useT()
  return (
    <Modal
      id={ModalId.personalityAssessments}
      title={t(msg("Ditto's Personality"))}
      icon={<UserCheck class="h-5 w-5 text-purple-500" />}
    >
      <PersonalitySkeleton />
    </Modal>
  )
}

const ImageViewerSkeletonModal = () => {
  const t = useT()
  return (
    <Modal
      id={ModalId.imageViewer}
      title={t(msg("Image Preview"))}
      headerRightContent={
        <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
      }
    >
      <div class="flex flex-col h-full items-center justify-center p-4 min-h-[400px]">
        <div class="relative w-full max-w-md aspect-square bg-muted/60 rounded-lg animate-skeleton-pulse flex items-center justify-center">
          <Image class="h-16 w-16 text-muted-foreground/40" />
        </div>
        <div class="flex gap-2 mt-4">
          <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
          <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
          <div class="h-9 w-9 bg-muted/60 rounded animate-skeleton-pulse" />
        </div>
      </div>
    </Modal>
  )
}

const ArtifactsSkeletonModal = () => {
  const t = useT()
  return (
    <Modal
      id={ModalId.artifacts}
      title={t(msg("Files"))}
      icon={<Briefcase class="h-5 w-5 text-primary" />}
      initialSize={{ width: 1120, height: 760 }}
      fullScreen={true}
    >
      <div
        class="flex h-full min-h-[400px] flex-col gap-4 p-4"
        aria-hidden="true"
      >
        <div class="h-10 w-full animate-skeleton-pulse rounded bg-muted/60" />
        <div class="grid min-h-0 flex-1 gap-4 md:grid-cols-[240px_minmax(0,1fr)]">
          <div class="animate-skeleton-pulse rounded bg-muted/45" />
          <div class="animate-skeleton-pulse rounded bg-muted/60" />
        </div>
      </div>
    </Modal>
  )
}

const modalRegistry: ModalRegistry = {
  [ModalId.imageViewer]: {
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/ImageViewer")}
        fallback={<ImageViewerSkeletonModal />}
      >
        {(ImageViewer) => <ImageViewer />}
      </LazyShow>
    ),
  },
  [ModalId.memoryNodeViewer]: {
    component: () => <MemoryNodeModal />,
  },
  [ModalId.subjectViewer]: {
    component: () => <SubjectModal />,
  },
  [ModalId.personalityAssessments]: {
    component: () => (
      <LazyShow
        load={() =>
          import("@/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay")
        }
        fallback={<PersonalitySkeletonModal />}
      >
        {(PersonalityOverlay) => <PersonalityOverlay />}
      </LazyShow>
    ),
  },
  [ModalId.whatsNew]: {
    component: () => <WhatsNew />,
  },
  [ModalId.artifacts]: {
    component: () => (
      <LazyShow
        load={() => import("@/components/ArtifactsModal")}
        fallback={<ArtifactsSkeletonModal />}
        cacheKey="artifacts-modal"
      >
        {(ArtifactsModal) => <ArtifactsModal />}
      </LazyShow>
    ),
  },
  [ModalId.newThread]: {
    component: () => <NewThreadModal />,
  },
  [ModalId.keyboardShortcuts]: {
    component: () => <KeyboardShortcutsModal />,
  },
  [ModalId.newAgent]: {
    component: () => <NewAgentModal />,
  },
}

/**
 * Region gate for authenticated routes.
 * Tier 1 blocked users see RegionBlocked page.
 * Everyone else passes through — Tier 2 model filtering is handled server-side.
 */
const RegionGate: Component<{ children: JSX.Element }> = (props) => {
  const region = useRegionStatus()

  let hasTracked = false
  createEffect(() => {
    if (hasTracked || region.isLoading) return
    hasTracked = true
    if (region.isBlocked) {
      track("Region Blocked", { country: region.countryCode })
    }
  })

  return (
    <Show
      when={!region.isBlocked}
      fallback={
        <Suspense fallback={<PageLoader />}>
          <RegionBlocked />
        </Suspense>
      }
    >
      {props.children}
    </Show>
  )
}

/**
 * V2AccessGate decides which of three screens the visitor gets.
 *
 * The waitlist is now the DEFAULT — it renders before sign-in, so the door is
 * the first thing an unknown visitor meets. Order matters here:
 *
 *   signed in      -> the per-user flag decides (app, or waitlist if revoked)
 *   door cleared   -> render children, which is AuthenticatedRoute -> /login
 *   otherwise      -> the waitlist, where they type an address
 *
 * The signed-in branch keeps "resolving" distinct from "waitlisted" so a cold
 * load holds the ordinary AppSkeleton until the flag is actually known; the
 * fail-closed `useFeature` helper would flash the waitlist at granted users on
 * every load.
 *
 * The door is convenience state, NOT an entitlement. Someone who forges it
 * reaches a login form, which is public. The authenticated branch above is
 * still the real gate, and it runs against the verified account.
 */
const V2AccessGate: Component<{ children: JSX.Element }> = (props) => {
  const access = useV2Access()
  const { user, isLoading: isAuthLoading } = useAuth()
  const localDevBypass = shouldBypassV2Access()

  const signedIn = () => !isAuthLoading() && !!user()

  return (
    <Suspense fallback={<AppSkeleton />}>
      <Switch fallback={<V2WaitlistScreen />}>
        {/* Still establishing who this is — show the ordinary skeleton rather
          than flashing the door at someone who is already signed in. */}
        <Match when={isAuthLoading()}>
          <AppSkeleton />
        </Match>
        <Match when={signedIn() && access() === "resolving"}>
          <AppSkeleton />
        </Match>
        <Match when={signedIn() && access() === "granted"}>
          {props.children}
        </Match>
        <Match when={signedIn() && access() === "waitlisted"}>
          <V2WaitlistScreen />
        </Match>
        {/* Not signed in, but this browser already cleared the door: let the
          route through so AuthenticatedRoute can send them to /login. */}
        <Match when={!signedIn() && (localDevBypass || !!v2DoorEmail())}>
          {props.children}
        </Match>
      </Switch>
    </Suspense>
  )
}

const FullApp = () => {
  // Reaching FullApp means the app rendered past the root error boundary without
  // crashing, so any prior persisted-cache poison is gone — release the one-shot
  // recovery guard so a future unrelated crash can also self-heal once.
  onMount(() => {
    markAppRenderHealthy()
    // Tells the update service the cached build actually renders, which is
    // what keeps a waiting update a PROMPT rather than an unconsented rescue
    // reload. Without this signal the boot watchdog assumes the build is
    // broken and activates the update by itself.
    markAppBooted()
    // Dev/simulator-only #main-content remount reporter (the AGENTS.md
    // MutationObserver check, shipped instead of pasted). FullApp mounts once,
    // above the app-wide Suspense boundary, and #root already exists here —
    // so the observer survives every suspension it is meant to catch. The
    // static gate below is replaced at build time, so production builds
    // tree-shake the call and the module.
    if (import.meta.env.DEV || import.meta.env.MODE === "simulator") {
      installDevMainContentGuard()
    }
  })

  return (
    <ImageViewerProvider>
      <SettingsSidebarProvider>
        <ThreadProvider>
          <ConversationProvider>
            <AIDataConsentProvider>
              <ChatSocketProvider>
                <LiveModeProvider>
                  <ComposeProvider>
                    <ReadAloudProvider>
                      <MemoryNodeViewerProvider>
                        <ModalProvider registry={modalRegistry}>
                          <BookmarkProvider>
                            <SimulatorSnapshotController />
                            <NativeNotificationsController />
                            <TimezoneSync />
                            <MemoryLinkHandler />
                            <ComposeModal />
                            <Router>
                              <Route
                                path="/"
                                component={(props) => (
                                  <RouterErrorBoundary>
                                    <GraphParamProvider>
                                      {props.children}
                                    </GraphParamProvider>
                                  </RouterErrorBoundary>
                                )}
                              >
                                {/* One route, two paths: /signup renders the
                                    same component in create-account mode and
                                    toggling modes never remounts the card. */}
                                <Route
                                  path={["/login", "/signup"]}
                                  component={() => (
                                    <Layout class="login-layout">
                                      <Suspense fallback={<PageLoader />}>
                                        <Login />
                                      </Suspense>
                                    </Layout>
                                  )}
                                />
                                <Route
                                  path="/onboarding"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute signedOutPath="/signup">
                                        <OnboardingScreen />
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/device"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      {/* v2's door already qualified this visitor, so a signed-out
                                        session means an existing user: send them to Sign in,
                                        not Create account (main's default). */}
                                      <AuthenticatedRoute signedOutPath="/login">
                                        <Layout class="device-auth-layout">
                                          <DeviceAuth />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/cli-auth"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <Layout class="device-auth-layout">
                                          <CLIAuth />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/google/callback"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <GoogleOAuthCallback />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/github/callback"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <GitHubOAuthCallback />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/slack/callback"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <SlackOAuthCallback />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/discord/callback"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <DiscordOAuthCallback />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/connect/slack-link"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <SlackLinkScreen />
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/connect/oauth/:provider"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <ConnectorOAuthCallback />
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/connect/discord-link"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <DiscordLinkScreen />
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/oauth/consent"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <Layout class="oauth-consent-layout">
                                        <OAuthConsent />
                                      </Layout>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/mcp"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <MCPSettings />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/mcp/newkey"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <MCPSettings autoOpenCreate />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/agent/claim"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <Layout class="device-auth-layout">
                                          <AgentClaim />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/apps/invite/:token"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <Layout class="device-auth-layout">
                                          <AppInviteAccept />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/companies/join/:token"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <Layout class="device-auth-layout">
                                          <CompanyInviteAccept />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/apps/tryout/:token"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <Layout class="device-auth-layout">
                                          <TryoutAccept />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/graphs/transfers"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <Layout class="device-auth-layout">
                                          <GraphTransfers />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/kg/claim/:token"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <AuthenticatedRoute>
                                        <Layout class="device-auth-layout">
                                          <KgKeyClaim />
                                        </Layout>
                                      </AuthenticatedRoute>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/apps/consent/:id"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <Layout class="oauth-consent-layout">
                                        <AppConsent />
                                      </Layout>
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/connect/openclaw"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <OpenClawConnect />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/connect/hermes"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <HermesConnect />
                                    </Suspense>
                                  )}
                                />
                                <Route
                                  path="/connect/claude"
                                  component={() => (
                                    <Suspense fallback={<PageLoader />}>
                                      <ClaudeConnect />
                                    </Suspense>
                                  )}
                                />
                                {/*
                              Catch-all renders the main app for "/" and every
                              surface path (/chat/:id, /files, /settings/:tab,
                              /memories/:tab, /agents). A single matched route
                              keeps HomeScreen/ChatFeed mounted across surface
                              navigation — switching paths only updates the
                              location signal, never remounting the scroll
                              surface. ViewUrlSync maps the path <-> view state.
                              Specific routes above take precedence.
                            */}
                                <Route
                                  path="*"
                                  component={() => (
                                    <Suspense fallback={<AppSkeleton />}>
                                      <RegionGate>
                                        <V2AccessGate>
                                          <AuthenticatedRoute
                                            preserveRedirect={false}
                                          >
                                            <Layout class="main-layout">
                                              <ViewUrlSync />
                                              <ErrorActionHost />
                                              <HomeScreen />
                                            </Layout>
                                          </AuthenticatedRoute>
                                        </V2AccessGate>
                                      </RegionGate>
                                    </Suspense>
                                  )}
                                />
                              </Route>
                            </Router>
                            <FeedbackCommentModalHost />
                          </BookmarkProvider>
                        </ModalProvider>
                      </MemoryNodeViewerProvider>
                    </ReadAloudProvider>
                  </ComposeProvider>
                  <LiveMode />
                </LiveModeProvider>
              </ChatSocketProvider>
            </AIDataConsentProvider>
          </ConversationProvider>
        </ThreadProvider>
      </SettingsSidebarProvider>
    </ImageViewerProvider>
  )
}

export default FullApp

function SimulatorSnapshotController() {
  const threads = useThreads()

  onMount(() => {
    installSimulatorScrollProbe()
    installSimulatorControls(threads, queryClient)
    installSimulatorSnapshotController(threads)
  })

  return null
}
