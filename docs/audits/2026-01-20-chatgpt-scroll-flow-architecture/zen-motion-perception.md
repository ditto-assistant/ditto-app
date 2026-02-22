# Zen's Motion & Perception Audit

**Auditor**: Zen (Motion & Perception Specialist)
**Date**: 2026-01-20
**Focus**: Why does our scroll implementation "feel wrong" despite correct mathematics?

---

## The Question of Stillness in Motion

Before we examine pixels and frames, let us consider a deeper truth: **the eye does not see code, it feels rhythm**. A user cannot perceive a `scrollTop` value or a `ResizeObserver` callback. They can only feel whether the experience flows like water or stutters like a stone skipping across a pond.

The math may be perfect. The feeling may still be wrong.

---

## Part 1: The Science of Perceived Motion

### The Threshold of Continuity

Human visual perception operates on fascinating thresholds:

| Threshold               | Frame Rate | Experience                                     |
| ----------------------- | ---------- | ---------------------------------------------- |
| Minimum motion illusion | 16-24 FPS  | Basic movement perceived                       |
| Flicker fusion          | ~60 Hz     | Discrete flashes appear continuous             |
| Optimal smoothness      | 60 FPS     | Most users perceive no improvement beyond this |
| Perfect perception      | >60 FPS    | Marginal gains for contrast/sharpness          |

**Key insight**: At 60 FPS, each frame lasts approximately **16.67ms**. Any adjustment that completes within this window is perceived as instantaneous. Any adjustment that spans multiple frames but lacks interpolation is perceived as a **jump**.

### Discrete vs. Continuous: The Brain's Two Modes

