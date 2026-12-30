// First: sets the order of the app's stylesheets.
import "@/styles/appShellCascade"
import { SharedAgentsSync } from "@/hooks/useAgentShares"
import {
  createRouter,
  hashHistory,
  type RouteSectionProps,
  useLocation,
} from "@solidjs/router"
import { Briefcase, Image, UserCheck } from "lucide-solid"
import {
  Component,
  createEffect,
  getOwner,
  lazy,
  Loading,
  onSettled,
  Show,
} from "solid-js"
import ComposeModal from "@/components/modals/ComposeModal"
import NativeConnectorOAuthController from "@/components/NativeConnectorOAuthController"
import { isThreadWindow } from "@/desktop/threadWindow"
import NativeNotificationsController from "@/components/NativeNotificationsController"
import AutoUpdateResumeGuard from "@/components/AutoUpdateResumeGuard"
import AwayDigestController from "@/components/AwayDigestController"
import WebPushNotificationsController from "@/components/WebPushNotificationsController"
import { GraphParamProvider } from "@/hooks/activeGraphParam"
import KeyboardShortcutsModal from "@/components/modals/KeyboardShortcutsModal"
import MemoryNodeModal from "@/components/modals/MemoryNodeModal"
import Modal from "@/components/modals/Modal"
import PersonalitySkeleton from "@/components/modals/skeletons/PersonalitySkeleton"
import { RouterErrorBoundary } from "@/components/RouterErrorBoundary"
import AppSkeleton from "@/components/skeletons/AppSkeleton"
import PageLoader from "@/components/ui/loading/PageLoader"
import LiveMode from "@/components/LiveMode"
import { LiveModeDock } from "@/components/live/LiveModeDock"
import { WakeWordController } from "@/components/live/WakeWordController"
import FeedbackCommentModalHost from "@/components/chat-message/FeedbackCommentModalHost"
import MCPOAuthPasteHost from "@/components/apps/MCPOAuthPasteHost"
import { BookmarkProvider } from "@/contexts/BookmarkContext"
import { ComposeProvider } from "@/contexts/ComposeContext"
import { ChatSocketProvider } from "@/contexts/ChatSocketContext"
import { LiveModeProvider } from "@/contexts/LiveModeContext"
import AuthenticatedRoute from "@/hooks/AuthenticatedRoute"
import { useAuth } from "@/hooks/useAuth"
import { isDesktopApp } from "@/lib/platform"
import PlayInstallReferrerConsent from "@/components/PlayInstallReferrerConsent"
import ConsentGate, {
  LinkedAPIConsentGate,
} from "@/components/onboarding/ConsentGate"
import { captureAccountExportLinkToken } from "@/lib/accountExportLink"
import {
  ImageViewerProvider,
  MediaViewerModalScope,
} from "@/hooks/useImageViewer"
import {
  MemoryLinkHandler,
  MemoryNodeViewerProvider,
} from "@/hooks/useMemoryNodeViewer"
import { ModalId, ModalProvider, ModalRegistry } from "@/hooks/useModal"
import { useRegionStatus } from "@/hooks/useRegionStatus"
import { ReadAloudProvider } from "@/hooks/useReadAloud"
import { SettingsSidebarProvider } from "@/hooks/useSettingsSidebar"
import { ThreadProvider, useThreads } from "@/hooks/useThreads"
import { msg, useT } from "@/i18n"
import { track } from "@/lib/analytics"
import { LazyShow } from "@/lib/LazyShow"
import Layout from "@/components/ui/Layout"
import { AIDataConsentProvider } from "@/hooks/useAIDataConsent"
import { ConversationProvider } from "@/hooks/useConversationHistory"
import ShellRoute from "@/components/ShellRoute"
import LiveActionBridge from "@/components/LiveActionBridge"
import { installDevMainContentGuard } from "@/lib/devMainContentGuard"
import { TimezoneSync } from "@/hooks/useTimezoneSync"
import { ProfileNameSync } from "@/hooks/useProfileNameSync"
import { BrowserEnvironmentSync } from "@/hooks/useBrowserEnvironmentSync"
import TermsSendHoldSync from "@/components/onboarding/TermsSendHoldSync"
import { ReferralClaimSync } from "@/hooks/useReferralClaim"
import { markAppRenderHealthy, queryClient } from "@/lib/queryClient"
import { markAppBooted } from "@/lib/updateService"
// Resolves to a no-op outside simulator builds (vite.config.ts alias).
import { installSimulatorHooks } from "@/simulator/installSimulator"
import type { JSX } from "@solidjs/web"

