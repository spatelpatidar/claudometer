'use strict';

// A small DOM with shadow roots, enough for src/content/strip.js. Selectors: comma lists of
// compound selectors made of a tag, #id, .class and [attr] / [attr="value"].

class FakeNode {
	constructor(tag, doc) {
		this.tagName = tag.toUpperCase();
		this.ownerDocument = doc;
		this.children = [];
		this.parentElement = null;
		this.attrs = {};
		this.listeners = {};
		this.classes = new Set();
		this.hidden = false;
		this.offsetParent = {};
		this._text = '';
		this.box = { top: 0, bottom: 0, height: 0, width: 40 };
		this.styleProps = {};
		const self = this;
		this.style = new Proxy(this.styleProps, {
			get(t, k) {
				if (k === 'setProperty') return (name, value) => (t[name] = value);
				if (k === 'cssText') return '';
				return t[k] ?? '';
			},
			set(t, k, v) {
				t[k] = v;
				return true;
			}
		});
		this.classList = {
			add: (...c) => c.forEach((x) => self.classes.add(x)),
			remove: (...c) => c.forEach((x) => self.classes.delete(x)),
			contains: (c) => self.classes.has(c),
			toggle: (c, on) => (on === undefined ? !self.classes.delete(c) && self.classes.add(c) : on ? self.classes.add(c) : self.classes.delete(c))
		};
	}

	get id() {
		return this.attrs.id || '';
	}
	set id(v) {
		this.attrs.id = v;
	}
	get className() {
		return [...this.classes].join(' ');
	}
	set className(v) {
		this.classes = new Set(String(v).split(/\s+/).filter(Boolean));
	}
	get title() {
		return this.attrs.title || '';
	}
	set title(v) {
		this.attrs.title = v;
	}
	get type() {
		return this.attrs.type || '';
	}
	set type(v) {
		this.attrs.type = v;
	}
	get textContent() {
		return this._text + this.children.map((c) => (c instanceof FakeText ? c.data : c.textContent)).join('');
	}
	set textContent(v) {
		this._text = String(v);
		this.children = [];
	}
	get isConnected() {
		let n = this;
		while (n) {
			if (n === this.ownerDocument.documentElement) return true;
			n = n.parentElement || n.shadowHost || null;
		}
		return false;
	}
	get nextElementSibling() {
		const sibs = this.parentElement?.children;
		return sibs ? sibs[sibs.indexOf(this) + 1] || null : null;
	}
	get previousElementSibling() {
		const sibs = this.parentElement?.children;
		return sibs ? sibs[sibs.indexOf(this) - 1] || null : null;
	}

	setAttribute(k, v) {
		this.attrs[k] = String(v);
	}
	getAttribute(k) {
		return k in this.attrs ? this.attrs[k] : null;
	}
	removeAttribute(k) {
		delete this.attrs[k];
	}
	addEventListener(type, fn) {
		(this.listeners[type] ||= []).push(fn);
	}
	dispatch(type, init = {}) {
		for (const fn of this.listeners[type] || []) fn({ type, preventDefault() {}, ...init });
	}
	click() {
		this.dispatch('click');
	}
	getBoundingClientRect() {
		return this.box;
	}

	_adopt(child) {
		if (child.parentElement) child.parentElement.children = child.parentElement.children.filter((c) => c !== child);
		child.parentElement = this;
	}
	append(...nodes) {
		for (const n of nodes) {
			if (typeof n === 'string') {
				this.children.push(new FakeText(n));
				continue;
			}
			this._adopt(n);
			this.children.push(n);
		}
	}
	appendChild(n) {
		this.append(n);
		return n;
	}
	replaceChildren(...nodes) {
		this.children.forEach((c) => (c.parentElement = null));
		this.children = [];
		this._text = '';
		this.append(...nodes);
	}
	insertBefore(node, ref) {
		this._adopt(node);
		const i = ref ? this.children.indexOf(ref) : -1;
		if (i === -1) this.children.push(node);
		else this.children.splice(i, 0, node);
		return node;
	}
	after(...nodes) {
		const parent = this.parentElement;
		let i = parent.children.indexOf(this) + 1;
		for (const n of nodes) {
			parent._adopt(n);
			i = parent.children.indexOf(this) + 1;
			parent.children.splice(i, 0, n);
		}
	}
	remove() {
		if (!this.parentElement) return;
		this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
		this.parentElement = null;
	}
	attachShadow() {
		const root = new FakeNode('#shadow-root', this.ownerDocument);
		root.shadowHost = this;
		this.shadow = root;
		return root;
	}

	matches(selector) {
		return selector.split(',').some((part) => matchCompound(this, part.trim()));
	}
	closest(selector) {
		for (let n = this; n; n = n.parentElement) if (n instanceof FakeNode && n.matches(selector)) return n;
		return null;
	}
	querySelectorAll(selector) {
		const out = [];
		const visit = (n) => {
			for (const c of n.children) {
				if (c instanceof FakeText) continue;
				if (c.matches(selector)) out.push(c);
				visit(c);
			}
		};
		visit(this);
		return out;
	}
	querySelector(selector) {
		return this.querySelectorAll(selector)[0] || null;
	}
}

class FakeText {
	constructor(data) {
		this.data = data;
	}
}

function matchCompound(node, sel) {
	if (!sel) return false;
	const tag = sel.match(/^[a-z][a-z0-9-]*/i)?.[0];
	if (tag && node.tagName !== tag.toUpperCase()) return false;
	for (const m of sel.matchAll(/#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g)) {
		if (m[1] && node.id !== m[1]) return false;
		if (m[2] && !node.classes.has(m[2])) return false;
		if (m[3]) {
			const v = node.getAttribute(m[3]);
			if (v === null || (m[4] !== undefined && v !== m[4])) return false;
		}
	}
	return true;
}

function createShadowDom() {
	const doc = { observers: [] };
	doc.documentElement = new FakeNode('html', doc);
	doc.body = new FakeNode('body', doc);
	doc.documentElement.append(doc.body);
	doc.createElement = (tag) => new FakeNode(tag, doc);
	doc.createElementNS = (ns, tag) => new FakeNode(tag, doc);
	doc.querySelector = (s) => doc.documentElement.querySelector(s);
	doc.querySelectorAll = (s) => doc.documentElement.querySelectorAll(s);

	class MutationObserver {
		constructor(cb) {
			this.cb = cb;
			this.active = false;
		}
		observe() {
			this.active = true;
			doc.observers.push(this);
		}
		disconnect() {
			this.active = false;
		}
	}
	/** Tells the observers the page changed, as claude.ai's single-page app does on navigation. */
	const mutate = () => doc.observers.filter((o) => o.active).forEach((o) => o.cb([]));

	/** claude.ai's composer: a fieldset holding the chat input, inside a sticky footer. */
	function addComposer(parent = doc.body) {
		const footer = doc.createElement('div');
		const fieldset = doc.createElement('fieldset');
		const input = doc.createElement('div');
		input.setAttribute('data-testid', 'chat-input');
		fieldset.append(input);
		footer.append(fieldset);
		parent.append(footer);
		return { footer, fieldset, input };
	}

	return { doc, FakeNode, MutationObserver, mutate, addComposer };
}

module.exports = { createShadowDom };
