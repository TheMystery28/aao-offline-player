"use strict";
/*
Ace Attorney Online - Main player module

*/

// Module descriptor
Modules.load(new Object({
	name : 'player',
	dependencies : ['engine_events', 'engine_plugins', 'input_registry', 'input_manager', 'theme_manager', 'settings_panel', 'style_loader', 'trial', 'player_save', 'display_engine_screen', 'form_elements', 'language', 'nodes', 'page_loaded', 'events', 'player_sound', 'player_images', 'player_actions', 'actions_parameters', 'var_environments', 'player_courtrecord', 'expression_engine', 'player_debug', 'keyboard_controls', 'gamepad_controls', 'option_navigator', 'courtrecord_navigator'],
	init : function()
	{
		Languages.setMainLanguage(user_language);
		if(trial_information)
		{
			Languages.setMainLanguage(trial_information.language);
		}
		
		Languages.requestFiles(['common', 'player'], function(){
			translateNode(document.body);
			player_init();

			// Re-apply theme settings now that every module (including
			// Howler, SoundHowler, and top_screen) has loaded.
			// theme_manager._init() calls applyAll() before sound and display
			// modules are ready, so mute, volume, and instantText fail silently.
			// This second pass fixes those settings.
			ThemeManager.reapply();
		});

        // Let the expression engine return the current frame
        register_custom_function('current_frame_id', function(){
            return player_status.current_frame_id;
        });
	}
}));

// Module internals

// Reset proceed conditions for the current frame
function resetProceedConditions(conditions)
{
	if(!conditions)
	{
		// When no condition list is given, reset all conditions.
		conditions = ['click', 'timer', 'typing'];
	}
	
	// Reset the listed conditions.
	for(var i = 0; i < conditions.length; i++)
	{
		player_status['proceed_' + conditions[i]] =
		player_status['proceed_' + conditions[i] + '_met'] =
			false;
	}
}

function addProceedCondition(condition)
{
	player_status['proceed_' + condition] = true;
}

// Move to the next frame once every condition is met
function proceed(condition, backwards)
{
	// Mark the given condition as met
	player_status['proceed_' + condition + '_met'] = true;
	
	if(
		(player_status.proceed_click && !player_status.proceed_click_met) ||
		(player_status.proceed_typing && !player_status.proceed_typing_met) ||
		(player_status.proceed_timer && !player_status.proceed_timer_met)
	)
	{
		// Stop while any required proceed condition is still unmet
		return;
	}
	
	// With no conditions left, emit events and read the next frame
	EngineEvents.emit('frame:willLeave', {
		frameIndex: player_status.current_frame_index,
		frameId: player_status.current_frame_id,
		speakerName: top_screen && top_screen.text_display ? top_screen.text_display.name_box.textContent : '',
		dialogueHTML: top_screen && top_screen.text_display ? top_screen.text_display.dialogue_box.innerHTML : '',
		dialogueText: top_screen && top_screen.text_display ? top_screen.text_display.dialogue_box.textContent : ''
	});
	EngineEvents.emit('proceed', {
		direction: backwards ? 'backward' : 'forward',
		condition: condition
	});

	if(backwards)
	{
		// For backwards movement (cross-examinations), find the last visible frame before the current one
		var index = player_status.next_frame_index - 2;
		while(index > 0 && trial_data.frames[index].hidden)
		{
			index--;
		}
		readFrame(index);
	}
	else
	{
		// Otherwise use next_frame_index
		readFrame(player_status.next_frame_index);
	}
}

