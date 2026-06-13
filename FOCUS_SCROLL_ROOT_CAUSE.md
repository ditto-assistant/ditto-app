# Voice Typing Focus Loss + Scroll Jump — Root Cause

## Symptoms

While using OS voice typing / dictation (iOS Safari, Chrome Android, desktop OS
dictation), as soon as the user speaks a phrase:

1. The chat composer `<textarea>` **loses focus** mid-phrase (dictation stops).
2. The viewport **jumps to the top of the chat feed**.

## Root cause

The offending code path is the **controlled-value write-back in the shared
`Textarea` component** (`src/components/ui/textarea.tsx`):

```tsx
// before
prop:value={local.value ?? ""}
```

`prop:value` compiles to a SolidJS effect that re-assigns `textarea.value`
**every time the bound signal changes**. In the composer, that signal is
`message()` from `ComposeContext`, updated by `SendMessage`'s
`onInput={handleTextareaChange}` handler.

OS voice typing / dictation (and any IME) does **not** insert text as discrete
keystrokes. It runs a **composition session**:

```
compositionstart → compositionupdate (interim results) → … → compositionend
```

Each interim result fires an `input` event with `event.isComposing === true`.
That triggers the chain:

```
dictation interim result
  → input event (isComposing = true)
  → handleTextareaChange → setMessage(value)
  → message() signal changes
  → prop:value effect runs → textarea.value = message()   ← writes mid-composition
```

**Writing to `el.value` while a composition is active aborts the composition
session.** Browsers respond by:

- terminating the dictation session and **blurring the textarea** (iOS Safari /
  Chrome Android), which dismisses the soft keyboard / dictation bar; and
- collapsing/resizing the visual viewport as the keyboard disappears.

The blur then kicks off the composer's focus-recovery machinery (the
`window` `focus`/`pageshow`/`visibilitychange` listeners and the
`scheduleTextareaFocusForMobileKeyboard` re-focus timeouts), plus the
`visualViewport` `resize`/`scroll` handler that calls `scrollTextareaIntoView`.
That focus + scroll thrash, combined with the keyboard animation, repositions
the document — and because the **ChatFeed scroll-reset guard is only installed
while a response is streaming** (`installScrollResetGuard` runs inside the
`isStreaming` branch in `ChatFeed.tsx`), there is no protection while the user
is merely dictating a draft, so the feed ends up scrolled to the top.

Because regular typing is _not_ a composition, each keystroke's write-back is a
harmless no-op (the value already matches), which is why the bug only reproduces
with voice typing / IME — not normal typing.

## Fix

### 1. `src/components/ui/textarea.tsx` — composition-aware value sync (root cause)

- Track composition with `compositionstart` / `compositionend`.
- Replace the unconditional `prop:value` write-back with a guarded
  `createEffect` that:
  - **never writes `el.value` while a composition is in progress**, so the
    dictation session is never aborted; and
  - only writes when the DOM value actually differs (avoids needless cursor
    churn for normal typing).
- On `compositionend`, re-sync once so programmatic state changes that happened
  during the session (e.g. clearing the input after send) are applied cleanly.
- Consumer `ref` and `onCompositionStart` / `onCompositionEnd` handlers are
  still composed/forwarded, so behavior is otherwise unchanged.

This fixes voice typing for **every** consumer of `Textarea` (the main composer
in `SendMessage.tsx` and any other text inputs built on it).

### 2. `src/components/SendMessage.tsx` — suppress scroll side effects while composing

- Track composition via `onCompositionStart` / `onCompositionEnd` on the
  composer textarea.
- The `visualViewport` `resize`/`scroll` handler no longer calls
  `scrollTextareaIntoView` while a composition is in progress, so the dictation
  bar resizing the viewport can't fight the user's scroll position.

## Acceptance criteria mapping

1. **Focus retention** — the value write-back that aborted the composition is
   gone; interim and final dictation results no longer blur the input. ✅
2. **Scroll stability** — no `scrollIntoView` fires during voice input, and with
   focus retained the blur → re-focus → scroll thrash that jumped the feed no
   longer occurs. ✅
3. **Root cause identified & fixed** — the `prop:value` write-back during
   composition (documented above), removed/guarded. ✅
4. **Cross-platform** — composition events are the standard mechanism for OS
   dictation/IME on iOS Safari, Chrome Android, and desktop Chrome/Edge, so the
   guard applies uniformly. ✅

## Regression coverage

`src/components/ui/textarea.test.tsx` asserts:

- the controlled value still reflects into the DOM and `ref` forwards;
- the value is **not** overwritten during an active composition;
- the value re-syncs after `compositionend` (including programmatic clears);
- consumer composition handlers are still invoked.
