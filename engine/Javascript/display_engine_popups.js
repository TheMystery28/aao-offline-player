"use strict";
/*
Ace Attorney Online - Popup display engine

*/

// Module descriptor
Modules.load(new Object({
	name : 'display_engine_popups',
	dependencies : ['display_engine_globals', 'frame_data', 'events', 'objects', 'nodes'],
	init : function() {}
}));

// Module internals

// Exported variables

// Exported functions
function PopupsDisplay(render_buffer)
{
	var self = this;
	self.render_buffer = render_buffer || new CallbackBuffer();
	
	self.last_frame_was_merged = false;
	
	// DOM layout
	self.render = document.createElement('div'); // Root element that gets added to the page
	addClass(self.render, 'display_engine_popups');
	
	self.popups = new Array(); // Popup records currently on screen
	
	// Show a popup on the scene
	self.setPopup = function(popup_info)
	{
		// Clone the popup info so other functions can't mutate it
		var popup_info = new objClone(popup_info);
		self.displayed_popups.push(popup_info);
		
		if(popup_info.popup_id !== 0)
		{
			// Act only when a popup is actually selected
			var popup_index = self.popups.length;
			
			var descriptor = getPopupDescriptor(popup_info);
			
			var newElement = generateGraphicElement(descriptor, function(img, newElement){
				addClass(newElement, 'ts_popup');
				self.setPopupEffect(popup_info, popup_index, img);
				
				self.render.appendChild(newElement);
			}, self.render_buffer);
			
			self.popups.push(newElement);
		}
	};
	
	// Apply the popup's effect
	self.setPopupEffect = function(popup_info, popup_index, img)
	{
		// Toggle the mirror state
		toggleClass(img, 'mirrored', popup_info.mirror_effect);
	};
	
	// Remove every popup on screen
	self.removePopups = function()
	{
		while(self.popups.length > 0)
		{
			// Remove the element
			var element = self.popups.pop();
			self.render_buffer.call(self.render.removeChild.bind(self.render, element));
		}
		self.displayed_popups = [];
	};
	
	// Load the frame's popups
	self.loadFramePopups = function(frame_data, callback)
	{
		if(
			!self.last_frame_was_merged ||
			frame_data.popups.length > 0
		)
		{
			// On a new frame, or when the frame redefines popups, remove the ones shown
			self.removePopups();
		}
		self.last_frame_was_merged = frame_data.merged_to_next;
		
		// Show every popup in the frame
		for(var i = 0; i < frame_data.popups.length; i++)
		{
			self.setPopup(frame_data.popups[i]);
		}
		
		if(callback)
		{
			callback();
		}
	};
	
	// Export and restore the popup display state.
	self.displayed_popups = [];
	Object.defineProperty(self, 'state', {
		get: function()
		{
			return {
				popups: self.displayed_popups,
				last_frame_was_merged: self.last_frame_was_merged
			};
		},
		set: function(state)
		{
			self.removePopups();
			for(var i = 0; i < state.popups.length; i++)
			{
				self.setPopup(state.popups[i]);
			}
			
			self.last_frame_was_merged = state.last_frame_was_merged;
		}
	});
}

// End of module
Modules.complete('display_engine_popups');
