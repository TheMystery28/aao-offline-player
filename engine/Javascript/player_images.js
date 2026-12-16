"use strict";
/*
Ace Attorney Online - Player image loading

*/

// Module descriptor
Modules.load(new Object({
	name : 'player_images',
	dependencies : ['trial', 'default_data', 'frame_data', 'events', 'page_loaded', 'loading_bar'],
	init : function()
	{
		if(trial_data)
		{
			// When there is data to preload...
			// Create the preload progress bar
			var loading_screen = document.getElementById('screen-loading');
			var images_loading_label = document.createElement('p');
			images_loading_label.setAttribute('data-locale-content', 'loading_images');
			loading_screen.appendChild(images_loading_label);
			images_loading = new LoadingBar();
			loading_screen.appendChild(images_loading.element);
			translateNode(images_loading_label);

			// Scan frames to find the default sprites and places that are actually used.
			// This avoids preloading hundreds of unused sprites that trigger 404s
			// (especially for imported aaoffline cases that contain only the assets they use).
			var usedDefaultSprites = {}; // Maps "profileId:spriteAbsId" to true
			var usedDefaultPlaces = {}; // Maps placeId to true
			var usedVoiceIds = {}; // Maps voiceAbsId to true
			var trialFrames = trial_data.frames || [];
			var trialProfiles = trial_data.profiles || [];
			var trialEvidence = trial_data.evidence || [];
			var trialPlaces = trial_data.places || [];
			var trialPopups = trial_data.popups || [];

			for(var i = 1; i < trialFrames.length; i++)
			{
				var frame = trialFrames[i];
				if(!frame) continue;

				// Characters using default sprites (negative sprite_id)
				var characters = frame.characters || [];
				for(var c = 0; c < characters.length; c++)
				{
					if(characters[c] && characters[c].profile_id && characters[c].sprite_id < 0)
					{
						usedDefaultSprites[characters[c].profile_id + ':' + (-characters[c].sprite_id)] = true;
					}
				}

				// Places using the default set (negative place ID)
				if(frame.place && frame.place < 0)
				{
					usedDefaultPlaces[frame.place] = true;
				}

				// Explicit voice override (anything other than VOICE_AUTO)
				if(frame.speaker_voice && frame.speaker_voice < 0 && frame.speaker_voice !== -4) // -4 means VOICE_AUTO
				{
					usedVoiceIds[-frame.speaker_voice] = true;
				}
			}

			// Also scan examination places, which can set default places
			if(trial_data.scenes)
			{
				for(var si = 1; si < trial_data.scenes.length; si++)
				{
					var scene = trial_data.scenes[si];
					if(!scene || !scene.examinations) continue;
					for(var ei = 0; ei < scene.examinations.length; ei++)
					{
						var exam = scene.examinations[ei];
						if(exam && exam.place && exam.place < 0)
						{
							usedDefaultPlaces[exam.place] = true;
						}
					}
				}
			}

			// Collect profile voices, which VOICE_AUTO frames use
			for(var i = 1; i < trialProfiles.length; i++)
			{
				var p = trialProfiles[i];
				if(p && p.voice && p.voice < 0 && p.voice !== -4)
				{
					usedVoiceIds[-p.voice] = true;
				}
			}

			// Preload every evidence icon
			for(var i = 1; i < trialEvidence.length; i++)
			{
				var evidence = trialEvidence[i];
				if(!evidence) continue;
				preloadImage(getEvidenceIconUrl(evidence), `Evidence icon #${evidence.id}`);
			}

			// Preload every profile image
			for(var i = 1; i < trialProfiles.length; i++)
			{
				var profile = trialProfiles[i];
				if(!profile) continue;
				preloadImage(getProfileIconUrl(profile), `Profile icon ID #${profile.id}`); // Profile icon image

				var customSprites = profile.custom_sprites || [];
				for(var j = 0; j < customSprites.length; j++) // Custom sprite files
				{
					var customSprite = customSprites[j];
					if(!customSprite) continue;
					let imgOriginInfo = `Character ID #${profile.id}, pose "${customSprite.name}"`;

					if(customSprite.talking)
					{
						preloadImage(customSprite.talking, `${imgOriginInfo} talking`);
					}
					if(customSprite.still)
					{
						preloadImage(customSprite.still, `${imgOriginInfo} still`);
					}
					if(customSprite.startup)
					{
						preloadImage(customSprite.startup, `${imgOriginInfo} startup`);
					}
				}

				// Only preload default sprites that frames actually use
				var defaultSpriteCount = default_profiles_nb[profile.base] || 0;
				for(var j = 1; j <= defaultSpriteCount; j++)
				{
					if(!usedDefaultSprites[profile.id + ':' + j]) continue;

					let imgOriginInfo = `Default sprite "${profile.base}", index #${j}`;

					preloadImage(getDefaultSpriteUrl(profile.base, j, 'talking'), `${imgOriginInfo} talking`);
					preloadImage(getDefaultSpriteUrl(profile.base, j, 'still'), `${imgOriginInfo} still`);
					if(default_profiles_startup[profile.base + '/' + j])
					{
						preloadImage(getDefaultSpriteUrl(profile.base, j, 'startup'), `${imgOriginInfo} startup`);
					}
				}
			}

			// Preload every place image
			for(var i = 1; i < trialPlaces.length; i++) // Custom places only
			{
				var place = trialPlaces[i];
				if(!place) continue;
				preloadPlaceImages(place, `Custom place ID #${place.id}`);
			}

			// Only preload default places that frames actually use
			for(var i in default_places)
			{
				var defaultPlace = default_places[i];
				if(defaultPlace && usedDefaultPlaces[defaultPlace.id])
				{
					preloadPlaceImages(defaultPlace, `Default place ID #${defaultPlace.id}`);
				}
			}

			// Preload every popup image
			for(var i = 1; i < trialPopups.length; i++) // Custom popups
			{
				var popup = trialPopups[i];
				if(!popup || !popup.path) continue;
				preloadImage(getPopupUrl(popup), `Popup image ID #${popup.id}`);
			}
		}
	}
}));

