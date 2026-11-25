// Works out which browser a visitor uses and which Claudometer build and install steps fit it.
// Plain script: runs in the page, and tests load it with require().
(function (root) {
	'use strict';

	var BUILDS = {
		chromium: { file: 'claudometer-chromium.zip', label: 'Chrome, Edge, Brave and other Chromium browsers' },
		firefox: { file: 'claudometer-firefox.zip', label: 'Firefox' },
		safari: { file: 'claudometer-safari.zip', label: 'Safari (Mac)' }
	};

	// ua: navigator.userAgent. extra: { brave: bool, touchPoints: number }.
	function detect(ua, extra) {
		ua = ua || '';
		extra = extra || {};
		var ipadOS = /Macintosh/.test(ua) && (extra.touchPoints || 0) > 1;
		var mobile = /Android|iPhone|iPad|iPod/.test(ua) || ipadOS;

		if (/Firefox|FxiOS/.test(ua)) return { family: 'firefox', name: 'Firefox', mobile: mobile };
		if (/Edg(e|A|iOS)?\//.test(ua)) return { family: 'chromium', name: 'Edge', mobile: mobile };
		if (/OPR\/|Opera/.test(ua)) return { family: 'chromium', name: 'Opera', mobile: mobile };
		if (/Chrome|Chromium|CriOS/.test(ua)) {
			return { family: 'chromium', name: extra.brave ? 'Brave' : 'Chrome', mobile: mobile };
		}
		if (/Safari/.test(ua)) return { family: 'safari', name: 'Safari', mobile: mobile };
		return { family: 'unknown', name: '', mobile: mobile };
	}

	var ADDRESS = {
		Chrome: 'chrome://extensions',
		Edge: 'edge://extensions',
		Brave: 'brave://extensions',
		Opera: 'opera://extensions',
		Firefox: 'about:debugging#/runtime/this-firefox'
	};

	function steps(info) {
		if (info.family === 'firefox') {
			return [
				['Download the zip', 'Use the Download button above. You do not need to unzip it.'],
				['Open the debugging page', 'Go to the address below. Firefox does not let a page link to it, so copy and paste it.'],
				['Load it as a temporary add-on', 'Click <strong>Load Temporary Add-on</strong> and pick the zip. Firefox removes temporary add-ons when it closes, so repeat this after a restart until Claudometer is listed on addons.mozilla.org.']
			];
		}
		if (info.family === 'safari') {
			return [
				['Download and unzip', 'You need a Mac with Xcode. Safari cannot load a zip directly.'],
				['Wrap it in an app', 'In Terminal run <code>xcrun safari-web-extension-converter claudometer-safari --app-name Claudometer</code>, then press Run in Xcode.'],
				['Turn it on in Safari', 'Open Safari Settings, Extensions, and enable Claudometer. If it is missing, use Develop, Allow Unsigned Extensions.']
			];
		}
		var page = ADDRESS[info.name] || 'chrome://extensions';
		return [
			['Download and unzip', 'Use the Download button above, then unzip the file into a folder you will keep. The browser reads the extension from that folder.'],
			['Open the extensions page', 'Go to the address below and turn on <strong>Developer mode</strong>.'],
			['Load unpacked', 'Click <strong>Load unpacked</strong> and pick the unzipped folder, the one with <code>manifest.json</code>. Open claude.ai and the bar shows above the chat box.']
		].map(function (s, i) { return i === 1 ? [s[0], s[1].replace('the address below', 'the address below (<code>' + page + '</code>)')] : s; });
	}

	var api = { detect: detect, steps: steps, BUILDS: BUILDS, ADDRESS: ADDRESS };
	if (typeof module !== 'undefined' && module.exports) module.exports = api;
	else root.ClaudometerBrowser = api;
})(typeof self !== 'undefined' ? self : this);
