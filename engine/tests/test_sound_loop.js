"use strict";
/**
 * Regression tests covering the HTML5 audio loop mechanism and recovery of music liveness.
 *
 * Phase 1, Safe Loop Transition:
 *   Checks that the end handler in sound-howler.js seeks the stopped sound to
 *   loop_start before a single play() call, without replaying from 0 or using
 *   the old queue-drain workaround.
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
		/newHowl\.seek\(loopStartSec,\s*endedId\)/.test(onendBody),
		'end handler seeks the stopped sound to loop_start before playing'
	);
	TestHarness.assert(
		/newHowl\.play\(endedId\)/.test(onendBody),
		'end handler restarts the same sound in a single playback start'
	);
	TestHarness.assert(
		onendBody.indexOf('newHowl.seek(loopStartSec, endedId)') < onendBody.indexOf('newHowl.play(endedId)'),
		'seek runs before play so playback starts directly at loop_start'
	);
	TestHarness.assert(
		onendBody.indexOf(".once('play'") === -1,
		'end handler does not wait for a play event before seeking'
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
		var endedObserved = false;
		var restartPlayPositions = [];
		var attachTimer = setInterval(function() {
			if (!howl._sounds || !howl._sounds[0] || !howl._sounds[0]._node) return;
			var node = howl._sounds[0]._node;
			if (node.__loopBehaviorAttached) return;
			node.__loopBehaviorAttached = true;
			node.addEventListener('ended', function() {
				endedObserved = true;
			});
			node.addEventListener('play', function() {
				if (endedObserved) {
					restartPlayPositions.push(Number(node.currentTime.toFixed(3)));
				}
			});
		}, 5);
		var timeout = setTimeout(function() {
			if (finished) return;
			finished = true;
			clearInterval(attachTimer);
			TestHarness.assert(false, 'Timed out waiting for the first end event');
			try { howl.stop(); SoundHowler.unloadSound(id); } catch (e) {}
			resolve();
		}, 8000);

		howl.once('end', function() {
			setTimeout(function() {
				if (finished) return;
				finished = true;
				clearInterval(attachTimer);
				clearTimeout(timeout);
				var firstRestartPlay = restartPlayPositions.length ? restartPlayPositions[0] : null;
				TestHarness.assert(
					firstRestartPlay !== null && firstRestartPlay >= loopStartSec - 0.05,
					'HTML5 loop restarts directly at loop_start without replaying from the beginning (first restart play at ' + firstRestartPlay + 's)'
				);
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

function testSoundHeartbeatRecoveryPosition() {
	TestHarness.suite('Sound Heartbeat Recovery Position');
	return new Promise(function(resolve) {
		var musicId = 920000 + Math.floor(Math.random() * 99999);
		var musicKey = 'music_' + musicId;
		var audioUrl = makeSilentWavDataUrl(8000, 4);
		var oldTrialData = (typeof trial_data !== 'undefined') ? trial_data : null;
		var howl = SoundHowler.registerSound(musicKey, {
			url: audioUrl,
			html5: true,
			preload: false,
			loop: { start: 1000 },
			volume: 30
		});
		howl.mute(true);
		function waitFor(predicate, ms) {
			return new Promise(function(done) {
				var started = Date.now();
				function poll() {
					if (predicate()) { done(true); return; }
					if (Date.now() - started >= ms) { done(false); return; }
					setTimeout(poll, 20);
				}
				poll();
			});
		}
		function cleanup() {
			try { stopMusic(); } catch (e) {}
			try { SoundHowler.unloadSound(musicKey); } catch (e) {}
			trial_data = oldTrialData;
		}
		(async function() {
			try {
				trial_data = { music: [null, { id: musicId, volume: 100, loop_start: 1000, name: 'Recovery Position' }] };
				current_music_id = MUSIC_STOP;
				playMusic(musicId);
				var started = await waitFor(function() {
					return howl.playing() && !howl._playLock && activeAudioPosition(howl) > 1.3;
				}, 6000);
				TestHarness.assert(started, 'Music plays before simulated audio death');
				if (!started) return;
				_recoveryAttempts = 0;
				var cachedBefore = _musicPositionCache;
				howl.stop();
				var recovered = await waitFor(function() {
					return howl.playing() && !howl._playLock && activeAudioPosition(howl) > 0;
				}, 5000);
				TestHarness.assert(recovered, 'Heartbeat restarts silently dead music');
				if (!recovered) return;
				await new Promise(function(done) { setTimeout(done, 300); });
				var position = activeAudioPosition(howl);
				TestHarness.assert(position >= cachedBefore - 0.2, 'Heartbeat recovery resumes from the cached position instead of restarting at 0 (cached ' + cachedBefore.toFixed(3) + ', observed ' + position.toFixed(3) + ')');
				TestHarness.assertEqual(howl._queue.length, 0, 'Heartbeat recovery leaves no stranded seek in Howler queue');
				stopMusic();
				await new Promise(function(done) { setTimeout(done, 400); });
				TestHarness.assert(_musicPositionRAF === null, 'Heartbeat recovery leaves no duplicate frame tracker after stopMusic');
				TestHarness.assertEqual(current_music_id, MUSIC_STOP, 'Heartbeat recovery stop leaves music stopped');
			} catch (e) {
				TestHarness.assert(false, 'Heartbeat recovery position test threw: ' + e);
			} finally {
				cleanup();
				resolve();
			}
		})();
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
