<p align="center"><img src="docs/img/icon.png" width="96" alt="Claudometer icon"></p>

# Claudometer

A browser extension that shows your claude.ai usage limits, the token count of the current chat and the prompt cache timer.

<img src="screenshot.webp" alt="main">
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

**Chrome, Edge, Brave or another Chromium browser, version 116 or newer**

1. Download `claudometer-extension-<version>.zip` from [Releases](../../releases) (or from the download page) and unzip it
2. Open `chrome://extensions` and turn on **Developer mode**
3. Click **Load unpacked** and choose the unzipped folder (the one with `manifest.json`)

To update, unzip the new version over the old folder and click the reload button on the extension card. Firefox is not supported.

## Publishing

- **Download page**: the static page is in `docs/`. In the repository go to Settings, Pages, and set Source to **GitHub Actions**. The `Pages` workflow then deploys `docs/` with a fresh `claudometer-extension.zip` on every push to `main`. You can also host the `docs/` folder anywhere else; put the zip next to `index.html`.
- **Release**: push a tag such as `v2.3.0` (it must match the version in `manifest.json`) and the `Release` workflow builds the zip and attaches it to a GitHub release. The workflow file ships commented out; remove the leading `# ` from every line to turn it on.
- **Chrome Web Store** (planned): zip `manifest.json`, `icons`, `_locales` and `src`, and upload it in the Chrome Web Store developer dashboard.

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
