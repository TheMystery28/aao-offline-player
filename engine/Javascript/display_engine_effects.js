"use strict";
/*
Ace Attorney Online - Top-screen effect handlers

*/

// Module descriptor
Modules.load(new Object({
	name : 'display_engine_effects',
	dependencies : ['display_engine_globals', 'frame_data', 'events', 'objects', 'nodes'],
	init : function() {}
}));

// Module internals

// Exported variables

// Exported functions

// Takes a screen_display node to position the fade holder and match its size
function ScreenFadeDisplay(screen_display, render_buffer) 
{
	var self = this;
	self.render_buffer = render_buffer || new CallbackBuffer();
	
	// DOM layout
	self.container = document.createElement('div');
	addClass(self.container, 'fadeholder');
	
	// Set up a screen fade
	self.setScreenFade = function(duration, colour, type, position) 
	{
		// Add the fade holder in its starting state
		var opacity = (type == FADEMODE_FADEIN) ? 1 : 0;
		var newOpacity = (type == FADEMODE_FADEIN) ? 0 : 1;
		self.container.style.opacity = opacity;
 		self.container.style.background = colour;
		
		// Match the fade holder's width so scrolling works
		var place_display = screen_display.place_display.render;
		self.container.style.width = place_display.style.width;

		// A fade over everything needs a z-index above the text box, so add the matching class
		if(position == FADEPOS_EVERYTHING) 
		{
			addClass(self.container, 'fadeall');
		}
		// Otherwise remove the class in case the previous frame used it
		else 
		{
			removeClass(self.container, 'fadeall');
		}
		
		// Insert the fade holder at the right DOM position
		var node;

		switch(position) {

			case FADEPOS_BGONLY:
				node = screen_display.characters_display.render;
				break;
			
			case FADEPOS_BGCHARACTER:
				node = screen_display.characters_display.render;
				break;

			case FADEPOS_BEHINDTEXT:
				node = screen_display.popups_display.render;
				break;

			case FADEPOS_EVERYTHING:
				node = screen_display.text_display.render;
				break;

			default:
				console.error('AAO Error: Invalid screen fade position!')
				node = null;
				break;
		}
		var ref_node = (position == FADEPOS_BGONLY) ? node : node.nextSibling;

		node.parentNode.insertBefore(self.container, ref_node);

		// Configure the transition and fade
		if(duration > 0) 
		{
			self.render_buffer.callWithLatency(function() {
				setTransition(self.container, 'opacity', true, duration / 1000);
				self.container.style.opacity = newOpacity;
			});
		}
		// With no duration, skip the transition
		else
		{
			self.container.style.opacity = newOpacity;
		}

		self.current_fade = new Object({
			duration: duration,
			colour: colour,
			type: type,
			position: position
		});
	};
	
	// Clear the screen fade
	self.clearScreenFade = function() 
	{
		self.current_fade = null;

		if(document.body.contains(self.container)) 
		{
			self.container.parentNode.removeChild(self.container);
		}
	};

	// Export and restore the fade state
	self.current_fade = null;

	Object.defineProperty(self, 'state', {
		get: function()
		{
			// Read the current fade state
			return {
				fade: self.current_fade
			};
		},
		set: function(state)
		{
			// Drop the current fade
			self.clearScreenFade();
			// Older AAO saves from before fades don't include a state at all.
			if(state && state.fade)
			{
				var fade = state.fade;
				self.setScreenFade(0, fade.colour, fade.type, fade.position);
			}
		}
	});
}


// End of module
Modules.complete('display_engine_effects');
