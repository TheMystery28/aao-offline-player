import { debugLog } from './debug.js';
import { createRuntimeFailureStore } from './runtimeFailures.js';
import { setUpAppFocus } from "./appFocus.js";
import { onDragGesture } from "./windowDrag.js";

/**
 * Player module: owns the game iframe, toolbar, and save backup and restore.
 *
 * @param {AppContext} ctx
 */
function buildEngineThemeCSS(themeName) {
  var presets = {
    'gba': ':root {' +
      ' --color-bg-page: #1a0033;' +
      ' --color-bg-content: #2a0044;' +
      ' --color-bg-section: #300050;' +
      ' --color-bg-panel: #200040;' +
      ' --color-bg-header: #2a0055;' +
      ' --color-bg-button: #6600cc;' +
      ' --color-bg-button-hover: #7700ee;' +
      ' --color-bg-cr: #200040;' +
      ' --color-bg-cr-switch: #6600cc;' +
      ' --color-bg-cr-switch-hover: #7700ee;' +
      ' --color-text-heading: #cc99ff;' +
      ' --color-text-button: #ffffff;' +
      ' }',
    'ds': ':root {' +
      ' --color-bg-page: #c8d0d8;' +
      ' --color-bg-content: #b0c0d0;' +
      ' --color-bg-section: #e0e8f0;' +
      ' --color-bg-panel: #d8e0e8;' +
      ' --color-bg-header: #c0ccd8;' +
      ' --color-bg-button: #003399;' +
      ' --color-bg-button-hover: #0044bb;' +
      ' --color-bg-cr: #d8e0e8;' +
      ' --color-bg-cr-switch: #003399;' +
      ' --color-bg-cr-switch-hover: #0044bb;' +
      ' --color-text-heading: #001166;' +
      ' --color-text-button: #ffffff;' +
      ' }',
    'default': ''
  };
  return presets[themeName] || '';
}

