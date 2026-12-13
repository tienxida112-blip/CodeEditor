# Luau Workbench

A fully client-side editor and runner for **Roblox Lua**, **Luau**, plain **Lua 5.1 – 5.4**,
**JavaScript**, **Python** and **JSON** — with an emulated Roblox API, executor-compat globals,
line-pinned diagnostics, and zero uploads. Everything executes in your browser.

**Routes (static, GitHub Pages project-subpath safe):**

| Route | Opens |
|---|---|
| `/` | redirects to `home/` |
| `/home/` | landing page |
| `/editor/` | the editor, default workspace (Roblox demo) |
| `/editor/roblox/` · `/editor/luau/` | the editor, Luau engine |
| `/editor/lua51/…` `/editor/lua52/` `/editor/lua53/` `/editor/lua54/` | the editor, Lua version preselected |
| `/editor/js/` · `/editor/json/` · `/editor/python/` | the editor, that language |
| `/404.html` | fallback (Pages serves it for unknown paths) |

## Engines

| File mode | Engine |
|---|---|
| Roblox / Luau | **luau-web** — genuine Luau VM compiled to WebAssembly |
| `.lua` → 5.1 | **wasmoon** — PUC Lua 5.1 in WASM |
| `.lua` → 5.2 | **omnilua** — pure-Rust Lua 5.2 in WASM |
| `.lua` → 5.3 (default) | **fengari** — pure-JavaScript Lua 5.3 |
| `.lua` → 5.4 | **wasmoon** — PUC Lua 5.4 in WASM |
| JavaScript | your browser's JS engine |
| Python | **Skulpt** — pure-JS CPython subset |
| JSON | strict recursive-descent parser (line-accurate errors) |

The Lua version for plain `.lua` files is the toolbar dropdown (choice persists as
`luau-lua-version` in localStorage). Roblox/Luau files always run on the Luau engine.

## Features

- **Roblox API emulation** from the public API dump: `Instance`, services, signals,
  `Vector3`/`CFrame`/`Color3`/`UDim2` math, `Enum`, attributes, CollectionService tags,
  TweenService, in-memory DataStores, `HttpService` JSON.
- **Executor-compat API**: `getgenv`/`getfenv`, `getrawmetatable`, `hookfunction`,
  `hookmetamethod`, `getinstances`, `firesignal`, `newcclosure`, `loadstring`, …
- **Line-pinned diagnostics**: static lint as you type + runtime line mapping; gutter
  markers, tinted lines and a PROBLEMS tab.
- **Network, safely**: **Virtual** (default — HTTP answered locally, logged, nothing leaves
  the tab), **Off** (like `HttpEnabled = false`), **REAL** (explicit, warned opt-in).
- **Workspace persists** in localStorage; no accounts, no sync, no telemetry.
- Mobile-friendly (drawer sidebar), light/dark themes, find & replace, REPL, live Markdown-free DX.

## Honest limits

- Not the real Roblox engine: no rendering, physics, real networking, Studio, or live DataStores.
- REAL network mode sends script traffic to any server the script names — enable only for scripts you trust.
- Scripts run under a 10,000,000-instruction budget; pathological obfuscated VMs may be cut off.
- `task.wait(n)` is virtual time — N seconds elapse instantly.

## Develop

```bash
npm install
npm run build     # builds dist/ (minified payload, routes, WASM binaries)
npm test          # node unit tests (engines boot minified payload, runtime behavior)
npm run test:e2e  # Playwright browser checks (requires dist/ + a static server on :8321)
```

### Layout

```
index.html            editor template (source for /editor/*)
src/                  app sources: app.js, engine.js, runtime.lua, api-data.lua (generated), style.css, …
  home.html           landing page (source for /home/)
tools/                gen_api_data.js + API dump inputs (API-Dump.json, api-dump.min.json)
test/                 node unit/regression tests (test_payload.js boots minified dist payload on all engines)
e2e/                  Playwright e2e checks (e2e_check, e2e_versions, e2e_repl, e2e_mobile, e2e_net, e2e_routes, e2e_subpath)
docs/unc-ref/         sUNC/UNC reference notes used while building the executor-compat API
test-samples/         obfuscated-sample fixtures for manual local runs (not executed in CI)
dev/                  dev-only screenshots and capture scripts
build.js              the whole build (minify JS/CSS/Lua, generate routes)
```

`src/api-data.lua` is generated — do not edit by hand; run `node tools/gen_api_data.js` instead.

## Deploy to GitHub Pages

1. Push this repo to GitHub.
2. Repo **Settings → Pages → Source: GitHub Actions**.
3. Every push to `main`/`master` rebuilds `dist/` and deploys (`.github/workflows/pages.yml`).

The site works from a project subpath (`https://<user>.github.io/<repo>/`) — all asset
references are relative. `e2e/e2e_subpath.py` verifies the built site served under `/repo/…`.

## Verify the deployment

```bash
python3 -m http.server 8321 -d dist
python3 e2e/e2e_check.py      # default workspace, problems panel, JSON/JS runs
python3 e2e/e2e_versions.py   # Lua 5.1/5.2/5.3/5.4 matrix
python3 e2e/e2e_routes.py     # all /editor/* deep routes + home redirect
python3 e2e/e2e_subpath.py    # project-subpath serving exactly like Pages
```
