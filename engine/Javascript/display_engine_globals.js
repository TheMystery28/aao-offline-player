"use strict";
/*
Ace Attorney Online - Shared helpers for the display engine modules

*/

// Module descriptor
Modules.load(new Object({
	name : 'display_engine_globals',
	dependencies : ['style_loader', 'events', 'objects'],
	init : function() {}

}));

// Module internals
// Enforced rendering latency, in milliseconds, leaving time for the browser to redraw and reflow.
// Lowered from 50ms to 16ms (~1 frame at 60fps) for smoother transitions.
var RENDER_LATENCY = 16;

// Exported variables

// Exported functions

/*
The callback buffer gathers callbacks raised during one execution flow so they can run in a single batch.
The goal is to cut down interruptions from JS events and timers, and with them the number of redraws and reflows, avoiding flicker.

"trigger" registers a callback that waits for a completion notification.
It takes the callback to run at the end and returns the "fake" callback to call when the source event completes.
Typical use : img.addEventListener('load', buffer.trigger(function() { ... }), false);

"call" registers a callback that waits only for the other source events to complete.
It takes the callback to run and returns nothing.

"timer" registers a callback that waits for the other source events to complete and fires only after a given delay.
Callbacks registered with the same time value run together as a single batch.

"callWithLatency" is shorthand for "timer" using the default rendering latency.
*/
function CallbackBuffer() {
	this.callbacks = [];
	this.timedCallbacks = {};
	this.numberOfPendingTriggers = 0;
	this.pendingTimeout = 0;
	
	this.checkAndrun = (function() {
		if(this.numberOfPendingTriggers <= 0)
		{
			// Run every normal callback.
			var callback;
			while(callback = this.callbacks.shift())
			{
				callback();
			}
			
			// Schedule the timed callbacks.
			for(var time in this.timedCallbacks)
			{
				// For each target time:
				window.setTimeout((function(callbacks){
					// Run the callbacks for that time in one batch.
					var callback;
					while(callback = callbacks.shift())
					{
						callback();
					}
				}).bind(undefined, this.timedCallbacks[time]), time);
			}
			// Once all callbacks are scheduled, reset the buffer's internal state.
			this.timedCallbacks = {};
			
			this.numberOfPendingTriggers = 0;
			if(this.pendingTimeout)
			{
				window.clearTimeout(this.pendingTimeout);
				this.pendingTimeout = 0;
			}
		}
	}).bind(this);
	
	this.resolvePendingTrigger = (function() {
		this.numberOfPendingTriggers--;
		this.checkAndrun();
	}).bind(this);
	
	this.trigger = function(callback) {
		this.callbacks.push(callback);
		this.numberOfPendingTriggers++;
		
		// With at least one pending trigger, the timeout does nothing; execution waits for all triggers.
		if(this.pendingTimeout)
		{
			window.clearTimeout(this.pendingTimeout);
			this.pendingTimeout = 0;
		}
		
		return this.resolvePendingTrigger;
	};
	
	this.call = function(callback) {
		this.callbacks.push(callback);
		
		// With no pending trigger, wait rather than calling now, leaving room to buffer other tasks in this flow
		// and make sure the buffer runs at the end of the flow.
		if(!this.pendingTimeout && this.numberOfPendingTriggers <= 0)
		{
			this.pendingTimeout = window.setTimeout(this.checkAndrun, 0);
		}
	};
	
	this.timer = function(callback, time) {
		// Add the timed callback to the buffer.
		if(!(time in this.timedCallbacks))
		{
			this.timedCallbacks[time] = [];
		}
		this.timedCallbacks[time].push(callback);
		
		// When no trigger is pending, wait instead of calling now so more tasks can join this flow
		// and make sure this runs when the flow ends.
		if(!this.pendingTimeout && this.numberOfPendingTriggers <= 0)
		{
			this.pendingTimeout = window.setTimeout(this.checkAndrun, 0);
		}
	};
	
	this.callWithLatency = function(callback) {
		this.timer(callback, RENDER_LATENCY);
	};
	
	return this;
}

