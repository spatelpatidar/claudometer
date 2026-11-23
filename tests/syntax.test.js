'use strict';

// Every shipped script must at least parse. A typo in a file no other test loads (the popup, the
// settings page) would otherwise show up only when someone opens it in Chrome.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, '..');

function scripts(dir, out = []) {
	for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
		const rel = path.posix.join(dir, entry.name);
		if (entry.isDirectory()) {
			if (entry.name !== 'vendor') scripts(rel, out);
		} else if (rel.endsWith('.js')) out.push(rel);
	}
	return out;
}

const files = ['src', 'userscript'].filter((d) => fs.existsSync(path.join(ROOT, d))).flatMap((d) => scripts(d));

test('Y01 there are scripts to check', () => {
	assert.ok(files.includes('src/background/background.js'));
	assert.ok(files.includes('src/content/strip.js'));
	assert.ok(files.length >= 10, `scripts found: ${files.length}`);
});

for (const file of files) {
	test(`Y02 ${file} parses`, () => {
		assert.doesNotThrow(() => new vm.Script(fs.readFileSync(path.join(ROOT, file), 'utf8'), { filename: file }));
	});
}
