from playwright.sync_api import sync_playwright

UNC_TEST = """-- UNC / sUNC smoke test in the workbench
print('identifyexecutor:', (identifyexecutor and identifyexecutor()))
print('crypt.hash md5:', crypt.hash('abc', 'md5'))
print('crypt.hash sha384:', crypt.hash('abc', 'sha384'))
print('base64 roundtrip:', crypt.base64decode(crypt.base64encode('luau \\xe2\\x9c\\x93')))
writefile('workbench/test.txt', 'hello UNC')
print('readfile:', readfile('workbench/test.txt'), 'isfile:', isfile('workbench/test.txt'))
local p = Instance.new('Part')
print('typeof p:', typeof(p), 'p.Name:', p.Name)
local distinct = cloneref(p) ~= p
print('cloneref distinct:', distinct, 'compareinstances:', compareinstances(cloneref(p), p))
local fired = 0
local conn = p.Touched:Connect(function() fired = fired + 1 end)
firesignal(p.Touched, p)
print('firesignal -> Touched handlers:', fired)
local c = getconnections(p.Touched)[1]
print('getconnections:', c.Enabled, type(c.Fire))
local getter = loadstring('return 2 + 2')
print('loadstring exec closure:', isexecutorclosure(getter), getter())
print('Drawing:', (Drawing and Drawing.new('Line') and 'Drawing ok' or 'missing'))
print('gethui:', typeof(gethui()))
print('getnamecallmethod:', getnamecallmethod())
warn('diagnostics line check: this warning should carry a line number')
"""

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errors = []
    pg.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errors.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(800)
    pg.screenshot(path='editor_empty.png')

    # inject the smoke test into the editor and run it
    pg.fill('#code', UNC_TEST)
    pg.click('#run-btn')
    pg.wait_for_timeout(2500)
    pg.screenshot(path='editor_run.png')

    out_text = pg.locator('#output').inner_text() if pg.locator('#output').count() else '(no #output)'
    print('=== OUTPUT TEXT (first 2500 chars) ===')
    print(out_text[:2500])
    print('=== console errors:', errors if errors else 'none')
    b.close()
