#!/usr/bin/env python3
"""End-to-end smoke test of the built Luau Workbench (dist/) via headless Chromium."""
import sys, time, json
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8321/editor/'
errors, warnings = [], []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.on('console', lambda msg: (errors if msg.type == 'error' else warnings).append(msg.text) if msg.type in ('error', 'warning') else None)
    page.on('pageerror', lambda exc: errors.append('pageerror: ' + str(exc)))

    page.goto(URL, wait_until='load')
    page.wait_for_timeout(1200)

    print('=== title:', page.title())
    print('=== errors after load:', json.dumps(errors, indent=1))

    # --- 1. default tab is the Roblox demo, run it
    page.click('#run-btn')
    page.wait_for_timeout(2500)
    out = page.inner_text('#console')
    print('=== console after Roblox demo run ===')
    print(out)
    print('=== errors after run:', json.dumps(errors, indent=1))

    # --- 2. switch language to Python and run python sample
    page.locator('#file-list .file-item', has_text='script.py').click()
    page.wait_for_timeout(300)
    page.click('#run-btn')
    page.wait_for_timeout(2500)
    out = page.inner_text('#console')
    print('=== console after Python run ===')
    print(out)

    # --- 3. JSON validate
    page.locator('#file-list .file-item', has_text='config.json').click()
    page.wait_for_timeout(300)
    page.click('#run-btn')
    page.wait_for_timeout(500)
    out = page.inner_text('#console')
    print('=== console after JSON validate ===')
    print(out)

    # --- 4. JavaScript
    page.locator('#file-list .file-item', has_text='script.js').click()
    page.wait_for_timeout(300)
    page.click('#run-btn')
    page.wait_for_timeout(800)
    out = page.inner_text('#console')
    print('=== console after JS run ===')
    print(out)

    # --- 5. REPL
    page.locator('#file-list .file-item', has_text='demo_roblox.lua').click()
    page.wait_for_timeout(300)
    page.fill('#repl-input', 'typeof(Vector3.new(1,2,3))')
    page.keyboard.press('Enter')
    page.wait_for_timeout(800)
    out = page.inner_text('#console')
    print('=== console after REPL typeof ===')
    print(out)

    # --- 5b. diagnostics: deliberately broken Lua gets line-numbered markers
    page.locator('#file-list .file-item', has_text='plain_lua.lua').click()
    page.wait_for_timeout(300)
    page.fill('#code', 'local x = 1\nfunction broken(\n  print(x\n')
    page.wait_for_timeout(700)
    badge = page.inner_text('#problems-count')
    errlines = page.locator('#editor-gutter .gnum-error').count()
    overlays = page.locator('.diag-line.diag-error').count()
    print('=== problems badge (broken lua):', badge, '| gnum-error lines:', errlines, '| error overlays:', overlays)
    page.click('#ctab-problems')
    page.wait_for_timeout(200)
    problems = page.locator('#problems .problem').count()
    first_loc = page.locator('#problems .problem .p-loc').first.inner_text() if problems else 'NONE'
    first_msg = page.locator('#problems .problem .p-msg').first.inner_text() if problems else 'NONE'
    print('=== problem rows:', problems, '| first:', first_loc, '—', first_msg)
    status_visible = page.locator('#status-diags').is_visible()
    print('=== status-diags visible:', status_visible)
    # click the first problem -> jump to line
    if problems:
        page.locator('#problems .problem').first.click()
        page.wait_for_timeout(150)
        print('=== jumpToLine selection length:', page.evaluate("document.getElementById('code').selectionEnd - document.getElementById('code').selectionStart"))
    page.click('#ctab-output')

    # --- 5c. fix the code -> diagnostics clear
    page.fill('#code', 'local x = 1\nprint("fixed", x)\n')
    page.wait_for_timeout(700)
    print('=== problems badge (fixed lua):', page.inner_text('#problems-count'))

    # --- 5d. broken JSON gets a line number too
    page.locator('#file-list .file-item', has_text='config.json').click()
    page.wait_for_timeout(300)
    page.fill('#code', '{\n  "name": "x",\n  "broken": }\n')
    page.wait_for_timeout(700)
    page.click('#ctab-problems')
    first_loc = page.locator('#problems .problem .p-loc').first.inner_text()
    first_msg = page.locator('#problems .problem .p-msg').first.inner_text()
    print('=== json problem:', first_loc, '—', first_msg)
    page.click('#ctab-output')
    page.locator('#file-list .file-item', has_text='config.json').click()
    page.click('#reset-samples')
    page.wait_for_timeout(400)

    # --- 6. API dump panel
    page.click('.rail-btn[data-panel="api"]')
    page.wait_for_timeout(400)
    stats = page.inner_text('#api-stats')
    print('=== api stats:', stats)
    page.fill('#api-search', 'Part')
    page.wait_for_timeout(700)
    first = page.locator('.api-class .cls-name').first
    print('=== first api match:', first.inner_text() if first.count() else 'NONE')

    # --- 7. theme toggle
    page.click('#theme-toggle')
    theme = page.get_attribute('html', 'data-theme')
    print('=== theme after toggle:', theme)
    page.click('#theme-toggle')

    # --- 8. tabs/status bar
    print('=== status lang:', page.inner_text('#status-lang'))
    print('=== tab count:', page.locator('.tab').count())
    page.screenshot(path='dev/screenshots/e2e_screenshot.png')
    page.set_viewport_size({'width': 1280, 'height': 800})

    print('=== TOTAL console errors:', len(errors))
    for e in errors:
        print('  ERR:', e[:500])

    browser.close()

sys.exit(1 if errors else 0)
