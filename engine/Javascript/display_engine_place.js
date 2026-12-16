"use strict";
/*
Ace Attorney Online - Display engine for places

*/

// Module descriptor
Modules.load(new Object({
	name : 'display_engine_place',
	dependencies : ['display_engine_globals', 'style_loader', 'events', 'objects'],
	init : function() {}
}));

// Module internals

// Exported variables

// Exported functions
// Handles the place currently on screen and its objects.
function PlaceDisplay(render_buffer)
{
	var self = this;
	self.render_buffer = render_buffer || new CallbackBuffer();
	
	// DOM layout
	self.render = document.createElement('div'); // Root element that gets added to the page
	addClass(self.render, 'display_engine_place');
	self.bg_elt = document.createElement('div'); // Element that holds the background
	self.render.appendChild(self.bg_elt);
	self.clickable_map = document.createElement('map'); // Image map for clickable areas
	self.render.appendChild(self.clickable_map);
	self.clickable_background = new Image(); // Invisible background used by the clickable areas
	self.clickable_background.style.opacity = 0;
	addClass(self.clickable_background, 'clickable');
	self.render.appendChild(self.clickable_background);
	self.background_objects = document.createElement('div');
	self.render.appendChild(self.background_objects);
	self.contents = document.createElement('div');
	self.render.appendChild(self.contents);
	self.foreground_objects = document.createElement('div');
	self.render.appendChild(self.foreground_objects);
	
	// Runtime state
	self.objects = new Object({
		foreground_objects: new Object(),
		background_objects: new Object()
	});
	self.place_id;
	self.place_data;
	self.bg_desc;
	
	// Set the screen background
	self.setBackground = function(graphic_descriptor, callback)
	{		
		if(self.bg_desc && self.bg_desc == graphic_descriptor)
		{
			// The background is already in place
			callback();
		}
		else
		{
			// Apply the new background
			var bg_obj_desc = getObjectDescriptor(graphic_descriptor, 'bg_subdir');
			if('uri' in bg_obj_desc)
			{
				// Use an image background; size the render container and call back once its dimensions are known
				var old_bg_elt = self.bg_elt;
				
				self.bg_elt = generateImageElement(bg_obj_desc.uri, function(img)
				{
					self.render.style.width = img.width + 'px';
					self.render.style.height = img.height + 'px';
					self.render.replaceChild(img, old_bg_elt);
					
					// Size and load the clickable background to match
					self.clickable_background.src = bg_obj_desc.uri;
					self.clickable_background.style.width = img.width + 'px';
					self.clickable_background.style.height = img.height + 'px';
					
					if(callback)
					{
						callback();
					}
				}, self.render_buffer);
			}
			else if('colour' in bg_obj_desc)
			{
				// Use a colour background and call back
				self.bg_elt.style.display = 'none';
				
				self.render.style.background = bg_obj_desc.colour;
				self.render.style.width = '256px';
				self.render.style.height = '192px';
				if(callback)
				{
					callback();
				}
			}
			else
			{
				// A graphic descriptor with no known type means a bug.
				debugger;
			}
			
			self.bg_desc = graphic_descriptor;
		}
	};
	
	// Add an object from the place's object list
	self.setObject = function(layer, index)
	{
		var descriptor = self.place_data[layer][index];
		
		if(!self.objects[layer][descriptor.id])
		{
			var object_desc = getObjectDescriptor(descriptor);
			var object;
			if('uri' in object_desc)
			{
				object = new Image();
				object.src = object_desc.uri;
			}
			else if('colour' in object_desc)
			{
				object = document.createElement('div');
				object.style.width = '100%';
				object.style.height = '100%';
				object.style.background = object_desc.colour;
			}
			
			object.style.position = 'absolute';
			object.style.left = descriptor.x + 'px';
			object.style.top = descriptor.y + 'px';
			
			self[layer].appendChild(object);
			self.objects[layer][descriptor.id] = object;
		}
		
		self.objects[layer][descriptor.id].style.visibility = descriptor.hidden ? 'hidden' : 'inherit' ;
	};
	
	// Refresh every object's visibility
	self.refreshObjects = function()
	{
		for(var layer in {'foreground_objects':0, 'background_objects':0})
		{
			for(var id in self.objects[layer])
			{
				self.objects[layer][id].style.visibility = getById(self.place_data[layer], id).hidden ? 'hidden' : 'visible' ;
			}
		}
	};
	
	// Remove every object from the screen
	self.removeObjects = function()
	{
		for(var layer in {'foreground_objects':0, 'background_objects':0})
		{
			for(var id in self.objects[layer])
			{
				self[layer].removeChild(self.objects[layer][id]);
			}
			self.objects[layer] = new Object();
		}
	};
	
	// Read a frame's place and apply it to the screen
	// The callback parameter and return value both report whether the place changed
	self.setPlace = function(place_data, callback)
	{
		if(place_data)
		{
			// Handle the place data when it's present
			
			var place_id = place_data.id;
			// Did the place change?
			if(place_id != PLACE_NONE && self.place_id != place_id)
			{
				self.place_id = place_id;
				self.place_data = place_data;
				
				// Clear the previous objects
				self.removeObjects();
				
				// Apply the background
				self.setBackground(self.place_data.background, callback ? callback.bind(undefined, true) : null);
				
				// Add all objects
				for(var i = 0; i < self.place_data.foreground_objects.length; i++)
				{
					self.setObject('foreground_objects', i);
				}
				for(var i = 0; i < self.place_data.background_objects.length; i++)
				{
					self.setObject('background_objects', i);
				}
				return true;
			}
			else
			{
				// Refresh object visibility when needed; this can happen when restoring save states.
				self.place_data = place_data;
				self.refreshObjects();

				// Nothing changed, so call back right away
				if(callback)
				{
					callback(false);
				}
				return false;
			}
		}
		else
		{
			// Without place data, keep the current place
			
			if(self.bg_desc)
			{
				// A background already exists, so call back right away
				if(callback)
				{
					callback(false);
				}
				return false;
			}
			else
			{
				// Otherwise set a transparent background before calling back
				self.setBackground({colour: 'transparent'}, callback ? callback.bind(undefined, true) : null);
				return true;
			}
		}
	};
	
	// Clear the current place and use a transparent background
	self.unsetPlace = function(callback)
	{
		self.place_id = PLACE_NONE;
		self.place_data = getPlace(PLACE_NONE);
		
		// A null value means no background
		var graphic_descriptor = new Object({
			colour: 'transparent'
		});
		self.removeObjects();
		self.setBackground(graphic_descriptor);
		
		if(callback)
		{
			callback();
		}
	};
	
	// Interactivity: attach a click callback to an object
	self.setObjectCallback = function(layer, id, callback)
	{
		var object = self.objects[layer][id];
		if(object)
		{
			unregisterEvent(object, 'click');
			registerEventHandler(object, 'click', callback, false);
		}
		addClass(object, 'clickable');
	};
	
	// Interactivity: create and return a clickable area
	self.getClickableArea = function(area_desc)
	{
		var area = document.createElement('area');
		var shape = area_desc.split(':');
		var coords = shape[1];
		shape = shape[0];
		
		area.shape = shape;
		if(coords)
		{
			area.coords = coords;
		}
		
		// Firefox checks areas from first to last, so keep the default area last.
		if(shape == 'default')
		{
			self.clickable_map.appendChild(area);
		}
		else
		{
			self.clickable_map.insertBefore(area, self.clickable_map.firstChild);
		}
		
		// Link the image map to the image
		// Associating it only at creation fails for some reason...
		self.clickable_map.name = 'clickable_map';
		self.clickable_background.useMap = '#clickable_map';
		
		return area;
	};
	
	self.setPlace(getPlace(PLACE_ERASER));
}

// End of module
Modules.complete('display_engine_place');
