"use strict";
/*
Ace Attorney Online - Loading bar widget

*/

// Module descriptor
Modules.load(new Object({
	name : 'loading_bar',
	dependencies : ['nodes', 'events'],
	init : function() {}
}));

// Module internals


// Exported variables


// Exported functions
function LoadingBar()
{
	var self = this;
	
	self.element = document.createElement('div');
	addClass(self.element, 'loading-bar');
	
	self.loadedProgress = document.createElement('span');
	addClass(self.loadedProgress, 'loading-bar-loaded');
	self.element.appendChild(self.loadedProgress);
	
	self.failedProgress = document.createElement('span');
	addClass(self.failedProgress, 'loading-bar-failed');
	self.element.appendChild(self.failedProgress);
	
	var current_target = 0;
	var current_loaded = 0;
	var current_failed = 0;
	var current_timeout = null;
	var rafPending = false;
	var completionNotified = false;

	self.isComplete = function()
	{
		return current_loaded + current_failed >= current_target;
	};
	self.element.isComplete = self.isComplete;

	// Coalesce DOM updates into requestAnimationFrame so 400+ style mutations don't run
	// during loading. Counter updates from addOne, loadedOne, and failedOne run immediately,
	// while style changes are batched to roughly 60 updates per second.
	self.updateDisplay = function()
	{
		if (!rafPending)
		{
			rafPending = true;
			requestAnimationFrame(function()
			{
				rafPending = false;
				var settled = current_loaded + current_failed;
				var complete = settled >= current_target;
				var failedProgressValue = Math.max(0, Math.min(1, current_target > 0 ? current_failed / current_target : 0));
				var loadProgressValue = complete ? 1 - failedProgressValue : Math.max(0, Math.min(1, current_target > 0 ? current_loaded / current_target : 1));

				self.loadedProgress.style.width = loadProgressValue * 100 + '%';
				self.failedProgress.style.width = failedProgressValue * 100 + '%';

				if(complete)
				{
					window.clearTimeout(current_timeout);
					current_timeout = window.setTimeout(function(){
						// Recheck with fresh values in case more items were added
						if(self.isComplete() && !completionNotified)
						{
							completionNotified = true;
							triggerEvent(self.element, 'loadComplete');
						}
					}, 100);
				}
			});
		}
	};


	// Register one more object to load
	self.addOne = function()
	{
		current_target++;
		completionNotified = false;
		self.updateDisplay();
	};


	// Record one object as loaded
	self.loadedOne = function()
	{
		if(current_loaded + current_failed >= current_target) return;
		current_loaded++;
		self.updateDisplay();
	};


	// Record one object as failed
	self.failedOne = function(resource_id, resource_context)
	{
		if(current_loaded + current_failed >= current_target) return;
		current_failed++;
		if (typeof resource_id !== "undefined") {
			var context = (typeof resource_context !== "undefined" && resource_context !== null) ? String(resource_context) : "";
			console.log("Failed to load: " + resource_id + (context ? " (" + context + ")" : ""));
			// Tell the parent frame (the launcher) so the Inspect modal can show runtime failures
			if (window.parent && window.parent !== window) {
				window.parent.postMessage({
					type: 'aao-asset-failed',
					resource: String(resource_id),
					context: context
				}, '*');
			}
		}
		self.updateDisplay();
	};

	self.updateDisplay(); // Run a display update at least once so loadComplete fires even when there's nothing to load
}

// End of module
Modules.complete('loading_bar');
