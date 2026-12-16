import { formatBytes, formatDate, escapeHtml, showFailedAssetsModal, showConfirmModal } from '../helpers.js';

/**
 * Build a collection group with its header, items, and footer actions.
 */
export function appendCollectionGroup(ctx, collection, allCases, sequenceGroups, searchQuery) {
  const invoke = ctx.invoke;
  const statusMsg = ctx.statusMsg;
  const caseList = ctx.caseList;

  const items = collection.items || [];
  const itemCount = items.length;

  // Sum the size of every item in the collection.
  let totalSize = 0;
  let totalCases = 0;
  for (let i = 0; i < items.length; i++) {
    if (items[i].type === "sequence" && sequenceGroups[items[i].title]) {
      const seqCases = sequenceGroups[items[i].title].cases;
      for (let sc = 0; sc < seqCases.length; sc++) {
        totalSize += seqCases[sc].assets.total_size_bytes;
        totalCases++;
      }
    } else if (items[i].type === "case" && allCases[items[i].case_id]) {
      totalSize += allCases[items[i].case_id].assets.total_size_bytes;
      totalCases++;
    }
  }

  const group = document.createElement("div");
  group.className = "collection-group";

  // Collection header
  const header = document.createElement("div");
  header.className = "collection-header";
  header.setAttribute("tabindex", "0");
  header.setAttribute("role", "button");
  header.setAttribute("aria-expanded", "true");
  header.innerHTML =
    '<span class="collection-header-toggle">&#9660;</span> ' +
    '<strong>' + escapeHtml(collection.title) + '</strong>' +
    '<span class="collection-meta">' +
      itemCount + ' item' + (itemCount !== 1 ? 's' : '') +
      ' &middot; ' + totalCases + ' case' + (totalCases !== 1 ? 's' : '') +
      ' &middot; ' + formatBytes(totalSize) +
    '</span>';

  const colPluginsBtn = document.createElement("button");
  colPluginsBtn.className = "small-btn header-plugins-btn";
  colPluginsBtn.textContent = "Plugins";
  colPluginsBtn.title = "Configure plugin params for this collection";
  colPluginsBtn.addEventListener("click", (function (col) {
    return function (e) {
      e.stopPropagation();
      invoke("list_global_plugins").then(function (manifest) {
        const scripts = (manifest && manifest.scripts) || [];
        if (scripts.length === 0) {
          statusMsg.textContent = "No global plugins installed. Open the Plugins panel to add one.";
          ctx.pluginsPanel.classList.remove("hidden");
          ctx.pluginsToggle.classList.add("open");
          ctx.loadGlobalPluginsPanel();
          ctx.pluginsToggle.scrollIntoView({ behavior: "smooth" });
          return;
        }
        ctx.showScopedPluginModal("collection", col.id, 'Collection "' + col.title + '"');
      }).catch(function(e) { console.error("[COLLECTIONS] list_global_plugins error:", e); });
    };
  })(collection));
  header.appendChild(colPluginsBtn);

  const itemsContainer = document.createElement("div");
  itemsContainer.className = "collection-items";

  header.addEventListener("click", function () {
    const isOpen = !itemsContainer.classList.contains("hidden");
    if (isOpen) {
      itemsContainer.classList.add("hidden");
      header.querySelector(".collection-header-toggle").innerHTML = "&#9654;";
      header.setAttribute("aria-expanded", "false");
    } else {
      itemsContainer.classList.remove("hidden");
      header.querySelector(".collection-header-toggle").innerHTML = "&#9660;";
      header.setAttribute("aria-expanded", "true");
    }
  });
  header.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); header.click(); }
  });

  // Render the items in their stored order.
  let renderedItems = 0;
  for (let j = 0; j < items.length; j++) {
    const item = items[j];
    if (item.type === "sequence" && sequenceGroups[item.title]) {
      const sg = sequenceGroups[item.title];
      const beforeCount = itemsContainer.children.length;
      appendSequenceGroupInto(ctx, itemsContainer, item.title, sg.list, sg.cases, searchQuery);
      if (itemsContainer.children.length > beforeCount) renderedItems++;
    } else if (item.type === "case" && allCases[item.case_id]) {
      // Skip cases that don't match the active search.
      if (searchQuery) {
        const caseData = allCases[item.case_id];
        const cTitle = (caseData.title || "").toLowerCase();
        const cAuthor = (caseData.author || "").toLowerCase();
        const cId = String(caseData.case_id);
        if (cTitle.indexOf(searchQuery) === -1 && cAuthor.indexOf(searchQuery) === -1 && cId.indexOf(searchQuery) === -1) {
          continue;
        }
      }
      appendCaseCardInto(ctx, itemsContainer, allCases[item.case_id]);
      renderedItems++;
    }
  }

  // Drop the whole collection when a search leaves nothing to show.
  if (searchQuery && renderedItems === 0) {
    return;
  }

  // Footer buttons
  const footer = document.createElement("div");
  footer.className = "collection-actions";

  // Play from Part 1 starts the first playable case in item order.
  const firstPlayable = findFirstPlayableInCollection(ctx, items, allCases, sequenceGroups);
  if (firstPlayable) {
    const playFirstBtn = document.createElement("button");
    playFirstBtn.className = "play-btn";
    playFirstBtn.innerHTML = "&#9654; Play from Part 1";
    playFirstBtn.addEventListener("click", (function (c) {
      return function () { ctx.playCase(c.case_id, c.title); };
    })(firstPlayable));
    footer.appendChild(playFirstBtn);
  }

  // Continue looks for the latest save across every case in the collection.
  const allCollectionCaseIds = getCollectionCaseIds(ctx, items, allCases, sequenceGroups);
  if (allCollectionCaseIds.length > 0) {
    const continueBtn = document.createElement("button");
    continueBtn.className = "play-btn continue-btn";
    continueBtn.innerHTML = "&#9654; Continue";
    continueBtn.title = "Resume from your most recent save across all cases in this collection";
    continueBtn.addEventListener("click", (function (caseIds, casesMap) {
      return function () {
        statusMsg.textContent = "Checking saves...";
        // Wrap caseIds in a sequence list so findLastSequenceSave can read them.
        const fakeList = caseIds.map(function (id) { return { id: id }; });
        ctx.findLastSequenceSave(fakeList).then(function (lastSave) {
          if (!lastSave) {
            statusMsg.textContent = "No saves found in this collection.";
            return;
          }
          const matchTitle = casesMap[lastSave.partId] ? casesMap[lastSave.partId].title : ("Case " + lastSave.partId);
          statusMsg.textContent = 'Resuming from save in "' + matchTitle + '"...';
          invoke("open_game", { caseId: lastSave.partId })
            .then(function (url) {
              const sep = url.indexOf("?") === -1 ? "?" : "&";
              const fullUrl = url + sep + "save_data=" + encodeURIComponent(lastSave.saveDataBase64);
              ctx.showPlayer(matchTitle, fullUrl, undefined, lastSave.partId);
            })
            .catch(function (e) { statusMsg.textContent = "Error: " + e; });
        }).catch(function(e) { statusMsg.textContent = "Error: " + e; });
      };
    })(allCollectionCaseIds, allCases));
    footer.appendChild(continueBtn);
  }

  // Edit collection button
  const editBtn = document.createElement("button");
  editBtn.className = "edit-collection-btn";
  editBtn.textContent = "Edit";
  editBtn.addEventListener("click", (function (col) {
    return function () { ctx.showEditCollectionModal(col); };
  })(collection));
  footer.appendChild(editBtn);

  if (allCollectionCaseIds.length > 0) {
    const inspectColBtn = document.createElement("button");
    inspectColBtn.className = "inspect-btn small-btn";
    inspectColBtn.textContent = "Inspect";
    inspectColBtn.title = "Browse assets for this collection";
    inspectColBtn.setAttribute("aria-label", "Inspect " + collection.title);
    inspectColBtn.addEventListener("click", (function (col, caseIds) {
      return function () {
        const collectionCases = caseIds.map(function (id) { return allCases[id]; }).filter(Boolean);
        ctx.showInspectModal({ kind: 'collection', title: col.title, cases: collectionCases });
      };
    })(collection, allCollectionCaseIds));
    footer.appendChild(inspectColBtn);
  }

  // Export collection button
  const exportColBtn = document.createElement("button");
  exportColBtn.className = "export-btn";
  exportColBtn.textContent = "Export Collection";
  exportColBtn.addEventListener("click", (function (col, caseIds) {
    return function () { exportCollection(ctx, col, caseIds); };
  })(collection, allCollectionCaseIds));
  footer.appendChild(exportColBtn);

  // Delete collection button
  const delBtn = document.createElement("button");
  delBtn.className = "delete-btn";
  delBtn.textContent = "Delete Collection";
  delBtn.addEventListener("click", (function (col) {
    return function () {
      showConfirmModal(
        'Delete collection "' + col.title + '"?\nCases will not be deleted.',
        "Delete",
        function () {
          invoke("delete_collection", { id: col.id })
            .then(function () { ctx.loadLibrary(); })
            .catch(function (e) { statusMsg.textContent = "Error: " + e; });
        }
      );
    };
  })(collection));

  footer.appendChild(delBtn);

  group.appendChild(header);
  group.appendChild(itemsContainer);
  group.appendChild(footer);
  caseList.appendChild(group);
}

