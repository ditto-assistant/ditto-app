<!-- 05d8eb79-7915-40eb-92a9-cee45df71da4 1631346a-9224-48f1-b5f0-2495cbc64025 -->

# Redesign ModelPreferencesModal (Music Streaming UI Style)

## Overview

We will transform the Model Preferences modal into a sleek, music-streaming-inspired interface. This involves a responsive layout with a sidebar for navigation (desktop) / horizontal scroll (mobile), a main content area featuring a grid of "Album Art" style model cards, and a persistent "Now Playing" bar for the selected model.

## Plan

### 1. Create `ModelCard` Component

Create `src/components/model-preferences/ModelCard.tsx` to represent a model as an "album".

- **Visuals:**
- Square aspect ratio (or slightly rectangular).
- Background: Gradient based on provider color (e.g., OpenAI Green -> Dark).
- Center: Large Provider Icon (white/contrast).
- Bottom/Overlay: Model Name (Title) and Provider (Artist).
- Indicators: Speed (Waveform/Bars) and Intelligence (Stars/Brain).
- Hover: "Play" button overlay (Select action).

### 2. Refactor `ModelFilters`

Update `src/components/model-preferences/ModelFilters.tsx` to act as the "Library" navigation.

- **Props:** Add `orientation` ("vertical" | "horizontal").
- **Structure:**
- **Vertical (Desktop):** Sidebar list. Categories like "Providers" (Artists), "Capabilities" (Genres).
- **Horizontal (Mobile):** Scrollable pill list at the top.
- **Categories:**
- Map existing filters to "Playlists":
- "All Models"
- "The Speedsters" (Fast models)
- "The Einsteins" (High IQ)
- "Visual Arts" (Image support)
- "By Provider" (Nested/Accordion)

### 3. Refactor `ModelList`

Update `src/components/model-preferences/ModelList.tsx` to support Grid View.

- **Layout:**
- **Desktop:** CSS Grid (`grid-cols-fill` or responsive cols). Use `ModelCard`.
- **Mobile:** Stacked List. Use `ModelRow` (or a condensed `ModelCard` list item).
- **Sorting:**
- Replace table headers with a "Sort By" dropdown (common in music apps) in the top-right of the content area.

### 4. Refactor `SelectedModel`

Update `src/components/model-preferences/SelectedModel.tsx` to be the "Now Playing" bar.

- **Position:** Fixed at the bottom of the modal container.
- **Layout:**
- Left: Tiny "Album Art" (Provider Icon), Title, Subtitle.
- Center: "Playback" controls (Active/Select button, maybe context window usage bar).
- Right: Technical stats (Speed/Cost) displayed like track info.

### 5. Update Main Layout `ModelPreferencesModal`

Update `src/components/model-preferences/ModelPreferencesModal.tsx`.

- **Structure:**
- **Desktop:**
- Left Sidebar: `ModelFilters` (Vertical).
- Main: `ModelList` (Grid).
- Bottom: `SelectedModel` (Fixed Footer).
- **Mobile:**
- Top: `ModelFilters` (Horizontal Scroll).
- Main: `ModelList` (List).
- Bottom: `SelectedModel` (Fixed Footer).
- **Container:** Use Flexbox/Grid to manage full height and scrolling.

## Implementation Todos

- [ ] Create `ModelCard.tsx` with "Album Art" styling
- [ ] Update `ModelFilters.tsx` to support vertical sidebar and horizontal scroll layouts
- [ ] Update `ModelList.tsx` to support Grid view and add "Sort By" dropdown
- [ ] Redesign `SelectedModel.tsx` as a persistent bottom "Player" bar
- [ ] Refactor `ModelPreferencesModal.tsx` layout to assemble the new components
