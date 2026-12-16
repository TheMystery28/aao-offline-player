"use strict";
/*
Ace Attorney Online - Event handler helpers

*/

// Module descriptor
Modules.load(new Object({
	name : 'events',
	dependencies : ['nodes'],
	init : function() {}
}));

// Module internals

// Exported variables

// Exported functions
function registerEventHandler(element, event, handler, capture)
{
	// Storage for event handlers attached to an element
	if(!element.event_handlers)
	{
		element.event_handlers = new Object();
	}
	if(!element.event_handlers[event])
	{
		element.event_handlers[event] = new Array();
	}
	
	// Record this exact handler entry
	element.event_handlers[event].push(new Object({
		handler: handler,
		capture: capture
	}));
	
	// Attach the DOM listener
	element.addEventListener(event, handler, capture);
	
	// Return the handler's index in the list
	return element.event_handlers[event].length - 1;
}

function unregisterEventHandler(element, event, index)
{
	if(element.event_handlers && element.event_handlers[event] && element.event_handlers[event][index])
	{
		// Detach the DOM listener
		element.removeEventListener(event, element.event_handlers[event][index].handler, element.event_handlers[event][index].capture);
		
		// Clear the list entry
		element.event_handlers[event][index] = null;
	}
}

function unregisterEvent(element, event)
{
	if(element.event_handlers && element.event_handlers[event])
	{
		for(var i = 0; i < element.event_handlers[event].length; i++)
		{
			unregisterEventHandler(element, event, i);
		}
		element.event_handlers[event] = null;
	}
}

function unregisterAllEvents(element)
{
	if(element.event_handlers)
	{
		for(var i in element.event_handlers)
		{
			unregisterEvent(element, i);
		}
		element.event_handlers = null;
	}
}

function triggerEvent(element, event)
{
	if(element.event_handlers && element.event_handlers[event])
	{
		var fake_event = new Event(event, { bubbles: false, cancelable: false });

		for(var i = 0; i < element.event_handlers[event].length; i++)
		{
			// Skip null slots left behind by unregisterEventHandler
			if(element.event_handlers[event][i])
			{
				element.event_handlers[event][i].handler.bind(element)(fake_event);
			}
		}
	}
}

function hasDefaultFocusEvent(element)
{
	return (hasClass(element, 'select')) || ['select', 'option', 'input', 'button'].indexOf(element.tagName.toLowerCase()) > -1;
}

// Find the element a click on the given element would focus.
// The search can stop at a container; return null when no focus parent is found.
function getFocusParent(element, container)
{
	var focus_target = element;
	container = container || document.body;
	var contained = true;
	while(focus_target && (contained = nodeContains(container, focus_target)) && !hasDefaultFocusEvent(focus_target))
	{
		focus_target = focus_target.parentNode;
	}
	
	return contained ? focus_target : null;
}

// Fix focus behavior for part of Webkit's bugs...
// See https://bugs.webkit.org/show_bug.cgi?id=22261
registerEventHandler(document, 'mousedown', function(e){
	var name = e.target.tagName.toLowerCase();
	if(name == 'button' || (name == 'input' && e.target.type == 'color')) {
		e.target.focus();
		e.preventDefault();
	}
}, true);

// End of module
Modules.complete('events');
