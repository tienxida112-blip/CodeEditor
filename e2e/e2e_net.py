#!/usr/bin/env python3
"""Network-mode UI smoke test: pill text + cycling through Virtual -> Off -> REAL."""
import json, time
from playwright.sync_api import sync_playwright

URL = 'http://127.0.0.1:8321/editor/'
errors = []

with sync_playwright() as p:
    browser = p.chromium.launch()
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.on('console', lambda msg: errors.append(msg.text) if msg.type == 'error' else None)
    page.on('pageerror', lambda exc: errors.append('pageerror: ' + str(exc)))
    page.goto(URL, wait_until='load')
    page.wait_for_timeout(800)

    def pill():
        return page.inner_text('#offline-pill').strip()

    print('initial pill:', pill())
    assert 'offline' in pill().lower(), 'default should be Virtual (100% offline)'

    # cycle: Virtual -> Off
    page.click('#net-btn')
    page.wait_for_timeout(150)
    print('after 1st click:', pill())
    assert 'off' in pill().lower(), 'second state should be HTTP off'

    # cycle: Off -> REAL
    page.click('#net-btn')
    page.wait_for_timeout(150)
    pill_real = pill()
    print('after 2nd click:', pill_real)
    assert 'real' in pill_real.lower(), 'third state should be NETWORK REAL'
    cls = page.get_attribute('#offline-pill', 'class') or ''
    print('pill class:', cls)
    assert 'pill-real' in cls

    # cycle back: REAL -> Virtual
    page.click('#net-btn')
    page.wait_for_timeout(150)
    print('after 3rd click:', pill())
    assert 'offline' in pill().lower()

    # run the default Roblox demo to make sure the engine still boots cleanly
    page.click('#run-btn')
    page.wait_for_timeout(2500)
    out = page.inner_text('#console')
    print('=== console after default run (first 400 chars) ===')
    print(out[:400])
    print('=== JS errors:', json.dumps(errors, indent=1))
    browser.close()
