"use strict";
/*
Ace Attorney Online - Player sound loading

*/

// Module descriptor
Modules.load(new Object({
	name : 'player_sound',
	dependencies : ['engine_events', 'trial', 'frame_data', 'sound-howler', 'loading_bar', 'language'],
	init : function()
	{
		if(trial_data)
		{
			// When there is data to preload...
			
			// Create the preload progress bar
			var loading_screen = document.getElementById('screen-loading');
			var sounds_loading_label = document.createElement('p');
			sounds_loading_label.setAttribute('data-locale-content', 'loading_sounds');
			loading_screen.appendChild(sounds_loading_label);
			var sounds_loading = new LoadingBar();
			loading_screen.appendChild(sounds_loading.element);
			translateNode(sounds_loading_label);
			
			// Resume the audio context on the first user interaction, as mobile browsers require.
			// Otherwise audio playback fails quietly on Android WebView, where
			// the AudioContext starts 'suspended' and needs a user gesture.
			if (typeof Howler !== 'undefined' && Howler.ctx && Howler.ctx.state === 'suspended') {
				var resumeAudio = function() {
					Howler.ctx.resume();
					document.removeEventListener('click', resumeAudio, true);
					document.removeEventListener('touchstart', resumeAudio, true);
				};
				document.addEventListener('click', resumeAudio, true);
				document.addEventListener('touchstart', resumeAudio, true);
			}

			// Suspend and resume audio as the app moves to the background and back.
			// On Android, the OS cleans up audio socket connections while the app is backgrounded.
			// If Chromium's renderer writes to the dead socket on resume, it
			// crashes with "ASR: No room in socket buffer: Broken pipe",
			// killing the whole iframe renderer process.
			// The fix is to suspend the AudioContext before backgrounding so nothing writes
			// to the socket, then resume it when the app returns.
			document.addEventListener('visibilitychange', function() {
				if (typeof Howler === 'undefined' || !Howler.ctx) return;
				if (document.hidden) {
					Howler.ctx.suspend();
				} else {
					Howler.ctx.resume();
				}
			});

			// Recover immediately when the app regains focus. Android often kills
			// the <audio> hardware context on any switch away. The heartbeat would
			// catch this eventually, but handling 'focus' recovers at once in the
			// most common Android audio failure case.
			window.addEventListener('focus', function() {
				if(current_music_id && current_music_id != MUSIC_STOP)
				{
					var howl = SoundHowler.getSoundById('music_' + current_music_id);
					if(howl && !howl.playing() && !howl._playLock)
					{
						console.warn('[SOUND] Recovery triggered by window focus');
						_recoverMusic();
					}
				}
			});

			// On Android, audio has to load from the real localhost HTTP server
			// rather than the custom aao:// protocol, because Chromium's shouldInterceptRequest
			// corrupts media Range responses and produces net::ERR_FAILED on <audio>
			// elements (see https://issues.chromium.org/issues/40739128).
			// open_game() injects the audio_port query param on Android only.
			const _audioBase = (function() {
				const match = window.location.search.match(/[?&]audio_port=(\d+)/);
				return match ? "http://localhost:" + match[1] + "/" : "";
			})();
			function _audioUrl(url) {
				if (_audioBase && url.indexOf('://') === -1) {
					return _audioBase + url;
				}
				return url;
			}

			// Register every music file with lazy loading so it streams on demand.
			// The visibilitychange handler above suspends and resumes AudioContext
			// to avoid the Android "Broken pipe" crash across background/foreground transitions.
			const musicList = trial_data.music || [];
			for(let i = 1; i < musicList.length; i++)
			{
				let music = musicList[i];
				if(!music) continue;
				let music_id = 'music_' + music.id;
				if(SoundHowler.getSoundById(music_id)) continue;

				let rawUrl = getMusicUrl(music);
				let url = _audioUrl(rawUrl);
				sounds_loading.addOne();

				let howl;
				try {
					howl = SoundHowler.registerSound(music_id, {
						url: url,
						html5: true,
						preload: false,
						loop: {
							start: music.loop_start
						},
						volume: music.volume
					});
				} catch(e) {
					sounds_loading.failedOne(rawUrl, `Music ID #${music.id}`);
					continue;
				}

				// Surface Howler play errors in Android Logcat.
				// Howler v2.2.4 swallows rejected play() Promises without a message;
				// this log exposes them. state() narrows the cause:
				// 'loading' = network or protocol issue, 'loaded' = OS rejection.
				howl.on('playerror', function(id, msg) {
					console.error('[SOUND] playerror on ' + music_id + ' | state: ' + howl.state() + ' | sound ' + id + ' | ' + msg);
				});

				let failureContext = `Music ID #${music.id}`;
				verifyAudioAsset(rawUrl, url,
					function() { sounds_loading.loadedOne(); },
					function() { sounds_loading.failedOne(rawUrl, failureContext); }
				);
			}
			
			// Preload every sound file
			const soundList = trial_data.sounds || [];
			for(let i = 1; i < soundList.length; i++)
			{
				let sound = soundList[i];
				if(!sound) continue;
				let sound_id = 'sound_' + sound.id;
				if(SoundHowler.getSoundById(sound_id)) continue;

				let rawUrl = getSoundUrl(sound);
				let url = _audioUrl(rawUrl);
				let failureContext = `Sound ID #${sound.id}`;
				sounds_loading.addOne();
				try {
					SoundHowler.registerSound(sound_id, {
						url: url,
						onload: sounds_loading.loadedOne,
						onloaderror: sounds_loading.failedOne.bind(sounds_loading, rawUrl, failureContext),
						volume: sound.volume
					});
				} catch(e) {
					sounds_loading.failedOne(rawUrl, failureContext);
				}
			}
			
			// Load only voices that frames or profiles actually use
			var usedVoices = {};
			const trialFrames = trial_data.frames || [];
			for(var fi = 1; fi < trialFrames.length; fi++)
			{
				var f = trialFrames[fi];
				if(!f) continue;
				// Explicit voice override (anything except VOICE_AUTO=-4)
				if(f.speaker_voice && f.speaker_voice < 0 && f.speaker_voice !== -4)
				{
					usedVoices[-f.speaker_voice] = true;
				}
			}
			// Also check profile default voices, used when a frame has VOICE_AUTO
			const trialProfiles = trial_data.profiles || [];
			for(var pi = 1; pi < trialProfiles.length; pi++)
			{
				var p = trialProfiles[pi];
				if(p && p.voice && p.voice < 0 && p.voice !== -4)
				{
					usedVoices[-p.voice] = true;
				}
			}
			for(let i = 1; i <= 3; i++)
			{
				if(!usedVoices[i]) continue;
				let voice_id = 'voice_-' + i;
				if(SoundHowler.getSoundById(voice_id)) continue;

				let rawUrls = getVoiceUrls(-i);
				let urls = rawUrls.map(_audioUrl);
				let failureUrl = rawUrls[0] || '';
				let failureContext = `Voice ID #${i}`;
				sounds_loading.addOne();
				try {
					SoundHowler.registerSound(voice_id, {
						urls: urls,
						loop: false,
						onload: sounds_loading.loadedOne,
						onloaderror: sounds_loading.failedOne.bind(sounds_loading, failureUrl, failureContext),
						volume: 70
					});
				} catch(e) {
					sounds_loading.failedOne(failureUrl, failureContext);
				}
			}
		}
	}
}));

