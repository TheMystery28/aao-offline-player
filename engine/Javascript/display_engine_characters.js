"use strict";
/*
Ace Attorney Online - Character display engine

*/

// Module descriptor
Modules.load(new Object({
	name : 'display_engine_characters',
	dependencies : ['display_engine_globals', 'style_loader', 'events', 'objects'],
	init : function() {}
}));

// Module internals
var OUT_OF_VIEW_POSITION_LEFT = {
	align: ALIGN_LEFT,
	shift: -256 // TODO : stop hardcoding element width
};

var OUT_OF_VIEW_POSITION_RIGHT = {
	align: ALIGN_RIGHT,
	shift: 256 // TODO : stop hardcoding element width
};

// Exported variables

// Exported functions
function CharactersDisplay(render_buffer)
{
	var self = this;
	self.render_buffer = render_buffer || new CallbackBuffer();
	
	// DOM layout
	self.render = document.createElement('div'); // Root element that gets added to the page
	addClass(self.render, 'display_engine_characters');
	
	self.currentDefaultPosition = POSITION_CENTER; // Position used for new characters without one. Usually the current screen position.
	self.currentPositions = new Object(); // Active positions keyed by ID
	self.charactersById = new Object(); // On-screen character elements keyed by character ID
	self.charactersInfoById = new Object(); // Character metadata keyed by ID
	self.charactersIsTalkingById = new Object();
	self.charactersIsInStartupById = new Object();
	self.charactersIdInDisplayOrder = new Array(); // Character IDs in draw order, from back to front
	
	// Restore the scene's positions to their defaults
	self.resetCurrentPositions = function()
	{
		self.currentPositions = new Object();
		for(var i in default_positions)
		{
			self.currentPositions[default_positions[i].id] = default_positions[i];
		}
	};
	self.resetCurrentPositions();
	
	// Return a character's current scene position, or null when it isn't on stage
	self.getCharacterPosition = function(character_id)
	{
		var character_info = self.charactersInfoById[character_id];
		if(character_info)
		{
			return self.currentPositions[character_info.position];
		}
		else
		{
			return null;
		}
	};
	
	// Update the display for every character the frame adds, removes, or changes.
	self.setCharacters = function(frame_characters, frame_characters_erase_previous, transition_enabled, callback)
	{
		// Build O(1) lookup maps for profile_id and position from frame_characters
		var frameCharByProfileId = {};
		var framePositions = {};
		for(var j = 0; j < frame_characters.length; j++)
		{
			frameCharByProfileId[frame_characters[j].profile_id] = frame_characters[j];
			framePositions[frame_characters[j].position] = true;
		}

		// Check each character already on screen and pick the right action.
		for(var id in self.charactersInfoById)
		{
			var char_info = self.charactersInfoById[id];
			var defined_char_info = frameCharByProfileId[id];

			if(defined_char_info)
			{
				// Update characters that the new frame defines with its data.
				self.updateCharacter(defined_char_info, transition_enabled, callback);
			}
			else if(framePositions[char_info.position] || frame_characters_erase_previous)
			{
				// Remove characters overridden by another entry in the frame, or when "erase previous" is set.
				self.removeCharacter(char_info, transition_enabled);
			}
		}

		// Add every character from the frame that isn't on screen yet.
		for(var j = 0; j < frame_characters.length; j++)
		{
			var char_info = frame_characters[j];

			if(!(char_info.profile_id in self.charactersInfoById))
			{
				self.addCharacter(char_info, transition_enabled, callback);
			}
		}
	};
	
	self.addCharacter = function(character_info, transition_enabled, callback)
	{
		// Default pose: talking when manually synced to always talk, still otherwise (sync will make it talk when needed)
		var default_char_pose = character_info.sync_mode == SYNC_TALK ? 'talking' : 'still';
		
		// Create the image element
		var descriptor = getCharacterDescriptor(character_info, default_char_pose);
		var newElement = generateGraphicElement(descriptor, function(img, newElement){
			
			// Apply the mirror effect to the element.
			setEffectToGraphicElement(newElement, 'mirror', character_info.mirror_effect);
			
			var target_position = self.currentPositions[character_info.position];
			var playStartupAndCallback = self.playStartup.bind(self, character_info, callback);
			
			// Choose the entrance animation.
			var appears_transition = transition_enabled ? character_info.visual_effect_appears : EFFECT_NONE;
			switch(appears_transition)
			{
				case EFFECT_FADING:
					// Fade in
					
					// Add the element in its starting state.
					newElement.style.opacity = 0;
					setGraphicElementPosition(newElement, target_position, self.render);
					self.render.appendChild(newElement);
					
					var transition_duration = 0.3;
					
					// Queue the transition to the target state.
					self.render_buffer.callWithLatency(function() {
						// Configure transitions.
						setTransition(newElement, 'opacity', true, transition_duration);
						
						// Set the target state
						newElement.style.opacity = 1;
						
						// Continue to the next step after the transition.
						self.render_buffer.timer(playStartupAndCallback, transition_duration * 1000);
					});
					
					break;
				
				case EFFECT_SLIDE_LEFT:
					// Slide in from the left
					
					// Add the element in its starting state.
					setGraphicElementPosition(newElement, OUT_OF_VIEW_POSITION_LEFT, self.render);
					self.render.appendChild(newElement);
					
					var transition_duration = 0.5;
					
					// Queue the transition to the target state.
					self.render_buffer.callWithLatency(function() {
						// Configure transitions.
						setTransition(newElement, 'left', true, transition_duration);
						setTransition(newElement.firstChild, 'left', true, transition_duration);
						
						// Set the target state
						setGraphicElementPosition(newElement, target_position, self.render);
						
						// Continue to the next step after the transition.
						self.render_buffer.timer(playStartupAndCallback, transition_duration * 1000);
					});
					
					break;
				
				case EFFECT_SLIDE_RIGHT:
					// Slide in from the right
					
					// Add the element in its starting state.
					setGraphicElementPosition(newElement, OUT_OF_VIEW_POSITION_RIGHT, self.render);
					self.render.appendChild(newElement);
					
					var transition_duration = 0.5;
					
					// Queue the transition to the target state.
					self.render_buffer.callWithLatency(function() {
						// Configure transitions.
						setTransition(newElement, 'left', true, transition_duration);
						setTransition(newElement.firstChild, 'left', true, transition_duration);
						
						// Set the target state
						setGraphicElementPosition(newElement, target_position, self.render);
						
						// Continue to the next step after the transition.
						self.render_buffer.timer(playStartupAndCallback, transition_duration * 1000);
					});
					
					break;
				
				case EFFECT_NONE:
				default:
					// Unknown or absent effect: place the element at its target position instantly.
					setGraphicElementPosition(newElement, target_position, self.render);
					self.render.appendChild(newElement);
					
					// Queue the next step.
					self.render_buffer.call(playStartupAndCallback);
					break;
			}
			
			// Mark the character as displayed.
			self.charactersInfoById[character_info.profile_id] = character_info;
			
			// TODO : add "play frame after move" and "play frame during move" options, with callbacks triggered for each.
			
		}, self.render_buffer);
		
		// Record the new character in the state maps.
		self.charactersById[character_info.profile_id] = newElement;
		self.charactersIdInDisplayOrder.push(character_info.profile_id);
	};
	
	self.updateCharacter = function(character_info, transition_enabled, callback)
	{
		// Starting pose: talking for characters synced to always talk, still otherwise (the sync will switch it to talking as needed)
		var default_char_pose = character_info.sync_mode == SYNC_TALK ? 'talking' : 'still';
		
		// Refresh the sprite first, then adjust the position.
		self.setCharacterStatus(character_info, default_char_pose, function(){ 
			self.moveCharacter(character_info, transition_enabled, self.playStartup.bind(self, character_info, callback));
		});
	};
	
	// Animate out and delete a character that's leaving
	self.removeCharacter = function(character_info, transition_enabled)
	{
		var element = self.charactersById[character_info.profile_id];
		
		var removeElement = self.render.removeChild.bind(self.render, element);
		
		// Choose the exit animation.
		var disappears_transition = transition_enabled ? character_info.visual_effect_disappears : EFFECT_NONE;
		switch(disappears_transition)
		{
			case EFFECT_FADING:
				// Fade out
				
				// Apply a one-time transition to the element.
				var transition_duration = 0.3;
				
				setTransition(element, 'opacity', true, transition_duration);
				element.style.opacity = 0;
					
				self.render_buffer.timer(removeElement, transition_duration * 1000);
				
				break;
			
			case EFFECT_SLIDE_LEFT:
				// Slide out to the left
				
				// Place the element just off the left edge.
				var target_position = OUT_OF_VIEW_POSITION_LEFT;
				
				var transition_duration = 0.5;
				
				setTransition(element, 'left', true, transition_duration);
				setTransition(element.firstChild, 'left', true, transition_duration);
				setGraphicElementPosition(element, target_position, self.render);
				
				self.render_buffer.timer(removeElement, transition_duration * 1000);
				
				break;
			
			case EFFECT_SLIDE_RIGHT:
				// Slide out to the right
				
				// Place the element just off the right edge.
				var target_position = OUT_OF_VIEW_POSITION_RIGHT;
				
				var transition_duration = 0.5;
				
				setTransition(element, 'left', true, transition_duration);
				setTransition(element.firstChild, 'left', true, transition_duration);
				setGraphicElementPosition(element, target_position, self.render);
				
				self.render_buffer.timer(removeElement, transition_duration * 1000);
				
				break;
			
			case EFFECT_NONE:
			default:
				// Unknown or absent effect: remove the element instantly.
				self.render_buffer.call(removeElement);
				break;
		}
		
		// Delete the character's data
		delete self.charactersById[character_info.profile_id];
		delete self.charactersInfoById[character_info.profile_id];
		delete self.charactersIsInStartupById[character_info.profile_id];
		delete self.charactersIsTalkingById[character_info.profile_id];
		
		// Drop the character from the display order list.
		self.charactersIdInDisplayOrder.splice(self.charactersIdInDisplayOrder.indexOf(character_info.profile_id), 1);
	};
	
	// Move a character.
	// Assumes the character is already on screen.
	self.moveCharacter = function(character_info, transition_enabled, callback)
	{
		var element = self.charactersById[character_info.profile_id];
		
		// Update the mirror state
		setEffectToGraphicElement(element, 'mirror', character_info.mirror_effect);
		
		var current_position = self.charactersInfoById[character_info.profile_id];
		var position_changed = (character_info.position != current_position.position);
		
		// Save the updated character metadata.
		self.charactersInfoById[character_info.profile_id] = character_info;

		var position = self.currentPositions[character_info.position];
		// Move if the position changed.
		if(position_changed && transition_enabled)
		{
			// Animate the move when transitions are enabled.
			
			// Configure the transition.
			var transition_duration = 0.5;
			setTransition(element, 'left', true, transition_duration);
			setTransition(element.firstChild, 'left', true, transition_duration);
			
			// Move to the target position.
			setGraphicElementPosition(element, position, self.render);
			
			// Run the callback once the move completes.
			if(callback)
			{
				self.render_buffer.timer(callback, transition_duration * 1000);
			}
		}
		else
		{
			// Otherwise move immediately and call back.
			setGraphicElementPosition(element, position, self.render);
			if(callback)
			{
				self.render_buffer.callWithLatency(callback);
			}
		}
		// TODO : add options "play frame after move" and "play frame during move", triggering the callback for each.
	};
	
	// Remove every character on screen.
	self.removeCharacters = function()
	{
		for(var i in self.charactersInfoById)
		{
			self.removeCharacter(self.charactersInfoById[i]);
		}
	};
	
	// Change the pose of a character on screen
	self.setCharacterStatus = function(character_info, status, callback)
	{
		var element = self.charactersById[character_info.profile_id];
		
		updateGraphicElement(element, getCharacterDescriptor(character_info, status), callback, self.render_buffer);
	};
	
	// Switch synchronized characters to their talking sprites
	self.textSyncStart = function(speaker_id)
	{
		for(var i in self.charactersInfoById)
		{
			var char_info = self.charactersInfoById[i];
			if(char_info.sync_mode == SYNC_SYNC || 
				(char_info.sync_mode == SYNC_AUTO && char_info.profile_id == speaker_id))
			{
				if(!self.charactersIsInStartupById[i])
				{
					self.setCharacterStatus(char_info, 'talking');
				}
				self.charactersIsTalkingById[i] = true;
			}
		}
	};
	
	// Switch synchronized characters to their still sprites
	self.textSyncStop = function()
	{
		for(var i in self.charactersInfoById)
		{
			var char_info = self.charactersInfoById[i];
			if(char_info.sync_mode == SYNC_SYNC || char_info.sync_mode == SYNC_AUTO)
			{
				if(!self.charactersIsInStartupById[i])
				{
					self.setCharacterStatus(char_info, 'still');
				}
				self.charactersIsTalkingById[i] = false;
			}
		}
	};
	
	self.playStartup = function(character_info, callback)
	{
		// Restores the character's synchronization after its startup animation
		function resumeSync(character_info)
		{
			self.charactersIsInStartupById[character_info.profile_id] = false;
			
			switch(character_info.sync_mode)
			{
				case SYNC_SYNC:
				case SYNC_AUTO:
					
					if(self.charactersIsTalkingById[character_info.profile_id])
					{
						self.setCharacterStatus(character_info, 'talking');
					}
					else
					{
						self.setCharacterStatus(character_info, 'still');
					}
				
					break;
				
				case SYNC_TALK:
					self.setCharacterStatus(character_info, 'talking');
					break;
				
				case SYNC_STILL:
					self.setCharacterStatus(character_info, 'still');
					break;
			}
		}
		
		var pose_desc = getPoseDesc(character_info);
		
		if(character_info.startup_mode == STARTUP_SKIP
			|| pose_desc.startup_duration == 0 )
		{
			// In this mode, skip the startup animation and call back right away
			if(callback)
			{
				callback();
			}
		}
		else
		{
			// Start the startup sprite
			self.charactersIsInStartupById[character_info.profile_id] = true;
			self.setCharacterStatus(character_info, 'startup');
			
			if(character_info.startup_mode == STARTUP_PLAY_BEFORE)
			{
				// In this mode, call back only after the startup animation finishes
				self.render_buffer.timer(function(){
					resumeSync(character_info);
					if(callback)
					{
						callback();
					}
				}, pose_desc.startup_duration);
			}
			else
			{
				// In this mode, call back right away
				self.render_buffer.timer(function(){
					resumeSync(character_info);
				}, pose_desc.startup_duration);
				
				if(callback)
				{
					callback();
				}
			}
		}
	};
	
	// Collect character information for a frame.
	// Resolve runtime values for dynamic settings.
	self.getCharactersInfo = function(frame_characters)
	{
		var characters = new Array();
		
		for(var i = 0; i < frame_characters.length; i++)
		{
			// Clone the character info so other functions can't mutate it
			var character_info = new objClone(frame_characters[i]);
			var to_be_pushed = true; // Track whether the character should appear on screen
			
			// Handle characters without a position
			if(character_info.position == POSITION_NONE)
			{
				// When the position is none
				if(self.charactersInfoById[character_info.profile_id])
				{
					// If the character is already on screen, keep its position
					character_info.position = self.charactersInfoById[character_info.profile_id].position;
				}
				else
				{
					// New character without a position: rare in V6 games, common in legacy trials
					// Use the current screen position
					character_info.position = self.currentDefaultPosition;
				}
			}
			
			// Handle characters that have no sprite assigned
			if(character_info.sprite_id == 0)
			{
				if(self.charactersInfoById[character_info.profile_id])
				{
					// If the character is already on screen, keep its sprite
					character_info.sprite_id = self.charactersInfoById[character_info.profile_id].sprite_id;
				}
				else
				{
					// Otherwise it stays hidden, so drop it from the list
					to_be_pushed = false;
				}
			}
			
			// Handle "auto" appearance effects found in legacy files.
			if(character_info.visual_effect_appears == EFFECT_AUTO)
			{
				// Use no effect instead.
				character_info.visual_effect_appears = EFFECT_NONE;
			}
			
			// Handle "auto" disappearance effects.
			if(character_info.visual_effect_disappears == EFFECT_AUTO)
			{
				if(self.charactersInfoById[character_info.profile_id])
				{
					// Keep the disappearance effect already set for an on-screen character.
					character_info.visual_effect_disappears = self.charactersInfoById[character_info.profile_id].visual_effect_disappears;
				}
				else
				{
					// Use no effect for a character that isn't displayed yet.
					character_info.visual_effect_disappears = EFFECT_NONE;
				}
			}
			
			// Append the character to the result list when needed
			if(to_be_pushed)
			{
				characters.push(character_info);
			}
		}
		
		return characters;
	};
	
	// Load a frame's characters
	self.loadFrameCharacters = function(frame_data, transition_enabled, callback)
	{
		// Update the position list when the frame sets a place
		if(frame_data.place)
		{
			self.resetCurrentPositions();
			var place_data = getPlace(frame_data.place);
			for(var i = 0; i <= place_data.positions.length - 1; i++)
			{
				self.currentPositions[place_data.positions[i].id] = place_data.positions[i];
			}
			
			// TODO : decide what to do when characters haven't been cleared; should those on place-specific positions be cleared anyway?
		}
		
		// Collect the character info
		var characters = self.getCharactersInfo(frame_data.characters); 
		
		var loaded_characters = -1; // Start at -1 so the function can run immediately afterwards
		var checkAndRunCallback = callback ? (function() {
			if(++loaded_characters == characters.length)
			{
				// Run the callback once every character has loaded
				callback();
			}
		}) : null;
		if(checkAndRunCallback)
		{
			checkAndRunCallback(); // Start the check even when there are no characters
		}
		
		// Apply the characters.
		self.setCharacters(characters, frame_data.characters_erase_previous, transition_enabled, checkAndRunCallback);
	};
	
	// Export and restore the character display state.
	Object.defineProperty(self, 'state', {
		get: function()
		{
			return {
				currentDefaultPosition: self.currentDefaultPosition,
				currentPositions: self.currentPositions,
				characters: self.charactersInfoById,
				characters_order: self.charactersIdInDisplayOrder
			};
		},
		set: function(state)
		{
			self.removeCharacters();
			
			self.currentDefaultPosition = state.currentDefaultPosition;
			self.currentPositions = state.currentPositions;
			
			// Clear previous characters without animation transitions.
			var character_array = state.characters_order.map(x => state.characters[x]);
			self.setCharacters(character_array, true, false);
		}
	});
}

// End of module
Modules.complete('display_engine_characters');
