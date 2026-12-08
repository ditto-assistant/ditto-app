# Ditto Companion — Chrome Web Store Listing Draft & Activation Runbook

Epic: `DITTO-3253` · Issue: `DITTO-3260` (P4d)  
Extension source: `extensions/ditto-companion/`  
Reproducible packager: `node scripts/build-ditto-companion-extension.mjs --verify`

> **Status: Ready for owner review — NOT published.** Publishing requires Omni Aura's Chrome Web Store developer account and Peyton's approval.

---

## 1. Store Listing Copy

- **Name:** `Ditto Companion`
- **Category:** Productivity
- **Language:** English (United States)
- **Homepage URL:** `https://heyditto.ai`
- **Support URL:** `https://heyditto.ai/support` (or `mailto:support@heyditto.ai`)
- **Privacy Policy URL:** `https://heyditto.ai/privacy`

### Short Summary (≤ 132 characters)

> Ditto chat in Chrome's native side panel, with live agent tab indicators and instant Take over, Hand back, and STOP controls.

_(125 characters)_

### Detailed Description

> **Ditto Companion** brings Ditto directly into Chrome's native side panel alongside your tabs — just click the Ditto toolbar icon to open Ditto chat without switching windows.
>
> Designed for use with **Ditto Desktop** and **Ditto Browser** (an isolated Chrome profile managed by Ditto Desktop):
>
> - **Ditto Chat in Chrome's Side Panel:** Ask Ditto questions and follow along with your tasks in Chrome's built-in side panel (`https://app.heyditto.ai`).
> - **Live Agent Tab Indicators:** Automatically groups tabs driven by your Ditto agent into a labeled **"Ditto"** tab group and updates the toolbar badge so you always know when Ditto is active, paused, or stopped.
> - **Instant Human Control:** One-click **Take over**, **Hand back**, and **STOP** controls talk directly to Ditto Desktop on your computer over Chrome Native Messaging.
> - **Minimal Permissions & Privacy by Design:** Ditto Companion does **not** request `debugger`, `cookies`, `tabs`, `scripting`, or any website host permissions. It never reads your cookies, passwords, browsing history, or webpage contents.

---

## 2. Single-Purpose Description (CWS Review Form)

> Ditto Companion displays Ditto chat (`https://app.heyditto.ai`) in Chrome's native side panel and provides local agent-status indicators (tab group and toolbar badge) plus Take over / Hand back / STOP controls via Native Messaging to Ditto Desktop.

---

## 3. Permissions Justification (CWS Review Form)

Ditto Companion requests **only three** narrow permissions in `manifest.json`:

| Permission        | Why it is required                                                                                                                                                                                                                                                                                                             | What it does NOT access                                                            |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------- |
| `sidePanel`       | Displays Ditto chat (`https://app.heyditto.ai/?surface=chrome-sidepanel`) inside Chrome's native side panel (`sidepanel.html`) and opens the panel when the user clicks the extension icon.                                                                                                                                    | Cannot read or inject scripts into other tabs.                                     |
| `tabGroups`       | Groups tabs that Ditto Desktop reports as active agent tabs into a visible `"Ditto"` tab group and updates its color/label when the user takes over, pauses, or stops the agent.                                                                                                                                               | Without `tabs` or host permissions, Chrome redacts tab URLs, titles, and favicons. |
| `nativeMessaging` | Connects to Ditto Desktop's local Native Messaging host (`ai.omniaura.ditto.companion`) strictly inside Ditto's isolated profile (`NativeMessagingHosts/`) to receive agent control state (`agent` / `human` / `paused` / `localStopped`, active tab indices) and send user-initiated Take over, Hand back, and STOP commands. | Never transmits cookies, webpage DOM/HTML/text, browsing URLs, or credentials.     |

### Permissions explicitly NOT requested

- **No `debugger`** — core automation runs over Ditto Desktop's `--remote-debugging-pipe` in its isolated profile, never via `chrome.debugger`.
- **No `host_permissions` (`<all_urls>`, etc.), `scripting`, `activeTab`, `tabs`, or `cookies`** — the extension cannot inspect or modify web pages or read cookies.
- **No `externally_connectable`** — web origins (including `*.heyditto.ai`) cannot message the extension or access Native Messaging.
- **Strict extension CSP:** `script-src 'self'; object-src 'self'; frame-src https://app.heyditto.ai; connect-src 'none'`.

---

## 4. Privacy & Data Usage Disclosure (CWS Privacy Tab)

- **Does the extension collect or transmit user data?** **No.**
  - The extension itself makes zero network requests (`connect-src 'none'`) and does not collect, store, or transmit personally identifiable information, health info, financial/payment info, authentication info, personal communications, location, web history, user activity, or website content.
  - Signing into Ditto chat occurs directly inside the standard `https://app.heyditto.ai` web application framed in the side panel, governed by Ditto's standard privacy policy (`https://heyditto.ai/privacy`).
  - Native Messaging messages between the extension and Ditto Desktop are strictly local to the user's computer and carry only agent state enums, tab indices, and user button actions (`take_over`, `hand_back`, `stop`).
- **Limited Use certification:**
  - Data is not sold to third parties.
  - Data is not used or transferred for purposes unrelated to the item's single purpose.
  - Data is not used or transferred to determine creditworthiness or for lending purposes.

---

## 5. Activation Steps for Peyton (Chrome Web Store Publication)

1. **Build or download the reproducible archive:**
   - Download the `ditto-companion-extension` artifact from the `Package Ditto Companion Extension` GitHub Actions workflow on `main`, **or** run locally:
     ```bash
     node scripts/build-ditto-companion-extension.mjs --verify
     ```
   - Verify the SHA-256 matches `dist/ditto-companion-0.1.0.zip.sha256`.
2. **Upload under Omni Aura's Chrome Web Store Developer account:**
   - Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) under Omni Aura's publisher account ($5 one-time registration if not already active).
   - Click **New Item** and upload `ditto-companion-0.1.0.zip`.
   - Paste the listing copy, single-purpose description, permission justifications, and privacy disclosures from Sections 1–4 above.
   - Upload store graphics (128×128 icon from `extensions/ditto-companion/icons/icon-128.png` + 1280×800 side-panel screenshot).
   - Record the **32-character Chrome Web Store Extension ID** assigned to the item (visible in the dashboard URL immediately after upload, even while in Draft).
3. **Submit for CWS review** (recommend `Unlisted` first for internal dogfooding, then `Public` when `local_computers` launches).
4. **Pin the published Extension ID in Ditto Desktop and Hosting CSP (`DITTO-3656`):**
   - Set `PUBLISHED_COMPANION_EXTENSION_ID` in `desktop/runtime/src/browser-companion-bridge.cjs` to the 32-character CWS ID in a small follow-up PR.
   - In the same follow-up PR, tighten `Content-Security-Policy: frame-ancestors 'self' chrome-extension:` in `firebase.json`, `firebase.v2.json`, and `public/_headers` to `frame-ancestors 'self' chrome-extension://<PUBLISHED_COMPANION_EXTENSION_ID>` (keep `X-Frame-Options` absent so Chrome does not block the side-panel iframe).
   - Until that PR merges, developers and QA can configure a local unpacked extension ID via the `DITTO_COMPANION_EXTENSION_ID` environment variable or the **Developer / unpacked extension ID** field inside **Settings › On this computer › Local browser**.