// Module internals
function verifyAudioAsset(originalUrl, requestUrl, onLoaded, onFailed)
{
	var settled = false;
	var cleanup = null;

	function finish(ok)
	{
		if(settled) return;
		settled = true;
		if(cleanup) {
			cleanup();
			cleanup = null;
		}
		if(ok) onLoaded();
		else onFailed();
	}

	if(!originalUrl || !requestUrl)
	{
		finish(false);
		return;
	}

	var isLocal = originalUrl.indexOf('//') !== 0 && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(originalUrl);
	if(isLocal)
	{
		var xhr = new XMLHttpRequest();
		var xhrTimeout = window.setTimeout(function() {
			try { xhr.abort(); } catch(e) {}
			finish(false);
		}, 15000);
		cleanup = function() {
			window.clearTimeout(xhrTimeout);
		};
		xhr.onload = function() {
			finish(xhr.status >= 200 && xhr.status < 300);
		};
		xhr.onerror = function() { finish(false); };
		xhr.onabort = function() { finish(false); };
		xhr.ontimeout = function() { finish(false); };
		try {
			xhr.open('GET', requestUrl, true);
			xhr.setRequestHeader('Range', 'bytes=0-0');
			xhr.send();
		} catch(e) {
			finish(false);
		}
		return;
	}

	var audio = new Audio();
	var audioTimeout = window.setTimeout(function() {
		finish(false);
	}, 15000);
	cleanup = function() {
		window.clearTimeout(audioTimeout);
		audio.onloadedmetadata = null;
		audio.onerror = null;
		try {
			audio.removeAttribute('src');
			audio.load();
		} catch(e) {}
	};
	audio.onloadedmetadata = function() { finish(true); };
	audio.onerror = function() { finish(false); };
	audio.preload = 'metadata';
	try {
		audio.src = requestUrl;
		audio.load();
	} catch(e) {
		finish(false);
	}
}

var current_music_id;
var _musicPositionCache = 0;
var _musicPositionRAF = null;
var _musicDeadFrames = 0;
var _recoveryAttempts = 0;

