export function buildImportSummary(result, dedupSavedBytes) {
  const manifests = Array.isArray(result.batch_manifests) && result.batch_manifests.length > 0
    ? result.batch_manifests
    : (result.manifest ? [result.manifest] : []);

  let totalAssets = 0;
  let totalBytes = 0;
  for (let i = 0; i < manifests.length; i++) {
    const assets = manifests[i] && manifests[i].assets;
    if (!assets) continue;
    totalAssets += Number(assets.total_downloaded) || 0;
    totalBytes += Number(assets.total_size_bytes) || 0;
  }

  const dedup = Number(dedupSavedBytes ?? result.dedup_saved_bytes) || 0;
  const actualBytes = totalBytes - dedup;

  if (result.collection) {
    return {
      kind: "collection",
      title: result.collection.title || "Imported Collection",
      caseCount: manifests.length,
      totalAssets: totalAssets,
      totalBytes: totalBytes,
      actualBytes: actualBytes,
      dedupSavedBytes: dedup
    };
  }

  if (result.sequence) {
    return {
      kind: "sequence",
      title: result.sequence.title || "Imported Sequence",
      caseCount: manifests.length,
      totalAssets: totalAssets,
      totalBytes: totalBytes,
      actualBytes: actualBytes,
      dedupSavedBytes: dedup
    };
  }

  if (manifests.length > 1) {
    return {
      kind: "batch",
      caseCount: manifests.length,
      totalAssets: totalAssets,
      totalBytes: totalBytes,
      actualBytes: actualBytes,
      dedupSavedBytes: dedup
    };
  }

  const manifest = result.manifest || manifests[0] || {};
  return {
    kind: "case",
    title: manifest.title || "",
    author: manifest.author || "",
    totalAssets: totalAssets,
    totalBytes: totalBytes,
    actualBytes: actualBytes,
    dedupSavedBytes: dedup
  };
}
