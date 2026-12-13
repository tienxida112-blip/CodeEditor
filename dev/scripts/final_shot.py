from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1440, 'height': 900})
    pg.goto('http://127.0.0.1:8321/editor/index.html', wait_until='load')
    pg.wait_for_timeout(900)
    pg.click('#run-btn')
    pg.wait_for_timeout(2000)
    pg.screenshot(path='final_screenshot.png')
    b.close()
print('done')
