# The .aaocase Format

You can export cases as `.aaocase` files, compressed ZIP archives designed for sharing.

A `.aaocase` file holds everything needed to play a case offline:

```
MyCase.aaocase
├── manifest.json        Metadata (title, author, language, asset inventory)
├── trial_info.json      Case information
├── trial_data.json      Game script (all frames, logic, dialogue)
├── assets/              Case-specific images and audio
├── defaults/            Shared assets this case uses (sprites, backgrounds, music)
├── plugins/             (optional) Bundled plugins
│   ├── manifest.json    Plugin list
│   ├── plugin.js        Plugin code
│   └── assets/          Plugin assets (flat folder: fonts, sounds, images)
├── case_config.json     (optional) Plugin config overrides
├── plugin_params.json   (optional) Plugin parameter overrides (by_sequence/by_collection scopes)
└── saves.json           (optional) Game progress / save data
```

On import, any plugins in the ZIP are added to the global `plugins/` pool and scoped to the imported case. If a plugin already exists globally, importing updates only its scope and doesn't duplicate the file.

For multi-part sequences, one `.aaocase` file bundles every part together:

```
MySequence.aaocase
├── sequence.json        Sequence metadata + part list
├── 99990/               Part 1 (manifest + data + assets)
├── 99991/               Part 2 (manifest + data + assets)
├── defaults/            Shared assets (deduplicated across all parts)
├── plugins/             (optional) Bundled plugins (added to global pool)
├── plugin_params.json   (optional) Plugin parameter overrides (by_sequence scope)
└── saves.json           (optional) Saves for all parts
```

Collections, which are user-created groups of cases, sequences, or both, have their own format:

```
MyCollection.aaocase
├── collection.json      Collection metadata (title, ordered item list)
├── 86146/               Standalone case (manifest + data + assets)
├── 93013/               Sequence part 1
├── 99081/               Sequence part 2
├── ...                  All cases in the collection, standalone or sequenced
├── defaults/            Shared assets (deduplicated across everything)
├── plugins/             (optional) Bundled plugins (added to global pool)
├── plugin_params.json   (optional) Plugin parameter overrides (by_sequence + by_collection scopes)
└── saves.json           (optional) Saves for all cases
```

The `collection.json` file distinguishes a collection from a regular sequence export. It holds the collection title and an ordered list of items, where each item is either a standalone case (by ID) or a sequence (by title). Importing restores all the cases and recreates the collection grouping automatically.

## plugin_params.json (optional)

If a `.aaocase` includes plugins with parameter overrides scoped to a specific sequence or collection, those overrides live in `plugin_params.json` at the ZIP root:

```json
{
    "by_sequence": {
        "A Turnabout Called Justice": {
            "my_plugin.js": {
                "font_size": 18,
                "show_timer": true
            }
        }
    },
    "by_collection": {
        "My Favorites": {
            "my_plugin.js": {
                "theme": "dark"
            }
        }
    }
}
```

At runtime, plugin parameters cascade in this order: plugin defaults → global overrides → collection overrides → sequence overrides → per-case overrides. `plugin_params.json` captures the sequence and collection layers so they survive export and import.

Sharing a case is as simple as exporting it and sending the `.aaocase` file. The recipient imports it into their app without an internet connection or any re-downloading. Save data can optionally be included, so players can share their progress.

# The .aaoplug Format

Plugins can be distributed independently of cases as `.aaoplug` files, compressed ZIP archives containing plugin code and assets.

```
MyPlugin.aaoplug
├── manifest.json        Plugin metadata
├── plugin.js            Plugin code (or multiple .js files)
├── assets/              Plugin assets (flat folder, no subfolders)
│   ├── custom_font.woff
│   ├── voice_blip1.opus
│   └── custom_bg.png
└── case_config.json     (optional) Config overrides for the case
```

The `manifest.json` file declares the plugin's scripts and assets:

```json
{
    "name": "my_plugin",
    "version": "1.0",
    "author": "Author Name",
    "description": "What this plugin does",
    "scripts": ["plugin.js"],
    "assets": {
        "bundled": ["assets/custom_font.woff", "assets/voice_blip1.opus"],
        "external": [
            {"url": "https://example.com/extra.woff", "path": "assets/extra.woff"}
        ]
    },
    "config": true
}
```

