# ⚠️ Project Status: Archived

The project is no longer actively maintained. It is fully functional as of August 8, 2026, and should stay stable unless aaonline.fr makes breaking changes (which is unlikely). Fork it if you want to continue development.

### Technical Notes for Forkers
* **Status:** The project is essentially done. The remaining polish is mostly about refining warning messages and reducing false negatives.
* **The Engine (`engine/`):** The JavaScript engine came from aaonline.fr and was modified for this project without changing its core behavior. I only made low-risk changes that are guaranteed not to cause side effects (e.g., replacing `localStorage` saves with `IndexedDB`). Any major future work should focus on refactoring the engine to make later changes straightforward. Be warned, though: matching legacy behavior makes it a can of worms and pointlessly difficult. It works for now.

# AAO Offline Player

A desktop and mobile app (Tauri v2) for downloading, managing, and playing Ace Attorney Online cases completely offline.

![Main interface](docs/images/main_interface.PNG)

### Download and install

1. Go to the [Releases page](https://github.com/TheMystery28/aao-offline-player/releases/latest)
2. Under **Assets**, download the file for your platform:

| Platform | File | How to use |
|----------|------|------------|
| **Windows** | `AAO-Offline-Player-Windows-portable.zip` | Extract the ZIP anywhere and run `AAO Offline Player.exe`. No installation is needed. |
| **Linux** | `AAO-Offline-Player_amd64.AppImage` | `chmod +x` the file and run it |
| **Linux (Debian/Ubuntu)** | `AAO-Offline-Player_amd64.deb` | Install with `sudo dpkg -i AAO-Offline-Player_amd64.deb` |
| **Android** | `AAO-Offline-Player-universal.apk` | Enable "Install from unknown sources" in your device settings, then open the APK |

3. Once the app is open, paste an AAO case URL or case ID into the download bar and click **Download**

### How it works

The app bundles a modified version of the AAO game engine. Gameplay is identical, and the changes are performance improvements. Since the engine is already included, downloading a case fetches only the case data (title, author, game script) and its assets (images, music, sounds, sprites). No player files, scripts, or stylesheets.

Assets fall into two categories:
- **Shared defaults** (standard AAO sprites, backgrounds, music), downloaded once to a shared cache. If you download 20 cases that all use Phoenix Wright, the sprite is stored once.
- **Case-specific assets** (custom images and music hosted externally by the case author), stored per case.

**Universal deduplication** runs automatically during download and import. Every asset is hashed (xxh3) and checked against a persistent index before it's saved to disk. If identical content already exists, whether from another case, shared defaults, or a previous download, the duplicate is skipped and the existing file is reused. When two cases share the same custom asset, it's automatically promoted to a shared location (`defaults/shared/`) and both cases point there. Unused shared assets are cleaned up when the last case that references them is deleted.

Downloads run in parallel (configurable from 1 to 10 concurrent) and retry automatically on failure. A manifest tracks every asset: what succeeded, what failed, and where it's stored. You can retry failed assets later without re-downloading the whole case. Cases can also be updated to pick up changes the author made, downloading only new or modified assets.

The aaoffline project was a helpful reference for understanding how to approach offline case downloading. However, the code was written from scratch, and I fixed the downloading issues I encountered while testing on Windows and Android along the way. The export/import system and its `.aaocase` format are also an original addition with a focus on practicality.

### Sharing and importing

You can export cases as `.aaocase` files, a minimalist ZIP-based format, and share them with others. Importing and playing requires no internet connection. The format supports single cases, multi-part sequences, and collections (groups of cases or sequences). Save data can optionally be included. See [FORMAT.md](FORMAT.md) for the full spec.

Save data can also be exported separately as `.aaosave` files, lightweight ZIPs that contain just save progress and optionally plugins. You can import saves from files or by pasting AAO share links directly (the `save_data=` URL parameter).

The app also imports HTML folders from [aaoffline](https://github.com/falko17/aaoffline), converting them into its native managed format.

### Plugins

The engine includes a plugin system for extending the player. Plugins are JS files that register through `EnginePlugins.register()` and receive a tracked API for DOM, player state, sound, court record, input, settings, timers, and display modules.

**Auto-cleanup:** The engine tracks every API call a plugin makes. When you disable a plugin in the in-game settings panel, it automatically removes all the plugin's injected CSS, registered sounds, event listeners, timers, and media query watchers. No page reload is needed. Plugins can optionally return a manual `destroy()` for custom DOM cleanup.

**Global plugin pool:** All plugins live in a single `plugins/` folder with scoped activation. You can enable a plugin globally, per collection, per sequence, or per case. When every case in a sequence has the same plugin enabled individually, its scope is automatically promoted to sequence level. Plugins are reference-counted: when the last case using a plugin removes it, the plugin files are deleted.

**Asset downloads:** Standalone `.js` plugins can declare remote assets in an `@assets` comment block. Attaching the plugin downloads those assets automatically, so the plugin works fully offline.

Plugins can be:
- **Distributed as `.aaoplug`** files (standalone ZIP with plugin code, bundled assets, and optional external asset URLs for updates)
- **Attached as raw code** through the launcher's plugin panel or per-case plugin manager
- **Bundled in `.aaocase` exports**, so case authors can include plugins with their cases

**Control overrides:** Plugins can disable and replace built-in control modules (keyboard, gamepad, option navigator, court record navigator) with `api.controls.disable()`. They can also cancel any input action by calling `data.preventDefault()` on `input:action` events. Disabled modules are automatically re-enabled when the plugin is destroyed.

The launcher provides a unified plugin panel that lists every installed plugin with its scope, lets you edit parameters per scope, and manages plugins per case. See `engine/plugins_examples/` for sample plugins.

### Library management

The library supports collections: user-created groups of cases, sequences, or both, with custom ordering. You can search cases by title, author, or ID and sort them by name, date, or size. Each case card includes an **asset gallery** (Inspect modal) for browsing all downloaded images, music, and sounds.

### The player

![Player settings and layout](docs/images/player_settings.gif)

The in-game player is a modified version of the AAO engine with a configurable settings panel, dark mode, and built-in keyboard/gamepad controls.

Features added to the engine:
- **Dark mode** (grey palette, on by default) with support for **custom CSS theming**
- **Responsive layout** that switches automatically between wide, tabbed, and stacked modes based on window size
- **GPU-accelerated screen scaling** via `transform: scale()` with margin compensation for pixel-perfect rendering
- **Panel arrangement picker** (12 layouts) for reordering the screen, evidence, and settings panels
- **Width sliders** for the page, screen, evidence, and settings panels with live ghost preview
- **Fullscreen toggle** (F11 / gamepad View button)
- **Hide header** option
- **Quick save/load** (Ctrl+S / Ctrl+L / gamepad RT / LT)
- **Gamepad support** using the W3C Standard mapping
- **Option list navigation** with arrow keys, d-pad, or number keys 1-9
- **Court record navigation** (X key / X button) with spatial grid browsing and long-press Check
- **Save management** with a sorted list across sequence parts, load-latest, and instant load
- **Plugin system** with a tracked auto-cleanup API and built-in control override support
- **Config-driven architecture** with persistent user settings in localStorage
- **Event bus** for decoupled module communication
- **Accessibility**: font scale, line spacing, reduce motion, disable screen shake, disable flash, ARIA labels, focus traps, and keyboard-navigable modals and headers

### Controls

| Action | Keyboard | Gamepad |
|--------|----------|---------|
| Proceed | Enter, Space | A |
| Back statement | Arrow Left | B, D-Left |
| Forward statement | Arrow Right | D-Right |
| Press witness | Q | LB |
| Present evidence | W | RB |
| Switch tab | Tab | Y |
| Browse evidence/profiles | X | X |
| Select option (1-9) | Number keys | None |
| Save | Ctrl+S | RT |
| Load latest save | Ctrl+L | LT |
| Toggle fullscreen | F11 | Select |
| Reset settings | Ctrl+D | Start (hold) |
| Back | Escape | B |

You can navigate **option lists** and **investigation menus** with the arrow keys or d-pad and confirm with Enter or A. Number keys 1-9 select options directly by position.

**Court record navigation**: press X to enter navigation mode, browse items with the arrow keys or d-pad, and press Enter or A to select one for presenting. Hold Enter or A to open the Check panel. Press X or Escape to exit.

In tabbed mode, **Switch tab** toggles between Evidence and Profiles. Press it twice to open Settings, and press it once to return.

The keyboard controls were inspired by the [AAO Keyboard Controls userscript](https://aaonline.fr/forum/viewtopic.php?t=13534). Gamepad support uses the W3C Standard Gamepad mapping.

### Author note

Because the AAO source code is open, you could technically use it to create and share cases entirely offline, bypassing the website. That isn't the primary intent, but let's be honest: the server crashes regularly, too regularly, and to make matters worse, most custom assets aren't even hosted on the website itself. The site doesn't host those assets, yet random downtime still makes people unlikely to play the games.

I think creators should use specialized game engines like Godot/Ren'py and keep their assets safe in the first place. Yes, that may require a steeper learning curve, but you'll have far more freedom. For anyone interested, though, building an offline `.aaocase` creator would be straightforward and quick: barely different from the existing online editor, except your work would no longer be held hostage by an unstable server, and you'd be able to export it.
