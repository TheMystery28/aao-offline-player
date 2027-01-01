/**
 * @typedef {Object} AppContext
 * @property {function(string, Object=): Promise} invoke - Call Tauri Rust commands
 * @property {new(): {onmessage: function}} Channel - Tauri Channel constructor for event streams
 * @property {HTMLElement} statusMsg - Element that shows status messages
 * @property {HTMLElement} caseList - Container for the case list
 * @property {HTMLElement} emptyLibrary - Placeholder shown when the library is empty
 * @property {HTMLElement} libraryLoading - Indicator shown while the library loads
 * @property {Set<number>} knownCaseIds - Case IDs currently in the library
 * @property {function(): Promise} loadLibrary - Refresh the library UI
 * @property {function(number): void} startDownload - Download one case
 * @property {function(number): void} startUpdate - Update one case
 * @property {function(number, boolean): void} updateCase - Update a case, optionally redownloading its assets
 * @property {function(number): void} retryCase - Retry a case's failed assets
 * @property {function(Array<number>, string): void} startSequenceDownload - Download every part of a sequence
 * @property {function(): boolean} isDownloadInProgress - Report whether a download is running
 * @property {function(number, string): void} playCase - Open a case in the player
 * @property {function(number): void} deleteCase - Delete a case
 * @property {function(number): void} exportCase - Export a case to a file
 * @property {function(): void} showLauncher - Close the player and return to the launcher
 * @property {function(Object): Promise} writeGameSaves - Write saves to localStorage
 * @property {function(Object): Promise} readGameSaves - Read saves from localStorage
 * @property {function(): void} showPasteSaveModal - Open the paste-save modal
 * @property {function(string): void} doImportSave - Import a save file
 * @property {function(string): void} doImportPlugin - Import a plugin file
 * @property {HTMLElement} progressContainer - Container for the download progress display
 * @property {HTMLElement} progressPhase - Text showing the current download phase
 * @property {HTMLElement} progressBarInner - Fill element for the progress bar
 * @property {HTMLElement} progressText - Text showing progress details
 */

const { invoke, Channel } = window.__TAURI__.core;
// The extracted modules (library.js, collections.js) import helpers.js; this file doesn't use it directly.
import { createKnownIds } from './knownIds.js';
import { debugLog } from './debug.js';
import { initSettings } from './settings.js';
import { initLibraryLocation } from './libraryLocation.js';
import { initImport } from './importSection.js';
import { initPlayer } from './player.js';
import { initDownload } from './download.js';
import { initSaves } from './saves.js';
import { initPlugins } from './plugins/init.js';
import { initLibrary } from './library.js';
import { initCollections } from './collections/init.js';

/**
 * Migrate localStorage data once from the old http://localhost origin to the
 * new aao:// protocol origin.
 *
 * Opens a hidden iframe to the localhost HTTP server, reads game_saves and
 * engine config, then writes both to the current origin. Finishes silently
 * when no old data exists or the migration already ran.
 *
 * @returns {Promise<void>}
 */
async function migrateLocalStorage() {
  try {
    const settings = await invoke("get_settings");
    if (settings.migration_complete) return;

    const oldUrl = await invoke("get_localhost_server_url");
    await new Promise(function (resolve) {
      const iframe = document.createElement("iframe");
      iframe.style.display = "none";
      let done = false;

      function cleanup() {
        if (iframe.parentNode) document.body.removeChild(iframe);
      }

      function onMsg(event) {
        if (done || !event.data || event.data.type !== "migration_data") return;
        done = true;
        window.removeEventListener("message", onMsg);
        cleanup();

        const data = event.data.data;
        if (data) {
          if (data.game_saves) {
            try { localStorage.setItem("game_saves", data.game_saves); }
            catch (e) { console.warn("[MIGRATE] Failed to write game_saves:", e); }
          }
          if (data.aao_engine_config) {
            try { localStorage.setItem("aao_engine_config", data.aao_engine_config); }
            catch (e) { console.warn("[MIGRATE] Failed to write engine_config:", e); }
          }
          debugLog("[MIGRATE] Migrated localStorage from old origin");
        }

        invoke("save_settings", {
          settings: Object.assign({}, settings, { migration_complete: true })
        }).then(resolve).catch(resolve);
      }

      window.addEventListener("message", onMsg);
      setTimeout(function () {
        if (!done) {
          done = true;
          window.removeEventListener("message", onMsg);
          cleanup();
          // Mark migration complete even on timeout, when there's no old data or the server is unreachable.
          invoke("save_settings", {
            settings: Object.assign({}, settings, { migration_complete: true })
          }).then(resolve).catch(resolve);
        }
      }, 3000);

      iframe.src = oldUrl + "/localstorage_migrate.html";
      document.body.appendChild(iframe);
    });
  } catch (e) {
    console.warn("[MIGRATE] Migration failed:", e);
  }
}

