(async function main() {
const fs = require('fs');
const path = require('path');
global.fengari = require('fengari');
const engine = require('../src/engine.js');

const apiData = fs.readFileSync(path.join(__dirname, '..', 'src', 'api-data.lua'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime.lua'), 'utf8');
// raise budget via runOpts.maxSteps below (string replacement no longer applies)

async function makeSession(verbose) {
  const lines = [];
  const t0 = Date.now();
  const session = await engine.createSession({
    apiData, runtime,
    onOutput: (level, text) => lines.push(`[${level}] ${text}`),
  });
  const bootMs = Date.now() - t0;
  return { session, lines, bootMs };
}

const { session, lines, bootMs } = await makeSession();
console.log('boot ok:', session.ready, 'in', bootMs, 'ms', session.bootError || '');
if (session.bootError) { console.log(lines.join('\n')); process.exit(1); }

const test = `
print('=== basic print & types ===')
print('hello', 42, true, nil)
print('type:', type('s'), type(1), type(true), type({}), type(print), type(nil), type(newproxy and 'x' or 'x'))
print('typeof:', typeof('s'), typeof(42), typeof(true), typeof({}), typeof(function() end))

print('=== Vector3 ===')
local v = Vector3.new(1, 2, 3)
local w = Vector3.new(4, 5, 6)
print('v:', tostring(v))
print('v+w:', tostring(v + w))
print('v*2:', tostring(v * 2))
print('v:Cross(w):', tostring(v:Cross(w)))
print('v.Magnitude:', v.Magnitude)
print('v.Unit.Magnitude:', v.Unit.Magnitude)
print('dot:', v:Dot(w))
print('type vs typeof:', type(v), typeof(v))

print('=== Color3 ===')
local c = Color3.fromRGB(255, 128, 0)
print('c:', tostring(c), c.R, c.G, c.B)
print('hsv:', Color3.fromHSV(0.5, 0.5, 0.25):ToHSV())
print('typeof:', typeof(c), 'type:', type(c))

print('=== Enum ===')
print('material:', tostring(Enum.Material.Grass), Enum.Material.Grass.Value)
print('typeof:', typeof(Enum.Material), typeof(Enum), typeof(Enum.Material.Grass))
local e = Enum.KeyCode.LeftShift
print('enumitem:', tostring(e), 'val', e.Value, 'same:', e == Enum.KeyCode.LeftShift)
print('GetEnumItems count:', #Enum.Material:GetEnumItems())

print('=== Instances ===')
local part = Instance.new('Part')
part.Name = 'TestPart'
part.Anchored = true
part.Position = Vector3.new(10, 5, 0)
print('part:', tostring(part), part.Name, part.ClassName, part.Anchored, tostring(part.Position))
print('typeof(part):', typeof(part), 'type:', type(part))
print('IsA:', part:IsA('BasePart'), part:IsA('Instance'), part:IsA('Part'), part:IsA('Model'))
local child = Instance.new('Decal')
child.Parent = part
print('children:', #part:GetChildren(), part:FindFirstChild('decal') ~= nil, part:FindFirstChildOfClass('Decal') ~= nil)
print('fullname:', part:GetFullName(), child:GetFullName())

local clone = part:Clone()
clone.Name = 'TestPartClone'
print('clone:', clone.Name, clone.Parent == nil, #clone:GetChildren())

local fired = {}
part.ChildAdded:Connect(function(c) fired[#fired + 1] = c.Name end)
local p2 = Instance.new('Part')
p2.Parent = part
print('ChildAdded fired:', fired[1])
p2.Parent = workspace
print('moved:', p2.Parent.Name)

part.Changed:Connect(function(prop) fired[#fired + 1] = prop end)
part.Anchored = false
print('Changed fired with:', fired[#fired])

print('prop changed signal:')
local pc = 0
part:GetPropertyChangedSignal('Transparency'):Connect(function() pc = pc + 1 end)
part.Transparency = 0.5
part.Transparency = 0.75
print('count:', pc)
print('Transparency default now:', part.Transparency)

print('Roblox zero default material:', tostring(p2.Material))

print('=== property type checks ===')
local ok, err = pcall(function() part.Anchored = 'yes' end)
print('type error caught:', not ok, tostring(err):sub(1, 40))

print('=== game / workspace ===')
print('game:', tostring(game), game.ClassName or 'DataModel')
print('workspace:', tostring(workspace), workspace.Name)
print('players:', tostring(game.Players), #game.Players:GetPlayers())
print('localplayer:', game.Players.LocalPlayer.Name, game.Players.LocalPlayer.UserId)
local char = game.Players.LocalPlayer.Character; print('char:', char.Name, char:FindFirstChild('Humanoid').Health)
local baseplate = workspace:FindFirstChild('Baseplate')
print('baseplate:', baseplate and baseplate.Anchored, baseplate and tostring(baseplate.Size))

print('=== services ===')
local rs = game:GetService('ReplicatedStorage')
print('svc:', rs.Name, rs.ClassName, rs.Parent == game)
local tw = game:GetService('TweenService')
print('tween svc ok:', tw ~= nil)
local ok2, err2 = pcall(function() return game:GetService('NotARealService123') end)
print('bad service errors:', not ok2, tostring(err2):sub(1, 30))

print('=== Tween ===')
local ti = TweenInfo.new(2, Enum.EasingStyle.Quad, Enum.EasingDirection.Out, 0, false, 0)
local tween = tw:Create(part, ti, { Transparency = 0.9 })
local completed = false
tween.Completed:Connect(function(state) completed = state end)
tween:Play()
print('tween fired:', tostring(completed), 'opacity now:', part.Transparency)

print('=== DataStore ===')
local ds = game:GetService('DataStoreService'):GetDataStore('TestDS')
print('set:', ds:SetAsync('key1', { n = 5, list = { 1, 2, 3 } }))
local got = ds:GetAsync('key1')
print('got:', got.n, got.list[2])
ds:UpdateAsync('key1', function(cur) cur.n = cur.n + 10 return cur end)
print('after update:', ds:GetAsync('key1').n)
print('incr:', ds:IncrementAsync('counter', 3), ds:IncrementAsync('counter', 2))

print('=== HttpService JSON ===')
local hs = game:GetService('HttpService')
local encoded = hs:JSONEncode({ a = 1, b = 'hello', c = { 1, 2, 3 }, d = true, e = nil })
print('encoded:', encoded)
local decoded = hs:JSONDecode(encoded)
print('decoded:', decoded.a, decoded.b, decoded.c[2], decoded.d)
print('guid:', #hs:GenerateGUID(true))
local ok3, err3 = pcall(function() return hs:RequestAsync({ Url = 'http://example.com' }) end)
print('http disabled error:', not ok3, tostring(err3):sub(1, 20))

print('=== CollectionService ===')
local cs = game:GetService('CollectionService')
local added = 0
cs:GetInstanceAddedSignal('Enemy'):Connect(function() added = added + 1 end)
cs:AddTag(part, 'Enemy')
print('tagged:', cs:HasTag(part, 'Enemy'), 'added signal:', added, 'tagged list:', #cs:GetTagged('Enemy'))
cs:RemoveTag(part, 'Enemy')
print('untagged:', not cs:HasTag(part, 'Enemy'))

print('=== attributes ===')
part:SetAttribute('Level', 5)
print('attr:', part:GetAttribute('Level'), part:GetAttributes().Level)

print('=== CFrame ===')
local cf = CFrame.new(10, 0, 0) * CFrame.Angles(0, math.pi / 2, 0)
print('cf:', tostring(cf))
print('lookvector:', tostring(cf.LookVector))
print('cf*v:', tostring(cf * Vector3.new(1, 0, 0)))
local inv = cf:Inverse() * cf
print('identity approx:', (inv.Position - Vector3.zero).Magnitude, (inv.LookVector - Vector3.new(0, 0, -1)).Magnitude)

print('=== task ===')
print('wait returns:', task.wait(0.5))
local ran = {}
task.spawn(function() ran[#ran + 1] = 'spawn' end)
task.defer(function() ran[#ran + 1] = 'defer' end)
print('ran:', ran[1], ran[2])
task.wait()
print('defer ran after pump:', ran[2])
local dRan = false
task.delay(5, function() dRan = true end)
task.wait(6)
print('delay fires after virtual 5s+:', dRan)

print('=== typeof of special objects ===')
print('signal:', typeof(part.ChildAdded), 'connection:', typeof(part.ChildAdded:Connect(function() end)))
print('random:', typeof(Random.new()), 'datetime:', typeof(DateTime.now()), 'ray:', typeof(Ray.new(Vector3.zero, Vector3.yAxis)), 'region3:', typeof(Region3.new(Vector3.zero, Vector3.one)))
print('tweeninfo:', typeof(ti), 'numberrange:', typeof(NumberRange.new(1)), 'colorseq:', typeof(ColorSequence.new(Color3.White)))
print('numberseq:', typeof(NumberSequence.new(0.5)), 'udim2:', typeof(UDim2.fromScale(0.5, 0.5)), 'brickcolor:', typeof(BrickColor.new(194)))
print('types as userdata:', type(v), type(c), type(part), type(e))

print('=== pcall / errors ===')
local ok4, err4 = pcall(function() error('custom boom') end)
print('pcall caught:', tostring(err4):match('boom') ~= nil)
local ok5 = pcall(function() local x = part.ThisMemberDoesNotExist end)
print('member error caught:', not ok5)

print('=== destroy ===')
local p3 = Instance.new('Part', workspace)
local parentBefore = p3.Parent ~= nil
p3:Destroy()
print('destroyed parent nil:', p3.Parent == nil, 'in workspace children:', workspace:FindFirstChild('Part') ~= nil and '(different instance exists)' or 'gone')

print('=== string.split ===')
print(table.unpack(string.split('a,b,c', ',')))

print('=== JSON decode edge ===')
local tricky = 'line1' .. string.char(10) .. 'line2 "quoted" \u263A'
local enc = hs:JSONEncode({ nested = { arr = { 1, 2, { x = 'y' } } }, s = tricky, u = 'A😀B' })
print('encoded:', enc)
local dec = hs:JSONDecode(enc)
print('nested:', dec.nested.arr[3].x, 'roundtrip:', dec.s == tricky, 'unicode:', dec.u)

print('ALL TESTS DONE')
`;

const t1 = Date.now();
const res = await session.run(test, { maxSteps: 40000 });
console.log('run result ok:', res.ok, 'in', Date.now() - t1, 'ms');
console.log(lines.join('\n'));
if (!res.ok) process.exit(1);

// ---------- base64 / fs / crypt regression checks ----------
const engine2 = require('../src/engine.js');
const s2 = await engine2.createSession({
  apiData: fs.readFileSync(path.join(__dirname, '..', 'src', 'api-data.lua'),'utf8'),
  runtime: fs.readFileSync(path.join(__dirname, '..', 'src', 'runtime.lua'),'utf8'),
  onOutput: (l, t) => console.log('[b64]', t),
});
// split into separate runs: each run gets a fresh 10M-instruction budget
const b64parts = [
`local vectors = { {'', ''}, {'f', 'Zg=='}, {'fo', 'Zm8='}, {'foo', 'Zm9v'}, {'foob', 'Zm9vYg=='}, {'fooba', 'Zm9vYmE='}, {'foobar', 'Zm9vYmFy'} }
for _, v in ipairs(vectors) do
  assert(crypt.base64encode(v[1]) == v[2], 'encode mismatch')
  assert(crypt.base64decode(v[2]) == v[1], 'decode mismatch')
end
print('b64 vectors ok')`,
`local bin = ''
for i = 0, 255 do bin = bin .. string.char(i) end
assert(crypt.base64decode(crypt.base64encode(bin)) == bin, 'binary roundtrip failed')
print('binary roundtrip ok')`,
`local bin = ''
for i = 0, 255 do bin = bin .. string.char(i) end
assert(crypt.decrypt(crypt.encrypt(bin, 'k'), 'k') == bin, 'cipher roundtrip failed')
print('cipher roundtrip ok')`,
];
for (const part of b64parts) {
  const r2 = await s2.run(part, { maxSteps: 40000 });
  console.log('b64 part ok:', r2.ok, r2.error || '');
  if (!r2.ok) process.exitCode = 1;
}
s2.close();
})().catch(function (e) { console.error("FATAL", e); process.exit(1); });
