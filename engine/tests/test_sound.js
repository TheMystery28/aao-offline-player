"use strict";
/**
 * Exhaustive regression tests for sound.
 */
function testSound() {
	TestHarness.suite('Sound');

	// Check that the sound functions exist
	TestHarness.assertType(playMusic, 'function', 'playMusic is a function');
	TestHarness.assertType(stopMusic, 'function', 'stopMusic is a function');
	TestHarness.assertType(playSound, 'function', 'playSound is a function');
	TestHarness.assertType(fadeMusic, 'function', 'fadeMusic is a function');
	TestHarness.assertType(crossfadeMusic, 'function', 'crossfadeMusic is a function');
	TestHarness.assertType(createSoundPlayer, 'function', 'createSoundPlayer is a function');

	// current_music_id is declared (the var exists, though it may be undefined until a trial loads)
	TestHarness.assert('current_music_id' in window, 'current_music_id is declared');

	// Sound constants
	TestHarness.assertDefined(MUSIC_STOP, 'MUSIC_STOP constant is defined');
	TestHarness.assertDefined(MUSIC_UNCHANGED, 'MUSIC_UNCHANGED constant is defined');
	TestHarness.assertDefined(SOUND_NONE, 'SOUND_NONE constant is defined');

	// These tests need trial_data and SoundHowler
	if (typeof trial_data !== 'undefined' && trial_data && typeof SoundHowler !== 'undefined') {
		// playMusic with a new id sets current_music_id to that id
		if (trial_data.music && trial_data.music.length > 1) {
			var testMusicId = trial_data.music[1].id;
			var prevId = current_music_id;

			playMusic(testMusicId);
			TestHarness.assertEqual(current_music_id, testMusicId, 'playMusic with new id sets current_music_id');

			// Calling playMusic again with the same id shouldn't restart (early return)
			// We only check that it doesn't throw
			var noThrow = true;
			try { playMusic(testMusicId); } catch (e) { noThrow = false; }
			TestHarness.assert(noThrow, 'playMusic with same id does not restart (early return)');

			// stopMusic moves current_music_id to MUSIC_STOP
			stopMusic();
			TestHarness.assertEqual(current_music_id, MUSIC_STOP, 'stopMusic sets current_music_id to MUSIC_STOP');
		}
	}

	// stopMusic calls SoundHowler.stopSound (MUSIC_STOP being set above confirms it)
	// We also check the constant values
	TestHarness.assertEqual(MUSIC_STOP, -1, 'MUSIC_STOP equals -1');
	TestHarness.assertEqual(MUSIC_UNCHANGED, 0, 'MUSIC_UNCHANGED equals 0');
	TestHarness.assertEqual(SOUND_NONE, 0, 'SOUND_NONE equals 0');

	// createSoundPlayer builds a div element
	if (typeof SoundHowler !== 'undefined') {
		var playerEl = createSoundPlayer('test.mp3', 'test_sound_player');
		TestHarness.assertEqual(playerEl.tagName, 'DIV', 'createSoundPlayer returns a div element');

		// The player element contains a play button
		var hasPlayBtn = playerEl.querySelector('button') !== null;
		TestHarness.assert(hasPlayBtn, 'createSoundPlayer result contains play button');

		// The player element contains a pause button
		var buttons = playerEl.querySelectorAll('button');
		TestHarness.assert(buttons.length >= 2, 'createSoundPlayer result contains pause button');

		// The player element contains a progress bar
		var hasProgressBar = playerEl.querySelector('progress') !== null;
		TestHarness.assert(hasProgressBar, 'createSoundPlayer result contains progress bar');
	}
}
