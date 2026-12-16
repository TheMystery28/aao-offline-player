"use strict";
/*
Ace Attorney Online - Form element generators

A form element exposes these interface methods:
	- getValue(), which returns the current value
	- setValue(new_val), which sets the current value
	- canBe(test_value), which checks whether the field accepts a given value
	- getName(), which returns the field's name
	- setName(new_name), which sets the field's name

When created, a form element must already hold a valid default value, so getValue() can be called right away.

A form element exposes these events:
	- change : the element's value changed and getValue() now returns the new value;
	- focus : the form element gained focus
	- blur : the form element lost focus

*/

// Module descriptor
Modules.load(new Object({
	name : 'form_elements',
	dependencies : ['form_select', 'events', 'objects', 'nodes'],
	init : function() {
		registerFormElementGenerator('checkbox', createCheckBox);
		registerFormElementGenerator('boolean', createStringCheckBox);
		
		registerFormElementGenerator('float', createFloatInput.bind(undefined, false));
		registerFormElementGenerator('posfloat', createFloatInput.bind(undefined, true));
		
		registerFormElementGenerator('integer', createIntegerInput.bind(undefined, false));
		registerFormElementGenerator('natural', createIntegerInput.bind(undefined, true));
		registerFormElementGenerator('percent', createIntegerInput.bind(undefined, true, 100));
		
		registerFormElementGenerator('string', createStringInput);
		registerFormElementGenerator('word', createStringInput); // TODO : restrict input to a single word
		registerFormElementGenerator('uri', createUriInput);
		registerFormElementGenerator('image_uri', createImageUriInput);
		registerFormElementGenerator('sound_uri', createSoundUriInput);

		registerFormElementGenerator('colour', createColourInput);
		
		registerFormElementGenerator('expression', createExpressionInput);
		
		registerFormElementGenerator('text', createTextArea);
	}
}));

// Module internals
var form_element_generators = new Object();

function createCheckBox()
{
	var element = document.createElement('input');
	element.type = 'checkbox';
	
	element.canBe = function(test_value)
	{
		return test_value === true || test_value === false || test_value === 0 || test_value === 1;
	};
	
	element.getValue = function()
	{
		return this.checked;
	};
	
	element.setValueNoCheck = function(new_val)
	{
		this.checked = new_val;
	};
	
	return element;
}

// String checkboxes use "true" and "false" strings rather than real booleans
function createStringCheckBox()
{
	var element = document.createElement('input');
	element.type = 'checkbox';
	
	element.canBe = function(test_value)
	{
		return test_value === "true" || test_value === "false";
	};
	
	element.getValue = function()
	{
		return this.checked ? "true" : "false";
	};
	
	element.setValueNoCheck = function(new_val)
	{
		this.checked = (new_val === "true");
	};
	
	return element;
}

function createFloatInput(nonnegative)
{
	var element = document.createElement('input');
	element.type = 'text';
	element.value = 0;
	
	element.canBe = function(test_value)
	{
		if(isNaN(test_value))
		{
			return false;
		}
		else if(nonnegative)
		{
			return !!test_value.toString().match(/^[\d]*\.?[\d]*$/);
		}
		else
		{
			return !!test_value.toString().match(/^-?[\d]*\.?[\d]*$/);
		}
	};

	registerEventHandler(element, 'keyup', function(e)
	{
		if(!element.canBe(element.value))
		{
			element.value = element.previousValue;
			e.preventDefault();
			return false;
		}
		else
		{
			element.previousValue = element.value;
		}
	}, false);
	
	element.getValue = function()
	{
		return this.value;
	};
	
	element.setValueNoCheck = function(new_val)
	{
		this.value = new_val;
		this.previousValue = new_val;
	};
	
	return element;
}

function createIntegerInput(natural, max)
{
	var element = document.createElement('input');
	element.type = 'text';
	element.value = 0;
	
	element.canBe = function(test_value)
	{
		if(isNaN(test_value))
		{
			return false;
		}
		if(typeof(max) !== undefined && parseInt(test_value) > max)
		{
			return false;
		}
		else if(natural)
		{
			return !!test_value.toString().match(/^[\d]*$/);
		}
		else
		{
			return !!test_value.toString().match(/^-?[\d]*$/);
		}
	};
	
	element.previousValue = '';
	
	registerEventHandler(element, 'keyup', function(e)
	{
		if(!element.canBe(element.value))
		{
			element.value = element.previousValue;
			e.preventDefault();
			return false;
		}
		else
		{
			element.previousValue = element.value;
		}
	}, false);
	
	element.getValue = function()
	{
		var intVal = parseInt(this.value);
		return isNaN(intVal) ? 0 : intVal;
	};
	
	element.setValueNoCheck = function(new_val)
	{
		this.value = new_val;
		this.previousValue = new_val;
	};
	
	return element;
}

