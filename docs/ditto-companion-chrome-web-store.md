# HeyDitto Chrome extension listing and release

Epic: `DITTO-3253` · Issue: `DITTO-3260` (P4d)  
Extension source: `extensions/ditto-companion/`  
Reproducible packager: build the Chrome renderer, then run `node scripts/build-ditto-companion-extension.mjs --verify`

> **Status: Ready for owner review — NOT published.** Publishing requires Omni Aura's Chrome Web Store developer account and Peyton's approval.

---

## 1. Store Listing Copy

- **Name:** `HeyDitto`
- **Category:** Workflow & Planning (Productivity)
- **Language:** English (United States)
- **Homepage URL:** `https://heyditto.ai`
- **Support URL:** `https://heyditto.ai/support` (or `mailto:support@heyditto.ai`)
- **Privacy Policy URL:** `https://heyditto.ai/privacy`

### Short Summary (≤ 132 characters)

> Ditto chat in Chrome's native side panel, with live agent tab indicators and instant Take over, Hand back, and STOP controls.

_(125 characters)_

### Detailed Description

> **HeyDitto** brings Ditto directly into Chrome's native side panel alongside your tabs — click the HeyDitto toolbar icon to open Ditto chat without switching windows.
>
> Use Ditto chat in Chrome on its own. Connect **Ditto Desktop** and **Ditto Browser** for live controls on your computer.
>
> - **Ditto Chat in Chrome's Side Panel:** Ask Ditto questions and follow along with your tasks in Chrome's built-in side panel (`https://app.heyditto.ai`).
> - **Live Agent Tab Indicators:** Automatically groups tabs driven by your Ditto agent into a labeled **"Ditto"** tab group and updates the toolbar badge so you always know when Ditto is active, paused, or stopped.
> - **Instant Human Control:** One-click **Take over**, **Hand back**, and **STOP** controls talk directly to Ditto Desktop on your computer over Chrome Native Messaging.
> - **Minimal Permissions:** HeyDitto uses `sidePanel`, `tabGroups`, and `nativeMessaging` to display chat, show agent status, and relay controls.
>
> The side panel shares your Ditto web session within the same Chrome profile. When you sign in or chat there, the web app processes account information, messages, and usage data under the Ditto Privacy Policy. Agent status and control messages stay on your device.

---

## 2. Single-Purpose Description (CWS Review Form)

> HeyDitto displays Ditto chat (`https://app.heyditto.ai`) in Chrome's native side panel and provides local agent-status indicators (tab group and toolbar badge) plus Take over / Hand back / STOP controls via Native Messaging to Ditto Desktop.

---

## 3. Permissions Justification (CWS Review Form)

HeyDitto uses three Chrome APIs and has access to one website.

| Permission                  | Why it is required                                                                                                                                                                                                                                                                                                             | What it does NOT access                                                                    |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------ |
| `sidePanel`                 | Displays Ditto chat (`https://app.heyditto.ai/?surface=chrome-sidepanel`) inside Chrome's native side panel (`sidepanel.html`) and opens the panel when the user clicks the extension icon.                                                                                                                                    | Cannot read or inject scripts into other tabs.                                             |
| `tabGroups`                 | Groups tabs that Ditto Desktop reports as active agent tabs into a visible `"Ditto"` tab group and updates its color/label when the user takes over, pauses, or stops the agent.                                                                                                                                               | Uses tab IDs to group tabs.                                                                |
| `nativeMessaging`           | Connects to Ditto Desktop's local Native Messaging host (`ai.omniaura.ditto.companion`) registered by Ditto Desktop for this extension to receive agent control state, active-tab indices, and local metadata such as task labels and the computer identifier and send user-initiated Take over, Hand back, and STOP commands. | Never transmits cookies, webpage DOM/HTML/text, browsing URLs, or credentials.             |
| `https://app.heyditto.ai/*` | Lets the web app embedded in the side panel use its first-party sign-in session in the same Chrome profile. This lets email sign-in links opened in a regular tab sign the user into the side panel.                                                                                                                           | Access is limited to the Ditto web app origin. Extension scripts use `connect-src 'none'`. |

### Permissions explicitly NOT requested

- **No `debugger`** — core automation runs over Ditto Desktop's `--remote-debugging-pipe` in its isolated profile, never via `chrome.debugger`.
- The extension requests no `scripting`, `activeTab`, `tabs`, or `cookies` permission. The only host permission is `https://app.heyditto.ai/*`.
- **No `externally_connectable`** — web origins (including `*.heyditto.ai`) cannot message the extension or access Native Messaging.
- **Strict extension CSP:** `script-src 'self'; object-src 'self'; frame-src https://app.heyditto.ai; connect-src 'none'`.

---

