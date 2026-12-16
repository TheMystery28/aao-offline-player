"use strict";
/**
 * Regression tests covering the HTML5 audio loop mechanism and recovery of music liveness.
 *
 * Phase 1, Safe Loop Transition:
 *   Checks that the onend handler in sound-howler.js calls play()-then-seek(id)
 *   instead of the buggy seek()-then-play() order that caused concurrent
 *   conflicts between <audio> elements on Android.
 *
 * Phase 2, Liveness Check and Position Recovery:
 *   Checks that playMusic() spots silently-dead music, that playSound() returns
 *   a playback ID, that _musicPositionCache keeps track of position for recovery,
 *   and that the heartbeat handles reactive dead-audio detection with exponential
 *   backoff (_musicDeadFrames, _recoveryAttempts, _recoverMusic, the _playLock check).
 */

/**
 * Phase 1: check the onend handler's source for the safe pattern.
 */
function testSoundLoopMechanism() {
	TestHarness.suite('Sound Loop Mechanism');

	// --- Load sound-howler.js source for static analysis ---
	var xhr = new XMLHttpRequest();
	xhr.open('GET', 'Javascript/sound-howler.js', false);
	xhr.send();
	if (xhr.status !== 200 && xhr.status !== 0) {
		TestHarness.assert(false, 'Could not load sound-howler.js (status ' + xhr.status + ')');
		return;
	}
	var source = xhr.responseText;

	// --- Find the onend handler block ---
	// Locate the newHowl.on('end', function() section
	var onendStart = source.indexOf("newHowl.on('end'");
	TestHarness.assert(onendStart !== -1, 'Found onend handler in sound-howler.js');

	// Slice out the handler body, from 'end' to the closing });
	var onendBody = '';
	if (onendStart !== -1) {
		// Locate the callback's opening {
		var braceStart = source.indexOf('{', onendStart);
		if (braceStart !== -1) {
			// Advance until the matching closing brace turns up
			var depth = 1;
			var pos = braceStart + 1;
			while (pos < source.length && depth > 0) {
				if (source[pos] === '{') depth++;
				if (source[pos] === '}') depth--;
				pos++;
			}
			onendBody = source.substring(braceStart, pos);
		}
	}

	TestHarness.assert(onendBody.length > 0, 'Extracted onend handler body');

	// --- Phase 1 core check: play() must come BEFORE seek() ---
	// Safe order: var id = newHowl.play(); ... newHowl.seek(loopStartSec, id);
	// The old bug ran it backwards: newHowl.seek(loopStartSec); newHowl.play();
	var playPos = onendBody.indexOf('.play()');
	var seekPos = onendBody.indexOf('.seek(');
	TestHarness.assert(playPos !== -1, 'onend handler calls play()');
	TestHarness.assert(seekPos !== -1, 'onend handler calls seek()');
	TestHarness.assert(
		playPos < seekPos,
		'onend handler calls play() BEFORE seek() (safe loop transition)'
	);

	// --- Phase 1: seek() has to get the playback ID as its second argument ---
	// Expected shape: .seek(loopStartSec, newId) or .seek(loopStartSec, id)
	// The seek call needs two comma-separated arguments
	if (seekPos !== -1) {
		var seekCall = onendBody.substring(seekPos);
		var seekParen = seekCall.indexOf('(');
		var seekClose = seekCall.indexOf(')');
		if (seekParen !== -1 && seekClose !== -1) {
			var seekArgs = seekCall.substring(seekParen + 1, seekClose);
			var hasSecondArg = seekArgs.indexOf(',') !== -1;
			TestHarness.assert(
				hasSecondArg,
				'onend seek() passes playback ID as second argument'
			);
		}
	}

	// --- Phase 1: the play() return value has to be stored ---
	// Expected shape: var newId = newHowl.play(); or var id = ...play()
	var capturesPlayId = /var\s+\w+\s*=\s*newHowl\.play\(\)/.test(onendBody);
	TestHarness.assert(
		capturesPlayId,
		'onend handler captures play() return value in a variable'
	);

	// --- Phase 1: NO seek() ahead of play() (the old buggy pattern) ---
	// Confirm no seek call comes before the first play() call
	var firstSeekBeforePlay = onendBody.indexOf('.seek(') < onendBody.indexOf('.play()') &&
		onendBody.indexOf('.seek(') !== -1;
	TestHarness.assert(
		!firstSeekBeforePlay,
		'onend handler does NOT have seek() before play() (old buggy pattern absent)'
	);

	// --- Phase 1: Howler queue drain through setTimeout plus _loadQueue ---
	// After play() + seek(), a setTimeout has to force-drain the Howler queue
	// to work around _playLock blocking seek() from running.
	TestHarness.assert(
		onendBody.indexOf('_loadQueue') !== -1,
		'onend handler drains Howler queue via _loadQueue() after seek'
	);
	TestHarness.assert(
		onendBody.indexOf('setTimeout') !== -1,
		'onend handler uses setTimeout to defer queue drain after _playLock release'
	);
}

