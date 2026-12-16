"use strict";
/*
Ace Attorney Online - Unified input manager

Input mapping driven by config. Reads bindings from EngineConfig,
handles keyboard events and gamepad polling, and emits input:action/input:release.
Targets ES2017: no import/export and no ES2018+ features.
*/

// Module descriptor
Modules.load(new Object({
	name : 'input_manager',
	dependencies : ['engine_events', 'engine_config', 'input_registry', 'events', 'page_loaded'],
	init : function()
	{
		InputManager._init();
	}
}));

// Module internals

var InputManager = (function() {
	// Reverse lookups from a config value to an action name
	// Keyboard: event.code or event.key maps to an action
	// Gamepad: buttonIndex as a string maps to an action
	let keyboardLookup = {};
	let gamepadLookup = {};

	// Actions that allow key repeat without a pressed guard
	const REPEAT_ACTIONS = {};

	// Track pressed keys so actions don't fire repeatedly
	const pressed = {};

	// Gamepad polling and pressed-button state
	let gamepadPolling = false;
	const gamepadWasPressed = {};

	function buildLookups() {
		keyboardLookup = {};
		gamepadLookup = {};

		const kbConfig = EngineConfig.get('controls.keyboard');
		if (kbConfig) {
			const actions = Object.keys(kbConfig);
			for (let i = 0; i < actions.length; i++) {
				const action = actions[i];
				const keys = kbConfig[action];
				if (Array.isArray(keys)) {
					for (let j = 0; j < keys.length; j++) {
						keyboardLookup[keys[j]] = action;
					}
				}
			}
		}

		const gpConfig = EngineConfig.get('controls.gamepad');
		if (gpConfig) {
			const actions = Object.keys(gpConfig);
			for (let i = 0; i < actions.length; i++) {
				const action = actions[i];
				const buttons = gpConfig[action];
				if (Array.isArray(buttons)) {
					for (let j = 0; j < buttons.length; j++) {
						const btnKey = String(buttons[j]);
						// The first action wins; don't overwrite an existing mapping
						if (!gamepadLookup[btnKey]) {
							gamepadLookup[btnKey] = action;
						}
					}
				}
			}
		}
	}

	// Shared action handlers used by both keyboard and gamepad
	function handleSave() {
		if (typeof getSaveString === 'undefined' || typeof player_status === 'undefined') return;
		if (player_status.current_frame_index === 0) return;
		if (player_status.proceed_timer && !player_status.proceed_timer_met) return;
		if (player_status.proceed_typing && !player_status.proceed_typing_met) return;
		var gs = JSON.parse(window.localStorage.getItem('game_saves')) || {};
		if (!gs[trial_information.id]) gs[trial_information.id] = {};
		var saveStr = getSaveString();
		gs[trial_information.id][(new Date()).getTime()] = saveStr;
		window.localStorage.setItem('game_saves', JSON.stringify(gs));
		EngineEvents.emit('save:created', { saveData: JSON.parse(saveStr) });
		if (typeof refreshSavesList === 'function') refreshSavesList();
	}

	function handleLoadLatest() {
		if (typeof loadSaveString === 'undefined' || typeof player_status === 'undefined') return;
		if (player_status.proceed_timer && !player_status.proceed_timer_met) return;
		if (player_status.proceed_typing && !player_status.proceed_typing_met) return;
		var gs = JSON.parse(window.localStorage.getItem('game_saves'));
		if (!gs) return;
		var latestDate = 0, latestPartId = null, latestStr = null;
		var parts = [trial_information.id];
		if (trial_information.sequence && trial_information.sequence.list) {
			for (var si = 0; si < trial_information.sequence.list.length; si++) {
				parts.push(trial_information.sequence.list[si].id);
			}
		}
		for (var pi = 0; pi < parts.length; pi++) {
			if (!gs[parts[pi]]) continue;
			var dates = Object.keys(gs[parts[pi]]).map(Number);
			for (var di = 0; di < dates.length; di++) {
				if (dates[di] > latestDate) {
					latestDate = dates[di];
					latestPartId = parts[pi];
					latestStr = gs[parts[pi]][String(dates[di])];
				}
			}
		}
		if (!latestStr) return;
		if (latestPartId == trial_information.id) {
			loadSaveString(latestStr);
		} else {
			var url = new URL(window.location.href);
			url.searchParams.set('trial_id', latestPartId);
			url.searchParams.set('save_data', Base64.encode(latestStr));
			window.location.href = url.toString();
		}
	}

	function handleFullscreenToggle() {
		var current = !!EngineConfig.get('display.fullscreen');
		EngineConfig.set('display.fullscreen', !current);
	}

	// Hardcoded shortcuts that config doesn't control
	var HARDCODED_SHORTCUTS = [
		{ ctrl: true, codes: ['KeyD'], key: 'd', handler: function(e) { e.preventDefault(); EngineConfig.reset(); } },
		{ ctrl: true, codes: ['KeyS'], key: 's', handler: function(e) { e.preventDefault(); handleSave(); } },
		{ ctrl: true, codes: ['KeyL'], key: 'l', handler: function(e) { e.preventDefault(); handleLoadLatest(); } },
		{ ctrl: false, codes: ['F11'], key: 'F11', handler: function(e) { e.preventDefault(); handleFullscreenToggle(); } }
	];

	// Gamepad actions handled directly rather than emitted as input:action events
	var GAMEPAD_SPECIAL_ACTIONS = {
		'save': handleSave,
		'loadLatest': handleLoadLatest,
		'fullscreen': handleFullscreenToggle
	};

	function onKeyDown(e) {
		// Always prevent Tab's default so browser focus navigation stays off
		if (e.code === 'Tab' || e.key === 'Tab') {
			e.preventDefault();
		}
		// Check the hardcoded shortcuts
		for (var si = 0; si < HARDCODED_SHORTCUTS.length; si++) {
			var s = HARDCODED_SHORTCUTS[si];
			if (s.ctrl && !e.ctrlKey) continue;
			if (!s.ctrl && e.ctrlKey) continue;
			if (s.codes.indexOf(e.code) !== -1 || e.key === s.key) {
				s.handler(e);
				return;
			}
		}

		// Prefer event.code (physical key), then fall back to event.key (logical key)
		const action = keyboardLookup[e.code] || keyboardLookup[e.key];
		if (!action) return;

		// Block default behavior for mapped keys
		e.preventDefault();

		// Apply the repeat guard; actions in REPEAT_ACTIONS may repeat
		const guardKey = e.code || e.key;
		if (!REPEAT_ACTIONS[action] && pressed[guardKey]) return;
		pressed[guardKey] = true;

		if (InputManager._disabledActions[action]) return;
		EngineEvents.emitCancellable('input:action', { source: 'keyboard', action: action });
	}

	function onKeyUp(e) {
		const guardKey = e.code || e.key;
		delete pressed[guardKey];

		const action = keyboardLookup[e.code] || keyboardLookup[e.key];
		if (action) {
			EngineEvents.emit('input:release', { source: 'keyboard', action: action });
		}
	}

	// Holding Start (button 9) resets settings
	var resetTimer = null;
	var RESET_HOLD_MS = 500;

	function checkGamepadCombos(buttons, gamepadIndex) {
		var startKey = gamepadIndex + '_resetStart';
		if (buttons[9] && buttons[9].pressed) {
			if (!gamepadWasPressed[startKey]) {
				gamepadWasPressed[startKey] = true;
				resetTimer = setTimeout(function() {
					EngineConfig.reset();
					resetTimer = null;
				}, RESET_HOLD_MS);
			}
		} else {
			if (gamepadWasPressed[startKey]) {
				gamepadWasPressed[startKey] = false;
				if (resetTimer) {
					clearTimeout(resetTimer);
					resetTimer = null;
				}
			}
		}
	}

	function pollGamepads() {
		const gamepads = navigator.getGamepads ? navigator.getGamepads() : [];

		for (let g = 0; g < gamepads.length; g++) {
			const gp = gamepads[g];
			if (!gp) continue;

			checkGamepadCombos(gp.buttons, g);

			for (let b = 0; b < gp.buttons.length; b++) {
				const key = g + '_' + b;
				const action = gamepadLookup[String(b)];

				if (gp.buttons[b] && gp.buttons[b].pressed) {
					if (action && !gamepadWasPressed[key]) {
						gamepadWasPressed[key] = true;
						if (InputManager._disabledActions[action]) { /* discarded */ }
						else {
							var specialHandler = GAMEPAD_SPECIAL_ACTIONS[action];
							if (specialHandler) { specialHandler(); }
							else { EngineEvents.emitCancellable('input:action', { source: 'gamepad', action: action }); }
						}
					}
				} else {
					if (gamepadWasPressed[key]) {
						gamepadWasPressed[key] = false;
						if (action) {
							EngineEvents.emit('input:release', { source: 'gamepad', action: action });
						}
					}
				}
			}
		}

		requestAnimationFrame(pollGamepads);
	}

	function startGamepadPolling() {
		if (!gamepadPolling) {
			gamepadPolling = true;
			requestAnimationFrame(pollGamepads);
		}
	}

	return {
		_init: function() {
			buildLookups();

			// Watch config changes to rebuild lookups and sync action toggles
			EngineEvents.on('config:changed', function(data) {
				if (!data.path || data.path.indexOf('controls') === 0) {
					buildLookups();
				}
				if (data.path && data.path.indexOf('features.action') === 0) {
					InputManager.syncActionToggles();
				}
			}, 0, 'engine');

			InputManager.syncActionToggles();

			// Add the hardcoded shortcuts to the controls registry
			InputRegistry.register({ action: 'save', label: 'save', keyboard: 'Ctrl+S', gamepad: 'RT', source: 'engine', module: 'input_manager' });
			InputRegistry.register({ action: 'loadLatest', label: 'load latest', keyboard: 'Ctrl+L', gamepad: 'LT', source: 'engine', module: 'input_manager' });
			InputRegistry.register({ action: 'reset', label: 'reset settings', keyboard: 'Ctrl+D', gamepad: 'Start (hold)', source: 'engine', module: 'input_manager' });
			InputRegistry.register({ action: 'fullscreen', label: 'fullscreen', keyboard: 'F11', gamepad: 'Select', source: 'engine', module: 'input_manager' });

			// Attach keyboard event listeners
			document.addEventListener('keydown', onKeyDown);
			document.addEventListener('keyup', onKeyUp);

			// Start gamepad polling when a gamepad connects
			window.addEventListener('gamepadconnected', function() {
				startGamepadPolling();
			});

			// Start polling immediately when a gamepad is already connected
			if (navigator.getGamepads) {
				const existing = navigator.getGamepads();
				for (let i = 0; i < existing.length; i++) {
					if (existing[i]) {
						startGamepadPolling();
						break;
					}
				}
			}
		},

		/**
		 * Return the current keyboard lookup map for testing and debugging.
		 * @returns {Object} Map of configValue → actionName
		 */
		getKeyboardLookup: function() {
			return keyboardLookup;
		},

		/**
		 * Return the current gamepad lookup map for testing and debugging.
		 * @returns {Object} Map of buttonIndex → actionName
		 */
		getGamepadLookup: function() {
			return gamepadLookup;
		},

		/**
		 * Rebuild the lookup tables from the current config.
		 * Useful after EngineEvents.clear() removes the config:changed listener.
		 */
		rebuildLookups: function() {
			buildLookups();
		},

		/**
		 * Registry for disabled modules, with per-source granularity.
		 * Plugins can disable built-in control modules by name and optionally
		 * limit it to one input source ('keyboard' or 'gamepad').
		 *
		 * disableModule('x')            → disable both sources
		 * disableModule('x', 'keyboard') → disable only keyboard
		 * enableModule('x')             → enable both sources
		 * enableModule('x', 'gamepad')  → enable only gamepad
		 * isModuleDisabled('x')         → true only when BOTH sources are disabled
		 * isModuleDisabled('x', 'keyboard') → true when keyboard is disabled
		 */
		_disabledModules: {},

		disableModule: function(name, source) {
			if (!this._disabledModules[name]) {
				this._disabledModules[name] = { keyboard: false, gamepad: false };
			}
			if (!source) {
				this._disabledModules[name].keyboard = true;
				this._disabledModules[name].gamepad = true;
			} else {
				this._disabledModules[name][source] = true;
			}
			EngineEvents.emit('controls:module:changed', { module: name });
		},

		enableModule: function(name, source) {
			if (!this._disabledModules[name]) return;
			if (!source) {
				delete this._disabledModules[name];
			} else {
				this._disabledModules[name][source] = false;
				if (!this._disabledModules[name].keyboard && !this._disabledModules[name].gamepad) {
					delete this._disabledModules[name];
				}
			}
			EngineEvents.emit('controls:module:changed', { module: name });
		},

		isModuleDisabled: function(name, source) {
			var entry = this._disabledModules[name];
			if (!entry) return false;
			// Without a source, return true only when BOTH are disabled for legacy compatibility
			if (!source) return entry.keyboard && entry.gamepad;
			return !!entry[source];
		},

		/**
		 * Registry of disabled actions.
		 * onKeyDown and pollGamepads drop actions disabled here
		 * before emitting any event.
		 */
		_disabledActions: {},

		disableAction: function(name) {
			this._disabledActions[name] = true;
			EngineEvents.emit('controls:action:changed', { action: name, disabled: true });
		},

		enableAction: function(name) {
			delete this._disabledActions[name];
			EngineEvents.emit('controls:action:changed', { action: name, disabled: false });
		},

		isActionDisabled: function(name) {
			return !!this._disabledActions[name];
		},

		/**
		 * Sync action toggles from the EngineConfig features.action* keys.
		 */
		syncActionToggles: function() {
			var map = {
				'features.actionProceed': ['proceed'],
				'features.actionBack': ['back_escape'],
				'features.actionPressPresent': ['press', 'present'],
				'features.actionStatements': ['back', 'forward']
			};
			for (var key in map) {
				var enabled = EngineConfig.get(key);
				var actions = map[key];
				for (var i = 0; i < actions.length; i++) {
					if (enabled === false) this.disableAction(actions[i]);
					else this.enableAction(actions[i]);
				}
			}
		}
	};
})();

// Exported variables


// Exported functions


// End of module
Modules.complete('input_manager');
