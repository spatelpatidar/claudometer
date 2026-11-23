'use strict';

// The usage strip above the chat box (src/content/strip.js), run against a small DOM with shadow
// roots, the manual clock and the real English strings.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const { createShadowDom } = require('./helpers/shadow-dom');
const { createClock } = require('./helpers/fake-clock');

const ROOT = path.join(__dirname, '..');
const EN = JSON.parse(fs.readFileSync(path.join(ROOT, '_locales/en/messages.json'), 'utf8'));
const SOURCE = fs.readFileSync(path.join(ROOT, 'src/content/strip.js'), 'utf8');
const CONSTANTS = fs.readFileSync(path.join(ROOT, 'src/content/constants.js'), 'utf8');
const START = Date.UTC(2026, 10, 22, 12, 0, 0);
const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

function getMessage(key, subs = []) {
	const entry = EN[key];
	if (!entry) return '';
	return entry.message.replace(/\$([A-Za-z0-9_]+)\$/g, (all, name) => {
		const content = entry.placeholders?.[name.toLowerCase()]?.content;
		const n = content && content.match(/^\$(\d)$/);
		return n ? String(subs[Number(n[1]) - 1] ?? '') : all;
	});
}

function createStripEnv({ dark = true, withComposer = true } = {}) {
	const dom = createShadowDom();
	const clock = createClock(START);
	const sent = [];
	const runtime = { id: 'ext-id', lastError: null, sendMessage: (m, cb) => (sent.push(m), cb && cb()) };
	const chrome = { runtime, i18n: { getMessage, getUILanguage: () => 'en' } };

	const bodyBg = dark ? 'rgb(38, 38, 36)' : 'rgb(250, 249, 245)';
	const context = vm.createContext({
		Element: dom.FakeNode,
		document: dom.doc,
		MutationObserver: dom.MutationObserver,
		getComputedStyle: (node) => ({ backgroundColor: node === dom.doc.body ? bodyBg : 'rgba(0, 0, 0, 0)' }),
		innerHeight: 800,
		chrome,
		Date: clock.Date,
		setTimeout: clock.setTimeout,
		clearTimeout: clock.clearTimeout,
		setInterval: clock.setInterval,
		clearInterval: clock.clearInterval,
		Math, Number, Object, Array, String, JSON, Set, Map, Promise, Error, console
	});
	context.globalThis = context;
	vm.runInContext(CONSTANTS, context, { filename: 'constants.js' });
	vm.runInContext(SOURCE, context, { filename: 'strip.js' });
	const CC = context.ClaudeCounter;

	const composer = withComposer ? dom.addComposer() : null;
	const mounts = [];
	const strip = CC.strip.supported ? new CC.strip.UsageStrip({ onMountChange: (m) => mounts.push(m) }) : null;

	const env = {
		...dom,
		CC,
		clock,
		sent,
		runtime,
		composer,
		mounts,
		strip,
		host: () => dom.doc.querySelector('#claude-counter-usage-strip'),
		bar: () => env.host()?.shadow.children[1] ?? null,
		text: () => env.bar()?.textContent ?? '',
		segs: () => env.bar()?.querySelectorAll('.seg') ?? []
	};
	return env;
}

const win = (percentage, inMs) => ({ percentage, resetTime: inMs === null ? null : START + inMs });

function started(opts, usage, extras) {
	const env = createStripEnv(opts);
	env.strip.start();
	if (usage) env.strip.setUsage(usage);
	if (extras) env.strip.setExtras(extras);
	return env;
}

test('S01 the strip is mounted right before the chat box, once, and says so', () => {
	const env = started({}, { session: win(42, 2 * HOUR + 23 * MIN), weekly: win(63, 3 * DAY) });
	assert.equal(env.doc.querySelectorAll('#claude-counter-usage-strip').length, 1);
	assert.equal(env.host().parentElement, env.composer.footer);
	assert.equal(env.host().nextElementSibling, env.composer.fieldset);
	assert.deepEqual(JSON.parse(JSON.stringify(env.mounts)), [true]);
});

