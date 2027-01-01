/**
 * Library location: the read-only notice, the offer to bring a library from another
 * folder, and importing one the user picks.
 */
import { createModal, escapeHtml } from "./helpers.js";
import { offerChoices, describeOffer, fallbackNotice } from "./libraryLocationModel.js";

/**
 * @param {{invoke: function, Channel: new(): {onmessage: function}, statusMsg: HTMLElement,
 *          isBusy: function(): boolean}} deps
 */
export function initLibraryLocation({ invoke, Channel, statusMsg, isBusy }) {
  const fallbackEl = document.getElementById("library-fallback");
  const offerEl = document.getElementById("library-offer");
  const importBtn = document.getElementById("import-library-btn");

  function progressOverlay() {
    // Not createModal: an import must not be dismissable halfway.
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML =
      '<div class="modal-dialog" role="dialog" aria-modal="true" aria-label="Importing library">' +
      '<div class="modal-message">Importing your library...</div>' +
      '<div class="export-progress-bar-outer"><div class="export-progress-bar-inner"></div></div>' +
      '<div class="export-progress-text" role="status">Preparing...</div></div>';
    document.body.appendChild(overlay);
    return {
      update: function (completed, total) {
        overlay.querySelector(".export-progress-bar-inner").style.width = (100 * completed) / total + "%";
        overlay.querySelector(".export-progress-text").textContent = completed + " / " + total + " files";
      },
      close: function () { overlay.remove(); }
    };
  }

  function runImport(source, moveFiles, fromOffer) {
    if (isBusy()) {
      statusMsg.textContent = "Wait for the current download to finish, then import.";
      return;
    }
    const progress = progressOverlay();
    const onEvent = new Channel();
    onEvent.onmessage = function (msg) { progress.update(msg.completed, msg.total); };
    invoke("import_library", { source: source, moveFiles: moveFiles, fromOffer: fromOffer, onEvent: onEvent })
      // Reload so settings, saves and the library are read again from the merged folder.
      .then(function () { window.location.reload(); })
      .catch(function (e) {
        progress.close();
        createModal("Import failed: " + escapeHtml(String(e)), { buttons: [{ text: "OK" }] });
      });
  }

  function showOffer(offer) {
    offerEl.textContent = "";
    const text = document.createElement("p");
    text.textContent = describeOffer(offer);
    offerEl.appendChild(text);
    offerChoices(offer).forEach(function (choice) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "small-btn";
      button.textContent = choice.label;
      button.addEventListener("click", function () {
        if (choice.id === "dismiss") {
          invoke("dismiss_library_offer")
            .then(function () { offerEl.classList.add("hidden"); })
            .catch(function (e) { statusMsg.textContent = String(e); });
          return;
        }
        runImport(offer.path, choice.id === "move", offer.from_offer);
      });
      offerEl.appendChild(button);
    });
    offerEl.classList.remove("hidden");
  }

  importBtn.addEventListener("click", function () {
    invoke("pick_library_folder").then(function (folder) {
      if (!folder) return;
      createModal(
        "Add the library in " + escapeHtml(folder) + " to this one? Nothing you already have is replaced.",
        {
          buttons: [
            { text: "Copy", className: "modal-btn modal-btn-primary", onClick: function () { runImport(folder, false, false); } },
            { text: "Move", onClick: function () { runImport(folder, true, false); } },
            { text: "Cancel", className: "modal-btn modal-btn-secondary" }
          ]
        }
      );
    }).catch(function (e) { statusMsg.textContent = String(e); });
  });

  invoke("get_library_status").then(function (status) {
    if (!status.supported) return;
    importBtn.classList.remove("hidden");
    const notice = fallbackNotice(status);
    if (notice) {
      fallbackEl.textContent = notice;
      fallbackEl.classList.remove("hidden");
    }
    if (status.offer) showOffer(status.offer);
  }).catch(function (e) {
    console.warn("[LIBRARY] Could not read the library location:", e);
  });
}
