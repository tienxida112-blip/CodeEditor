#!/usr/bin/env python3
"""Serve dist/ under a project-style subpath and run the app exactly as GitHub Pages would."""
import json, os, shutil, subprocess, sys, time, socket
from playwright.sync_api import sync_playwright

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DIST = os.path.join(ROOT, 'dist')
PAGEROOT = '/tmp/pages-root'
PORT = 8323
BASE = f'http://127.0.0.1:{PORT}/repo/'

def wait_port(port, timeout=10):
    end = time.time() + timeout
    while time.time() < end:
        try:
            with socket.create_connection(('127.0.0.1', port), 0.5):
                return True
        except OSError:
            time.sleep(0.15)
    return False

shutil.rmtree(PAGEROOT, ignore_errors=True)
os.makedirs(PAGEROOT)
os.symlink(DIST, os.path.join(PAGEROOT, 'repo'))
server = subprocess.Popen([sys.executable, '-m', 'http.server', str(PORT), '--bind', '127.0.0.1'],
                          cwd=PAGEROOT, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
try:
    if not wait_port(PORT):
        print('server did not start'); sys.exit(1)
    errors, notfound = [], []
    with sync_playwright() as p:
        browser = p.chromium.launch()
        page = browser.new_page(viewport={'width': 1440, 'height': 900})
        page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
        page.on('pageerror', lambda e: errors.append('pageerror: ' + str(e)))
        page.on('response', lambda r: notfound.append(r.url) if r.status >= 400 else None)

        # 1. root redirects to the home page
        page.goto(BASE, wait_until='load')
        page.wait_for_timeout(1200)
        print('root landed on:', page.url)
        assert '/repo/home/' in page.url, 'root did not redirect to /repo/home/'
        assert 'Luau Workbench' in page.title()
        page.click('text=Launch the editor')
        page.wait_for_url('**/repo/editor/**', timeout=10000)
        print('home -> editor:', page.url)

        # 2. editor at a deep route; run the Roblox demo
        page.goto(BASE + 'editor/', wait_until='load')
        page.wait_for_timeout(2000)
        page.click('#run-btn')
        page.wait_for_timeout(2500)
        out = page.inner_text('#console')
        print('demo contains "All done!":', 'All done!' in out)
        assert 'All done!' in out

        # 3. deep route /editor/lua52/ boots Lua 5.2 and runs fib
        page.goto(BASE + 'editor/lua52/', wait_until='load')
        page.wait_for_timeout(1500)
        print('lua52 title:', page.title())
        assert page.input_value('#lua-version-select') == 'lua52'
        page.click('#run-btn')
        page.wait_for_timeout(3000)
        out = page.inner_text('#console')
        print('lua52 fib(12):', 'fib(12)' in out and '144' in out)
        assert '144' in out

        # 4. deep route /editor/python/ boots python mode
        page.goto(BASE + 'editor/python/', wait_until='load')
        page.wait_for_timeout(1500)
        assert page.input_value('#lang-select') == 'python'
        print('python mode title:', page.title())

        print('HTTP>=400:', json.dumps(notfound))
        print('console errors:', json.dumps(errors))
        assert not notfound, 'subpath assets failed to load'
        assert not errors, 'console errors under subpath'
        browser.close()
    print('SUBPATH E2E PASS')
finally:
    server.terminate()
    try: server.wait(5)
    except Exception: server.kill()
    shutil.rmtree(PAGEROOT, ignore_errors=True)
