"use strict";
/*
Ace Attorney Online - Object diff and patch algorithms.

A 3-way merge algorithm should be added here at some point, cf.
Algorithm reused and rewritten from https://github.com/dominictarr/adiff && https://github.com/dominictarr/xdiff.
See the diff3 algorithm at http://www.cis.upenn.edu/~bcpierce/papers/diff3-short.pdf
*/

// Module descriptor
Modules.load(new Object({
	name : 'objects_diff',
	dependencies : ['objects'],
	init : function() {}
}));

// Module internals

/*
 * DIFF GENERATION.
 * Helpers that generate a diff from an original element to a modified one.
 */

// Build a diff from an original object to a target object.
function getObjectDiff(originalObject, targetObject)
{
	var diff = {};
	
	// Visit every property of the target object.
	for(var propertyName in targetObject)
	{
		var targetProperty = targetObject[propertyName];
		
		if(propertyName in originalObject)
		{
			// When the property exists in the source object...
			var originalProperty = originalObject[propertyName];
			
			var propDiff = getDiff(originalProperty, targetProperty);
			if(propDiff != null)
			{
				// ...store its diff when it isn't null.
				diff[propertyName] = propDiff;
			}
		}
		else
		{
			// Record the value of an added property in the diff.
			diff[propertyName] = targetProperty;
		}
	}
	
	if(Object.keys(diff).length > 0)
	{
		// Return the diff when it contains changed properties.
		return diff;
	}
	else
	{
		// Return null for an empty diff.
		return null;
	}
}

// Build a diff from an original array to a target array.
function getArrayDiff(originalArray, targetArray, id_attribute)
{
	// Return 0 for false, 1 for "same", and 2 for "verified as completely equal".
	function isSameElement(a, b, id_attribute)
	{
		if(a === null)
		{
			return b === null ? 2 : 0;
		}
		else if(is_scalar(a))
		{
			return is_scalar(b) && a === b ? 2 : 0;
		}
		else if(id_attribute && (id_attribute in a))
		{
			return ((id_attribute in b) && (a[id_attribute] === b[id_attribute])) ? 1 : 0;
		}
		else
		{
			return objCompare(a, b) ? 2 : 0;
		}
	}
	
	function getOriginalElementForMapping(targetIndex)
	{
		// Scan every unmapped element of the original array.
		for(var i in unmappedOriginalIndexes)
		{
			var areSame = isSameElement(originalArray[i], targetArray[targetIndex], id_attribute);
			var areEqual = (areSame === 2);
			
			if(areSame)
			{
				// Map this new element onto the original when the two objects match.
				// TODO : improve the algorithm for cases where several objects match, to minimise the number of shift blocks.
				return {
					original_index: i,
					areEqual: areEqual
				};
			}
		}
		
		return null;
	}
	
	function hasEdits(diff)
	{
		// Check for a length change
		if(diff.length != originalArray.length)
		{
			return true;
		}
		
		// Check for edits to original rows
		if(Object.keys(diff.originalRowEdits).length > 0)
		{
			return true;
		}
		
		// Check for block-level edits
		for(var i = 0; i < diff.blockEdits.length; i++)
		{
			var blockEdit = diff.blockEdits[i];
			if(('shift' in blockEdit && blockEdit.shift != 0) || 'inserts' in blockEdit)
			{
				// An insert block or a block with a non-0 shift counts as a block edit.
				return true;
			}
		}
		return false;
	}
	
	var diff = {
		originalRowEdits:{},
		blockEdits:[],
		length: targetArray.length
	};
	
	// Create an object keyed by every original array index, representing the "still unmapped original indexes".
	var unmappedOriginalIndexes = {};
	for(var i = 0; i < originalArray.length; i++)
	{
		unmappedOriginalIndexes[i] = 1;
	}
	
	// Visit each element of the target array to determine how to rebuild it from the original array.
	for(var i = 0; i < targetArray.length; i++)
	{
		var originalElt = getOriginalElementForMapping(i);
		
		if(originalElt)
		{
			// Perform the mapping when an original element can be matched.
			var j = originalElt.original_index;
			var areEqual = originalElt.areEqual;
			
			// Update the block edits when needed.
			var shift = i - j;
			if(diff.blockEdits.length == 0 ||
				diff.blockEdits[diff.blockEdits.length - 1].shift != shift)
			{
				// Start a new block edit when the last block's shift differs from the expected one.
				diff.blockEdits.push({
					start_index: i,
					end_index: i,
					shift: shift
				});
			}
			else
			{
				// Extend the last block when its shift matches.
				var lastBlock = diff.blockEdits[diff.blockEdits.length - 1];
				lastBlock.end_index = i;
			}
			
			if(!areEqual)
			{
				var rowDiff = getDiff(originalArray[j], targetArray[i]);
				
				if(rowDiff != null)
				{
					diff.originalRowEdits[j] = rowDiff;
				}
			}
			
			// Drop the mapped index from the unmapped list.
			delete unmappedOriginalIndexes[j];
		}
		else
		{
			// An element with no matching original is an inserted row.
			
			if(diff.blockEdits.length == 0 ||
				!('inserts' in diff.blockEdits[diff.blockEdits.length - 1]))
			{
				// Start a new insert block when the last block isn't an insert.
				diff.blockEdits.push({
					start_index: i,
					end_index: i,
					inserts: [ targetArray[i] ]
				});
			}
			else
			{
				// Append the new row to the last insert block.
				var lastBlock = diff.blockEdits[diff.blockEdits.length - 1];
				lastBlock.end_index = i;
				lastBlock.inserts.push(targetArray[i]);
			}
		}
	}
	
	if(hasEdits(diff))
	{
		return diff;
	}
	else
	{
		return null;
	}
}

