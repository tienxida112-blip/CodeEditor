#!/usr/bin/env python3
"""Mobile-viewport smoke test: 390x844 (iPhone 12/13/14)."""
import json
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8321/editor/'
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 390, 'height': 844}, is_mobile=True, has_touch=True)
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
    page.goto(URL, wait_until='load')
    page.wait_for_timeout(1800)

    sw = page.evaluate("document.documentElement.scrollWidth")
    print('horizontal overflow (scrollWidth):', sw, '| viewport 390')

    # header wraps, controls visible?
    for sel in ['#run-btn', '#net-btn', '#lua-version-select']:
        print(sel, 'visible:', page.locator(sel).is_visible())

    # 1. run the Roblox demo on mobile
    page.click('#run-btn')
    page.wait_for_timeout(2500)
    out = page.inner_text('#console')
    print('demo ran, contains "All done!":', 'All done!' in out)

    # 2. open the files drawer via rail, switch to plain lua, dropdown appears
    page.locator('.rail-btn[data-panel="files"]').click()
    page.wait_for_timeout(400)
    print('drawer open:', page.evaluate("document.body.classList.contains('sidebar-open')"))
    page.locator('#file-list .file-item', has_text='plain_lua.lua').click()
    page.wait_for_timeout(500)
    print('drawer closed after file open:', not page.evaluate("document.body.classList.contains('sidebar-open')"))
    print('dropdown visible:', page.locator('#lua-version-select').is_visible())
    page.select_option('#lua-version-select', 'lua54')
    page.click('#run-btn')
    page.wait_for_timeout(1500)
    out = page.inner_text('#console')
    print('lua54 run ok (Vec(42)):', 'Vec(42)' in out)

    # 3. open + close drawer via backdrop
    page.locator('.rail-btn[data-panel="api"]').click()
    page.wait_for_timeout(400)
    print('drawer open (api):', page.evaluate("document.body.classList.contains('sidebar-open')"))
    page.mouse.click(377, 420)  # backdrop area right of the drawer (drawer covers the left part)
    page.wait_for_timeout(400)
    print('drawer closed via backdrop:', not page.evaluate("document.body.classList.contains('sidebar-open')"))

    # 4. about panel opens too
    page.locator('.rail-btn[data-panel="about"]').click()
    page.wait_for_timeout(400)
    print('about drawer open:', page.evaluate("document.body.classList.contains('sidebar-open')"))
    print('about text has Luau VM:', 'genuine Luau VM' in page.inner_text('#panel-about'))

    # 5. backdrop hidden on desktop-ish width
    sw2 = page.evaluate("document.documentElement.scrollWidth")
    print('horizontal overflow at end:', sw2)
    print('=== console errors:', json.dumps(errors))
    browser.close()
