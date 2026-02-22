# Switch/Match Audit - Match Martinez

Ay caramba! Let me tell you, amigos, there is NOTHING that gets my blood pumping like finding chained `<Show>` components that are BEGGING to be `<Switch>`/`<Match>` patterns! When states are mutually exclusive - loading OR error OR success - you do NOT chain Shows like they are Christmas lights on your abuela's porch!

## Summary

After a passionate deep dive into the ditto-app codebase, I have discovered a MIXED situation. Some components are doing it RIGHT - beautiful `<Switch>`/`<Match>` patterns that make my heart sing! But others... ay, they are committing the cardinal sin of chained `<Show>` components for mutually exclusive query states.

**Total files using `<Show>`: 46**
**Files using `<Switch>`: 1** (MemoriesDashboardContent.tsx)
**Files using `<Match>`: 2** (MemoriesDashboardContent.tsx, VersionTemplate.tsx)

This tells me we have WORK to do!

## Show Chains Found

### Critical: Deeply Nested Shows for Query States

#### `/Users/peyton/code/ditto/ditto-app/src/components/CheckoutForm.tsx`

Santa Maria! This file has FIVE nested `<Show>` components handling mutually exclusive states:

```tsx
<Show when={!auth.isLoading() && !token.loading} fallback={<LoadingSpinner />}>
  <Show
    when={!auth.error()}
    fallback={<div>Auth Error: {auth.error()?.message}</div>}
  >
    <Show
      when={!token.error}
      fallback={<div>Token Error: {token.error?.message}</div>}
    >
      <Show when={auth.user()} fallback={<div>User not found</div>}>
        {(user) => (
          <Show when={user()?.email} fallback={<div>Email not found</div>}>
            {/* Form content */}
          </Show>
        )}
      </Show>
    </Show>
  </Show>
</Show>
```

This is a NIGHTMARE! These are mutually exclusive states: loading, auth error, token error, no user, no email, or success. Should be `<Switch>`/`<Match>`!

#### `/Users/peyton/code/ditto/ditto-app/src/components/modals/PersonalityAssessments/PersonalityAssessmentOverlay.tsx`

Lines 751-979 show chained `<Show>` components for query states:

```tsx
{
  /* Loading State */
}
;<Show when={loading() || memoryCountLoading || lastSyncQuery.isLoading}>
  {/* Loading UI */}
</Show>

{
  /* Error State */
}
;<Show
  when={
    !loading() && !memoryCountLoading && !lastSyncQuery.isLoading && error()
  }
>
  {/* Error UI */}
</Show>

{
  /* Syncing State */
}
;<Show when={isSyncing()}>{/* Syncing UI */}</Show>

{
  /* Empty State */
}
;<Show
  when={
    !loading() &&
    !memoryCountLoading &&
    !lastSyncQuery.isLoading &&
    !error() &&
    assessments().length === 0 &&
    !isSyncing()
  }
>
  {/* Empty UI */}
</Show>

{
  /* Success State with data */
}
;<Show
  when={
    !loading() &&
    !memoryCountLoading &&
    !lastSyncQuery.isLoading &&
    !error() &&
    assessments().length > 0
  }
>
  {/* Data UI */}
</Show>
```

Look at those conditions! They are REPEATING the same checks over and over! This is EXACTLY what `<Switch>`/`<Match>` was designed to prevent!

#### `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/SubjectsManagementView.tsx`

Lines 309-544 show chained Shows for states:

```tsx
<Show when={loading() && subjects().length === 0}>
  {/* Loading */}
</Show>
<Show when={!loading() && subjects().length === 0}>
  {/* Empty */}
</Show>
<Show when={subjects().length > 0}>
  {/* Content */}
</Show>
```

These are mutually exclusive! Perfect candidate for `<Switch>`/`<Match>`.

#### `/Users/peyton/code/ditto/ditto-app/src/components/ChatFeed.tsx`

Lines 1090-1243 show:

```tsx
{
  /* Show skeleton during auth or initial conversation loading */
}
;<Show when={isAuthLoading() || conversationHistory.isLoading}>
  <MessageSkeleton />
</Show>

{
  /* Main content - only show when not in initial loading state */
}
;<Show when={!isAuthLoading() && !conversationHistory.isLoading}>
  <Show
    when={messages().length > 0 || optimisticMessage()}
    fallback={/* empty */}
  >
    {/* Content */}
  </Show>
</Show>
```

The outer two Shows are mutually exclusive!

#### `/Users/peyton/code/ditto/ditto-app/src/components/chat-message/SeedMemoriesDisplay.tsx`

Lines 69-95 have nested Shows that could benefit from Switch/Match:

```tsx
<Show when={!isLoading()} fallback={<span>Loading...</span>}>
  <Show
    when={nodeData().preview}
    fallback={<span class="text-xs">View Memory...</span>}
  >
    <span class="truncate text-xs">{nodeData().preview}</span>
  </Show>
</Show>
```

#### `/Users/peyton/code/ditto/ditto-app/src/components/ReadAloudButton.tsx`

Lines 81-89 show nested Shows for icon states:

```tsx
<Show
  when={!(isLoading() && isThisAudioLoaded())}
  fallback={<Loader2 class="animate-spin" />}
>
  <Show when={isThisAudioPlaying()} fallback={<Volume />}>
    <Volume2 />
  </Show>
</Show>
```

