# TanStack Hotkeys Integration

## Overview

This PR integrates `@tanstack/solid-hotkeys` into Ditto, replacing manual keyboard event listeners with a type-safe, declarative hotkey management system.

## What is TanStack Hotkeys?

TanStack Hotkeys is a framework-agnostic keyboard shortcut library with official SolidJS adapter. It provides:

- **Type-safe hotkey bindings** - Template strings like `"Mod+Shift+S"` or `"Escape"`
- **Cross-platform support** - `Mod` automatically maps to Cmd on macOS, Ctrl elsewhere
- **Reactive primitives** - Works seamlessly with SolidJS signals and effects
- **Sequence support** - Vim-style multi-key sequences (`g g`, `d d`)
- **Key state tracking** - Monitor which keys are currently held
- **Hotkey recording** - Built-in UI for user-defined shortcuts

## Why This Migration?

**Before (manual event listeners):**
```tsx
createEffect(() => {
  if (!modalState) return
  const handleKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      closeModal()
    }
  }
  window.addEventListener("keydown", handleKeyDown)
  return () => window.removeEventListener("keydown", handleKeyDown)
})
```

**After (TanStack Hotkeys):**
```tsx
createHotkey(
  HOTKEYS.CLOSE_MODAL,
  () => closeModal(),
  () => ({ enabled: !!modalState })
)
```

**Benefits:**
1. **Cleaner code** - 3 lines instead of 10
2. **No manual cleanup** - Automatic cleanup on component unmount
3. **Type safety** - Centralized hotkey constants prevent typos
4. **Reactive options** - `enabled` option accepts accessor functions
5. **Cross-platform** - No need to check `metaKey` vs `ctrlKey`
6. **Better DX** - Self-documenting code with named constants

## Usage

### Basic Hotkey

```tsx
import { createHotkey } from '@/lib/hotkeys'

function SaveButton() {
  createHotkey('Mod+S', (event) => {
    event.preventDefault()
    handleSave()
  })

  return <button>Save (Cmd/Ctrl+S)</button>
}
```

### Conditional Hotkeys

```tsx
import { createHotkey } from '@/lib/hotkeys'

function Modal(props) {
  // Hotkey only active when modal is open
  createHotkey(
    'Escape',
    () => props.onClose(),
    () => ({ enabled: props.isOpen })
  )

  return <Show when={props.isOpen}>...</Show>
}
```

### Using Hotkey Constants

```tsx
import { createHotkey, HOTKEYS } from '@/lib/hotkeys'

function Editor() {
  createHotkey(HOTKEYS.SAVE, handleSave)
  createHotkey(HOTKEYS.SEARCH, openSearch)

  return <div>...</div>
}
```

### Adding New Hotkey Constants

Edit `src/lib/hotkeys.ts`:

```tsx
export const HOTKEYS = {
  // Existing...
  CLOSE_MODAL: 'Escape',
  SAVE: 'Mod+S',

  // Add new:
  BOLD: 'Mod+B',
  ITALIC: 'Mod+I',
} as const
```

## Migration Guide

### Pattern 1: Simple Key Press

**Before:**
```tsx
createEffect(() => {
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') doSomething()
  }
  document.addEventListener('keydown', handleKeyDown)
  return () => document.removeEventListener('keydown', handleKeyDown)
})
```

**After:**
```tsx
createHotkey('Escape', () => doSomething())
```

### Pattern 2: Modifier Keys

**Before:**
```tsx
const handleKeyDown = (e: KeyboardEvent) => {
  if ((e.metaKey || e.ctrlKey) && e.key === 's') {
    e.preventDefault()
    save()
  }
}
```

**After:**
```tsx
createHotkey('Mod+S', (e) => {
  e.preventDefault()
  save()
})
```

### Pattern 3: Conditional Activation

**Before:**
```tsx
createEffect(() => {
  if (!isActive()) return
  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') submit()
  }
  window.addEventListener('keydown', handleKeyDown)
  return () => window.removeEventListener('keydown', handleKeyDown)
})
```

**After:**
```tsx
createHotkey(
  'Enter',
  () => submit(),
  () => ({ enabled: isActive() })
)
```

## Initial Migration (This PR)

This PR demonstrates the integration by migrating:

1. **Modal.tsx** - Escape key to close modal

This serves as a reference implementation. Future PRs can migrate remaining keyboard shortcuts incrementally.

## Files Modified

- `package.json` - Added `@tanstack/solid-hotkeys` dependency
- `src/lib/hotkeys.ts` - New utility with re-exports and constants
- `src/components/modals/Modal.tsx` - Migrated Escape handler
- `docs/tanstack-hotkeys-integration.md` - This documentation

## Remaining Opportunities

Keyboard shortcuts that could be migrated in future PRs:

- `SendMessage.tsx` - Send shortcuts
- `LibraryModal.tsx` - Navigation shortcuts
- `GoalsModal.tsx` - Modal shortcuts
- `ComposeModal.tsx` - Editor shortcuts
- `CameraModal.tsx` - Camera controls
- `ImageCarousel.tsx` - Arrow key navigation
- Other modal components

## Testing

1. Open any modal (e.g., Library, Goals, MCP Server)
2. Press `Escape` - modal should close
3. Verify no console errors
4. Test on both macOS and Windows/Linux if possible

## References

- [TanStack Hotkeys Documentation](https://tanstack.com/hotkeys)
- [SolidJS Adapter](https://tanstack.com/hotkeys/latest/docs/framework/solid/quick-start)
- [GitHub PR #12 - SolidJS Support](https://github.com/TanStack/hotkeys/pull/12) (merged Feb 18, 2026)

## Next Steps

1. Merge this PR to establish the pattern
2. File issues for migrating remaining keyboard shortcuts
3. Consider adding global hotkey panel (Cmd+K pattern) for discoverability
4. Explore hotkey recording for user-customizable shortcuts
