/*
Ace Attorney Online - howler.js sound library loader

*/

// Module descriptor
Modules.load(new Object({
	name : 'sound-howler',
	dependencies : [],
	init : function() {}
}));

// Module internals
includeScript('howler.js/howler.min', false, '', function(){
	Howler.autoSuspend = false;
	Howler.autoUnlock = true;
	Modules.complete('sound-howler');
});

window.SoundHowler = (function() {
	function parseLoopStartSeconds(args) {
		var ms = 0;
		if (args && args.loop && typeof args.loop === 'object') {
			ms = Number(args.loop.start);
			if (!isFinite(ms) || ms < 0) ms = 0;
		}
		return ms / 1000;
	}

	function collectSources(args) {
		var srcs = [];
		if (!args) return srcs;
		if (args.urls) {
			if (Object.prototype.toString.call(args.urls) === '[object Array]') {
				for (var i = 0; i < args.urls.length; i++) {
					if (typeof args.urls[i] === 'string' && args.urls[i]) srcs.push(args.urls[i]);
				}
			} else if (typeof args.urls === 'string' && args.urls) {
				srcs.push(args.urls);
			}
		}
		if (typeof args.url === 'string' && args.url) srcs.push(args.url);
		return srcs;
	}

	function supportsWebAudio() {
		if (typeof Howler === 'undefined' || !Howler.usingWebAudio) return false;
		if (!Howler.ctx) {
			try {
				Howler.volume(Howler.volume());
			} catch (e) {
				return false;
			}
		}
		return !!(Howler.usingWebAudio && Howler.ctx);
	}

	function normalizeLoopPosition(sound, position) {
		var value = Number(position);
		if (!isFinite(value) || value <= 0) return 0;
		var duration = sound.duration();
		if (duration <= 0 || value < duration) return value;
		var loopStart = typeof sound._loopStart === 'number' ? sound._loopStart : 0;
		var loopLength = duration - loopStart;
		if (loopLength <= 0) return 0;
		return loopStart + ((value - duration) % loopLength);
	}

	function SoundHowler() {
		var self = this;
		self.registeredSounds = [];

		self.getSoundIndexById = function(id)
		{
			for(var i = 0; i < self.registeredSounds.length; i++)
			{
				if(self.registeredSounds[i].id == id)
				{
					return i;
				}
			}

			return MUSIC_STOP;
		};

		function isControlledLoop(args) {
			return !!(args && args.loop && typeof args.loop === 'object');
		}

		function releaseIdleLoopBuffers(exceptId) {
			for (var i = 0; i < self.registeredSounds.length; i++) {
				var entry = self.registeredSounds[i];
				if (entry.id !== exceptId && entry.howl && entry.howl._isGaplessLoop && typeof entry.howl.releaseBuffer === 'function') {
					entry.howl.releaseBuffer();
				}
			}
		}

		function createHowlSound(id, args) {
			var srcs = collectSources(args);
			var loop, onload_new;
			var controlledLoop = isControlledLoop(args);
			var useHtml5 = !!args.html5 || controlledLoop;

			if (controlledLoop) {
				var loopStartSec = parseLoopStartSeconds(args);
				onload_new = function() {
					this._loopStart = loopStartSec;
					if (args.onload) args.onload(this);
				};
				loop = false;
			} else {
				onload_new = args.onload;
				loop = !!args.loop;
			}

			var newHowl = new Howl({
				src: srcs,
				volume: args.volume ? Math.min(1.0, args.volume / 100) : 1.0,
				loop: loop,
				html5: useHtml5,
				onload: onload_new ? onload_new : undefined,
				onloaderror: args.onloaderror ? args.onloaderror : undefined,
				onplay: args.onplay ? args.onplay : undefined,
				preload: (args.preload !== undefined) ? args.preload : true
			});

			// Fallback for browsers without Web Audio: HTML5 Audio has no loop points, so restart at loop_start when the track ends.
			if (controlledLoop) {
				var restartGeneration = 0;
				newHowl.on('stop', function() {
					restartGeneration++;
				});
				newHowl.on('end', function(endedId) {
					var generation = ++restartGeneration;
					setTimeout(function() {
						if (generation !== restartGeneration) return;
						if (typeof endedId !== 'number') return;
						newHowl.seek(loopStartSec, endedId);
						if (generation !== restartGeneration) return;
						newHowl.play(endedId);
					}, 0);
				});
			}

			var newSound = new Object({
				id: id,
				howl: newHowl
			});

			self.registeredSounds.push(newSound);
			return newHowl;
		}

		self.registerLoopSound = function(id, args) {
			args = args || {};
			var existing_sound = self.getSoundById(id);
			if(existing_sound) return existing_sound;
			if(!supportsWebAudio()) {
				return createHowlSound(id, args);
			}

			var loopStartSec = parseLoopStartSeconds(args);
			var newHowl = new Howl({
				src: collectSources(args),
				volume: args.volume ? Math.min(1.0, args.volume / 100) : 1.0,
				loop: true,
				loopStart: loopStartSec,
				html5: false,
				onload: args.onload ? args.onload : undefined,
				onloaderror: args.onloaderror ? args.onloaderror : undefined,
				onplay: args.onplay ? args.onplay : undefined,
				preload: (args.preload !== undefined) ? args.preload : true
			});
			newHowl._isGaplessLoop = true;

			self.registeredSounds.push(new Object({
				id: id,
				howl: newHowl
			}));
			return newHowl;
		};

		self.registerSound = function(id, args) {
			args = args || {};
			var existing_sound = self.getSoundById(id);
			if(existing_sound) return existing_sound;
			if (isControlledLoop(args) && supportsWebAudio()) {
				return self.registerLoopSound(id, args);
			}
			return createHowlSound(id, args);
		};

		self.playSound = function(id, from_loop)
		{
			var sound = self.getSoundById(id);
			if (!sound) return null;
			if (from_loop && sound._isGaplessLoop) {
				return self.playLoop(id, Math.max(0, sound._loopStart || 0));
			}
			if (sound._isGaplessLoop) releaseIdleLoopBuffers(id);
			return sound.play();
		};

		self.playLoop = function(id, position)
		{
			var sound = self.getSoundById(id);
			if (!sound) return null;
			if (typeof position === 'number' && isFinite(position)) {
				var target = sound._isGaplessLoop ? normalizeLoopPosition(sound, position) : position;
				if (sound._isGaplessLoop) releaseIdleLoopBuffers(id);
				return sound.playAt(target);
			}
			if (sound._isGaplessLoop) {
				releaseIdleLoopBuffers(id);
				return sound.play();
			}
			return self.playSound(id);
		};

		self.pauseSound = function(id)
		{
			var sound = self.getSoundById(id);
			if (sound !== null) sound.pause();
		};

		self.stopSound = function(id)
		{
			var sound = self.getSoundById(id);
			if (sound !== null) sound.stop();
		};

		self.setSoundVolume = function(id, volume)
		{
			var sound = self.getSoundById(id);
			if (sound !== null) sound.volume(Math.min(1.0, volume / 100));
		};

		self.setSoundPlaybackRate = function(id, rate)
		{
			var sound = self.getSoundById(id);
			if (sound !== null) sound.rate(rate);
		};

		self.unloadSound = function(id)
		{
			var sound_index = self.getSoundIndexById(id);
			if(sound_index != MUSIC_STOP)
			{
				self.registeredSounds[sound_index].howl.unload();
				self.registeredSounds.splice(sound_index, 1);
			}
		};

		self.fadeSound = function(id, duration, to_volume, endFadeCallback)
		{
			var sound = self.getSoundById(id);
			if (sound !== null) {
				var from_volume = sound.volume();
				to_volume = Math.min(1.0, to_volume / 100);

				if(typeof endFadeCallback === 'function')
				{
					sound.once("fade", endFadeCallback);
				}
				sound.fade(from_volume, to_volume, duration);
			}
		};

		self.getSoundById = function(id)
		{
			for(var sound in self.registeredSounds)
			{
				if(self.registeredSounds[sound].id == id)
				{
					return self.registeredSounds[sound].howl;
				}
			}

			return null;
		};
	}

	return new SoundHowler();
})();

// End of module
