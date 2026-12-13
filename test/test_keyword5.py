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

    caret = src.index('while')
    def set_caret(off):
        pg.eval_on_selector('#code', '(el, off) => { el.focus(); el.setSelectionRange(off, off); el.dispatchEvent(new Event("click", {bubbles:true})); }', off)
        pg.wait_for_timeout(120)
        return pg.locator('.bracket-box').count()

    print('wrap state at start:', pg.evaluate("localStorage.getItem('luau-wrap')"))
    print('boxes on while (wrap off):', set_caret(caret))

    pg.click('#wrap-btn')  # wrap ON
    pg.wait_for_timeout(200)
    print('wrap now:', pg.evaluate("localStorage.getItem('luau-wrap')"), '| aria-pressed:', pg.get_attribute('#wrap-btn', 'aria-pressed'))
    print('boxes on while (wrap on):', set_caret(caret))

    pg.click('#wrap-btn')  # wrap OFF
    pg.wait_for_timeout(200)
    print('wrap now:', pg.evaluate("localStorage.getItem('luau-wrap')"), '| aria-pressed:', pg.get_attribute('#wrap-btn', 'aria-pressed'))
    print('boxes on while (wrap off):', set_caret(caret))
    close = src.index(')')
    print('boxes at ) caret:', set_caret(close))
    print('errors:', errs if errs else 'none')
    b.close()
