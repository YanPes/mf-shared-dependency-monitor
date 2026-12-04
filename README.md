<p align="center">
  <img src="./icons/favicon-128x128.png" width="96" height="96" alt="Module Federation Shared Dependency Monitor icon" />
</p>

<h1 align="center">Module Federation Shared Dependency Monitor</h1>

<p align="center">
  Browser extension for inspecting live Module Federation remotes and shared dependency drift.<br />
  <a href="https://chromewebstore.google.com/detail/module-federation-shared/iihmjeoimfipagokghlfeighikoonila">Chrome Web Store</a>
  ·
  <a href="https://yanpes.github.io/mf-shared-dependency-monitor/">Product page</a>
  ·
  <a href="https://yanpes.github.io/mf-shared-dependency-monitor/privacy-policy/">Privacy policy</a>
</p>

## Screenshots

**Remotes**: which remotes are fetched on this page, grouped by who defines them.

<img src="./public/screenshots/mf-shared-dependency-monitor-1.png" width="640" height="400" alt="Remotes tab listing the remotes fetched on the current page" />

**Shared dependencies**: version mismatches first, then everything in sync.

<img src="./public/screenshots/mf-shared-dependency-monitor-2.png" width="640" height="400" alt="Shared dependencies tab highlighting a version mismatch" />

**Dependency graph**: host and remotes linked to every shared `package@version`.

<img src="./public/screenshots/mf-shared-dependency-monitor-3.png" width="640" height="400" alt="Dependency graph tab linking remotes to shared package versions" />

## What It Does

Browser extension for teams running micro-frontends with Module Federation.

It shows:
- which remotes are actually loaded at runtime
- which remotes are only configured but not yet fetched
- where shared dependency versions drift across host/remotes

## The USP

Most tools stop at config-level visibility.  
This extension inspects live runtime signals (`window.__FEDERATION__` and fetched federation resources), so you can catch issues that only exist in real page execution.

In short: **it helps you detect runtime dependency drift before users feel it.**

## Why It Is Useful

- `Faster incident triage`: when a screen breaks after a deployment, quickly confirm which remote entry URLs and versions are actually active.
- `Safer upgrades`: detect shared dependency mismatches (`react`, routers, state libs, etc.) between host and remotes.
- `Better release confidence`: see the difference between “configured remotes” and “fetched remotes” on the current route/session.
- `Works where teams debug`: directly in the Chrome, Edge or Firefox toolbar, no app code changes required for basic visibility.

## Who This Is For

- Platform teams owning a Module Federation ecosystem
- Frontend engineers debugging runtime integration bugs
- Release managers validating multi-remote rollouts

## Core Features

- Remotes tab
- Grouping by source:
  - Defined by host application
  - Loaded by other remotes
- Toggle for showing configured (not-yet-fetched) remotes
- Shared dependencies tab with:
  - Version mismatch highlighting
  - Module-to-version mapping
  - Mismatch counter badge
- Dependency graph tab:
  - Host → remote → nested remote tree linked to every shared `package@version`
  - Edges for who uses, provides, or only declares a version
  - Flags versions that are older, unused, or declared only
  - Select a version to trace it back to the remote that still ships it
- Refresh scan for dynamic/lazy remote loading
- Two views: the compact toolbar popup, or a standalone, resizable inspector window bound to the inspected tab (enable `Always open in window` to make it the default)

## How It Works

The extension executes a page-context extractor and merges data across frames:
- reads Module Federation runtime metadata when available
- falls back to performance resource entries (`remoteEntry.js`, `mf-manifest.json`)
- aggregates remotes and shared dependency versions into one view


### Browser store notes

- Extension.js builds browser-specific packages under `dist/chrome`, `dist/edge`, and `dist/firefox`.
- Permissions are limited to the active tab workflow (`activeTab`, `scripting`, `tabs`).
- The extension does not send scan data off-device.
- Privacy policy page: `https://yanpes.github.io/mf-shared-dependency-monitor/privacy-policy/`

## Usage

1. Open a page powered by Module Federation.
2. Open the extension from the toolbar (popup or inspector window).
3. Check `Remotes` for what is actually running.
4. Check `Shared dependencies` and resolve any mismatch first.
5. Use `Dependency graph` to trace an outdated or unused version back to the remote that still ships it.
6. Press `Refresh` after route/login changes if remotes load later.

## Local Development

```bash
npm install
npm run dev
```

`npm run dev` launches Chrome and Firefox through Extension.js. For a single browser, use `npm run dev:chrome`, `npm run dev:firefox`, or `npm run dev:edge`.

Production builds:

```bash
npm run build
```

Build output goes to `dist/<browser>/`, with zip packages generated for Chrome, Edge, and Firefox.

## Code Quality

This project uses Biome for code formatting and linting. To format the codebase:

```bash
npm run format:fix
```

To check for linting issues:

```bash
npm run lint
```

## Limitations

- Browser pages like `chrome://` and extension pages cannot be scanned.
- Detection quality depends on runtime exposure and loaded resources on the active page.
- Firefox install is temporary unless packaged/signed separately.

## License

MIT (see [LICENSE](./LICENSE)).
