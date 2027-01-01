"use strict";
/**
 * Structural tests that check IndexedDB backs game saves.
 * They inspect source code through synchronous XHR.
 */

function testSaveIdbHelperExists() {
	TestHarness.suite('Save IDB: GameSavesDB Helper');

	TestHarness.assert(
		typeof GameSavesDB !== 'undefined',
		'GameSavesDB helper is defined in engine scope'
	);
	if (typeof GameSavesDB !== 'undefined') {
		TestHarness.assertType(GameSavesDB.get, 'function', 'GameSavesDB.get is a function');
		TestHarness.assertType(GameSavesDB.set, 'function', 'GameSavesDB.set is a function');
	}
}

function testSaveIdbPlayerSaveUsesIdb() {
	TestHarness.suite('Save IDB: player_save.js Storage Backend');

	var xhr = new XMLHttpRequest();
	xhr.open('GET', 'Javascript/player_save.js', false);
	xhr.send();
	if (xhr.status !== 200 && xhr.status !== 0) {
		TestHarness.assert(false, 'Could not load player_save.js (status ' + xhr.status + ')');
		return;
	}
	var src = xhr.responseText;

	TestHarness.assert(
		src.indexOf('aao_saves') !== -1,
		'player_save.js uses IndexedDB database "aao_saves"'
	);
	TestHarness.assert(
		src.indexOf('GameSavesDB.set(') !== -1,
		'player_save.js calls GameSavesDB.set() to write saves'
	);
	TestHarness.assert(
		src.indexOf('GameSavesDB.get(') !== -1,
		'player_save.js calls GameSavesDB.get() to read saves'
	);

	var saveStart = src.indexOf("registerEventHandler(save_button, 'click'");
	var saveEnd   = src.indexOf("btnRow.appendChild(save_button)");
	var saveSection = (saveStart !== -1 && saveEnd !== -1) ? src.substring(saveStart, saveEnd) : '';
	TestHarness.assert(
		saveSection.indexOf("localStorage.setItem") === -1,
		'Save button handler does not use localStorage.setItem'
	);

	var autoStart = src.indexOf("event.data.type === 'auto_save'");
	var autoEnd   = src.indexOf("Modules.complete('player_save')");
	var autoSection = (autoStart !== -1 && autoEnd !== -1) ? src.substring(autoStart, autoEnd) : '';
	TestHarness.assert(
		autoSection.indexOf("localStorage.setItem") === -1,
		'Auto-save handler does not use localStorage.setItem'
	);
}

function testSaveIdbBridgeUsesIdb() {
	TestHarness.suite('Save IDB: localstorage_bridge.html Storage Backend');

	var xhr = new XMLHttpRequest();
	xhr.open('GET', 'localstorage_bridge.html', false);
	xhr.send();
	if (xhr.status !== 200 && xhr.status !== 0) {
		TestHarness.assert(false, 'Could not load localstorage_bridge.html (status ' + xhr.status + ')');
		return;
	}
	var src = xhr.responseText;

	TestHarness.assert(
		src.indexOf('indexedDB.open') !== -1,
		'localstorage_bridge.html uses indexedDB.open'
	);
	TestHarness.assert(
		src.indexOf('aao_saves') !== -1,
		'localstorage_bridge.html references "aao_saves" IndexedDB database'
	);
	TestHarness.assert(
		src.indexOf('localStorage.setItem') === -1,
		'localstorage_bridge.html does not use localStorage.setItem'
	);
	TestHarness.assert(
		src.indexOf('localStorage.getItem') === -1,
		'localstorage_bridge.html does not use localStorage.getItem'
	);
}

// Collect what the engine posts to the launcher while fn runs.
function captureLauncherMessages(fn) {
	var messages = [];
	var realParent = window.parent;
	window.parent = { postMessage: function(data) { messages.push(data); } };
	return fn(messages).then(
		function() { window.parent = realParent; return messages; },
		function(e) { window.parent = realParent; throw e; }
	);
}

function readGameSavesDB() {
	return new Promise(function(resolve) {
		GameSavesDB.get(function(raw) { resolve(raw ? JSON.parse(raw) : {}); });
	});
}

