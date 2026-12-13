from playwright.sync_api import sync_playwright

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errors = []
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(800)

    # --- 1) autocomplete: type 'crypt.h' and check popup
    pg.click('#code')
    pg.fill('#code', '')
    pg.type('#code', 'crypt.h', delay=25)
    pg.wait_for_timeout(250)
    popup_visible = pg.locator('#ac-popup').is_visible()
    items = pg.locator('.ac-item').all_inner_texts()
    print('1) autocomplete visible:', popup_visible, '| items:', [t.split('\n')[0] for t in items][:4])

    # accept first suggestion with Tab
    pg.keyboard.press('Tab')
    pg.wait_for_timeout(150)
    print('   after Tab, code line 1:', pg.eval_on_selector('#code', 'el => el.value.split("\\n")[0]'))

    # --- 2) auto-pair + wrap selection with yellow flash
    pg.fill('#code', 'hello world')
    # select "world" (chars 6..11)
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(6, 11); }')
    pg.keyboard.type('(')
    pg.wait_for_timeout(150)
    val = pg.eval_on_selector('#code', 'el => el.value')
    flashes = pg.locator('.wrap-flash').count()
    print('2) wrap selection -> code:', repr(val), '| yellow flashes:', flashes)

    # auto-close pair on empty caret
    pg.fill('#code', 'local x = ')
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(10, 10); }')
    pg.keyboard.type('(')
    pg.wait_for_timeout(150)
    print('   empty auto-close -> code:', repr(pg.eval_on_selector('#code', 'el => el.value')))

    # --- 3) read-only toggle
    pg.click('#readonly-btn')
    pg.wait_for_timeout(150)
    pg.keyboard.type('BLOCKED_TEXT')
    val2 = pg.eval_on_selector('#code', 'el => el.value')
    ro_badge = pg.locator('#readonly-badge').is_visible()
    print('3) readonly on; badge visible:', ro_badge, '| blocked typing ok:', 'BLOCKED_TEXT' not in val2)
    pg.click('#readonly-btn')
    pg.wait_for_timeout(100)
    pg.click('#code')
    pg.keyboard.type('x')
    print('   unlocked, typing works:', pg.eval_on_selector('#code', 'el => el.value').endswith('x'))

    # --- 4) find & replace
    pg.fill('#code', 'foo bar\nfoo baz\nqux foo')
    pg.keyboard.press('Control+f')
    pg.wait_for_timeout(150)
    pg.keyboard.type('foo')
    pg.wait_for_timeout(200)
    hits = pg.locator('.find-hit, .find-current').count()
    count_text = pg.locator('#find-count').inner_text()
    print('4) find bar open:', pg.locator('#findbar').is_visible(), '| hits overlaid:', hits, '| count:', count_text)
    pg.keyboard.press('Control+h')
    pg.wait_for_timeout(200)
    pg.wait_for_timeout(150)
    pg.fill('#replace-input', 'FOO')
    pg.click('#replace-all')
    pg.wait_for_timeout(200)
    print('   after replace all:', repr(pg.eval_on_selector('#code', 'el => el.value')))
    pg.keyboard.press('Escape')
    pg.wait_for_timeout(100)

    # --- 5) diagnostics squiggle: lint a file with an obvious error and check .diag-squiggle
    pg.fill('#code', 'local x = 1\nthis is not lua @@@\nprint(x)\n')
    pg.keyboard.press('Control+Enter')
    pg.wait_for_timeout(1500)
    squiggles = pg.locator('.diag-squiggle').count()
    gutter_marks = pg.locator('.gnum-error, .gnum-warn').count()
    print('5) squiggles:', squiggles, '| gutter marks:', gutter_marks)

    # --- 6) soft wrap toggle
    pg.click('#wrap-btn')
    pg.wait_for_timeout(150)
    gutter_hidden = pg.eval_on_selector("#editor-gutter", "el => getComputedStyle(el).display") == "none"
    wrap_cls = pg.eval_on_selector('#editor-wrap', 'el => el.classList.contains("soft-wrap")')
    print('6) soft-wrap on: gutter hidden:', gutter_hidden, '| class applied:', wrap_cls)
    pg.click('#wrap-btn')
    pg.wait_for_timeout(150)

    # --- 7) state still healthy: run a valid script
    pg.fill('#code', 'print("works:", 6 * 7)\n')
    pg.keyboard.press('Control+Enter')
    pg.wait_for_timeout(1200)
    out = pg.locator('#console').inner_text()
    print('7) run output contains 42:', '42' in out)

    pg.screenshot(path='editor_powerups.png')
    print('console errors:', errors if errors else 'none')
    b.close()

# --- 8) screenshot pass: autocomplete popup + findbar + squiggle for visual check
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(700)
    # seed a script with an error and UNC globals to show off features
    pg.fill('#code', 'local part = Instance.new("Part")\nhookf\n')
    pg.click('#code')
    pg.eval_on_selector('#code', 'el => { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }')
    pg.keyboard.type('u', delay=60)
    pg.wait_for_timeout(300)
    pg.screenshot(path='ac_popup.png')
    print('ac popup visible for "hookfu":', pg.locator('#ac-popup').is_visible(), '| items:', pg.locator('.ac-item').count())
    b.close()