export function initPlayer(ctx) {
  const invoke = ctx.invoke;
  const statusMsg = ctx.statusMsg;
  const loadLibrary = ctx.loadLibrary;
  const loadGlobalPluginsPanel = ctx.loadGlobalPluginsPanel;
  const writeGameSaves = ctx.writeGameSaves;
  const nextBridgeId = ctx.nextBridgeId;
  const getTheme = ctx.getTheme;

  // DOM elements owned solely by the player module
  const launcher = document.getElementById("launcher");
  const playerContainer = document.getElementById("player-container");
  const gameFrame = document.getElementById("game-frame");
  const backBtn = document.getElementById("back-btn");
  const playerTitle = document.getElementById("player-title");
  const settingsAutoSave = document.getElementById("settings-autosave");
  const runtimeFailures = createRuntimeFailureStore();

  // Keep the toolbar title in sync when the iframe navigates; attach this listener once, not on each showPlayer call.
  gameFrame.addEventListener("load", function () {
    if (playerContainer.classList.contains("hidden")) return;
    try {
      const iframeDoc = gameFrame.contentDocument || gameFrame.contentWindow.document;
      let iframeTitle = iframeDoc.title;
      if (iframeTitle && iframeTitle.indexOf(' - Ace Attorney Online') !== -1) {
        iframeTitle = iframeTitle.replace(' - Ace Attorney Online', '');
      }
      if (iframeTitle && iframeTitle !== 'Ace Attorney Online - Trial Player') {
        playerTitle.textContent = iframeTitle;
      }
    } catch (e) { /* cross-origin document */ }
  });

  // --- Player controls ---

  function showPlayer(title, url, author, caseId) {
    runtimeFailures.showCase(caseId, url);
    debugLog("[PLAYER] showPlayer title=" + title + " url=" + url);
    if (author) {
      playerTitle.textContent = title + " — " + author;
    } else {
      playerTitle.textContent = title;
    }
    gameFrame.src = url;
    launcher.classList.add("hidden");
    playerContainer.classList.remove("hidden");

    // Push a history entry so Android's back button returns to the launcher instead of a blank screen.
    history.pushState({ player: true }, "", "");

    // Debug: catch resource load errors from the iframe once.
    gameFrame.addEventListener("load", function onFrameLoad() {
      gameFrame.removeEventListener("load", onFrameLoad);
      // Send theme CSS to the engine through EngineConfig.theme.customCSS.
      try {
        const themeName = getTheme ? getTheme() : 'default';
        const css = buildEngineThemeCSS(themeName);
        gameFrame.contentWindow.postMessage(
          { type: 'aao-set-config', path: 'theme.customCSS', value: css },
          '*'
        );
      } catch (themeErr) {
        console.warn("[PLAYER] Could not send theme to engine:", themeErr.message);
      }
      try {
        const iframeDoc = gameFrame.contentDocument || gameFrame.contentWindow.document;
        debugLog("[PLAYER] Iframe loaded. baseURI=" + iframeDoc.baseURI);
        debugLog("[PLAYER] Iframe location=" + gameFrame.contentWindow.location.href);

        // Log every <script> tag the iframe loaded.
        const scripts = iframeDoc.querySelectorAll("script");
        debugLog("[PLAYER] Iframe scripts loaded: " + scripts.length);
        for (let s = 0; s < scripts.length; s++) {
          debugLog("[PLAYER]   script[" + s + "] src=" + (scripts[s].src || "(inline)"));
        }

        // Catch failed resource loads for images, audio, and scripts.
        iframeDoc.addEventListener("error", function (e) {
          const el = e.target;
          const src = el.src || el.currentSrc || el.href || "(unknown)";
          const tag = el.tagName || "?";
          const id = el.id || "";
          const cls = el.className || "";
          console.error(
            "[IFRAME RESOURCE ERROR] <" + tag + "> src=" + src +
            (id ? " id=" + id : "") +
            (cls ? " class=" + cls : "") +
            " parentTag=" + (el.parentElement ? el.parentElement.tagName : "none")
          );
        }, true); // use the capture phase so every error is caught

        // Also log successful image loads to see which ones work.
        iframeDoc.addEventListener("load", function (e) {
          const el = e.target;
          if (el.tagName === "IMG" || el.tagName === "AUDIO" || el.tagName === "SOURCE") {
            const src = el.src || el.currentSrc || "(unknown)";
            debugLog("[IFRAME RESOURCE OK] <" + el.tagName + "> src=" + src);
          }
        }, true);

        debugLog("[PLAYER] Iframe error+load listeners attached");
      } catch (ex) {
        console.warn("[PLAYER] Cannot attach iframe listeners (cross-origin?): " + ex.message);
      }
    });
  }

  function showLauncher() {
    runtimeFailures.hideCase();
    // Leave fullscreen on return to the launcher; the library must never stay fullscreen.
    try {
      if (window.__TAURI__ && window.__TAURI__.window) {
        window.__TAURI__.window.getCurrentWindow().setFullscreen(false);
      }
      // Sync the engine config so its fullscreen checkbox updates.
      if (gameFrame.contentWindow) {
        gameFrame.contentWindow.postMessage({ type: 'aao-set-config', path: 'display.fullscreen', value: false }, '*');
      }
    } catch (e) {}

    // Close the iframe and back up saves. If the engine sent save data directly
    // (via auto_save_complete), write it to disk right away. Otherwise fall back
    // to reading through the bridge iframe.
    function finishQuit(savesDataString) {
      gameFrame.src = "about:blank";
      playerContainer.classList.add("hidden");
      launcher.classList.remove("hidden");
      statusMsg.textContent = "";
      loadGlobalPluginsPanel();

      if (savesDataString) {
        try {
          const parsed = JSON.parse(savesDataString);
          (async () => {
            try {
              await invoke("backup_saves", { saves: parsed });
              debugLog("[SAVE] Auto-save backed up directly to disk");
            } catch (e) {
              console.warn("[SAVE] Direct backup failed:", e);
              backupSavesToFile();
            }
          })();
        } catch (e) {
          console.warn("[SAVE] Failed to parse direct save data:", e);
          backupSavesToFile();
        }
      } else {
        backupSavesToFile();
      }
    }

    // Auto-save before quitting, when enabled in settings.
    // This uses an event-driven handshake: the engine posts auto_save_complete
    // with the save data, so we don't depend on localStorage flush timing, which
    // matters on Android.
    if (!settingsAutoSave || settingsAutoSave.checked) {
      if (gameFrame.contentWindow && gameFrame.src !== "about:blank") {
        let saveTimeout;
        const onSaveComplete = function (event) {
          if (event.data && event.data.type === "auto_save_complete") {
            window.removeEventListener("message", onSaveComplete);
            clearTimeout(saveTimeout);
            finishQuit(event.data.data);
          }
        };
        window.addEventListener("message", onSaveComplete);
        try {
          gameFrame.contentWindow.postMessage({ type: "auto_save" }, "*");
        } catch (e) {
          console.warn("[PLAYER] Auto-save postMessage failed:", e.message);
          window.removeEventListener("message", onSaveComplete);
          finishQuit(null);
          return;
        }
        // Fall back after 1 second if the engine doesn't respond.
        saveTimeout = setTimeout(function () {
          window.removeEventListener("message", onSaveComplete);
          console.warn("[PLAYER] Auto-save timed out");
          finishQuit(null);
        }, 1000);
      } else {
        finishQuit(null);
      }
    } else {
      finishQuit(null);
    }
  }

  backBtn.addEventListener("click", showLauncher);

  if (window.__TAURI__ && window.__TAURI__.window) {
    setUpAppFocus({
      userAgent: navigator.userAgent,
      appWindow: window.__TAURI__.window.getCurrentWindow(),
      gameFrame,
      messageTarget: window,
      keepPlayingBox: document.getElementById("settings-keep-playing"),
    });
  }

  // The toolbar doubles as the window title bar:
  // - In fullscreen, dragging leaves fullscreen and then starts a window drag
  // - Outside fullscreen, dragging moves the window
  const toolbarEl = document.getElementById("player-toolbar");
  onDragGesture(toolbarEl, async function() {
    try {
      if (!window.__TAURI__ || !window.__TAURI__.window) return;
      const win = window.__TAURI__.window.getCurrentWindow();
      const isFs = await win.isFullscreen();
      if (isFs) {
        // Leave fullscreen first, then start dragging.
        await win.setFullscreen(false);
        const frame = document.getElementById("game-frame");
        if (frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ type: 'aao-set-config', path: 'display.fullscreen', value: false }, '*');
        }
      }
      win.startDragging();
    } catch (err) {}
  }, backBtn);

  // Handle messages posted by the engine iframe.
  window.addEventListener("message", async function(e) {
    if (!e.data || !e.data.type) return;
    if (e.data.type === 'aao-header-visibility') {
      if (e.data.hidden) {
        playerTitle.style.fontFamily = 'Georgia, serif';
      } else {
        playerTitle.style.fontFamily = '';
      }
    } else if (e.data.type === 'aao-title-update') {
      // The engine loaded a new case, so update the toolbar title.
      let text = e.data.title || '';
      if (e.data.author) text += ' — ' + e.data.author;
      if (text) playerTitle.textContent = text;
    } else if (e.data.type === 'aao-fullscreen') {
      // Toggle Tauri window fullscreen through the __TAURI__ global.
      try {
        if (window.__TAURI__ && window.__TAURI__.window) {
          window.__TAURI__.window.getCurrentWindow().setFullscreen(!!e.data.fullscreen);
        }
      } catch (err) {
        console.warn('[MAIN] Failed to toggle fullscreen:', err);
      }
    } else if (e.data.type === 'aao-attach-code') {
      // Save plugin code from the player's in-game Attach Code to the Rust backend.
      const caseIds = e.data.caseId ? [e.data.caseId] : [];
      try {
        await invoke("attach_plugin_code", {
          code: e.data.code,
          filename: e.data.filename,
          targetCaseIds: caseIds
        });
        if (gameFrame.contentWindow) {
          gameFrame.contentWindow.postMessage({
            type: 'aao-attach-code-result', success: true
          }, '*');
        }
      } catch (err) {
        if (gameFrame.contentWindow) {
          gameFrame.contentWindow.postMessage({
            type: 'aao-attach-code-result', success: false, error: String(err)
          }, '*');
        }
      }
    }
  });

  // Android back button: return to the launcher when the player is visible.
  window.addEventListener("popstate", function () {
    if (!playerContainer.classList.contains("hidden")) {
      showLauncher();
      loadLibrary();
    }
  });

  // --- Save backup and restore ---

  // Back up saves from localStorage to a file so they survive app updates or reinstalls.
  async function backupSavesToFile() {
    try {
      const serverUrl = await invoke("get_server_url");
      const bridgeId = nextBridgeId();
      const iframe = document.createElement("iframe");
      iframe.style.display = "none";
      let done = false;

      function onMsg(event) {
        if (done || !event.data || event.data.type !== "game_saves") return;
        if (event.data.bridgeId && event.data.bridgeId !== bridgeId) return;
        done = true;
        window.removeEventListener("message", onMsg);
        if (iframe.parentNode) document.body.removeChild(iframe);

        const raw = event.data.data;
        if (raw) {
          const parsed = JSON.parse(raw);
          (async () => {
            try {
              await invoke("backup_saves", { saves: parsed });
              debugLog("[SAVE] Backed up saves to file");
            } catch (e) {
              console.warn("[SAVE] Backup failed:", e);
            }
          })();
        }
      }

      window.addEventListener("message", onMsg);
      setTimeout(function () {
        if (!done) {
          done = true;
          window.removeEventListener("message", onMsg);
          if (iframe.parentNode) document.body.removeChild(iframe);
        }
      }, 3000);
      iframe.src = serverUrl + "/localstorage_bridge.html?id=" + bridgeId;
      document.body.appendChild(iframe);
    } catch (e) {
      console.warn("[SAVE] backupSavesToFile: get_server_url failed:", e);
    }
  }

  // Restore saves from the backup file into localStorage once at startup.
  async function restoreSavesFromBackup() {
    try {
      const saves = await invoke("load_saves_backup");
      if (!saves) {
        debugLog("[SAVE] No saves backup to restore");
        return;
      }
      debugLog("[SAVE] Restoring saves from backup...");
      const result = await writeGameSaves(saves);
      if (result && result.success) {
        debugLog("[SAVE] Restored " + result.merged + " saves from backup");
      } else {
        console.warn("[SAVE] Restore failed:", result && result.error);
      }
    } catch (e) {
      console.warn("[SAVE] Could not load backup:", e);
    }
  }

  // Kick off the startup restore.
  restoreSavesFromBackup();

  // The engine's settings live in the WebView; keep a copy in the data folder.
  window.addEventListener("message", function (event) {
    if (event.data && event.data.type === "engine_config_changed" && event.data.data) {
      try {
        invoke("backup_engine_config", { config: JSON.parse(event.data.data) })
          .catch(function (e) { console.warn("[CONFIG] Engine settings backup failed:", e); });
      } catch (e) {
        console.warn("[CONFIG] Failed to parse engine settings:", e);
      }
    }
  });

  // Catch manual save and delete events from the engine and back them up to disk
  // right away. This avoids the localStorage flush race on Android: saves go
  // straight to Rust.
  window.addEventListener("message", function (event) {
    if (event.data && event.data.type === "save_data_changed" && event.data.data) {
      try {
        const parsed = JSON.parse(event.data.data);
        (async () => {
          try {
            await invoke("backup_saves", { saves: parsed });
            debugLog("[SAVE] Save change backed up to disk");
          } catch (e) {
            console.warn("[SAVE] Save change backup failed:", e);
          }
        })();
      } catch (e) {
        console.error("[SAVE] Failed to parse save data:", e);
      }
    }
  });

  window.addEventListener("message", function (event) {
    if (event.data && event.data.type === "aao-asset-failed" && event.data.resource) {
      runtimeFailures.add({ resource: event.data.resource, context: event.data.context });
    }
  });

  function getRuntimeFailedAssets(caseId) { return runtimeFailures.get(caseId); }

  return { showPlayer: showPlayer, showLauncher: showLauncher, getRuntimeFailedAssets: getRuntimeFailedAssets };
}