test('S02 session and weekly show their value, bar colour and countdown', () => {
	const env = started({}, { session: win(42, 2 * HOUR + 23 * MIN), weekly: win(63, 3 * DAY) });
	const [session, weekly] = env.segs();
	assert.match(session.textContent, /^Session.*42%.*2h 23m/);
	assert.match(weekly.textContent, /^Weekly.*63%.*3d 0h/);
	assert.equal(session.querySelector('.fill').style.width, '42%');
	assert.equal(session.querySelector('.fill').style.background, 'var(--green)');
	assert.equal(weekly.querySelector('.fill').style.background, 'var(--amber)');
	assert.match(session.title, /Session: 42% used, resets in 2h 23m/);
});

test('S03 the bar turns red from 80% and is clamped to 100%', () => {
	const env = started({}, { session: win(95, HOUR), weekly: win(140, DAY) });
	// a spent weekly limit is listed first, so pick the segments by label
	const seg = (label) => env.segs().find((s) => s.textContent.startsWith(label));
	assert.equal(seg('Session').querySelector('.fill').style.background, 'var(--red)');
	assert.equal(seg('Weekly').querySelector('.fill').style.width, '100%');
	assert.match(seg('Weekly').textContent, /100%/);
});

test('S04 a window that has already reset shows 0% and no countdown', () => {
	const env = started({}, { session: win(88, -MIN), weekly: win(10, DAY) });
	const [session] = env.segs();
	assert.match(session.textContent, /0%/);
	assert.equal(session.querySelector('.reset'), null);
});

test('S05 without data it says so, on the Free plan it says the limits come with the next reply', () => {
	let env = started({}, { session: null, weekly: null });
	assert.match(env.text(), /Usage not loaded yet/);
	env = started({}, { session: null, weekly: null }, { plan: { label: 'Free' } });
	assert.match(env.text(), /Free plan limits appear after your next message/);
});

test('S06 a spent weekly limit goes first and the session drops its forecast and messages left', () => {
	const extras = {
		forecast: { at: START, session: { eta: START + 30 * MIN, reset: START + 2 * HOUR } },
		msgLeft: { n: 9, reset: START + 2 * HOUR, basedOn: 5 }
	};
	const env = started({}, { session: win(40, 2 * HOUR), weekly: win(100, 2 * DAY) }, extras);
	const [first, second] = env.segs();
	assert.match(first.textContent, /^Weekly/);
	assert.match(second.textContent, /^Session/);
	assert.doesNotMatch(env.text(), /msgs left|limit ~/);
});

test('S07 forecast and messages left show while they describe this session window', () => {
	const extras = {
		forecast: { at: START, session: { eta: START + 30 * MIN, reset: START + 2 * HOUR } },
		msgLeft: { n: 14, reset: START + 2 * HOUR, basedOn: 8 }
	};
	const env = started({}, { session: win(42, 2 * HOUR), weekly: win(63, 3 * DAY) }, extras);
	assert.match(env.text(), /limit ~/);
	assert.match(env.text(), /≈ 14 msgs left/);
	assert.match(env.segs()[0].title, /At this pace: limit at ~/);
});

test('S08 a forecast or estimate for another window, or an old one, is not shown', () => {
	const usage = { session: win(42, 2 * HOUR), weekly: win(63, 3 * DAY) };
	// another window (reset time 10 minutes off)
	let env = started({}, usage, {
		forecast: { at: START, session: { eta: START + 30 * MIN, reset: START + 2 * HOUR + 10 * MIN } },
		msgLeft: { n: 14, reset: START + 2 * HOUR + 10 * MIN, basedOn: 8 }
	});
	assert.doesNotMatch(env.text(), /limit ~|msgs left/);
	// a forecast older than half an hour
	env = started({}, usage, { forecast: { at: START - 40 * MIN, session: { eta: START + 30 * MIN, reset: START + 2 * HOUR } } });
	assert.doesNotMatch(env.text(), /limit ~/);
	// an ETA already past
	env = started({}, usage, { forecast: { at: START, session: { eta: START - MIN, reset: START + 2 * HOUR } } });
	assert.doesNotMatch(env.text(), /limit ~/);
});

