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

const PAID_USAGE = { session: win(10, HOUR), weekly: win(40, 3 * DAY) };
const paidExtras = (usage, plan = 'Max') => ({ plan: { label: plan }, usage: { source: 'api', ...usage } });
const capNames = (env) => env.segs().slice(2).map((s) => s.querySelector('.label').textContent);

test('S10a paid plan: every model cap gets a bar, used or not', () => {
	const env = started({}, PAID_USAGE, paidExtras({
		opus: { percentage: 88, resetTime: START + 3 * DAY },
		sonnet: { percentage: 23, resetTime: START + 3 * DAY },
		fable: { percentage: null, resetTime: null, label: 'Not yet used' }
		// design: not in the reading at all
	}));
	assert.deepEqual(capNames(env), ['Fable 5 weekly', 'Opus weekly', 'Sonnet weekly', 'Claude Design']);
	const segs = env.segs();
	assert.match(segs[3].textContent, /Opus weekly.*88%/);
	assert.match(segs[4].textContent, /Sonnet weekly.*23%/);
	// caps nobody has used yet are 0% and say so, instead of looking like an error
	assert.match(segs[2].textContent, /Fable 5 weekly.*0%.*Not yet used/);
	assert.match(segs[5].textContent, /Claude Design.*0%.*Not yet used/);
	assert.doesNotMatch(segs[3].textContent, /Not yet used/);
	// session and weekly stay first, in the same order
	assert.match(segs[0].textContent, /Session/);
	assert.match(segs[1].textContent, /Weekly/);
});

test('S10b paid plan: caps below the warning level, or below the weekly figure, are shown too', () => {
	const env = started({}, PAID_USAGE, paidExtras({
		opus: { percentage: 5, resetTime: START + 3 * DAY },
		sonnet: { percentage: 10, resetTime: START + 3 * DAY }
	}));
	assert.equal(capNames(env).length, 4);
	assert.match(env.segs()[3].textContent, /Opus weekly.*5%/);
});

test('S10h the number of columns follows the number of bars', () => {
	const cols = (env) => env.bar().children[1].getAttribute('data-cols');
	assert.equal(cols(started({}, PAID_USAGE, paidExtras({}, 'Free'))), '2', 'free plan: session and weekly');
	assert.equal(cols(started({}, PAID_USAGE, paidExtras({ opus: { percentage: 5, resetTime: START + 3 * DAY } }))), '3', 'paid plan: six bars in a 3 x 2 grid');
	assert.equal(cols(started({}, { session: win(10, HOUR), weekly: null })), '1');
	assert.match(SOURCE, /\.usage\[data-cols="2"\]/);
});

test('S10c the Free plan is unchanged: session, weekly and nothing else', () => {
	const none = started({}, PAID_USAGE, paidExtras({}, 'Free'));
	assert.equal(none.segs().length, 2);
	assert.doesNotMatch(none.text(), /Opus|Sonnet|Fable|Design|Not yet used/);
	// the old rule still applies there: only a cap that reached the warning level
	const near = started({}, PAID_USAGE, { ...paidExtras({ opus: { percentage: 88, resetTime: START + 3 * DAY } }, 'Free'), warnAt: 80 });
	assert.deepEqual(capNames(near), ['Opus weekly']);
});

test('S10d a plan the strip cannot tell keeps the old rule too', () => {
	const env = started({}, PAID_USAGE, { usage: { source: 'api', opus: { percentage: 30, resetTime: START + 3 * DAY } }, warnAt: 80 });
	assert.equal(env.segs().length, 2);
});

test('S10e paid plan: replies carry no model numbers, so the last full reading stays on screen', () => {
	const env = started({}, PAID_USAGE, paidExtras({ opus: { percentage: 88, resetTime: START + 3 * DAY } }));
	assert.equal(capNames(env).length, 4);
	// a reply arrives: model caps are blank in it
	env.strip.setExtras({ plan: { label: 'Max' }, usage: { source: 'stream', fable: { percentage: null }, opus: { percentage: null }, sonnet: { percentage: null }, design: { percentage: null } } });
	assert.deepEqual(capNames(env), ['Fable 5 weekly', 'Opus weekly', 'Sonnet weekly', 'Claude Design']);
	assert.match(env.segs()[3].textContent, /Opus weekly.*88%/);
	// the next full reading replaces it
	env.strip.setExtras(paidExtras({ opus: { percentage: 91, resetTime: START + 3 * DAY } }));
	assert.match(env.segs()[3].textContent, /Opus weekly.*91%/);
});

test('S10f paid plan: nothing is invented before a full reading has been seen', () => {
	const env = started({}, PAID_USAGE, { plan: { label: 'Pro' }, usage: { source: 'stream' } });
	assert.equal(env.segs().length, 2, 'only a reply so far: model caps are unknown, not 0%');
});

