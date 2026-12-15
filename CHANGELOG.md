# Changelog

All notable changes to the Claudometer extension will be documented in this file.

## [2.4.4] - 2026-12-14

### Fixed
- With a long text in the text field (a big paste, or many lines typed) the usage strip floated far above the text box and left a gap. The editor keeps its earlier lines in the page, scrolled out of view above the box, and the check that keeps the strip clear of claude.ai's own text took them for text sitting on the strip and lifted the strip away from them. Only the part of a text that is really visible now counts, after the clipping by the editor and by any other scrolling or hidden-overflow container.
- The area searched around the text box for claude.ai's own text (the usage-limit notice, "Claude is AI and can make mistakes.") now grows with the box. It used to stop at a fixed height, so with a tall box, such as one holding a long pasted text, that text could be missed.

## [2.4.3] - 2026-12-12

### Fixed
- The usage strip above the chat box overlapped on tablet and phone widths: the session and weekly bars ran into the token count and cache timer. The strip is now a CSS grid that reacts to its own width (container queries), so it re-flows live when the window is resized, the sidebar opens or the device is rotated. At every width, desktop, tablet and phone alike, it has two rows: the Claudometer logo and name on the left with the token bar, token count and cache timer on the right, and under them the session, weekly and (on paid plans) model cap bars in equal columns that use the full width. At 400px and below the name is dropped and the bars stack full width.
- The token count and cache timer can now wrap onto two lines inside the strip instead of being hidden, and the old script that hid them (it only ran when data changed, never on resize) is gone.
- Order above the text field is now always: usage strip, then any text claude.ai shows (such as the usage-limit notice), then the text field. A notice placed in the page flow above the chat box keeps the strip above it, and any text hanging over the top of the chat box, not only the known notice, lifts the strip clear instead of covering it.
- The token count and cache timer could end up under the chat title instead of at the right end of the strip, when the strip appeared before the counter had content or was off the page for a moment while claude.ai redrew the chat box. The counter now always joins the strip, and moves back into it on the next tick if it was left elsewhere.
- The reset time in brackets, such as `1h 43m (12:20 PM)`, is now shown at every width and on both bars, so you no longer have to hover the bar or open the extension popup to see when the 5 hour session or the weekly window resets. Where a bar is tight, it wraps onto a second line instead of hiding.
- On phone layouts claude.ai can float "Claude is AI and can make mistakes." (or another message) over the place where the strip sits, which made the bars and the text overlap. Overlapping text is now found by what is on the screen, whatever markup claude.ai uses (inside the chat box, next to it, or with pointer events off), and the strip lifts above it with a transform, which works wherever the text is anchored. The conversation scrolling under the strip is never mistaken for it. It is re-checked on resize and rotation, and folded into one check per frame while a reply streams in.
- The token bar next to the token count now looks like the session and weekly bars: the same soft track and rounded ends, no outline, and a solid fill that is green below 50% of the context, amber from 50%, and red from 80%. It follows light and dark mode, and still disappears when the context is full.
- The interactive demo on the website (`docs/index.html`, `docs/interactive-demo.js`) now mimics the new strip. Row one has the logo and name on the left and the token count, its colored token bar and the "cached for" timer on the right. Row two has session, weekly and Opus weekly in equal columns with their reset times. The layout follows the width of the demo box, so it reflows on desktop, tablet and phone without overlapping. In the demo, every message adds tokens (more with tools and files), the token bar turns amber from 50% and red from 80% of the context, and the cache timer restarts at 5:00 and counts down.
- Paid plans now get a bar for every per-model weekly cap on the strip: Fable 5, Opus, Sonnet and Claude Design, whether or not they have been used. A cap nobody has used yet shows 0% and "Not yet used". Replies carry no per-model numbers, so the last full reading stays on screen in between instead of the bars disappearing after every message. Six bars sit in a 3 x 2 grid on desktop, two columns on small tablet windows and one column on phones. The Free plan is unchanged: session, weekly and the token counter only (and a plan the strip cannot tell keeps the old rule of showing only the tightest cap that has reached the warning level).
- The website demo (`docs/`) follows the same rule: it is a paid plan, so it shows all four model bars. Fable 5 is now in its model list, a cap nobody has used says "Not yet used", and sending with a model raises that model's cap. Haiku has no weekly cap of its own.
- Hovering a bar on the strip (session, weekly, each model cap, and the Claudometer logo) now shows a card instead of the browser's plain tooltip: the app icon and name, a bold headline such as "Session: 42% used, resets in 2h 23m (3:06 AM)" and the details under it (the forecast, messages left, pace, "Not yet used"). The card is built by `strip.js` itself (it needs nothing from `ui.js`), uses the same classes as the token counter's card, sits above the whole strip so it never covers the logo or the token counter, and is shared by all bars. It is hidden when the strip redraws, and a long press shows it on a phone, where the plain tooltip never appeared. All tooltip cards now use the same compact sizes (12px text, 300px at most). The Session card always has the same four lines, in the same order as on the website: the headline, "At this pace: limit at ~X (resets Y)", "≈ N msgs left: Estimated from your last 5 messages; varies with model and length", and the pace line. The forecast and the messages-left estimate come from the background worker's history, so when it has none yet (a new session, or a free account before its first reply) the card says "At this pace: not enough history yet to tell" and "Msgs left: not enough replies in this session yet to estimate" instead of leaving the lines out (new English strings, other languages fall back to English until translated). The website demo shows the same card with the extension's own wording and rules.
- The two notes under the Session bar, `limit ~12:08 PM (39m)` and `≈ 14 msgs left`, are now always there, as on the website. The limit note used to appear only when the limit was less than an hour away, and both disappeared when the background worker had no history yet. Now the limit note shows whenever there is a forecast, however far away, and when there is no forecast or messages-left estimate yet the bar shows dim placeholders, `limit ~?` and `≈ ? msgs left`, which the hover card explains. They are left out when the session is full or the weekly limit is spent (new English strings, other languages fall back to English until translated).
- The fallback usage row (used when the strip cannot mount) stacks session and weekly on screens up to 520px wide.
- Interactive demo UI enhancement: a **Free / Paid** switch inside the chat box, next to Manual / Auto. Paid (the default) shows all the bars; Free shows only the session and weekly bars and the token counter.

