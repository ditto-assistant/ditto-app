import { z } from "zod"

// Feature-flag keys (mirror the backend feature_flags rows / featureflags consts).
//
// Retired (always on; the backend keeps answering true for shipped clients, and
// new code must not read them): dedicated_graphs, apps, graph_sharing,
// companies, company_group_chat, slack, whatsapp, telegram, chat_connectors,
// chat_connectors_send, multi_harness, gen_ui, notifications, chat_onboarding,
// groupme_history_sync, chat_app_discovery, app_recommendations, and the other
// backend-only keys retired with them.

// Gmail send-draft approval card review: fetches full draft recipients,
// subject, and body for GMAIL_SEND_DRAFT, shows Draft ID in Details, allows
// editing the draft in place before a separate send approval, and blocks
// approval when the draft cannot be fetched. Ships OFF globally; fails closed.
export const FLAG_GMAIL_SEND_DRAFT_REVIEW = "gmail_send_draft_review"

export const FLAG_COMPANY_CREATION_WHITELIST = "company_creation_whitelist"
// Real, shareable URLs for app-detail pages (/settings/apps/:appId, /apps/:appId)
// and messaging-app pages (/messages/:provider[/:conversationId]), encoding
// app, connection/account, selected conversation, and sidebar state so refreshes
// restore the view. Ships OFF by default; fails closed while unresolved.
export const FLAG_APP_PAGE_URLS = "app_page_urls"
export const FLAG_DISCORD = "discord"
export const FLAG_GOOGLE_MESSAGES = "google_messages"
export const FLAG_YOUTUBE_GRACEFUL_FALLBACK = "youtube_graceful_fallback"
export const FLAG_DOCX_ARTIFACTS = "docx_artifacts"
// Conversational onboarding (DITTO-2676): a brand-new account meets Ditto in
// its main chat, which asks for the Terms and AI-processing consent as chat
// cards instead of the welcome modal. Ships off; with it off the first run is
// exactly the welcome modal. Fails closed while flags are unresolved.
export const FLAG_CONVERSATIONAL_ONBOARDING = "conversational_onboarding"
// Inbox-first setup (DITTO-2777): right after the Terms, Ditto asks to help
// with the inbox and offers Gmail in its chat; a "No, I'm good" gets the chat
// apps instead, and the suggested agents come last. Needs conversational
// onboarding. Ships off (omniaura.ai override); fails closed while unresolved.
export const FLAG_INBOX_FIRST_SETUP = "inbox_first_setup"
// The inbox-first setup holdout's gate (DITTO-2989): a fresh account reaching
// setup is randomized once between inbox-first setup and the existing setup
// (src/components/onboarding/setupVariant.tsx). Off unless Backroom turns it on.
export const FLAG_INBOX_FIRST_SETUP_HOLDOUT = "inbox_first_setup_holdout"
// Gates the referral programme for the inviter: Settings → Referrals and the
// backend's code minting. A referred account's Billing note does not depend on
// it (the backend only binds codes whose referrer has the flag).
export const FLAG_REFERRALS = "referrals"
// Settings → Email sequences: cold outreach from connected Google inboxes
// (backend pkg/emailseq, DITTO-3903). The API answers 403 while it is off.
export const FLAG_EMAIL_SEQUENCES = "email_sequences"
// Ditto Code launches read `repoUrls` / `contextMentions` (no prompt fallback
// needed), and this caller's code tasks run on Ditto Router as chat threads.
export const FLAG_CODE_TASK_REPO_URLS = "code_task_repo_urls"
export const FLAG_CODE_ROUTER_TASKS = "code_router_tasks"
// A code task's thread takes follow-ups through the chat queue (they run on
// the task's VM); until then the app holds replies there.
export const FLAG_CODE_TASK_FOLLOWUPS = "code_task_followups"
// Code's launcher spawns coding tasks onto the person's own machines (Ditto
// Desktop / heyditto host) and Ditto Cloud at once (backend
// FlagRemoteCodingTasks; also gates the start_coding_task MCP tools).
export const FLAG_REMOTE_CODING_TASKS = "remote_coding_tasks"

// Gates chat placement: a message sent from Home goes into the existing chat it
// most plausibly continues, or Main chat. It changes where a message lands, so
// the frontend fails closed while flags are unresolved.
export const FLAG_CHAT_PLACEMENT = "chat_placement"

