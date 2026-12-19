"use strict";

function makeBackgroundWavDataUrl(sampleRate, seconds) {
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

function waitForBackgroundAudio(predicate, timeoutMs) {
	return new Promise(function(resolve) {
		var started = Date.now();
		function poll() {
			if (predicate()) {
				resolve(true);
				return;
			}
			if (Date.now() - started >= timeoutMs) {
				resolve(false);
				return;
			}
			setTimeout(poll, 20);
		}
		poll();
	});
}

function testSoundBackgroundPauses() {
	TestHarness.suite('Sound Background Pause');
	return new Promise(function(resolve) {
		var hiddenValue = false;
		var musicId = 900000 + Math.floor(Math.random() * 99999);
		var musicKey = 'music_' + musicId;
		var soundKey = 'sound_bgtest_' + Date.now();
		var audioUrl = makeBackgroundWavDataUrl(8000, 2);
		var music = SoundHowler.registerSound(musicKey, {
			url: audioUrl,
			html5: true,
			preload: false,
			loop: { start: 1000 },
			volume: 30
		});
		var sfx = SoundHowler.registerSound(soundKey, {
			url: audioUrl,
			html5: true,
			preload: false,
			loop: true,
			volume: 30
		});
		music.mute(true);
		sfx.mute(true);

		function setHidden(value) {
			hiddenValue = value;
			document.dispatchEvent(new Event('visibilitychange'));
		}

		function cleanup() {
			try {
				stopMusic();
			} catch (e) {}
			try {
				SoundHowler.unloadSound(musicKey);
				SoundHowler.unloadSound(soundKey);
			} catch (e) {}
			try {
				delete document.hidden;
			} catch (e) {}
		}

		var descriptor;
		try {
			descriptor = Object.getOwnPropertyDescriptor(document, 'hidden');
			Object.defineProperty(document, 'hidden', {
				configurable: true,
				get: function() { return hiddenValue; }
			});
		} catch (e) {
			TestHarness.assert(false, 'Could simulate document.hidden: ' + e);
			cleanup();
			resolve();
			return;
		}

		(async function() {
			try {
				current_music_id = musicId;
				SoundHowler.playSound(musicKey);
				SoundHowler.playSound(soundKey);
				var startedMusic = await waitForBackgroundAudio(function() { return music.playing() && !music._playLock; }, 5000);
				var startedSound = await waitForBackgroundAudio(function() { return sfx.playing() && !sfx._playLock; }, 5000);
				TestHarness.assert(startedMusic, 'HTML5 music is playing before backgrounding');
				TestHarness.assert(startedSound, 'HTML5 non-music sound is playing before backgrounding');

				setHidden(true);
				TestHarness.assert(!music.playing(), 'Backgrounding pauses HTML5 music');
				TestHarness.assert(!sfx.playing(), 'Backgrounding stops non-music sounds');

				setHidden(false);
				var resumedMusic = await waitForBackgroundAudio(function() { return music.playing() && !music._playLock; }, 5000);
				TestHarness.assert(resumedMusic, 'Foregrounding resumes previously playing music');
				TestHarness.assert(!sfx.playing(), 'Foregrounding does not resume non-music sounds');

				window.dispatchEvent(new Event('blur'));
				TestHarness.assert(!music.playing(), 'Window blur pauses HTML5 music');
				window.dispatchEvent(new Event('focus'));
				var resumedFocus = await waitForBackgroundAudio(function() { return music.playing() && !music._playLock; }, 5000);
				TestHarness.assert(resumedFocus, 'Window focus resumes previously playing music');

				var fakePaused = false;
				var fakePlaying = true;
				var pendingPlayPause = null;
				var fakeMusic = {
					_playLock: true,
					playing: function() { return fakePlaying; },
					pause: function() { fakePaused = true; fakePlaying = false; },
					once: function(event, cb) { if (event === 'play') pendingPlayPause = cb; }
				};
				_appAudioSuspended = true;
				_pauseHowlForApp(fakeMusic);
				TestHarness.assert(!!pendingPlayPause && !fakePaused, 'Pending HTML5 play defers pause until play resolves');
				fakeMusic._playLock = false;
				pendingPlayPause();
				TestHarness.assert(fakePaused, 'Deferred pause stops music once play resolves');
				_appAudioSuspended = false;

				var fakeStopped = false;
				var pendingPlayStop = null;
				var fakeSfx = {
					_playLock: true,
					stop: function() { fakeStopped = true; },
					once: function(event, cb) { if (event === 'play') pendingPlayStop = cb; }
				};
				SoundHowler.registeredSounds.push({ id: 'sound_pending_fake', howl: fakeSfx });
				stopNonMusicSounds();
				SoundHowler.registeredSounds.pop();
				TestHarness.assert(!!pendingPlayStop && !fakeStopped, 'Pending HTML5 sound stop waits for play to resolve');
				fakeSfx._playLock = false;
				pendingPlayStop();
				TestHarness.assert(fakeStopped, 'Deferred sound stop stops the sound once play resolves');

				stopMusic();
				window.dispatchEvent(new Event('blur'));
				window.dispatchEvent(new Event('focus'));
				await new Promise(function(done) { setTimeout(done, 120); });
				TestHarness.assert(current_music_id === MUSIC_STOP, 'Intentionally stopped music stays stopped after blur/focus');
				TestHarness.assert(!music.playing(), 'Intentionally stopped music does not restart after blur/focus');
			} catch (e) {
				TestHarness.assert(false, 'Background audio test threw: ' + e);
			} finally {
				cleanup();
				if (descriptor) {
					try { Object.defineProperty(document, 'hidden', descriptor); } catch (e) {}
				}
				resolve();
			}
		})();
	});
}

function testSoundBlurStableWhileSuspended() {
	TestHarness.suite('Sound Background Blur Stability');
	return new Promise(function(resolve) {
		var musicId = 910000 + Math.floor(Math.random() * 99999);
		var musicKey = 'music_' + musicId;
		var audioUrl = makeBackgroundWavDataUrl(8000, 3);
		var music = SoundHowler.registerSound(musicKey, {
			url: audioUrl,
			html5: true,
			preload: false,
			loop: { start: 1000 },
			volume: 30
		});
		music.mute(true);
		var oldTrialData = (typeof trial_data !== 'undefined') ? trial_data : null;

		function musicPosition() {
			var position = 0;
			if (!music || !music._sounds) return position;
			for (var i = 0; i < music._sounds.length; i++) {
				var node = music._sounds[i]._node;
				if (node && Number.isFinite(node.currentTime)) {
					position = Math.max(position, node.currentTime);
				}
			}
			return position;
		}

		function cleanup() {
			try { stopMusic(); } catch (e) {}
			try { SoundHowler.unloadSound(musicKey); } catch (e) {}
			trial_data = oldTrialData;
			_appAudioSuspended = false;
			_resumeMusicAfterSuspend = false;
		}

		(async function() {
			try {
				trial_data = { music: [null, { id: musicId, volume: 100, loop_start: 1000, name: 'Blur Stability' }] };
				current_music_id = MUSIC_STOP;
				playMusic(musicId);
				var started = await waitForBackgroundAudio(function() {
					return music.playing() && !music._playLock && musicPosition() > 1.0;
				}, 6000);
				TestHarness.assert(started, 'Music starts before window blur');
				if (!started) return;

				_recoveryAttempts = 0;
				var beforeBlur = musicPosition();
				window.dispatchEvent(new Event('blur'));
				var atBlur = musicPosition();
				TestHarness.assert(!music.playing(), 'Window blur pauses music');
				TestHarness.assert(_appAudioSuspended === true, 'Window blur marks app audio suspended');

				await new Promise(function(done) { setTimeout(done, 650); });
				var afterBlur = musicPosition();
				TestHarness.assert(_appAudioSuspended === true, 'App stays suspended while window remains blurred');
				TestHarness.assert(!music.playing(), 'Blurred music stays paused and is not restarted by heartbeat');
				TestHarness.assert(Math.abs(afterBlur - atBlur) < 0.25, 'Blurred music position stays paused near blur point (paused ' + atBlur.toFixed(3) + ', later ' + afterBlur.toFixed(3) + ')');
				TestHarness.assertEqual(_recoveryAttempts, 0, 'Heartbeat does not recover audio during window blur');

				playMusic(musicId);
				await new Promise(function(done) { setTimeout(done, 120); });
				TestHarness.assert(!music.playing(), 'playMusic for the same track does not restart it while the app is suspended');
				TestHarness.assert(_appAudioSuspended === true, 'Suspended playMusic keeps the app audio suspended');

				window.dispatchEvent(new Event('focus'));
				var resumed = await waitForBackgroundAudio(function() {
					return music.playing() && !music._playLock;
				}, 5000);
				TestHarness.assert(resumed, 'Window focus resumes previously playing music');
				await new Promise(function(done) { setTimeout(done, 150); });
				var afterFocus = musicPosition();
				TestHarness.assert(afterFocus >= atBlur - 0.05, 'Focused music resumes from the paused position instead of restarting (paused ' + atBlur.toFixed(3) + ', resumed ' + afterFocus.toFixed(3) + ')');
				TestHarness.assertEqual(_recoveryAttempts, 0, 'Focus resume works without heartbeat recovery');
			} catch (e) {
				TestHarness.assert(false, 'Blur stability test threw: ' + e);
			} finally {
				cleanup();
				resolve();
			}
		})();
	});
}
