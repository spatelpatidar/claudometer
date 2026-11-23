'use strict';

// Loads the unpacked extension in a real Chromium and checks what unit tests cannot: that Chrome
// accepts the manifest, the service worker starts, the popup and settings pages open without
// errors, and the strip lands directly above the chat box of a (mock) claude.ai page.
//
// Not part of `npm test` (it needs a browser). Run it with:
//   npm i --no-save playwright && npx playwright install chromium
//   xvfb-run -a node tests/e2e/extension.e2e.js          (Linux, no display)
//   node tests/e2e/extension.e2e.js                       (macOS / Windows)
// Chrome extensions do not load in the old headless mode, hence the headed run.

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');

const ROOT = path.join(__dirname, '../..');
const ORG = '11111111-2222-4333-8444-555555555555';
const MOCK_PAGE = `<!doctype html><html><body style="margin:0;background:#262624;color:#eee;font:14px sans-serif">
<div style="height:60vh;padding:20px">Chat history</div>
<div id="footer" style="position:sticky;bottom:0;max-width:700px;margin:0 auto;padding:0 16px 16px">
  <fieldset style="border:1px solid #888;border-radius:16px;padding:12px;margin:0">
    <div data-testid="chat-input" contenteditable="true" role="textbox" style="min-height:40px">Reply to Claude...</div>
  </fieldset>
</div></body></html>`;

async function main() {
	const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'cc-e2e-'));
	const ctx = await chromium.launchPersistentContext(profile, {
		headless: false,
		viewport: { width: 1000, height: 700 },
		args: [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`]
	});
	const problems = [];
	try {
		const sw = ctx.serviceWorkers()[0] || (await ctx.waitForEvent('serviceworker', { timeout: 20000 }));
		assert.match(sw.url(), /src\/background\/background\.js$/, 'service worker is the background script');
		const id = new URL(sw.url()).host;
		console.log('ok  service worker started');

		for (const [file, title] of [
			['src/popup/popup.html', /Claude Counter/],
			['src/options/options.html', /Claude Counter/]
		]) {
			const page = await ctx.newPage();
			page.on('pageerror', (e) => problems.push(`${file}: ${e.message}`));
			page.on('console', (m) => m.type() === 'error' && problems.push(`${file}: ${m.text()}`));
			await page.goto(`chrome-extension://${id}/${file}`);
			await page.waitForTimeout(1200);
			assert.match(await page.title(), title, `${file} title`);
			await page.close();
			console.log(`ok  ${file} opens`);
		}

		// A mock claude.ai: the page, the organization list and the usage numbers.
		const now = Date.now();
		await ctx.route('https://claude.ai/**', (route) => {
			const u = new URL(route.request().url());
			if (u.pathname === '/api/organizations') return route.fulfill({ json: [{ uuid: ORG, name: 'x' }] });
			if (u.pathname.endsWith('/usage')) {
				return route.fulfill({
					json: {
						five_hour: { utilization: 42, resets_at: new Date(now + 2.4 * 3600e3).toISOString() },
						seven_day: { utilization: 63, resets_at: new Date(now + 3 * 86400e3).toISOString() }
					}
				});
			}
			if (u.pathname.startsWith('/api/')) return route.fulfill({ json: {} });
			if (route.request().resourceType() === 'document') return route.fulfill({ contentType: 'text/html', body: MOCK_PAGE });
			return route.fulfill({ status: 204, body: '' });
		});
		const page = await ctx.newPage();
		page.on('pageerror', (e) => problems.push(`claude.ai page: ${e.message}`));
		await page.goto('https://claude.ai/new', { waitUntil: 'domcontentloaded' });
		await page.waitForTimeout(3500);

		const strip = await page.evaluate(() => {
			const hosts = document.querySelectorAll('#claude-counter-usage-strip');
			const fieldset = document.querySelector('fieldset');
			const box = hosts[0]?.getBoundingClientRect();
			const legacy = document.querySelector('.cc-usageRow');
			return {
				count: hosts.length,
				directlyAbove: !!hosts[0] && hosts[0].nextElementSibling === fieldset,
				height: box?.height ?? 0,
				bottomTouchesChatBox: !!box && Math.abs(box.bottom - fieldset.getBoundingClientRect().top) < 2,
				legacyHidden: !legacy || getComputedStyle(legacy).display === 'none'
			};
		});
		assert.equal(strip.count, 1, 'exactly one strip');
		assert.ok(strip.directlyAbove, 'strip is right before the chat box');
		assert.ok(strip.bottomTouchesChatBox, 'strip sits on top of the chat box');
		assert.ok(strip.height > 10, `strip has a visible height (${strip.height})`);
		assert.ok(strip.legacyHidden, 'the old bars inside the composer are hidden');
		console.log('ok  strip is above the chat box');

		// Claude Counter's own code read the mocked usage (the numbers the strip draws), and the
		// background worker ran its refresh. The worker's own requests are not routed to the mock here,
		// so its refresh ends as "auth-failed"; that it ran at all is what this checks.
		const stored = await sw.evaluate(() => chrome.storage.local.get(['claude_session_history', 'lastRefresh']));
		assert.ok(stored.claude_session_history?.history?.includes(42), 'the page script read the session usage (42%)');
		assert.ok(stored.lastRefresh?.at > 0, 'the background worker ran a refresh');
		console.log('ok  usage read by the page script, background refresh ran');

		assert.deepEqual(problems, [], 'no page errors');
		console.log('ok  no errors');
	} finally {
		await ctx.close();
		fs.rmSync(profile, { recursive: true, force: true });
	}
}

main().catch((e) => {
	console.error('FAIL', e.message);
	process.exit(1);
});