function createStringInput()
{
	var element = document.createElement('input');
	element.type = 'text';
	element.value = '';
	
	element.canBe = is_scalar;
	
	element.getValue = function()
	{
		return this.value;
	};
	
	element.setValueNoCheck = function(new_val)
	{
		this.value = new_val;
	};
	
	return element;
}

function createTextArea()
{
	var element = document.createElement('textarea');
	element.value = '';
	
	element.canBe = is_scalar;
	
	element.getValue = function()
	{
		return this.value;
	};
	
	element.setValueNoCheck = function(new_val)
	{
		this.value = new_val;
	};
	
	return element;
}

function createExpressionInput()
{
	var element = createStringInput();
	
	function checkSyntax()
	{
		// Check whether the expression syntax is valid
		var expr = element.getValue();
		
		try
		{
			evaluate_expression(expr, global_env);
			removeClass(element, 'bad_value');
		}
		catch(e)
		{
			var message = e.message || e;
			toggleClass(element, 'bad_value', message.indexOf('BadExpression:') === 0);
		}
	}
	
	element.setValueNoCheck = function(new_val)
	{
		this.value = new_val;
		checkSyntax();
	};
	
	return element;
}

// Return an object describing the URI, or null when parsing fails
function parseUri(uri)
{
	// Parse the top level per http://tools.ietf.org/html/rfc3986
	var scheme_regexp = '[a-zA-Z][a-zA-Z0-9+.-]*';
	var unreserved_chars = 'a-zA-Z0-9_~.-';
	var sub_delims_chars = '!$&\'()*+,;=';
	var pct_encoded_regexp = '%[0-9A-Fa-f]{2}';
	var pchar_regexp = '(?:[:@ ' + sub_delims_chars + unreserved_chars + ']|' + pct_encoded_regexp + ')'; // The spec rejects spaces, but user agents accept them by URL-encoding automatically
	var basic_uri_regexp = '^(' + scheme_regexp + '):(.*?)(?:\\?((?:' + pchar_regexp + ' | [?/])*))?(?:#((?:' + pchar_regexp + ' | [?/])*))?$';
	
	var basicUriReg = new RegExp(basic_uri_regexp);
	
	var parsedUri = uri.match(basicUriReg);
	if(parsedUri)
	{
		var scheme = parsedUri[1];
		var hier_part = parsedUri[2];
		var query = parsedUri[3];
		var fragment = parsedUri[4];
		
		var result = new Object({
			scheme: scheme,
			query: query,
			fragment: fragment
		});
		
		switch(scheme)
		{
			case 'http':
			case 'https':
			case 'ftp':
				// Parse the URL hier_part roughly per http://tools.ietf.org/html/rfc3986
				// Allow only absolute URLs with an authority, starting with //
				
				var reg_name_regexp = '(?:[' + sub_delims_chars + unreserved_chars + ']|' + pct_encoded_regexp + ')*';
				var file_url_hier_part_regexp = '^//(?:([\\w.]+:)*@)?(' + reg_name_regexp + ')?(?::(\\d*))?((?:/' + pchar_regexp + '*)*)$';
				var fileUrlReg = new RegExp(file_url_hier_part_regexp);
				
				var parsedFileUrl = hier_part.match(fileUrlReg);
				
				if(parsedFileUrl)
				{
					var userinfo = parsedFileUrl[1];
					var host = parsedFileUrl[2];
					var port = parsedFileUrl[3];
					var path = parsedFileUrl[4];
					
					var path_elements = path.split('/');
					var file_name = path_elements[path_elements.length - 1];
					var file_ext = file_name.substr(file_name.lastIndexOf('.') + 1);
					
					result.userinfo = userinfo;
					result.host = host;
					result.port = port;
					result.path = path;
					result.file_name = file_name;
					result.file_ext = file_ext;
				}
				else
				{
					return null; // The URL couldn't be parsed
				}
				
				break;
			
			case 'data':
				// Parse the Data URI hier_part roughly per http://tools.ietf.org/html/rfc2397
				
				var data_uri_hier_part_regexp = '^((\\w+)/(\\w+))?(;\\w+=[^;]*)*(;base64)?,(.*)$';
				var dataUriReg = new RegExp(data_uri_hier_part_regexp);
				
				var parsedDataUri = hier_part.match(dataUriReg);
				if(parsedDataUri)
				{
					var mime = parsedDataUri[1];
					var mime_type = parsedDataUri[2];
					var mime_subtype = parsedDataUri[3];
					var params = parsedDataUri[4];
					var base64 = parsedDataUri[5] ? true : false;
					var data = parsedDataUri[6];
					
					result.mime = mime;
					result.params = params;
					result.base64 = base64;
					result.data = data;
				}
				else
				{
					return null; // The URI couldn't be parsed
				}
				
				break;
		}
		
		return result;
	}
	else
	{
		return null;
	}
}

