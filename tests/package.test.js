'use strict';

// Static checks on what ships: manifest, files it points to, translations, HTML ids, remote hosts.
// They catch the breakages a browser only shows after loading the extension.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const manifest = JSON.parse(read('manifest.json'));

function walk(dir, out = []) {
	for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
		const rel = path.posix.join(dir, entry.name);
		if (entry.isDirectory()) walk(rel, out);
		else out.push(rel);
	}
	return out;
}

const SHIPPED_SOURCE = walk('src').filter((f) => /\.(js|html|css)$/.test(f) && !f.startsWith('src/vendor/'));

test('P01 manifest: MV3, localized name, default locale, version in step with the changelog', () => {
	assert.equal(manifest.manifest_version, 3);
	assert.equal(manifest.name, '__MSG_extName__');
	assert.equal(manifest.description, '__MSG_extDescription__');
	assert.equal(manifest.default_locale, 'en');
	assert.match(manifest.version, /^\d+\.\d+\.\d+$/);
	const changelog = read('CHANGELOG.md');
	assert.match(changelog, new RegExp(`^## \\[${manifest.version.replace(/\./g, '\\.')}\\]`, 'm'));
});

test('P02 every file the manifest names exists', () => {
	const files = new Set();
	files.add(manifest.background.service_worker);
	files.add(manifest.action.default_popup);
	files.add(manifest.options_ui.page);
	for (const icon of Object.values(manifest.icons || {})) files.add(icon);
	for (const icon of Object.values(manifest.action.default_icon || {})) files.add(icon);
	for (const cs of manifest.content_scripts) {
		for (const f of [...(cs.js || []), ...(cs.css || [])]) files.add(f);
	}
	for (const war of manifest.web_accessible_resources || []) for (const f of war.resources) files.add(f);
	for (const f of files) assert.ok(exists(f), `missing: ${f}`);
});

test('P03 content scripts load in dependency order', () => {
	const main = manifest.content_scripts.find((cs) => cs.js.includes('src/content/main.js'));
	const order = main.js;
	const before = (a, b) => assert.ok(order.indexOf(a) !== -1 && order.indexOf(a) < order.indexOf(b), `${a} before ${b}`);
	before('src/content/constants.js', 'src/content/ui.js');
	before('src/content/tokens.js', 'src/content/main.js');
	before('src/content/strip.js', 'src/content/ui.js');
	before('src/content/ui.js', 'src/content/main.js');
	assert.deepEqual(main.matches, ['https://claude.ai/*']);
});

