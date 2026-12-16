/**
 * Set-backed store for known case IDs.
 * Runs without the DOM, so node --test can cover it directly.
 */
export function createKnownIds() {
  const ids = new Set();
  return {
    /** @param {number} id */
    add: function (id) { ids.add(id); },
    /** @param {number} id @returns {boolean} */
    has: function (id) { return ids.has(id); },
    clear: function () { ids.clear(); },
    /** @returns {number} */
    size: function () { return ids.size; }
  };
}
