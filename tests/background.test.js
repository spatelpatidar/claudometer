'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SOURCE = fs.readFileSync(path.join(__dirname, '../src/background/background.js'), 'utf8');
const EXT_ID = 'test-ext-id';
const HOUR = 60 * 60 * 1000;
const MIN = 60 * 1000;

const plain = (value) => JSON.parse(JSON.stringify(value === undefined ? null : value));

// Loads background.js into a fresh context with a stubbed chrome and fetch.
function loadBackground({ store = {}, fetchImpl } = {}) {
	const data = { ...store };
	const rec = { notifications: [], badgeText: [], badgeColor: [], titles: [], alarms: [], tabs: [], fetches: [] };
	const handlers = { message: [], installed: [], startup: [], permAdded: [] };
	const pick = (keys) => {
		if (keys === null || keys === undefined) return plain(data);
		const list = typeof keys === 'string' ? [keys] : Array.isArray(keys) ? keys : Object.keys(keys);
		const out = {};
		for (const k of list) if (k in data) out[k] = plain(data[k]);
		return out;
	};
	const event = (list) => ({ addListener: (fn) => list.push(fn), hasListener: (fn) => list.includes(fn) });
	const noEvent = () => ({ addListener() {}, hasListener: () => false });
	const clickListeners = [];

	const chrome = {
		storage: {
			local: {
				get(keys, cb) {
					const result = pick(keys);
					if (typeof cb === 'function') { cb(result); return undefined; }
					return Promise.resolve(result);
				},
				set(items, cb) {
					for (const [k, v] of Object.entries(items)) data[k] = plain(v);
					if (typeof cb === 'function') cb();
					return Promise.resolve();
				},
				remove(keys, cb) {
					for (const k of [].concat(keys)) delete data[k];
					if (typeof cb === 'function') cb();
					return Promise.resolve();
				}
			},
			onChanged: noEvent()
		},
		alarms: {
			create(name, info) { rec.alarms.push({ name, info }); },
			get: async (name) => rec.alarms.filter((a) => a.name === name).pop()?.info && { name, ...rec.alarms.filter((a) => a.name === name).pop().info },
			getAll: async () => rec.alarms.map((a) => ({ name: a.name, ...a.info })),
			clear(name, cb) {
				rec.alarms = rec.alarms.filter((a) => a.name !== name);
				if (typeof cb === 'function') cb(true);
				return Promise.resolve(true);
			},
			onAlarm: noEvent()
		},
		action: {
			setBadgeText: (o) => rec.badgeText.push(o.text),
			setBadgeBackgroundColor: (o) => rec.badgeColor.push(o.color),
			setTitle: (o) => rec.titles.push(o.title),
			openPopup: async () => {}
		},
		i18n: { getMessage: (key) => key, getUILanguage: () => 'en-US' },
		runtime: {
			id: EXT_ID,
			getManifest: () => ({ version: '9.9.9', action: { default_title: 'Claudometer' } }),
			getURL: (p = '') => `chrome-extension://${EXT_ID}/${p}`,
			onMessage: event(handlers.message),
			onInstalled: event(handlers.installed),
			onStartup: event(handlers.startup),
			openOptionsPage() {},
			getContexts: async () => []
		},
		notifications: {
			create: (id, opts) => rec.notifications.push({ id, ...plain(opts) }),
			clear() {},
			onClicked: { addListener: (fn) => clickListeners.push(fn), hasListener: (fn) => clickListeners.includes(fn) }
		},
		permissions: { onAdded: event(handlers.permAdded), onRemoved: noEvent(), contains: async () => true },
		tabs: { create: (o) => rec.tabs.push(o), query: async () => [] }
	};

	const fetchFn = async (url, opts) => {
		rec.fetches.push(String(url));
		if (fetchImpl) return fetchImpl(url, opts);
		return { ok: false, status: 500, json: async () => ({}) };
	};
	const ctx = vm.createContext({ chrome, fetch: fetchFn, console, URL, setTimeout, clearTimeout, AbortController });
	vm.runInContext(SOURCE, ctx, { filename: 'background.js' });

	const call = (name, ...args) => vm.runInContext(name, ctx)(...args);
	const send = (message, sender) => new Promise((resolve) => {
		let async = false;
		for (const h of handlers.message) {
			if (h(message, sender, resolve) === true) async = true;
		}
		if (!async) setTimeout(() => resolve(undefined), 0);
	});
	return { ctx, data, rec, handlers, call, send, chrome };
}

