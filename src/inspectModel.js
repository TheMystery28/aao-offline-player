const IMAGE_EXTS = ['gif', 'png', 'jpg', 'jpeg', 'webp', 'bmp', 'svg'];
const AUDIO_EXTS = ['mp3', 'ogg', 'oga', 'wav', 'opus', 'aac', 'm4a', 'flac', 'mid', 'midi'];

export function inspectImageClickAction(isBlurred) {
  return isBlurred ? 'reveal' : 'open';
}

export function getAssetKind(path) {
  const clean = String(path || '').split('?')[0].split('#')[0];
  const ext = (clean.split('.').pop() || '').toLowerCase();
  if (IMAGE_EXTS.indexOf(ext) !== -1) return 'image';
  if (AUDIO_EXTS.indexOf(ext) !== -1) return 'audio';
  return 'other';
}

export function serverPathForLocal(caseId, localPath) {
  if (!localPath) return '';
  if (localPath.indexOf('assets/') === 0) {
    return 'case/' + caseId + '/' + localPath;
  }
  return localPath;
}

export function localPathFromServerPath(caseId, url) {
  if (typeof url !== 'string') return '';
  let clean = url.trim().split('?')[0].split('#')[0];
  if (!clean) return '';
  clean = clean.replace(/^(?:aao:\/\/[^/]+|https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?)\//i, '');
  if (clean.indexOf('/') === 0) clean = clean.slice(1);
  const casePrefix = 'case/' + caseId + '/';
  if (clean.indexOf(casePrefix) === 0) {
    return clean.slice(casePrefix.length);
  }
  if (clean.indexOf('defaults/') === 0 || clean.indexOf('assets/') === 0) {
    return clean;
  }
  return '';
}

function looksLikeAssetUrl(value) {
  return /^(?:case\/\d+\/|defaults\/|assets\/|https?:\/\/|data:)/i.test(value);
}

function extractAssetUrl(text) {
  const value = String(text || '').trim();
  if (!value) return '';
  const match = value.match(/((?:case\/\d+\/|defaults\/|assets\/|https?:\/\/)[^\s,)]+)/i);
  return match ? match[1] : '';
}

export function normalizeRuntimeFailure(failure) {
  if (failure && typeof failure === 'object') {
    const resource = failure.resource != null ? String(failure.resource) : '';
    const context = failure.context != null
      ? String(failure.context)
      : (failure.label != null ? String(failure.label) : '');
    if (looksLikeAssetUrl(resource)) {
      return { url: resource, label: context || resource };
    }
    return { url: extractAssetUrl(resource), label: context || resource };
  }
  const text = failure != null ? String(failure) : '';
  return { url: extractAssetUrl(text), label: text };
}

export function buildInspectData(casesData, serverUrl) {
  const baseUrl = String(serverUrl || '').replace(/\/+$/, '');
  const imagesByPath = new Map();
  const audioByPath = new Map();
  const failedByKey = new Map();

  function addAsset(kind, caseId, caseTitle, localPath) {
    const serverPath = serverPathForLocal(caseId, localPath);
    if (!serverPath) return;
    const bucket = kind === 'image' ? imagesByPath : audioByPath;
    let entry = bucket.get(serverPath);
    if (!entry) {
      const fullUrl = baseUrl ? baseUrl + '/' + serverPath : serverPath;
      entry = {
        url: fullUrl,
        name: localPath.split('/').pop() || localPath,
        localPath: localPath,
        serverPath: serverPath,
        caseIds: [],
        caseTitles: []
      };
      bucket.set(serverPath, entry);
    }
    if (entry.caseIds.indexOf(caseId) === -1) {
      entry.caseIds.push(caseId);
      entry.caseTitles.push(caseTitle);
    }
  }

  function addFailure(caseId, caseTitle, url, localPath, reason) {
    const displayUrl = url || localPath || '(unknown asset)';
    const identity = localPath ? 'path:' + localPath : 'url:' + displayUrl;
    const key = caseId + '|' + identity;
    let entry = failedByKey.get(key);
    if (!entry) {
      entry = {
        caseId: caseId,
        caseTitle: caseTitle,
        url: displayUrl,
        localPath: localPath || '',
        reasons: []
      };
      failedByKey.set(key, entry);
    } else if (entry.url === entry.localPath && displayUrl !== entry.localPath) {
      entry.url = displayUrl;
    }
    if (reason && entry.reasons.indexOf(reason) === -1) {
      entry.reasons.push(reason);
    }
  }

  const cases = casesData || [];
  for (let c = 0; c < cases.length; c++) {
    const item = cases[c] || {};
    const caseId = item.caseId;
    const manifest = item.manifest || {};
    const caseTitle = item.title || manifest.title || ('Case ' + caseId);
    const assetMap = manifest.asset_map || {};

    Object.keys(assetMap).forEach(function (originalUrl) {
      const localPath = assetMap[originalUrl];
      if (!localPath) return;
      const kind = getAssetKind(localPath);
      if (kind === 'image' || kind === 'audio') {
        addAsset(kind, caseId, caseTitle, localPath);
      }
    });

    const downloadFailed = manifest.failed_assets || [];
    for (let i = 0; i < downloadFailed.length; i++) {
      const failure = downloadFailed[i];
      if (!failure) continue;
      addFailure(
        caseId,
        caseTitle,
        failure.url || failure.local_path || '(unknown asset)',
        failure.local_path || '',
        failure.error ? String(failure.error) : 'Download failed'
      );
    }

    const missingAssets = item.missingAssets || [];
    for (let i = 0; i < missingAssets.length; i++) {
      const missing = missingAssets[i];
      if (!missing) continue;
      const localPath = missing.local_path || '';
      const url = missing.url || localPath;
      const displayUrl = (url && url !== localPath) ? url : (localPath || url || '(unknown asset)');
      const reason = (url && url !== localPath && localPath)
        ? 'File missing from disk: ' + localPath
        : 'File missing from disk';
      addFailure(caseId, caseTitle, displayUrl, localPath, reason);
    }

    const runtimeFailures = item.runtimeFailures || [];
    for (let i = 0; i < runtimeFailures.length; i++) {
      const normalized = normalizeRuntimeFailure(runtimeFailures[i]);
      if (!normalized.url && !normalized.label) continue;
      const caseMatch = /^\/?case\/(\d+)\//.exec(normalized.url || '');
      if (caseMatch && Number(caseMatch[1]) !== Number(caseId)) continue;
      const localPath = localPathFromServerPath(caseId, normalized.url);
      const displayUrl = normalized.url || normalized.label;
      let reason = 'Failed to load at runtime';
      if (normalized.label && normalized.label !== displayUrl) {
        reason += ' (' + normalized.label + ')';
      }
      addFailure(caseId, caseTitle, displayUrl, localPath, reason);
    }
  }

  function sortedEntries(map) {
    return Array.from(map.values()).sort(function (a, b) {
      const byName = a.name.localeCompare(b.name);
      return byName !== 0 ? byName : a.serverPath.localeCompare(b.serverPath);
    });
  }

  const failed = Array.from(failedByKey.values()).map(function (entry) {
    return {
      caseId: entry.caseId,
      caseTitle: entry.caseTitle,
      url: entry.url,
      localPath: entry.localPath,
      error: entry.reasons.join(' \u00b7 ')
    };
  });

  return {
    images: sortedEntries(imagesByPath),
    audio: sortedEntries(audioByPath),
    failed: failed
  };
}
