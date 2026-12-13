(async function main() {
const fs = require('fs');
const path = require('path');
global.fengari = require('fengari');
const engine = require('../src/engine.js');
const apiData = fs.readFileSync(path.join(__dirname, '..', 'src/api-data.lua'), 'utf8');
const runtime = fs.readFileSync(path.join(__dirname, '..', 'src/runtime.lua'), 'utf8');
const lines = [];
const session = await engine.createSession({ apiData, runtime, onOutput: (l, t) => lines.push(`[${l}] ${t}`) });
const t = `
print('pack >I4 4174477147:', table.concat({string.byte(string.pack('>I4', 4174477147), 1, -1)}, ','))
print('pack <I4 4294967295:', table.concat({string.byte(string.pack('<I4', 4294967295), 1, -1)}, ','))
print('pack <I4 0xDEADBEEF:', table.concat({string.byte(string.pack('<I4', 0xDEADBEEF), 1, -1)}, ','))
local a, b = string.unpack('<I4', '\\255\\255\\255\\255')
print('unpack <I4 ffffffff:', a, b)
local c, d = string.unpack('>I4', string.pack('>I4', 0xDEADBEEF))
print('unpack >I4 DEADBEEF:', c, d)
print('roundtrip neg:', select(1, string.unpack('<I4', string.pack('<I4', -120482967))))
print('pack I4 zero:', table.concat({string.byte(string.pack('<I4', 0), 1, -1)}, ','))
print('pack b 256:', table.concat({string.byte(string.pack('b', 256), 1, -1)}, ','))
print('unpack b -5:', (string.unpack('b', '\\251')))
print('pack h 65536:', table.concat({string.byte(string.pack('<h', 65536), 1, -1)}, ','))
print('pack d:', #string.pack('<d', 3.14159))
print('d roundtrip:', (string.unpack('<d', string.pack('<d', 3.14159))))
print('f roundtrip:', (string.unpack('<f', string.pack('<f', 1.5))))
print('z roundtrip:', (string.unpack('z', string.pack('z', 'hello'))))
print('cstr:', string.unpack('c4', 'abcd'))
print('lstr:', string.unpack('s4', string.pack('s4', 'luau')))
print('pos unpack:', string.unpack('<I4', 'xx\\1\\0\\0\\0', 3))
print('packsize I4:', string.packsize('<I4'), string.packsize('<d'))
print('pack default I size:', #string.pack('I', 1))
print('multi:', table.concat({string.unpack('<I2<I4', string.pack('<I2<I4', 4660, 305419896))}, ','))
print('extra args error:', pcall(string.pack, '<I4', 1, 2))
`;
const res = await session.run(t);
console.log(lines.join('\n'));
console.log('ok', res.ok, res.error || '');
})().catch(function (e) { console.error("FATAL", e); process.exit(1); });
