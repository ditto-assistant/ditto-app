# Ditto V2 product patterns

This document records the implemented, signed-in V2 shell at `localhost:3000/?shell=v2`. It is a product-pattern reference for the existing application, not a replacement shell or a mock. The real auth, graph, thread, message, file, friend, settings, upload, streaming, and scroll owners remain in place.

## Visual language

- Monochrome OKLCH surfaces and type only. Red remains reserved for destructive or error states.
- No warm paper, brass, orange activity treatments, decorative gradients, glow, glass, or desktop camera/island simulation.
- Canonical brand primitives live in `src/components/brand/`. `V2Brand.tsx` is an adapter layer and does not own SVG geometry or animation.
- Rounded desktop frame and pill controls use borders and surface contrast rather than ornamental effects.

## Shared measurements

| Token                      | Value | Owner                                       |
| -------------------------- | ----: | ------------------------------------------- |
| Minimum interactive target |  44px | buttons, actions, profile and tool controls |
| Command height             |  56px | composer and primary commands               |
| Directory row minimum      |  58px | chats, people, files, activity rows         |
| Command inset              |  14px | frame-edge command spacing                  |
| Panel radius               |  22px | desktop frame and sheets                    |
| Content rail maximum       | 900px | composer and message-list rail              |
| Message rail maximum       | 852px | individual message-pair rail                |
| Message inset              |  24px | wide message-list padding                   |

The values are defined once in `src/components/v2/v2-tokens.css` and consumed by the shell, sidebar, directory rows, sheets, messages, and composer.

## Ownership model

### Desktop

There is one contextual sidebar. It owns profile/workspace, the active directory, Connected sources filters, the shared Create command, and the Chats/Friends/Files/Search navigation pill. Collapsing it removes that sidebar and exposes the profile restore pill in the frame's top-left corner. The main surface expands into the reclaimed space. No Activity Island renders on desktop.

![Expanded desktop Chats](./screenshots/ditto-v2-product-patterns/1440-expanded-chats.png)

![Collapsed desktop Chats](./screenshots/ditto-v2-product-patterns/1440-collapsed-chats.png)

Connected/external sessions are source filters in a labeled `Connected sources` group. They are backed by their real session IDs but do not appear as ordinary conversation rows. The conversation directory heading is `Chats`; it has no list-level plus or `New agent` action.

### Tablet and phone

Below 960px, the desktop sidebar is not mounted. The profile pill opens one focus-trapped account/workspace drawer. The shared Create button sits above the bottom-right Search destination on directory surfaces. It is intentionally absent inside active chat, Settings, and Search surfaces.

![Phone Chats](./screenshots/ditto-v2-product-patterns/390-chats.png)

![Phone account and workspace drawer](./screenshots/ditto-v2-product-patterns/390-sidebar.png)

The compact Ditto activity pill is a software activity surface. Runtime and safe-area detection are exposed as component state; the rendered element explicitly declares `data-hardware-replica="false"`. It never models a camera, sensor housing, or desktop Dynamic Island.

## One Create command

The desktop sidebar and mobile floating control instantiate the same `V2CreateControl` and the same focus-trapped sheet. Its five actions route into the application's established owners:

| Action        | Existing owner used                             |
| ------------- | ----------------------------------------------- |
| New chat      | active-thread reset and real main-agent request |
| New file      | Files surface create state                      |
| Upload        | Files surface and existing device upload input  |
| Invite friend | Add friend search dialog                        |
| Connection    | Settings Apps surface                           |

No file, friend, connection, or conversation data is fabricated by this sheet.

![Desktop Create sheet](./screenshots/ditto-v2-product-patterns/1440-create-sheet.png)

![Phone Create sheet](./screenshots/ditto-v2-product-patterns/390-create-sheet.png)

## Activity Summary and response actions

Activity Summary is a neutral, fully bordered, full-row disclosure. The entire row is the trigger, exposes `aria-expanded`, and expands inline. Its 44px control anatomy and 58px minimum row match the directory system. Toggle layout changes capture and restore the established ChatFeed scroll anchor rather than replacing the scroll implementation.

![Collapsed Activity Summary](./screenshots/ditto-v2-product-patterns/1440-thread-summary-collapsed.png)

![Expanded Activity Summary and response actions](./screenshots/ditto-v2-product-patterns/1440-summary-expanded-actions.png)

The response action cluster is a reusable monochrome group. Copy, edit, feedback, flag, overflow, read-aloud, bookmark, and delete keep their existing handlers; the V2 layer changes presentation only. Visible action buttons retain 44px targets.

## Composer

The default composer has exactly three persistent controls: plus, message input, and send. On desktop, the plus control is labeled `Add` so the contextual affordance is visible without adding another control. Opening it unfolds a wide command rail from the same trigger; on mobile it remains the compact vertical sheet. Camera, Live mode, Audio message, Files, Memory recall, Create task, and Model route retain their existing capability checks and handlers. Chats/Friends/Files/Search never appear in the composer.

The idle send control stays quiet until the message becomes actionable, then inverts without changing size or moving the text rail. The plus control turns into its close state while its sheet grows from the trigger origin. Create and composer sheets reveal their real actions in a short ordered transition; reduced-motion users receive the final state immediately. This motion explains ownership and state rather than adding decoration.

The home/directory composer remains mounted at zero size for lifecycle stability but is not rendered visually. A real composer appears only in an active chat.

![Desktop composer plus sheet](./screenshots/ditto-v2-product-patterns/1440-composer-plus-sheet.png)

![Phone composer plus sheet](./screenshots/ditto-v2-product-patterns/390-composer-plus-sheet.png)

## Responsive verification matrix

All screenshots below come from the real signed-in local app; none use placeholder data or an isolated demo shell.

| Viewport   | Verified states                                                                                                                       | Evidence                                                                                                                                                    |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1440 × 900 | expanded/collapsed sidebar, selected thread, collapsed/expanded summary, focused composer, plus sheet, Create sheet, real mid-history | [screenshots](./screenshots/ditto-v2-product-patterns/1440-expanded-chats.png), [mid-history](./screenshots/ditto-v2-product-patterns/1440-mid-history.png) |
| 1024 × 768 | expanded/collapsed sidebar, selected thread, summary/actions, composer tools, Create sheet                                            | [screenshots](./screenshots/ditto-v2-product-patterns/1024-expanded-chats.png)                                                                              |
| 768 × 1024 | directory, mobile drawer, selected thread, summary/actions, composer tools, Create sheet                                              | [screenshots](./screenshots/ditto-v2-product-patterns/768-chats.png)                                                                                        |
| 390 × 844  | directory, mobile drawer, selected thread, summary/actions, composer tools, Create sheet, real mid-history                            | [screenshots](./screenshots/ditto-v2-product-patterns/390-chats.png), [mid-history](./screenshots/ditto-v2-product-patterns/390-mid-history.png)            |

Across the matrix: no horizontal page overflow, no desktop Activity Island, no second sidebar, no visible directory composer, no visible secondary composer controls before opening plus, and no hardware-replica activity surface. At 1440 the content/composer rail measures 900px and the message-pair rail measures 852px; narrower widths contract to the available frame.

The `#main-content` identity check remained stable through sidebar collapse/restore, Activity Summary expansion, composer focus, and Create-sheet interaction. The simulator scroll harness remains the regression authority for long-history, streaming, image growth, background refetch, and mid-reader anchoring behavior.