test('P04 permissions stay small and the only hosts are claude.ai API paths', () => {
	assert.deepEqual([...manifest.permissions].sort(), ['alarms', 'storage']);
	assert.deepEqual(manifest.optional_permissions, ['notifications']);
	for (const host of manifest.host_permissions) assert.match(host, /^https:\/\/claude\.ai\/(api|v1)\//, host);
	assert.equal(manifest.permissions.includes('scripting'), false);
	assert.equal(manifest.permissions.includes('tabs'), false);
	assert.ok(!('<all_urls>' in Object.fromEntries(manifest.host_permissions.map((h) => [h, 1]))));
});

test('P05 the extension talks to claude.ai only', () => {
	const allowedHosts = new Set(['claude.ai', 'github.com', 'spatelpatidar.github.io']);
	for (const file of SHIPPED_SOURCE) {
		const text = read(file);
		for (const m of text.matchAll(/https?:\/\/([a-z0-9.-]+)/gi)) {
			const host = m[1].toLowerCase();
			if (host === 'www.w3.org') continue; // SVG namespace
			assert.ok(allowedHosts.has(host), `${file}: ${m[0]}`);
		}
		assert.equal(/claude-monitor\.com/.test(text), false, `${file} links to claude-monitor.com`);
	}
});

test('P06 the HTML pages have no inline scripts or inline handlers (MV3 CSP)', () => {
	for (const file of SHIPPED_SOURCE.filter((f) => f.endsWith('.html'))) {
		const html = read(file);
		assert.equal(/<script(?![^>]*\bsrc=)[^>]*>/i.test(html), false, `${file}: inline script`);
		assert.equal(/\son[a-z]+\s*=/i.test(html), false, `${file}: inline handler`);
		for (const m of html.matchAll(/<(?:script|link|img)[^>]*(?:src|href)="([^"]+)"/gi)) {
			if (/^(https?:|data:|#)/.test(m[1])) {
				assert.ok(m[1].startsWith('data:') || m[1].startsWith('#'), `${file}: remote resource ${m[1]}`);
				continue;
			}
			assert.ok(exists(path.posix.join(path.posix.dirname(file), m[1])), `${file}: missing ${m[1]}`);
		}
	}
});

test('P07 every element id the popup and options scripts look up exists in their HTML', () => {
	for (const dir of ['src/popup', 'src/options']) {
		const js = read(`${dir}/${path.basename(dir)}.js`);
		const html = read(`${dir}/${path.basename(dir)}.html`);
		const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]));
		const used = new Set([
			...[...js.matchAll(/getElementById\(\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
			...[...js.matchAll(/querySelector\(\s*['"]#([A-Za-z0-9_-]+)['"]/g)].map((m) => m[1])
		]);
		const missing = [...used].filter((id) => !ids.has(id));
		assert.deepEqual(missing, [], `${dir}: ids missing in the HTML`);
	}
});

// ── Translations ───────────────────────────────────────────────────────────

const LOCALES = fs.readdirSync(path.join(ROOT, '_locales'));
const en = JSON.parse(read('_locales/en/messages.json'));
const placeholders = (m) => (m.message.match(/\$[A-Z0-9_]+\$|\$\d/g) || []).sort().join(',');

test('P08 all locale files parse, add no keys beyond English and keep placeholders', () => {
	assert.ok(LOCALES.includes('en'));
	assert.ok(LOCALES.length >= 20, `locales: ${LOCALES.length}`);
	for (const lang of LOCALES) {
		const messages = JSON.parse(read(`_locales/${lang}/messages.json`));
		for (const [key, entry] of Object.entries(messages)) {
			assert.equal(typeof entry.message, 'string', `${lang}.${key}`);
			assert.ok(key in en, `${lang} has ${key}, English does not`);
			assert.equal(placeholders(entry), placeholders(en[key]), `${lang}.${key} placeholders`);
			assert.equal(/Claude Monitor|claude-monitor/i.test(entry.message), false, `${lang}.${key} names Claude Monitor`);
		}
		assert.ok(messages.extName?.message === 'Claudometer', `${lang}.extName`);
		assert.ok(messages.extDescription?.message.length > 10, `${lang}.extDescription`);
	}
});

test('P09 every translation key the code uses exists in English', () => {
	const used = new Map();
	const add = (key, file) => used.set(key, [...(used.get(key) || []), file]);
	for (const file of SHIPPED_SOURCE.filter((f) => /^src\/(popup|options|background|content)\//.test(f))) {
		const text = read(file);
		for (const m of text.matchAll(/\bmsg\(\s*['"]([A-Za-z0-9_]+)['"]/g)) add(m[1], file);
		for (const m of text.matchAll(/getMessage\(\s*['"]([A-Za-z0-9_]+)['"]/g)) add(m[1], file);
		for (const m of text.matchAll(/data-i18n[a-z-]*=["']([A-Za-z0-9_]+)["']/g)) add(m[1], file);
	}
	assert.ok(used.size > 40, `keys found: ${used.size}`);
	const missing = [...used].filter(([key]) => !(key in en)).map(([key, files]) => `${key} (${files[0]})`);
	assert.deepEqual(missing, []);
});

test('P10 the manifest, the popup and the strip all use English strings that exist', () => {
	for (const key of ['extName', 'extDescription', 'sparkSession', 'sparkWeekly', 'barAria', 'barNotLoaded', 'barFreeWaiting']) {
		assert.ok(en[key]?.message, key);
	}
});

test('P11 release hygiene: no leftovers of the removed Claude Monitor features', () => {
	const banned = /pageBarRequested|barHealth|reviewMoment|whatsNew|WHATS_NEW|uninstall.?url|setUninstallURL|chrome\.scripting|windowsPromo|waitlist/i;
	for (const file of SHIPPED_SOURCE) assert.equal(banned.test(read(file)), false, file);
});

test('P12 the third-party notice credits Claude Monitor and files carry the MIT header', () => {
	assert.match(read('THIRD_PARTY_NOTICES.md'), /Claude Monitor \(MIT\)/);
	for (const file of ['src/background/background.js', 'src/popup/popup.js', 'src/options/options.js', 'src/content/strip.js']) {
		assert.match(read(file), /MIT License, Copyright \(c\) Digital Advanced Solutions/, file);
	}
});

// ── Meter layout, icons, download page ────────────────────────────────────

test('P90 Meter is the default layout and theme, and the popup knows it', () => {
	const js = read('src/popup/popup.js');
	const html = read('src/popup/popup.html');
	assert.match(js, /const LAYOUTS = \['meter',/);
	assert.match(js, /const THEMES = \['meter',/);
	assert.match(js, /DEFAULT_LAYOUT = 'meter'/);
	assert.match(js, /DEFAULT_THEME = 'meter'/);
	assert.match(html, /data-layout="meter"/);
	assert.match(html, /data-theme="meter"/);
	assert.match(html, /id="footerSettings"/);
});

test('P91 every Meter locale key exists in English', () => {
	const en = JSON.parse(read('_locales/en/messages.json'));
	for (const k of ['statusSafe', 'statusWarning', 'statusCritical', 'atRiskTitle', 'footerSettings', 'layoutMeter', 'layoutMeterDesc']) {
		assert.ok(en[k] && en[k].message, `missing en key ${k}`);
	}
});

test('P92 the Meter CSS covers both colour schemes and all three status colours', () => {
	const css = read('src/popup/popup.css');
	assert.match(css, /:root\[data-theme="meter"\]/);
	assert.match(css, /prefers-color-scheme: dark/);
	for (const s of ['safe', 'warning', 'critical']) assert.match(css, new RegExp(`status-badge\\[data-status="${s}"\\]`));
});

test('P93 the icons are the supplied tile at every size the manifest names', () => {
	assert.ok(exists('icons/icon.svg'));
	for (const size of [16, 32, 48, 96, 128, 256]) {
		const buf = fs.readFileSync(path.join(ROOT, `icons/icon${size}.png`));
		assert.equal(buf.readUInt32BE(16), size, `icon${size}.png width`);
		assert.equal(buf.readUInt32BE(20), size, `icon${size}.png height`);
	}
});

test('P94 the download page exists, links the zip and has no remote scripts', () => {
	const page = read('docs/index.html');
	assert.match(page, /href="claudometer-chromium\.zip"/);
	for (const m of page.matchAll(/<script[^>]+src="([^"]+)"/g)) {
		assert.doesNotMatch(m[1], /^(https?:)?\/\//, `remote script ${m[1]}`);
		assert.ok(exists(`docs/${m[1]}`), `missing docs/${m[1]}`);
	}
	for (const m of page.matchAll(/(?:src|href)="(img\/[^"]+)"/g)) assert.ok(exists(`docs/${m[1]}`), `missing docs/${m[1]}`);
	assert.ok(exists('.github/workflows/pages.yml'));
});

test('P95 no help link still points at the old repository', () => {
	for (const f of [...SHIPPED_SOURCE, 'README.md', 'docs/index.html']) {
		assert.doesNotMatch(read(f), /gust001/, f);
	}
});

test('P96 the popup footer links to the website, GitHub and the issue page', () => {
	const html = read('src/popup/popup.html');
	const footer = html.slice(html.indexOf('id="siteFooter"'));
	for (const url of ['https://spatelpatidar.github.io/claudometer/', 'https://github.com/spatelpatidar/claudometer"', 'https://github.com/spatelpatidar/claudometer/issues']) {
		assert.ok(footer.includes(url), `footer lacks ${url}`);
	}
	const en = JSON.parse(read('_locales/en/messages.json'));
	for (const k of ['footerWebsite', 'footerGithub', 'footerIssues']) assert.ok(en[k]?.message, k);
});

test('P97 the product is called Claudometer everywhere users see it', () => {
	assert.doesNotMatch(read('manifest.json'), /Claude Counter/);
	for (const f of [...SHIPPED_SOURCE, 'README.md', 'docs/index.html']) assert.doesNotMatch(read(f), /Claude Counter/, f);
});

test('P98 the Meter layout keeps the pace marker visible', () => {
	const css = read('src/popup/popup.css');
	const hidden = css.match(/:root\[data-layout="meter"\][^{]*\.pace-tick[^{]*\{[^}]*display:\s*none/);
	assert.equal(hidden, null);
	assert.match(css, /:root\[data-layout="meter"\] \.pace-tick \{/);
});

test('P99 the popup has a colour mode button that only affects the popup', () => {
	const html = read('src/popup/popup.html');
	const js = read('src/popup/popup.js');
	const css = read('src/popup/popup.css');
	assert.match(html, /id="modeBtn"/);
	assert.match(js, /COLOR_MODES = \['auto', 'light', 'dark'\]/);
	assert.match(js, /chrome\.storage\.local\.set\(\{ colorMode/);
	assert.match(css, /:root\[data-theme="meter"\]\[data-mode="dark"\]/);
	assert.match(css, /:not\(\[data-mode="light"\]\)/);
	const en = JSON.parse(read('_locales/en/messages.json'));
	for (const k of ['modeAuto', 'modeLight', 'modeDark']) assert.ok(en[k]?.message, k);
});

test('P100 the pipeline runs CI, then release, then pages, each after the one before', () => {
	const pipeline = read('.github/workflows/pipeline.yml');
	assert.match(pipeline, /push:\s*\n\s*branches: \[main\]/);
	assert.match(pipeline, /ci:\s*\n(?:.*\n)*?\s*uses: \.\/\.github\/workflows\/ci\.yml/);
	assert.match(pipeline, /release:\s*\n(?:.*\n)*?\s*needs: ci\s*\n\s*uses: \.\/\.github\/workflows\/release\.yml/);
	assert.match(pipeline, /pages:\s*\n(?:.*\n)*?\s*needs: release\s*\n\s*uses: \.\/\.github\/workflows\/pages\.yml/);
	for (const f of ['ci', 'release', 'pages']) assert.match(read(`.github/workflows/${f}.yml`), /workflow_call:/, f);
	// Release must not also fire on tags, or a merge would release twice.
	assert.doesNotMatch(read('.github/workflows/release.yml'), /tags:/);
});

test('P101 the CHANGELOG section for the manifest version has release notes in it', () => {
	const v = manifest.version.replace(/\./g, '\\.');
	const section = read('CHANGELOG.md').match(new RegExp(`^## \\[${v}\\][^\\n]*\\n([\\s\\S]*?)(?=^## \\[|(?![\\s\\S]))`, 'm'));
	assert.ok(section, `no CHANGELOG section for ${manifest.version}`);
	assert.ok(section[1].trim().length >= 20, `the CHANGELOG section for ${manifest.version} is empty`);
});

const { buildManifest } = require('../scripts/build.js');
const SITE = require('../docs/browser.js');

test('P102 manifest per browser: Chromium keeps the service worker, Firefox and Safari get a script list', () => {
	const src = JSON.parse(read('manifest.json'));
	const before = JSON.stringify(src);
	const c = buildManifest(src, 'chromium');
	const f = buildManifest(src, 'firefox');
	const s = buildManifest(src, 'safari');
	assert.equal(JSON.stringify(src), before, 'input must not change');
	assert.equal(c.background.service_worker, 'src/background/background.js');
	for (const m of [f, s]) {
		assert.deepEqual(m.background, { scripts: ['src/background/background.js'] });
		assert.equal(m.minimum_chrome_version, undefined);
	}
	assert.ok(f.browser_specific_settings.gecko.id, 'Firefox keeps its add-on id');
	assert.equal(c.browser_specific_settings, undefined);
	assert.equal(s.browser_specific_settings, undefined);
	assert.equal(f.version, src.version);
	assert.throws(() => buildManifest(src, 'netscape'));
});

test('P103 the site picks the right build for each browser', () => {
	const UA = {
		chrome: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
		edge: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 Edg/126.0.0.0',
		opera: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36 OPR/112.0.0.0',
		firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:128.0) Gecko/20100101 Firefox/128.0',
		safari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
		iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
		android: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36'
	};
	const d = (ua, x) => SITE.detect(ua, x);
	assert.deepEqual(d(UA.chrome), { family: 'chromium', name: 'Chrome', mobile: false });
	assert.equal(d(UA.chrome, { brave: true }).name, 'Brave');
	assert.deepEqual(d(UA.edge), { family: 'chromium', name: 'Edge', mobile: false });
	assert.equal(d(UA.opera).name, 'Opera');
	assert.deepEqual(d(UA.firefox), { family: 'firefox', name: 'Firefox', mobile: false });
	assert.deepEqual(d(UA.safari), { family: 'safari', name: 'Safari', mobile: false });
	assert.equal(d(UA.iphone).mobile, true);
	assert.equal(d(UA.android).mobile, true);
	assert.equal(d(UA.safari, { touchPoints: 5 }).mobile, true, 'iPad reports as a Mac');
	assert.equal(d('curl/8').family, 'unknown');
	assert.equal(d(undefined).family, 'unknown');
	for (const fam of ['chromium', 'firefox', 'safari']) {
		assert.ok(SITE.BUILDS[fam].file.endsWith('.zip'));
		assert.equal(SITE.steps({ family: fam, name: 'Chrome' }).length, 3);
	}
	assert.match(SITE.steps({ family: 'chromium', name: 'Edge' })[1][1], /edge:\/\/extensions/);
	assert.match(SITE.steps({ family: 'firefox', name: 'Firefox' })[2][1], /temporary/i);
});

test('P104 workflows build every browser and the site and release attach them', () => {
	for (const f of ['.github/workflows/release.yml', '.github/workflows/pages.yml', '.github/workflows/ci.yml']) {
		const y = read(f);
		assert.match(y, /scripts\/build\.js all/, f);
	}
	const rel = read('.github/workflows/release.yml');
	for (const t of ['chromium', 'firefox', 'safari']) assert.match(rel, new RegExp(`claudometer-${t}-\\$\\{\\{`), t);
	for (const t of ['chromium', 'firefox', 'safari']) assert.ok(read('docs/browser.js').includes(`claudometer-${t}.zip`), t);
});

test('P105 the Critical pill in the Meter popup beats, and stops for reduced motion', () => {
	const css = read('src/popup/popup.css');
	assert.match(css, /status-badge\[data-status="critical"\]\s*\{\s*animation:\s*critical-beat/);
	assert.match(css, /@keyframes critical-beat/);
	assert.match(css, /prefers-reduced-motion[^}]*\{\s*:root\[data-layout="meter"\] \.status-badge\[data-status="critical"\] \{ animation: none/);
});
