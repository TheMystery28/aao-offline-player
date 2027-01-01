"use strict";
/*
Ace Attorney Online - Player save module

*/

// Module descriptor
Modules.load(new Object({
	name : 'player_save',
	dependencies : ['engine_events', 'objects_diff', 'trial', 'base64', 'var_environments', 'player_sound', 'player_debug', 'nodes', 'events'],
	init : function() { }
}));


// Module internals


// Exported variables
var trial_data_diffs = {};
var trial_data_base_dates = {};


// Exported functions
// IndexedDB wrapper that replaces localStorage for game saves and avoids the 5 MB quota.
var GameSavesDB = (function() {
	var DB_NAME   = 'aao_saves';
	var DB_VERSION = 1;
	var STORE_NAME = 'saves';
	var KEY        = 'game_saves';

	function openDB(callback) {
		var req = indexedDB.open(DB_NAME, DB_VERSION);
		req.onupgradeneeded = function(e) {
			var db = e.target.result;
			if (!db.objectStoreNames.contains(STORE_NAME)) {
				db.createObjectStore(STORE_NAME);
			}
		};
		req.onsuccess = function(e) { callback(null, e.target.result); };
		req.onerror   = function(e) { callback(e.target.error, null); };
	}

	// Move saves left in localStorage (older versions, and quick save until now) into the
	// store, without replacing any, then hand back the merged JSON string.
	function absorbLocalStorage(stored, callback) {
		var legacy = null;
		try { legacy = window.localStorage ? window.localStorage.getItem('game_saves') : null; } catch (ex) {}
		if (!legacy) { callback(stored); return; }
		var merged;
		try {
			var all = stored ? JSON.parse(stored) : {};
			var old = JSON.parse(legacy);
			Object.keys(old).forEach(function(trialId) {
				if (!all[trialId]) all[trialId] = {};
				Object.keys(old[trialId]).forEach(function(date) {
					if (!(date in all[trialId])) all[trialId][date] = old[trialId][date];
				});
			});
			merged = JSON.stringify(all);
		} catch (ex) {
			console.warn('[SAVE] Could not read saves in localStorage:', ex.message);
			callback(stored);
			return;
		}
		set(merged, function(success) {
			if (success) window.localStorage.removeItem('game_saves');
			callback(merged);
		});
	}

	// Read the game_saves JSON string.
	function get(callback) {
		openDB(function(err, db) {
			if (err) { callback(null); return; }
			var tx  = db.transaction(STORE_NAME, 'readonly');
			var req = tx.objectStore(STORE_NAME).get(KEY);
			req.onsuccess = function(e) { absorbLocalStorage(e.target.result || null, callback); };
			req.onerror = function() { callback(null); };
		});
	}

	// Write the game_saves JSON string and always call callback(true/false).
	function set(value, callback) {
		openDB(function(err, db) {
			if (err) { if (callback) callback(false); return; }
			var tx  = db.transaction(STORE_NAME, 'readwrite');
			var req = tx.objectStore(STORE_NAME).put(value, KEY);
			req.onsuccess = function() { if (callback) callback(true); };
			req.onerror   = function() { if (callback) callback(false); };
		});
	}

	return { get: get, set: set };
})();

// Tell the launcher the saves changed so it mirrors them to the data folder.
function reportGameSaves(savesJson)
{
	if (window.parent && window.parent !== window) {
		window.parent.postMessage({ type: 'save_data_changed', data: savesJson }, '*');
	}
}

// Add a save of the current state to a parsed game_saves object and store it.
function addGameSave(gameSaves, done)
{
	if (!gameSaves[trial_information.id]) {
		gameSaves[trial_information.id] = {};
	}
	var saveStr = getSaveString();
	gameSaves[trial_information.id][(new Date()).getTime()] = saveStr;
	var savesJson = JSON.stringify(gameSaves);
	GameSavesDB.set(savesJson, function(success) {
		if (success) {
			EngineEvents.emit('save:created', { saveData: JSON.parse(saveStr) });
			reportGameSaves(savesJson);
		}
		if (done) done(success);
	});
}

