<p align="center"><img src="docs/img/icon.png" width="96" alt="Claudometer icon"></p>

# Claudometer

A browser extension that shows your claude.ai usage limits, the token count of the current chat and the prompt cache timer.

<p align="center">
  <img src="docs/img/usage-strip-free.svg" width="95%" alt="Usage strip on the free plan: token count, cache timer, session and weekly bars">
  &nbsp;
  <img src="docs/img/usage-strip-paid.svg" width="95%" alt="Usage strip on a paid plan: token count, cache timer, session, weekly and model cap bars">
</p>

<p align="center">
  <img src="docs/img/popup-light.png" width="300" alt="Popup, light mode">
  &nbsp;
  <img src="docs/img/popup-dark.png" width="300" alt="Popup, dark mode">
</p>

**[Download page](https://spatelpatidar.github.io/claudometer/)** (after you turn on GitHub Pages, see [Publishing](#publishing)) · [Releases](../../releases)

> Fork of [she-llac/claude-counter](https://github.com/she-llac/claude-counter) v0.4.2. Features from [Claude Monitor](https://github.com/claude-monitor/claude-monitor-browser-extension), popup design after [ClaudeMeter](https://github.com/eddmann/ClaudeMeter). See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Features

- **Usage strip above the chat box**: session (5 hour) and weekly bars with a pace tick, reset countdown, per-model cap, limit forecast and messages left
- **Toolbar badge and popup**: session percentage on the icon; popup with per-model weekly caps (Fable, Opus, Sonnet, Design), routine runs, extra credits, plan badge and organization picker
- **Meter layout**: large cards with a Safe / Warning / Critical pill (green under 50%, orange from 50%, red from 80%), a flame when you are on course to hit the limit early, light and dark mode that follow your system, with a header button to force light or dark in the popup only. Four other layouts and six themes are in the View menu
- **Token count and cache timer**: approximate tokens in the chat against the 200k context, and how long the prompt cache stays warm
- **Alerts**: desktop notifications at 80% and 95% (configurable) and when a limit resets
- **History**: a trend line under each bar, up to 30 days, JSON and CSV export
- **22 languages**

## Supported claude.ai interfaces

claude.ai is moving accounts to a new unified interface, and an account can be switched from one to the other.

| | Old interface | New interface |
| --- | --- | --- |
| Usage bars | `message_limit` in the `/completion` stream | limits in the `StreamTimeline` Connect stream |
| Token count, cache timer | conversation read when the page loads it | conversation read by the extension, again after every reply |

Both methods run side by side; whichever the page uses is picked up.

## Installation

The [download page](https://spatelpatidar.github.io/claudometer/) detects your browser and offers the matching build. The same zips are on [Releases](../../releases).

**Chrome, Edge, Brave or another Chromium browser, version 116 or newer** (`claudometer-chromium-<version>.zip`)

1. Unzip it
2. Open `chrome://extensions` and turn on **Developer mode**
3. Click **Load unpacked** and choose the unzipped folder (the one with `manifest.json`)

To update, unzip the new version over the old folder and click the reload button on the extension card.

**Firefox 142 or newer** (`claudometer-firefox-<version>.zip`)

1. Open `about:debugging#/runtime/this-firefox`
2. Click **Load Temporary Add-on** and pick the zip

Firefox removes temporary add-ons when it closes, so you repeat this after a restart. A permanent install needs the add-on signed by Mozilla (addons.mozilla.org), which is not set up yet.

**Safari on a Mac** (`claudometer-safari-<version>.zip`)

Safari cannot load a zip. Unzip it and run `xcrun safari-web-extension-converter claudometer-safari --app-name Claudometer` (needs Xcode), then press Run in Xcode and enable the extension in Safari Settings. Without an Apple Developer account you must turn on Develop, Allow Unsigned Extensions each time Safari starts. The zip includes `README-SAFARI.txt` with the steps.

The Firefox and Safari builds are made by `scripts/build.js`. Only `manifest.json` differs (a background script list instead of a service worker). The Firefox build passes `web-ext lint`; neither build has been tested in a real Firefox or Safari yet, so report anything that breaks.

## Publishing

Merging a pull request into `main` runs one pipeline (`.github/workflows/pipeline.yml`), in this order. Each step starts only if the one before it passed:

1. **CI**: tests, zip builds for all three browsers, a Firefox lint and a Chrome load check (the same CI also runs on every pull request)
2. **Release**: reads the version from `manifest.json`, tags the merge commit as `v<version>` and publishes a GitHub release with `claudometer-chromium-<version>.zip`, `claudometer-firefox-<version>.zip` and `claudometer-safari-<version>.zip`. The notes come from the matching `CHANGELOG.md` section. If that version is already released, this step does nothing.
3. **Pages**: deploys `docs/` with fresh `claudometer-chromium.zip`, `claudometer-firefox.zip` and `claudometer-safari.zip`

To ship a new version, bump `version` in `manifest.json` and add a `## [x.y.z]` section to `CHANGELOG.md` in the same pull request. A merge without a version bump skips the release and still refreshes the site.

One-time setup: Settings, Pages, Source: **GitHub Actions**. Each workflow can also be started by hand from the Actions tab.

**Chrome Web Store** (planned): upload `claudometer-chromium.zip` (from `node scripts/build.js chromium`) in the Chrome Web Store developer dashboard.

## How it works

- Intercepts Claude's API responses to read conversation data and usage info
- Uses a vendored tokenizer (`o200k_base`) for approximate token counting
- Uses Claude's `/usage` plus the live limits that come with every reply (the old `message_limit` event, or the limits of the new `StreamTimeline` stream) for accurate progress bars
- Where `/usage` reports nothing (free plan) the bars show "no data yet" until the first reply of a session brings the limits; an ended window shows 0%
- Watches for DOM changes to inject UI elements as you navigate

## Development

Load the repository folder with **Load unpacked** (Developer mode). Run the tests with `npm test` (Node 22, nothing to install). Browser check: `npm i --no-save playwright && npx playwright install chromium && npm run e2e`.

## For developers

The branch [`debug/capture-diagnostics`](../../tree/debug/capture-diagnostics) holds two developer tools used to follow changes of the claude.ai interface: a recording of what claude.ai and its server exchange, and diagnostics of the saved usage. They are not part of the extension published here and are not meant for everyday use; the branch's own README describes them.

## Privacy

- All data stays local — no external servers, no tracking
- Reads your `lastActiveOrg` cookie (or the organisation id the page itself uses) to query Claude's `/usage` endpoint
- Makes requests only to `claude.ai` (five read-only API paths: organizations, usage, prepaid credits, overage spend limit, routine run budget)
- Usage history stays in `chrome.storage.local` on your device

## Credits

- Original project by [she-llac](https://github.com/she-llac/claude-counter) (MIT)
- The 2.0.x update for the August 2026 claude.ai redesign comes from [hey-naf](https://github.com/hey-naf/claude-counter)'s fork (v2.0.2), which 2.1.0 builds on
- Toolbar badge, popup, alerts, history and translations adapted from [Claude Monitor](https://github.com/claude-monitor/claude-monitor-browser-extension) (MIT, v1.23.1)
- Token counting via [gpt-tokenizer](https://github.com/niieani/gpt-tokenizer) (MIT)
- Inspired by [Claude Usage Tracker](https://github.com/lugia19/Claude-Usage-Extension) by lugia19

## License

MIT — see [LICENSE](LICENSE)
