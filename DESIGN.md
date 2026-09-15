---
name: Ditto V2 Onboarding, Chat, and Cards
status: canonical design contract
reference_date: 2026-08-04
platforms: mobile, tablet, desktop, light theme, dark theme
---

# Ditto V2 design system

The user's September 14, 2026 brand-kit integration supersedes this document's
older monochrome palette, system-font-only, avatar-as-logo, and blinking-wordmark
guidance. Use [the current brand integration](docs/brand/brand-kit-integration-2026-09-14.md)
for asset roles, exact palettes, typography, and wavegrid motion. The interaction,
geometry, accessibility, and platform contracts below still apply.

## 1. Purpose and source of truth

Ditto V2 is a prompt-first communication surface in which conversation is the stable center and useful context appears around it. It should feel quiet, direct, native, and alive: a familiar message surface, a persistent command bar, and a finite stack of cards that asks for attention without becoming a dashboard.

This document is the canonical build contract for the V2 shell, onboarding conversation, message bubbles, card deck, Chat, Files, Friends, Search, Account, and Settings. When an implementation and this document conflict, fix the implementation unless a newer, explicitly approved design decision supersedes this contract.

### Evidence hierarchy

Use sources in this order:

1. Explicit user direction in the current task.
2. The August 4 reference board and its supplied component assets.
3. The July 30–31 board where August 4 is silent.
4. `Ditto.pdf`, especially page 38 for the canonical onboarding composition and pages 39–46 for card and completion states.
5. Existing product behavior that must be preserved: chat history, composer drafts, swiping, approvals, receipts, deep links, scroll, focus, real connector state, and device-safe-area behavior.
6. Current code only as a measurement and interaction reference, never as permission to preserve an obsolete visual or navigation rule.

The visible Figma hierarchy captured for node `510:245` identifies the current mobile screen as `screen/chat`, with `status-bar`, `nav-header`, `message-list`, an incoming bubble, `card/onboarding/step-1`, `message-bar/collapsed`, and a dock containing Chat, Files, Friends, and Search.

Direct live Figma context and live comments were not available during this pass: the Figma MCP endpoint reported the Starter-plan call limit, and the browser fallback returned HTTP 403. No unverified comment text is treated as fact here. The local hierarchy capture and exported PDFs are visual evidence, not a substitute for a comment transcript. If live comments become available later, reconcile them against the source order above and record any deliberate change rather than silently changing behavior.

### Resolved conflicts

- The shared mobile composer is persistent on all primary surfaces. List screens do not hide it.
- The canonical primary-navigation names are **Chats**, **Files**, **Friends**, and **Search**. Files retains `/files` as its route. **Storage** is reserved for infrastructure, connection, quota, and settings language such as DittoStorage; it is not the name of the primary user-facing destination.
- Account and Settings are entered through the profile/menu affordance; they are not a fifth dock destination. The composer and primary dock remain visible while these screens are open unless an explicit full-screen modal temporarily covers them.
- The mobile dock layout box is exactly **58 px high**. The composer sits directly above it with a **2 px gap**.
- A left swipe dismisses the current queued card. It does not save the entire deck, approve an action, reject an approval, or close onboarding.
- A right swipe pulls the current queued card into an active state. It does not itself authorize a side effect.
- All visible Ditto eyes close vertically, top-to-bottom in screen space. Rotation of a containing wordmark must not turn the blink sideways.
- No fake phone frame, Dynamic Island, status bar, home indicator, or mobile grid is part of the production app. Review mockups may show hardware; the app must not.

## 2. Product principles

### Conversation is the home surface

The user should always know where to speak to Ditto. The command composer is shared chrome, not a feature exclusive to Chat. In Chat it addresses the active conversation. On Files, Friends, Search, Account, or Settings it begins a new Ditto turn with that surface as explicit context. It never silently posts into a previously selected unrelated thread.

### One card, one identity

A card keeps its identity as it changes from suggestion to active work to approval, live progress, result, or error. The interior morphs; a new route, a duplicate message, or a replacement card shell does not appear for every phase.

