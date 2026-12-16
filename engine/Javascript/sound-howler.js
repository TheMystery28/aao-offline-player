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

window.SoundHowler = new SoundHowler();

// Exported variables


// Exported functions
function SoundHowler() {
	var self = this;
	self.registeredSounds = [];

	// Private methods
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

	// Public methods
	self.registerSound = function(id, args) {
		// Return the existing sound when one has this id.
		var existing_sound = self.getSoundById(id);
		if(existing_sound) return existing_sound;

		var srcs = [];
		if(args.urls) {
			srcs = args.urls;
		}
		if(args.url){
			srcs.push(args.url);
		}

		var loop, onload_new;
		var useHtml5 = !!args.html5;

		// Looping from a specific start time needs sprites, but sprites aren't
		// supported in HTML5 Audio mode. HTML5 mode therefore uses seek-based
		// looping through the Howl's 'end' event.
		if (args.loop && args.loop.start) {
			if (useHtml5) {
				// HTML5 Audio uses a seek-based loop because sprites don't work there
				var loopStartSec = args.loop.start / 1000;
				onload_new = function() {
					this._loopStart = loopStartSec;
					if (args.onload) args.onload(this);
				};
				loop = false; // Looping is managed manually by the 'end' handler
			} else {
				// Web Audio uses a sprite-based loop, the original behavior
				onload_new = function() {
					this._sprite = {
						intro: [0, args.loop.start],
						loop: [args.loop.start, this._duration * 1000 - args.loop.start, true]
					}
					args.onload(this);
				}
				loop = false;
			}
		} else {
			onload_new = args.onload;
			loop = !!args.loop;
		}

		// Construct the Howl; other arguments can be passed when applicable.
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

		// For HTML5 Audio with loop_start, set up seek-based looping.
		// When the track ends, start a new playback node and seek it to loop_start.
		// IMPORTANT: play() must run BEFORE seek() to avoid a race where seek()
		// mutates the dying node while _ended() is still cleaning it up, which
		// creates two concurrent <audio> elements on Android WebView.
		if (useHtml5 && args.loop && args.loop.start) {
			var loopStartSec = args.loop.start / 1000;
			newHowl.on('end', function() {
				var newId = newHowl.play();
				if (typeof newId === 'number') {
					newHowl.seek(loopStartSec, newId);

					// WORKAROUND for the Howler v2.2.4 _playLock queue leak:
					// While the HTML5 <audio> play() Promise is pending, play()
					// sets _playLock = true, which queues the seek() above instead
					// of running it. Once the Promise resolves, Howler releases
					// the lock without executing queued actions; only internal=true
					// calls _loadQueue() with no event to drain the queue. Force a
					// drain on the next tick: the Promise microtask has resolved
					// by then and _playLock is false, so the queued seek runs normally.
					// Calling _loadQueue() with no event arg runs the first queued
					// action, which for a dedicated music Howl is always our seek.
					setTimeout(function() {
						if (newHowl && newHowl._queue && newHowl._queue.length > 0) {
							newHowl._loadQueue();
						}
					}, 0);
				}
			});
		}

		var newSound = new Object({
			id: id,
			howl: newHowl
		});

		self.registeredSounds.push(newSound);

		return newSound.howl;
	};

	self.playSound = function(id, from_loop)
	{
		var sound = self.getSoundById(id);
		if (sound._sprite.intro) {
			if(from_loop) {
				return sound.play("loop");
			}
			else {
				sound._onend = [
				{ fn:
				  function(x) {
					  sound.play("loop");
					  sound._onend = [];
				  }
				}
				]
				return sound.play("intro");
			}
		} else if (sound !== null) return sound.play();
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
		// Cap volume at 1.0: HTML5 rejects anything higher, and Howler hangs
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
			// Unload the sound, then remove it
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

			if(endFadeCallback !== null)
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

// End of module