/**
 * Build the shared part of a sequence group: header, parts, and the common footer buttons.
 * It returns handles so callers can add extra buttons before appending the group to the DOM.
 */
export function buildSequenceGroupCore(ctx, sequenceTitle, sequenceList, downloadedCases, searchQuery) {
  const invoke = ctx.invoke;
  const statusMsg = ctx.statusMsg;

  const totalParts = sequenceList.length;
  const downloadedCount = downloadedCases.length;
  let totalSize = 0;
  const downloadedIds = [];
  for (let i = 0; i < downloadedCases.length; i++) {
    totalSize += downloadedCases[i].assets.total_size_bytes;
    downloadedIds.push(downloadedCases[i].case_id);
  }
  const missingIds = [];
  for (let j = 0; j < sequenceList.length; j++) {
    if (downloadedIds.indexOf(sequenceList[j].id) === -1) {
      missingIds.push(sequenceList[j].id);
    }
  }

  const groupEl = document.createElement("div");
  groupEl.className = "sequence-group";

  const header = document.createElement("div");
  header.className = "sequence-header";
  header.setAttribute("tabindex", "0");
  header.setAttribute("role", "button");
  header.setAttribute("aria-expanded", "true");
  header.innerHTML =
    '<span class="sequence-header-toggle">&#9660;</span> ' +
    '<strong>' + escapeHtml(sequenceTitle) + '</strong>' +
    '<span class="sequence-meta">' +
      downloadedCount + '/' + totalParts + ' parts' +
      ' &middot; ' + formatBytes(totalSize) +
    '</span>';

  const seqInPluginsBtn = document.createElement("button");
  seqInPluginsBtn.className = "small-btn header-plugins-btn";
  seqInPluginsBtn.textContent = "Plugins";
  seqInPluginsBtn.title = "Configure plugin params for this sequence";
  seqInPluginsBtn.addEventListener("click", (function (title) {
    return function (e) {
      e.stopPropagation();
      invoke("list_global_plugins").then(function (manifest) {
        const scripts = (manifest && manifest.scripts) || [];
        if (scripts.length === 0) {
          statusMsg.textContent = "No global plugins installed. Open the Plugins panel to add one.";
          ctx.pluginsPanel.classList.remove("hidden");
          ctx.pluginsToggle.classList.add("open");
          ctx.loadGlobalPluginsPanel();
          ctx.pluginsToggle.scrollIntoView({ behavior: "smooth" });
          return;
        }
        ctx.showScopedPluginModal("sequence", title, 'Sequence "' + title + '"');
      }).catch(function(e) { console.error("[PLUGINS] list_global_plugins error:", e); });
    };
  })(sequenceTitle));
  header.appendChild(seqInPluginsBtn);

  const partsContainer = document.createElement("div");
  partsContainer.className = "sequence-parts";

  header.addEventListener("click", function () {
    const isOpen = !partsContainer.classList.contains("hidden");
    if (isOpen) {
      partsContainer.classList.add("hidden");
      header.querySelector(".sequence-header-toggle").innerHTML = "&#9654;";
      header.setAttribute("aria-expanded", "false");
    } else {
      partsContainer.classList.remove("hidden");
      header.querySelector(".sequence-header-toggle").innerHTML = "&#9660;";
      header.setAttribute("aria-expanded", "true");
    }
  });
  header.addEventListener("keydown", function (e) {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); header.click(); }
  });

  let renderedParts = 0;
  for (let k = 0; k < sequenceList.length; k++) {
    const partInfo = sequenceList[k];

    // Skip any part that doesn't match the active search.
    if (searchQuery) {
      const partTitle = (partInfo.title || "").toLowerCase();
      const partId = String(partInfo.id);
      if (partTitle.indexOf(searchQuery) === -1 && partId.indexOf(searchQuery) === -1) {
        continue;
      }
    }

    let downloaded = null;
    for (let d = 0; d < downloadedCases.length; d++) {
      if (downloadedCases[d].case_id === partInfo.id) {
        downloaded = downloadedCases[d];
        break;
      }
    }
    ctx.appendSequencePart(partsContainer, partInfo, k + 1, downloaded);
    renderedParts++;
  }

  // Omit the group when a search leaves no parts to show.
  if (searchQuery && renderedParts === 0) {
    return;
  }

  // Footer buttons for a sequence
  const seqFooter = document.createElement("div");
  seqFooter.className = "sequence-actions";

  if (downloadedCases.length > 0) {
    let firstCase = null;
    for (let f = 0; f < sequenceList.length; f++) {
      for (let fc = 0; fc < downloadedCases.length; fc++) {
        if (downloadedCases[fc].case_id === sequenceList[f].id) {
          firstCase = downloadedCases[fc];
          break;
        }
      }
      if (firstCase) break;
    }
    if (firstCase) {
      const playBtn = document.createElement("button");
      playBtn.className = "play-btn";
      playBtn.innerHTML = "&#9654; Play from Part 1";
      playBtn.addEventListener("click", (function (c) {
        return function () { ctx.playCase(c.case_id, c.title); };
      })(firstCase));
      seqFooter.appendChild(playBtn);
    }
  }

  // Continue button that resumes from the last save
  if (downloadedCases.length > 0) {
    const continueBtn = document.createElement("button");
    continueBtn.className = "play-btn continue-btn";
    continueBtn.innerHTML = "&#9654; Continue";
    continueBtn.title = "Resume from your most recent save across all parts";
    continueBtn.addEventListener("click", (function (seqList, dlCases) {
      return function () {
        statusMsg.textContent = "Checking saves...";
        ctx.findLastSequenceSave(seqList).then(function (lastSave) {
          if (!lastSave) {
            statusMsg.textContent = "No saves found for this sequence. Use 'Play from Part 1' to start.";
            return;
          }
          // Find the downloaded case title, falling back to the part number.
          let matchTitle = "Part " + lastSave.partId;
          for (let mc = 0; mc < dlCases.length; mc++) {
            if (dlCases[mc].case_id === lastSave.partId) {
              matchTitle = dlCases[mc].title;
              break;
            }
          }
          statusMsg.textContent = "Resuming from save in \"" + matchTitle + "\"...";
          invoke("open_game", { caseId: lastSave.partId })
            .then(function (url) {
              // Add the save_data query parameter to the URL.
              const sep = url.indexOf("?") === -1 ? "?" : "&";
              const fullUrl = url + sep + "save_data=" + encodeURIComponent(lastSave.saveDataBase64);
              ctx.showPlayer(matchTitle, fullUrl, undefined, lastSave.partId);
            })
            .catch(function (e) {
              statusMsg.textContent = "Error: " + e;
            });
        }).catch(function(e) { statusMsg.textContent = "Error: " + e; });
      };
    })(sequenceList, downloadedCases));
    seqFooter.appendChild(continueBtn);
  }

  if (missingIds.length > 0) {
    const dlBtn = document.createElement("button");
    dlBtn.className = "update-btn";
    dlBtn.textContent = "Download " + missingIds.length + " remaining";
    dlBtn.addEventListener("click", (function (ids, title) {
      return function () {
        if (ctx.downloadInProgress()) {
          statusMsg.textContent = "A download is already in progress.";
          return;
        }
        ctx.startSequenceDownload(ids, title);
      };
    })(missingIds, sequenceTitle));
    seqFooter.appendChild(dlBtn);
  }

  if (downloadedCases.length > 0) {
    const inspectSeqBtn = document.createElement("button");
    inspectSeqBtn.className = "inspect-btn small-btn";
    inspectSeqBtn.textContent = "Inspect";
    inspectSeqBtn.title = "Browse assets for this sequence";
    inspectSeqBtn.setAttribute("aria-label", "Inspect " + sequenceTitle);
    inspectSeqBtn.addEventListener("click", (function (title, cases) {
      return function () {
        ctx.showInspectModal({ kind: 'sequence', title: title, cases: cases });
      };
    })(sequenceTitle, downloadedCases));
    seqFooter.appendChild(inspectSeqBtn);
  }

  groupEl.appendChild(header);
  groupEl.appendChild(partsContainer);

  return {
    group: groupEl,
    footer: seqFooter,
    downloadedIds: downloadedIds,
    missingIds: missingIds,
    renderedParts: renderedParts
  };
}

