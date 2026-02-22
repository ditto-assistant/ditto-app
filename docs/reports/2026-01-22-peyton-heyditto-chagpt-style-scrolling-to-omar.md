# 📜 Engineering Report: Chat V3 Scroll Architecture & Final Pivot

**To:** Omar
**From:** Peyton
**Date:** Jan 22, 2026
**Subject:** Final Architecture: "Native Flow" & Removal of Autoscroll Logic

## 1. Executive Summary

We have completed the refactor of the Chat Feed. We have moved away from complex, fighting-the-browser solutions (like `column-reverse` and aggressive JS loops) to a **Native Anchoring** architecture.

The final system relies on standard Column layout, native browser behavior for streaming, and a **Monotonic Gesture Buffer** for mobile polish. We have essentially deleted 80% of the scroll management code, resulting in a system that feels stable, premium, and "boring" in the best way.

---

## 2. Core Philosophy: The "No Autoscroll" Paradigm

Through reverse-engineering and deep debugging, we validated that the effortless feel of ChatGPT comes not from _smart_ autoscroll, but from **no autoscroll at all.**

We have removed the concept of "keeping the user at the bottom." Instead, we rely on strict browser physics:

1.  **Case A (Underflow):** If content is shorter than the screen, it grows downward. The view never moves. Nothing to manage.
2.  **Case B (Overflow, User at Bottom):** When new content arrives, it increases `scrollHeight`. Because the user's `scrollTop` was already maxed, the browser naturally keeps the bottom in view. **Zero code runs.**
3.  **Case C (Overflow, User Scrolled Up):** The browser respects the current `scrollTop`. New content appends silently off-screen. We do not snap them back.

**The Decision:** We officially stop issuing imperative `scrollToBottom()` commands during streaming. If content grows and the user was there, the browser keeps them there. If they weren't, we must not move them. Ending a stream is no longer a layout event.

---

## 3. The New Architecture

### A. Standard Flex Column (No `column-reverse`)

We abandoned `column-reverse` because it forces the browser to perform "scroll anchoring compensation" when content grows visually upward, causing phantom jumps.

- **New Layout:** Standard `flex-direction: column`.
- **Anchoring:** We **disable** browser scroll anchoring (`overflow-anchor: none`) to prevent fighting with our JS scroll during boot/streaming. Safari has no support for this CSS property anyway (~20% of users), so we don't rely on it.

### B. The "Monotonic" Gesture Buffer

We implemented a large bottom padding (approx `50vh`) to allow users to swipe the newest messages up to eye level, rather than having them stuck at the screen edge.

- **Implementation:** We activate this buffer **exactly once**—the moment the user sends their first message.
- **Why Monotonic (Never Remove)?** We discovered that if we toggle the buffer off after streaming, and the user has scrolled into that space, removing it causes a massive Layout Shift (CLS). By making it **monotonic** (add once, never remove), we guarantee layout stability.

### C. The "Slide-Up" Interaction (The Only JS Scroll)

Since we removed active autoscroll, we perform **one single JavaScript scroll action** per turn:

1.  User clicks Send.
2.  We calculate the position of the user's new message.
3.  We scroll so the **User Message BOTTOM aligns with the Viewport TOP** (minus ~80px padding, keeping a sliver visible).
4.  **Result:** The prompt slides up, the Monotonic Buffer activates, and the stage is cleared for the AI response to stream in naturally via browser physics.

---

## 4. Problem/Solution Matrix (Validations)

| Problem                    | Root Cause                            | Fixed By                                                                                             |
| :------------------------- | :------------------------------------ | :--------------------------------------------------------------------------------------------------- |
| **Streaming Jitter**       | JS fighting user scroll input.        | **Removed Autoscroll.** We trust browser native expansion.                                           |
| **"Bouncy" Mobile Scroll** | Safari overscroll conflicts.          | `overscroll-behavior-y: none` on the container.                                                      |
| **Android Input Locked**   | Touch events bubbling to parent.      | `touch-action: pan-y` on the textarea.                                                               |
| **Infinite Scroll Jumps**  | Prepending history shifted view.      | **Dynamic Compensation:** Capture `scrollHeight` pre-fetch, adjust `scrollTop` by delta post-render. |
| **Ghost Submissions**      | "Fullscreen" button triggered submit. | Added `type="button"` to toggle controls.                                                            |

---

## 5. The "Golden Logic" (Simplicity)

The scroll code has collapsed to almost nothing. This is the behavior model we are shipping:

1.  **On Send:** Trigger "Slide-Up" animation. Activate Monotonic Buffer.
2.  **During Stream:** Do nothing. (Browser handles growth).
3.  **On History Load:** Adjust scrollTop by the height of new old messages.

We are not removing a feature; we are removing the friction that made the app feel "non-native."

**Verdict:** Stable. Ready for release.

---

## 6. Detailed Audit Reports

For deeper technical analysis, see the comprehensive meta-analysis:

📁 **`docs/audits/2026-01-22-scroll-architecture-meta-analysis/`**

| Report                                   | Description                             |
| ---------------------------------------- | --------------------------------------- |
| `00-summary.md`                          | Executive summary of all findings       |
| `cartographer-current-implementation.md` | Verified current implementation details |
| `archivist-existing-docs-analysis.md`    | Analysis of 54 scroll-related documents |
| `flux-solidjs-scroll-patterns.md`        | SolidJS-specific scroll patterns        |
| `chronicle-alpha-commits-1-200.md`       | Recent commit history (Jan 7-22, 2026)  |
| `chronicle-beta-commits-201-400.md`      | Commit history (Mar 2025 - Jan 2026)    |

### Key Implementation Files

- **`src/components/ChatFeed.tsx`** (390 lines) - Core scroll component
- **`src/components/CustomScrollToBottom.tsx`** (183 lines) - Scroll button, geometry only
- **`src/components/ChatFeed.css`** - Scroll containers, `overflow-anchor: none`
- **`src/components/ChatFeed/constants.ts`** - Scroll constants (150px tolerance, 80px sliver)