### Attention is finite

The deck is a queue, not an endless feed. A badge reports the real number of queued cards. Dismissed or pulled cards leave the queue immediately. When the count reaches zero, the deck disappears completely.

### Chrome is neutral; meaning may keep color

Navigation, selection, buttons, sheets, card shells, and settings chrome are monochrome. Preserve color only where it carries meaning: a source identity, artwork, live media, semantic status, a user-sender message token, warning, success, or destructive state. Never use a rainbow, gradient, or arbitrary accent to make neutral UI feel more exciting.

### Real state only

Connected means verified connected. “Authorization started” is not “Connected.” An approval must state what will happen. A receipt must point to what happened. Privacy, performance, availability, credit, and storage claims must come from approved product truth, not from reference-board placeholder copy.

### Preserve context

Changing destinations, opening drawers, resolving cards, and loading data must preserve chat draft, focused input, scroll position, active graph/workspace, and the current card phase. Loading one surface must not remount the whole shell.

## 3. Foundation tokens

The token names below are semantic. Components consume semantic tokens rather than raw color values.

### Color

| Token     |                  Light |                     Dark | Use                                                     |
| --------- | ---------------------: | -----------------------: | ------------------------------------------------------- |
| Canvas    |              `#f0f0f0` | `oklch(13.5% 0.006 265)` | App ground and message-list ground                      |
| Surface   |              `#f8f8f8` | `oklch(17.5% 0.006 265)` | Cards, bubbles, panels, inputs                          |
| Raised    |              `#e6e6e6` |   `oklch(24% 0.006 265)` | Selected neutral state, backing card, quiet controls    |
| Ink       |              `#101010` |   `oklch(94% 0.004 265)` | Primary text and strongest neutral action               |
| Muted     |              `#6a6a6a` |   `oklch(69% 0.006 265)` | Secondary text and inactive icons                       |
| Line      |              `#d7d7d7` |   `oklch(32% 0.006 265)` | Borders and separators                                  |
| Island    |              `#101010` |   `oklch(12% 0.006 265)` | Microphone button and real native activity capsule only |
| Selection | `oklch(90% 0.004 265)` |   `oklch(29% 0.006 265)` | Selected dock item and segmented controls               |
| Danger    |   `oklch(52% 0.17 28)` |     `oklch(65% 0.16 28)` | Delete, revoke, block, and actual errors                |
| Positive  |  `oklch(44% 0.09 160)` |    `oklch(72% 0.09 160)` | Verified success only                                   |

Source/service colors belong to the source icon or source-owned preview, not to the surrounding button. If the sent-message blue token is retained, it communicates sender ownership only; do not reuse it as a general accent.

### Typography

Use the native system stack: `-apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", sans-serif`. Use the display face only when the platform supplies it. No decorative display font appears in controls.

| Role     | Size / line | Weight | Tracking | Use                                         |
| -------- | ----------: | -----: | -------: | ------------------------------------------- |
| Metadata |  12 / 16 px |    500 |        0 | Time, status, source, count support         |
| Control  |  14 / 18 px |    600 |  -0.01em | Buttons, dock labels, tabs                  |
| Body     |  16 / 22 px |    400 | -0.012em | Messages, explanatory copy, fields          |
| Section  |  20 / 24 px |    650 | -0.025em | Card titles, section headings               |
| Title    |  28 / 32 px |    700 |  -0.04em | Singular onboarding or empty-state headline |

Message body may render at 15 / 20.7 px in dense lists, but production copy never falls below 12 px. Truncate one-line metadata; wrap human-readable content. Avoid uppercase except for very short structural labels.

### Spacing, geometry, and elevation