## [2.4.2] - 2026-12-08
 
### Fixed
- Free plan: the bar and popup stayed on "Your Free plan limits appear after your next message" even after sending messages. Since 2026-12-05 claude.ai sends the reply stream (`StreamTimeline`) as server-sent events, each one a base64 Connect frame, instead of a binary body. The bridge only read the binary form, so it never saw the limits. It now reads both. Reply frames (compressed) and end frames are skipped without being decoded. Same cause as upstream Claude Monitor issue #93, fixed there in 1.24.1.
- The on-page usage bar showed old numbers after you came back to a claude.ai tab. It now re-reads usage when you return, if its last reading is more than 30 seconds old.
- The background worker was only woken when the tab became visible. It is now also woken when the window gets focus, when the tab is restored from the back/forward cache, and when the network comes back. Switching windows no longer skips the wake-up.
- A wake-up message that the worker missed while starting up is now retried once after 1.5 seconds.
- A refresh that failed because claude.ai could not be reached (for example, network not up after the computer wakes) no longer blocks the next automatic refresh for 60 seconds. Sign-in failures still keep the 60-second gap.

- Free plan: the bar did not update after you came back to a tab. `/usage` returns nothing on Free, so numbers only arrive with a reply, and a reply reaches one tab only. The tab that gets the reply now saves the numbers with a time, and every other tab of the same account takes them over when the snapshot changes and when you return to the tab. Snapshots from another account, or saved without a time, are ignored.

### Changed
- Usage that arrives with a reply counts as fresh, so returning to the tab right after sending a message does not trigger an extra request.
- Several events arriving together (visibility change plus focus) cause one wake-up and one request, not two.

### Not changed
- The hourly refresh for a tab that stays open is the same.
- A tab left open while the extension is reloaded still needs a page reload.

### Tests
- Added 23 tests: 14 in `tests/main-usage.test.js` (return-to-tab behavior and multi-tab sync), 2 in `tests/background.test.js` (worker throttle) and 7 in `tests/bridge-connect.test.js` (reply stream as server-sent events).
- The test helpers now support document events and extension messages.

## [2.4.1] - 2026-12-01

### Changed
- The token count and cache timer now sit at the right end of the usage strip above the chat box, in one row with the session and weekly bars, instead of under the chat title. This also fixes them jumping into the message box while a chat is being renamed. Where the strip cannot be shown they stay under the title as before. On a very narrow window the counter hides instead of adding a second line.
- The Critical status pill in the popup beats (a soft red ring), like the one on the download page. It stops when the system asks to reduce motion.

### Fixed
- **Background worker stayed inactive and the usage never refreshed** after the extension was disabled and enabled again. The poll alarm was created only on install and browser startup, and neither event fires on re-enable. The worker now checks the alarm every time it starts and whenever claude.ai (a new page or a switch back to an open tab) or the popup is opened.

## [2.4.0] - 2026-11-24

### Added
- **Firefox and Safari builds.** `scripts/build.js` makes `claudometer-chromium.zip`, `claudometer-firefox.zip` and `claudometer-safari.zip` from the same code. Only `manifest.json` differs: Firefox and Safari get a background script list instead of a service worker. The Safari zip includes `README-SAFARI.txt` (Safari needs a Mac with Xcode to wrap the extension). CI builds all three and lints the Firefox build with `web-ext`.
- **The download page detects your browser** and offers the matching zip, install steps and address (`chrome://`, `edge://`, `brave://`, `about:debugging`), with links to the other builds. On a phone it says to use a computer.

