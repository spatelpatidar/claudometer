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
		getComputedStyle: (node) => ({ backgroundColor: node === dom.doc.body ? bodyBg : 'rgba(0, 0, 0, 0)', position: node.cssPosition || '', overflowX: node.cssOverflow || 'visible', overflowY: node.cssOverflow || 'visible' }),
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

// Hovering a bar shows a card in the page. These read what it says.
const fire = (node, type, init = { pointerType: 'mouse' }) => (node.listeners[type] || []).forEach((fn) => fn({ type, ...init }));
const cards = (env) => env.doc.body.children.filter((c) => /cc-tooltip/.test(c.className));
function hover(env, node) {
	fire(node, 'pointerenter');
	const card = cards(env).pop();
	const kids = card ? card.children : [];
	return {
		card,
		title: kids.filter((c) => c.className === 'cc-tipTitle').map((c) => c.textContent).join(''),
		lines: kids.filter((c) => c.className === 'cc-tipLine').map((c) => c.textContent),
		shown: card?.style.opacity === '1'
	};
}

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
	assert.match(hover(env, session).title, /Session: 42% used, resets in 2h 23m/);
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
	assert.match(hover(env, env.segs()[0]).lines.join('\n'), /At this pace: limit at ~/);
});

const REAL_NOTES = /limit ~\d|≈ \d+ msgs left/;
test('S08 a forecast or estimate for another window, or an old one, is not shown (the placeholders stand in)', () => {
	const usage = { session: win(42, 2 * HOUR), weekly: win(63, 3 * DAY) };
	// another window (reset time 10 minutes off)
	let env = started({}, usage, {
		forecast: { at: START, session: { eta: START + 30 * MIN, reset: START + 2 * HOUR + 10 * MIN } },
		msgLeft: { n: 14, reset: START + 2 * HOUR + 10 * MIN, basedOn: 8 }
	});
	assert.doesNotMatch(env.text(), REAL_NOTES);
	// a forecast older than half an hour
	env = started({}, usage, { forecast: { at: START - 40 * MIN, session: { eta: START + 30 * MIN, reset: START + 2 * HOUR } } });
	assert.doesNotMatch(env.text(), /limit ~\d/);
	// an ETA already past
	env = started({}, usage, { forecast: { at: START, session: { eta: START - MIN, reset: START + 2 * HOUR } } });
	assert.doesNotMatch(env.text(), /limit ~\d/);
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
	assert.match(hover(env, env.segs()[0]).lines.join('\n'), /pace/i, 'the tooltip stays');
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

test('S25 bars show the token counter\'s card on hover instead of the browser tooltip', () => {
	const env = started({}, { session: win(42, 2 * HOUR + 23 * MIN), weekly: win(63, 3 * DAY) });
	const [session, weekly] = env.segs();
	for (const seg of [session, weekly]) assert.ok(!seg.title, 'no native tooltip is left on the bar');
	assert.equal(cards(env).length, 0, 'nothing is added to the page until the pointer arrives');

	const a = hover(env, session);
	assert.equal(a.shown, true);
	assert.match(a.title, /Session: 42% used, resets in 2h 23m/);
	assert.match(a.lines.join(' '), /pace/i);
	// the same card as the token counter's: app name and icon first
	assert.equal(a.card.children[0].className, 'cc-tipHead');
	assert.match(a.card.children[0].textContent, /Claudometer/);
	assert.match(a.card.className, /bg-bg-500 text-text-000 cc-tooltip/);

	// one card serves every bar, and its content follows the bar that asks
	fire(session, 'pointerleave');
	assert.equal(a.card.style.opacity, '0');
	const b = hover(env, weekly);
	assert.equal(b.card, a.card);
	assert.match(b.title, /Weekly: 63% used/);
	assert.equal(cards(env).length, 1);
});

test('S25a the card is placed above the whole strip, and below the bar when there is no room above', () => {
	const env = started({}, { session: win(42, HOUR), weekly: win(63, 3 * DAY) });
	const [session] = env.segs();
	// the strip starts at 280; the session bar is on its second row, at 310
	env.host().box = { left: 0, right: 400, width: 400, top: 280, bottom: 340, height: 60 };
	session.getBoundingClientRect = () => ({ left: 100, top: 310, right: 200, bottom: 330, width: 100, height: 20 });
	const card = hover(env, session).card;
	card.getBoundingClientRect = () => ({ left: 0, top: 0, right: 200, bottom: 80, width: 200, height: 80 });
	fire(session, 'pointerenter');
	assert.equal(card.style.top, `${280 - 80 - 8}px`, 'above the strip, not on top of its first row');
	assert.equal(card.style.left, '150px', 'centred on the bar');
	// no room above: below the bar
	env.host().box = { left: 0, right: 400, width: 400, top: 20, bottom: 80, height: 60 };
	session.getBoundingClientRect = () => ({ left: 100, top: 50, right: 200, bottom: 70, width: 100, height: 20 });
	fire(session, 'pointerenter');
	assert.equal(card.style.top, '80px', 'below the bar');
});

test('S07a the limit and messages-left notes are always under the session bar, like on the website', () => {
	const usage = { session: win(42, 4 * HOUR), weekly: win(63, 3 * DAY) };
	// a forecast that is hours away is shown too, not only one under an hour
	let env = started({}, usage, {
		forecast: { at: START, session: { eta: START + 3 * HOUR, reset: START + 4 * HOUR } },
		msgLeft: { n: 14, reset: START + 4 * HOUR, basedOn: 5 }
	});
	assert.match(env.segs()[0].textContent, /limit ~\d.*\(3h 0m\).*≈ 14 msgs left/);
	// with no data they are still there, as short placeholders
	env = started({}, usage);
	assert.match(env.segs()[0].textContent, /limit ~\?.*≈ \? msgs left/);
	assert.doesNotMatch(env.segs()[1].textContent, /limit|msgs left/, 'only the session bar has them');
	// one known, one not: the order stays
	env = started({}, usage, { msgLeft: { n: 9, reset: START + 4 * HOUR, basedOn: 5 } });
	assert.match(env.segs()[0].textContent, /limit ~\?.*≈ 9 msgs left/);
});

test('S07b no placeholders when they cannot apply', () => {
	// a full session, and a spent weekly limit (the session drops them)
	let env = started({}, { session: win(100, HOUR), weekly: win(63, 3 * DAY) });
	assert.doesNotMatch(env.text(), /limit ~|msgs left/);
	env = started({}, { session: win(40, 2 * HOUR), weekly: win(100, 2 * DAY) });
	assert.doesNotMatch(env.text(), /limit ~|msgs left/);
});

test('S25g the session card always has the website\'s lines, in the same order', () => {
	const usage = { session: win(42, 2 * HOUR + 23 * MIN), weekly: win(63, 3 * DAY) };
	// with a forecast and a messages-left estimate: title, forecast, messages left, pace
	let env = started({}, usage, {
		forecast: { at: START, session: { eta: START + 40 * MIN, reset: START + 2 * HOUR + 23 * MIN } },
		msgLeft: { n: 14, reset: START + 2 * HOUR + 23 * MIN, basedOn: 5 }
	});
	let card = hover(env, env.segs()[0]);
	assert.match(card.title, /^Session: 42% used, resets in 2h 23m/);
	assert.equal(card.lines.length, 3);
	assert.match(card.lines[0], /^At this pace: limit at ~.+ \(resets .+\)$/);
	assert.match(card.lines[1], /^≈ 14 msgs left: Estimated from your last 5 messages; varies with model and length$/);
	assert.match(card.lines[2], /pace/i);

	// without them the lines are still there and say why they have no numbers
	env = started({}, usage);
	card = hover(env, env.segs()[0]);
	assert.equal(card.lines.length, 3);
	assert.equal(card.lines[0], 'At this pace: not enough history yet to tell');
	assert.equal(card.lines[1], 'Msgs left: not enough replies in this session yet to estimate');
	assert.match(card.lines[2], /pace/i);
	// ...but not in the bar itself
	assert.doesNotMatch(env.text(), /not enough/);

	// only one of the two known: the other says so, and the order stays
	env = started({}, usage, { msgLeft: { n: 9, reset: START + 2 * HOUR + 23 * MIN, basedOn: 5 } });
	card = hover(env, env.segs()[0]);
	assert.equal(card.lines[0], 'At this pace: not enough history yet to tell');
	assert.match(card.lines[1], /^≈ 9 msgs left:/);
});

test('S25h the waiting lines are left out when they cannot apply', () => {
	// a full session: no forecast or estimate to wait for
	let env = started({}, { session: win(100, HOUR), weekly: win(63, 3 * DAY) });
	assert.ok(!hover(env, env.segs()[0]).lines.some((l) => /not enough/.test(l)));
	// a spent weekly limit: the session drops these lines altogether
	env = started({}, { session: win(40, 2 * HOUR), weekly: win(100, 2 * DAY) });
	assert.ok(!hover(env, env.segs()[1]).lines.some((l) => /not enough/.test(l)));
	// the weekly bar never has them
	env = started({}, { session: win(40, 2 * HOUR), weekly: win(63, 3 * DAY) });
	assert.ok(!hover(env, env.segs()[1]).lines.some((l) => /not enough|msgs left/.test(l)));
});

test('S25b the session card carries the forecast and the messages-left hint', () => {
	const env = started({}, { session: win(60, 2 * HOUR), weekly: win(30, 3 * DAY) }, {
		forecast: { at: START, session: { eta: START + 40 * MIN, reset: START + 2 * HOUR } },
		msgLeft: { n: 14, reset: START + 2 * HOUR, basedOn: 5 }
	});
	const text = hover(env, env.segs()[0]).lines.join('\n');
	assert.match(text, /At this pace: limit at ~/);
	assert.match(text, /14 msgs left/);
	assert.ok(!env.bar().querySelector('.note').title, 'the hint is part of the card now');
});

test('S25c the card is hidden when the strip is redrawn and removed when the strip retires', () => {
	const env = started({}, { session: win(42, HOUR), weekly: win(63, 3 * DAY) });
	const card = hover(env, env.segs()[0]).card;
	assert.equal(card.style.opacity, '1');
	env.strip.setUsage({ session: win(43, HOUR), weekly: win(63, 3 * DAY) });
	assert.equal(card.style.opacity, '0', 'the bar under the pointer was replaced');
	hover(env, env.segs()[0]);
	env.strip.retire();
	assert.equal(cards(env).length, 0, 'the card leaves the page with the strip');
});

test('S25d a long press on a phone shows the card and it goes away by itself', async () => {
	const env = started({}, { session: win(42, HOUR), weekly: win(63, 3 * DAY) });
	const [session] = env.segs();
	fire(session, 'pointerdown', { pointerType: 'touch' });
	assert.equal(cards(env).length, 0, 'not yet: a plain tap does nothing');
	fire(session, 'pointerup', { pointerType: 'touch' });
	await env.clock.advance(600);
	assert.equal(cards(env).length, 0, 'let go before the press was long enough');
	fire(session, 'pointerdown', { pointerType: 'touch' });
	await env.clock.advance(600);
	const card = cards(env).pop();
	assert.equal(card.style.opacity, '1');
	await env.clock.advance(3100);
	assert.equal(card.style.opacity, '0');
	// a mouse pointer never starts a long press
	fire(session, 'pointerdown', { pointerType: 'mouse' });
	await env.clock.advance(600);
	assert.equal(card.style.opacity, '0');
});

test('S25e model bars get the card too, and the unused ones say so in it', () => {
	const env = started({}, { session: win(10, HOUR), weekly: win(40, 3 * DAY) }, {
		plan: { label: 'Max' },
		usage: { source: 'api', opus: { percentage: 88, resetTime: START + 3 * DAY } }
	});
	const segs = env.segs();
	assert.equal(segs.length, 6);
	for (const seg of segs) assert.ok(!seg.title);
	assert.match(hover(env, segs[3]).title, /Opus weekly: 88% used, resets in/);
	const unused = hover(env, segs[2]);
	assert.match(unused.title, /Fable 5 weekly: 0% used/);
	assert.deepEqual(unused.lines, ['Not yet used']);
});

test('S25f the logo shows the card as well', () => {
	const env = started({}, { session: win(42, HOUR), weekly: win(63, 3 * DAY) });
	const brand = env.bar().querySelector('.brand');
	assert.equal(hover(env, brand).title, 'Open details');
	assert.equal(brand.getAttribute('aria-label'), 'Claudometer: open details', 'screen readers still get the full name');
});

test('S21g a long text in a scrolling editor does not lift the strip: its scrolled-away lines are cut off', () => {
	const env = started({}, { session: win(100, 2 * MIN), weekly: win(19, 2 * DAY) });
	env.composer.fieldset.box = { top: 500, bottom: 900, height: 400, width: 300 };
	// the editor scrolls: it shows the end of the text, and its earlier lines are above the box,
	// where they overlap the strip's place on paper but are cut off by the editor
	const scroller = env.doc.createElement('div');
	scroller.cssOverflow = 'auto';
	scroller.box = { left: 0, right: 300, width: 300, top: 560, bottom: 880, height: 320 };
	for (const top of [440, 460, 480]) scroller.append(overlay(env, 'an earlier line of the pasted text', { top, bottom: top + 18 }));
	scroller.append(overlay(env, 'the line being typed', { top: 700, bottom: 718 }));
	env.composer.fieldset.append(scroller);
	assert.equal(lifted(env), '', 'nothing is lifted for text that cannot be seen');
	// the same text without the editor around it is a real overlap
	scroller.cssOverflow = '';
	assert.equal(lifted(env), 'translateY(-42px)');
});

test('S21h a tall chat box does not stop the strip from finding the text next to it', () => {
	const env = started({}, { session: win(0, HOUR), weekly: win(28, DAY) });
	env.composer.footer.box = { left: 0, right: 300, width: 300, top: 470, bottom: 1070, height: 600 };
	env.composer.fieldset.box = { top: 500, bottom: 1060, height: 560, width: 300 };
	env.composer.footer.append(overlay(env, 'Claude is AI and can make mistakes.', { top: 480, bottom: 500 }));
	assert.equal(lifted(env), 'translateY(-22px)', 'found, although the footer is taller than 400px');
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
