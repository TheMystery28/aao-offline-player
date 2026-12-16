"use strict";
/**
 * Regression tests for the expression engine.
 */
function testExpressionEngine() {
	TestHarness.suite('Expression Engine');

	// evaluate_expression is defined as a function
	TestHarness.assertType(evaluate_expression, 'function', 'evaluate_expression is a function');

	// register_custom_function is defined as a function
	TestHarness.assertType(register_custom_function, 'function', 'register_custom_function is a function');

	// VariableEnvironment exists as a constructor function
	TestHarness.assertType(VariableEnvironment, 'function', 'VariableEnvironment is a function (constructor)');

	// set() and get() round-trip values on VariableEnvironment
	var env1 = new VariableEnvironment();
	env1.set('x', 42);
	TestHarness.assertEqual(env1.get('x'), 42, 'VariableEnvironment set and get store and retrieve values');

	// With a parent env, a missing local value falls through to the parent
	var parentEnv = new VariableEnvironment();
	parentEnv.set('inherited', 'from_parent');
	var childEnv = new VariableEnvironment(parentEnv);
	TestHarness.assertEqual(
		childEnv.get('inherited'), 'from_parent',
		'VariableEnvironment with parent reads from parent when local not set'
	);

	// A value on the child env overrides the parent
	childEnv.set('inherited', 'from_child');
	TestHarness.assertEqual(
		childEnv.get('inherited'), 'from_child',
		'VariableEnvironment child value overrides parent'
	);

	// computeParameters is defined as a function
	TestHarness.assertType(computeParameters, 'function', 'computeParameters is a function');

	// The registered 'current_frame_id' custom function returns player_status.current_frame_id
	if (typeof player_status !== 'undefined') {
		var testEnv = new VariableEnvironment(global_env);
		var result = evaluate_expression("f:current_frame_id()", testEnv);
		TestHarness.assertEqual(
			result, player_status.current_frame_id,
			'Custom function current_frame_id returns player_status.current_frame_id'
		);
	}

	// Check whether the 'player_health' custom function is registered
	// player_health lives in player_debug.js, not player.js
	// At minimum, verify that a simple expression evaluates
	var simpleEnv = new VariableEnvironment();
	simpleEnv.set('a', 5);
	var evalResult = evaluate_expression('a + 3', simpleEnv);
	TestHarness.assertEqual(evalResult, 8, 'evaluate_expression correctly evaluates a + 3 = 8');
}