test('S09 a per-model cap shows when it is the tightest weekly window at or past the warning level', () => {
	const usage = { session: win(10, HOUR), weekly: win(40, 3 * DAY) };
	const caps = (opus, source = 'api') => ({ usage: { source, opus: { percentage: opus, resetTime: START + 3 * DAY } }, warnAt: 80 });
	assert.match(started({}, usage, caps(88)).text(), /Opus weekly.*88%/);
	assert.doesNotMatch(started({}, usage, caps(60)).text(), /Opus/, 'below the warning level');
	assert.doesNotMatch(started({}, { ...usage, weekly: win(90, 3 * DAY) }, caps(88)).text(), /Opus/, 'weekly is fuller');
	assert.doesNotMatch(started({}, usage, caps(88, 'stream')).text(), /Opus/, 'replies carry no caps');
});

test('S10 the fullest cap is shown, right after the weekly segment', () => {
	const env = started({}, { session: win(10, HOUR), weekly: win(40, 3 * DAY) }, {
		usage: {
			source: 'api',
			sonnet: { percentage: 85, resetTime: START + 3 * DAY },
			fable: { percentage: 92, resetTime: START + 3 * DAY }
		},
		warnAt: 80
	});
	const segs = env.segs();
	assert.equal(segs.length, 3);
	assert.match(segs[2].textContent, /Fable 5 weekly.*92%/);
});

test('S11 the pace tick sits where an even pace would be, and can be turned off', () => {
	const usage = { session: win(10, 2.5 * HOUR), weekly: win(40, 3.5 * DAY) };
	const env = started({}, usage);
	const tick = env.segs()[0].querySelector('.tick');
	assert.equal(Math.round(parseFloat(tick.style.left)), 50);
	assert.equal(Math.round(parseFloat(env.segs()[1].querySelector('.tick').style.left)), 50);
	env.strip.setExtras({ paceMarker: false });
	assert.equal(env.segs()[0].querySelector('.tick'), null);
	assert.match(env.segs()[0].title, /pace/i, 'the tooltip stays');
});

test('S12 repeated failures dim the strip and say it is stale', () => {
	const usage = { session: win(10, HOUR), weekly: win(40, DAY) };
	assert.equal(started({}, usage, { fetchFailures: { count: 1 } }).bar().classList.contains('stale'), false);
	const env = started({}, usage, { fetchFailures: { count: 2 } });
	assert.equal(env.bar().classList.contains('stale'), true);
	assert.match(env.text(), /stale/);
	assert.equal(started({}, usage, { authBackoff: { fails: 1 } }).bar().classList.contains('stale'), true);
});

test('S13 light and dark page: the strip follows the page and paints its background', () => {
	const usage = { session: win(10, HOUR), weekly: win(40, DAY) };
	const dark = started({ dark: true }, usage).bar();
	const light = started({ dark: false }, usage).bar();
	assert.equal(dark.classList.contains('light'), false);
	assert.equal(light.classList.contains('light'), true);
	assert.equal(dark.style.background, 'rgb(38, 38, 36)');
});

test('S14 the strip follows the chat box when the page is rebuilt (navigation)', () => {
	const env = started({}, { session: win(10, HOUR), weekly: win(40, DAY) });
	env.composer.footer.remove();
	const next = env.addComposer();
	env.mutate();
	return env.clock.advance(100).then(() => {
		assert.equal(env.doc.querySelectorAll('#claude-counter-usage-strip').length, 1);
		assert.equal(env.host().nextElementSibling, next.fieldset);
		assert.deepEqual(JSON.parse(JSON.stringify(env.mounts)), [true], 'no flicker to the fallback');
	});
});