window.addEventListener("DOMContentLoaded", async function () {
  // Run the one-time localStorage migration before the app starts so old saves
  // are available under the new protocol origin.
  await migrateLocalStorage();
  initApp();

  function initApp() {
  const statusMsg = document.getElementById("status-msg");
  const caseList = document.getElementById("case-list");
  const emptyLibrary = document.getElementById("empty-library");
  const libraryLoading = document.getElementById("library-loading");

  // Track downloaded case IDs so duplicate downloads can be detected.
  const knownCaseIds = createKnownIds();

  // --- Shared context ---
  // Modules reach each other's functions through this object at call time, which
  // breaks circular dependencies (library <-> collections).
  const ctx = {
    invoke: invoke,
    Channel: Channel,
    statusMsg: statusMsg,
    caseList: caseList,
    emptyLibrary: emptyLibrary,
    libraryLoading: libraryLoading,
    knownCaseIds: knownCaseIds
  };

  // --- Saves module ---
  const savesFns = initSaves({
    invoke: invoke,
    statusMsg: statusMsg,
    loadLibrary: function () { ctx.loadLibrary(); }
  });
  ctx.readGameSaves = savesFns.readGameSaves;
  ctx.writeGameSaves = savesFns.writeGameSaves;
  ctx.findLastSequenceSave = savesFns.findLastSequenceSave;
  ctx.findLastSequenceSaveBridge = savesFns.findLastSequenceSaveBridge;
  ctx.exportSave = savesFns.exportSave;
  ctx.showSavesPluginsModal = savesFns.showSavesPluginsModal;
  ctx.showExportOptionsModal = savesFns.showExportOptionsModal;
  ctx.showPasteSaveModal = savesFns.showPasteSaveModal;
  ctx.doImportSave = savesFns.doImportSave;
  ctx.doExportSave = savesFns.doExportSave;
  ctx.promptExportOptions = savesFns.promptExportOptions;
  ctx.copyTrialLink = savesFns.copyTrialLink;

  // --- Player module ---
  const playerFns = initPlayer({
    invoke: invoke,
    statusMsg: statusMsg,
    loadLibrary: function () { ctx.loadLibrary(); },
    loadGlobalPluginsPanel: function () { if (ctx.loadGlobalPluginsPanel) ctx.loadGlobalPluginsPanel(); },
    writeGameSaves: function (saves) { return ctx.writeGameSaves(saves); },
    nextBridgeId: function () { return savesFns.nextBridgeId("backup"); },
    getTheme: function () { return ctx.getTheme ? ctx.getTheme() : 'default'; }
  });
  ctx.showPlayer = playerFns.showPlayer;
  ctx.showLauncher = playerFns.showLauncher;
  ctx.getRuntimeFailedAssets = playerFns.getRuntimeFailedAssets;

  // --- Plugins module ---
  const pluginsFns = initPlugins({
    invoke: invoke,
    statusMsg: statusMsg,
    loadLibrary: function () { ctx.loadLibrary(); },
    getCachedCases: function () { return ctx.getCachedCases(); },
    getCachedCollections: function () { return ctx.getCachedCollections(); }
  });
  ctx.showPluginManagerModal = pluginsFns.showPluginManagerModal;
  ctx.showScopedPluginModal = pluginsFns.showScopedPluginModal;
  ctx.loadGlobalPluginsPanel = pluginsFns.loadGlobalPluginsPanel;
  ctx.showPluginParamsModal = pluginsFns.showPluginParamsModal;
  ctx.showAttachCodeModal = pluginsFns.showAttachCodeModal;
  ctx.showPluginTargetModal = pluginsFns.showPluginTargetModal;
  ctx.showPluginPickerModal = pluginsFns.showPluginPickerModal;
  ctx.doImportPlugin = pluginsFns.doImportPlugin;
  ctx.pluginsPanel = pluginsFns.pluginsPanel;
  ctx.pluginsToggle = pluginsFns.pluginsToggle;

  // --- Download module ---
  const downloadFns = initDownload({
    invoke: invoke,
    Channel: Channel,
    statusMsg: statusMsg,
    loadLibrary: function () { ctx.loadLibrary(); },
    getKnownCaseIds: function () { return knownCaseIds; }
  });
  ctx.startDownload = downloadFns.startDownload;
  ctx.startUpdate = downloadFns.startUpdate;
  ctx.updateCase = downloadFns.updateCase;
  ctx.retryCase = downloadFns.retryCase;
  ctx.startSequenceDownload = downloadFns.startSequenceDownload;
  ctx.downloadInProgress = downloadFns.isDownloadInProgress;
  ctx.progressContainer = downloadFns.progressContainer;
  ctx.progressPhase = downloadFns.progressPhase;
  ctx.progressBarInner = downloadFns.progressBarInner;
  ctx.progressText = downloadFns.progressText;

  // --- Library module ---
  const libraryFns = initLibrary(ctx);
  ctx.loadLibrary = libraryFns.loadLibrary;
  ctx.getCachedCases = libraryFns.getCachedCases;
  ctx.getCachedCollections = libraryFns.getCachedCollections;
  ctx.appendSequencePart = libraryFns.appendSequencePart;
  ctx.playCase = libraryFns.playCase;
  ctx.deleteCase = libraryFns.deleteCase;
  ctx.exportCase = libraryFns.exportCase;
  ctx.withExportProgress = libraryFns.withExportProgress;
  ctx.showInspectModal = libraryFns.showInspectModal;

  // --- Collections module ---
  const collectionsFns = initCollections(ctx);
  ctx.appendCollectionGroup = collectionsFns.appendCollectionGroup;
  ctx.appendSequenceGroupInto = collectionsFns.appendSequenceGroupInto;
  ctx.appendCaseCardInto = collectionsFns.appendCaseCardInto;
  ctx.exportCollection = collectionsFns.exportCollection;
  ctx.showEditCollectionModal = collectionsFns.showEditCollectionModal;

  // --- Settings module ---
  const settingsFns = initSettings(invoke, Channel, statusMsg);
  ctx.loadSettings = settingsFns.loadSettings;
  ctx.loadStorageInfo = settingsFns.loadStorageInfo;
  ctx.getTheme = settingsFns.getTheme;

  // --- Library location ---
  initLibraryLocation({
    invoke: invoke,
    Channel: Channel,
    statusMsg: statusMsg,
    isBusy: function () { return ctx.downloadInProgress(); }
  });

  // --- Import module ---
  initImport({
    invoke: invoke,
    Channel: Channel,
    statusMsg: statusMsg,
    loadLibrary: function () { ctx.loadLibrary(); },
    showPasteSaveModal: ctx.showPasteSaveModal,
    writeGameSaves: ctx.writeGameSaves,
    doImportSave: ctx.doImportSave,
    doImportPlugin: ctx.doImportPlugin,
    progressContainer: ctx.progressContainer,
    progressPhase: ctx.progressPhase,
    progressBarInner: ctx.progressBarInner,
    progressText: ctx.progressText,
    isDownloadInProgress: ctx.downloadInProgress
  });

  // --- Startup ---
  ctx.loadLibrary();
  settingsFns.loadSettings();
  } // initApp ends
});
