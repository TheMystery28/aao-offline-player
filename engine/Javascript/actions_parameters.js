"use strict";
/*
Ace Attorney Online - Action parameter handling

*/

// Module descriptor
Modules.load(new Object({
	name : 'actions_parameters',
	dependencies : ['expression_engine', 'objects'],
	init : function() {}
}));

// Module internals

function handleScalarValuesRecursively(action_parameters, callback)
{
	/*
	 * The callback takes two arguments: the parent object and the name of the property to handle.
	 * It may modify that property's value.
	 * 
	 * While the callback returns false or null, the recursive helper keeps walking the whole tree and returns false when it finishes.
	 * Once the callback returns true, the recursion stops and returns true.
	 */
	
	function recursiveHandle(params, i, callback)
	{
		if(is_scalar(params[i]) || params[i] == null)
		{
			if(callback(params, i))
			{
				// Propagate a true result from the callback.
				return true;
			}
			return false;
		}
		else
		{
			for(var j in params[i])
			{
				if(recursiveHandle(params[i], j, callback))
				{
					// Stop and return true when a child recursiveHandle call returns true.
					return true;
				}
			}
			return false;
		}
	}
	
	var obj_container = new Object({'params': objClone(action_parameters)});
	var return_status = recursiveHandle(obj_container, 'params', callback);
	
	return new Object({
		object: obj_container['params'],
		status: return_status
	});
}

function loadParameterScalar(value, env, literal_expressions)
{
	if(!value)
	{
		return 0;
	}
	
	value = value.toString();
	if(value.startsWith('val='))
	{
		// The val prefix marks a raw value
		return value.substr(4);
	}
	else if(value.startsWith('xpr='))
	{
		// The xpr prefix marks an expression to evaluate
		if(literal_expressions)
		{
			return value.substr(4);
		}
		else
		{
			return evaluate_expression(value.substr(4), env);
		}
	}
	else
	{
		// Correctly imported trials never reach this branch.
		debugger;
	}
}

// Exported functions

// Return the parameters object with all scalar values computed, evaluating expressions against the given environment
// When literal_expressions is false, expressions are evaluated and replaced by their values; otherwise they're copied literally
function computeParameters(action_parameters, env, literal_expressions)
{
	return handleScalarValuesRecursively(action_parameters, function(params, i)
	{
		params[i] = loadParameterScalar(params[i], env, literal_expressions);
	}).object;
}

// Return the parameters object with every scalar value prefixed by "val="
function prefixRawParameters(action_parameters)
{
	return handleScalarValuesRecursively(action_parameters, function(params, i)
	{
		params[i] = 'val=' + params[i];
	}).object;
}

// Return the parameters object with every scalar value prefixed by "xpr="
// When convert_scalars_from_raw is true, scalars are also wrapped as string constants in the expression.
function prefixXprParameters(action_parameters, convert_scalars_from_raw)
{
	return handleScalarValuesRecursively(action_parameters, function(params, i)
	{
		if(convert_scalars_from_raw)
		{
			// Convert the scalar to a string, escape single quotes, and wrap it as a string constant.
			params[i] = "xpr='" + (params[i] + '').replace(/'/g, "\\'") + "'";
		}
		else
		{
			// Return it unchanged as an expression.
			params[i] = 'xpr=' + params[i];
		}
	}).object;
}

function coerceParametersToRaw(action_parameters)
{
	return handleScalarValuesRecursively(action_parameters, function(params, i)
	{
		var param_string = params[i].toString();
		if(!param_string.startsWith('val='))
		{
			params[i] = 'val=';
		}
	}).object;
}

// Return true when every scalar value in the parameters object is raw, not an expression
function areOnlyRawParameters(action_parameters)
{
	return !handleScalarValuesRecursively(action_parameters, function(params, i)
	{
		var param_string = params[i].toString();
		if(!param_string.startsWith('val='))
		{
			return true;
		}
	}).status;
}

// Return true when the parameter's type depends on variables
function typeDependsOnVariables(param_def)
{
	if(param_def.type_param)
	{
		for(var type_param_name in param_def.type_param)
		{
			if(param_def.type_param[type_param_name].type == 'var')
			{
				return true;
			}
		}
	}
	return false;
}

// End of module
Modules.complete('actions_parameters');
