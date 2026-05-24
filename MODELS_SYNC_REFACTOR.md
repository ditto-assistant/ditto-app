# Models List Refactor to Sync Engine

## Summary

This refactor moves the models list functionality to a client-side sync engine approach, reducing API complexity and improving performance.

## Changes Made

### 1. New Hook: `useModelsSync.tsx`

- **Location**: `src/hooks/useModelsSync.tsx`
- **Purpose**: Client-side model fetching and filtering with periodic refetching
- **Key Features**:
  - Fetches all models with simple pagination (100 items per page)
  - Implements client-side filtering (search, pricing, ZDR, context length, etc.)
  - Automatic refetching every 15 minutes when user is active
  - Uses TanStack Query for caching and state management
  - Supports all existing filter types: search, pricing, ZDR, context length, input modality, vendor, capability, release sort

### 2. New Component: `VirtualizedList.tsx`

- **Location**: `src/components/ui/VirtualizedList.tsx`
- **Purpose**: Optimized list rendering for large datasets
- **Key Features**:
  - Only renders visible items plus overscan buffer
  - Configurable item height and overscan count
  - ResizeObserver for dynamic container height
  - Smooth scrolling with transform-based positioning

### 3. Updated Component: `ModelList.tsx`

- **Location**: `src/components/model-preferences/ModelList.tsx`
- **Changes**:
  - Integrated VirtualizedList for list view
  - Item height set to 72px for optimal ModelRow rendering
  - Overscan of 10 items for smooth scrolling

### 4. Updated Component: `ModelPreferencesModal.tsx`

- **Location**: `src/components/model-preferences/ModelPreferencesModal.tsx`
- **Changes**:
  - Replaced `useAllServices` with `useModelsSync`
  - Added client-side grouping logic for grid view
  - Added filter options generation from all models
  - Updated all references to use new hook variables
  - Added helper functions: `isFreeModel()` and `providerLabel()`

### 5. Test Files

- **Location**: `src/hooks/useModelsSync.test.tsx`
- **Location**: `src/components/ui/VirtualizedList.test.tsx`
- **Purpose**: Unit tests for new functionality

## Benefits

1. **Reduced API Complexity**:
   - Removed complex query parameters from API calls
   - Simple pagination (offset/limit) instead of server-side filtering
   - Single endpoint for fetching all models

2. **Improved Performance**:
   - Client-side search is instant (no network round-trip)
   - Preloaded models make tab switching snappier
   - Virtualized list optimizes scrolling for large datasets
   - Reduced server load

3. **Better User Experience**:
   - Instant search results
   - Smooth scrolling with virtualization
   - Automatic background refresh every 15 minutes
   - No loading states during filtering

4. **Maintainability**:
   - Simpler API surface
   - Clear separation of concerns
   - Reusable VirtualizedList component
   - Comprehensive test coverage

## Technical Details

### Sync Engine Architecture

```text
┌─────────────────┐     ┌─────────────────┐     ┌─────────────────┐
│  API Service    │────▶│  useModelsSync  │────▶│  UI Components  │
│  (Simple GET)   │     │  (Client-side   │     │  (Virtualized)  │
│                 │     │   filtering)    │     │                 │
└─────────────────┘     └─────────────────┘     └─────────────────┘
                               │
                               ▼
                        ┌─────────────────┐
                        │  TanStack Query │
                        │  (15min cache)  │
                        └─────────────────┘
```

### Filter Types Supported

- **Search**: Text search across model name, provider, family
- **Pricing**: Free, Paid, or null (all)
- **ZDR**: Zero Data Retention filter
- **Context Length**: Minimum context window size
- **Input Modality**: Text, Image, Audio
- **Vendor**: Provider-specific filtering
- **Capability**: Free, Recommended, Image, Audio, Reasoning, ZDR
- **Release Sort**: Ascending or descending by release date

### Virtualized List Configuration

- **Item Height**: 72px (optimized for ModelRow)
- **Overscan**: 10 items (smooth scrolling buffer)
- **ResizeObserver**: Dynamic container height adjustment

## Migration Notes

The old `useAllServices` hook with `openRouterOnly: true` is no longer used in the ModelPreferencesModal. The new `useModelsSync` hook provides equivalent functionality with better performance.

### Backwards Compatibility

- The `useAllServices` hook remains available for other components
- API endpoints remain unchanged
- Filter types and options are preserved

## Testing

Run tests with:

```bash
bun test src/hooks/useModelsSync.test.tsx
bun test src/components/ui/VirtualizedList.test.tsx
```

## Future Enhancements

1. **Web Workers**: Move filtering to web workers for very large datasets
2. **IndexedDB**: Persist models to IndexedDB for offline support
3. **Incremental Sync**: Only fetch changed models on refetch
4. **Prefetching**: Prefetch model details on hover
