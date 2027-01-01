import { buildInspectData, inspectImageClickAction } from './inspectModel.js';
import { applySpoilerBlur, removeSpoilerBlur } from './helpers.js';
import { loopingGif } from './gifLoop.js';

let inspectRequestId = 0;
let inspectLightboxTrigger = null;
let inspectLightboxBound = false;
let inspectLightboxHistoryPushed = false;
// In-memory copies made so that play-once GIFs loop; freed with the list.
let loopingCopies = [];

// Runs once the thumbnail has loaded, so only the assets on screen are read.
async function loopThumbnail(el, url) {
  try {
    const bytes = new Uint8Array(await (await fetch(url)).arrayBuffer());
    const looping = loopingGif(bytes);
    if (!looping || !el.isConnected) return;
    const copy = URL.createObjectURL(new Blob([looping], { type: 'image/gif' }));
    loopingCopies.push(copy);
    el.src = copy;
  } catch (e) {
    console.warn('[INSPECT] Could not loop ' + url + ': ' + e.message);
  }
}

export function isInspectLightboxOpen() {
  const box = document.getElementById('inspect-lightbox');
  return !!(box && !box.classList.contains('hidden'));
}

function hideInspectLightbox(restoreFocus) {
  const box = document.getElementById('inspect-lightbox');
  if (!box || box.classList.contains('hidden')) return false;
  box.classList.add('hidden');
  const trigger = inspectLightboxTrigger;
  inspectLightboxTrigger = null;
  if (restoreFocus && trigger && document.contains(trigger) && typeof trigger.focus === 'function') {
    trigger.focus();
  }
  return true;
}

export function closeInspectLightbox() {
  const wasOpen = hideInspectLightbox(true);
  if (!wasOpen) return;
  if (inspectLightboxHistoryPushed) {
    inspectLightboxHistoryPushed = false;
    if (window.history && window.history.state && window.history.state.aaoInspectLightbox) {
      window.history.back();
    }
  }
}

function bindInspectLightbox() {
  if (inspectLightboxBound) return;
  inspectLightboxBound = true;
  const box = document.getElementById('inspect-lightbox');
  if (box) {
    box.addEventListener('click', closeInspectLightbox);
  }
  window.addEventListener('popstate', function () {
    if (!isInspectLightboxOpen()) return;
    inspectLightboxHistoryPushed = false;
    hideInspectLightbox(true);
  });
  document.addEventListener('keydown', function (e) {
    if (!isInspectLightboxOpen()) return;
    if (e.key === 'Escape') {
      e.preventDefault();
      closeInspectLightbox();
      return;
    }
    if (e.key === 'Tab') {
      e.preventDefault();
      if (box) box.focus();
    }
  });
}

function openInspectLightbox(trigger, img, caption) {
  const box = document.getElementById('inspect-lightbox');
  const image = document.getElementById('inspect-lightbox-image');
  const captionEl = document.getElementById('inspect-lightbox-caption');
  if (!box || !image) return;
  bindInspectLightbox();
  if (!isInspectLightboxOpen() && window.history && typeof window.history.pushState === 'function') {
    const currentState = window.history.state && typeof window.history.state === 'object' ? window.history.state : {};
    try {
      window.history.pushState(Object.assign({}, currentState, { aaoInspectLightbox: true }), "");
      inspectLightboxHistoryPushed = true;
    } catch (e) {
      inspectLightboxHistoryPushed = false;
    }
  }
  inspectLightboxTrigger = trigger;
  // The thumbnail already holds the looping copy when one was needed.
  image.src = trigger.src || img.url;
  image.alt = img.name;
  if (captionEl) captionEl.textContent = caption;
  box.classList.remove('hidden');
  box.focus();
}

function imageCaption(img, showCases) {
  return img.name + (showCases && img.caseTitles.length ? ' \u2014 ' + img.caseTitles.join(', ') : '');
}

export function switchInspectTab(name) {
  const tabs = ['images', 'audio', 'failed'];
  tabs.forEach(function (t) {
    const tabBtn = document.querySelector('.inspect-tab[data-tab="' + t + '"]');
    const panel = document.getElementById('inspect-' + t + '-panel');
    if (tabBtn) tabBtn.classList.toggle('active', t === name);
    if (panel) panel.classList.toggle('hidden', t !== name);
  });
}

function dedupeScopeCases(cases) {
  const seen = Object.create(null);
  const unique = [];
  const list = cases || [];
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (!c) continue;
    const id = Number(c.case_id);
    if (!Number.isFinite(id) || seen[id]) continue;
    seen[id] = true;
    unique.push(c);
  }
  return unique;
}

function setCount(id, value) {
  const el = document.getElementById(id);
  if (el) el.textContent = String(value);
}

function setEmptyMessage(container, text) {
  container.innerHTML = '';
  const p = document.createElement('p');
  p.className = 'muted';
  p.textContent = text;
  container.appendChild(p);
}

