import test from 'node:test';
import assert from 'node:assert/strict';
import { buildImportSummary } from '../src/importModel.js';

test('summarizes a collection with its own title and aggregate case info', () => {
  const result = {
    manifest: {
      title: 'First Case',
      author: 'Author One',
      assets: { total_downloaded: 1, total_size_bytes: 100 }
    },
    collection: {
      id: 'col-1',
      title: 'My Collection',
      items: [{ type: 'case', case_id: 1 }, { type: 'case', case_id: 2 }],
      created_date: '2026-01-01T00:00:00Z'
    },
    batch_manifests: [
      { title: 'First Case', author: 'Author One', assets: { total_downloaded: 2, total_size_bytes: 100 } },
      { title: 'Second Case', author: 'Author Two', assets: { total_downloaded: 3, total_size_bytes: 250 } }
    ],
    dedup_saved_bytes: 50
  };

  const summary = buildImportSummary(result, 50);
  assert.equal(summary.kind, 'collection');
  assert.equal(summary.title, 'My Collection');
  assert.equal(summary.caseCount, 2);
  assert.equal(summary.totalAssets, 5);
  assert.equal(summary.totalBytes, 350);
  assert.equal(summary.actualBytes, 300);
  assert.equal(summary.dedupSavedBytes, 50);
});

test('summarizes a sequence with its own title and aggregate case info', () => {
  const result = {
    manifest: {
      title: 'Part 1',
      author: 'Author One',
      assets: { total_downloaded: 1, total_size_bytes: 100 }
    },
    sequence: {
      title: 'My Sequence',
      list: [{ id: 1, title: 'Part 1' }, { id: 2, title: 'Part 2' }]
    },
    batch_manifests: [
      { title: 'Part 1', author: 'Author One', assets: { total_downloaded: 2, total_size_bytes: 100 } },
      { title: 'Part 2', author: 'Author Two', assets: { total_downloaded: 3, total_size_bytes: 250 } }
    ],
    dedup_saved_bytes: 50
  };

  const summary = buildImportSummary(result, 50);
  assert.equal(summary.kind, 'sequence');
  assert.equal(summary.title, 'My Sequence');
  assert.equal(summary.caseCount, 2);
  assert.equal(summary.totalAssets, 5);
  assert.equal(summary.totalBytes, 350);
  assert.equal(summary.actualBytes, 300);
  assert.equal(summary.dedupSavedBytes, 50);
});

test('keeps single-case imports labeled with the case title and author', () => {
  const result = {
    manifest: {
      title: 'Lighthouse Case',
      author: 'Case Author',
      assets: { total_downloaded: 4, total_size_bytes: 2048 }
    },
    batch_manifests: [],
    dedup_saved_bytes: 0
  };

  const summary = buildImportSummary(result, 0);
  assert.equal(summary.kind, 'case');
  assert.equal(summary.title, 'Lighthouse Case');
  assert.equal(summary.author, 'Case Author');
  assert.equal(summary.totalAssets, 4);
  assert.equal(summary.totalBytes, 2048);
  assert.equal(summary.actualBytes, 2048);
});

test('keeps batch imports labeled as a batch with aggregate totals', () => {
  const result = {
    manifest: { title: 'Part 1', author: 'Author', assets: { total_downloaded: 1, total_size_bytes: 10 } },
    batch_manifests: [
      { title: 'Part 1', author: 'Author', assets: { total_downloaded: 2, total_size_bytes: 30 } },
      { title: 'Part 2', author: 'Author', assets: { total_downloaded: 4, total_size_bytes: 50 } }
    ],
    dedup_saved_bytes: 20
  };

  const summary = buildImportSummary(result, 20);
  assert.equal(summary.kind, 'batch');
  assert.equal(summary.caseCount, 2);
  assert.equal(summary.totalAssets, 6);
  assert.equal(summary.totalBytes, 80);
  assert.equal(summary.actualBytes, 60);
});
