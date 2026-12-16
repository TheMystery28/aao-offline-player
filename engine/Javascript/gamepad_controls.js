"use strict";
/*
Ace Attorney Online - Gamepad controls

Listens for input:action events emitted by InputManager and maps action names
to DOM button clicks and court record toggling.
*/

// Module descriptor
Modules.load(new Object({
	name : 'gamepad_controls',
	dependencies : ['engine_events', 'events', 'page_loaded'],
	init : function()
	{
		var proceedIds = ['skip', 'proceed', 'present-center', 'statement-forwards', 'statement-skip-forwards'];
		var backId = 'statement-backwards';
		var forwardIds = ['statement-forwards', 'statement-skip-forwards'];
		var backButtonIds = ['cr-item-check-back', 'back', 'examination-back'];
		var pressIds = ['press'];
		var presentIds = ['present-center', 'present-topright'];

		function isVisible(el) {
			if (!el) return false;
			// Must have layout, meaning not display:none or inside a hidden parent
			// It also must not use visibility:hidden, which keeps layout but blocks clicks
			if (el.offsetWidth === 0 && el.offsetHeight === 0) return false;
			return getComputedStyle(el).visibility !== 'hidden';
		}

		function clickFirstVisible(ids) {
			for (var i = 0; i < ids.length; i++) {
				var el = document.getElementById(ids[i]);
				if (el && isVisible(el)) {
					el.click();
					return true;
				}
			}
			return false;
		}

		function clickById(id) {
			var el = document.getElementById(id);
			if (el && isVisible(el)) {
				el.click();
				return true;
			}
			return false;
		}

		// Listen for input:action events from InputManager
		EngineEvents.on('input:action', function(data) {
			if (InputManager.isModuleDisabled('gamepad_controls', 'gamepad')) return;
			if (data.source !== 'gamepad') return;

			if (data._consumed) return;

			switch (data.action) {
				case 'proceed':
					clickFirstVisible(proceedIds);
					break;
				case 'back':
				case 'backStatement':
					// Try the statement back button first, then back buttons (#back, #examination-back)
					if (!clickById(backId)) {
						clickFirstVisible(backButtonIds);
					}
					break;
				case 'forward':
					clickFirstVisible(forwardIds);
					break;
				case 'press':
					clickFirstVisible(pressIds);
					break;
				case 'present':
					clickFirstVisible(presentIds);
					break;
			}
		}, 0, 'engine');
	}
}));

// End of module
Modules.complete('gamepad_controls');
