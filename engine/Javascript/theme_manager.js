"use strict";
/*
Ace Attorney Online - Theme manager

Config-driven CSS theming, display settings, and layout controls.
It updates the DOM and CSS in response to EngineConfig changes.
Targets ES2017: no import/export and no ES2018+ features.
*/

// Module descriptor
Modules.load(new Object({
	name : 'theme_manager',
	dependencies : ['engine_config', 'engine_events', 'input_registry', 'page_loaded'],
	init : function()
	{
		ThemeManager._init();
	}
}));

// Module internals

var ThemeManager = (function() {
	let customStyleEl = null;
	let currentLayoutTier = 'wide';
	let tabbedZoneBar = null;
	let tabbedZoneContent = null;
	let userOverrodeNarrowMode = false;
	let activeTab = 'evidence';
	let lastNonSettingsTab = 'evidence';
	let lastTabPressTime = 0;

	// ============================================================
	// SECTION: Constant values
	// ============================================================

	// Recognised arrangement values and their types
	var ARRANGEMENT_CLASSES = [
		'1-2-3', '1-3-2', '2-1-3', '2-3-1', '3-1-2', '3-2-1',
		'12-3', '21-3', '13-2', '31-2',
		'1-23', '1-32'
	];

	function getArrangementType(value) {
		// Row layout: X-Y-Z (3 single digits separated by dashes)
		if (value && value.length === 5 && value.charAt(1) === '-' && value.charAt(3) === '-') return 'row';
		// Screen-top layout: X-YZ (a digit, a dash, and two digits)
		if (value && value.length === 4 && value.charAt(1) === '-') return 'top';
		// Mixed layout: XY-Z (two digits, a dash, and one digit)
		if (value && value.length === 4 && value.charAt(2) === '-') return 'mixed';
		return 'row'; // Fallback
	}

	// ============================================================
	// SECTION: Apply functions (config to DOM/CSS)
	// ============================================================

	function applyAll() {
		applyBodyWidth();
		applyScale();
		applyNightMode();
		applyPixelated();
		applyCustomCSS();
		applyMute();
		applyInstantText();
		applyExpandDescriptions();
		applyBlipVolume();
		applyHideHeader();
		applyFullscreen();
		applyPanelWidths();
		applyPanelArrangement();
		applyNarrowMode();
		applyAccessibility();
		applyTabPosition();
	}

	/**
	 * Swap the caseScreen and tabbed evidence-settings order while tab mode is
	 * active. Inline order overrides the wide-mode arrangement-* CSS classes;
	 * when no tabbed zone exists, inline orders are cleared so panelArrangement
	 * is the single source of truth again.
	 */
	function applyTabPosition() {
		var position = EngineConfig.get('layout.tabPosition') || 'right';
		var courtrecord = document.getElementById('courtrecord');
		var screens = document.getElementById('screens');
		if (!courtrecord || !screens) return;

		var tabsActive = !!document.querySelector('.tabbed-zone-bar');
		if (!tabsActive) {
			courtrecord.style.order = '';
			screens.style.order = '';
			return;
		}
		if (position === 'left') {
			courtrecord.style.order = '1';
			screens.style.order = '2';
		} else {
			screens.style.order = '1';
			courtrecord.style.order = '2';
		}
	}

	/**
	 * Compute the scaled screens width from the viewport height and screen scale.
	 * Both updateLayoutMode() and getMinBodyScale() use it.
	 */
	function computeScaledScreensWidth() {
		var header = document.querySelector('header.compact');
		var headerH = (header && header.style.display !== 'none') ? header.offsetHeight : 0;
		var boundedHeight = window.innerHeight - headerH;
		var metaH = 18;
		var gapPx = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.7;
		var totalPreZoomH = metaH + (2 * gapPx) + (2 * 192);
		var fitScale = boundedHeight / totalPreZoomH;
		var screenScale = EngineConfig.get('layout.screenScale') || 1;
		return 256 * fitScale * screenScale;
	}

	// Base flex values match a slider of 1.0 (the original panel proportions)
	var EVIDENCE_BASE_FLEX = 0.7;
	var SETTINGS_BASE_FLEX = 0.4;
	// Saved values for when a non-wide or tabs mode overrides them
	var savedEvidenceScale = null;
	var savedSettingsScale = null;
	var savedScreenScale = null;
	var flexOverridden = false;

	function applyPanelWidths() {
		var evidenceScale = EngineConfig.get('layout.evidenceWidth') || 1;
		var settingsScale = EngineConfig.get('layout.settingsWidth') || 1;
		var rawE = EVIDENCE_BASE_FLEX * evidenceScale;
		var rawS = SETTINGS_BASE_FLEX * settingsScale;
		// Normalize so the sum is at least 1.0. When flex-grow values sum below 1,
		// CSS distributes only that fraction of the free space and leaves a gap.
		var sum = rawE + rawS;
		if (sum < 1) {
			var scale = 1 / sum;
			rawE *= scale;
			rawS *= scale;
		}
		var root = document.documentElement;
		root.style.setProperty('--evidence-flex', String(rawE));
		root.style.setProperty('--settings-flex', String(rawS));
	}

	function computeAutoFitScreenSize() {
		const section = document.querySelector('#content > section');
		if (!section) return;

		// Skip auto-fit on mobile portrait, where CSS zoom handles it.
		// Desktop portrait windows still use auto-fit.
		var isMobilePortrait = window.matchMedia &&
			window.matchMedia('(orientation: portrait) and (hover: none)').matches;
		if (isMobilePortrait) return;

		const sectionHeight = section.clientHeight;
		const sectionWidth = section.clientWidth;
		if (sectionHeight <= 0 || sectionWidth <= 0) return;

		const metaHeight = 18; // --meta-height value
		const gapPx = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.7; // 0.7em converted to px

		let singleScreenWidth, singleScreenHeight;

		// Base screens height: meta + 2 gaps + 2 screens, plus 32px in examination mode.
		// Computed before the tier check so margin compensation works for every tier.
		let totalPreZoomH = metaHeight + (2 * gapPx) + (2 * 192);
		var screenBottom = document.getElementById('screen-bottom');
		if (screenBottom && screenBottom.classList.contains('examination')) {
			totalPreZoomH += 32;
		}

		if (currentLayoutTier === 'narrow') {
			// Narrow mode fits screens to the section width, not its height
			singleScreenWidth = sectionWidth;
			singleScreenHeight = singleScreenWidth * (192 / 256);
		} else {
			// Wide and medium modes fit the total #screens height to the section height.
			// The transform covers everything inside #screens (meta + gaps + both screens),
			// so sectionHeight divided by the total pre-scale height yields the scale.
			let fitScale = sectionHeight / totalPreZoomH;
			singleScreenWidth = 256 * fitScale;
			singleScreenHeight = 192 * fitScale;

			// Cap at the section width so screens don't overflow horizontally
			if (singleScreenWidth > sectionWidth) {
				singleScreenWidth = sectionWidth;
				singleScreenHeight = singleScreenWidth * (192 / 256);
			}
		}

		// Apply --screen-scale as the user's multiplier
		const scale = EngineConfig.get('layout.screenScale') || 1;
		singleScreenHeight *= scale;
		singleScreenWidth *= scale;

		// Re-cap after applying the user scale in case it pushed past the width
		if (singleScreenWidth > sectionWidth) {
			const ratio = sectionWidth / singleScreenWidth;
			singleScreenWidth *= ratio;
			singleScreenHeight *= ratio;
		}

		// Compute the content scale factor, or how much to zoom 256x192 content
		const contentScale = singleScreenWidth / 256;

		const root = document.documentElement;
		root.style.setProperty('--screen-auto-width', singleScreenWidth + 'px');
		root.style.setProperty('--screen-auto-height', singleScreenHeight + 'px');
		root.style.setProperty('--screen-content-scale', String(contentScale));

		// Compensate margins for transform: scale(), replacing the zoom flow behavior.
		// margin = base_dimension × (scale - 1)
		var marginRight = 256 * (contentScale - 1);
		var marginBottom = totalPreZoomH * (contentScale - 1);
		root.style.setProperty('--screen-margin-right', marginRight + 'px');
		root.style.setProperty('--screen-margin-bottom', marginBottom + 'px');
	}

	function applyBodyWidth() {
		var scale = EngineConfig.get('layout.bodyWidth') || 1;
		// A default of 1.0 equals 85vw; the slider adjusts the viewport percentage.
		var vw = Math.round(85 * scale);
		if (vw > 100) vw = 100;
		document.documentElement.style.setProperty('--body-max-width', vw + 'vw');
	}

	function applyScale() {
		const screenScale = EngineConfig.get('layout.screenScale');
		const mobileScale = EngineConfig.get('layout.mobileScreenScale');
		if (screenScale !== undefined) {
			document.documentElement.style.setProperty('--screen-scale', String(screenScale));
		}
		if (mobileScale !== undefined) {
			document.documentElement.style.setProperty('--mobile-screen-scale', String(mobileScale));
		}
		capMobileScale();
		computeAutoFitScreenSize();
	}

	/** Cap --mobile-screen-scale so the scaled #screens (with box-shadow)
	 *  never exceed the viewport width. Updates --mobile-screen-scale-capped
	 *  and --screen-margin-bottom-mobile to match. */
	function capMobileScale() {
		var mobileScale = parseFloat(
			getComputedStyle(document.documentElement).getPropertyValue('--mobile-screen-scale')
		) || 1.4;
		var screenWidth = parseFloat(
			getComputedStyle(document.documentElement).getPropertyValue('--screen-width')
		) || 256;
		// 6px covers the 3px box-shadow on each side of the screen children
		var maxScale = window.innerWidth / (screenWidth + 6);
		var capped = Math.min(mobileScale, maxScale);
		document.documentElement.style.setProperty('--mobile-screen-scale-capped', String(capped));

		// Compute mobile margin-bottom from the capped scale
		var metaHeight = 18;
		var gapPx = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.7;
		var totalH = metaHeight + (2 * gapPx) + (2 * 192);
		var screenBottom = document.getElementById('screen-bottom');
		if (screenBottom && screenBottom.classList.contains('examination')) {
			totalH += 32;
		}
		document.documentElement.style.setProperty(
			'--screen-margin-bottom-mobile',
			(totalH * (capped - 1)) + 'px'
		);
	}

	function applyNightMode() {
		const enabled = EngineConfig.get('display.nightMode');
		if (enabled) {
			document.body.classList.add('night-mode');
		} else {
			document.body.classList.remove('night-mode');
		}
	}

	function applyPixelated() {
		const enabled = EngineConfig.get('display.pixelated');
		const screens = document.getElementById('screens');
		if (screens) {
			if (enabled) {
				screens.classList.add('pixelated');
			} else {
				screens.classList.remove('pixelated');
			}
		}
	}

	function applyCustomCSS() {
		const css = EngineConfig.get('theme.customCSS');
		if (css) {
			if (!customStyleEl) {
				customStyleEl = document.createElement('style');
				customStyleEl.id = 'aao-custom-theme';
				document.head.appendChild(customStyleEl);
			}
			customStyleEl.textContent = css;
		} else if (customStyleEl) {
			customStyleEl.textContent = '';
		}
	}

	function applyMute() {
		const muted = EngineConfig.get('display.mute');
		if (typeof Howler !== 'undefined') {
			Howler.mute(!!muted);
		}
	}

	function applyInstantText() {
		const enabled = EngineConfig.get('display.instantText');
		if (typeof top_screen !== 'undefined' && top_screen && top_screen.setInstantMode) {
			top_screen.setInstantMode(!!enabled);
		}
	}

	function applyExpandDescriptions() {
		const enabled = EngineConfig.get('display.expandEvidenceDescriptions');
		const cr = document.getElementById('courtrecord');
		if (cr) {
			if (enabled) {
				cr.classList.add('expand-descriptions');
			} else {
				cr.classList.remove('expand-descriptions');
			}
		}
	}

	function applyBlipVolume() {
		if (typeof SoundHowler === 'undefined') return;
		const volume = EngineConfig.get('display.blipVolume');
		if (volume === undefined) return;
		for (let i = 1; i <= 3; i++) {
			try {
				SoundHowler.setSoundVolume('voice_-' + i, volume);
			} catch (e) {
				// The voice isn't registered when the case doesn't use it
			}
		}
	}

	function applyHideHeader() {
		var hidden = EngineConfig.get('display.hideHeader');
		var header = document.querySelector('header.compact');
		if (!header) return;
		if (hidden) {
			header.style.display = 'none';
		} else {
			header.style.display = '';
		}
		// Tell the parent frame to update its toolbar styling
		try {
			if (window.parent && window.parent !== window) {
				window.parent.postMessage({
					type: 'aao-header-visibility',
					hidden: !!hidden,
					title: document.getElementById('title') ? document.getElementById('title').textContent : '',
					author: document.getElementById('author') ? document.getElementById('author').textContent.replace(/^--\s*/, '') : ''
				}, '*');
			}
		} catch (e) { /* Cross-origin restriction */ }
	}

	function applyFullscreen() {
		var enabled = EngineConfig.get('display.fullscreen');
		// Ask the parent frame (launcher) to toggle Tauri window fullscreen
		try {
			if (window.parent && window.parent !== window) {
				window.parent.postMessage({
					type: 'aao-fullscreen',
					fullscreen: !!enabled
				}, '*');
			}
		} catch (e) { /* Cross-origin restriction */ }
	}

	function applyNarrowMode() {
		currentLayoutTier = ''; // Force re-evaluation
		updateLayoutMode();
	}

	function toggleBodyClass(configPath, className) {
		if (EngineConfig.get(configPath)) {
			document.body.classList.add(className);
		} else {
			document.body.classList.remove(className);
		}
	}

	function applyAccessibility() {
		toggleBodyClass('accessibility.reduceMotion', 'reduce-motion');
		toggleBodyClass('accessibility.disableScreenShake', 'no-shake');
		toggleBodyClass('accessibility.disableFlash', 'no-flash');
		// fontSize and lineSpacing use CSS custom properties, a different pattern
		var root = document.documentElement;
		var fontSize = EngineConfig.get('accessibility.fontSize');
		if (fontSize !== undefined && fontSize !== 1) {
			root.style.setProperty('--font-scale', String(fontSize));
		} else {
			root.style.removeProperty('--font-scale');
		}
		var lineSpacing = EngineConfig.get('accessibility.lineSpacing');
		if (lineSpacing !== undefined && lineSpacing !== 1) {
			root.style.setProperty('--line-spacing', String(lineSpacing));
		} else {
			root.style.removeProperty('--line-spacing');
		}
	}

	// ============================================================
	// SECTION: Layout tier detection and flex management
	// ============================================================

	/**
	 * Compute the layout tier from the scaled screens width and the viewport.
	 * Viewport-based projections prevent oscillation.
	 * @param {number} scaledScreensWidth - Precomputed scaled screens width
	 * @returns {'wide'|'medium'|'narrow'}
	 */
	function computeTier(scaledScreensWidth) {
		var viewportWidth = document.documentElement.clientWidth;
		var userBodyScale = EngineConfig.get('layout.bodyWidth') || 1;
		var wideVw = Math.round(85 * userBodyScale);
		if (wideVw > 100) wideVw = 100;
		var expectedWideWidth = viewportWidth * (wideVw / 100);
		var expectedMediumWidth = viewportWidth; // Non-wide modes force 100vw

		if (scaledScreensWidth + 250 + 280 <= expectedWideWidth) return 'wide';
		if (scaledScreensWidth + 250 <= expectedMediumWidth) return 'medium';
		return 'narrow';
	}

	/** Save the current flex and scale values, then set defaults when entering a non-wide mode. */
	function saveFlex() {
		if (flexOverridden) return;
		savedEvidenceScale = EngineConfig.get('layout.evidenceWidth') || 1;
		savedSettingsScale = EngineConfig.get('layout.settingsWidth') || 1;
		savedScreenScale = EngineConfig.get('layout.screenScale') || 1;
		flexOverridden = true;
		var root = document.documentElement;
		root.style.setProperty('--evidence-flex', String(EVIDENCE_BASE_FLEX));
		root.style.setProperty('--settings-flex', String(SETTINGS_BASE_FLEX));
		// Note: --screen-scale is intentionally not overridden here. It mirrors
		// the user's layout.screenScale config (asserted by tests), and non-wide
		// layouts instead rely on computeAutoFitScreenSize's width capping.
		root.style.setProperty('--body-max-width', '100vw');
		computeAutoFitScreenSize();
	}

	/** Restore the saved flex and scale values when returning to wide mode. */
	function restoreFlex() {
		if (!flexOverridden) return;
		flexOverridden = false;
		var root = document.documentElement;
		root.style.setProperty('--evidence-flex', String(EVIDENCE_BASE_FLEX * ((savedEvidenceScale !== null) ? savedEvidenceScale : 1)));
		root.style.setProperty('--settings-flex', String(SETTINGS_BASE_FLEX * ((savedSettingsScale !== null) ? savedSettingsScale : 1)));
		if (savedScreenScale !== null) {
			root.style.setProperty('--screen-scale', String(savedScreenScale));
			computeAutoFitScreenSize();
		}
		applyBodyWidth();
		savedEvidenceScale = null;
		savedSettingsScale = null;
		savedScreenScale = null;
	}

	function updateLayoutMode() {
		var section = document.querySelector('#content > section');
		var screens = document.getElementById('screens');
		var courtrecord = document.getElementById('courtrecord');
		var settings = document.getElementById('player-parametres');
		if (!section || !screens) return;

		var content = section.parentElement;

		var newTier = computeTier(computeScaledScreensWidth());

		if (newTier === currentLayoutTier) return;
		currentLayoutTier = newTier;

		var narrowMode;
		if (userOverrodeNarrowMode) {
			narrowMode = EngineConfig.get('layout.narrowMode') || 'tabs';
		} else {
			narrowMode = (newTier === 'medium') ? 'tabs' : 'stack';
		}

		if (newTier === 'wide') {
			// Check whether the user explicitly chose tabs while in wide mode
			if (userOverrodeNarrowMode && narrowMode === 'tabs') {
				removeTabbedZone(section, courtrecord, settings);
				if (settings) { settings.style.display = 'none'; }
				createTabbedZone(courtrecord, settings);
				if (courtrecord) { courtrecord.style.flexGrow = '1'; }
			} else {
				removeTabbedZone(section, courtrecord, settings);
				if (settings) { settings.style.display = ''; }
				if (courtrecord) { courtrecord.style.flexGrow = ''; }
			}
			section.classList.remove('layout-stack');
			if (content) content.classList.remove('layout-stack');
		} else if (newTier === 'medium' && narrowMode === 'tabs') {
			removeTabbedZone(section, courtrecord, settings);
			if (settings) { settings.style.display = 'none'; }
			createTabbedZone(courtrecord, settings);
			// In tabs mode, courtrecord is the only panel that grows in the row.
			// Force flex-grow:1 so it fills the space regardless of the evidence width slider.
			if (courtrecord) { courtrecord.style.flexGrow = '1'; }
			section.classList.remove('layout-stack');
			if (content) content.classList.remove('layout-stack');
		} else {
			// Medium with stack, or narrow
			removeTabbedZone(section, courtrecord, settings);
			if (settings) { settings.style.display = ''; }
			if (courtrecord) { courtrecord.style.flexGrow = ''; }
			section.classList.add('layout-stack');
			if (content) content.classList.add('layout-stack');
		}

		// Check whether tabs are active (medium/tabs or wide with a tabs override)
		var tabsActive = (newTier === 'medium' && narrowMode === 'tabs') ||
			(newTier === 'wide' && userOverrodeNarrowMode && narrowMode === 'tabs');

		// In non-layout modes, reset flex to defaults and restore it on return
		var isLayoutFree = !tabsActive && newTier === 'wide';
		if (isLayoutFree) { restoreFlex(); } else { saveFlex(); }

		// Notify the settings panel to hide layout controls in tabs or non-wide modes.
		// Pass whether wide mode is possible so the narrowMode selector can show.
		var wideIsPossible = (newTier === 'wide');
		if (typeof SettingsPanel !== 'undefined' && SettingsPanel.updateLayoutTier) {
			SettingsPanel.updateLayoutTier(tabsActive ? 'tabs' : currentLayoutTier, wideIsPossible);
		}
		applyTabPosition();
	}

	// ============================================================
	// SECTION: Tabbed zone management
	// ============================================================

	function createTabbedZone(courtrecord, settings) {
		if (tabbedZoneBar) return; // Already created

		tabbedZoneBar = document.createElement('div');
		tabbedZoneBar.className = 'tabbed-zone-bar';
		tabbedZoneBar.style.display = 'flex';

		const evidenceBtn = document.createElement('a');
		evidenceBtn.className = 'tab-button active';
		evidenceBtn.setAttribute('data-tab', 'evidence');
		evidenceBtn.textContent = 'Evidence';
		evidenceBtn.addEventListener('click', function() { switchTab('evidence'); });
		tabbedZoneBar.appendChild(evidenceBtn);

		const settingsBtn = document.createElement('a');
		settingsBtn.className = 'tab-button';
		settingsBtn.setAttribute('data-tab', 'settings');
		settingsBtn.textContent = 'Settings';
		settingsBtn.addEventListener('click', function() { switchTab('settings'); });
		tabbedZoneBar.appendChild(settingsBtn);

		// Put the tab bar first inside courtrecord
		courtrecord.insertBefore(tabbedZoneBar, courtrecord.firstChild);

		// Create the settings content container
		tabbedZoneContent = document.createElement('div');
		tabbedZoneContent.className = 'tabbed-zone-content';
		tabbedZoneContent.style.display = 'none';
		courtrecord.appendChild(tabbedZoneContent);

		// Move the settings panel into the content area
		if (settings) {
			tabbedZoneContent.appendChild(settings);
			settings.style.display = '';
			settings.style.width = '100%';
			settings.style.border = 'none';
		}

		activeTab = 'evidence';
	}

	function removeTabbedZone(section, courtrecord, settings) {
		if (!tabbedZoneBar) return;

		// Always clear inline styles, even if settings was moved out for measurement
		if (settings) {
			settings.style.width = '';
			settings.style.border = '';
		}

		// Move settings back to the section only while they're still in the tabbed zone
		if (settings && tabbedZoneContent && tabbedZoneContent.contains(settings)) {
			section.appendChild(settings);
		}

		// Remove the tab bar and content container
		if (tabbedZoneBar && tabbedZoneBar.parentNode) {
			tabbedZoneBar.parentNode.removeChild(tabbedZoneBar);
		}
		if (tabbedZoneContent && tabbedZoneContent.parentNode) {
			tabbedZoneContent.parentNode.removeChild(tabbedZoneContent);
		}
		tabbedZoneBar = null;
		tabbedZoneContent = null;

		// Restore visibility of the evidence sections
		const crEvidence = document.getElementById('cr_evidence');
		const crProfiles = document.getElementById('cr_profiles');
		if (crEvidence) crEvidence.style.display = '';
		if (crProfiles) crProfiles.style.display = '';

		activeTab = 'evidence';
	}

	function switchTab(tab) {
		activeTab = tab;
		var cr = document.getElementById('courtrecord');
		var crEvidence = document.getElementById('cr_evidence');
		var crProfiles = document.getElementById('cr_profiles');

		if (tab === 'evidence') {
			// Show the evidence section; CSS picks the visible panel through the .evidence class
			if (cr) { cr.classList.remove('profiles'); cr.classList.add('evidence'); }
			if (crEvidence) crEvidence.style.display = '';
			if (crProfiles) crProfiles.style.display = '';
			if (tabbedZoneContent) tabbedZoneContent.style.display = 'none';
		} else if (tab === 'profiles') {
			// Show the profiles section
			if (cr) { cr.classList.remove('evidence'); cr.classList.add('profiles'); }
			if (crEvidence) crEvidence.style.display = '';
			if (crProfiles) crProfiles.style.display = '';
			if (tabbedZoneContent) tabbedZoneContent.style.display = 'none';
		} else {
			// Settings tab: hide evidence and profiles, show settings content
			if (crEvidence) crEvidence.style.display = 'none';
			if (crProfiles) crProfiles.style.display = 'none';
			if (tabbedZoneContent) tabbedZoneContent.style.display = '';
		}

		// Update active tab styling; both evidence and profiles highlight the "Evidence" button
		if (tabbedZoneBar) {
			var buttons = tabbedZoneBar.querySelectorAll('.tab-button');
			for (var i = 0; i < buttons.length; i++) {
				var btnTab = buttons[i].getAttribute('data-tab');
				// The "Evidence" button is active on both evidence and profiles tabs
				if ((tab === 'evidence' || tab === 'profiles') && btnTab === 'evidence') {
					buttons[i].classList.add('active');
				} else if (tab === 'settings' && btnTab === 'settings') {
					buttons[i].classList.add('active');
				} else {
					buttons[i].classList.remove('active');
				}
			}
		}
	}

	function cycleTab() {
		// Works only while the tabbed zone is active
		if (!tabbedZoneBar) return;

		var now = Date.now();
		var isDoublePress = (now - lastTabPressTime) < 300;
		lastTabPressTime = now;

		if (isDoublePress) {
			// Double press toggles Settings on and off
			if (activeTab === 'settings') {
				// Return to the last non-settings tab
				switchTab(lastNonSettingsTab);
			} else {
				// Open settings and remember the previous tab
				lastNonSettingsTab = activeTab;
				switchTab('settings');
			}
		} else {
			// Single press cycles Evidence and Profiles, or exits Settings
			if (activeTab === 'settings') {
				switchTab(lastNonSettingsTab);
			} else if (activeTab === 'evidence') {
				switchTab('profiles');
			} else {
				switchTab('evidence');
			}
		}
	}

	function applyPanelArrangement() {
		var arrangement = EngineConfig.get('layout.panelArrangement') || '1-2-3';
		var section = document.querySelector('#content > section');
		var content = section ? section.parentElement : null;
		var courtrecord = document.getElementById('courtrecord');
		var settings = document.getElementById('player-parametres');
		if (!section) return;

		// Clear inline styles left behind by a previous arrangement or tab mode
		if (courtrecord) {
			courtrecord.style.overflow = '';
			courtrecord.style.width = '';
			courtrecord.style.height = '';
			courtrecord.style.order = '';
			courtrecord.style.flex = '';
		}
		if (settings) {
			settings.style.overflow = '';
			settings.style.width = '';
			settings.style.height = '';
			settings.style.border = '';
			settings.style.display = '';
			settings.style.order = '';
			settings.style.flex = '';
		}

		// Remove every arrangement class
		for (var i = 0; i < ARRANGEMENT_CLASSES.length; i++) {
			section.classList.remove('arrangement-' + ARRANGEMENT_CLASSES[i]);
		}

		// Apply the new arrangement class; the default 1-2-3 needs none
		if (arrangement !== '1-2-3') {
			section.classList.add('arrangement-' + arrangement);
		}

		// Set scroll behavior for the arrangement type.
		// Non-row arrangements wrap panels, so the section needs height:auto
		// to grow past the viewport and content needs overflow:auto to scroll.
		var type = getArrangementType(arrangement);
		if (type === 'row') {
			section.style.height = '';
			section.style.overflow = '';
			if (content) content.style.overflow = '';
		} else {
			section.style.height = 'auto';
			section.style.overflow = 'visible';
			if (content) content.style.overflow = 'auto';
		}

		// Re-evaluate the layout tier because the row's panel composition changed
		currentLayoutTier = ''; // Force re-evaluation
		updateLayoutMode();
	}

	// ============================================================
	// SECTION: Config change router
	// ============================================================

	// Map config paths to handlers for direct matches
	var CONFIG_HANDLERS = {
		'layout.bodyWidth': applyBodyWidth,
		'layout.screenScale': applyScale,
		'layout.mobileScreenScale': applyScale,
		'display.nightMode': applyNightMode,
		'display.pixelated': applyPixelated,
		'theme.customCSS': applyCustomCSS,
		'display.mute': applyMute,
		'display.instantText': applyInstantText,
		'display.expandEvidenceDescriptions': applyExpandDescriptions,
		'display.blipVolume': applyBlipVolume,
		'display.hideHeader': applyHideHeader,
		'display.fullscreen': applyFullscreen,
		'layout.panelArrangement': applyPanelArrangement,
		'layout.tabPosition': applyTabPosition,
		'layout.evidenceWidth': applyPanelWidths,
		'layout.settingsWidth': applyPanelWidths
	};

	function onConfigChanged(data) {
		if (!data.path) {
			applyAll();
			return;
		}
		var handler = CONFIG_HANDLERS[data.path];
		if (handler) {
			handler();
		} else if (data.path === 'layout.narrowMode') {
			userOverrodeNarrowMode = true;
			applyNarrowMode();
		} else if (data.path.indexOf('accessibility') === 0) {
			applyAccessibility();
		}
	}

	// ============================================================
	// SECTION: Public interface
	// ============================================================

	return {
		_init: function() {
			// Detect whether the user explicitly overrode narrowMode
			try {
				const stored = window.localStorage.getItem('aao_engine_config');
				if (stored) {
					const diff = JSON.parse(stored);
					userOverrodeNarrowMode = !!(diff.layout && diff.layout.narrowMode !== undefined);
				}
			} catch (e) { /* Ignore parse errors */ }

			applyAll();
			EngineEvents.on('config:changed', onConfigChanged, 0, 'engine');

			// Listen for tab cycling input with no source filter, so keyboard and gamepad both work
			EngineEvents.on('input:action', function(data) {
				if (data.action === 'crSwitchTab') {
					cycleTab();
				}
			}, 0, 'engine');

			InputRegistry.register({ action: 'switchToSettings', label: 'switch to settings (double-press)', keyboard: 'Tab ×2', gamepad: 'Y ×2', source: 'engine', module: 'theme_manager' });

			// Listen for config sync messages from the parent frame
			window.addEventListener('message', function(e) {
				if (e.data && e.data.type === 'aao-set-config' && e.data.path) {
					EngineConfig.set(e.data.path, e.data.value);
				}
			});

			// Observe section resizes to recompute the layout tier and auto-fit screen size
			const section = document.querySelector('#content > section');
			if (section && typeof ResizeObserver !== 'undefined') {
				new ResizeObserver(function() {
					updateLayoutMode();
					capMobileScale();
					computeAutoFitScreenSize();
				}).observe(section);
			}

			// Watch #screen-bottom for class changes from examination mode toggles,
			// recalculating screen zoom when the extra bar appears or disappears
			var screenBottom = document.getElementById('screen-bottom');
			if (screenBottom) {
				new MutationObserver(function() {
					capMobileScale();
					computeAutoFitScreenSize();
				}).observe(screenBottom, { attributes: true, attributeFilter: ['class'] });
			}

			// Run the first layout mode evaluation once the DOM has rendered
			setTimeout(function() {
				updateLayoutMode();
			}, 100);
		},

		/**
		 * Re-apply every theme setting from the current config.
		 * Useful after EngineEvents.clear() destroys the config:changed listener.
		 */
		reapply: function() {
			applyAll();
		},

		/**
		 * Cycle between the Evidence, Profiles, and Settings tabs.
		 * Single press toggles Evidence and Profiles; a double press (~300ms) toggles Settings.
		 * Does nothing in wide mode, where there's no tabbed zone.
		 */
		cycleTab: cycleTab,

		/** Re-apply the tab position order, exposed for tests and plugins. */
		applyTabPosition: applyTabPosition,

		/**
		 * Compute the minimum bodyWidth scale that keeps wide mode.
		 * Returns a scale value such as 0.8, or 0 when wide mode is impossible at any scale.
		 */
		getMinBodyScale: function() {
			var scaledScreensWidth = computeScaledScreensWidth();
			var wideThreshold = scaledScreensWidth + 250 + 280;
			var viewportWidth = document.documentElement.clientWidth;
			if (viewportWidth <= 0) return 0;
			// wideThreshold <= viewportWidth * (85 * scale / 100)
			// scale >= wideThreshold / (viewportWidth * 0.85)
			var minScale = wideThreshold / (viewportWidth * 0.85);
			// Round up to the nearest step (0.01)
			minScale = Math.ceil(minScale * 100) / 100;
			return minScale > 2.0 ? 0 : minScale;
		},

		/**
		 * Compute the maximum useful bodyWidth scale, where the body reaches 100vw.
		 * Past this point the body is already full viewport width, so more has no effect.
		 */
		getMaxBodyScale: function() {
			// Body max-width is 85 * scale vw, capped at 100vw
			// 85 * scale = 100, so scale = 100/85 ≈ 1.176
			var maxScale = Math.ceil((100 / 85) * 100) / 100;
			return maxScale;
		}
	};
})();

// Exported variables


// Exported functions


// End of module
Modules.complete('theme_manager');