const claudePage = { id: EXT_ID, tab: { url: 'https://claude.ai/chat/abc' }, url: 'https://claude.ai/chat/abc' };
const extPage = { id: EXT_ID, url: `chrome-extension://${EXT_ID}/popup.html` };

// ── Mapping ───────────────────────────────────────────────────────────────

test('mapApiUsageToStoredShape reads the limits array, model caps included', () => {
	const bg = loadBackground();
	const t = new Date(Date.now() + 3 * HOUR).toISOString();
	const out = plain(bg.call('mapApiUsageToStoredShape', {
		limits: [
			{ kind: 'session', percent: 42, resets_at: t },
			{ kind: 'weekly_all', percent: 10.5, resets_at: t },
			{ kind: 'weekly_scoped', percent: 7, resets_at: t, scope: { model: { display_name: 'Fable' } } },
			{ kind: 'weekly_scoped', percent: 8, resets_at: t, scope: { model: { display_name: 'Claude Opus' } } },
			{ kind: 'weekly_scoped', percent: 9, resets_at: t, scope: { model: { display_name: 'Claude Sonnet' } } }
		],
		seven_day_omelette: { utilization: 15, resets_at: t }
	}, { label: 'Pro' }));
	assert.equal(out.session.percentage, 42);
	assert.equal(out.weekly.percentage, 10.5);
	assert.equal(out.fable.percentage, 7);
	assert.equal(out.opus.percentage, 8);
	assert.equal(out.sonnet.percentage, 9);
	assert.equal(out.design.percentage, 15);
	assert.equal(out.session.resetTime, Date.parse(t));
	assert.equal(out.meta.ready, true);
	assert.equal(out.meta.noSession, false);
});

test('mapApiUsageToStoredShape falls back to flat buckets', () => {
	const bg = loadBackground();
	const t = new Date(Date.now() + HOUR).toISOString();
	const out = plain(bg.call('mapApiUsageToStoredShape', {
		five_hour: { utilization: 20, resets_at: t },
		seven_day: { utilization: 30, resets_at: t },
		seven_day_opus: { utilization: 40, resets_at: t },
		seven_day_sonnet: { utilization: 50, resets_at: t },
		seven_day_omelette: { utilization: 60, resets_at: t }
	}, { label: 'Max' }));
	assert.deepEqual([out.session, out.weekly, out.opus, out.sonnet, out.design].map((b) => b.percentage), [20, 30, 40, 50, 60]);
	assert.equal(out.fable.percentage, null);
	assert.equal(out.extra, null);
});

test('an all-null /usage payload (Free plan) is not ready', () => {
	const bg = loadBackground();
	const out = plain(bg.call('mapApiUsageToStoredShape', { five_hour: null, seven_day: null }, { label: 'Free' }));
	assert.equal(out.meta.ready, false);
	assert.equal(out.session.percentage, null);
});

