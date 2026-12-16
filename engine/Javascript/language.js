"use strict";
/*
Ace Attorney Online - Language loader and translator

*/

// Module descriptor
Modules.load(new Object({
	name : 'language',
	dependencies : ['nodes'],
	init : function() {}
}));

// Module internals



// Exported variables
var lang = new Object();

var Languages = {
	request_list : new Object(), // Request status of each language file: undefined, 1 (loading), 2 (loaded)
	trigger_list : new Object(), // Callbacks waiting for a language to finish loading
	languages : ['en'], // Languages to try for strings, main first and the rest as fallbacks
	
	setMainLanguage : function(language)
	{
		this.languages.unshift(language);
	},
	
	request : function(name, callback)
	{
		if(this.request_list[name] == 2) // Language already loaded, so run the callback
		{
			callback();
		}
		else
		{
			if(!this.request_list[name]) // New language: mark it as loading and fetch it
			{
				this.request_list[name] = 1;
				this.trigger_list[name] = new Array();
				
				includeLanguage(name, this.languages);
			}
			this.trigger_list[name].push(callback); // Queue the new callback
		}
	},
	
	complete : function(name)
	{
		this.request_list[name] = 2; // Mark the language as loaded
		
		// Run every queued callback
		for(var i = 0; i < this.trigger_list[name].length; i++)
		{
			this.trigger_list[name][i]();
		}
	},
	
	requestFiles : function(names, callback)
	{
		// Clone the names array so callers can't interfere with it.
		var to_load = names.slice(0);
		
		for(var i = 0; i < to_load.length; i++)
		{
			this.request(to_load[i], (function(name){
				var name_index = to_load.indexOf(name);
				if(name_index >= 0)
				{
					to_load.splice(name_index, 1);
				}
				
				if(to_load.length == 0)
				{
					callback();
				}
			}).bind(undefined, to_load[i]));
		}
	} 
};

// Exported functions
function includeLanguage(name, language_list)
{
	var file_version = getFileVersion(['lang', language_list[0], name]);
	
	if(file_version != null)
	{
		// When the file exists, request it through AJAX
		var xhr = new XMLHttpRequest();
		xhr.onreadystatechange = function(){
			if(xhr.readyState == 4)
			{
				if(xhr.status == 200)
				{
					// Once the file loads, merge its data into the current language
					var new_lang = JSON.parse(xhr.responseText);
					for(var key in new_lang)
					{
						lang[key] = new_lang[key];
					}
					
					// Then mark it as loaded
					Languages.complete(name);
				}
				else
				{
					if(language_list.length > 1)
					{
						// If loading failed and other languages remain, fall back to one
						includeLanguage(name, language_list.slice(1));
					}
					else
					{
						throw "Language file not found : " + name;
					}
				}
			}
		};
		
		xhr.open('GET', cfg['lang_dir'] + language_list[0] + '/' + name + '.js?v=' + file_version, true);
		xhr.send(null);
	}
	else
	{
		// The file doesn't exist in this language
		
		if(language_list.length > 1)
		{
			// Fall back when other languages remain
			includeLanguage(name, language_list.slice(1));
		}
		else
		{
			throw "Language file not found : " + name;
		}
	}
}

// Read a raw language string
function l(str)
{
	if(lang[str])
	{
		return lang[str];
	}
	else
	{
		//console.warn('Missing language line : ' + str);
		return str;
	}
}

// Load a translated string and substitute locale variables
function lr(str, localevars)
{
	return l(str).replace(/<(\w+)>/g, function(match, name)
	{
		return localevars[name] || name;
	});
}

// Translate a node and every child element
function translateNode(node)
{
	function getTranslation(node, string_name)
	{
		return l(string_name).replace(/<(\w+)>/g, function(match, name)
		{
			return node.getAttribute('data-localevar-'+name) || name;
		});
	}
	
	var string_name;
	
	if(string_name = node.getAttribute('data-locale-content'))
	{
		// Translate the element's content
		setNodeTextContents(node, getTranslation(node, string_name));
	}
	
	if(string_name = node.getAttribute('data-locale-value'))
	{
		// Translate the element's value
		node.value = getTranslation(node, string_name);
	}
	
	if(string_name = node.getAttribute('data-locale-placeholder'))
	{
		// Translate the element's placeholder
		node.placeholder = getTranslation(node, string_name);
	}
	
	if(string_name = node.getAttribute('data-locale-before'))
	{
		// Translate the content inserted before the element by CSS
		node.setAttribute('data-include-before', getTranslation(node, string_name));
	}
	
	if(node.childNodes.length > 0)
	{
		for(var i = 0; i < node.childNodes.length; i++)
		{
			if(node.childNodes[i].nodeType == 1)
			{
				translateNode(node.childNodes[i]);
			}
		}
	}
}

// End of module
Modules.complete('language');