| Token                   |                                              Value |
| ----------------------- | -------------------------------------------------: |
| Space 1–6               |                            4, 8, 12, 16, 24, 32 px |
| Minimum target          |                                         44 × 44 px |
| Mobile horizontal inset | 14 px minimum; 21 px at the 402 px reference width |
| Control radius          |                                              10 px |
| Panel radius            |                                              16 px |
| Shell radius            |                                              22 px |
| Pill radius             |                                             999 px |
| Message radius / tail   |                                       20 px / 5 px |
| Card radius             |                                              24 px |
| Content rail            |                                     900 px maximum |
| Message rail            |                                     852 px maximum |
| Desktop message inset   |                                              24 px |

Surfaces are flat by default. Use a border or a tonal step first. A selected card may use `0 10px 28px rgb(0 0 0 / 0.08)`. Menus and drawers may use a stronger overlay shadow. Static rows, dock items, and ordinary bubbles are shadowless.

### Motion

| Motion    | Duration | Curve                | Use                                    |
| --------- | -------: | -------------------- | -------------------------------------- |
| Fast      |   120 ms | ease-out quart       | Press, icon, hover                     |
| State     |   190 ms | ease-out quart/quint | Selection, label, card-interior change |
| Surface   |   240 ms | ease-out expo        | Sheet, drawer, grouped content         |
| Card exit |   220 ms | ease-out expo        | Committed swipe exit                   |

Movement explains continuity. It does not decorate. Prefer opacity plus 4–12 px translation; never animate layout continuously. Under `prefers-reduced-motion`, remove parallax, card rotation, spring, and automatic brand motion; state changes remain immediate or use a short opacity change.

The Ditto blink runs infrequently (the current brand rhythm is six seconds). Every visible eye compresses with `scaleY`, closing top-to-bottom in screen coordinates. Transform composition must preserve the vertical screen-space axis even when the glyph or wordmark is rotated.

## 4. Responsive shell

### Production chrome rule

Use the actual environment, not viewport guessing alone:

- Native iOS/Android: respect platform safe-area insets and status-bar ownership.
- Installed PWA/mobile browser: respect CSS safe areas, but do not draw an imitation device frame.
- Desktop/browser: no Dynamic Island, no fake status bar, no home indicator, and no camera cutout.
- A Ditto live-activity capsule may appear only when the runtime supports the real native activity surface and there is genuine activity to report. A desktop toolbar must never imitate mobile hardware.

The camera/video icon in the header starts or ends Live Mode and exposes its pressed state. The microphone in the composer captures voice input. An audio-file icon means an attachment/media type. These three controls are not interchangeable.

### Mobile: 0–767 px

The mobile shell is one column:

1. OS-owned safe area.
2. App header, normally 52–56 px.
3. Scrollable destination content.
4. Persistent command composer, 56 px layout height with 48 px controls.
5. Exactly 2 px vertical gap.
6. Persistent primary dock, exactly 58 px high.
7. Bottom safe area.

The reserved bottom region is therefore `56px + 2px + 58px + env(safe-area-inset-bottom)`. Every scrolling surface uses matching bottom padding and scroll padding, so the final row, bubble, card, or menu target can clear the composer and dock.

The August 4 phones are reference canvases, not a requirement to render an iPhone bezel. A mobile production screen is a fluid single column; it is not a scaled grid of preview phones.

### Tablet: 768–1023 px

Keep the same command composer and primary dock unless the product is in an explicit desktop-window layout. Widen the content rail, allow a two-pane list/detail arrangement when it helps, and keep the same component grammar. Do not show both a full desktop sidebar and the mobile dock at once.

### Desktop: 1024 px and wider

Use one left sidebar and one main working canvas. The sidebar defaults to `clamp(360px, 32vw, 480px)`, including its navigation rail. Its visible trailing-edge grip lets desktop users resize it from 264 to 800 px while retaining at least 480 px for the main canvas. Save the chosen width; double-clicking the grip restores the responsive default. A narrower window temporarily clamps the width without discarding the preference. Mobile and tablet drawers do not expose resizing or use this desktop width. The sidebar carries the same primary destinations and profile entry as the mobile dock/menu. The main content uses the same header, rows, bubbles, cards, and composer; do not invent a second desktop-only information architecture.