test('planLabel and derivePlan', () => {
	const bg = loadBackground();
	const label = (tier, caps = [], raven) => bg.call('planLabel', tier, caps, raven);
	assert.equal(label('default_claude_max_5x'), 'Max');
	assert.equal(label('default_claude_max_20x'), 'Ultra');
	assert.equal(label('team_tier'), 'Team');
	assert.equal(label('enterprise'), 'Enterprise');
	assert.equal(label('pro'), 'Pro');
	assert.equal(label('default_claude_ai', ['claude_pro']), 'Pro');
	assert.equal(label('default_claude_ai', []), 'Free');
	assert.equal(label('default_claude_ai', [], 'enterprise'), 'Enterprise');
	assert.equal(label('default_claude_ai', [], 'team'), 'Team');
	assert.equal(label('mystery'), null);
	const plan = plain(bg.call('derivePlan', { rate_limit_tier: 'default_claude_max_5x', capabilities: ['claude_max'] }));
	assert.equal(plan.label, 'Max');
	assert.equal(plan.v, 3);
	assert.equal(plan.subcaps.opus, true);
	assert.equal(plain(bg.call('derivePlan', { rate_limit_tier: 'default_claude_ai', capabilities: [] })).subcaps.opus, false);
});

test('normalizePct clamps and rejects', () => {
	const bg = loadBackground();
	const n = (v) => bg.call('normalizePct', v);
	assert.equal(n(null), null);
	assert.equal(n(undefined), null);
	assert.equal(n(''), null);
	assert.equal(n(-1), null);
	assert.equal(n('abc'), null);
	assert.equal(n(0), 0);
	assert.equal(n(55.5), 55.5);
	assert.equal(n(140), 100);
});

// ── Notifications ─────────────────────────────────────────────────────────

test('threshold notifications fire once per window at warn and crit', async () => {
	const bg = loadBackground();
	const reset = Date.now() + 3 * HOUR;
	const snap = (pct, resetTime = reset) => ({ session: { percentage: pct, resetTime }, weekly: { percentage: null, resetTime: null } });
	const ids = () => bg.rec.notifications.map((n) => n.id);

	await bg.call('checkThresholdNotifications', snap(50));
	assert.deepEqual(ids(), []);
	await bg.call('checkThresholdNotifications', snap(85));
	await bg.call('checkThresholdNotifications', snap(86));
	assert.deepEqual(ids(), ['usage-session-warn']);
	await bg.call('checkThresholdNotifications', snap(96));
	await bg.call('checkThresholdNotifications', snap(97, reset + 500)); // jitter: same window
	assert.deepEqual(ids(), ['usage-session-warn', 'usage-session-crit']);
	const n = bg.rec.notifications[0];
	assert.equal(n.iconUrl, `chrome-extension://${EXT_ID}/icons/icon128.png`);
	assert.equal(n.type, 'basic');

	await bg.call('checkThresholdNotifications', snap(90, reset + 6 * HOUR)); // new window
	assert.deepEqual(ids(), ['usage-session-warn', 'usage-session-crit', 'usage-session-warn']);
});

test('notifications respect the enabled setting and write no review marker', async () => {
	const bg = loadBackground({ store: { notifSettings: { enabled: false } } });
	await bg.call('checkThresholdNotifications', { session: { percentage: 99, resetTime: Date.now() + HOUR } });
	assert.equal(bg.rec.notifications.length, 0);
	const on = loadBackground();
	await on.call('checkThresholdNotifications', { session: { percentage: 99, resetTime: Date.now() + HOUR } });
	assert.equal(on.rec.notifications.length, 1);
	assert.equal('reviewMoment' in on.data, false);
});

// ── History and forecast ──────────────────────────────────────────────────

test('history sampling is throttled and rolls over with the window', async () => {
	const bg = loadBackground();
	const sample = (resetTime, pct = 10) => ({ session: { percentage: pct, resetTime }, weekly: { percentage: 5, resetTime: Date.now() + 5 * 24 * HOUR } });
	const reset = Date.now() + 2 * HOUR;
	await bg.call('appendHistorySample', sample(reset));
	await bg.call('appendHistorySample', sample(reset + 300, 12)); // jitter, inside the floor
	assert.equal(bg.data.usageHistory.length, 1);
	assert.equal(bg.data.usageHistory[0].buckets.session.pct, 10);
	assert.equal(bg.data.usageHistory[0].v, '9.9.9');

	// The stored window ended (its reset is past) and a later one began: kept despite the floor.
	bg.data.usageHistory[0].buckets.session.reset = Date.now() - 1000;
	await bg.call('appendHistorySample', sample(Date.now() + 5 * HOUR, 1));
	assert.equal(bg.data.usageHistory.length, 2);

	// After the floor a plain sample is stored.
	bg.data.usageHistory[1].t = Date.now() - 11 * MIN;
	await bg.call('appendHistorySample', sample(bg.data.usageHistory[1].buckets.session.reset, 3));
	assert.equal(bg.data.usageHistory.length, 3);
});

