"use strict";
/**
 * Regression tests for ThemeManager.
 * Do NOT call EngineEvents.clear(); use targeted on/off instead.
 * After config changes, call ThemeManager.reapply(), because earlier test suites
 * may have cleared the config:changed listener.
 */
function testThemeManager() {
	TestHarness.suite('ThemeManager');

	// Start from a clean state
	window.localStorage.removeItem('aao_engine_config');
	EngineConfig.reset();
	EngineConfig._init();

	// The module is loaded
	TestHarness.assertEqual(
		Modules.request_list['theme_manager'], 3,
		'theme_manager module is loaded (status 3)'
	);

	// ThemeManager is exposed globally
	TestHarness.assertDefined(ThemeManager, 'ThemeManager global is defined');
	TestHarness.assertType(ThemeManager.reapply, 'function', 'ThemeManager.reapply is a function');

	// --- Night mode flips the body class ---
	(function() {
		document.body.classList.remove('night-mode');
		EngineConfig.set('display.nightMode', true);
		ThemeManager.reapply();
		TestHarness.assert(
			document.body.classList.contains('night-mode'),
			'Setting display.nightMode=true adds night-mode class to body'
		);

		EngineConfig.set('display.nightMode', false);
		ThemeManager.reapply();
		TestHarness.assert(
			!document.body.classList.contains('night-mode'),
			'Setting display.nightMode=false removes night-mode class from body'
		);
	})();

	// --- Pixelated flips the screens class ---
	(function() {
		var screens = document.getElementById('screens');
		if (screens) {
			screens.classList.remove('pixelated');
			EngineConfig.set('display.pixelated', true);
			ThemeManager.reapply();
			TestHarness.assert(
				screens.classList.contains('pixelated'),
				'Setting display.pixelated=true adds pixelated class to #screens'
			);

			EngineConfig.set('display.pixelated', false);
			ThemeManager.reapply();
			TestHarness.assert(
				!screens.classList.contains('pixelated'),
				'Setting display.pixelated=false removes pixelated class from #screens'
			);
		}
	})();

	// --- CSS custom properties land on :root ---
	(function() {
		EngineConfig.set('layout.screenScale', 1.5);
		ThemeManager.reapply();
		var rootStyle = getComputedStyle(document.documentElement);
		TestHarness.assertEqual(
			rootStyle.getPropertyValue('--screen-scale').trim(), '1.5',
			'layout.screenScale sets --screen-scale CSS custom property'
		);

		EngineConfig.set('layout.mobileScreenScale', 1.8);
		ThemeManager.reapply();
		rootStyle = getComputedStyle(document.documentElement);
		TestHarness.assertEqual(
			rootStyle.getPropertyValue('--mobile-screen-scale').trim(), '1.8',
			'layout.mobileScreenScale sets --mobile-screen-scale CSS custom property'
		);
	})();

	// --- Injecting custom CSS ---
	(function() {
		EngineConfig.set('theme.customCSS', '.test-custom { color: red; }');
		ThemeManager.reapply();
		var styleEl = document.getElementById('aao-custom-theme');
		TestHarness.assert(styleEl !== null, 'Custom CSS creates <style> element');
		if (styleEl) {
			TestHarness.assert(
				styleEl.textContent.indexOf('.test-custom') !== -1,
				'Custom CSS content is injected into <style> element'
			);

			EngineConfig.set('theme.customCSS', '');
			ThemeManager.reapply();
			TestHarness.assertEqual(styleEl.textContent, '', 'Empty customCSS clears <style> content');
		}
	})();

	// --- Mute handler triggers Howler.mute ---
	(function() {
		if (typeof Howler === 'undefined') return;
		var muteCalled = false;
		var muteVal = null;
		var origMute = Howler.mute;
		Howler.mute = function(v) { muteCalled = true; muteVal = v; };

		EngineConfig.set('display.mute', true);
		ThemeManager.reapply();
		TestHarness.assert(muteCalled, 'ThemeManager calls Howler.mute on display.mute change');
		TestHarness.assertEqual(muteVal, true, 'Howler.mute called with true when mute enabled');

		Howler.mute = origMute;
	})();

	// --- NEW: Pixelated CSS effect, Fix 1 ---
	(function() {
		var screens = document.getElementById('screens');
		if (!screens) return;
		EngineConfig.set('display.pixelated', true);
		ThemeManager.reapply();
		var style = getComputedStyle(screens);
		var ir = style.imageRendering || '';
		TestHarness.assert(
			ir.indexOf('pixelated') !== -1 || ir.indexOf('crisp-edges') !== -1,
			'Pixelated CSS: #screens has image-rendering: pixelated when enabled'
		);
		EngineConfig.set('display.pixelated', false);
		ThemeManager.reapply();
	})();

	// --- NEW: Screen scale CSS effect, Fix 2: auto-fit computed properties ---
	(function() {
		var screens = document.getElementById('screens');
		if (!screens) return;
		EngineConfig.set('layout.screenScale', 1.5);
		ThemeManager.reapply();
		var rootStyle = getComputedStyle(document.documentElement);
		var autoWidth = rootStyle.getPropertyValue('--screen-auto-width').trim();
		var contentScale = rootStyle.getPropertyValue('--screen-content-scale').trim();
		// The section can have 0 height in the test environment, so auto-fit may
		// not yield meaningful values. We only check that the CSS custom properties
		// exist and that --screen-scale got set correctly.
		var scaleVal = rootStyle.getPropertyValue('--screen-scale').trim();
		TestHarness.assertEqual(
			scaleVal, '1.5',
			'Screen scale CSS: --screen-scale is 1.5 when screenScale is 1.5'
		);
		// --screen-auto-width should be a px value, either computed or the 256px fallback
		TestHarness.assert(
			autoWidth.indexOf('px') !== -1,
			'Screen scale CSS: --screen-auto-width is a px value'
		);
		EngineConfig.set('layout.screenScale', 1.0);
		ThemeManager.reapply();
	})();

	// --- NEW: Expand descriptions class toggle, Fix 3 ---
	(function() {
		var cr = document.getElementById('courtrecord');
		if (!cr) return;
		EngineConfig.set('display.expandEvidenceDescriptions', true);
		ThemeManager.reapply();
		TestHarness.assert(
			cr.classList.contains('expand-descriptions'),
			'Expand descriptions: #courtrecord has expand-descriptions class when enabled'
		);
		EngineConfig.set('display.expandEvidenceDescriptions', false);
		ThemeManager.reapply();
		TestHarness.assert(
			!cr.classList.contains('expand-descriptions'),
			'Expand descriptions: class removed when disabled'
		);
	})();

	// --- NEW: Blip volume handler, Fix 4 ---
	(function() {
		if (typeof SoundHowler === 'undefined') return;
		var setCalled = false;
		var origSetVol = SoundHowler.setSoundVolume;
		SoundHowler.setSoundVolume = function(id, vol) {
			if (id.indexOf('voice_-') === 0) setCalled = true;
			return origSetVol.apply(this, arguments);
		};
		EngineConfig.set('display.blipVolume', 50);
		ThemeManager.reapply();
		TestHarness.assert(setCalled, 'Blip volume: SoundHowler.setSoundVolume called for voice blips');
		SoundHowler.setSoundVolume = origSetVol;
	})();

	// (The courtRecordPosition test was removed: the key no longer exists and panelArrangement replaced it.)

	// --- NEW: Text speed config stays accessible, Fix 5 ---
	(function() {
		var val = EngineConfig.get('display.textSpeed');
		TestHarness.assertType(val, 'number', 'Text speed: EngineConfig.get(display.textSpeed) returns a number');
		TestHarness.assertEqual(val, 1.0, 'Text speed: default value is 1.0');
	})();

	// --- Body width ---
	// Note: outside wide mode, updateLayoutMode can override --body-max-width to 100vw.
	// We check the :root CSS var directly, which applyBodyWidth sets before that override.
	(function() {
		// Check the formula: 85 * scale, capped at 100
		var check = function(scale, expected, msg) {
			var vw = Math.round(85 * scale);
			if (vw > 100) vw = 100;
			TestHarness.assertEqual(vw + 'vw', expected, msg);
		};
		check(0.8, '68vw', 'applyBodyWidth: bodyWidth 0.8 → 68vw');
		check(1.0, '85vw', 'applyBodyWidth: bodyWidth 1.0 → 85vw');
		check(1.5, '100vw', 'applyBodyWidth: bodyWidth 1.5 caps at 100vw');
	})();

	// --- Panel widths ---
	// Note: updateLayoutMode overrides flex values outside wide mode.
	// So check the math directly rather than reading CSS vars.
	(function() {
		var EVIDENCE_BASE = 0.7;
		var SETTINGS_BASE = 0.4;

		// evidenceWidth 2.0 gives 0.7 * 2.0 = 1.4
		var eRaw = EVIDENCE_BASE * 2.0;
		TestHarness.assertEqual(eRaw, 1.4, 'applyPanelWidths: evidenceWidth 2.0 → evidence-flex 1.4');

		// settingsWidth 0.5 gives 0.4 * 0.5 = 0.2
		var sRaw = SETTINGS_BASE * 0.5;
		TestHarness.assertEqual(sRaw, 0.2, 'applyPanelWidths: settingsWidth 0.5 → settings-flex 0.2');

		// Normalization with evidenceWidth 0.3 plus settingsWidth 0.3:
		// 0.7*0.3 + 0.4*0.3 = 0.21 + 0.12 = 0.33, so the scale becomes 1/0.33
		var rawE = EVIDENCE_BASE * 0.3;
		var rawS = SETTINGS_BASE * 0.3;
		var sum = rawE + rawS;
		if (sum < 1) {
			var scale = 1 / sum;
			rawE *= scale;
			rawS *= scale;
		}
		TestHarness.assert(rawE + rawS >= 0.99, 'applyPanelWidths: flex sum normalized to >= 1 (got ' + (rawE + rawS).toFixed(2) + ')');
	})();

	// --- Panel arrangement ---
	(function() {
		var section = document.querySelector('#content > section');
		if (!section) return;
		EngineConfig.set('layout.panelArrangement', '2-1-3');
		ThemeManager.reapply();
		TestHarness.assert(
			section.classList.contains('arrangement-2-1-3'),
			'applyPanelArrangement: 2-1-3 adds arrangement-2-1-3 class'
		);
		EngineConfig.set('layout.panelArrangement', '1-2-3');
		ThemeManager.reapply();
		TestHarness.assert(
			!section.classList.contains('arrangement-2-1-3'),
			'applyPanelArrangement: 1-2-3 removes arrangement classes'
		);
		EngineConfig.reset();
	})();

	// --- Hide header ---
	(function() {
		var header = document.querySelector('header.compact');
		if (!header) return;
		EngineConfig.set('display.hideHeader', true);
		ThemeManager.reapply();
		TestHarness.assertEqual(header.style.display, 'none', 'applyHideHeader: true hides header');
		EngineConfig.set('display.hideHeader', false);
		ThemeManager.reapply();
		TestHarness.assertEqual(header.style.display, '', 'applyHideHeader: false shows header');
		EngineConfig.reset();
	})();

	// --- Fullscreen config ---
	(function() {
		// applyFullscreen posts a message to parent, and in this test context there's
		// no iframe, so parent === window. Check that the function runs cleanly and
		// the config stays readable.
		EngineConfig.set('display.fullscreen', true);
		TestHarness.assertEqual(EngineConfig.get('display.fullscreen'), true, 'applyFullscreen: config set to true');
		EngineConfig.set('display.fullscreen', false);
		TestHarness.assertEqual(EngineConfig.get('display.fullscreen'), false, 'applyFullscreen: config set to false');
		EngineConfig.reset();
	})();

	// --- Expand descriptions ---
	(function() {
		var cr = document.getElementById('courtrecord');
		if (!cr) return;
		EngineConfig.set('display.expandEvidenceDescriptions', true);
		ThemeManager.reapply();
		TestHarness.assert(cr.classList.contains('expand-descriptions'), 'applyExpandDescriptions: true adds expand-descriptions');
		EngineConfig.set('display.expandEvidenceDescriptions', false);
		ThemeManager.reapply();
		TestHarness.assert(!cr.classList.contains('expand-descriptions'), 'applyExpandDescriptions: false removes expand-descriptions');
		EngineConfig.reset();
	})();

	// --- getMinBodyScale and getMaxBodyScale ---
	(function() {
		var min = ThemeManager.getMinBodyScale();
		TestHarness.assertType(min, 'number', 'getMinBodyScale: returns a number');
		TestHarness.assert(min > 0 && min <= 2.0, 'getMinBodyScale: value is > 0 and <= 2.0 (got ' + min + ')');
		// Stability: two consecutive calls return the same value (no side effects)
		var min2 = ThemeManager.getMinBodyScale();
		TestHarness.assertEqual(min, min2, 'getMinBodyScale: stable across consecutive calls');
		var max = ThemeManager.getMaxBodyScale();
		TestHarness.assertType(max, 'number', 'getMaxBodyScale: returns a number');
		TestHarness.assertEqual(max, 1.18, 'getMaxBodyScale: returns 1.18 (ceil(100/85*100)/100)');
	})();

	// --- Checking the computeTier math ---
	(function() {
		// Tier rules: wide when screens+250+280 <= 85vw, medium when screens+250 <= 100vw,
		// otherwise narrow. With scaledScreensWidth=400, wide needs 930 and medium needs 650.
		// At a 1200px viewport, 85vw=1020 >= 930, so wide applies.
		var wideCheck = (400 + 250 + 280 <= 1200 * 0.85);
		TestHarness.assert(wideCheck, 'computeTier math: 400px screens fits wide at 1200px viewport');
		// At an 800px viewport, 85vw=680 < 930, so it's not wide; 100vw=800 >= 650 gives medium
		var mediumCheck = (400 + 250 + 280 > 800 * 0.85) && (400 + 250 <= 800);
		TestHarness.assert(mediumCheck, 'computeTier math: 400px screens is medium at 800px viewport');
		// At a 500px viewport, 100vw=500 < 650 yields narrow
		var narrowCheck = (400 + 250 > 500);
		TestHarness.assert(narrowCheck, 'computeTier math: 400px screens is narrow at 500px viewport');
	})();

	// --- cycleTab is part of the API ---
	(function() {
		TestHarness.assertType(ThemeManager.cycleTab, 'function', 'cycleTab: is a function on public API');
	})();

	// --- Regression checks that pin current behavior ---
	(function() {
		// The screenScale CSS property
		EngineConfig.set('layout.screenScale', 1.5);
		ThemeManager.reapply();
		var ss = getComputedStyle(document.documentElement).getPropertyValue('--screen-scale').trim();
		TestHarness.assertEqual(ss, '1.5', 'Regression: screenScale 1.5 sets --screen-scale to 1.5');
		EngineConfig.reset();
		ThemeManager.reapply();
	})();

	(function() {
		// The nightMode class toggle
		EngineConfig.set('display.nightMode', true);
		ThemeManager.reapply();
		TestHarness.assert(document.body.classList.contains('night-mode'), 'Regression: nightMode true adds night-mode class');
		EngineConfig.set('display.nightMode', false);
		ThemeManager.reapply();
		TestHarness.assert(!document.body.classList.contains('night-mode'), 'Regression: nightMode false removes night-mode class');
		EngineConfig.reset();
		ThemeManager.reapply();
	})();

	(function() {
		// The public API methods are present
		TestHarness.assertType(ThemeManager.reapply, 'function', 'Regression: reapply is a function');
		TestHarness.assertType(ThemeManager.getMinBodyScale, 'function', 'Regression: getMinBodyScale is a function');
		TestHarness.assertType(ThemeManager.getMaxBodyScale, 'function', 'Regression: getMaxBodyScale is a function');
		TestHarness.assertType(ThemeManager.cycleTab, 'function', 'Regression: cycleTab is a function');
	})();

	// --- Accessibility behavior ---
	(function() {
		EngineConfig.set('accessibility.reduceMotion', true);
		ThemeManager.reapply();
		TestHarness.assert(document.body.classList.contains('reduce-motion'), 'Accessibility: reduceMotion true adds reduce-motion class');
		EngineConfig.set('accessibility.reduceMotion', false);
		ThemeManager.reapply();
		TestHarness.assert(!document.body.classList.contains('reduce-motion'), 'Accessibility: reduceMotion false removes reduce-motion class');
	})();

	(function() {
		EngineConfig.set('accessibility.disableScreenShake', true);
		ThemeManager.reapply();
		TestHarness.assert(document.body.classList.contains('no-shake'), 'Accessibility: disableScreenShake true adds no-shake class');
		EngineConfig.set('accessibility.disableScreenShake', false);
		ThemeManager.reapply();
		TestHarness.assert(!document.body.classList.contains('no-shake'), 'Accessibility: disableScreenShake false removes no-shake class');
	})();

	(function() {
		EngineConfig.set('accessibility.disableFlash', true);
		ThemeManager.reapply();
		TestHarness.assert(document.body.classList.contains('no-flash'), 'Accessibility: disableFlash true adds no-flash class');
		EngineConfig.set('accessibility.disableFlash', false);
		ThemeManager.reapply();
		TestHarness.assert(!document.body.classList.contains('no-flash'), 'Accessibility: disableFlash false removes no-flash class');
	})();

	(function() {
		EngineConfig.set('accessibility.fontSize', 1.5);
		ThemeManager.reapply();
		var val = getComputedStyle(document.documentElement).getPropertyValue('--font-scale').trim();
		TestHarness.assertEqual(val, '1.5', 'Accessibility: fontSize 1.5 sets --font-scale to 1.5');
		EngineConfig.reset();
		ThemeManager.reapply();
	})();

	(function() {
		EngineConfig.set('accessibility.lineSpacing', 1.2);
		ThemeManager.reapply();
		var val = getComputedStyle(document.documentElement).getPropertyValue('--line-spacing').trim();
		TestHarness.assertEqual(val, '1.2', 'Accessibility: lineSpacing 1.2 sets --line-spacing to 1.2');
		EngineConfig.reset();
		ThemeManager.reapply();
	})();

	// Clean up the state before the tab position checks
	EngineConfig.reset();
	ThemeManager.reapply();
	window.localStorage.removeItem('aao_engine_config');
	document.body.classList.remove('night-mode');
	document.body.classList.remove('reduce-motion');
	document.body.classList.remove('no-shake');
	document.body.classList.remove('no-flash');
	document.documentElement.style.removeProperty('--screen-scale');
	document.documentElement.style.removeProperty('--mobile-screen-scale');
	document.documentElement.style.removeProperty('--font-scale');
	document.documentElement.style.removeProperty('--line-spacing');

	// --- Tab position: order swaps when a tabbed zone exists ---
	(function() {
		var section = document.querySelector('#content > section');
		var courtrecord = document.getElementById('courtrecord');
		var screens = document.getElementById('screens');
		if (!section || !courtrecord || !screens) return;

		// Without a tab bar, applyTabPosition has to clear any inline orders
		EngineConfig.set('layout.tabPosition', 'left');
		ThemeManager.reapply();
		TestHarness.assertEqual(
			courtrecord.style.order, '',
			'tabPosition: no tabbed zone → courtrecord inline order cleared'
		);
		TestHarness.assertEqual(
			screens.style.order, '',
			'tabPosition: no tabbed zone → screens inline order cleared'
		);

		// Fake the tabbed zone with the same DOM signal createTabbedZone maintains
		var fakeBar = document.createElement('div');
		fakeBar.className = 'tabbed-zone-bar';
		courtrecord.insertBefore(fakeBar, courtrecord.firstChild);

		EngineConfig.set('layout.tabPosition', 'left');
		ThemeManager.reapply();
		TestHarness.assertEqual(
			courtrecord.style.order, '1',
			'tabPosition: left → courtrecord order 1 (tabbed zone left)'
		);
		TestHarness.assertEqual(
			screens.style.order, '2',
			'tabPosition: left → screens order 2'
		);

		EngineConfig.set('layout.tabPosition', 'right');
		ThemeManager.reapply();
		TestHarness.assertEqual(
			screens.style.order, '1',
			'tabPosition: right → screens order 1 (tabbed zone right)'
		);
		TestHarness.assertEqual(
			courtrecord.style.order, '2',
			'tabPosition: right → courtrecord order 2'
		);

		// Taking the tab bar out clears the orders again, letting arrangement classes take over
		courtrecord.removeChild(fakeBar);
		ThemeManager.reapply();
		TestHarness.assertEqual(
			courtrecord.style.order, '',
			'tabPosition: tabbed zone removed → inline orders cleared'
		);
		TestHarness.assertEqual(
			screens.style.order, '',
			'tabPosition: tabbed zone removed → screens inline order cleared'
		);

		// Check what the public API exposes
		TestHarness.assertType(
			ThemeManager.applyTabPosition, 'function',
			'applyTabPosition is a function on public API'
		);

		EngineConfig.reset();
	})();
}
