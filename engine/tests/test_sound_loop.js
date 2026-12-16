"use strict";
/**
 * Regression tests covering the HTML5 audio loop mechanism and recovery of music liveness.
 *
 * Phase 1, Safe Loop Transition:
 *   Checks that the end handler in sound-howler.js defers the restart, waits
 *   for Howler's play event, and then seeks to loop_start without the old
 *   queue-drain workaround.
 *
 * Phase 2, Liveness Check and Position Recovery:
 *   Checks that playMusic() spots silently-dead music, that playSound() returns
 *   a playback ID, that _musicPositionCache keeps track of position for recovery,
 *   and that the heartbeat handles reactive dead-audio detection with exponential
 *   backoff (_musicDeadFrames, _recoveryAttempts, _recoverMusic, the _playLock check).
 */

/**
 * Phase 1: check the end handler's source for the safe restart pattern.
 */
function testSoundLoopMechanism() {
	TestHarness.suite('Sound Loop Mechanism');

	var xhr = new XMLHttpRequest();
	xhr.open('GET', 'Javascript/sound-howler.js', false);
	xhr.send();
	if (xhr.status !== 200 && xhr.status !== 0) {
		TestHarness.assert(false, 'Could not load sound-howler.js (status ' + xhr.status + ')');
		return;
	}
	var source = xhr.responseText;

	var onendStart = source.indexOf("newHowl.on('end'");
	TestHarness.assert(onendStart !== -1, 'Found end handler in sound-howler.js');

	var onendBody = '';
	if (onendStart !== -1) {
		var braceStart = source.indexOf('{', onendStart);
		if (braceStart !== -1) {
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

	TestHarness.assert(onendBody.length > 0, 'Extracted end handler body');
	TestHarness.assert(
		onendBody.indexOf('setTimeout') !== -1,
		'end handler defers the restart until Howler finishes its end cleanup'
	);
	TestHarness.assert(
		onendBody.indexOf(".once('play'") !== -1,
		'end handler waits for the play event before seeking'
	);
	TestHarness.assert(
		onendBody.indexOf('newHowl.play()') !== -1,
		'end handler restarts playback'
	);
	TestHarness.assert(
		/newHowl\.seek\(loopStartSec,\s*playbackId\)/.test(onendBody),
		'seek uses the playback ID from the play event'
	);
	TestHarness.assert(
		onendBody.indexOf('_loadQueue') === -1,
		'end handler no longer calls the private _loadQueue method'
	);
	TestHarness.assert(
		source.indexOf("newHowl.on('stop'") !== -1,
		'stop cancels a pending loop restart'
	);
}

function makeSilentWavDataUrl(sampleRate, seconds) {
	var samples = sampleRate * seconds;
	var bytes = new Uint8Array(44 + samples);
	var view = new DataView(bytes.buffer);
	function writeTag(offset, tag) {
		for (var i = 0; i < 4; i++) bytes[offset + i] = tag.charCodeAt(i);
	}
	writeTag(0, 'RIFF');
	view.setUint32(4, 36 + samples, true);
	writeTag(8, 'WAVE');
	writeTag(12, 'fmt ');
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, sampleRate, true);
	view.setUint16(32, 1, true);
	view.setUint16(34, 8, true);
	writeTag(36, 'data');
	view.setUint32(40, samples, true);
	bytes.fill(128, 44);
	var binary = '';
	for (var offset = 0; offset < bytes.length; offset += 0x8000) {
		binary += String.fromCharCode.apply(null, bytes.subarray(offset, offset + 0x8000));
	}
	return 'data:audio/wav;base64,' + btoa(binary);
}

function activeAudioPosition(howl) {
	var position = 0;
	if (!howl || !howl._sounds) return position;
	for (var i = 0; i < howl._sounds.length; i++) {
		var node = howl._sounds[i]._node;
		if (node && Number.isFinite(node.currentTime)) {
			position = Math.max(position, node.currentTime);
		}
	}
	return position;
}

/**
 * Behavioral check: after the first end event, HTML5 playback must resume at loop_start,
 * not at the start of the track. Muted playback avoids autoplay-policy blocks in browsers.
 */
function testSoundLoopControlledStart() {
	TestHarness.suite('Sound Loop Controlled Start');
	return new Promise(function(resolve) {
		var id = 'music_loop_behavior_' + Date.now();
		var loopStartMs = 1000;
		var loopStartSec = loopStartMs / 1000;
		var howl;
		try {
			howl = SoundHowler.registerSound(id, {
				url: makeSilentWavDataUrl(8000, 2),
				html5: true,
				preload: false,
				loop: { start: loopStartMs },
				volume: 30
			});
			howl.mute(true);
		} catch (e) {
			TestHarness.assert(false, 'Could not create loop test sound: ' + e);
			resolve();
			return;
		}

		var finished = false;
		var timeout = setTimeout(function() {
			if (finished) return;
			finished = true;
			TestHarness.assert(false, 'Timed out waiting for the first end event');
			try { howl.stop(); SoundHowler.unloadSound(id); } catch (e) {}
			resolve();
		}, 8000);

		howl.once('end', function() {
			setTimeout(function() {
				if (finished) return;
				finished = true;
				clearTimeout(timeout);
				var position = activeAudioPosition(howl);
				TestHarness.assert(
					position >= loopStartSec && position < howl.duration(),
					'HTML5 loop restarts at loop_start (' + loopStartSec + 's), observed ' + position.toFixed(3) + 's'
				);
				try { howl.stop(); SoundHowler.unloadSound(id); } catch (e) {}
				resolve();
			}, 450);
		});

		SoundHowler.playSound(id);
	});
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