The command composer remains attached to the bottom of the main canvas. The mobile dock is absent because the sidebar owns primary navigation. The composer content maxes out at the message rail rather than stretching across the whole window. Settings may use a narrow settings sub-navigation inside the main canvas, but never a second global sidebar.

## 5. Shared command composer and dock

### Composer

The mobile composer and dock sit inside one edge-to-edge bottom drawer. The
drawer touches the left, right, and bottom viewport edges, has rounded upper
corners only, and owns the bottom safe-area fill. It is not a floating pill.
Its internal controls may use restrained neutral gradients, inset highlights,
and layered soft shadows to reproduce the approved dimensional material; this
depth never introduces arbitrary app-chrome color.

When context or model controls are available, they occupy an additional row
inside this same drawer and the drawer extends upward to contain them. They do
not float above the composer as a separate shelf, card, or overlapping panel.

The mobile composer is one horizontal command surface:

- Left: 48 px circular plus target. It opens a sheet for camera, photos/video, file upload, audio/video recording, list/action creation, and approved model/harness choices.
- Center: a flexible 48 px pill with the placeholder **“Message Ditto”**. It accepts text and expands vertically only while editing, without covering the last content row.
- Right: 48 px black/ink circular microphone when empty. When text is sendable, the right control may become an explicit send control while retaining the same target.

At the 402 px reference width the source asset places these at x = 21, 77, and 333 with 8 px gaps. Preserve that proportional rhythm at narrower widths; never shrink an interactive control below 44 px.

The composer is persistent on **Chat, Files, Friends, Search, Account, and Settings**. On non-Chat surfaces, submitting creates a new Ditto turn whose visible context label names the originating surface or selected item. The destination does not disappear before the user sees that context. Drafts are isolated by destination/conversation and restored when returning.

If the keyboard opens, the composer rides immediately above it and the dock may remain below only where the platform has room. It must not be duplicated inside the scroll view. Closing the keyboard restores the exact composer-over-dock stack.

### Primary dock

The dock is a 58 px layout box directly beneath the composer. It contains:

- A grouped capsule for **Chats**, **Files**, and **Friends**.
- A detached 52 × 52 px circular **Search** control centered inside the 58 px dock row.

Use the shared `V2AppIcons` semantic wrappers backed by Iconoir for chat, files, people, microphone, and search. Keep the rounded 1.75 px V2 stroke treatment and the document icon labeled **Files**. Do not add copied or hand-transcribed third-party SVG geometry directly to product components.

The selected destination gets a neutral filled pill inside the grouped capsule. Icon and label are both present. Selection is communicated through fill, contrast, and accessible current-page state, never color alone. The Search circle is detached by the same visual gap as the reference and gains its own selected surface when active.

The dock persists while Account or Settings is shown, with no false selected primary item if those surfaces were opened independently. If Settings was opened from a primary destination, that prior destination may remain a quiet contextual selection, but Settings must be named clearly in the header.

## 6. Headers, menus, and iconography

Mobile headers are one row. A root screen shows the Ditto/profile mark or current handle on the left and no redundant page title if the first content heading already names the screen. A detail screen uses a back button, avatar/source mark, title, and only the highest-value trailing action.

The profile trigger opens a sheet or drawer with **Profile**, **Settings**, and **Log out**. Destructive or sign-out actions are visually separated. Settings uses the established three-slider icon with square-dot knobs, not a generic gear. Menu actions use verbs and always name destructive consequences.

Use semantic HTML and accessible names even where the visual is icon-only. Every icon-only target is at least 44 × 44 px. Focus rings are visible in both themes. Popovers return focus to their trigger; drawers trap focus while open; back and Escape close only the topmost transient layer.

Workspace choice strips render only when the user has at least two real choices at that level. Life/Work is absent when only one mode exists, and workspace names are absent when the active mode contains only one workspace. Two or three short choices size to their content and center themselves. A strip expands only when its content needs the available width, then scrolls horizontally without shrinking its targets.

## 7. Chat and onboarding

### Chat list

The Chat destination opens a native-feeling conversation list:

- Search/action header.
- Optional Pinned Chat group.
- **Your Ditto** first when present.
- Conversation rows with avatar/source, title, one-line last message, time, and unread count.
- One subtle separator or spacing rhythm, not a card around every row.

Unread count, timestamps, and snippets must be real. Do not render sample people in a production empty state. Empty Chat shows a short invitation to start with Ditto while preserving the shared composer.

### New Chat / onboarding composition

Page 38 of `Ditto.pdf` is the canonical composition: four incoming welcome bubbles, then a `5 Cards` count pill over a white stacked **Connect Chats** card, followed by the existing shared composer and dock. Production renders this inside the app shell, without an iPhone frame or Dynamic Island.

The initial copy structure is:

1. A short welcome.
2. A plain-language description of Ditto across chats, files, and friends.
3. What Ditto can help the user handle.
4. A concise setup invitation.

Do not ship the reference sentence “fully private” or numerical benefit claims unless legal/product truth has approved them. Prefer specific, verifiable privacy copy such as what data is requested, where it is stored, and who can access it.

The initial queue contains five onboarding goals:

1. Connect Chats.
2. Connect Agents.
3. Claim your `@`.
4. Activate Account.
5. Silence the Noise.

These are semantic goals, not five permanently hard-coded layouts. The service list, action label, and privacy explanation come from real availability and account state. Already-completed goals are omitted; unavailable integrations are disabled with an explanation, not presented as working.

### Message grouping and bubble grammar

Consecutive messages from the same sender form one visual group:

- 3 px between bubbles within a group.
- 9 px after the group ends.
- The tail appears only on the final bubble in a group.
- Incoming onboarding bubbles use the raised/surface neutral, 17–18 px horizontal padding, and no shadow.
- Ordinary message bubbles use 9 px vertical and 13 px horizontal padding.
- User messages align right; Ditto/source messages align left.
- User max width is `min(78%, 36rem)`; assistant max width is `min(84%, 44rem)`.

The bubble tail is a small integrated curve, not a triangular speech sticker. Avatars appear once per group where identity would otherwise be ambiguous. Status, source, timestamp, and reactions sit outside the prose area and never crowd the last line.

Sent messages may use the semantic sender color only if it is retained consistently for ownership. Ditto and system messages remain neutral. Approval, error, and success meaning must include an icon and label in addition to any semantic color.

### Streaming and live state

Streaming text grows in the existing bubble without replacing row identity. Bottom-pinned users stay pinned; readers who scrolled upward retain their anchor. The composer remains mounted and focused. A live state may show a compact progress/status row, but it does not turn the whole conversation into a spinner.

## 8. Card and deck contract

### Resting deck

At most one card is interactive. Up to two backing layers communicate remaining depth:

- 5, 4, or 3 queued cards: two backing layers.
- 2 queued cards: one backing layer.
- 1 queued card: no backing layer.
- 0 queued cards: no count pill, card, backing layer, drag handle, invisible gesture target, or reserved deck spacer.

The active card is at most 370 px wide, with 24 px corners, 20 px padding, and a subtle `0 10px 28px rgb(0 0 0 / 0.08)` shadow. The first backing layer is offset about 7 px and rotated about 0.7 degrees; the second is offset about 13 px and rotated about 1.2 degrees. The count pill is 40 px high with 15 px horizontal padding and reads `5 Cards`, `1 Card`, and so on.

Card title is 22–23 / 25–27 px, weight 700. Supporting copy is 14–15 px at 1.4 line height. Main card controls are 48 px high, fully pill-shaped, and use 18 px semibold type only where the short action remains legible; longer labels step down to Control type.

### Exterior versus interior responsibility

| Exterior shell owns                          | Interior owns                                              |
| -------------------------------------------- | ---------------------------------------------------------- |
| Stable card identity and queue position      | Title, explanation, source identity, fields, and preview   |
| Count pill and backing layers                | Connector/account-specific content                         |
| Drag tracking, threshold, rotation, and exit | Suggestion, approval, live, result, and error presentation |
| Swipe labels and accessible equivalents      | Primary commit action and safe secondary action            |
| Focus transfer when a card leaves            | Validation, progress detail, and recovery copy             |
| Receipt/deep-link handoff                    | Real operation state                                       |