function writeGameSavesDB(value) {
	return new Promise(function(resolve) { GameSavesDB.set(JSON.stringify(value), resolve); });
}

function testQuickSaveReachesTheSaveStore() {
	TestHarness.suite('Save IDB: Quick Save');
	var realGetSaveString = window.getSaveString;
	var realTrial = window.trial_information;
	var realStatus = window.player_status;
	var previous;
	window.getSaveString = function() { return '{"quick":true}'; };
	window.trial_information = { id: 424242 };
	window.player_status = { current_frame_index: 1 };
	window.localStorage.removeItem('game_saves');

	return readGameSavesDB().then(function(all) {
		previous = all;
		return captureLauncherMessages(function() {
			document.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyS', key: 's', ctrlKey: true, bubbles: true }));
			return new Promise(function(resolve) { setTimeout(resolve, 300); });
		});
	}).then(function(messages) {
		return readGameSavesDB().then(function(all) {
			var saved = all[424242] ? Object.keys(all[424242]).map(function(k) { return all[424242][k]; }) : [];
			TestHarness.assert(saved.indexOf('{"quick":true}') !== -1, 'Ctrl+S stores the save where the save list reads it');
			TestHarness.assert(
				messages.some(function(m) { return m.type === 'save_data_changed' && m.data.indexOf('424242') !== -1; }),
				'Ctrl+S tells the launcher to back the save up'
			);
		});
	}).then(function() {
		window.getSaveString = realGetSaveString;
		window.trial_information = realTrial;
		window.player_status = realStatus;
		return writeGameSavesDB(previous);
	});
}

function testStrandedQuickSavesAreRecovered() {
	TestHarness.suite('Save IDB: Recover localStorage Saves');
	var previous;
	return readGameSavesDB().then(function(all) {
		previous = all;
		return writeGameSavesDB({ '7': { '100': 'in-store' } });
	}).then(function() {
		window.localStorage.setItem('game_saves', JSON.stringify({ '7': { '100': 'stale', '200': 'stranded' } }));
		return readGameSavesDB();
	}).then(function(all) {
		TestHarness.assertEqual(all['7']['200'], 'stranded', 'a save left in localStorage appears');
		TestHarness.assertEqual(all['7']['100'], 'in-store', 'the stored save is not replaced');
		TestHarness.assertEqual(window.localStorage.getItem('game_saves'), null, 'localStorage is emptied once merged');
		return writeGameSavesDB(previous);
	});
}

function testEngineSettingsAreMirrored() {
	TestHarness.suite('EngineConfig: Data Folder Mirror');
	var stored = window.localStorage.getItem('aao_engine_config');
	var RealXHR = window.XMLHttpRequest;

	return captureLauncherMessages(function() {
		EngineConfig.set('display.fullscreen', true);
		return Promise.resolve();
	}).then(function(messages) {
		TestHarness.assert(
			messages.some(function(m) {
				return m.type === 'engine_config_changed' && JSON.parse(m.data).display.fullscreen === true;
			}),
			'a changed setting is reported to the launcher'
		);

		// A WebView with no settings of its own reads the folder's copy.
		window.localStorage.removeItem('aao_engine_config');
		window.XMLHttpRequest = function() {
			var real = new RealXHR();
			var mirrored = false;
			var fake = {
				open: function(method, url, async) {
					mirrored = url === 'engine_config.json';
					if (!mirrored) real.open(method, url, async);
				},
				send: function() {
					if (mirrored) { fake.status = 200; fake.responseText = '{"display":{"fullscreen":true}}'; return; }
					real.send();
					fake.status = real.status;
					fake.responseText = real.responseText;
				}
			};
			return fake;
		};
		EngineConfig._init();
		window.XMLHttpRequest = RealXHR;
		TestHarness.assertEqual(EngineConfig.get('display.fullscreen'), true, 'settings are restored from the data folder');

		if (stored === null) window.localStorage.removeItem('aao_engine_config');
		else window.localStorage.setItem('aao_engine_config', stored);
		EngineConfig._init();
	});
}
