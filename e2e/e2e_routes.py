#!/usr/bin/env python3
"""Verify every /editor/<mode>/ deep route boots the editor in the right mode (dist/ on :8321)."""
import json
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:8321'
CASES = [
    ('lua51',  'lua',        'lua51',  'Lua 5.1'),
    ('lua52',  'lua',        'lua52',  'Lua 5.2'),
    ('lua53',  'lua',        'lua53',  'Lua 5.3'),
    ('lua54',  'lua',        'lua54',  'Lua 5.4'),
    ('luau',   'luau',       None,     'Luau'),
    ('roblox', 'roblox',     None,     'Roblox'),
    ('js',     'javascript', None,     'JavaScript'),
    ('json',   'json',       None,     'JSON'),
    ('python', 'python',     None,     'Python'),
]
errors = []
failures = []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))

    for mode, lang, lua_ver, label in CASES:
        page.goto(f'{BASE}/editor/{mode}/', wait_until='load')
        page.wait_for_timeout(1400)
        got_lang = page.input_value('#lang-select')
        got_ver = page.input_value('#lua-version-select')
        title = page.title()
        engine = page.inner_text('#status-engine')
        ok = got_lang == lang and (lua_ver is None or got_ver == lua_ver)
        if not ok:
            failures.append(f'{mode}: lang={got_lang} ver={got_ver} title={title!r}')
        print(f'{mode:7s} lang={got_lang:10s} ver={got_ver:6s} title={title!r} engine={engine}')

    # /editor/ root boots the default (roblox) workspace
    page.goto(f'{BASE}/editor/', wait_until='load')
    page.wait_for_timeout(1400)
    print('editor root lang:', page.input_value('#lang-select'), '| title:', page.title())

    # root / redirects to /home/ and the landing page renders + links work
    page.goto(f'{BASE}/', wait_until='load')
    page.wait_for_timeout(1500)
    print('root landed on:', page.url, '| title:', page.title())
    hero_btn = page.locator('.cta-row .btn.primary').first
    print('hero CTA:', hero_btn.inner_text())
    page.goto(f'{BASE}/home/', wait_until='load')
    page.wait_for_timeout(800)
    links = page.locator('.modes a.mode').count()
    print('mode cards on home:', links)
    hrefs = page.locator('.modes a.mode').evaluate_all('els => els.map(e => e.getAttribute("href"))')
    wasm404 = [h for h in hrefs if not h.startswith('../editor/')]
    print('mode hrefs ok:', not wasm404, hrefs[:3], '...')

    print('=== console errors:', json.dumps(errors))
    browser.close()

if failures:
    print('FAILURES:', failures)
    raise SystemExit(1)
print('ROUTES E2E PASS')