test('historyCutAt lets the first reading after a switch through', async () => {
	const bg = loadBackground();
	const data = { session: { percentage: 10, resetTime: Date.now() + HOUR }, weekly: { percentage: null, resetTime: null } };
	await bg.call('appendHistorySample', data);
	bg.data.historyCutAt = Date.now() + 1000;
	await bg.call('appendHistorySample', data);
	assert.equal(bg.data.usageHistory.length, 2);
});

test('windowForecast projects the pace and refuses weak or late ones', () => {
	const bg = loadBackground();
	const now = Date.now();
	const reset = now + 2 * HOUR;
	const hist = (ago, pct, r = reset) => ({ t: now - ago, buckets: { session: { pct, reset: r } } });
	const cur = (pct) => ({ session: { percentage: pct, resetTime: reset } });
	const f = (data, history, cut) => plain(bg.call('windowForecast', 'session', data, history, now, HOUR, 30 * MIN, cut));

	const ok = f(cur(50), [hist(40 * MIN, 30)]);
	assert.equal(ok.reset, reset);
	assert.ok(Math.abs(ok.eta - (now + 100 * MIN)) < 2000);
	assert.equal(f(cur(50), [hist(40 * MIN, 49)]), null);            // rise below the minimum
	assert.equal(f(cur(50), [hist(10 * MIN, 30)]), null);            // span too short
	assert.equal(f(cur(50), [hist(40 * MIN, 30, reset + HOUR)]), null); // another window
	assert.equal(f(cur(35), [hist(40 * MIN, 30)] ), null);          // would land after the reset
	assert.equal(f(cur(100), [hist(40 * MIN, 30)]), null);
	assert.equal(f(cur(50), [hist(40 * MIN, 30)], now - 5 * MIN), null); // history cut after the sample
});

// ── Badge ─────────────────────────────────────────────────────────────────

test('badge text and colour follow the session, with the W prefix for weekly', async () => {
	const bg = loadBackground();
	const reset = Date.now() + 2 * HOUR;
	const week = (pct) => ({ percentage: pct, resetTime: Date.now() + 3 * 24 * HOUR });
	const last = (arr) => arr[arr.length - 1];
	const run = async (data) => { await bg.call('updateBadge', data); return [last(bg.rec.badgeText), last(bg.rec.badgeColor)]; };

	assert.deepEqual(await run({ session: { percentage: 30, resetTime: reset }, weekly: week(10) }), ['30%', '#22c55e']);
	assert.deepEqual(await run({ session: { percentage: 60, resetTime: reset }, weekly: week(10) }), ['60%', '#f59e0b']);
	assert.deepEqual(await run({ session: { percentage: 90, resetTime: reset }, weekly: week(10) }), ['90%', '#ef4444']);
	// Weekly at the warning level and fuller than the session: W prefix, red.
	assert.deepEqual(await run({ session: { percentage: 5, resetTime: reset }, weekly: week(91) }), ['W91', '#ef4444']);
	// No session figure: the fullest weekly stands in, in the usual colours.
	assert.deepEqual(await run({ session: { percentage: null, resetTime: null }, weekly: week(40) }), ['W40', '#22c55e']);
	assert.deepEqual(await run({ session: { percentage: null }, weekly: { percentage: null } }), ['?', '#555555']);
});

