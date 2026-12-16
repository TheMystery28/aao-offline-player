"use strict";
/*
Ace Attorney Online - Object model for trial data.
Defines every property in the trial data format along with its default value.

*/

// Module descriptor
Modules.load(new Object({
	name : 'trial_object_model',
	dependencies : ['objects_model', 'default_data'],
	init : function() {
		// Initialise the object model after the default_data module defines the constants.
		trial_object_model = getTrialObjectModel();
	}
}));

// Module internals
function getTrialObjectModel()
{
	return {
		profiles: [{
			id: null,
			long_name: "", // Name shown in the court records.
			short_name: "", // Name shown during dialogue.
			description: "",
			civil_status: "",
			hidden: false,
			base: "Inconnu", // Name of the AAO base profile in use.
			icon: "", // URL of a profile icon that overrides the base profile's.
			custom_sprites:[{
				id: null,
				name: '', // Name shown in editor menus.
				talking: '', // URL of the talking animation
				still: '', // URL of the still animation
				startup: '', // URL of the startup animation
				startup_duration: 0 // Startup animation length in ms
			}],
			voice: VOICE_MALE // Default voice for the character, used by frames whose speaker_voice is VOICE_AUTO.
		}],
		evidence: [{
			id: null,
			name: "",
			description: "",
			metadata: "",
			hidden: false,
			icon: "",
			icon_external: false, // When false, icon names an evidence icon from the AAO repository; when true, icon is any image URL.
			check_button_data: [{
				type: 'text', // Check details page type: text, image, or sound.
				content: '' // For text type, holds the text content; for image or sound, holds a URL to the referenced object.
			}]
		}],
		places: [{
			id: null,
			name: "",
			background: {
				image: "",
				external: false, // When false, image names a background from the AAO repository; when true, image is any image URL.
				hidden: false
			},
			positions:[],
			background_objects:[{ // Objects drawn over the background but behind characters.
				id: null,
				name: '',
				image: '',
				external: true, // Always true for background objects, since no background object repository exists.
				hidden: 0,
				x: 0, // Horizontal object position in pixels; x=0 is the left edge.
				y: 0 // Vertical object position in pixels; y=0 is the top edge.
			}],
			foreground_objects:[{ // Objects drawn in front of characters, with the same properties as above.
				id: null,
				name: '',
				image: '',
				external: true,
				hidden: 0,
				x: 0,
				y: 0
			}]
		}],
		sounds: [{
			id: null,
			name: "", // Name shown in editor menus.
			path: "",
			external: false,
			volume: 100 // Default volume is 100; higher or lower values are allowed.
		}],
		music: [{
			id: null,
			name: "",
			path: "",
			external: false,
			volume: 100, // Default volume is 100; higher or lower values are allowed.
			loop_start: 0 // Position in ms from the track start where playback restarts at the end.
		}],
		popups: [{
			id: null,
			name: "",
			path: "",
			external: false
		}],
		cross_examinations: [{
			id: null,
			start: 0,
			end: 0,
			cocouncil_start: 0,
			cocouncil_end: 0,
			statements: [{
				id : 0,
				contradictions: [{
					contrad_elt: null,
					destination: 0
				}],
				pressing_conv_start: 0,
				pressing_conv_end: 0,
				optional_conv_start: 0,
				optional_conv_end: 0
			}],
			failure_conv_start: 0,
			failure_conv_end: 0
		}],
		scenes: [{
			id: null,
			name: '', // Place name shown in the move list unless overridden.
			hidden: false,
			dialogues: [{
				id: null,
				start: 0,
				main: 0,
				talk: 0,
				present: 0,
				end: 0,
				intro_start: 0,
				intro_end: 0,
				talk_topics: [{
					id: null,
					title: '', // Talk topic title shown to the player.
					hidden: false,
					icon: 0, // Icon shown for this topic; 0 means no icon.
					start: 0,
					end: 0
				}],
				present_conversations: [{
					elt: null,
					start: 0,
					end: 0
				}],
				locks: { // When null, psyche locks are disabled for this dialogue.
					locks_to_display: [{ // Psyche locks shown on screen for this dialogue.
						id: null,
						type: 'jfa_lock', // Lock image; only jfa_lock is supported for now.
						x: 0, // Horizontal center of the lock in pixels; x=0 is the left edge.
						y: 0 // Vertical center of the lock in pixels; y=0 is the top edge.
					}],
					hidden: false // When true, the player hides the psyche locks button; actions can change this.
				}
			}],
			current_dialogue: 0, // ID of the scene's active dialogue.
			examinations: [{
				id: null,
				start: 0,
				examine: 0,
				end: 0,
				place: PLACE_NONE,
				examine_conversations: [{
					area: null, // Descriptor of the clickable area that triggers this conversation; null matches any click position.
					start: 0,
					end: 0
				}],
				deduce_conversations: [{
					area: null,
					elt: null,
					start: 0,
					end: 0
				}],
				enable_deduction: false
			}],
			current_examination: 0, // ID of the scene's active examination.
			start: 0,
			move: 0,
			end: 0,
			move_list: [{
				scene_type: 0, // Scene type, currently either 0 (nothing) or 'scenes'.
				scene_id: 0,
				name_override: '' // When empty, show the target scene's name instead.
			}]
		}],
		frames: [{
			id: null,
			speaker_name: "",
			speaker_use_name: false, // When true, use "speaker_name"; otherwise use the short_name of the profile referenced by speaker_id.
			speaker_id: PROFILE_EMPTY,
			speaker_voice: VOICE_AUTO, // VOICE_AUTO uses the voice of the profile referenced by speaker_id.
			sound: SOUND_NONE,
			music: MUSIC_UNCHANGED,
			music_fade: {
				duration: 0, // Fade length in milliseconds
				// The fields below apply only to crossfades
				to_volume: 100, // Final crossfade volume in percent of the track's default volume
				same_position: false // Crossfade into the new track at the same playback position
			},
			place: PLACE_NONE,
			place_position: POSITION_NONE, // Position ID: negative values select a default position available in every place; positive values select a position specific to this place. POSITION_NONE, POSITION_CENTER_ON_TALKING, and POSITION_DO_NOT_MOVE let the player logic choose the alignment.
			place_transition: TRANSITION_NO, // Transition used when moving into a new place; only TRANSITION_NO is supported right now.
			characters: [{ // Characters to manipulate in this frame. A character already on screen is modified (sprite changed and moved) to match these settings; otherwise it's added.
				profile_id: 0,
				sprite_id: 0,
				sync_mode: SYNC_AUTO, // Text typing and talking animation sync mode. SYNC_SYNC uses the talking animation during typing; SYNC_AUTO does the same only when profile_id matches speaker_id. Other values: SYNC_STILL and SYNC_TALK.
				startup_mode: STARTUP_SKIP, // Startup animation mode. STARTUP_PLAY_DURING plays it while text types, STARTUP_PLAY_BEFORE plays it before typing begins, and STARTUP_SKIP disables it.
				position: POSITION_NONE, // POSITION_NONE adds the character at the current screen position.
				mirror_effect: false, // When true, apply a horizontal mirror effect.
				visual_effect_appears: EFFECT_NONE, // Visual effect applied when the character appears on screen.
				visual_effect_disappears: EFFECT_AUTO // Visual effect applied when the character leaves the screen.
			}],
			characters_erase_previous: false, // When true, remove previously displayed characters that aren't in this frame's character list.
			popups: [{
				popup_id: 0,
				position: POSITION_NONE, // POSITION_NONE places the popup at the current screen position.
				mirror_effect: false
			}],
			fade: {
				fade_type: FADEMODE_FADEOUT,
				fade_colour: '#000000',
				fade_duration: 1000,
				fade_placement: FADEPOS_EVERYTHING
			},
			action_name: "",
			action_parameters: [], // This object model doesn't describe action parameters; see action_descriptions.php.
			text_colour: "white",
			text_content: "",
			text_speed: 1,
			hidden: false,
			wait_time: 0, // 0 requires manual proceed; otherwise the wait in milliseconds before advancing automatically.
			merged_to_next: false // When true, the next frame's text is appended during playback and action processing changes as well.
		}]
	};
}