// One main chat per agent (DITTO-2110): an agent's other chats appear as pills
// in its main chat at the time they happened, and new chats inside an agent
// cannot be started. Fails closed to the thread UI while flags are unresolved.
export const FLAG_FOLD_THREADS = "fold_threads"

// Ditto speaks first (DITTO-2887): on open after time away, Home shows the
// "while you were away" message the backend wrote into Main and leaves the
// keyboard closed. Fails closed while flags are unresolved.
export const FLAG_AWAY_DIGEST = "away_digest"

// Mute or snooze noisy threads across chat, memory capture, memory search,
// while-you-were-away summaries, and workflow notifications. Ships off by default.
export const FLAG_THREAD_MUTE = "thread_mute"

// Streamed prompt continuations and suggested follow-ups. Ships off; the
// account preference is a second gate, not a substitute for rollout access.
export const FLAG_PROMPT_AUTOCOMPLETE = "prompt_autocomplete"

// Conversation → workflow (DITTO-121). Each ships off; the app shows nothing
// of a part whose flag is off, and fails closed while flags are unresolved.
// - workflow_from_chat: "Save as workflow" on a turn and "Make a workflow from
//   this chat" in a chat's menu.
//   Trying a workflow once before saving it ("Try it") is not behind a flag.
// - workflow_inline_suggestions: the end-of-turn "save this as a workflow?"
//   chip.
// - workflow_recommendations: "Suggested for you" on the Workflows page, the
//   nav count and the empty-chat starter.
export const FLAG_WORKFLOW_FROM_CHAT = "workflow_from_chat"
export const FLAG_WORKFLOW_INLINE_SUGGESTIONS = "workflow_inline_suggestions"
export const FLAG_WORKFLOW_RECOMMENDATIONS = "workflow_recommendations"
// Gates "About you" in Memories: the facts Ditto keeps about the person and
// carries into every chat (backend memory_facts). Ships off.
export const FLAG_MEMORY_FACTS = "memory_facts"
// Space templates (DITTO-1589): publish a Space you manage as a template, and
// browse, preview and create a new Space from templates you can see. Ships
// off; with it off Settings → Spaces & sharing and the Space switcher show
// nothing of it, and the frontend fails closed while flags are unresolved.
export const FLAG_SPACE_TEMPLATES = "space_templates"
// Ditto Edge (SN-481): the desktop-only "Contribute to the Ditto network
// (shadow test)" switch in Settings → Ditto Code. Ships off for everyone and is
// granted per tester from Backroom. The node stays off until the person turns
// it on, and a node that is on always shows its switch, flag or not.
export const FLAG_DITTO_EDGE = "ditto_edge"
// Ditto Mac Compute (mac-runner desktop sidecar): opt-in Apple Silicon idle
// compute sharing for Ditto Credits via managed SN118 α→γ burn. Ships off
// globally; remains visible when installed or enabled so users are never
// stranded.
export const FLAG_DITTO_MAC_COMPUTE = "ditto_mac_compute"
// Multi-account local chat in Ditto Desktop (DITTO-3237): allows signing into
// multiple Discord accounts simultaneously via QR-code login with explicit
// per-account routing. Ships off globally (omniaura.ai override); fails closed.
export const FLAG_DESKTOP_MULTI_ACCOUNT_CHAT = "desktop_multi_account_chat"
// Experimental Obsidian MCP (cloud Headless Sync + Ditto Desktop local CLI).
// Ships off globally; @omniaura.ai accounts receive it via domain override.
export const FLAG_OBSIDIAN = "obsidian"
// @agent and @user mentions in composer autocomplete, message chips, responder
// routing, and bounded agent-to-agent follow-ups. Ships off globally
// (omniaura.ai override); fails closed.
export const FLAG_AGENT_MENTIONS = "agent_mentions"
// @space mentions in composer autocomplete (e.g. @crm, @ditto/crm), visible
// space scope chip, and turn-scoped memory search, space tools, and workflows.
// Ships off globally; fails closed while unresolved.
export const FLAG_SPACE_MENTIONS = "space_mentions"
// Multi-agent + multi-human group chats (Track 3). Ships off globally
// (omniaura.ai domain override); fails closed while unresolved.
export const FLAG_AGENT_GROUP_CHATS = "agent_group_chats"
// Individual personal agent sharing (collab-shared-agent): owner shares a
// personal agent with specific people in one multi-human chat, with "Shared
// with me" sidebar section and owner share management. Ships off globally
// (omniaura.ai override); fails closed.
export const FLAG_SHARED_AGENTS = "shared_agents"
// Per-agent unique email addresses (<agent>@<handle>.agents.heyditto.ai) backed
// by AWS SES with Plus (1) and Pro (10) limits (DITTO-3137). Ships off globally
// with no overrides until the SES/SNS infrastructure exists; fails closed.
export const FLAG_AGENT_EMAIL = "agent_email"

