// Usage strip: a slim bar right above claude.ai's chat box with the session and weekly limits,
// pace marker, per-model caps, forecast and messages left. Drawn in a closed shadow root so
// claude.ai's styles cannot leak in and ours cannot leak out.
//
// The numbers come from Claudometer's own usage reading (setUsage). The background worker adds
// the per-model caps, the forecast and the estimate (setExtras).
//
// Adapted from Claude Monitor (https://github.com/claude-monitor/claude-monitor-browser-extension),
// MIT License, Copyright (c) Digital Advanced Solutions.
(() => {
	'use strict';

	const CC = (globalThis.Claudometer = globalThis.Claudometer || {});

	const SUPPORTED =
		typeof Element === 'function' &&
		typeof Element.prototype.attachShadow === 'function' &&
		typeof chrome !== 'undefined' &&
		!!chrome.i18n?.getMessage;

	if (!SUPPORTED) {
		CC.strip = { supported: false };
		return;
	}

	const HOST_ID = 'claudometer-usage-strip';
	const FETCH_FAIL_STALE = 2; // matches FETCH_FAIL_STALE in background.js
	const WARN_AT_DEFAULT = 80; // matches NOTIF_DEFAULTS.warnAt in background.js
	const SAME_WINDOW_MS = 60 * 1000;
	const FORECAST_MAX_AGE_MS = 30 * 60 * 1000;
	const FORECAST_SHORT_MS = 60 * 60 * 1000;
	const SESSION_SPAN_MS = 5 * 60 * 60 * 1000;
	const WEEKLY_SPAN_MS = 7 * 24 * 60 * 60 * 1000;
	const PACE_AHEAD_FROM = 25; // % of the window gone
	const NOTICE = '[data-alert-band-wrapper]';
	// Without an anchor for this long, the caller shows its fallback bars instead.
	const MISSING_GRACE_MS = 5000;

	const UI_LANG = chrome.i18n.getUILanguage?.() || 'en';
	const UI_BASES = ['es', 'de', 'fr', 'it', 'ja', 'ko'];
	const LOCALE = UI_LANG === 'pt-BR' || UI_BASES.includes(UI_LANG.split('-')[0]) ? UI_LANG : 'en-US';

	function msg(key, ...subs) {
		try {
			return chrome.i18n.getMessage(key, subs.map(String)) || key;
		} catch {
			return key;
		}
	}

	function colorFor(pct) {
		if (pct < 50) return 'var(--green)';
		if (pct < 80) return 'var(--amber)';
		return 'var(--red)';
	}

	function until(epochMs) {
		const diff = epochMs - Date.now();
		if (!(diff > 0)) return '';
		const min = Math.floor(diff / 60000);
		const d = Math.floor(min / 1440);
		const h = Math.floor((min % 1440) / 60);
		const m = min % 60;
		if (d > 0) return msg('durDH', d, h);
		if (h > 0) return msg('durHM', h, m);
		return msg('durM', m);
	}

	// 16:40 today, "Thu 14:00" on another day.
	function clock(epochMs) {
		const d = new Date(epochMs);
		const time = d.toLocaleTimeString(LOCALE, { hour: 'numeric', minute: '2-digit' });
		return d.toDateString() === new Date().toDateString()
			? time
			: `${d.toLocaleDateString(LOCALE, { weekday: 'short' })} ${time}`;
	}

	function countdown(epochMs) {
		const left = until(epochMs);
		return left ? `${left} (${clock(epochMs)})` : '';
	}

	// A window that has already reset shows 0% until the next reading, not the old figure.
	function bucket(b) {
		if (!b || !Number.isFinite(b.percentage)) return null;
		if (b.resetTime && b.resetTime <= Date.now()) return { percentage: 0, resetTime: null };
		return b;
	}

	function evenPace(b, spanMs) {
		const reset = Number(b?.resetTime);
		const now = Date.now();
		if (!Number.isFinite(reset) || reset <= now) return null;
		const gone = 1 - (reset - now) / spanMs;
		return gone >= 0 ? Math.min(1, gone) * 100 : null;
	}

	function paceTitle(b, even) {
		const by = Math.round(even);
		const pct = Number(b.percentage);
		if (even >= PACE_AHEAD_FROM && pct < 100) return msg(pct > by ? 'paceAhead' : 'paceWithin', by);
		return msg('paceEven', by);
	}

	function isDark() {
		const bg = getComputedStyle(document.body).backgroundColor.match(/\d+/g);
		if (!bg) return true;
		const [r, g, b] = bg.map(Number);
		return 0.299 * r + 0.587 * g + 0.114 * b < 128;
	}

	function el(tag, className, text) {
		const node = document.createElement(tag);
		if (className) node.className = className;
		if (text !== undefined) node.textContent = text;
		return node;
	}

	function svg(tag, attrs) {
		const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
		for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
		return node;
	}

	const STYLE = `
		:host { all: initial; display: block; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
		.bar {
			--green: #22c55e; --amber: #f59e0b; --red: #ef4444; --brand: #D67A57;
			--text: #d6d3cd; --dim: #8f8b84; --track: rgba(255,255,255,0.10);
			display: flex; align-items: center; gap: 16px; flex-wrap: wrap;
			padding: 0 6px 6px; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
			color: var(--text);
		}
		.bar.light { --text: #3d3a35; --dim: #7a766f; --track: rgba(0,0,0,0.09); }
		.bar.stale > * { opacity: 0.6; }
		.seg { display: inline-flex; align-items: center; gap: 6px; white-space: nowrap; }
		.label, .reset, .note { color: var(--dim); }
		.track { position: relative; width: 56px; height: 4px; border-radius: 2px; background: var(--track); overflow: hidden; }
		.fill { display: block; height: 100%; border-radius: 2px; }
		.tick { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--text); }
		.pct { font-weight: 600; font-variant-numeric: tabular-nums; }
		.brand { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; color: var(--dim); border-radius: 4px; }
		.brand svg { display: block; width: 16px; height: 16px; flex: none; }
		.brand:hover .brand-name { color: var(--text); }
		.bar.tight .clock { display: none; }
		/* The token count and cache timer, when the page has no title to put them under. */
		::slotted([slot="tail"]) { margin-left: auto; }
		.bar.notail ::slotted([slot="tail"]) { display: none; }
		.brand:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
		@media (max-width: 900px) { .brand-name { display: none; } }
		@media (max-width: 520px) { .reset { display: none; } }
	`;

	class UsageStrip {
		/**
		 * @param {{onMountChange?: (mounted: boolean) => void}} [opts]
		 *   onMountChange: true once the strip sits above the chat box; false when the chat box
		 *   cannot be found for a few seconds, so the caller can show its own bars instead.
		 */
		constructor({ onMountChange } = {}) {
			this.onMountChange = onMountChange || (() => {});
			this.usage = { session: null, weekly: null };
			this.extras = {};
			this.host = null;
			this.root = null;
			this.anchored = null;
			this.mounted = null; // null: not decided yet
			this.missingSince = 0;
			this.missingTimer = null;
			this.scheduled = false;
			this.noticeSeen = null;
			this.noticeResize =
				typeof ResizeObserver === 'function' ? new ResizeObserver(() => this._clearNotice()) : null;
			this.observer = null;
			this.ticker = null;
		}

		start() {
			if (this.observer) return;
			this.observer = new MutationObserver(() => {
				if (this.scheduled) return;
				this.scheduled = true;
				setTimeout(() => {
					this.scheduled = false;
					this._ensureMounted();
				}, 50);
			});
			this.observer.observe(document.documentElement, { childList: true, subtree: true });
			// Countdowns tick without new data.
			this.ticker = setInterval(() => (this._alive() ? this.render() : this.retire()), 30 * 1000);
			this._ensureMounted();
		}

		/** @param {{session: ?{percentage:number,resetTime:?number}, weekly: ?{percentage:number,resetTime:?number}}} usage */
		setUsage(usage) {
			this.usage = usage || { session: null, weekly: null };
			this.render();
		}

		/** @param {{usage?:object, forecast?:object, msgLeft?:object, plan?:object, authBackoff?:object, fetchFailures?:object, warnAt?:number, paceMarker?:boolean}} extras */
		setExtras(extras) {
			this.extras = extras || {};
			this.render();
		}

		_alive() {
			try {
				return Boolean(chrome.runtime?.id);
			} catch {
				return false;
			}
		}

		// The extension was updated or removed underneath this page: remove the strip and stop.
		retire() {
			this.observer?.disconnect();
			this.observer = null;
			clearInterval(this.ticker);
			clearTimeout(this.missingTimer);
			this.noticeResize?.disconnect();
			this._unmount();
		}

		// Claude's chat box, most specific first. The strip goes right before its fieldset.
		_anchor() {
			const input = document.querySelector('[data-testid="chat-input"]');
			const chat = input?.closest('fieldset');
			if (chat) return chat;
			const code = document.querySelector('[data-testid="code-prompt-input"]')?.closest('.epitaxy-prompt');
			if (code) return code;
			const box = input?.closest('[data-cds="ChatComposer"], .bg-surface-3, form');
			if (box) return box;
			for (const node of document.querySelectorAll('[contenteditable="true"][role="textbox"], .ProseMirror')) {
				const container = node.closest('fieldset, form');
				if (!container || node.offsetParent === null) continue;
				const top = node.getBoundingClientRect().top;
				if (top >= innerHeight / 2 && top < innerHeight) return container;
			}
			return null;
		}

		_ensureHost() {
			if (this.host) return;
			this.host = document.createElement('div');
			this.host.id = HOST_ID;
			this.root = this.host.attachShadow({ mode: 'closed' });
		}

		_setMounted(mounted) {
			if (this.mounted === mounted) return;
			this.mounted = mounted;
			try {
				this.onMountChange(mounted);
			} catch {
				// a failing callback must not stop the strip
			}
		}

		_ensureMounted() {
			if (!this._alive()) {
				this.retire();
				return;
			}
			for (const node of document.querySelectorAll(`#${HOST_ID}`)) {
				if (node !== this.host) node.style.setProperty('display', 'none', 'important');
			}
			const target = this._anchor();
			if (target?.parentElement) {
				this.missingSince = 0;
				clearTimeout(this.missingTimer);
				this._mountBefore(target);
				return;
			}
			this._unmount();
			if (!this.missingSince) {
				this.missingSince = Date.now();
				clearTimeout(this.missingTimer);
				this.missingTimer = setTimeout(() => this._ensureMounted(), MISSING_GRACE_MS + 50);
			}
			if (Date.now() - this.missingSince >= MISSING_GRACE_MS) this._setMounted(false);
		}

		_mountBefore(target) {
			this._ensureHost();
			const moved = this.host.nextElementSibling !== target || this.host.parentElement !== target.parentElement;
			if (moved) target.parentElement.insertBefore(this.host, target);
			this.anchored = target;
			if (moved || this.mounted !== true) {
				// After the move: the background comes from the new surroundings.
				this.render();
			}
			this._setMounted(true);
			this._clearNotice();
		}

		_unmount() {
			this.host?.remove();
			this.anchored = null;
			this._clearNotice();
		}

		// Near a limit claude.ai shows a notice that hangs from the top of the chat box and grows
		// upward, right over the strip. While it is there the strip clears it with a bottom margin.
		_clearNotice() {
			const notice = this.anchored?.isConnected ? this.anchored.querySelector(NOTICE) : null;
			if (notice !== this.noticeSeen) {
				if (this.noticeSeen) this.noticeResize?.unobserve(this.noticeSeen);
				if (notice) this.noticeResize?.observe(notice);
				this.noticeSeen = notice;
			}
			if (!this.host) return;
			const r = notice && !notice.hidden ? notice.getBoundingClientRect() : null;
			const lift =
				r && r.height > 0 && r.bottom <= this.anchored.getBoundingClientRect().top + 2 ? Math.ceil(r.height) : 0;
			const want = lift ? `${lift}px` : '';
			if (this.host.style.marginBottom !== want) this.host.style.marginBottom = want;
		}

		// Background of the nearest real surface: the strip sits in claude.ai's transparent footer,
		// so chat text scrolling under it would show through.
		_pageBg() {
			for (let node = this.host.parentElement; node; node = node.parentElement) {
				const c = getComputedStyle(node).backgroundColor;
				if (c && c !== 'transparent' && !/^rgba\(.*,\s*0\)$|\/\s*0\)$/.test(c)) return c;
			}
			return '';
		}

		_brand() {
			const node = el('span', 'brand');
			const title = 'Claudometer: open details';
			node.title = title;
			node.setAttribute('role', 'button');
			node.setAttribute('tabindex', '0');
			node.setAttribute('aria-label', title);
			const B = CC.BRAND;
			const icon = svg('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true' });
			icon.append(
				svg('rect', { width: 20, height: 20, rx: 4.6, fill: B.TILE, stroke: 'rgba(0,0,0,0.12)', 'stroke-width': 0.6 }),
				svg('circle', { cx: 10, cy: 10, r: 6.63, fill: 'none', stroke: B.TRACK, 'stroke-width': B.RING_WIDTH }),
				svg('path', { d: B.ARC, fill: 'none', stroke: B.COLOR, 'stroke-width': B.RING_WIDTH, 'stroke-linecap': 'round' }),
				svg('path', { d: B.STAR, fill: B.COLOR, transform: `translate(10 10) scale(${B.STAR_SCALE}) translate(-12 -12)` })
			);
			node.append(icon, el('span', 'brand-name', 'Claudometer'));
			const open = () => {
				try {
					chrome.runtime.sendMessage({ type: 'OPEN_DETAILS' }, () => void chrome.runtime.lastError);
				} catch {
					// extension reloaded underneath this page
				}
			};
			node.addEventListener('click', open);
			node.addEventListener('keydown', (e) => {
				if (e.key === 'Enter' || e.key === ' ') {
					e.preventDefault();
					open();
				}
			});
			return node;
		}

		// A per-model cap gets its own segment once it is the tightest weekly window: at or past the
		// warning threshold and fuller than the weekly limit.
		_tightestCap(weekly) {
			const usage = this.extras.usage;
			const raw = Math.round(Number(this.extras.warnAt));
			const warnAt = Number.isFinite(raw) ? Math.min(100, Math.max(1, raw)) : WARN_AT_DEFAULT;
			const names = {
				fable: msg('fableWeekly'),
				opus: msg('opusWeekly'),
				sonnet: msg('sonnetWeekly'),
				design: 'Claude Design'
			};
			let best = null;
			for (const [key, label] of Object.entries(names)) {
				const b = usage?.[key];
				if (!b || !Number.isFinite(b.percentage)) continue;
				if (b.percentage < warnAt || b.percentage <= (weekly?.percentage ?? -1)) continue;
				if (b.resetTime && b.resetTime <= Date.now()) continue;
				if (!best || b.percentage > best.b.percentage) {
					best = { label, b: { ...b, resetTime: b.resetTime ?? weekly?.resetTime ?? null } };
				}
			}
			return best;
		}

		_forecastFor(session, now) {
			const forecast = this.extras.forecast;
			const f = forecast?.session;
			if (!f || !session?.resetTime || !(forecast.at > now - FORECAST_MAX_AGE_MS)) return null;
			if (!(f.eta > now && f.eta < f.reset) || !(Math.abs(f.reset - session.resetTime) <= SAME_WINDOW_MS)) return null;
			return f;
		}

		_msgLeftFor(session, now) {
			const left = this.extras.msgLeft;
			if (!left || !(session?.resetTime > now) || !(left.n >= 1)) return null;
			return Math.abs(left.reset - session.resetTime) <= SAME_WINDOW_MS ? left : null;
		}

		_sessionExtras(session) {
			const now = Date.now();
			let extraTitle = '';
			const notes = [];
			const forecast = this._forecastFor(session, now);
			if (forecast) {
				extraTitle = `\n${msg('forecastLine', clock(forecast.eta), clock(forecast.reset))}`;
				if (forecast.eta - now <= FORECAST_SHORT_MS) {
					const note = el('span', 'note', msg('barForecastShort', clock(forecast.eta)));
					note.append(el('span', 'clock', ` (${until(forecast.eta)})`));
					notes.push(note);
				}
			}
			const left = this._msgLeftFor(session, now);
			if (left) {
				const note = el('span', 'note', msg('msgsLeft', left.n));
				note.title = msg('msgsLeftTitle', left.basedOn);
				notes.push(note);
			}
			return { extraTitle, notes };
		}

		_segment(label, b, { withClock = false, extraTitle = '', notes = [], pace = null } = {}) {
			const pct = Math.min(100, Math.max(0, Math.round(b.percentage)));
			const reset = b.resetTime ? until(b.resetTime) : '';
			const seg = el('span', 'seg');
			const paceLine = pace === null ? '' : `\n${paceTitle(b, pace)}`;
			seg.title =
				(reset ? msg('barTitleReset', label, pct, countdown(b.resetTime)) : msg('barTitle', label, pct)) +
				extraTitle +
				paceLine;
			const track = el('span', 'track');
			const fill = el('span', 'fill');
			fill.style.width = `${pct}%`;
			fill.style.background = colorFor(pct);
			track.append(fill);
			if (pace !== null && this.extras.paceMarker !== false) {
				const tick = el('span', 'tick');
				tick.style.left = `${pace}%`;
				track.append(tick);
			}
			const pctEl = el('span', 'pct', `${pct}%`);
			pctEl.style.color = colorFor(pct);
			seg.append(el('span', 'label', label), track, pctEl);
			if (reset) {
				const resetEl = el('span', 'reset', reset);
				if (withClock) resetEl.append(el('span', 'clock', ` (${clock(b.resetTime)})`));
				seg.append(resetEl);
			}
			seg.append(...notes);
			return seg;
		}

		render() {
			if (!this.root || !this.host?.isConnected) return;
			const session = bucket(this.usage.session);
			const weekly = bucket(this.usage.weekly);
			const x = this.extras;
			const stale = Boolean(x.authBackoff?.fails > 0) || (x.fetchFailures?.count ?? 0) >= FETCH_FAIL_STALE;
			const free = x.plan?.label === 'Free';

			const bar = el('div', `bar${isDark() ? '' : ' light'}${stale ? ' stale' : ''}`);
			bar.style.background = this._pageBg();
			bar.setAttribute('role', 'status');
			bar.setAttribute('aria-label', msg('barAria'));
			bar.append(this._brand());

			if (session || weekly) {
				// A spent weekly limit blocks every chat until it resets: it goes first, with the clock
				// of its reset, and the session drops its clock, forecast and messages left.
				const spent = (weekly?.percentage ?? 0) >= 100;
				const segs = [];
				if (session) {
					segs.push(
						this._segment(msg('sparkSession'), session, {
							withClock: !spent,
							pace: evenPace(session, SESSION_SPAN_MS),
							...(spent ? {} : this._sessionExtras(session))
						})
					);
				}
				if (weekly) {
					const seg = this._segment(msg('sparkWeekly'), weekly, {
						withClock: spent,
						pace: evenPace(weekly, WEEKLY_SPAN_MS)
					});
					if (spent) segs.unshift(seg);
					else segs.push(seg);
				}
				bar.append(...segs);
				if (stale) bar.append(el('span', 'note', msg('barStale')));
				// Replies on the Free plan carry no per-model caps.
				const cap = x.usage?.source !== 'stream' ? this._tightestCap(weekly) : null;
				if (cap) [...bar.querySelectorAll('.seg')].pop().after(this._segment(cap.label, cap.b));
			} else {
				bar.append(el('span', 'note', free ? msg('barFreeWaiting') : msg('barNotLoaded')));
			}

			const tail = el('slot');
			tail.name = 'tail';
			bar.append(tail);
			this.root.replaceChildren(el('style', null, STYLE), bar);
			this._fitClocks(bar);
		}

		// A second line pushes claude.ai's chat up, so the clocks in brackets go first.
		_fitClocks(bar) {
			const tail = [...(this.host?.querySelectorAll(':scope > [slot="tail"]') || [])];
			if (!bar.querySelector('.clock') && tail.length === 0) return;
			const oneLine = () => {
				const tops = [...bar.children, ...tail]
					.map((n) => n.getBoundingClientRect())
					.filter((r) => r.width > 0)
					.map((r) => r.top);
				return tops.every((top) => top < tops[0] + 8);
			};
			if (oneLine()) return;
			bar.classList.add('tight');
			if (oneLine()) return;
			bar.classList.remove('tight');
			// Still two lines: the token count gives way, the usage bars stay.
			if (tail.length) bar.classList.add('notail');
		}
	}

	CC.strip = { supported: true, UsageStrip };
})();
