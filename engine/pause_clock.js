"use strict";
/*
Holds the whole game still while the app is not in use.

Loaded before every other script, so that the timers and animation frames of
the engine and of plugins all go through it: while frozen none of them run, and
each resumes with the time it had left. CSS animations and transitions are
paused too. Animated images cannot be paused, so the game is covered instead.
*/
var PauseClock = (function() {
	var nativeSetTimeout = window.setTimeout.bind(window);
	var nativeClearTimeout = window.clearTimeout.bind(window);
	var nativeRequestFrame = window.requestAnimationFrame.bind(window);
	var nativeCancelFrame = window.cancelAnimationFrame.bind(window);
	// Far from the browser's own ids, which may still be in flight.
	var nextId = 1000000000;
	var timers = new Map();
	var frames = new Map();
	var pausedAnimations = [];
	var frozen = false;
	var cover = null;

	function arm(id, timer) {
		timer.due = performance.now() + timer.remaining;
		timer.nativeId = nativeSetTimeout(function() {
			if (timer.period === null) {
				timers.delete(id);
			} else {
				// Re-armed first, so a callback that throws or clears behaves natively.
				timer.remaining = timer.period;
				arm(id, timer);
			}
			if (typeof timer.callback === 'function') timer.callback.apply(window, timer.args);
			else (0, eval)(String(timer.callback));
		}, timer.remaining);
	}

	function addTimer(callback, delay, args, repeats) {
		var id = nextId++;
		var wait = Math.max(0, Number(delay) || 0);
		var timer = { callback: callback, args: args, remaining: wait, period: repeats ? wait : null };
		timers.set(id, timer);
		if (!frozen) arm(id, timer);
		return id;
	}

	function clearTimer(id) {
		var timer = timers.get(id);
		if (!timer) return nativeClearTimeout(id);
		nativeClearTimeout(timer.nativeId);
		timers.delete(id);
	}

	function armFrame(id, frame) {
		frame.nativeId = nativeRequestFrame(function(time) {
			frames.delete(id);
			frame.callback(time);
		});
	}

	window.setTimeout = function(callback, delay) {
		return addTimer(callback, delay, Array.prototype.slice.call(arguments, 2), false);
	};
	window.setInterval = function(callback, delay) {
		return addTimer(callback, delay, Array.prototype.slice.call(arguments, 2), true);
	};
	window.clearTimeout = window.clearInterval = clearTimer;
	window.requestAnimationFrame = function(callback) {
		var id = nextId++;
		var frame = { callback: callback };
		frames.set(id, frame);
		if (!frozen) armFrame(id, frame);
		return id;
	};
	window.cancelAnimationFrame = function(id) {
		var frame = frames.get(id);
		if (!frame) return nativeCancelFrame(id);
		nativeCancelFrame(frame.nativeId);
		frames.delete(id);
	};

	function freeze(doc) {
		if (frozen) return;
		frozen = true;
		var now = performance.now();
		timers.forEach(function(timer) {
			nativeClearTimeout(timer.nativeId);
			timer.remaining = Math.max(0, timer.due - now);
		});
		frames.forEach(function(frame) { nativeCancelFrame(frame.nativeId); });
		var running = (doc || document).getAnimations().filter(function(animation) {
			return animation.playState === 'running';
		});
		running.forEach(function(animation) {
			animation.pause();
			pausedAnimations.push({ animation: animation, time: animation.currentTime });
		});
	}

	function thaw() {
		if (!frozen) return;
		frozen = false;
		nativeRequestFrame(resumeAnimations);
		timers.forEach(function(timer, id) { arm(id, timer); });
		frames.forEach(function(frame, id) { armFrame(id, frame); });
	}

	function resumeAnimations() {
		if (frozen) return;
		var resumed = pausedAnimations;
		pausedAnimations = [];
		resumed.forEach(function(held) {
			if (held.animation.playState === 'paused') held.animation.play();
		});
		// WebKit's animation clock is stale after the page was hidden, so playing
		// skips the time spent away. Put the position back once a frame has passed.
		nativeRequestFrame(function() {
			resumed.forEach(function(held) {
				if (held.animation.playState === 'running') held.animation.currentTime = held.time;
			});
		});
	}

	// The player's choice to have the game carry on while the app is not in use.
	// Read when needed: the settings are loaded after this script.
	// Android has no such choice: the game always pauses when the app is hidden.
	function canKeepPlaying() {
		return !/Android/i.test(navigator.userAgent);
	}

	function keepsPlaying() {
		return canKeepPlaying() && typeof EngineConfig !== 'undefined' && EngineConfig.get('display.keepPlayingUnfocused') === true;
	}

	function showCover(doc, visible) {
		if (!visible) {
			if (cover) cover.remove();
			cover = null;
		} else if (!cover && doc.body) {
			cover = doc.createElement('div');
			cover.className = 'app-paused';
			cover.textContent = '\u275A\u275A';
			cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:#000;color:#fff;display:flex;align-items:center;justify-content:center;font-size:64px;';
			doc.body.appendChild(cover);
		}
	}

	// Follow the launcher's report of the app's focus, and the page visibility.
	function followApp(source, doc) {
		source = source || window;
		doc = doc || document;
		var focused = true;
		function update() {
			var paused = (!focused || doc.hidden) && !keepsPlaying();
			if (paused) freeze(doc);
			else thaw();
			showCover(doc, paused);
		}
		source.addEventListener('message', function(event) {
			if (!event.data || event.data.type !== 'aao-app-focus') return;
			focused = !!event.data.focused;
			if (typeof event.data.keepPlaying === 'boolean' && typeof EngineConfig !== 'undefined'
					&& event.data.keepPlaying !== keepsPlaying()) {
				EngineConfig.set('display.keepPlayingUnfocused', event.data.keepPlaying);
			}
			update();
		});
		doc.addEventListener('visibilitychange', update);
	}

	return {
		freeze: freeze,
		thaw: thaw,
		followApp: followApp,
		keepsPlaying: keepsPlaying,
		canKeepPlaying: canKeepPlaying,
		isFrozen: function() { return frozen; }
	};
})();