### Changed
- Releases attach all three zips (`claudometer-chromium-<version>.zip`, `-firefox-` and `-safari-`). The site serves `claudometer-chromium.zip`, `claudometer-firefox.zip` and `claudometer-safari.zip`.
- Firefox installs are temporary until the add-on is signed on addons.mozilla.org. Neither new build has been tested in a real Firefox or Safari yet.

## [2.3.0] - 2026-11-23

### Added
- **Meter layout**, now the default for new installs: large cards with a status pill (Safe under 50%, Warning from 50%, Critical from 80%), a 36 px percentage, an 8 px bar, a clock on the reset line and a flame when the pace forecast says the limit arrives before the reset. The design follows the [ClaudeMeter](https://github.com/eddmann/ClaudeMeter) macOS app (MIT, see THIRD_PARTY_NOTICES.md). The **Meter theme** follows the system light or dark setting. Anyone who already picked a layout or theme keeps it.
- **One pipeline after a merge** (`pipeline.yml`): CI, then Release (tag and GitHub release from the `manifest.json` version, skipped if it exists), then Pages. CI, Release and Pages are reusable workflows and can also be run by hand.
- **Download page** in `docs/` (static HTML) and a `pages.yml` workflow that publishes it with a fresh extension zip.
- **New app icon** (all sizes, plus `icons/icon.svg`).

### Changed
- **Renamed to Claudometer** (toolbar, popup, settings, chat bar, README, site, all 22 languages). The repository, zip file names, page URL, internal names and storage keys are renamed from `claude-counter` to `claudometer` too (nothing had been released yet).
- The usage strip above the chat box uses the app icon (ring and starburst) instead of the old bar-chart tile.
- Hover tooltips on the chat header (tokens, cache, session, weekly) are cards with the app icon, a title and one short line per fact, with their own colours and a width limit.
- **Colour button** in the popup header: cycles system, light and dark for the Meter theme. It changes only this popup, never the browser or claude.ai. The choice is saved.
- The Meter layout shows the "|" pace marker on the bars like the other layouts.
- The popup footer has Settings, Website, GitHub and Issues links in every layout.
- Help links point to `spatelpatidar/claudometer`.
- The README and screenshot are new.

### Fixed
- "Uncaught Error: Extension context invalidated" in the console of an open claude.ai tab after the extension was reloaded or updated. The storage write that raised it is now guarded.

### Removed
- The userscript. Claudometer is a browser extension only.

## [2.2.0] - 2026-11-22

Features added from [Claude Monitor](https://github.com/claude-monitor/claude-monitor-browser-extension) v1.23.1 (MIT, see THIRD_PARTY_NOTICES.md).

### Added
- **Toolbar badge** with the session percentage (green under 50%, amber to 80%, red above). A weekly limit or per-model cap past the alert threshold and fuller than the session takes the badge with a W prefix. The tooltip lists both windows and the pace forecast.
- **Popup**: session and weekly cards, per-model weekly caps (Fable, Opus, Sonnet, Design), daily routine runs, extra credits and prepaid balance, plan badge, organization picker, manual refresh and refresh interval (2 to 60 minutes), four layouts, six themes, pace marker and forecast.
- **Usage history** with a trend line under each bar, hover readout, configurable retention (up to 30 days), JSON and CSV export.
- **Desktop alerts** at 80% and 95% (configurable) per window, and one when a window that crossed the threshold resets. The `notifications` permission is optional and asked for only when alerts are turned on.
- **Usage strip above the chat box**, in Claude Monitor's design: brand tile, Session and Weekly bars with colour by level, pace tick, reset countdown with clock, per-model cap once it is the tightest, "limit ~HH:MM" forecast and "≈ N msgs left". It sits right before the chat box instead of inside it, follows light and dark mode, clears claude.ai's limit notice, and a click on the brand opens the popup. The numbers come from Claude Counter's own reading. If the chat box cannot be found for 5 seconds, the old bars inside the composer come back.
- **Settings page** and **translations** in 22 languages (the interface in English, Spanish, Brazilian Portuguese, German, French, Italian, Japanese, Korean).
- Background refresh of `/usage` through `alarms`; new permissions: `alarms`, host access to five claude.ai API paths, optional `notifications`. Requires Chrome 116 or newer.

### Not ported
Claude Monitor's welcome page, optional page-bar toggle, review and promo nudges, uninstall survey and every link to claude-monitor.com.

## [2.1.0] - 2026-10-24

### Added
- **New claude.ai interface (unified UI)**: replies in the new interface arrive on a Connect stream (`ConversationService/StreamTimeline`) instead of the old `/completion` stream. The usage limits (5-hour and 7-day windows) are now read from that stream by field number, so the session and weekly bars update after every reply. The old `message_limit` path is unchanged and still used where claude.ai serves the old interface.
- **Token count and cache timer in the new interface**: the end of a reply (`cc:turn_end`) triggers a new read of the conversation, retried while the server has not stored the new messages. The cache window gets a provisional end from the end of the reply. If the header anchor is missing or the header is not visible, the token count and cache timer are placed next to the chat title, found by the title's own text (the title comes from the conversation read, or from the page title). They go into the bar that holds the title, on a second line under the start of the title (out of the row, taking no room from the title or the buttons; the bar is as high as before). The position follows the title when the page moves it. If that does not work, or the title is not found, they are shown above the usage bars.
- Requires Chrome 111 or newer (`minimum_chrome_version`).
- **Tests**: `npm test` (Node 22, no dependencies) runs the real extension files against recorded frames, a fake DOM and a manual clock.

### Fixed
- **`/usage` asked every second** on plans where it reports nothing (free plan). A valid answer (even an empty one) is now repeated after an hour; a failed request is retried after a minute, then after 2, 4, 8 … minutes, at most hourly. A saved snapshot whose window has ended asks for fresh data at once.
- **Stale value after a window ended**: an ended window shows 0% without a countdown instead of the old value with "resets in 0s". A window that was never reported shows "no data yet".
- **Usage bars empty after opening a page**: the saved usage was matched to the organisation by cookie only, which is unreadable for some accounts. It is now matched like every request, restored again when the organisation becomes known later, and no longer deleted when `/usage` reports nothing.
- **Usage bars after a reload in the new interface**: a saved snapshot is matched against every organisation id seen on the page, filled in only for the windows still missing (a limits event is not overwritten), and restoration is retried every ten seconds for the first two minutes.
- A limits event or `/usage` answer with only one window no longer wipes the other one.
- A chat whose parent links form a loop no longer hangs the token count.
- A window reported without a number (the server leaves out 0.0) shows 0%, not nothing.
- A limits event the server sends again after the stream was re-opened is not taken for a new reply (events are told apart by their id; comparing the limits would not do, they are rounded to whole percent): it neither restarts the cache timer nor triggers a conversation read.
- An error answer to a conversation request is a failure again, not an empty chat. Several reply ends in a row start only one follow-up read.

### Changed
- The `PerformAction` call of the new interface is not treated as the start of a reply (the page also calls it when a chat is opened and while typing).

## [2.0.2] - 2026-09-03

### Fixed
- **Uncaught TypeError on `document.body`**: Fixed `Cannot read properties of null (reading 'appendChild')` by defensively mounting tooltips (`makeTooltip`), safely starting `MutationObserver` on `document.body || document.documentElement` (or upon `DOMContentLoaded`), and configuring UI content scripts to run at `document_idle`.

## [2.0.1] - 2026-09-03

### Fixed
- **Composer Mounting & Modern UI Anchoring**: Decoupled usage line mounting from `[data-testid="model-selector-dropdown"]` and `[data-cds="ChatComposer"]`. The usage bar now directly anchors to `[data-testid="chat-input"]` and mounts seamlessly inside `.bg-surface-3` after the flow child on both the home/new chat view and conversation view.
- **Header Token Counter Anchoring**: Added multi-selector support for header title elements (`chat-title-split`, `chat-title-button`, `conversation-title`) so token counts and cache timers reliably render across various page states and updates.
- **Unhandled Storage Promise Crash**: Wrapped `chrome.storage.sync` check in `main.js` with comprehensive try/catch and fallback to avoid silent crashes on initial load when sync storage is unavailable.
- **Direct Fetch Fallbacks**: Added direct content script `fetch()` fallbacks for `/usage`, `/chat_conversations/{id}`, and `/organizations` when the bridge client is delayed or blocked by CSP.
- **Active Org ID Resolution**: Implemented multi-tier active organization resolution checking memory, cookies (`lastActiveOrg`), local storage, extension storage, and querying `/api/organizations` directly.
- **Content Security Policy (CSP) Compatibility**: Declared `src/injected/bridge.js` with `"world": "MAIN"` in `manifest.json`, eliminating failures caused by DOM `<script>` tags blocked by `script-src`.
- **Local Web Crypto Token Hashing**: Added direct `crypto.subtle.digest` in content script context to accelerate token cache fingerprinting without requiring bridge message-passing.

## [2.0.0] - 2026-08-20

### Added
- Forked and updated for claude.ai UI redesign.
- Usage bars rendered inside rounded composer box.
- Local storage persistence for session and weekly usage state.
