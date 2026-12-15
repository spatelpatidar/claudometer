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

	// Layout is driven by the strip's own width (container queries on the host), not the window's,
	// so it follows claude.ai's chat column when the window is resized, the sidebar opens or the
	// device is rotated. No script runs on resize.
	//
	//   row 1   [logo + name]                                        [token bar · count · cache timer]
	//   row 2   [session ======]   [weekly ======]   [paid model cap ======]   (equal columns)
	//
	// The same two rows are used on desktop, tablet and phone; only the number of columns in row 2
	// changes. The reset time in brackets, e.g. "1h 43m (12:20 PM)", is shown at every width: when a
	// bar is too tight it wraps onto a second line instead of hiding.
	//   narrow  (<= 400px) icon-only logo, session / weekly / model bars stacked full width
	//   tiny    (<= 280px) the token count gets a row of its own
	const STYLE = `
		:host { all: initial; display: block; container-type: inline-size; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
		.bar {
			--green: #22c55e; --amber: #f59e0b; --red: #ef4444; --brand: #D67A57;
			--text: #d6d3cd; --dim: #8f8b84; --track: rgba(255,255,255,0.10);
			display: grid; align-items: center; column-gap: 16px; row-gap: 6px;
			grid-template-columns: minmax(0, 1fr) auto;
			grid-template-areas: "brand tail" "usage usage";
			box-sizing: border-box; width: 100%; min-width: 0;
			padding: 0 6px 6px; font: 12px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif;
			color: var(--text);
		}
		.bar.light { --text: #3d3a35; --dim: #7a766f; --track: rgba(0,0,0,0.09); }
		.bar.stale > * { opacity: 0.6; }
		/* Session, weekly and the model cap share the row in equal columns, so the bars use the width. */
		.usage { grid-area: usage; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px 16px; align-items: start; min-width: 0; }
		/* How many columns depends on how many bars there are: 2 bars on a free plan, up to 6 on a paid one. */
		.usage[data-cols="1"] { grid-template-columns: minmax(0, 1fr); }
		.usage[data-cols="2"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		.usage > .note { grid-column: 1 / -1; white-space: normal; }
		.seg { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 6px; min-width: 0; white-space: nowrap; cursor: help; }
		.label, .reset, .note { color: var(--dim); }
		.note.waiting { opacity: 0.7; }
		.track { position: relative; flex: 1 1 48px; min-width: 32px; height: 4px; border-radius: 2px; background: var(--track); overflow: hidden; }
		.fill { display: block; height: 100%; border-radius: 2px; }
		.tick { position: absolute; top: 0; bottom: 0; width: 2px; margin-left: -1px; background: var(--text); }
		.pct { flex: none; font-weight: 600; font-variant-numeric: tabular-nums; }
		.reset { white-space: normal; }
		.brand { grid-area: brand; justify-self: start; display: inline-flex; align-items: center; gap: 6px; cursor: pointer; color: var(--dim); border-radius: 4px; }
		.brand svg { display: block; width: 16px; height: 16px; flex: none; }
		.brand:hover .brand-name { color: var(--text); }
		.brand:focus-visible { outline: 2px solid var(--brand); outline-offset: 1px; }
		/* The token count and cache timer. They wrap inside their own cell and never overlap. */
		::slotted([slot="tail"]) { grid-area: tail; justify-self: end; min-width: 0; max-width: 100%; text-align: right; }

		/* Small tablet windows: at most two bars side by side. */
		@container (max-width: 720px) {
			.usage[data-cols="3"] { grid-template-columns: repeat(2, minmax(0, 1fr)); }
		}

		/* Narrow (phones, small tablet windows): icon-only logo, bars stacked full width. */
		@container (max-width: 400px) {
			.brand-name { display: none; }
			.usage, .usage[data-cols="2"], .usage[data-cols="3"] { grid-template-columns: minmax(0, 1fr); }
		}

		/* Tiny: the token count gets a row of its own, under the logo. */
		@container (max-width: 280px) {
			.bar { grid-template-columns: minmax(0, 1fr); grid-template-areas: "brand" "tail" "usage"; }
			::slotted([slot="tail"]) { justify-self: start; text-align: left; }
		}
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
			this._caps = null;
			this.host = null;
			this.root = null;
			this.anchored = null;
			this.mounted = null; // null: not decided yet
			this.missingSince = 0;
			this.missingTimer = null;
			this.scheduled = false;
			this.noticeSeen = new Set();
			this.noticeResize =
				typeof ResizeObserver === 'function' ? new ResizeObserver(() => this._scheduleClear()) : null;
			// The chat box or its surroundings changed size (window resized, phone turned, sidebar opened).
			this.layoutResize =
				typeof ResizeObserver === 'function' ? new ResizeObserver(() => this._scheduleClear()) : null;
			this._watched = null;
			this._onWindowResize = () => this._scheduleClear();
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
			this.ticker = setInterval(() => {
				if (!this._alive()) return this.retire();
				this.render();
				this._scheduleClear();
			}, 30 * 1000);
			// Where claude.ai puts its own text moves with the screen size, without any change to the page.
			if (typeof addEventListener === 'function') addEventListener('resize', this._onWindowResize);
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
			// Replies carry no per-model numbers, so the strip keeps the last full reading to show in
			// between. Without it the model bars would disappear after every message.
			const u = this.extras.usage;
			if (u && u.source !== 'stream') {
				this._caps = { fable: u.fable, opus: u.opus, sonnet: u.sonnet, design: u.design };
			}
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
			this.layoutResize?.disconnect();
			this._watched = null;
			this._hideTip();
			this._tipEl?.remove();
			this._tipEl = null;
			if (typeof removeEventListener === 'function') removeEventListener('resize', this._onWindowResize);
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

		// A notice that claude.ai puts in the page flow right above the chat box (not inside it) stays
		// between the strip and the text field: the strip goes before the first of them.
		_isNotice(node) {
			return Boolean(node?.matches?.(NOTICE) || node?.querySelector?.(NOTICE));
		}

		_insertionPoint(target) {
			let ref = target;
			for (;;) {
				let prev = ref.previousElementSibling;
				if (prev === this.host) prev = prev.previousElementSibling;
				if (!prev || !this._isNotice(prev)) return ref;
				ref = prev;
			}
		}

		_mountBefore(target) {
			this._ensureHost();
			const ref = this._insertionPoint(target);
			const moved = this.host.nextElementSibling !== ref || this.host.parentElement !== ref.parentElement;
			if (moved) ref.parentElement.insertBefore(this.host, ref);
			this.anchored = target;
			this._watchLayout();
			if (moved || this.mounted !== true) {
				// After the move: the background comes from the new surroundings.
				this.render();
			}
			this._setMounted(true);
			this._scheduleClear();
		}

		_unmount() {
			this.host?.remove();
			this.anchored = null;
			this._clearNotice();
		}

		// claude.ai puts its own text over the strip's place, just above the text field: the usage-limit
		// notice, and on some phone layouts "Claude is AI and can make mistakes." too. The order on the
		// page has to be strip, then that text, then the text field.
		//
		// That text is found by what is on the screen, not by where it is in the page's markup: any text
		// that overlaps the rectangle the strip would have when not lifted. The strip is lifted with a
		// transform, which works wherever claude.ai anchors the text (a margin only helps when the text
		// does not move together with the strip).
		_overhang() {
			const box = this.anchored;
			const host = this.host;
			const out = { nodes: [], lift: 0 };
			if (!box?.isConnected || !host?.isConnected) return out;

			// where the strip sits when it is not lifted
			const cur = this._lift || 0;
			const hr = host.getBoundingClientRect();
			const nat = { top: hr.top + cur, bottom: hr.bottom + cur, left: hr.left, right: hr.right ?? hr.left + hr.width };
			if (!(hr.height > 0)) return out;

			const within = (node, outer) => {
				for (let n = node; n; n = n.parentElement) if (n === outer) return true;
				return false;
			};
			const ownText = (el) =>
				el.childNodes
					? [...el.childNodes].some((n) => n.nodeType === 3 && n.nodeValue.trim())
					: Boolean(el.textContent?.trim()) && ![...el.children].some((c) => c.textContent?.trim());
			const overlaps = (r) =>
				r.width > 0 &&
				r.height > 0 &&
				r.height <= 160 &&
				r.bottom > nat.top + 1 &&
				r.top < nat.bottom - 1 &&
				(r.left === undefined || (r.left < nat.right && (r.right ?? r.left + r.width) > nat.left));

			// Look through the chat box's surroundings, never through the conversation: the messages scroll
			// under this area and must not count. Climb while the container is still only a little taller
			// than the chat box, like the footer that holds the chat box and the text under it. (A fixed
			// limit would stop at a tall box, such as one holding a long pasted text.)
			const limit = Math.max(400, box.getBoundingClientRect().height + 260);
			let root = box;
			for (let i = 0; i < 4; i++) {
				const up = root.parentElement;
				if (!up || up === document.body || up.getBoundingClientRect().height > limit) break;
				root = up;
			}

			// The part of an element that is really on screen. A long text in a scrolling editor keeps its
			// earlier lines in the page, scrolled out of view above the box: they are cut off by the editor
			// and cannot overlap anything, whatever their rectangles say.
			const visibleRect = (node) => {
				const r = node.getBoundingClientRect();
				const v = { top: r.top, bottom: r.bottom, left: r.left, right: r.right ?? r.left + r.width };
				for (let a = node.parentElement; a && a !== document.documentElement; a = a.parentElement) {
					const cs = getComputedStyle(a);
					if (!/(auto|scroll|hidden|clip)/.test(`${cs.overflowX} ${cs.overflowY}`)) continue;
					const ar = a.getBoundingClientRect();
					v.top = Math.max(v.top, ar.top);
					v.bottom = Math.min(v.bottom, ar.bottom);
					if (Number.isFinite(ar.left) && Number.isFinite(v.left)) {
						v.left = Math.max(v.left, ar.left);
						v.right = Math.min(v.right, ar.right ?? ar.left + ar.width);
					}
				}
				v.width = v.right - v.left;
				v.height = v.bottom - v.top;
				return v;
			};
			let budget = 1500;
			let top = Infinity;
			const walk = (el) => {
				for (const child of el.children || []) {
					if (budget-- <= 0) return;
					if (child === host || child.hidden) continue;
					if (ownText(child)) {
						const raw = child.getBoundingClientRect();
						const seen = overlaps(raw) ? visibleRect(child) : null;
						if (seen && overlaps(seen)) {
							// take the whole small banner the text is in, not just the text
							let outer = child;
							for (let up = child.parentElement; up && up !== root.parentElement; up = up.parentElement) {
								const ur = up.getBoundingClientRect();
								if (within(host, up) || within(box, up) || ur.height > 160 || !(ur.height > 0) || !overlaps(ur)) break;
								outer = up;
							}
							out.nodes.push(outer);
							top = Math.min(top, outer === child ? seen.top : outer.getBoundingClientRect().top);
						}
					}
					walk(child);
				}
			};
			walk(root);
			if (out.nodes.length) out.lift = Math.min(240, Math.max(0, Math.ceil(nat.bottom - top) + 2));
			return out;
		}

		_watchLayout() {
			if (!this.layoutResize || !this.anchored) return;
			const parent = this.anchored.parentElement;
			if (this._watched?.box === this.anchored && this._watched?.parent === parent) return;
			this.layoutResize.disconnect();
			this.layoutResize.observe(this.anchored);
			if (parent) this.layoutResize.observe(parent);
			if (this.host) this.layoutResize.observe(this.host);
			this._watched = { box: this.anchored, parent };
		}

		// Looking at the screen is not free, and the page changes a lot while a reply streams in, so
		// the checks that come from page changes are folded into one per frame.
		_scheduleClear() {
			if (typeof requestAnimationFrame !== 'function') return this._clearNotice();
			if (this._clearQueued) return;
			this._clearQueued = true;
			requestAnimationFrame(() => {
				this._clearQueued = false;
				if (this.host) this._clearNotice();
			});
		}

		_clearNotice() {
			const { nodes, lift } = this._overhang();
			for (const node of this.noticeSeen) if (!nodes.includes(node)) this.noticeResize?.unobserve(node);
			for (const node of nodes) if (!this.noticeSeen.has(node)) this.noticeResize?.observe(node);
			this.noticeSeen = new Set(nodes);
			if (!this.host) return;
			this._lift = lift;
			const want = lift ? `translateY(-${lift}px)` : '';
			if (this.host.style.transform !== want) this.host.style.transform = want;
			if (this.host.style.marginBottom) this.host.style.marginBottom = '';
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

		// Hovering (or long-pressing on a phone) shows the same card as the token counter, not the browser's
		// plain tooltip: the app name with its icon, a bold headline, then one short line per fact. The
		// card uses the same classes as the token counter's, so it looks the same and needs no styles of
		// its own. One card is shared by every element of the strip. It lives in the page, not in the
		// strip's shadow tree, so the page's tooltip styles apply and nothing clips it.
		_card() {
			if (this._tipEl?.isConnected) return this._tipEl;
			const B = CC.BRAND || {};
			const tip = el('div', 'bg-bg-500 text-text-000 cc-tooltip');
			const head = el('div', 'cc-tipHead');
			const icon = svg('svg', { viewBox: '0 0 20 20', 'aria-hidden': 'true', class: 'cc-tipIcon' });
			icon.append(
				svg('rect', { width: 20, height: 20, rx: 4.6, fill: B.TILE }),
				svg('circle', { cx: 10, cy: 10, r: 6.63, fill: 'none', stroke: B.TRACK, 'stroke-width': B.RING_WIDTH }),
				svg('path', { d: B.ARC, fill: 'none', stroke: B.COLOR, 'stroke-width': B.RING_WIDTH, 'stroke-linecap': 'round' }),
				svg('path', { d: B.STAR, fill: B.COLOR, transform: `translate(10 10) scale(${B.STAR_SCALE}) translate(-12 -12)` })
			);
			head.append(icon, el('span', null, B.NAME || 'Claudometer'));
			tip.append(head);
			document.body.appendChild(tip);
			this._tipEl = tip;
			return tip;
		}

		_showTip(node, title, lines) {
			const tip = this._card();
			for (const old of Array.from(tip.children).slice(1)) old.remove();
			if (title) tip.append(el('div', 'cc-tipTitle', title));
			for (const line of lines) if (String(line).trim()) tip.append(el('div', 'cc-tipLine', line));

			const rect = node.getBoundingClientRect();
			tip.style.opacity = '1';
			const tipRect = tip.getBoundingClientRect();
			const vw = typeof innerWidth === 'number' ? innerWidth : 1000;
			let left = rect.left + rect.width / 2;
			if (left + tipRect.width / 2 > vw) left = vw - tipRect.width / 2 - 10;
			if (left - tipRect.width / 2 < 0) left = tipRect.width / 2 + 10;
			// Above the whole strip, so the card never covers its logo or the token counter; below the bar
			// when there is no room above.
			const stripTop = this.host?.getBoundingClientRect?.().top;
			let top = Math.min(rect.top, Number.isFinite(stripTop) ? stripTop : rect.top) - tipRect.height - 8;
			if (top < 10) top = rect.bottom + 10;
			tip.style.left = `${left}px`;
			tip.style.top = `${top}px`;
			tip.style.transform = 'translateX(-50%)';
		}

		_hideTip() {
			clearTimeout(this._tipTimer);
			if (this._tipEl) this._tipEl.style.opacity = '0';
		}

		_bindTip(node, title, lines = []) {
			const show = () => this._showTip(node, title, lines);
			let press;
			node.addEventListener('pointerenter', (e) => {
				if (e.pointerType === 'mouse') show();
			});
			node.addEventListener('pointerleave', (e) => {
				if (e.pointerType === 'mouse') this._hideTip();
			});
			// phones and pens: press and hold, the card goes away by itself
			node.addEventListener('pointerdown', (e) => {
				if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
				clearTimeout(press);
				press = setTimeout(() => {
					show();
					this._tipTimer = setTimeout(() => this._hideTip(), 3000);
				}, 500);
			});
			node.addEventListener('pointerup', () => clearTimeout(press));
			node.addEventListener('pointercancel', () => {
				clearTimeout(press);
				this._hideTip();
			});
		}

		_brand() {
			const node = el('span', 'brand');
			const title = 'Claudometer: open details';
			this._bindTip(node, 'Open details');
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
		// What the strip shows for the per-model weekly caps.
		//   Paid plans: a bar for every cap, used or not (a cap with no reading yet is 0% and says so).
		//   Free plan, or a plan the strip cannot tell: unchanged, only the tightest cap that has
		//   reached the warning level (and replies on the Free plan carry none).
		_modelCaps(weekly) {
			const x = this.extras;
			const plan = x.plan?.label;
			if (!plan || plan === 'Free') {
				const cap = x.usage?.source !== 'stream' ? this._tightestCap(weekly) : null;
				return cap ? [cap] : [];
			}
			const usage = x.usage?.source !== 'stream' ? x.usage : this._caps;
			if (!usage) return [];
			const names = {
				fable: msg('fableWeekly'),
				opus: msg('opusWeekly'),
				sonnet: msg('sonnetWeekly'),
				design: 'Claude Design'
			};
			return Object.entries(names).map(([key, label]) => {
				const raw = usage[key];
				const unused = !raw || !Number.isFinite(raw.percentage);
				const b = unused ? { percentage: 0, resetTime: null } : (bucket(raw) ?? { percentage: 0, resetTime: null });
				return { label, b: { ...b, resetTime: unused ? null : (b.resetTime ?? weekly?.resetTime ?? null) }, unused };
			});
		}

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
			const extraLines = [];
			const notes = [];
			const forecast = this._forecastFor(session, now);
			if (forecast) {
				extraLines.push(msg('forecastLine', clock(forecast.eta), clock(forecast.reset)));
				// always shown when there is a forecast, however far away: "limit ~12:08 PM (39m)"
				const note = el('span', 'note', msg('barForecastShort', clock(forecast.eta)));
				note.append(el('span', 'clock', ` (${until(forecast.eta)})`));
				notes.push(note);
			}
			const left = this._msgLeftFor(session, now);
			if (left) {
				notes.push(el('span', 'note', msg('msgsLeft', left.n)));
				extraLines.push(`${msg('msgsLeft', left.n)}: ${msg('msgsLeftTitle', left.basedOn)}`);
			}
			// The card always has the same lines, in the same order: when the worker has no forecast or
			// messages-left estimate yet (a new session has no history, and so does a free account before
			// its first reply), the card says so instead of leaving the line out. These only go in the card,
			// not in the bar, and only while the session is not full.
			// The same two notes sit under the bar, as short placeholders ("limit ~?", "≈ ? msgs left"),
			// so the bar looks the same with and without data and the card explains them.
			if (Number(session?.percentage) < 100) {
				if (!forecast) {
					extraLines.unshift(msg('forecastWaiting'));
					notes.unshift(el('span', 'note waiting', msg('barForecastWaiting')));
				}
				if (!left) {
					extraLines.push(msg('msgsLeftWaiting'));
					notes.push(el('span', 'note waiting', msg('msgsLeftWaitingShort')));
				}
			}
			return { extraLines, notes };
		}

		_segment(label, b, { withClock = false, extraLines = [], notes = [], pace = null } = {}) {
			const pct = Math.min(100, Math.max(0, Math.round(b.percentage)));
			const reset = b.resetTime ? until(b.resetTime) : '';
			const seg = el('span', 'seg');
			// What the hover card says: the reading first, then what is known about this bar.
			const head = reset ? msg('barTitleReset', label, pct, countdown(b.resetTime)) : msg('barTitle', label, pct);
			const lines = [...extraLines];
			if (pace !== null) lines.push(paceTitle(b, pace));
			this._bindTip(seg, head, lines);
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
			// The bars are replaced below, so a card for one of them would be left hanging.
			this._hideTip();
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
			// Everything that is not the brand or the token count lives in one cell, so the grid
			// can place it as a whole.
			const usage = el('div', 'usage');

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
						// the weekly reset time is always shown too, so nobody has to hover for it
						withClock: true,
						pace: evenPace(weekly, WEEKLY_SPAN_MS)
					});
					if (spent) segs.unshift(seg);
					else segs.push(seg);
				}
				usage.append(...segs);
				if (stale) usage.append(el('span', 'note', msg('barStale')));
				const caps = this._modelCaps(weekly);
				if (caps.length) {
					const notes = (c) => (c.unused ? [el('span', 'note', msg('notYetUsed'))] : []);
					let anchor = [...usage.querySelectorAll('.seg')].pop();
					for (const c of caps) {
						const seg = this._segment(c.label, c.b, { notes: notes(c), extraLines: c.unused ? [msg('notYetUsed')] : [] });
						anchor.after(seg);
						anchor = seg;
					}
				}
			} else {
				usage.append(el('span', 'note', free ? msg('barFreeWaiting') : msg('barNotLoaded')));
			}
			const bars = usage.querySelectorAll('.seg').length;
			usage.setAttribute('data-cols', String(bars <= 3 ? Math.max(1, bars) : bars === 4 ? 2 : 3));
			bar.append(usage);

			const tail = el('slot');
			tail.name = 'tail';
			bar.append(tail);
			this.root.replaceChildren(el('style', null, STYLE), bar);
		}
	}

	CC.strip = { supported: true, UsageStrip };
})();
