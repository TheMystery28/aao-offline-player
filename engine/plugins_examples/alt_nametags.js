/**
 * Alt Nametags Plugin
 * Injects CSS to change the nametag font.
 * Lets you configure the font and size through params.
 */
EnginePlugins.register({
	name: 'alt_nametags',
	version: '1.1',
	params: {
		font: { type: 'text', default: 'Courier New, monospace', label: 'Font Family' },
		size: { type: 'number', default: 11, label: 'Font Size (px)', min: 6, max: 30 }
	},
	init: function(config, events, api) {
		var params = config.getPluginParams('alt_nametags');
		api.dom.injectCSS(
			'div.textbox .name { font-family: ' + params.font + ' !important; font-size: ' + params.size + 'px !important; }'
		);
	}
});
