from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1280, 'height': 900})
    pg.goto('http://127.0.0.1:8321/editor/index.html', wait_until='load')
    pg.wait_for_timeout(800)
    pg.click('.rail-btn[data-panel="about"]')
    pg.wait_for_timeout(300)
    pg.screenshot(path='about_screenshot.png')
    b.close()
print('done')