test('S15 without a chat box for 5 seconds the caller is told, and told again when it returns', async () => {
	const env = started({ withComposer: false }, { session: win(10, HOUR), weekly: win(40, DAY) });
	assert.equal(env.host(), null);
	assert.equal(env.mounts.length, 0, 'not decided yet');
	await env.clock.advance(5200);
	assert.equal(JSON.stringify(env.mounts), '[false]');
	env.addComposer();
	env.mutate();
	await env.clock.advance(100);
	assert.equal(JSON.stringify(env.mounts), '[false,true]');
	assert.ok(env.host());
});

test('S16 the data is drawn when it arrives after the mount, and redrawn on every update', () => {
	const env = started({}, null);
	assert.match(env.text(), /Usage not loaded yet/);
	env.strip.setUsage({ session: win(20, HOUR), weekly: win(30, DAY) });
	assert.match(env.text(), /Session.*20%/);
	env.strip.setUsage({ session: win(21, HOUR), weekly: win(30, DAY) });
	assert.match(env.text(), /Session.*21%/);
	assert.doesNotMatch(env.text(), /20%/);
});

test('S17 countdowns tick without new data', async () => {
	const env = started({}, { session: win(42, 2 * HOUR), weekly: win(63, 3 * DAY) });
	assert.match(env.segs()[0].textContent, /2h 0m/);
	await env.clock.advance(31 * MIN);
	assert.match(env.segs()[0].textContent, /1h 29m/);
});

test('S18 a click on the brand opens the details, from the keyboard too', () => {
	const env = started({}, { session: win(42, HOUR), weekly: win(63, DAY) });
	const brand = env.bar().querySelector('.brand');
	brand.click();
	brand.dispatch('keydown', { key: 'Enter' });
	brand.dispatch('keydown', { key: 'a' });
	// the strip runs in another realm, so compare as plain JSON
	assert.deepEqual(JSON.parse(JSON.stringify(env.sent)), [{ type: 'OPEN_DETAILS' }, { type: 'OPEN_DETAILS' }]);
	assert.equal(brand.getAttribute('role'), 'button');
});

test('S19 a copy left behind by an extension update is hidden, ours stays', () => {
	const env = started({}, { session: win(42, HOUR), weekly: win(63, DAY) });
	const stale = env.doc.createElement('div');
	stale.id = 'claude-counter-usage-strip';
	env.composer.footer.append(stale);
	env.mutate();
	return env.clock.advance(100).then(() => {
		assert.equal(stale.style.display, 'none');
		assert.equal(env.host().style.display, '');
	});
});

test('S20 when the extension is gone from under the page the strip removes itself and stops', async () => {
	const env = started({}, { session: win(42, HOUR), weekly: win(63, DAY) });
	assert.ok(env.host());
	env.runtime.id = undefined;
	await env.clock.advance(31 * 1000);
	assert.equal(env.host(), null);
	assert.equal(env.clock.pendingTimers(), 0);
});

test('S21 a notice that claude.ai hangs over the chat box lifts the strip clear of it', () => {
	const env = started({}, { session: win(95, HOUR), weekly: win(40, DAY) });
	const notice = env.doc.createElement('div');
	notice.setAttribute('data-alert-band-wrapper', '');
	notice.box = { top: 460, bottom: 500, height: 40, width: 300 };
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	env.composer.fieldset.append(notice);
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '40px');
	notice.remove();
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '');
});

test('S22 text from the page never ends up as markup: the strip builds nodes, no innerHTML', () => {
	assert.equal(/innerHTML|insertAdjacentHTML|outerHTML/.test(SOURCE), false);
});

test('S23 outside a browser (no shadow DOM or i18n) the module reports itself unsupported and does nothing', () => {
	const context = vm.createContext({ console, globalThis: {} });
	context.globalThis = context;
	vm.runInContext(SOURCE, context);
	assert.equal(context.ClaudeCounter.strip.supported, false);
});