// Backend capability (DITTO-2489): a consent that asks for no expiry gets
// none. While false (the rollout is off, or an older backend) the connection
// lasts up to 30 days, and the consent screen says so.
export const CAPABILITY_OAUTH_CONNECTIONS_UNTIL_REVOKED =
  "oauth_connections_until_revoked"
// Gates Ditto Code T3-parity features: workspace-preserving follow-ups, thread
// settle/unsettle, and automatic GitHub PR tracking. Ships OFF by default.
export const FLAG_DITTO_CODE_T3_PARITY = "ditto_code_t3_parity"
// Gates end-to-end Teleport handoff (cloud-to-local, local-to-cloud, Cloud Local,
// and Pi harness handoff). Ships OFF by default.
export const FLAG_TELEPORT_SESSION_HANDOFF = "teleport_session_handoff"

// GET /api/v5/features → the caller's resolved {key: bool} map.
// Pay with TAO (DITTO-2803): the Settings → Usage card that mints SN118
// chain gamma with a wallet and spends it at Ditto for usage credits. The
// chain-gamma endpoints answer 404 while it is off for the caller.
export const FLAG_CHAIN_GAMMA_CREDITS = "chain_gamma_credits"
// Lock to subscribe (DITTO-5006): the Settings → Usage card that gives Plus or
// Pro to someone who locks SN118 alpha. Its endpoints answer 404 while off.
export const FLAG_ALPHA_LOCK_SUBSCRIPTIONS = "alpha_lock_subscriptions"
// Weekly subscription credit limits (Plus and Pro): replaces monthly credit
// buckets with fixed weekly limits resetting Mondays at 00:00 UTC. Ships OFF
// globally by default; fails closed while flags are unresolved.
export const FLAG_WEEKLY_SUBSCRIPTION_LIMITS = "weekly_subscription_limits"
// Local computers (DITTO-3253 / DITTO-3255): macOS Computer Use permission
// onboarding in Ditto Desktop and enrolled host capability reporting. Ships off
// globally with no overrides; fails closed while unresolved.
export const FLAG_LOCAL_COMPUTERS = "local_computers"

// Video Studio (DITTO-3579): cloud agents record, narrate and cut demo videos
// on a paired Mac through the Local Computers relay. Gates the Desktop
// Settings section and Studio view; the Mac-local opt-in stays separate.
export const FLAG_VIDEO_STUDIO = "video_studio"

// On-demand managed Bittensor spending wallets (DITTO-3510 / DITTO-3515):
// strictly separate from sign-in wallets. Ships OFF by default.
export const FLAG_MANAGED_BITTENSOR_WALLET = "managed_bittensor_wallet"

// Personal GitHub pull request review inbox in Ditto Code (DITTO-2275):
// lists open PRs for the connected GitHub user and opens approval-gated PR
// review conversations. Ships OFF globally; fails closed while unresolved.
export const FLAG_PERSONAL_PR_INBOX = "personal_pr_inbox"

// Mobile device egress tunneling (DITTO-3595): opt-in Settings controls and
// native iOS foreground / Android dataSync foreground service tunnel for
// routing the caller's own cloud browser through their phone. Ships OFF
// globally; fails closed while unresolved.
export const FLAG_MOBILE_EGRESS_TUNNEL = "mobile_egress_tunnel"

// Local-first Plaid financial data (read-only accounts & transactions):
// OS keychain token storage, AES-256-GCM local SQLite cache, one-tap revoke.
// Ships OFF globally; fails closed while unresolved.
export const FLAG_PLAID_LOCAL_FIRST = "plaid_local_first"