function getSaveData()
{
	trial_data_diffs[trial_information.id] = getDiff(initial_trial_data, trial_data);
	trial_data_base_dates[trial_information.id] = trial_information.last_edit_date;
	
	var save = {
		trial_id: trial_information.id,
		save_date: Math.round(new Date().getTime() / 1000), // Save date as a UNIX timestamp.
		player_status: player_status,
		top_screen_state: top_screen.state,
		current_music_id: current_music_id,
		trial_data_diffs: trial_data_diffs,
		trial_data_base_dates: trial_data_base_dates
	};
	
	return save;
}

function getSaveString()
{
	return JSON.stringify(getSaveData());
}

function loadSaveData(save)
{
	if(save.trial_id != trial_information.id)
	{
		// Check whether the save belongs to another part of the same sequence
		if(trial_information.sequence && trial_information.sequence.list)
		{
			var seq_ids = trial_information.sequence.list.map(function(p) { return p.id; });
			if(seq_ids.indexOf(save.trial_id) !== -1)
			{
				// Redirect to that part while carrying the save data
				var url = new URL(window.location.href);
				url.searchParams.set('trial_id', save.trial_id);
				url.searchParams.set('save_data', Base64.encode(JSON.stringify(save)));
				window.location.href = url.toString();
				return;
			}
		}
		alert(l('trial_doesnt_match_save'));
		return;
	}
	
	trial_data_diffs = save.trial_data_diffs;
	trial_data_base_dates = save.trial_data_base_dates;
	
	if(save.trial_data_base_dates[trial_information.id] < trial_information.last_edit_date)
	{
		// Show a warning when the trial changed after the save was made.
		alert(l('trial_edited_since_save'));
	}
	
	// Apply the provided diff to the trial data.
	trial_data = patch(initial_trial_data, save.trial_data_diffs[save.trial_id]);
	
	refreshCrElements();
	if(save.top_screen_state)
	{
		top_screen.state = save.top_screen_state;
	}
	player_status = save.player_status;
	top_screen.setVariableEnvironment(player_status.game_env);
	stopNonMusicSounds();
	// Cancel any typing chain in progress so stale blips stop at once.
	// Not every loadSaveData path calls readFrame and initLoadFrame, so cancel here.
	if(top_screen && top_screen.text_display)
	{
		top_screen.text_display._typingGen++;
		top_screen.text_display.stopTalking();
	}
	try { playMusic(save.current_music_id); } catch(e) { /* sounds may still be loading during auto-start */ }
	refreshHealthBar();
	
	// Refresh every debugger panel.
	debugRefreshStatus();
	debugRefreshVars();
	debugRefreshCourtRecords();
	debugRefreshScenes();
	debugRefreshFrames();
	
	if(!player_status.current_frame_index && !player_status.next_frame_index)
	{
		// With no current frame data, the save came from a jump link.
		if(player_status.next_frame_id)
		{
			// Read the target frame immediately when provided.
			readFrame(getRowIndexById('frames', player_status.next_frame_id));
		}
		else
		{
			// Otherwise start at the beginning.
			readFrame(1);
		}
		delete player_status.next_frame_id;
	}
	else
	{
		// Loading a normal state save.
		if(player_status.last_frame_merged)
		{
			// A merged frame moves straight to the next frame.
			readFrame(player_status.next_frame_index);
		}
		else
		{
			// Otherwise inspect the current frame data to pick the right UI.
			// TODO : replace this with actual saved UI state?
			var frame_data = trial_data.frames[player_status.current_frame_index];
			
			switch(frame_data.action_name)
			{
				case 'MultipleChoices':
				case 'AskForEvidence':
				case 'PointArea':
				case 'InputVars':
				case 'CEStatement':
				case 'DialogueMenu':
				case 'DialogueTalk':
				case 'DialoguePresent':
				case 'ExaminationExamine':
				case 'SceneMove':
					// Re-run input actions so their UI reloads.
					runFrameActionAfter(frame_data, computeParameters(frame_data.action_parameters, player_status.game_env));
					break;
				
				default:
					// Otherwise show the proceed button.
					setClass(bottom_screen, 'proceed');
					break;
			}
		}
	}
	
	// Remove the start overlay once the save loads.
	removeClass(document.getElementById('screens'), 'start');

	EngineEvents.emit('save:loaded', { saveData: save });
}

function loadSaveString(save_string)
{
	loadSaveData(JSON.parse(save_string, function(key, value) {
		if(key == 'game_env')
		{
			// Rebuild the dynamic variable environment from its JSON dump.
			var env = new VariableEnvironment();
			for(var var_name in value)
			{
				env.set(var_name, value[var_name]);
			}
			return env;
		}
		else
		{
			return value;
		}
	}));
}

