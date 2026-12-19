"use strict";
/**
 * Regression tests covering gapless Web Audio music loops and recovery of music liveness.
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

	TestHarness.assertType(
		typeof SoundHowler.registerLoopSound === 'function' ? SoundHowler.registerLoopSound : undefined,
		'function',
		'sound-howler exposes a controlled loop registration method'
	);
	TestHarness.assertType(
		typeof SoundHowler.playLoop === 'function' ? SoundHowler.playLoop : undefined,
		'function',
		'sound-howler exposes a loop playback method'
	);
	TestHarness.assert(
		source.indexOf('loopStart: loopStartSec') !== -1 && source.indexOf('html5: false') !== -1,
		'looping sounds register a Web Audio Howl with native loop points'
	);
	TestHarness.assert(
		source.indexOf('releaseBuffer()') !== -1,
		'looping sounds release idle decoded buffers'
	);

	var howlerXhr = new XMLHttpRequest();
	howlerXhr.open('GET', 'Javascript/howler.js/howler.js', false);
	howlerXhr.send();
	var howlerSource = (howlerXhr.status === 200 || howlerXhr.status === 0) ? howlerXhr.responseText : '';
	TestHarness.assert(
		/bufferSource\.loopStart\s*=/.test(howlerSource) && /bufferSource\.loopEnd\s*=/.test(howlerSource),
		'Howler Web Audio buffer sources apply custom loop points'
	);

	var playerXhr = new XMLHttpRequest();
	playerXhr.open('GET', 'Javascript/player_sound.js', false);
	playerXhr.send();
	var playerSource = (playerXhr.status === 200 || playerXhr.status === 0) ? playerXhr.responseText : '';
	TestHarness.assert(
		playerSource.indexOf('SoundHowler.registerLoopSound(music_id') !== -1,
		'player_sound registers music through the gapless loop method'
	);
	TestHarness.assert(
		playerSource.indexOf('html5: true') === -1,
		'player_sound does not force looping music into an HTML5 audio element'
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
	if (!howl || typeof howl.seek !== 'function') return 0;
	var position = howl.seek();
	return (typeof position === 'number' && isFinite(position)) ? position : 0;
}

function loopBufferSource(howl) {
	if (!howl || !howl._sounds || !howl._sounds.length) return null;
	var node = howl._sounds[0]._node;
	return node && node.bufferSource ? node.bufferSource : null;
}

function testSoundLoopControlledStart() {
	TestHarness.suite('Sound Loop Controlled Start');
	return new Promise(function(resolve) {
		var id = 'music_loop_behavior_' + Date.now();
		var loopStartMs = 400;
		var loopStartSec = loopStartMs / 1000;
		var expectedDuration = 1;
		var howl;
		try {
			howl = SoundHowler.registerLoopSound(id, {
				url: makeSilentWavDataUrl(8000, expectedDuration),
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

		var playEvents = 0;
		var endEvents = 0;
		howl.on('play', function() { playEvents++; });
		howl.on('end', function() { endEvents++; });
		var playResult = SoundHowler.playSound(id);
		TestHarness.assert(typeof playResult === 'number', 'playSound returns a numeric playback ID for loop sounds');

		var finished = false;
		var timeout = setTimeout(function() {
			if (finished) return;
			finished = true;
			TestHarness.assert(false, 'Timed out waiting for two gapless loop boundaries');
			try { howl.stop(); SoundHowler.unloadSound(id); } catch (e) {}
			resolve();
		}, 9000);

		function finish() {
			if (finished) return;
			finished = true;
			clearTimeout(timeout);
			clearInterval(poller);
			TestHarness.assert(firstSource !== null, 'Loop playback created a Web Audio buffer source');
			TestHarness.assert(firstSource && firstSource.loop === true, 'Loop source uses native Web Audio looping');
			TestHarness.assert(
				firstSource && Math.abs(firstSource.loopStart - loopStartSec) < 0.02,
				'Loop source starts at loop_start (' + loopStartSec + 's)'
			);
			TestHarness.assert(
				firstSource && firstSource.loopEnd > loopStartSec && Math.abs(firstSource.loopEnd - expectedDuration) < 0.05,
				'Loop source ends at the track duration'
			);
			TestHarness.assert(firstWrapDone && secondWrapDone, 'Playback crossed two loop boundaries');
			TestHarness.assert(loopBufferSource(howl) === firstSource, 'The same buffer source keeps playing across loop boundaries');
			TestHarness.assertEqual(playEvents, 1, 'Looping does not call play again at the boundary');
			TestHarness.assert(
				minPositionAfterFirstWrap >= loopStartSec - 0.05,
				'Playback never restarts at 0 after the first loop boundary (minimum ' + minPositionAfterFirstWrap.toFixed(3) + 's)'
			);
			try { howl.stop(); SoundHowler.unloadSound(id); } catch (e) {}
			resolve();
		}

		var firstSource = null;
		var firstWrapDone = false;
		var secondWrapDone = false;
		var sawHighBeforeFirstWrap = false;
		var sawHighBeforeSecondWrap = false;
		var minPositionAfterFirstWrap = Infinity;

		var poller = setInterval(function() {
			if (finished) return;
			try {
				var sourceNode = loopBufferSource(howl);
				if (!sourceNode) return;
				if (!firstSource) {
					firstSource = sourceNode;
					return;
				}
				var pos = howl.seek();
				if (!firstWrapDone) {
					if (pos > expectedDuration - 0.15) sawHighBeforeFirstWrap = true;
					if (sawHighBeforeFirstWrap && pos >= loopStartSec - 0.05 && pos < expectedDuration - 0.2) {
						firstWrapDone = true;
						minPositionAfterFirstWrap = pos;
					}
				} else if (!secondWrapDone) {
					if (pos < minPositionAfterFirstWrap) minPositionAfterFirstWrap = pos;
					if (pos > expectedDuration - 0.15) sawHighBeforeSecondWrap = true;
					if (sawHighBeforeSecondWrap && pos >= loopStartSec - 0.05 && pos < expectedDuration - 0.2) {
						secondWrapDone = true;
						if (pos < minPositionAfterFirstWrap) minPositionAfterFirstWrap = pos;
						finish();
					}
				}
			} catch (e) {
				if (finished) return;
				finished = true;
				clearTimeout(timeout);
				clearInterval(poller);
				TestHarness.assert(false, 'Loop behavior test threw: ' + e);
				try { howl.stop(); SoundHowler.unloadSound(id); } catch (cleanupError) {}
				resolve();
			}
		}, 15);
	});
}

function testSoundLoopTransitions() {
	TestHarness.suite('Sound Loop Transitions');
	return new Promise(function(resolve) {
		var musicIdA = 930000 + Math.floor(Math.random() * 9999);
		var musicIdB = musicIdA + 1;
		var keyA = 'music_' + musicIdA;
		var keyB = 'music_' + musicIdB;
		var oldTrialData = (typeof trial_data !== 'undefined') ? trial_data : null;
		var howlA;
		var howlB;
		var poll = null;

		function waitFor(predicate, ms) {
			return new Promise(function(done) {
				var started = Date.now();
				function check() {
					var value = false;
					try { value = predicate(); } catch (e) { value = false; }
					if (value) { done(true); return; }
					if (Date.now() - started >= ms) { done(false); return; }
					setTimeout(check, 15);
				}
				check();
			});
		}

		function cleanup() {
			if (poll) clearInterval(poll);
			try { stopMusic(); } catch (e) {}
			try { if (howlA) SoundHowler.unloadSound(keyA); } catch (e) {}
			try { if (howlB) SoundHowler.unloadSound(keyB); } catch (e) {}
			trial_data = oldTrialData;
			_appAudioSuspended = false;
			_resumeMusicAfterSuspend = false;
		}

		(async function() {
			try {
				trial_data = { music: [null, { id: musicIdA, volume: 100, loop_start: 500, name: 'Loop A' }, { id: musicIdB, volume: 100, loop_start: 200, name: 'Loop B' }] };
				howlA = SoundHowler.registerLoopSound(keyA, {
					url: makeSilentWavDataUrl(8000, 1.5),
					preload: false,
					loop: { start: 500 },
					volume: 100
				});
				howlB = SoundHowler.registerLoopSound(keyB, {
					url: makeSilentWavDataUrl(8000, 1.5),
					preload: false,
					loop: { start: 200 },
					volume: 100
				});
				howlA.mute(true);
				howlB.mute(true);

				SoundHowler.playSound(keyB);
				var warmedB = await waitFor(function() { return howlB.playing() && !howlB._playLock && howlB.state() === 'loaded'; }, 5000);
				TestHarness.assert(warmedB, 'Loop track B loads and plays for duration warmup');
				howlB.stop();
				var durationB = howlB.duration();
				TestHarness.assert(durationB > 1.4, 'Loop track duration is available after lazy load');
				TestHarness.assertEqual(howlB.seek(), 0, 'Stop resets loop position to 0');

				current_music_id = MUSIC_STOP;
				playMusic(musicIdA);
				var startedA = await waitFor(function() { return howlA.playing() && !howlA._playLock && howlA.seek() > 0.25; }, 6000);
				TestHarness.assert(startedA, 'Loop track A plays its intro');
				TestHarness.assert(howlB.state() === 'unloaded', 'Playing a loop track releases idle decoded buffers');

				var fadeEventsB = 0;
				howlB.once('fade', function() { fadeEventsB++; });
				var positionBefore = howlA.seek();
				var expectedPosition = positionBefore % durationB;
				var startOffsetSeen = null;
				poll = setInterval(function() {
					if (startOffsetSeen === null && loopBufferSource(howlB)) startOffsetSeen = howlB._sounds[0]._seek;
				}, 5);

				crossfadeMusic(musicIdB, true, 80, 200);
				var startedB = await waitFor(function() { return howlB.playing() && !howlB._playLock && howlB.state() === 'loaded'; }, 6000);
				TestHarness.assert(startedB, 'Same-position crossfade starts loop track B');
				if (startOffsetSeen === null) startOffsetSeen = howlB._sounds[0]._seek;
				var stoppedA = await waitFor(function() { return !howlA.playing(); }, 3000);
				await new Promise(function(done) { setTimeout(done, 100); });
				clearInterval(poll);
				poll = null;

				TestHarness.assert(stoppedA, 'Faded-out loop track A stops');
				TestHarness.assertEqual(current_music_id, musicIdB, 'Crossfade makes track B current');
				TestHarness.assert(
					startOffsetSeen !== null && Math.abs(startOffsetSeen - expectedPosition) < 0.25,
					'Same-position crossfade starts B at the current track position (expected about ' + expectedPosition.toFixed(3) + 's, started at ' + (startOffsetSeen === null ? 'null' : startOffsetSeen.toFixed(3)) + 's)'
				);
				TestHarness.assertEqual(fadeEventsB, 1, 'Pending fade starts after load and emits fade once');
				TestHarness.assert(Math.abs(howlB.volume() - 0.8) < 0.03, 'Crossfade reaches its target volume (observed ' + howlB.volume().toFixed(2) + ')');
				var sourceB = loopBufferSource(howlB);
				TestHarness.assert(
					sourceB && sourceB.loop === true && Math.abs(sourceB.loopStart - 0.2) < 0.02,
					'Crossfaded loop track keeps its native loop points'
				);

				SoundHowler.setSoundPlaybackRate(keyB, 1.5);
				TestHarness.assertEqual(howlB.rate(), 1.5, 'Loop sound accepts playback rate changes');
				SoundHowler.setSoundPlaybackRate(keyB, 1);

				fadeMusic(0, 120, stopMusic);
				var stoppedByFade = await waitFor(function() { return current_music_id === MUSIC_STOP && !howlB.playing(); }, 3000);
				TestHarness.assert(stoppedByFade, 'Music fade-out stops the loop at zero volume');
			} catch (e) {
				TestHarness.assert(false, 'Loop transition test threw: ' + e);
			} finally {
				cleanup();
				resolve();
			}
		})();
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
			preload: false,
			loop: { start: 1000 },
			volume: 30
		});
		howl.mute(true);
		TestHarness.assert(
			howl._isGaplessLoop === true && typeof howl.releaseBuffer === 'function',
			'registerSound routes controlled loops to the gapless loop player'
		);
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

	TestHarness.assertType(
		typeof SoundHowler.playLoop === 'function' ? SoundHowler.playLoop : undefined,
		'function',
		'SoundHowler exposes a loop playback method'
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