// Chat app cards: "Open in <App>" deep-link button on connected chat app send,
// read, and status cards with web fallback. Ships OFF globally; fails closed
// while unresolved so the team can test first via Backroom.
export const FLAG_CHAT_CARD_OPEN_IN_APP = "chat_card_open_in_app"

// Multi-level "Always approve" standing rules (tool+target, timed tool-wide
// window, agent-scoped category), strict hard exclusions, and user-facing
// auto-approval audit log. Ships OFF globally; fails closed while unresolved.
export const FLAG_MULTI_LEVEL_ALWAYS_APPROVE = "multi_level_always_approve"

// Composer scroll-follow during live dictation and end-of-text typing with
// user-scroll override. Ships OFF globally; fails closed while unresolved.
export const FLAG_COMPOSER_SCROLL_FOLLOW = "composer_scroll_follow"

// Guard composer draft restoration against finished or accepted streams:
// prevents SSE teardown errors after stream open or finalization, reconnect
// queue snapshots, late turn reconciliation, and cleared hydrated drafts from
// restoring already-sent text into the composer. Ships OFF globally; fails
// closed while unresolved.
export const FLAG_COMPOSER_FINISHED_STREAM_DRAFT_GUARD =
  "composer_finished_stream_draft_guard"

// Google Search Console connector recovery flow: opens Desktop OAuth in the
// system browser so OS passkey prompts work, and cancels/resets unfinished
// pending attempts when closing the connector panel. Ships OFF globally;
// fails closed while unresolved.
export const FLAG_GSC_CONNECTOR_RECOVERY = "gsc_connector_recovery"

// Desktop system-browser OAuth: opens Ditto Desktop connector, MCP server, and
// native-app OAuth flows in the user's default system browser with registered
// ditto://oauth/callback return and popup fallback so passkey-based accounts
// and existing browser sessions work. Ships OFF globally; fails closed while
// unresolved.
export const FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH = "desktop_system_browser_oauth"

// Desktop session persistence across updates: preserves local desktop chat and
// app sessions (such as Google Messages) when the same Ditto account launches
// after a Ditto Desktop update, runs idempotent vault migration without
// deleting credentials on failure, and surfaces per-app reconnect states when a
// saved session becomes invalid. Ships OFF globally; fails closed while
// unresolved.
export const FLAG_DESKTOP_PRESERVE_SESSIONS_ON_UPDATE =
  "desktop_preserve_sessions_on_update"

// Ditto Desktop local coding-agent trace discovery, encrypted local indexing,
// and zero-knowledge chunked cloud backup (DITTO-3929). Ships OFF globally;
// fails closed while unresolved.
export const FLAG_DESKTOP_AGENT_TRACE_BACKUP = "desktop_agent_trace_backup"

// Machine-level chat connectors: Discord, Google Messages and Telegram
// sessions on Ditto Desktop belong to the computer, and Ditto accounts use
// them through per-account grants that can be revoked at once. Switching the
// active account changes which grants apply instead of signing connectors out.
// Ships OFF globally; fails closed while unresolved.
export const FLAG_DESKTOP_MACHINE_CHAT_CONNECTORS =
  "desktop_machine_chat_connectors"

// Desktop custom frontends and forks: allows loading a sandboxed user or
// community frontend fork inside Ditto Desktop on an isolated origin and
// session partition with a token-isolated HeyDitto API proxy. Ships OFF
// globally; fails closed while unresolved.
export const FLAG_DESKTOP_CUSTOM_FRONTENDS = "desktop_custom_frontends"

// Device-only local x.com browser-session connection: session cookies are
// sealed strictly in the device OS keychain (never transmitted to or stored in
// Ditto cloud). Ships OFF globally; fails closed while unresolved.
export const FLAG_X_LOCAL_AUTH = "x_local_auth"

// Device-local X media uploads (images, GIFs, chunked video, alt text, and
// Ditto Video Studio SRT captions) through XLocalAuthManager. Depends on
// FLAG_X_LOCAL_AUTH and ships OFF globally; fails closed while unresolved.
export const FLAG_X_MEDIA_UPLOAD = "x_media_upload"

