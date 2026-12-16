import { escapeHtml, createModal } from '../helpers.js';

/**
 * Plugin Params Modal: editable key-value params for a plugin at any cascade level.
 * level: "default" | "by_collection" | "by_sequence" | "by_case"
 * key: collection_id, sequence_title, or case_id (string), empty for default.
 */
export function showPluginParamsModal(ctx, pluginFilename, levelLabel, level, key) {
  const invoke = ctx.invoke;
  const statusMsg = ctx.statusMsg;

  const m = createModal("<strong>Plugin Params &mdash; " + escapeHtml(pluginFilename) + "</strong><br>" +
    "<small>Level: " + escapeHtml(levelLabel) + "</small>");

  const content = document.createElement("div");
  content.className = "scroll-panel";
  content.style.maxHeight = "300px";

  const loadingMsg = document.createElement("div");
  loadingMsg.textContent = "Loading...";
  loadingMsg.className = "muted";
  content.appendChild(loadingMsg);

  let paramsData = {};
  let descriptorsCache = null; // populated after loading

  function renderParams(params) {
    content.innerHTML = "";
    // Add descriptor keys to the display so known params appear even when they aren't overridden.
    const allKeys = Object.keys(params);
    if (descriptorsCache && typeof descriptorsCache === "object") {
      const descKeys = Object.keys(descriptorsCache);
      for (let dk = 0; dk < descKeys.length; dk++) {
        if (allKeys.indexOf(descKeys[dk]) === -1) {
          allKeys.push(descKeys[dk]);
        }
      }
    }
    if (allKeys.length === 0) {
      const emptyMsg = document.createElement("div");
      emptyMsg.className = "muted";
      emptyMsg.textContent = "No params set at this level. Add new params below.";
      content.appendChild(emptyMsg);
    }
    for (let i = 0; i < allKeys.length; i++) {
      (function(paramKey) {
        const row = document.createElement("div");
        row.className = "flex-row";
        row.style.cssText = "gap:6px; margin:4px 0;";

        const desc = descriptorsCache && descriptorsCache[paramKey] ? descriptorsCache[paramKey] : null;
        let val = params[paramKey];
        // Fall back to the descriptor default when no value is set.
        if (val === undefined && desc && desc["default"] !== undefined) {
          val = desc["default"];
        }

        const keyLabel = document.createElement("span");
        keyLabel.style.cssText = "min-width:100px; font-size:13px; color:#ccc;";
        keyLabel.textContent = (desc && desc.label) ? desc.label : paramKey;
        keyLabel.title = paramKey;

        let input;
        const paramType = desc ? desc.type : null;

        if (paramType === "number" || (paramType === null && typeof val === "number")) {
          // Number field with an optional slider range.
          if (desc && (desc.min !== undefined || desc.max !== undefined)) {
            input = document.createElement("input");
            input.type = "range";
            input.min = String(desc.min !== undefined ? desc.min : 0);
            input.max = String(desc.max !== undefined ? desc.max : 100);
            input.step = String(desc.step !== undefined ? desc.step : 1);
            input.value = String(val !== undefined ? val : 0);
            const valSpan = document.createElement("span");
            valSpan.style.cssText = "min-width:30px; font-size:12px; color:#aaa;";
            valSpan.textContent = " " + input.value;
            input.addEventListener("input", function() {
              valSpan.textContent = " " + input.value;
              paramsData[paramKey] = parseFloat(input.value);
            });
            row.appendChild(keyLabel);
            row.appendChild(input);
            row.appendChild(valSpan);
          } else {
            input = document.createElement("input");
            input.type = "number";
            input.value = String(val !== undefined ? val : 0);
            input.step = "any";
            input.className = "dark-input";
            input.style.width = "80px";
            input.addEventListener("input", function() { paramsData[paramKey] = parseFloat(input.value) || 0; });
            row.appendChild(keyLabel);
            row.appendChild(input);
          }
        } else if (paramType === "checkbox" || (paramType === null && typeof val === "boolean")) {
          input = document.createElement("input");
          input.type = "checkbox";
          input.checked = !!val;
          input.addEventListener("change", function() { paramsData[paramKey] = input.checked; });
          row.appendChild(keyLabel);
          row.appendChild(input);
        } else if (paramType === "select" && desc && desc.options) {
          input = document.createElement("select");
          input.className = "dark-input";
          const opts = desc.options || [];
          for (let oi = 0; oi < opts.length; oi++) {
            const opt = document.createElement("option");
            if (typeof opts[oi] === "object") {
              opt.value = opts[oi].value;
              opt.textContent = opts[oi].label;
            } else {
              opt.value = String(opts[oi]);
              opt.textContent = String(opts[oi]);
            }
            input.appendChild(opt);
          }
          input.value = String(val !== undefined ? val : "");
          input.addEventListener("change", function() { paramsData[paramKey] = input.value; });
          row.appendChild(keyLabel);
          row.appendChild(input);
        } else {
          // Plain text field as the fallback.
          input = document.createElement("input");
          input.type = "text";
          input.value = String(val !== undefined ? val : "");
          input.className = "dark-input";
          input.style.width = "120px";
          input.addEventListener("input", function() { paramsData[paramKey] = input.value; });
          row.appendChild(keyLabel);
          row.appendChild(input);
        }

        // Show the delete button only for params overridden at this level.
        if (params[paramKey] !== undefined) {
          const delBtn = document.createElement("button");
          delBtn.textContent = "x";
          delBtn.className = "small-btn danger-btn";
          delBtn.className += " btn-small";
          delBtn.addEventListener("click", function() {
            delete paramsData[paramKey];
            renderParams(paramsData);
          });
          row.appendChild(delBtn);
        }
        content.appendChild(row);
      })(allKeys[i]);
    }
  }

  // Controls for adding a new param.
  const addRow = document.createElement("div");
  addRow.className = "flex-row";
  addRow.style.cssText = "gap:6px; margin-top:8px;";
  const addKeyInput = document.createElement("input");
  addKeyInput.type = "text";
  addKeyInput.placeholder = "param name";
  addKeyInput.className = "dark-input";
  addKeyInput.style.width = "100px";
  const addValInput = document.createElement("input");
  addValInput.type = "text";
  addValInput.placeholder = "value";
  addValInput.className = "dark-input";
  addValInput.style.width = "80px";
  const addBtn = document.createElement("button");
  addBtn.className = "small-btn";
  addBtn.textContent = "+ Add";
  addBtn.addEventListener("click", function() {
    const k = addKeyInput.value.trim();
    if (!k) return;
    const v = addValInput.value.trim();
    // Infer the value's type.
    if (v === "true") paramsData[k] = true;
    else if (v === "false") paramsData[k] = false;
    else if (v !== "" && !isNaN(Number(v))) paramsData[k] = Number(v);
    else paramsData[k] = v;
    addKeyInput.value = "";
    addValInput.value = "";
    renderParams(paramsData);
  });
  addRow.appendChild(addKeyInput);
  addRow.appendChild(addValInput);
  addRow.appendChild(addBtn);

  const btns = document.createElement("div");
  btns.className = "modal-buttons";

  const saveBtn = document.createElement("button");
  saveBtn.className = "modal-btn modal-btn-primary";
  saveBtn.textContent = "Save";
  saveBtn.addEventListener("click", function() {
    invoke("set_global_plugin_params", {
      filename: pluginFilename,
      level: level,
      key: key,
      params: paramsData
    }).then(function() {
      m.close();
      statusMsg.textContent = "Plugin params saved for " + levelLabel + ".";
    }).catch(function(e) {
      statusMsg.textContent = "Error saving params: " + e;
    });
  });

  const cancelBtn = document.createElement("button");
  cancelBtn.className = "modal-btn modal-btn-cancel";
  cancelBtn.textContent = "Cancel";
  cancelBtn.addEventListener("click", m.close);

  btns.appendChild(saveBtn);
  btns.appendChild(cancelBtn);

  m.content.appendChild(content);
  m.content.appendChild(addRow);
  m.modal.appendChild(btns);

  // Load descriptors and the current params for this level.
  Promise.all([
    invoke("get_plugin_descriptors", { filename: pluginFilename }).catch(function() { return null; }),
    invoke("get_plugin_params", { filename: pluginFilename })
  ]).then(function(results) {
    descriptorsCache = results[0]; // null when no descriptors exist
    const allParams = results[1];
    if (level === "default") {
      paramsData = (allParams && allParams["default"]) ? JSON.parse(JSON.stringify(allParams["default"])) : {};
    } else if (allParams && allParams[level] && allParams[level][key]) {
      paramsData = JSON.parse(JSON.stringify(allParams[level][key]));
    } else {
      paramsData = {};
    }
    renderParams(paramsData);
  }).catch(function(e) {
    content.innerHTML = "";
    const errMsg = document.createElement("div");
    errMsg.textContent = "Error loading params: " + e;
    errMsg.style.color = "#ff6b6b";
    content.appendChild(errMsg);
  });
}
