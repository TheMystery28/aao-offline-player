"use strict";
/*
Ace Attorney Online - Engine configuration system

JSON configuration stored in one place, persisted to localStorage, with live change events.
Targets ES2017: no import/export and no ES2018+ features.
*/

// Module descriptor
Modules.load(new Object({
	name : 'engine_config',
	dependencies : ['engine_events'],
	init : function()
	{
		EngineConfig._init();
	}
}));

// Module internals

var EngineConfig = (function() {
	const STORAGE_KEY = 'aao_engine_config';
	const CONFIG_PATH = 'config/default_config.json';
	// Copy of the stored settings kept in the data folder by the launcher.
	const MIRROR_PATH = 'engine_config.json';

	let defaults = {};
	let config = {};

	// Deep clone a plain object or array without functions or circular references
	function deepClone(obj) {
		if (obj === null || typeof obj !== 'object') return obj;
		if (Array.isArray(obj)) {
			const arr = [];
			for (let i = 0; i < obj.length; i++) {
				arr[i] = deepClone(obj[i]);
			}
			return arr;
		}
		const copy = {};
		const keys = Object.keys(obj);
		for (let i = 0; i < keys.length; i++) {
			copy[keys[i]] = deepClone(obj[keys[i]]);
		}
		return copy;
	}

	// Deep merge source into target, mutating target
	function deepMerge(target, source) {
		if (!source || typeof source !== 'object') return target;
		const keys = Object.keys(source);
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			if (
				source[key] !== null &&
				typeof source[key] === 'object' &&
				!Array.isArray(source[key]) &&
				target[key] !== null &&
				typeof target[key] === 'object' &&
				!Array.isArray(target[key])
			) {
				deepMerge(target[key], source[key]);
			} else {
				target[key] = deepClone(source[key]);
			}
		}
		return target;
	}

	// Walk a dot-separated path through an object
	function getByPath(obj, dotpath) {
		const parts = dotpath.split('.');
		let current = obj;
		for (let i = 0; i < parts.length; i++) {
			if (current === null || current === undefined || typeof current !== 'object') {
				return undefined;
			}
			current = current[parts[i]];
		}
		return current;
	}

	// Set a value at a dot-separated path, creating intermediate objects
	function setByPath(obj, dotpath, value) {
		const parts = dotpath.split('.');
		let current = obj;
		for (let i = 0; i < parts.length - 1; i++) {
			if (current[parts[i]] === undefined || current[parts[i]] === null || typeof current[parts[i]] !== 'object') {
				current[parts[i]] = {};
			}
			current = current[parts[i]];
		}
		current[parts[parts.length - 1]] = value;
	}

	// Rename legacy config keys
	function migrateStorage(parsed) {
		if (parsed.layout && parsed.layout.courtRecordPosition !== undefined) {
			var mapping = { right: '1-2-3', left: '2-1-3', bottom: '12-3' };
			var mapped = mapping[parsed.layout.courtRecordPosition];
			if (mapped) {
				parsed.layout.panelArrangement = mapped;
			}
			delete parsed.layout.courtRecordPosition;
		}
		// Drop keys that no longer exist
		if (parsed.layout) {
			delete parsed.layout.settingsPosition;
			delete parsed.layout.fullWidth;
		}
		// Remove stored keys that aren't present in the current defaults.
		// This clears stale keys left by older versions.
		pruneToDefaults(parsed, defaults, '');
	}

	// Recursively drop keys from obj that are missing in reference.
	// The 'plugins' namespace is protected: plugin config keys are never pruned.
	function pruneToDefaults(obj, reference, currentPath) {
		if (!obj || typeof obj !== 'object' || !reference || typeof reference !== 'object') return;
		var pathPrefix = currentPath ? currentPath + '.' : '';
		var keys = Object.keys(obj);
		for (var i = 0; i < keys.length; i++) {
			var key = keys[i];
			var fullPath = pathPrefix + key;
			// Leave the plugins namespace alone because plugin config is dynamic
			if (fullPath === 'plugins' || fullPath.indexOf('plugins.') === 0) {
				continue;
			}
			if (reference[key] === undefined) {
				delete obj[key];
			} else if (typeof obj[key] === 'object' && !Array.isArray(obj[key]) &&
					   typeof reference[key] === 'object' && !Array.isArray(reference[key])) {
				pruneToDefaults(obj[key], reference[key], fullPath);
			}
		}
	}

	// Settings from the data folder, for a WebView that has none of its own
	function readMirror() {
		try {
			const xhr = new XMLHttpRequest();
			xhr.open('GET', MIRROR_PATH, false);
			xhr.send();
			return xhr.status === 200 ? xhr.responseText : null;
		} catch (e) {
			return null;
		}
	}

	// Load the localStorage overlay
	function loadFromStorage() {
		try {
			const stored = window.localStorage.getItem(STORAGE_KEY) || readMirror();
			if (stored) {
				const parsed = JSON.parse(stored);
				migrateStorage(parsed);
				deepMerge(config, parsed);
			}
		} catch (e) {
			console.warn('[EngineConfig] Failed to load stored settings:', e.message);
		}
	}

	// Store only non-default values in localStorage, and report them to the launcher
	function saveToStorage() {
		try {
			const diff = getDiff(defaults, config);
			const json = JSON.stringify(diff || {});
			if (diff && Object.keys(diff).length > 0) {
				window.localStorage.setItem(STORAGE_KEY, json);
			} else {
				window.localStorage.removeItem(STORAGE_KEY);
			}
			if (window.parent && window.parent !== window) {
				window.parent.postMessage({ type: 'engine_config_changed', data: json }, '*');
			}
		} catch (e) {
			console.warn('[EngineConfig] Failed to save settings:', e.message);
		}
	}

	// Compute the diff object, keeping only keys where config differs from defaults
	function getDiff(base, current) {
		if (base === current) return undefined;
		if (base === null || current === null || typeof base !== 'object' || typeof current !== 'object') {
			return deepClone(current);
		}
		if (Array.isArray(base) || Array.isArray(current)) {
			if (JSON.stringify(base) !== JSON.stringify(current)) {
				return deepClone(current);
			}
			return undefined;
		}
		const result = {};
		const keys = Object.keys(current);
		let hasKeys = false;
		for (let i = 0; i < keys.length; i++) {
			const key = keys[i];
			const d = getDiff(base[key], current[key]);
			if (d !== undefined) {
				result[key] = d;
				hasKeys = true;
			}
		}
		return hasKeys ? result : undefined;
	}

	return {
		/**
		 * Initialize by loading defaults with a synchronous XHR and applying the localStorage overlay.
		 * Called by module init.
		 */
		_init: function() {
			try {
				const xhr = new XMLHttpRequest();
				xhr.open('GET', CONFIG_PATH, false); // Synchronous request
				xhr.send();
				if (xhr.status === 200) {
					defaults = JSON.parse(xhr.responseText);
				} else {
					console.error('[EngineConfig] Failed to load defaults: HTTP ' + xhr.status);
					defaults = {};
				}
			} catch (e) {
				console.error('[EngineConfig] Failed to load defaults:', e.message);
				defaults = {};
			}
			config = deepClone(defaults);
			loadFromStorage();
		},

		/**
		 * Read a config value by dot-separated path.
		 * @param {string} dotpath - e.g. 'controls.keyboard.proceed'
		 * @returns {*} The value, or undefined when the path is missing
		 */
		get: function(dotpath) {
			return getByPath(config, dotpath);
		},

		/**
		 * Set a config value, save it to localStorage, and emit config:changed.
		 * @param {string} dotpath - e.g. 'display.mute'
		 * @param {*} value
		 */
		set: function(dotpath, value) {
			const oldValue = getByPath(config, dotpath);
			setByPath(config, dotpath, value);
			saveToStorage();
			EngineEvents.emit('config:changed', {
				path: dotpath,
				value: value,
				oldValue: oldValue
			});
		},

		/**
		 * Reset one config path to its default value, or everything when no path is given.
		 * @param {string} [dotpath] - When omitted, resets the entire config
		 */
		reset: function(dotpath) {
			if (dotpath) {
				const defaultValue = getByPath(defaults, dotpath);
				setByPath(config, dotpath, deepClone(defaultValue));
			} else {
				config = deepClone(defaults);
			}
			saveToStorage();
			EngineEvents.emit('config:changed', {
				path: dotpath || null,
				value: dotpath ? getByPath(config, dotpath) : null,
				oldValue: null
			});
		},

		/**
		 * Return a deep clone of the full config object so callers can't mutate it.
		 * @returns {Object}
		 */
		getAll: function() {
			return deepClone(config);
		},

		/**
		 * Read the default value for a dot-path.
		 * @param {string} dotpath
		 * @returns {*}
		 */
		getDefault: function(dotpath) {
			return getByPath(defaults, dotpath);
		},

		/**
		 * Deep merge a case-specific config overlay without persisting it to localStorage.
		 * Used for config bundled inside .aaocase ZIP files.
		 * @param {Object} caseConfig
		 */
		loadCaseConfig: function(caseConfig) {
			deepMerge(config, caseConfig);
			EngineEvents.emit('config:changed', {
				path: null,
				value: null,
				oldValue: null
			});
		},

		/**
		 * Read resolved plugin params by delegating to EnginePlugins.getPluginParams.
		 * This lets plugins call config.getPluginParams(name).
		 */
		getPluginParams: function(name) {
			if (typeof EnginePlugins !== 'undefined' && EnginePlugins.getPluginParams) {
				return EnginePlugins.getPluginParams(name);
			}
			return {};
		}
	};
})();

// Exported variables


// Exported functions


// End of module
Modules.complete('engine_config');