test('the Free-plan no-data badge always points at the next reply', async () => {
	const bg = loadBackground();
	await bg.call('markBadgeFreeNoData');
	assert.equal(bg.rec.badgeText.pop(), '?');
	assert.match(bg.rec.titles.pop(), /^barFreeWaiting\nClaudometer$/);
});

// ── STREAM_LIMITS ─────────────────────────────────────────────────────────

test('STREAM_LIMITS on a Free plan stores a stream-sourced snapshot', async () => {
	const bg = loadBackground({ store: { claudePlan: { label: 'Free' } } });
	const reset = Date.now() + 3 * HOUR;
	const res = await bg.send({
		type: 'STREAM_LIMITS',
		limits: {
			session: { percentage: 42, resetTime: reset, utilization: 0.42 },
			weekly: { percentage: 12, resetTime: reset + 24 * HOUR, utilization: 0.12 }
		},
		orgId: '11111111-2222-4333-8444-555555555555',
		eventKey: 'deadbeef',
		reply: true
	}, claudePage);
	assert.deepEqual(plain(res), { ok: true });
	const usage = bg.data.claudeUsage;
	assert.equal(usage.source, 'stream');
	assert.equal(usage.session.percentage, 42);
	assert.equal(usage.weekly.percentage, 12);
	assert.equal(usage.session.resetTime, reset);
	assert.equal(bg.data.msgLog.entries.length, 1);
	assert.equal(bg.data.msgLog.entries[0].k, 'deadbeef');
	assert.equal(bg.data.streamVerdict.session.spent, false);
	assert.equal(bg.rec.badgeText.pop(), '42%');
	assert.equal('reviewMoment' in bg.data, false);
	assert.equal('pageBar' in bg.data, false);
	assert.equal(bg.rec.fetches.length, 0);
});

test('STREAM_LIMITS validates the figures it is given', async () => {
	const bg = loadBackground({ store: { claudePlan: { label: 'Free' } } });
	const reset = Date.now() + HOUR;
	await bg.send({ type: 'STREAM_LIMITS', limits: { session: { percentage: -5, resetTime: reset }, weekly: { percentage: 10, resetTime: Date.now() - 1000 } } }, claudePage);
	assert.equal(bg.data.claudeUsage, undefined);
	await bg.send({ type: 'STREAM_LIMITS', limits: { session: { percentage: 250, resetTime: reset } } }, claudePage);
	assert.equal(bg.data.claudeUsage.session.percentage, 100);
	assert.equal(bg.data.streamVerdict.session.spent, true);
	// A reply from another organization says nothing about the one shown.
	const other = loadBackground({ store: { claudePlan: { label: 'Free' }, claudeOrgId: '11111111-2222-4333-8444-555555555555' } });
	await other.send({ type: 'STREAM_LIMITS', limits: { session: { percentage: 10, resetTime: reset } }, orgId: 'aaaaaaaa-2222-4333-8444-555555555555' }, claudePage);
	assert.equal(other.data.claudeUsage, undefined);
});

// ── Sender validation ─────────────────────────────────────────────────────

test('STREAM_LIMITS only from this extension on claude.ai', async () => {
	const bg = loadBackground({ store: { claudePlan: { label: 'Free' } } });
	const msg = { type: 'STREAM_LIMITS', limits: { session: { percentage: 10, resetTime: Date.now() + HOUR } } };
	const forbidden = { ok: false, reason: 'forbidden' };
	assert.deepEqual(plain(await bg.send(msg, extPage)), forbidden);
	assert.deepEqual(plain(await bg.send(msg, { id: 'other', tab: { url: 'https://claude.ai/' } })), forbidden);
	assert.deepEqual(plain(await bg.send(msg, { id: EXT_ID, tab: { url: 'https://evil.example/https://claude.ai/' } })), forbidden);
	assert.deepEqual(plain(await bg.send(msg, { id: EXT_ID, tab: { url: 'https://claude.ai.evil.example/' } })), forbidden);
	assert.deepEqual(plain(await bg.send(msg, undefined)), forbidden);
	assert.equal(bg.data.claudeUsage, undefined);
	assert.deepEqual(plain(await bg.send(msg, claudePage)), { ok: true });
	assert.ok(bg.data.claudeUsage);
});