// Tweet card in chat: first-class editable draft card with media, target
// account, approval-gated X write state (aligned with x_local_auth Option 2),
// and view-only "Open in X" deep link. Ships OFF globally; fails closed.
export const FLAG_TWEET_CARD = "tweet_card"

// Approval-gated X write tools (create post, reply, repost, quote post, send
// DM) executed locally via Ditto Desktop's keychain-sealed x.com session.
// Requires x_local_auth. Ships OFF globally; fails closed while unresolved.
export const FLAG_X_WRITE_TOOLS = "x_write_tools"

// Chat sees X accounts connected in Ditto Desktop's device-only x.com session:
// the composer's @ Apps list offers X, and each chat turn reports the
// account's public metadata (id, @handle, name) so list_connected_accounts
// lists it. Cookies never leave the device. Requires x_local_auth. Ships OFF
// globally; fails closed while unresolved.
export const FLAG_X_LOCAL_CONNECTED_ACCOUNTS = "x_local_connected_accounts"

// Device-only local instagram.com browser session inside Ditto Desktop's
// dedicated Chrome profile (DITTO-3681). Credentials and cookies stay strictly
// inside the local Chrome profile and never touch Ditto cloud. Ships OFF
// globally; fails closed while unresolved.
export const FLAG_INSTAGRAM_LOCAL_AUTH = "instagram_local_auth"

// Approval-gated Instagram post and scheduling tools (single image and
// carousel with caption, DITTO-3681) executed locally via Ditto Desktop's
// Chrome session. Requires instagram_local_auth. Ships OFF globally; fails
// closed while unresolved.
export const FLAG_INSTAGRAM_WRITE_TOOLS = "instagram_write_tools"

// Instagram-held scheduling (DITTO-3681): Ditto Desktop asks Instagram to hold
// a scheduled post so it publishes while the computer is off, and falls back
// to the on-device scheduler when Instagram cannot. Requires
// instagram_write_tools. Verified again in the Electron main process. Ships
// OFF globally; fails closed while unresolved.
export const FLAG_INSTAGRAM_NATIVE_SCHEDULE = "instagram_native_schedule"

// Android rendering stability fixes: recoverable image/file previews with
// broken-thumbnail fallback, width/orientation-safe Android keyboard viewport
// tracking and native keyboard geometry cleanup, plus hysteresis for the
// Jump-to-latest pill and continuous touch-drag older-history loading. Ships
// OFF globally; fails closed while unresolved.
export const FLAG_ANDROID_RENDERING_STABILITY = "android_rendering_stability"

// Read-only Workflows section in the agent details panel showing workflows
// owned by that agent (name, state, schedule, last run status, and link).
// Ships OFF globally; fails closed while unresolved.
export const FLAG_AGENT_PANEL_WORKFLOWS = "agent_panel_workflows"

// Authoritative approval notices and realtime started-state sync for workflow
// Run cards (recipe_run_proposal). Ships OFF globally; fails closed while
// unresolved.
export const FLAG_RECIPE_RUN_APPROVAL_NOTICES = "recipe_run_approval_notices"

// Redesigned Settings Approvals page: groups standing approvals by tool with
// collapsible lists, clear scope labels, and explicit user-confirmed
// consolidation into a single tool-wide standing grant. Ships OFF globally;
// fails closed while unresolved.
export const FLAG_APPROVALS_PAGE_REDESIGN = "approvals_page_redesign"

// Collapse cross-agent replies (for example, Main Agent replying inside another
// agent's chat) into a compact preview with an inline expand control. Ships OFF
// globally; fails closed while unresolved.
export const FLAG_COLLAPSE_CROSS_AGENT_MESSAGES =
  "collapse_cross_agent_messages"

// Direct agent-to-agent messaging (backend `message_agent`). In chat, an
// approved handoff draws as a thread under the turn that asked for it rather
// than a bare "Approved" card. Ships OFF globally (on for Omni Aura); fails
// closed while unresolved.
export const FLAG_AGENT_DIRECT_MESSAGING = "agent_direct_messaging"

// Per-space, per-app read approval gate for personal chat apps (WhatsApp,
// Telegram, Discord, Slack, Google Messages, GroupMe) outside single-member
// personal spaces, with Allow once / Always allow and Settings revocation.
// Ships OFF globally; fails closed while unresolved.
export const FLAG_SPACE_CHAT_APP_READ_GATE = "space_chat_app_read_gate"

