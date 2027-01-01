"use strict";
/*
Ace Attorney Online - Dialogue text display engine

*/

// Module descriptor
Modules.load(new Object({
	name : 'display_engine_text',
	dependencies : ['style_loader', 'sound-howler', 'nodes', 'events', 'objects'],
	init : function() {}
}));

// Module internals

// Regex patterns compiled once for the typeText hot path, avoiding per-character allocation
var TAG_PATTERN = /(\[#(\/?)(.*?)\])|(\[\/#\])/g;
var BLIP_CHAR_PATTERN = /[^\s,;-]/i;
var WHITESPACE_PATTERN = /\s/;

// Exported variables

// Exported functions
// Text display engine. Links to a characterDisplay for lip sync and to a ScreenDisplay for effects
function TextDisplay(character_display, screen_display)
{
	var self = this;
	
	// DOM layout
	self.render = document.createElement('div'); // Root element that gets added to the page
	addClass(self.render, 'display_engine_text');
	
	self.text_box = document.createElement('div');
	addClass(self.text_box, 'textbox');
	addClass(self.text_box, 'bottom'); // Anchored to the bottom by default
	self.dialogue_box = document.createElement('div');
	addClass(self.dialogue_box, 'dialogue');
	self.text_box.appendChild(self.dialogue_box);
	self.name_box = document.createElement('div');
	addClass(self.name_box, 'name');
	self.text_box.appendChild(self.name_box);
	self.render.appendChild(self.text_box);
	
	// Attach the variable environment
	self.var_env = new VariableEnvironment(); // Empty variable environment by default
	self.setVariableEnvironment = function(var_env)
	{
		self.var_env = var_env;
	};
	self.getVariableEnvironment = function()
	{
		return self.var_env;
	};
	
	self.previous_frame_merged = false;
	self.current_speaker;
	self.current_voice_id;
	self.voices = new Object({
	});
	
	self.is_talking = false;
	self.timeSinceBlip = 0;
	self._typingGen = 0; // Generation counter: incremented on each new frame to cancel stale typing chains
	
	self.startTalking = function()
	{
		if(!self.is_talking)
		{
			if(character_display)
			{
				character_display.textSyncStart(self.current_speaker);
			}
			
			self.is_talking = true;
		}
	};
	
	self.stopTalking = function()
	{
		if(character_display)
		{
			character_display.textSyncStop();
		}
		
		self.is_talking = false;
	};
	
	// Test whether the text is empty
	self.isEmptyText = function(text_content)
	{
		// Strip all tags from the text and trim it
		var fake_container = document.createElement('div');
		self.instantTypeText(fake_container, text_content);
		var clean_text_contents = fake_container.textContent.trim();
		
		return clean_text_contents.length == 0; // An empty result means the string had no visible characters
	};
	
	self.skip_remaining_text = false; // Temporary instant mode, active only for the current frame
	self.instant_mode_enabled = false; // Permanent instant mode, active until disabled explicitly
	
	// Toggle instant typing mode
	self.setInstantMode = function(enabled)
	{
		self.instant_mode_enabled = enabled;
	};
	
	self.decodeFirstTag = function(text, only_at_start)
	{
		/* Tag pattern breakdown:
		 *  (                             | Capture an opening or self-contained tag
		 *    \[#
		 *      (\/?)                   | Capture the content tag mark
		 *      (.*?)                   | Capture the opening tag definition
		 *    \]                        | Ends with a closing bracket
		 *  )
		 *  |                             | Or
		 *  (                             | Capture a closing tag
		 *    \[\/#\]
		 *  )
		 */
		// Reset the precompiled pattern because /g keeps state
		TAG_PATTERN.lastIndex = 0;

		// Match once to locate the first tag
		var match = TAG_PATTERN.exec(text);
		if(match !== null && (!only_at_start || match.index == 0))
		{
			// Found a tag
			if(match[4])
			{
				// A leading closing tag is invalid, so throw
				throw 'Unexpected closing tag';
			}
			else
			{
				var text_before = text.substring(0, match.index);
				var tag_definition = match[3];
				
				if(!match[2])
				{
					// A self-contained tag returns immediately with no contents.
					return new Object({
						text_before: text_before,
						last_index: TAG_PATTERN.lastIndex,
						tag_definition: tag_definition,
						tag_contents: ''
					});
				}
				else
				{
					// A content tag needs its contents collected
					var tag_contents_start_index = match.index + match[0].length;
					
					var nest_level = 1;
					while(nest_level > 0 && ((match = TAG_PATTERN.exec(text)) !== null))
					{
						if(match[4])
						{
							// Closing tag: step down one nesting level.
							nest_level--;
						}
						else if(match[2])
						{
							// Opening tag: step up one nesting level.
							nest_level++;
						}
					}
					
					if(nest_level > 0)
					{
						// Tags ended while nesting is still open; throw.
						alert(l('text_engine_missing_closing_tag'))
						throw 'Missing expected closing tag';
					}
					else if(nest_level < 0)
					{
						// An unmatched closing tag means an error; throw.
						throw 'Unexpected closing tag';
					}
					else
					{
						// Matched the right closing tag, so return the result
						return new Object({
							text_before: text_before,
							last_index: TAG_PATTERN.lastIndex,
							tag_definition: tag_definition,
							tag_contents: text.substring(tag_contents_start_index, match.index)
						});
					}
				}
			}
		}
		
		// No tag found: return null
		return null;
	};
	
	// Render text immediately into a container and run the callback
	self.instantTypeText = function(container, remaining_text, callback)
	{
		self.stopTalking();
		
		// Process every tag
		var decoded_tag;
		while(decoded_tag = self.decodeFirstTag(remaining_text))
		{
			appendNodeTextContents(container, decoded_tag.text_before);
			
			// Check the tag type
			var colon_position = decoded_tag.tag_definition.indexOf(':');
			if(colon_position >= 0)
			{
				// A colon marks a long tag
				var tag_name = decoded_tag.tag_definition.substr(0, colon_position);
				var tag_value = decoded_tag.tag_definition.substr(colon_position + 1);
				
				switch(tag_name)
				{
					case 'instant':
					case 'colour':
						var inner_container = document.createElement('span');
						self.instantTypeText(inner_container, decoded_tag.tag_contents);
						if(tag_value)
						{
							inner_container.style.color = tag_value;
						}
						container.appendChild(inner_container);
						break;
					
					case 'var':
						appendNodeTextContents(container, self.getVariableEnvironment().get(tag_value));
						break;
				}
			}
			
			// Short tags do nothing in instant mode
			
			remaining_text = remaining_text.substr(decoded_tag.last_index);
		}
		
		// Append whatever remains after the last tag
		appendNodeTextContents(container, remaining_text);
		
		if(callback)
		{
			window.setTimeout(callback, 0);
		}
	};
	
	// Type text into a container and run the callback when finished
	self.typeText = function(container, remaining_text, speed, callback, _gen)
	{
		// The first call has no _gen, so capture the current generation.
		// Recursive setTimeout calls pass the original value through _gen.
		if(_gen === undefined) _gen = self._typingGen;
		// Abandon silently if a new frame started after this chain launched.
		if(_gen !== self._typingGen) return;

		if(self.skip_remaining_text || self.instant_mode_enabled)
		{
			self.instantTypeText(container, remaining_text, callback);
		}
		else
		{
			if(remaining_text.length > 0)
			{
				// More text remains to display

				// Skip tag decoding unless the text begins with a tag marker
				var first_tag = remaining_text.indexOf('[#') === 0 ? self.decodeFirstTag(remaining_text, true) : null;
				
				if(first_tag)
				{
					// Values that tags can override
					var next_remaining_text = remaining_text.substr(first_tag.last_index); // Text to write next, defaulting to whatever follows the tag
					var next_delay = 133 / speed; // Delay before the next character, defaulting to 133ms relative to speed
					
					// Check the tag type
					var colon_position = first_tag.tag_definition.indexOf(':');
					if(colon_position >= 0)
					{
						// A colon marks a long tag
						var tag_name = first_tag.tag_definition.substr(0, colon_position);
						var tag_value = first_tag.tag_definition.substr(colon_position + 1);
						
						switch(tag_name)
						{
							case 'instant':
								// Render instant text, optionally with a colour
								
								var inner_container = document.createElement('span');
								self.instantTypeText(inner_container, first_tag.tag_contents);
								if(tag_value)
								{
									inner_container.style.color = tag_value;
								}
								container.appendChild(inner_container);
								
								// Instant text needs no pause
								next_delay = 0;
								
								break;
							
							case 'colour':
								// Handle colour tags that still type normally
								
								// Span that carries the colour
								var inner_container = document.createElement('span');
								if(tag_value)
								{
									inner_container.style.color = tag_value;
								}
								container.appendChild(inner_container);
								
								// Type inside the new span, then resume with the remaining text
								self.typeText(inner_container, first_tag.tag_contents, speed, function(){
									self.typeText(container, next_remaining_text, speed, callback, _gen);
								}, _gen);
								
								return; // Stop here; the callback resumes typing
								
								break;
							
							case 'var':
								// Substitute variables
								
								// Put the variable value in front of the remaining text
								next_remaining_text = self.getVariableEnvironment().get(tag_value) + next_remaining_text;
								
								// Send without waiting
								next_delay = 0;
								
								break;
						}
					}
					else
					{
						// No colon means a short tag
						
						var tag_time_value;
						var tag_time_value_factor = 1;
						var tag_time_value_relative = false;
						var tag_shake = false;
						var tag_flash = false;
						var tag_bgtask = false;
						
						// Parse the tag definition into flags
						var tag_flags = first_tag.tag_definition.split('');
						while(tag_flags.length > 0)
						{
							var flag = tag_flags.shift();
							
							switch(flag)
							{
								case '0': case '1': case '2': case '3': case '4': 
								case '5': case '6': case '7': case '8': case '9': 
									// Digit: extend the tag time value
									tag_time_value = (tag_time_value || 0) * 10 + parseInt(flag);
									break;
								
								case 'r':
									// r: treat the time value as relative to speed
									tag_time_value_relative = true;
									break;
								
								case 'p':
									// p: multiply the time value by 10 for backward compatibility
									tag_time_value_factor = 10;
									break;
								
								case 's':
									// s: trigger the shake effect
									tag_shake = true;
									break;
								
								case 'f':
									// f: trigger the flash effect
									tag_flash = true;
									break;
								
								case 'b':
									// b: continue typing immediately while the tag runs in the background
									tag_bgtask = true;
									break;
							}
						}
						
						// Finalize the time value
						if(tag_time_value)
						{
							// Apply the multiplier
							tag_time_value = tag_time_value * tag_time_value_factor;
						}
						else
						{
							if(tag_flash || tag_shake)
							{
								// Default duration for a flash or shake effect
								tag_time_value = 500;
							}
							else
							{
								// Default duration for a pause
								tag_time_value = 1000;
							}
						}
						// Divide relative time values by speed
						if(tag_time_value_relative)
						{
							tag_time_value = tag_time_value / speed;
						}
						
						
						// Apply the effects
						if(screen_display)
						{
							if(tag_flash)
							{
								addClass(screen_display.render, 'flashing');
								window.setTimeout(function(){ 
									removeClass(screen_display.render, 'flashing');
								}, tag_time_value);
							}
							if(tag_shake)
							{
								addClass(screen_display.render, 'shaking');
								window.setTimeout(function(){ 
									removeClass(screen_display.render, 'shaking');
								}, tag_time_value);
							}
						}
						
						// Set the delay from the b tag
						if(tag_bgtask)
						{
							next_delay = 0;
						}
						else
						{
							next_delay = tag_time_value;
						}
					}
					
					// Stop talking when the delay is long enough
					if(next_delay >= 300)
					{
						self.stopTalking();
					}
					
					// Resume typing after the tag, unless interrupted
					window.setTimeout(function() {
						self.typeText(container, next_remaining_text, speed, callback, _gen);
					}, next_delay);
				}
				else
				{
					// No tag: type regular text
					
					// Display the next character
					var next_char = remaining_text.charAt(0);
					if(next_char == '\n')
					{
						// Convert a newline to <br>
						container.appendChild(document.createElement('br'));
					}
					else
					{
						appendNodeTextContents(container, next_char);
						// Play a text blip once enough time has passed AND the character is alphanumeric
						var blip_delay_ms = getVoiceDelay(self.current_voice_id);

						if(self.timeSinceBlip >= blip_delay_ms && BLIP_CHAR_PATTERN.test(next_char) && !_appAudioSuspended)
						{
							self.voices[self.current_voice_id].play();
							self.timeSinceBlip = 0;
						}
					}
					
					if(!WHITESPACE_PATTERN.test(next_char))
					{
						// Keep the character talking unless the new character is whitespace.
						self.startTalking();
					}
					// TODO : should stopTalking trigger for a space, or several spaces in a row?

					// Advance the blip counter by the text speed delay

					self.timeSinceBlip += 33 / speed;
					
					// Move on to the next character
					window.setTimeout(function() {
						self.typeText(container, remaining_text.substring(1), speed, callback, _gen);
					}, 33 / speed);
				}
			}
			else
			{
				self.stopTalking();
				
				if(callback)
				{
					window.setTimeout(callback, 0);
				}
			}
		}
	};
	
	
	self.init_complete_for = 0;
	
	// Run the initialization steps.
	// This sits in its own method so it can run early; it runs just before typing if nothing triggered it sooner
	// Keeping it separate lets the old textbox clear before startup animations finish
	self.initLoadFrame = function(frame_data)
	{
		self._typingGen++; // Invalidate any typing chain still running from a previous frame
		self.skip_remaining_text = false; // Reset the skip state
		
		if(!self.previous_frame_merged)
		{
			// When the frame isn't merged with the previous one, reset the textbox and switch speakers
			emptyNode(self.dialogue_box);
			self.displayed_texts = [];
			self.text_colors = [];
			
			// Record the current speaker
			self.current_speaker = frame_data.speaker_id;
		}
		
		// In merged frames, update the voice only when set explicitly OR when the speaker changed
		if(!self.previous_frame_merged || getSpeakerName(frame_data) || frame_data.speaker_voice !== VOICE_AUTO)
		{
			self.current_voice_id = getVoiceId(frame_data);

			if(!self.voices[self.current_voice_id])
			{
				var sound_id = 'voice_' + self.current_voice_id;
				
				self.voices[self.current_voice_id] = SoundHowler.getSoundById(sound_id) || SoundHowler.registerSound(sound_id, {
					urls: getVoiceUrls(self.current_voice_id)
				});
			}
		}
		
		self.init_complete_for = frame_data.id;
	};
	
	// Load a frame's text and run the callback once typing finishes
	self.loadFrameText = function(frame_data, callback)
	{
		if(self.init_complete_for != frame_data.id)
		{
			// Initialize now if it hasn't happened yet for this frame
			self.initLoadFrame(frame_data);
		}

		self.init_complete_for = 0; // Make the next frame reinitialize
		var previous_frame_merged = self.previous_frame_merged; // Save the previous merged state
		self.previous_frame_merged = frame_data.merged_to_next; // Store the merged state for the next frame

		if(frame_data.text_content)
		{
			// Display the frame when it has text
			
			// Always set the speaker name when present; clear it only in non-merged frames when absent
			var speaker_name = getSpeakerName(frame_data);
			if(speaker_name)
			{
				setNodeTextContents(self.name_box, speaker_name);
			}
			else if(!previous_frame_merged)
			{
				emptyNode(self.name_box);
			}
			// Create a span for the text and apply its colour
			var frameText = document.createElement('span');
			frameText.style.color = frame_data.text_colour;
			
			if(!self.isEmptyText(frame_data.text_content))
			{
				// Add non-empty text to the textbox
				self.dialogue_box.appendChild(frameText);
				self.displayed_texts.push(frame_data.text_content);
				self.text_colors.push(frameText.style.color);
			}
			// Empty text still gets typed for its effects, but the span stays out of the page
			// Start typing, applying the user's speed multiplier from config
			var configSpeed = (typeof EngineConfig !== 'undefined') ? EngineConfig.get('display.textSpeed') : 1;
			var effectiveSpeed = frame_data.text_speed * (configSpeed || 1);
			self.typeText(frameText, frame_data.text_content, effectiveSpeed, callback);
		}
		else
		{
			if(callback)
			{
				window.setTimeout(callback, 0);
			}
		}
	};
	
	// Skip ahead and type the rest of the text immediately
	self.skip = function()
	{
		self.skip_remaining_text = true;
	};
	
	// Empty the textbox and halt typing
	self.clearText = function()
	{
		self.skip();
		emptyNode(self.dialogue_box);
		self.displayed_texts = [];
		self.text_colors = [];
	};
	
	// Export and restore the text display state.
	// displayed_texts and text_colors should merge in v7.
	// Merging them now would break old saves.
	self.displayed_texts = [];
	self.text_colors = [];
	Object.defineProperty(self, 'state', {
		get: function()
		{
			return {
				name: self.name_box.textContent,
				texts: self.displayed_texts,
				colors: self.text_colors,
				previous_frame_merged: self.previous_frame_merged,
				current_speaker: self.current_speaker
			};
		},
		set: function(state)
		{
			setNodeTextContents(self.name_box, state.name);
			
			emptyNode(self.dialogue_box);
			self.displayed_texts = state.texts;
			for(var i = 0; i < self.displayed_texts.length; i++)
			{
				var frameText = document.createElement('span');
				var color = state.hasOwnProperty("colors") ? state.colors[i] : "white";
				frameText.style.color = color;
				self.dialogue_box.appendChild(frameText);
				self.instantTypeText(frameText, self.displayed_texts[i]);
			}
			
			self.current_speaker = state.current_speaker;
			self.previous_frame_merged = state.previous_frame_merged;
		}
	});
}

// End of module
Modules.complete('display_engine_text');