// Create a JavaScript Image element, restarting any animation, and run the callback
function generateImageElement(uri, callback, callback_buffer)
{
	function handleLoadError(image, loadCompleteTrigger)
	{
		console.log(image.src, 'failed to load');
		//debugger;
		
		// Give the image non-null dimensions because place rendering depends on its background dimensions
		image.width = 256;
		image.height = 192;
		
		if(loadCompleteTrigger)
		{
			loadCompleteTrigger();
		}
	}
	
	var img = new Image();
	
	var loadCompleteTrigger;
	if(callback_buffer && callback)
	{
		loadCompleteTrigger = callback_buffer.trigger(callback.bind(undefined, img));
	}
	else if(callback)
	{
		loadCompleteTrigger = callback.bind(undefined, img);
	}
	else
	{
		loadCompleteTrigger = null;
	}
	
	if(uri == '')
	{
		// Avoid a request to the current page, or hitting https://bugzilla.mozilla.org/show_bug.cgi?id=599975
		
		// Defer load error handling so the callback doesn't run during the current flow.
		window.setTimeout(handleLoadError.bind(undefined, img, loadCompleteTrigger), 0);
		return img;
	}
	
	registerEventHandler(img, 'load', function()
	{
		// Reset the animation: Webkit seems to restart it only when an object is reset, not when a new one is created...
		unregisterEvent(img, 'load'); // Prevent a loop of load events...
		window.setTimeout(function()
		{
			img.src = uri; // Reassign uri after a zero timeout; Webkit sometimes ignores an inline assignment
			
			if(loadCompleteTrigger)
			{
				loadCompleteTrigger();
			}
		}, 0);
	}, false);
	registerEventHandler(img, 'error', handleLoadError.bind(undefined, img, loadCompleteTrigger), false);
	img.src = uri;
	
	return img;
}

// Create a graphic element from its descriptor
function generateGraphicElement(graphic_descriptor, callback, callback_buffer)
{
	if('uri' in graphic_descriptor)
	{
		// An image descriptor loads the file
		var element = document.createElement('div');
		
		var inner_element = document.createElement('div');
		addClass(inner_element, 'inner_elt');
		element.appendChild(inner_element);
		
		var uri = graphic_descriptor.uri;
		
		var img = generateImageElement(uri, function(img)
		{
			// Match the parent element's size to the image
			element.style.height = img.height + 'px';
			element.style.width = img.width + 'px';
			inner_element.style.height = img.height + 'px';
			inner_element.style.width = img.width + 'px';
			element.setAttribute('data-height', img.height);
			element.setAttribute('data-width', img.width);
			
			if(callback)
			{
				callback(img, element);
			}
		}, callback_buffer);
		inner_element.appendChild(img);
		
		return element;
	}
	else
	{
		// TODO : support non-picture elements someday?
		console.warn('generateGraphicElement: non-picture element not supported', graphic_descriptor);
	}
}

// Update a graphic element from a descriptor
function updateGraphicElement(element, graphic_descriptor, callback, callback_buffer)
{
	var inner_element = element.firstChild;

	if('uri' in graphic_descriptor)
	{
		// Skip reloading when the URI is unchanged, avoiding a re-fetch of the same sprite
		var current_img = inner_element ? inner_element.lastChild : null;
		if(current_img && current_img.src && current_img.src.indexOf(graphic_descriptor.uri) !== -1
			&& graphic_descriptor.uri !== '')
		{
			// The URI matches, so skip the reload and just call back
			if(callback_buffer && callback)
			{
				callback_buffer.call(callback.bind(undefined, current_img, element));
			}
			else if(callback)
			{
				window.setTimeout(callback.bind(undefined, current_img, element), 0);
			}
			return;
		}

		var new_img = generateImageElement(graphic_descriptor.uri, function(img)
		{
			// Match the parent element's size to the image
			element.style.height = img.height + 'px';
			element.style.width = img.width + 'px';
			inner_element.style.height = img.height + 'px';
			inner_element.style.width = img.width + 'px';
			element.setAttribute('data-height', img.height);
			element.setAttribute('data-width', img.width);

			inner_element.replaceChild(img, inner_element.firstChild); // Swap in the new image.

			if(callback)
			{
				callback(img, element);
			}
		}, callback_buffer);
	}
	else
	{
		// TODO : support non-picture elements someday?
		console.warn('updateGraphicElement: non-picture element not supported', graphic_descriptor);
	}
}