function refreshSavesList()
{
	if (!trial_information) return;

	var container = document.getElementById('player_saves');
	var btnContainer = document.getElementById('player_saves_buttons');

	emptyNode(container);

	GameSavesDB.get(function(raw) {
		var game_saves = raw ? JSON.parse(raw) : null;

		// Save and Load buttons sit outside the scroll area and stay visible
		if (btnContainer) { emptyNode(btnContainer); }
		var btnRow = document.createElement('div');
		btnRow.style.cssText = 'display:flex;gap:4px;margin-bottom:4px;';

		var save_button = document.createElement('button');
		addClass(save_button, 'save_new');
		save_button.textContent = l('save_new') || 'New save';
		save_button.style.cssText = 'flex:1;padding:6px 8px;';
		registerEventHandler(save_button, 'click', function(){
			if(player_status.current_frame_index == 0)
			{
				alert(l('save_error_game_not_started'));
			}
			else if(player_status.proceed_timer && !player_status.proceed_timer_met)
			{
				alert(l('save_error_pending_timer'));
			}
			else if(player_status.proceed_typing && !player_status.proceed_typing_met)
			{
				alert(l('save_error_frame_typing'));
			}
			else
			{
				GameSavesDB.get(function(raw2) {
					var gs = raw2 ? JSON.parse(raw2) : null;
					if(!gs)
					{
						alert(l('save_explain'));
						gs = {};
					}
					addGameSave(gs, function() { refreshSavesList(); });
				});
			}
		}, false);
		btnRow.appendChild(save_button);

		var load_button = document.createElement('button');
		load_button.textContent = l('load_latest') || 'Load latest';
		load_button.style.cssText = 'flex:1;padding:6px 8px;';
		registerEventHandler(load_button, 'click', function(){
			GameSavesDB.get(function(raw3) {
				var gs = raw3 ? JSON.parse(raw3) : null;
				if(!gs) return;
				// Find the latest save across every sequence part
				var latestDate = 0;
				var latestPartId = null;
				var latestStr = null;
				var partsToCheck = [trial_information.id];
				if (trial_information.sequence && trial_information.sequence.list) {
					for (var si = 0; si < trial_information.sequence.list.length; si++) {
						partsToCheck.push(trial_information.sequence.list[si].id);
					}
				}
				for (var pi = 0; pi < partsToCheck.length; pi++) {
					var pid = partsToCheck[pi];
					if (!gs[pid]) continue;
					var dates = Object.keys(gs[pid]).map(Number);
					for (var di = 0; di < dates.length; di++) {
						if (dates[di] > latestDate) {
							latestDate = dates[di];
							latestPartId = pid;
							latestStr = gs[pid][String(dates[di])];
						}
					}
				}
				if (!latestStr) return;
				// Instant load ignores timer and typing state
				if (latestPartId == trial_information.id) {
					loadSaveString(latestStr);
				} else {
					// Redirect to the other part while carrying the save data
					var url = new URL(window.location.href);
					url.searchParams.set('trial_id', latestPartId);
					url.searchParams.set('save_data', Base64.encode(latestStr));
					window.location.href = url.toString();
				}
			});
		}, false);
		btnRow.appendChild(load_button);

		(btnContainer || container).appendChild(btnRow);

		// Unified save list: merge all parts, sort by date, and show a header when the part changes
		var allSaves = [];
		var partTitles = {};
		partTitles[trial_information.id] = null;

		// Gather saves from the current part
		if (game_saves && game_saves[trial_information.id]) {
			var curDates = Object.keys(game_saves[trial_information.id]);
			for (var ci = 0; ci < curDates.length; ci++) {
				allSaves.push({ date: Number(curDates[ci]), partId: trial_information.id, saveString: game_saves[trial_information.id][curDates[ci]], isCurrent: true });
			}
		}

		// Gather saves from other sequence parts
		if (trial_information.sequence && trial_information.sequence.list && game_saves) {
			var seq_list = trial_information.sequence.list;
			for (var si = 0; si < seq_list.length; si++) {
				var pid = seq_list[si].id;
				partTitles[pid] = seq_list[si].title || ('Part ' + pid);
				if (pid == trial_information.id || !game_saves[pid]) continue;
				var pDates = Object.keys(game_saves[pid]);
				for (var pi = 0; pi < pDates.length; pi++) {
					allSaves.push({ date: Number(pDates[pi]), partId: pid, saveString: game_saves[pid][pDates[pi]], isCurrent: false });
				}
			}
		}

		// Sort every save from newest to oldest
		allSaves.sort(function(a, b) { return b.date - a.date; });

		// Render a part header each time the part changes
		var lastPartId = null;
		for (var ai = 0; ai < allSaves.length; ai++) {
			(function(entry) {
				// Add a header when the part changes
				if (entry.partId !== lastPartId && !(lastPartId === null && entry.isCurrent)) {
					var title = entry.isCurrent ? (trial_information.title || 'Current part') : (partTitles[entry.partId] || ('Part ' + entry.partId));
					var divider = document.createElement('div');
					divider.style.cssText = 'margin-top:6px;padding-top:3px;border-top:1px solid #444;font-size:0.85em;color:#aaa;';
					divider.textContent = title;
					container.appendChild(divider);
				}
				lastPartId = entry.partId;

				// Delete button, shown only for saves in the current part
				if (entry.isCurrent) {
					var del = document.createElement('button');
					registerEventHandler(del, 'click', function() {
						GameSavesDB.get(function(rawDel) {
							var currentSaves = rawDel ? JSON.parse(rawDel) : {};
							if (!currentSaves[entry.partId]) return;
							delete currentSaves[entry.partId][String(entry.date)];
							if (Object.keys(currentSaves[entry.partId]).length === 0) delete currentSaves[entry.partId];
							var finalSaveData = JSON.stringify(currentSaves);
							GameSavesDB.set(finalSaveData, function() {
								// Back up to the launcher at once, bypassing the localStorage flush race on Android
								if (window.parent && window.parent !== window) {
									window.parent.postMessage({ type: 'save_data_changed', data: finalSaveData }, '*');
								}
								refreshSavesList();
							});
						});
					}, false);
					setNodeTextContents(del, '×');
					container.appendChild(del);
				}

				var save_link = document.createElement('a');
				var url = new URL(window.location.href);
				if (!entry.isCurrent) url.searchParams.set('trial_id', entry.partId);
				url.searchParams.set('save_data', Base64.encode(entry.saveString));
				save_link.href = url.toString();

				registerEventHandler(save_link, 'click', function(event) {
					// Instant load ignores timer and typing state
					if (entry.isCurrent) {
						loadSaveString(entry.saveString);
					} else {
						window.location.href = save_link.href;
					}
					event.preventDefault();
				}, false);
				setNodeTextContents(save_link, (new Date(entry.date)).toLocaleString());
				container.appendChild(save_link);
			})(allSaves[ai]);
		}

		translateNode(container);
	});
}

