import { formatBytes, escapeHtml, showUpdateModal, showConfirmModal, groupCasesBySequence } from './helpers.js';
import { buildSequenceGroupCore } from './collections/rendering.js';
import { debugLog } from './debug.js';
import { showInspectScopeModal, switchInspectTab, closeInspectLightbox, isInspectLightboxOpen } from './inspectModal.js';
export { switchInspectTab };

// ──────────────────────────────────────────────────────────────────────────

/**
 * Set up the Library section: case list rendering, search and sort, and case actions.
 *
 * @param {AppContext} ctx - Shared context object. Other modules (collections,
 *   plugins, download, saves, player, settings) hang their functions off ctx, so
 *   those functions can be attached after this init runs.
 *
 * Required at init:
 *   invoke, Channel, statusMsg, caseList, emptyLibrary, libraryLoading
 *
 * Required at call-time (via ctx):
 *   showPlayer, findLastSequenceSave, showSavesPluginsModal, showExportOptionsModal,
 *   showPluginManagerModal, showScopedPluginModal, loadGlobalPluginsPanel,
 *   pluginsPanel, pluginsToggle, startUpdate, updateCase, retryCase,
 *   startSequenceDownload, downloadInProgress, copyTrialLink,
 *   progressContainer, progressPhase, progressBarInner, progressText,
 *   loadStorageInfo, appendCollectionGroup (from collections.js)
 */
