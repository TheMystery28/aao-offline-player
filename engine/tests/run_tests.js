"use strict";
/**
 * Entry point for the test runner.
 * It waits until the player module loads, rebuilds any DOM elements that
 * player_init() removed in the no-trial-data path, runs every test suite,
 * and renders the report.
 */
(function() {
	function runSafe(name, fn) {
		try {
			var result = fn();
			if (result && typeof result.then === 'function') {
				return result.catch(function (e) {
					console.error('[TEST RUNNER] Suite "' + name + '" threw: ' + (e.stack || e));
					TestHarness.suite(name);
					TestHarness.assert(false, 'SUITE CRASHED: ' + e);
				});
			}
		} catch (e) {
			console.error('[TEST RUNNER] Suite "' + name + '" threw: ' + (e.stack || e));
			TestHarness.suite(name);
			TestHarness.assert(false, 'SUITE CRASHED: ' + e);
		}
		return Promise.resolve();
	}

	function rebuildDOM() {
		var content = document.getElementById('content');
		if (!content) return;

		// player_init clears #content when there's no trial data, so rebuild it here
		if (content.children.length > 0) return;

		console.warn('[TEST RUNNER] #content was emptied by player_init. Rebuilding DOM...');

		var section = document.createElement('section');
		content.appendChild(section);

		var screens = document.createElement('div');
		screens.id = 'screens';
		screens.className = 'start';
		section.appendChild(screens);

		var screenBottom = document.createElement('div');
		screenBottom.id = 'screen-bottom';
		screens.appendChild(screenBottom);

		var buttonIds = [
			{ id: 'proceed', tag: 'a', cls: 'bs-button center' },
			{ id: 'start', tag: 'a', cls: 'bs-button center' },
			{ id: 'skip', tag: 'a', cls: 'bs-button center' },
			{ id: 'statement-backwards', tag: 'a', cls: 'bs-button left' },
			{ id: 'statement-forwards', tag: 'a', cls: 'bs-button right' },
			{ id: 'statement-skip-forwards', tag: 'a', cls: 'bs-button right' },
			{ id: 'back', tag: 'a', cls: 'bs-button bottomleft' },
			{ id: 'press', tag: 'a', cls: 'bs-button topleft' },
			{ id: 'present-center', tag: 'a', cls: 'bs-button topmiddle' },
			{ id: 'present-topright', tag: 'a', cls: 'bs-button topright' }
		];
		for (var i = 0; i < buttonIds.length; i++) {
			var btn = document.createElement(buttonIds[i].tag);
			btn.id = buttonIds[i].id;
			btn.className = buttonIds[i].cls;
			screenBottom.appendChild(btn);
		}

		var screenTop = document.createElement('div');
		screenTop.id = 'screen-top';
		screens.appendChild(screenTop);

		var evidDisplay = document.createElement('div');
		evidDisplay.id = 'evidence-display';
		evidDisplay.className = 'evidence_display';
		screenBottom.appendChild(evidDisplay);

		var courtrecord = document.createElement('div');
		courtrecord.id = 'courtrecord';
		courtrecord.className = 'evidence';
		section.appendChild(courtrecord);

		var crEvidence = document.createElement('section');
		crEvidence.id = 'cr_evidence';
		courtrecord.appendChild(crEvidence);
		var crEvidenceList = document.createElement('div');
		crEvidenceList.id = 'cr_evidence_list';
		crEvidenceList.className = 'evidence-list';
		crEvidence.appendChild(crEvidenceList);

		var crProfiles = document.createElement('section');
		crProfiles.id = 'cr_profiles';
		courtrecord.appendChild(crProfiles);
		var crProfilesList = document.createElement('div');
		crProfilesList.id = 'cr_profiles_list';
		crProfilesList.className = 'evidence-list';
		crProfiles.appendChild(crProfilesList);

		var crItemCheck = document.createElement('aside');
		crItemCheck.id = 'cr_item_check';
		courtrecord.appendChild(crItemCheck);

		var crSwitchProfiles = document.createElement('a');
		crSwitchProfiles.id = 'cr_profiles_switch';
		crEvidence.appendChild(crSwitchProfiles);

		var crSwitchEvidence = document.createElement('a');
		crSwitchEvidence.id = 'cr_evidence_switch';
		crProfiles.appendChild(crSwitchEvidence);

		var crCheckBack = document.createElement('a');
		crCheckBack.id = 'cr-item-check-back';
		crCheckBack.className = 'bs-button bottomleft';
		crItemCheck.appendChild(crCheckBack);

		var playerParams = document.createElement('div');
		playerParams.id = 'player-parametres';
		section.appendChild(playerParams);

		var savesDetails = document.createElement('details');
		savesDetails.open = true;
		var savesSummary = document.createElement('summary');
		savesSummary.setAttribute('data-locale-content', 'player_saves');
		savesDetails.appendChild(savesSummary);
		var savesSectionContent = document.createElement('div');
		savesSectionContent.className = 'settings-section-content';
		savesDetails.appendChild(savesSectionContent);
		var playerSaves = document.createElement('div');
		playerSaves.id = 'player_saves';
		savesSectionContent.appendChild(playerSaves);
		playerParams.appendChild(savesDetails);

		var settingsDetails = document.createElement('details');
		settingsDetails.open = true;
		var settingsSummary = document.createElement('summary');
		settingsSummary.setAttribute('data-locale-content', 'player_settings');
		settingsDetails.appendChild(settingsSummary);
		var settingsSectionContent = document.createElement('div');
		settingsSectionContent.className = 'settings-section-content';
		settingsDetails.appendChild(settingsSectionContent);
		var playerSettings = document.createElement('div');
		playerSettings.id = 'player_settings';
		settingsSectionContent.appendChild(playerSettings);
		playerParams.appendChild(settingsDetails);

		// Wire up the court record switch and back handlers again
		crSwitchProfiles.addEventListener('click', function() {
			courtrecord.className = 'profiles';
		});
		crSwitchEvidence.addEventListener('click', function() {
			courtrecord.className = 'evidence';
		});
		crCheckBack.addEventListener('click', function() {
			var c = document.getElementById('content');
			if (c) c.classList.remove('cr-check');
		});
	}

	async function executeTests() {
		console.log('[TEST RUNNER] Running test suites...');

		// Rebuild the DOM if player_init tore it down
		rebuildDOM();

		var suites = [
			['Modules', typeof testModules === 'function' ? testModules : null],
			['Events', typeof testEvents === 'function' ? testEvents : null],
			['Nodes', typeof testNodes === 'function' ? testNodes : null],
			['Frame Data', typeof testFrameData === 'function' ? testFrameData : null],
			['Loading Bar Completion', typeof testLoadingBarCompletion === 'function' ? testLoadingBarCompletion : null],
			['Loading Bar Failure Context', typeof testLoadingBarFailureContext === 'function' ? testLoadingBarFailureContext : null],
			['Loading Bar Pending Wait', typeof testLoadingBarWaitsForPending === 'function' ? testLoadingBarWaitsForPending : null],
			['Loading Bar Late Add and Overflow', typeof testLoadingBarLateAddAndOverflow === 'function' ? testLoadingBarLateAddAndOverflow : null],
			['Image Preloader Filtering', typeof testImagePreloaderFiltersDescriptors === 'function' ? testImagePreloaderFiltersDescriptors : null],
			['Audio Asset Probe', typeof testAudioAssetProbe === 'function' ? testAudioAssetProbe : null],
			['Player', typeof testPlayer === 'function' ? testPlayer : null],
			['Court Record', typeof testCourtRecord === 'function' ? testCourtRecord : null],
			['Controls', typeof testControls === 'function' ? testControls : null],
			['Save', typeof testSave === 'function' ? testSave : null],
		['Save Load Guards', typeof testSaveLoadGuards === 'function' ? testSaveLoadGuards : null],
		['Save Audio Behavior', typeof testSaveAudioBehavior === 'function' ? testSaveAudioBehavior : null],
		['Save IDB: API Exists (anti-regression)', typeof testSaveIdbApiExists === 'function' ? testSaveIdbApiExists : null],
		['Save IDB: Roundtrip Integrity (anti-regression)', typeof testSaveIdbRoundtrip === 'function' ? testSaveIdbRoundtrip : null],
		['Save IDB: Guard Behaviors (anti-regression)', typeof testSaveIdbGuardBehaviors === 'function' ? testSaveIdbGuardBehaviors : null],
		['Save IDB: Bridge Protocol (anti-regression)', typeof testSaveIdbBridgeProtocol === 'function' ? testSaveIdbBridgeProtocol : null],
		['Save IDB: refreshSavesList Does Not Throw (anti-regression)', typeof testSaveIdbRefreshDoesNotThrow === 'function' ? testSaveIdbRefreshDoesNotThrow : null],
		['Save IDB: refreshSavesList Without Trial', typeof testSaveIdbRefreshWithoutTrialReportsNoError === 'function' ? testSaveIdbRefreshWithoutTrialReportsNoError : null],
		['Save IDB: refreshSavesList Renders Controls', typeof testSaveIdbRefreshRendersControls === 'function' ? testSaveIdbRefreshRendersControls : null],
		['Save IDB: GameSavesDB Helper Exists (proving)', typeof testSaveIdbHelperExists === 'function' ? testSaveIdbHelperExists : null],
		['Save IDB: player_save.js Uses IndexedDB (proving)', typeof testSaveIdbPlayerSaveUsesIdb === 'function' ? testSaveIdbPlayerSaveUsesIdb : null],
		['Save IDB: localstorage_bridge.html Uses IndexedDB (proving)', typeof testSaveIdbBridgeUsesIdb === 'function' ? testSaveIdbBridgeUsesIdb : null],
		['Save IDB: Quick Save Reaches The Store', testQuickSaveReachesTheSaveStore],
		['Save IDB: Stranded Quick Saves Recovered', testStrandedQuickSavesAreRecovered],
		['EngineConfig: Data Folder Mirror', testEngineSettingsAreMirrored],
			['Sound', typeof testSound === 'function' ? testSound : null],
		['Sound Loop Mechanism', typeof testSoundLoopMechanism === 'function' ? testSoundLoopMechanism : null],
		['Sound Loop Controlled Start', typeof testSoundLoopControlledStart === 'function' ? testSoundLoopControlledStart : null],
		['Sound Loop Transitions', typeof testSoundLoopTransitions === 'function' ? testSoundLoopTransitions : null],
		['Sound Heartbeat Recovery Position', typeof testSoundHeartbeatRecoveryPosition === 'function' ? testSoundHeartbeatRecoveryPosition : null],
		['Sound Liveness Recovery', typeof testSoundLivenessRecovery === 'function' ? testSoundLivenessRecovery : null],
		['Sound Background Pause', typeof testSoundBackgroundPauses === 'function' ? testSoundBackgroundPauses : null],
		['Sound Background Blur Stability', typeof testSoundBlurStableWhileSuspended === 'function' ? testSoundBlurStableWhileSuspended : null],
		['Pause Clock', typeof testPauseClock === 'function' ? testPauseClock : null],
		['Sound Launcher App Focus', typeof testSoundAppFocusFromLauncher === 'function' ? testSoundAppFocusFromLauncher : null],
			['Display', typeof testDisplay === 'function' ? testDisplay : null],
			['Expression Engine', typeof testExpressionEngine === 'function' ? testExpressionEngine : null],
			['Language', typeof testLanguage === 'function' ? testLanguage : null],
			['Objects', typeof testObjects === 'function' ? testObjects : null],
		['EngineEvents', typeof testEngineEvents === 'function' ? testEngineEvents : null],
		['EngineConfig', typeof testEngineConfig === 'function' ? testEngineConfig : null],
		['InputManager', typeof testInputManager === 'function' ? testInputManager : null],
		['ThemeManager', typeof testThemeManager === 'function' ? testThemeManager : null],
		['SettingsPanel', typeof testSettingsPanel === 'function' ? testSettingsPanel : null],
		['EngineConfig Migration', typeof testEngineConfigMigration === 'function' ? testEngineConfigMigration : null],
		['Plugins', typeof testPlugins === 'function' ? testPlugins : null]
		];

		for (var i = 0; i < suites.length; i++) {
			if (suites[i][1]) {
				await runSafe(suites[i][0], suites[i][1]);
			}
		}

		var allPassed = TestHarness.report();
		console.log('[TEST RUNNER] ' + (allPassed ? 'ALL TESTS PASSED' : 'SOME TESTS FAILED'));
	}

	// Wait until the player module reaches status 3 (operational).
	// Modules.request('player', callback) isn't an option: the <head> already called
	// Modules.request('player') without a callback, and the module system silently
	// drops callbacks when a module is already in loading state (1 or 2).
	// Polling is the way around that.
	var pollInterval = setInterval(function() {
		if (Modules.request_list['player'] === 3) {
			clearInterval(pollInterval);
			console.log('[TEST RUNNER] player module loaded, preparing test environment...');

			// player_init() runs asynchronously, after the language files load via XHR.
			// Give it time to finish (with no trial data it empties #content),
			// then rebuild the DOM and start the tests.
			setTimeout(function() {
				executeTests();
			}, 500);
		}
	}, 50);
})();
