from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(500)
    code = 'local t = { a = (1 + 2) }\nprint(t.a)\n'
    pg.fill('#code', code)
    info = pg.eval_on_selector('#code', '''el => {
      const v = el.value;
      return { openBrace: v.indexOf('{'), closeBrace: v.indexOf('}'), openParen: v.indexOf('('), closeParen: v.indexOf(')') };
    }''')
    print(info)
    def boxes_after(pos):
        pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(%d, %d); }' % (pos, pos))
        pg.keyboard.press('ArrowRight')  # nudge caret to trigger keyup handler
        pg.keyboard.press('ArrowLeft')
        pg.wait_for_timeout(150)
        return pg.locator('.bracket-box').count()
    # caret right after '(' should box both parens
    print('caret after ( ->', boxes_after(info['openParen'] + 1))
    # caret right before ')' should box both parens
    print('caret before ) ->', boxes_after(info['closeParen']))
    # caret right after '{' 
    print('caret after { ->', boxes_after(info['openBrace'] + 1))
    # caret far away (on print line, middle of t.a)
    idx_ta = code.index('t.a', code.index('print'))
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(%d, %d); }' % (idx_ta, idx_ta))
    pg.keyboard.press('ArrowRight'); pg.keyboard.press('ArrowLeft')
    pg.wait_for_timeout(150)
    print('caret on plain text ->', pg.locator('.bracket-box').count())
    pg.screenshot(path='bracket_match.png', clip={'x': 0, 'y': 0, 'width': 1600, 'height': 250})
    print('errors:', errs if errs else 'none')
    b.close()
