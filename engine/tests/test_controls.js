"use strict";
/**
 * Exhaustive regression tests for controls.
 * Covers the whole input pipeline: keydown → InputManager → input:action → keyboard_controls → DOM click.
 */
function testControls() {
	TestHarness.suite('Controls');

	// Confirm the keyboard module is loaded (status 3)
	TestHarness.assertEqual(
		Modules.request_list['keyboard_controls'], 3,
		'Keyboard module is loaded (status 3)'
	);

	// Confirm the gamepad module is loaded (status 3)
	TestHarness.assertEqual(
		Modules.request_list['gamepad_controls'], 3,
		'Gamepad module is loaded (status 3)'
	);

	// Confirm the InputManager module is loaded (status 3)
	TestHarness.assertEqual(
		Modules.request_list['input_manager'], 3,
		'InputManager module is loaded (status 3)'
	);

	// Build a KeyboardEvent with code, key, and keyCode populated.
	// InputManager reads event.code first and falls back to event.key.
	function createKeyEvent(type, code, key, keyCode) {
		var event = new KeyboardEvent(type, {
			code: code,
			key: key,
			keyCode: keyCode,
			which: keyCode,
			bubbles: true,
			cancelable: true
		});
		// Set code/key by hand too, since some browsers ignore the KeyboardEvent init dict
		if (event.code !== code) {
			try { Object.defineProperty(event, 'code', { get: function() { return code; } }); } catch (e) {}
		}
		if (event.key !== key) {
			try { Object.defineProperty(event, 'key', { get: function() { return key; } }); } catch (e) {}
		}
		if (event.keyCode !== keyCode) {
			try { Object.defineProperty(event, 'keyCode', { get: function() { return keyCode; } }); } catch (e) {}
		}
		return event;
	}

	// Record button clicks so the keyboard tests can inspect them
	var clickLog = [];
	function instrumentButton(id) {
		var el = document.getElementById(id);
		if (el) {
			el.addEventListener('click', function() {
				clickLog.push(id);
			});
		}
	}

	// Reveal the proceed button for the tests
	var proceedBtn = document.getElementById('proceed');
	var stmtBack = document.getElementById('statement-backwards');
	var stmtFwd = document.getElementById('statement-forwards');
	var skipFwd = document.getElementById('statement-skip-forwards');

	// Keep the original display styles so they can be restored
	var origProceedDisplay = proceedBtn ? proceedBtn.style.display : '';
	var origBackDisplay = stmtBack ? stmtBack.style.display : '';
	var origFwdDisplay = stmtFwd ? stmtFwd.style.display : '';

	// Show the buttons for testing by overriding both display and visibility from CSS
	if (proceedBtn) { proceedBtn.style.display = 'block'; proceedBtn.style.visibility = 'visible'; }
	if (stmtBack) { stmtBack.style.display = 'block'; stmtBack.style.visibility = 'visible'; }
	if (stmtFwd) { stmtFwd.style.display = 'block'; stmtFwd.style.visibility = 'visible'; }

	// Clear the bottom-screen state class first. During gameplay only ONE action button
	// shows at a time (the class on #screen-bottom picks it). A leftover 'skip'
	// class makes #skip clickable, so clickFirstVisible(['skip','proceed',...])
	// would hit #skip first and never reach #proceed.
	var bottomScreen = document.getElementById('screen-bottom');
	if (bottomScreen) { bottomScreen.className = 'proceed'; }

	instrumentButton('proceed');
	instrumentButton('statement-backwards');
	instrumentButton('statement-forwards');
	instrumentButton('statement-skip-forwards');

	// A simulated Enter keydown clicks the proceed button
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'Enter', 'Enter', 13));
	document.dispatchEvent(createKeyEvent('keyup', 'Enter', 'Enter', 13));
	TestHarness.assert(
		clickLog.indexOf('proceed') > -1,
		'Simulated keydown Enter clicks proceed button (when visible)'
	);

	// A simulated Space keydown clicks the proceed button
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'Space', ' ', 32));
	document.dispatchEvent(createKeyEvent('keyup', 'Space', ' ', 32));
	TestHarness.assert(
		clickLog.indexOf('proceed') > -1,
		'Simulated keydown Space clicks proceed button (when visible)'
	);

	// A simulated Left keydown (keyCode 37) clicks statement-backwards
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'ArrowLeft', 'ArrowLeft', 37));
	document.dispatchEvent(createKeyEvent('keyup', 'ArrowLeft', 'ArrowLeft', 37));
	TestHarness.assert(
		clickLog.indexOf('statement-backwards') > -1,
		'Simulated keydown Left clicks statement-backwards (when visible)'
	);

	// A simulated Right keydown clicks statement-forwards or skip-forwards
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'ArrowRight', 'ArrowRight', 39));
	document.dispatchEvent(createKeyEvent('keyup', 'ArrowRight', 'ArrowRight', 39));
	TestHarness.assert(
		clickLog.indexOf('statement-forwards') > -1 || clickLog.indexOf('statement-skip-forwards') > -1,
		'Simulated keydown Right clicks statement-forwards or statement-skip-forwards (when visible)'
	);

	// Holding Enter doesn't fire twice (pressed guard)
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'Enter', 'Enter', 13));
	document.dispatchEvent(createKeyEvent('keydown', 'Enter', 'Enter', 13)); // key repeats while held
	var enterClicks = clickLog.filter(function(id) { return id === 'proceed'; }).length;
	document.dispatchEvent(createKeyEvent('keyup', 'Enter', 'Enter', 13));
	TestHarness.assertEqual(enterClicks, 1, 'Enter does NOT fire twice when held (pressed guard)');

	// Holding Space doesn't fire twice (pressed guard)
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'Space', ' ', 32));
	document.dispatchEvent(createKeyEvent('keydown', 'Space', ' ', 32)); // key repeats while held
	var spaceClicks = clickLog.filter(function(id) { return id === 'proceed'; }).length;
	document.dispatchEvent(createKeyEvent('keyup', 'Space', ' ', 32));
	TestHarness.assertEqual(spaceClicks, 1, 'Space does NOT fire twice when held (pressed guard)');

	// Holding Left doesn't fire twice
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'ArrowLeft', 'ArrowLeft', 37));
	document.dispatchEvent(createKeyEvent('keydown', 'ArrowLeft', 'ArrowLeft', 37)); // key repeats while held
	var leftClicks = clickLog.filter(function(id) { return id === 'statement-backwards'; }).length;
	document.dispatchEvent(createKeyEvent('keyup', 'ArrowLeft', 'ArrowLeft', 37));
	TestHarness.assertEqual(leftClicks, 1, 'Left does NOT fire twice when held');

	// Holding Right doesn't fire twice
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'ArrowRight', 'ArrowRight', 39));
	document.dispatchEvent(createKeyEvent('keydown', 'ArrowRight', 'ArrowRight', 39)); // key repeats while held
	var rightClicks = clickLog.filter(function(id) {
		return id === 'statement-forwards' || id === 'statement-skip-forwards';
	}).length;
	document.dispatchEvent(createKeyEvent('keyup', 'ArrowRight', 'ArrowRight', 39));
	TestHarness.assertEqual(rightClicks, 1, 'Right does NOT fire twice when held');

	// keyup clears the pressed state for Enter, Space, Left, and Right
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'Enter', 'Enter', 13));
	document.dispatchEvent(createKeyEvent('keyup', 'Enter', 'Enter', 13));
	document.dispatchEvent(createKeyEvent('keydown', 'Enter', 'Enter', 13));
	var resetClicks = clickLog.filter(function(id) { return id === 'proceed'; }).length;
	document.dispatchEvent(createKeyEvent('keyup', 'Enter', 'Enter', 13));
	TestHarness.assertEqual(resetClicks, 2, 'keyup resets pressed state (Enter fires again after keyup)');

	// Hidden buttons (display:none) don't receive keyboard clicks
	if (proceedBtn) { proceedBtn.style.display = 'none'; proceedBtn.style.visibility = 'hidden'; }
	clickLog = [];
	document.dispatchEvent(createKeyEvent('keydown', 'Enter', 'Enter', 13));
	document.dispatchEvent(createKeyEvent('keyup', 'Enter', 'Enter', 13));
	var invisClicks = clickLog.filter(function(id) { return id === 'proceed'; }).length;
	TestHarness.assertEqual(invisClicks, 0, 'Keyboard does not fire when target button is not visible');

	// Put the button display styles back
	if (proceedBtn) { proceedBtn.style.display = origProceedDisplay; proceedBtn.style.visibility = ''; }
	if (stmtBack) { stmtBack.style.display = origBackDisplay; stmtBack.style.visibility = ''; }
	if (stmtFwd) { stmtFwd.style.display = origFwdDisplay; stmtFwd.style.visibility = ''; }

	// Gamepad pollGamepads: check that the module loaded (no device is available for a live gamepad test)
	TestHarness.assert(
		Modules.request_list['gamepad_controls'] === 3,
		'Gamepad pollGamepads is active (module loaded successfully)'
	);
}