// Exported variables
var trial_object_model;

// Exported functions
// Look up the object model from a type.
function getTrialSubModelFromType(type)
{
	switch(type)
	{
		case 'frames' :
			return trial_object_model.frames[0];
			break;
		
		case 'profiles' :
			return trial_object_model.profiles[0];
			break;
		
		case 'evidence' :
			return trial_object_model.evidence[0];
			break;
		
		case 'sprite' :
			return trial_object_model.profiles[0].custom_sprites[0];
			break;
		
		case 'character_info' :
			return trial_object_model.frames[0].characters[0];
			break;
		
		case 'popup_info' :
			return trial_object_model.frames[0].popups[0];
			break;

		case 'fade_info' :
			return trial_object_model.frames[0].fade;
		
		case 'places' :
			return trial_object_model.places[0];
			break;
		
		case 'music' :
			return trial_object_model.music[0];
			break;

		case 'music_fade' :
			return trial_object_model.frames[0].music_fade;
			break;

		case 'music_crossfade' :
			return trial_object_model.frames[0].music_fade.crossfade;
			break;
		
		case 'sounds' :
			return trial_object_model.sounds[0];
			break;
			
		case 'popups' :
			return trial_object_model.popups[0];
			break;
		
		case 'contradiction' :
			return trial_object_model.cross_examinations[0].statements[0].contradictions[0];
			break;
		
		case 'lock_info':
			return trial_object_model.scenes[0].dialogues[0].locks.locks_to_display[0];
			break;
	}
}

// End of module
Modules.complete('trial_object_model');
