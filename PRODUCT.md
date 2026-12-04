# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

Browser extension (Manifest V3), built with Extension.js, React 18 and SCSS modules. Not native; the UI is extension HTML rendered by the browser.

## Users

**Primary: a frontend engineer triaging a runtime integration problem.** A screen broke after a deployment, or a micro-frontend behaves differently than in another environment. They are mid-incident, on the affected page, and need to know fast which remotes and which shared dependency versions are actually live, and which one is at fault.

Secondary audiences (served, but not designed around first):

- Platform teams owning a Module Federation ecosystem, auditing drift and planning upgrades.
- Release managers confirming a multi-remote rollout landed as intended.

## Product Purpose

Inspect the Module Federation setup of the page that is open right now: which remotes are loaded at runtime, which are only configured but not yet fetched, and where shared dependency versions drift between host and remotes. Success is the engineer finding the mismatched remote or version in seconds, without opening devtools or touching the app's code.

## Positioning

It reads live runtime signals (`window.__FEDERATION__` and fetched federation resources such as `remoteEntry.js` and `mf-manifest.json`) rather than build config. It shows what actually executes on this route in this session, so it catches drift that only exists in real page execution. Config-level tools cannot make that claim.

## Operating Context

- Opened from the browser toolbar on a page powered by Module Federation, usually during debugging or after a deploy.
- Two views: the compact toolbar **popup**, and a standalone, resizable **inspector window** bound to a specific tab (with an "always open in window" preference). Both are first-class.
- Scans run in page context across frames and are merged into one view. Users press Refresh after route or login changes because remotes can load lazily.
- Distributed through the Chrome Web Store; a GitHub Pages site (`docs/`) hosts the product page and privacy policy.

## Capabilities and Constraints

- **Remotes tab:** grouped by source (defined by host / loaded by other remotes); toggle to include configured-but-not-fetched remotes.
- **Shared dependencies tab:** version mismatch highlighting, module-to-version mapping, mismatch count badge.
- **Dependency graph tab:** host → remote → nested remote tree linked to every shared `package@version`; edges for uses / provides / declares only; flags versions that are older, unused or declared only; selecting a version traces it back to the remote that still ships it.
- **Refresh scan** for dynamic or lazy remote loading.
- Cannot scan `chrome://`, `about:` or extension pages. Detection quality depends on what the runtime exposes and which resources the page has loaded; the UI must be honest about partial data.
- Terminology: host, remote, nested remote, configured vs fetched (loaded) remote, shared dependency, provides / uses / declares, version drift or mismatch.

## Brand Commitments

Hard product commitments; future work must not break them:

- **No data leaves the device.** No telemetry, no network calls carrying scan data. The published privacy policy depends on this.
- **Zero app instrumentation.** Works on any Module Federation page without changes to the inspected app's code.
- **Minimal permissions.** Stay within `activeTab`, `scripting` and `tabs`; no host permissions.
- **Chrome, Firefox and Edge.** Every feature works in all three browser builds.

Name: "Module Federation Shared Dependency Monitor". Existing assets: toolbar icons in `icons/` (16, 32, 48, 128).

## Evidence on Hand

- Store screenshots: `public/screenshots/mf-shared-dependency-monitor-{1,2,3}.png`.
- Live Chrome Web Store listing (linked from README).
- No testimonials, user counts, ratings or case studies are on hand; do not invent them.

## Product Principles

1. **Runtime truth over configuration.** Show what is actually running; clearly separate it from what is only configured.
2. **Triage speed first.** The problem (a mismatch, a missing remote) should be visible before the inventory around it.
3. **Honest about partial data.** When detection is limited, say so instead of implying a clean bill of health.
4. **Local and unobtrusive.** No data off-device, no app changes, no extra permissions.
5. **Same capability in popup and window.** The compact view is not a lesser product.

## Accessibility & Inclusion

- WCAG 2.2 AA is the floor for both the popup and the inspector window.
- Fully keyboard-operable: tabs, toggles, refresh and dependency-graph selection all work without a mouse.
- Mismatch, older, unused and declared-only states cannot rely on color alone.