// Module internals
var images_loading;

function preloadImage(uri, imgOriginInfo)
{
	if (!uri) return;
	images_loading.addOne();

	var img = new Image();
	registerEventHandler(img, 'load', images_loading.loadedOne, false);
	registerEventHandler(img, 'error', images_loading.failedOne.bind(images_loading, `Image ${imgOriginInfo} ${uri}`), false);

	// Setting img.src makes the browser fetch and cache the image.
	// No DOM append is needed, avoiding 200+ unnecessary insertions.
	img.src = uri;
}

function preloadPlaceImages(place, imgOriginInfo)
{
	if (!place) return;

	if (place.background && place.background.image)
	{
		var background = getObjectDescriptor(place.background, 'bg_subdir');
		if (background.uri)
		{
			preloadImage(background.uri, `${imgOriginInfo}'s background`);
		}
	}

	var backgroundObjects = place.background_objects || [];
	for(var j = 0; j < backgroundObjects.length; j++) // Background object images
	{
		var backgroundObject = backgroundObjects[j];
		if (!backgroundObject || !backgroundObject.image) continue;
		var backgroundObjectDesc = getObjectDescriptor(backgroundObject);
		if (backgroundObjectDesc.uri)
		{
			preloadImage(backgroundObjectDesc.uri, `${imgOriginInfo}, Background object #${backgroundObject.id}`);
		}
	}

	var foregroundObjects = place.foreground_objects || [];
	for(var j = 0; j < foregroundObjects.length; j++) // Foreground object images
	{
		var foregroundObject = foregroundObjects[j];
		if (!foregroundObject || !foregroundObject.image) continue;
		var foregroundObjectDesc = getObjectDescriptor(foregroundObject);
		if (foregroundObjectDesc.uri)
		{
			preloadImage(foregroundObjectDesc.uri, `${imgOriginInfo}, Foreground object #${foregroundObject.id}`);
		}
	}
}

// Exported variables


// Exported functions


// End of module
Modules.complete('player_images');
