"use strict";

function loadingBarComplete(bar) {
	if (typeof bar.isComplete === 'function') {
		return bar.isComplete();
	}
	return false;
}

function testLoadingBarCompletion() {
	TestHarness.suite('Loading Bar Completion');

	return new Promise(function(resolve) {
		var bar = new LoadingBar();
		var completions = 0;
		registerEventHandler(bar.element, 'loadComplete', function() {
			completions++;
		}, false);

		TestHarness.assertType(bar.isComplete, 'function', 'LoadingBar exposes isComplete()');
		TestHarness.assert(
			bar.element.isComplete === bar.isComplete,
			'LoadingBar element exposes isComplete() for late listeners'
		);
		TestHarness.assert(
			loadingBarComplete(bar),
			'An empty loading bar is complete'
		);

		bar.addOne();
		bar.addOne();
		bar.loadedOne();
		TestHarness.assert(
			!loadingBarComplete(bar),
			'Bar with one pending item is not complete'
		);

		bar.failedOne('test failed asset');
		TestHarness.assert(
			loadingBarComplete(bar),
			'Failed last item completes the bar without counting as loaded'
		);

		window.setTimeout(function() {
			TestHarness.assertEqual(
				completions, 1,
				'loadComplete fires once when all items settle, including a failure'
			);
			var loadedWidth = parseFloat(bar.loadedProgress.style.width);
			var failedWidth = parseFloat(bar.failedProgress.style.width);
			TestHarness.assert(
				Math.abs(loadedWidth - 50) < 0.01,
				'Loaded width is 50% for one loaded out of two items'
			);
			TestHarness.assert(
				Math.abs(failedWidth - 50) < 0.01,
				'Failed width is 50% for one failure out of two items'
			);
			resolve();
		}, 220);
	});
}

function testLoadingBarFailureContext() {
	TestHarness.suite('Loading Bar Failure Context');

	var bar = new LoadingBar();
	var logs = [];
	var originalLog = console.log;
	console.log = function(message) { logs.push(String(message)); };
	try {
		bar.addOne();
		bar.failedOne('case/101/assets/foo.png', 'Image Evidence icon #1');
	} finally {
		console.log = originalLog;
	}
	var found = false;
	for (var i = 0; i < logs.length; i++) {
		if (logs[i].indexOf('case/101/assets/foo.png') !== -1 && logs[i].indexOf('Image Evidence icon #1') !== -1) {
			found = true;
		}
	}
	TestHarness.assert(found, 'failedOne logs both the asset URL and its context label');
}

function testLoadingBarWaitsForPending() {
	TestHarness.suite('Loading Bar Pending Wait');

	return new Promise(function(resolve) {
		var bar = new LoadingBar();
		var completions = 0;
		registerEventHandler(bar.element, 'loadComplete', function() {
			completions++;
		}, false);

		bar.addOne();
		bar.addOne();
		bar.loadedOne();

		window.setTimeout(function() {
			TestHarness.assertEqual(
				completions, 0,
				'No loadComplete while one item is still pending'
			);
			TestHarness.assert(
				!loadingBarComplete(bar),
				'Bar stays incomplete while an item is pending'
			);
			bar.failedOne('late failed asset');
			window.setTimeout(function() {
				TestHarness.assertEqual(
					completions, 1,
					'loadComplete fires after the pending item fails'
				);
				TestHarness.assert(
					loadingBarComplete(bar),
					'Bar is complete after the pending item fails'
				);
				resolve();
			}, 220);
		}, 180);
	});
}

function testLoadingBarLateAddAndOverflow() {
	TestHarness.suite('Loading Bar Late Add and Overflow');

	return new Promise(function(resolve) {
		var bar = new LoadingBar();
		var completions = 0;
		registerEventHandler(bar.element, 'loadComplete', function() {
			completions++;
		}, false);

		bar.addOne();
		bar.addOne();
		bar.loadedOne();
		bar.loadedOne();
		bar.loadedOne();

		window.setTimeout(function() {
			TestHarness.assertEqual(
				completions, 1,
				'Extra settlement callbacks do not block completion'
			);
			TestHarness.assert(
				parseFloat(bar.loadedProgress.style.width) <= 100,
				'Loaded width never exceeds 100%'
			);
			TestHarness.assertEqual(
				parseFloat(bar.failedProgress.style.width), 0,
				'Duplicate successful callback does not add a failed segment'
			);

			bar.addOne();
			TestHarness.assert(
				!loadingBarComplete(bar),
				'Adding work after completion reopens the bar'
			);
			bar.failedOne('late failure');
			window.setTimeout(function() {
				TestHarness.assertEqual(
					completions, 2,
					'loadComplete fires again after the late item settles'
				);
				resolve();
			}, 220);
		}, 220);
	});
}