The interior never creates its own competing swipe system. The exterior never guesses whether a connector succeeded.

### Queue and swipe semantics

- Drag threshold: 72 px.
- Interactive drag is clamped near ±180 px.
- Resting rotation is proportional to drag, approximately `dragX × 0.025deg`.
- Committed exit travels at least 520 px or 80 viewport-width units and rotates about 8 degrees.
- **Left = Dismiss.** It removes only the current queued suggestion and advances the queue.
- **Right = Pull.** It removes the current suggestion from the waiting count and expands that same card into active work.
- Neither gesture approves, purchases, connects, sends, deletes, grants access, or rejects an approval.
- A card in active, approval, live, result, or error state is not swipeable. Resolve, defer, close, or return through an explicit interior control.
- The count changes only when a card actually leaves the waiting queue, not while it is merely being dragged.

Show the words **Dismiss** and **Pull** as the drag commits become likely. Also provide visible or screen-reader-accessible buttons with the same actions. Arrow-key or switch-control users must be able to traverse, dismiss, pull, and act without simulating a pointer drag.

### Card lifecycle

```text
queued suggestion
  ├─ dismiss → removed from queue → next suggestion or zero state
  └─ pull → active card
              ├─ needs input → form/selection in the same interior
              ├─ needs authority → approval state
              ├─ authorized → live progress
              └─ defer/close → explicit safe outcome

approval → approved → live → result receipt
         └─ declined → declined receipt or safe return

live → success → result receipt
     └─ failure → error with retry/change/cancel
```

The primary action names the operation: **Connect Telegram**, **Approve and Run**, **Send Message**, or **Create Folder**. Avoid vague “Continue” where the action changes external state. A connection card distinguishes authorization started, waiting for callback, connected and verified, denied, expired, and error.

### Completion and receipts

On success, the same card interior briefly becomes a result. It then settles into a compact receipt in the current conversation or originating surface. The receipt includes:

- What happened.
- The object or service affected.
- Time/status.
- A deep link to the resulting conversation, file, friend, setting, job, or connection.
- Undo/revoke only when the underlying action truly supports it.

The receipt preserves provenance. If a card came from Files and initiated a chat turn, returning through the receipt restores Files context and selection. Do not show “Message sent,” “Connected,” or “Approved” until the backend has verified that state.

## 9. Destination specifications

### Chat

Chat contains conversation list and conversation detail, including onboarding. Switching between them preserves the list scroll and conversation draft. The primary action is speaking or sending; source-specific calls/video appear only when supported. New chat is not a separate visual universe—it uses the same header, bubble, card, composer, and dock grammar.

### Files

Files is the user-facing home for files, memories, and graph-backed content. The root heading is **Your Graph** when showing the active graph. It supports:

- Search.
- Sort by name, date, or size.
- List and grid view.
- New Folder, Scan Documents, and Connect to Server when supported.
- Folder/file rows with semantic type icon, name, item count or metadata, and overflow actions.
- Source-backed folders such as Image, Audio, Desktop, Document, Download, Keyboard, or Automator only when real.

The list is canonical at narrow widths. Grid may appear when the viewport provides enough width; a 320 px device never becomes a tiny multi-column desktop grid. Folder color can identify a real content/source class, but selection and normal buttons remain neutral.

Opening a file or memory keeps the Files return path. Share, move, rename, delete, and graph access actions must state scope. A generated preview is clearly labeled as preview. Empty, loading, offline, denied, and error states all preserve the composer and dock.

### Friends

Friends is a people surface, not a settings subsection. The root contains **Friend Requests** followed by **All Friends**, with rows showing avatar, display name, trusted identifier, and only verified status. Sample identities never appear outside demo mode.

