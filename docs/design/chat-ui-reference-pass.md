# Chat UI reference pass

## Direction

A working chat interface: readable content, a clear message field, and quiet secondary controls. Keep Ditto’s existing color/font tokens, Memory selector, 48px composer controls, connection toggle, and mobile drawer. Do not add another design system or generic animated decoration.

## Mobbin references actually inspected

Dedicated Mobbin tools were not exposed in the session. Public web retrieval returned a sign-in shell, but the existing authenticated in-app browser provided access. The following captured screens were opened and visually inspected; they are dated product captures, not a claim about every current live product state.

- [Claude: new conversation](https://mobbin.com/screens/33b8745d-b1f7-405b-aa9c-a50c06e44ab4): brief greeting, one composing surface, quiet attachment/model actions, sidebar clearly separated from the writing task.
- [Claude: active conversation](https://mobbin.com/screens/98255484-f7b1-43c3-b9a1-1c6f971de3bd): response prose dominates; activity is a small disclosure above it; model and send stay in the composer. Borrow relative emphasis, not typography or branding.
- [Sana AI: chat entry](https://mobbin.com/screens/fe7c21c5-9cf7-4a97-9d8a-7acf3cb6297d): simple prompt with secondary Create/Sources controls and specific connected-service examples. Do not copy example prompts unless backed by Ditto’s actual connected capabilities.

## Component and demo selection

| Source                                                                                                                                           | Compatibility                 | Decision                                                                                                 |
| ------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------- | -------------------------------------------------------------------------------------------------------- |
| [Kobalte Popover](https://kobalte.dev/docs/core/components/popover/) and [DropdownMenu](https://kobalte.dev/docs/core/components/dropdown-menu/) | Solid, MIT; already installed | Keep existing wrappers and their keyboard/focus behavior.                                                |
| [solid-ui Combobox](https://www.solid-ui.com/docs/components/combobox)                                                                           | Solid/Kobalte, MIT            | Useful reference for searchable grouped model selection. Adapt only where existing picker is inadequate. |
| [Corvu Drawer](https://corvu.dev/docs/primitives/drawer/)                                                                                        | Solid, MIT                    | Optional future mobile drawer primitive; no extra dependency for a visual pass.                          |
| [Ark UI Menu](https://ark-ui.com/docs/components/menu)                                                                                           | Solid available, MIT          | Compatible alternative, but duplicates existing overlay infrastructure.                                  |
| [assistant-ui Composer](https://www.assistant-ui.com/docs/primitives/composer)                                                                   | React, MIT                    | Pattern reference only; cannot drop into Solid.                                                          |
| [AI Elements Prompt Input](https://elements.ai-sdk.dev/components/prompt-input) and [Chatbot demo](https://elements.ai-sdk.dev/examples/chatbot) | React, Apache-2.0             | Inspected live demo; borrow input/model/action hierarchy, not source/runtime.                            |

No component source was copied and no dependency was added. License descriptions refer to the libraries, not their third-party logos or hosted services.

## Changes in the real app

- Removed Live Mode avatar and redundant instructional copy from empty chat.
- Sidebar Ditto/agent fallbacks use the existing D app mark; custom avatars and connection logos remain intact.
- Preserved named-agent intent and the real setup-resume action.
- Reduced task status to the actual count and View tasks.
- Composer shows the model name and recognizable model logo. Provider routing and reasoning remain available in the model controls instead of taking space in the trigger.
- Recall keeps its accessible on/off name; its mobile trigger is compact and its desktop label remains explicit.
- Removed the redundant Context label, uppercase reasoning badge, and large menu scale/radius animation.
- Restored keyboard focus to the model trigger after Escape, keeping the context controls available while focused.
- Matched mobile Add and Send controls at 48px.
- Message timestamps are quiet at rest for fine-pointer users, visible on hover/focus, and available through More. Touch retains visible dates.
- Existing answer activity and billing disclosures were retained; recovery work already groups those details.

## Validation boundaries

Unit tests verify draft/agent intent and message action accessibility. Browser checks verify actual layout, menu behavior and mobile targets. Simulator scroll and stability checks cover navigation and conversation regressions separately. Real message delivery and paid-provider execution are not exercised by a visual polish pass.

Final checks: 345 focused composer tests, 78 sidebar tests, 57 message-action tests, 24 home/agent-intent tests, typecheck, and production build passed. The three-case narrow browser run passed at 320px light, 390px dark, and 768px dark. Live authenticated browser checks confirmed 48px Add/Send targets and no horizontal overflow at 320px, plus Escape focus restoration on desktop and mobile. The earlier full suite passed 7,819 tests before the final focus and sizing changes; the focused rerun covers those final changes.

## Follow-up design work

The empty-state prompt and bottom composer are still separated by a large gap on tall mobile screens. A subsequent structural composer placement change needs keyboard, safe-area, draft, and scroll acceptance before adoption. Do not solve it with another decorative card or fake checklist.

For current mobile menu stacking, `MessageActionSheet` nested `More actions` portal mounting, and composer/search-dock clearance rules, see [mobile-menu-layering-and-clearance.md](./mobile-menu-layering-and-clearance.md).