test('extension-page-only messages are refused from the page and from strangers', async () => {
	const bg = loadBackground();
	const forbidden = { ok: false, reason: 'forbidden' };
	for (const message of [
		{ type: 'SET_INTERVAL', minutes: 10 },
		{ type: 'SET_ORG', orgId: '11111111-2222-4333-8444-555555555555' },
		{ type: 'PRUNE_HISTORY' },
		{ type: 'REFRESH' },
		{ type: 'REFRESH', source: 'manual' }
	]) {
		assert.deepEqual(plain(await bg.send(message, claudePage)), forbidden, message.type);
		assert.deepEqual(plain(await bg.send(message, { id: 'other', url: `chrome-extension://${EXT_ID}/x.html` })), forbidden, message.type);
		assert.deepEqual(plain(await bg.send(message, { id: EXT_ID, url: 'https://example.com/' })), forbidden, message.type);
	}
	assert.equal('refreshInterval' in bg.data, false);
	assert.equal(bg.rec.fetches.length, 0);
});

test('OPEN_DETAILS comes from our own claude.ai script or extension pages, not from strangers', async () => {
	const bg = loadBackground();
	const forbidden = { ok: false, reason: 'forbidden' };
	const open = { type: 'OPEN_DETAILS' };
	assert.deepEqual(plain(await bg.send(open, { id: 'other', url: 'https://claude.ai/new' })), forbidden);
	assert.deepEqual(plain(await bg.send(open, { id: EXT_ID, url: 'https://example.com/' })), forbidden);
	assert.equal((await bg.send(open, claudePage)).ok, true);
	assert.equal((await bg.send(open, extPage)).ok, true);
});

test('extension pages may set the interval, prune history and refresh', async () => {
	const bg = loadBackground();
	assert.deepEqual(plain(await bg.send({ type: 'SET_INTERVAL', minutes: 1 }, extPage)), { ok: true, minutes: 2 });
	assert.equal(bg.data.refreshInterval, 2);
	assert.equal(bg.rec.alarms.pop().info.periodInMinutes, 2);

	bg.data.usageHistory = [{ t: Date.now() - 90 * 24 * HOUR, buckets: {} }, { t: Date.now() - HOUR, buckets: {} }];
	assert.deepEqual(plain(await bg.send({ type: 'PRUNE_HISTORY' }, extPage)), { ok: true, count: 1 });

	bg.data.forcedRefreshAt = Date.now();
	const auto = plain(await bg.send({ type: 'REFRESH', source: 'auto' }, extPage));
	assert.deepEqual(auto, { ok: true, refreshed: false, reason: 'throttled' });
});

test('auto REFRESH is allowed from the claude.ai content script, manual is not', async () => {
	const bg = loadBackground();
	bg.data.forcedRefreshAt = Date.now();
	assert.deepEqual(plain(await bg.send({ type: 'REFRESH', source: 'auto' }, claudePage)), { ok: true, refreshed: false, reason: 'throttled' });
	assert.deepEqual(plain(await bg.send({ type: 'REFRESH', source: 'manual' }, claudePage)), { ok: false, reason: 'forbidden' });
});

// ── Removed features ──────────────────────────────────────────────────────

test('the ported file carries no distribution or survey features', () => {
	for (const word of ['pageBar', 'whatsNew', 'welcome', 'uninstall', 'Uninstall', 'reviewMoment', 'winPromo', 'installedAt', 'claude-monitor.com', 'scripting']) {
		assert.equal(SOURCE.includes(word), false, word);
	}
	assert.match(SOURCE, /Adapted from Claude Monitor/);
});