// Initialise the player
function player_init()
{
	if(!trial_data)
	{
		setNodeTextContents(document.getElementById('title'), l('not_loaded'));
		emptyNode(document.getElementById('content'));
	}
	else
	{
		// Load the trial title
		setNodeTextContents(document.getElementById('title'), trial_information['title']);
		setNodeTextContents(document.getElementById('author'), trial_information['author']);
		document.title = trial_information.title + ' - Ace Attorney Online'; // TODO : localise this title

		// Send the case title and author to the parent frame for its toolbar
		try {
			if (window.parent && window.parent !== window) {
				window.parent.postMessage({
					type: 'aao-title-update',
					title: trial_information.title || '',
					author: trial_information.author || ''
				}, '*');
			}
		} catch (e) { /* Cross-origin frame */ }
		
		// Set up the game variable environment
		player_status.game_env = new VariableEnvironment(global_env);
		
		// Create the top screen
		top_screen = new ScreenDisplay();
		top_screen.setVariableEnvironment(player_status.game_env);
		document.getElementById('screen-top').appendChild(top_screen.render);
		
		// The settings_panel.js module now generates the settings panel.
		// theme_manager.js handles mute and instant text through EngineConfig.

		// Bind button events
		bottom_screen = document.getElementById('screen-bottom');
		
		registerEventHandler(document.getElementById('proceed'), 'click', function(){proceed('click');}, false);
		registerEventHandler(document.getElementById('statement-forwards'), 'click', function(){proceed('click');}, false);
		registerEventHandler(document.getElementById('statement-backwards'), 'click', function(){proceed('click', true);}, false);
		registerEventHandler(document.getElementById('skip'), 'click', top_screen.skip, false);
		registerEventHandler(document.getElementById('statement-skip-forwards'), 'click', top_screen.skip, false);
		
		// Buttons whose target frame is bound dynamically
		var readTargetFrame = function()
		{
			// Run any target action first.
			switch(this.getAttribute('data-target-action'))
			{
				case 'hide_locks':
					// Hide the psyche locks
					top_screen.locks_display.hideLocks(false);
					break;
				
				default:
					break;
			}
			// Clear the action.
			this.removeAttribute('data-target-action');
			
			// Read the target frame.
			var target_index = parseInt(this.getAttribute('data-target-frame'));
			readFrame(target_index);
		};

		registerEventHandler(document.getElementById('press'), 'click', readTargetFrame, false);
		registerEventHandler(document.getElementById('options-investigation-examine'), 'click', readTargetFrame, false);
		registerEventHandler(document.getElementById('options-investigation-move'), 'click', readTargetFrame, false);
		registerEventHandler(document.getElementById('options-investigation-present'), 'click', readTargetFrame, false);
		registerEventHandler(document.getElementById('options-investigation-talk'), 'click', readTargetFrame, false);
		registerEventHandler(document.getElementById('back'), 'click', readTargetFrame, false);
		registerEventHandler(document.getElementById('examination-back'), 'click', readTargetFrame, false);
		registerEventHandler(document.getElementById('locks'), 'click', readTargetFrame, false);
		
		registerEventHandler(document.getElementById('cr_evidence_switch'), 'click', function(){setClass(document.getElementById('courtrecord'), 'evidence');}, false);
		registerEventHandler(document.getElementById('cr_profiles_switch'), 'click', function(){setClass(document.getElementById('courtrecord'), 'profiles');}, false);
		registerEventHandler(document.getElementById('cr-item-check-back'), 'click', function(){removeClass(document.getElementById('content'), 'cr-check');}, false);
		
		// Show the list of game saves.
		refreshSavesList();
		
		// Set up the start button.
		var button_start = document.getElementById('start');
		registerEventHandler(button_start, 'click', function(){
			if('save_data' in _GET)
			{
				// Load save data from the URL when present.
				loadSaveString(Base64.decode(_GET['save_data']));
			}
			else
			{
				// Without save data in the URL, start at frame 1.
				readFrame(1);
			}
		},false);

		EngineEvents.emit('player:init', {});

		// Focus the window so keyboard and gamepad input work right away,
		// without requiring an initial click.
		window.focus();

		// When save_data is in the URL (from the Continue button), click Start
		// automatically after all loading bars settle so the save loads without interaction.
		if('save_data' in _GET)
		{
			var bars = document.querySelectorAll('#screen-loading .loading-bar');
			var autoStarted = false;
			function allBarsSettled() {
				for(var bi = 0; bi < bars.length; bi++) {
					if(typeof bars[bi].isComplete !== 'function' || !bars[bi].isComplete()) {
						return false;
					}
				}
				return true;
			}
			function checkAutoStart() {
				if(autoStarted || !allBarsSettled()) return;
				autoStarted = true;
				button_start.click();
			}
			if(bars.length === 0) {
				checkAutoStart();
			} else {
				for(var bi = 0; bi < bars.length; bi++) {
					registerEventHandler(bars[bi], 'loadComplete', checkAutoStart, false);
				}
				checkAutoStart();
			}
		}
	}
}

