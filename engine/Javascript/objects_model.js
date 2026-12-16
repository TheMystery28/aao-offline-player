"use strict";
/*
Ace Attorney Online - Object model helpers.
An object model describes a structure and supplies default values for scalar fields.
It also provides helpers for managing arrays of objects with unique IDs.

Each property of an object model follows these rules:
- A scalar model property requires a scalar value of the same type on the real object; the model value is the default.
- An object model property requires an object or null on the real object, with null as the default. A non-null object uses the model's property value as its model.
- An array model property requires an array on the real object, with an empty array as the default. Every element of that array uses the model property's first and only element as its model.

In an object model, a property named "id" with a null value gets a unique numeric identifier when elements are generated in an array.
*/

// Module descriptor
Modules.load(new Object({
	name : 'objects_model',
	dependencies : ['objects'],
	init : function() {}
}));

// Module internals

// Find the first index, normally 0 but 1 when a dummy 0 element sits at the start.
function getArrayFirstIndex(array)
{
	return (array[0] === 0) ? 1 : 0;
}

// Build a map from id to index for an array whose objects carry ids.
// Kept on array.__id_index so lookups stay O(1).
function buildIdIndex(array)
{
	var map = {};
	var first = getArrayFirstIndex(array);
	for(var i = first; i < array.length; i++)
	{
		if(array[i] && array[i].id !== undefined)
		{
			map[array[i].id] = i;
		}
	}
	array.__id_index = map;
	return map;
}

// Discard the id index after array mutations (insert, delete, move).
// The next getIndexById call rebuilds it lazily.
function invalidateIdIndex(array)
{
	if(array)
	{
		delete array.__id_index;
	}
}

function getDefaultValueFromModel(modelProperty)
{
	if(modelProperty == null || is_scalar(modelProperty))
	{
		// A scalar or null row model property is used as the default value.
		return modelProperty;
	}
	else if(Array.isArray(modelProperty))
	{
		// An array row model property becomes an empty array in the new object.
		return [];
	}
	else
	{
		// An object row model property defaults to null.
		return null;
	}
}

// Exported variables

// Exported functions

// Return an unused unique ID for an array of objects.
function getNewId(array)
{
	var first_index = getArrayFirstIndex(array);
	
	var max_id = 0;
	for(var i = !isNaN(first_index) ? first_index : 1; i < array.length; i++)
	{
		max_id = Math.max(max_id, array[i].id);
	}
	
	return max_id + 1;
}

// Return the index of the array element with the given ID.
// Uses a lazily built map for O(1) lookups instead of O(n) scanning.
// Returns -1 when no object matches.
function getIndexById(array, id)
{
	if(isNaN(id) || !array)
	{
		return -1;
	}

	// Reuse the id-to-index map or build it.
	var index = array.__id_index;
	if(!index)
	{
		index = buildIdIndex(array);
	}

	var result = index[id];
	return result !== undefined ? result : -1;
}

// Return the array element with the given ID.
function getById(array, id)
{
	if(isNaN(id) || !array)
	{
		return null;
	}
	
	return array[getIndexById(array, id)];
}

// Create a new object from a model.
function getObjectFromModel(objectModel)
{
	var newElement = {};
	
	// Visit every model property.
	for(var propertyName in objectModel)
	{
		var modelProperty = objectModel[propertyName];
		newElement[propertyName] = getDefaultValueFromModel(modelProperty);
	}
	
	return newElement;
}

/* Extend a source object according to its object model.
 * Every property defined in the object model ends up present on the source object, using the model's default value when a property was undefined.
 */
function extendObjectWithModel(sourceObject, objectModel)
{
	// Visit every model property.
	for(var propertyName in objectModel)
	{
		var modelProperty = objectModel[propertyName];
		
		if(propertyName in sourceObject)
		{
			// When the property already exists, extend its value recursively.
			var objectProperty = sourceObject[propertyName];
			
			if(Array.isArray(objectProperty))
			{
				// For an array property, recurse into each element with the corresponding row model.
				for(var i = getArrayFirstIndex(objectProperty); i < objectProperty.length; i++)
				{
					// The first entry of a model array is always its row model.
					extendObjectWithModel(objectProperty[i], modelProperty[0]);
				}
			}
			else if(objectProperty != null && !is_scalar(objectProperty))
			{
				// For a non-null, non-array object, extend it recursively.
				extendObjectWithModel(objectProperty, modelProperty);
			}
		}
		else
		{
			// Define a missing property from the model's default value.
			sourceObject[propertyName] = getDefaultValueFromModel(modelProperty);
		}
	}
}