Three mutually exclusive icon states: loading, playing, idle. Should be `<Switch>`/`<Match>`.

#### `/Users/peyton/code/ditto/ditto-app/src/components/Login.tsx`

Multiple areas with chained Shows for form states:

```tsx
<Show when={isPasswordReset()} fallback={/* sign in form */}>
  <Show when={resetEmailSent()} fallback={/* reset form */}>
    {/* success message */}
  </Show>
</Show>
```

## Good Examples

### `/Users/peyton/code/ditto/ditto-app/src/components/modals/MemoriesDashboard/MemoriesDashboardContent.tsx`

BRAVO! This file does it RIGHT! Lines 327-457 show the CORRECT pattern:

```tsx
<Switch>
  {/* Loading state */}
  <Match when={subjectGraphResult.isLoading || networkState().isInitialLoad}>
    {/* Loading UI */}
  </Match>

  {/* Error state */}
  <Match when={subjectGraphResult.error || networkState().error}>
    {/* Error UI */}
  </Match>

  {/* Empty state - no memories */}
  <Match when={networkState().memories.length === 0 && !networkState().loading}>
    {/* Empty UI */}
  </Match>

  {/* Success state - has data */}
  <Match when={networkState().memories.length > 0 || networkState().loading}>
    {/* Data UI */}
  </Match>
</Switch>
```

This is BEAUTIFUL! Clear, explicit mutually exclusive states. No repeated condition checks. The first matching `<Match>` wins!

### `/Users/peyton/code/ditto/ditto-app/src/components/WhatsNew/versions/VersionTemplate.tsx`

Another good example! Lines 22-33:

```tsx
<Switch fallback={null}>
  <Match when={props.type === "new"}>
    <span>...</span>
  </Match>
  <Match when={props.type === "improved"}>
    <span>...</span>
  </Match>
  <Match when={props.type === "fixed"}>
    <span>...</span>
  </Match>
</Switch>
```

Simple, clean, and correct!

## Refactoring Needed

### Priority 1: Critical Refactoring

| File                               | Lines   | Current Pattern                        | Recommended                                                                                |
| ---------------------------------- | ------- | -------------------------------------- | ------------------------------------------------------------------------------------------ |
| `CheckoutForm.tsx`                 | 19-82   | 5 nested Shows                         | Single Switch with Match for: loading, auth-error, token-error, no-user, no-email, success |
| `PersonalityAssessmentOverlay.tsx` | 751-979 | Chained Shows with repeated conditions | Switch with Match for: loading, error, syncing, empty, success                             |
| `SubjectsManagementView.tsx`       | 309-544 | Chained Shows                          | Switch with Match for: loading, empty, has-content                                         |

### Priority 2: Should Refactor

| File                  | Lines     | Current Pattern              | Recommended                                                                      |
| --------------------- | --------- | ---------------------------- | -------------------------------------------------------------------------------- |
| `ChatFeed.tsx`        | 1090-1243 | 2 Shows for loading/content  | Switch with Match for: loading, empty, has-messages                              |
| `Login.tsx`           | 352-512   | Nested Shows for form states | Switch with Match for: password-reset-sent, password-reset-form, sign-in/sign-up |
| `ReadAloudButton.tsx` | 81-89     | Nested Shows for icon        | Switch with Match for: loading, playing, idle                                    |

### Priority 3: Minor Improvements

| File                         | Lines   | Current Pattern              | Recommended                                                      |
| ---------------------------- | ------- | ---------------------------- | ---------------------------------------------------------------- |
| `SeedMemoriesDisplay.tsx`    | 69-95   | Nested Shows                 | Switch with Match for: loading, has-preview, fallback            |
| `MemoryResultCard.tsx`       | 157-167 | Nested Shows for card type   | Switch with Match for: memory, url                               |
| `SubscriptionTabContent.tsx` | 166-186 | Nested Shows for auth states | Switch with Match for: loading, not-authenticated, authenticated |

## Pattern Guidelines

Remember these rules, amigos:

### Use `<Show>` When:

- You have a SINGLE condition that toggles between showing/hiding content
- The condition is independent of other conditions
- Content is either visible or not visible (binary state)

```tsx
// CORRECT - Binary visibility
<Show when={isVisible()}>
  <Modal />
</Show>
```

### Use `<Switch>`/`<Match>` When:

- You have MULTIPLE mutually exclusive states
- Query states: loading, error, success
- Form states: editing, saving, saved, error
- UI states: compact, expanded, minimized

```tsx
// CORRECT - Mutually exclusive states
<Switch>
  <Match when={query.isPending}>Loading...</Match>
  <Match when={query.isError}>Error!</Match>
  <Match when={query.data}>Success!</Match>
</Switch>
```

### The Golden Rule:

If you find yourself writing `<Show when={!A && !B && C}>` after `<Show when={A}>` and `<Show when={B}>`, STOP! You need `<Switch>`/`<Match>`!

## Estimated Impact

Converting to proper Switch/Match patterns will:

1. **Reduce condition complexity** - No more repeated `!loading && !error &&` checks
2. **Improve readability** - Clear state machine visualization
3. **Prevent render bugs** - Guarantees only ONE state renders
4. **Better TypeScript inference** - Type narrowing works better with Match
5. **Easier maintenance** - Adding new states is straightforward

Vamos a refactorizar! Let's make this codebase SHINE with proper conditional rendering patterns!
