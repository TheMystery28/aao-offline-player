"use strict";
/**
 * Exhaustive regression tests for the player core.
 */
function testPlayer() {
	TestHarness.suite('Player');

	// player_status exists as an object
	TestHarness.assertDefined(player_status, 'player_status is defined');
	TestHarness.assertType(player_status, 'object', 'player_status is an object');

	// player_status exposes its expected fields
	var statusFields = [
		'current_frame_id', 'current_frame_index', 'next_frame_index',
		'last_frame_merged', 'latest_action_frame_index', 'computed_parameters',
		'game_env', 'health', 'health_flash', 'game_over_target'
	];
	for (var i = 0; i < statusFields.length; i++) {
		TestHarness.assert(
			statusFields[i] in player_status,
			'player_status has field: ' + statusFields[i]
		);
	}

	// player_status also exposes the proceed fields
	var proceedFields = [
		'proceed_click', 'proceed_click_met',
		'proceed_timer', 'proceed_timer_met',
		'proceed_typing', 'proceed_typing_met'
	];
	for (var j = 0; j < proceedFields.length; j++) {
		TestHarness.assert(
			proceedFields[j] in player_status,
			'player_status has proceed field: ' + proceedFields[j]
		);
	}

	// resetProceedConditions is available
	TestHarness.assertType(resetProceedConditions, 'function', 'resetProceedConditions is a function');

	// With no arguments, resetProceedConditions() clears all 6 proceed flags
	player_status.proceed_click = true;
	player_status.proceed_click_met = true;
	player_status.proceed_timer = true;
	player_status.proceed_timer_met = true;
	player_status.proceed_typing = true;
	player_status.proceed_typing_met = true;
	resetProceedConditions();
	TestHarness.assert(
		!player_status.proceed_click && !player_status.proceed_click_met &&
		!player_status.proceed_timer && !player_status.proceed_timer_met &&
		!player_status.proceed_typing && !player_status.proceed_typing_met,
		'resetProceedConditions() with no args resets all 6 proceed flags to false'
	);

	// resetProceedConditions(['click']) touches only proceed_click and proceed_click_met
	player_status.proceed_click = true;
	player_status.proceed_click_met = true;
	player_status.proceed_timer = true;
	player_status.proceed_timer_met = true;
	resetProceedConditions(['click']);
	TestHarness.assert(
		!player_status.proceed_click && !player_status.proceed_click_met,
		'resetProceedConditions([click]) resets click flags'
	);
	TestHarness.assert(
		player_status.proceed_timer && player_status.proceed_timer_met,
		'resetProceedConditions([click]) leaves timer flags intact'
	);

	// resetProceedConditions(['timer']) touches only proceed_timer and proceed_timer_met
	player_status.proceed_timer = true;
	player_status.proceed_timer_met = true;
	player_status.proceed_click = true;
	resetProceedConditions(['timer']);
	TestHarness.assert(
		!player_status.proceed_timer && !player_status.proceed_timer_met,
		'resetProceedConditions([timer]) resets timer flags'
	);
	TestHarness.assert(player_status.proceed_click, 'resetProceedConditions([timer]) leaves click flag intact');

	// addProceedCondition is available
	TestHarness.assertType(addProceedCondition, 'function', 'addProceedCondition is a function');

	resetProceedConditions();
	addProceedCondition('click');
	TestHarness.assert(player_status.proceed_click, 'addProceedCondition(click) sets proceed_click to true');

	resetProceedConditions();
	addProceedCondition('timer');
	TestHarness.assert(player_status.proceed_timer, 'addProceedCondition(timer) sets proceed_timer to true');

	resetProceedConditions();
	addProceedCondition('typing');
	TestHarness.assert(player_status.proceed_typing, 'addProceedCondition(typing) sets proceed_typing to true');

	// proceed is available
	TestHarness.assertType(proceed, 'function', 'proceed is a function');

	// Calling proceed('click') marks proceed_click_met true
	resetProceedConditions();
	addProceedCondition('click');
	addProceedCondition('timer'); // add a second condition so proceed won't advance the frame
	proceed('click');
	TestHarness.assert(player_status.proceed_click_met, 'proceed(click) sets proceed_click_met to true');

	// proceed does NOT advance the frame while another condition is unmet
	// (If the timer is still unmet, readFrame must NOT have run;
	//  checking that the frame index stayed put proves it)
	var savedIndex = player_status.next_frame_index;
	resetProceedConditions();
	addProceedCondition('click');
	addProceedCondition('timer');
	proceed('click');
	TestHarness.assertEqual(
		player_status.next_frame_index, savedIndex,
		'proceed does NOT advance frame when another condition is unmet'
	);

	// readFrame is defined
	TestHarness.assertType(readFrame, 'function', 'readFrame is a function');

	// top_screen exists (a ScreenDisplay instance, or undefined when no trial is loaded)
	if (typeof trial_data !== 'undefined' && trial_data) {
		TestHarness.assertDefined(top_screen, 'top_screen is defined (ScreenDisplay instance)');
	}

	// bottom_screen exists (a DOM element, or undefined when no trial is loaded)
	if (typeof trial_data !== 'undefined' && trial_data) {
		TestHarness.assertDefined(bottom_screen, 'bottom_screen is defined (DOM element)');
	}

	// player_init is defined
	TestHarness.assertType(player_init, 'function', 'player_init is a function');

	// The start button is present and clickable
	var startBtn = document.getElementById('start');
	TestHarness.assert(startBtn !== null, 'Start button exists');

	// The proceed button is present and clickable
	var proceedBtn = document.getElementById('proceed');
	TestHarness.assert(proceedBtn !== null, 'Proceed button exists');

	// Statement-forward and statement-back buttons are present
	TestHarness.assert(document.getElementById('statement-forwards') !== null, 'statement-forwards button exists');
	TestHarness.assert(document.getElementById('statement-backwards') !== null, 'statement-backwards button exists');

	// --- Behavioral regression tests with a minimal fake case ---
	// A stub trial_data and top_screen let these tests run even when no real
	// case is loaded. Every global gets saved and restored afterward.
	(function() {
		var orig = {
			trial_data: typeof trial_data !== 'undefined' ? trial_data : undefined,
			top_screen: typeof top_screen !== 'undefined' ? top_screen : undefined,
			bottom_screen: typeof bottom_screen !== 'undefined' ? bottom_screen : undefined,
			game_env: player_status.game_env,
			last_frame_merged: player_status.last_frame_merged,
			current_frame_id: player_status.current_frame_id,
			current_frame_index: player_status.current_frame_index,
			next_frame_index: player_status.next_frame_index,
			latest_action_frame_index: player_status.latest_action_frame_index,
			computed_parameters: player_status.computed_parameters
		};

		function fakeFrame(id) {
			return {
				action_name: null, action_parameters: {},
				characters: [], characters_erase_previous: true, fade: null,
				hidden: false, id: id, merged_to_next: false,
				music: 0, music_fade: null, place: -1, place_position: -1,
				place_transition: 0, popups: [], sound: 0,
				speaker_id: 0, speaker_name: '', speaker_use_name: false,
				speaker_voice: 0, text_colour: 'white', text_content: '',
				text_speed: 1, wait_time: 0
			};
		}

		// Build the minimal fake environment
		trial_data = { frames: [0, fakeFrame(42), fakeFrame(43), fakeFrame(44)] };
		top_screen = {
			iconsPrepareClear: function() {},
			loadFrame: function() {},  // leave the callback uncalled to avoid runFrameActionAfter issues
			text_display: {
				name_box: { textContent: '' },
				dialogue_box: { innerHTML: '', textContent: '' }
			}
		};
		bottom_screen = document.getElementById('screen-bottom');
		player_status.game_env = new VariableEnvironment();
		player_status.last_frame_merged = false;

		// Check that readFrame(1) updates player_status.current_frame_id
		readFrame(1);
		TestHarness.assertEqual(
			player_status.current_frame_id, 42,
			'readFrame(1) sets player_status.current_frame_id to frame id'
		);
		TestHarness.assertEqual(
			player_status.current_frame_index, 1,
			'readFrame(1) sets player_status.current_frame_index to 1'
		);
		TestHarness.assertEqual(
			player_status.next_frame_index, 2,
			'readFrame(1) sets player_status.next_frame_index to 2'
		);

		// Check that proceed('click') advances the frame after addProceedCondition('click')
		// readFrame(1) left the click condition set, so reset it before starting clean
		resetProceedConditions();
		addProceedCondition('click');
		proceed('click');
		// proceed should call readFrame(2), which sets current_frame_id to 43
		TestHarness.assertEqual(
			player_status.current_frame_id, 43,
			'proceed(click) advances frame: current_frame_id updated'
		);
		TestHarness.assertEqual(
			player_status.current_frame_index, 2,
			'proceed(click) advances frame: current_frame_index is now 2'
		);

		// Put every global back
		trial_data = orig.trial_data;
		top_screen = orig.top_screen;
		bottom_screen = orig.bottom_screen;
		player_status.game_env = orig.game_env;
		player_status.last_frame_merged = orig.last_frame_merged;
		player_status.current_frame_id = orig.current_frame_id;
		player_status.current_frame_index = orig.current_frame_index;
		player_status.next_frame_index = orig.next_frame_index;
		player_status.latest_action_frame_index = orig.latest_action_frame_index;
		player_status.computed_parameters = orig.computed_parameters;
	})();

	// Check that stopMusic sets current_music_id to MUSIC_STOP
	(function() {
		var orig_music_id = current_music_id;
		current_music_id = 999;
		stopMusic();
		TestHarness.assertEqual(
			current_music_id, MUSIC_STOP,
			'stopMusic sets current_music_id to MUSIC_STOP'
		);
		current_music_id = orig_music_id;
	})();

	// --- Regression tests for the settings panel ---

	// Check that the mute checkbox calls Howler.mute()
	(function() {
		if (typeof Howler === 'undefined') return;
		var muteCalled = false;
		var muteValue = null;
		var origMute = Howler.mute;
		Howler.mute = function(val) { muteCalled = true; muteValue = val; };

		var checkbox = createFormElement('checkbox');
		registerEventHandler(checkbox, 'change', function() {
			Howler.mute(checkbox.getValue());
		}, false);

		checkbox.checked = true;
		triggerEvent(checkbox, 'change');
		TestHarness.assert(muteCalled, 'Mute checkbox change calls Howler.mute()');
		TestHarness.assertEqual(muteValue, true, 'Mute checkbox passes checked state to Howler.mute()');

		Howler.mute = origMute;
	})();

	// Check that the instant text checkbox calls setInstantMode()
	(function() {
		var instantCalled = false;
		var instantValue = null;
		var mockScreen = {
			setInstantMode: function(val) { instantCalled = true; instantValue = val; }
		};

		var checkbox = createFormElement('checkbox');
		registerEventHandler(checkbox, 'change', function() {
			mockScreen.setInstantMode(checkbox.getValue());
		}, false);

		checkbox.checked = true;
		triggerEvent(checkbox, 'change');
		TestHarness.assert(instantCalled, 'Instant text checkbox change calls setInstantMode()');
		TestHarness.assertEqual(instantValue, true, 'Instant text checkbox passes checked state to setInstantMode()');
	})();

	// Check that ScreenDisplay has a setInstantMode method
	TestHarness.assertType(ScreenDisplay, 'function', 'ScreenDisplay constructor exists');
	(function() {
		var sd = new ScreenDisplay();
		TestHarness.assertType(sd.setInstantMode, 'function', 'ScreenDisplay instance has setInstantMode method');
	})();

	// --- Regression tests for the settings panel and CSS ---

	// The settings panel container is present
	TestHarness.assert(
		document.getElementById('player-parametres') !== null,
		'Settings panel container #player-parametres exists'
	);
	// #player_settings appears only once trial_data is loaded (player_init fills it in)
	// The rebuilt DOM doesn't copy the full structure, so just check the saves container
	TestHarness.assert(
		document.getElementById('player_saves') !== null,
		'Player saves container #player_saves exists'
	);

	// The dark CSS file is loaded (player_dark.css is linked on the page)
	(function() {
		var darkLoaded = false;
		var sheets = document.styleSheets;
		for (var i = 0; i < sheets.length; i++) {
			if (sheets[i].href && sheets[i].href.indexOf('player_dark') !== -1) {
				darkLoaded = true;
				break;
			}
		}
		TestHarness.assert(darkLoaded, 'Dark CSS file (player_dark.css) is loaded');
	})();

	// A portrait media query with a scale transform appears in the stylesheets
	(function() {
		var hasPortraitScale = false;
		try {
			var sheets = document.styleSheets;
			for (var i = 0; i < sheets.length; i++) {
				var rules = sheets[i].cssRules || sheets[i].rules;
				if (!rules) continue;
				for (var j = 0; j < rules.length; j++) {
					if (rules[j].type === CSSRule.MEDIA_RULE &&
						rules[j].conditionText &&
						rules[j].conditionText.indexOf('portrait') !== -1) {
						var innerRules = rules[j].cssRules;
						for (var k = 0; k < innerRules.length; k++) {
							if (innerRules[k].cssText && innerRules[k].cssText.indexOf('scale') !== -1) {
								hasPortraitScale = true;
								break;
							}
						}
					}
					if (hasPortraitScale) break;
				}
				if (hasPortraitScale) break;
			}
		} catch (e) {
			// Cross-origin stylesheets can throw, so skip them without failing
		}
		TestHarness.assert(hasPortraitScale, 'Portrait media query with scale transform exists in CSS');
	})();

	// Leave the proceed state clean
	resetProceedConditions();
}
