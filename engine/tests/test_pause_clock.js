"use strict";

function testPauseClock() {
	TestHarness.suite('Pause Clock');
	// A second window keeps its own unwrapped timers, so the test can wait
	// while this page's timers are frozen.
	var frame = document.createElement('iframe');
	frame.style.display = 'none';
	document.body.appendChild(frame);
	function wait(ms) {
		return new Promise(function(done) { frame.contentWindow.setTimeout(done, ms); });
	}

	return (async function() {
		var box = document.createElement('div');
		document.body.appendChild(box);
		var interval = null;
		try {
			var fired = 0, cancelled = 0, late = 0, ticks = 0, frames = 0;
			setTimeout(function(a) { fired += a; }, 200, 1);
			var doomed = setTimeout(function() { cancelled++; }, 100);
			interval = setInterval(function() { ticks++; }, 40);
			var moving = box.animate([{ opacity: 0 }, { opacity: 1 }], 10000);
			var held = box.animate([{ width: '0px' }, { width: '1px' }], 10000);
			held.pause();
			await wait(100 - 60);

			PauseClock.freeze();
			requestAnimationFrame(function() { frames++; });
			setTimeout(function() { late++; }, 0);
			clearTimeout(doomed);
			var ticksAtFreeze = ticks;
			var positionAtFreeze = moving.currentTime;
			await wait(400);
			TestHarness.assertEqual(fired, 0, 'A frozen timeout does not fire');
			TestHarness.assertEqual(ticks, ticksAtFreeze, 'A frozen interval does not tick');
			TestHarness.assertEqual(late, 0, 'A timeout set while frozen waits');
			TestHarness.assertEqual(frames, 0, 'An animation frame requested while frozen waits');
			TestHarness.assertEqual(moving.playState, 'paused', 'A running animation is paused');
			TestHarness.assert(Math.abs(moving.currentTime - positionAtFreeze) < 30, 'The paused animation keeps its position');

			PauseClock.thaw();
			await wait(50);
			TestHarness.assertEqual(fired, 0, 'A thawed timeout still has its remaining time to run');
			TestHarness.assertEqual(late, 1, 'A timeout set while frozen runs after thawing');
			await wait(300);
			TestHarness.assertEqual(fired, 1, 'A thawed timeout fires once with its arguments');
			TestHarness.assertEqual(cancelled, 0, 'A timeout cleared while frozen never fires');
			TestHarness.assert(ticks >= ticksAtFreeze + 3, 'A thawed interval keeps ticking');
			TestHarness.assert(frames === 1, 'A held animation frame runs after thawing');
			TestHarness.assertEqual(moving.playState, 'running', 'The animation runs again');
			TestHarness.assertEqual(held.playState, 'paused', 'An animation paused by the game stays paused');
			clearInterval(interval);
			var stopped = ticks;
			await wait(120);
			TestHarness.assertEqual(ticks, stopped, 'A cleared interval stops');

			PauseClock.freeze();
			PauseClock.thaw();
			PauseClock.freeze();
			PauseClock.thaw();
			await wait(80);
			TestHarness.assertEqual(moving.playState, 'running', 'A freeze right after thawing does not lose the animation');

			var realAgent = Object.getOwnPropertyDescriptor(navigator, 'userAgent');
			Object.defineProperty(navigator, 'userAgent', { configurable: true, get: function() { return 'Mozilla/5.0 (Linux; Android 14; wv)'; } });
			try {
				EngineConfig.set('display.keepPlayingUnfocused', true);
				TestHarness.assert(!PauseClock.canKeepPlaying() && !PauseClock.keepsPlaying(), 'Android has no keep playing option, whatever was saved');
			} finally {
				EngineConfig.set('display.keepPlayingUnfocused', false);
				delete navigator.userAgent;
				if (realAgent) Object.defineProperty(navigator, 'userAgent', realAgent);
			}
			TestHarness.assert(PauseClock.canKeepPlaying(), 'The desktop has the option');

			var source = new EventTarget();
			var doc = new EventTarget();
			doc.hidden = false;
			doc.body = box;
			doc.createElement = document.createElement.bind(document);
			doc.getAnimations = function() { return []; };
			PauseClock.followApp(source, doc);
			var focus = function(value) {
				source.dispatchEvent(new MessageEvent('message', { data: { type: 'aao-app-focus', focused: value } }));
			};
			var hide = function(value) {
				doc.hidden = value;
				doc.dispatchEvent(new Event('visibilitychange'));
			};
			var covered = function() { return !!box.querySelector('.app-paused'); };
			focus(false);
			TestHarness.assert(PauseClock.isFrozen() && covered(), 'Losing app focus freezes and covers the game');
			hide(true);
			hide(false);
			TestHarness.assert(PauseClock.isFrozen(), 'Showing an unfocused app keeps it frozen');
			focus(true);
			TestHarness.assert(!PauseClock.isFrozen() && !covered(), 'Regaining focus resumes and uncovers the game');
			hide(true);
			TestHarness.assert(PauseClock.isFrozen(), 'Hiding the app freezes the game');
			hide(false);
			TestHarness.assert(!PauseClock.isFrozen(), 'Showing a focused app resumes the game');

			var setting = 'display.keepPlayingUnfocused';
			var launcherSays = function(focused, keepPlaying) {
				source.dispatchEvent(new MessageEvent('message', { data: { type: 'aao-app-focus', focused: focused, keepPlaying: keepPlaying } }));
			};
			try {
				launcherSays(false, true);
				TestHarness.assertEqual(EngineConfig.get(setting), true, 'The game takes the launcher setting');
				TestHarness.assert(!PauseClock.isFrozen(), 'The launcher setting applies to the same message');
				launcherSays(false, false);
				TestHarness.assert(PauseClock.isFrozen(), 'Switching it off in the launcher pauses again');
			} finally {
				launcherSays(true, false);
			}
			TestHarness.assertEqual(EngineConfig.get(setting), false, 'Playing on without focus is off by default');
			EngineConfig.set(setting, true);
			try {
				focus(false);
				hide(true);
				TestHarness.assert(!PauseClock.isFrozen() && !covered(), 'With the setting on the game keeps running unfocused and hidden');
				EngineConfig.set(setting, false);
				hide(true);
				TestHarness.assert(PauseClock.isFrozen(), 'With the setting off again it pauses');
			} finally {
				EngineConfig.set(setting, false);
				hide(false);
				focus(true);
			}
		} catch (e) {
			TestHarness.assert(false, 'Pause clock test threw: ' + e);
		} finally {
			if (window.PauseClock) PauseClock.thaw();
			if (interval !== null) clearInterval(interval);
			box.remove();
			frame.remove();
		}
	})();
}
