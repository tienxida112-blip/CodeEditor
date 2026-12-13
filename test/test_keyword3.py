from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(500)
    src = 'local x = (1 + 2)\n'
    pg.fill('#code', src)
    pg.wait_for_timeout(200)
    # caret before ')' ; emulate the bracket-match flow used in test_bracket3: click then ArrowRight/ArrowLeft
    pg.click('#code')
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(15, 15); }')
    pg.keyboard.press('ArrowRight'); pg.keyboard.press('ArrowLeft')
    pg.wait_for_timeout(200)
    print('boxes at ):', pg.locator('.bracket-box').count())
    # caret right after '('
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(11, 11); }')
    pg.keyboard.press('ArrowRight'); pg.keyboard.press('ArrowLeft')
    pg.wait_for_timeout(200)
    print('boxes at ( :', pg.locator('.bracket-box').count())
    pg.screenshot(path='keyword_match.png', clip={'x': 0, 'y': 0, 'width': 900, 'height': 200})
    print('errors:', errs if errs else 'none')
    b.close()