// Desktop-only; never downloaded unless the Electron bridge exposes it.
const DesktopComputerController = lazy(
  () => import("@/desktop/DesktopComputerController")
)
const DesktopLauncherController = lazy(
  () => import("@/desktop/DesktopLauncherController")
)
const DesktopLocalShell = lazy(() => import("@/desktop/DesktopLocalShell"))
const DesktopMusicController = lazy(
  () => import("@/desktop/DesktopMusicController")
)
const DesktopFilesController = lazy(
  () => import("@/desktop/DesktopFilesController")
)
const DesktopObsidianController = lazy(
  () => import("@/desktop/DesktopObsidianController")
)
const XLocalChatAccountsController = lazy(
  () => import("@/desktop/XLocalChatAccountsController")
)
const DesktopEgressController = lazy(
  () => import("@/desktop/DesktopEgressController")
)
const DesktopMacComputeController = lazy(
  () => import("@/desktop/DesktopMacComputeController")
)
const MobileEgressController = lazy(
  () => import("@/mobile/MobileEgressController")
)
const DesktopComputerRelayController = lazy(
  () => import("@/desktop/DesktopComputerRelayController")
)
const DesktopChannelRelayController = lazy(
  () => import("@/desktop/DesktopChannelRelayController")
)
const DesktopSecurityKeyController = lazy(
  () => import("@/desktop/DesktopSecurityKeyController")
)
const DesktopInstagramSchedulerController = lazy(
  () => import("@/desktop/DesktopInstagramSchedulerController")
)
const DesktopSessionPersistenceController = lazy(
  () => import("@/desktop/DesktopSessionPersistenceController")
)
const DesktopMachineConnectorsController = lazy(
  () => import("@/desktop/DesktopMachineConnectorsController")
)

const Login = lazy(() => import("@/components/Login"))
const AuthAction = lazy(() => import("@/screens/AuthAction"))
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
const PeerTalk = lazy(() => import("@/screens/PeerTalk"))
const TermsConsentRequest = lazy(() => import("@/screens/TermsConsentRequest"))
const AppInviteAccept = lazy(() => import("@/screens/AppInviteAccept"))
const CampaignReward = lazy(() => import("@/screens/CampaignReward"))
const PublicSpace = lazy(() => import("@/screens/PublicSpace"))
const PartnerStorefront = lazy(() => import("@/screens/PartnerStorefront"))
const CompanyInviteAccept = lazy(() => import("@/screens/CompanyInviteAccept"))
const TryoutAccept = lazy(() => import("@/screens/TryoutAccept"))
const GraphTransfers = lazy(() => import("@/screens/GraphTransfers"))
const AccountExportDownload = lazy(
  () => import("@/screens/AccountExportDownload")
)
const KgKeyClaim = lazy(() => import("@/screens/KgKeyClaim"))
const AppConsent = lazy(() => import("@/screens/AppConsent"))
const ReferralLanding = lazy(() => import("@/screens/ReferralLanding"))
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

/** Holds the frame of the editors and the subject viewer while they load. */
const EditorSkeletonModal = (props: {
  id: (typeof ModalId)["newThread" | "newAgent" | "subjectViewer"]
  size?: { width: number; height: number }
}) => {
  const t = useT()
  return (
    <Modal
      id={props.id}
      title={t(msg("Loading…"))}
      initialSize={props.size ?? { width: 660, height: 720 }}
    >
      <div class="flex h-full flex-col gap-4 p-4" aria-hidden="true">
        <div class="h-10 w-full animate-skeleton-pulse rounded bg-muted/60" />
        <div class="h-24 w-full animate-skeleton-pulse rounded bg-muted/45" />
        <div class="h-10 w-full animate-skeleton-pulse rounded bg-muted/60" />
      </div>
    </Modal>
  )
}