Row actions may include Profile, Message, Video, Files, and Migrate when real. Management actions may include Edit Contact, Privacy, Share Contact, Starred, Block, Report, Migrate to DittoChat, and Delete. Destructive actions are separated and confirmed; Block, Report, and Delete are not merged into one ambiguous action.

Friend profile uses a Public/Private segmented control only when the user can change that visibility. The page may show avatar/banner, handle, bio, links, connected chats, connected agents, connected files, and shared files. Service icons retain source identity color. The shared composer remains at the bottom and targets a new Ditto turn contextualized to the selected person or list.

### Search

Search is a primary destination, not only a popover. It searches the active permission scope across Chat, Files, Friends, cards/receipts, and supported settings. Before a query, show recent searches or helpful scope shortcuts only when real. Results are grouped by type with icon, primary label, context snippet, source, and modified time.

Search selection opens the real destination and preserves the query/back stack. Keyboard focus starts in the search field when appropriate but must not steal focus from an active composer draft. No-result copy explains the current scope and offers a scope change. Loading and errors do not clear an existing result list.

The persistent composer is separate from the search query field: the search field filters/navigates; the composer asks Ditto to act. Their labels and focus order must make that distinction obvious.

### Account and profile

Profile shows the identity other people can understand: display name, `@` handle, visibility, bio, links, and deliberately shared items. Account shows ownership and account controls: email/phone status, activation, plan/usage, devices, sign-out, and deletion. Do not mix editable public identity with billing or destructive account operations in one undifferentiated list.

Use a neutral or user-provided banner. Preserve user avatars and source artwork. A privacy switch names the audience and resulting effect. “Held,” “managed by you,” “verified,” or “public” appear only when true.

### Settings

Settings uses grouped rows and concise subpages. Core groups are Account, Profile, Privacy, Connections, Models/Agents, Notifications, Appearance, Accessibility, Data/Storage, and About where available. The mobile header clearly says **Settings** and provides a back path to the profile menu or originating surface.

The persistent composer remains available. A settings-originated prompt opens a Ditto turn with the current settings section attached as context, for example “Settings · Privacy,” rather than posting into an unrelated chat. The dock remains exactly below the composer. Native mobile billing continues to use the required external-browser handoff; do not surface an in-app Stripe checkout or portal.

## 10. Component states

Every interactive component defines at least these states:

| Component    | Required states                                                                                         |
| ------------ | ------------------------------------------------------------------------------------------------------- |
| Button       | rest, hover where supported, pressed, keyboard focus, disabled, loading                                 |
| Composer     | empty, focused, typed, multiline, attachment menu, recording, sending, error, offline                   |
| Dock item    | rest, current, pressed, focus, badge, unavailable                                                       |
| List row     | rest, pressed, selected, unread/new, loading, disabled, overflow open                                   |
| Card         | queued, dragging left, dragging right, settling, active, approval, live, result, error                  |
| Connector    | unavailable, ready, authorization started, callback pending, verified connected, denied, expired, error |
| Data surface | loading skeleton, content, empty, stale content with background error, offline, permission denied       |
| Receipt      | pending, verified success, verified failure, deep-link unavailable, undo/revoke available               |

Loading skeletons reuse the final layout so content does not jump. Background errors do not erase usable stale content. Empty state is an honest result, not a perpetual spinner.

## 11. Accessibility and input

- All controls use semantic buttons, links, fields, lists, headings, and dialogs.
- Minimum pointer target is 44 × 44 px; 48 px is preferred in the composer and cards.
- Text and essential icons meet WCAG AA in both themes.
- Focus order follows the visual top-to-bottom order, then composer, then dock.
- The card stack exposes the current position and remaining count to assistive technology.
- Drag actions have equivalent buttons and keyboard actions; no outcome depends on color or motion.
- Live progress uses a polite live region. Errors are associated with the relevant field/action and do not repeatedly announce.
- Opening a menu, sheet, or drawer moves focus intentionally; closing restores the trigger.
- Reduced motion removes card rotation and brand blink. Voice and recording state remain legible without animation.
- Zoom to 200% must not hide the final content row behind the command region.

