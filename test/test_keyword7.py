from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1100, 'height': 600})
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(500)
    src = 'local t = 0\nwhile t < 10 do\n    t += 1\nend\n'
    pg.fill('#code', src)
    pg.wait_for_timeout(400)
    pg.click('button:has-text("PROBLEMS"), #problems-btn, [id*="problems"]') if pg.locator('button:has-text("PROBLEMS"), #problems-btn, [id*="problems"]').count() else None
    pg.wait_for_timeout(200)
    try:
        txt = pg.locator('#problems-panel, .problems-panel, #problems-list, [id*="problem"]').all_inner_texts()
        print('problems panel text:', [t[:200] for t in txt])
    except Exception as e:
        print('no problems panel readable:', e)
    b.close()
