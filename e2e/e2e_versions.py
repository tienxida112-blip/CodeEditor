#!/usr/bin/env python3
"""Verify the Lua-version picker end to end in a real browser (dist/ on :8321)."""
import sys, json
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8321/editor/'
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.on('pageerror', lambda exc: errors.append('pageerror: ' + str(exc)))
    page.goto(URL, wait_until='load')
    page.wait_for_timeout(1500)

    # open the plain Lua sample
    page.locator('#file-list .file-item', has_text='plain_lua.lua').click()
    page.wait_for_timeout(300)

    # dropdown must be visible and default to lua53
    sel = page.locator('#lua-version-select')
    print('dropdown visible on lua file:', sel.is_visible())
    print('dropdown value (default):', sel.input_value())
    print('status engine:', page.inner_text('#status-engine'))

    for ver, needle in [('lua53', 'fib(12) =\t144'), ('lua51', 'fib(12) =\t144'), ('lua52', 'fib(12) =\t144'), ('lua54', 'fib(12) =\t144')]:
        page.select_option('#lua-version-select', ver)
        page.click('#run-btn')
        page.wait_for_timeout(1800)
        out = page.inner_text('#console')
        print(f'--- {ver} run ---')
        print('\n'.join(out.splitlines()[-9:]))
        print(f'--- ok {needle in out} | status engine:', page.inner_text('#status-engine'))

    # switch back to the Roblox demo: dropdown hides, engine label flips to Luau VM
    page.locator('#file-list .file-item', has_text='demo_roblox.lua').click()
    page.wait_for_timeout(300)
    print('dropdown hidden on roblox file:', not sel.is_visible())
    print('status engine (roblox):', page.inner_text('#status-engine'))

    # persistence check
    page.goto(URL, wait_until='load')
    page.wait_for_timeout(1200)
    page.locator('#file-list .file-item', has_text='plain_lua.lua').click()
    page.wait_for_timeout(300)
    print('dropdown value after reload:', sel.input_value())

    print('=== console errors:', json.dumps(errors))
    browser.close()
