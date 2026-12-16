"use strict";
/*
Ace Attorney Online - Engine event bus

Publish/subscribe bus that decouples engine modules.
Listeners can have namespaces; the 'engine' namespace survives clear().
Targets ES2017: no import/export and no ES2018+ features.
*/

// Module descriptor
Modules.load(new Object({
	name : 'engine_events',
	dependencies : [],
	init : function() {}
}));

// Module internals

var EngineEvents = (function() {
	// Listener map: Map<string, Array<{handler: Function, priority: number, namespace: string|undefined}>>
	const listeners = new Map();

	function getList(event) {
		if (!listeners.has(event)) {
			listeners.set(event, []);
		}
		return listeners.get(event);
	}

	return {
		/**
		 * Add a listener for an event.
		 * @param {string} event - Event name (e.g. 'frame:before')
		 * @param {Function} handler - Callback that receives (data)
		 * @param {number} [priority=0] - Lower numbers run first
		 * @param {string} [namespace] - Listener namespace; 'engine' survives clear().
		 */
		on: function(event, handler, priority, namespace) {
			if (typeof priority === 'undefined') {
				priority = 0;
			}
			const list = getList(event);
			list.push({ handler: handler, priority: priority, namespace: namespace });
			// Sort by ascending priority so lower numbers run first
			list.sort(function(a, b) { return a.priority - b.priority; });
		},

		/**
		 * Remove a listener that was registered earlier.
		 * @param {string} event - Event name
		 * @param {Function} handler - The exact function reference passed to on()
		 */
		off: function(event, handler) {
			if (!listeners.has(event)) return;
			const list = listeners.get(event);
			for (let i = list.length - 1; i >= 0; i--) {
				if (list[i].handler === handler) {
					list.splice(i, 1);
					break;
				}
			}
		},

		/**
		 * Emit an event, calling listeners in priority order.
		 * Individual handler errors are caught and logged, so one crashing handler
		 * doesn't stop the others from running.
		 * @param {string} event - Event name
		 * @param {*} [data] - Payload passed to each handler
		 */
		emit: function(event, data) {
			if (!listeners.has(event)) return;
			const list = listeners.get(event);
			for (let i = 0; i < list.length; i++) {
				try {
					list[i].handler(data);
				} catch (e) {
					console.error('[EngineEvents] Handler error in ' + event +
						(list[i].namespace ? ' (' + list[i].namespace + ')' : '') + ':', e);
				}
			}
		},

		/**
		 * Emit an event that handlers can cancel by calling data.preventDefault().
		 * @param {string} event - Event name
		 * @param {*} [data] - Payload; a preventDefault() method is added
		 * @returns {{cancelled: boolean}}
		 */
		emitCancellable: function(event, data) {
			let cancelled = false;
			if (typeof data === 'undefined' || data === null) {
				data = {};
			}
			data.preventDefault = function() { cancelled = true; };

			if (listeners.has(event)) {
				const list = listeners.get(event);
				for (let i = 0; i < list.length; i++) {
					try {
						list[i].handler(data);
					} catch (e) {
						console.error('[EngineEvents] Handler error in ' + event +
							(list[i].namespace ? ' (' + list[i].namespace + ')' : '') + ':', e);
					}
					if (cancelled) break;
				}
			}

			return { cancelled: cancelled };
		},

		/**
		 * Remove every listener except those in the 'engine' namespace.
		 * Engine-core listeners are protected and survive clear().
		 */
		clear: function() {
			const keys = Array.from(listeners.keys());
			for (let i = 0; i < keys.length; i++) {
				const list = listeners.get(keys[i]);
				const kept = list.filter(function(entry) {
					return entry.namespace === 'engine';
				});
				if (kept.length > 0) {
					listeners.set(keys[i], kept);
				} else {
					listeners.delete(keys[i]);
				}
			}
		},

		/**
		 * Remove every listener in a given namespace.
		 * The 'engine' namespace can't be cleared, so that call does nothing.
		 * @param {string} namespace - The namespace to clear
		 */
		clearNamespace: function(namespace) {
			if (!namespace || namespace === 'engine') return;
			const keys = Array.from(listeners.keys());
			for (let i = 0; i < keys.length; i++) {
				const list = listeners.get(keys[i]);
				const kept = list.filter(function(entry) {
					return entry.namespace !== namespace;
				});
				if (kept.length > 0) {
					listeners.set(keys[i], kept);
				} else {
					listeners.delete(keys[i]);
				}
			}
		}
	};
})();

// Exported variables


// Exported functions


// End of module
Modules.complete('engine_events');
