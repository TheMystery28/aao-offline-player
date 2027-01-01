import { escapeHtml, base64DecodeUtf8, showConfirmModal, formatBytes, createModal } from './helpers.js';
import { debugLog } from './debug.js';

// --- Saves module ---

let bridgeIdCounter = 0;

/** @param {AppContext} ctx */
export function initSaves(ctx) {
  const invoke = ctx.invoke;
  const statusMsg = ctx.statusMsg;
  const loadLibrary = ctx.loadLibrary;

  const importResult = document.getElementById("import-result");

  function nextBridgeId(prefix) {
    return prefix + "_" + (++bridgeIdCounter);
  }

  function parsePastedSave(input) {
    const trimmed = input.trim();
    if (!trimmed) return null;

    let parsed = null;

    // 1. Try a URL containing save_data=.
    const saveDataMatch = trimmed.match(/[?&]save_data=([^&]+)/);
    if (saveDataMatch) {
      try {
        const decoded = decodeURIComponent(saveDataMatch[1]);
        const json = base64DecodeUtf8(decoded);
        parsed = JSON.parse(json);
      } catch (e) { /* not a valid save URL */ }
    }

    // 2. Try raw base64.
    if (!parsed) {
      try {
        const json2 = base64DecodeUtf8(trimmed);
        parsed = JSON.parse(json2);
      } catch (e) { /* not base64 data */ }
    }

    // 3. Try raw JSON.
    if (!parsed) {
      try {
        parsed = JSON.parse(trimmed);
      } catch (e) { /* not JSON data */ }
    }

    // Require a numeric trial_id before accepting the data.
    if (!parsed || typeof parsed !== "object" || typeof parsed.trial_id !== "number") {
      return null;
    }

    return {
      trialId: parsed.trial_id,
      saveString: JSON.stringify(parsed)
    };
  }

  function showPasteSaveModal() {
    const m = createModal("<strong>Import Save from Link or Code</strong>", { wide: true });

    const field = document.createElement("div");
    field.className = "modal-field";
    const label = document.createElement("label");
    label.textContent = "Paste a save link, base64 save code, or raw JSON";
    const textarea = document.createElement("textarea");
    textarea.className = "attach-code-textarea";
    textarea.rows = 4;
    textarea.placeholder = "https://aaonline.fr/player.php?trial_id=...&save_data=...\nor base64 code\nor raw JSON";
    field.appendChild(label);
    field.appendChild(textarea);

    const buttons = document.createElement("div");
    buttons.className = "modal-row-buttons";

    const importBtn = document.createElement("button");
    importBtn.className = "modal-btn modal-btn-primary";
    importBtn.textContent = "Import";

    const cancelBtn = document.createElement("button");
    cancelBtn.className = "modal-btn modal-btn-cancel";
    cancelBtn.textContent = "Cancel";

    importBtn.addEventListener("click", function () {
      const result = parsePastedSave(textarea.value);
      if (!result) {
        textarea.style.borderColor = "#a33";
        statusMsg.textContent = "Could not parse save data. Paste a save link, base64 code, or raw JSON.";
        return;
      }

      m.close();
      statusMsg.textContent = "Importing save for case " + result.trialId + "...";

      const savesObj = {};
      savesObj[String(result.trialId)] = {};
      savesObj[String(result.trialId)][String(Date.now())] = result.saveString;

      writeGameSaves(savesObj).then(function (writeResult) {
        if (writeResult && writeResult.success) {
          statusMsg.textContent = "Save imported for case " + result.trialId + " (" + writeResult.merged + " save merged).";
        } else {
          statusMsg.textContent = "Save imported for case " + result.trialId + ".";
        }
        loadLibrary();
      }).catch(function (e) {
        statusMsg.textContent = "Error importing save: " + e;
      });
    });

    cancelBtn.addEventListener("click", m.close);

    buttons.appendChild(importBtn);
    buttons.appendChild(cancelBtn);

    m.content.appendChild(field);
    m.modal.appendChild(buttons);

    textarea.focus();
  }

  function showSavesPluginsModal(caseIds, title) {
    const m = createModal("<strong>Saves &amp; Plugins &mdash; " + escapeHtml(title) + "</strong>");

    const buttons = document.createElement("div");
    buttons.className = "modal-buttons";

    // Saves section heading
    const savesLabel = document.createElement("div");
    savesLabel.className = "section-label";
    savesLabel.textContent = "Saves";

    const exportSavesBtn = document.createElement("button");
    exportSavesBtn.className = "modal-btn modal-btn-primary";
    exportSavesBtn.textContent = "Export Saves";
    exportSavesBtn.addEventListener("click", function () { m.close(); exportSave(caseIds, title); });

    const importSavesBtn = document.createElement("button");
    importSavesBtn.className = "modal-btn modal-btn-secondary";
    importSavesBtn.textContent = "Import Saves";
    importSavesBtn.addEventListener("click", function () {
      m.close();
      invoke("pick_import_file").then(function (selected) {
        if (!selected) return;
        if (selected.toLowerCase().endsWith(".aaosave")) {
          doImportSave(selected);
        } else {
          statusMsg.textContent = "Please select a .aaosave file.";
        }
      }).catch(function(e) { console.error("[SAVES] pick_import_file error:", e); });
    });

    const pasteSaveBtn = document.createElement("button");
    pasteSaveBtn.className = "modal-btn";
    pasteSaveBtn.textContent = "Paste Save Link/Code";
    pasteSaveBtn.addEventListener("click", function () { m.close(); showPasteSaveModal(); });

    buttons.appendChild(exportSavesBtn);
    buttons.appendChild(importSavesBtn);
    buttons.appendChild(pasteSaveBtn);

    const cancelBtn = document.createElement("button");
    cancelBtn.className = "modal-btn modal-btn-cancel";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", m.close);
    buttons.appendChild(cancelBtn);

    // Plugins section, shown only when a live check finds active plugins.
    checkPluginsForCases(caseIds).then(function (anyPlugins) {
      if (!anyPlugins) return;

      const pluginsLabel = document.createElement("div");
      pluginsLabel.className = "section-label";
      pluginsLabel.style.marginTop = "0.75rem";
      pluginsLabel.textContent = "Plugins";

      const exportPluginsBtn = document.createElement("button");
      exportPluginsBtn.className = "modal-btn";
      exportPluginsBtn.textContent = "Export Plugins";
      exportPluginsBtn.addEventListener("click", function () {
        m.close();
        const safeName = title.replace(/[^a-zA-Z0-9 _-]/g, "").trim();
        invoke("pick_export_plugin_file", { defaultName: safeName + ".aaoplug" }).then(function (destPath) {
          if (!destPath) return;
          statusMsg.textContent = "Exporting plugins...";
          const caseId = Array.isArray(caseIds) ? caseIds[0] : caseIds;
          invoke("export_case_plugins", { caseId: caseId, destPath: destPath }).then(function (size) {
            statusMsg.textContent = "Exported plugins (" + formatBytes(size) + ")";
          }).catch(function (e) {
            statusMsg.textContent = "Export error: " + e;
          });
        });
      });

      buttons.insertBefore(pluginsLabel, cancelBtn);
      buttons.insertBefore(exportPluginsBtn, cancelBtn);
    }).catch(function() {});

    m.content.appendChild(savesLabel);
    m.content.appendChild(buttons);
  }

  function showExportOptionsModal(onConfirm) {
    const m = createModal("What to include in the export?");

    const savesLabel = document.createElement("label");
    savesLabel.className = "regular_label checkbox-label";
    const savesCb = document.createElement("input");
    savesCb.type = "checkbox";
    savesCb.checked = true;
    savesLabel.appendChild(savesCb);
    savesLabel.appendChild(document.createTextNode(" Include saves"));

    const pluginsLabel = document.createElement("label");
    pluginsLabel.className = "regular_label checkbox-label";
    const pluginsCb = document.createElement("input");
    pluginsCb.type = "checkbox";
    pluginsCb.checked = true;
    pluginsLabel.appendChild(pluginsCb);
    pluginsLabel.appendChild(document.createTextNode(" Include plugins"));

    const buttons = document.createElement("div");
    buttons.className = "modal-row-buttons";

    const exportBtn = document.createElement("button");
    exportBtn.className = "modal-btn modal-btn-primary";
    exportBtn.textContent = "Export";

    const cancelBtn = document.createElement("button");
    cancelBtn.className = "modal-btn modal-btn-cancel";
    cancelBtn.textContent = "Cancel";

    exportBtn.addEventListener("click", function () {
      m.close();
      onConfirm(savesCb.checked, pluginsCb.checked);
    });
    cancelBtn.addEventListener("click", m.close);

    buttons.appendChild(exportBtn);
    buttons.appendChild(cancelBtn);

    m.content.appendChild(savesLabel);
    m.content.appendChild(pluginsLabel);
    m.modal.appendChild(buttons);
  }

  function exportSave(caseIds, title) {
    if (!Array.isArray(caseIds)) {
      caseIds = [caseIds];
    }
    statusMsg.textContent = "Reading saves...";
    invoke("read_saves_for_export", { caseIds: caseIds }).then(function (saves) {
      if (!saves) {
        statusMsg.textContent = "No saves found for " + (caseIds.length > 1 ? "these cases" : "this case") + ".";
        return;
      }
      checkPluginsForCases(caseIds).then(function (hasPlugins) {
        if (!hasPlugins) {
          doExportSave(caseIds, title, saves, false);
        } else {
          showConfirmModal(
            "Include plugins in save export?",
            "Include Plugins",
            function () { doExportSave(caseIds, title, saves, true); },
            function () { doExportSave(caseIds, title, saves, false); }
          );
        }
      }).catch(function(e) { console.error("[SAVES] plugin check error:", e); });
    });
  }

  function doExportSave(caseIds, title, saves, includePlugins) {
      const safeName = title.replace(/[^a-zA-Z0-9 _-]/g, "").trim();
      const defaultName = safeName + ".aaosave";
      statusMsg.textContent = "Choosing export location...";

      invoke("pick_export_save_file", { defaultName: defaultName })
        .then(function (destPath) {
          if (!destPath) {
            statusMsg.textContent = "";
            return;
          }
          statusMsg.textContent = "Exporting saves...";
          invoke("export_save", {
            caseIds: caseIds,
            saves: saves,
            includePlugins: includePlugins,
            destPath: destPath
          })
          .then(function (size) {
            statusMsg.textContent = 'Exported saves (' + formatBytes(size) + ')';
          })
          .catch(function (e) {
            statusMsg.textContent = "Export error: " + e;
          });
        })
        .catch(function (e) {
          statusMsg.textContent = "Could not open save dialog: " + e;
        });
  }

  function doImportSave(path) {
    importResult.textContent = "";
    importResult.className = "";
    statusMsg.textContent = "Importing saves...";

    invoke("import_save", { sourcePath: path })
      .then(function (result) {
        return writeGameSaves(result.saves).then(function (writeResult) {
          const mergedCount = (writeResult && writeResult.merged) || 0;

          const cases = (result.metadata && result.metadata.cases) || [];
          let totalSaves = 0;
          for (let i = 0; i < cases.length; i++) {
            totalSaves += (cases[i].save_count || 0);
          }

          let msg = "Imported " + totalSaves + " save(s) for " + cases.length + " case(s)";
          if (mergedCount > 0) msg += " (" + mergedCount + " new)";
          if (result.plugins_installed && result.plugins_installed.length > 0) {
            msg += ", plugins installed for " + result.plugins_installed.length + " case(s)";
          }
          importResult.innerHTML = msg;
          importResult.className = "result-success";
          statusMsg.textContent = "";
          loadLibrary();
        });
      })
      .catch(function (e) {
        importResult.textContent = "Save import error: " + e;
        importResult.className = "result-error";
        statusMsg.textContent = "";
      });
  }

  // --- Save bridge helpers ---

  function findLastSequenceSave(sequenceList) {
    const caseIds = sequenceList.map(function (p) { return p.id; });
    return invoke("find_latest_save", { caseIds: caseIds }).then(function (result) {
      if (result) {
        return {
          partId: result.partId,
          saveDate: result.saveDate,
          saveDataBase64: btoa(unescape(encodeURIComponent(result.saveString)))
        };
      }
      return findLastSequenceSaveBridge(sequenceList);
    });
  }

  function findLastSequenceSaveBridge(sequenceList) {
    return invoke("get_server_url").then(function (serverUrl) {
      const bridgeId = "read_" + (++bridgeIdCounter);
      debugLog("[SAVE] Server URL:", serverUrl, "bridgeId:", bridgeId);

      return new Promise(function (resolve) {
        const iframe = document.createElement("iframe");
        iframe.style.display = "none";
        let resolved = false;

        // Watch for postMessage from the bridge page, filtered by bridgeId.
        function onMessage(event) {
          if (resolved) return;
          if (!event.data || event.data.type !== "game_saves") return;
          if (event.data.bridgeId && event.data.bridgeId !== bridgeId) return;

          debugLog("[SAVE]", bridgeId, "Received postMessage, data length:", event.data.data ? event.data.data.length : "null");
          if (event.data.error) {
            console.error("[SAVE] Bridge error:", event.data.error);
          }
          resolved = true;
          window.removeEventListener("message", onMessage);
          document.body.removeChild(iframe);

          const raw = event.data.data;
          const gameSaves = raw ? JSON.parse(raw) : null;
          if (!gameSaves) {
            debugLog("[SAVE] No game_saves in server localStorage");
            resolve(null);
            return;
          }

          debugLog("[SAVE] game_saves keys:", Object.keys(gameSaves));
          let latestDate = 0;
          let latestPartId = null;
          let latestSaveString = null;

          for (let i = 0; i < sequenceList.length; i++) {
            const partId = sequenceList[i].id;
            if (!(partId in gameSaves)) continue;
            debugLog("[SAVE] Part", partId, "has", Object.keys(gameSaves[partId]).length, "saves");
            for (let saveDate in gameSaves[partId]) {
              const ts = parseInt(saveDate, 10);
              if (ts > latestDate) {
                latestDate = ts;
                latestPartId = partId;
                latestSaveString = gameSaves[partId][saveDate];
              }
            }
          }

          if (!latestPartId) {
            debugLog("[SAVE] No matching saves for sequence parts");
            resolve(null);
            return;
          }
          debugLog("[SAVE] Latest save: part", latestPartId, "date", new Date(latestDate));
          resolve({
            partId: latestPartId,
            saveDate: latestDate,
            saveDataBase64: btoa(unescape(encodeURIComponent(latestSaveString)))
          });
        }

        window.addEventListener("message", onMessage);

        // Give up after 3 seconds.
        setTimeout(function () {
          if (!resolved) {
            resolved = true;
            window.removeEventListener("message", onMessage);
            if (iframe.parentNode) document.body.removeChild(iframe);
            console.warn("[SAVE]", bridgeId, "Bridge timed out");
            resolve(null);
          }
        }, 3000);

        iframe.src = serverUrl + "/localstorage_bridge.html?id=" + bridgeId;
        document.body.appendChild(iframe);
      });
    });
  }

  /**
   * Read all game_saves from the game server's localStorage.
   * When caseIds is provided, the result includes only those case IDs.
   * Resolves to the saves object, or null.
   */
  function readGameSaves(caseIds) {
    return invoke("get_server_url").then(function (serverUrl) {
      const bridgeId = "saves_" + (++bridgeIdCounter);
      return new Promise(function (resolve) {
        const iframe = document.createElement("iframe");
        iframe.style.display = "none";
        let resolved = false;

        function onMessage(event) {
          if (resolved) return;
          if (!event.data || event.data.type !== "game_saves") return;
          if (event.data.bridgeId && event.data.bridgeId !== bridgeId) return;
          resolved = true;
          window.removeEventListener("message", onMessage);
          document.body.removeChild(iframe);

          const raw = event.data.data;
          const gameSaves = raw ? JSON.parse(raw) : null;
          if (!gameSaves) {
            resolve(null);
            return;
          }

          // Keep only the requested case IDs when a filter is given.
          if (caseIds && caseIds.length > 0) {
            const filtered = {};
            let found = false;
            for (let i = 0; i < caseIds.length; i++) {
              const id = String(caseIds[i]);
              if (id in gameSaves) {
                filtered[id] = gameSaves[id];
                found = true;
              }
            }
            resolve(found ? filtered : null);
          } else {
            resolve(gameSaves);
          }
        }

        window.addEventListener("message", onMessage);
        setTimeout(function () {
          if (!resolved) {
            resolved = true;
            window.removeEventListener("message", onMessage);
            if (iframe.parentNode) document.body.removeChild(iframe);
            resolve(null);
          }
        }, 3000);

        iframe.src = serverUrl + "/localstorage_bridge.html?id=" + bridgeId;
        document.body.appendChild(iframe);
      });
    });
  }

  /**
   * Write saves into the game server's localStorage, merging with what's there.
   * Existing save timestamps are kept; only new ones are added.
   * Resolves to { success, merged } or rejects.
   */
  // Imported saves go into the WebView store, so mirror the merged result to disk.
  function writeGameSaves(savesJson) {
    return mergeIntoGameStore(savesJson).then(function (result) {
      if (!result.success || !result.merged) return result;
      return readGameSaves()
        .then(function (all) { return all ? invoke("backup_saves", { saves: all }) : null; })
        .then(function () { return result; })
        .catch(function (e) {
          console.warn("[SAVE] Backup after import failed:", e);
          return result;
        });
    });
  }

  function mergeIntoGameStore(savesJson) {
    return invoke("get_server_url").then(function (serverUrl) {
      const bridgeId = "write_" + (++bridgeIdCounter);
      debugLog("[SAVE]", bridgeId, "writeGameSaves starting");
      return new Promise(function (resolve) {
        const iframe = document.createElement("iframe");
        iframe.style.display = "none";
        let resolved = false;

        function onMessage(event) {
          if (!event.data) return;
          // Filter by bridgeId so concurrent bridge iframes can't cross-talk.
          if (event.data.bridgeId && event.data.bridgeId !== bridgeId) return;

          // Wait for the initial game_saves message, which the bridge sends on load,
          // then send write_saves.
          if (event.data.type === "game_saves" && !resolved) {
            debugLog("[SAVE]", bridgeId, "Bridge loaded, sending write_saves");
            iframe.contentWindow.postMessage({ type: "write_saves", data: savesJson, bridgeId: bridgeId }, "*");
          }

          if (event.data.type === "write_saves_result") {
            if (event.data.bridgeId && event.data.bridgeId !== bridgeId) return;
            resolved = true;
            window.removeEventListener("message", onMessage);
            if (iframe.parentNode) document.body.removeChild(iframe);
            debugLog("[SAVE]", bridgeId, "write result:", event.data);
            resolve(event.data);
          }
        }

        window.addEventListener("message", onMessage);
        setTimeout(function () {
          if (!resolved) {
            resolved = true;
            window.removeEventListener("message", onMessage);
            if (iframe.parentNode) document.body.removeChild(iframe);
            console.warn("[SAVE]", bridgeId, "Bridge timed out");
            resolve({ success: false, error: "Bridge timed out" });
          }
        }, 5000);

        iframe.src = serverUrl + "/localstorage_bridge.html?id=" + bridgeId;
        document.body.appendChild(iframe);
      });
    });
  }

  function copyTrialLink(caseId) {
    const url = "https://aaonline.fr/player.php?trial_id=" + caseId;
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(url).then(function () {
        statusMsg.textContent = "Link copied: " + url;
      }).catch(function () {
        // If copying fails, open the link in the browser.
        window.__TAURI__.shell.open(url);
        statusMsg.textContent = "Opened: " + url;
      });
    } else {
      window.__TAURI__.shell.open(url);
      statusMsg.textContent = "Opened: " + url;
    }
  }

  function checkPluginsForCases(caseIds) {
    return Promise.all(
      caseIds.map(function (id) { return invoke("list_plugins", { caseId: id }); })
    ).then(function (states) {
      return states.some(function (ps) {
        return ps.scripts.length > 0 || ps.disabled.length > 0;
      });
    });
  }

  function promptExportOptions(caseIds, callback) {
    const pluginChecks = caseIds.map(function (id) {
      return invoke("list_plugins", { caseId: id });
    });
    Promise.all([
      invoke("read_saves_for_export", { caseIds: caseIds }),
      Promise.all(pluginChecks)
    ]).then(function (results) {
      const saves = results[0];
      const pluginStates = results[1];
      const hasSaves = saves !== null;
      const hasPlugins = pluginStates.some(function (ps) {
        return ps.scripts.length > 0 || ps.disabled.length > 0;
      });
      if (!hasSaves && !hasPlugins) {
        callback(null, false);
      } else if (hasSaves && !hasPlugins) {
        showConfirmModal("Include game saves?", "Include Saves",
          function () { callback(saves, false); },
          function () { callback(null, false); });
      } else if (!hasSaves && hasPlugins) {
        showConfirmModal("Include plugins?", "Include Plugins",
          function () { callback(null, true); },
          function () { callback(null, false); });
      } else {
        showExportOptionsModal(function (incSaves, incPlugins) {
          callback(incSaves ? saves : null, incPlugins);
        });
      }
    }).catch(function(e) { console.error("[SAVES] export options error:", e); callback(null, false); });
  }

  return {
    readGameSaves: readGameSaves,
    writeGameSaves: writeGameSaves,
    findLastSequenceSave: findLastSequenceSave,
    findLastSequenceSaveBridge: findLastSequenceSaveBridge,
    exportSave: exportSave,
    showSavesPluginsModal: showSavesPluginsModal,
    showExportOptionsModal: showExportOptionsModal,
    promptExportOptions: promptExportOptions,
    showPasteSaveModal: showPasteSaveModal,
    doImportSave: doImportSave,
    doExportSave: doExportSave,
    copyTrialLink: copyTrialLink,
    nextBridgeId: nextBridgeId
  };
}