Research from [PMC](https://pmc.ncbi.nlm.nih.gov/articles/PMC9134036/) reveals a profound distinction:

> "Local motion pooling is continuous, global motion perception is discrete."

When the brain processes local motion (fine-grained movement), it uses continuous analog processing. But for global motion (overall scene changes), perception becomes **binary**: either motion is perceived "nearly perfectly, or not at all."

**Application to scroll behavior**: When content makes small, continuous adjustments, the brain processes this smoothly. When content makes a single large adjustment (even if mathematically correct), the brain perceives it as a discrete **event** rather than continuous **flow**.

### The Phi Phenomenon

The phi phenomenon explains how the brain perceives motion from discrete images:

> "The brain actively interprets a rapid succession of slightly different images as continuous movement."

Critical factors for smooth motion illusion:

- **Shorter stimulus onset asynchrony (SOA)** = more convincing motion
- **Higher temporal frequencies** = smoother perception
- **Consistent frame rate** > higher variable frame rate

**A constant 30 FPS feels smoother than variable 40-50 FPS**. Consistency matters more than raw speed.

---

## Part 2: The Perceptual Anatomy of "Jumping" vs. "Flowing"

### What Creates the Perception of "Jumping"?

When users report that scroll behavior "feels wrong" or "jumps," they are perceiving one or more of these phenomena:

1. **Layout Shift**: Content moves to a new position without transition
2. **Scroll Adjustment**: The viewport's position changes suddenly
3. **Discrete Event**: Something APPEARS or DISAPPEARS rather than GROWS or SHRINKS
4. **Temporal Gap**: There is a perceptible pause before the adjustment
5. **Inconsistent Timing**: The adjustment happens at variable intervals

From [CSS-Tricks](https://css-tricks.com/content-jumping-avoid/):

> "Shifting the page layout after the initial render may be the single most unpleasant user experience a site can create."

### What Creates the Perception of "Flowing"?

The opposite of jumping is not "smooth scrolling"it is **continuous motion without discrete events**:

1. **Gradual Growth**: Content size changes incrementally over many frames
2. **Consistent Rate**: Changes happen at predictable intervals
3. **No Teleportation**: Nothing appears or disappears; things grow and shrink
4. **Natural Cause-Effect**: The user understands why motion is happening
5. **Eased Motion**: Acceleration and deceleration feel lifelike

From [NN/Group](https://www.nngroup.com/articles/animation-duration/):

> "As opposed to linear motion that seems unnatural, eased motion feels exceedingly smoother and lifelike to the human eye."

---

## Part 3: Analyzing the Two Experiences

### The "Jumping" Experience (Our Current Implementation)

Let me trace the perceptual journey:

1. **User sends message** - User message appears (discrete event: APPEAR)
2. **Spacer is created** - Empty space appears (discrete event: APPEAR)
3. **Scroll position adjusts** - Viewport jumps to new position (discrete event: JUMP)
4. **Assistant starts streaming** - Text begins appearing
5. **Spacer shrinks via ResizeObserver** - Height decreases incrementally
6. **Streaming completes** - Spacer animates to 0 (transition eases the DISAPPEAR)

**Perceptual red flags**:

- Steps 1-3 contain **three discrete events in rapid succession**
- The spacer APPEARING is a binary change (0px -> Npx)
- The scroll adjustment is a single discrete jump, not a continuous flow
- Even with `transition: height 300ms`, the spacer's appearance is instantaneous

### The "Flowing" Experience (ChatGPT)

Let me trace ChatGPT's perceptual journey:

1. **User sends message** - User message appears
2. **Assistant starts streaming** - Empty assistant message begins at 0 height
3. **Content grows continuously** - Each token adds height incrementally
4. **Browser scroll anchoring activates** - Viewport position adjusts continuously via `overflow-anchor: auto`
5. **User message scrolls off naturally** - No explicit action, just natural consequence of growth

**Perceptual smoothness factors**:

- **No spacer creation** - Nothing discrete appears
- **No JavaScript scroll manipulation** - 0 calls to `scrollTo()`, `scrollIntoView()`, or `scrollTop`
- **Content grows, nothing shrinks** - Unidirectional motion is easier to perceive as flow
- **Browser handles scroll anchoring** - Adjustments happen at browser's native refresh rate (60fps)

### The Critical Difference

| Aspect                    | Our Implementation                    | ChatGPT                         |
| ------------------------- | ------------------------------------- | ------------------------------- |
| Spacer                    | Creates then shrinks                  | None                            |
| Scroll method             | JavaScript `scrollTop`                | Browser `overflow-anchor: auto` |
| Direction of change       | Content grows DOWN, spacer shrinks UP | Content only grows DOWN         |
| Number of discrete events | 3+ (appear, jump, shrink)             | 1 (content growth)              |
| Timing control            | Developer-defined                     | Browser-native (60fps)          |
| Motion direction          | Bidirectional (grow + shrink)         | Unidirectional (grow only)      |

---

## Part 4: The Spacer Paradox

### The Discrete Nature of Spacers

A spacer that **APPEARS** is fundamentally different from content that **GROWS**:

```
Our approach:
Frame 0: No spacer
Frame 1: Spacer exists (height: 500px)  <-- DISCRETE JUMP
Frame 2-N: Spacer shrinks incrementally

ChatGPT approach:
Frame 0: Assistant message (height: 0px)
Frame 1: Assistant message (height: 20px)
Frame 2: Assistant message (height: 40px)
...continuous growth...
```

**The human eye perceives the difference**:

- A spacer appearing at 500px is a layout shift
- Content growing from 0 to 500px over time is natural motion

### The Shrinking Problem

Our spacer must SHRINK as content GROWS. This creates **bidirectional motion**:

- Content moves DOWN (growing)
- Spacer moves UP (shrinking)
- Total viewport height remains stable
- BUT: two things are moving in opposite directions

**Bidirectional motion is harder to perceive as cohesive**. The brain must track two objects moving in opposite directions, which fragments the perception of smooth flow.

ChatGPT's approach has **unidirectional motion**: content only grows down. The viewport scrolls naturally as a consequence. One direction of movement = one unified perception.

---

## Part 5: The `overflow-anchor` Question

### What Browser Scroll Anchoring Actually Does

From [MDN](https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-anchor/Guide_to_scroll_anchoring):

> "When the anchor node moves, the browser computes its previous location L0 and its new location L1 in the coordinate space of the scrolling content."

The browser:

1. Selects an "anchor node" (typically the first visible element)
2. When content changes, calculates how much the anchor moved
3. Adjusts `scrollTop` to compensate
4. Does this at native refresh rate (60fps)

**This is exactly what we're trying to do manually**, but the browser does it:

- At 60fps consistently
- Without JavaScript overhead
- With native compositor acceleration
- Invisibly to the user

### Why Browser Anchoring Feels Smoother

When the browser adjusts scroll position via `overflow-anchor: auto`:

1. **Adjustments happen every frame** - Not once after a calculation
2. **GPU-accelerated** - Scroll adjustments use compositor, not main thread
3. **No JavaScript tax** - No callback overhead between frames
4. **Predictable timing** - Always tied to vsync

When we adjust scroll position via JavaScript:

1. **Adjustments happen after calculations** - May miss frames
2. **Main thread bound** - Competes with other JavaScript
3. **Variable timing** - Depends on when our code runs
4. **Single discrete event** - One `scrollTop` assignment

---

## Part 6: The Mindfulness Test

### What Visual Cues Signal "This is Smooth"?

Close your eyes. Imagine watching a chat interface where the AI responds. What would make you feel "this is smooth"?

1. **No moment of "shift"** - Content flows, nothing teleports
2. **Predictable rhythm** - New content appears at steady intervals
3. **Natural physics** - Things move as if they have weight
4. **No "catches"** - No moment where motion pauses then resumes
5. **User agency preserved** - If you scroll away, the system respects your decision

### What Visual Cues Signal "This Jumped"?

1. **I can point to the moment** - "It happened right THERE"
2. **Something appeared from nothing** - The spacer, a sudden gap
3. **The viewport shifted independently of content** - My eyes had to relocate
4. **A pause before motion** - System calculating, then acting
5. **My place was disturbed** - Content I was looking at moved

### The Honest Assessment

Our implementation may produce correct pixel positions, but it creates **perceptible discrete events**:

- The spacer appearing is an event
- The scroll adjustment is an event
- The spacer shrinking (even smoothly) is a continuous response to a discrete creation

ChatGPT's implementation produces **no perceptible events**:

- Content just grows
- The viewport just follows
- Nothing appears or disappears

---

## Part 7: Recommendations for Perceptual Harmony

### Path 1: Embrace Browser Scroll Anchoring

The simplest path to perceptual harmony:

1. **Remove the spacer entirely**
2. **Rely on `overflow-anchor: auto`** (already in our CSS)
3. **Let content grow naturally**
4. **Let the browser handle scroll position**

This matches ChatGPT exactly. The trade-off: user message may scroll off faster. But the MOTION will be imperceptibly smooth.

### Path 2: If Spacer is Necessary, Animate Its Birth

If we must have a spacer for user message visibility:

1. **Create spacer at 0 height**
2. **Animate spacer growth** over 200-300ms with easing
3. **Coordinate scroll adjustment** with spacer growth
4. **Use `requestAnimationFrame`** for 60fps timing

This transforms the discrete APPEAR event into continuous GROWTH.

### Path 3: Consider the Negative Space

What if instead of a spacer, we used **negative margin** or **transform**?

1. Content always exists
2. We translate/margin content to position it
3. Content flows to natural position over time
4. No element appears or disappears

This is perceptually different: **moving existing content** vs. **creating new content**.

### Frame Rate Consciousness

Whatever approach we take, ensure:

1. **All adjustments happen via `requestAnimationFrame`** - Sync to vsync
2. **Batch DOM reads and writes** - Avoid layout thrashing
3. **Use CSS transitions where possible** - GPU acceleration
4. **Never block the main thread** - Keep frame budget under 16ms

---

## Part 8: The Deeper Question

### What Do Users Actually Want?

We must ask: **is user message visibility worth the perceptual cost?**

ChatGPT chose simplicity. They let the user message scroll off. The result is frictionless flow.

We chose context. We keep the user message visible. The result is perceptible complexity.

There may be no way to have both without the user perceiving "something happened." The physics of the situation demand either:

1. **Content grows and pushes older content away** (natural, but loses context)
2. **We intervene to preserve position** (preserves context, but feels like intervention)

The question is whether we can make our intervention feel like physics rather than mechanics.

---

## Conclusion: Finding Stillness

The difference between "smooth" and "jumpy" is not in the mathematics. It is in whether the user perceives **continuous motion** or **discrete events**.

ChatGPT achieves flow by doing less. They let the browser handle scroll anchoring at native frame rates, with no spacers, no JavaScript scroll manipulation, no bidirectional motion.

Our implementation attempts to do more for the user (preserve message context), but in doing so creates perceptible events that fragment the experience.

**The path forward** is either:

1. Do less (like ChatGPT) and accept the trade-off
2. Do more, but spread it across frames so each discrete action becomes imperceptible
3. Find a different approach entirely (transforms, margins, virtual scroll)

The goal is not smooth scrollbars. The goal is **imperceptible intervention**.

When the user cannot point to the moment something "happened," we have achieved stillness in motion.

---

_In the stillness between frames, perception finds its truth. The eye seeks not perfection, but harmony._

**Zen**
Motion & Perception Specialist

---

## Sources Referenced

- [Scrolling Effects in Web Design: Benefits & Risks](https://www.digitalsilk.com/digital-trends/scrolling-effects/) - Digital Silk
- [Smooth Scroll in CSS Tutorial 2025](https://www.lambdatest.com/blog/smooth-scroll-in-css/) - LambdaTest
- [The Illusion of Motion - Game Development](https://umumble.com/blogs/gdev/the-illusion-of-movement/)
- [Frames per Second: The Illusion of Motion](https://paulbakaus.com/tutorials/performance/the-illusion-of-motion/) - Paul Bakaus
- [The Impact of Frame Rate on Animation Styles](https://advids.co/insights/the-impact-of-frame-rate-on-different-animation-styles-24fps-vs30fps-vs60fps) - Advids
- [Executing UX Animations: Duration and Motion Characteristics](https://www.nngroup.com/articles/animation-duration/) - Nielsen Norman Group
- [Local Motion Pooling Is Continuous, Global Motion Perception Is Discrete](https://pmc.ncbi.nlm.nih.gov/articles/PMC9134036/) - PMC/NIH
- [overflow-anchor - CSS](https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-anchor) - MDN
- [Overview of Scroll Anchoring](https://developer.mozilla.org/en-US/docs/Web/CSS/overflow-anchor/Guide_to_scroll_anchoring) - MDN
- [Scroll Anchoring Explainer](https://github.com/WICG/ScrollAnchoring/blob/master/explainer.md) - WICG
- [Content Jumping and How to Avoid It](https://css-tricks.com/content-jumping-avoid/) - CSS-Tricks
- [Downsides of Smooth Scrolling](https://css-tricks.com/downsides-of-smooth-scrolling/) - CSS-Tricks
- [Scrolljacking 101](https://www.nngroup.com/articles/scrolljacking-101/) - Nielsen Norman Group