/**
 * Append a sequence group to a container, for use inside collections.
 */
export function appendSequenceGroupInto(ctx, container, sequenceTitle, sequenceList, downloadedCases, searchQuery) {
  const core = buildSequenceGroupCore(ctx, sequenceTitle, sequenceList, downloadedCases, searchQuery);
  if (searchQuery && core.renderedParts === 0) return;
  core.group.appendChild(core.footer);
  container.appendChild(core.group);
}

/**
 * Render a case card inside a container, as used within collection items.
 */
export function appendCaseCardInto(ctx, container, c) {
  const invoke = ctx.invoke;
  const statusMsg = ctx.statusMsg;

  const card = document.createElement("div");
  card.className = "case-card";
  card.dataset.caseId = c.case_id;

  const sizeStr = formatBytes(c.assets.total_size_bytes);
  const assetCount = c.assets.total_downloaded;
  const dateStr = c.download_date ? formatDate(c.download_date) : "";
  const failedCount = c.failed_assets ? c.failed_assets.length : 0;

  card.innerHTML =
    '<div class="case-info">' +
      "<strong>" + escapeHtml(c.title) + "</strong>" +
      '<p class="case-meta">' +
        "by " + escapeHtml(c.author) +
        " &middot; " + escapeHtml(c.language.toUpperCase()) +
        " &middot; " + assetCount + " assets (" + sizeStr + ")" +
        (failedCount > 0 ? ' &middot; <span class="case-failed" style="cursor:pointer;text-decoration:underline" title="Click for details">' + failedCount + " failed</span>" : "") +
        (dateStr ? ' &middot; <span class="case-date">' + dateStr + "</span>" : "") +
        (c.has_plugins ? ' &middot; <span class="case-plugins">Plugins</span>' : "") +
      "</p>" +
    "</div>" +
    '<div class="case-actions">' +
      '<button class="play-btn">&#9654; Play</button>' +
      '<button class="case-continue-btn play-btn" title="Resume from last save">&#9654; Continue</button>' +
      '<button class="update-btn">Update</button>' +
      (failedCount > 0 ? '<button class="retry-btn" title="Retry only previously failed assets">Retry (' + failedCount + ')</button>' : "") +
      '<button class="link-btn" title="Copy AAO link">Link</button>' +
      '<button class="export-btn">Export</button>' +
      '<button class="save-btn" title="Saves &amp; plugins">Saves</button>' +
      '<button class="plugin-btn" title="Manage plugins">Plugins</button>' +
      '<button class="delete-btn">Delete</button>' +
    "</div>";

  // Give each button an ARIA label so screen readers can tell cards apart.
  const ariaButtons = card.querySelectorAll(".case-actions button");
  for (let ab = 0; ab < ariaButtons.length; ab++) {
    const btnText = ariaButtons[ab].textContent.replace(/[^a-zA-Z ]/g, "").trim();
    ariaButtons[ab].setAttribute("aria-label", btnText + " " + c.title);
  }

  // Add the Inspect button after the ARIA loop so it doesn't disturb the existing buttons
  const actionsDiv = card.querySelector(".case-actions");
  const deleteBtnEl = card.querySelector(".delete-btn");
  const inspectBtn = document.createElement("button");
  inspectBtn.className = "inspect-btn small-btn";
  inspectBtn.textContent = "Inspect";
  inspectBtn.title = "Browse case assets";
  inspectBtn.setAttribute("aria-label", "Inspect " + c.title);
  inspectBtn.addEventListener("click", function () {
    ctx.showInspectModal({ kind: 'case', title: c.title, cases: [c] });
  });
  actionsDiv.insertBefore(inspectBtn, deleteBtnEl);

  card.querySelector(".play-btn").addEventListener("click", function () {
    ctx.playCase(c.case_id, c.title);
  });
  (function (caseId, caseTitle) {
    card.querySelector(".case-continue-btn").addEventListener("click", function () {
      statusMsg.textContent = "Checking saves...";
      ctx.findLastSequenceSave([{ id: caseId }]).then(function (lastSave) {
        if (!lastSave) {
          statusMsg.textContent = "No saves found for this case.";
          return;
        }
        statusMsg.textContent = 'Resuming "' + caseTitle + '"...';
        invoke("open_game", { caseId: caseId })
          .then(function (url) {
            const sep = url.indexOf("?") === -1 ? "?" : "&";
            const fullUrl = url + sep + "save_data=" + encodeURIComponent(lastSave.saveDataBase64);
            ctx.showPlayer(caseTitle, fullUrl, undefined, caseId);
          })
          .catch(function (e) { statusMsg.textContent = "Error: " + e; });
      }).catch(function(e) { statusMsg.textContent = "Error: " + e; });
    });
  })(c.case_id, c.title);
  card.querySelector(".update-btn").addEventListener("click", function () {
    ctx.updateCase(c.case_id);
  });
  const retryBtn = card.querySelector(".retry-btn");
  if (retryBtn) {
    retryBtn.addEventListener("click", function () {
      ctx.retryCase(c.case_id, c.failed_assets);
    });
  }
  const failedSpan = card.querySelector(".case-failed");
  if (failedSpan && c.failed_assets) {
    failedSpan.addEventListener("click", (function (fa) {
      return function (e) { e.stopPropagation(); showFailedAssetsModal(fa); };
    })(c.failed_assets));
  }
  card.querySelector(".link-btn").addEventListener("click", function () {
    ctx.copyTrialLink(c.case_id);
  });
  card.querySelector(".export-btn").addEventListener("click", function () {
    ctx.exportCase(c.case_id, c.title);
  });
  card.querySelector(".save-btn").addEventListener("click", function () {
    ctx.showSavesPluginsModal([c.case_id], c.title);
  });
  card.querySelector(".plugin-btn").addEventListener("click", function () {
    ctx.showPluginManagerModal(c.case_id, c.title);
  });
  card.querySelector(".delete-btn").addEventListener("click", function () {
    ctx.deleteCase(c.case_id, c.title);
  });

  container.appendChild(card);
}

