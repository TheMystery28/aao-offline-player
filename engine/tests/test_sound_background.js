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
				TestHarness.assert(startedMusic, 'Looping music is playing before backgrounding');
				TestHarness.assert(startedSound, 'HTML5 non-music sound is playing before backgrounding');

				setHidden(true);
				TestHarness.assert(!music.playing(), 'Backgrounding pauses looping music');
				TestHarness.assert(!sfx.playing(), 'Backgrounding stops non-music sounds');

				setHidden(false);
				var resumedMusic = await waitForBackgroundAudio(function() { return music.playing() && !music._playLock; }, 5000);
				TestHarness.assert(resumedMusic, 'Foregrounding resumes previously playing music');
				TestHarness.assert(!sfx.playing(), 'Foregrounding does not resume non-music sounds');

				window.dispatchEvent(new Event('blur'));
				TestHarness.assert(!music.playing(), 'Window blur pauses looping music');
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
			preload: false,
			loop: { start: 1000 },
			volume: 30
		});
		music.mute(true);
		var oldTrialData = (typeof trial_data !== 'undefined') ? trial_data : null;

		function musicPosition() {
			if (!music || typeof music.seek !== 'function') return 0;
			return music.seek();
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

function testSoundAppFocusFromLauncher() {
	TestHarness.suite('Sound Launcher App Focus');
	return new Promise(function(resolve) {
		var musicId = 920000 + Math.floor(Math.random() * 99999);
		var musicKey = 'music_' + musicId;
		var music = SoundHowler.registerSound(musicKey, {
			url: makeBackgroundWavDataUrl(8000, 3),
			preload: false,
			loop: { start: 1000 },
			volume: 30
		});
		music.mute(true);
		var realParent = window.parent;
		var sent = [];
		var hiddenValue = false;
		var descriptor = Object.getOwnPropertyDescriptor(document, 'hidden');

		function appFocus(focused) {
			window.dispatchEvent(new MessageEvent('message', { data: { type: 'aao-app-focus', focused: focused } }));
		}

		function playing() {
			return waitForBackgroundAudio(function() { return music.playing() && !music._playLock; }, 5000);
		}

		function cleanup() {
			window.parent = realParent;
			try { delete document.hidden; } catch (e) {}
			if (descriptor) {
				try { Object.defineProperty(document, 'hidden', descriptor); } catch (e) {}
			}
			try { stopMusic(); } catch (e) {}
			try { SoundHowler.unloadSound(musicKey); } catch (e) {}
			_appAudioSuspended = false;
			_resumeMusicAfterSuspend = false;
		}

		(async function() {
			try {
				window.parent = { postMessage: function(data) { sent.push(data); } };
				Object.defineProperty(document, 'hidden', {
					configurable: true,
					get: function() { return hiddenValue; }
				});
				current_music_id = musicId;
				SoundHowler.playSound(musicKey);
				TestHarness.assert(await playing(), 'Music is playing inside the launcher');

				window.dispatchEvent(new Event('blur'));
				TestHarness.assert(music.playing(), 'Focus leaving the game frame for the launcher keeps music playing');

				appFocus(false);
				TestHarness.assert(!music.playing(), 'The app losing focus pauses music');

				appFocus(true);
				TestHarness.assert(await playing(), 'The app regaining focus resumes music without a click in the game');

				hiddenValue = true;
				document.dispatchEvent(new Event('visibilitychange'));
				TestHarness.assert(!music.playing(), 'Hiding the app still pauses music');
				hiddenValue = false;
				document.dispatchEvent(new Event('visibilitychange'));
				TestHarness.assert(await playing(), 'Showing the app again resumes music');

				var nextId = musicId + 1;
				var nextKey = 'music_' + nextId;
				var next = SoundHowler.registerSound(nextKey, {
					url: makeBackgroundWavDataUrl(8000, 3),
					preload: false,
					loop: { start: 1000 },
					volume: 30
				});
				next.mute(true);
				var oldTrialData = trial_data;
				trial_data = { music: [null,
					{ id: nextId, volume: 100, loop_start: 1000, name: 'Next Track' },
					{ id: nextId + 1, volume: 100, loop_start: 1000, name: 'Crossfade Track' }
				] };
				appFocus(false);
				playMusic(nextId);
				await new Promise(function(done) { setTimeout(done, 400); });
				var heldAt = next.seek();
				await new Promise(function(done) { setTimeout(done, 400); });
				TestHarness.assert(!next.playing() || Howler.ctx.state !== 'running', 'A track change while unfocused stays silent');
				TestHarness.assert(Math.abs(next.seek() - heldAt) < 0.05, 'A track changed while unfocused does not advance');
				appFocus(true);
				TestHarness.assert(await waitForBackgroundAudio(function() { return next.playing() && !next._playLock && next.seek() > 0.2; }, 5000), 'The new track plays once the app regains focus');
				var fadeId = nextId + 1;
				var fadeKey = 'music_' + fadeId;
				var fade = SoundHowler.registerSound(fadeKey, {
					url: makeBackgroundWavDataUrl(8000, 3),
					preload: false,
					loop: { start: 1000 },
					volume: 30
				});
				fade.mute(true);
				appFocus(false);
				crossfadeMusic(fadeId, false, 100, 100);
				await new Promise(function(done) { setTimeout(done, 400); });
				TestHarness.assert(!fade.playing() && !next.playing(), 'A crossfade while unfocused stays silent');
				appFocus(true);
				TestHarness.assert(await waitForBackgroundAudio(function() { return fade.playing() && !fade._playLock; }, 5000), 'The crossfaded track plays once the app regains focus');
				TestHarness.assert(!next.playing(), 'The track that was faded away does not come back');

				var realPlay = SoundHowler.playSound;
				var effects = 0;
				var textDisplay = new TextDisplay(null, null);
				var blips = 0;
				textDisplay.current_voice_id = 1;
				textDisplay.voices[1] = { play: function() { blips++; } };
				var typeSome = function() {
					textDisplay.timeSinceBlip = 10000;
					return new Promise(function(done) {
						textDisplay.typeText(document.createElement('p'), 'abc', 10, done);
						setTimeout(done, 1500);
					});
				};
				SoundHowler.playSound = function() { effects++; };
				try {
					appFocus(false);
					playSound(1);
					await typeSome();
					TestHarness.assertEqual(effects, 0, 'Sound effects are silent while unfocused');
					TestHarness.assertEqual(blips, 0, 'Text blips are silent while unfocused');
					_appAudioSuspended = false;
					playSound(1);
					await typeSome();
					TestHarness.assertEqual(effects, 1, 'Sound effects play when focused');
					TestHarness.assert(blips > 0, 'Text blips play when focused');
				} finally {
					SoundHowler.playSound = realPlay;
				}

				stopMusic();
				SoundHowler.unloadSound(fadeKey);
				SoundHowler.unloadSound(nextKey);
				trial_data = oldTrialData;

				EngineConfig.set('display.keepPlayingUnfocused', true);
				try {
					SoundHowler.playSound(musicKey);
					current_music_id = musicId;
					TestHarness.assert(await playing(), 'Music plays before leaving the app');
					appFocus(false);
					window.dispatchEvent(new Event('blur'));
					hiddenValue = true;
					document.dispatchEvent(new Event('visibilitychange'));
					TestHarness.assert(music.playing() && !_appAudioSuspended, 'With the setting on, music keeps playing unfocused and hidden');
				} finally {
					hiddenValue = false;
					EngineConfig.set('display.keepPlayingUnfocused', false);
					appFocus(true);
					stopMusic();
				}

				sent.length = 0;
				_requestAppFocus();
				TestHarness.assertEqual(sent.length && sent[0].type, 'aao-app-focus-query', 'The game asks the launcher whether the app has focus');
			} catch (e) {
				TestHarness.assert(false, 'Launcher app focus test threw: ' + e);
			} finally {
				cleanup();
				resolve();
			}
		})();
	});
}