// Heartbeat: cache the music position on each animation frame while playing
// and detect silently dead audio on Android so it can recover automatically.
// Caching is necessary because Howler's stop() resets <audio>.currentTime to 0,
// which would leave howl.seek() useless for recovery after silent audio death.
// Dead-audio detection uses Howler's _playLock flag to tell whether
// Howler has finished its play() attempt: when _playLock and playing()
// are both false, the audio has genuinely died.
function _trackMusicPosition()
{
	if(current_music_id && current_music_id != MUSIC_STOP)
	{
		var howl = SoundHowler.getSoundById('music_' + current_music_id);
		if(howl && howl.playing())
		{
			// Cache the position for recovery. With no arguments, Howler's seek()
			// reads _sounds[0], which may be a stale stopped node after loop transitions.
			// If seek() yields no positive position, scan _sounds for the actively playing node.
			// This relies on html5: true; Web Audio doesn't use _node.currentTime.
			let pos = howl.seek();
			if(typeof pos !== 'number' || pos <= 0)
			{
				const active = howl._sounds && howl._sounds.find(function(s) {
					return !s._paused && s._node && s._node.currentTime > 0;
				});
				if(active) pos = active._node.currentTime;
			}
			if(typeof pos === 'number' && pos > 0) _musicPositionCache = pos;
			_musicDeadFrames = 0;
			_recoveryAttempts = 0;
		}
		else if(howl && !howl._playLock && !document.hidden && howl.state() === 'loaded')
		{
			// The audio isn't playing, Howler has no pending play() attempt,
			// the app sits in the foreground, and the sound finished loading.
			// Checking state() avoids false positives during initial load
			// (html5 + preload:false gives state='loading' while the file is fetched).
			// The base grace period is 6 frames (~100ms at 60fps), and after 5
			// failed attempts exponential backoff caps at 96 frames (~1.6s).
			var gracePeriod = 6;
			if(_recoveryAttempts > 5)
			{
				gracePeriod = 6 * Math.pow(2, Math.min(_recoveryAttempts - 5, 4));
			}
			_musicDeadFrames++;
			if(_musicDeadFrames > gracePeriod)
			{
				_musicDeadFrames = 0;
				_recoverMusic();
			}
		}
	}
	_musicPositionRAF = requestAnimationFrame(_trackMusicPosition);
}

function _recoverMusic()
{
	_recoveryAttempts++;
	var music_id = current_music_id;
	var pos = _musicPositionCache;
	console.warn('[SOUND] Heartbeat recovery (attempt ' + _recoveryAttempts + '): restarting music_' + music_id + ' from ' + pos.toFixed(1) + 's');
	stopMusic(true);
	var howler_id = 'music_' + music_id;
	SoundHowler.setSoundVolume(howler_id, getRowById('music', music_id).volume);
	var playId = SoundHowler.playSound(howler_id);
	if(pos > 0 && typeof playId === 'number')
	{
		var activeHowl = SoundHowler.getSoundById(howler_id);
		if(activeHowl) activeHowl.seek(pos, playId);
	}
	current_music_id = music_id;
	_musicPositionCache = pos;
	if(!_musicPositionRAF) _trackMusicPosition();
}

// Exported variables


// Exported functions
function playSound(sound_id)
{
	SoundHowler.playSound('sound_' + sound_id);
	EngineEvents.emit('sound:play', { soundId: sound_id });
}

function playMusic(music_id)
{
	var howler_id = 'music_' + music_id;
	var needsRestart = (current_music_id != music_id);
	var recoveryPosition = 0;

	// Liveness check: on Android WebView, the <audio> element can die
	// silently (rejected play() Promise, OS audio session kill).
	// Check howl.playing() to detect that and recover from the cached position.
	if(!needsRestart && current_music_id != MUSIC_STOP)
	{
		var howl = SoundHowler.getSoundById(howler_id);
		if(howl && !howl.playing())
		{
			needsRestart = true;
			recoveryPosition = _musicPositionCache;
		}
	}

	if(needsRestart)
	{
		stopMusic();
		// Reset the volume in case a fade changed it.
		SoundHowler.setSoundVolume(howler_id, getRowById('music', music_id).volume);
		var playId = SoundHowler.playSound(howler_id);

		// When recovering a dead track, seek back to the position where it died
		if(recoveryPosition > 0 && typeof playId === 'number')
		{
			var activeHowl = SoundHowler.getSoundById(howler_id);
			if(activeHowl) activeHowl.seek(recoveryPosition, playId);
		}

		current_music_id = music_id;
		_musicPositionCache = recoveryPosition;
		EngineEvents.emit('music:play', { musicId: music_id });

		// Begin position tracking unless it's already running
		if(!_musicPositionRAF) _trackMusicPosition();
	}
}

