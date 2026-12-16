import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInspectData,
  normalizeRuntimeFailure,
  getAssetKind,
  inspectImageClickAction,
  localPathFromServerPath,
  serverPathForLocal
} from '../src/inspectModel.js';

test('classifies image and audio asset extensions including voice codecs', () => {
  assert.equal(getAssetKind('defaults/voices/voice_singleblip_1.opus'), 'audio');
  assert.equal(getAssetKind('defaults/voices/voice_singleblip_1.oga'), 'audio');
  assert.equal(getAssetKind('defaults/music/theme.mid'), 'audio');
  assert.equal(getAssetKind('case/1/assets/photo.webp'), 'image');
  assert.equal(getAssetKind('case/1/assets/notes.txt'), 'other');
});

test('normalizes structured and legacy runtime failure payloads', () => {
  assert.deepEqual(
    normalizeRuntimeFailure({ resource: 'case/101/assets/foo.png', context: 'Image Evidence icon #1' }),
    { url: 'case/101/assets/foo.png', label: 'Image Evidence icon #1' }
  );

  const legacyImage = normalizeRuntimeFailure('Image Evidence icon #1 case/101/assets/foo.png');
  assert.equal(legacyImage.url, 'case/101/assets/foo.png');
  assert.match(legacyImage.label, /^Image Evidence icon #1/);

  const legacyMusic = normalizeRuntimeFailure('Music ID #2: defaults/music/track.mp3');
  assert.equal(legacyMusic.url, 'defaults/music/track.mp3');

  const legacyVoice = normalizeRuntimeFailure('Voice ID #1: defaults/voices/a.opus,defaults/voices/a.wav');
  assert.equal(legacyVoice.url, 'defaults/voices/a.opus');
});

test('maps served paths to local paths and back', () => {
  assert.equal(serverPathForLocal(101, 'assets/pic.png'), 'case/101/assets/pic.png');
  assert.equal(serverPathForLocal(101, 'defaults/shared/aa/pic.png'), 'defaults/shared/aa/pic.png');
  assert.equal(localPathFromServerPath(101, 'case/101/assets/pic.png'), 'assets/pic.png');
  assert.equal(localPathFromServerPath(101, 'defaults/music/track.mp3'), 'defaults/music/track.mp3');
  assert.equal(localPathFromServerPath(101, 'http://localhost:4555/defaults/music/track.mp3'), 'defaults/music/track.mp3');
  assert.equal(localPathFromServerPath(101, 'aao://localhost/case/101/assets/pic.png'), 'assets/pic.png');
  assert.equal(localPathFromServerPath(101, 'https://example.com/pic.png'), '');
});

test('merges missing-disk and runtime failures for one asset into one row', () => {
  const data = buildInspectData([{
    caseId: 101,
    title: 'Lighthouse Case',
    manifest: {
      asset_map: { 'https://example.com/missing-image.jpg': 'assets/missing-image-def.jpg' },
      failed_assets: []
    },
    missingAssets: [{ url: 'https://example.com/missing-image.jpg', local_path: 'assets/missing-image-def.jpg' }],
    runtimeFailures: [{ resource: 'case/101/assets/missing-image-def.jpg', context: 'Image Evidence icon #1' }]
  }], 'http://127.0.0.1:9999');

  assert.equal(data.failed.length, 1);
  assert.equal(data.failed[0].url, 'https://example.com/missing-image.jpg');
  assert.equal(data.failed[0].caseTitle, 'Lighthouse Case');
  assert.match(data.failed[0].error, /File missing from disk/);
  assert.match(data.failed[0].error, /Failed to load at runtime/);
  assert.match(data.failed[0].error, /Image Evidence icon #1/);
});

test('does not repeat a local path as both the URL and the error detail', () => {
  const data = buildInspectData([{
    caseId: 202,
    title: 'Part 2',
    manifest: { asset_map: {}, failed_assets: [] },
    missingAssets: [{ url: 'defaults/music/track.mp3', local_path: 'defaults/music/track.mp3' }],
    runtimeFailures: []
  }], 'http://server');

  assert.equal(data.failed.length, 1);
  assert.equal(data.failed[0].url, 'defaults/music/track.mp3');
  assert.equal(data.failed[0].error, 'File missing from disk');
});

test('first click reveals blurred Inspect images and second opens fullscreen', () => {
  assert.equal(inspectImageClickAction(true), 'reveal');
  assert.equal(inspectImageClickAction(false), 'open');
});

test('aggregates unique assets across cases and attaches case titles', () => {
  const sharedMap = {
    'https://example.com/shared.mp3': 'defaults/music/shared.mp3',
    'https://example.com/voice.opus': 'defaults/voices/voice_singleblip_1.opus',
    'https://example.com/shared.png': 'defaults/shared/aa/aa.png'
  };

  const data = buildInspectData([
    {
      caseId: 201,
      title: 'Part 1',
      manifest: {
        asset_map: { ...sharedMap, 'https://example.com/one.png': 'assets/one-a.png' },
        failed_assets: []
      },
      missingAssets: [],
      runtimeFailures: []
    },
    {
      caseId: 202,
      title: 'Part 2',
      manifest: {
        asset_map: { ...sharedMap, 'https://example.com/two.png': 'assets/two-b.png' },
        failed_assets: [{ url: 'https://example.com/bad.mp3', error: 'HTTP 404' }]
      },
      missingAssets: [{ url: 'https://example.com/missing.jpg', local_path: 'assets/missing-c.jpg' }],
      runtimeFailures: [{ resource: 'case/202/assets/missing-c.jpg', context: 'Image Evidence icon #4' }]
    }
  ], 'http://server/');

  assert.equal(data.images.length, 3);
  assert.equal(data.audio.length, 2);
  const sharedAudio = data.audio.find((a) => a.localPath === 'defaults/music/shared.mp3');
  assert.deepEqual(sharedAudio.caseTitles, ['Part 1', 'Part 2']);
  assert.ok(data.images.every((img) => img.url.startsWith('http://server/')));
  assert.ok(data.audio.some((a) => a.localPath.endsWith('.opus')));

  assert.equal(data.failed.length, 2);
  assert.deepEqual(data.failed.map((f) => f.caseTitle), ['Part 2', 'Part 2']);
});

test('ignores a runtime failure whose served path belongs to another case', () => {
  const data = buildInspectData([{
    caseId: 202,
    title: 'Part 2',
    manifest: { asset_map: {}, failed_assets: [] },
    missingAssets: [],
    runtimeFailures: [{ resource: 'case/101/assets/other.png', context: 'Image other' }]
  }], 'http://server');

  assert.equal(data.failed.length, 0);
});
