import { formatBytes, escapeHtml, showPromptModal } from './helpers.js';
import { debugLog } from './debug.js';
import { buildImportSummary } from './importModel.js';

/**
 * Set up the Import section: DOM controls and event listeners.
 *
 * @param {AppContext} ctx - Shared context object from the main closure
 */
export function initImport(ctx) {
  const invoke = ctx.invoke;
  const Channel = ctx.Channel;
  const statusMsg = ctx.statusMsg;
  const loadLibrary = ctx.loadLibrary;
  const showPasteSaveModal = ctx.showPasteSaveModal;
  const writeGameSaves = ctx.writeGameSaves;
  const doImportSave = ctx.doImportSave;
  const doImportPlugin = ctx.doImportPlugin;
  const progressContainer = ctx.progressContainer;
  const progressPhase = ctx.progressPhase;
  const progressBarInner = ctx.progressBarInner;
  const progressText = ctx.progressText;
  const isDownloadInProgress = ctx.isDownloadInProgress;

  const importFolderBtn = document.getElementById("import-folder-btn");
  const importFileBtn = document.getElementById("import-file-btn");
  const importPasteSaveBtn = document.getElementById("import-paste-save-btn");
  const importResult = document.getElementById("import-result");

  function doImport(sourcePath) {
    debugLog("[IMPORT] doImport called with path:", sourcePath);
    importFolderBtn.disabled = true;
    importFileBtn.disabled = true;
    importResult.textContent = "";
    importResult.className = "";

    progressContainer.classList.remove("hidden");
    progressPhase.textContent = "Importing...";
    progressBarInner.style.width = "0%";
    progressText.textContent = "";

    let dedupSavedBytes = 0;
    const onEvent = new Channel();
    onEvent.onmessage = function (msg) {
      if (msg.event === "sequence_progress") {
        progressPhase.textContent =
          "Case " + msg.data.current_part + " / " + msg.data.total_parts + ": " + msg.data.part_title;
      } else if (msg.event === "progress") {
        const pct = Math.round((msg.data.completed / msg.data.total) * 100);
        progressBarInner.style.width = pct + "%";
        progressText.textContent =
          msg.data.completed + " / " + msg.data.total + " files (" + pct + "%)";
      } else if (msg.event === "finished") {
        progressBarInner.style.width = "100%";
        progressPhase.textContent = "Import complete!";
        dedupSavedBytes = msg.data.dedup_saved_bytes || 0;
        const actualBytes = msg.data.total_bytes - dedupSavedBytes;
        let finishedText = msg.data.downloaded + " assets (" + formatBytes(actualBytes) + ")";
        if (dedupSavedBytes > 0) {
          finishedText += " — saved " + formatBytes(dedupSavedBytes) + " by dedup";
        }
        progressText.textContent = finishedText;
      }
    };

    invoke("import_case", { sourcePath: sourcePath, onEvent: onEvent })
      .then(function (result) {
        let savesInfo = "";

        // Merge any saves from the imported file into localStorage.
        // IMPORTANT: let writeGameSaves finish BEFORE loadLibrary() runs, because
        // both create bridge iframes and their postMessage listeners cross-talk.
        debugLog("[IMPORT] result.saves:", result.saves ? "present (" + JSON.stringify(result.saves).length + " bytes)" : "null");
        debugLog("[IMPORT] result.missing_defaults:", result.missing_defaults);

        let savesPromise = Promise.resolve();
        if (result.saves) {
          let saveCount = 0;
          for (const caseId in result.saves) {
            for (const ts in result.saves[caseId]) {
              saveCount++;
            }
          }
          if (saveCount > 0) {
            savesInfo = ", " + saveCount + " save" + (saveCount > 1 ? "s" : "") + " imported";
            savesPromise = writeGameSaves(result.saves).then(function (writeResult) {
              if (writeResult && writeResult.success) {
                debugLog("[IMPORT] Merged " + writeResult.merged + " saves into localStorage");
              } else {
                console.warn("[IMPORT] Failed to write saves:", writeResult && writeResult.error);
              }
            });
          }
        }

        // Wait for the saves write, THEN refresh the library, which also uses bridge iframes
        savesPromise.then(function () {
          let missingInfo = "";
          if (result.missing_defaults > 0) {
            missingInfo = '<br><span style="color:#e8a030;">' + result.missing_defaults +
              ' shared assets missing. Use "Update" on the case to try downloading them ' +
              '&mdash; some links may no longer work.</span>';
          }

          const summary = buildImportSummary(result, dedupSavedBytes || result.dedup_saved_bytes || 0);
          const dedupInfo = summary.dedupSavedBytes > 0 ? ' — saved ' + formatBytes(summary.dedupSavedBytes) + ' by dedup' : '';

          if (summary.kind === "collection" || summary.kind === "sequence") {
            const unit = summary.kind === "sequence" ? "part" : "case";
            importResult.innerHTML =
              '<strong>' + escapeHtml(summary.title) + '</strong> &mdash; imported (' +
              summary.caseCount + ' ' + unit + (summary.caseCount !== 1 ? 's' : '') + ', ' +
              summary.totalAssets + ' assets, ' + formatBytes(summary.actualBytes) + savesInfo + dedupInfo + ')' + missingInfo;
          } else if (summary.kind === "batch") {
            // Batch import: a parent folder with several case subfolders
            let html = '<strong>' + summary.caseCount + ' cases imported</strong> (' +
              summary.totalAssets + ' assets, ' + formatBytes(summary.actualBytes) + savesInfo + dedupInfo + ')';
            if (result.batch_errors && result.batch_errors.length > 0) {
              html += '<br><span style="color:#e8a030;">' + result.batch_errors.length +
                ' case(s) skipped: ' + escapeHtml(result.batch_errors.join("; ")) + '</span>';
            }
            html += missingInfo;
            importResult.innerHTML = html;

            // Offer a collection, but only when the batch has more than one
            // sequence or includes standalone cases. A folder holding parts
            // of one sequence doesn't need a collection wrapper, since the
            // library already groups sequences.
            const batchSeqGroups = {};
            const batchStandalone = [];
            for (let bi = 0; bi < result.batch_manifests.length; bi++) {
              const bm = result.batch_manifests[bi];
              const bseq = bm.sequence;
              if (bseq && bseq.title && bseq.list && bseq.list.length > 1) {
                if (!batchSeqGroups[bseq.title]) batchSeqGroups[bseq.title] = true;
              } else {
                batchStandalone.push(bm.case_id);
              }
            }
            const batchSeqKeys = Object.keys(batchSeqGroups);
            const isSingleSequenceOnly = batchSeqKeys.length === 1 && batchStandalone.length === 0;

            if (!isSingleSequenceOnly) {
              showPromptModal(
                "Create a collection from these " + result.batch_manifests.length + " imported cases?",
                "Collection name",
                "Imported Cases",
                "Create",
                function (collectionName) {
                  const collItems = [];
                  for (let bsi = 0; bsi < batchSeqKeys.length; bsi++) {
                    collItems.push({ type: "sequence", title: batchSeqKeys[bsi] });
                  }
                  for (let bci = 0; bci < batchStandalone.length; bci++) {
                    collItems.push({ type: "case", case_id: batchStandalone[bci] });
                  }
                  invoke("create_collection", { title: collectionName, items: collItems })
                    .then(function () { loadLibrary(); })
                    .catch(function (e) { statusMsg.textContent = "Error creating collection: " + e; });
                }
              );
            }
          } else {
            // Single-case import
            importResult.innerHTML =
              '<strong>' + escapeHtml(summary.title) + '</strong> by ' +
              escapeHtml(summary.author) + ' &mdash; imported (' +
              summary.totalAssets + ' assets, ' +
              formatBytes(summary.totalBytes) + savesInfo + dedupInfo + ')' + missingInfo;
          }

          importResult.className = "result-success";
          progressBarInner.style.width = "100%";
          progressPhase.textContent = "Import complete!";
          loadLibrary();
        });
      })
      .catch(function (e) {
        importResult.textContent = "Import error: " + e;
        importResult.className = "result-error";
        progressContainer.classList.add("hidden");
      })
      .finally(function () {
        importFolderBtn.disabled = false;
        importFileBtn.disabled = false;
      });
  }

  importFolderBtn.addEventListener("click", function () {
    if (isDownloadInProgress()) {
      importResult.textContent = "A download is already in progress.";
      importResult.className = "result-error";
      return;
    }

    invoke("pick_folder")
      .then(function (selected) {
        debugLog("[IMPORT] pick_folder returned:", selected);
        if (!selected) return;
        doImport(selected);
      })
      .catch(function (e) {
        console.error("[IMPORT] pick_folder error:", e);
        importResult.textContent = "Could not open folder picker: " + e;
        importResult.className = "result-error";
      });
  });

  importFileBtn.addEventListener("click", function () {
    if (isDownloadInProgress()) {
      importResult.textContent = "A download is already in progress.";
      importResult.className = "result-error";
      return;
    }

    invoke("pick_import_file")
      .then(function (selected) {
        debugLog("[IMPORT] pick_import_file returned:", selected);
        if (!selected) return;
        if (selected.toLowerCase().endsWith(".aaosave")) {
          doImportSave(selected);
        } else if (selected.toLowerCase().endsWith(".aaoplug")) {
          doImportPlugin(selected);
        } else {
          doImport(selected);
        }
      })
      .catch(function (e) {
        console.error("[IMPORT] pick_import_file error:", e);
        importResult.textContent = "Could not open file picker: " + e;
        importResult.className = "result-error";
      });
  });

  importPasteSaveBtn.addEventListener("click", function () {
    showPasteSaveModal();
  });

  const importPasteUrlBtn = document.getElementById("import-paste-url-btn");
  importPasteUrlBtn.addEventListener("click", function () {
    if (isDownloadInProgress()) {
      importResult.textContent = "A download is already in progress.";
      importResult.className = "result-error";
      return;
    }
    showPromptModal(
      "<strong>Download from URL</strong>",
      "Paste a direct link to a .aaocase, .aaoplug, .aaosave, or .zip aaoffline file",
      "",
      "Download & Import",
      async function (url) {
        if (!url || !url.trim()) return;
        url = url.trim();
        importResult.textContent = "";
        importResult.className = "";

        // Show the progress bar while the file downloads
        progressContainer.classList.remove("hidden");
        progressPhase.textContent = "Downloading file...";
        progressBarInner.style.width = "0%";
        progressText.textContent = "";

        const onEvent = new Channel();
        onEvent.onmessage = function (msg) {
          if (msg.event === "progress") {
            const pct = msg.data.total > 0 ? Math.round((msg.data.completed / msg.data.total) * 100) : 0;
            progressBarInner.style.width = pct + "%";
            progressText.textContent = formatBytes(msg.data.bytes_downloaded) + " downloaded" + (pct > 0 ? " (" + pct + "%)" : "");
          }
        };

        let tempPath = null;
        try {
          tempPath = await invoke("download_from_url", { url: url, onEvent: onEvent });
          progressPhase.textContent = "Download complete. Importing...";
          progressBarInner.style.width = "100%";
          const lower = tempPath.toLowerCase();
          if (lower.endsWith(".aaosave")) {
            progressContainer.classList.add("hidden");
            doImportSave(tempPath);
          } else if (lower.endsWith(".aaoplug")) {
            progressContainer.classList.add("hidden");
            doImportPlugin(tempPath);
          } else {
            // doImport manages its own progress bar.
            doImport(tempPath);
          }
        } catch (e) {
          progressContainer.classList.add("hidden");
          importResult.textContent = "Download failed: " + e;
          importResult.className = "result-error";
        } finally {
          if (tempPath) {
            invoke("delete_temp_file", { path: tempPath }).catch(function () {});
          }
        }
      }
    );
  });
}
