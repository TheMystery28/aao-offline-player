"use strict";
/*
Ace Attorney Online - Generic object utilities

*/

// Module descriptor
Modules.load(new Object({
	name : 'objects',
	dependencies : [],
	init : function() {}
}));

// Module internals


// Exported variables

// Deep-clone objects
// Based on http://blog.imaginea.com/deep-copy-in-javascript/
var ObjectHandler = {
	// Public method
	getCloneOfObject: function(oldObject,level) 
	{
		var tempClone;

		if(level == undefined)
		{
			level = 0;
		}

		if(oldObject == null)
		{
			tempClone = null;
		}
		else if(typeof(oldObject) == "object" && oldObject.length != undefined)
		{
			// Array
			tempClone = new Array();
			for(var i = 0; i < oldObject.length; ++i)
			{
				tempClone[tempClone.length] = ObjectHandler.getCloneOfObject(oldObject[i],level + 1);
			}
		}
		else if(typeof(oldObject) == "object")
		{
			// Object
			tempClone = new Object();
			for(var i in oldObject)
			{
				tempClone[i] = ObjectHandler.getCloneOfObject(oldObject[i],level + 1);
			}
		}
		else
		{
			// Plain value
			//print ("Level=" + level + " Plain=" + oldObject);
			tempClone = oldObject;
		}

		return tempClone;
	}
};

// Exported functions
function objClone(what) 
{
	return ObjectHandler.getCloneOfObject(what);
}

// Compare two objects.
function objCompare(obj1, obj2, strict)
{
	function size(obj)
	{
		var size = 0;
		for (var keyName in obj)
		{
			if (keyName != null)
				size++;
		}
		return size;
	}
	
	if(obj1 === obj2)
	{
		return true;
	}
	else if(
		(strict && typeof obj1 != typeof obj2) || // Strict mode: require matching types
		(!strict && is_scalar(obj1) != is_scalar(obj2)) // Non-strict mode: require both values to be scalar or both non-scalar
	)
	{
		return false;
	}
	else
	{
		switch(typeof obj1)
		{
			case 'object' :
			case 'function' :
				if(size(obj1) != size(obj2))
				{
					return false;
				}
				
				for(var i in obj1)
				{
					if(!objCompare(obj1[i], obj2[i], strict))
					{
						return false;
					}
				}
				
				return true;
			
			case 'undefined':
				return false;
				
			default :
				if(strict)
				{
					return obj1 === obj2;
				}
				else
				{
					return obj1 == obj2;
				}
		}
	}
}

function is_scalar (mixed_var) {
    // Taken from http://phpjs.org/functions/is_scalar
    return (/boolean|number|string/).test(typeof mixed_var);
}

// End of module
Modules.complete('objects');