export function findFirstPlayableInCollection(ctx, items, allCases, sequenceGroups) {
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type === "sequence" && sequenceGroups[item.title]) {
      const sg = sequenceGroups[item.title];
      for (let f = 0; f < sg.list.length; f++) {
        for (let fc = 0; fc < sg.cases.length; fc++) {
          if (sg.cases[fc].case_id === sg.list[f].id) {
            return sg.cases[fc];
          }
        }
      }
    } else if (item.type === "case" && allCases[item.case_id]) {
      return allCases[item.case_id];
    }
  }
  return null;
}

export function getCollectionCaseIds(ctx, items, allCases, sequenceGroups) {
  const ids = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    if (item.type === "sequence" && sequenceGroups[item.title]) {
      const sg = sequenceGroups[item.title];
      for (let c = 0; c < sg.cases.length; c++) {
        ids.push(sg.cases[c].case_id);
      }
    } else if (item.type === "case" && allCases[item.case_id]) {
      ids.push(item.case_id);
    }
  }
  return ids;
}

export function exportCollection(ctx, collection, caseIds) {
  const invoke = ctx.invoke;
  const statusMsg = ctx.statusMsg;

  const safeName = collection.title.replace(/[^a-zA-Z0-9 _-]/g, "").trim();
  const defaultName = safeName + ".aaocase";
  statusMsg.textContent = "Choosing export location...";
  invoke("pick_export_file", { defaultName: defaultName })
    .then(function (destPath) {
      if (!destPath) {
        statusMsg.textContent = "";
        return;
      }
      // Shared prompts, defined in saves.js
      ctx.promptExportOptions(caseIds, function (saves, includePlugins) {
        ctx.withExportProgress("Exporting collection...", function (onEvent) {
          return invoke("export_collection", {
            collectionId: collection.id,
            destPath: destPath,
            saves: saves,
            includePlugins: includePlugins,
            onEvent: onEvent
          });
        }).then(function (size) {
          let msg = 'Exported collection "' + collection.title + '" (' + formatBytes(size) + ")";
          if (saves) msg += " with saves";
          statusMsg.textContent = msg;
        }).catch(function (e) {
          console.error("[MAIN] export collection error:", e);
          statusMsg.textContent = "Export error: " + e;
          ctx.progressContainer.classList.add("hidden");
        });
      });
    })
    .catch(function (e) {
      console.error("[MAIN] export collection error:", e);
      statusMsg.textContent = "Export error: " + e;
      ctx.progressContainer.classList.add("hidden");
    });
}
