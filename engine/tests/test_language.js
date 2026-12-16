"use strict";
/**
 * Regression tests for the language system.
 */
function testLanguage() {
	TestHarness.suite('Language');

	// Languages is exposed as a global object
	TestHarness.assertDefined(Languages, 'Languages global object exists');
	TestHarness.assertType(Languages, 'object', 'Languages is an object');

	// Languages.setMainLanguage is defined
	TestHarness.assertType(Languages.setMainLanguage, 'function', 'Languages.setMainLanguage is a function');

	// Languages.requestFiles is defined
	TestHarness.assertType(Languages.requestFiles, 'function', 'Languages.requestFiles is a function');

	// translateNode is defined
	TestHarness.assertType(translateNode, 'function', 'translateNode is a function');

	// The l helper for localization lookups is defined
	TestHarness.assertType(l, 'function', 'l (localization lookup) is a function');

	// l('press') gives back a non-empty string
	var pressText = l('press');
	TestHarness.assert(
		typeof pressText === 'string' && pressText.length > 0,
		'l(press) returns a non-empty string'
	);

	// l('present') gives back a non-empty string
	var presentText = l('present');
	TestHarness.assert(
		typeof presentText === 'string' && presentText.length > 0,
		'l(present) returns a non-empty string'
	);

	// l('start') gives back a non-empty string
	var startText = l('start');
	TestHarness.assert(
		typeof startText === 'string' && startText.length > 0,
		'l(start) returns a non-empty string'
	);

	// l('back') gives back a non-empty string
	var backText = l('back');
	TestHarness.assert(
		typeof backText === 'string' && backText.length > 0,
		'l(back) returns a non-empty string'
	);

	// translateNode translates elements carrying a data-locale-content attribute
	var testEl = document.createElement('span');
	testEl.setAttribute('data-locale-content', 'start');
	translateNode(testEl);
	TestHarness.assert(
		testEl.textContent.length > 0,
		'translateNode translates elements with data-locale-content attribute'
	);
}