function crossfadeMusic(to_music_id, same_position, to_volume, duration)
{
	if(current_music_id == to_music_id)
	{
		// Only the volume needs adjusting.
		fadeMusic(to_volume, duration);
	}

	else if(current_music_id == MUSIC_STOP)
	{
		// Fade in music from silence.
		current_music_id = to_music_id;
		SoundHowler.setSoundVolume('music_' + to_music_id, 0);
		SoundHowler.playSound('music_' + to_music_id);
		fadeMusic(to_volume, duration);
	}

	else
	{
		// Crossfade from one track to another.
		var prev_music_id = current_music_id;

		var current_music_obj = SoundHowler.getSoundById('music_' + current_music_id);
		var to_music_obj = SoundHowler.getSoundById('music_' + to_music_id);

		if(!to_music_obj.playing()) 
		{
			to_music_obj.volume(0);
		}

		SoundHowler.fadeSound('music_' + prev_music_id, duration, 0, function()
		{
			SoundHowler.stopSound('music_' + prev_music_id);
		});

		if(same_position) 
		{
			var newPosition = current_music_obj.seek() % to_music_obj.duration();
			var playFromLoop = (to_music_obj._sprite.loop) && (newPosition * 1000 >= to_music_obj._sprite.loop[0]);

			SoundHowler.playSound('music_' + to_music_id, playFromLoop);
			to_music_obj.seek(newPosition);
		}
		else {
			SoundHowler.playSound('music_' + to_music_id);
		}

		var base_volume = getRowById('music', to_music_id).volume;
		var end_volume = base_volume * (to_volume / 100);
		SoundHowler.fadeSound('music_' + to_music_id, duration, end_volume);

		current_music_id = to_music_id;
	}
}

function fadeMusic(to_volume, duration, callback)
{
	if(current_music_id && current_music_id != MUSIC_STOP)
	{
		var base_volume = getRowById('music', current_music_id).volume;
		var end_volume = base_volume * (to_volume / 100);
		SoundHowler.fadeSound('music_' + current_music_id, duration, end_volume, callback);
	}
}

function stopMusic(isRecovery)
{
	SoundHowler.stopSound('music_' + current_music_id);
	current_music_id = MUSIC_STOP;
	_musicPositionCache = 0;
	_musicDeadFrames = 0;
	// Reset recovery attempts only for intentional game-driven stops.
	// Keep the counter during automatic recovery for exponential backoff.
	if(!isRecovery) _recoveryAttempts = 0;
	if(_musicPositionRAF) { cancelAnimationFrame(_musicPositionRAF); _musicPositionRAF = null; }
	EngineEvents.emit('music:stop', {});
}

function stopNonMusicSounds()
{
	for(var i = 0; i < SoundHowler.registeredSounds.length; i++)
	{
		var sid = SoundHowler.registeredSounds[i].id;
		if(sid.indexOf('music_') !== 0)
		{
			SoundHowler.registeredSounds[i].howl.stop();
		}
	}
}

// The "sound player" helpers support a minimal music player.
// Audio evidence in the Court Record currently uses it.
function updateSoundPlayerProgress(sound) {
	position_bar.max = sound.duration();
	position_bar.value = sound.seek();
}

function createSoundPlayer(url, sound_id)
{
	var player = document.createElement('div');
	addClass(player, 'sound_player');
	
	var play_button = document.createElement('button');
	setNodeTextContents(play_button, '▶');
	player.appendChild(play_button);
	
	var pause_button = document.createElement('button');
	setNodeTextContents(pause_button, '▮▮');
	player.appendChild(pause_button);
	
	var position_bar = document.createElement('progress');
	player.appendChild(position_bar);
	
	var sound = SoundHowler.getSoundById(sound_id) || SoundHowler.registerSound(sound_id, {
		url: url
	});
	
	if(sound.seek() > 0)
	{
		updateSoundPlayerProgress(sound);
	}
	else
	{
		position_bar.max = 1;
		position_bar.value = 0;
	}

	var playAndUpdatePositionBar = function(sound) {
		sound.play();
		if(!updateInterval) {
			updateInterval = setInterval(function() {
				updateSoundPlayerProgress(sound);
				if(!sound.playing())
				{
					clearInterval(updateInterval);
					updateInterval = null;
				}
			}, 100);
		}
	}

	// Update the audio position shown by the player every 100 ms.
	registerEventHandler(play_button, 'click', playAndUpdatePositionBar.bind(sound), false);
	registerEventHandler(pause_button, 'click', sound.pause, false);
	registerEventHandler(position_bar, 'click', function(e) {
		var bar_screen_pos = this.getBoundingClientRect();
		var new_ratio_position = (e.screenX - bar_screen_pos.left) / this.clientWidth;
		var new_position = Math.floor(new_ratio_position * position_bar.max);

		sound.seek(new_position);
		playAndUpdatePositionBar(sound);
	}, false);
	
	return player;
}

// End of module
Modules.complete('player_sound');