function setEffectToGraphicElement(element, effect_name, enabled)
{
	var inner_element = element.firstChild;
	var img = inner_element.lastChild;
	
	switch(effect_name)
	{
		case 'mirror':
			
			if(enabled)
			{
				addClass(inner_element, 'mirrored');
			}
			else
			{
				removeClass(inner_element, 'mirrored');
			}
			
			break;
		
		default:
			console.warn('setEffectToGraphicElement: unknown effect', effect_name);
			break;
	}
}

// Position a graphic element on the scene
function setGraphicElementPosition(element, position, container)
{
	var inner_element = element.firstChild;
	inner_element.style.left = position.shift+'px';
	switch(position.align)
	{
		case ALIGN_LEFT :
			element.style.left = 0;
			break;
		
		case ALIGN_CENTER :
			element.style.left = Math.floor((container.clientWidth / 2) - (element.getAttribute('data-width') / 2))+'px';
			break;
		
		case ALIGN_RIGHT : 
			element.style.left = Math.floor(container.clientWidth - element.getAttribute('data-width'))+'px';
			break;
	}
	
	// Align vertically along the bottom
	element.style.bottom = 0;
	
	// TODO : fully handle vertical alignment someday?
}

/*
 * Update a node's CSS transition property from the transition descriptors stored on the node.
 */
function updateTransitionProperty(node)
{
	var property_values = [];
	
	// Walk through every transitioned property.
	for(var prop in node.current_transitions)
	{
		if(node.current_transitions[prop].length > 0)
		{
			// Use the first transition in the list for this property.
			var transition_desc = node.current_transitions[prop][0];
			property_values.push(transition_desc.property + ' ' + transition_desc.duration + 's ' + transition_desc.timing_fct);
		}
	}
	node.style.transition = property_values.join(',');
}

/*
 * Cancel a node's transition from its transition descriptor.
 */
function cancelTransition(node, transition_desc)
{
	var t_index = node.current_transitions[transition_desc.property].indexOf(transition_desc);
	if(t_index != -1)
	{
		// If the node still has this transition, remove it and refresh the property.
		node.current_transitions[transition_desc.property].splice(t_index, 1);
		updateTransitionProperty(node);
	}
}

/*
 * Add a transition to a node: store its descriptor and, when needed, schedule its cancellation.
 */
function setTransition(node, property, only_once, duration, timing_fct)
{
	if(!node)
	{
		// Bail out if the node was deleted during the transition
		return;
	}
	
	// Make sure the node has an array for its current transitions.
	if(!node.current_transitions)
	{
		node.current_transitions = {};
	}
	if(!(property in node.current_transitions))
	{
		node.current_transitions[property] = [];
	}
	
	// Build the transition descriptor
	var new_transition = {
		property: property,
		duration: duration,
		timing_fct: timing_fct || 'linear'
	};
	
	// Put the transition at the front of the list and refresh the property.
	node.current_transitions[property].unshift(new_transition);
	updateTransitionProperty(node);
	
	if(only_once)
	{
		// For a one-time transition, schedule its removal when it ends.
		window.setTimeout(cancelTransition.bind(undefined, node, new_transition), duration * 1000);
	}
	
	return new_transition;
}

// End of module
Modules.complete('display_engine_globals');