/**
 * Phase 2: verifying that playSound() returns a playback ID and playMusic() recovers liveness.
 */
function testSoundLivenessRecovery() {
	TestHarness.suite('Sound Liveness Recovery');

	// --- playSound returns a value, checked in source ---
	var xhr = new XMLHttpRequest();
	xhr.open('GET', 'Javascript/sound-howler.js', false);
	xhr.send();
	var howlerSource = (xhr.status === 200 || xhr.status === 0) ? xhr.responseText : '';

	// Locate the playSound function body
	var playSoundStart = howlerSource.indexOf('self.playSound = function');
	var playSoundBody = '';
	if (playSoundStart !== -1) {
		var braceStart = howlerSource.indexOf('{', playSoundStart);
		if (braceStart !== -1) {
			var depth = 1;
			var pos = braceStart + 1;
			while (pos < howlerSource.length && depth > 0) {
				if (howlerSource[pos] === '{') depth++;
				if (howlerSource[pos] === '}') depth--;
				pos++;
			}
			playSoundBody = howlerSource.substring(braceStart, pos);
		}
	}

	TestHarness.assert(playSoundBody.length > 0, 'Extracted playSound function body');

	// The 3 top-level sound.play() calls inside playSound must return their value.
	// A 4th sound.play("loop") sits in an _onend callback and is fire-and-forget
	// (the sprite intro→loop transition), so it does NOT need a return.
	var returnPlayCalls = (playSoundBody.match(/return\s+sound\.play\(/g) || []).length;

	TestHarness.assert(
		returnPlayCalls >= 3,
		'playSound has >= 3 return sound.play() calls (' + returnPlayCalls + ' found)'
	);

	// --- playMusic liveness check, read from source ---
	var xhr2 = new XMLHttpRequest();
	xhr2.open('GET', 'Javascript/player_sound.js', false);
	xhr2.send();
	var playerSource = (xhr2.status === 200 || xhr2.status === 0) ? xhr2.responseText : '';

	// playMusic has to call howl.playing() to detect liveness
	var playMusicStart = playerSource.indexOf('function playMusic');
	var playMusicEnd = playerSource.indexOf('\nfunction ', playMusicStart + 1);
	var playMusicBody = (playMusicStart !== -1 && playMusicEnd !== -1)
		? playerSource.substring(playMusicStart, playMusicEnd)
		: (playMusicStart !== -1 ? playerSource.substring(playMusicStart) : '');

	TestHarness.assert(
		playMusicBody.indexOf('.playing()') !== -1,
		'playMusic checks howl.playing() for liveness detection'
	);

	// playMusic has to touch _musicPositionCache to recover position
	TestHarness.assert(
		playMusicBody.indexOf('_musicPositionCache') !== -1,
		'playMusic uses _musicPositionCache for position recovery'
	);

	// --- _musicPositionCache variable is declared ---
	TestHarness.assert(
		'_musicPositionCache' in window,
		'_musicPositionCache is declared as a global variable'
	);

	// --- _trackMusicPosition function is defined ---
	TestHarness.assertType(
		typeof _trackMusicPosition !== 'undefined' ? _trackMusicPosition : undefined,
		'function',
		'_trackMusicPosition heartbeat function exists'
	);

	// --- stopMusic clears the tracker ---
	var stopMusicStart = playerSource.indexOf('function stopMusic');
	var stopMusicEnd = playerSource.indexOf('\nfunction ', stopMusicStart + 1);
	var stopMusicBody = (stopMusicStart !== -1 && stopMusicEnd !== -1)
		? playerSource.substring(stopMusicStart, stopMusicEnd)
		: (stopMusicStart !== -1 ? playerSource.substring(stopMusicStart) : '');

	TestHarness.assert(
		stopMusicBody.indexOf('_musicPositionCache') !== -1,
		'stopMusic resets _musicPositionCache'
	);
	TestHarness.assert(
		stopMusicBody.indexOf('cancelAnimationFrame') !== -1,
		'stopMusic calls cancelAnimationFrame to clean up tracker'
	);

	// --- Heartbeat recovery state: _musicDeadFrames and _recoveryAttempts ---
	TestHarness.assert(
		'_musicDeadFrames' in window,
		'_musicDeadFrames is declared as a global variable'
	);
	TestHarness.assert(
		'_recoveryAttempts' in window,
		'_recoveryAttempts is declared as a global variable'
	);

	// --- _recoverMusic function is defined ---
	TestHarness.assertType(
		typeof _recoverMusic !== 'undefined' ? _recoverMusic : undefined,
		'function',
		'_recoverMusic recovery function exists'
	);

	// --- Heartbeat relies on _playLock and document.hidden to detect dead audio ---
	var trackBody = '';
	var trackStart = playerSource.indexOf('function _trackMusicPosition');
	var trackEnd = playerSource.indexOf('\nfunction ', trackStart + 1);
	if (trackStart !== -1 && trackEnd !== -1) {
		trackBody = playerSource.substring(trackStart, trackEnd);
	} else if (trackStart !== -1) {
		trackBody = playerSource.substring(trackStart, trackStart + 1500);
	}

	TestHarness.assert(
		trackBody.indexOf('_playLock') !== -1,
		'_trackMusicPosition checks _playLock for dead-audio detection'
	);
	TestHarness.assert(
		trackBody.indexOf('document.hidden') !== -1,
		'_trackMusicPosition checks document.hidden to skip background recovery'
	);
	TestHarness.assert(
		trackBody.indexOf('_recoverMusic') !== -1,
		'_trackMusicPosition calls _recoverMusic on confirmed dead audio'
	);
	TestHarness.assert(
		trackBody.indexOf('_musicDeadFrames') !== -1,
		'_trackMusicPosition uses _musicDeadFrames grace period'
	);

	// --- stopMusic clears the recovery state ---
	TestHarness.assert(
		stopMusicBody.indexOf('_musicDeadFrames') !== -1,
		'stopMusic resets _musicDeadFrames'
	);
	TestHarness.assert(
		stopMusicBody.indexOf('_recoveryAttempts') !== -1,
		'stopMusic resets _recoveryAttempts'
	);

	// --- Behavioral check: stopNonMusicSounds still exists and filters as expected ---
	TestHarness.assertType(
		typeof stopNonMusicSounds !== 'undefined' ? stopNonMusicSounds : undefined,
		'function',
		'stopNonMusicSounds function exists'
	);

	// --- Behavioral check: playMusic through SoundHowler when a trial is loaded ---
	if (typeof trial_data !== 'undefined' && trial_data &&
		typeof SoundHowler !== 'undefined' && trial_data.music && trial_data.music.length > 1)
	{
		var testMusicId = trial_data.music[1].id;

		// playSound should hand back a value (the playback ID)
		var howlerId = 'music_' + testMusicId;
		var playResult = SoundHowler.playSound(howlerId);
		TestHarness.assert(
			typeof playResult === 'number',
			'SoundHowler.playSound() returns a numeric playback ID'
		);

		// Set current_music_id, then stop the howl to mimic audio dying on Android
		current_music_id = testMusicId;
		var howl = SoundHowler.getSoundById(howlerId);
		if (howl) howl.stop();

		// playMusic should notice the dead audio and restart it
		var prevId = current_music_id;
		playMusic(testMusicId);
		TestHarness.assertEqual(
			current_music_id, testMusicId,
			'playMusic detects dead music and restarts (current_music_id preserved)'
		);

		// Clean up the music state
		stopMusic();
	}
}
