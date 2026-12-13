from playwright.sync_api import sync_playwright

SRC = """local function greet(name)
    if name == "x" then
        print("a")
    elseif name == "y" then
        print("b")
    else
        print("c")
    end
end

local t = 0
while t < 10 do
    t += 1
end

for i = 1, 10 do
    t += i
end

repeat
    t -= 1
until t <= 0

do
    local inner = true
    if inner then print("inner") end
end

local s = string.format("if do not (this)", t)
-- if this is in a comment then it does not count
local long = [[do while if]]
"""

with sync_playwright() as p:
    b = p.chromium.launch()
    pg = b.new_page(viewport={'width': 1600, 'height': 950})
    errs = []
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8321/editor/', wait_until='networkidle', timeout=30000)
    pg.wait_for_timeout(700)
    pg.fill('#code', SRC)
    pg.wait_for_timeout(300)

    def boxes_at(offset, label):
        # offset = char index at which to place caret; focus with that selection
        pg.eval_on_selector('#code', '(el, off) => { el.focus(); el.setSelectionRange(off, off); el.dispatchEvent(new Event("click", {bubbles:true})); }', offset)
        pg.wait_for_timeout(150)
        n = pg.locator('.bracket-box').count()
        # collect box lefts to distinguish open/mate boxes
        lefts = pg.eval_on_selector_all('.bracket-box', 'els => els.map(e => e.style.left + " @top=" + e.style.top)')
        print(f'{label}: boxes={n} [{", ".join(lefts)}]')
        return n

    # find offsets of keywords in SRC
    def find(sub, start=0):
        return SRC.index(sub, start)

    boxes_at(find('if name') , 'caret on if')
    boxes_at(find('elseif') , 'caret on elseif')
    boxes_at(find('else\n') , 'caret on else')
    boxes_at(find('end\n\nlocal t') , 'caret on end (if)')
    boxes_at(find('function greet'), 'caret on function')
    boxes_at(find('while t') , 'caret on while')
    boxes_at(find('for i')   , 'caret on for')
    boxes_at(find('repeat')  , 'caret on repeat')
    boxes_at(find('until')   , 'caret on until')
    boxes_at(find('do\n    local inner'), 'caret on standalone do')
    boxes_at(find('do not')  , 'caret on do inside STRING (should NOT box)')
    boxes_at(find('while if]]'), 'caret on if inside long string (should NOT box)')

    print('page errors:', errs if errs else 'none')
    b.close()