function renderInspectData(data, showCases) {
  setCount('inspect-image-count', data.images.length);
  setCount('inspect-audio-count', data.audio.length);
  setCount('inspect-failed-count', data.failed.length);

  const imgGrid = document.getElementById('inspect-image-grid');
  if (imgGrid) {
    imgGrid.innerHTML = '';
    loopingCopies.forEach(function (copy) { URL.revokeObjectURL(copy); });
    loopingCopies = [];
    if (data.images.length === 0) {
      setEmptyMessage(imgGrid, 'No images.');
    } else {
      data.images.forEach(function (img) {
        const el = document.createElement('img');
        const caption = imageCaption(img, showCases);
        el.className = 'inspect-image-item';
        el.addEventListener('load', function () { loopThumbnail(el, img.url); }, { once: true });
        el.src = img.url;
        el.alt = img.name;
        el.title = caption;
        el.loading = 'lazy';
        el.tabIndex = 0;
        el.setAttribute('role', 'button');
        el.setAttribute('aria-label', 'View ' + caption);
        applySpoilerBlur(el);
        el.addEventListener('click', function () {
          if (inspectImageClickAction(el.classList.contains('spoiler-blur')) === 'reveal') {
            removeSpoilerBlur(el);
            return;
          }
          openInspectLightbox(el, img, caption);
        });
        el.addEventListener('keydown', function (e) {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            el.click();
          }
        });
        imgGrid.appendChild(el);
      });
    }
  }

  const audioList = document.getElementById('inspect-audio-list');
  if (audioList) {
    audioList.innerHTML = '';
    if (data.audio.length === 0) {
      setEmptyMessage(audioList, 'No audio.');
    } else {
      data.audio.forEach(function (aud) {
        const row = document.createElement('div');
        row.className = 'inspect-audio-row';

        const info = document.createElement('div');
        info.className = 'inspect-audio-info';
        const label = document.createElement('span');
        label.className = 'inspect-audio-name';
        label.textContent = aud.name;
        label.title = showCases && aud.caseTitles.length ? 'Cases: ' + aud.caseTitles.join(', ') : aud.name;
        applySpoilerBlur(label);
        info.appendChild(label);

        if (showCases && aud.caseTitles.length) {
          const caseLabel = document.createElement('span');
          caseLabel.className = 'inspect-audio-cases';
          caseLabel.textContent = aud.caseTitles.join(', ');
          info.appendChild(caseLabel);
        }

        const player = document.createElement('audio');
        player.controls = true;
        player.src = aud.url;
        row.appendChild(info);
        row.appendChild(player);
        audioList.appendChild(row);
      });
    }
  }

  const failedList = document.getElementById('inspect-failed-list');
  if (failedList) {
    failedList.innerHTML = '';
    if (data.failed.length === 0) {
      setEmptyMessage(failedList, 'No failed assets.');
    } else {
      data.failed.forEach(function (f) {
        const row = document.createElement('div');
        row.className = 'inspect-failed-row';
        if (showCases) {
          const caseDiv = document.createElement('div');
          caseDiv.className = 'inspect-failed-case';
          caseDiv.textContent = f.caseTitle;
          row.appendChild(caseDiv);
        }
        const urlDiv = document.createElement('div');
        urlDiv.className = 'inspect-failed-url';
        urlDiv.textContent = f.url;
        const errDiv = document.createElement('div');
        errDiv.className = 'inspect-failed-error';
        errDiv.textContent = f.error;
        row.appendChild(urlDiv);
        row.appendChild(errDiv);
        failedList.appendChild(row);
      });
    }
  }
}

export async function showInspectScopeModal(ctx, scope) {
  closeInspectLightbox();
  const requestId = ++inspectRequestId;
  const cases = dedupeScopeCases(scope && scope.cases);
  const title = (scope && scope.title) || (cases[0] && cases[0].title) || 'Assets';

  const titleEl = document.getElementById('inspect-modal-title');
  if (titleEl) titleEl.textContent = title + ' \u2014 Assets';
  setCount('inspect-image-count', 0);
  setCount('inspect-audio-count', 0);
  setCount('inspect-failed-count', 0);

  const imgGrid = document.getElementById('inspect-image-grid');
  const audioList = document.getElementById('inspect-audio-list');
  const failedList = document.getElementById('inspect-failed-list');
  if (imgGrid) setEmptyMessage(imgGrid, 'Loading assets...');
  if (audioList) setEmptyMessage(audioList, 'Loading assets...');
  if (failedList) setEmptyMessage(failedList, 'Loading assets...');

  switchInspectTab('images');
  const modal = document.getElementById('inspect-modal');
  if (modal) modal.classList.remove('hidden');

  if (cases.length === 0) {
    if (imgGrid) setEmptyMessage(imgGrid, 'No images.');
    if (audioList) setEmptyMessage(audioList, 'No audio.');
    if (failedList) setEmptyMessage(failedList, 'No failed assets.');
    return;
  }

  let serverUrl = '';
  try {
    serverUrl = await ctx.invoke('get_server_url');
  } catch (e) {
    console.warn('[Inspect] Failed to get server URL:', e);
  }

  const casesData = await Promise.all(cases.map(async function (c) {
    const caseId = c.case_id;
    let full = c;
    try {
      const fetched = await ctx.invoke('get_case_manifest', { caseId: caseId });
      if (fetched) full = fetched;
    } catch (e) {
      console.warn('[Inspect] Failed to load full manifest:', e);
    }
    let missingAssets = [];
    try {
      missingAssets = await ctx.invoke('get_missing_assets', { caseId: caseId });
    } catch (e) {
      console.warn('[Inspect] Failed to check missing assets:', e);
    }
    const runtimeFailures = ctx.getRuntimeFailedAssets
      ? ctx.getRuntimeFailedAssets(caseId)
      : [];
    return {
      caseId: caseId,
      title: full.title || c.title || ('Case ' + caseId),
      manifest: full || {},
      missingAssets: missingAssets || [],
      runtimeFailures: runtimeFailures || []
    };
  }));

  if (requestId !== inspectRequestId) return;
  const data = buildInspectData(casesData, serverUrl || '');
  renderInspectData(data, cases.length > 1);
}