const modalRegistry: ModalRegistry = {
  [ModalId.imageViewer]: {
    component: () => (
      <MediaViewerModalScope>
        <LazyShow
          load={() => import("@/components/modals/ImageViewer")}
          fallback={<ImageViewerSkeletonModal />}
        >
          {(ImageViewer) => <ImageViewer />}
        </LazyShow>
      </MediaViewerModalScope>
    ),
  },
  [ModalId.memoryNodeViewer]: {
    component: () => <MemoryNodeModal />,
  },
  [ModalId.subjectViewer]: {
    component: () => (
      <LazyShow
        load={() => import("@/components/modals/SubjectModal")}
        fallback={
          <EditorSkeletonModal
            id={ModalId.subjectViewer}
            size={{ width: 540, height: 620 }}
          />
        }
        cacheKey="subject-modal"
      >
        {(SubjectModal) => <SubjectModal />}
      </LazyShow>
    ),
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
    component: () => (
      <LazyShow
        load={() =>
          import("@/components/threads/NewThreadModal").then((module) => ({
            default: module.NewThreadModal,
          }))
        }
        fallback={<EditorSkeletonModal id={ModalId.newThread} />}
        cacheKey="new-thread-modal"
      >
        {(NewThreadModal) => <NewThreadModal />}
      </LazyShow>
    ),
  },
  [ModalId.keyboardShortcuts]: {
    component: () => <KeyboardShortcutsModal />,
  },
  [ModalId.newAgent]: {
    component: () => (
      <LazyShow
        load={() =>
          import("@/components/agent-tasks/NewAgentModal").then((module) => ({
            default: module.NewAgentModal,
          }))
        }
        fallback={<EditorSkeletonModal id={ModalId.newAgent} />}
        cacheKey="new-agent-modal"
      >
        {(NewAgentModal) => <NewAgentModal />}
      </LazyShow>
    ),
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
  createEffect(
    () => ({
      loading: region.isLoading,
      blocked: region.isBlocked,
      country: region.countryCode,
    }),
    ({ loading, blocked, country }) => {
      if (hasTracked || loading) return
      hasTracked = true
      if (blocked) track("Region Blocked", { country })
    }
  )

  return (
    <Show
      when={!region.isBlocked}
      fallback={
        <Loading fallback={<PageLoader />}>
          <RegionBlocked />
        </Loading>
      }
    >
      {props.children}
    </Show>
  )
}

const FullAppRouter = createRouter({
  ...(import.meta.env.MODE === "chrome-extension"
    ? { history: hashHistory() }
    : {}),
  routes: [
    {
      path: "/",
      component: (props: RouteSectionProps) => (
        <RouterErrorBoundary onRendered={markAppRendered}>
          <GraphParamProvider>
            <LiveActionBridge />
            <NativeConnectorOAuthController />
            <Show when={window.dittoDesktop?.launcher && !isThreadWindow()}>
              <Loading>
                <DesktopLauncherController />
              </Loading>
            </Show>
            {props.children}
          </GraphParamProvider>
        </RouterErrorBoundary>
      ),
      children: [
        /* One route, two paths: /signup renders the
                                    same component in create-account mode and
                                    toggling modes never remounts the card. */

        {
          path: ["/login", "/signup", "/auth/openai/callback"],
          component: () => (
            <Layout class="login-layout">
              <Loading fallback={<PageLoader />}>
                <Login />
              </Loading>
            </Layout>
          ),
        },

        {
          path: "/auth/action",
          component: () => (
            <Layout class="login-layout">
              <Loading fallback={<PageLoader />}>
                <AuthAction />
              </Loading>
            </Layout>
          ),
        },

        {
          path: "/onboarding",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute signedOutPath="/signup">
                <OnboardingScreen />
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/rewards",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <CampaignReward />
            </Loading>
          ),
        },

        /* Shared referral links. Stores the code
                                    and forwards to signup or home; public on
                                    purpose, so it sits outside the V2 door. */

        {
          path: "/r/:code",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <ReferralLanding />
            </Loading>
          ),
        },

        {
          path: "/device",
          component: () => (
            <Loading fallback={<PageLoader />}>
              {/* v2's door already qualified this visitor, so a signed-out
                                        session means an existing user: send them to Sign in,
                                        not Create account (main's default). */}
              <AuthenticatedRoute signedOutPath="/login">
                <Layout class="device-auth-layout">
                  <ConsentGate>
                    <DeviceAuth />
                  </ConsentGate>
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/cli-auth",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  <CLIAuth />
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        /* The /google, /github, /slack and /discord callbacks stay outside
           ConsentGate (DITTO-2772): each relays the provider's one-time code
           to the window that started the flow (or, on native, finishes a flow
           started inside the app), so the account already passed the app's
           own consent gate, and the backend gates the code exchange. A gate
           here could remount the relay after an inline sign-in and replay a
           spent code. */

        {
          path: "/google/callback",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <GoogleOAuthCallback />
            </Loading>
          ),
        },

        {
          path: "/github/callback",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <GitHubOAuthCallback />
            </Loading>
          ),
        },

        {
          path: "/slack/callback",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <SlackOAuthCallback />
            </Loading>
          ),
        },

        {
          path: "/discord/callback",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <DiscordOAuthCallback />
            </Loading>
          ),
        },

        {
          path: "/connect/slack-link",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <ConsentGate>
                  <SlackLinkScreen />
                </ConsentGate>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/connect/oauth/:provider",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <ConsentGate>
                  <ConnectorOAuthCallback />
                </ConsentGate>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/connect/discord-link",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <ConsentGate>
                  <DiscordLinkScreen />
                </ConsentGate>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/oauth/consent",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <Layout class="oauth-consent-layout">
                <LinkedAPIConsentGate>
                  <OAuthConsent />
                </LinkedAPIConsentGate>
              </Layout>
            </Loading>
          ),
        },

        {
          path: "/mcp",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <ConsentGate>
                <MCPSettings />
              </ConsentGate>
            </Loading>
          ),
        },

        {
          path: "/mcp/newkey",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <ConsentGate>
                <MCPSettings autoOpenCreate />
              </ConsentGate>
            </Loading>
          ),
        },

        {
          // Entered from outside, /mcp/* loads OnboardingApp; this copy keeps
          // in-app navigation to the link working (DITTO-2772).
          path: "/mcp/consent",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  <ConsentGate>
                    <TermsConsentRequest />
                  </ConsentGate>
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/agent/claim",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  <ConsentGate>
                    <AgentClaim />
                  </ConsentGate>
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          // "Talk to this agent" (DITTO-2183): another account's published
          // agent, opened from its share page. `handle` is "@username".
          path: "/talk/:handle/:address?",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  {/* Sending runs AI on the visitor's account: consent first. */}
                  <ConsentGate>
                    <PeerTalk />
                  </ConsentGate>
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/apps/invite/:token",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  <AppInviteAccept />
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/build/:id",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <Layout class="device-auth-layout">
                <PartnerStorefront />
              </Layout>
            </Loading>
          ),
        },

        {
          path: "/companies/join/:token",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <Layout class="device-auth-layout">
                <CompanyInviteAccept />
              </Layout>
            </Loading>
          ),
        },

        {
          path: "/apps/tryout/:token",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  <TryoutAccept />
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          // Where the full account export email lands (DITTO-2790). The
          // link's secret is in the fragment, which the sign-in redirect does
          // not keep, so it is captured before AuthenticatedRoute runs.
          path: "/account-export/:id",
          component: (props: RouteSectionProps) => {
            captureAccountExportLinkToken(props.params.id ?? "")
            return (
              <Loading fallback={<PageLoader />}>
                <AuthenticatedRoute>
                  <Layout class="device-auth-layout">
                    <AccountExportDownload />
                  </Layout>
                </AuthenticatedRoute>
              </Loading>
            )
          },
        },

        {
          path: "/graphs/transfers",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  <GraphTransfers />
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/kg/claim/:token",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <AuthenticatedRoute>
                <Layout class="device-auth-layout">
                  <ConsentGate>
                    <KgKeyClaim />
                  </ConsentGate>
                </Layout>
              </AuthenticatedRoute>
            </Loading>
          ),
        },

        {
          path: "/apps/consent/:id",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <Layout class="oauth-consent-layout">
                <ConsentGate>
                  <AppConsent />
                </ConsentGate>
              </Layout>
            </Loading>
          ),
        },

        {
          path: "/connect/openclaw",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <ConsentGate>
                <OpenClawConnect />
              </ConsentGate>
            </Loading>
          ),
        },

        {
          path: "/connect/hermes",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <ConsentGate>
                <HermesConnect />
              </ConsentGate>
            </Loading>
          ),
        },

        {
          path: "/connect/claude",
          component: () => (
            <Loading fallback={<PageLoader />}>
              <ConsentGate>
                <ClaudeConnect />
              </ConsentGate>
            </Loading>
          ),
        },

        /*
                              Catch-all renders the main app for "/" and every
                              surface path (/chat/:id, /files, /settings/:tab,
                              /memories/:tab, /agents), and a not-found page
                              for any other path (see ShellRoute). A single matched route
                              keeps HomeScreen/ChatFeed mounted across surface
                              navigation — switching paths only updates the
                              location signal, never remounting the scroll
                              surface. ViewUrlSync maps the path <-> view state.
                              Specific routes above take precedence.
                            */

        {
          path: "*",
          component: () => {
            const location = useLocation()
            const target = () =>
              location.pathname === "/"
                ? new URLSearchParams(location.search).get("subscribe")
                : null
            return (
              <Show when={target()} keyed fallback={<MainAppEntry />}>
                {(handle) => (
                  <Loading fallback={<PageLoader />}>
                    <Layout class="device-auth-layout">
                      <PublicSpace handle={handle} />
                    </Layout>
                  </Loading>
                )}
              </Show>
            )
          },
        },
      ],
    },
  ],
})

