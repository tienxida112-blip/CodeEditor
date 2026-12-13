from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(500)
    pg.evaluate("localStorage.setItem('luau-wrap', '0')")
    pg.reload(wait_until='networkidle')
    pg.wait_for_timeout(500)

    src = 'local x = (1 + 2)\nwhile true do break end\n'
    pg.fill('#code', src)
    pg.wait_for_timeout(150)
    pg.click('#code')
    # ')' is at index 16 ("local x = (1 + 2)")
    idx_close = src.index(')')
    pg.eval_on_selector('#code', '(el, off) => { el.focus(); el.setSelectionRange(off, off); }', idx_close)
    pg.keyboard.press('ArrowLeft'); pg.wait_for_timeout(150)
    print('boxes at ) via arrows:', pg.locator('.bracket-box').count())

    # now toggle word wrap and confirm boxes are suppressed
    pg.click('#wrap-btn')
    pg.wait_for_timeout(200)
    idx_while = src.index('while')
    pg.eval_on_selector('#code', '(el, off) => { el.focus(); el.setSelectionRange(off, off); el.dispatchEvent(new Event("click", {bubbles:true})); }', idx_while)
    pg.wait_for_timeout(150)
    print('boxes with wrap ON:', pg.locator('.bracket-box').count())
    pg.click('#wrap-btn')  # back off
    pg.wait_for_timeout(200)
    print('boxes with wrap OFF again:', pg.locator('.bracket-box').count())
    print('errors:', errs if errs else 'none')
    pg.screenshot(path='keyword_match.png')
    b.close()