## 12. Content and trust rules

Use short sentences and concrete verbs. Prefer “Connect Telegram” to “Continue,” “Remove access” to “Confirm,” and “Waiting for Telegram” to “Working.” Explain irreversible consequences before the action.

Never claim:

- A connector is connected before verification.
- A message was sent before acknowledgement.
- An inference is running without a real job.
- Privacy, encryption, local-only storage, or audience scope that the product cannot prove.
- A percentage improvement, unlimited plan, storage quota, or credit count without a real entitlement source.

Keep names stable across navigation, headings, receipts, and copy: Chats, Files, Friends, Search, Profile, Account, Settings. Internal legacy names do not leak into UI.

## 13. Verification matrix

### Required visual widths

- **320 × 568:** composer controls remain at least 44 px; one-column lists; no clipped card; dock is 58 px; final content clears the bottom region.
- **390 × 844:** matches the August 4 rhythm; one interactive card and up to two backing layers; composer and dock remain aligned.
- **402 px reference width:** dock and composer preserve the supplied SVG geometry and spacing.
- **768 × 1024:** tablet uses the same grammar without a mobile preview grid.
- **1440 × 900:** one sidebar, one canvas, no Dynamic Island, no mobile dock, main-canvas composer capped to its rail.

### Required behavioral checks

1. Navigate Chats → Files → Friends → Search → Settings. The composer remains present on mobile, with the dock immediately beneath it at 58 px.
2. Type a draft, change destination, and return. The correct draft and scroll position are restored.
3. Open the keyboard. The composer stays above it and the last content row remains reachable.
4. Drag a queued card less than 72 px. It returns without changing the count.
5. Dismiss left. Exactly one queued card leaves; no side effect runs.
6. Pull right. The same card becomes active; no authorization occurs until an explicit action.
7. Resolve all cards. At zero there is no count, backing layer, card, drag handle, hitbox, or spacer.
8. Complete a real action. The result becomes a receipt with a working deep link.
9. Fail or cancel authorization. The card says so and never shows Connected.
10. Toggle dark theme and 200% zoom. All states remain legible and reachable.
11. Enable reduced motion. The Ditto eyes stop blinking, card rotation is removed, and all actions remain understandable.
12. Render in desktop browser. No fake status bar, phone bezel, home indicator, or Dynamic Island appears.
13. Start Live Mode. The video/session control and microphone remain distinct and expose accurate active states.
14. Observe the app root while cold-loading each surface. The main shell, focused composer, and scroll containers are not removed and remounted.

## 14. Non-negotiable acceptance criteria

- The August 4 reference and exact dock/icon asset are visibly recognizable in the finished product.
- The mobile composer persists on Chat, Files, Friends, Search, Account, and Settings.
- The mobile dock is exactly 58 px and follows the composer by 2 px.
- Mobile primary destinations are Chats, Files, Friends, and Search; Account/Settings come from profile/menu while retaining bottom chrome.
- The app renders no fake device hardware.
- Desktop uses the same component grammar, one sidebar, and no mobile-island imitation.
- Onboarding begins as grouped incoming bubbles plus a finite five-card deck.
- One card identity survives suggestion → active → approval/live → result/error.
- Left dismisses one card; right pulls one card; neither gesture commits external effects.
- Zero cards means zero deck UI, including no handle or spacer.
- Chrome is monochrome; source/art/status color remains meaningful.
- Connected, sent, approved, and complete states are verified, not optimistic fiction.
- Every important action is keyboard, touch, pointer, and assistive-technology accessible.

## 15. Open evidence gap

The only material source gap is the unavailable live Figma comment transcript for file `Jh4ERrAIXPPtiPVxQrfO6S`, node `510:245`. Before treating any future comment as overriding this contract, capture the exact comment, author/context, node, and date; compare it with the August 4 exports and explicit user direction; then update this document with the resolved decision. Until then, do not infer new behavior from comment pins or from the names of exported screenshots.