Importing a `.aaoplug` installs the plugin into the global `plugins/` pool. You can configure its scope, enabling or disabling it for specific cases, sequences, or collections. Plugin code and assets are stored once, and multiple cases share the same files. Plugins are reference-counted: when the last case using a plugin removes it, its files are deleted.

If the manifest declares external asset URLs, the app downloads them during import. At runtime, all assets are local; the plugin engine never fetches from the internet.

### Standalone JS Plugins and @assets

You can also distribute plugins as standalone `.js` files without a `.aaoplug` ZIP. These files can declare required remote assets in a JSDoc `@assets` block:

```js
/**
 * My Plugin
 *
 * @assets
 * voice_blip1.opus = https://example.com/voice_blip1.opus
 * custom_font.woff = https://example.com/custom_font.woff
 */
EnginePlugins.register({ ... });
```

When you attach the file through "Attach Code", the backend parses the `@assets` block and downloads each URL to `plugins/assets/`. After import, the plugin works fully offline.

## Plugin Assets

All plugin assets live in one flat `plugins/assets/` folder shared by every plugin. Plugins access them through relative paths at runtime:

```js
var baseUrl = 'plugins/assets/';
// e.g. baseUrl + 'voice_blip1.opus'
```

Assets can be:
- **Bundled** in the `.aaoplug` or `.aaocase` ZIP, extracted during import
- **External** URLs listed in `manifest.json` under `assets.external`, downloaded during import
- **Declared via `@assets`** in standalone JS plugins, downloaded when the plugin is attached

At runtime, all assets are local. Nothing is fetched online during gameplay.

## Plugin Auto-Cleanup

Each plugin gets its own tracked API. When a plugin is disabled, the engine automatically cleans up its resources:

| API method | Auto-cleaned |
|---|---|
| `api.dom.injectCSS()` | Style element removed |
| `api.dom.injectStylesheet()` | Link element removed |
| `api.dom.onMediaQuery()` | Media listener removed |
| `api.sound.registerSound()` | Sound unloaded |
| `api.input.onKeyDown()` / `onKeyUp()` | DOM listener removed |
| `api.timers.setInterval()` / `setTimeout()` / `requestAnimationFrame()` | Timer cleared |
| `events.on()` | Listener removed by namespace |

Plugins can optionally return `{ destroy: function() { ... } }` from `init()` to handle custom cleanup, such as removing manually added DOM elements. The manual `destroy()` runs before automatic cleanup.

# The .aaosave Format

You can export saves as lightweight `.aaosave` files, compressed ZIP archives for sharing game progress without re-exporting the full case and its assets.

```
MySave.aaosave
├── saves.json           Save data (required)
├── metadata.json        Export metadata (required)
├── plugins/             (optional) Bundled plugins per case
│   └── 99990/
│       ├── manifest.json
│       ├── plugin.js
│       └── assets/
└── case_config/         (optional) Per-case config overrides
    └── 99990.json
```

## saves.json

This file holds the raw save data, keyed by case ID and timestamp:

```json
{
    "99990": {
        "1700000000000": "{\"trial_id\":99990,\"trial_data_diffs\":[...],\"current_frame_index\":42}"
    }
}
```

Each save entry is a JSON string that's stored as-is rather than parsed. The timestamp is the millisecond epoch at which the save was created.

## metadata.json

This file provides human-readable context without parsing saves.json:

```json
{
    "version": 1,
    "export_date": "2026-03-25T14:30:00Z",
    "cases": [
        { "id": 99990, "title": "My Case", "save_count": 3 }
    ],
    "has_plugins": false
}
```

## Plugins (optional)

During export, you can choose whether to include plugins. The app reads the active plugins for each case from the global `plugins/` pool and bundles them per case under `plugins/{case_id}/`. On import, the app adds plugins to the global pool and scopes them to the target case.

## Importing from a Save Link

AAO online share links carry save data in a URL parameter:

```
https://aaonline.fr/player.php?trial_id=69063&save_data=eyJ0cmlhbF9pZCI6...
```

The `save_data` value is `Base64(JSON.stringify(saveObject))`. To import a save, paste:
- A full URL containing `save_data=...`
- A raw base64 string (just the save_data value)
- A raw JSON string (the decoded save object)

The save object must include a numeric `trial_id` field so the app can tell which case it belongs to.