// Load a frame
var wait_timer = null;
function readFrame(frame_index)
{
	// Reset the content class, keeping layout-stack for scrolling in stack mode
	var _content = document.getElementById('content');
	var _keepStack = _content.classList.contains('layout-stack');
	setClass(_content, '');
	if (_keepStack) _content.classList.add('layout-stack');
	// Hide the start overlay
	removeClass(document.getElementById('screens'), 'start');
	
	var frame_data = trial_data.frames[frame_index];

	EngineEvents.emit('frame:before', {
		frameIndex: frame_index,
		frameId: frame_data ? frame_data.id : 0,
		frameData: frame_data || null
	});

	if(!frame_data)
	{
		// A missing frame means the case has ended.
		// Auto-continue: when a collection has a next part, redirect instead of showing the end screen.
		if(typeof tryGoToNextPart === 'function' && tryGoToNextPart())
		{
			return;
		}
		// With no next part (a standalone case or the last part), show the end screen.
		setClass(bottom_screen, 'end');
		player_status.current_frame_id = 0;
		player_status.current_frame_index = 0;
		debugRefreshStatus();
		return;
	}
	
	// Update the current frame info in the player status.
	player_status.current_frame_id = frame_data.id;
	player_status.current_frame_index = frame_index;
	debugRefreshStatus();
	
	if(frame_data.hidden)
	{
		readFrame(frame_index + 1);
	}
	else
	{
		// Set the default next frame; actions may override it later.
		player_status.next_frame_index = frame_index + 1;
		
		
		// (Otherwise, pending conditions such as an active timer carry over.)
		if(player_status.last_frame_merged)
		{
			// A frame merged with the previous one only resets the typing condition.
			resetProceedConditions(['typing']);
		}
		else
		{
			// Otherwise reset every proceed condition and the timer.
			resetProceedConditions();
			
			window.clearTimeout(wait_timer);
			wait_timer = null;
		}
		
		// Handle the frame wait time
		if(frame_data.wait_time > 0)
		{
			// Clear any previous timer.
			if(wait_timer)
			{
				window.clearTimeout(wait_timer);
			}
			
			// Start a new timer.
			wait_timer = window.setTimeout(function(){ proceed('timer'); }, frame_data.wait_time);
		}
		
		// Set the proceed condition
		if(!frame_data.merged_to_next)
		{
			// Non-merged frames set their proceed conditions.
			// (Merged frames proceed immediately.)
			
			if(wait_timer)
			{
				// With a wait timer pending, require the timer condition.
				addProceedCondition('timer');
			}
			else
			{
				// Otherwise require a click.
				addProceedCondition('click');
			}
		}
		
		// Compute parameters, evaluating expressions and so on as needed
		var computed_parameters = computeParameters(frame_data.action_parameters, player_status.game_env);
		
		// For a frame not merged with the previous one, prepare to clear displayed court record icons
		if(!player_status.last_frame_merged)
		{
			top_screen.iconsPrepareClear();
		}
		
		// Run "before" actions for every frame; these need no input and don't redirect the player
		runFrameActionBefore(frame_data, computed_parameters);
		
		// Run only the "after" phase of the last action across merged frames
		if(frame_data.action_name)
		{
			// A frame with an action becomes the latest action frame
			player_status.latest_action_frame_index = frame_index;
			player_status.computed_parameters = computed_parameters;
		}
		
		var after_typing_callback;
		if(frame_data.merged_to_next)
		{
			// Skip actions on merged frames
			after_typing_callback = function() {
				proceed('typing');
			};
		}
		else
		{
			after_typing_callback = function() {
				runFrameActionAfter(trial_data.frames[player_status.latest_action_frame_index], player_status.computed_parameters); // Run the latest action
				player_status.latest_action_frame_index = 0; // Clear the variable after running the action
				player_status.computed_parameters = null;
				proceed('typing');
			};
		}
		
		addProceedCondition('typing');
		top_screen.loadFrame(frame_data, null, after_typing_callback);
		
		// Start sound and music playback
		if(frame_data.sound != SOUND_NONE)
		{
			playSound(frame_data.sound);
		}

		if(frame_data.music == MUSIC_UNCHANGED) {
			// Do nothing
		} else if(frame_data.music_fade) {
			var to_volume = frame_data.music_fade.to_volume;
			var duration = frame_data.music_fade.duration;
			if(frame_data.music == MUSIC_STOP) {
				fadeMusic(0.0, duration, stopMusic);
			} else {
				crossfadeMusic(frame_data.music, frame_data.music_fade.same_position, to_volume, duration);
			}
		} else if(frame_data.music == MUSIC_STOP) {
			stopMusic();
		} else {
			playMusic(frame_data.music);
		}
		
		// Save the merged status
		player_status.last_frame_merged = frame_data.merged_to_next;

		EngineEvents.emit('frame:after', {
			frameIndex: frame_index,
			frameId: frame_data.id,
			frameData: frame_data
		});
	}
}

// Exported variables
// Player interface elements
var top_screen;
var bottom_screen;

// Player state
var player_status = new Object({
	current_frame_id: 0,
	current_frame_index: 0,
	next_frame_index: 1, // Index of the next frame
	last_frame_merged: false,
	
	// Action state for merged frames
	latest_action_frame_index: 0,
	computed_parameters: [],
	
	
	game_env: null,
	health: 120,
	health_flash: 0,
	game_over_target: 0,
	
	// Pending proceed conditions
	proceed_click: false, // A proceed button click is required
	proceed_click_met: false, // The proceed button has been clicked
	proceed_timer: false, // Waiting for the timer to finish
	proceed_timer_met: false, // The timer has finished
	proceed_typing: false, // Waiting for text typing to finish
	proceed_typing_met: false // Text typing is finished
});

// Exported functions


// End of module
Modules.complete('player');