// Auto-save on a postMessage from the launcher, sent when the app quits
window.addEventListener('message', function(event) {
	if (event.data && event.data.type === 'auto_save') {
		// Save only after the game starts and while it can be saved
		if (typeof player_status !== 'undefined' && player_status.current_frame_index > 0
			&& !(player_status.proceed_timer && !player_status.proceed_timer_met)
			&& !(player_status.proceed_typing && !player_status.proceed_typing_met))
		{
			GameSavesDB.get(function(raw) {
				try {
					var game_saves = raw ? (JSON.parse(raw) || {}) : {};
					if (!game_saves[trial_information.id]) {
						game_saves[trial_information.id] = {};
					}
					var saveStr = getSaveString();
					game_saves[trial_information.id][(new Date()).getTime()] = saveStr;
					var finalSaveData = JSON.stringify(game_saves);
					GameSavesDB.set(finalSaveData, function(success) {
						if (success) {
							EngineEvents.emit('save:created', { saveData: JSON.parse(saveStr) });
							console.log('[SAVE] Auto-saved on quit');
						}
						// Pass save data straight to the launcher, bypassing the localStorage flush race on Android
						window.parent.postMessage({ type: 'auto_save_complete', data: success ? finalSaveData : null }, '*');
					});
				} catch (e) {
					console.warn('[SAVE] Auto-save error:', e.message);
					window.parent.postMessage({ type: 'auto_save_complete', data: null }, '*');
				}
			});
		} else {
			// Not in a saveable state: unblock the launcher
			window.parent.postMessage({ type: 'auto_save_complete', data: null }, '*');
		}
	}
});

// End of module
Modules.complete('player_save');
