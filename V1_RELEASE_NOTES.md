# What's New Since v0.3.0

## Player Controls

Full keyboard and gamepad navigation lets you operate the player entirely without a mouse.

| Action | Keyboard | Gamepad |
|--------|----------|---------|
| Proceed | Enter, Space | A |
| Back statement | Arrow Left | B, D-Left |
| Forward statement | Arrow Right | D-Right |
| Press witness | Q | LB |
| Present evidence | W | RB |
| Back | Escape | B |
| Switch tab | Tab | Y |
| Switch to settings | Tab x2 | Y x2 |
| Browse evidence/profiles | X | X |
| Select option (1-9) | Number keys | -- |
| Navigate options | Arrows | D-Pad |
| Check evidence (hold) | Enter (hold) | A (hold) |
| Save | Ctrl+S | RT |
| Load latest save | Ctrl+L | LT |
| Toggle fullscreen | F11 | Select |
| Reset settings | Ctrl+D | Start (hold) |

- Option lists and investigation menus can be navigated with the arrow keys, d-pad, and number keys 1-9
- Court record navigation: X to browse, arrow keys or d-pad for the spatial grid, Enter or A to select, and hold to open Check
- Escape or B goes back across every menu and screen
- Enter, Space, or A starts the case without a click, and the keyboard works immediately on load
- Controls are displayed automatically in the settings panel through the centralized InputRegistry

## Plugin System

- Full plugin architecture with a tracked auto-cleanup API (CSS, sounds, events, and timers are removed automatically on disable)
- Global plugin pool with scoped activation (global, per-collection, per-sequence, per-case)
- Per-scope parameter editing with cascading values (global defaults < collection < sequence < case)
- Asset downloads through an `@assets` comment block, downloaded automatically when the plugin is attached
- Distribution as `.aaoplug` bundles, raw JS, or plugins bundled in `.aaocase` exports
- Attach Code in the player settings panel (persists to the backend)
- Control override API: plugins can disable or replace built-in controls and register custom bindings
- Plugin documentation: [PLUGINS.md](PLUGINS.md)
- Example plugins: alt_nametags, backlog, night_mode_auto, custom_blips_v2

## Player Engine

- Dark mode with a grey palette (on by default) and custom CSS theming
- Responsive layout with automatic wide, tabbed, and stacked modes
- 12 panel arrangement layouts for reordering the screen, evidence, and settings panels
- Width sliders for the page, screen, evidence, and settings with live ghost preview
- GPU-accelerated screen scaling via `transform: scale()`
- Fullscreen toggle, hide header option, and toolbar drag-to-move
- Instant save loading that stops audio on load
- Save management with a sorted list across sequence parts and load-latest
- Evidence grid built with CSS Grid for uniform card sizing at any column count
- Auto-generated controls table in settings that updates when the config or plugins change
- Accessibility: font scale, line spacing, reduce motion, disable screen shake, disable flash, ARIA labels, focus traps, and keyboard-navigable modals

## Downloads

- Download queue: start multiple downloads without blocking
- Download speed and ETA in the progress bar
- Download cancellation with a cancel button
- Automatic retry on failure with configurable concurrent connections (1-10)
- Imgur removed.png detection: marks placeholder images as failed
- Universal deduplication: every asset is hashed (xxh3) and checked against a persistent index

## Library & Import/Export

- Asset gallery (Inspect modal) on case cards and sequence parts for browsing assets
- The Inspect modal shows missing and corrupt assets, detected at runtime by the engine
- Import zipped aaoffline folders, with ZIPs that lack manifest.json detected automatically
- Download from URL: paste a direct link to .aaocase, .aaoplug, .aaosave, or a zipped aaoffline folder and track progress in the progress bar
- Optimize & Fix with a time-since-last-run display
- Detailed storage breakdown with collapsible sections
- Save export and import as `.aaosave` files, with support for pasting AAO share links
- Blur spoilers setting for filenames shown during downloads
- Collections with UUID v4 identifiers and custom ordering
- Removed the library sort dropdown (default A-Z)
- Hidden folder import button on mobile

## Platform

- New app icon across all platforms
- Android: fixed audio stopping when loading a save with the same music, fixed portrait screen centering, full-diameter round icons, and case-insensitive file resolution
- Mobile: hidden "Select Folder" import (no filesystem picker)
- Linux: case-insensitive file resolution fallback

## Bug Fixes (pre-existing in v0.3.0)

- Library UI not updating on Android during downloads (requestAnimationFrame paused by the WebView during heavy I/O, replaced with queueMicrotask)
- Several assets incorrectly reported as missing because of wrong path resolution
- Countless other bug fixes