/*
 * DIFF PATCHING.
 * Helpers that apply a diff to an original element and return the target element.
 * The original object stays untouched.
 */

function patchObject(originalObject, diff)
{
	if(diff === null)
	{
		// A null diff means the target matches the original, so clone it.
		return objClone(originalObject);
	}
	
	var result = {};
	
	// Apply each property from the diff to the result.
	for(var propertyName in diff)
	{
		if(propertyName in originalObject)
		{
			// Patch an existing property by treating its value as a nested diff.
			result[propertyName] = patch(originalObject[propertyName], diff[propertyName]);
		}
		else
		{
			// Copy a new property straight into the result.
			result[propertyName] = diff[propertyName];
		}
	}
	
	// Deep-clone every original property that the diff doesn't mention.
	for(var propertyName in originalObject)
	{
		if(!(propertyName in result))
		{
			result[propertyName] = objClone(originalObject[propertyName]);
		}
	}
	
	return result;
}

function fixLegacyArrayDiff(originalArray, diff)
{
	// Legacy diffs may use -1 to mean the length matches the original array.
	if(diff.length === -1)
	{
		diff.length = originalArray.length;
	}
	
	// Legacy diffs may have unsorted block edits, so sort them here.
	diff.blockEdits.sort(function(a, b){
		return a.start_index - b.start_index;
	});
	
	// Legacy diffs may have indexes missing from blockEdits.
	// Treat those indexes as part of a blockEdit with shift 0.
	var last_mapped_index = -1;
	var newBlockEdits = [];
	for(var i = 0; i < diff.blockEdits.length; i++)
	{
		var blockEdit = diff.blockEdits[i];
		if(blockEdit.startIndex > last_mapped_index + 1)
		{
			// Fill unmapped space before this blockEdit with a new one.
			newBlockEdits.push({
				start_index: last_mapped_index + 1,
				end_index: blockEdit.startIndex -1,
				shift: 0
			});
		}
		
		// Track the last mapped index.
		last_mapped_index = blockEdit.end_index;
	}
	
	// Fill unmapped space after the last blockEdit with a new one.
	if(last_mapped_index < diff.length - 1)
	{
		newBlockEdits.push({
			start_index: last_mapped_index + 1,
			end_index: diff.length -1,
			shift: 0
		});
	}
	
	if(newBlockEdits.length > 0)
	{
		// Add the new blockEdits and re-sort when necessary.
		Array.prototype.push.apply(diff.blockEdits, newBlockEdits);
		diff.blockEdits.sort(function(a, b){
			return a.start_index - b.start_index;
		});
	}
}

function patchArray(originalArray, diff)
{
	if(diff === null)
	{
		// A null diff means the array is unchanged, so clone the original.
		return objClone(originalArray);
	}
	
	var result = [];
	
	fixLegacyArrayDiff(originalArray, diff);
	
	var currentBlockEditIndex = 0;
	
	// The diff gives the target length; fill each index in turn.
	for(var i = 0; i < diff.length; i++)
	{
		if(diff.blockEdits[currentBlockEditIndex].end_index < i)
		{
			currentBlockEditIndex += 1;
		}
		
		var currentBlockEdit = diff.blockEdits[currentBlockEditIndex];
		
		if('shift' in currentBlockEdit)
		{
			// For a shift block, locate the source element and patch it.
			var originalIndex = i - currentBlockEdit.shift;
			
			if(originalIndex in diff.originalRowEdits)
			{
				// Patch the row when it has an edit.
				result.push(patch(originalArray[originalIndex], diff.originalRowEdits[originalIndex]));
			}
			else
			{
				// Otherwise clone the original row.
				result.push(objClone(originalArray[originalIndex]));
			}
		}
		else
		{
			// For an inserts block, take the row from the block's inserts list and clone it.
			result.push(objClone(currentBlockEdit.inserts[i - currentBlockEdit.start_index]));
		}
	}
	
	return result;
}

// Exported variables

// Exported functions

/* Generate a diff from an original element to a target element.
 */
function getDiff(originalElement, targetElement)
{
	if(Array.isArray(originalElement))
	{
		// Arrays use the array diff.
		return getArrayDiff(originalElement, targetElement, 'id');
	}
	else if(originalElement != null && !is_scalar(originalElement))
	{
		// Non-null objects that aren't arrays use the object diff.
		return getObjectDiff(originalElement, targetElement);
	}
	else
	{
		// Scalars produce the new value when changed and null when unchanged.
		return originalElement == targetElement ? null : targetElement;
	}
}

/* Apply a diff to an original element and return the transformed element.
 */
function patch(originalElement, diff)
{
	if(Array.isArray(originalElement))
	{
		// Arrays use the array patch.
		return patchArray(originalElement, diff);
	}
	else if(originalElement != null && !is_scalar(originalElement))
	{
		// Non-null objects that aren't arrays use the object patch.
		return patchObject(originalElement, diff);
	}
	else
	{
		// Scalars keep the original element for a null diff and take the new value otherwise.
		return diff == null ? originalElement : diff;
	}
}

// End of module
Modules.complete('objects_diff');
