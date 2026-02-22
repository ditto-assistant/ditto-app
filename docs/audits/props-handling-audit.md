# SolidJS Props Handling Audit Report

**Date:** 2026-01-12
**Scope:** `/Users/peyton/code/ditto/ditto-app/src`
**Category:** Props Destructuring and splitProps Usage

---

## Executive Summary

The codebase has **9 files with anti-patterns** where props are destructured in function parameters, losing SolidJS reactivity. The majority of the codebase correctly uses `splitProps()`, showing awareness of best practices.

**Overall Assessment:** GOOD (most components follow best practices)

---

## Issues Found

### Critical Issues (Direct Destructuring in Parameters)

#### 1. badge.tsx - Lines 30-36

**Severity:** High

```typescript
function Badge({
  class: className,
  variant,
  as,
  ...props
}: ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { as?: Component<any> })
```

**Problem:** Destructures `className`, `variant`, and `as` directly, breaking reactivity.

**Fix:**

```typescript
function Badge(
  props: ComponentProps<"span"> &
    VariantProps<typeof badgeVariants> & { as?: Component<any> }
) {
  const [local, rest] = splitProps(props, ["class", "variant", "as"])
  // Use local.class, local.variant, local.as
}
```

---

#### 2. dialog.tsx - Lines 12-126

**Severity:** High

Multiple functions with destructuring:

- `DialogTrigger` (Line 12)
- `DialogPortal` (Line 18)
- `DialogClose` (Line 24)
- `DialogOverlay` (Line 30)
- `DialogTitle` (Line 113)
- `DialogDescription` (Line 126)

```typescript
function DialogOverlay({
  className,
  ...props
}: ComponentProps<typeof DialogPrimitive.Overlay>)
```

**Fix:** Use `splitProps()` for all className extractions.

---

#### 3. popover.tsx - Lines 20-35

**Severity:** Medium

```typescript
function PopoverContent({
  class: className,
  gapSize = 4,
  ...props
}: ComponentProps<typeof PopoverPrimitive.Content> & { gapSize?: number })
```

**Fix:** Use `splitProps()` and handle defaults with `??` operator.

---

#### 4. scroll-area.tsx - Lines 5-34

**Severity:** High

Two functions with destructuring:

```typescript
function ScrollArea({
  class: className,
  children,
  ...props
}: ComponentProps<"div">)
function ScrollBar({ class: className, orientation = "vertical", ...props })
```

**Fix:** Use `splitProps()` for both functions.

---

#### 5. avatar.tsx - Lines 26-52

**Severity:** Medium

```typescript
function AvatarImage({ class: className, ...props })
function AvatarFallback({ class: className, ...props })
```

**Fix:** Use `splitProps()`.

---

#### 6. separator.tsx - Lines 5-19

**Severity:** High

```typescript
function Separator({
  class: className,
  orientation = "horizontal",
  ...props
}: ComponentProps<typeof SeparatorPrimitive>)
```

**Fix:** Use `splitProps()`.

---

#### 7. skeleton.tsx - Line 4

**Severity:** High

```typescript
function Skeleton({ class: className, ...props }: ComponentProps<"div">)
```

**Fix:** Use `splitProps()`.

---

## Files Using Correct Pattern (Reference)

These files correctly implement props handling:

1. **ModalButton.tsx** (Lines 14-24) - Properly uses `splitProps()`
2. **input.tsx** (Lines 5-6) - `splitProps(props, ["class", "type"])`
3. **card.tsx** (Lines 5-85) - All Card sub-components use `splitProps()`
4. **tooltip.tsx** (Lines 22-50) - TooltipTrigger and TooltipContent correct
5. **dropdown-menu.tsx** - All dropdown components use `splitProps()`
6. **Modal.tsx** (Lines 61-75) - Comment explains: "Don't destructure - access properties directly"
7. **TopBar.tsx** (Lines 105-176) - Correctly uses `props.` pattern
8. **SubscriptionToggle.tsx** (Lines 11-45) - Comment explains reactivity preservation

---

## Recommended Fixes by Priority

### Priority 1 (Core UI components)

- `badge.tsx` - Used in many components
- `dialog.tsx` - Core modal component
- `scroll-area.tsx` - Affects scrolling behavior
- `separator.tsx` - Used in many layouts
- `skeleton.tsx` - Loading states

### Priority 2 (Less frequently used)

- `avatar.tsx` - User profile pictures
- `popover.tsx` - Tooltips and popovers

---

## Implementation Pattern

```typescript
// BAD - Loses reactivity
function Button({ variant, size, disabled, ...props }) {
  return <button class={cn(buttonVariants({ variant, size }))} {...props} />
}

// GOOD - Preserves reactivity
function Button(props) {
  const [local, rest] = splitProps(props, ["variant", "size", "disabled"])
  return (
    <button
      class={cn(buttonVariants({ variant: local.variant, size: local.size }))}
      disabled={local.disabled}
      {...rest}
    />
  )
}
```

---

## Conclusion

9 UI component files need migration to `splitProps()` pattern. The team understands the anti-pattern (documented in Modal.tsx and SubscriptionToggle.tsx), making fixes straightforward.
