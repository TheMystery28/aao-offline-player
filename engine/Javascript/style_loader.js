"use strict";
/*
 * Ace Attorney Online - CSS style loader
 *
 * CSS now loads through standard <link> tags in PHP. The vendor-prefix and
 * data-URI conversion (StyleFixer) was removed because every CSS property in
 * use (transition, transform, linear-gradient, @keyframes, flex) has been
 * unprefixed in browsers since 2014-2015.
 *
 * The module stays as a stub so the 7 modules that list 'style_loader' in
 * their dependencies keep resolving correctly.
 */

// Module descriptor
Modules.load(new Object({
	name : 'style_loader',
	dependencies : [],
	init : function(){
		// Remove the loading mask; CSS is already loaded through <link> tags
		var loading_mask = document.getElementById('loading-mask');
		if(loading_mask && loading_mask.parentNode)
		{
			loading_mask.parentNode.removeChild(loading_mask);
		}
	}
}));

// Exported variables
var style_loading_bar = null;

// Exported functions

/**
 * Include a CSS stylesheet by name.
 * This is a no-op because CSS now loads through static <link> tags in PHP.
 * Kept for backward compatibility.
 */
function includeStyle(name, generated, param)
{
	// No-op: CSS is loaded through <link> tags
}

// End of module
Modules.complete('style_loader');
