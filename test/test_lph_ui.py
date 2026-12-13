from playwright.sync_api import sync_playwright
sample = open('../test-samples/luraph_v2_9cfd0d1d.lua', 'r', encoding='utf8').read()
print('sample bytes:', len(sample))
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(600)
    pg.fill('#code', sample)
    pg.wait_for_timeout(400)
    pg.keyboard.press('Control+Enter')
    pg.wait_for_timeout(800)
    out = pg.locator('#console').inner_text()
    print('---- console ----')
    print(out)
    print('page errors:', errs if errs else 'none')
    b.close()