## 4. Privacy & Data Usage Disclosure (CWS Privacy Tab)

- **Ditto web app:** The separate `https://app.heyditto.ai` frame handles sign-in, chats, and related usage data under the [Ditto Privacy Policy](https://heyditto.ai/privacy). The frame runs the hosted app in its own origin and has no access to extension APIs or the native host.
- **Local Native Messaging:** The extension exchanges agent status, task labels, computer identifiers, active-tab indices, and control actions with Ditto Desktop on the same device. The extension's own scripts use `connect-src 'none'`.
- **Store disclosure:** Describe the hosted sign-in and chat and the local activity metadata. Google's disclosure rules also cover local data handling. See [the Chrome Web Store User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).
- **Limited Use certification:**
  - Data is not sold to third parties.
  - Data is not used or transferred for purposes unrelated to the item's single purpose.
  - Data is not used or transferred to determine creditworthiness or for lending purposes.

---

## 5. Activation Steps for Peyton (Chrome Web Store Publication)

1. **Build or download the reproducible archive:**
   - Download the `heyditto-chrome-extension` artifact from the `Package HeyDitto Chrome Extension` GitHub Actions workflow on `main`, **or** run locally:
     ```bash
     bun x vite build --mode chrome-extension --outDir build/chrome-renderer
     node scripts/build-ditto-companion-extension.mjs --verify
     ```
   - Verify the SHA-256 matches `dist/ditto-companion-0.1.3.zip.sha256`.
2. **Upload under Omni Aura's Chrome Web Store Developer account:**
   - Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) under Omni Aura's publisher account ($5 one-time registration if not already active).
   - Open the existing item and upload `ditto-companion-0.1.3.zip` from its **Package** tab. The Chrome Web Store assigns the item ID at the first upload, before review.
   - Paste the listing copy, single-purpose description, permission justifications, and privacy disclosures from Sections 1–4 above.
   - Upload store graphics (128×128 icon from `extensions/ditto-companion/icons/icon-128.png` + 1280×800 side-panel screenshot).
   - Record the **32-character Chrome Web Store Extension ID** assigned to the item (visible in the dashboard URL immediately after upload, even while in Draft).
3. **Submit for CWS review** (recommend `Unlisted` first for internal dogfooding, then `Public` when `local_computers` launches).
4. **Pin the published Extension ID in Ditto Desktop and Hosting CSP (`DITTO-3656`):**
   - Set `PUBLISHED_COMPANION_EXTENSION_ID` in `desktop/runtime/src/browser-companion-bridge.cjs` to the 32-character CWS ID in a small follow-up PR.
   - In the same follow-up PR, tighten `Content-Security-Policy: frame-ancestors 'self' chrome-extension:` in `firebase.json`, `firebase.v2.json`, and `public/_headers` to `frame-ancestors 'self' chrome-extension://<PUBLISHED_COMPANION_EXTENSION_ID>` (keep `X-Frame-Options` absent so Chrome does not block the side-panel iframe).
   - Until that PR merges, developers and QA can configure a local unpacked extension ID via the `DITTO_COMPANION_EXTENSION_ID` environment variable or the **Developer / unpacked extension ID** field inside **Settings › On this computer › Local browser**.

## Automated releases

The `Release HeyDitto for Chrome` workflow compiles the Ditto renderer from the
published ditto-app tag and adds the generated HTML, JavaScript, styles, and
assets to the extension ZIP. The packaged side panel loads that local renderer.
The renderer uses the live Ditto APIs. The email link opens the hosted return
page, whose bundled Chrome content script can deliver the one-time link only to
the panel in the profile and window that requested it.

The workflow packages the app release version and verifies the ZIP before the
publisher job gets a short-lived Google access token. The GitHub
`chrome-web-store` environment supplies `CHROME_WEB_STORE_PUBLISHER_ID`,
`CHROME_WEB_STORE_WORKLOAD_IDENTITY_PROVIDER`, and
`CHROME_WEB_STORE_SERVICE_ACCOUNT`. The workload identity must be scoped to
`ditto-assistant/ditto-app`, its `main` branch, the release workflow, and that
environment. Add the dedicated account in the Chrome Web Store publisher
settings after reviewing its publisher-wide access. No service-account key is
required.

Submit the initial packaged version as Unlisted in the dashboard. Chrome
requires one manual publication after setting or changing visibility. Enable the
`CHROME_WEB_STORE_AUTOMATION_ENABLED` repository variable after the initial release
and after validating a dry run against a stable app tag. Later app releases
invoke the workflow automatically and go through Google's normal review at the
item's existing visibility.

When Google is reviewing an update, the publisher leaves that review in place.
A scheduled run checks the latest stable ditto-app release again every six hours.
