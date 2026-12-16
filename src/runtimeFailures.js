function normalizeCaseId(value) {
  if (value === null || typeof value === 'undefined' || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

export function extractCaseIdFromUrl(url) {
  if (typeof url !== 'string') return null;
  const match = /[?&]trial_id=(\d+)/.exec(url);
  return match ? Number(match[1]) : null;
}

export function createRuntimeFailureStore() {
  let activeCaseId = null;
  const byCase = Object.create(null);

  return {
    showCase: function (caseId, url) {
      let id = normalizeCaseId(caseId);
      if (id === null) id = extractCaseIdFromUrl(url);
      activeCaseId = id;
      if (id !== null) delete byCase[id];
    },

    hideCase: function () {
      activeCaseId = null;
    },

    add: function (entry) {
      if (activeCaseId === null || !entry || !entry.resource) return;
      const list = byCase[activeCaseId] || (byCase[activeCaseId] = []);
      list.push({
        resource: String(entry.resource),
        context: entry.context != null ? String(entry.context) : ''
      });
    },

    get: function (caseId) {
      const id = normalizeCaseId(caseId);
      if (id === null) return [];
      return (byCase[id] || []).slice();
    }
  };
}