function createUriInput()
{
	var element = createStringInput();
	
	function checkSyntax()
	{
		// Check whether the URL syntax is valid
		var uri = element.getValue();
		
		toggleClass(element, 'bad_value', !parseUri(uri));
	}
	
	registerEventHandler(element, 'change', checkSyntax, false);
	
	return element;
}

function createImageUriInput()
{
	var element = createStringInput();
	
	function checkSyntax()
	{
		// Check whether the URL syntax is valid
		var uri = element.getValue();
		
		var parsed_uri = parseUri(uri);
		toggleClass(element, 'bad_value', !(parsed_uri && (
			(parsed_uri.file_ext && (['jpg', 'jpeg', 'png', 'gif'].indexOf(parsed_uri.file_ext) !== -1)) || 
			(parsed_uri.mime && (['image/jpeg', 'image/png', 'image/gif'].indexOf(parsed_uri.mime) !== -1))
		)));
	}
	
	registerEventHandler(element, 'change', checkSyntax, false);
	
	return element;
}

function createSoundUriInput()
{
	var element = createStringInput();
	
	function checkSyntax()
	{
		// Check whether the URL syntax is valid
		var uri = element.getValue();
		
		var parsed_uri = parseUri(uri);
		toggleClass(element, 'bad_value', !(parsed_uri && (
			(parsed_uri.file_ext && (['mp3'].indexOf(parsed_uri.file_ext) !== -1)) || 
			(parsed_uri.mime && (['audio/mpeg', 'audio/mp3'].indexOf(parsed_uri.mime) !== -1))
		)));
	}
	
	registerEventHandler(element, 'change', checkSyntax, false);
	
	return element;
}

function createColourInput() 
{
	var element = document.createElement('input');
	element.type = "color";
	element.defaultValue = "#000000";
	
	element.canBe = function(input) {
		// Test whether the input is a hex colour code using a regex
		var regex = new RegExp("^#(?:[0-9a-fA-F]{3}){1,2}$");
		return regex.test(input);
	}
	
	element.getValue = function() {
		return this.value;
	}
	
	element.setValueNoCheck = function(new_val) {
		this.value = new_val;
	}
	
	return element;
}

// Exported variables


// Exported functions
function registerFormElementGenerator(type, generator)
{
	form_element_generators[type] = generator;
}

function populateFormElement(element, initial_value)
{
	element.setValue = function(new_val)
	{
		if(this.canBe(new_val))
		{
			this.setValueNoCheck(new_val);
			triggerEvent(element, 'change');
			return true;
		}
		else
		{
			debugger;
			return false;
		}
	};
	
	element.setName = function(new_name)
	{
		element.name = new_name;
	};
	element.getName = function()
	{
		return element.name;
	};
	
	if(typeof initial_value != 'undefined')
	{
		element.setValueNoCheck(initial_value);
	}
}

function createFormElement(type, initial_value, parameters)
{
	var element = form_element_generators[type](parameters);
	
	populateFormElement(element, initial_value);
	
	return element;
}

function createFormCustomSelect(values, initial_value)
{
	var element = createSelect(values);
	
	populateFormElement(element, initial_value);
	
	return element;
}

// Create a label that wraps a form element
// raw_string, when defined, overrides language_string
function createLabel(form_element, language_string, raw_string)
{
	var label = document.createElement('label');
	
	var label_title = document.createElement('span');
	if(raw_string)
	{
		setNodeTextContents(label_title, raw_string);
	}
	else
	{
		label_title.setAttribute('data-locale-content', language_string);
		translateNode(label_title);
	}
	
	var label_element = document.createElement('span');
	addClass(label_element, 'form_element_container');
	label_element.appendChild(form_element);
	
	// Assign IDs to the label and its form element
	form_element.id = 'form_elt_' + (++createLabel.newId);
	label.htmlFor = 'form_elt_' + createLabel.newId;
	
	// Handle label clicks so custom form controls work too
	registerEventHandler(label, 'click', function(e){
		if(!nodeContains(form_element, e.target))
		{
			form_element.focus();
		}
	}, false);
	
	// Choose the class and element order from the element type
	switch(form_element.getAttribute('type'))
	{
		case 'checkbox':
		case 'radio':
			addClass(label, 'checkbox_label');
			label.appendChild(label_element);
			label.appendChild(label_title);
			break;
			
		default:	
			addClass(label, 'regular_label');
			label.appendChild(label_title);
			label.appendChild(label_element);
			break;
	}
	
	return label;
}
createLabel.newId = 0;

// End of module
Modules.complete('form_elements');
