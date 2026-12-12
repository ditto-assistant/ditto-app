# HeyDitto Chrome extension listing and release

Epic: `DITTO-3253` · Issue: `DITTO-3260` (P4d)  
Extension source: `extensions/ditto-companion/`  
Reproducible packager: build the Chrome renderer, then run `node scripts/build-ditto-companion-extension.mjs --verify`

The Chrome Web Store item ID is `mfomnbkcgpacpknanlcfhbcofpcjjhoh`.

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

> Open HeyDitto from the Chrome toolbar to chat alongside your tabs. The extension includes the sidebar interface and connects to HeyDitto for sign-in and chat.
>
> Connect Ditto Desktop and open Ditto Browser to see when your agent is active. HeyDitto groups agent tabs, shows their status on the toolbar, and gives you Take over, Hand back, and STOP controls.
>
> When you sign in by email, open the link in the Chrome profile that requested it. HeyDitto handles your account information, chats, and usage data under the Ditto Privacy Policy. The sidebar exchanges agent status and control commands with Ditto Desktop on your device.

---

## 2. Single-Purpose Description (CWS Review Form)

> HeyDitto provides Ditto chat in Chrome's side panel. When connected to Ditto Desktop, it shows which Ditto Browser tabs the agent is using and lets the user take over, hand back, or stop the session.

---

## 3. Permissions Justification (CWS Review Form)

| Permission                                                        | Why it is required                                                                                                                                   |
| ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `sidePanel`                                                       | Opens the packaged HeyDitto chat interface in Chrome's side panel when the user clicks the toolbar icon.                                             |
| `tabGroups`                                                       | Uses tab identifiers supplied by Ditto Desktop to group agent tabs and display their control state.                                                  |
| `nativeMessaging`                                                 | Receives agent state and tab identifiers from Ditto Desktop's local host and relays the user's Take over, Hand back, and STOP commands to that host. |
| `https://auth.heyditto.ai/chrome-email-sign-in.html`              | A packaged content script runs on the dedicated email sign-in return page to send the requested link back to the originating Chrome profile.         |
| `https://api.heyditto.ai/*`                                       | Connects the packaged interface to Ditto's account and chat APIs.                                                                                    |
| `identitytoolkit.googleapis.com` and `securetoken.googleapis.com` | Verifies the user's Firebase sign-in and refreshes the resulting session.                                                                            |
| `firebaseinstallations.googleapis.com`                            | Registers the Firebase installation for the packaged renderer.                                                                                       |

The Chrome Web Store package includes the HTML, JavaScript, styles, and assets for the sidebar and email-link content script. Select **No, I am not using remote code** in the review form. Network requests exchange data with HeyDitto and Firebase.

---

## 4. Privacy & Data Usage Disclosure (CWS Privacy Tab)

- **Packaged sidebar:** The renderer handles account details, authentication, conversations, and related usage data under the [Ditto Privacy Policy](https://heyditto.ai/privacy).
- **Local Native Messaging:** The extension exchanges agent status, task labels, computer identifiers, active-tab indices, and control actions with Ditto Desktop on the same device.
- **Store disclosure:** Include authentication, chat, usage, and any applicable local activity data in the form. Google's disclosure rules cover local data handling. See [the Chrome Web Store User Data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq).
- **Limited Use certification:**
  - Data is not sold to third parties.
  - Data is not used or transferred for purposes unrelated to the item's single purpose.
  - Data is not used or transferred to determine creditworthiness or for lending purposes.

---

## 5. Activation Steps for Peyton (Chrome Web Store Publication)

1. **Build or download the reproducible archive:**
   - For the first Unlisted submission, download `heyditto-chrome-X.Y.Z` from the app deployment that cut tag `vX.Y.Z`. You can also dispatch `Release HeyDitto for Chrome` on main with that stable version and dry run enabled.
   - Verify the included SHA-256 checksum and confirm the version in the ZIP's root manifest matches the app tag. Use the release artifact for submission. The separate `heyditto-chrome-extension` QA artifact can contain unmerged code with the latest stable version.
2. **Upload under Omni Aura's Chrome Web Store Developer account:**
   - Sign in to the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) under Omni Aura's publisher account ($5 one-time registration if not already active).
   - Open the existing item and upload the verified ZIP from its **Package** tab. The Chrome Web Store assigns the item ID at the first upload, before review.
   - Paste the listing copy, single-purpose description, permission justifications, and privacy disclosures from Sections 1–4 above.
   - Upload store graphics (128×128 icon from `extensions/ditto-companion/icons/icon-128.png` + 1280×800 side-panel screenshot).
   - Record the **32-character Chrome Web Store Extension ID** assigned to the item (visible in the dashboard URL immediately after upload, even while in Draft).
3. **Submit for CWS review** (recommend `Unlisted` first for internal dogfooding, then `Public` when `local_computers` launches).
4. **Published extension ID pinned (`DITTO-3656`).**
   - `PUBLISHED_COMPANION_EXTENSION_ID` in `desktop/runtime/src/browser-companion-bridge.cjs` and the hosted `frame-ancestors` CSP header in `firebase.json`, `firebase.v2.json`, and `public/_headers` are pinned to `mfomnbkcgpacpknanlcfhbcofpcjjhoh`. The packaged extension loads the sidebar from its own Chrome extension origin.
   - Developers and QA can still override the extension ID for a local unpacked build via the `DITTO_COMPANION_EXTENSION_ID` environment variable or the **Developer / unpacked extension ID** field inside **Settings › On this computer › Local browser**.

## Automated releases

The `Release HeyDitto for Chrome` workflow compiles the Ditto renderer from the
published ditto-app tag and adds the generated HTML, JavaScript, styles, and
assets to the extension ZIP. The packaged side panel loads that local renderer.
The renderer uses the live Ditto APIs. The email link opens the hosted return
page, whose bundled Chrome content script can deliver the one-time link only to
the panel in the profile and window that requested it.

Deploy the return page through the [standalone auth release](auth-release.md)
before submitting the extension. Verify the served auth route and complete a
fresh email-link sign-in with the packaged sidebar.

The first Unlisted release jumps directly to the stable app version. Each new
semantic release supplies the same X.Y.Z to the sidebar and the Chrome manifest.
The packager reads the version emitted by Vite and rejects mismatches with the
requested tag. Local builds default to the app's package.json version. The raw
unpacked development manifest has no role in release numbering.

The workflow builds the ZIP even while automatic submission is disabled.
Once enabled, the workflow verifies the ZIP before the
publisher job gets a short-lived Google access token. The GitHub
`chrome-web-store` environment supplies `CHROME_WEB_STORE_PUBLISHER_ID`,
`CHROME_WEB_STORE_WORKLOAD_IDENTITY_PROVIDER`, and
`CHROME_WEB_STORE_SERVICE_ACCOUNT`. The workload identity must be scoped to
`ditto-assistant/ditto-app`, its `main` branch, the release workflow, and that
environment. Add the dedicated account in the Chrome Web Store publisher
settings after reviewing its publisher-wide access. No service-account key is
required.

Submit the initial packaged version as Unlisted in the dashboard. Chrome
requires one manual publication after setting or changing visibility. Confirm
that the dashboard shows pending review with automatic publication enabled.
After a successful dry run against a stable app tag, set the repository variable
`CHROME_WEB_STORE_AUTOMATION_ENABLED` to `true`.

During the first review and subsequent reviews, the publisher reads the status
and leaves the submission in place. Uploads begin only after the first version
is live. Each app release triggers the workflow, and a scheduled run checks the
latest stable tag every six hours so that a newer release can catch up after
review. Updates retain the item's visibility and go through Google's review.
