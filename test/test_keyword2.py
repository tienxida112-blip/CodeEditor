from playwright.sync_api import sync_playwright

SRC = """local t = 0
while t < 10 do
    t += 1
end

for i = 1, 10 do
    t += i
end
"""
UNTERMINATED = "if true then\n    print('no end')\n"

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(700)
    pg.fill('#code', SRC)
    pg.wait_for_timeout(200)

    def boxes_at(offset, label):
        pg.eval_on_selector('#code', '(el, off) => { el.focus(); el.setSelectionRange(off, off); el.dispatchEvent(new Event("click", {bubbles:true})); }', offset)
        pg.wait_for_timeout(150)
        lefts = pg.eval_on_selector_all('.bracket-box', 'els => els.map(e => e.style.left + " @top=" + e.style.top)')
        print(f'{label}: boxes={len(lefts)} [{", ".join(lefts)}]')

    boxes_at(SRC.index('do\n    t += 1'), 'while-do (alias)')
    boxes_at(SRC.index('do\n    t += i'), 'for-do (alias)')

    # unterminated block
    pg.fill('#code', UNTERMINATED)
    pg.wait_for_timeout(200)
    boxes_at(0, 'unterminated if')

    # bracket boxes still work inside parens (keyword fallback must not steal them)
    pg.fill('#code', 'local x = (1 + 2) * 3\n')
    pg.wait_for_timeout(200)
    boxes_at(12, 'caret after ( (bracket expected)')

    # wrap toggle disables boxes
    pg.fill('#code', 'local x = (1 + 2)\n')
    pg.wait_for_timeout(150)
    wrap_btn = pg.locator('#wrap-btn, [title*="wrap" i], [id*="wrap" i]')
    print('wrap controls found:', wrap_btn.count())
    print('page errors:', errs if errs else 'none')
    b.close()