test('S10g paid plan: a cap whose window has passed is back to 0% without "Not yet used"', () => {
	const env = started({}, PAID_USAGE, paidExtras({ opus: { percentage: 88, resetTime: START - HOUR } }));
	assert.match(env.segs()[3].textContent, /Opus weekly.*0%/);
	assert.doesNotMatch(env.segs()[3].textContent, /Not yet used/);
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

// The strip sits right above the chat box (box top 500). Text that overlaps that spot has to be cleared:
// the strip is lifted by a transform, so these tests give the strip the rectangle it would really have.
const NAT = { top: 470, bottom: 500, height: 30, width: 300, left: 0, right: 300 };
function lifted(env, nat = NAT) {
	const was = env.strip._lift || 0;
	env.host().box = { ...nat, top: nat.top - was, bottom: nat.bottom - was };
	env.strip._clearNotice();
	return env.host().style.transform;
}
const overlay = (env, text, box) => {
	const el = env.doc.createElement('div');
	el.textContent = text;
	el.box = { left: 0, right: 300, width: 300, ...box, height: box.bottom - box.top };
	return el;
};

test('S21 a notice that claude.ai hangs over the chat box lifts the strip clear of it', () => {
	const env = started({}, { session: win(95, HOUR), weekly: win(40, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	const notice = overlay(env, 'You are approaching your usage limit', { top: 460, bottom: 500 });
	notice.setAttribute('data-alert-band-wrapper', '');
	env.composer.fieldset.append(notice);
	assert.equal(lifted(env), 'translateY(-42px)');
	assert.equal(lifted(env), 'translateY(-42px)', 'stays put when checked again');
	notice.remove();
	assert.equal(lifted(env), '');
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

test('S21b any text claude.ai puts over the strip lifts it, whatever markup it uses', () => {
	const env = started({}, { session: win(50, HOUR), weekly: win(40, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	const hint = overlay(env, 'Some new claude.ai message', { top: 470, bottom: 500 });
	const tall = overlay(env, 'Another one', { top: 440, bottom: 500 });
	env.composer.fieldset.append(hint, tall);
	assert.equal(lifted(env), 'translateY(-62px)', 'clears the tallest');
	tall.remove();
	assert.equal(lifted(env), 'translateY(-32px)');
	hint.remove();
	assert.equal(lifted(env), '');
});

test('S21c text inside the chat box, or an element without text, does not move the strip', () => {
	const env = started({}, { session: win(50, HOUR), weekly: win(40, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	env.composer.input.textContent = 'Reply to Claude';
	env.composer.input.box = { top: 510, bottom: 550, height: 40, width: 280 };
	env.composer.fieldset.append(overlay(env, '', { top: 470, bottom: 500 }));
	assert.equal(lifted(env), '');
});

test('S21d phone layout: "Claude is AI and can make mistakes." floats over the strip, so the strip lifts above it', () => {
	const env = started({}, { session: win(0, HOUR), weekly: win(28, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	const disclaimer = overlay(env, 'Claude is AI and can make mistakes. Please double-check responses.', { top: 480, bottom: 500 });
	env.composer.footer.append(disclaimer);
	assert.equal(lifted(env), 'translateY(-22px)');
	// the strip stays before the text field in the page, and the margin is not used
	assert.ok(env.composer.footer.children.indexOf(env.host()) < env.composer.footer.children.indexOf(env.composer.fieldset));
	assert.equal(env.host().style.marginBottom, '');
	// wider screen: the text goes back below the field
	disclaimer.box = { left: 0, right: 300, width: 300, top: 570, bottom: 590, height: 20 };
	assert.equal(lifted(env), '');
});

test('S21e the same text inside a wrapper is found too, and the whole small banner is cleared', () => {
	const env = started({}, { session: win(0, HOUR), weekly: win(28, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	const wrap = env.doc.createElement('div');
	wrap.box = { left: 0, right: 300, width: 300, top: 478, bottom: 500, height: 22 };
	wrap.append(overlay(env, 'Claude is AI and can make mistakes.', { top: 482, bottom: 498 }));
	env.composer.footer.append(wrap);
	assert.equal(lifted(env), 'translateY(-24px)');
});

test('S21f the conversation scrolling under the strip, text in the flow, and big blocks never lift it', () => {
	const env = started({}, { session: win(0, HOUR), weekly: win(28, DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 560, height: 60, width: 300 };
	// the conversation: a tall page that holds the footer and scrolls under it
	const page = env.doc.createElement('div');
	page.box = { left: 0, right: 300, width: 300, top: 0, bottom: 900, height: 900 };
	const msg = overlay(env, 'the last message of the conversation', { top: 470, bottom: 490 });
	page.append(env.composer.footer);
	page.append(msg);
	env.doc.body.append(page);
	// text in the flow below the strip (it already keeps the strip above it)
	const between = overlay(env, 'in flow', { top: 480, bottom: 500 });
	env.composer.footer.insertBefore(between, env.composer.fieldset);
	assert.equal(lifted(env, { ...NAT, top: 450, bottom: 480 }), '');
	// a big block of text that happens to overlap the strip
	const big = overlay(env, 'the whole conversation', { top: 100, bottom: 498 });
	env.composer.footer.append(big);
	assert.equal(lifted(env, { ...NAT, top: 450, bottom: 480 }), '');
});

// A stand-in for the tooltip card that ui.js provides (CC.tooltip): it records what the strip asks of it.
function withTooltip(env) {
	const made = [];
	const bound = [];
	env.CC.tooltip = {
		make: (text, title) => {
			const tip = { style: {}, text, title, ccSetTitle(v) { this.title = v; }, ccSetText(v) { this.text = v; }, remove() { this.removed = true; } };
			made.push(tip);
			return tip;
		},
		bind: (node, getTip, opts) => bound.push({ node, getTip, opts })
	};
	return { made, bound };
}

test('S25 bars show the token counter\'s card on hover instead of the browser tooltip', () => {
	const env = createStripEnv();
	const tt = withTooltip(env);
	env.strip.start();
	env.strip.setUsage({ session: win(42, 2 * HOUR + 23 * MIN), weekly: win(63, 3 * DAY) });
	const segs = env.segs();
	assert.equal(segs.length, 2);
	for (const seg of segs) assert.ok(!seg.title, 'no native tooltip is left on the bar');
	// session, weekly and the logo are bound; nothing is created until the pointer arrives
	assert.ok(segs.every((seg) => tt.bound.some((b) => b.node === seg)));
	assert.ok(tt.bound.some((b) => b.node.className === 'brand'));
	assert.equal(tt.made.length, 0);
	assert.ok(tt.bound.every((b) => b.opts.topOffset === 8));

	const session = tt.bound.find((b) => b.node === segs[0]);
	const card = session.getTip();
	assert.match(card.title, /Session: 42% used, resets in 2h 23m/);
	assert.match(card.text, /At this pace|pace/i);
	assert.equal(card.style.opacity, undefined);

	// one card serves every bar, and its content follows the bar that asks
	const weekly = tt.bound.find((b) => b.node === segs[1]);
	const same = weekly.getTip();
	assert.equal(same, card);
	assert.match(same.title, /Weekly: 63% used/);
	assert.equal(tt.made.length, 1);
});

test('S25a the session card carries the forecast and the messages-left hint', () => {
	const env = createStripEnv();
	const tt = withTooltip(env);
	env.strip.start();
	env.strip.setUsage({ session: win(60, 2 * HOUR), weekly: win(30, 3 * DAY) });
	env.strip.setExtras({
		forecast: { at: START, session: { eta: START + 40 * MIN, reset: START + 2 * HOUR } },
		msgLeft: { n: 14, reset: START + 2 * HOUR, basedOn: 5 }
	});
	const session = tt.bound.filter((b) => b.node.className === 'seg').pop();
	const first = tt.bound.find((b) => b.node === env.segs()[0]);
	const card = first.getTip();
	assert.match(card.text, /At this pace: limit at ~/);
	assert.match(card.text, /14 msgs left/);
	assert.ok(session);
	assert.ok(!env.bar().querySelector('.note').title, 'the hint is part of the card now');
});

test('S25b the card is hidden when the strip is redrawn and removed when the strip retires', () => {
	const env = createStripEnv();
	const tt = withTooltip(env);
	env.strip.start();
	env.strip.setUsage({ session: win(42, HOUR), weekly: win(63, 3 * DAY) });
	const card = tt.bound[0].getTip();
	card.style.opacity = '1';
	env.strip.setUsage({ session: win(43, HOUR), weekly: win(63, 3 * DAY) });
	assert.equal(card.style.opacity, '0', 'the bar under the pointer was replaced');
	env.strip.retire();
	assert.equal(card.removed, true);
});

test('S25c model bars get the card too, and the unused ones say so in it', () => {
	const env = createStripEnv();
	const tt = withTooltip(env);
	env.strip.start();
	env.strip.setUsage({ session: win(10, HOUR), weekly: win(40, 3 * DAY) });
	env.strip.setExtras({ plan: { label: 'Max' }, usage: { source: 'api', opus: { percentage: 88, resetTime: START + 3 * DAY } } });
	const segs = env.segs();
	assert.equal(segs.length, 6);
	for (const seg of segs) assert.ok(!seg.title);
	const opus = tt.bound.filter((b) => b.node === segs[3]).pop().getTip();
	assert.match(opus.title, /Opus weekly: 88% used, resets in/);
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