/**
 * The root route rendered and settled without reaching its error boundary.
 * Only that boundary's success path calls this: FullApp's own onSettled also
 * runs when a route crashes into the fallback, which would vouch for a broken
 * build (DITTO-1788).
 */
function markAppRendered() {
  // The app rendered, so any prior persisted-cache poison is gone: release the
  // one-shot recovery guard so a future unrelated crash can also self-heal once.
  markAppRenderHealthy()
  // Tells the update service the cached build actually renders, which is what
  // keeps a waiting update a PROMPT rather than an unconsented rescue reload.
  // Without this signal the boot watchdog assumes the build is broken and
  // activates the update by itself.
  markAppBooted()
}

const FullApp = () => {
  onSettled(() => {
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
    <Loading fallback={<AppSkeleton />}>
      <ImageViewerProvider>
        <SettingsSidebarProvider>
          <SharedAgentsSync />
          <ThreadProvider>
            <ConversationProvider>
              <AIDataConsentProvider>
                <ChatSocketProvider>
                  <LiveModeProvider>
                    <ComposeProvider>
                      <ReadAloudProvider>
                        <MemoryNodeViewerProvider>
                          <ModalProvider
                            registry={modalRegistry}
                            contentProvider={BookmarkProvider}
                          >
                            <SimulatorSnapshotController />
                            <WakeWordController />
                            <PlayInstallReferrerConsent />
                            <Show
                              when={
                                window.dittoDesktop?.capabilities
                                  ?.omnisynthRelayLink
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopMusicController />
                              </Loading>
                            </Show>
                            <Show
                              when={
                                window.dittoDesktop?.capabilities
                                  ?.obsidianRelayLink
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopObsidianController />
                              </Loading>
                            </Show>
                            <Show
                              when={
                                window.dittoDesktop?.capabilities
                                  ?.filesRelayLink
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopFilesController />
                              </Loading>
                            </Show>
                            <Show when={window.dittoDesktop?.computerLive}>
                              <Loading fallback={null}>
                                <DesktopComputerController />
                              </Loading>
                            </Show>
                            <Show when={window.dittoDesktop?.xLocalAuth}>
                              <Loading fallback={null}>
                                <XLocalChatAccountsController />
                              </Loading>
                            </Show>
                            <Show
                              when={window.dittoDesktop?.egressTunnel?.link}
                            >
                              <Loading fallback={null}>
                                <DesktopEgressController />
                              </Loading>
                            </Show>
                            <Show when={window.dittoDesktop?.macRunner}>
                              <Loading fallback={null}>
                                <DesktopMacComputeController />
                              </Loading>
                            </Show>
                            <Loading fallback={null}>
                              <MobileEgressController />
                            </Loading>
                            <Show
                              when={window.dittoDesktop?.computerRelay?.link}
                            >
                              <Loading fallback={null}>
                                <DesktopComputerRelayController />
                              </Loading>
                            </Show>
                            <Show
                              when={
                                window.dittoDesktop?.channels?.channelRelayLink
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopChannelRelayController />
                              </Loading>
                            </Show>
                            <Show
                              when={
                                window.dittoDesktop?.securityKeyBridge?.link
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopSecurityKeyController />
                              </Loading>
                            </Show>
                            <Show
                              when={
                                window.dittoDesktop?.instagramWrite
                                  ?.setFeatureEnabled
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopInstagramSchedulerController />
                              </Loading>
                            </Show>
                            <Show
                              when={
                                window.dittoDesktop?.identity
                                  ?.setSessionPersistenceEnabled
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopSessionPersistenceController />
                              </Loading>
                            </Show>
                            <Show
                              when={
                                window.dittoDesktop?.channels
                                  ?.connectorGrantsSetEnabled
                              }
                            >
                              <Loading fallback={null}>
                                <DesktopMachineConnectorsController />
                              </Loading>
                            </Show>
                            <NativeNotificationsController />
                            <AutoUpdateResumeGuard />
                            <AwayDigestController />
                            <WebPushNotificationsController />
                            <TimezoneSync />
                            <ProfileNameSync />
                            <BrowserEnvironmentSync />
                            <TermsSendHoldSync />
                            <ReferralClaimSync />
                            <MemoryLinkHandler />
                            <ComposeModal />
                            <FullAppRouter />
                            <FeedbackCommentModalHost />
                            <MCPOAuthPasteHost />
                          </ModalProvider>
                        </MemoryNodeViewerProvider>
                      </ReadAloudProvider>
                    </ComposeProvider>
                    <LiveMode />
                    <LiveModeDock />
                  </LiveModeProvider>
                </ChatSocketProvider>
              </AIDataConsentProvider>
            </ConversationProvider>
          </ThreadProvider>
        </SettingsSidebarProvider>
      </ImageViewerProvider>
    </Loading>
  )
}

export default FullApp

function MainAppEntry() {
  // Start the lazy Code chunk while auth and region checks settle on a
  // direct visit. The surface still mounts only inside AuthenticatedRoute.
  if (typeof window !== "undefined" && window.location.pathname === "/code") {
    void import("@/components/code/CodeSurface").catch(() => {
      // The lazy route owns the load error and retry UI.
    })
  }
  const { user, isLoading } = useAuth()
  const desktopHydrating = () => isDesktopApp() && isLoading()
  const desktopLocalFirst = () => isDesktopApp() && !isLoading() && !user()

  return (
    <Loading fallback={<AppSkeleton />}>
      <RegionGate>
        <Show when={!desktopHydrating()} fallback={<AppSkeleton />}>
          <Show
            when={!desktopLocalFirst()}
            fallback={
              <Loading fallback={<AppSkeleton />}>
                <DesktopLocalShell />
              </Loading>
            }
          >
            <AuthenticatedRoute preserveRedirect={false}>
              <ShellRoute />
            </AuthenticatedRoute>
          </Show>
        </Show>
      </RegionGate>
    </Loading>
  )
}

function SimulatorSnapshotController() {
  const threads = useThreads()
  // Simulator review views mount under this owner, inside the app's
  // providers; Solid 2 forbids creating roots under the onSettled owner.
  const owner = getOwner()

  onSettled(() => installSimulatorHooks(threads, queryClient, owner))

  return null
}
