from playwright.sync_api import sync_playwright
sample = open('../../test-samples/luraph_v2_9cfd0d1d.lua', 'r', encoding='utf8').read()
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(500)
    pg.fill('#code', sample)
    pg.wait_for_timeout(300)
    pg.keyboard.press('Control+Enter')
    pg.wait_for_timeout(700)
    pg.screenshot(path='lph_run.png', clip={'x': 0, 'y': 0, 'width': 1600, 'height': 950})
    b.close()