function testImagePreloaderFiltersDescriptors() {
	TestHarness.suite('Image Preloader Filtering');

	return new Promise(function(resolve) {
		var originalImage = window.Image;
		var originalImagesLoading = images_loading;
		var originalTrialData = window.trial_data;
		var screen = document.getElementById('screen-loading');
		var createdScreen = false;
		var savedChildren = [];

		if (!screen) {
			screen = document.createElement('div');
			screen.id = 'screen-loading';
			document.body.appendChild(screen);
			createdScreen = true;
		} else {
			while (screen.firstChild) {
				savedChildren.push(screen.removeChild(screen.firstChild));
			}
		}

		var createdSources = [];
		function FakeImage() {
			var listeners = {};
			var source = '';
			this.addEventListener = function(type, handler) {
				if (!listeners[type]) listeners[type] = [];
				listeners[type].push(handler);
			};
			this.removeEventListener = function() {};
			Object.defineProperty(this, 'src', {
				get: function() { return source; },
				set: function(value) {
					source = String(value);
					createdSources.push(source);
					var outcome = source.indexOf('missing') !== -1 ? 'error' : 'load';
					window.setTimeout(function() {
						var handlers = listeners[outcome] || [];
						for (var k = 0; k < handlers.length; k++) {
							handlers[k]({ type: outcome });
						}
					}, 0);
				}
			});
		}

		window.Image = FakeImage;
		window.trial_data = {
			frames: [null, { characters: [], place: 0, speaker_voice: 0 }],
			profiles: [null, {
				id: 1,
				base: 'Phoenix',
				icon: 'case/1/assets/icon.png',
				custom_sprites: [{ name: 'pose', talking: 'case/1/assets/talk.gif', still: '', startup: '' }],
				voice: 0
			}],
			evidence: [null, { id: 1, icon: 'case/1/assets/evidence.png', icon_external: true }],
			places: [null, {
				id: 1,
				background: { image: 'case/1/assets/bg.png', external: true },
				background_objects: [
					{ id: 2, colour: '#000000' },
					{ id: 3, image: '', external: true },
					{ id: 4, image: 'case/1/assets/bgobj.png', external: true }
				],
				foreground_objects: [
					{ id: 5, colour: 'transparent' },
					{ id: 6, image: '', external: false },
					{ id: 7, image: 'case/1/assets/missing-fg.png', external: true }
				]
			}],
			popups: [
				null,
				{ id: 8, path: '', external: false },
				{ id: 9, path: 'case/1/assets/popup.gif', external: true }
			]
		};

		try {
			Modules.module_list['player_images'].init();
		} catch (e) {
			TestHarness.assert(false, 'Image preloader init threw: ' + e);
		}

		TestHarness.assertEqual(
			createdSources.length, 7,
			'Only real image descriptors are queued (background, images, popups, missing URL)'
		);
		TestHarness.assertEqual(
			createdSources.indexOf('undefined'), -1,
			'Colour-only object does not create an undefined image request'
		);
		TestHarness.assertEqual(
			createdSources.indexOf(''), -1,
			'Empty image object does not create an empty image request'
		);
		TestHarness.assertEqual(
			createdSources.indexOf(cfg.picture_dir + cfg.bg_subdir + '.jpg'), -1,
			'Empty place background does not create a fake .jpg request'
		);
		TestHarness.assert(
			createdSources.indexOf('case/1/assets/missing-fg.png') !== -1,
			'A real missing image URL is still queued for failure detection'
		);
		TestHarness.assert(
			createdSources.indexOf('case/1/assets/bgobj.png') !== -1,
			'A real background object image URL is queued'
		);
		TestHarness.assert(
			createdSources.indexOf('case/1/assets/popup.gif') !== -1,
			'A popup with a real path is queued'
		);
		TestHarness.assertEqual(
			createdSources.indexOf(cfg.picture_dir + cfg.popups_subdir + '.gif'), -1,
			'Empty popup path does not create a fake .gif request'
		);

		var completions = 0;
		if (images_loading && images_loading.element) {
			registerEventHandler(images_loading.element, 'loadComplete', function() {
				completions++;
			}, false);
		}

		window.setTimeout(function() {
			TestHarness.assert(
				loadingBarComplete(images_loading),
				'Image bar completes with one real failed image out of seven'
			);
			TestHarness.assertEqual(
				completions, 1,
				'Image bar fires loadComplete once after the failed image settles'
			);
			var failedWidth = parseFloat(images_loading.failedProgress.style.width);
			TestHarness.assert(
				Math.abs(failedWidth - (100 / 7)) < 0.05,
				'Image bar failed width reflects only the one real missing image'
			);

			window.Image = originalImage;
			images_loading = originalImagesLoading;
			window.trial_data = originalTrialData;
			while (screen.firstChild) screen.removeChild(screen.firstChild);
			if (createdScreen) {
				if (screen.parentNode) screen.parentNode.removeChild(screen);
			} else {
				for (var s = 0; s < savedChildren.length; s++) {
					screen.appendChild(savedChildren[s]);
				}
			}
			resolve();
		}, 260);
	});
}

function testAudioAssetProbe() {
	TestHarness.suite('Audio Asset Probe');
	TestHarness.assertType(verifyAudioAsset, 'function', 'verifyAudioAsset is defined');
	if (typeof verifyAudioAsset !== 'function') return;

	return new Promise(function(resolve) {
		var pending = 4;
		var results = {};
		function record(name, expected, loaded) {
			results[name] = loaded;
			TestHarness.assertEqual(loaded, expected, name + ' -> ' + (expected ? 'loaded' : 'failed'));
			pending--;
			if (pending === 0) resolve();
		}

		verifyAudioAsset(
			'Javascript/player.js',
			'Javascript/player.js',
			function() { record('Local existing asset probes loaded', true, true); },
			function() { record('Local existing asset probes loaded', true, false); }
		);
		verifyAudioAsset(
			'tests/__missing_audio_asset__.mp3',
			'tests/__missing_audio_asset__.mp3',
			function() { record('Local missing asset probes failed', false, true); },
			function() { record('Local missing asset probes failed', false, false); }
		);

		var silentWav = makeSilentWavDataUrl(8000, 0.1);
		verifyAudioAsset(
			silentWav,
			silentWav,
			function() { record('Remote readable audio probes loaded', true, true); },
			function() { record('Remote readable audio probes loaded', true, false); }
		);
		verifyAudioAsset(
			'data:audio/wav;base64,AAAA',
			'data:audio/wav;base64,AAAA',
			function() { record('Remote invalid audio probes failed', false, true); },
			function() { record('Remote invalid audio probes failed', false, false); }
		);
	});
}