test('install and startup only set up polling; permission grants re-attach click handlers', async () => {
	const bg = loadBackground({ fetchImpl: async () => ({ ok: false, status: 500, json: async () => ({}) }) });
	await bg.handlers.installed[0]({ reason: 'install' });
	await new Promise((r) => setTimeout(r, 20));
	assert.equal(bg.rec.tabs.length, 0);
	assert.ok(bg.rec.alarms.some((a) => a.name === 'claudetrack-poll'));
	assert.equal(bg.handlers.permAdded.length, 1);
	bg.handlers.permAdded[0]();
});

// ── Worker wake-up ────────────────────────────────────────────────────────

test('a worker that starts without a poll alarm creates it, with no install or startup event', async () => {
	// Disabling and re-enabling the extension clears its alarms, and neither
	// onInstalled nor onStartup fires then. The alarm has to be re-checked
	// every time the worker starts, or polling stays off for good.
	const bg = loadBackground();
	await new Promise((r) => setTimeout(r, 20));
	assert.ok(bg.rec.alarms.some((a) => a.name === 'claudetrack-poll' && a.info.periodInMinutes === 5));
});

test('a worker that starts with the poll alarm already set does not replace it', async () => {
	const bg = loadBackground();
	await new Promise((r) => setTimeout(r, 20));
	const before = bg.rec.alarms.length;
	await bg.call('setupAlarm');
	assert.equal(bg.rec.alarms.length, before);
});

test('a worker start keeps a saved refresh interval', async () => {
	const bg = loadBackground({ store: { refreshInterval: 15 } });
	await new Promise((r) => setTimeout(r, 20));
	assert.equal(bg.rec.alarms.find((a) => a.name === 'claudetrack-poll').info.periodInMinutes, 15);
});

test('opening claude.ai (auto REFRESH) brings back a lost poll alarm, even when the refresh is throttled', async () => {
	const bg = loadBackground();
	await new Promise((r) => setTimeout(r, 20));
	bg.rec.alarms.length = 0;  // the alarm was cleared while the worker stayed alive
	bg.data.forcedRefreshAt = Date.now();
	const res = plain(await bg.send({ type: 'REFRESH', source: 'auto' }, claudePage));
	assert.deepEqual(res, { ok: true, refreshed: false, reason: 'throttled' });
	assert.ok(bg.rec.alarms.some((a) => a.name === 'claudetrack-poll' && a.info.periodInMinutes === 5));
});
test('a refresh that never reached claude.ai does not throttle the retry', async () => {
	// The computer just woke up and the network is not back yet: the page asks again when it gets
	// focus or the connection returns, and that must not be answered with "throttled".
	let online = false;
	const bg = loadBackground({
		fetchImpl: async () => {
			if (!online) throw new TypeError('Failed to fetch');
			return { ok: true, status: 200, json: async () => [] };
		}
	});
	await new Promise((r) => setTimeout(r, 20));
	delete bg.data.forcedRefreshAt;

	const first = plain(await bg.send({ type: 'REFRESH', source: 'auto' }, claudePage));
	assert.equal(first.refreshed, false);
	assert.equal(first.reason, 'api-fetch-failed');
	assert.equal(bg.data.forcedRefreshAt, undefined, 'the gap is released');

	online = true;
	const second = plain(await bg.send({ type: 'REFRESH', source: 'auto' }, claudePage));
	assert.notEqual(second.reason, 'throttled');
});

test('a refresh that was answered keeps the one-minute gap for automatic refreshes', async () => {
	const bg = loadBackground({ fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) }) });
	await new Promise((r) => setTimeout(r, 20));
	delete bg.data.forcedRefreshAt;
	const first = plain(await bg.send({ type: 'REFRESH', source: 'auto' }, claudePage));
	assert.equal(first.reason, 'auth-failed');
	assert.equal(typeof bg.data.forcedRefreshAt, 'number');
	const second = plain(await bg.send({ type: 'REFRESH', source: 'auto' }, claudePage));
	assert.equal(second.reason, 'throttled');
});