// Per-chat-app sending permissions (DITTO-3802, DITTO-3839): Settings shows each
// app's level and its audit trail, and can request a change, which is always an
// approval card the person approves. Ships OFF globally.
export const FLAG_CHANNEL_PRIVILEGE_LEVELS = "channel_privilege_levels"

// Unified Sites and Artifacts publishing: Artifacts can attach Ditto and custom
// domains under app_domains, Ditto Code jobs can stage and publish multi-file
// sites behind approval cards, and job results report live vs staged vs pending
// publish state. Ships OFF globally; fails closed while unresolved.
export const FLAG_UNIFIED_SITE_PUBLISHING = "unified_site_publishing"

// Mobile-first cloud browser experience: readable page text view with
// tap-to-act element chips, approval-gated consequential actions, pinch/pan
// zoomable desktop stream, compact type bar, one-tap navigation, and mobile
// takeover handoff. Ships OFF globally; fails closed while unresolved.
export const FLAG_MOBILE_CLOUD_BROWSER = "mobile_cloud_browser"

// Composer single-send submission hardening: pre-composition submit latch,
// reactive Send button lock, IME held-clear guard, idempotent unconfirmed
// resend key reuse, and first-send reply adoption when stream.start beats
// command.ack. Ships OFF globally; fails closed while unresolved.
export const FLAG_COMPOSER_SINGLE_SEND_GUARD = "composer_single_send_guard"

// Proactive S3 presigned link expiry margin, authenticated PDF preview and
// download fallback, and on-demand owner-scoped storage URL refresh
// (backend#1886). Ships OFF globally; fails closed while unresolved.
export const FLAG_ARTIFACT_LINK_REFRESH = "artifact_link_refresh"

// Upload dictation audio in chunks while recording, so the backend already
// holds the recording when the person stops (backend dictation sessions, 24 h
// retention). Ships OFF globally; the device-local copy does not need it.
export const FLAG_DICTATION_AUDIO_UPLOAD = "dictation_audio_upload"

// Focus the chat composer input after switching to a different agent in the
// sidebar, once the new agent thread view mounts. Ships OFF globally; fails
// closed while unresolved.
export const FLAG_COMPOSER_FOCUS_ON_AGENT_SWITCH =
  "composer_focus_on_agent_switch"

// Defer hidden ChatFeed work (message list projection, attention-card scanning,
// and chat queue REST polling) while a non-chat top-level surface (such as Code,
// Files, Memories, or Settings) is active. Ships OFF globally; fails closed
// while unresolved.
export const FLAG_DEFER_HIDDEN_CHAT_FEED = "defer_hidden_chat_feed"

// Avoid redundant per-keystroke ProseMirror transactions, DOM attribute writes,
// and repeated document serializations in ComposerRichEditor when reactive
// props have not actually changed. Ships OFF globally; fails closed while
// unresolved.
export const FLAG_COMPOSER_RICH_EDITOR_PROP_SYNC =
  "composer_rich_editor_prop_sync"

// Sovereign Memory (DITTO-3566): client-held keys, passkey PRF + recovery PDF
// vault setup, ciphertext-only sync relay (/api/v6/sovereign/*), signed device
// roster and optional attested enclave quorum. Ships OFF globally; Standard
// Protection is unchanged while it is off.
export const FLAG_SOVEREIGN_MEMORY = "sovereign_memory"

// Card ask (DITTO-2144): once a new account has finished chat setup and Ditto
// has answered usefully, one card above Main's composer asks to save a payment
// card, then separately offers $5 auto top-up. Web only. Fails
// closed while unresolved, or while the backend has no row for it. Builds that
// offered $25 read onboarding_card_ask, so this switch never reaches them.
export const FLAG_ONBOARDING_CARD_TOP_UP = "onboarding_card_top_up"

export const FeaturesResponseSchema = z.object({
  features: z.record(z.string(), z.boolean()).default({}),
  // The caller's half of every flag a percentage rollout decides for them; a
  // flag that is on or off for any other reason is not listed.
  rollouts: z
    .record(z.string(), z.enum(["treatment", "control"]))
    .optional()
    .catch(undefined),
})
export type FeaturesResponse = z.infer<typeof FeaturesResponseSchema>
