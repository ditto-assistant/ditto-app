# Ditto Desktop Sign-In and Connector OAuth

This document maps every authentication and OAuth entry point in Ditto Desktop
(`desktop/` and `src/`), explains why embedded Electron popups fail for
passkey-protected accounts, and documents the feature-flagged system-browser
OAuth flow (`desktop_system_browser_oauth`).

## Why passkeys fail inside embedded Electron windows

Packaged Ditto Desktop builds do not hold the macOS Touch ID / iCloud Keychain
WebAuthn entitlement (`DITTO_DESKTOP_WEBAUTHN_KEYCHAIN_GROUP`) and run in an
isolated Electron session that does not share cookies or passkeys with Chrome,
Safari, or other system browsers. When a connector opens Google OAuth inside an
embedded Electron `BrowserWindow`, Google's passkey verification prompt stalls
and forces a fresh sign-in.

Opening OAuth in the user's default system browser lets the OS and browser use
existing signed-in sessions and hardware or synced passkeys natively.

## Entry-point map

| Surface                                                                                                               | Entry point(s)                                                                                                                                                                                                                      | Default (flag off)                                                                          | When `desktop_system_browser_oauth` is on                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ditto account sign-in ("Sign in with Ditto")                                                                          | `src/lib/desktopDittoSignIn.ts:runDesktopDittoSignIn`, `desktop/browserSignIn.ts:startDittoAuthSignIn`                                                                                                                              | System browser (`shell.openExternal`) + loopback `127.0.0.1` callback                       | Same (already uses system browser)                                                                                                                                              |
| Legacy social account sign-in                                                                                         | `src/components/Login.tsx:startDesktopBrowserSignIn`, `desktop/browserSignIn.ts:startBrowserSignIn`                                                                                                                                 | System browser (`shell.openExternal`) + loopback `127.0.0.1` callback                       | Same (already uses system browser)                                                                                                                                              |
| Security keys management                                                                                              | `src/components/modals/Settings/SecurityKeysTabContent.tsx`                                                                                                                                                                         | System browser (`window.dittoDesktop.openExternal`)                                         | Same (already uses system browser)                                                                                                                                              |
| Direct OAuth connectors (Google Workspace, Slack, Discord, GitHub)                                                    | `src/hooks/useGoogleOAuth.tsx`, `useSlack.tsx`, `useDiscord.tsx`, `useGitHub.tsx` -> `desktop/oauthConnect.ts:startDesktopOAuthAuthorize`                                                                                           | Preload-free Electron popup (`mode: "popup"`)                                               | System browser (`mode: "system-browser"`, `fallbackToPopup: true`) -> `ditto://oauth/callback`                                                                                  |
| Chat history connectors (Slack, Discord)                                                                              | `src/components/modals/Settings/useChatApps.tsx:handleConnect` -> `desktop/oauthConnect.ts`                                                                                                                                         | Preload-free Electron popup                                                                 | System browser (`mode: "system-browser"`, `fallbackToPopup: true`) -> `ditto://oauth/callback`                                                                                  |
| Composio connectors (Google Workspace bundle, Gmail, Calendar, Drive, Jira, catalog, chat cards, template onboarding) | `src/lib/composioConnectFlow.ts:openComposioConnectPopup` -> `src/lib/desktopComposioConnect.ts` (`GoogleWorkspaceBundle.tsx`, `AppCatalog.tsx`, `ChatComposioConnectButton.tsx`, `ConnectAppButton.tsx`, `TemplateOnboarding.tsx`) | Preload-free Electron popup (except `google_search_console` under `gsc_connector_recovery`) | System browser (`window.dittoDesktop.openExternal`) with automatic fallback to bundled Electron popup and settlement via backend polling (`useComposioConnectionCompletion.ts`) |
| MCP server OAuth (Settings, Official MCP apps, chat cards, reconnect notifications)                                   | `src/lib/oauthNavigation.ts:openSignInPopup`, `src/lib/mcpReconnect.ts:openMCPReconnect` (`MCPServersTabContent.tsx`, `useOfficialMcpApps.ts`, `ChatAccountConnectionCard.tsx`, `NotificationsPanel.tsx`)                           | Embedded Electron popup (`window.open`)                                                     | System browser (`window.dittoDesktop.openExternal`) with automatic fallback to embedded popup                                                                                   |
| Native connected apps (TeamSnap, Tailscale, GroupMe)                                                                  | `src/hooks/useNativeApps.ts:useConnectNativeApp` -> `src/lib/oauthNavigation.ts:openSignInPopup`                                                                                                                                    | Embedded Electron popup (`window.open`)                                                     | System browser (`window.dittoDesktop.openExternal`) with automatic fallback to embedded popup                                                                                   |
| Google Messages                                                                                                       | `desktop/googleMessagesSignIn.ts:signInToGoogleMessages`, `desktop/googleMessagesBrowser.ts:signInWithIsolatedBrowser`                                                                                                              | Isolated installed Chromium browser over CDP (Electron Firefox-UA fallback)                 | Untouched (dedicated non-OAuth cookie-capture path)                                                                                                                             |

