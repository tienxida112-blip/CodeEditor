#!/usr/bin/env python3
"""REPL: engine follows active file dialect; session resets on dialect switch."""
import json
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8321/editor/'
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.goto(URL, wait_until='load')
    page.wait_for_timeout(1500)

    def repl_type(text):
        page.fill('#repl-input', text)
        page.keyboard.press('Enter')
        page.wait_for_timeout(1200)
        return page.inner_text('#console')

    # plain lua active -> REPL on Lua 5.3 (fengari)
    page.locator('#file-list .file-item', has_text='plain_lua.lua').click()
    page.wait_for_timeout(300)
    out = repl_type('1 + 1')
    print('5.3 repl:', '2' in out.splitlines()[-1] or '2' in out)

    # switch to 5.1 -> session resets, note printed
    page.select_option('#lua-version-select', 'lua51')
    out = repl_type('1 + 1')
    print('5.1 switch note:', 'fresh Lua 5.1 session' in out)
    print('5.1 repl result 2:', any('OUT' == l or l == '2' for l in out.splitlines()) or '\n2\n' in out or out.rstrip().endswith('2'))

    # 5.4 path
    page.select_option('#lua-version-select', 'lua54')
    out = repl_type('string.pack and string.pack("i8", 42) and 99 or -1')
    print('5.4 string.pack works:', '99' in out)

    # back to roblox file -> REPL on Luau; state resets
    page.locator('#file-list .file-item', has_text='demo_roblox.lua').click()
    page.wait_for_timeout(300)
    out = repl_type('typeof(Vector3.new(1,2,3))')
    print('luau repl:', 'Vector3' in out)
    print('=== console errors:', json.dumps(errors))
    browser.close()
