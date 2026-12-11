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
		getComputedStyle: (node) => ({ backgroundColor: node === dom.doc.body ? bodyBg : 'rgba(0, 0, 0, 0)', position: node.cssPosition || '' }),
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
	const CC = context.Claudometer;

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
		host: () => dom.doc.querySelector('#claudometer-usage-strip'),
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
	assert.equal(env.doc.querySelectorAll('#claudometer-usage-strip').length, 1);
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
		assert.equal(env.doc.querySelectorAll('#claudometer-usage-strip').length, 1);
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
	stale.id = 'claudometer-usage-strip';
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

test('S21a a notice that sits in the page flow above the chat box stays between the strip and the text field', () => {
	const env = createStripEnv();
	const notice = env.doc.createElement('div');
	notice.setAttribute('data-alert-band-wrapper', '');
	env.composer.footer.insertBefore(notice, env.composer.fieldset);
	env.strip.start();
	env.strip.setUsage({ session: win(95, HOUR), weekly: win(40, DAY) });
	assert.deepEqual(env.composer.footer.children, [env.host(), notice, env.composer.fieldset]);
	// A later render keeps that order, and the strip is not duplicated.
	env.strip.setUsage({ session: win(96, HOUR), weekly: win(41, DAY) });
	assert.deepEqual(env.composer.footer.children, [env.host(), notice, env.composer.fieldset]);
	assert.equal(env.doc.querySelectorAll('#claudometer-usage-strip').length, 1);
});

test('S21b any text claude.ai hangs above the chat box lifts the strip, not only the known notice', () => {
	const env = started({}, { session: win(50, HOUR), weekly: win(40, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	const hint = env.doc.createElement('div');
	hint.textContent = 'Some new claude.ai message';
	hint.box = { top: 470, bottom: 500, height: 30, width: 300 };
	const tall = env.doc.createElement('div');
	tall.textContent = 'Another one';
	tall.box = { top: 440, bottom: 500, height: 60, width: 300 };
	env.composer.fieldset.append(hint, tall);
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '60px', 'clears the tallest');
	tall.remove();
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '30px');
	hint.remove();
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '');
});

test('S21c text inside the chat box, or an empty element above it, does not move the strip', () => {
	const env = started({}, { session: win(50, HOUR), weekly: win(40, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	env.composer.input.textContent = 'Reply to Claude';
	env.composer.input.box = { top: 510, bottom: 550, height: 40, width: 280 };
	const empty = env.doc.createElement('div');
	empty.box = { top: 470, bottom: 500, height: 30, width: 300 };
	env.composer.fieldset.append(empty);
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '');
});

test('S23 the layout follows the strip width with a grid and container queries, and no script', () => {
	// the same two rows at every width: logo and token counter, then the bars
	assert.match(SOURCE, /grid-template-areas: "brand tail" "usage usage"/);
	assert.equal(/@container \(max-width: (9|10)\d\dpx\)/.test(SOURCE), false);
	assert.match(SOURCE, /container-type: inline-size/);
	assert.match(SOURCE, /display: grid/);
	assert.match(SOURCE, /grid-template-areas/);
	for (const w of [400, 280]) assert.match(SOURCE, new RegExp(`@container \\(max-width: ${w}px\\)`));
	assert.equal(/_fitClocks|notail|ResizeObserver\(\(\) => this\._fit/.test(SOURCE), false);
});

test('S23a the reset time in brackets is never hidden by a width rule', () => {
	assert.equal(/\.clock\s*\{\s*display:\s*none/.test(SOURCE), false);
	const env = started({}, { session: win(42, 2 * HOUR + 23 * MIN), weekly: win(63, 3 * DAY) });
	const clocks = env.bar().querySelectorAll('.clock');
	assert.equal(clocks.length, 2, 'session and weekly each show the time they reset');
	assert.match(clocks[0].textContent, /\(.+\)/);
});

test('S24 session, weekly and caps share one .usage cell next to the brand and the tail slot', () => {
	const env = started({}, { session: win(42, 2 * HOUR), weekly: win(63, 3 * DAY) });
	const kids = env.bar().children.map((c) => c.className || c.tagName);
	assert.deepEqual(kids.slice(0, 2), ['brand', 'usage']);
	assert.equal(env.bar().children[1].querySelectorAll('.seg').length, 2);
	assert.equal(env.bar().children[2].name, 'tail');
	const empty = started({}, { session: null, weekly: null });
	assert.equal(empty.bar().children[1].className, 'usage');
	assert.match(empty.bar().children[1].textContent, /.+/);
});

test('S21d phone layout: "Claude is AI and can make mistakes." floats over the strip, so the strip lifts above it', () => {
	const env = started({}, { session: win(0, HOUR), weekly: win(28, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	const disclaimer = env.doc.createElement('div');
	disclaimer.textContent = 'Claude is AI and can make mistakes. Please double-check responses.';
	disclaimer.cssPosition = 'absolute';
	disclaimer.box = { top: 480, bottom: 500, height: 20, width: 300 };
	env.composer.footer.append(disclaimer);
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '20px');
	// the strip stays above that text, which stays above the text field
	assert.ok(env.composer.footer.children.indexOf(env.host()) < env.composer.footer.children.indexOf(env.composer.fieldset));
	// it moves with the screen: wider screen, the text goes back below the field
	disclaimer.box = { top: 570, bottom: 590, height: 20, width: 300 };
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '');
});

test('S21e the same text in a nested floating wrapper is found too', () => {
	const env = started({}, { session: win(0, HOUR), weekly: win(28, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	const wrap = env.doc.createElement('div');
	wrap.box = { top: 478, bottom: 500, height: 22, width: 300 };
	const text = env.doc.createElement('div');
	text.textContent = 'Claude is AI and can make mistakes.';
	text.box = { top: 480, bottom: 498, height: 18, width: 300 };
	wrap.append(text);
	wrap.textContent = 'Claude is AI and can make mistakes.';
	env.composer.footer.append(wrap);
	env.strip._clearNotice();
	assert.equal(env.host().style.marginBottom, '22px');
});

test('S21f things that merely sit in the flow, or are large, never lift the strip', () => {
	const env = started({}, { session: win(0, HOUR), weekly: win(28, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	env.host().box = { top: 460, bottom: 480, height: 20, width: 300 };
	// in the page flow right above the strip (the end of the conversation)
	const before = env.doc.createElement('div');
	before.textContent = 'last message';
	before.box = { top: 440, bottom: 460, height: 20, width: 300 };
	env.composer.footer.insertBefore(before, env.host());
	// in the flow between the strip and the text field: it already pushes the strip up
	const between = env.doc.createElement('div');
	between.textContent = 'in flow';
	between.box = { top: 480, bottom: 500, height: 20, width: 300 };
	env.composer.footer.insertBefore(between, env.composer.fieldset);
	// a big container that happens to end at the text field
	const big = env.doc.createElement('div');
	big.textContent = 'the whole conversation';
	big.cssPosition = 'absolute';
	big.box = { top: 100, bottom: 498, height: 398, width: 300 };
	env.composer.footer.append(big);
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
	assert.equal(context.Claudometer.strip.supported, false);
});
