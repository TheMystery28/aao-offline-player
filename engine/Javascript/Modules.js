function includeScript(name, generated, param, callback)
{
	// Build the URL relative to the site root. Generated files and static files resolve it differently.
	var directory;
	var extension;
	
	if(generated)
	{
		directory = './';
		extension = 'js.php';
	}
	else
	{
		directory = cfg['js_dir'];
		extension = 'js';
	}
	
	var file_version = getFileVersion([extension, directory + name]);
	
	var scriptUrl = directory + name + '.' + extension + '?v=' + file_version;
	
	// If a parameter is passed, append it to the URL; only generated files should pass one.
	if(param)
	{
		scriptUrl += '&' + param;
	}
	
	// The URL resolves relative to the JS root scope: either the window URL or the worker main file URL.
	// Workers should root on bridge.js.php so they share the same scope.
	if(typeof importScripts == 'function')
	{
		// In a worker, load the script with importScripts and call the callback right away.
		importScripts(scriptUrl);
		if(callback)
		{
			callback();
		}
	}
	else
	{
		// In a window, add a DOM script element and run the callback on load.
		var load_script = document.createElement('script');
		load_script.type = 'text/javascript';
		if(callback)
		{
			load_script.onload = callback;
		}
		load_script.src = scriptUrl;
		
		document.getElementsByTagName("head")[0].appendChild(load_script);
	}
}

var Modules = {
	request_list : new Object(), // Request status of each module: undefined, 1 (loading), 2 (waiting), 3 (operational)
	module_list : new Object(), // Module descriptors
	depending_on : new Object(), // Modules waiting on each dependency
	callbacks : new Object(), // Callbacks waiting for each module
	
	// Check whether a module is loaded, and start a request if it isn't
	request : function(name, callback)
	{
		if(this.request_list[name] && this.request_list[name] == 3) 
		{
			// The module is already loaded
			
			// Run the callback right away
			if(callback)
			{
				callback();
			}
			
			return true;
		}
		else if(this.request_list[name] && (this.request_list[name] == 1 || this.request_list[name] == 2))
		{
			// The module is still loading
			return false;
		}
		else
		{
			// For a new module, mark it as loading and include its script
			this.request_list[name] = 1;
			
			if(callback)
			{
				// If a callback is given, add it to the list waiting on this module.
				if(!this.callbacks[name])
				{
					this.callbacks[name] = new Array();
				}
				this.callbacks[name].push(callback);
			}
			
			// Offline mode: every module, including trial and default_data, is a
			// static JS file in the Javascript/ directory.
			includeScript(name);
			
			return false;
		}
	},
	
	// Start loading a module
	load : function(module_desc)
	{
		// Store the module's descriptor
		this.module_list[module_desc.name] = module_desc;
	},
	
	// Finish loading a module
	complete : function(name)
	{
		if(this.check_dependencies(name))
		{
			// Once every dependency is ready, initialise the module
			this.module_list[name].init();
			
			this.request_list[name] = 3; // Mark the module as operational
			
			// Run the callbacks registered for this module
			if(this.callbacks[name])
			{
				for(var i = 0; i < this.callbacks[name].length; i++)
				{
					this.callbacks[name][i]();
				}
			}
			
			// Wake the modules that depend on this one
			this.wake_up_depending_on(name);
		}
		else
		{
			this.request_list[name] = 2; // Mark the module as waiting
		}
	},
	
	
	// Check that every dependency is operational
	check_dependencies : function(name)
	{
		var deps_satisfied = true;
		for(var i = 0; i < this.module_list[name].dependencies.length; i++)
		{
			var dep_name = this.module_list[name].dependencies[i];
			
			deps_satisfied = deps_satisfied && this.request(dep_name);
			
			if(!this.depending_on[dep_name])
			{
				this.depending_on[dep_name] = new Array();
			}
			
			if(this.depending_on[dep_name].indexOf(name) == -1)
			{
				this.depending_on[dep_name].push(name);
			}
		}
		
		return deps_satisfied;
	},
	
	wake_up_depending_on : function(name)
	{
		if(this.depending_on[name])
		{
			var targets = this.depending_on[name];
			
			// Walk through all modules depending on this one
			for(var i = 0; i < targets.length; i++)
			{
				// If a dependent module is waiting, wake it
				if(this.request_list[targets[i]] == 2)
				{
					this.complete(targets[i]);
				}
			}
		}
	}
};

// Dependencies specific to modules that manipulate real elements in the document.
if(typeof window != 'undefined' && typeof document != 'undefined')
{
	// Special "dom_loaded" module that others can require to wait for the DOM
	Modules.request_list['dom_loaded'] = 1;
	Modules.module_list['dom_loaded'] = new Object({
		name : 'dom_loaded',
		dependencies : [],
		init : function() {}
	});

	if(document.readyState == 'complete' || document.readyState == 'interactive')
	{
		Modules.complete('dom_loaded');
	}
	else
	{
		document.addEventListener('DOMContentLoaded', function(){
			Modules.complete('dom_loaded');
		}, false);
	}

	// Special "page_loaded" module that others can require to wait for the page load
	Modules.request_list['page_loaded'] = 1;
	Modules.module_list['page_loaded'] = new Object({
		name : 'page_loaded',
		dependencies : [],
		init : function() {}
	});

	if(document.readyState == 'complete')
	{
		Modules.complete('page_loaded');
	}
	else
	{
		window.addEventListener('load', function(){
			Modules.complete('page_loaded');
		}, false);
	}
}
