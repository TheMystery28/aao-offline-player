/*
Ace Attorney Online - Trial data module (offline version)
Loads trial_data.json and trial_info.json from the case directory with synchronous XHR.
*/

// Module descriptor
Modules.load(new Object({
	name : 'trial',
	dependencies : ['trial_object_model', 'objects_diff'],
	init : function() {
		// Extend initial_trial_data with the model, then make it read-only.
		if(!initial_trial_data) return;

		extendObjectWithModel(initial_trial_data, trial_object_model);
		Object.freeze(initial_trial_data);

		if('trialdata_diff' in _GET)
		{
			// When a trial data diff is given, apply it to the trial data.
			trial_data = patch(initial_trial_data, JSON.parse(_GET['trialdata_diff']));
		}
		else
		{
			// Otherwise clone initial_trial_data so the original stays available as a reference.
			trial_data = objClone(initial_trial_data);
		}
	}
}));


// Module internals


// Exported variables

// Load trial_info.json and trial_data.json out of the case directory.
// The localhost server serves the case directory at /case/{trial_id}/.
var trial_information;
var initial_trial_data;

(function() {
	var trial_id = _GET['trial_id'];
	if(!trial_id) {
		// Without a trial_id in the URL, leave the variables undefined
		return;
	}

	var case_base = 'case/' + trial_id + '/';

	// Load JSON through synchronous XHR, matching the PHP version's synchronous behavior.
	function loadJSON(url) {
		var xhr = new XMLHttpRequest();
		xhr.open('GET', url, false); // Synchronous
		xhr.send();
		if(xhr.status === 200) {
			return JSON.parse(xhr.responseText);
		}
		return null;
	}

	var info = loadJSON(case_base + 'trial_info.json');
	if(!info) {
		// The part isn't available, so show a user-friendly error instead of a blank screen
		document.body.innerHTML = '<div style="padding:2em;text-align:center;color:#e0e0e0;font-family:sans-serif">' +
			'<h2>Part not available</h2>' +
			'<p>Case #' + trial_id + ' is not downloaded.</p>' +
			'<p>Return to the library to download all parts of this sequence.</p></div>';
		return;
	}
	trial_information = info;

	var data = loadJSON(case_base + 'trial_data.json');
	if(data) {
		initial_trial_data = data;
	}
})();

// Keep trial_data null at first so nothing modifies it before initialization finishes.
var trial_data = null;


// Exported functions


// End of module
Modules.complete('trial');
