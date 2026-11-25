#!/usr/bin/env node
'use strict';
// Builds the extension for each browser family.
//   node scripts/build.js chromium|firefox|safari|all [--out dist]
// Writes dist/<target>/ (the unpacked extension) and dist/claudometer-<target>.zip.
// Only manifest.json differs between targets. The rest of the code is shared.

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.resolve(__dirname, '..');
const TARGETS = ['chromium', 'firefox', 'safari'];
const SHIPPED = ['manifest.json', 'icons', '_locales', 'src'];

const SAFARI_README = `Claudometer for Safari
======================

Safari cannot load a zip. It needs a small Mac app that wraps the extension.
You need a Mac with Xcode installed.

1. Unzip this file.
2. In Terminal, run (change the path to the unzipped folder):

   xcrun safari-web-extension-converter /path/to/claudometer-safari --app-name Claudometer

3. Xcode opens the new project. Press Run (Cmd+R).
4. In Safari: Settings > Extensions, then turn on Claudometer.
   Allow it on claude.ai when Safari asks.

If Claudometer is not listed, open Safari > Settings > Advanced, turn on
"Show features for web developers", then Develop > Allow Unsigned Extensions
(this resets every time Safari quits).

To keep it installed permanently you need an Apple Developer account to sign the app.
`;

// Returns a new manifest object for the target. Does not change the input.
function buildManifest(manifest, target) {
	if (!TARGETS.includes(target)) throw new Error(`Unknown target "${target}"`);
	const m = JSON.parse(JSON.stringify(manifest));
	if (target === 'chromium') {
		delete m.browser_specific_settings;
		return m;
	}
	// Firefox and Safari take a background script list, not a service worker.
	const sw = m.background && m.background.service_worker;
	if (sw) m.background = { scripts: [sw] };
	delete m.minimum_chrome_version;
	if (target === 'safari') delete m.browser_specific_settings;
	return m;
}

function copyDir(src, dest) {
	fs.mkdirSync(dest, { recursive: true });
	for (const e of fs.readdirSync(src, { withFileTypes: true })) {
		if (e.name === '.DS_Store') continue;
		const s = path.join(src, e.name);
		const d = path.join(dest, e.name);
		if (e.isDirectory()) copyDir(s, d);
		else fs.copyFileSync(s, d);
	}
}

function build(target, outDir) {
	const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
	const dir = path.join(outDir, target);
	fs.rmSync(dir, { recursive: true, force: true });
	fs.mkdirSync(dir, { recursive: true });
	for (const item of SHIPPED) {
		if (item === 'manifest.json') continue;
		copyDir(path.join(ROOT, item), path.join(dir, item));
	}
	fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify(buildManifest(manifest, target), null, '\t') + '\n');
	if (target === 'safari') fs.writeFileSync(path.join(dir, 'README-SAFARI.txt'), SAFARI_README);

	const zip = path.join(outDir, `claudometer-${target}.zip`);
	fs.rmSync(zip, { force: true });
	execFileSync('zip', ['-qr', path.resolve(zip), '.', '-x', '*.DS_Store'], { cwd: dir });
	return zip;
}

if (require.main === module) {
	const args = process.argv.slice(2);
	const oi = args.indexOf('--out');
	const outDir = path.resolve(oi >= 0 ? args[oi + 1] : 'dist');
	const which = args.find((a, i) => !a.startsWith('--') && i !== oi + 1) || 'all';
	const list = which === 'all' ? TARGETS : [which];
	for (const t of list) console.log(build(t, outDir));
}

module.exports = { buildManifest, build, TARGETS };
