from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1100, 'height': 500})
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(500)
    pg.evaluate("localStorage.setItem('luau-wrap', '0')")
    src = 'local t = 0\nwhile t < 10 do\n    t += 1\nend\n'
    pg.fill('#code', src)
    pg.wait_for_timeout(200)
    caret = src.index('while')
    pg.eval_on_selector('#code', '(el, off) => { el.focus(); el.setSelectionRange(off, off); el.dispatchEvent(new Event("click", {bubbles:true})); }', caret)
    pg.wait_for_timeout(250)
    print('boxes:', pg.locator('.bracket-box').count())
    pg.screenshot(path='keyword_match.png', clip={'x': 250, 'y': 60, 'width': 750, 'height': 260})
    b.close()
