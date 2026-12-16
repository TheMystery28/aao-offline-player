import test from 'node:test';
import assert from 'node:assert/strict';
import { createRuntimeFailureStore } from '../src/runtimeFailures.js';

test('scopes runtime failures by case and keeps other cases intact', () => {
  const store = createRuntimeFailureStore();

  store.showCase(101);
  store.add({ resource: 'case/101/assets/a.png', context: 'Image Evidence icon #1' });
  assert.deepEqual(store.get(101), [
    { resource: 'case/101/assets/a.png', context: 'Image Evidence icon #1' }
  ]);
  assert.deepEqual(store.get(202), []);

  store.showCase(202);
  store.add({ resource: 'defaults/music/track.mp3', context: 'Music ID #1' });
  assert.equal(store.get(101).length, 1);
  assert.equal(store.get(202).length, 1);

  store.showCase(101);
  assert.deepEqual(store.get(101), []);
  assert.equal(store.get(202).length, 1);
});

test('accepts legacy message fields and ignores events when no case is active', () => {
  const store = createRuntimeFailureStore();
  store.add({ resource: 'ignored.png' });
  assert.deepEqual(store.get(null), []);

  store.showCase(303);
  store.add({ resource: 'defaults/images/a.png' });
  assert.deepEqual(store.get(303), [
    { resource: 'defaults/images/a.png', context: '' }
  ]);

  store.hideCase();
  store.add({ resource: 'defaults/images/b.png' });
  assert.equal(store.get(303).length, 1);
});

test('derives the case id from the player URL when no id is supplied', () => {
  const store = createRuntimeFailureStore();
  store.showCase(null, 'http://localhost:1234/player.html?trial_id=404&save_data=x');
  store.add({ resource: 'case/404/assets/a.png', context: 'Image' });
  assert.equal(store.get(404).length, 1);
  assert.deepEqual(store.get(null), []);
});
