"use strict";
/*
Ace Attorney Online - Psyche lock display engine

*/

// Module descriptor
Modules.load(new Object({
	name : 'display_engine_locks',
	dependencies : ['display_engine_globals', 'events', 'objects'],
	init : function() {}
}));

// Module internals

// Exported variables

// Exported functions
function LocksDisplay()
{
	var self = this;
	
	// DOM layout
	self.render = document.createElement('div'); // Root element that gets added to the page
	addClass(self.render, 'display_engine_locks');
	
	self.graphics_chains = document.createElement('div');
	self.render.appendChild(self.graphics_chains);
	self.graphics_locks = document.createElement('div');
	self.render.appendChild(self.graphics_locks);
	
	self.current_locks_dialogue_desc = null; // Dialogue descriptor for the locks on screen
	self.displayed_locks = new Array(); // Records for the displayed locks
	
	// Show locks from the supplied data
	self.showLocks = function(dialogue_descriptor, locks_to_display)
	{
		emptyNode(self.graphics_chains);
		emptyNode(self.graphics_locks);
		
		self.current_locks_dialogue_desc = dialogue_descriptor;
		self.displayed_locks = new Array();
		
		for(var i = 0; i < locks_to_display.length; i++)
		{
			var chain = generateImageElement(cfg.picture_dir + cfg.locks_subdir + 'fg_chains_appear.gif?id=' + locks_to_display[i].id);
			var lock = generateImageElement(cfg.picture_dir + cfg.locks_subdir + locks_to_display[i].type + '_appears.gif?id=' + locks_to_display[i].id);
			
			var left_pos = locks_to_display[i].x - 256;
			var top_pos = locks_to_display[i].y - 192;
			
			chain.style.left = (lock.style.left = left_pos + 'px');
			chain.style.top = (lock.style.top = top_pos + 'px');
			
			self.graphics_chains.appendChild(chain);
			self.graphics_locks.appendChild(lock);
			
			self.displayed_locks.push(new Object({
				id: locks_to_display[i].id,
				type: locks_to_display[i].type,
				x: locks_to_display[i].x,
				y: locks_to_display[i].y,
				graphic_chain: chain,
				graphic_lock: lock,
				broken: false
			}));
			
			// If a lock is already broken (for example when restoring a save state), break it immediately
			if(('broken' in locks_to_display[i]) && locks_to_display[i].broken)
			{
				self.breakLock(dialogue_descriptor, locks_to_display[i].id);
			}
		}
	};
	
	// Break one lock
	self.breakLock = function(dialogue_descriptor, lock_id)
	{
		if(objCompare(self.current_locks_dialogue_desc, dialogue_descriptor))
		{
			// Act only for the locks currently on screen; do nothing otherwise
			
			var lock_data;
			if(lock_id == 0)
			{
				// Auto mode: find the first unbroken lock
				var index = 0;
				while(index < self.displayed_locks.length && self.displayed_locks[index].broken)
				{
					index++;
				}
				lock_data = self.displayed_locks[index];
			}
			else
			{
				// Find the lock with the given id
				var index = 0;
				while(index < self.displayed_locks.length && self.displayed_locks[index].id != lock_id)
				{
					index++;
				}
				lock_data = self.displayed_locks[index];
			}
			
			if(lock_data && !lock_data.broken)
			{
				// Act only when the lock is still unbroken
				
				// Create the breaking lock animation
				var new_lock = generateImageElement(cfg.picture_dir + cfg.locks_subdir + lock_data.type + '_explodes.gif?id=' + lock_data.id);
				new_lock.style.left = (lock_data.x - 256) + 'px';
				new_lock.style.top = (lock_data.y - 192) + 'px';
				
				// Swap in the replacement image
				self.graphics_locks.replaceChild(new_lock, lock_data.graphic_lock);
				lock_data.graphic_lock = new_lock;
				
				// Record the lock as broken
				lock_data.broken = true;
			}
		}
	};
	
	// Hide every lock
	self.hideLocks = function(animate)
	{
		emptyNode(self.graphics_locks);
		
		if(animate)
		{
			for(var i = 0; i < self.displayed_locks.length; i++)
			{
				var new_chain = generateImageElement(cfg.picture_dir + cfg.locks_subdir + 'fg_chains_disappear.gif?id=' + self.displayed_locks[i].id);
				new_chain.style.left = (self.displayed_locks[i].x - 256) + 'px';
				new_chain.style.top = (self.displayed_locks[i].y - 192) + 'px';
				
				self.graphics_chains.replaceChild(new_chain, self.displayed_locks[i].graphic_chain);
				self.displayed_locks[i].graphic_chain = new_chain;
			}
		}
		else
		{
			emptyNode(self.graphics_chains);
		}
		
		self.displayed_locks = new Array();
		self.current_locks_dialogue_desc = null;
	};
	
	// Export and restore the lock display state.
	Object.defineProperty(self, 'state', {
		get: function()
		{
			return {
				current_locks_dialogue_desc: self.current_locks_dialogue_desc,
				// Strip references to physical objects from the descriptors.
				displayed_locks: self.displayed_locks.map(function(lock_descriptor) {
					return {
						id: lock_descriptor.id,
						type: lock_descriptor.type,
						x: lock_descriptor.x,
						y: lock_descriptor.y,
						broken: lock_descriptor.broken
					};
				})
			};
		},
		set: function(state)
		{
			self.showLocks(state.current_locks_dialogue_desc, state.displayed_locks);
		}
	});
}

// End of module
Modules.complete('display_engine_locks');
