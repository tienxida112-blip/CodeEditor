from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(600)
    pg.fill('#code', 'local t = { a = (1 + 2), b = "str (not a bracket)" }\nprint(t.a)\n')
    # caret at end of line 1 (right after '}') -> bracket boxes on the { and }
    pg.click('#code')
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(34, 34); }')
    pg.keyboard.press('ArrowLeft')   # caret before '}'? -> char at caret / before caret logic fires
    pg.wait_for_timeout(200)
    n = pg.locator('.bracket-box').count()
    print('boxes when caret on/near brace:', n)
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(12, 12); }')  # after '('
    pg.keyboard.press('ArrowRight')
    pg.wait_for_timeout(200)
    print('boxes near paren:', pg.locator('.bracket-box').count())
    pg.screenshot(path='bracket_match.png', clip={'x': 0, 'y': 0, 'width': 1600, 'height': 300})
    print('page errors:', errs if errs else 'none')
    b.close()
