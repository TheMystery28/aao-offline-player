"use strict";
/*
Ace Attorney Online - Plugin system

Two-phase plugin lifecycle:
1. Plugins call EnginePlugins.register() when they load, storing the descriptor
2. After player:init fires, every registered plugin receives init(config, events, api)

Plugins use the 'plugins.' namespace for config and their plugin name for events.
Targets ES2017: no import/export and no ES2018+ features.
*/

// Module descriptor
Modules.load(new Object({
	name : 'engine_plugins',
	dependencies : ['engine_events', 'engine_config'],
	init : function()
	{
		EnginePlugins._init();
	}
}));

// Module internals

var EnginePlugins = (function() {
	var registry = [];
	var isReady = false;
	var resolvedPluginData = null; // { active: [...], available: [...] } loaded from resolved_plugins.json

	// ============================================================
	// SECTION: Tracked API builder for each plugin
	// ============================================================

	/**
	 * Build a tracked API instance for one plugin.
	 * Destroy automatically undoes tracked operations:
	 *   - api.dom.injectCSS / injectStylesheet / onMediaQuery
	 *   - api.sound.registerSound
	 *   - api.input.onKeyDown / onKeyUp / registerAction
	 *   - api.timers.setInterval / setTimeout / requestAnimationFrame
	 *   - events.on (auto-namespaced via buildTrackedEvents)
	 *
	 * Not tracked automatically (call destroy() yourself if needed):
	 *   - Raw DOM manipulation (appendChild, innerHTML, style changes)
	 *   - Restoring original sounds replaced by registerSound
	 *   - window.addEventListener or other globals not called through the API
	 */
	function buildTrackedApi(pluginName) {
		var _styles = [];
		var _sounds = [];
		var _domListeners = [];
		var _mediaListeners = [];
		var _intervals = [];
		var _timeouts = [];
		var _rafs = [];
		var _disabledModules = [];
		var _eventNs = 'plugin:' + pluginName;

		var api = {
			// --- DOM helpers ---
			dom: {
				query: function(sel) { return document.querySelector(sel); },
				queryAll: function(sel) { return document.querySelectorAll(sel); },
				create: function(tag) { return document.createElement(tag); },
				addClass: typeof addClass === 'function' ? addClass : function() {},
				removeClass: typeof removeClass === 'function' ? removeClass : function() {},
				hasClass: typeof hasClass === 'function' ? hasClass : function() { return false; },
				toggleClass: typeof toggleClass === 'function' ? toggleClass : function() {},
				setClass: typeof setClass === 'function' ? setClass : function() {},
				emptyNode: typeof emptyNode === 'function' ? emptyNode : function() {},
				setNodeTextContents: typeof setNodeTextContents === 'function' ? setNodeTextContents : function() {},
				injectCSS: function(cssText) {
					var style = document.createElement('style');
					style.textContent = cssText;
					document.head.appendChild(style);
					_styles.push(style);
					return {
						element: style,
						remove: function() {
							var idx = _styles.indexOf(style);
							if (idx !== -1) _styles.splice(idx, 1);
							if (style.parentNode) style.parentNode.removeChild(style);
						}
					};
				},
				injectStylesheet: function(href) {
					var link = document.createElement('link');
					link.rel = 'stylesheet';
					link.href = href;
					document.head.appendChild(link);
					_styles.push(link);
					return {
						element: link,
						remove: function() {
							var idx = _styles.indexOf(link);
							if (idx !== -1) _styles.splice(idx, 1);
							if (link.parentNode) link.parentNode.removeChild(link);
						}
					};
				},
				onMediaQuery: function(query, handler) {
					var mql = window.matchMedia(query);
					mql.addEventListener('change', handler);
					_mediaListeners.push({ mql: mql, fn: handler });
					return {
						matches: mql.matches,
						remove: function() {
							mql.removeEventListener('change', handler);
							for (var i = _mediaListeners.length - 1; i >= 0; i--) {
								if (_mediaListeners[i].fn === handler) { _mediaListeners.splice(i, 1); break; }
							}
						}
					};
				}
			},

			// --- Player state and controls ---
			player: {
				readFrame: function(idx) { if (typeof readFrame === 'function') readFrame(idx); },
				proceed: function() { if (typeof proceed === 'function') proceed('click'); },
				getCurrentFrameId: function() { return typeof player_status !== 'undefined' ? player_status.current_frame_id : 0; },
				getCurrentFrameIndex: function() { return typeof player_status !== 'undefined' ? player_status.current_frame_index : 0; },
				getNextFrameIndex: function() { return typeof player_status !== 'undefined' ? player_status.next_frame_index : 0; },
				getStatus: function() { return typeof player_status !== 'undefined' ? player_status : null; },
				getTrialData: function() { return typeof trial_data !== 'undefined' ? trial_data : null; },
				getTrialInfo: function() { return typeof trial_information !== 'undefined' ? trial_information : null; }
			},

			// --- Sound (registerSound/unloadSound are tracked) ---
			sound: {
				playMusic: typeof playMusic === 'function' ? playMusic : function() {},
				stopMusic: typeof stopMusic === 'function' ? stopMusic : function() {},
				playSound: typeof playSound === 'function' ? playSound : function() {},
				fadeMusic: typeof fadeMusic === 'function' ? fadeMusic : function() {},
				crossfadeMusic: typeof crossfadeMusic === 'function' ? crossfadeMusic : function() {},
				registerSound: function(id, options) {
					_sounds.push(id);
					return typeof SoundHowler !== 'undefined' ? SoundHowler.registerSound(id, options) : null;
				},
				unloadSound: function(id) {
					var idx = _sounds.indexOf(id);
					if (idx !== -1) _sounds.splice(idx, 1);
					if (typeof SoundHowler !== 'undefined') SoundHowler.unloadSound(id);
				},
				getSoundById: function(id) {
					return typeof SoundHowler !== 'undefined' ? SoundHowler.getSoundById(id) : null;
				},
				setSoundVolume: function(id, vol) {
					if (typeof SoundHowler !== 'undefined') SoundHowler.setSoundVolume(id, vol);
				},
				mute: function(muted) {
					if (typeof Howler !== 'undefined') Howler.mute(muted);
				},
				isMuted: function() {
					return typeof Howler !== 'undefined' ? Howler._muted : false;
				}
			},

			// --- Court record access ---
			courtRecord: {
				setHidden: typeof setCrElementHidden === 'function' ? setCrElementHidden : function() {},
				refresh: typeof refreshCrElements === 'function' ? refreshCrElements : function() {},
				getElement: function(type, id) {
					return document.getElementById('cr_' + type + '_' + id);
				}
			},

			// --- Custom input actions (auto-tracked) ---
			input: {
				registerAction: function(actionName, handler) {
					var wrapper = function(data) {
						if (data.action === actionName) handler(data);
					};
					EngineEvents.on('input:action', wrapper, 0, _eventNs);
				},
				onKeyDown: function(handler) {
					document.addEventListener('keydown', handler);
					_domListeners.push({ el: document, ev: 'keydown', fn: handler });
				},
				onKeyUp: function(handler) {
					document.addEventListener('keyup', handler);
					_domListeners.push({ el: document, ev: 'keyup', fn: handler });
				},
				offKeyDown: function(handler) {
					document.removeEventListener('keydown', handler);
					for (var i = _domListeners.length - 1; i >= 0; i--) {
						if (_domListeners[i].ev === 'keydown' && _domListeners[i].fn === handler) {
							_domListeners.splice(i, 1); break;
						}
					}
				},
				offKeyUp: function(handler) {
					document.removeEventListener('keyup', handler);
					for (var i = _domListeners.length - 1; i >= 0; i--) {
						if (_domListeners[i].ev === 'keyup' && _domListeners[i].fn === handler) {
							_domListeners.splice(i, 1); break;
						}
					}
				},
				/**
				 * Add a control binding to InputRegistry so it appears
				 * in the settings panel. Tracked, so it is removed on plugin destroy.
				 * @param {Object} entry - { action, label, keyboard, gamepad }
				 */
				registerBinding: function(entry) {
					entry.source = 'plugin:' + pluginName;
					InputRegistry.register(entry);
				},
				unregisterBinding: function(action) {
					InputRegistry.unregister(action, 'plugin:' + pluginName);
				}
			},

			// --- Timers (auto-tracked) ---
			timers: {
				setInterval: function(fn, delay) {
					var id = setInterval(fn, delay);
					_intervals.push(id);
					return id;
				},
				clearInterval: function(id) {
					var idx = _intervals.indexOf(id);
					if (idx !== -1) _intervals.splice(idx, 1);
					clearInterval(id);
				},
				setTimeout: function(fn, delay) {
					var id = setTimeout(function() {
						var idx = _timeouts.indexOf(id);
						if (idx !== -1) _timeouts.splice(idx, 1);
						fn();
					}, delay);
					_timeouts.push(id);
					return id;
				},
				clearTimeout: function(id) {
					var idx = _timeouts.indexOf(id);
					if (idx !== -1) _timeouts.splice(idx, 1);
					clearTimeout(id);
				},
				requestAnimationFrame: function(fn) {
					var id = requestAnimationFrame(function(ts) {
						var idx = _rafs.indexOf(id);
						if (idx !== -1) _rafs.splice(idx, 1);
						fn(ts);
					});
					_rafs.push(id);
					return id;
				},
				cancelAnimationFrame: function(id) {
					var idx = _rafs.indexOf(id);
					if (idx !== -1) _rafs.splice(idx, 1);
					cancelAnimationFrame(id);
				}
			},

			// --- Plugin settings UI ---
			settings: {
				addSection: function(title, controls) {
					var container = document.getElementById('player-parametres');
					if (!container) return null;

					var detailsEl = document.createElement('details');
					detailsEl.setAttribute('data-plugin-section', title);
					var summaryEl = document.createElement('summary');
					summaryEl.textContent = title;
					detailsEl.appendChild(summaryEl);

					var contentDiv = document.createElement('div');
					contentDiv.className = 'settings-section-content';

					if (Array.isArray(controls)) {
						for (var i = 0; i < controls.length; i++) {
							var ctrl = controls[i];
							if (ctrl.type === 'checkbox') {
								var label = document.createElement('label');
								label.className = 'regular_label';
								var cb = document.createElement('input');
								cb.type = 'checkbox';
								cb.checked = !!EngineConfig.get(ctrl.key);
								cb.addEventListener('change', (function(key) {
									return function() { EngineConfig.set(key, this.checked); };
								})(ctrl.key));
								label.appendChild(cb);
								label.appendChild(document.createTextNode(' ' + ctrl.label));
								contentDiv.appendChild(label);
							} else if (ctrl.type === 'slider') {
								var sliderLabel = document.createElement('label');
								sliderLabel.className = 'regular_label';
								var span = document.createElement('span');
								span.textContent = ctrl.label;
								sliderLabel.appendChild(span);
								var slider = document.createElement('input');
								slider.type = 'range';
								slider.min = String(ctrl.min || 0);
								slider.max = String(ctrl.max || 100);
								slider.step = String(ctrl.step || 1);
								var val = EngineConfig.get(ctrl.key);
								slider.value = String(val !== undefined ? val : ctrl.min || 0);
								slider.addEventListener('input', (function(key) {
									return function() { EngineConfig.set(key, parseFloat(this.value)); };
								})(ctrl.key));
								sliderLabel.appendChild(slider);
								contentDiv.appendChild(sliderLabel);
							} else if (ctrl.type === 'select') {
								var selectLabel = document.createElement('label');
								selectLabel.className = 'regular_label';
								var selectSpan = document.createElement('span');
								selectSpan.textContent = ctrl.label;
								selectLabel.appendChild(selectSpan);
								var select = document.createElement('select');
								var opts = ctrl.options || [];
								for (var oi = 0; oi < opts.length; oi++) {
									var opt = document.createElement('option');
									if (typeof opts[oi] === 'object') {
										opt.value = opts[oi].value;
										opt.textContent = opts[oi].label;
									} else {
										opt.value = String(opts[oi]);
										opt.textContent = String(opts[oi]);
									}
									select.appendChild(opt);
								}
								select.value = String(EngineConfig.get(ctrl.key) || '');
								select.addEventListener('change', (function(key) {
									return function() { EngineConfig.set(key, this.value); };
								})(ctrl.key));
								selectLabel.appendChild(select);
								contentDiv.appendChild(selectLabel);
							}
						}
					}

					detailsEl.appendChild(contentDiv);
					container.appendChild(detailsEl);
					return contentDiv;
				},

				removeSection: function(title) {
					var container = document.getElementById('player-parametres');
					if (!container) return;
					var sections = container.querySelectorAll('details[data-plugin-section]');
					for (var i = 0; i < sections.length; i++) {
						if (sections[i].getAttribute('data-plugin-section') === title) {
							sections[i].parentNode.removeChild(sections[i]);
							break;
						}
					}
				}
			},

			// --- Built-in control module controls (tracked) ---
			controls: {
				/**
				 * Disable a built-in control module so it stops handling input.
				 * Modules: 'keyboard_controls', 'gamepad_controls', 'option_navigator', 'courtrecord_navigator'
				 * Optional source: 'keyboard' or 'gamepad' limits the disable to one source.
				 * Tracked, so it re-enables automatically when the plugin is destroyed.
				 */
				disable: function(moduleName, source) {
					InputManager.disableModule(moduleName, source);
					_disabledModules.push({ name: moduleName, source: source || null });
				},
				enable: function(moduleName, source) {
					InputManager.enableModule(moduleName, source);
					for (var di = _disabledModules.length - 1; di >= 0; di--) {
						var dm = _disabledModules[di];
						if (dm.name === moduleName && dm.source === (source || null)) {
							_disabledModules.splice(di, 1);
							break;
						}
					}
				},
				isDisabled: function(moduleName, source) {
					return InputManager.isModuleDisabled(moduleName, source);
				}
			},

			// --- Display engine accessors ---
			display: {
				getTopScreen: function() { return typeof top_screen !== 'undefined' ? top_screen : null; },
				getBottomScreen: function() { return typeof bottom_screen !== 'undefined' ? bottom_screen : null; },
				getScreenDisplay: function() { return typeof top_screen !== 'undefined' ? top_screen : null; }
			}
		};

		// Auto-destroy: undo every tracked operation, each step wrapped in try/catch.
		api._destroy = function() {
			var i;
			for (i = 0; i < _styles.length; i++) {
				try { if (_styles[i].parentNode) _styles[i].parentNode.removeChild(_styles[i]); }
				catch (e) { console.warn('[PluginCleanup] Style removal failed:', e); }
			}
			for (i = 0; i < _sounds.length; i++) {
				try { if (typeof SoundHowler !== 'undefined') SoundHowler.unloadSound(_sounds[i]); }
				catch (e) { console.warn('[PluginCleanup] Sound unload failed:', e); }
			}
			for (i = 0; i < _domListeners.length; i++) {
				try { _domListeners[i].el.removeEventListener(_domListeners[i].ev, _domListeners[i].fn); }
				catch (e) { console.warn('[PluginCleanup] Listener removal failed:', e); }
			}
			for (i = 0; i < _mediaListeners.length; i++) {
				try { _mediaListeners[i].mql.removeEventListener('change', _mediaListeners[i].fn); }
				catch (e) { console.warn('[PluginCleanup] Media listener removal failed:', e); }
			}
			for (i = 0; i < _intervals.length; i++) {
				try { clearInterval(_intervals[i]); } catch (e) {}
			}
			for (i = 0; i < _timeouts.length; i++) {
				try { clearTimeout(_timeouts[i]); } catch (e) {}
			}
			for (i = 0; i < _rafs.length; i++) {
				try { cancelAnimationFrame(_rafs[i]); } catch (e) {}
			}
			try { EngineEvents.clearNamespace(_eventNs); } catch (e) {}
			for (i = 0; i < _disabledModules.length; i++) {
				try { InputManager.enableModule(_disabledModules[i].name, _disabledModules[i].source); } catch (e) {}
			}
			try { InputRegistry.unregisterBySource('plugin:' + pluginName); } catch (e) {}
			_styles = []; _sounds = []; _domListeners = []; _mediaListeners = [];
			_intervals = []; _timeouts = []; _rafs = []; _disabledModules = [];
		};

		return api;
	}

	/**
	 * Build a tracked events wrapper that namespaces listeners automatically.
	 * Passed as the second argument to plugin init() instead of raw EngineEvents.
	 */
	function buildTrackedEvents(pluginName) {
		var ns = 'plugin:' + pluginName;
		return {
			on: function(event, handler, priority, namespace) {
				EngineEvents.on(event, handler, priority, namespace || ns);
			},
			off: function(event, handler) {
				EngineEvents.off(event, handler);
			},
			emit: function(event, data) { EngineEvents.emit(event, data); },
			emitCancellable: function(event, data) { return EngineEvents.emitCancellable(event, data); }
		};
	}

	// ============================================================
	// SECTION: Plugin initialization
	// ============================================================

	function initPlugin(descriptor) {
		if (!descriptor || typeof descriptor.init !== 'function') return;
		try {
			var trackedApi = buildTrackedApi(descriptor.name || 'unnamed');
			var trackedEvents = buildTrackedEvents(descriptor.name || 'unnamed');
			var handle = descriptor.init(EngineConfig, trackedEvents, trackedApi);
			// Destroy runs manual cleanup first if present, then automatic cleanup
			descriptor._handle = {
				destroy: function() {
					if (handle && typeof handle.destroy === 'function') {
						try { handle.destroy(); }
						catch (e) { console.warn('[EnginePlugins] Error in manual destroy:', e); }
					}
					trackedApi._destroy();
				}
			};
		} catch (e) {
			console.error('[EnginePlugins] Plugin "' + (descriptor.name || 'unknown') + '" crashed during init:', e);
		}
	}

	function getResolvedParamsForPlugin(name) {
		if (resolvedPluginData && Array.isArray(resolvedPluginData.active)) {
			for (var i = 0; i < resolvedPluginData.active.length; i++) {
				if (resolvedPluginData.active[i].script && resolvedPluginData.active[i].script.replace('.js', '') === name) {
					return resolvedPluginData.active[i].params || {};
				}
				// Match the filename directly too
				if (resolvedPluginData.active[i].script === name + '.js') {
					return resolvedPluginData.active[i].params || {};
				}
			}
		}
		return {};
	}

	function getPluginParams(name) {
		var result = {};
		// 1. Defaults declared by the plugin
		for (var i = 0; i < registry.length; i++) {
			if (registry[i].name === name && registry[i].params) {
				var keys = Object.keys(registry[i].params);
				for (var k = 0; k < keys.length; k++) {
					if (registry[i].params[keys[k]].default !== undefined) {
						result[keys[k]] = registry[i].params[keys[k]].default;
					}
				}
				break;
			}
		}
		// 2. Resolved params from resolved_plugins.json, overriding defaults
		var resolved = getResolvedParamsForPlugin(name);
		var rKeys = Object.keys(resolved);
		for (var r = 0; r < rKeys.length; r++) {
			result[rKeys[r]] = resolved[rKeys[r]];
		}
		// 3. Session overrides from EngineConfig, the most specific layer
		for (var sk in result) {
			var sessionVal = EngineConfig.get('plugins.' + name + '.params.' + sk);
			if (sessionVal !== undefined && sessionVal !== null) {
				result[sk] = sessionVal;
			}
		}
		return result;
	}

	function reapplyPlugin(desc) {
		if (desc._handle && typeof desc._handle.destroy === 'function') {
			desc._handle.destroy();
			initPlugin(desc);
		}
	}

	function initAllPending() {
		for (var i = 0; i < registry.length; i++) {
			if (!registry[i]._initialized) {
				registry[i]._initialized = true;
				initPlugin(registry[i]);
			}
		}
	}

	// ============================================================
	// SECTION: Plugin settings panel
	// ============================================================

	function buildSettingsPanel(container, beforeElement) {
		if (!container) return null;

		// Remove a previous plugin settings panel if one exists
		var existing = container.querySelector('details[data-plugin-section="__plugins__"]');
		if (existing) existing.parentNode.removeChild(existing);

		var details = document.createElement('details');
		details.setAttribute('data-plugin-section', '__plugins__');
		var summary = document.createElement('summary');
		summary.textContent = 'Plugins';
		details.appendChild(summary);

		var content = document.createElement('div');
		content.className = 'settings-section-content';

		if (registry.length === 0) {
			var emptyMsg = document.createElement('div');
			emptyMsg.style.color = '#888';
			emptyMsg.style.fontSize = '11px';
			emptyMsg.style.padding = '4px 0';
			emptyMsg.textContent = 'No plugins loaded.';
			content.appendChild(emptyMsg);
		} else {
			for (var i = 0; i < registry.length; i++) {
				(function(desc) {
					var label = document.createElement('label');
					label.className = 'regular_label';
					var cb = document.createElement('input');
					cb.type = 'checkbox';
					var configKey = 'plugins.' + desc.name + '.enabled';
					var enabled = EngineConfig.get(configKey);
					cb.checked = (enabled === undefined || enabled === null) ? !desc._disabled : !!enabled;

					cb.addEventListener('change', function() {
						if (cb.checked) {
							EngineConfig.set(configKey, true);
							if (desc._disabled) {
								desc._disabled = false;
								initPlugin(desc);
							}
						} else {
							EngineConfig.set(configKey, false);
							if (desc._handle && typeof desc._handle.destroy === 'function') {
								desc._handle.destroy();
							}
							desc._disabled = true;
						}
					});

					label.appendChild(cb);
					var text = ' ' + (desc.name || 'unnamed');
					if (desc.version) text += ' v' + desc.version;
					label.appendChild(document.createTextNode(text));
					content.appendChild(label);

					// --- Parameter editors ---
					if (desc.params && typeof desc.params === 'object') {
						var paramKeys = Object.keys(desc.params);
						for (var pi = 0; pi < paramKeys.length; pi++) {
							(function(paramKey, paramDef) {
								var resolvedParams = getResolvedParamsForPlugin(desc.name);
								var currentVal = resolvedParams[paramKey];
								if (currentVal === undefined) currentVal = paramDef.default;
								// Check for a session override
								var sessionVal = EngineConfig.get('plugins.' + desc.name + '.params.' + paramKey);
								if (sessionVal !== undefined && sessionVal !== null) currentVal = sessionVal;

								var paramLabel = document.createElement('label');
								paramLabel.className = 'regular_label';
								paramLabel.style.paddingLeft = '20px';
								paramLabel.style.fontSize = '11px';

								var paramSpan = document.createElement('span');
								paramSpan.textContent = (paramDef.label || paramKey) + ': ';
								paramLabel.appendChild(paramSpan);

								var input;
								if (paramDef.type === 'checkbox') {
									input = document.createElement('input');
									input.type = 'checkbox';
									input.checked = !!currentVal;
									input.addEventListener('change', function() {
										EngineConfig.set('plugins.' + desc.name + '.params.' + paramKey, input.checked);
										reapplyPlugin(desc);
									});
								} else if (paramDef.type === 'number') {
									input = document.createElement('input');
									input.type = 'range';
									input.min = String(paramDef.min || 0);
									input.max = String(paramDef.max || 100);
									input.step = String(paramDef.step || 1);
									input.value = String(currentVal);
									var valDisplay = document.createElement('span');
									valDisplay.textContent = ' ' + currentVal;
									valDisplay.style.fontSize = '10px';
									input.addEventListener('input', function() {
										valDisplay.textContent = ' ' + input.value;
										EngineConfig.set('plugins.' + desc.name + '.params.' + paramKey, parseFloat(input.value));
										reapplyPlugin(desc);
									});
									paramLabel.appendChild(input);
									paramLabel.appendChild(valDisplay);
									content.appendChild(paramLabel);
									return; // Already appended earlier
								} else if (paramDef.type === 'select') {
									input = document.createElement('select');
									var opts = paramDef.options || [];
									for (var oi = 0; oi < opts.length; oi++) {
										var opt = document.createElement('option');
										if (typeof opts[oi] === 'object') {
											opt.value = opts[oi].value;
											opt.textContent = opts[oi].label;
										} else {
											opt.value = String(opts[oi]);
											opt.textContent = String(opts[oi]);
										}
										input.appendChild(opt);
									}
									input.value = String(currentVal);
									input.addEventListener('change', function() {
										EngineConfig.set('plugins.' + desc.name + '.params.' + paramKey, input.value);
										reapplyPlugin(desc);
									});
								} else {
									// Plain text
									input = document.createElement('input');
									input.type = 'text';
									input.value = String(currentVal || '');
									input.style.cssText = 'width:120px;font-size:11px;padding:1px 4px;background:rgba(0,0,0,0.3);color:#ddd;border:1px solid rgba(255,255,255,0.15);border-radius:2px;';
									input.addEventListener('change', function() {
										EngineConfig.set('plugins.' + desc.name + '.params.' + paramKey, input.value);
										reapplyPlugin(desc);
									});
								}
								paramLabel.appendChild(input);
								content.appendChild(paramLabel);
							})(paramKeys[pi], desc.params[paramKeys[pi]]);
						}
					}
				})(registry[i]);
			}
		}

		// --- Disabled plugins listed in resolved_plugins.json ---
		if (resolvedPluginData && Array.isArray(resolvedPluginData.available) && resolvedPluginData.available.length > 0) {
			var availHeader = document.createElement('div');
			availHeader.style.cssText = 'font-size:10px;color:#666;margin-top:8px;text-transform:uppercase;letter-spacing:0.04em;';
			availHeader.textContent = 'Available (disabled)';
			content.appendChild(availHeader);

			for (var ai = 0; ai < resolvedPluginData.available.length; ai++) {
				var avail = resolvedPluginData.available[ai];
				var availDiv = document.createElement('div');
				availDiv.style.cssText = 'font-size:11px;color:#555;opacity:0.6;padding:2px 0;';
				availDiv.setAttribute('data-available-plugin', avail.script);
				availDiv.textContent = avail.script + ' — ' + (avail.reason || 'not active for this case');
				content.appendChild(availDiv);
			}
		}

		// --- Attach Code controls ---
		var attachToggle = document.createElement('button');
		attachToggle.textContent = 'Attach Code...';
		attachToggle.style.cssText = 'margin-top:8px;padding:3px 10px;font-size:11px;cursor:pointer;background:rgba(255,255,255,0.08);color:#ccc;border:1px solid rgba(255,255,255,0.15);border-radius:3px;';

		var attachArea = document.createElement('div');
		attachArea.style.display = 'none';

		var detectedName = document.createElement('div');
		detectedName.style.cssText = 'font-size:10px;color:#888;margin-top:4px;min-height:14px;';

		var textarea = document.createElement('textarea');
		textarea.className = 'plugin-attach-textarea';
		textarea.rows = 6;
		textarea.placeholder = '// Paste plugin JS code here...\n// e.g. EnginePlugins.register({ name: "my_plugin", ... })';

		var loadBtn = document.createElement('button');
		loadBtn.textContent = 'Load Plugin';
		loadBtn.style.cssText = 'margin-top:4px;padding:3px 12px;font-size:11px;cursor:pointer;background:rgba(80,140,200,0.3);color:#adf;border:1px solid rgba(80,140,200,0.4);border-radius:3px;';

		attachToggle.addEventListener('click', function() {
			var isOpen = attachArea.style.display !== 'none';
			attachArea.style.display = isOpen ? 'none' : 'block';
			attachToggle.textContent = isOpen ? 'Attach Code...' : 'Hide';
		});

		textarea.addEventListener('input', function() {
			var match = textarea.value.match(/EnginePlugins\.register\s*\(\s*\{[^}]*name\s*:\s*['"]([^'"]+)['"]/);
			if (match) {
				detectedName.textContent = 'Detected: ' + match[1] + '.js';
			} else {
				detectedName.textContent = '';
			}
		});

		loadBtn.addEventListener('click', function() {
			var code = textarea.value.trim();
			if (!code) return;
			try {
				var beforeCount = registry.length;
				(new Function(code))();
				var afterCount = registry.length;
				if (afterCount > beforeCount) {
					var newPlugin = registry[afterCount - 1];
					var detectedFilename = (newPlugin.name || 'unnamed') + '.js';
					console.log('[EnginePlugins] Loaded plugin from paste: ' + (newPlugin.name || 'unnamed'));

					// Send the code to the Rust backend through the postMessage bridge
					if (window.parent && window.parent !== window) {
						var onResponse = function(event) {
							if (event.data && event.data.type === 'aao-attach-code-result') {
								window.removeEventListener('message', onResponse);
								clearTimeout(responseTimeout);
								if (event.data.success) {
									detectedName.textContent = 'Saved: ' + detectedFilename;
									detectedName.style.color = '#8f8';
								} else {
									detectedName.textContent = 'Save failed: ' + (event.data.error || 'unknown');
									detectedName.style.color = '#f88';
								}
								setTimeout(function() { detectedName.style.color = '#888'; }, 3000);
							}
						};
						window.addEventListener('message', onResponse);
						var responseTimeout = setTimeout(function() {
							window.removeEventListener('message', onResponse);
						}, 5000);

						window.parent.postMessage({
							type: 'aao-attach-code',
							code: code,
							filename: detectedFilename,
							caseId: (typeof trial_information !== 'undefined' && trial_information)
								? trial_information.id : null
						}, '*');
					}
				}
				textarea.value = '';
				detectedName.textContent = '';
				attachArea.style.display = 'none';
				attachToggle.textContent = 'Attach Code...';
				buildSettingsPanel(container, beforeElement);
			} catch (e) {
				detectedName.textContent = 'Error: ' + e.message;
				detectedName.style.color = '#f88';
				setTimeout(function() { detectedName.style.color = '#888'; }, 3000);
			}
		});

		attachArea.appendChild(detectedName);
		attachArea.appendChild(textarea);
		attachArea.appendChild(loadBtn);

		content.appendChild(attachToggle);
		content.appendChild(attachArea);

		details.appendChild(content);

		if (beforeElement) {
			container.insertBefore(details, beforeElement);
		} else {
			container.appendChild(details);
		}

		return details;
	}

	// ============================================================
	// SECTION: Plugin loading (global and case)
	// ============================================================

	function loadGlobalPlugins() {
		if (typeof trial_information === 'undefined' || !trial_information) return;

		// Prefer resolved_plugins.json, which Rust writes at play time
		var resolvedUrl = 'case/' + trial_information.id + '/resolved_plugins.json';
		try {
			var rxhr = new XMLHttpRequest();
			rxhr.open('GET', resolvedUrl, false);
			rxhr.send();
			if (rxhr.status === 200) {
				var resolved = JSON.parse(rxhr.responseText);
				resolvedPluginData = resolved;
				var active = resolved.active || [];
				for (var i = 0; i < active.length; i++) {
					var scriptUrl = active[i].source;
					if (!scriptUrl) continue;
					var script = document.createElement('script');
					script.src = scriptUrl;
					script.async = false;
					script.setAttribute('data-plugin-scope', 'global');
					document.head.appendChild(script);
				}
				return; // resolved_plugins.json exists, so skip the old fallback
			}
		} catch (e) {
			// resolved_plugins.json isn't available, so use the fallback
		}

		// Fallback to the old plugins/manifest.json behavior
		var manifestUrl = 'plugins/manifest.json';
		try {
			var xhr = new XMLHttpRequest();
			xhr.open('GET', manifestUrl, false);
			xhr.send();
			if (xhr.status !== 200) return;

			var manifest = JSON.parse(xhr.responseText);
			if (!manifest || !Array.isArray(manifest.scripts)) return;

			var disabledList = Array.isArray(manifest.disabled) ? manifest.disabled : [];
			for (var j = 0; j < manifest.scripts.length; j++) {
				if (disabledList.indexOf(manifest.scripts[j]) !== -1) continue;
				var sUrl = 'plugins/' + manifest.scripts[j];
				var s = document.createElement('script');
				s.src = sUrl;
				s.async = false;
				s.setAttribute('data-plugin-scope', 'global');
				document.head.appendChild(s);
			}
		} catch (e) {
			// No global plugins is fine
		}
	}

	// ============================================================
	// SECTION: Exported API
	// ============================================================

	return {
		_init: function() {
			// Wait for player:init before initializing plugins
			EngineEvents.on('player:init', function() {
				isReady = true;
				loadGlobalPlugins();
				initAllPending();
				// Rebuild the settings panel once plugins load; settings_panel.js created it empty
				setTimeout(function() {
					var container = document.getElementById('player_settings');
					if (!container) return;
					// Use the Controls section as the insertBefore reference
					var allDetails = container.querySelectorAll('details');
					var controlsRef = null;
					for (var k = 0; k < allDetails.length; k++) {
						var s = allDetails[k].querySelector('summary');
						if (s && s.textContent.indexOf('Controls') !== -1) {
							controlsRef = allDetails[k];
							break;
						}
					}
					buildSettingsPanel(container, controlsRef);
				}, 200);
			}, 0, 'engine');
		},

		/**
		 * Register a plugin from your plugin script.
		 * Its init function runs after player:init fires.
		 */
		register: function(descriptor) {
			if (!descriptor || typeof descriptor !== 'object') return;
			if (typeof descriptor.init !== 'function') {
				console.warn('[EnginePlugins] Plugin "' + (descriptor.name || 'unknown') + '" has no init function');
			}
			registry.push(descriptor);

			if (isReady) {
				descriptor._initialized = true;
				initPlugin(descriptor);
			}
		},

		getLoaded: function() {
			var names = [];
			for (var i = 0; i < registry.length; i++) {
				if (registry[i].name) names.push(registry[i].name);
			}
			return names;
		},

		isLoaded: function(name) {
			for (var i = 0; i < registry.length; i++) {
				if (registry[i].name === name) return true;
			}
			return false;
		},

		/** Build a tracked API object, exposed for testing. */
		_buildApi: function() { return buildTrackedApi('__test__'); },

		/** Build the plugin settings panel in a container, ahead of a reference element. */
		buildSettingsPanel: buildSettingsPanel,

		/** Read a plugin's resolved params from the cascade plus session overrides. */
		getPluginParams: getPluginParams,

		/** Read resolved plugin data containing active and available entries. */
		getResolvedData: function() { return resolvedPluginData; }
	};
})();

// Exported variables


// Exported functions


// End of module
Modules.complete('engine_plugins');