/* Reduce a source object to only the properties that differ from its object model.
 * The full object can then be restored with the extendObjectWithModel function.
 */
function reduceObjectFromModel(sourceObject, objectModel)
{
	// Visit every model property.
	for(var propertyName in objectModel)
	{
		var modelProperty = objectModel[propertyName];
		
		if(propertyName in sourceObject)
		{
			// When the property exists in the source object...
			var objectProperty = sourceObject[propertyName];
			
			if(Array.isArray(objectProperty))
			{
				// For an array property, reduce each element with the corresponding row model.
				for(var i = getArrayFirstIndex(objectProperty); i < objectProperty.length; i++)
				{
					// A model array's row model is always its first entry.
					reduceObjectFromModel(objectProperty[i], modelProperty[0]);
				}
			}
			else if(objectProperty != null && !is_scalar(objectProperty))
			{
				// For a non-null, non-array object, reduce it recursively.
				reduceObjectFromModel(objectProperty, modelProperty);
			}
			else
			{
				// Compare a scalar property with the model.
				if(objectProperty === modelProperty)
				{
					// Remove the property when it matches the model.
					delete sourceObject[propertyName];
				}
			}
		}
	}
}

// Insert a new row into an array using a row model.
// The row can be generated from the model or cloned from an existing original.
function insertNewRowFromModel(index, array, rowModel, original)
{
	var newElement;
	if(original)
	{
		// Clone the provided original row.
		newElement = objClone(original);
	}
	else
	{
		// Otherwise generate a row from the object model.
		newElement = getObjectFromModel(rowModel);
	}
	
	// Assign a new unique id when the model's id field is set to auto-generate.
	if(('id' in rowModel) && rowModel.id === null)
	{
		newElement.id = getNewId(array);
	}
	
	// Insert the new child.
	if(!index && index !== 0)
	{
		// Without an index, append the row.
		array.push(newElement);
	}
	else
	{
		// Otherwise insert at the given position.
		array.splice(index, 0, newElement);
	}

	// Discard the id index because array positions changed.
	invalidateIdIndex(array);

	return newElement;
}

/* Fetch part of an object and its model by following a path.
 * A path is an array of path elements followed in order from the root object to reach the target object.
 * Each path element can be:
 * - A string: the name of the target property on the object reached by the previous elements.
 * - An integer: the index of the target element in the array reached by the previous elements.
 * - An object: a more complex matching rule.
 * Currently only the ID matching rule is supported: when the object has an 'id' property, the array reached by the previous elements is searched for the element with that ID.
 */
function getSubObjectAndModel(path, rootObject, rootModel) {
	var current_object = rootObject;
	var current_model = rootModel;
	
	var path_element;
	while(path_element = path.shift()) {
		switch(typeof path_element)
		{
			case 'string':
				// A string index walks an object, so fetch the named property.
				current_object = current_object[path_element];
				current_model = current_model[path_element];
				break;
			case 'number':
				// A numeric index walks an array, so fetch the element at that position.
				current_object = current_object[path_element];
				current_model = current_model[0]; // An array's row model is always its first and only entry.
				break;
			case 'object':
				// Handle a matching rule.
				if('id' in path_element)
				{
					// The ID rule walks an array, so fetch the element with that ID.
					current_object = getById(current_object, path_element.id);
					current_model = current_model[0]; // A model array's row model is always its first and only entry.
				}
				break;
		}
	}
	
	return {
		object: current_object,
		model: current_model
	};
}

// Insert a new row into the array at a given path.
// The row comes from the model or from an original to copy.
function createNewRowAt(arrayPath, index, rootObject, rootModel, original)
{
	var array_data = getSubObjectAndModel(arrayPath, rootObject, rootModel);
	
	// The first row of the array object model is the row model.
	return insertNewRowFromModel(index, array_data.object, array_data.model[0], original);
}

// End of module
Modules.complete('objects_model');