export function initLibrary(ctx) {
  const invoke = ctx.invoke;
  const Channel = ctx.Channel;
  const exportProgress = document.getElementById("export-progress");
  const exportProgressPhase = document.getElementById("export-progress-phase");
  const exportProgressBarInner = document.getElementById("export-progress-bar-inner");
  const exportProgressText = document.getElementById("export-progress-text");
  let exportProgressHideTimer = null;
  const statusMsg = ctx.statusMsg;
  const caseList = ctx.caseList;
  const emptyLibrary = ctx.emptyLibrary;
  const libraryLoading = ctx.libraryLoading;

  // Cached DOM elements
  const librarySearch = document.getElementById("library-search");

  // Cached data
  let cachedCases = [];
  let cachedCollections = [];

  // Coalesce rapid loadLibrary() calls into one microtask refresh.
  // Several calls in the same JS execution block produce a single refresh.
  // Use queueMicrotask instead of requestAnimationFrame because Android WebView
  // pauses rAF during heavy async work (downloads), which blocks UI updates until
  // a user interaction forces a paint. queueMicrotask runs right after the current
  // synchronous code finishes and before the event loop renders, so there's no
  // stale-frame risk.
  let isLibraryRefreshScheduled = false;

  function loadLibrary() {
    if (isLibraryRefreshScheduled) return;
    isLibraryRefreshScheduled = true;
    queueMicrotask(function () {
      isLibraryRefreshScheduled = false;
      loadLibraryImpl();
    }, 0);
  }

  function loadLibraryImpl() {
    debugLog("[LIBRARY] loadLibrary called");
    libraryLoading.classList.remove("hidden");
    emptyLibrary.classList.add("hidden");
    Promise.all([
      invoke("list_cases"),
      invoke("list_collections").catch(function () { return []; })
    ])
      .then(function (results) {
        cachedCases = results[0];
        cachedCollections = results[1];
        debugLog("[LIBRARY] list_cases returned " + cachedCases.length + " cases, " +
          cachedCollections.length + " collections");
        ctx.knownCaseIds.clear();
        for (let i = 0; i < cachedCases.length; i++) {
          ctx.knownCaseIds.add(cachedCases[i].case_id);
        }
        applySearchAndSort();
        ctx.loadStorageInfo();
        ctx.loadGlobalPluginsPanel();
      })
      .catch(function (e) {
        console.error("[LIBRARY] Failed to load library:", e);
        libraryLoading.textContent = "Failed to load library.";
      });
  }

  function applySearchAndSort() {
    const query = (librarySearch.value || "").trim().toLowerCase();

    let filtered = cachedCases;
    if (query) {
      filtered = cachedCases.filter(function (c) {
        return c.title.toLowerCase().indexOf(query) !== -1 ||
               c.author.toLowerCase().indexOf(query) !== -1 ||
               String(c.case_id).indexOf(query) !== -1;
      });
    }

    // Sort by name, A to Z, by default.
    const sorted = filtered.slice();
    sorted.sort(function (a, b) { return a.title.localeCompare(b.title); });

    renderCaseList(sorted, cachedCollections, query);
  }

  let searchDebounceTimer = null;
  librarySearch.addEventListener("input", function () {
    if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
    searchDebounceTimer = setTimeout(applySearchAndSort, 200);
  });

  function renderCaseList(cases, collections, searchQuery) {
    libraryLoading.classList.add("hidden");
    // Clear the existing case cards, sequence groups, and collection groups.
    caseList.querySelectorAll(".case-card, .sequence-group, .collection-group").forEach(function (c) { c.remove(); });

    collections = collections || [];

    if (cases.length === 0 && collections.length === 0) {
      emptyLibrary.classList.remove("hidden");
      return;
    }

    emptyLibrary.classList.add("hidden");

    // Index cases by ID.
    const casesById = {};
    for (let ci = 0; ci < cases.length; ci++) {
      casesById[cases[ci].case_id] = cases[ci];
    }

    // Group the cases into sequences.
    const grouped = groupCasesBySequence(cases);
    const sequenceGroups = grouped.sequenceGroups;
    const standalone = grouped.standalone;

    // Order each sequence's cases to match its part list.
    const groupKeys = Object.keys(sequenceGroups);
    for (let g = 0; g < groupKeys.length; g++) {
      const groupTitle = groupKeys[g];
      const group = sequenceGroups[groupTitle];
      const listIds = group.list.map(function (p) { return p.id; });
      group.cases.sort(function (a, b) {
        return listIds.indexOf(a.case_id) - listIds.indexOf(b.case_id);
      });
    }

    // Find out which items already belong to a collection.
    const claimedCaseIds = {};
    const claimedSequenceTitles = {};
    for (let col = 0; col < collections.length; col++) {
      const items = collections[col].items || [];
      for (let it = 0; it < items.length; it++) {
        if (items[it].type === "case") {
          claimedCaseIds[items[it].case_id] = true;
        } else if (items[it].type === "sequence") {
          claimedSequenceTitles[items[it].title] = true;
        }
      }
    }

    // Render collections before ungrouped items.
    for (let co = 0; co < collections.length; co++) {
      ctx.appendCollectionGroup(collections[co], casesById, sequenceGroups, searchQuery);
    }

    // Render sequences that aren't in a collection.
    for (let gs = 0; gs < groupKeys.length; gs++) {
      if (!claimedSequenceTitles[groupKeys[gs]]) {
        appendSequenceGroup(groupKeys[gs], sequenceGroups[groupKeys[gs]].list, sequenceGroups[groupKeys[gs]].cases, searchQuery);
      }
    }

    // Render standalone cases that aren't in a collection.
    for (let s = 0; s < standalone.length; s++) {
      if (!claimedCaseIds[standalone[s].case_id]) {
        appendCaseCard(standalone[s]);
      }
    }
  }

  function appendSequenceGroup(sequenceTitle, sequenceList, downloadedCases, searchQuery) {
    const core = buildSequenceGroupCore(ctx, sequenceTitle, sequenceList, downloadedCases, searchQuery);
    if (searchQuery && core.renderedParts === 0) {
      return;
    }
    const footer = core.footer;
    const downloadedIds = core.downloadedIds;

    // Footer buttons shown only in the library view, not in collections.

    // Update All button for the whole sequence
    if (downloadedCases.length > 0) {
      const updateAllBtn = document.createElement("button");
      updateAllBtn.className = "update-btn";
      updateAllBtn.textContent = "Update All";
      updateAllBtn.addEventListener("click", (function (cases) {
        return function () {
          if (ctx.downloadInProgress()) {
            statusMsg.textContent = "A download is already in progress.";
            return;
          }
          showUpdateModal(
            "Update all " + cases.length + " parts?",
            "Script/dialog only",
            "Re-download all assets",
            function (choice) {
              const redownload = (choice === 2);

              // Update the parts one after another.
              let idx = 0;
              function updateNext() {
                if (idx >= cases.length) {
                  loadLibrary();
                  statusMsg.textContent = "All " + cases.length + " parts updated.";
                  return;
                }
                const c = cases[idx];
                idx++;
                statusMsg.textContent = "Updating part " + idx + "/" + cases.length + ": " + c.title + "...";
                ctx.startUpdate(c.case_id, redownload, function () {
                  updateNext();
                });
              }
              updateNext();
            }
          );
        };
      })(downloadedCases));
      footer.appendChild(updateAllBtn);
    }

    // Export the sequence as a file
    if (downloadedCases.length > 1) {
      const exportSeqBtn = document.createElement("button");
      exportSeqBtn.className = "export-btn";
      exportSeqBtn.textContent = "Export Sequence";
      exportSeqBtn.addEventListener("click", (function (ids, title, list) {
        return function () {
          const safeName = title.replace(/[^a-zA-Z0-9 _-]/g, "").trim();
          const defaultName = safeName + ".aaocase";
          statusMsg.textContent = "Choosing export location...";
          invoke("pick_export_file", { defaultName: defaultName })
            .then(function (destPath) {
              if (!destPath) {
                statusMsg.textContent = "";
                return;
              }
              // Shared prompts, defined in saves.js
              ctx.promptExportOptions(ids, function (saves, includePlugins) {
                withExportProgress("Exporting sequence...", function (onEvent) {
                  return invoke("export_sequence", {
                    caseIds: ids,
                    sequenceTitle: title,
                    sequenceList: list,
                    destPath: destPath,
                    saves: saves,
                    includePlugins: includePlugins,
                    onEvent: onEvent
                  });
                }).then(function (size) {
                  let msg = 'Exported "' + title + '" (' + formatBytes(size) + ")";
                  if (saves) msg += " with saves";
                  statusMsg.textContent = msg;
                }).catch(function (e) {
                  console.error("[MAIN] export sequence error:", e);
                  statusMsg.textContent = "Export error: " + e;
                });
              });
            });
        };
      })(downloadedIds, sequenceTitle, sequenceList));
      footer.appendChild(exportSeqBtn);
    }

    // Saves and plugins button for the whole sequence
    if (downloadedCases.length > 0) {
      const seqSavesBtn = document.createElement("button");
      seqSavesBtn.className = "save-btn";
      seqSavesBtn.textContent = "Saves";
      seqSavesBtn.title = "Saves & plugins for all parts";
      seqSavesBtn.addEventListener("click", (function (ids, title) {
        return function () { ctx.showSavesPluginsModal(ids, title); };
      })(downloadedIds, sequenceTitle));
      footer.appendChild(seqSavesBtn);
    }

    // Delete the whole sequence
    const delAllBtn = document.createElement("button");
    delAllBtn.className = "delete-btn";
    delAllBtn.textContent = "Delete All";
    delAllBtn.addEventListener("click", (function (cases, title) {
      return function () {
        showConfirmModal(
          'Delete all ' + cases.length + ' parts of "' + title + '"?\nThis cannot be undone.',
          "Delete All",
          async function () {
            ctx.progressContainer.classList.remove("hidden");
            ctx.progressPhase.textContent = "Deleting sequence...";
            ctx.progressBarInner.style.width = "0%";
            ctx.progressText.textContent = "0 / " + cases.length;
            let completed = 0;
            try {
              for (let i = 0; i < cases.length; i++) {
                ctx.progressText.textContent = (i + 1) + " / " + cases.length + " — " + escapeHtml(cases[i].title);
                await invoke("delete_case", { caseId: cases[i].case_id });
                completed++;
                ctx.progressBarInner.style.width = Math.round((completed / cases.length) * 100) + "%";
              }
              ctx.progressPhase.textContent = "Deleted!";
              ctx.progressText.textContent = completed + " parts removed";
              loadLibrary();
            } catch (e) {
              ctx.progressContainer.classList.add("hidden");
              statusMsg.textContent = "Error deleting: " + e;
            }
          }
        );
      };
    })(downloadedCases, sequenceTitle));
    footer.appendChild(delAllBtn);

    core.group.appendChild(footer);
    caseList.appendChild(core.group);
  }

  function appendSequencePart(container, partInfo, partNum, manifest) {
    const row = document.createElement("div");
    row.className = "sequence-part" + (manifest ? "" : " sequence-part-missing");

    if (manifest) {
      const sizeStr = formatBytes(manifest.assets.total_size_bytes);
      const failedCount = manifest.failed_assets ? manifest.failed_assets.length : 0;
      row.innerHTML =
        '<span class="sequence-part-info">' +
          '<span class="sequence-part-num">' + partNum + '.</span> ' +
          escapeHtml(manifest.title) +
          '<span class="muted"> &middot; ' + manifest.assets.total_downloaded + ' assets (' + sizeStr + ')' +
          (failedCount > 0 ? ' &middot; <span class="case-failed">' + failedCount + ' failed</span>' : '') +
          (manifest.has_plugins ? ' &middot; <span class="case-plugins">Plugins</span>' : '') +
          '</span>' +
        '</span>';

      const actions = document.createElement("span");
      actions.className = "sequence-part-actions";

      const playBtn = document.createElement("button");
      playBtn.className = "play-btn";
      playBtn.innerHTML = "&#9654; Play";
      playBtn.title = "Play this part";
      playBtn.addEventListener("click", (function (c) {
        return function () { playCase(c.case_id, c.title); };
      })(manifest));
      actions.appendChild(playBtn);

      const updatePartBtn = document.createElement("button");
      updatePartBtn.className = "update-btn";
      updatePartBtn.textContent = "Update";
      updatePartBtn.addEventListener("click", (function (c) {
        return function () { ctx.updateCase(c.case_id); };
      })(manifest));
      actions.appendChild(updatePartBtn);

      if (failedCount > 0) {
        const retryPartBtn = document.createElement("button");
        retryPartBtn.className = "retry-btn";
        retryPartBtn.textContent = "Retry (" + failedCount + ")";
        retryPartBtn.title = "Retry failed assets — some hosts are unreliable, it costs nothing to try";
        retryPartBtn.addEventListener("click", (function (c) {
          return function () { ctx.retryCase(c.case_id, c.failed_assets); };
        })(manifest));
        actions.appendChild(retryPartBtn);
      }

      const linkPartBtn = document.createElement("button");
      linkPartBtn.className = "link-btn";
      linkPartBtn.textContent = "Link";
      linkPartBtn.title = "Copy AAO link";
      linkPartBtn.addEventListener("click", (function (id) {
        return function () { ctx.copyTrialLink(id); };
      })(manifest.case_id));
      actions.appendChild(linkPartBtn);

      const exportBtn = document.createElement("button");
      exportBtn.className = "export-btn";
      exportBtn.textContent = "Export";
      exportBtn.addEventListener("click", (function (c) {
        return function () { exportCase(c.case_id, c.title); };
      })(manifest));
      actions.appendChild(exportBtn);

      const saveBtn = document.createElement("button");
      saveBtn.className = "save-btn";
      saveBtn.textContent = "Saves";
      saveBtn.title = "Saves & plugins";
      saveBtn.addEventListener("click", (function (c) {
        return function () { ctx.showSavesPluginsModal([c.case_id], c.title); };
      })(manifest));
      actions.appendChild(saveBtn);

      const pluginBtn = document.createElement("button");
      pluginBtn.className = "plugin-btn";
      pluginBtn.textContent = "Plugins";
      pluginBtn.title = "Manage plugins";
      pluginBtn.addEventListener("click", (function (c) {
        return function () { ctx.showPluginManagerModal(c.case_id, c.title); };
      })(manifest));
      actions.appendChild(pluginBtn);

      const inspectPartBtn = document.createElement("button");
      inspectPartBtn.className = "inspect-btn small-btn";
      inspectPartBtn.textContent = "Inspect";
      inspectPartBtn.title = "Browse case assets";
      inspectPartBtn.addEventListener("click", (function (m) {
        return function () {
          showInspectScopeModal(ctx, { kind: 'case', title: m.title, cases: [m] });
        };
      })(manifest));
      actions.appendChild(inspectPartBtn);

      const deleteBtn = document.createElement("button");
      deleteBtn.className = "delete-btn";
      deleteBtn.textContent = "Delete";
      deleteBtn.addEventListener("click", (function (c) {
        return function () { deleteCase(c.case_id, c.title); };
      })(manifest));
      actions.appendChild(deleteBtn);

      // Add ARIA labels so screen readers can identify each button.
      const partBtns = actions.querySelectorAll("button");
      for (let pb = 0; pb < partBtns.length; pb++) {
        const label = partBtns[pb].textContent.replace(/[^a-zA-Z ]/g, "").trim();
        partBtns[pb].setAttribute("aria-label", label + " " + manifest.title);
      }

      row.appendChild(actions);
    } else {
      row.innerHTML =
        '<span class="sequence-part-info">' +
          '<span class="sequence-part-num">' + partNum + '.</span> ' +
          escapeHtml(partInfo.title || ("Case " + partInfo.id)) +
          '<span class="muted"> &middot; not downloaded</span>' +
        '</span>';
    }

    container.appendChild(row);
  }

  function appendCaseCard(c) {
    ctx.appendCaseCardInto(caseList, c);
  }

  // --- Case action functions ---

  function playCase(caseId, title) {
    debugLog("[MAIN] playCase caseId=" + caseId + " title=" + title);
    statusMsg.textContent = "Loading...";
    invoke("open_game", { caseId: caseId })
      .then(function (url) {
        debugLog("[MAIN] open_game returned url=" + url);
        ctx.showPlayer(title, url, undefined, caseId);
      })
      .catch(function (e) {
        console.error("[MAIN] open_game error:", e);
        statusMsg.textContent = "Error: " + e;
      });
  }

  function deleteCase(caseId, title) {
    showConfirmModal(
      'Delete "' + title + '"?\nThis cannot be undone.',
      "Delete",
      function () {
        ctx.progressContainer.classList.remove("hidden");
        ctx.progressPhase.textContent = "Deleting...";
        ctx.progressBarInner.style.width = "0%";
        ctx.progressText.textContent = escapeHtml(title);
        invoke("delete_case", { caseId: caseId })
          .then(function () {
            ctx.progressBarInner.style.width = "100%";
            ctx.progressPhase.textContent = "Deleted!";
            ctx.progressText.textContent = "";
            loadLibrary();
          })
          .catch(function (e) {
            ctx.progressContainer.classList.add("hidden");
            statusMsg.textContent = "Error deleting case: " + e;
          });
      }
    );
  }

  function setExportProgressBar(pct) {
    if (!exportProgressBarInner) return;
    exportProgressBarInner.style.width = Math.max(0, Math.min(100, pct)) + "%";
  }

  function showExportProgress(phaseLabel) {
    if (exportProgressHideTimer) {
      clearTimeout(exportProgressHideTimer);
      exportProgressHideTimer = null;
    }
    if (exportProgress) exportProgress.classList.remove("hidden");
    if (exportProgressPhase) exportProgressPhase.textContent = phaseLabel;
    setExportProgressBar(0);
    if (exportProgressText) exportProgressText.textContent = "";
  }

  function scheduleExportProgressHide(delayMs) {
    if (exportProgressHideTimer) clearTimeout(exportProgressHideTimer);
    exportProgressHideTimer = setTimeout(function () {
      exportProgressHideTimer = null;
      if (exportProgress) exportProgress.classList.add("hidden");
    }, delayMs);
  }

  function showExportError(err) {
    if (exportProgressPhase) exportProgressPhase.textContent = "Export failed";
    if (exportProgressText) {
      const message = err && err.message ? err.message : String(err);
      exportProgressText.textContent = message || "Unknown error";
    }
    scheduleExportProgressHide(8000);
  }

  function withExportProgress(phaseLabel, exportFn) {
    showExportProgress(phaseLabel);

    const onEvent = new Channel();
    onEvent.onmessage = function (msg) {
      if (!msg) return;
      if (msg.event === "export_progress" || msg.event === "progress") {
        const data = msg.data || {};
        const completed = Number(data.completed) || 0;
        const total = Number(data.total) || 0;
        const pct = total > 0 ? Math.min(100, Math.round((completed / total) * 100)) : 0;
        setExportProgressBar(pct);
        const copying = msg.event === "export_progress" && data.phase === "copying";
        if (exportProgressPhase) exportProgressPhase.textContent = copying ? "Saving export..." : phaseLabel;
        if (exportProgressText) {
          exportProgressText.textContent = copying
            ? formatBytes(completed) + " / " + formatBytes(total) + " (" + pct + "%)"
            : completed + " / " + total + " files (" + pct + "%)";
        }
      } else if (msg.event === "finished") {
        const data = msg.data || {};
        setExportProgressBar(100);
        if (exportProgressPhase) exportProgressPhase.textContent = "Export complete!";
        if (exportProgressText) exportProgressText.textContent = formatBytes(data.total_bytes || 0);
        scheduleExportProgressHide(6000);
      } else if (msg.event === "error") {
        const data = msg.data || {};
        showExportError(data.message || "Export failed");
      }
    };

    let result;
    try {
      result = exportFn(onEvent);
    } catch (e) {
      showExportError(e);
      return Promise.reject(e);
    }
    return Promise.resolve(result).catch(function (e) {
      showExportError(e);
      throw e;
    });
  }

  function exportCase(caseId, title) {
    debugLog("[EXPORT] exportCase called, caseId=" + caseId + " title=" + title);
    const safeName = title.replace(/[^a-zA-Z0-9 _-]/g, "").trim();
    const defaultName = safeName + ".aaocase";
    statusMsg.textContent = "Choosing export location...";
    invoke("pick_export_file", { defaultName: defaultName })
      .then(function (destPath) {
        if (!destPath) { statusMsg.textContent = ""; return; }

        // Shared prompts, defined in saves.js
        ctx.promptExportOptions([caseId], function (saves, includePlugins) {
          withExportProgress("Exporting...", function (onEvent) {
            return invoke("export_case", {
              caseId: caseId,
              destPath: destPath,
              saves: saves,
              includePlugins: includePlugins,
              onEvent: onEvent
            });
          }).then(function (size) {
            let msg = 'Exported "' + title + '" (' + formatBytes(size) + ")";
            if (saves) msg += " with saves";
            statusMsg.textContent = msg;
          }).catch(function (e) {
            console.error("[MAIN] export error:", e);
            statusMsg.textContent = "Export error: " + e;
          });
        });
      })
      .catch(function (e) {
        console.error("[MAIN] export error:", e);
        statusMsg.textContent = "Export error: " + e;
      });
  }

  // Attach the inspect modal listeners once, at init time.
  (function initInspectModal() {
    const modal = document.getElementById('inspect-modal');
    const closeBtn = document.getElementById('inspect-close-btn');
    if (!modal || !closeBtn) return;

    // Switch inspect tabs.
    modal.querySelectorAll('.inspect-tab').forEach(function (btn) {
      btn.addEventListener('click', function () {
        switchInspectTab(btn.getAttribute('data-tab'));
      });
    });

    // Close the modal from its button.
    closeBtn.addEventListener('click', function () {
      closeInspectLightbox();
      modal.classList.add('hidden');
    });

    // Close the modal when the backdrop is clicked.
    modal.addEventListener('click', function (e) {
      if (e.target === modal) {
        closeInspectLightbox();
        modal.classList.add('hidden');
      }
    });

    // Close the modal with Escape; a fullscreen image closes first.
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !modal.classList.contains('hidden')) {
        if (isInspectLightboxOpen()) {
          closeInspectLightbox();
          return;
        }
        modal.classList.add('hidden');
      }
    });
  })();

  return {
    loadLibrary: loadLibrary,
    getCachedCases: function () { return cachedCases; },
    getCachedCollections: function () { return cachedCollections; },
    appendSequencePart: appendSequencePart,
    playCase: playCase,
    deleteCase: deleteCase,
    exportCase: exportCase,
    withExportProgress: withExportProgress,
    showInspectModal: function (scope) { return showInspectScopeModal(ctx, scope); }
  };
}