## Feature flag and rollout

- Flag key: `desktop_system_browser_oauth`
- Backend constant: `pkg/services/featureflags.FlagDesktopSystemBrowserOAuth`
- Frontend constant: `FLAG_DESKTOP_SYSTEM_BROWSER_OAUTH` in `src/api/features.ts`
- Default state: **off globally** (`enabled = false`, `rollout_pct = 0`, zero
  overrides) and fail-closed on the frontend (`useFeature(...)` returns `false`
  until enabled).

When the flag is off, every connector and MCP entry point preserves the existing
embedded popup path.

## System-browser return flow and security checks

1. **Authorization URL validation**: Before calling `shell.openExternal`,
   `desktop/oauthConnect.ts:isAllowedSystemBrowserOAuthAuthorizationUrl` allows
   only `https:` URLs (and loopback `http:` only in unpackaged dev) with no
   embedded credentials and no control characters. Custom schemes such as
   `ditto-desktop:` or `file:` are rejected. For MCP and native apps,
   `requireSafeAuthorizationURL` in `src/lib/oauthNavigation.ts` and
   `isAllowedExternalURL` in `desktop/security.ts` enforce the same boundary.
2. **Existing PKCE and state preserved**: All backend-issued OAuth `state`
   values, PKCE `code_challenge` / `code_verifier` pairs, RFC 9207 issuer
   checks, and server-side token exchanges remain unchanged.
3. **Registered custom scheme callback**: Ditto Desktop registers the `ditto://`
   URL scheme on macOS (`CFBundleURLSchemes`), Windows (`setAsDefaultProtocolClient`
   and NSIS `protocols`), and Linux (`protocols`).
   - Hosted OAuth callback pages (`GoogleOAuthCallback.tsx`,
     `SlackOAuthCallback.tsx`, `DiscordOAuthCallback.tsx`,
     `GitHubOAuthCallback.tsx`) detect desktop browsers with no `window.opener`
     via `src/lib/desktopOAuthReturn.ts:resolveOAuthReturnUrl` and redirect to
     `ditto://oauth/callback?callback_url=<encoded hosted callback URL>`, while
     mobile browsers keep `ai.omniaura.ditto://`.
   - `desktop/main.ts` routes incoming `ditto://oauth/callback` URLs from both
     macOS `open-url` and Windows/Linux `second-instance` events into the active
     `desktop/oauthConnect.ts` flow handle.
4. **Main-process callback and state verification**:
   - `parseDesktopOAuthCallbackUrl` accepts only `ditto://oauth/callback` URLs
     carrying a bounded, non-credentialed `callback_url` parameter.
   - `matchesDesktopOAuthRedirect` verifies the inner callback URL matches the
     allowlisted Ditto host and exact expected callback path.
   - When the authorization URL included a `state` parameter,
     `desktop/oauthConnect.ts` compares it against the callback URL's `state`
     using `crypto.timingSafeEqual`. Mismatched or missing state is rejected
     without settling the flow, and the renderer hooks and backend still verify
     state on exchange.

## Fallback behavior

- **System browser cannot open**: If `shell.openExternal` fails (for example, no
  default browser is configured or a local loopback MCP server URL is rejected
  by `isAllowedExternalURL`), both `desktop/oauthConnect.ts` (`fallbackToPopup:
true`) and `src/lib/oauthNavigation.ts:openSignInPopup` fall back
  automatically to the embedded popup window.
- **Browser redirect does not return**: If a direct OAuth flow times out or
  fails while returning from the system browser, the error toast offers a
  **Use in-app window** action that retries the connection directly in the
  embedded popup (`forcePopup: true`).

## Google Messages isolation

Google Messages does not use OAuth. It captures `OSID` and Google session
cookies using an isolated temp-profile Chromium instance driven over CDP
(`desktop/googleMessagesSignIn.ts` and `desktop/googleMessagesBrowser.ts`), with
an isolated in-memory Electron fallback when no Chromium browser is installed.
That flow is intentionally untouched by `desktop_system_browser_oauth` and
covered by regression tests in `desktop/googleMessagesSignIn.test.ts`.
