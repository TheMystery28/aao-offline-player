"use strict";
/**
 * Regression tests for InputManager.
 * IMPORTANT: Do NOT call EngineEvents.clear() in these tests, since it would remove
 * InputManager's internal config:changed listener. Use targeted on/off calls instead.
 */
function testInputManager() {
	TestHarness.suite('InputManager');

	// Clear stale localStorage from earlier test runs, then rebuild the lookups
	window.localStorage.removeItem('aao_engine_config');
	EngineConfig.reset();
	EngineConfig._init();
	InputManager.rebuildLookups();

	// Build a KeyboardEvent with code and key reliably populated
	function makeKeyEvent(type, code, key, keyCode) {
		var event = new KeyboardEvent(type, {
			code: code, key: key, keyCode: keyCode, bubbles: true, cancelable: true
		});
		if (event.code !== code) {
			try { Object.defineProperty(event, 'code', { get: function() { return code; } }); } catch (e) {}
		}
		if (event.key !== key) {
			try { Object.defineProperty(event, 'key', { get: function() { return key; } }); } catch (e) {}
		}
		return event;
	}

	// The module is loaded
	TestHarness.assertEqual(
		Modules.request_list['input_manager'], 3,
		'input_manager module is loaded (status 3)'
	);

	// InputManager is exposed globally with the expected API
	TestHarness.assertDefined(InputManager, 'InputManager global is defined');
	TestHarness.assertType(InputManager.getKeyboardLookup, 'function', 'InputManager.getKeyboardLookup is a function');
	TestHarness.assertType(InputManager.getGamepadLookup, 'function', 'InputManager.getGamepadLookup is a function');

	// --- Default config maps the keyboard keys ---
	(function() {
		var lookup = InputManager.getKeyboardLookup();
		TestHarness.assertEqual(lookup['Enter'], 'proceed', 'Default config maps Enter to proceed');
		TestHarness.assertEqual(lookup['Space'], 'proceed', 'Default config maps Space to proceed');
		TestHarness.assertEqual(lookup['KeyQ'], 'press', 'Default config maps KeyQ to press');
		TestHarness.assertEqual(lookup['KeyW'], 'present', 'Default config maps KeyW to present');
		TestHarness.assertEqual(lookup['ArrowLeft'], 'back', 'Default config maps ArrowLeft to back');
		TestHarness.assertEqual(lookup['ArrowRight'], 'forward', 'Default config maps ArrowRight to forward');
		TestHarness.assertEqual(lookup['Tab'], 'crSwitchTab', 'Default config maps Tab to crSwitchTab');
	})();

	// --- Default gamepad buttons map as expected ---
	(function() {
		var lookup = InputManager.getGamepadLookup();
		TestHarness.assertEqual(lookup['0'], 'proceed', 'Default gamepad maps button 0 to proceed');
		TestHarness.assertEqual(lookup['1'], 'back', 'Default gamepad maps button 1 to back');
		TestHarness.assertEqual(lookup['15'], 'forward', 'Default gamepad maps button 15 to forward');
		TestHarness.assertEqual(lookup['3'], 'crSwitchTab', 'Default gamepad maps button 3 (Y) to crSwitchTab');
	})();

	// --- input:action carries the expected data ---
	(function() {
		// Check the lookup before testing emission
		var lookup = InputManager.getKeyboardLookup();
		TestHarness.assertEqual(lookup['Enter'], 'proceed', 'Lookup has Enter→proceed before dispatch test');

		// First confirm that EngineEvents.emit itself reaches a handler
		var directReceived = null;
		var directHandler = function(data) { directReceived = data; };
		EngineEvents.on('input:action', directHandler);
		EngineEvents.emit('input:action', { source: 'test', action: 'test' });
		TestHarness.assert(directReceived !== null, 'Direct EngineEvents.emit reaches handler');
		EngineEvents.off('input:action', directHandler);

		// Now run the whole pipeline: keydown → InputManager → EngineEvents → handler
		var received = null;
		var handler = function(data) { if (data.source === 'keyboard') received = data; };
		EngineEvents.on('input:action', handler);

		document.dispatchEvent(makeKeyEvent('keydown', 'Enter', 'Enter', 13));

		TestHarness.assert(received !== null, 'input:action emitted on mapped keydown');
		if (received) {
			TestHarness.assertEqual(received.source, 'keyboard', 'input:action source is keyboard');
			TestHarness.assertEqual(received.action, 'proceed', 'input:action action is proceed for Enter');
		}

		document.dispatchEvent(makeKeyEvent('keyup', 'Enter', 'Enter', 13));
		EngineEvents.off('input:action', handler);
	})();

	// --- Unmapped keys stay silent ---
	(function() {
		var received = null;
		var handler = function(data) { received = data; };
		EngineEvents.on('input:action', handler);

		document.dispatchEvent(makeKeyEvent('keydown', 'KeyZ', 'z', 90));
		TestHarness.assert(received === null, 'Unmapped key (Z) does not emit input:action');

		document.dispatchEvent(makeKeyEvent('keyup', 'KeyZ', 'z', 90));
		EngineEvents.off('input:action', handler);
	})();

	// --- Changing config remaps keys ---
	(function() {
		// Point proceed at a key that had no mapping
		EngineConfig.set('controls.keyboard.proceed', ['KeyR']);
		// Rebuild by hand, because the EngineEvents tests may have cleared the config:changed listener
		InputManager.rebuildLookups();

		var lookup = InputManager.getKeyboardLookup();
		TestHarness.assertEqual(lookup['KeyR'], 'proceed', 'Config change: KeyR now maps to proceed');
		TestHarness.assertEqual(lookup['Enter'], undefined, 'Config change: Enter no longer maps to proceed');

		// Confirm that KeyR now emits input:action
		var received = null;
		var handler = function(data) { received = data; };
		EngineEvents.on('input:action', handler);

		document.dispatchEvent(makeKeyEvent('keydown', 'KeyR', 'r', 82));
		TestHarness.assert(received !== null, 'Remapped KeyR emits input:action');
		TestHarness.assertEqual(received.action, 'proceed', 'Remapped KeyR action is proceed');

		document.dispatchEvent(makeKeyEvent('keyup', 'KeyR', 'r', 82));
		EngineEvents.off('input:action', handler);

		// Restore the default config and rebuild the lookups
		EngineConfig.reset();
		InputManager.rebuildLookups();
		window.localStorage.removeItem('aao_engine_config');
	})();

	// --- keyup emits input:release ---
	(function() {
		var releaseData = null;
		var handler = function(data) { releaseData = data; };
		EngineEvents.on('input:release', handler);

		document.dispatchEvent(makeKeyEvent('keydown', 'Enter', 'Enter', 13));
		document.dispatchEvent(makeKeyEvent('keyup', 'Enter', 'Enter', 13));

		TestHarness.assert(releaseData !== null, 'input:release emitted on keyup');
		if (releaseData) {
			TestHarness.assertEqual(releaseData.source, 'keyboard', 'input:release source is keyboard');
			TestHarness.assertEqual(releaseData.action, 'proceed', 'input:release action is proceed for Enter');
		}

		EngineEvents.off('input:release', handler);
	})();

	// --- Tab is mapped to crSwitchTab ---
	(function() {
		var lookup = InputManager.getKeyboardLookup();
		TestHarness.assertEqual(lookup['Tab'], 'crSwitchTab', 'Tab key maps to crSwitchTab action');
	})();

	// --- Gamepad Y is mapped to crSwitchTab ---
	(function() {
		var lookup = InputManager.getGamepadLookup();
		TestHarness.assertEqual(lookup['3'], 'crSwitchTab', 'Gamepad button 3 (Y) maps to crSwitchTab');
	})();

	// --- Tab calls preventDefault ---
	(function() {
		var evt = new KeyboardEvent('keydown', { code: 'Tab', key: 'Tab', bubbles: true, cancelable: true });
		document.dispatchEvent(evt);
		TestHarness.assert(evt.defaultPrevented, 'Tab key preventDefault is called');
		// Send the matching keyup to clean up
		document.dispatchEvent(new KeyboardEvent('keyup', { code: 'Tab', key: 'Tab', bubbles: true }));
	})();

	// --- Gamepad save, loadLatest, and fullscreen mappings ---
	(function() {
		var lookup = InputManager.getGamepadLookup();
		TestHarness.assertEqual(lookup['4'], 'press', 'Gamepad button 4 (LB) maps to press');
		TestHarness.assertEqual(lookup['6'], 'loadLatest', 'Gamepad button 6 (LT) maps to loadLatest');
		TestHarness.assertEqual(lookup['7'], 'save', 'Gamepad button 7 (RT) maps to save');
		TestHarness.assertEqual(lookup['8'], 'fullscreen', 'Gamepad button 8 (View) maps to fullscreen');
	})();

	// --- Another unmapped key emits nothing ---
	(function() {
		var received = false;
		var handler = function() { received = true; };
		EngineEvents.on('input:action', handler);
		document.dispatchEvent(makeKeyEvent('keydown', 'F2', 'F2', 113));
		document.dispatchEvent(makeKeyEvent('keyup', 'F2', 'F2', 113));
		TestHarness.assert(!received, 'Unmapped key (F2) does not emit input:action');
		EngineEvents.off('input:action', handler);
	})();

	// --- Repeat guard on held keys ---
	(function() {
		var count = 0;
		var handler = function(data) { if (data.action === 'proceed') count++; };
		EngineEvents.on('input:action', handler);
		document.dispatchEvent(makeKeyEvent('keydown', 'Enter', 'Enter', 13));
		document.dispatchEvent(makeKeyEvent('keydown', 'Enter', 'Enter', 13));
		TestHarness.assertEqual(count, 1, 'Repeat guard: Enter held does not emit twice');
		document.dispatchEvent(makeKeyEvent('keyup', 'Enter', 'Enter', 13));
		EngineEvents.off('input:action', handler);
	})();

	// --- Ctrl plus a non-shortcut key leaves hardcoded shortcuts alone ---
	(function() {
		var configBefore = EngineConfig.get('display.nightMode');
		var ctrlA = makeKeyEvent('keydown', 'KeyA', 'a', 65);
		Object.defineProperty(ctrlA, 'ctrlKey', { value: true });
		document.dispatchEvent(ctrlA);
		var configAfter = EngineConfig.get('display.nightMode');
		TestHarness.assertEqual(configBefore, configAfter, 'Ctrl+A does not trigger any hardcoded shortcut');
		document.dispatchEvent(makeKeyEvent('keyup', 'KeyA', 'a', 65));
	})();
}
